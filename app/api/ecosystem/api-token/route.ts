import { claimTrialApiToken, getTrialApiTokenStatus } from "@/lib/platform/fastapi-tokens";
import { ApiError, reply, withApi } from "@/lib/platform/http";
import { accountInfo } from "@/lib/platform/model-key";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withApi(request, async (db) => {
    const account = await accountInfo(db, request);
    if (!account) {
      return reply({
        signedIn: false,
        claimed: false,
        apiBaseUrl: (process.env.LC_FASTAPI_PUBLIC_URL?.trim() || "https://www.prism-ai.cn/fastapi").replace(/\/+$/, "") + "/v1",
        consoleUrl: (process.env.LC_FASTAPI_PUBLIC_URL?.trim() || "https://www.prism-ai.cn/fastapi").replace(/\/+$/, "") + "/",
        trialQuotaUnits: Number(process.env.LC_FASTAPI_TRIAL_UNITS) || 1,
        configured: Boolean(process.env.LC_FASTAPI_ADMIN_TOKEN?.trim()),
      });
    }
    const status = await getTrialApiTokenStatus(db, account.id);
    return reply({ signedIn: true, ...status });
  });
}

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const account = await accountInfo(db, request);
    if (!account) {
      throw new ApiError(401, "请先登录棱创 AI 账号后再领取 1 额度 API 试用令牌。");
    }
    const status = await claimTrialApiToken(db, {
      accountId: account.id,
      email: account.email,
      displayName: account.displayName?.trim() || account.email.split("@")[0],
    });
    return reply({ signedIn: true, ...status });
  });
}
