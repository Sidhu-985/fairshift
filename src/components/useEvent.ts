"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { EventReply } from "@/lib/http";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Keeps a screen in step with the event, and moves the agent along while it is running. */
export function useEvent(id: string) {
  const [data, setData] = useState<EventReply | null>(null);
  const [error, setError] = useState("");
  const [offline, setOffline] = useState("");
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);

  const accept = useCallback((next: EventReply) => {
    if (next.version < latest.current) return;
    latest.current = next.version;
    setData(next);
  }, []);

  const call = useCallback(
    async (path: string, init?: RequestInit) => {
      const res = await fetch(`/api/events/${id}${path}`, { cache: "no-store", ...init });
      if (res.status === 204) return;
      const body = await res.json().catch(() => null);
      if (!res.ok || !body) throw Object.assign(new Error(body?.error ?? "The server did not answer. Try again."), { status: res.status });
      accept(body);
    },
    [id, accept],
  );

  useEffect(() => {
    let live = true;
    (async () => {
      while (live) {
        try {
          await call(`?v=${latest.current}`);
          if (live) setOffline("");
        } catch (e) {
          if (live) setOffline((e as { status?: number }).status === 404 ? "This event does not exist. Open a new one from the home page." : "Connection lost. Trying again.");
        }
        await wait(1200);
      }
    })();
    return () => void (live = false);
  }, [call]);

  const run = data?.event.run;
  const running = run?.status === "running";
  const version = data?.version;
  useEffect(() => {
    if (!running) return;
    // A short pause between decisions so people can follow what the agent does.
    const t = setTimeout(() => call("/step", { method: "POST" }).catch(() => {}), 500);
    return () => clearTimeout(t);
  }, [running, version, call]);
  // If the screen that was driving the agent closed mid-step, pick the work up here.
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => call("/step", { method: "POST" }).catch(() => {}), 4000);
    return () => clearInterval(t);
  }, [running, call]);

  const act = useCallback(
    async (action: string, body: Record<string, unknown> = {}) => {
      setBusy(true);
      setError("");
      try {
        await call("/act", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, ...body }) });
        return true;
      } catch (e) {
        setError((e as Error).message);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [call],
  );

  return { event: data?.event ?? null, modelReady: data?.modelReady ?? false, error: error || offline, busy, act };
}
export type Act = ReturnType<typeof useEvent>["act"];
