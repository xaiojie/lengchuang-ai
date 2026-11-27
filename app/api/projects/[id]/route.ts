import { withApi } from "@/lib/platform/http";
import { getProject } from "@/lib/platform/projects";

export const dynamic = "force-dynamic";

export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return withApi(request, async (db) => getProject(db, request, (await context.params).id));
}
