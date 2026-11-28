import { requireThread } from "@/lib/platform/access";
import { readObject, reply, withApi } from "@/lib/platform/http";
import { readThreadGoal, updateThreadGoal } from "@/lib/platform/thread-goal";

type Context = {params: Promise<{id: string}>};
export const dynamic = "force-dynamic";

export function GET(request: Request, {params}: Context) {
  return withApi(request, async db => {
    const {thread} = await requireThread(db, request, (await params).id);
    return reply({goal: await readThreadGoal(db, thread.projectId, thread.id)});
  });
}
export function POST(request: Request, {params}: Context) {
  return withApi(request, async db => {
    const {id} = await params;
    const input = await readObject(request, 65536);
    const goal = await db.transaction(async tx => {
      const {thread} = await requireThread(tx, request, id, undefined, true);
      return updateThreadGoal(tx, thread.projectId, thread.id, input);
    });
    return reply({goal});
  });
}
