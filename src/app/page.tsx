import { Board } from "@/components/Board";
import { StartDemo } from "@/components/StartDemo";
import { newEvent, view } from "@/lib/event";

export default function Home() {
  const event = newEvent("preview");
  for (const j of event.judges) if (["anjali", "karthik", "priya-n"].includes(j.id)) j.leavesAtSlot = 5;
  return (
    <main className="home">
      <div className="home-intro">
        <p className="brand">FairShift</p>
        <h1>Three judges just walked out. Every team still gets a fair review.</h1>
        <p className="lead">
          FairShift is an agent for exhibition organisers. It reads the messages, works out who is really gone, asks reserve judges to step in, and
          repairs the schedule. Nothing moves until you approve it.
        </p>
        <StartDemo />
        <p className="quiet">You get your own copy of a fictional event. No sign-up.</p>
      </div>
      <Board event={view(event)} still />
    </main>
  );
}
