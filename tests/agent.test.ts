import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { checkSchedule } from "@/lib/check";
import * as ev from "@/lib/event";
import { step } from "@/lib/agent/step";
import { create, load, mutate } from "@/lib/store";
import type { EventState } from "@/lib/types";

const home = process.cwd();
const dir = await mkdtemp(path.join(tmpdir(), "fairshift-"));
process.chdir(dir);
afterAll(async () => { process.chdir(home); await rm(dir, { recursive: true }); });

let id: string;
beforeEach(async () => { id = crypto.randomUUID(); await create(ev.newEvent(id)); });
const act = (fn: (s: EventState) => void) => mutate(id, fn);
const go = async () => {
  for (let i = 0; i < 40; i++) { const { state } = await step(id); if (state.run!.status !== "running") return state; }
  throw new Error("agent never stopped");
};
const start = () => act((s) => { s.run = ev.newRun("rehearsal"); });
const toApproval = async () => {
  await start();
  await go();
  await act((s) => ev.answerQuestion(s, "Priya Nair"));
  let s = await go();
  while (s.run!.waiting?.kind === "judge") { const w = s.run!.waiting; await act((d) => ev.replyToRequest(d, w.requestId, "declined", "In class")); s = await go(); }
  return s;
};

describe("agent run in rehearsal mode", () => {
  it("asks which Priya, recovers from a declined request, and only changes the schedule on approval", async () => {
    await start();
    let s = await go();
    expect(s.run!.waiting).toMatchObject({ kind: "organiser", options: ["Priya Nair", "Priya Menon"] });
    await act((d) => ev.answerQuestion(d, "Priya Nair"));
    s = await go();
    expect(s.judges.filter((j) => j.leavesAtSlot !== null).map((j) => j.id).sort()).toEqual(["anjali", "karthik", "priya-n"]);
    expect(s.conflicts.some((c) => c.judgeId === "rahul" && c.teamId === "t14")).toBe(true);
    const w1 = s.run!.waiting as { requestId: string; judgeId: string };
    expect(w1.judgeId).toBe("meera");
    await act((d) => ev.replyToRequest(d, w1.requestId, "declined", "In class"));
    s = await go();
    const w2 = s.run!.waiting as { requestId: string; judgeId: string };
    expect(w2.judgeId).toBe("joseph");
    await act((d) => ev.replyToRequest(d, w2.requestId, "accepted", ""));
    const before = s.assignments;
    s = await go();
    expect(s.run!.waiting!.kind).toBe("approval");
    expect(s.assignments).toEqual(before);
    const planId = (s.run!.waiting as { planId: string }).planId;
    await act((d) => ev.approvePlan(d, planId));
    s = await go();
    expect(s.run!.status).toBe("done");
    expect(checkSchedule(s, s.assignments, s.slotCount)).toEqual([]);
    expect(s.assignments.some((a) => a.judgeId === "joseph")).toBe(true);
    await expect(act((d) => ev.approvePlan(d, planId))).rejects.toThrow("no longer waiting");
  });

  it("takes a plan back when news arrives before approval", async () => {
    let s = await toApproval();
    const planId = (s.run!.waiting as { planId: string }).planId;
    await act((d) => ev.addMessage(d, "Farah Khan", "farah", "I feel unwell and have to go"));
    await expect(act((d) => ev.approvePlan(d, planId))).rejects.toThrow("no longer waiting");
    s = await go();
    const plan = s.plans.at(-1)!;
    expect(s.run!.waiting!.kind).toBe("approval");
    expect(plan.slotCount).toBeGreaterThan(12);
  });

  it("handles two departures in one note, and does not ask old questions again", async () => {
    let s = await toApproval();
    await act((d) => ev.approvePlan(d, (d.run!.waiting as { planId: string }).planId));
    await go();
    await act((d) => ev.addMessage(d, "Organiser", null, "Farah and Neha have to leave"));
    await start();
    const before = (await load(id)).state.assignments;
    s = await go();
    expect(s.judges.filter((j) => j.leavesAtSlot !== null)).toHaveLength(5);
    // Three judges cannot cover 40 reviews even with four extra slots, and it says so.
    expect(s.run).toMatchObject({ status: "done", waiting: null });
    expect(s.run!.summary).toContain("need more judges");
    expect(s.assignments).toEqual(before);
  });

  it("understands a judge who leaves later", async () => {
    await act((d) => { d.messages = []; ev.addMessage(d, "Organiser", null, "Farah has to leave at 11:20"); });
    await start();
    const s = await go();
    expect(s.judges.find((j) => j.id === "farah")!.leavesAtSlot).toBe(9);
    expect(s.plans.at(-1)!.assignments.every((a) => a.judgeId !== "farah" || a.slot < 9)).toBe(true);
  });

  it("refuses a stale plan and leaves the schedule alone", async () => {
    const s = await toApproval();
    const planId = (s.run!.waiting as { planId: string }).planId;
    const a = s.assignments.find((x) => x.slot === 5 && x.judgeId === "neha")!;
    const { saved } = await act((d) => { ev.finishReview(d, "neha", a.id); ev.approvePlan(d, planId); });
    expect(saved.state.plans.find((p) => p.id === planId)!.status).toBe("stale");
    expect(saved.state.assignments.filter((x) => x.judgeId === "anjali" && x.status === "scheduled").length).toBeGreaterThan(0);
  });

  it("changes nothing when the organiser rejects", async () => {
    const s = await toApproval();
    await act((d) => ev.rejectPlan(d, (d.run!.waiting as { planId: string }).planId, "Too many moves"));
    const after = await go();
    expect(after.run!.status).toBe("done");
    expect(after.assignments).toEqual(s.assignments);
  });

  it("lets only one screen drive the agent at a time", async () => {
    await start();
    await Promise.all([step(id), step(id), step(id)]);
    const { state } = await load(id);
    expect(state.run!.steps.filter((x) => x.tool === "get_event_status")).toHaveLength(1);
  });
});
