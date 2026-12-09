import crypto from "node:crypto";
import { workspaceKeyFor } from "@/lib/agent/run-manager";
import { requireThread } from "@/lib/platform/access";
import { appendMemoryEntry } from "@/lib/platform/agent-memory";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { ensureVisitor } from "@/lib/platform/sessions";
import { sandboxManager } from "@/lib/sandbox/docker-sandbox";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

const MAX_SYNC_FILES = 300;
const MAX_SINGLE_FILE_BYTES = 2 * 1024 * 1024;
const SKIP_SEGMENT_RE = /(?:^|\/)(?:node_modules|\.git|\.next|dist|build|\.DS_Store)(?:\/|$)/i;

function isAllowedSyncPath(relPath: string): boolean {
  const clean = relPath.replace(/\\/g, "/").replace(/^\/+/, "").trim();
  if (!clean || clean.length > 260) return false;
  if (clean.includes("..") || clean.startsWith("/")) return false;
  if (SKIP_SEGMENT_RE.test(clean)) return false;
  return true;
}

export function GET(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const url = new URL(request.url);
    const threadParam = url.searchParams.get("thread") ?? undefined;
    const { thread } = await requireThread(db, request, id, threadParam);
    const wsKey = workspaceKeyFor(id, thread.id);

    const entries = await sandboxManager.listFiles(wsKey);
    const manifest: Array<{ path: string; size: number; sha256: string }> = [];

    for (const entry of entries) {
      if (entry.size > MAX_SINGLE_FILE_BYTES) continue;
      try {
        const buf = await sandboxManager.readRawBuffer(wsKey, entry.path);
        const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
        manifest.push({ path: entry.path, size: buf.byteLength, sha256 });
      } catch {
        // skip unreadable file
      }
    }

    return reply({ files: manifest, total: manifest.length });
  });
}

export function POST(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const url = new URL(request.url);
    const threadParam = url.searchParams.get("thread") ?? undefined;
    const { project, thread } = await requireThread(db, request, id, threadParam, true);
    const wsKey = workspaceKeyFor(id, thread.id);

    const body = await readObject(request, 16 * 1024 * 1024);
    const rawFiles = Array.isArray(body.files) ? body.files : [];
    const deletePaths = Array.isArray(body.deletePaths) ? body.deletePaths : [];
    const sourceLabel = typeof body.sourceLabel === "string" ? body.sourceLabel.trim().slice(0, 64) : "本地文件夹";
    const recordMemory = body.recordMemory !== false;

    if (rawFiles.length === 0 && deletePaths.length === 0) {
      throw new ApiError(400, "没有需要同步的文件变更。");
    }
    if (rawFiles.length > MAX_SYNC_FILES) {
      throw new ApiError(400, `单次最多同步 ${MAX_SYNC_FILES} 个文件，请分批或忽略大目录后重试。`);
    }

    const written: string[] = [];
    const deleted: string[] = [];
    const skipped: string[] = [];

    for (const item of rawFiles) {
      if (!item || typeof item !== "object") continue;
      const obj = item as { path?: unknown; content?: unknown; encoding?: unknown };
      const relPath = typeof obj.path === "string" ? obj.path.replace(/\\/g, "/").replace(/^\/+/, "").trim() : "";
      const content = typeof obj.content === "string" ? obj.content : null;
      const encoding = obj.encoding === "base64" ? "base64" : "utf8";

      if (!isAllowedSyncPath(relPath) || content === null) {
        if (relPath) skipped.push(relPath);
        continue;
      }

      if (encoding === "base64") {
        const buf = Buffer.from(content, "base64");
        if (buf.byteLength > MAX_SINGLE_FILE_BYTES) {
          skipped.push(relPath);
          continue;
        }
        await sandboxManager.writeBinaryFile(wsKey, relPath, buf);
        written.push(relPath);
      } else {
        if (Buffer.byteLength(content, "utf8") > MAX_SINGLE_FILE_BYTES) {
          skipped.push(relPath);
          continue;
        }
        await sandboxManager.writeFile(wsKey, relPath, content);
        written.push(relPath);
      }
    }

    for (const delItem of deletePaths) {
      const relPath = typeof delItem === "string" ? delItem.replace(/\\/g, "/").replace(/^\/+/, "").trim() : "";
      if (!isAllowedSyncPath(relPath)) continue;
      try {
        await sandboxManager.deleteFile(wsKey, relPath);
        deleted.push(relPath);
      } catch {
        // ignore already missing file
      }
    }

    if (recordMemory && (written.length > 0 || deleted.length > 0)) {
      try {
        const visitor = await ensureVisitor(db, request);
        const ownerRow = await db
          .prepare("SELECT account_id AS accountId FROM owners WHERE id = ? LIMIT 1")
          .bind(visitor.ownerId)
          .first<{ accountId: string | null }>();
        await appendMemoryEntry(db, {
          ownerId: visitor.ownerId,
          accountId: ownerRow?.accountId ?? null,
          projectId: project.id,
          projectName: project.title,
          agentSource: "lengchuang",
          kind: "file_sync",
          title: `本地目录同步至云端（更新 ${written.length} 个文件${deleted.length ? `，删除 ${deleted.length} 个` : ""}）`,
          content: `从「${sourceLabel}」增量上传到棱创 AI 云端沙箱。\n更新文件：${written.slice(0, 25).join(", ")}${written.length > 25 ? ` 等共 ${written.length} 个` : ""}`,
          files: written.slice(0, 40),
          tags: ["local_sync"],
        });
      } catch {
        // non-fatal
      }
    }

    const files = await sandboxManager.listFiles(wsKey);
    return reply({
      writtenCount: written.length,
      deletedCount: deleted.length,
      skipped,
      files,
    });
  });
}
