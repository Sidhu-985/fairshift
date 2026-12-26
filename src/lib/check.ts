import type { Assignment } from "./types";
import type { Facts } from "./schedule";

/**
 * Checks a proposed schedule from the raw rules. It deliberately shares no
 * helpers with the solver, so a bug in one cannot hide in the other.
 */
export function checkSchedule(before: Facts, after: Assignment[], slotCount: number): string[] {
  const problems: string[] = [];
  const judge = new Map(before.judges.map((j) => [j.id, j]));
  const team = new Map(before.teams.map((t) => [t.id, t]));

  for (const old of before.assignments) {
    if (old.status !== "done") continue;
    const now = after.find((a) => a.id === old.id);
    if (!now || now.status !== "done" || now.judgeId !== old.judgeId || now.teamId !== old.teamId || now.slot !== old.slot)
      problems.push(`A finished review of team ${team.get(old.teamId)?.number} was altered`);
  }

  const seenIds = new Set<string>();
  const judgeSlot = new Set<string>();
  const teamSlot = new Set<string>();
  const pair = new Set<string>();
  for (const a of after) {
    const j = judge.get(a.judgeId);
    const t = team.get(a.teamId);
    if (!j || !t) {
      problems.push("A review names an unknown judge or team");
      continue;
    }
    const claim = (set: Set<string>, key: string, message: string) => {
      if (set.has(key)) problems.push(message);
      set.add(key);
    };
    claim(seenIds, a.id, `Review ${a.id} appears twice`);
    claim(judgeSlot, `${j.id}/${a.slot}`, `${j.name} has two teams in slot ${a.slot}`);
    claim(teamSlot, `${t.id}/${a.slot}`, `Team ${t.number} has two judges in slot ${a.slot}`);
    claim(pair, `${j.id}/${t.id}`, `${j.name} reviews team ${t.number} twice`);

    if (a.status === "done") {
      if (!before.assignments.some((o) => o.id === a.id && o.status === "done"))
        problems.push(`Team ${t.number} is marked reviewed but was not`);
      continue;
    }
    if (a.slot < before.currentSlot || a.slot > slotCount) problems.push(`Team ${t.number} is placed outside the remaining slots`);
    if (j.status !== "active") problems.push(`${j.name} is not judging today`);
    if (a.slot < j.fromSlot || (j.leavesAtSlot !== null && a.slot >= j.leavesAtSlot))
      problems.push(`${j.name} is not available in slot ${a.slot}`);
    if (before.conflicts.some((c) => c.judgeId === j.id && c.teamId === t.id))
      problems.push(`${j.name} has a conflict with team ${t.number}`);
  }

  for (const t of before.teams) {
    const n = after.filter((a) => a.teamId === t.id).length;
    if (n !== before.requiredReviews) problems.push(`Team ${t.number} has ${n} reviews instead of ${before.requiredReviews}`);
  }
  return problems;
}
