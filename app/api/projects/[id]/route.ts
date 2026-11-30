import { withApi } from "@/lib/platform/http";
import { deleteProject, getProject, renameProject } from "@/lib/platform/projects";

export const dynamic = "force-dynamic";

export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return withApi(request, async (db) => getProject(db, request, (await context.params).id));
}

export function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return withApi(request, async (db) => renameProject(db, request, (await context.params).id));
}

export function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  return withApi(request, async (db) => deleteProject(db, request, (await context.params).id));
}
