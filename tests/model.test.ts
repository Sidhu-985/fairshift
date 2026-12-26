import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import * as ev from "@/lib/event";
import { step } from "@/lib/agent/step";
import { create, mutate } from "@/lib/store";

const home = process.cwd();
const dir = await mkdtemp(path.join(tmpdir(), "fairshift-"));
process.chdir(dir);
afterAll(async () => { process.chdir(home); await rm(dir, { recursive: true }); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

let id: string;
beforeEach(async () => {
  vi.stubEnv("LLM_API_KEY", "test");
  vi.stubEnv("LLM_MODEL", "fake");
  vi.stubEnv("LLM_BASE_URL", "http://fake.test/v1/");
  vi.spyOn(console, "error").mockImplementation(() => {});
  id = crypto.randomUUID();
  await create(ev.newEvent(id));
  await mutate(id, (s) => { s.run = ev.newRun("model"); });
});
const call = (cid: string, name: string, args: unknown) => ({ id: cid, type: "function", function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) } });
const say = (message: object) => Response.json({ choices: [{ message }] });

it("sends messages and tools, and answers every tool call exactly once", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(say({ content: null, tool_calls: [
      call("a", "record_unavailable", { judge: "Priya" }),
      call("b", "delete_everything", {}),
      call("c", "make_plan", "{broken"),
      call("d", "ask_organiser", { question: "Which Priya?", options: ["Priya Nair", "Priya Menon"] }),
      call("e", "get_event_status", {}),
    ] }))
    .mockResolvedValueOnce(say({ content: "Nothing more to do." }));
  vi.stubGlobal("fetch", fetch);

  let { state } = await step(id);
  expect(fetch.mock.calls[0][0]).toBe("http://fake.test/v1/chat/completions");
  const sent = JSON.parse(fetch.mock.calls[0][1].body);
  expect(sent.messages.at(-1).content).toContain("family emergency");
  expect(sent.tools.map((t: { function: { name: string } }) => t.function.name)).not.toContain("approve_plan");
  expect(state.run!.waiting).toMatchObject({ kind: "organiser", callId: "d" });
  expect(state.judges.every((j) => j.leavesAtSlot === null)).toBe(true);

  await mutate(id, (s) => ev.answerQuestion(s, "Priya Nair"));
  ({ state } = await step(id));
  expect(state.run).toMatchObject({ status: "done", summary: "Nothing more to do." });
  const answered = state.run!.transcript.flatMap((m) => (m.role === "tool" ? [m.tool_call_id] : [])).sort();
  expect(answered).toEqual(["a", "b", "c", "d", "e"]);
});

it("stops cleanly when the provider refuses, and can carry on afterwards", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("no", { status: 401 })));
  let { state } = await step(id);
  expect(state.run).toMatchObject({ status: "failed", error: "The AI model rejected the API key", leaseUntil: 0 });
  await mutate(id, (s) => { Object.assign(s.run!, { status: "running", mode: "rehearsal", error: null }); });
  ({ state } = await step(id));
  expect(state.run!.steps[0].tool).toBe("get_event_status");
});

it("waits and tries again when the model is busy, then carries on", async () => {
  const busy = new Response('[{"error":{"details":[{"retryDelay":"17s"}]}}]', { status: 429 });
  const fetch = vi.fn().mockResolvedValueOnce(busy).mockResolvedValueOnce(say({ content: "All set." }));
  vi.stubGlobal("fetch", fetch);
  let { state } = await step(id);
  expect(state.run).toMatchObject({ status: "running", retries: 1, turns: 0 });
  expect(state.run!.leaseUntil - Date.now()).toBeGreaterThan(15_000);
  await step(id);
  expect(fetch).toHaveBeenCalledTimes(1);
  await mutate(id, (s) => { s.run!.leaseUntil = 0; });
  ({ state } = await step(id));
  expect(state.run).toMatchObject({ status: "done", retries: 0 });
});

it("gives up on a daily limit at once, and on a busy model after five retries", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response('{"quotaId":"GenerateRequestsPerDayPerProject"}', { status: 429 })));
  expect((await step(id)).state.run).toMatchObject({ status: "failed", error: "The AI model has reached its limit for today" });
  await mutate(id, (s) => { s.run = ev.newRun("model"); });
  const fetch = vi.fn().mockImplementation(async () => new Response("", { status: 503 }));
  vi.stubGlobal("fetch", fetch);
  for (let i = 0; i < 6; i++) { await mutate(id, (s) => { s.run!.leaseUntil = 0; }); await step(id); }
  expect(fetch).toHaveBeenCalledTimes(6);
  expect((await step(id)).state.run!.status).toBe("failed");
});

it("will not send a rejected schedule again without talking to the organiser", async () => {
  let n = 0;
  const turn = (name: string, args: unknown) => say({ content: null, tool_calls: [call(`t${n++}`, name, args)] });
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const go = async (name: string, args: unknown) => { fetch.mockResolvedValueOnce(turn(name, args)); return (await step(id)).state; };
  await go("record_conflict", { judge: "rahul", team: "14", reason: "mentor" });
  await go("make_plan", { strategy: "reshuffle" });
  let s = await go("propose_plan", { plan_id: "P1", explanation: "One swap." });
  expect(s.run!.waiting?.kind).toBe("approval");
  await mutate(id, (x) => ev.rejectPlan(x, "P1", "More spare slots"));
  await go("make_plan", { strategy: "reshuffle" });
  s = await go("propose_plan", { plan_id: "P2", explanation: "One swap." });
  expect(s.run!.waiting).toBeNull();
  expect(s.run!.steps.at(-1)!.detail).toContain("just rejected");
  await go("ask_organiser", { question: "No reserves are left. Use this plan?" });
  await mutate(id, (x) => ev.answerQuestion(x, "Yes"));
  s = await go("propose_plan", { plan_id: "P2", explanation: "One swap." });
  expect(s.run!.waiting?.kind).toBe("approval");
});

it("takes a reserve judge who is away off the list", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(say({ content: null, tool_calls: [
    call("a", "record_unavailable", { judge: "Meera Joshi" }),
    call("b", "ask_reserve_judge", { judge: "Meera Joshi", message: "Hello" }),
  ] })));
  const { state } = await step(id);
  expect(state.run!.waiting).toBeNull();
  expect(state.requests).toHaveLength(0);
});
