import { describe, expect, it } from "vitest";
import seed from "@/lib/seed-schedule.json";
import { CONFLICTS, JUDGES, TEAMS } from "@/lib/roster";
import { checkSchedule } from "@/lib/check";
import { brokenAssignments, coverage, type Facts } from "@/lib/schedule";
import { solve } from "@/lib/solver";
import type { Assignment } from "@/lib/types";

const opening = (): Facts => ({
  judges: structuredClone(JUDGES), teams: TEAMS, conflicts: [...CONFLICTS], assignments: seed as Assignment[],
  currentSlot: 5, slotCount: 12, requiredReviews: 3,
});
const leave = (f: Facts, ids: string[], slot = 5) => {
  for (const j of f.judges) if (ids.includes(j.id)) j.leavesAtSlot = slot;
  return f;
};
const recuse = (f: Facts) => (f.conflicts.push({ judgeId: "rahul", teamId: "t14", reason: "Mentored" }), f);

describe("opening schedule", () => {
  it("is valid with 32 of 72 reviews finished", () => {
    const f = opening();
    expect(checkSchedule(f, f.assignments, 12)).toEqual([]);
    expect(f.assignments.filter((a) => a.status === "done")).toHaveLength(32);
    expect(coverage(f)).toMatchObject({ covered: 24, missing: 0 });
  });
});

describe("repairs", () => {
  it("moves nothing when nothing is wrong", async () => {
    const r = await solve(opening(), { strategy: "reshuffle" });
    expect(r.status === "solved" && r.changes).toEqual([]);
  });

  it("handles a lone recusal", async () => {
    const f = recuse(opening());
    expect(brokenAssignments(f)).toHaveLength(1);
    const r = await solve(f, { strategy: "reshuffle" });
    if (r.status !== "solved") throw new Error(r.status);
    expect(checkSchedule(f, r.assignments, 12)).toEqual([]);
  });

  it.each(["priya-n", "priya-m"])("needs a reshuffle when Anjali, Karthik and %s leave", async (priya) => {
    const f = recuse(leave(opening(), ["anjali", "karthik", priya]));
    expect((await solve(f, { strategy: "direct" })).status).toBe("impossible");
    const r = await solve(f, { strategy: "reshuffle" });
    if (r.status !== "solved") throw new Error(r.status);
    expect(checkSchedule(f, r.assignments, 12)).toEqual([]);
    expect(r.metrics.spareSlots).toBe(0);
  });

  it("proves four judges cannot finish on time, and that two extra slots fix it", async () => {
    const f = leave(opening(), ["anjali", "karthik", "priya-n", "priya-m"]);
    const r = await solve(f, { strategy: "reshuffle" });
    expect(r).toMatchObject({ status: "impossible" });
    expect(r.status === "impossible" && r.reason).toContain("40 reviews are still needed but the remaining judges have only 32");
    const longer = await solve(f, { strategy: "reshuffle", extraSlots: 2 });
    if (longer.status !== "solved") throw new Error(longer.status);
    expect(checkSchedule(f, longer.assignments, 14)).toEqual([]);
  });

  it("respects a judge who leaves partway", async () => {
    const f = leave(opening(), ["farah"], 8);
    const r = await solve(f, { strategy: "reshuffle" });
    if (r.status !== "solved") throw new Error(r.status);
    expect(r.assignments.every((a) => a.judgeId !== "farah" || a.slot < 8)).toBe(true);
  });
});

describe("independent check", () => {
  const f = opening();
  const next = f.assignments.findIndex((a) => a.status === "scheduled");
  const edit = (i: number, patch: Partial<Assignment>) => f.assignments.map((a, k) => (k === i ? { ...a, ...patch } : a));
  it("catches altered history, missing reviews and unavailable judges", () => {
    expect(checkSchedule(f, edit(0, { slot: 9 }), 12).join()).toContain("altered");
    expect(checkSchedule(f, f.assignments.slice(0, -1), 12).join()).toContain("instead of 3");
    expect(checkSchedule(f, edit(next, { judgeId: "meera" }), 12).join()).toContain("not judging today");
    expect(checkSchedule(f, edit(next, { slot: 2 }), 12).join()).toContain("outside the remaining slots");
  });
});
