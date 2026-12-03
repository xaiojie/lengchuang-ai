import { ApiError, reply, withApi } from "@/lib/platform/http";
import { accountInfo } from "@/lib/platform/model-key";
import { getCreatorWalletOverview } from "@/lib/platform/plaza";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withApi(request, async (db) => {
    const account = await accountInfo(db, request);
    if (!account) {
      throw new ApiError(401, "请先登录账号查看创作者资金账户。");
    }
    const overview = await getCreatorWalletOverview(db, account.id);
    return reply(overview);
  });
}
