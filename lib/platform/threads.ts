import type { PlatformDatabase } from "@/db";
import type { ModelSelection } from "@/lib/models";
import { ApiError } from "./http";
import { type WebBundle } from "@/shared/web-bundle.mjs";
import { readBundle } from "./version-source";

export interface ProjectThread extends ModelSelection {
  id: string;
  projectId: string;
  title: string;
  baseVersionId: string | null;
  headVersionId: string | null;
  publishedBaseVersionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export function missingThread() {
  return new ApiError(404, "找不到这个项目中的对话。");
}

// Old executables can still write projects, versions and publications without thread columns.
// The default thread follows those writes on the first read after an upgrade or a rollback.
const selectThread = `
  SELECT t.id,t.project_id AS projectId,t.title,t.base_version_id AS baseVersionId,
         IF(t.id=p.id,p.provider,t.provider) AS provider,IF(t.id=p.id,p.model,t.model) AS model,
         IF(t.id=p.id,p.reasoning_effort,t.reasoning_effort) AS reasoningEffort,
         IF(t.id=p.id,(SELECT v.id FROM versions v WHERE v.project_id=p.id
              AND (v.thread_id=t.id OR v.thread_id IS NULL) AND v.detached=0 ORDER BY v.seq DESC LIMIT 1),
              t.head_version_id) AS headVersionId,
         IF(t.id=p.id AND COALESCE(published.thread_id,published.project_id)=t.id,
              published.id,t.published_base_version_id) AS publishedBaseVersionId,
         t.created_at AS createdAt,IF(t.id=p.id,GREATEST(t.updated_at,
           COALESCE((SELECT m.created_at FROM messages m WHERE m.project_id=p.id AND m.thread_id IS NULL
                     ORDER BY m.seq DESC LIMIT 1),t.updated_at),
           COALESCE((SELECT v.created_at FROM versions v WHERE v.project_id=p.id AND v.thread_id IS NULL
                     ORDER BY v.seq DESC LIMIT 1),t.updated_at)),t.updated_at) AS updatedAt
    FROM project_threads t JOIN projects p ON p.id=t.project_id
    LEFT JOIN publications b ON b.project_id=t.project_id
    LEFT JOIN versions published ON published.id=b.version_id AND published.project_id=t.project_id`;

export async function ensureDefaultThread(db: PlatformDatabase, projectId: string) {
  await db.prepare(`
    INSERT INTO project_threads (id,project_id,title,provider,model,reasoning_effort,head_version_id,published_base_version_id,created_at,updated_at)
    SELECT p.id,p.id,'默认对话',p.provider,p.model,p.reasoning_effort,
           (SELECT v.id FROM versions v WHERE v.project_id=p.id AND (v.thread_id=p.id OR v.thread_id IS NULL)
            AND v.detached=0 ORDER BY v.seq DESC LIMIT 1),
           b.version_id,p.created_at,p.updated_at
      FROM projects p LEFT JOIN publications b ON b.project_id=p.id WHERE p.id=?
    ON DUPLICATE KEY UPDATE id=project_threads.id`).bind(projectId).run();
}

export async function readThread(db: PlatformDatabase, projectId: string, threadId: string, forUpdate = false): Promise<ProjectThread> {
  const read = async () => {
    if (forUpdate) {
      const locked = await db.prepare("SELECT id FROM project_threads WHERE project_id=? AND id=? FOR UPDATE")
        .bind(projectId, threadId).first();
      if (!locked) return null;
    }
    return db.prepare(selectThread + " WHERE t.project_id=? AND t.id=?").bind(projectId, threadId).first<ProjectThread>();
  };
  let thread = await read();
  if (!thread && threadId === projectId) {
    await ensureDefaultThread(db, projectId);
    thread = await read();
  }
  if (!thread) throw missingThread();
  return thread;
}

export async function listThreads(db: PlatformDatabase, projectId: string) {
  await readThread(db, projectId, projectId);
  return (await db.prepare(selectThread + " WHERE t.project_id=? ORDER BY t.id=p.id DESC,t.updated_at DESC,t.id")
    .bind(projectId).all<ProjectThread>()).results;
}

async function branchSource(tx: PlatformDatabase, projectId: string, versionId: string) {
  const source = await tx.prepare(`SELECT COALESCE(v.thread_id,v.project_id) AS threadId,
      IF(b.version_id=v.id,v.id,v.published_base_version_id) AS anchor
    FROM versions v LEFT JOIN publications b ON b.project_id=v.project_id WHERE v.project_id=? AND v.id=?`)
    .bind(projectId, versionId).first<{threadId: string; anchor: string | null}>();
  if (!source) throw new ApiError(404, "找不到这个项目中的起始版本。");
  return source;
}

/** The current head, the fork point and this conversation's own historical versions are admissible inputs. */
export async function draftPublicationBase(tx: PlatformDatabase, thread: ProjectThread, base: string | null) {
  if (base === thread.headVersionId) return thread.publishedBaseVersionId;
  if (base === null) {
    if (thread.baseVersionId === null) return null;
  } else {
    const source = await branchSource(tx, thread.projectId, base);
    if (source.threadId === thread.id || base === thread.baseVersionId) return source.anchor;
  }
  throw new ApiError(404, "找不到这个对话中的修改起始版本。");
}

export async function createThread(tx: PlatformDatabase, projectId: string, data: Record<string, unknown>) {
  const title = typeof data.title === "string" ? data.title.trim() : "";
  if (!title || title.length > 96) throw new ApiError(400, "请填写 96 个字符以内的对话标题。");
  if (typeof data.requestId !== "string" || !/^[A-Za-z0-9._:~-]{1,128}$/.test(data.requestId))
    throw new ApiError(400, "请求标识无效，请重新提交。");
  const requested = data.baseVersionId;
  if (requested !== undefined && requested !== null && (typeof requested !== "string" || !requested || requested.length > 128))
    throw new ApiError(400, "请选择有效的分支起始版本。");
  const mode = requested === undefined ? "published" : requested === null ? "empty" : "version";
  const existing = await tx.prepare(`SELECT id,title,base_mode AS mode,base_version_id AS baseVersionId FROM project_threads
    WHERE project_id=? AND creation_request_id=?`).bind(projectId, data.requestId)
    .first<{id: string; title: string; mode: string; baseVersionId: string | null}>();
  if (existing) {
    if (existing.title !== title || existing.mode !== mode || (mode === "version" && existing.baseVersionId !== requested)) {
      throw new ApiError(409, "这个请求已用来创建另一条对话，请重新提交。");
    }
    return readThread(tx, projectId, existing.id);
  }
  const published = await tx.prepare("SELECT version_id FROM publications WHERE project_id=?").bind(projectId).first<string>("version_id");
  const base = requested === undefined ? published : requested;
  const defaultThread = await readThread(tx, projectId, projectId);
  let model: ModelSelection = defaultThread;
  let anchor: string | null = null;
  if (base !== null) {
    const source = await branchSource(tx, projectId, base);
    if (source.threadId !== defaultThread.id) model = await readThread(tx, projectId, source.threadId);
    anchor = source.anchor;
  }
  const id = crypto.randomUUID();
  const at = new Date().toISOString();
  await tx.prepare(`INSERT INTO project_threads
    (id,project_id,creation_request_id,base_mode,title,provider,model,reasoning_effort,base_version_id,head_version_id,published_base_version_id,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(id, projectId, data.requestId, mode, title, model.provider, model.model, model.reasoningEffort ?? null, base, base, anchor, at, at).run();
  await tx.prepare("UPDATE projects SET updated_at=GREATEST(updated_at,?) WHERE id=?").bind(at, projectId).run();
  return readThread(tx, projectId, id);
}

export function checkSource(source: unknown): asserts source is string {
  if (typeof source !== "string" || !source.trim() || new TextEncoder().encode(source).length > 512 * 1024)
    throw new ApiError(400, "网页源码需为有效文本，最多 512 KB。");
}

/** The transaction must already hold this thread's write lock. */
export async function appendVersion(tx: PlatformDatabase, thread: ProjectThread, version: {
  id: string; label: string; html: string; at: string; detached?: boolean; publishedBaseVersionId?: string | null;
  parentVersionId: string | null | undefined; restoredFromVersionId?: string; editHash?: string; bundle?: WebBundle | null;
}) {
  const { id, label, html, at, detached = false, publishedBaseVersionId = thread.publishedBaseVersionId } = version;
  await tx.prepare(`INSERT INTO versions (id,project_id,thread_id,label,html,created_at,published_base_version_id,detached,
      parent_version_id,parent_known,restored_from_version_id,edit_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(id, thread.projectId, thread.id, label, html, at, publishedBaseVersionId, detached,
      version.parentVersionId ?? null, version.parentVersionId !== undefined, version.restoredFromVersionId ?? null, version.editHash ?? null).run();
  if (version.bundle) {
    await tx.prepare("INSERT INTO version_bundles (version_id,project_id,runtime,bundle_json) VALUES (?,?,?,?)")
      .bind(id, thread.projectId, version.bundle.runtime, JSON.stringify(version.bundle)).run();
  }
  await tx.prepare(`UPDATE project_threads SET updated_at=GREATEST(updated_at,?),
      head_version_id=IF(?,head_version_id,?) WHERE project_id=? AND id=?`)
    .bind(at, detached, id, thread.projectId, thread.id).run();
  await tx.prepare("UPDATE projects SET updated_at=GREATEST(updated_at,?) WHERE id=?").bind(at, thread.projectId).run();
}

/** Called in the same transaction as settling a still-running job. A late result remains recoverable in history. */
export async function writeGeneratedVersion(tx: PlatformDatabase, data: {
  projectId: string; threadId: string; jobId: string; baseVersionId: string | null; html: string; at: string; bundle?: WebBundle | null;
}): Promise<"saved" | "unchanged" | "conflict"> {
  checkSource(data.html);
  const { projectId, threadId, jobId } = data;
  const thread = await readThread(tx, projectId, threadId, true);
  const job = await tx.prepare(`SELECT base_version_id AS baseVersionId,started_at AS startedAt FROM jobs
    WHERE id=? AND project_id=? AND COALESCE(thread_id,project_id)=?`).bind(jobId, projectId, threadId)
    .first<{baseVersionId: string | null; startedAt: string | null}>();
  if (!job || job.baseVersionId !== data.baseVersionId) throw new ApiError(409, "任务的对话或版本基线已经变化。");
  const replay = await tx.prepare(`SELECT detached FROM versions WHERE id=? AND project_id=?
    AND COALESCE(thread_id,project_id)=?`).bind(jobId, projectId, threadId).first<{detached: number}>();
  if (replay) return replay.detached ? "conflict" : "saved";
  const head = thread.headVersionId && await tx.prepare("SELECT html FROM versions WHERE project_id=? AND id=?")
    .bind(projectId, thread.headVersionId).first<string>("html");
  if (head === data.html && thread.headVersionId &&
      JSON.stringify(await readBundle(tx, projectId, thread.headVersionId)) === JSON.stringify(data.bundle ?? null)) return "unchanged";
  const detached = thread.headVersionId !== data.baseVersionId;
  // A fork from a late result inherits the input version's publication baseline. The current
  // thread might already have published a different manual edit while this result was running.
  // An already-running pre-upgrade task can have no recorded input. Keep its result recoverable.
  const parent = job.startedAt !== null || job.baseVersionId !== null ? job.baseVersionId : undefined;
  const anchor = parent === undefined ? null : await draftPublicationBase(tx, thread, parent);
  await appendVersion(tx, thread, {
    id: jobId, label: detached ? "生成草稿（待应用）" : "对话生成", html: data.html, at: data.at,
    detached, publishedBaseVersionId: anchor, parentVersionId: parent, bundle: data.bundle,
  });
  return detached ? "conflict" : "saved";
}
