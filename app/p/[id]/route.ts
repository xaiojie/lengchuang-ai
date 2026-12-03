import { getDb } from "@/db";
import { withBasePath } from "@/lib/base-path";
import { publishedDocument, publishedPolicy } from "@/components/studio/preview";
import { appVisitor } from "@/lib/platform/app-visitor";
import { accountInfo } from "@/lib/platform/model-key";
import { checkPublishedAppAccess, renderPlazaPaywallHtml } from "@/lib/platform/plaza";
import { sandboxManager } from "@/lib/sandbox/docker-sandbox";
import { proxyToContainer } from "@/lib/sandbox/proxy";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = getDb();
  const page = await db
    .prepare(
      `SELECT v.id, v.html, b.runtime, b.bundle_json AS bundleJson
         FROM publications p
         JOIN versions v ON v.id = p.version_id AND v.project_id = p.project_id
         LEFT JOIN version_bundles b ON b.version_id = v.id AND b.project_id = p.project_id
        WHERE p.project_id = ?`,
    )
    .bind(id)
    .first<{ id: string; html: string; runtime: string | null; bundleJson: string | null }>();

  if (!page) {
    return new Response("这个网页还没有发布。", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  // Enforce paid App Plaza paywall if this app is listed with price > 0
  const viewer = await accountInfo(db, request).catch(() => null);
  const access = await checkPublishedAppAccess(db, id, viewer?.id ?? null);
  if (!access.allowed && access.app) {
    return new Response(renderPlazaPaywallHtml(access.app, Boolean(viewer)), {
      status: 402,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  // New full-stack Docker sandbox published app (Vite + Express + SQLite)
  if (page.runtime === "sandbox-node") {
    let seedFiles: Record<string, string> | undefined;
    if (page.bundleJson) {
      try {
        const parsed = JSON.parse(page.bundleJson) as { files?: Record<string, string> };
        if (parsed.files) seedFiles = parsed.files;
      } catch {
        // ignore
      }
    }
    const runtime = await sandboxManager.ensurePublished(id, seedFiles);
    if (!runtime.internalUrl) {
      return new Response("该全栈应用服务暂未就绪，请稍后刷新。", {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
      });
    }
    return proxyToContainer({
      request,
      targetOrigin: runtime.internalUrl,
      subPath: "/",
      basePath: withBasePath(`/p/${encodeURIComponent(id)}`),
      rewriteDevAssets: false,
    });
  }

  // Legacy static / node / python published pages remain 100% compatible
  const backend = page.runtime === "node" || page.runtime === "python";
  const visitorCookie = backend ? appVisitor(request).cookie : undefined;
  return new Response(publishedDocument(id, page.html, backend ? page.id : undefined), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      ...(visitorCookie ? { "Set-Cookie": visitorCookie } : {}),
      "Content-Security-Policy": publishedPolicy(backend),
    },
  });
}
