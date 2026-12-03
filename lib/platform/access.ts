import type { PlatformDatabase } from "@/db";
import type { ModelSelection } from "@/lib/models";
import { ApiError } from "./http";
import { requestTokenHash } from "./sessions";
import { readThread } from "./threads";

// Bind the session hash and the current epoch time for each occurrence.
export const accessibleOwners = `
  SELECT owned.id FROM sessions s
    JOIN owners viewer ON viewer.id = s.owner_id
    JOIN owners owned ON owned.id = viewer.id OR owned.account_id = viewer.account_id
   WHERE s.token_hash = ? AND s.expires_at > ?`;

export interface Project extends ModelSelection {
  id: string;
  ownerId: string;
  title: string;
  appKind?: "web" | "miniprogram";
  updatedAt: string;
}

export const selectProject = `
  SELECT p.id, p.owner_id AS ownerId, p.title, COALESCE(p.app_kind, 'web') AS appKind, p.provider, p.model, p.reasoning_effort AS reasoningEffort, p.updated_at AS updatedAt
    FROM projects p WHERE p.id = ? AND p.owner_id IN (${accessibleOwners})`;

export function missingProject(): ApiError {
  return new ApiError(404, "项目不存在，或当前账号没有访问权限。");
}

export async function requireProject(db: PlatformDatabase, request: Request, id: string, forUpdate = false): Promise<Project> {
  const token = await requestTokenHash(request);
  if (!token) throw missingProject();
  const project = await db.prepare(forUpdate ? selectProject + " FOR UPDATE" : selectProject).bind(id, token, Date.now()).first<Project>();
  if (!project) throw missingProject();
  return project;
}

export async function requireThread(
  db: PlatformDatabase, request: Request, projectId: string, threadId?: string | null, forUpdate = false,
) {
  const project = await requireProject(db, request, projectId, forUpdate);
  const values = new URL(request.url).searchParams.getAll("thread");
  if (values.length > 1 || (threadId != null && values.length && values[0] !== threadId))
    throw new ApiError(400, "请选择一个对话。");
  const selected = threadId ?? values[0] ?? projectId;
  if (!selected || selected.length > 128) throw new ApiError(400, "对话标识无效。");
  const thread = await readThread(db, project.id, selected, forUpdate);
  return { project, thread };
}
