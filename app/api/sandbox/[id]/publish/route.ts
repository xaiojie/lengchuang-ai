import { createHash } from "node:crypto";
import { workspaceKeyFor } from "@/lib/agent/run-manager";
import { withBasePath } from "@/lib/base-path";
import { requireThread } from "@/lib/platform/access";
import { ApiError, reply, withApi } from "@/lib/platform/http";
import { sandboxManager } from "@/lib/sandbox/docker-sandbox";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

function buildPublishedPlaceholderHtml(title: string, projectId: string): string {
  const safe = title.replace(/[<>&"]/g, "");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${safe}</title></head><body><p>正在加载 ${safe}（/p/${projectId}）…</p></body></html>`;
}

export function POST(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const threadParam = new URL(request.url).searchParams.get("thread") ?? undefined;
    const { project, thread } = await requireThread(db, request, id, threadParam, false);
    const wsKey = workspaceKeyFor(id, thread.id);

    // 1. Gather latest files from active workspace or fallback to latest stored sandbox-node bundle
    let files = await sandboxManager.snapshotFiles(wsKey);
    if (Object.keys(files).length === 0 && thread.headVersionId) {
      const row = await db
        .prepare("SELECT bundle_json AS bundleJson FROM version_bundles WHERE version_id = ? AND runtime = 'sandbox-node'")
        .bind(thread.headVersionId)
        .first<{ bundleJson: string }>();
      if (row?.bundleJson) {
        try {
          const parsed = JSON.parse(row.bundleJson) as { files?: Record<string, string> };
          if (parsed.files) files = parsed.files;
        } catch {
          // ignore
        }
      }
    }

    if (Object.keys(files).length === 0 || !files["package.json"]) {
      throw new ApiError(400, "当前项目还没有可发布的全栈源码，请先让 AI 生成应用后再发布。");
    }

    // 2. Build production bundle (tsc + vite build --base=/p/<id>/) and boot lightweight Express + SQLite container
    let deployed;
    try {
      deployed = await sandboxManager.deployPublished(id, files);
    } catch (err) {
      throw new ApiError(400, err instanceof Error ? err.message : "发布构建失败，请先修复代码报错后重试。");
    }

    // 3. Persist immutable version snapshot + update publications table in MySQL
    const bundleJson = JSON.stringify({
      format: "lengchuang.sandbox.v2",
      runtime: "sandbox-node",
      files,
    });
    const editHash = createHash("sha256").update(bundleJson).digest("hex");
    const nowIso = new Date().toISOString();
    const placeholderHtml = buildPublishedPlaceholderHtml(project.title, id);

    const versionId = await db.transaction(async (tx) => {
      const { thread: lockedThread } = await requireThread(tx, request, id, thread.id, true);
      const existing = await tx
        .prepare("SELECT id FROM versions WHERE thread_id = ? AND edit_hash = ?")
        .bind(lockedThread.id, editHash)
        .first<{ id: string }>();

      let targetVersionId = existing?.id;
      if (!targetVersionId) {
        targetVersionId = crypto.randomUUID();
        await tx
          .prepare(
            `INSERT INTO versions(id, project_id, thread_id, published_base_version_id, parent_version_id, parent_known, edit_hash, detached, label, html, created_at)
             VALUES(?, ?, ?, ?, ?, 1, ?, 0, ?, ?, ?)`,
          )
          .bind(
            targetVersionId,
            id,
            lockedThread.id,
            lockedThread.publishedBaseVersionId ?? null,
            lockedThread.headVersionId ?? null,
            editHash,
            "全栈发布版本",
            placeholderHtml,
            nowIso,
          )
          .run();

        await tx
          .prepare(
            `INSERT INTO version_bundles(version_id, project_id, runtime, bundle_json)
             VALUES(?, ?, 'sandbox-node', ?)
             ON DUPLICATE KEY UPDATE runtime = VALUES(runtime), bundle_json = VALUES(bundle_json)`,
          )
          .bind(targetVersionId, id, bundleJson)
          .run();

        await tx
          .prepare("UPDATE project_threads SET head_version_id = ?, updated_at = ? WHERE id = ?")
          .bind(targetVersionId, nowIso, lockedThread.id)
          .run();
      }

      await tx
        .prepare(
          `INSERT INTO publications(project_id, version_id, published_at)
           VALUES(?, ?, ?)
           ON DUPLICATE KEY UPDATE version_id = VALUES(version_id), published_at = VALUES(published_at)`,
        )
        .bind(id, targetVersionId, nowIso)
        .run();

      await tx
        .prepare("UPDATE project_threads SET published_base_version_id = ?, updated_at = ? WHERE id = ? AND project_id = ?")
        .bind(targetVersionId, nowIso, lockedThread.id, id)
        .run();

      return targetVersionId;
    });

    return reply({
      url: withBasePath(`/p/${encodeURIComponent(id)}/`),
      versionId,
      publishedAt: nowIso,
      runtime: deployed.runtime,
      buildOutput: deployed.buildOutput.slice(-2000),
    });
  });
}
