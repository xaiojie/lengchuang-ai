import { getCommercialConfig } from "@/lib/platform/commercial-config";
import { ApiError, reply, withApi } from "@/lib/platform/http";
import { accountInfo } from "@/lib/platform/model-key";
import { getWalletForAccount, listCreditLedger } from "@/lib/platform/wallet";

export const dynamic = "force-dynamic";

function decodeCursor(value: string | null): [string, string] | null {
  if (value === null) return null;
  if (value.length <= 128) {
    const parts = Buffer.from(value, "base64url").toString().split("|");
    if (
      parts.length === 2 &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(parts[0]) &&
      /^[a-f0-9-]{36}$/i.test(parts[1])
    ) {
      return [parts[0], parts[1]];
    }
  }
  throw new ApiError(400, "账单页码无效，请重新刷新。");
}

export function GET(request: Request) {
  return withApi(request, async (db) => {
    const user = await accountInfo(db, request);
    if (!user) throw new ApiError(401, "请登录后查看积分余额与账单。");

    const url = new URL(request.url);
    const cursor = decodeCursor(url.searchParams.get("cursor"));
    const limitParam = Number(url.searchParams.get("limit") ?? 30);
    const limit = Number.isFinite(limitParam) ? Math.min(100, Math.max(1, Math.trunc(limitParam))) : 30;

    const [config, wallet, ledger] = await Promise.all([
      getCommercialConfig(db),
      getWalletForAccount(db, user.id),
      listCreditLedger(db, user.id, { limit, cursor }),
    ]);

    return reply({
      wallet: wallet ?? {
        accountId: user.id,
        balanceCredits: config.settings.registerBonusCredits,
        frozenCredits: 0,
        totalRechargedFen: 0,
        totalSpentCredits: 0,
        membershipTier: user.membershipTier,
        effectiveTier: user.membershipTier,
        membershipExpiresAt: null,
        status: "active",
        suspendReason: null,
        updatedAt: user.createdAt,
      },
      settings: {
        creditsPerYuan: config.settings.creditsPerYuan,
        trialFreeMode: config.settings.trialFreeMode,
        minCreditsToStart: config.settings.minCreditsToStart,
      },
      ledger: ledger.items,
      nextCursor: ledger.nextCursor,
    });
  });
}
