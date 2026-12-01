import { getOrderForAccount } from "@/lib/payment/service";
import { ApiError, reply, withApi } from "@/lib/platform/http";
import { accountInfo } from "@/lib/platform/model-key";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ orderNo: string }> };

export function GET(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const user = await accountInfo(db, request);
    if (!user) throw new ApiError(401, "请登录后查询订单状态。");
    const { orderNo } = await params;
    const sync = new URL(request.url).searchParams.get("sync") === "1";
    const order = await getOrderForAccount(db, user.id, orderNo, sync);
    if (!order) throw new ApiError(404, "未找到该支付订单。");
    return reply({ order });
  });
}
