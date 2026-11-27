import { requireThread } from "@/lib/platform/access";
import { reply, withApi } from "@/lib/platform/http";
import { issueWorkspaceUrl } from "@/lib/runner/gateway";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withApi(request, async db => {
    const { project, thread } = await requireThread(db, request, (await params).id);
    const url = await issueWorkspaceUrl(db, project.id, thread.id);
    return reply({ url });
  });
}
