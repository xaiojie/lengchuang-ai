import { ensureVisitor } from "@/lib/platform/sessions";
import { accessibleOwners } from "@/lib/platform/access";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { appendVersion, checkSource, readThread } from "@/lib/platform/threads";
import { submittedBundle, readBundle, renderBundle } from "@/lib/platform/version-source";
import { MAX_HANDOFF_BYTES } from "@/shared/web-bundle.mjs";

export async function POST(request: Request) {
  return withApi(request, async (db) => {
    const data = await readObject(request, MAX_HANDOFF_BYTES);
    const { title, requestId } = data;
    const bundle = data.bundle == null ? null : submittedBundle(data.bundle, data.html);
    if (
      typeof title !== "string" || !title.trim() || title.length > 96 ||
      typeof requestId !== "string" || !/^[a-f\d-]{36}$/.test(requestId)
    ) throw new ApiError(400, "导入项目名称或请求标识无效。");
    const visitor = await ensureVisitor(db, request);
    const html = bundle ? await renderBundle(bundle) : data.html;
    checkSource(html);
    const id = await db.transaction(async (tx) => {
      const now = Date.now();
      // Serialize project creation with other submissions by the same signed-in owner.
      const owner = await tx.prepare(`
        SELECT o.id FROM sessions s JOIN owners o ON o.id = s.owner_id
         WHERE s.token_hash = ? AND s.expires_at > ? FOR UPDATE`)
        .bind(visitor.tokenHash, now).first<string>("id");
      if (!owner) throw new ApiError(409, "当前会话已发生变化，请刷新后重试。");
      const existing = await tx.prepare(`
        SELECT p.id, (SELECT v.id FROM versions v WHERE v.project_id=p.id AND COALESCE(v.thread_id,v.project_id)=p.id
                      AND v.label='导入源码' AND BINARY v.html=BINARY ? ORDER BY v.seq LIMIT 1) AS version
          FROM projects p WHERE p.creation_request_id = ? AND p.owner_id IN (${accessibleOwners})
         ORDER BY p.seq`)
        .bind(html, requestId, visitor.tokenHash, now).all<{ id: string; version: string | null }>();
      if (existing.results.length) {
        for (const project of existing.results) {
          if (project.version && JSON.stringify(await readBundle(tx, project.id, project.version)) === JSON.stringify(bundle))
            return project.id;
        }
        throw new ApiError(409, "这次导入与先前保存的内容不同，请重新选择文件。");
      }
      const projectId = crypto.randomUUID();
      const timestamp = new Date(now).toISOString();
      await tx.prepare("INSERT INTO projects (id, owner_id, creation_request_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(projectId, owner, requestId, title.trim(), timestamp, timestamp).run();
      const thread = await readThread(tx, projectId, projectId, true);
      await appendVersion(tx, thread, {id: crypto.randomUUID(), label: "导入源码", html, bundle, at: timestamp, parentVersionId: null});
      return projectId;
    });
    return reply({ id }, 201, visitor.cookie);
  });
}
