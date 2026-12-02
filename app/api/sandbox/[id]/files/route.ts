import { workspaceKeyFor } from "@/lib/agent/run-manager";
import { requireThread } from "@/lib/platform/access";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { sandboxManager } from "@/lib/sandbox/docker-sandbox";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

function mimeForPath(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".ico")) return "image/x-icon";
  return "application/octet-stream";
}

export function GET(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const url = new URL(request.url);
    const threadParam = url.searchParams.get("thread") ?? undefined;
    const filePath = url.searchParams.get("path");
    const raw = url.searchParams.get("raw") === "1";
    const { thread } = await requireThread(db, request, id, threadParam);
    const wsKey = workspaceKeyFor(id, thread.id);

    if (filePath) {
      if (raw) {
        const buf = await sandboxManager.readRawBuffer(wsKey, filePath);
        return new Response(new Uint8Array(buf), {
          status: 200,
          headers: {
            "Content-Type": mimeForPath(filePath),
            "Cache-Control": "private, max-age=300",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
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
