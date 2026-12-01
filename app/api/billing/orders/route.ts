import { createCheckoutOrder, listOrdersForAccount } from "@/lib/payment/service";
import type { PaymentChannel } from "@/lib/payment/types";
import { ApiError, browserOrigin, readObject, reply, withApi } from "@/lib/platform/http";
import { accountInfo } from "@/lib/platform/model-key";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withApi(request, async (db) => {
    const user = await accountInfo(db, request);
    if (!user) throw new ApiError(401, "请登录后查看订单记录。");
    const orders = await listOrdersForAccount(db, user.id);
    return reply({ orders });
  });
}

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const user = await accountInfo(db, request);
    if (!user) throw new ApiError(401, "请先登录后再发起购买或充值。");
    const body = await readObject(request, 4096);
    const planId = typeof body.planId === "string" ? body.planId.trim() : "";
    const channel = typeof body.channel === "string" ? (body.channel.trim() as PaymentChannel) : ("" as PaymentChannel);
    if (!planId) throw new ApiError(400, "请选择要购买的套餐或积分包。");
    const origin = browserOrigin(request) || process.env.LC_SITE_ORIGIN || "https://lengchuang.papaclaoud.top";
    const forwardedFor = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    const clientIp = forwardedFor || request.headers.get("x-real-ip")?.trim() || "127.0.0.1";
    const order = await createCheckoutOrder(db, {
      accountId: user.id,
      planId,
      channel,
      origin,
      clientIp,
    });
    return reply({ order }, 201);
  });
}
