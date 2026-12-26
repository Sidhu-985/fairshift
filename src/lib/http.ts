import "server-only";
import { Refused, view, type EventView } from "./event";
import { modelReady } from "./agent/model";
import { NotFound, type Saved } from "./store";

export type EventReply = { version: number; modelReady: boolean; event: EventView };
export const reply = (s: Saved) => Response.json({ version: s.version, modelReady: modelReady(), event: view(s.state) } satisfies EventReply);

export async function guard(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof NotFound) return Response.json({ error: e.message }, { status: 404 });
    if (e instanceof Refused) return Response.json({ error: e.message }, { status: 409 });
    console.error(e);
    return Response.json({ error: "The server could not do that. Try again." }, { status: 500 });
  }
}
