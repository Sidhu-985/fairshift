/** Builds the opening schedule and saves the first one that makes a demanding repair. */
import { writeFileSync } from "node:fs";
import { CONFLICTS, JUDGES, TEAMS } from "../src/lib/roster";
import { checkSchedule } from "../src/lib/check";
import { solve } from "../src/lib/solver";
import type { Facts } from "../src/lib/schedule";
import type { Assignment } from "../src/lib/types";

const rng = (a: number) => () => {
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const base = { judges: JUDGES, teams: TEAMS, conflicts: CONFLICTS, requiredReviews: 3 };
const without = (f: Facts, ids: string[]): Facts => ({
  ...f,
  judges: f.judges.map((j) => (ids.includes(j.id) ? { ...j, leavesAtSlot: 5 } : j)),
  conflicts: [...f.conflicts, { judgeId: "rahul", teamId: "t14", reason: "Mentored the team" }],
});

for (let seed = 1; seed < 40; seed++) {
  const r = rng(seed);
  const jitter = () => Math.floor(r() * 6);
  // The first four slots are full: 32 reviews. Built one slot at a time, then the rest together.
  let done: Assignment[] = [];
  let ok = true;
  for (let slot = 1; slot <= 4 && ok; slot++) {
    const free = [...TEAMS].sort(
      (a, b) => done.filter((d) => d.teamId === a.id).length - done.filter((d) => d.teamId === b.id).length || r() - 0.5,
    );
    for (const j of JUDGES.filter((x) => x.status === "active")) {
      const t = free.find(
        (t) =>
          !done.some((d) => d.teamId === t.id && (d.slot === slot || d.judgeId === j.id)) &&
          ![...CONFLICTS, { judgeId: "rahul", teamId: "t14" }].some((c) => c.judgeId === j.id && c.teamId === t.id),
      );
      if (!t) { ok = false; break; }
      done.push({ id: "", judgeId: j.id, teamId: t.id, slot, status: "done" });
    }
  }
  if (!ok) continue;
  const facts: Facts = { ...base, assignments: done, currentSlot: 5, slotCount: 12 };
  const first = await solve(facts, { strategy: "reshuffle", jitter, timeLimit: 5 });
  if (first.status !== "solved") continue;
  const assignments = first.assignments.map((a, i) => ({ ...a, id: `r${i + 1}` }));
  const f = { ...facts, assignments };
  if (checkSchedule(f, assignments, 12).length) continue;
  if (!assignments.some((a) => a.judgeId === "rahul" && a.teamId === "t14")) continue;

  let good = true;
  for (const priya of ["priya-n", "priya-m"]) {
    const g = without(f, ["anjali", "karthik", priya]);
    const direct = await solve(g, { strategy: "direct" });
    const wide = await solve(g, { strategy: "reshuffle" });
    console.log(seed, priya, direct.status, wide.status, wide.status === "solved" ? wide.metrics : "");
    good &&= direct.status === "impossible" && wide.status === "solved" && !checkSchedule(g, wide.assignments, 12).length;
  }
  if (!good) continue;
  writeFileSync("src/lib/seed-schedule.json", JSON.stringify(assignments.sort((a, b) => a.slot - b.slot), null, 0));
  console.log("saved seed", seed);
  process.exit(0);
}
console.error("no suitable schedule found");
process.exit(1);
