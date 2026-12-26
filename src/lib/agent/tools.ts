import { checkSchedule } from "../check";
import { newId } from "../event";
import { brokenAssignments, brokenReason, canWork, capacity, coverage, openSlots, slotTime } from "../schedule";
import { solve } from "../solver";
import type { EventState, Judge, Plan, Step, Waiting } from "../types";

export type Args = Record<string, unknown>;
type Result = {
  data: unknown;
  title: string;
  detail: string;
  outcome?: Step["outcome"];
  /** set when the agent must stop until a person answers */
  wait?: Omit<Extract<Waiting, { kind: "organiser" }>, "callId"> | Omit<Extract<Waiting, { kind: "judge" }>, "callId"> | Omit<Extract<Waiting, { kind: "approval" }>, "callId">;
};
type Tool = {
  description: string;
  parameters: Record<string, object>;
  required?: string[];
  run: (s: EventState, a: Args) => Result | Promise<Result>;
};
/** A mistake in a tool call. The agent sees the text and can correct itself. */
export class ToolError extends Error {}

const str = (a: Args, k: string) => {
  const v = a[k];
  if (typeof v !== "string" || !v.trim()) throw new ToolError(`"${k}" is required`);
  return v.trim();
};
const int = (a: Args, k: string, fallback: number) => {
  const v = a[k] ?? fallback;
  if (typeof v !== "number" || !Number.isInteger(v)) throw new ToolError(`"${k}" must be a whole number`);
  return v;
};
function findJudge(s: EventState, q: string): Judge {
  const exact = s.judges.find((j) => j.id === q || j.name.toLowerCase() === q.toLowerCase());
  if (exact) return exact;
  const near = s.judges.filter((j) => j.name.toLowerCase().includes(q.toLowerCase()));
  if (near.length === 1) return near[0];
  throw new ToolError(
    near.length ? `"${q}" could be ${near.map((j) => `${j.name} (${j.id})`).join(" or ")}. Ask the organiser which one.` : `No judge called "${q}"`,
  );
}
function findTeam(s: EventState, q: string) {
  const clean = q.toLowerCase().replace(/^team\s*/, "");
  const t = s.teams.find((t) => t.id === clean || String(t.number) === clean || t.name.toLowerCase() === clean);
  if (!t) throw new ToolError(`No team matches "${q}". Use the number or exact name from get_event_status.`);
  return t;
}
const sameSchedule = (a: Plan, b: Plan) => {
  const key = (p: Plan) => p.assignments.map((x) => `${x.id}:${x.judgeId}:${x.slot}`).sort().join();
  return a.slotCount === b.slotCount && key(a) === key(b);
};
const judgeLine = (s: EventState, j: Judge) => ({
  id: j.id, name: j.name, status: j.leavesAtSlot !== null ? `leaves at slot ${j.leavesAtSlot}` : j.status, role: j.role, expertise: j.expertise,
  open_slots: openSlots(s, j).length,
  upcoming_reviews: s.assignments.filter((a) => a.judgeId === j.id && a.status === "scheduled").length,
});

export const TOOLS: Record<string, Tool> = {
  get_event_status: {
    description: "Read the live event: time, judges, teams, capacity, coverage and reviews that can no longer happen. Call this first.",
    parameters: {},
    run(s) {
      const cap = capacity(s);
      const cov = coverage(s);
      return {
        data: {
          current_slot: s.currentSlot, last_slot: s.slotCount, slot_start_times: Object.fromEntries(Array.from({ length: s.slotCount }, (_, i) => [i + 1, slotTime(s, i + 1)])), slot_minutes: s.slotMinutes, reviews_required_per_team: s.requiredReviews,
          capacity: cap, teams_fully_covered: cov.covered, missing_reviews: cov.missing,
          judges: s.judges.map((j) => judgeLine(s, j)),
          teams: s.teams.map((t) => ({ number: t.number, name: t.name, category: t.category })),
        },
        title: "Checked the live schedule",
        detail: `${cov.covered} of ${s.teams.length} teams fully covered. ${cap.needed} reviews to go, ${cap.slots} open judge slots.`,
      };
    },
  },
  check_judge: {
    description: "Read one judge's upcoming reviews and known conflicts.",
    parameters: { judge: { type: "string", description: "Judge id or full name" } },
    required: ["judge"],
    run(s, a) {
      const j = findJudge(s, str(a, "judge"));
      const upcoming = s.assignments.filter((x) => x.judgeId === j.id && x.status === "scheduled");
      const conflicts = s.conflicts.filter((c) => c.judgeId === j.id);
      const label = (teamId: string) => s.teams.find((t) => t.id === teamId)!;
      return {
        data: { ...judgeLine(s, j), upcoming: upcoming.map((x) => ({ slot: x.slot, team: label(x.teamId).number, name: label(x.teamId).name })), conflicts: conflicts.map((c) => ({ team: label(c.teamId).number, reason: c.reason })) },
        title: `Looked at ${j.name}'s list`,
        detail: `${upcoming.length} upcoming reviews, ${conflicts.length} known conflicts`,
      };
    },
  },
  record_unavailable: {
    description: "Record that a judge has left or will leave. This does not move any reviews. Only call it when you are certain which judge is meant.",
    parameters: {
      judge: { type: "string", description: "Judge id or full name" },
      from_slot: { type: "integer", description: "First slot they will miss. A review needs its whole slot, so someone leaving at 11:20 misses the slot that starts at 11:20. Leave out if they have already gone." },
    },
    required: ["judge"],
    run(s, a) {
      const j = findJudge(s, str(a, "judge"));
      if (j.status === "reserve") {
        j.status = "declined";
        return { data: { judge: j.name, note: "A reserve judge who had not joined. They can no longer be asked." }, title: `${j.name} cannot step in`, detail: "Taken off the reserve list" };
      }
      if (j.status !== "active") throw new ToolError(`${j.name} is not judging today, so there is nothing to record`);
      const slot = int(a, "from_slot", s.currentSlot);
      if (slot < s.currentSlot || slot > s.slotCount) throw new ToolError(`from_slot must be between ${s.currentSlot} and ${s.slotCount}`);
      j.leavesAtSlot = slot;
      s.scheduleRev++;
      const lost = s.assignments.filter((x) => x.judgeId === j.id && brokenReason(s, x) === "judge left").length;
      return {
        data: { judge: j.name, from_slot: slot, reviews_needing_a_new_judge: lost, capacity: capacity(s) },
        title: `${j.name} is unavailable from ${slotTime(s, slot)}`,
        detail: `${lost} upcoming reviews need someone else`,
      };
    },
  },
  record_conflict: {
    description: "Record that a judge must not review a team, for example because they mentored it. This does not move any reviews.",
    parameters: {
      judge: { type: "string", description: "Judge id or full name" },
      team: { type: "string", description: "Team number or exact name" },
      reason: { type: "string" },
    },
    required: ["judge", "team", "reason"],
    run(s, a) {
      const j = findJudge(s, str(a, "judge"));
      const t = findTeam(s, str(a, "team"));
      if (!s.conflicts.some((c) => c.judgeId === j.id && c.teamId === t.id)) {
        s.conflicts.push({ judgeId: j.id, teamId: t.id, reason: str(a, "reason").slice(0, 120) });
        s.scheduleRev++;
      }
      const theirs = s.assignments.find((x) => x.judgeId === j.id && x.teamId === t.id);
      const finished = theirs?.status === "done";
      return {
        data: { judge: j.name, team: t.number, already_reviewed: finished, note: finished ? "The review is finished and stays on record. Tell the organiser so a person can decide what to do with it." : undefined },
        title: `${j.name} must not review team ${t.number}, ${t.name}`,
        detail: finished ? "They already reviewed this team. A person needs to decide what happens to that score." : theirs ? `Their ${slotTime(s, theirs.slot)} review needs someone else` : "No booked review is affected",
        outcome: finished ? "info" : "ok",
      };
    },
  },
  make_plan: {
    description:
      "Search for a repaired schedule. 'direct' keeps every other booking and asks someone to step in at the same time. 'reshuffle' may move any upcoming review but moves as few as possible. extra_slots tests a later finish and is only for when nothing else works. Returns a draft plan id, or proof that it is impossible. Nothing is applied.",
    parameters: {
      strategy: { type: "string", enum: ["direct", "reshuffle"] },
      extra_slots: { type: "integer", description: "0 to 4. Default 0." },
    },
    required: ["strategy"],
    async run(s, a) {
      const strategy = str(a, "strategy");
      if (strategy !== "direct" && strategy !== "reshuffle") throw new ToolError("strategy must be direct or reshuffle");
      const extra = int(a, "extra_slots", 0);
      if (extra < 0 || extra > 4) throw new ToolError("extra_slots must be between 0 and 4");
      const what = (strategy === "direct" ? "Tried swaps at the same time" : "Tried a wider reshuffle") + (extra ? ` with ${extra} extra ${extra === 1 ? "slot" : "slots"}` : "");
      const r = await solve(s, { strategy, extraSlots: extra });
      if (r.status === "impossible")
        return { data: { solved: false, proven_impossible: true, reason: r.reason, strategy, extra_slots: extra, schedule_rev: s.scheduleRev }, title: what, detail: `Not possible. ${r.reason}.`, outcome: "failed" };
      if (r.status === "timeout")
        return { data: { solved: false, proven_impossible: false, reason: "The search ran out of time", strategy, extra_slots: extra, schedule_rev: s.scheduleRev }, title: what, detail: "The search ran out of time, so this is not proof that it cannot work", outcome: "failed" };
      const slotCount = s.slotCount + extra;
      const problems = checkSchedule(s, r.assignments, slotCount);
      const id = `P${s.plans.length + 1}`;
      for (const p of s.plans) if (p.status === "draft") p.status = "stale";
      s.plans.push({ id, strategy, scheduleRev: s.scheduleRev, slotCount, assignments: r.assignments, changes: r.changes, problems, metrics: r.metrics, status: "draft", explanation: null });
      // Old plans carry a full schedule each; the last few are all anyone needs.
      s.plans = s.plans.map((p, i) => (i < s.plans.length - 3 ? { ...p, assignments: [], changes: [] } : p));
      const m = r.metrics;
      return {
        data: { solved: problems.length === 0, plan_id: id, strategy, extra_slots: extra, schedule_rev: s.scheduleRev, independent_check: problems.length ? problems : "passed", reviews_moved: m.moved, spare_judge_slots: m.spareSlots, busiest_judge_reviews: m.busiest, lightest_judge_reviews: m.lightest, outside_expertise: m.outsideExpertise },
        title: what,
        detail: problems.length ? `The independent check refused it: ${problems[0]}` : `Works. ${m.moved} reviews move, ${m.spareSlots} spare slots left. Independent check passed.`,
        outcome: problems.length ? "failed" : "ok",
      };
    },
  },
  ask_reserve_judge: {
    description: "Send a reserve judge a request to join today, on their own screen, and wait for the reply. Ask one at a time.",
    parameters: { judge: { type: "string", description: "Reserve judge id or name" }, message: { type: "string", description: "One or two friendly sentences saying why they are needed" } },
    required: ["judge", "message"],
    run(s, a) {
      const j = findJudge(s, str(a, "judge"));
      if (j.status !== "reserve") throw new ToolError(`${j.name} is not an available reserve judge`);
      const old = s.requests.find((r) => r.judgeId === j.id);
      if (old) throw new ToolError(`${j.name} was already asked and did not reply`);
      const id = newId();
      s.requests.push({ id, judgeId: j.id, text: str(a, "message").slice(0, 400), status: "pending", reply: null });
      return { data: null, title: `Asked ${j.name} to step in`, detail: "Waiting for a reply", outcome: "waiting", wait: { kind: "judge", requestId: id, judgeId: j.id } };
    },
  },
  ask_organiser: {
    description: "Ask the organiser one short question and wait. Use it when a message is ambiguous. Give 2 to 4 options when you can.",
    parameters: { question: { type: "string" }, options: { type: "array", items: { type: "string" }, description: "Short answers to pick from" } },
    required: ["question"],
    run(_s, a) {
      const question = str(a, "question").slice(0, 300);
      const options = Array.isArray(a.options) ? a.options.filter((o): o is string => typeof o === "string").slice(0, 4).map((o) => o.slice(0, 80)) : [];
      return { data: null, title: "Asked you a question", detail: question, outcome: "waiting", wait: { kind: "organiser", question, options } };
    },
  },
  propose_plan: {
    description: "Show a draft plan to the organiser and wait for approval. Approval applies it. Only the organiser can approve.",
    parameters: { plan_id: { type: "string" }, explanation: { type: "string", description: "Two short sentences: what changes, and any risk such as no spare slots or a later finish" } },
    required: ["plan_id", "explanation"],
    run(s, a) {
      const p = s.plans.find((x) => x.id === str(a, "plan_id"));
      if (!p || p.status !== "draft") throw new ToolError("That plan is not an open draft. Use make_plan again.");
      if (p.scheduleRev !== s.scheduleRev) throw new ToolError("The schedule changed since that plan was made. Use make_plan again.");
      if (p.problems.length) throw new ToolError(`That plan breaks a rule: ${p.problems[0]}`);
      const rejected = s.plans.findLast((x) => x.status === "rejected");
      const steps = s.run?.steps ?? [];
      const last = (tool: string) => steps.findLastIndex((x) => x.tool === tool);
      if (rejected && sameSchedule(rejected, p) && last("ask_organiser") < last("propose_plan"))
        throw new ToolError("This is the same schedule the organiser just rejected. Use ask_organiser to say what you could not change and why, and ask what they want to do.");
      p.status = "proposed";
      p.explanation = str(a, "explanation").slice(0, 500);
      return { data: null, title: "Sent you a plan to approve", detail: `${p.changes.length} reviews move`, outcome: "waiting", wait: { kind: "approval", planId: p.id } };
    },
  },
  verify_schedule: {
    description: "Read the saved schedule back and check every rule again. Use after a plan is approved.",
    parameters: {},
    run(s) {
      const problems = checkSchedule(s, s.assignments, s.slotCount);
      const cov = coverage(s);
      return {
        data: { ok: problems.length === 0, problems: problems.slice(0, 8), teams_fully_covered: cov.covered, teams: s.teams.length },
        title: "Checked the saved schedule",
        detail: problems.length ? `${problems.length} problems, first: ${problems[0]}` : `All ${cov.covered} teams have ${s.requiredReviews} independent reviews`,
        outcome: problems.length ? "failed" : "ok",
      };
    },
  },
  notify_judges: {
    description: "Tell every judge whose list changed, on their own screen. Use after verify_schedule passes.",
    parameters: {},
    run(s) {
      const plan = s.plans.findLast((p) => p.status === "approved");
      if (!plan) throw new ToolError("No approved plan to announce");
      const told = new Set<string>();
      const tell = (judgeId: string, text: string) => {
        const j = s.judges.find((x) => x.id === judgeId)!;
        if (!canWork(j, s.slotCount)) return;
        told.add(judgeId);
        s.notices.push({ id: newId(), judgeId, text });
      };
      s.notices = [];
      for (const c of plan.changes) {
        const t = s.teams.find((x) => x.id === c.teamId)!;
        if (c.fromJudgeId === c.toJudgeId) tell(c.toJudgeId, `Team ${t.number}, ${t.name}, moved from ${slotTime(s, c.fromSlot)} to ${slotTime(s, c.toSlot)}`);
        else {
          tell(c.toJudgeId, `Team ${t.number}, ${t.name}, is now yours at ${slotTime(s, c.toSlot)}, table ${t.table}`);
          tell(c.fromJudgeId, `Team ${t.number}, ${t.name}, is no longer on your list`);
        }
      }
      return { data: { judges_told: told.size }, title: `Told ${told.size} judges about their changes`, detail: "Each one sees it on their own screen" };
    },
  },
};

export const toolSpecs = Object.entries(TOOLS).map(([name, t]) => ({
  type: "function" as const,
  function: { name, description: t.description, parameters: { type: "object", properties: t.parameters, required: t.required ?? [], additionalProperties: false } },
}));
export { brokenAssignments };
