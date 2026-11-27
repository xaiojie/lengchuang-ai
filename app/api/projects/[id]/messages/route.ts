import { withApi } from "@/lib/platform/http";
import { addMessage } from "@/lib/platform/projects";

export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return withApi(request, async (db) => addMessage(db, request, (await context.params).id));
}
