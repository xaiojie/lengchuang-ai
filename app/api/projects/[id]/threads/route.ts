import { requireProject } from "@/lib/platform/access";
import { readObject, reply, withApi } from "@/lib/platform/http";
import { createThread, listThreads } from "@/lib/platform/threads";

type Context = { params: Promise<{id: string}> };
export const dynamic = "force-dynamic";

export function GET(request: Request, {params}: Context) {
  return withApi(request, async db => {
    const {id} = await requireProject(db, request, (await params).id);
    return reply({threads: await listThreads(db, id)});
  });
}

export function POST(request: Request, {params}: Context) {
  return withApi(request, async db => {
    const {id} = await params;
    const data = await readObject(request, 4096);
    const thread = await db.transaction(async tx => {
      await requireProject(tx, request, id, true);
      return createThread(tx, id, data);
    });
    return reply({thread}, 201);
  });
}
