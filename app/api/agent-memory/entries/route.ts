import {
  appendMemoryEntry,
  deleteMemoryEntry,
  listMemoryEntries,
  normalizeAgentSource,
  normalizeMemoryKind,
} from "@/lib/platform/agent-memory";
import { requireProject } from "@/lib/platform/access";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { ensureVisitor } from "@/lib/platform/sessions";

export const dynamic = "force-dynamic";

async function lookupAccountId(
  db: Parameters<typeof ensureVisitor>[0],
  ownerId: string,
): Promise<string | null> {
  const row = await db
    .prepare("SELECT account_id AS accountId FROM owners WHERE id = ? LIMIT 1")
    .bind(ownerId)
    .first<{ accountId: string | null }>();
  return row?.accountId ?? null;
}

export function GET(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const accountId = await lookupAccountId(db, visitor.ownerId);
    const url = new URL(request.url);
    const projectId = url.searchParams.get("projectId")?.trim() || null;
    const agentSource = url.searchParams.get("source")?.trim() || null;
    const kind = url.searchParams.get("kind")?.trim() || null;
    const query = url.searchParams.get("q")?.trim() || null;
    const limit = Number(url.searchParams.get("limit") || 40);

    if (projectId) {
      await requireProject(db, request, projectId);
    }

    const entries = await listMemoryEntries(db, {
      ownerId: visitor.ownerId,
      accountId,
      projectId,
      agentSource,
      kind,
      query,
      limit: Number.isFinite(limit) ? limit : 40,
    });
    return reply({ entries }, 200, visitor.cookie);
  });
}

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const accountId = await lookupAccountId(db, visitor.ownerId);
    const body = await readObject(request, 128_000);
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const content = typeof body.content === "string" ? body.content.trim() : "";
    if (!title || !content) {
      throw new ApiError(400, "请填写共享记忆标题与内容。");
    }

    const projectId = typeof body.projectId === "string" && body.projectId.trim() ? body.projectId.trim() : null;
    let projectName = typeof body.projectName === "string" ? body.projectName.trim() : "";
    if (projectId) {
      const proj = await requireProject(db, request, projectId);
      projectName = proj.title;
    }

    const files = Array.isArray(body.files)
      ? body.files.map((v) => String(v || "").trim()).filter(Boolean)
      : [];
    const tags = Array.isArray(body.tags)
      ? body.tags.map((v) => String(v || "").trim()).filter(Boolean)
      : [];

    const entry = await appendMemoryEntry(db, {
      ownerId: visitor.ownerId,
      accountId,
      projectId,
      projectName,
      agentSource: normalizeAgentSource(body.agentSource, "lengchuang"),
      kind: normalizeMemoryKind(body.kind, "work_log"),
      title,
      content,
      files,
      tags,
    });
    return reply({ entry }, 201, visitor.cookie);
  });
}

export function DELETE(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const accountId = await lookupAccountId(db, visitor.ownerId);
    const body = await readObject(request, 16_000);
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!id) throw new ApiError(400, "缺少记忆条目 ID。");
    const deleted = await deleteMemoryEntry(db, {
      id,
      ownerId: visitor.ownerId,
      accountId,
    });
    return reply({ deleted, id }, 200, visitor.cookie);
  });
}
