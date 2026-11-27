import { requireProject } from "@/lib/platform/access";
import { reply, withApi } from "@/lib/platform/http";
import { readPreview } from "@/lib/runner/gateway";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withApi(request, async db => {
    const project = await requireProject(db, request, (await params).id);
    return reply({ html: await readPreview(project.id) });
  });
}
