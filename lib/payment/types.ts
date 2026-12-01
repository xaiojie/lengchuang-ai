import type { DynamicPricingPlan } from "@/lib/platform/commercial-config";

export type PaymentChannel = "redemption" | "wechat" | "alipay" | "epay" | "manual";
export type PaymentOrderStatus = "pending" | "paid" | "closed" | "refunded";

export interface CreatePaymentInput {
  orderNo: string;
  accountId: string;
  plan: DynamicPricingPlan;
  amountFen: number;
  notifyUrl: string;
  returnUrl?: string;
  clientIp?: string;
  expiresAt: string;
}

export interface CreatePaymentOutput {
  orderNo: string;
  channel: PaymentChannel;
  mode: "instant" | "qrcode" | "redirect";
  qrImageUrl?: string;
  codeUrl?: string;
  payUrl?: string;
  expiresAt: string;
  rawResponse?: string;
}

export interface VerifiedNotifyResult {
  verified: boolean;
  orderNo: string;
  tradeNo: string;
  paidFen: number;
  rawPayload: string;
  ackBody: string | Record<string, unknown>;
  ackStatus: number;
  ackContentType?: string;
}

export interface QueryOrderResult {
  orderNo: string;
  tradeNo: string | null;
  status: PaymentOrderStatus;
  paidFen: number;
  rawPayload?: string;
}

export interface RefundInput {
  orderNo: string;
  tradeNo: string;
  refundNo: string;
  totalFen: number;
  refundFen: number;
  reason?: string;
}

export interface RefundResult {
  success: boolean;
  refundId?: string;
  message?: string;
  rawPayload?: string;
}

export interface PaymentProvider {
  readonly channel: PaymentChannel;
  readonly displayName: string;
  readonly description: string;
  isConfigured(): boolean;
  createPayment(input: CreatePaymentInput): Promise<CreatePaymentOutput>;
  verifyNotify(request: Request): Promise<VerifiedNotifyResult>;
  queryOrder(orderNo: string): Promise<QueryOrderResult>;
  refund(input: RefundInput): Promise<RefundResult>;
}
