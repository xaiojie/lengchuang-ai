import { createSign, createVerify } from "node:crypto";
import { ApiError } from "@/lib/platform/http";
import type {
  CreatePaymentInput,
  CreatePaymentOutput,
  PaymentProvider,
  QueryOrderResult,
  RefundInput,
  RefundResult,
  VerifiedNotifyResult,
} from "../types";

function readAlipayConfig() {
  return {
    appId: process.env.LC_ALIPAY_APP_ID?.trim() || "",
    privateKey: process.env.LC_ALIPAY_PRIVATE_KEY?.replace(/\\n/g, "\n").trim() || "",
    alipayPublicKey: process.env.LC_ALIPAY_PUBLIC_KEY?.replace(/\\n/g, "\n").trim() || "",
    gateway: process.env.LC_ALIPAY_GATEWAY?.trim() || "https://openapi.alipay.com/gateway.do",
  };
}

function formatAlipayTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  // Alipay expects Beijing time yyyy-MM-dd HH:mm:ss
  const utc8 = new Date(date.getTime() + 8 * 3600_000);
  return `${utc8.getUTCFullYear()}-${pad(utc8.getUTCMonth() + 1)}-${pad(utc8.getUTCDate())} ${pad(utc8.getUTCHours())}:${pad(utc8.getUTCMinutes())}:${pad(utc8.getUTCSeconds())}`;
}

function buildSignContent(params: Record<string, string>): string {
  return Object.keys(params)
    .filter((key) => key !== "sign" && key !== "sign_type" && params[key] !== "")
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");
}

function signAlipayParams(params: Record<string, string>, privateKey: string): string {
  const content = buildSignContent(params);
  const signer = createSign("RSA-SHA256");
  signer.update(content, "utf8");
  signer.end();
  return signer.sign(privateKey, "base64");
}

function verifyAlipaySignature(params: Record<string, string>, publicKey: string): boolean {
  const sign = params.sign;
  if (!sign) return false;
  const content = buildSignContent(params);
  const verifier = createVerify("RSA-SHA256");
  verifier.update(content, "utf8");
  verifier.end();
  return verifier.verify(publicKey, sign, "base64");
}

function fenToYuan(fen: number): string {
  return (fen / 100).toFixed(2);
}

/**
 * Alipay Face-to-Face Precreate / PC Page Pay (RSA2) provider skeleton.
 * Activates automatically once LC_ALIPAY_APP_ID / LC_ALIPAY_PRIVATE_KEY / LC_ALIPAY_PUBLIC_KEY
 * are configured in environment.
 */
export class AlipayProvider implements PaymentProvider {
  readonly channel = "alipay" as const;
  readonly displayName = "支付宝";
  readonly description = "支付宝当面付 / 电脑网站支付（RSA2），官方直连";

  isConfigured(): boolean {
    const cfg = readAlipayConfig();
    return Boolean(cfg.appId && cfg.privateKey && cfg.alipayPublicKey);
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentOutput> {
    const cfg = readAlipayConfig();
    if (!this.isConfigured()) {
      throw new ApiError(503, "支付宝商户参数尚未配置，请先使用兑换码激活或联系管理员开通。", {
        code: "PAYMENT_CHANNEL_UNCONFIGURED",
        channel: this.channel,
      });
    }

    const params: Record<string, string> = {
      app_id: cfg.appId,
      method: "alipay.trade.precreate",
      format: "JSON",
      charset: "utf-8",
      sign_type: "RSA2",
      timestamp: formatAlipayTimestamp(),
      version: "1.0",
      notify_url: input.notifyUrl,
      biz_content: JSON.stringify({
        out_trade_no: input.orderNo,
        total_amount: fenToYuan(input.amountFen),
        subject: `棱创AI - ${input.plan.name}`,
        timeout_express: "30m",
      }),
    };
    params.sign = signAlipayParams(params, cfg.privateKey);

    const response = await fetch(cfg.gateway, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(12_000),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new ApiError(502, `支付宝下单失败（HTTP ${response.status}），请稍后重试。`);
    }
    const parsed = JSON.parse(text) as {
      alipay_trade_precreate_response?: { code?: string; qr_code?: string; sub_msg?: string };
    };
    const res = parsed.alipay_trade_precreate_response;
    if (!res || res.code !== "10000" || !res.qr_code) {
      throw new ApiError(502, res?.sub_msg ? `支付宝下单失败：${res.sub_msg}` : "支付宝未返回有效的收款二维码。");
    }
    return {
      orderNo: input.orderNo,
      channel: this.channel,
      mode: "qrcode",
      codeUrl: res.qr_code,
      expiresAt: input.expiresAt,
      rawResponse: text,
    };
  }

  async verifyNotify(request: Request): Promise<VerifiedNotifyResult> {
    const cfg = readAlipayConfig();
    if (!this.isConfigured()) {
      throw new ApiError(503, "支付宝验签公钥尚未配置。");
    }
    const rawBody = await request.text();
    const form = new URLSearchParams(rawBody);
    const params: Record<string, string> = {};
    for (const [k, v] of form.entries()) {
      params[k] = v;
    }
    if (!verifyAlipaySignature(params, cfg.alipayPublicKey)) {
      throw new ApiError(401, "支付宝异步回调验签失败。");
    }
    const tradeStatus = params.trade_status ?? "";
    const verified = tradeStatus === "TRADE_SUCCESS" || tradeStatus === "TRADE_FINISHED";
    const totalAmount = Number(params.total_amount ?? "0");
    const paidFen = Number.isFinite(totalAmount) ? Math.round(totalAmount * 100) : 0;
    return {
      verified,
      orderNo: params.out_trade_no ?? "",
      tradeNo: params.trade_no ?? "",
      paidFen,
      rawPayload: JSON.stringify(params),
      ackBody: "success",
      ackStatus: 200,
      ackContentType: "text/plain; charset=utf-8",
    };
  }

  async queryOrder(orderNo: string): Promise<QueryOrderResult> {
    const cfg = readAlipayConfig();
    if (!this.isConfigured()) {
      return { orderNo, tradeNo: null, status: "pending", paidFen: 0 };
    }
    const params: Record<string, string> = {
      app_id: cfg.appId,
      method: "alipay.trade.query",
      format: "JSON",
      charset: "utf-8",
      sign_type: "RSA2",
      timestamp: formatAlipayTimestamp(),
      version: "1.0",
      biz_content: JSON.stringify({ out_trade_no: orderNo }),
    };
    params.sign = signAlipayParams(params, cfg.privateKey);
    const response = await fetch(cfg.gateway, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await response.text();
    if (!response.ok) {
      return { orderNo, tradeNo: null, status: "pending", paidFen: 0, rawPayload: text };
    }
    const parsed = JSON.parse(text) as {
      alipay_trade_query_response?: {
        code?: string;
        trade_no?: string;
        trade_status?: string;
        total_amount?: string;
      };
    };
    const res = parsed.alipay_trade_query_response;
    if (!res || res.code !== "10000") {
      return { orderNo, tradeNo: null, status: "pending", paidFen: 0, rawPayload: text };
    }
    const status =
      res.trade_status === "TRADE_SUCCESS" || res.trade_status === "TRADE_FINISHED"
        ? "paid"
        : res.trade_status === "TRADE_CLOSED"
          ? "closed"
          : "pending";
    const paidFen = Math.round(Number(res.total_amount ?? "0") * 100);
    return {
      orderNo,
      tradeNo: res.trade_no ?? null,
      status,
      paidFen: Number.isFinite(paidFen) ? paidFen : 0,
      rawPayload: text,
    };
  }

  async refund(input: RefundInput): Promise<RefundResult> {
    const cfg = readAlipayConfig();
    if (!this.isConfigured()) {
      return { success: false, message: "支付宝商户参数尚未配置。" };
    }
    const params: Record<string, string> = {
      app_id: cfg.appId,
      method: "alipay.trade.refund",
      format: "JSON",
      charset: "utf-8",
      sign_type: "RSA2",
      timestamp: formatAlipayTimestamp(),
      version: "1.0",
      biz_content: JSON.stringify({
        out_trade_no: input.orderNo,
        trade_no: input.tradeNo,
        out_request_no: input.refundNo,
        refund_amount: fenToYuan(input.refundFen),
        refund_reason: input.reason || "用户申请退款",
      }),
    };
    params.sign = signAlipayParams(params, cfg.privateKey);
    const response = await fetch(cfg.gateway, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(12_000),
    });
    const text = await response.text();
    const parsed = JSON.parse(text) as { alipay_trade_refund_response?: { code?: string; msg?: string } };
    const ok = parsed.alipay_trade_refund_response?.code === "10000";
    return {
      success: ok,
      refundId: ok ? input.refundNo : undefined,
      message: ok ? "退款成功" : parsed.alipay_trade_refund_response?.msg || "支付宝退款失败",
      rawPayload: text,
    };
  }
}
