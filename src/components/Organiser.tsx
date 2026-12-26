"use client";
import Link from "next/link";
import { useState } from "react";
import { coverage, slotTime } from "@/lib/schedule";
import { Board } from "./Board";
import { Desk, Messages } from "./Desk";
import { useEvent } from "./useEvent";

export function Organiser({ id }: { id: string }) {
  const { event, modelReady, error, busy, act } = useEvent(id);
  const [showCurrent, setShowCurrent] = useState(false);
  if (!event) return <main className="center"><p>{error || "Opening the event"}</p><Link href="/">Home page</Link></main>;

  const w = event.run?.waiting;
  const plan = w?.kind === "approval" ? event.plans.find((p) => p.id === w.planId)! : null;
  const { covered } = coverage(event);
  const done = event.assignments.filter((a) => a.status === "done").length;
  const over = event.currentSlot > event.slotCount;

  return (
    <main className="organiser">
      <header className="top">
        <div>
          <Link href="/" className="brand">FairShift</Link>
          <h1>{event.name}</h1>
        </div>
        <p className="score" data-bad={covered < event.teams.length || undefined}>
          <strong>{covered} of {event.teams.length}</strong> teams will get all {event.requiredReviews} reviews
          <span>{done} of {event.teams.length * event.requiredReviews} reviews finished</span>
        </p>
        <div className="row">
          <details className="menu">
            <summary className="button plain">Judge screens</summary>
            <ul>{event.judges.map((j) => <li key={j.id}><a href={`/event/${id}/judge/${j.id}`} target="_blank" rel="noreferrer">{j.name}</a></li>)}</ul>
          </details>
          <button className="button plain" disabled={busy || over} onClick={() => act("nextSlot")}>{over ? "Judging is over" : `Finish the ${slotTime(event, event.currentSlot)} slot`}</button>
          <button className="button plain" disabled={busy} onClick={() => act("reset")}>Reset demo</button>
        </div>
      </header>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="work">
        <div className="schedule">
          {plan && (
            <div className="switch" role="group" aria-label="Which schedule to show">
              <button aria-pressed={!showCurrent} onClick={() => setShowCurrent(false)}>Proposed</button>
              <button aria-pressed={showCurrent} onClick={() => setShowCurrent(true)}>Current</button>
              <span>{showCurrent ? "What judges see right now" : "Cards with white edges would move. Nothing has changed yet."}</span>
            </div>
          )}
          <Board event={event} plan={plan && !showCurrent ? plan : null} />
        </div>
        <Desk event={event} act={act} busy={busy} modelReady={modelReady} />
        <Messages event={event} act={act} busy={busy} />
      </div>
    </main>
  );
}
