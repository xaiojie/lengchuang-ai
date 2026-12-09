import crypto from "node:crypto";
import { workspaceKeyFor } from "@/lib/agent/run-manager";
import { appendMemoryEntry } from "@/lib/platform/agent-memory";
import { parseImportedChatTranscript } from "@/lib/platform/chat-import-parser";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { ensureVisitor } from "@/lib/platform/sessions";
import { sandboxManager } from "@/lib/sandbox/docker-sandbox";

export const dynamic = "force-dynamic";

const MAX_IMPORT_FILES = 300;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const SKIP_SEGMENT_RE = /(?:^|\/)(?:node_modules|\.git|\.next|dist|build|\.DS_Store)(?:\/|$)/i;

function isSafeImportPath(relPath: string): boolean {
  const clean = relPath.replace(/\\/g, "/").replace(/^\/+/, "").trim();
  if (!clean || clean.length > 260) return false;
  if (clean.includes("..") || clean.startsWith("/")) return false;
  if (SKIP_SEGMENT_RE.test(clean)) return false;
  return true;
}

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const body = await readObject(request, 20 * 1024 * 1024);
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 96) : "";
    if (!title) {
      throw new ApiError(400, "请填写导入项目的名称。");
    }

    const rawFiles = Array.isArray(body.files) ? body.files : [];
    const chatRawText = typeof body.chatRawText === "string" ? body.chatRawText.trim() : "";
    const chatFileName = typeof body.chatFileName === "string" ? body.chatFileName.trim() : "";
    const sourceHint = typeof body.sourceHint === "string" ? body.sourceHint.trim() : undefined;

    if (rawFiles.length === 0 && !chatRawText) {
      throw new ApiError(400, "请至少选择本地项目文件夹，或上传/粘贴一段 Codex / WorkBuddy 对话记录。");
    }
    if (rawFiles.length > MAX_IMPORT_FILES) {
      throw new ApiError(400, `单次最多导入 ${MAX_IMPORT_FILES} 个源码文件，请排除 node_modules 等构建产物目录。`);
    }

    const visitor = await ensureVisitor(db, request);
    const ownerRow = await db
      .prepare("SELECT account_id AS accountId FROM owners WHERE id = ? LIMIT 1")
      .bind(visitor.ownerId)
      .first<{ accountId: string | null }>();

    const projectId = crypto.randomUUID();
    const requestId = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    await db
      .prepare(
        "INSERT INTO projects (id, owner_id, creation_request_id, title, app_kind, created_at, updated_at) VALUES (?, ?, ?, ?, 'web', ?, ?)",
      )
      .bind(projectId, visitor.ownerId, requestId, title, nowIso, nowIso)
      .run();

    const wsKey = workspaceKeyFor(projectId, projectId);
    const writtenFiles: string[] = [];
    const skippedFiles: string[] = [];

    for (const item of rawFiles) {
      if (!item || typeof item !== "object") continue;
      const obj = item as { path?: unknown; content?: unknown; encoding?: unknown };
      const relPath = typeof obj.path === "string" ? obj.path.replace(/\\/g, "/").replace(/^\/+/, "").trim() : "";
      const content = typeof obj.content === "string" ? obj.content : null;
      const encoding = obj.encoding === "base64" ? "base64" : "utf8";

      if (!isSafeImportPath(relPath) || content === null) {
        if (relPath) skippedFiles.push(relPath);
        continue;
      }

      if (encoding === "base64") {
        const buf = Buffer.from(content, "base64");
        if (buf.byteLength > MAX_FILE_BYTES) {
          skippedFiles.push(relPath);
          continue;
        }
        await sandboxManager.writeBinaryFile(wsKey, relPath, buf);
        writtenFiles.push(relPath);
      } else {
        if (Buffer.byteLength(content, "utf8") > MAX_FILE_BYTES) {
          skippedFiles.push(relPath);
          continue;
        }
        await sandboxManager.writeFile(wsKey, relPath, content);
        writtenFiles.push(relPath);
      }
    }

    let importedChatInfo: { source: string; title: string; turnCount: number } | null = null;
    if (chatRawText) {
      const parsed = parseImportedChatTranscript({
        rawText: chatRawText,
        fileName: chatFileName,
        sourceHint,
        customTitle: title,
      });
      if (parsed.turnCount > 0) {
        importedChatInfo = {
          source: parsed.source,
          title: parsed.title,
          turnCount: parsed.turnCount,
        };
        try {
          await sandboxManager.writeFile(wsKey, ".ai-sync/IMPORTED_CONTEXT.md", parsed.summaryMarkdown);
        } catch {
          // ignore
        }
        await appendMemoryEntry(db, {
          ownerId: visitor.ownerId,
          accountId: ownerRow?.accountId ?? null,
          projectId,
          projectName: title,
          agentSource: parsed.source,
          kind: "imported_chat",
          title: `导入 ${parsed.source.toUpperCase()} 对话：${parsed.title}`,
          content: parsed.summaryMarkdown,
          files: writtenFiles.slice(0, 30),
          tags: ["imported_chat", parsed.source],
        });
      }
    }

    if (writtenFiles.length > 0) {
      await appendMemoryEntry(db, {
        ownerId: visitor.ownerId,
        accountId: ownerRow?.accountId ?? null,
        projectId,
        projectName: title,
        agentSource: sourceHint === "codex" ? "codex" : sourceHint === "workbuddy" ? "workbuddy" : "lengchuang",
        kind: "file_sync",
        title: `导入项目源码（共 ${writtenFiles.length} 个文件）`,
        content: `已将外部项目「${title}」的 ${writtenFiles.length} 个文件导入棱创 AI 云端工作区。\n主要文件：${writtenFiles.slice(0, 20).join(", ")}`,
        files: writtenFiles.slice(0, 40),
        tags: ["project_import"],
      }).catch(() => {});
    }

    // Seed an initial readable summary message in the project thread so the user sees imported context immediately
    const introParts: string[] = [
      `已成功导入项目 **${title}**`,
      writtenFiles.length > 0 ? `- 源码文件：已写入云端沙箱 **${writtenFiles.length} 个文件**` : "",
      importedChatInfo
        ? `- 历史对话：已解析并载入 **${importedChatInfo.source.toUpperCase()}** 对话 **${importedChatInfo.turnCount} 条** 至本项目共享记忆`
        : "",
      "",
      "棱创 AI 在后续对话中会自动读取这些共享记忆和工作区源码。你可以直接告诉我下一步要改什么，或在右侧「本地与协同」随时把修改写回本地文件夹。",
    ].filter(Boolean);

    await db
      .prepare(
        "INSERT INTO messages (id, project_id, thread_id, role, content, created_at) VALUES (?, ?, ?, 'assistant', ?, ?)",
      )
      .bind(crypto.randomUUID(), projectId, projectId, introParts.join("\n"), nowIso)
      .run()
      .catch(() => {});

    return reply(
      {
        projectId,
        threadId: projectId,
        writtenCount: writtenFiles.length,
        skippedCount: skippedFiles.length,
        importedChat: importedChatInfo,
      },
      201,
      visitor.cookie,
    );
  });
}
