import { guard, reply } from "@/lib/http";
import { load } from "@/lib/store";

export const GET = (req: Request, { params }: { params: Promise<{ id: string }> }) =>
  guard(async () => {
    const saved = await load((await params).id);
    if (new URL(req.url).searchParams.get("v") === String(saved.version)) return new Response(null, { status: 204 });
    return reply(saved);
  });
