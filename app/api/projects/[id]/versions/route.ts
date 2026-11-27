import { queueStart } from "@/lib/runner/eligibility";
import { requireProject } from "@/lib/platform/access";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";

type Context = { params: Promise<{ id: string }> };
export const dynamic = "force-dynamic";

export function GET(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await requireProject(db, request, (await params).id);
    const selected = new URL(request.url).searchParams.get("version");
    const entries = await db
      .prepare("SELECT id, label, created_at AS createdAt FROM versions WHERE project_id = ? ORDER BY seq DESC")
      .bind(id).all<{ id: string; label: string; createdAt: string }>();
    const versionId = selected || entries.results[0]?.id;
    const source = versionId
      ? await db.prepare("SELECT html FROM versions WHERE id = ? AND project_id = ?").bind(versionId, id).first<string>("html")
      : null;
    if (selected && source === null) throw new ApiError(404, "找不到这个版本。");
    const publication = await db.prepare(
      "SELECT version_id AS versionId, published_at AS publishedAt FROM publications WHERE project_id = ?",
    ).bind(id).first();
    return reply({ versions: entries.results, source, publication });
  });
}

export function POST(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const data = await readObject(request, 1_080_000);
    const result = await db.transaction(async (tx) => {
      await requireProject(tx, request, id, true);
      const now = new Date().toISOString();
      if (data.action === "publish") {
        if (typeof data.version !== "string") throw new ApiError(400, "请选择要发布的版本。");
        const found = await tx.prepare("SELECT id FROM versions WHERE id = ? AND project_id = ?")
          .bind(data.version, id).first();
        if (!found) throw new ApiError(404, "没有可发布的版本。");
        await tx.prepare(`
          INSERT INTO publications (project_id, version_id, published_at) VALUES (?, ?, ?)
          ON DUPLICATE KEY UPDATE version_id = ?, published_at = ?`)
          .bind(id, data.version, now, data.version, now).run();
        return { url: "/p/" + id };
      }
      if (data.action !== "save" && data.action !== "restore") throw new ApiError(400, "未知的版本操作。");
      if (typeof data.base !== "string") throw new ApiError(400, "请刷新后再保存。");
      let source = data.html;
      if (data.action === "restore") {
        if (typeof data.version !== "string") throw new ApiError(400, "请选择要恢复的版本。");
        source = await tx.prepare("SELECT html FROM versions WHERE project_id = ? AND id = ?")
          .bind(id, data.version).first<string>("html");
        if (source === null) throw new ApiError(404, "找不到这个版本。");
      }
      if (typeof source !== "string" || !source.trim() || new TextEncoder().encode(source).length > 512 * 1024)
        throw new ApiError(400, "网页源码需为有效文本，最多 512 KB。");
      const latest = await tx.prepare("SELECT id FROM versions WHERE project_id = ? ORDER BY seq DESC LIMIT 1")
        .bind(id).first<string>("id");
      const pending = await tx.prepare("SELECT id FROM jobs WHERE project_id = ? AND created_at>=? AND status IN ('running', 'queued') LIMIT 1")
        .bind(id, queueStart()).first();
      if ((latest ?? "") !== data.base || pending) throw new ApiError(409, "项目正在生成或版本已经更新，请刷新后重试。");
      const version = crypto.randomUUID();
      await tx.prepare("INSERT INTO versions (id, project_id, label, html, created_at) VALUES (?, ?, ?, ?, ?)")
        .bind(version, id, data.action === "restore" ? "恢复历史版本" : "手动编辑", source, now).run();
      return { version };
    });
    return reply(result);
  });
}
