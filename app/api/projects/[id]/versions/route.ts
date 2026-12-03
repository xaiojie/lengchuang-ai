import { createHash } from "node:crypto";
import type { PlatformDatabase } from "@/db";
import { withBasePath } from "@/lib/base-path";
import { requireThread } from "@/lib/platform/access";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { appendVersion, checkSource, draftPublicationBase, type ProjectThread } from "@/lib/platform/threads";
import { readBundle, submittedBundle, renderBundle } from "@/lib/platform/version-source";
import { checkBackendForPublish } from "@/lib/platform/app-executor";
import { MAX_HANDOFF_BYTES, readBundleManifest, type WebBundle } from "@/shared/web-bundle.mjs";

type Context = {params: Promise<{id: string}>};
type Publication = {versionId: string; publishedAt: string};
export const dynamic = "force-dynamic";

function publication(db: PlatformDatabase, projectId: string) {
  return db.prepare("SELECT version_id AS versionId,published_at AS publishedAt FROM publications WHERE project_id=?")
    .bind(projectId).first<Publication>();
}

async function versionSource(db: PlatformDatabase, thread: ProjectThread, version: string, publicId: string | null) {
  const source = await db.prepare(`SELECT html FROM versions WHERE project_id=? AND id=?
    AND (COALESCE(thread_id,project_id)=? OR id=? OR id=?)`)
    .bind(thread.projectId, version, thread.id, thread.baseVersionId, publicId).first<string>("html");
  if (source === null) throw new ApiError(404, "找不到这个对话中的版本。");
  return source;
}

export function GET(request: Request, {params}: Context) {
  return withApi(request, async db => {
    const {thread} = await requireThread(db, request, (await params).id);
    const selected = new URL(request.url).searchParams.get("version") ?? thread.headVersionId;
    const [current, versions, bundle] = await Promise.all([
      publication(db, thread.projectId),
      db.prepare(`SELECT id,label,COALESCE(thread_id,project_id) AS threadId,detached,
        parent_version_id AS parentVersionId,parent_known AS parentKnown,restored_from_version_id AS restoredFromVersionId,created_at AS createdAt
        FROM versions WHERE project_id=? AND (COALESCE(thread_id,project_id)=? OR id=?) ORDER BY seq DESC`)
        .bind(thread.projectId, thread.id, thread.baseVersionId)
        .all<{id: string; label: string; threadId: string; detached: number; parentVersionId: string | null;
          parentKnown: number; restoredFromVersionId: string | null; createdAt: string}>(),
      selected === null ? Promise.resolve(null) : readBundle(db, thread.projectId, selected),
    ]);
    const source = selected === null ? null : await versionSource(db, thread, selected, current?.versionId ?? null);
    return reply({thread, versions: versions.results.map(row => ({...row, detached: !!row.detached, parentKnown: !!row.parentKnown})), source, bundle, publication: current});
  });
}

function publicationConflict(thread: ProjectThread, current: string | null) {
  return reply({
    code: "publication_conflict", error: "公开版本已更新。请查看当前公开版本，确认后可将本对话草稿重新应用到公开地址。",
    currentPublishedVersionId: current, draftVersionId: thread.headVersionId, publishedBaseVersionId: thread.publishedBaseVersionId,
  }, 409);
}

async function checkPublish(tx: PlatformDatabase, thread: ProjectThread, data: Record<string, unknown>) {
  if (typeof data.version !== "string") throw new ApiError(400, "请选择要发布的版本。");
  const found = await tx.prepare(`SELECT id FROM versions WHERE project_id=? AND id=?
    AND (COALESCE(thread_id,project_id)=? OR id=?)`).bind(thread.projectId, data.version, thread.id, thread.baseVersionId).first();
  if (!found) throw new ApiError(404, "找不到这个对话中的发布版本。");
  if (data.version !== thread.headVersionId)
    return reply({code: "draft_conflict", error: "对话草稿已更新。要发布历史内容，请先恢复为新的草稿版本。", draftVersionId: thread.headVersionId}, 409);
  const current = (await publication(tx, thread.projectId))?.versionId ?? null;
  // A repeated publish of the same immutable version changes no data.
  if (current === data.version) return reply({url: withBasePath("/p/" + thread.projectId)});
  const seen = data.basePublishedVersionId;
  if (seen !== undefined && seen !== null && (typeof seen !== "string" || !seen || seen.length > 128))
    throw new ApiError(400, "公开版本标识无效，请重新打开发布面板。");
  // Old tabs only get first-publication or idempotent semantics. Even an explicit reapply must
  // compare the public version the user reviewed, under the same project write lock as the update.
  if ((seen === undefined ? current !== null || data.reapply === true : seen !== current) ||
      (thread.publishedBaseVersionId !== current && data.reapply !== true)) return publicationConflict(thread, current);
  return null;
}

async function publish(tx: PlatformDatabase, thread: ProjectThread, data: Record<string, unknown>, at: string) {
  const denied = await checkPublish(tx, thread, data);
  if (denied) return denied;
  const version = data.version as string;
  await tx.prepare(`INSERT INTO publications (project_id,version_id,published_at) VALUES (?,?,?)
    ON DUPLICATE KEY UPDATE version_id=?,published_at=?`).bind(thread.projectId, version, at, version, at).run();
  await tx.prepare("UPDATE project_threads SET published_base_version_id=? WHERE id=? AND project_id=?")
    .bind(version, thread.id, thread.projectId).run();
  return reply({url: withBasePath("/p/" + thread.projectId)});
}

function retainedDraft(thread: ProjectThread, retainedVersionId: string) {
  return reply({code: "draft_conflict", error: "这个对话已有更新。你的改动已保存在版本历史中，可以比较后重新应用。",
    draftVersionId: thread.headVersionId, retainedVersionId}, 409);
}

export function POST(request: Request, {params}: Context) {
  return withApi(request, async db => {
    const {id} = await params;
    const data = await readObject(request, MAX_HANDOFF_BYTES);
    if (data.action === "compile") {
      await requireThread(db, request, id);
      return reply({ html: await renderBundle(submittedBundle(data.bundle)) });
    }
    if (data.action === "publish") {
      const {thread} = await requireThread(db, request, id);
      const denied = await checkPublish(db, thread, data);
      if (denied) return denied;
      const candidate = await readBundle(db, id, data.version as string);
      // Boot the immutable candidate with empty disposable data before taking the publication lock.
      if (candidate && candidate.runtime !== "static") await checkBackendForPublish(id, candidate);
    }
    return db.transaction(async tx => {
      const {thread} = await requireThread(tx, request, id, undefined, true);
      const at = new Date().toISOString();
      if (data.action === "publish") return publish(tx, thread, data, at);
      if (data.action !== "save" && data.action !== "restore") throw new ApiError(400, "未知的版本操作。");
      if (data.base !== null && (typeof data.base !== "string" || data.base.length > 128))
        throw new ApiError(400, "请刷新后再保存。");
      const base = data.base || null;
      const anchor = await draftPublicationBase(tx, thread, base);
      let source = data.html;
      let bundle: WebBundle | null = null;
      let restoredFrom: string | undefined;
      if (data.action === "restore") {
        if (typeof data.version !== "string") throw new ApiError(400, "请选择要恢复的版本。");
        restoredFrom = data.version;
        source = await versionSource(tx, thread, restoredFrom, null);
        bundle = await readBundle(tx, id, restoredFrom);
      } else if (data.bundle != null) {
        bundle = submittedBundle(data.bundle, source);
        source = await renderBundle(bundle);
      } else if (base) {
        // An older open editor may submit just HTML. Preserve the version's backend files.
        const previous = await readBundle(tx, id, base);
        if (previous) {
          if (readBundleManifest(previous.files["lengchuang.json"]).frontend)
            throw new ApiError(409, "请重新打开源码面板，载入完整组件工程后再保存。");
          bundle = submittedBundle({...previous, files: {...previous.files, "index.html": source}});
        }
      }
      checkSource(source);
      // The same edit can be delivered by two tabs or retried after a lost response. The unique
      // per-thread digest covers its input, action and exact source bytes, including trailing spaces.
      const editHash = createHash("sha256").update(JSON.stringify([data.action,base,restoredFrom ?? null]))
        .update("\0").update(bundle ? JSON.stringify(bundle) : source).digest("hex");
      const replay = await tx.prepare("SELECT id FROM versions WHERE project_id=? AND thread_id=? AND edit_hash=?")
        .bind(thread.projectId,thread.id,editHash).first<string>("id");
      if (replay) return replay === thread.headVersionId ? reply({version: replay}) : retainedDraft(thread, replay);
      const version = crypto.randomUUID();
      const detached = base !== thread.headVersionId;
      const actionLabel = data.action === "restore" ? "恢复历史版本" : "手动编辑";
      await appendVersion(tx, thread, {id: version, label: detached ? actionLabel + "（待应用）" : actionLabel,
        html: source, bundle, at, detached, parentVersionId: base, restoredFromVersionId: restoredFrom,
        publishedBaseVersionId: anchor, editHash});
      return detached ? retainedDraft(thread, version) : reply({version});
    });
  });
}
