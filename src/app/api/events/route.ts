import { newEvent } from "@/lib/event";
import { guard } from "@/lib/http";
import { create } from "@/lib/store";

export const POST = () =>
  guard(async () => {
    const id = crypto.randomUUID();
    await create(newEvent(id));
    return Response.json({ id }, { status: 201 });
  });
