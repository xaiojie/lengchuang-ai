import { scheduleTurn } from "@/lib/runner/gateway";
import { accessibleOwners, missingProject, selectProject, type Project } from "./access";
import { ApiError, readObject, reply } from "./http";
import { ensureVisitor, requestTokenHash } from "./sessions";

interface Turn {
  prompt: string;
  requestId: string;
}

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  requestId: string | null;
}

interface Job {
  status: "queued" | "running" | "ready" | "failed";
  detail: string | null;
  previewUrl: string | null;
  workspaceUrl: string | null;
}

async function readTurn(request: Request): Promise<Turn> {
  const { prompt, requestId } = await readObject(request);
  if (typeof prompt !== "string" || !prompt.trim()) {
    throw new ApiError(400, "请输入你的想法。");
  }
  if (prompt.length > 8_000) throw new ApiError(400, "每条消息最多可输入 8000 个字符。");
  if (typeof requestId !== "string" || !/^[A-Za-z0-9._:~-]{1,128}$/.test(requestId)) {
    throw new ApiError(400, "请求标识无效，请重新提交。");
  }
  return { prompt, requestId };
}

function projectTitle(prompt: string): string {
  const characters = Array.from(prompt.trim().replace(/\s+/g, " "));
  return characters.length <= 32 ? characters.join("") : characters.slice(0, 32).join("") + "…";
}

function summary({ id, title, updatedAt }: Pick<Project, "id" | "title" | "updatedAt">) {
  return { id, title, updatedAt };
}

function checkReplay(stored: string | undefined, turn: Turn) {
  if (stored !== turn.prompt) {
    throw new ApiError(409, "该请求标识已用于其他内容，请重新提交。");
  }
}

function queueTurn(
  db: D1Database, projectId: string, turn: Turn, token: string, now: number,
): D1PreparedStatement[] {
  const messageId = crypto.randomUUID();
  const timestamp = new Date(now).toISOString();
  return [
    db.prepare(`
      INSERT INTO messages (id, project_id, role, content, request_id, created_at)
      SELECT ?, p.id, 'user', ?, ?, ? FROM projects p
       WHERE p.id = ? AND p.owner_id IN (${accessibleOwners})
      ON CONFLICT(project_id, request_id) DO NOTHING`)
      .bind(messageId, turn.prompt, turn.requestId, timestamp, projectId, token, now),
    db.prepare(`
      INSERT INTO jobs (id, project_id, message_id, status, created_at, updated_at)
      SELECT ?, project_id, id, 'queued', ?, ? FROM messages WHERE id = ?`)
      .bind(crypto.randomUUID(), timestamp, timestamp, messageId),
    db.prepare(`UPDATE projects SET updated_at = max(updated_at, ?)
       WHERE id = ? AND EXISTS (SELECT 1 FROM messages WHERE id = ?)`)
      .bind(timestamp, projectId, messageId),
  ];
}

export async function createProject(db: D1Database, request: Request) {
  const turn = await readTurn(request);
  const visitor = await ensureVisitor(db, request);
  const token = visitor.tokenHash;
  const now = Date.now();
  const timestamp = new Date(now).toISOString();
  const projectId = crypto.randomUUID();
  const existing = `p.creation_request_id = ? AND p.owner_id IN (${accessibleOwners})`;
  const results = await db.batch([
    db.prepare(`
      INSERT INTO projects (id, owner_id, creation_request_id, title, created_at, updated_at)
      SELECT ?, s.owner_id, ?, ?, ?, ? FROM sessions s
       WHERE s.token_hash = ? AND s.expires_at > ?
         AND NOT EXISTS (SELECT 1 FROM projects p WHERE ${existing})
      ON CONFLICT(owner_id, creation_request_id) DO NOTHING`)
      .bind(projectId, turn.requestId, projectTitle(turn.prompt), timestamp, timestamp,
        token, now, turn.requestId, token, now),
    ...queueTurn(db, projectId, turn, token, now),
    db.prepare(`
      SELECT p.id, p.title, p.updated_at AS updatedAt, m.content
        FROM projects p JOIN messages m ON m.project_id = p.id AND m.request_id = p.creation_request_id
       WHERE ${existing} ORDER BY (m.content = ?) DESC, p.rowid LIMIT 1`)
      .bind(turn.requestId, token, now, turn.prompt),
  ]);
  const project = results[results.length - 1].results[0] as
    (Pick<Project, "id" | "title" | "updatedAt"> & { content: string }) | undefined;
  if (!project) throw new ApiError(409, "当前会话已发生变化，请刷新后重试。");
  checkReplay(project.content, turn);
  scheduleTurn(db, project.id);
  return reply({ project: summary(project) }, 201, visitor.cookie);
}

export async function listProjects(db: D1Database, request: Request) {
  const token = await requestTokenHash(request);
  if (!token) return reply({ projects: [] });
  const result = await db.prepare(`
    SELECT id, title, updated_at AS updatedAt FROM projects
     WHERE owner_id IN (${accessibleOwners}) ORDER BY updated_at DESC, rowid DESC`)
    .bind(token, Date.now()).all<Pick<Project, "id" | "title" | "updatedAt">>();
  return reply({ projects: result.results });
}

async function detail(
  db: D1Database, id: string, token: string, now: number, turn?: Turn,
) {
  if (!token) throw missingProject();
  const visibleId = `SELECT id FROM projects WHERE id = ? AND owner_id IN (${accessibleOwners})`;
  const updates = turn ? queueTurn(db, id, turn, token, now) : [];
  const results = await db.batch([
    ...updates,
    db.prepare(selectProject).bind(id, token, now),
    db.prepare(`
      SELECT id, role, content, created_at AS createdAt, request_id AS requestId FROM messages
       WHERE project_id = (${visibleId}) ORDER BY rowid`).bind(id, token, now),
    db.prepare(`
      SELECT status, detail, preview_url AS previewUrl, workspace_url AS workspaceUrl FROM jobs
       WHERE project_id = (${visibleId}) ORDER BY rowid DESC LIMIT 1`).bind(id, token, now),
  ]);
  const [projects, messages, jobs] = results.slice(updates.length) as [
    D1Result<Project>, D1Result<Message>, D1Result<Job>,
  ];
  const project = projects.results[0];
  if (!project) throw missingProject();
  if (turn) {
    const original = messages.results.find((message) => message.requestId === turn.requestId);
    checkReplay(original?.content, turn);
  }
  const job = jobs.results[0];
  return {
    project: summary(project),
    messages: messages.results.map(({ id, role, content, createdAt }) => ({ id, role, content, createdAt })),
    task: job ? {
      status: job.status,
      ...(job.detail ? { detail: job.detail } : {}),
      ...(job.previewUrl ? { previewUrl: job.previewUrl } : {}),
      ...(job.workspaceUrl ? { workspaceUrl: job.workspaceUrl } : {}),
    } : null,
  };
}

export async function getProject(db: D1Database, request: Request, id: string) {
  return reply(await detail(db, id, await requestTokenHash(request), Date.now()));
}

export async function addMessage(db: D1Database, request: Request, id: string) {
  const [token, turn] = await Promise.all([requestTokenHash(request), readTurn(request)]);
  const result = await detail(db, id, token, Date.now(), turn);
  scheduleTurn(db, result.project.id);
  return reply(result);
}
