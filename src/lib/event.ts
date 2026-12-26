import seed from "./seed-schedule.json";
import { checkSchedule } from "./check";
import { CONFLICTS, JUDGES, TEAMS } from "./roster";
import { slotTime } from "./schedule";
import type { Assignment, EventState, Plan, Run } from "./types";

/** A rule the caller broke, safe to show on screen. */
export class Refused extends Error {}

export const newId = () => crypto.randomUUID().slice(0, 8);

export function newEvent(id: string): EventState {
  const base = {
    id, name: "Innovate 2026 project exhibition", startMinutes: 600, slotMinutes: 10, slotCount: 12, currentSlot: 5,
    requiredReviews: 3, judges: structuredClone(JUDGES), teams: TEAMS, conflicts: [...CONFLICTS],
    assignments: seed as Assignment[], messages: [], requests: [], notices: [], plans: [], run: null, scheduleRev: 1, modelTurns: 0,
  } satisfies EventState;
  const say = (from: string, judgeId: string | null, at: string, text: string) => ({ id: newId(), from, judgeId, text, at, seen: false });
  return {
    ...base,
    messages: [
      say("Anjali Rao", "anjali", "10:37", "So sorry, family emergency and I've had to leave. I finished my fourth team but I can't come back today."),
      say("Volunteer desk", null, "10:38", "Priya just walked out for a meeting, says she won't be back before the end"),
      say("Rahul Verma", "rahul", "10:39", "Just saw AquaRow on my list. I mentored them last semester 😬 should I still be scoring them?"),
      say("Karthik Iyer", "karthik", "10:40", "Got pulled into an investor call, heading out now. Can someone take my remaining teams?"),
    ],
  };
}

export const newRun = (mode: Run["mode"]): Run => ({
  id: newId(), mode, status: "running", waiting: null, steps: [], transcript: [], turns: 0, leaseUntil: 0, summary: null, error: null,
});

/** Hand the agent the answer it stopped for, and let it carry on. */
export function resume(s: EventState, answer: unknown) {
  const run = s.run;
  if (!run?.waiting) throw new Refused("The agent is not waiting for an answer");
  run.transcript.push({ role: "tool", tool_call_id: run.waiting.callId, content: JSON.stringify(answer) });
  const last = run.steps.at(-1);
  if (last?.outcome === "waiting") last.outcome = "ok";
  run.waiting = null;
  run.status = "running";
}

export function addMessage(s: EventState, from: string, judgeId: string | null, text: string) {
  const clean = text.trim().slice(0, 500);
  if (!clean) throw new Refused("Write a message first");
  if (s.messages.length >= 60) throw new Refused("This demo event is full. Reset it to start again.");
  s.messages.push({ id: newId(), from, judgeId, text: clean, at: slotTime(s, s.currentSlot), seen: false });
  // News that arrives while a plan waits for approval may change the plan, so take it back.
  const w = s.run?.waiting;
  if (w?.kind === "approval") {
    s.plans.find((p) => p.id === w.planId)!.status = "stale";
    resume(s, { approved: false, reason: "Withdrawn automatically because a new message arrived. Read it, then plan again." });
    s.run!.steps.at(-1)!.detail = "Taken back because a new message arrived";
  }
}

function waitingPlan(s: EventState, planId: string): Plan {
  const w = s.run?.waiting;
  if (w?.kind !== "approval" || w.planId !== planId) throw new Refused("This plan is no longer waiting for approval");
  return s.plans.find((p) => p.id === planId)!;
}

export function approvePlan(s: EventState, planId: string) {
  const plan = waitingPlan(s, planId);
  const problems = plan.scheduleRev === s.scheduleRev ? checkSchedule(s, plan.assignments, plan.slotCount) : ["The schedule changed after this plan was made"];
  if (problems.length) {
    plan.status = "stale";
    resume(s, { approved: false, reason: `Not applied: ${problems[0]}. Plan again from the current schedule.` });
    s.run!.steps.at(-1)!.outcome = "failed";
    return;
  }
  s.assignments = plan.assignments;
  s.slotCount = plan.slotCount;
  s.scheduleRev++;
  plan.status = "approved";
  resume(s, { approved: true, applied: true, reviews_moved: plan.changes.length });
  s.run!.steps.at(-1)!.detail = `Approved by the organiser, ${plan.changes.length} reviews moved`;
}

export function rejectPlan(s: EventState, planId: string, reason: string) {
  const plan = waitingPlan(s, planId);
  plan.status = "rejected";
  const reserves = s.judges.filter((j) => j.status === "reserve" && !s.requests.some((r) => r.judgeId === j.id)).map((j) => j.name);
  resume(s, { approved: false, rejected_by_organiser: true, reason: reason.trim().slice(0, 300) || "No reason given", reserve_judges_still_available: reserves.length ? reserves : "none, everyone on the reserve list has been asked" });
  Object.assign(s.run!.steps.at(-1)!, { outcome: "failed", detail: `Rejected: ${reason.trim().slice(0, 120) || "no reason given"}` });
}

export function answerQuestion(s: EventState, text: string) {
  if (s.run?.waiting?.kind !== "organiser") throw new Refused("There is no open question");
  const answer = text.trim().slice(0, 300);
  if (!answer) throw new Refused("Choose or type an answer");
  resume(s, { organiser_answer: answer });
  s.run.steps.at(-1)!.detail += ` Answer: ${answer}`;
}

export function replyToRequest(s: EventState, requestId: string, reply: "accepted" | "declined" | "withdrawn", note: string) {
  const req = s.requests.find((r) => r.id === requestId);
  if (!req || req.status !== "pending") throw new Refused("This request is already closed");
  const judge = s.judges.find((j) => j.id === req.judgeId)!;
  req.status = reply;
  req.reply = note.trim().slice(0, 300) || null;
  if (reply === "accepted") {
    judge.status = "active";
    judge.fromSlot = s.currentSlot + 1;
    s.scheduleRev++;
  } else if (reply === "declined") judge.status = "declined";
  const w = s.run?.waiting;
  if (w?.kind !== "judge" || w.requestId !== requestId) return;
  resume(s, { judge: judge.name, reply: reply === "withdrawn" ? "no reply, organiser stopped waiting" : reply, note: req.reply, available_from_slot: reply === "accepted" ? judge.fromSlot : null });
  const step = s.run!.steps.at(-1)!;
  step.detail = reply === "accepted" ? `${judge.name} accepted and can start at ${slotTime(s, judge.fromSlot)}` : reply === "declined" ? `${judge.name} declined${req.reply ? `: “${req.reply}”` : ""}` : `Stopped waiting for ${judge.name}`;
  if (reply !== "accepted") step.outcome = "failed";
}

export function finishReview(s: EventState, judgeId: string, assignmentId: string) {
  const a = s.assignments.find((x) => x.id === assignmentId && x.judgeId === judgeId);
  if (!a || a.status === "done") throw new Refused("This review is no longer on your list");
  if (a.slot !== s.currentSlot) throw new Refused("This review has not started yet");
  a.status = "done";
  s.scheduleRev++;
}

export function nextSlot(s: EventState) {
  if (s.currentSlot > s.slotCount) throw new Refused("The last slot is over");
  if (checkSchedule(s, s.assignments, s.slotCount).length) throw new Refused("Repair the schedule before moving to the next slot");
  if (s.run && (s.run.status === "running" || s.run.status === "waiting")) throw new Refused("Wait until the agent has finished");
  for (const a of s.assignments) if (a.slot === s.currentSlot) a.status = "done";
  s.currentSlot++;
  s.scheduleRev++;
}

export type EventView = Omit<EventState, "run"> & { run: Omit<Run, "transcript"> | null };
export function view(s: EventState): EventView {
  if (!s.run) return { ...s, run: null };
  const { transcript: _hidden, ...run } = s.run;
  return { ...s, run };
}
