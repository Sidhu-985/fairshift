import { brokenAssignments, coverage } from "../schedule";
import type { EventState, Judge, Message } from "../types";

/**
 * Rehearsal mode: fixed rules choose the next tool when no AI model is connected.
 * It uses the same tools, solver, checks and approvals, but only understands simple wording.
 */
type Next = { tool: string; args: Record<string, unknown> } | { say: string };
type Fact =
  | { kind: "left"; judges: Judge[]; fromSlot: number; message: Message }
  | { kind: "conflict"; judge: Judge; team: string; message: Message };

const LEFT = /\b(left|leave|leaving|heading out|walked out|gone|pulled into|unwell|sick|emergency|can't come back|won't be back|has to go|have to go)\b/i;
const CONFLICT = /\b(mentor(ed|s)?|guide[ds]?|my students?|taught|related|sibling|cousin|conflict)\b/i;

/** Reads "at 11:20" or "after slot 6". Anything else means they are leaving now. */
function leavingSlot(s: EventState, part: string) {
  const after = part.match(/\bafter (?:slot|round) (\d+)/i);
  const time = part.match(/\b(\d{1,2})[:.](\d{2})\b/);
  let slot = after ? Number(after[1]) + 1 : s.currentSlot;
  if (time) {
    let minutes = Number(time[1]) * 60 + Number(time[2]);
    if (minutes < s.startMinutes) minutes += 720;
    // The slot in progress at that moment cannot be finished.
    slot = Math.floor((minutes - s.startMinutes) / s.slotMinutes) + 1;
  }
  return Math.max(s.currentSlot, slot);
}

function readFacts(s: EventState): Fact[] {
  const facts: Fact[] = [];
  for (const message of s.messages.filter((m) => m.runId === s.run!.id)) {
    let last: Judge[] = [];
    // The team may be named in one sentence and the conflict in the next.
    const teamIn = (t: string) => s.teams.find((x) => t.toLowerCase().includes(x.name.toLowerCase()) || new RegExp(`\\bteam ${x.number}\\b`, "i").test(t));
    for (const part of message.text.replaceAll("’", "'").split(/[!?\n]+|\.(?!\d)/)) {
      const sender = s.judges.filter((j) => j.id === message.judgeId);
      const full = s.judges.filter((j) => part.toLowerCase().includes(j.name.toLowerCase()));
      const named = full.length ? full : s.judges.filter((j) => j.status !== "reserve" && new RegExp(`\\b${j.name.split(" ")[0]}\\b`, "i").test(part));
      const who = named.length ? named : sender.length ? sender : last;
      last = who;
      if (!who.length) continue;
      const team = teamIn(part) ?? teamIn(message.text);
      if (CONFLICT.test(part) && team) facts.push({ kind: "conflict", judge: who[0], team: String(team.number), message });
      else if (LEFT.test(part))
        // Two judges with the same first name are ambiguous. Two different names are two departures.
        for (const first of new Set(who.map((j) => j.name.split(" ")[0])))
          facts.push({ kind: "left", judges: who.filter((j) => j.name.startsWith(`${first} `)), fromSlot: leavingSlot(s, part), message });
    }
  }
  return facts;
}

export function nextMove(s: EventState): Next {
  const t = s.run!.transcript;
  const results = new Map(t.flatMap((m) => (m.role === "tool" ? [[m.tool_call_id, m.content] as const] : [])));
  const calls = t.flatMap((m) =>
    m.role === "assistant" ? (m.tool_calls ?? []).map((c) => ({ tool: c.function.name, args: JSON.parse(c.function.arguments), result: JSON.parse(results.get(c.id) ?? "{}") })) : [],
  );
  if (!calls.length) return { tool: "get_event_status", args: {} };

  for (const f of readFacts(s)) {
    if (f.kind === "conflict") {
      const teamId = s.teams.find((x) => String(x.number) === f.team)!.id;
      if (!s.conflicts.some((c) => c.judgeId === f.judge.id && c.teamId === teamId))
        return { tool: "record_conflict", args: { judge: f.judge.id, team: f.team, reason: "Reported a personal connection" } };
      continue;
    }
    let judge = f.judges[0];
    if (f.judges.length > 1) {
      const question = `${f.message.from} says ${judge.name.split(" ")[0]} has left. Which one?`;
      const asked = calls.find((c) => c.tool === "ask_organiser" && c.args.question === question);
      if (!asked) return { tool: "ask_organiser", args: { question, options: f.judges.map((j) => j.name) } };
      const answer = String(asked.result.organiser_answer ?? "").toLowerCase();
      const chosen = f.judges.find((j) => answer.includes(j.name.toLowerCase()));
      if (!chosen) continue;
      judge = chosen;
    }
    if (judge.status === "active" && judge.leavesAtSlot === null && f.fromSlot <= s.slotCount) return { tool: "record_unavailable", args: { judge: judge.id, from_slot: f.fromSlot } };
  }

  const approvedAt = calls.findLastIndex((c) => c.tool === "propose_plan" && c.result.approved);
  const after = calls.slice(approvedAt + 1);
  const cov = coverage(s);
  if (!brokenAssignments(s).length && cov.missing === 0) {
    if (approvedAt < 0) return { say: "I found nothing in these messages that changes the schedule. All teams are still covered." };
    if (!after.some((c) => c.tool === "verify_schedule")) return { tool: "verify_schedule", args: {} };
    if (!after.some((c) => c.tool === "notify_judges")) return { tool: "notify_judges", args: {} };
    const plan = s.plans.findLast((p) => p.status === "approved")!;
    return { say: `All ${cov.covered} teams have ${s.requiredReviews} independent reviews again. ${plan.changes.length} reviews moved and every finished review stayed as it was.` };
  }
  if (calls.at(-1)?.result.rejected_by_organiser) return { say: "You rejected the plan, so the schedule is unchanged. Some reviews still have no judge." };

  const tried = calls.filter((c) => c.tool === "make_plan" && c.result.schedule_rev === s.scheduleRev);
  const draft = s.plans.findLast((p) => p.status === "draft" && p.scheduleRev === s.scheduleRev && !p.problems.length);
  const reserve = s.judges.find((j) => j.status === "reserve" && !s.requests.some((r) => r.judgeId === j.id));
  if (!draft || draft.metrics.spareSlots < 3) {
    if (!tried.some((c) => c.args.strategy === "direct")) return { tool: "make_plan", args: { strategy: "direct" } };
    if (!draft && !tried.some((c) => c.args.strategy === "reshuffle")) return { tool: "make_plan", args: { strategy: "reshuffle" } };
    if (reserve)
      return { tool: "ask_reserve_judge", args: { judge: reserve.id, message: "Some judges had to leave the exhibition early. Could you join for the rest of the session so every team still gets its three reviews?" } };
    if (!draft) {
      const extra = tried.filter((c) => c.args.extra_slots).length + 1;
      if (extra > 4) return { say: "I could not find a schedule that keeps every rule, even with four extra slots. You need more judges." };
      return { tool: "make_plan", args: { strategy: "reshuffle", extra_slots: extra } };
    }
  }
  const extra = draft.slotCount - s.slotCount;
  const risk = extra ? `The day would end ${extra * s.slotMinutes} minutes later.` : draft.metrics.spareSlots < 3 ? "There is almost no slack, so another dropout would mean finishing late." : `${draft.metrics.spareSlots} judge slots stay free in case someone else leaves.`;
  return { tool: "propose_plan", args: { plan_id: draft.id, explanation: `This moves ${draft.changes.length} upcoming reviews and gives every team its full set. ${risk}` } };
}
