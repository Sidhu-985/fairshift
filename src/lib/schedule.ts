import type { Assignment, EventState, Judge } from "./types";

/** Anything with the facts a schedule is judged against. */
export type Facts = Pick<
  EventState,
  "judges" | "teams" | "conflicts" | "assignments" | "currentSlot" | "slotCount" | "requiredReviews"
>;

export const slotTime = (s: Pick<EventState, "startMinutes" | "slotMinutes">, slot: number) => {
  const m = s.startMinutes + (slot - 1) * s.slotMinutes;
  const h = Math.floor(m / 60);
  return `${((h + 11) % 12) + 1}:${String(m % 60).padStart(2, "0")}`;
};

export const canWork = (j: Judge, slot: number) =>
  j.status === "active" && slot >= j.fromSlot && (j.leavesAtSlot === null || slot < j.leavesAtSlot);

export const hasConflict = (f: Pick<Facts, "conflicts">, judgeId: string, teamId: string) =>
  f.conflicts.some((c) => c.judgeId === judgeId && c.teamId === teamId);

/** Why a scheduled review cannot go ahead, or null when it can. */
export function brokenReason(f: Facts, a: Assignment): "judge left" | "conflict" | null {
  if (a.status === "done") return null;
  const judge = f.judges.find((j) => j.id === a.judgeId);
  if (!judge || !canWork(judge, a.slot)) return "judge left";
  return hasConflict(f, a.judgeId, a.teamId) ? "conflict" : null;
}

export const brokenAssignments = (f: Facts) => f.assignments.filter((a) => brokenReason(f, a));

/** Slots still open to a judge, counting ones already filled by scheduled reviews. */
export function openSlots(f: Facts, j: Judge, slotCount = f.slotCount) {
  const out: number[] = [];
  for (let s = f.currentSlot; s <= slotCount; s++) {
    if (!canWork(j, s)) continue;
    if (f.assignments.some((a) => a.status === "done" && a.judgeId === j.id && a.slot === s)) continue;
    out.push(s);
  }
  return out;
}

export function capacity(f: Facts, slotCount = f.slotCount) {
  const slots = f.judges.reduce((n, j) => n + openSlots(f, j, slotCount).length, 0);
  const done = f.assignments.filter((a) => a.status === "done").length;
  const needed = f.teams.length * f.requiredReviews - done;
  return { slots, needed, spare: slots - needed };
}

export function coverage(f: Facts) {
  const good = f.assignments.filter((a) => !brokenReason(f, a));
  const teams = f.teams.map((t) => ({
    teamId: t.id,
    done: good.filter((a) => a.teamId === t.id && a.status === "done").length,
    planned: good.filter((a) => a.teamId === t.id).length,
  }));
  return {
    teams,
    covered: teams.filter((t) => t.planned >= f.requiredReviews).length,
    missing: teams.reduce((n, t) => n + Math.max(0, f.requiredReviews - t.planned), 0),
  };
}
