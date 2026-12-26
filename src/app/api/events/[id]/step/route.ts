import { step } from "@/lib/agent/step";
import { guard, reply } from "@/lib/http";

export const maxDuration = 60;
export const POST = (_req: Request, { params }: { params: Promise<{ id: string }> }) => guard(async () => reply(await step((await params).id)));
