import {
  deletePlazaCard,
  findPlazaCardByCodeOrId,
  listPlazaCards,
  savePlazaCard,
} from "@/lib/platform/agent-plaza";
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
    const role = url.searchParams.get("role")?.trim() || null;
    const query = url.searchParams.get("q")?.trim() || null;
    const code = url.searchParams.get("code")?.trim() || null;
    const matchWithCardId = url.searchParams.get("matchWith")?.trim() || null;
    const mineOnly = url.searchParams.get("mine") === "1";

    if (code) {
      const card = await findPlazaCardByCodeOrId(db, { ownerId: visitor.ownerId, accountId }, code);
      if (!card) {
        throw new ApiError(404, `未找到编号为「${code}」的公开 Agent 名片，请核对 ID。`);
      }
      return reply({ card }, 200, visitor.cookie);
    }

    const result = await listPlazaCards(
      db,
      { ownerId: visitor.ownerId, accountId },
      { role, query, matchWithCardId, mineOnly },
    );

    // Also provide user's recent projects for 1-click card generation
    const projectsRes = await db
      .prepare(
        `SELECT p.id, p.title, p.updated_at AS updatedAt
           FROM projects p
           JOIN owners o ON o.id = p.owner_id
          WHERE p.owner_id = ? OR (? IS NOT NULL AND o.account_id = ?)
          ORDER BY p.updated_at DESC
          LIMIT 25`,
      )
      .bind(visitor.ownerId, accountId, accountId)
      .all<{ id: string; title: string; updatedAt: string }>()
      .catch(() => ({ results: [] }));

    return reply(
      {
        cards: result.cards,
        myCards: result.myCards,
        projects: projectsRes.results,
      },
      200,
      visitor.cookie,
    );
  });
}

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const accountId = await lookupAccountId(db, visitor.ownerId);
    const body = await readObject(request, 64_000);

    const tags = Array.isArray(body.tags)
      ? body.tags.map((v) => String(v || "").trim()).filter(Boolean)
      : typeof body.tags === "string"
        ? body.tags
            .split(/[,，、\s]+/)
            .map((v) => v.trim())
            .filter(Boolean)
        : [];

    const gallery = Array.isArray(body.gallery)
      ? body.gallery.map((v) => String(v || "").trim()).filter(Boolean).slice(0, 3)
      : [];

    const card = await savePlazaCard(
      db,
      { ownerId: visitor.ownerId, accountId },
      {
        id: typeof body.id === "string" ? body.id : undefined,
        projectId: typeof body.projectId === "string" ? body.projectId : null,
        role: typeof body.role === "string" ? body.role : "promote_app",
        agentSource: typeof body.agentSource === "string" ? body.agentSource : "lengchuang",
        title: typeof body.title === "string" ? body.title : "",
        displayName: typeof body.displayName === "string" ? body.displayName : "",
        summary: typeof body.summary === "string" ? body.summary : "",
        seeking: typeof body.seeking === "string" ? body.seeking : "",
        offer: typeof body.offer === "string" ? body.offer : "",
        persona: typeof body.persona === "string" ? body.persona : undefined,
        avatarUrl: typeof body.avatarUrl === "string" ? body.avatarUrl : null,
        gallery,
        tags,
        contactHint: typeof body.contactHint === "string" ? body.contactHint : undefined,
        enabled: body.enabled === undefined ? true : Boolean(body.enabled),
      },
    );

    return reply({ card }, 201, visitor.cookie);
  });
}

export function DELETE(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const accountId = await lookupAccountId(db, visitor.ownerId);
    const body = await readObject(request, 16_000);
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!id) throw new ApiError(400, "缺少名片 ID。");
    const deleted = await deletePlazaCard(db, { ownerId: visitor.ownerId, accountId }, id);
    return reply({ deleted, id }, 200, visitor.cookie);
  });
}
