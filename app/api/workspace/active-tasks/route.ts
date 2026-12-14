import { chatRunManager } from "@/lib/platform/chat-run-manager";
import { reply, withApi } from "@/lib/platform/http";
import { accountInfo } from "@/lib/platform/model-key";
import { ensureVisitor } from "@/lib/platform/sessions";
import { encodeShortUuid } from "@/lib/short-id";

export const dynamic = "force-dynamic";

export interface ActiveWorkspaceTaskItem {
  id: string;
  kind: "app" | "video" | "chat";
  title: string;
  status: "running" | "queued" | "done" | "failed";
  detail: string;
  href: string;
  updatedAt: string;
}

export function GET(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const account = await accountInfo(db, request);
    const items: ActiveWorkspaceTaskItem[] = [];
    const recentCutoffIso = new Date(Date.now() - 10 * 60 * 1000).toISOString();

    // 1. Active or recently finished app-generation jobs
    try {
      const { results: jobRows } = await db
        .prepare(
          `SELECT j.id, j.project_id AS projectId, j.status, j.detail, j.updated_at AS updatedAt, p.title AS projectTitle
             FROM jobs j
             JOIN projects p ON p.id = j.project_id
            WHERE p.owner_id = ?
              AND (j.status IN ('queued', 'running', 'cancelling') OR (j.status IN ('ready', 'failed') AND j.updated_at >= ?))
            ORDER BY j.updated_at DESC
            LIMIT 6`,
        )
        .bind(visitor.ownerId, recentCutoffIso)
        .all<{
          id: string;
          projectId: string;
          status: string;
          detail: string | null;
          updatedAt: string;
          projectTitle: string;
        }>();

      for (const row of jobRows) {
        const mappedStatus =
          row.status === "ready"
            ? "done"
            : row.status === "failed"
              ? "failed"
              : row.status === "queued"
                ? "queued"
                : "running";
        items.push({
          id: `app:${row.id}`,
          kind: "app",
          title: row.projectTitle || "应用开发任务",
          status: mappedStatus,
          detail:
            row.detail?.trim() ||
            (mappedStatus === "done"
              ? "应用构建已完成，点击查看预览"
              : mappedStatus === "failed"
                ? "生成遇到异常，点击查看详情"
                : "AI 正在编写代码与构建沙箱…"),
          href: `/workspace/${encodeShortUuid(row.projectId)}`,
          updatedAt: row.updatedAt,
        });
      }
    } catch {
      // ignore
    }

    // 2. Active or recently finished video studio generations
    try {
      const whereClause = account?.id
        ? "(owner_id = ? OR account_id = ?)"
        : "owner_id = ?";
      const binds = account?.id
        ? [visitor.ownerId, account.id, recentCutoffIso]
        : [visitor.ownerId, recentCutoffIso];
      const { results: videoRows } = await db
        .prepare(
          `SELECT id, prompt, model_display_name AS modelName, status, error_message AS errorMessage, updated_at AS updatedAt
             FROM video_generations
            WHERE ${whereClause}
              AND (status IN ('preparing', 'queued', 'processing', 'running', 'submitting') OR (status IN ('succeeded', 'completed', 'failed') AND updated_at >= ?))
            ORDER BY updated_at DESC
            LIMIT 6`,
        )
        .bind(...binds)
        .all<{
          id: string;
          prompt: string;
          modelName: string;
          status: string;
          errorMessage: string | null;
          updatedAt: string;
        }>();

      for (const row of videoRows) {
        const isDone = row.status === "succeeded" || row.status === "completed";
        const isFailed = row.status === "failed";
        items.push({
          id: `video:${row.id}`,
          kind: "video",
          title: row.prompt.trim().slice(0, 22) || `${row.modelName} 视频`,
          status: isDone ? "done" : isFailed ? "failed" : "running",
          detail: isDone
            ? `${row.modelName} 渲染完成，点击播放`
            : isFailed
              ? row.errorMessage || "视频生成失败（积分已退回）"
              : `${row.modelName} 正在云端渲染…`,
          href: "/workspace?view=videos",
          updatedAt: row.updatedAt,
        });
      }
    } catch {
      // ignore if video_generations table does not exist
    }

    // 3. Active in-memory chat runs belonging to this visitor/account
    try {
      const whereClause = account?.id ? "(owner_id = ? OR account_id = ?)" : "owner_id = ?";
      const binds = account?.id ? [visitor.ownerId, account.id] : [visitor.ownerId];
      const { results: sessionRows } = await db
        .prepare(`SELECT id, title, updated_at AS updatedAt FROM chat_sessions WHERE ${whereClause} ORDER BY updated_at DESC LIMIT 8`)
        .bind(...binds)
        .all<{ id: string; title: string; updatedAt: string }>();

      for (const s of sessionRows) {
        const activeRun = chatRunManager.getActiveRun(s.id);
        if (activeRun && activeRun.status === "running") {
          items.push({
            id: `chat:${s.id}`,
            kind: "chat",
            title: s.title || "AI 自由对话",
            status: "running",
            detail: `正在使用 ${activeRun.model} 生成回复…`,
            href: `/workspace?view=chat&chatId=${encodeURIComponent(s.id)}`,
            updatedAt: activeRun.createdAt,
          });
        }
      }
    } catch {
      // ignore
    }

    items.sort((a, b) => {
      const aActive = a.status === "running" || a.status === "queued" ? 1 : 0;
      const bActive = b.status === "running" || b.status === "queued" ? 1 : 0;
      if (aActive !== bActive) return bActive - aActive;
      return b.updatedAt.localeCompare(a.updatedAt);
    });

    const runningCount = items.filter((item) => item.status === "running" || item.status === "queued").length;

    return reply({
      runningCount,
      tasks: items.slice(0, 8),
      checkedAt: new Date().toISOString(),
    });
  });
}
