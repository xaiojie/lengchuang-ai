import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { accountInfo } from "@/lib/platform/model-key";
import { createWithdrawalRequest, type PayoutMethod } from "@/lib/platform/plaza";

export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const account = await accountInfo(db, request);
    if (!account) {
      throw new ApiError(401, "请先登录后再申请提现。");
    }
    const body = await readObject(request, 8192);

    let amountFen = 0;
    if (typeof body.amountFen === "number" && Number.isFinite(body.amountFen)) {
      amountFen = Math.round(body.amountFen);
    } else if (typeof body.amountYuan === "number" || typeof body.amountYuan === "string") {
      const yuan = Number(body.amountYuan);
      if (!Number.isFinite(yuan) || yuan <= 0) {
        throw new ApiError(400, "请输入有效的提现金额（单位：元）。");
      }
      amountFen = Math.round(yuan * 100);
    }

    const payoutMethod: PayoutMethod =
      body.payoutMethod === "wechat" ? "wechat" : body.payoutMethod === "bank" ? "bank" : "alipay";
    const payoutAccount = typeof body.payoutAccount === "string" ? body.payoutAccount : "";
    const payoutName = typeof body.payoutName === "string" ? body.payoutName : "";
    const payoutExtra = typeof body.payoutExtra === "string" ? body.payoutExtra : undefined;

    const withdrawal = await createWithdrawalRequest(db, {
      accountId: account.id,
      amountFen,
      payoutMethod,
      payoutAccount,
      payoutName,
      payoutExtra,
    });

    return reply({ withdrawal }, 201);
  });
}
