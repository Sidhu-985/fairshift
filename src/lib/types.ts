export type Category = "health" | "farming" | "campus" | "energy";

export type Judge = {
  id: string;
  name: string;
  role: string;
  expertise: Category[];
  /** reserve judges are on call and only count once they accept */
  status: "active" | "reserve" | "declined";
  /** first slot the judge can no longer take. null means they stay to the end */
  leavesAtSlot: number | null;
  /** first slot the judge can take */
  fromSlot: number;
};

export type Team = { id: string; number: number; name: string; category: Category; table: string };

export type Conflict = { judgeId: string; teamId: string; reason: string };

export type Assignment = {
  id: string;
  judgeId: string;
  teamId: string;
  slot: number;
  status: "scheduled" | "done";
};

export type Message = {
  id: string;
  from: string;
  judgeId: string | null;
  text: string;
  at: string;
  /** set once the agent has been given the message */
  seen: boolean;
  /** the run that dealt with it */
  runId?: string;
};

export type CoverRequest = {
  id: string;
  judgeId: string;
  text: string;
  status: "pending" | "accepted" | "declined" | "withdrawn";
  reply: string | null;
};

export type Notice = { id: string; judgeId: string; text: string };

export type Strategy = "direct" | "reshuffle";

export type PlanChange = {
  assignmentId: string;
  teamId: string;
  fromJudgeId: string;
  fromSlot: number;
  toJudgeId: string;
  toSlot: number;
};

export type Plan = {
  id: string;
  strategy: Strategy;
  scheduleRev: number;
  slotCount: number;
  assignments: Assignment[];
  changes: PlanChange[];
  problems: string[];
  metrics: PlanMetrics;
  status: "draft" | "proposed" | "approved" | "rejected" | "stale";
  explanation: string | null;
};

export type PlanMetrics = {
  covered: number;
  moved: number;
  spareSlots: number;
  busiest: number;
  lightest: number;
  outsideExpertise: number;
  solveMs: number;
};

export type Step = {
  id: string;
  tool: string;
  title: string;
  detail: string;
  outcome: "ok" | "failed" | "waiting" | "info";
  ms: number;
};

export type Waiting =
  | { kind: "organiser"; callId: string; question: string; options: string[] }
  | { kind: "judge"; callId: string; requestId: string; judgeId: string }
  | { kind: "approval"; callId: string; planId: string };

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export type Run = {
  id: string;
  mode: "model" | "rehearsal";
  status: "running" | "waiting" | "done" | "failed";
  waiting: Waiting | null;
  steps: Step[];
  transcript: ChatMessage[];
  turns: number;
  leaseUntil: number;
  /** failed attempts in a row at the current model call. The next try waits for leaseUntil */
  retries?: number;
  summary: string | null;
  error: string | null;
};

export type EventState = {
  id: string;
  name: string;
  /** minutes after midnight of slot 1 */
  startMinutes: number;
  slotMinutes: number;
  slotCount: number;
  /** the slot happening now. 1-based */
  currentSlot: number;
  requiredReviews: number;
  judges: Judge[];
  teams: Team[];
  conflicts: Conflict[];
  assignments: Assignment[];
  messages: Message[];
  requests: CoverRequest[];
  notices: Notice[];
  plans: Plan[];
  run: Run | null;
  /** goes up whenever anything a plan depends on changes */
  scheduleRev: number;
  modelTurns: number;
};
