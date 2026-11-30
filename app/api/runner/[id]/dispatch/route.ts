import { requireThread } from "@/lib/platform/access";
import { reply, withApi } from "@/lib/platform/http";
import { dispatchNext } from "@/lib/runner/gateway";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (process.env.LC_SANDBOX_AGENT === "1") {
    return reply({ state: "active", canLaunch: false });
  }
  return withApi(request, async db => {
    const { project, thread } = await requireThread(db, request, (await params).id);
    return reply(await dispatchNext(db, project.id, thread.id));
  });
}
