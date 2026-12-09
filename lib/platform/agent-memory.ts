import crypto from "node:crypto";
import type { PlatformDatabase } from "@/db";
import { ApiError } from "./http";
import { isCommercialSchemaMissing } from "./wallet";

export type AgentSource = "lengchuang" | "codex" | "workbuddy" | "cursor" | "claude" | "custom";
export type AgentMemoryKind = "work_log" | "decision" | "todo" | "imported_chat" | "file_sync";

export interface AgentMcpTokenSummary {
  id: string;
  label: string;
  tokenPrefix: string;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface AgentMemoryEntry {
  id: string;
  ownerId: string;
  accountId: string | null;
  projectId: string | null;
  projectName: string;
  agentSource: AgentSource;
  kind: AgentMemoryKind;
  title: string;
  content: string;
  files: string[];
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface AuthenticatedMcpPrincipal {
  tokenId: string;
  accountId: string;
  ownerId: string;
}

const VALID_SOURCES = new Set<AgentSource>(["lengchuang", "codex", "workbuddy", "cursor", "claude", "custom"]);
const VALID_KINDS = new Set<AgentMemoryKind>(["work_log", "decision", "todo", "imported_chat", "file_sync"]);

export function normalizeAgentSource(raw: unknown, fallback: AgentSource = "custom"): AgentSource {
  const s = String(raw || "").trim().toLowerCase() as AgentSource;
  return VALID_SOURCES.has(s) ? s : fallback;
}

export function normalizeMemoryKind(raw: unknown, fallback: AgentMemoryKind = "work_log"): AgentMemoryKind {
  const s = String(raw || "").trim().toLowerCase() as AgentMemoryKind;
  return VALID_KINDS.has(s) ? s : fallback;
}

function sha256Hex(raw: string): string {
  return crypto.createHash("sha256").update(raw, "utf8").digest("hex");
}

function parseJsonStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed
        .map((v) => String(v || "").trim())
        .filter(Boolean)
        .slice(0, 60);
    }
  } catch {
    // ignore
  }
  return [];
}

function isMissingMemorySchema(err: unknown): boolean {
  if (isCommercialSchemaMissing(err)) return true;
  const code = err && typeof err === "object" && "code" in err ? String((err as { code?: unknown }).code) : "";
  const msg = err instanceof Error ? err.message : "";
  return code === "ER_NO_SUCH_TABLE" || /agent_memory_entries|agent_mcp_tokens/i.test(msg);
}

export async function createMcpToken(
  db: PlatformDatabase,
  params: { accountId: string; ownerId: string; label?: string },
): Promise<{ token: string; record: AgentMcpTokenSummary }> {
  const label = (params.label || "默认协同令牌").trim().slice(0, 60) || "默认协同令牌";
  const plainToken = `lcmcp_${crypto.randomBytes(24).toString("hex")}`;
  const tokenHash = sha256Hex(plainToken);
  const tokenPrefix = `${plainToken.slice(0, 12)}...${plainToken.slice(-4)}`;
  const id = crypto.randomUUID();
  const nowIso = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO agent_mcp_tokens
        (id, account_id, owner_id, label, token_hash, token_prefix, last_used_at, created_at, revoked_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, NULL)`,
    )
    .bind(id, params.accountId, params.ownerId, label, tokenHash, tokenPrefix, nowIso)
    .run();

  return {
    token: plainToken,
    record: {
      id,
      label,
      tokenPrefix,
      lastUsedAt: null,
      createdAt: nowIso,
    },
  };
}

export async function listMcpTokens(
  db: PlatformDatabase,
  accountId: string,
): Promise<AgentMcpTokenSummary[]> {
  try {
    const res = await db
      .prepare(
        `SELECT id, label, token_prefix AS tokenPrefix, last_used_at AS lastUsedAt, created_at AS createdAt
           FROM agent_mcp_tokens
          WHERE account_id = ? AND revoked_at IS NULL
          ORDER BY created_at DESC
          LIMIT 20`,
      )
      .bind(accountId)
      .all<AgentMcpTokenSummary>();
    return res.results;
  } catch (err) {
    if (isMissingMemorySchema(err)) return [];
    throw err;
  }
}

export async function revokeMcpToken(
  db: PlatformDatabase,
  accountId: string,
  tokenId: string,
): Promise<boolean> {
  const nowIso = new Date().toISOString();
  const res = await db
    .prepare(
      `UPDATE agent_mcp_tokens
          SET revoked_at = ?
        WHERE id = ? AND account_id = ? AND revoked_at IS NULL`,
    )
    .bind(nowIso, tokenId, accountId)
    .run();
  return res.meta.changes > 0;
}

export async function authenticateMcpRequest(
  db: PlatformDatabase,
  request: Request,
): Promise<AuthenticatedMcpPrincipal | null> {
  const auth = request.headers.get("Authorization")?.trim() || "";
  let rawToken = "";
  if (/^Bearer\s+/i.test(auth)) {
    rawToken = auth.replace(/^Bearer\s+/i, "").trim();
  }
  if (!rawToken) {
    const url = new URL(request.url);
    rawToken = (url.searchParams.get("token") || "").trim();
  }
  if (!rawToken || !rawToken.startsWith("lcmcp_") || rawToken.length < 24 || rawToken.length > 128) {
    return null;
  }

  const hash = sha256Hex(rawToken);
  const row = await db
    .prepare(
      `SELECT id AS tokenId, account_id AS accountId, owner_id AS ownerId
         FROM agent_mcp_tokens
        WHERE token_hash = ? AND revoked_at IS NULL
        LIMIT 1`,
    )
    .bind(hash)
    .first<AuthenticatedMcpPrincipal>();
  if (!row) return null;

  const nowIso = new Date().toISOString();
  void db
    .prepare("UPDATE agent_mcp_tokens SET last_used_at = ? WHERE id = ?")
    .bind(nowIso, row.tokenId)
    .run()
    .catch(() => {});

  return row;
}

interface RawMemoryRow {
  id: string;
  ownerId: string;
  accountId: string | null;
  projectId: string | null;
  projectName: string;
  agentSource: string;
  kind: string;
  title: string;
  content: string;
  filesJson: string | null;
  tagsJson: string | null;
  createdAt: string;
  updatedAt: string;
}

function hydrateMemoryRow(row: RawMemoryRow): AgentMemoryEntry {
  return {
    id: row.id,
    ownerId: row.ownerId,
    accountId: row.accountId,
    projectId: row.projectId,
    projectName: row.projectName || "",
    agentSource: normalizeAgentSource(row.agentSource, "lengchuang"),
    kind: normalizeMemoryKind(row.kind, "work_log"),
    title: row.title,
    content: row.content,
    files: parseJsonStringArray(row.filesJson),
    tags: parseJsonStringArray(row.tagsJson),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function appendMemoryEntry(
  db: PlatformDatabase,
  params: {
    ownerId: string;
    accountId: string | null;
    projectId?: string | null;
    projectName?: string;
    agentSource?: AgentSource;
    kind?: AgentMemoryKind;
    title: string;
    content: string;
    files?: string[];
    tags?: string[];
  },
): Promise<AgentMemoryEntry> {
  const title = params.title.trim().slice(0, 175);
  const content = params.content.trim().slice(0, 48_000);
  if (!title || !content) {
    throw new ApiError(400, "共享记忆标题与内容不能为空。");
  }

  let projectName = (params.projectName || "").trim().slice(0, 120);
  const projectId = params.projectId?.trim() || null;
  if (projectId && !projectName) {
    const pRow = await db
      .prepare("SELECT title FROM projects WHERE id = ? LIMIT 1")
      .bind(projectId)
      .first<{ title: string }>()
      .catch(() => null);
    if (pRow?.title) projectName = pRow.title.slice(0, 120);
  }

  const id = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  const agentSource = normalizeAgentSource(params.agentSource, "lengchuang");
  const kind = normalizeMemoryKind(params.kind, "work_log");
  const files = (params.files || []).map((f) => String(f || "").trim()).filter(Boolean).slice(0, 60);
  const tags = (params.tags || []).map((t) => String(t || "").trim()).filter(Boolean).slice(0, 20);

  await db
    .prepare(
      `INSERT INTO agent_memory_entries
        (id, owner_id, account_id, project_id, project_name, agent_source, kind, title, content, files_json, tags_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      params.ownerId,
      params.accountId,
      projectId,
      projectName,
      agentSource,
      kind,
      title,
      content,
      files.length ? JSON.stringify(files) : null,
      tags.length ? JSON.stringify(tags) : null,
      nowIso,
      nowIso,
    )
    .run();

  return {
    id,
    ownerId: params.ownerId,
    accountId: params.accountId,
    projectId,
    projectName,
    agentSource,
    kind,
    title,
    content,
    files,
    tags,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function listMemoryEntries(
  db: PlatformDatabase,
  params: {
    ownerId: string;
    accountId: string | null;
    projectId?: string | null;
    agentSource?: string | null;
    kind?: string | null;
    query?: string | null;
    limit?: number;
  },
): Promise<AgentMemoryEntry[]> {
  try {
    const where: string[] = ["(owner_id = ? OR (? IS NOT NULL AND account_id = ?))"];
    const binds: Array<string | number | null> = [params.ownerId, params.accountId, params.accountId];

    if (params.projectId) {
      where.push("project_id = ?");
      binds.push(params.projectId);
    }
    if (params.agentSource && VALID_SOURCES.has(params.agentSource as AgentSource)) {
      where.push("agent_source = ?");
      binds.push(params.agentSource);
    }
    if (params.kind && VALID_KINDS.has(params.kind as AgentMemoryKind)) {
      where.push("kind = ?");
      binds.push(params.kind);
    }
    if (params.query && params.query.trim()) {
      const like = `%${params.query.trim().slice(0, 80)}%`;
      where.push("(title LIKE ? OR content LIKE ? OR project_name LIKE ?)");
      binds.push(like, like, like);
    }

    const limit = Math.min(100, Math.max(1, Math.trunc(params.limit ?? 40)));
    binds.push(limit);

    const res = await db
      .prepare(
        `SELECT id, owner_id AS ownerId, account_id AS accountId,
                project_id AS projectId, project_name AS projectName,
                agent_source AS agentSource, kind, title, content,
                files_json AS filesJson, tags_json AS tagsJson,
                created_at AS createdAt, updated_at AS updatedAt
           FROM agent_memory_entries
          WHERE ${where.join(" AND ")}
          ORDER BY created_at DESC
          LIMIT ?`,
      )
      .bind(...binds)
      .all<RawMemoryRow>();

    return res.results.map(hydrateMemoryRow);
  } catch (err) {
    if (isMissingMemorySchema(err)) return [];
    throw err;
  }
}

export async function deleteMemoryEntry(
  db: PlatformDatabase,
  params: { id: string; ownerId: string; accountId: string | null },
): Promise<boolean> {
  const res = await db
    .prepare(
      `DELETE FROM agent_memory_entries
        WHERE id = ? AND (owner_id = ? OR (? IS NOT NULL AND account_id = ?))`,
    )
    .bind(params.id, params.ownerId, params.accountId, params.accountId)
    .run();
  return res.meta.changes > 0;
}

export async function listAccessibleProjectsForPrincipal(
  db: PlatformDatabase,
  principal: { ownerId: string; accountId: string },
): Promise<Array<{ id: string; title: string; updatedAt: string; createdAt: string }>> {
  const res = await db
    .prepare(
      `SELECT p.id, p.title, p.updated_at AS updatedAt, p.created_at AS createdAt
         FROM projects p
         JOIN owners o ON o.id = p.owner_id
        WHERE p.owner_id = ? OR o.account_id = ?
        ORDER BY p.updated_at DESC
        LIMIT 50`,
    )
    .bind(principal.ownerId, principal.accountId)
    .all<{ id: string; title: string; updatedAt: string; createdAt: string }>();
  return res.results;
}

export async function assertProjectAccessibleForPrincipal(
  db: PlatformDatabase,
  projectId: string,
  principal: { ownerId: string; accountId: string },
): Promise<{ id: string; title: string }> {
  const row = await db
    .prepare(
      `SELECT p.id, p.title
         FROM projects p
         JOIN owners o ON o.id = p.owner_id
        WHERE p.id = ? AND (p.owner_id = ? OR o.account_id = ?)
        LIMIT 1`,
    )
    .bind(projectId, principal.ownerId, principal.accountId)
    .first<{ id: string; title: string }>();
  if (!row) {
    throw new ApiError(404, "未找到该项目或当前令牌无权访问。");
  }
  return row;
}

function sourceDisplayName(source: AgentSource): string {
  if (source === "codex") return "Codex";
  if (source === "workbuddy") return "WorkBuddy";
  if (source === "cursor") return "Cursor";
  if (source === "claude") return "Claude";
  if (source === "lengchuang") return "棱创 AI";
  return "外部 Agent";
}

export async function buildProjectMemoryPromptBlock(
  db: PlatformDatabase,
  params: { projectId: string; ownerId: string; accountId: string | null },
): Promise<string> {
  const entries = await listMemoryEntries(db, {
    ownerId: params.ownerId,
    accountId: params.accountId,
    projectId: params.projectId,
    limit: 10,
  });
  if (entries.length === 0) return "";

  const lines: string[] = [
    "",
    "## 多 Agent 共享记忆（来自棱创 AI / Codex / WorkBuddy / 导入上下文）",
    "以下记录了本项目近期在其他 AI 平台完成的工作、架构决策与导入对话，请先参考这些进展再继续开发，避免重复劳动或覆盖他人修改：",
  ];

  let totalChars = 0;
  for (const item of entries) {
    const fileNote = item.files.length ? ` | 涉及文件：${item.files.slice(0, 8).join(", ")}` : "";
    const snippet = item.content.length > 520 ? `${item.content.slice(0, 520)}…` : item.content;
    const block = `- [${item.createdAt.slice(0, 16).replace("T", " ")}][${sourceDisplayName(item.agentSource)}][${item.kind}] **${item.title}**${fileNote}\n  ${snippet.replace(/\n+/g, "\n  ")}`;
    if (totalChars + block.length > 3600) break;
    lines.push(block);
    totalChars += block.length;
  }

  return lines.join("\n");
}
