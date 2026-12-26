import "server-only";
import { newId } from "../event";
import { load, mutate, type Saved } from "../store";
import type { ChatMessage, EventState, ToolCall, Waiting } from "../types";
import { callModel, ModelBusy, ModelError } from "./model";
import { nextMove } from "./rehearsal";
import { ToolError, TOOLS, type Args } from "./tools";

const LEASE_MS = 65_000;
const MAX_TURNS = 40;
/** Keeps a public demo link from running up a bill. Resetting starts a new event. */
const MAX_MODEL_TURNS = 120;
const MAX_RETRIES = 5;

/**
 * Moves the agent forward by one decision. The browser calls this repeatedly, so a run
 * survives reloads and serverless time limits. The lease stops two screens doing it at once.
 */
export async function step(id: string): Promise<Saved> {
  const lease = Date.now() + LEASE_MS;
  const { saved, result: mine } = await mutate(id, (s) => {
    const run = s.run;
    if (!run || run.status !== "running" || run.leaseUntil > Date.now()) return false;
    const fresh = s.messages.filter((m) => !m.seen);
    if (fresh.length) {
      const lines = fresh.map((m) => `- From ${m.from}${m.judgeId ? ` (judge id ${m.judgeId})` : ""}: ${JSON.stringify(m.text)}`);
      run.transcript.push({ role: "user", content: `New messages at the exhibition:\n${lines.join("\n")}` });
      for (const m of fresh) Object.assign(m, { seen: true, runId: run.id });
    }
    if (run.turns >= MAX_TURNS || (run.mode === "model" && s.modelTurns >= MAX_MODEL_TURNS)) {
      run.status = "failed";
      run.error = "The agent used up its steps for this event. The schedule is unchanged since the last approval.";
      return false;
    }
    run.turns++;
    if (run.mode === "model") s.modelTurns++;
    run.leaseUntil = lease;
    return true;
  });
  if (!mine) return saved;

  const holds = (s: EventState) => s.run?.leaseUntil === lease;
  try {
    const run = saved.state.run!;
    const reply = run.mode === "model" ? await callModel(run.transcript) : rehearse(saved.state);
    const assistant: ChatMessage = { role: "assistant", content: reply.content, ...(reply.tool_calls.length && { tool_calls: reply.tool_calls }) };
    // One save for the whole turn, so the transcript never holds a call without its result.
    return (
      await mutate(id, async (s) => {
        if (!holds(s)) return;
        s.run!.transcript.push(assistant);
        if (!reply.tool_calls.length) {
          s.run!.status = "done";
          s.run!.summary = reply.content;
        }
        for (const call of reply.tool_calls) await execute(s, call);
        Object.assign(s.run!, { leaseUntil: 0, retries: 0 });
      })
    ).saved;
  } catch (e) {
    if (!(e instanceof ModelError)) console.error("agent step failed", e);
    const error = e instanceof ModelError ? e.message : "Something went wrong while the agent was working";
    await mutate(id, (s) => {
      if (!holds(s)) return;
      const tries = s.run!.retries ?? 0;
      if (e instanceof ModelBusy && tries < MAX_RETRIES) {
        // Keep the run going and hold the lease until the next try, so no request sits open waiting.
        const wait = Math.min(Math.max(e.retryAfterMs, 2000 * 2 ** tries), 65_000);
        Object.assign(s.run!, { retries: tries + 1, leaseUntil: Date.now() + wait, turns: s.run!.turns - 1 });
        return;
      }
      Object.assign(s.run!, { status: "failed", error, leaseUntil: 0, retries: 0 });
    });
    return load(id);
  }
}

function rehearse(s: EventState): { content: string | null; tool_calls: ToolCall[] } {
  const next = nextMove(s);
  if ("say" in next) return { content: next.say, tool_calls: [] };
  return { content: null, tool_calls: [{ id: `call_${newId()}`, type: "function", function: { name: next.tool, arguments: JSON.stringify(next.args) } }] };
}

async function execute(s: EventState, call: ToolCall) {
  const run = s.run!;
  const answer = (data: unknown) => run.transcript.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(data) });
  if (run.waiting) return void answer({ error: "Skipped, because the agent is waiting for a person. Call it again afterwards if you still need it." });
  const started = performance.now();
  try {
    const tool = Object.hasOwn(TOOLS, call.function.name) ? TOOLS[call.function.name] : null;
    if (!tool) throw new ToolError(`There is no tool called ${call.function.name}`);
    let args: Args;
    try {
      args = JSON.parse(call.function.arguments || "{}") ?? {};
    } catch {
      throw new ToolError("The arguments were not valid JSON");
    }
    const r = await tool.run(s, args);
    run.steps.push({ id: newId(), tool: call.function.name, title: r.title, detail: r.detail, outcome: r.outcome ?? "ok", ms: Math.round(performance.now() - started) });
    if (r.wait) {
      run.waiting = { ...r.wait, callId: call.id } as Waiting;
      run.status = "waiting";
    } else answer(r.data);
  } catch (e) {
    if (!(e instanceof ToolError)) throw e;
    run.steps.push({ id: newId(), tool: call.function.name, title: "Corrected itself", detail: e.message, outcome: "info", ms: Math.round(performance.now() - started) });
    answer({ error: e.message });
  }
}
