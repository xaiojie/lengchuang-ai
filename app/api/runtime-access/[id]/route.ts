import { accessibleOwners } from "@/lib/platform/access";
import { withApi } from "@/lib/platform/http";
import { requestTokenHash } from "@/lib/platform/sessions";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withApi(request, async db => {
    const { id } = await params;
    const token = await requestTokenHash(request);
    const allowed = token && await db.prepare(`
      SELECT 1 FROM project_threads t JOIN projects p ON p.id=t.project_id
       WHERE t.id=? AND p.owner_id IN (${accessibleOwners})`)
      .bind(id, token, Date.now()).first();
    return new Response(null, {
      status: allowed ? 204 : 403,
      headers: { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie" },
    });
  });
}
