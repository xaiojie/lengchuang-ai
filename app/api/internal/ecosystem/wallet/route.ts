import {
  applyEcosystemWalletOperation,
  verifyInternalEcosystemAuth,
  type EcosystemTarget,
} from "@/lib/platform/ecosystem-sso";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";

export const dynamic = "force-dynamic";

/**
 * Unified MariaDB wallet bridge so prism_news / mall share the exact same Lengchuang AI
 * credit balance and ledger without duplicating balance authority.
 */
export function POST(request: Request) {
  return withApi(request, async (db) => {
    verifyInternalEcosystemAuth(request);
    const body = await readObject(request, 8192);
    const action = body.action === "deduct" || body.action === "credit" ? body.action : "balance";
    const source: EcosystemTarget =
      body.source === "mall" || body.source === "prism_news" || body.source === "fastapi"
        ? body.source
        : "prism_news";
    const accountId = typeof body.accountId === "string" ? body.accountId.trim() : undefined;
    const email = typeof body.email === "string" ? body.email.trim() : undefined;
    if (!accountId && !email) {
      throw new ApiError(400, "必须提供 accountId 或 email。");
    }

    const result = await applyEcosystemWalletOperation(db, {
      accountId,
      email,
      action,
      credits: typeof body.credits === "number" ? body.credits : Number(body.credits || 0),
      source,
      refId: typeof body.refId === "string" ? body.refId : undefined,
      remark: typeof body.remark === "string" ? body.remark : undefined,
    });

    return reply(result);
  });
}
