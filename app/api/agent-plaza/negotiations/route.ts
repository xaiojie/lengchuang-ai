import {
  listUserNegotiations,
  runDualAgentNegotiation,
  setNegotiationApproval,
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
    const items = await listUserNegotiations(db, { ownerId: visitor.ownerId, accountId }, 40);
    return reply({ items }, 200, visitor.cookie);
  });
}

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const accountId = await lookupAccountId(db, visitor.ownerId);
    const body = await readObject(request, 32_000);

    const initiatorCardId = typeof body.initiatorCardId === "string" ? body.initiatorCardId.trim() : "";
    const targetCardId = typeof body.targetCardId === "string" ? body.targetCardId.trim() : "";
    const focusTopic = typeof body.focusTopic === "string" ? body.focusTopic.trim() : "";

    if (!initiatorCardId || !targetCardId) {
      throw new ApiError(400, "请先选择你的名片与目标合作名片。");
    }

    const negotiation = await runDualAgentNegotiation(
      db,
      { ownerId: visitor.ownerId, accountId },
      {
        initiatorCardId,
        targetCardId,
        initiatedVia: "lengchuang",
        focusTopic,
      },
    );

    return reply({ item: negotiation }, 201, visitor.cookie);
  });
}

export function PATCH(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const accountId = await lookupAccountId(db, visitor.ownerId);
    const body = await readObject(request, 16_000);
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!id) throw new ApiError(400, "缺少谈判记录 ID。");
    const approved = Boolean(body.approved);
    const item = await setNegotiationApproval(db, { ownerId: visitor.ownerId, accountId }, id, approved);
    return reply({ item }, 200, visitor.cookie);
  });
}
