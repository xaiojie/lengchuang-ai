import {
  issueEcosystemSsoTicket,
  type EcosystemTarget,
} from "@/lib/platform/ecosystem-sso";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { accountInfo } from "@/lib/platform/model-key";

export const dynamic = "force-dynamic";

const ALLOWED_TARGETS = new Set<EcosystemTarget>(["mall", "prism_news", "fastapi"]);

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const account = await accountInfo(db, request);
    if (!account) {
      throw new ApiError(401, "请先登录棱创 AI 账号后再同步免登态。");
    }
    const body = await readObject(request, 4096);
    const target = typeof body.target === "string" ? (body.target.trim() as EcosystemTarget) : "mall";
    if (!ALLOWED_TARGETS.has(target)) {
      throw new ApiError(400, "不支持的生态目标系统。");
    }

    const issued = await issueEcosystemSsoTicket(db, {
      accountId: account.id,
      email: account.email,
      displayName: account.displayName?.trim() || account.email.split("@")[0],
      target,
    });

    const targetUrls: Record<EcosystemTarget, string> = {
      mall: `https://www.prism-ai.cn/mall/?lc_sso=${encodeURIComponent(issued.signedToken)}`,
      prism_news: `https://www.prism-ai.cn/prism_news/?lc_sso=${encodeURIComponent(issued.signedToken)}`,
      fastapi: `https://www.prism-ai.cn/fastapi/`,
    };

    return reply({
      target,
      ticket: issued.ticket,
      signedToken: issued.signedToken,
      expiresAt: issued.expiresAt,
      ssoUrl: targetUrls[target],
      account: {
        id: account.id,
        email: account.email,
        displayName: account.displayName?.trim() || account.email.split("@")[0],
      },
    });
  });
}
