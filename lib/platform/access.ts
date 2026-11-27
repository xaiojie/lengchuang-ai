import type { PlatformDatabase } from "@/db";
import type { ModelSelection } from "@/lib/models";
import { ApiError } from "./http";
import { requestTokenHash } from "./sessions";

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
  updatedAt: string;
}

export const selectProject = `
  SELECT p.id, p.owner_id AS ownerId, p.title, p.provider, p.model, p.updated_at AS updatedAt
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
