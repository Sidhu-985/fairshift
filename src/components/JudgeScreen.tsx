"use client";
import { useState } from "react";
import { brokenReason, slotTime } from "@/lib/schedule";
import { useEvent } from "./useEvent";

export function JudgeScreen({ id, judgeId }: { id: string; judgeId: string }) {
  const { event, error, busy, act } = useEvent(id);
  const [note, setNote] = useState("");
  const [text, setText] = useState("");
  const [sent, setSent] = useState(false);
  const judge = event?.judges.find((j) => j.id === judgeId);
  if (!event || !judge) return <main className="center"><p>{event ? "This judge is not on the list for this event" : error || "Opening your list"}</p></main>;

  const request = event.requests.find((r) => r.judgeId === judgeId && r.status === "pending");
  const mine = event.assignments.filter((a) => a.judgeId === judgeId).sort((a, b) => a.slot - b.slot);
  const upcoming = mine.filter((a) => a.status === "scheduled" && !brokenReason(event, a));
  const done = mine.filter((a) => a.status === "done");
  const notices = event.notices.filter((n) => n.judgeId === judgeId);
  const team = (tid: string) => event.teams.find((t) => t.id === tid)!;
  const [first, ...rest] = upcoming;
  const answer = (reply: string) => act("request", { requestId: request!.id, reply, text: note });

  return (
    <main className="judge">
      <header>
        <p className="quiet">{event.name}</p>
        <h1>{judge.name}</h1>
      </header>
      {error && <p className="error" role="alert">{error}</p>}

      {request && (
        <section className="ask">
          <h2>Can you join the judging today?</h2>
          <p>{request.text}</p>
          <label>Add a note (optional)<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="I have a class until 1" /></label>
          <div className="row">
            <button className="button" disabled={busy} onClick={() => answer("accepted")}>I can join</button>
            <button className="button plain" disabled={busy} onClick={() => answer("declined")}>I can’t today</button>
          </div>
        </section>
      )}
      {!request && judge.status === "reserve" && <p>You are on call. If the organisers need you, a request will show up here.</p>}
      {!request && judge.status === "declined" && <p>Thanks for letting us know. You are not needed today.</p>}

      {notices.length > 0 && (
        <section className="notices" aria-live="polite">
          <h2>Your list changed</h2>
          <ul>{notices.map((n) => <li key={n.id}>{n.text}</li>)}</ul>
        </section>
      )}

      {judge.status === "active" && (
        <>
          {first ? (
            <section className="next" data-category={team(first.teamId).category}>
              <p>{first.slot === event.currentSlot ? "Now" : `Next, at ${slotTime(event, first.slot)}`}</p>
              <h2><span>{team(first.teamId).number}</span> {team(first.teamId).name}</h2>
              <p>Table {team(first.teamId).table}</p>
              {first.slot === event.currentSlot && <button className="button" disabled={busy} onClick={() => act("finishReview", { judgeId, assignmentId: first.id })}>Mark as reviewed</button>}
            </section>
          ) : (
            <p>{judge.leavesAtSlot !== null ? "You are marked as gone for today. Thank you for judging." : judge.fromSlot > event.currentSlot ? "Thanks for joining. Your list appears here once the organiser approves it." : "You have no reviews left."}</p>
          )}
          {rest.length > 0 && (
            <section>
              <h2>After that</h2>
              <ol className="queue">
                {rest.map((a) => <li key={a.id}><time>{slotTime(event, a.slot)}</time><i data-category={team(a.teamId).category}>{team(a.teamId).number}</i><span>{team(a.teamId).name}</span><span>Table {team(a.teamId).table}</span></li>)}
              </ol>
            </section>
          )}
          {done.length > 0 && <p className="quiet">Reviewed so far: {done.map((a) => `${team(a.teamId).number} ${team(a.teamId).name}`).join(", ")}</p>}
          <form onSubmit={async (e) => { e.preventDefault(); if (await act("message", { judgeId, text })) { setText(""); setSent(true); } }}>
            <label>Need to leave, or know one of these teams?<textarea rows={2} maxLength={500} value={text} onChange={(e) => { setText(e.target.value); setSent(false); }} /></label>
            <button className="button plain" disabled={busy || !text.trim()}>Tell the organisers</button>
            {sent && <p role="status">Sent to the organisers</p>}
          </form>
        </>
      )}
    </main>
  );
}
