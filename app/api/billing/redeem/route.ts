import { redeemCodeForAccount } from "@/lib/payment/providers/redemption";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { accountInfo } from "@/lib/platform/model-key";

export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const user = await accountInfo(db, request);
    if (!user) throw new ApiError(401, "请先登录后再使用兑换码。");
    const body = await readObject(request, 2048);
    const code = typeof body.code === "string" ? body.code : "";
    const result = await redeemCodeForAccount(db, user.id, code);
    return reply(result, 200);
  });
}
