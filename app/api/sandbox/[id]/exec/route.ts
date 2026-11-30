import { workspaceKeyFor } from "@/lib/agent/run-manager";
import { requireThread } from "@/lib/platform/access";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { sandboxManager } from "@/lib/sandbox/docker-sandbox";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export function POST(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const url = new URL(request.url);
    const threadParam = url.searchParams.get("thread") ?? undefined;
    const { thread } = await requireThread(db, request, id, threadParam, true);
    const body = await readObject(request, 32 * 1024);
    const wsKey = workspaceKeyFor(id, thread.id);

    if (body.action === "logs") {
      const logs = await sandboxManager.getPreviewLogs(wsKey, 120);
      return reply({ logs });
    }

    const command = typeof body.command === "string" ? body.command.trim() : "";
    if (!command || command.length > 1000) {
      throw new ApiError(400, "请输入要执行的命令。");
    }

    await sandboxManager.ensure(wsKey);
    const result = await sandboxManager.execCommand(wsKey, command, { timeoutMs: 60_000 });
    return reply({ result });
  });
}
