import { workspaceKeyFor } from "@/lib/agent/run-manager";
import { requireThread } from "@/lib/platform/access";
import { reply, withApi } from "@/lib/platform/http";
import { sandboxManager } from "@/lib/sandbox/docker-sandbox";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const threadParam = new URL(request.url).searchParams.get("thread") ?? undefined;
    const { thread } = await requireThread(db, request, id, threadParam);
    const wsKey = workspaceKeyFor(id, thread.id);
    const info = await sandboxManager.status(wsKey);
    const logs = info.status === "running" ? await sandboxManager.getPreviewLogs(wsKey, 100) : "";
    const stats = await sandboxManager.stats();
    return reply({ sandbox: info, logs, stats });
  });
}

export function POST(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const threadParam = new URL(request.url).searchParams.get("thread") ?? undefined;
    const { thread } = await requireThread(db, request, id, threadParam);
    const wsKey = workspaceKeyFor(id, thread.id);

    let seedFiles: Record<string, string> | undefined;
    if (thread.headVersionId) {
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

    const info = await sandboxManager.ensure(wsKey, seedFiles);
    const logs = await sandboxManager.getPreviewLogs(wsKey, 100);
    return reply({ sandbox: info, logs });
  });
}
