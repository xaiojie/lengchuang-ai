import { createHash, timingSafeEqual } from "node:crypto";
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

export interface ZpayConfig {
  pid: string;
  key: string;
  gateway: string;
  mode: "mapi" | "submit";
  channels: Set<"wechat" | "alipay">;
  wechatCid: string;
  alipayCid: string;
}

export function readZpayConfig(channel?: "wechat" | "alipay"): ZpayConfig {
  const rawGateway = process.env.LC_ZPAY_GATEWAY?.trim() || "https://zpayz.cn";
  const rawMode = process.env.LC_ZPAY_MODE?.trim().toLowerCase();
  const rawChannels = process.env.LC_ZPAY_CHANNELS?.trim().toLowerCase();
  const channels = new Set<"wechat" | "alipay">();
  if (!rawChannels) {
    channels.add("wechat");
    channels.add("alipay");
  } else {
    for (const item of rawChannels.split(/[,\s]+/)) {
      if (item === "wechat" || item === "wxpay") channels.add("wechat");
      if (item === "alipay") channels.add("alipay");
    }
  }

  const sharedPid = process.env.LC_ZPAY_PID?.trim() || "";
  const sharedKey = process.env.LC_ZPAY_KEY?.trim() || "";
  const alipayPid = process.env.LC_ZPAY_ALIPAY_PID?.trim() || "";
  const alipayKey = process.env.LC_ZPAY_ALIPAY_KEY?.trim() || "";
  const wechatPid = process.env.LC_ZPAY_WECHAT_PID?.trim() || "";
  const wechatKey = process.env.LC_ZPAY_WECHAT_KEY?.trim() || "";

  if (alipayPid && alipayKey) channels.add("alipay");
  if (wechatPid && wechatKey) channels.add("wechat");

  const pid =
    channel === "alipay"
      ? alipayPid || sharedPid
      : channel === "wechat"
        ? wechatPid || sharedPid
        : sharedPid || alipayPid || wechatPid;
  const key =
    channel === "alipay"
      ? alipayKey || sharedKey
      : channel === "wechat"
        ? wechatKey || sharedKey
        : sharedKey || alipayKey || wechatKey;

  return {
    pid,
    key,
    gateway: rawGateway.replace(/\/+$/, ""),
    mode: rawMode === "submit" ? "submit" : "mapi",
    channels,
    wechatCid: process.env.LC_ZPAY_WECHAT_CID?.trim() || "",
    alipayCid: process.env.LC_ZPAY_ALIPAY_CID?.trim() || "",
  };
}

export function isZpayConfigured(channel?: "wechat" | "alipay"): boolean {
  const cfg = readZpayConfig(channel);
  if (!cfg.pid || !cfg.key || !cfg.gateway) return false;
  if (channel) return cfg.channels.has(channel);
  return cfg.channels.size > 0;
}

/**
 * Standard Z-Pay / Epay MD5 signature:
 * 1. Exclude `sign`, `sign_type`, and empty values.
 * 2. Sort remaining keys in ASCII ascending order.
 * 3. Join as `k1=v1&k2=v2...` WITHOUT URL-encoding values.
 * 4. Append merchant key directly (`stringA + key`) and take lowercase 32-char MD5.
 */
export function buildZpaySign(params: Record<string, string | number | undefined | null>, key: string): string {
  const entries = Object.entries(params)
    .filter(([k, v]) => k !== "sign" && k !== "sign_type" && v !== undefined && v !== null && String(v) !== "")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const queryString = entries.map(([k, v]) => `${k}=${String(v)}`).join("&");
  return createHash("md5").update(`${queryString}${key}`, "utf8").digest("hex").toLowerCase();
}

function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a.toLowerCase(), "utf8");
  const bufB = Buffer.from(b.toLowerCase(), "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function parseZpayJson<T extends Record<string, unknown>>(rawText: string): T {
  let parsed: unknown = JSON.parse(rawText);
  if (typeof parsed === "string") {
    parsed = JSON.parse(parsed);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Z-Pay 响应不是有效的 JSON 对象");
  }
  return parsed as T;
}

function normalizeUrl(raw: unknown, gateway: string): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^https?:\/\//i.test(trimmed) || /^weixin:\/\//i.test(trimmed) || /^alipays?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith("/")) {
    return `${gateway}${trimmed}`;
  }
  return trimmed;
}

async function extractNotifyParams(request: Request): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  const url = new URL(request.url);
  for (const [k, v] of url.searchParams.entries()) {
    result[k] = v;
  }
  if (request.method === "POST") {
    const contentType = request.headers.get("content-type") || "";
    const rawBody = await request.text();
    if (rawBody.trim()) {
      if (contentType.includes("application/json")) {
        try {
          const parsed = JSON.parse(rawBody) as Record<string, unknown>;
          for (const [k, v] of Object.entries(parsed)) {
            if (v !== undefined && v !== null) result[k] = String(v);
          }
        } catch {
          // ignore malformed JSON
        }
      } else {
        const form = new URLSearchParams(rawBody);
        for (const [k, v] of form.entries()) {
          result[k] = v;
        }
      }
    }
  }
  return result;
}

/**
 * Z-Pay (易支付) payment provider supporting both WeChat Pay (`wxpay`) and Alipay (`alipay`).
 * Activates automatically once `LC_ZPAY_PID` and `LC_ZPAY_KEY` are configured in environment.
 */
export class ZpayProvider implements PaymentProvider {
  readonly channel: "wechat" | "alipay";
  readonly displayName: string;
  readonly description: string;
  private readonly zpayType: "wxpay" | "alipay";

  constructor(channel: "wechat" | "alipay") {
    this.channel = channel;
    if (channel === "wechat") {
      this.zpayType = "wxpay";
      this.displayName = "微信支付";
      this.description = "微信扫码 / 收银台支付（Z-Pay），付款即时到账";
    } else {
      this.zpayType = "alipay";
      this.displayName = "支付宝";
      this.description = "支付宝扫码 / 收银台支付（Z-Pay），付款即时到账";
    }
  }

  isConfigured(): boolean {
    return isZpayConfigured(this.channel);
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentOutput> {
    const cfg = readZpayConfig(this.channel);
    if (!this.isConfigured()) {
      throw new ApiError(503, `${this.displayName}（Z-Pay）商户参数尚未配置。`);
    }

    const money = (input.amountFen / 100).toFixed(2);
    // Z-Pay forbids query strings in notify_url and return_url
    const notifyUrl = input.notifyUrl.split("?")[0];
    const returnUrl = (input.returnUrl || notifyUrl.replace(/\/api\/billing\/notify\/.*$/, "/workspace")).split("?")[0];
    const cid = this.channel === "wechat" ? cfg.wechatCid : cfg.alipayCid;

    const commonParams: Record<string, string> = {
      pid: cfg.pid,
      type: this.zpayType,
      out_trade_no: input.orderNo,
      notify_url: notifyUrl,
      name: `棱创AI-${input.plan.name}`.slice(0, 64),
      money,
    };
    if (cid) {
      commonParams.cid = cid;
    }

    const submitParams: Record<string, string> = {
      ...commonParams,
      return_url: returnUrl,
    };

    if (cfg.mode === "submit") {
      const sign = buildZpaySign(submitParams, cfg.key);
      const query = new URLSearchParams({ ...submitParams, sign, sign_type: "MD5" });
      return {
        orderNo: input.orderNo,
        channel: this.channel,
        mode: "redirect",
        payUrl: `${cfg.gateway}/submit.php?${query.toString()}`,
        expiresAt: input.expiresAt,
      };
    }

    const mapiParams: Record<string, string> = {
      ...commonParams,
      clientip: input.clientIp || "127.0.0.1",
      device: "pc",
    };
    const sign = buildZpaySign(mapiParams, cfg.key);
    const formData = new FormData();
    for (const [k, v] of Object.entries({ ...mapiParams, sign, sign_type: "MD5" })) {
      formData.append(k, v);
    }

    const response = await fetch(`${cfg.gateway}/mapi.php`, {
      method: "POST",
      headers: {
        Accept: "application/json",
      },
      body: formData,
    });

    const rawText = await response.text();
    let data: {
      code?: number | string;
      msg?: string;
      trade_no?: string;
      O_id?: string;
      payurl?: string;
      qrcode?: string;
      img?: string;
    };
    try {
      data = parseZpayJson<typeof data>(rawText);
    } catch {
      throw new ApiError(502, `Z-Pay 下单响应异常（HTTP ${response.status}）：${rawText.slice(0, 160)}`);
    }

    if (String(data.code) !== "1") {
      throw new ApiError(502, `Z-Pay 下单失败：${data.msg || rawText.slice(0, 200)}`);
    }

    const qrImageUrl = normalizeUrl(data.img, cfg.gateway);
    const codeUrl = normalizeUrl(data.qrcode, cfg.gateway);
    const payUrl = normalizeUrl(data.payurl, cfg.gateway);

    if (!qrImageUrl && !codeUrl && !payUrl) {
      // Fallback to submit.php redirect URL if mapi returned success without direct URLs
      const fallbackSign = buildZpaySign(submitParams, cfg.key);
      const fallbackQuery = new URLSearchParams({ ...submitParams, sign: fallbackSign, sign_type: "MD5" });
      return {
        orderNo: input.orderNo,
        channel: this.channel,
        mode: "redirect",
        payUrl: `${cfg.gateway}/submit.php?${fallbackQuery.toString()}`,
        expiresAt: input.expiresAt,
        rawResponse: rawText,
      };
    }

    return {
      orderNo: input.orderNo,
      channel: this.channel,
      mode: qrImageUrl || codeUrl ? "qrcode" : "redirect",
      qrImageUrl,
      codeUrl,
      payUrl,
      expiresAt: input.expiresAt,
      rawResponse: rawText,
    };
  }

  async verifyNotify(request: Request): Promise<VerifiedNotifyResult> {
    const cfg = readZpayConfig(this.channel);
    if (!this.isConfigured()) {
      throw new ApiError(503, `${this.displayName}（Z-Pay）未配置，无法验签回调。`);
    }

    const params = await extractNotifyParams(request);
    const receivedSign = params.sign?.trim() || "";
    if (!receivedSign) {
      throw new ApiError(400, "Z-Pay 回调缺少签名参数。");
    }
    if (params.pid && params.pid !== cfg.pid) {
      throw new ApiError(401, "Z-Pay 回调商户号不匹配。");
    }

    const expectedSign = buildZpaySign(params, cfg.key);
    if (!safeEqualHex(receivedSign, expectedSign)) {
      throw new ApiError(401, "Z-Pay 回调签名验证失败。");
    }

    const isSuccess = params.trade_status === "TRADE_SUCCESS";
    const paidFen = Math.round((Number(params.money) || 0) * 100);

    return {
      verified: isSuccess,
      orderNo: params.out_trade_no || "",
      tradeNo: params.trade_no || "",
      paidFen,
      rawPayload: JSON.stringify(params),
      ackBody: "success",
      ackStatus: 200,
      ackContentType: "text/plain; charset=utf-8",
    };
  }

  async queryOrder(orderNo: string): Promise<QueryOrderResult> {
    const cfg = readZpayConfig(this.channel);
    if (!this.isConfigured()) {
      throw new ApiError(503, `${this.displayName}（Z-Pay）未配置。`);
    }

    const query = new URLSearchParams({
      act: "order",
      pid: cfg.pid,
      key: cfg.key,
      out_trade_no: orderNo,
    });
    const response = await fetch(`${cfg.gateway}/api.php?${query.toString()}`, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    const rawText = await response.text();
    let data: {
      code?: number | string;
      status?: number | string;
      trade_no?: string;
      money?: string | number;
      out_trade_no?: string;
    };
    try {
      data = parseZpayJson<typeof data>(rawText);
    } catch {
      return { orderNo, tradeNo: null, status: "pending", paidFen: 0, rawPayload: rawText };
    }

    if (String(data.code) === "1" && String(data.status) === "1") {
      return {
        orderNo: data.out_trade_no || orderNo,
        tradeNo: data.trade_no || null,
        status: "paid",
        paidFen: Math.round((Number(data.money) || 0) * 100),
        rawPayload: rawText,
      };
    }

    return {
      orderNo,
      tradeNo: data.trade_no || null,
      status: "pending",
      paidFen: 0,
      rawPayload: rawText,
    };
  }

  async refund(input: RefundInput): Promise<RefundResult> {
    const cfg = readZpayConfig(this.channel);
    if (!this.isConfigured()) {
      return { success: false, message: "Z-Pay 未配置。" };
    }

    const body = new URLSearchParams({
      pid: cfg.pid,
      key: cfg.key,
      trade_no: input.tradeNo,
      out_trade_no: input.orderNo,
      money: (input.refundFen / 100).toFixed(2),
    });
    const response = await fetch(`${cfg.gateway}/api.php?act=refund`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: body.toString(),
    });
    const rawText = await response.text();
    try {
      const data = parseZpayJson<{ code?: number | string; msg?: string }>(rawText);
      return {
        success: String(data.code) === "1",
        refundId: input.refundNo,
        message: data.msg,
        rawPayload: rawText,
      };
    } catch {
      return { success: false, message: rawText.slice(0, 160), rawPayload: rawText };
    }
  }
}
