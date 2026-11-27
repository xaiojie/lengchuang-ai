import { queueStart } from "@/lib/runner/eligibility";
import type { PlatformDatabase } from "@/db";
import { defaultSelection, isProvider, validSelection, type ModelSelection } from "@/lib/models";
import { scheduleTurn } from "@/lib/runner/gateway";
import { accessibleOwners, missingProject, selectProject, type Project } from "./access";
import { ApiError, readObject, reply } from "./http";
import { ensureVisitor, requestTokenHash } from "./sessions";

interface Turn { prompt: string; requestId: string; selection?: ModelSelection }
type SavedTurn = ModelSelection & { content: string };

async function readTurn(request: Request): Promise<Turn> {
  const { prompt, requestId, provider, model } = await readObject(request);
  if (typeof prompt !== "string" || !prompt.trim()) throw new ApiError(400, "请输入你的想法。");
  if (prompt.length > 8000) throw new ApiError(400, "每条消息最多可输入 8000 个字符。");
  if (typeof requestId !== "string" || !/^[A-Za-z0-9._:~-]{1,128}$/.test(requestId))
    throw new ApiError(400, "请求标识无效，请重新提交。");
  if (provider === undefined && model === undefined) return { prompt, requestId };
  if (!isProvider(provider) || typeof model !== "string" || !validSelection(provider, model))
    throw new ApiError(400, "这个模型当前不可选，请重新选择。");
  return { prompt, requestId, selection: { provider, model } };
}

function summary(project: Project) {
  const { id, title, updatedAt, provider, model } = project;
  return { id, title, updatedAt, provider, model };
}

function checkReplay(original: SavedTurn, turn: Turn) {
  if (original.content !== turn.prompt || (turn.selection &&
      (original.provider !== turn.selection.provider || original.model !== turn.selection.model)))
    throw new ApiError(409, "这个请求已提交过不同的内容或模型，请重新发送。");
}

async function saveTurn(tx: PlatformDatabase, projectId: string, turn: Turn, selected: ModelSelection, at: string) {
  const id = crypto.randomUUID();
  await tx.prepare("INSERT INTO messages(id,project_id,role,content,request_id,created_at) VALUES(?,?,'user',?,?,?)")
    .bind(id, projectId, turn.prompt, turn.requestId, at).run();
  await tx.prepare("INSERT INTO jobs(id,project_id,message_id,status,provider,model,created_at,updated_at) VALUES(?,?,?,'queued',?,?,?,?)")
    .bind(crypto.randomUUID(), projectId, id, selected.provider, selected.model, at, at).run();
}

export async function createProject(db: PlatformDatabase, request: Request) {
  const turn = await readTurn(request);
  const visitor = await ensureVisitor(db, request);
  const selected = turn.selection ?? defaultSelection;
  const project = await db.transaction(async tx => {
    const now = Date.now();
    const owner = await tx.prepare("SELECT o.id FROM owners o JOIN sessions s ON s.owner_id=o.id WHERE s.token_hash=? AND s.expires_at>? FOR UPDATE")
      .bind(visitor.tokenHash, now).first<{ id: string }>();
    if (!owner) throw new ApiError(409, "当前会话已发生变化，请刷新后重试。");
    const existing = await tx.prepare(
      `SELECT p.id, p.title, p.updated_at AS updatedAt, p.provider, p.model,
              j.provider AS sentProvider, j.model AS sentModel, m.content
         FROM projects p LEFT JOIN messages m ON m.project_id=p.id AND m.request_id=p.creation_request_id
         LEFT JOIN jobs j ON j.message_id=m.id
        WHERE p.creation_request_id=? AND p.owner_id IN (${accessibleOwners}) ORDER BY p.seq`,
    ).bind(turn.requestId, visitor.tokenHash, now).all<Project & { content: string | null; sentProvider: string | null; sentModel: string | null }>();
    if (existing.results.length) {
      const replay = existing.results.find(row => row.content === turn.prompt && row.sentProvider &&
        (!turn.selection || (row.sentProvider === turn.selection.provider && row.sentModel === turn.selection.model)));
      if (!replay) throw new ApiError(409, "这个请求标识已用于其他项目或模型，请重新发送。");
      return summary(replay);
    }
    const id = crypto.randomUUID();
    const at = new Date(now).toISOString();
    const parts = Array.from(turn.prompt.trim().replace(/\s+/g, " "));
    const title = parts.length > 32 ? parts.slice(0,32).join("") + "…" : parts.join("");
    await tx.prepare("INSERT INTO projects(id,owner_id,creation_request_id,title,provider,model,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)")
      .bind(id, owner.id, turn.requestId, title, selected.provider, selected.model, at, at).run();
    await saveTurn(tx, id, turn, selected, at);
    return { id, title, updatedAt: at, ...selected };
  });
  scheduleTurn(db, project.id);
  return reply({ project }, 201, visitor.cookie);
}

export async function listProjects(db: PlatformDatabase, request: Request) {
  const token = await requestTokenHash(request);
  if (!token) return reply({ projects: [] });
  const rows = await db.prepare(`SELECT id,title,updated_at AS updatedAt,provider,model FROM projects
    WHERE owner_id IN (${accessibleOwners}) ORDER BY updated_at DESC,seq DESC`).bind(token, Date.now()).all();
  return reply({ projects: rows.results });
}

async function detail(db: PlatformDatabase, id: string, token: string, turn?: Turn) {
  if (!token) throw missingProject();
  return db.transaction(async tx => {
    const project = await tx.prepare(selectProject + (turn ? " FOR UPDATE" : ""))
      .bind(id, token, Date.now()).first<Project>();
    if (!project) throw missingProject();
    if (turn) {
      const saved = await tx.prepare("SELECT m.content,j.provider,j.model FROM messages m JOIN jobs j ON j.message_id=m.id WHERE m.project_id=? AND m.request_id=?")
        .bind(id,turn.requestId).first<SavedTurn>();
      if (saved) checkReplay(saved, turn);
      else {
        const selected = turn.selection ?? { provider: project.provider, model: project.model };
        const at = new Date(Math.max(Date.now(), Date.parse(project.updatedAt))).toISOString();
        await saveTurn(tx, id, turn, selected, at);
        await tx.prepare("UPDATE projects SET provider=?,model=?,updated_at=? WHERE id=?")
          .bind(selected.provider, selected.model, at, id).run();
        Object.assign(project, selected, { updatedAt: at });
      }
    }
    const messages = await tx.prepare("SELECT id,role,content,created_at AS createdAt FROM messages WHERE project_id=? ORDER BY seq")
      .bind(id).all();
    const job = await tx.prepare("SELECT status,detail,preview_url AS previewUrl,workspace_url AS workspaceUrl,created_at AS createdAt FROM jobs WHERE project_id=? ORDER BY seq DESC LIMIT 1")
      .bind(id).first<Record<string,string|null>>();
    const task = job?.createdAt && job.createdAt < queueStart() && (job.status === "running" || job.status === "queued")
      ? { status: "failed", detail: "这是旧环境中未完成的请求，需求已保留。需要继续时请重新发送。" }
      : job && Object.fromEntries(Object.entries(job).filter(([key,value]) => key !== "createdAt" && value != null));
    return { project: summary(project), messages: messages.results, task };
  });
}

export async function getProject(db: PlatformDatabase, request: Request, id: string) {
  return reply(await detail(db, id, await requestTokenHash(request)));
}

export async function addMessage(db: PlatformDatabase, request: Request, id: string) {
  const [token, turn] = await Promise.all([requestTokenHash(request), readTurn(request)]);
  const result = await detail(db, id, token, turn);
  scheduleTurn(db, id);
  return reply(result);
}
