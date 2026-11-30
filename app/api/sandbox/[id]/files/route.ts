import { workspaceKeyFor } from "@/lib/agent/run-manager";
import { requireThread } from "@/lib/platform/access";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { sandboxManager } from "@/lib/sandbox/docker-sandbox";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const url = new URL(request.url);
    const threadParam = url.searchParams.get("thread") ?? undefined;
    const filePath = url.searchParams.get("path");
    const { thread } = await requireThread(db, request, id, threadParam);
    const wsKey = workspaceKeyFor(id, thread.id);

    if (filePath) {
      const content = await sandboxManager.readRawFile(wsKey, filePath);
      return reply({ path: filePath, content });
    }
    const files = await sandboxManager.listFiles(wsKey);
    return reply({ files });
  });
}

export function PUT(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const url = new URL(request.url);
    const threadParam = url.searchParams.get("thread") ?? undefined;
    const { thread } = await requireThread(db, request, id, threadParam, true);
    const body = await readObject(request, 2 * 1024 * 1024);
    if (typeof body.path !== "string" || typeof body.content !== "string") {
      throw new ApiError(400, "缺少文件路径或内容。");
    }
    const wsKey = workspaceKeyFor(id, thread.id);
    const result = await sandboxManager.writeFile(wsKey, body.path, body.content);
    return reply({ result });
  });
}
