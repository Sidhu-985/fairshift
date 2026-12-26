import "server-only";
import { createClient } from "@supabase/supabase-js";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { EventState } from "./types";

export type Saved = { version: number; state: EventState };
interface Store {
  get(id: string): Promise<Saved | null>;
  create(state: EventState): Promise<void>;
  /** Saves only if nobody else saved since `version`. */
  replace(state: EventState, version: number): Promise<boolean>;
}

const TABLE = "fairshift_events";
function supabaseStore(url: string, key: string): Store {
  const db = createClient(url, key, { auth: { persistSession: false } });
  return {
    async get(id) {
      const { data, error } = await db.from(TABLE).select("version,state").eq("id", id).maybeSingle();
      if (error) throw new Error(`Supabase read failed: ${error.message}`);
      return data as Saved | null;
    },
    async create(state) {
      const { error } = await db.from(TABLE).insert({ id: state.id, version: 1, state });
      if (error) throw new Error(`Supabase write failed: ${error.message}`);
    },
    async replace(state, version) {
      const { data, error } = await db
        .from(TABLE)
        .update({ state, version: version + 1, updated_at: new Date().toISOString() })
        .eq("id", state.id)
        .eq("version", version)
        .select("id");
      if (error) throw new Error(`Supabase write failed: ${error.message}`);
      return data.length === 1;
    },
  };
}

/** Development only: one JSON file per event, with writes queued inside this process. */
function fileStore(): Store {
  const dir = path.join(process.cwd(), ".data");
  const g = globalThis as { fairshiftQueue?: Promise<unknown> };
  const queued = <T,>(fn: () => Promise<T>): Promise<T> => {
    const next = (g.fairshiftQueue ?? Promise.resolve()).then(fn, fn);
    g.fairshiftQueue = next.catch(() => {});
    return next;
  };
  const read = async (id: string): Promise<Saved | null> => {
    try {
      return JSON.parse(await readFile(path.join(dir, `${id}.json`), "utf8"));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  };
  const write = async (saved: Saved) => {
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, `${saved.state.id}.json`);
    await writeFile(`${file}.tmp`, JSON.stringify(saved));
    await rename(`${file}.tmp`, file);
  };
  return {
    get: (id) => queued(() => read(id)),
    create: (state) => queued(() => write({ version: 1, state })),
    replace: (state, version) =>
      queued(async () => {
        if ((await read(state.id))?.version !== version) return false;
        await write({ version: version + 1, state });
        return true;
      }),
  };
}

let store: Store | undefined;
function getStore() {
  if (store) return store;
  const { SUPABASE_URL, SUPABASE_SECRET_KEY, VERCEL } = process.env;
  if (SUPABASE_URL && SUPABASE_SECRET_KEY) return (store = supabaseStore(SUPABASE_URL, SUPABASE_SECRET_KEY));
  if (VERCEL) throw new Error("Set SUPABASE_URL and SUPABASE_SECRET_KEY to run FairShift on Vercel");
  return (store = fileStore());
}

export class NotFound extends Error {}
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export async function load(id: string): Promise<Saved> {
  const saved = UUID.test(id) ? await getStore().get(id) : null;
  if (!saved) throw new NotFound("This event does not exist");
  return saved;
}
export const create = (state: EventState) => getStore().create(state);

/** Read, change, save. Starts over from fresh data if someone else saved first. */
export async function mutate<T>(id: string, fn: (draft: EventState) => T | Promise<T>): Promise<{ saved: Saved; result: T }> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { state, version } = await load(id);
    const draft = structuredClone(state);
    const result = await fn(draft);
    if (await getStore().replace(draft, version)) return { saved: { state: draft, version: version + 1 }, result };
    await new Promise((r) => setTimeout(r, 30 + Math.random() * 120));
  }
  throw new Error("The event is busy. Try again.");
}
