import { ensureVisitor } from "@/lib/platform/sessions";
import { accessibleOwners } from "@/lib/platform/access";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";

export async function POST(request: Request) {
  return withApi(request, async (db) => {
    const { title, html, requestId } = await readObject(request, 1100000);
    if (
      typeof html !== "string" ||
      !html.trim() ||
      new TextEncoder().encode(html).length > 512 * 1024 ||
      typeof title !== "string" ||
      !title.trim() ||
      title.length > 96 ||
      typeof requestId !== "string" ||
      !/^[a-f\d-]{36}$/.test(requestId)
    )
      throw new ApiError(400, "请导入 512 KB 以内的静态网页。");
    const visitor = await ensureVisitor(db, request);
    const id = crypto.randomUUID(),
      version = crypto.randomUUID(),
      now = new Date().toISOString();
    const results = await db.batch([
      db
        .prepare(
          `INSERT OR IGNORE INTO projects(id,owner_id,creation_request_id,title,created_at,updated_at) SELECT ?,?,?,?,?,?
        WHERE NOT EXISTS (SELECT 1 FROM projects WHERE creation_request_id=? AND owner_id IN (${accessibleOwners}))`,
        )
        .bind(
          id,
          visitor.ownerId,
          requestId,
          title.trim(),
          now,
          now,
          requestId,
          visitor.tokenHash,
          Date.now(),
        ),
      db
        .prepare(
          "INSERT INTO versions(id,project_id,label,html,created_at) SELECT ?,id,'导入源码',?,? FROM projects WHERE id=?",
        )
        .bind(version, html, now, id),
      db
        .prepare(
          `SELECT p.id,v.html FROM projects p JOIN versions v ON p.id=v.project_id WHERE p.creation_request_id=? AND p.owner_id IN (${accessibleOwners}) ORDER BY v.rowid LIMIT 1`,
        )
        .bind(requestId, visitor.tokenHash, Date.now()),
    ]);
    const found = results[2].results[0] as { id: string; html: string } | undefined;
    if (!found || found.html !== html)
      throw new ApiError(409, "这次导入与先前保存的内容不同，请重新选择文件。");
    return reply({ id: found.id }, 201, visitor.cookie);
  });
}
