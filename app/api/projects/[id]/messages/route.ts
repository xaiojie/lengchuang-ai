import { withApi } from "@/lib/platform/http";
import { addMessage, getProject } from "@/lib/platform/projects";

export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return withApi(request, async (db) => getProject(db, request, (await context.params).id));
}

export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return withApi(request, async (db) => addMessage(db, request, (await context.params).id));
}
