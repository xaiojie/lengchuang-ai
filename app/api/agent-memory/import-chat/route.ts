import { workspaceKeyFor } from "@/lib/agent/run-manager";
import { requireProject } from "@/lib/platform/access";
import { appendMemoryEntry } from "@/lib/platform/agent-memory";
import { parseImportedChatTranscript } from "@/lib/platform/chat-import-parser";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { ensureVisitor } from "@/lib/platform/sessions";
import { sandboxManager } from "@/lib/sandbox/docker-sandbox";

export const dynamic = "force-dynamic";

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

    return reply(
      {
        entry,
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
