import { getDb } from "@/db";
import { withBasePath } from "@/lib/base-path";
import { accountInfo } from "@/lib/platform/model-key";
import { checkPublishedAppAccess } from "@/lib/platform/plaza";
import { sandboxManager } from "@/lib/sandbox/docker-sandbox";
import { proxyToContainer } from "@/lib/sandbox/proxy";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; path: string[] }> };

async function handlePublishedSubpath(request: Request, { params }: Context) {
  const { id, path } = await params;
  const db = getDb();
  const page = await db
    .prepare(
      `SELECT b.runtime, b.bundle_json AS bundleJson
         FROM publications p
         JOIN version_bundles b ON b.version_id = p.version_id AND b.project_id = p.project_id
        WHERE p.project_id = ?`,
    )
    .bind(id)
    .first<{ runtime: string; bundleJson: string | null }>();

  if (!page || page.runtime !== "sandbox-node") {
    return new Response("未找到该应用资源。", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  const viewer = await accountInfo(db, request).catch(() => null);
  const access = await checkPublishedAppAccess(db, id, viewer?.id ?? null);
  if (!access.allowed) {
    return Response.json(
      { error: "该应用为付费应用，请先在应用广场购买解锁后再访问。", code: "APP_PAYMENT_REQUIRED" },
      { status: 402, headers: { "Cache-Control": "no-store" } },
    );
  }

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
    return new Response("应用容器正在唤醒，请稍后重试。", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  const subPath = "/" + path.join("/");
  return proxyToContainer({
    request,
    targetOrigin: runtime.internalUrl,
    subPath,
    basePath: withBasePath(`/p/${encodeURIComponent(id)}`),
    rewriteDevAssets: false,
  });
}

export const GET = handlePublishedSubpath;
export const POST = handlePublishedSubpath;
export const PUT = handlePublishedSubpath;
export const PATCH = handlePublishedSubpath;
export const DELETE = handlePublishedSubpath;
export const OPTIONS = handlePublishedSubpath;
export const HEAD = handlePublishedSubpath;
