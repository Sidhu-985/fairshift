"use client";
import { useEffect, useRef, useState } from "react";
import type { EventView } from "@/lib/event";
import { coverage, slotTime } from "@/lib/schedule";
import type { Act } from "./useEvent";

type Props = { event: EventView; act: Act; busy: boolean; modelReady: boolean };

/** The organiser's side panel: what needs an answer, what the agent did, what people said. */
export function Desk(props: Props) {
  const { event } = props;
  const log = useRef<HTMLOListElement>(null);
  const steps = event.run?.steps ?? [];
  useEffect(() => {
    // Newer browsers return a promise here, which must not become the effect's clean-up.
    void log.current?.scrollTo({ top: log.current.scrollHeight, behavior: "smooth" });
  }, [steps.length]);
  return (
    <aside className="desk">
      <div className="now" aria-live="polite"><Now key={event.run?.waiting?.callId ?? event.run?.status ?? "idle"} {...props} /></div>
      {steps.length > 0 && (
        <section>
          <h2>What the agent did</h2>
          {event.run?.mode === "rehearsal" && <p className="quiet">Rehearsal mode: fixed rules choose each step. The tools, solver and checks are the real ones.</p>}
          <ol className="log" ref={log}>
            {steps.map((s) => (
              <li key={s.id} data-outcome={s.outcome}>
                <strong>{s.title}</strong>
                <span>{s.detail}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </aside>
  );
}

function Now({ event, act, busy, modelReady }: Props) {
  const [text, setText] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const run = event.run;
  const w = run?.waiting;
  const unread = event.messages.filter((m) => !m.seen).length;
  const input = (label: string) => <label>{label}<input value={text} onChange={(e) => setText(e.target.value)} maxLength={300} /></label>;

  if (w?.kind === "organiser")
    return (
      <form onSubmit={(e) => { e.preventDefault(); act("answer", { text }); }}>
        <h2>{w.question}</h2>
        {w.options.length > 0 && <div className="row">{w.options.map((o) => <button type="button" className="button" key={o} disabled={busy} onClick={() => act("answer", { text: o })}>{o}</button>)}</div>}
        {input(w.options.length ? "Or type an answer" : "Your answer")}
        <button className="button plain" disabled={busy || !text.trim()}>Send answer</button>
      </form>
    );

  if (w?.kind === "judge") {
    const judge = event.judges.find((j) => j.id === w.judgeId)!;
    return (
      <>
        <h2>Waiting for {judge.name}</h2>
        <blockquote>{event.requests.find((r) => r.id === w.requestId)?.text}</blockquote>
        <p className="quiet">In this demo you can answer for them on their own screen.</p>
        <div className="row">
          <a className="button" href={`/event/${event.id}/judge/${judge.id}`} target="_blank" rel="noreferrer">Open {judge.name.split(" ")[0]}’s screen</a>
          <button className="button plain" disabled={busy} onClick={() => act("request", { requestId: w.requestId, reply: "withdrawn" })}>Stop waiting</button>
        </div>
      </>
    );
  }

  if (w?.kind === "approval") {
    const plan = event.plans.find((p) => p.id === w.planId)!;
    const m = plan.metrics;
    const extra = plan.slotCount - event.slotCount;
    const judge = (id: string) => event.judges.find((j) => j.id === id)!.name;
    return (
      <form onSubmit={(e) => { e.preventDefault(); act("reject", { planId: plan.id, text }); }}>
        <h2>Approve this plan?</h2>
        <p>{plan.explanation}</p>
        {extra > 0 && <p className="warn">Finishes {extra * event.slotMinutes} minutes later than planned</p>}
        <dl className="facts">
          <div><dt>Teams covered</dt><dd>{coverage(event).covered} now, {m.covered} after</dd></div>
          <div><dt>Free judge slots left</dt><dd>{m.spareSlots}</dd></div>
          <div><dt>Upcoming reviews per judge</dt><dd>{m.lightest === m.busiest ? m.busiest : `${m.lightest} to ${m.busiest}`}</dd></div>
          <div><dt>Outside a judge’s field</dt><dd>{m.outsideExpertise}</dd></div>
          <div><dt>Independent rule check</dt><dd>Passed</dd></div>
        </dl>
        <details>
          <summary>See all {plan.changes.length} moves</summary>
          <ul className="moves">
            {plan.changes.map((c) => {
              const t = event.teams.find((x) => x.id === c.teamId)!;
              return (
                <li key={c.assignmentId}>
                  <strong>{t.number} {t.name}</strong>
                  <span><s>{judge(c.fromJudgeId)}, {slotTime(event, c.fromSlot)}</s> {judge(c.toJudgeId)}, {slotTime(event, c.toSlot)}</span>
                </li>
              );
            })}
          </ul>
        </details>
        {rejecting ? (
          <>
            {input("What should change?")}
            <div className="row">
              <button className="button danger" disabled={busy}>Reject plan</button>
              <button type="button" className="button plain" onClick={() => setRejecting(false)}>Back</button>
            </div>
          </>
        ) : (
          <div className="row">
            <button type="button" className="button" disabled={busy} onClick={() => act("approve", { planId: plan.id })}>Approve plan</button>
            <button type="button" className="button plain" onClick={() => setRejecting(true)}>Reject plan</button>
          </div>
        )}
      </form>
    );
  }

  if (run?.status === "running")
    return (
      <>
        <h2 className="working">{run.retries ? "Waiting for the AI model" : "Working on it"}</h2>
        {!!run.retries && <p className="quiet">It is busy right now. The agent will try again by itself and carry on from here.</p>}
      </>
    );
  if (run?.status === "failed")
    return (
      <>
        <h2>The agent stopped</h2>
        <p>{run.error}. Nothing was changed without your approval.</p>
        <div className="row">
          <button className="button" disabled={busy} onClick={() => act("start")}>Try again</button>
          {run.mode === "model" && <button className="button plain" disabled={busy} onClick={() => act("start", { rehearsal: true })}>Continue in rehearsal mode</button>}
        </div>
      </>
    );
  if (unread > 0)
    return (
      <>
        <h2>{unread === 1 ? "1 new message" : `${unread} new messages`}</h2>
        <p>{run ? "The agent can check whether this changes the schedule." : "Some judges are leaving in the middle of the exhibition. The agent can read these and repair the schedule."}</p>
        <button className="button" disabled={busy} onClick={() => act("start")}>Start the agent</button>
        {!modelReady && <p className="quiet">No AI model is connected, so this will run in rehearsal mode.</p>}
      </>
    );
  if (run?.status === "done") return <><h2>Done</h2><p>{run.summary}</p></>;
  return <><h2>All quiet</h2><p>Write a message below if something changes.</p></>;
}

export function Messages({ event, act, busy }: Omit<Props, "modelReady">) {
  const [text, setText] = useState("");
  return (
    <section className="inbox">
      <h2>Messages</h2>
      <form className="compose" onSubmit={async (e) => { e.preventDefault(); if (await act("message", { text })) setText(""); }}>
        <label>Tell the agent what happened<textarea rows={2} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} placeholder="Farah has to leave at 11:20" /></label>
        <button className="button plain" disabled={busy || !text.trim()}>Send message</button>
      </form>
      <ul className="messages">
        {[...event.messages].reverse().map((m) => (
          <li key={m.id} data-new={!m.seen || undefined}>
            <strong>{m.from}</strong> <time>{m.at}</time>
            <p>{m.text}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
