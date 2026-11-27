import { requireProject } from "@/lib/platform/access";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
type Context = { params: Promise<{ id: string }> };
export const dynamic = "force-dynamic";

export function GET(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await requireProject(db, request, (await params).id);
    const selected = new URL(request.url).searchParams.get("version");
    const entries = await db
      .prepare("SELECT id,label,created_at AS createdAt FROM versions WHERE project_id=? ORDER BY rowid DESC")
      .bind(id)
      .all();
    const versionId = selected || entries.results[0]?.id || "";
    const source = versionId
      ? await db
          .prepare("SELECT html FROM versions WHERE id=? AND project_id=?")
          .bind(versionId, id)
          .first<string>("html")
      : null;
    if (selected && source === null) throw new ApiError(404, "找不到这个版本。");
    const publication = await db
      .prepare(
        "SELECT version_id AS versionId,published_at AS publishedAt FROM publications WHERE project_id=?",
      )
      .bind(id)
      .first();
    return reply({ versions: entries.results, source, publication });
  });
}

export function POST(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await requireProject(db, request, (await params).id);
    const data = await readObject(request, 1080000);
    const now = new Date().toISOString();
    if (data.action === "publish") {
      if (typeof data.version !== "string") throw new ApiError(400, "请选择要发布的版本。");
      const written = await db
        .prepare(
          `INSERT INTO publications(project_id,version_id,published_at) SELECT project_id,id,? FROM versions WHERE id=? AND project_id=?
        ON CONFLICT(project_id) DO UPDATE SET version_id=excluded.version_id,published_at=excluded.published_at`,
        )
        .bind(now, data.version, id)
        .run();
      if (!written.meta.changes) throw new ApiError(404, "没有可发布的版本。");
      return reply({ url: "/p/" + id });
    }
    if (data.action !== "save" && data.action !== "restore") throw new ApiError(400, "未知的版本操作。");
    if (typeof data.base !== "string") throw new ApiError(400, "请刷新后再保存。");
    const source =
      data.action === "restore" && typeof data.version === "string"
        ? await db
            .prepare("SELECT html FROM versions WHERE project_id=? AND id=?")
            .bind(id, data.version)
            .first<string>("html")
        : data.html;
    if (typeof source !== "string" || !source.trim() || new TextEncoder().encode(source).length > 512 * 1024)
      throw new ApiError(400, "网页源码需为有效文本，最多 512 KB。");
    const version = crypto.randomUUID();
    const saved = await db
      .prepare(
        `INSERT INTO versions(id,project_id,label,html,created_at) SELECT ?,?,?,?,?
      WHERE coalesce((SELECT id FROM versions WHERE project_id=? ORDER BY rowid DESC LIMIT 1),'')=?
      AND NOT EXISTS (SELECT 1 FROM jobs WHERE project_id=? AND status IN ('running','queued'))`,
      )
      .bind(
        version,
        id,
        data.action === "restore" ? "恢复历史版本" : "手动编辑",
        source,
        now,
        id,
        data.base,
        id,
      )
      .run();
    if (!saved.meta.changes) throw new ApiError(409, "项目正在生成或版本已经更新，请刷新后重试。");
    return reply({ version });
  });
}
