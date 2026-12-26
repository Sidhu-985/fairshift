import loadHighs from "highs";
import type { Assignment, PlanChange, PlanMetrics, Strategy } from "./types";
import { brokenReason, capacity, hasConflict, openSlots, type Facts } from "./schedule";

export type SolveResult =
  | { status: "solved"; assignments: Assignment[]; changes: PlanChange[]; metrics: PlanMetrics }
  | { status: "impossible"; reason: string; ms: number }
  | { status: "timeout"; ms: number };

/** Cost of one placement, compared with the schedule people already have. */
const COST = { sameReview: 0, sameJudgeNewSlot: 3, newJudge: 10, outsideExpertise: 2, busiestJudge: 4 };

export async function solve(
  f: Facts,
  opts: { strategy: Strategy; extraSlots?: number; jitter?: () => number; timeLimit?: number },
): Promise<SolveResult> {
  const started = performance.now();
  const ms = () => Math.round(performance.now() - started);
  const slotCount = f.slotCount + (opts.extraSlots ?? 0);

  const cap = capacity(f, slotCount);
  if (cap.spare < 0)
    return {
      status: "impossible",
      reason: `${cap.needed} reviews are still needed but the remaining judges have only ${cap.slots} open slots`,
      ms: ms(),
    };

  const done = f.assignments.filter((a) => a.status === "done");
  const future = f.assignments.filter((a) => a.status === "scheduled");
  // "direct" leaves every healthy booking alone: another judge must step in at the same time.
  const pinned = opts.strategy === "direct" ? future.filter((a) => !brokenReason(f, a)) : [];
  const fixed = [...done, ...pinned];

  type Var = { name: string; judgeId: string; teamId: string; slot: number; cost: number };
  const vars: Var[] = [];
  const byTeam = new Map<string, string[]>();
  const byPair = new Map<string, string[]>();
  const byJudgeSlot = new Map<string, string[]>();
  const byTeamSlot = new Map<string, string[]>();
  const byJudge = new Map<string, string[]>();
  const push = (m: Map<string, string[]>, k: string, v: string) => void (m.get(k)?.push(v) ?? m.set(k, [v]));

  for (const j of f.judges) {
    const slots = openSlots(f, j, slotCount).filter((s) => !fixed.some((a) => a.judgeId === j.id && a.slot === s));
    for (const t of f.teams) {
      if (hasConflict(f, j.id, t.id) || fixed.some((a) => a.judgeId === j.id && a.teamId === t.id)) continue;
      const old = future.find((a) => a.judgeId === j.id && a.teamId === t.id);
      for (const s of slots) {
        if (fixed.some((a) => a.teamId === t.id && a.slot === s)) continue;
        if (opts.strategy === "direct" && !future.some((a) => a.teamId === t.id && a.slot === s)) continue;
        const name = `x${vars.length}`;
        const cost =
          (old ? (old.slot === s ? COST.sameReview : COST.sameJudgeNewSlot) : COST.newJudge) +
          (j.expertise.includes(t.category) ? 0 : COST.outsideExpertise) +
          (opts.jitter?.() ?? 0);
        vars.push({ name, judgeId: j.id, teamId: t.id, slot: s, cost });
        push(byTeam, t.id, name);
        push(byPair, `${j.id}/${t.id}`, name);
        push(byJudgeSlot, `${j.id}/${s}`, name);
        push(byTeamSlot, `${t.id}/${s}`, name);
        push(byJudge, j.id, name);
      }
    }
  }

  const rows: string[] = [];
  for (const t of f.teams) {
    const need = f.requiredReviews - fixed.filter((a) => a.teamId === t.id).length;
    const names = byTeam.get(t.id) ?? [];
    if (need <= 0) {
      if (names.length) rows.push(`${names.join(" + ")} = 0`);
      continue;
    }
    if (names.length < need)
      return { status: "impossible", reason: opts.strategy === "direct" ? `Nobody eligible is free at team ${t.number}'s original time` : `Team ${t.number} has no eligible judge left with a free slot`, ms: ms() };
    rows.push(`${names.join(" + ")} = ${need}`);
  }
  for (const m of [byPair, byJudgeSlot, byTeamSlot])
    for (const names of m.values()) if (names.length > 1) rows.push(`${names.join(" + ")} <= 1`);
  for (const [judgeId, names] of byJudge) {
    const already = pinned.filter((a) => a.judgeId === judgeId).length;
    rows.push(`${names.join(" + ")} - busiest <= ${-already}`);
  }

  let solution: Set<string>;
  if (vars.length === 0) solution = new Set();
  else {
    const lp = [
      "Minimize",
      ` obj: ${vars.filter((v) => v.cost > 0).map((v) => `${v.cost} ${v.name}`).concat(`${COST.busiestJudge} busiest`).join("\n + ")}`,
      "Subject To",
      ...rows.map((r, i) => ` c${i}: ${r.replaceAll(" + ", "\n + ")}`),
      "Binary",
      ...vars.map((v) => ` ${v.name}`),
      "End",
    ].join("\n");
    const highs = await loadHighs();
    const res = highs.solve(lp, { time_limit: opts.timeLimit ?? 8, mip_rel_gap: 0.02 });
    if (res.Status === "Infeasible")
      return {
        status: "impossible",
        reason:
          opts.strategy === "direct"
            ? "No set of judges can step in at the original times while every other booking stays put"
            : "No arrangement of the remaining judges and slots satisfies every rule",
        ms: ms(),
      };
    const columns = (res as { Columns?: Record<string, { Primal?: number }> }).Columns ?? {};
    solution = new Set(vars.filter((v) => (columns[v.name]?.Primal ?? 0) > 0.5).map((v) => v.name));
    // A time limit can still leave a usable answer; the caller checks it independently.
    if (res.Status !== "Optimal" && solution.size === 0) return { status: "timeout", ms: ms() };
  }

  const placed = vars.filter((v) => solution.has(v.name));
  const assignments = matchToOriginals(future, pinned, placed);
  const before = new Map(f.assignments.map((a) => [a.id, a]));
  const changes: PlanChange[] = [];
  for (const a of assignments) {
    const o = before.get(a.id);
    if (o && (o.judgeId !== a.judgeId || o.slot !== a.slot))
      changes.push({ assignmentId: a.id, teamId: a.teamId, fromJudgeId: o.judgeId, fromSlot: o.slot, toJudgeId: a.judgeId, toSlot: a.slot });
  }
  changes.sort((a, b) => a.toSlot - b.toSlot);

  const load = f.judges
    .filter((j) => openSlots(f, j, slotCount).length > 0)
    .map((j) => assignments.filter((a) => a.judgeId === j.id).length);
  const all = [...done, ...assignments];
  return {
    status: "solved",
    assignments: all,
    changes,
    metrics: {
      covered: f.teams.filter((t) => all.filter((a) => a.teamId === t.id).length === f.requiredReviews).length,
      moved: changes.length,
      spareSlots: cap.spare,
      busiest: Math.max(0, ...load),
      lightest: load.length ? Math.min(...load) : 0,
      outsideExpertise: assignments.filter((a) => {
        const j = f.judges.find((x) => x.id === a.judgeId)!;
        return !j.expertise.includes(f.teams.find((t) => t.id === a.teamId)!.category);
      }).length,
      solveMs: ms(),
    },
  };
}

/** Reuse the original review ids so each card on the board keeps its identity when it moves. */
function matchToOriginals(future: Assignment[], pinned: Assignment[], placed: { judgeId: string; teamId: string; slot: number }[]) {
  const left = future.filter((a) => !pinned.includes(a));
  const todo = [...placed];
  const out: Assignment[] = [...pinned];
  const take = (same: (a: Assignment, p: (typeof placed)[number]) => boolean) => {
    for (let i = todo.length - 1; i >= 0; i--) {
      const k = left.findIndex((a) => a.teamId === todo[i].teamId && same(a, todo[i]));
      if (k < 0) continue;
      out.push({ ...left[k], ...pick(todo[i]) });
      left.splice(k, 1);
      todo.splice(i, 1);
    }
  };
  take((a, p) => a.judgeId === p.judgeId && a.slot === p.slot);
  take((a, p) => a.judgeId === p.judgeId);
  take(() => true);
  for (const p of todo) out.push({ id: `r-${p.teamId}-${p.judgeId}`, status: "scheduled", ...pick(p) });
  return out;
}
const pick = (p: { judgeId: string; teamId: string; slot: number }) => ({ judgeId: p.judgeId, teamId: p.teamId, slot: p.slot });
