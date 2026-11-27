import { ensureVisitor } from "@/lib/platform/sessions";
import { accessibleOwners } from "@/lib/platform/access";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { appendVersion, readThread } from "@/lib/platform/threads";

export async function POST(request: Request) {
  return withApi(request, async (db) => {
    const { title, html, requestId } = await readObject(request, 1_100_000);
    if (
      typeof html !== "string" || !html.trim() || new TextEncoder().encode(html).length > 512 * 1024 ||
      typeof title !== "string" || !title.trim() || title.length > 96 ||
      typeof requestId !== "string" || !/^[a-f\d-]{36}$/.test(requestId)
    ) throw new ApiError(400, "请导入 512 KB 以内的静态网页。");
    const visitor = await ensureVisitor(db, request);
    const id = await db.transaction(async (tx) => {
      const now = Date.now();
      // Serialize project creation with other submissions by the same signed-in owner.
      const owner = await tx.prepare(`
        SELECT o.id FROM sessions s JOIN owners o ON o.id = s.owner_id
         WHERE s.token_hash = ? AND s.expires_at > ? FOR UPDATE`)
        .bind(visitor.tokenHash, now).first<string>("id");
      if (!owner) throw new ApiError(409, "当前会话已发生变化，请刷新后重试。");
      const existing = await tx.prepare(`
        SELECT p.id, (SELECT v.html FROM versions v WHERE v.project_id=p.id AND COALESCE(v.thread_id,v.project_id)=p.id
                      AND v.label='导入源码' ORDER BY v.seq LIMIT 1) AS html
          FROM projects p WHERE p.creation_request_id = ? AND p.owner_id IN (${accessibleOwners})
         ORDER BY p.seq`)
        .bind(requestId, visitor.tokenHash, now).all<{ id: string; html: string | null }>();
      if (existing.results.length) {
        const replay = existing.results.find((project) => project.html === html);
        if (!replay) throw new ApiError(409, "这次导入与先前保存的内容不同，请重新选择文件。");
        return replay.id;
      }
      const projectId = crypto.randomUUID();
      const timestamp = new Date(now).toISOString();
      await tx.prepare("INSERT INTO projects (id, owner_id, creation_request_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(projectId, owner, requestId, title.trim(), timestamp, timestamp).run();
      const thread = await readThread(tx, projectId, projectId, true);
      await appendVersion(tx, thread, {id: crypto.randomUUID(), label: "导入源码", html, at: timestamp, parentVersionId: null});
      return projectId;
    });
    return reply({ id }, 201, visitor.cookie);
  });
}
