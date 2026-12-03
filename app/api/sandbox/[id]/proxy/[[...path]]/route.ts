import { workspaceKeyFor } from "@/lib/agent/run-manager";
import { withBasePath } from "@/lib/base-path";
import { requireThread } from "@/lib/platform/access";
import { withApi } from "@/lib/platform/http";
import { sandboxManager } from "@/lib/sandbox/docker-sandbox";
import { proxyToContainer } from "@/lib/sandbox/proxy";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; path?: string[] }> };

async function handleProxy(request: Request, context: Context) {
  return withApi(request, async (db) => {
    const { id, path = [] } = await context.params;
    const url = new URL(request.url);
    const threadParam = url.searchParams.get("__lc_thread") ?? url.searchParams.get("thread") ?? undefined;
    const { thread } = await requireThread(db, request, id, threadParam);
    const wsKey = workspaceKeyFor(id, thread.id);

    let seedFiles: Record<string, string> | undefined;
    const currentStatus = await sandboxManager.status(wsKey);
    if (currentStatus.status !== "running" && thread.headVersionId) {
      const bundleRow = await db
        .prepare("SELECT bundle_json AS bundleJson FROM version_bundles WHERE version_id = ? AND runtime = 'sandbox-node'")
        .bind(thread.headVersionId)
        .first<{ bundleJson: string }>();
      if (bundleRow?.bundleJson) {
        try {
          const parsed = JSON.parse(bundleRow.bundleJson) as { files?: Record<string, string> };
          if (parsed.files) seedFiles = parsed.files;
        } catch {
          // ignore
        }
      }
    }

    const isRootEntry = path.length === 0;
    const info = !isRootEntry && currentStatus.status === "running" && currentStatus.previewUrl
      ? currentStatus
      : await sandboxManager.ensure(wsKey, seedFiles);

    if (!info.previewUrl) {
      return new Response("沙箱预览服务尚未就绪，请稍后重试。", { status: 503 });
    }

    const subPath = "/" + path.join("/");
    const basePath = withBasePath(`/api/sandbox/${encodeURIComponent(id)}/proxy`);

    return proxyToContainer({
      request,
      targetOrigin: info.previewUrl,
      subPath,
      basePath,
      rewriteDevAssets: true,
    });
  });
}

export const GET = handleProxy;
export const POST = handleProxy;
export const PUT = handleProxy;
export const PATCH = handleProxy;
export const DELETE = handleProxy;
export const OPTIONS = handleProxy;
export const HEAD = handleProxy;
