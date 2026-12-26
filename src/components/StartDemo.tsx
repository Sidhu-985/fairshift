"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";

export function StartDemo() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function open() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/events", { method: "POST" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      router.push(`/event/${body.id}`);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "The demo could not open. Check your connection and try again.");
      setBusy(false);
    }
  }
  return (
    <>
      <button className="button big" onClick={open} disabled={busy}>{busy ? "Opening the event" : "Open the demo event"}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
