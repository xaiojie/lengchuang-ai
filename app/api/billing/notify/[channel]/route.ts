import { getDb } from "@/db";
import { getPaymentProvider, settlePaidOrder } from "@/lib/payment/service";
import type { PaymentChannel } from "@/lib/payment/types";
import { ApiError, reply } from "@/lib/platform/http";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ channel: string }> };

/**
 * External payment gateway async webhook endpoint.
 * Intentionally bypasses browser Same-Origin checks and relies on strict cryptographic
 * signature verification implemented by each PaymentProvider.
 * Supports both GET (Z-Pay / Epay standard) and POST (WeChat / Alipay / Epay POST).
 */
async function handleNotify(request: Request, { params }: Context) {
  const { channel } = await params;
  const provider = getPaymentProvider(channel);
  if (!provider || channel === "redemption") {
    return reply({ error: "不支持的支付回调渠道。" }, 404);
  }
  try {
    const verified = await provider.verifyNotify(request);
    if (verified.verified && verified.orderNo) {
      await settlePaidOrder(getDb(), {
        orderNo: verified.orderNo,
        tradeNo: verified.tradeNo,
        paidFen: verified.paidFen,
        rawNotifyJson: verified.rawPayload,
        channel: channel as PaymentChannel,
      });
    }
    if (typeof verified.ackBody === "string") {
      return new Response(verified.ackBody, {
        status: verified.ackStatus,
        headers: { "Content-Type": verified.ackContentType || "text/plain; charset=utf-8" },
      });
    }
    return Response.json(verified.ackBody, { status: verified.ackStatus });
  } catch (error) {
    if (error instanceof ApiError) {
      return reply({ error: error.message }, error.status);
    }
    console.error("Payment notify webhook error", channel, error instanceof Error ? error.message : "");
    return reply({ error: "支付回调处理失败。" }, 500);
  }
}

export async function GET(request: Request, context: Context) {
  return handleNotify(request, context);
}

export async function POST(request: Request, context: Context) {
  return handleNotify(request, context);
}
