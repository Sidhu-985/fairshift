import { modelReady } from "@/lib/agent/model";
import * as ev from "@/lib/event";
import { guard, reply } from "@/lib/http";
import { mutate } from "@/lib/store";
import type { EventState } from "@/lib/types";

type Body = Record<string, unknown>;
const text = (b: Body, k: string) => (typeof b[k] === "string" ? (b[k] as string) : "");

const actions: Record<string, (s: EventState, b: Body) => void> = {
  start(s, b) {
    if (s.run && (s.run.status === "running" || s.run.status === "waiting")) throw new ev.Refused("The agent is already working");
    const mode = b.rehearsal === true || !modelReady() ? "rehearsal" : "model";
    // After a failure, carry on from the same point instead of starting over.
    if (s.run?.status === "failed") Object.assign(s.run, { status: "running", error: null, mode, turns: 0, leaseUntil: 0 });
    else s.run = ev.newRun(mode);
  },
  message(s, b) {
    const judge = s.judges.find((j) => j.id === text(b, "judgeId"));
    ev.addMessage(s, judge?.name ?? "Organiser", judge?.id ?? null, text(b, "text"));
  },
  answer: (s, b) => ev.answerQuestion(s, text(b, "text")),
  approve: (s, b) => ev.approvePlan(s, text(b, "planId")),
  reject: (s, b) => ev.rejectPlan(s, text(b, "planId"), text(b, "text")),
  request(s, b) {
    const r = text(b, "reply");
    if (r !== "accepted" && r !== "declined" && r !== "withdrawn") throw new ev.Refused("Choose a reply");
    ev.replyToRequest(s, text(b, "requestId"), r, text(b, "text"));
  },
  finishReview: (s, b) => ev.finishReview(s, text(b, "judgeId"), text(b, "assignmentId")),
  nextSlot: (s) => ev.nextSlot(s),
  reset: (s) => void Object.assign(s, ev.newEvent(s.id)),
};

export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) =>
  guard(async () => {
    const body = (await req.json().catch(() => ({}))) as Body;
    const name = text(body, "action");
    if (!Object.hasOwn(actions, name)) throw new ev.Refused("Unknown action");
    return reply((await mutate((await params).id, (s) => actions[name](s, body))).saved);
  });
