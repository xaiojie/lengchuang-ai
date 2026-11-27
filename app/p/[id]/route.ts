import { getDb } from "@/db";
import { publishedDocument } from "@/components/studio/preview";
export const dynamic = "force-dynamic";
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const html = await getDb()
    .$client.prepare(
      "SELECT v.html FROM publications p JOIN versions v ON v.id=p.version_id AND v.project_id=p.project_id WHERE p.project_id=?",
    )
    .bind(id)
    .first<string>("html");
  if (html === null)
    return new Response("这个网页还没有发布。", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  return new Response(publishedDocument(id, html), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; frame-src 'self' about:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
    },
  });
}
