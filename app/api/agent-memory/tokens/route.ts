import { BASE_PATH } from "@/lib/base-path";
import { createMcpToken, listMcpTokens, revokeMcpToken } from "@/lib/platform/agent-memory";
import { ApiError, browserOrigin, readObject, reply, withApi } from "@/lib/platform/http";
import { ensureVisitor } from "@/lib/platform/sessions";

export const dynamic = "force-dynamic";

async function resolveSignedInAccount(
  db: Parameters<typeof ensureVisitor>[0],
  ownerId: string,
): Promise<string> {
  const row = await db
    .prepare("SELECT account_id AS accountId FROM owners WHERE id = ? LIMIT 1")
    .bind(ownerId)
    .first<{ accountId: string | null }>();
  if (!row?.accountId) {
    throw new ApiError(401, "请先登录账号后再管理 MCP 共享记忆令牌。");
  }
  return row.accountId;
}

export function GET(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const ownerRow = await db
      .prepare("SELECT account_id AS accountId FROM owners WHERE id = ? LIMIT 1")
      .bind(visitor.ownerId)
      .first<{ accountId: string | null }>();
    const origin = browserOrigin(request) || process.env.LC_SITE_ORIGIN || "https://prism-ai.cn";
    const mcpEndpoint = `${origin.replace(/\/+$/, "")}${BASE_PATH}/api/mcp/memory`;

    if (!ownerRow?.accountId) {
      return reply({ signedIn: false, mcpEndpoint, tokens: [] }, 200, visitor.cookie);
    }
    const tokens = await listMcpTokens(db, ownerRow.accountId);
    return reply({ signedIn: true, mcpEndpoint, tokens }, 200, visitor.cookie);
  });
}

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const accountId = await resolveSignedInAccount(db, visitor.ownerId);
    const body = await readObject(request, 16_000);
    const label = typeof body.label === "string" ? body.label.trim() : "Codex / WorkBuddy 协同令牌";
    const created = await createMcpToken(db, {
      accountId,
      ownerId: visitor.ownerId,
      label,
    });
    const origin = browserOrigin(request) || process.env.LC_SITE_ORIGIN || "https://prism-ai.cn";
    const mcpEndpoint = `${origin.replace(/\/+$/, "")}${BASE_PATH}/api/mcp/memory`;
    return reply(
      { token: created.token, record: created.record, mcpEndpoint },
      201,
      visitor.cookie,
    );
  });
}

export function DELETE(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const accountId = await resolveSignedInAccount(db, visitor.ownerId);
    const body = await readObject(request, 16_000);
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!id) throw new ApiError(400, "缺少令牌 ID。");
    const revoked = await revokeMcpToken(db, accountId, id);
    return reply({ revoked, id }, 200, visitor.cookie);
  });
}
