import { getDb } from "@/db";
import { publishedDocument, publishedPolicy } from "@/components/studio/preview";
import { appVisitor } from "@/lib/platform/app-visitor";
export const dynamic = "force-dynamic";
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const page = await getDb()
    .prepare(
      `SELECT v.id,v.html,b.runtime FROM publications p
       JOIN versions v ON v.id=p.version_id AND v.project_id=p.project_id
       LEFT JOIN version_bundles b ON b.version_id=v.id AND b.project_id=p.project_id WHERE p.project_id=?`,
    )
    .bind(id)
    .first<{id: string; html: string; runtime: string | null}>();
  if (!page)
    return new Response("这个网页还没有发布。", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  const backend = page.runtime === "node" || page.runtime === "python";
  const visitorCookie = backend ? appVisitor(request).cookie : undefined;
  return new Response(publishedDocument(id, page.html, backend ? page.id : undefined), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      ...(visitorCookie ? {"Set-Cookie": visitorCookie} : {}),
      "Content-Security-Policy": publishedPolicy(backend),
    },
  });
}
