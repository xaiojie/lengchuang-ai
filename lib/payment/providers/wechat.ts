import { createDecipheriv, createHash, createSign, createVerify, randomBytes, timingSafeEqual } from "node:crypto";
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

function readWechatConfig() {
  return {
    appId: process.env.LC_WECHAT_APP_ID?.trim() || "",
    mchId: process.env.LC_WECHAT_MCH_ID?.trim() || "",
    serialNo: process.env.LC_WECHAT_SERIAL_NO?.trim() || "",
    apiV3Key: process.env.LC_WECHAT_API_V3_KEY?.trim() || "",
    privateKey: process.env.LC_WECHAT_PRIVATE_KEY?.replace(/\\n/g, "\n").trim() || "",
    platformPublicKey: process.env.LC_WECHAT_PLATFORM_PUBLIC_KEY?.replace(/\\n/g, "\n").trim() || "",
  };
}

function buildWechatAuthHeader(
  cfg: ReturnType<typeof readWechatConfig>,
  method: string,
  canonicalPath: string,
  body: string,
): string {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = randomBytes(16).toString("hex");
  const message = `${method}\n${canonicalPath}\n${timestamp}\n${nonce}\n${body}\n`;
  const signer = createSign("RSA-SHA256");
  signer.update(message);
  signer.end();
  const signature = signer.sign(cfg.privateKey, "base64");
  return `WECHATPAY2-SHA256-RSA2048 mchid="${cfg.mchId}",nonce_str="${nonce}",signature="${signature}",timestamp="${timestamp}",serial_no="${cfg.serialNo}"`;
}

function decryptWechatResource(apiV3Key: string, resource: { ciphertext: string; nonce: string; associated_data?: string }): string {
  const buf = Buffer.from(resource.ciphertext, "base64");
  const authTag = buf.subarray(buf.length - 16);
  const encrypted = buf.subarray(0, buf.length - 16);
  const decipher = createDecipheriv("aes-256-gcm", Buffer.from(apiV3Key, "utf8"), Buffer.from(resource.nonce, "utf8"));
  if (resource.associated_data) {
    decipher.setAAD(Buffer.from(resource.associated_data, "utf8"));
  }
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}

/**
 * WeChat Pay Native v3 provider skeleton.
 * Activates automatically once LC_WECHAT_APP_ID / LC_WECHAT_MCH_ID / LC_WECHAT_SERIAL_NO /
 * LC_WECHAT_API_V3_KEY / LC_WECHAT_PRIVATE_KEY are configured in environment.
 */
export class WechatPayProvider implements PaymentProvider {
  readonly channel = "wechat" as const;
  readonly displayName = "微信支付";
  readonly description = "微信 Native v3 扫码支付，官方直连即时到账";

  isConfigured(): boolean {
    const cfg = readWechatConfig();
    return Boolean(cfg.appId && cfg.mchId && cfg.serialNo && cfg.apiV3Key.length === 32 && cfg.privateKey);
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentOutput> {
    const cfg = readWechatConfig();
    if (!this.isConfigured()) {
      throw new ApiError(503, "微信支付商户参数尚未配置，请先使用兑换码激活或联系管理员开通。", {
        code: "PAYMENT_CHANNEL_UNCONFIGURED",
        channel: this.channel,
      });
    }

    const canonicalPath = "/v3/pay/transactions/native";
    const payload = JSON.stringify({
      appid: cfg.appId,
      mchid: cfg.mchId,
      description: `棱创AI - ${input.plan.name}`,
      out_trade_no: input.orderNo,
      time_expire: input.expiresAt,
      notify_url: input.notifyUrl,
      amount: { total: input.amountFen, currency: "CNY" },
    });

    const response = await fetch(`https://api.mch.weixin.qq.com${canonicalPath}`, {
      method: "POST",
      headers: {
        Authorization: buildWechatAuthHeader(cfg, "POST", canonicalPath, payload),
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: payload,
      signal: AbortSignal.timeout(12_000),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new ApiError(502, `微信下单失败（HTTP ${response.status}），请稍后重试。`);
    }
    const parsed = JSON.parse(text) as { code_url?: string };
    if (!parsed.code_url) {
      throw new ApiError(502, "微信支付未返回收款二维码链接。");
    }
    return {
      orderNo: input.orderNo,
      channel: this.channel,
      mode: "qrcode",
      codeUrl: parsed.code_url,
      expiresAt: input.expiresAt,
      rawResponse: text,
    };
  }

  async verifyNotify(request: Request): Promise<VerifiedNotifyResult> {
    const cfg = readWechatConfig();
    if (!this.isConfigured() || !cfg.platformPublicKey) {
      throw new ApiError(503, "微信支付验签公钥尚未配置。");
    }
    const rawBody = await request.text();
    const timestamp = request.headers.get("Wechatpay-Timestamp") ?? "";
    const nonce = request.headers.get("Wechatpay-Nonce") ?? "";
    const signature = request.headers.get("Wechatpay-Signature") ?? "";
    if (!timestamp || !nonce || !signature) {
      throw new ApiError(400, "缺少微信回调签名头。");
    }

    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${timestamp}\n${nonce}\n${rawBody}\n`);
    verifier.end();
    const valid = verifier.verify(cfg.platformPublicKey, signature, "base64");
    if (!valid) {
      throw new ApiError(401, "微信支付回调验签失败。");
    }

    const envelope = JSON.parse(rawBody) as {
      event_type?: string;
      resource?: { ciphertext: string; nonce: string; associated_data?: string };
    };
    if (!envelope.resource) {
      throw new ApiError(400, "微信支付回调缺少加密资源体。");
    }
    const decrypted = decryptWechatResource(cfg.apiV3Key, envelope.resource);
    const data = JSON.parse(decrypted) as {
      out_trade_no?: string;
      transaction_id?: string;
      trade_state?: string;
      amount?: { total?: number; payer_total?: number };
    };
    const verified = envelope.event_type === "TRANSACTION.SUCCESS" && data.trade_state === "SUCCESS";
    return {
      verified,
      orderNo: String(data.out_trade_no ?? ""),
      tradeNo: String(data.transaction_id ?? ""),
      paidFen: Number(data.amount?.total ?? 0),
      rawPayload: decrypted,
      ackBody: { code: "SUCCESS", message: "成功" },
      ackStatus: 200,
    };
  }

  async queryOrder(orderNo: string): Promise<QueryOrderResult> {
    const cfg = readWechatConfig();
    if (!this.isConfigured()) {
      return { orderNo, tradeNo: null, status: "pending", paidFen: 0 };
    }
    const canonicalPath = `/v3/pay/transactions/out-trade-no/${encodeURIComponent(orderNo)}?mchid=${encodeURIComponent(cfg.mchId)}`;
    const response = await fetch(`https://api.mch.weixin.qq.com${canonicalPath}`, {
      method: "GET",
      headers: {
        Authorization: buildWechatAuthHeader(cfg, "GET", canonicalPath, ""),
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(10_000),
    });
    const text = await response.text();
    if (!response.ok) {
      return { orderNo, tradeNo: null, status: "pending", paidFen: 0, rawPayload: text };
    }
    const data = JSON.parse(text) as {
      transaction_id?: string;
      trade_state?: string;
      amount?: { total?: number };
    };
    const status =
      data.trade_state === "SUCCESS"
        ? "paid"
        : data.trade_state === "REFUND"
          ? "refunded"
          : data.trade_state === "CLOSED" || data.trade_state === "REVOKED"
            ? "closed"
            : "pending";
    return {
      orderNo,
      tradeNo: data.transaction_id ?? null,
      status,
      paidFen: Number(data.amount?.total ?? 0),
      rawPayload: text,
    };
  }

  async refund(input: RefundInput): Promise<RefundResult> {
    const cfg = readWechatConfig();
    if (!this.isConfigured()) {
      return { success: false, message: "微信支付商户参数尚未配置。" };
    }
    const canonicalPath = "/v3/refund/domestic/refunds";
    const payload = JSON.stringify({
      out_trade_no: input.orderNo,
      out_refund_no: input.refundNo,
      reason: input.reason || "用户申请退款",
      amount: { refund: input.refundFen, total: input.totalFen, currency: "CNY" },
    });
    const response = await fetch(`https://api.mch.weixin.qq.com${canonicalPath}`, {
      method: "POST",
      headers: {
        Authorization: buildWechatAuthHeader(cfg, "POST", canonicalPath, payload),
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: payload,
      signal: AbortSignal.timeout(12_000),
    });
    const text = await response.text();
    if (!response.ok) {
      return { success: false, message: `微信退款失败（HTTP ${response.status}）`, rawPayload: text };
    }
    const parsed = JSON.parse(text) as { refund_id?: string };
    return { success: true, refundId: parsed.refund_id, rawPayload: text };
  }
}

function readWechatV2Config() {
  return {
    appId: process.env.LC_WECHAT_APP_ID?.trim() || "",
    mchId: process.env.LC_WECHAT_MCH_ID?.trim() || "",
    apiV2Key: process.env.LC_WECHAT_API_V2_KEY?.trim() || "",
  };
}

function signWechatV2(params: Record<string, string | number | undefined>, key: string): string {
  const stringA = Object.entries(params)
    .filter(([k, v]) => k !== "sign" && v !== undefined && v !== null && String(v) !== "")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${String(v)}`)
    .join("&");
  return createHash("md5").update(`${stringA}&key=${key}`, "utf8").digest("hex").toUpperCase();
}

function buildWechatXml(params: Record<string, string | number>): string {
  const body = Object.entries(params)
    .map(([k, v]) => {
      const s = String(v);
      return `<${k}><![CDATA[${s.replaceAll("]]>", "]]]]><![CDATA[>")}]]></${k}>`;
    })
    .join("");
  return `<xml>${body}</xml>`;
}

function parseWechatXml(xml: string): Record<string, string> {
  const out: Record<string, string> = {};
  const tagRe = /<([a-zA-Z0-9_]+)>(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))<\/\1>/g;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(xml)) !== null) {
    const key = match[1];
    if (key === "xml") continue;
    out[key] = (match[2] ?? match[3] ?? "").trim();
  }
  return out;
}

function safeEqualUpperHex(a: string, b: string): boolean {
  const ba = Buffer.from(a.toUpperCase(), "utf8");
  const bb = Buffer.from(b.toUpperCase(), "utf8");
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/**
 * WeChat Pay Official Direct APIv2 Native QR provider.
 * Activates automatically once LC_WECHAT_APP_ID, LC_WECHAT_MCH_ID, and LC_WECHAT_API_V2_KEY are set.
 */
export class WechatPayV2Provider implements PaymentProvider {
  readonly channel = "wechat" as const;
  readonly displayName = "微信支付";
  readonly description = "微信 Native APIv2 官方直连扫码支付，付款即时到账";

  isConfigured(): boolean {
    const cfg = readWechatV2Config();
    return Boolean(cfg.appId && cfg.mchId && cfg.apiV2Key.length >= 16);
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentOutput> {
    const cfg = readWechatV2Config();
    if (!this.isConfigured()) {
      throw new ApiError(503, "微信官方直连 APIv2 缺少 AppID / 商户号 / APIv2 密钥配置。", {
        code: "PAYMENT_CHANNEL_UNCONFIGURED",
        channel: this.channel,
      });
    }

    const params: Record<string, string | number> = {
      appid: cfg.appId,
      mch_id: cfg.mchId,
      nonce_str: randomBytes(16).toString("hex"),
      body: `棱创AI-${input.plan.name}`.slice(0, 64),
      out_trade_no: input.orderNo,
      total_fee: input.amountFen,
      spbill_create_ip: input.clientIp || "127.0.0.1",
      notify_url: input.notifyUrl.split("?")[0],
      trade_type: "NATIVE",
      product_id: input.plan.id.slice(0, 32),
    };
    params.sign = signWechatV2(params, cfg.apiV2Key);

    const response = await fetch("https://api.mch.weixin.qq.com/pay/unifiedorder", {
      method: "POST",
      headers: { "Content-Type": "application/xml; charset=utf-8" },
      body: buildWechatXml(params),
      signal: AbortSignal.timeout(12_000),
    });
    const xmlText = await response.text();
    const parsed = parseWechatXml(xmlText);
    if (parsed.return_code !== "SUCCESS" || parsed.result_code !== "SUCCESS" || !parsed.code_url) {
      throw new ApiError(
        502,
        `微信直连下单失败：${parsed.err_code_des || parsed.return_msg || `HTTP ${response.status}`}`,
      );
    }

    return {
      orderNo: input.orderNo,
      channel: this.channel,
      mode: "qrcode",
      codeUrl: parsed.code_url,
      expiresAt: input.expiresAt,
      rawResponse: xmlText,
    };
  }

  async verifyNotify(request: Request): Promise<VerifiedNotifyResult> {
    const cfg = readWechatV2Config();
    if (!this.isConfigured()) {
      throw new ApiError(503, "微信官方直连 APIv2 尚未配置。");
    }
    const rawBody = await request.text();
    const parsed = parseWechatXml(rawBody);
    const receivedSign = parsed.sign || "";
    if (!receivedSign) {
      throw new ApiError(400, "微信回调缺少签名。");
    }
    const expectedSign = signWechatV2(parsed, cfg.apiV2Key);
    if (!safeEqualUpperHex(receivedSign, expectedSign)) {
      throw new ApiError(401, "微信回调签名验证失败。");
    }
    if (parsed.mch_id && parsed.mch_id !== cfg.mchId) {
      throw new ApiError(401, "微信回调商户号不匹配。");
    }
    const verified = parsed.return_code === "SUCCESS" && parsed.result_code === "SUCCESS";
    return {
      verified,
      orderNo: parsed.out_trade_no || "",
      tradeNo: parsed.transaction_id || "",
      paidFen: Number(parsed.total_fee || 0),
      rawPayload: rawBody,
      ackBody: "<xml><return_code><![CDATA[SUCCESS]]></return_code><return_msg><![CDATA[OK]]></return_msg></xml>",
      ackStatus: 200,
      ackContentType: "application/xml; charset=utf-8",
    };
  }

  async queryOrder(orderNo: string): Promise<QueryOrderResult> {
    const cfg = readWechatV2Config();
    if (!this.isConfigured()) {
      throw new ApiError(503, "微信官方直连 APIv2 尚未配置。");
    }
    const params: Record<string, string | number> = {
      appid: cfg.appId,
      mch_id: cfg.mchId,
      out_trade_no: orderNo,
      nonce_str: randomBytes(16).toString("hex"),
    };
    params.sign = signWechatV2(params, cfg.apiV2Key);

    const response = await fetch("https://api.mch.weixin.qq.com/pay/orderquery", {
      method: "POST",
      headers: { "Content-Type": "application/xml; charset=utf-8" },
      body: buildWechatXml(params),
      signal: AbortSignal.timeout(10_000),
    });
    const xmlText = await response.text();
    const parsed = parseWechatXml(xmlText);
    const state = parsed.trade_state;
    const status: QueryOrderResult["status"] =
      state === "SUCCESS"
        ? "paid"
        : state === "CLOSED" || state === "REVOKED" || state === "PAYERROR"
          ? "closed"
          : state === "REFUND"
            ? "refunded"
            : "pending";
    return {
      orderNo,
      tradeNo: parsed.transaction_id || null,
      status,
      paidFen: Number(parsed.total_fee || 0),
      rawPayload: xmlText,
    };
  }

  async refund(): Promise<RefundResult> {
    return { success: false, message: "微信 APIv2 退款需配置双向商户证书，请在微信商户平台后台操作退款。" };
  }
}
