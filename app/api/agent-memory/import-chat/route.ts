import crypto from "node:crypto";
import { workspaceKeyFor } from "@/lib/agent/run-manager";
import { requireProject } from "@/lib/platform/access";
import { appendMemoryEntry } from "@/lib/platform/agent-memory";
import { parseImportedChatTranscript } from "@/lib/platform/chat-import-parser";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { ensureVisitor } from "@/lib/platform/sessions";
import { sandboxManager } from "@/lib/sandbox/docker-sandbox";

export const dynamic = "force-dynamic";

function buildVisibleImportedMessage(
  source: string,
  title: string,
  turns: Array<{ role: "user" | "assistant" | "system"; text: string }>,
): string {
  const previewTurns = turns.slice(-8);
  const lines = [
    `📥 **已导入外部 ${source.toUpperCase()} 对话**：${title}（共 ${turns.length} 条记录）`,
    "",
    ...previewTurns.map((t) => {
      const tag = t.role === "user" ? "**用户**" : "**AI**";
      const clipped = t.text.replace(/\s+/g, " ").trim().slice(0, 260);
      return `- ${tag}：${clipped}${t.text.length > 260 ? "…" : ""}`;
    }),
    "",
    "已同步写入本项目**共享记忆**与沙箱 `.ai-sync/`，后续在当前项目的每次对话中棱创 AI 都会自动延续这些上下文。",
  ];
  return lines.join("\n").slice(0, 4800);
}

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const ownerRow = await db
      .prepare("SELECT account_id AS accountId FROM owners WHERE id = ? LIMIT 1")
      .bind(visitor.ownerId)
      .first<{ accountId: string | null }>();

    const body = await readObject(request, 4 * 1024 * 1024);
    const rawText = typeof body.rawText === "string" ? body.rawText.trim() : "";
    if (!rawText) {
      throw new ApiError(400, "请上传或粘贴 Codex / WorkBuddy 对话记录。");
    }

    const fileName = typeof body.fileName === "string" ? body.fileName.trim() : "";
    const sourceHint = typeof body.sourceHint === "string" ? body.sourceHint.trim() : undefined;
    const customTitle = typeof body.title === "string" ? body.title.trim() : undefined;
    const projectId = typeof body.projectId === "string" && body.projectId.trim() ? body.projectId.trim() : null;
    const threadId = typeof body.threadId === "string" && body.threadId.trim() ? body.threadId.trim() : null;
    const writeToSandbox = body.writeToSandbox !== false;

    let projectTitle = "";
    if (projectId) {
      const proj = await requireProject(db, request, projectId);
      projectTitle = proj.title;
    }

    const parsed = parseImportedChatTranscript({
      rawText,
      fileName,
      sourceHint,
      customTitle,
    });

    if (parsed.turnCount === 0) {
      throw new ApiError(400, "未能从内容中解析出有效对话，请确认文件为 JSONL / JSON / Markdown / 纯文本。");
    }

    const savedFiles: string[] = [];
    if (projectId && writeToSandbox) {
      try {
        const wsKey = workspaceKeyFor(projectId, threadId || projectId);
        const targetRel = `.ai-sync/imported-${parsed.source}-${Date.now().toString(36)}.md`;
        await sandboxManager.writeFile(wsKey, targetRel, parsed.summaryMarkdown);
        savedFiles.push(targetRel);
      } catch {
        // Non-fatal: still persist into shared memory DB even if sandbox write fails
      }
    }

    const entry = await appendMemoryEntry(db, {
      ownerId: visitor.ownerId,
      accountId: ownerRow?.accountId ?? null,
      projectId,
      projectName: projectTitle,
      agentSource: parsed.source,
      kind: "imported_chat",
      title: `导入 ${parsed.source.toUpperCase()} 对话：${parsed.title}`,
      content: parsed.summaryMarkdown,
      files: savedFiles,
      tags: ["imported_chat", parsed.source],
    });

    // Also append a visible summary message into the project's conversation panel so the user sees it immediately!
    let insertedMessageId: string | null = null;
    if (projectId) {
      try {
        const msgId = crypto.randomUUID();
        const nowIso = new Date().toISOString();
        const targetThreadId = threadId || projectId;
        const visibleMsg = buildVisibleImportedMessage(parsed.source, parsed.title, parsed.turns);
        await db
          .prepare(
            "INSERT INTO messages (id, project_id, thread_id, role, content, created_at) VALUES (?, ?, ?, 'assistant', ?, ?)",
          )
          .bind(msgId, projectId, targetThreadId, visibleMsg, nowIso)
          .run();
        await db
          .prepare("UPDATE projects SET updated_at = ? WHERE id = ?")
          .bind(nowIso, projectId)
          .run();
        insertedMessageId = msgId;
      } catch {
        // Non-fatal
      }
    }

    return reply(
      {
        entry,
        insertedMessageId,
        parsed: {
          source: parsed.source,
          title: parsed.title,
          turnCount: parsed.turnCount,
        },
        savedFiles,
      },
      201,
      visitor.cookie,
    );
  });
}
