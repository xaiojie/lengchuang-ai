import { createAppPurchaseOrder } from "@/lib/payment/service";
import type { PaymentChannel } from "@/lib/payment/types";
import { ApiError, browserOrigin, readObject, reply, withApi } from "@/lib/platform/http";
import { accountInfo } from "@/lib/platform/model-key";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export function POST(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const user = await accountInfo(db, request);
    if (!user) {
      throw new ApiError(401, "请先登录后再购买解锁应用。");
    }
    const body = await readObject(request, 4096);
    const channel = typeof body.channel === "string" ? (body.channel.trim() as PaymentChannel) : ("alipay" as PaymentChannel);
    const origin = browserOrigin(request) || process.env.LC_SITE_ORIGIN || "https://www.prism-ai.cn";
    const forwardedFor = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    const clientIp = forwardedFor || request.headers.get("x-real-ip")?.trim() || "127.0.0.1";

    const order = await createAppPurchaseOrder(db, {
      buyerAccountId: user.id,
      projectId: id,
      channel,
      origin,
      clientIp,
    });
    return reply({ order }, 201);
  });
}
