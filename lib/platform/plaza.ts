import type { PlatformDatabase } from "@/db";
import { withBasePath } from "@/lib/base-path";
import { ApiError } from "./http";

export const PLAZA_CATEGORIES = [
  "效率工具",
  "商业系统",
  "品牌官网",
  "互动创意",
  "AI 应用",
  "微信小程序",
  "其他",
] as const;

export type PlazaAppKind = "web" | "miniprogram";
export type PlazaAppStatus = "listed" | "unlisted" | "removed";
export type PayoutMethod = "alipay" | "wechat" | "bank";
export type WithdrawalStatus = "pending" | "paid" | "rejected";

export const MIN_WITHDRAW_FEN = 10_000; // ¥100.00
export const WITHDRAW_PLATFORM_FEE_RATE = 0.2; // 20%

export interface PlazaAppItem {
  projectId: string;
  accountId: string;
  creatorName: string;
  title: string;
  summary: string;
  category: string;
  appKind: PlazaAppKind;
  priceFen: number;
  status: PlazaAppStatus;
  featured: boolean;
  purchaseCount: number;
  totalRevenueFen: number;
  viewCount: number;
  publishedUrl: string;
  purchased: boolean;
  isCreator: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreatorCashAccount {
  balanceFen: number;
  frozenFen: number;
  totalEarnedFen: number;
  totalWithdrawnFen: number;
  totalPlatformFeeFen: number;
  updatedAt: string | null;
}

export interface CreatorCashLedgerItem {
  id: string;
  kind: string;
  deltaFen: number;
  balanceAfterFen: number;
  refType: string;
  refId: string;
  remark: string;
  createdAt: string;
}

export interface CreatorWithdrawalItem {
  id: string;
  withdrawalNo: string;
  grossAmountFen: number;
  platformFeeFen: number;
  netPayoutFen: number;
  payoutMethod: PayoutMethod;
  payoutAccount: string;
  payoutName: string;
  payoutExtra: string | null;
  status: WithdrawalStatus;
  adminRemark: string | null;
  processedBy: string | null;
  processedAt: string | null;
  createdAt: string;
}

export function isPlazaSchemaMissing(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /doesn't exist|Unknown column|no such table/i.test(msg);
}

export function normalizeAppKind(value: unknown): PlazaAppKind {
  return value === "miniprogram" ? "miniprogram" : "web";
}

export function formatYuan(fen: number): string {
  return `¥${(Math.max(0, Number(fen) || 0) / 100).toFixed(2)}`;
}

export function calculateWithdrawalAmounts(grossFen: number): {
  grossAmountFen: number;
  platformFeeFen: number;
  netPayoutFen: number;
} {
  const gross = Math.trunc(Number(grossFen) || 0);
  const fee = Math.round(gross * WITHDRAW_PLATFORM_FEE_RATE);
  return {
    grossAmountFen: gross,
    platformFeeFen: fee,
    netPayoutFen: gross - fee,
  };
}

function generateWithdrawalNo(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const h = String(now.getHours()).padStart(2, "0");
  const mi = String(now.getMinutes()).padStart(2, "0");
  const s = String(now.getSeconds()).padStart(2, "0");
  const rand = crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase();
  return `WD${y}${m}${d}${h}${mi}${s}${rand}`;
}

export async function listPlazaApps(
  db: PlatformDatabase,
  opts: {
    viewerAccountId?: string | null;
    category?: string;
    q?: string;
    pricing?: "all" | "free" | "paid";
    appKind?: "all" | "web" | "miniprogram";
    limit?: number;
  } = {},
): Promise<PlazaAppItem[]> {
  try {
    const where: string[] = ["pa.status = 'listed'"];
    const params: Array<string | number | null> = [];

    if (opts.category && opts.category !== "all" && opts.category !== "全部") {
      where.push("pa.category = ?");
      params.push(opts.category);
    }
    if (opts.pricing === "free") {
      where.push("pa.price_fen = 0");
    } else if (opts.pricing === "paid") {
      where.push("pa.price_fen > 0");
    }
    if (opts.appKind === "web" || opts.appKind === "miniprogram") {
      where.push("pa.app_kind = ?");
      params.push(opts.appKind);
    }
    if (opts.q?.trim()) {
      const like = `%${opts.q.trim()}%`;
      where.push("(pa.title LIKE ? OR pa.summary LIKE ? OR pa.category LIKE ?)");
      params.push(like, like, like);
    }

    const limit = Math.min(100, Math.max(1, Math.trunc(Number(opts.limit) || 60)));
    const { results } = await db
      .prepare(
        `SELECT pa.project_id AS projectId, pa.account_id AS accountId,
                COALESCE(NULLIF(a.display_name, ''), SUBSTRING_INDEX(a.email, '@', 1), '创作者') AS creatorName,
                pa.title, pa.summary, pa.category, pa.app_kind AS appKind,
                pa.price_fen AS priceFen, pa.status, pa.featured,
                pa.purchase_count AS purchaseCount, pa.total_revenue_fen AS totalRevenueFen,
                pa.view_count AS viewCount, pa.created_at AS createdAt, pa.updated_at AS updatedAt
           FROM plaza_apps pa
           JOIN publications pub ON pub.project_id = pa.project_id
           LEFT JOIN accounts a ON a.id = pa.account_id
          WHERE ${where.join(" AND ")}
          ORDER BY pa.featured DESC, pa.purchase_count DESC, pa.updated_at DESC
          LIMIT ${limit}`,
      )
      .bind(...params)
      .all<{
        projectId: string;
        accountId: string;
        creatorName: string;
        title: string;
        summary: string;
        category: string;
        appKind: string;
        priceFen: number;
        status: string;
        featured: number | boolean;
        purchaseCount: number;
        totalRevenueFen: number;
        viewCount: number;
        createdAt: string;
        updatedAt: string;
      }>();

    let purchasedSet = new Set<string>();
    if (opts.viewerAccountId && results.length > 0) {
      const { results: pRows } = await db
        .prepare("SELECT project_id AS projectId FROM plaza_app_purchases WHERE buyer_account_id = ?")
        .bind(opts.viewerAccountId)
        .all<{ projectId: string }>();
      purchasedSet = new Set(pRows.map((r) => r.projectId));
    }

    return results.map((r) => {
      const isCreator = Boolean(opts.viewerAccountId && r.accountId === opts.viewerAccountId);
      const priceFen = Math.max(0, Number(r.priceFen) || 0);
      return {
        projectId: r.projectId,
        accountId: r.accountId,
        creatorName: r.creatorName || "创作者",
        title: r.title,
        summary: r.summary || "",
        category: r.category || "效率工具",
        appKind: normalizeAppKind(r.appKind),
        priceFen,
        status: (r.status as PlazaAppStatus) || "listed",
        featured: Boolean(r.featured),
        purchaseCount: Number(r.purchaseCount) || 0,
        totalRevenueFen: Number(r.totalRevenueFen) || 0,
        viewCount: Number(r.viewCount) || 0,
        publishedUrl: withBasePath(`/p/${encodeURIComponent(r.projectId)}/`),
        purchased: priceFen === 0 || isCreator || purchasedSet.has(r.projectId),
        isCreator,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      };
    });
  } catch (err) {
    if (isPlazaSchemaMissing(err)) return [];
    throw err;
  }
}

export async function getPlazaAppByProjectId(
  db: PlatformDatabase,
  projectId: string,
  viewerAccountId?: string | null,
): Promise<PlazaAppItem | null> {
  try {
    const r = await db
      .prepare(
        `SELECT pa.project_id AS projectId, pa.account_id AS accountId,
                COALESCE(NULLIF(a.display_name, ''), SUBSTRING_INDEX(a.email, '@', 1), '创作者') AS creatorName,
                pa.title, pa.summary, pa.category, pa.app_kind AS appKind,
                pa.price_fen AS priceFen, pa.status, pa.featured,
                pa.purchase_count AS purchaseCount, pa.total_revenue_fen AS totalRevenueFen,
                pa.view_count AS viewCount, pa.created_at AS createdAt, pa.updated_at AS updatedAt
           FROM plaza_apps pa
           LEFT JOIN accounts a ON a.id = pa.account_id
          WHERE pa.project_id = ?
          LIMIT 1`,
      )
      .bind(projectId)
      .first<{
        projectId: string;
        accountId: string;
        creatorName: string;
        title: string;
        summary: string;
        category: string;
        appKind: string;
        priceFen: number;
        status: string;
        featured: number | boolean;
        purchaseCount: number;
        totalRevenueFen: number;
        viewCount: number;
        createdAt: string;
        updatedAt: string;
      }>();
    if (!r) return null;

    const isCreator = Boolean(viewerAccountId && r.accountId === viewerAccountId);
    let purchased = Number(r.priceFen) <= 0 || isCreator;
    if (!purchased && viewerAccountId) {
      const p = await db
        .prepare("SELECT id FROM plaza_app_purchases WHERE project_id = ? AND buyer_account_id = ? LIMIT 1")
        .bind(projectId, viewerAccountId)
        .first<{ id: string }>();
      purchased = Boolean(p);
    }

    return {
      projectId: r.projectId,
      accountId: r.accountId,
      creatorName: r.creatorName || "创作者",
      title: r.title,
      summary: r.summary || "",
      category: r.category || "效率工具",
      appKind: normalizeAppKind(r.appKind),
      priceFen: Math.max(0, Number(r.priceFen) || 0),
      status: (r.status as PlazaAppStatus) || "listed",
      featured: Boolean(r.featured),
      purchaseCount: Number(r.purchaseCount) || 0,
      totalRevenueFen: Number(r.totalRevenueFen) || 0,
      viewCount: Number(r.viewCount) || 0,
      publishedUrl: withBasePath(`/p/${encodeURIComponent(r.projectId)}/`),
      purchased,
      isCreator,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  } catch (err) {
    if (isPlazaSchemaMissing(err)) return null;
    throw err;
  }
}

export async function upsertPlazaListing(
  db: PlatformDatabase,
  params: {
    projectId: string;
    accountId: string;
    listed: boolean;
    title: string;
    summary: string;
    category: string;
    priceFen: number;
    appKind?: PlazaAppKind;
  },
): Promise<PlazaAppItem> {
  const pub = await db
    .prepare("SELECT project_id AS projectId FROM publications WHERE project_id = ? LIMIT 1")
    .bind(params.projectId)
    .first<{ projectId: string }>();
  if (!pub) {
    throw new ApiError(400, "请先点击「一键构建并发布上线」，成功发布后再上架到应用广场。");
  }

  const title = params.title.trim().slice(0, 120);
  if (!title) throw new ApiError(400, "请填写应用广场展示名称。");
  const summary = params.summary.trim().slice(0, 600);
  const category = params.category.trim().slice(0, 64) || "效率工具";
  const priceFen = Math.trunc(Number(params.priceFen) || 0);
  if (priceFen < 0 || priceFen > 10_000_000) {
    throw new ApiError(400, "应用价格需在 ¥0.00（免费）至 ¥100,000.00 之间。");
  }
  if (priceFen > 0 && priceFen < 10) {
    throw new ApiError(400, "付费应用最低定价为 ¥0.10，或设为 ¥0 免费开放。");
  }

  // Check if admin removed it
  const existing = await db
    .prepare("SELECT status, app_kind AS appKind FROM plaza_apps WHERE project_id = ? LIMIT 1")
    .bind(params.projectId)
    .first<{ status: string; appKind: string }>()
    .catch(() => null);
  if (existing?.status === "removed" && params.listed) {
    throw new ApiError(403, "该应用已被管理员下架，无法自行重新上架，请联系客服或管理员处理。");
  }

  // Fallback app_kind from project table if not provided
  let appKind: PlazaAppKind = params.appKind ? normalizeAppKind(params.appKind) : normalizeAppKind(existing?.appKind);
  if (!params.appKind) {
    const pRow = await db
      .prepare("SELECT app_kind AS appKind FROM projects WHERE id = ? LIMIT 1")
      .bind(params.projectId)
      .first<{ appKind?: string }>()
      .catch(() => null);
    if (pRow?.appKind) appKind = normalizeAppKind(pRow.appKind);
  }

  const nowIso = new Date().toISOString();
  const nextStatus: PlazaAppStatus = params.listed ? "listed" : "unlisted";

  await db
    .prepare(
      `INSERT INTO plaza_apps
        (project_id, account_id, title, summary, category, app_kind, price_fen, status, featured,
         purchase_count, total_revenue_fen, view_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?)
       ON DUPLICATE KEY UPDATE
         title = VALUES(title),
         summary = VALUES(summary),
         category = VALUES(category),
         app_kind = VALUES(app_kind),
         price_fen = VALUES(price_fen),
         status = VALUES(status),
         updated_at = VALUES(updated_at)`,
    )
    .bind(params.projectId, params.accountId, title, summary, category, appKind, priceFen, nextStatus, nowIso, nowIso)
    .run();

  const item = await getPlazaAppByProjectId(db, params.projectId, params.accountId);
  if (!item) throw new ApiError(500, "保存应用广场信息失败。");
  return item;
}

/**
 * Checks whether a visitor can access a published `/p/[id]` app.
 * Free apps or apps not listed as paid in `plaza_apps` are always publicly accessible.
 */
export async function checkPublishedAppAccess(
  db: PlatformDatabase,
  projectId: string,
  viewerAccountId: string | null,
): Promise<{
  allowed: boolean;
  app: PlazaAppItem | null;
  reason?: "login_required" | "payment_required";
}> {
  const app = await getPlazaAppByProjectId(db, projectId, viewerAccountId);
  if (!app || app.status !== "listed" || app.priceFen <= 0) {
    return { allowed: true, app };
  }
  if (!viewerAccountId) {
    return { allowed: false, app, reason: "login_required" };
  }
  if (app.isCreator || app.purchased) {
    return { allowed: true, app };
  }
  return { allowed: false, app, reason: "payment_required" };
}

export function renderPlazaPaywallHtml(app: PlazaAppItem, signedIn: boolean): string {
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const buyUrl = withBasePath(`/workspace?view=plaza&buy=${encodeURIComponent(app.projectId)}`);
  const loginUrl = withBasePath(`/login?next=${encodeURIComponent(buyUrl)}`);
  const actionHref = signedIn ? buyUrl : loginUrl;
  const actionLabel = signedIn
    ? `立即支付 ${formatYuan(app.priceFen)} 解锁使用`
    : `登录后支付 ${formatYuan(app.priceFen)} 解锁`;

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${esc(app.title)} · 棱创AI 应用广场</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 20px;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
      background: linear-gradient(155deg, #f6f7fb 0%, #eef1f9 100%); color: #18181b;
    }
    .card {
      width: 100%; max-width: 440px; padding: 28px; border-radius: 18px;
      background: #ffffff; border: 1px solid #e4e4e7;
      box-shadow: 0 20px 45px -24px rgba(15, 23, 42, 0.22);
    }
    .badge {
      display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px;
      background: #eef2ff; color: #4338ca; font-size: 12px; font-weight: 600;
    }
    h1 { margin: 14px 0 8px; font-size: 21px; line-height: 1.35; }
    p.summary { margin: 0 0 18px; color: #52525b; font-size: 14px; line-height: 1.6; }
    .price-box {
      display: flex; align-items: baseline; justify-content: space-between; padding: 14px 16px;
      border-radius: 12px; background: #fafafa; border: 1px solid #e4e4e7; margin-bottom: 18px;
    }
    .price-box span { font-size: 13px; color: #71717a; }
    .price-box strong { font-size: 26px; color: #18181b; font-variant-numeric: tabular-nums; }
    .btn {
      display: block; width: 100%; padding: 12px 16px; border-radius: 11px; text-align: center;
      background: #4f46e5; color: #ffffff; font-size: 14.5px; font-weight: 600; text-decoration: none;
    }
    .btn:hover { background: #4338ca; }
    .meta { margin-top: 14px; font-size: 12px; color: #71717a; text-align: center; line-height: 1.6; }
    .meta a { color: #4f46e5; text-decoration: none; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">棱创AI 应用广场 · ${esc(app.category)}</span>
    <h1>${esc(app.title)}</h1>
    <p class="summary">${esc(app.summary || "该应用由平台创作者发布，付费解锁后即可永久在线使用。")}</p>
    <div class="price-box">
      <span>一次性解锁价</span>
      <strong>${formatYuan(app.priceFen)}</strong>
    </div>
    <a class="btn" href="${esc(actionHref)}">${esc(actionLabel)}</a>
    <p class="meta">
      创作者：${esc(app.creatorName)} · 已有 ${app.purchaseCount} 人解锁<br />
      <a href="${esc(withBasePath("/workspace?view=plaza"))}">返回应用广场查看更多作品 →</a>
    </p>
  </div>
</body>
</html>`;
}

/**
 * Atomically settles an app plaza purchase inside `settlePaidOrder`'s transaction:
 * 1. Records buyer unlock in `plaza_app_purchases`
 * 2. Increments `plaza_apps.purchase_count` & `total_revenue_fen`
 * 3. Credits the EXACT SAME paid amount (`paidFen`) into the creator's cash account (`creator_cash_accounts`)
 * 4. Writes an audit entry in `creator_cash_ledger`
 */
export async function settleAppPurchaseTx(
  tx: PlatformDatabase,
  params: {
    orderNo: string;
    buyerAccountId: string;
    projectId: string;
    creatorAccountId: string;
    appTitle: string;
    paidFen: number;
    nowIso: string;
  },
): Promise<void> {
  const paidFen = Math.max(0, Math.trunc(params.paidFen));
  const existing = await tx
    .prepare("SELECT id FROM plaza_app_purchases WHERE order_no = ? LIMIT 1")
    .bind(params.orderNo)
    .first<{ id: string }>();
  if (existing) return;

  await tx
    .prepare(
      `INSERT IGNORE INTO plaza_app_purchases
        (id, project_id, buyer_account_id, creator_account_id, order_no, amount_fen, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      params.projectId,
      params.buyerAccountId,
      params.creatorAccountId,
      params.orderNo,
      paidFen,
      params.nowIso,
    )
    .run();

  await tx
    .prepare(
      `UPDATE plaza_apps
          SET purchase_count = purchase_count + 1,
              total_revenue_fen = total_revenue_fen + ?,
              updated_at = ?
        WHERE project_id = ?`,
    )
    .bind(paidFen, params.nowIso, params.projectId)
    .run();

  // Credit 100% of paid amount to creator's cash account (20% platform fee is deducted upon withdrawal)
  await tx
    .prepare(
      `INSERT IGNORE INTO creator_cash_accounts
        (account_id, balance_fen, frozen_fen, total_earned_fen, total_withdrawn_fen, total_platform_fee_fen, updated_at)
       VALUES (?, 0, 0, 0, 0, 0, ?)`,
    )
    .bind(params.creatorAccountId, params.nowIso)
    .run();

  const cashRow = await tx
    .prepare("SELECT balance_fen AS balanceFen FROM creator_cash_accounts WHERE account_id = ? FOR UPDATE")
    .bind(params.creatorAccountId)
    .first<{ balanceFen: number }>();

  const nextBalance = (Number(cashRow?.balanceFen) || 0) + paidFen;
  await tx
    .prepare(
      `UPDATE creator_cash_accounts
          SET balance_fen = ?,
              total_earned_fen = total_earned_fen + ?,
              updated_at = ?
        WHERE account_id = ?`,
    )
    .bind(nextBalance, paidFen, params.nowIso, params.creatorAccountId)
    .run();

  await tx
    .prepare(
      `INSERT INTO creator_cash_ledger
        (id, account_id, kind, delta_fen, balance_after_fen, ref_type, ref_id, remark, created_at)
       VALUES (?, ?, 'app_sale', ?, ?, 'order', ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      params.creatorAccountId,
      paidFen,
      nextBalance,
      params.orderNo,
      `应用售卖入账：${params.appTitle}（${formatYuan(paidFen)}）`,
      params.nowIso,
    )
    .run();
}

export async function getCreatorWalletOverview(
  db: PlatformDatabase,
  accountId: string,
): Promise<{
  account: CreatorCashAccount;
  rules: { minWithdrawFen: number; platformFeeRate: number };
  ledger: CreatorCashLedgerItem[];
  withdrawals: CreatorWithdrawalItem[];
  listedApps: PlazaAppItem[];
}> {
  const empty: CreatorCashAccount = {
    balanceFen: 0,
    frozenFen: 0,
    totalEarnedFen: 0,
    totalWithdrawnFen: 0,
    totalPlatformFeeFen: 0,
    updatedAt: null,
  };
  try {
    const [accRow, ledgerRes, wdRes, appsRes] = await Promise.all([
      db
        .prepare(
          `SELECT balance_fen AS balanceFen, frozen_fen AS frozenFen, total_earned_fen AS totalEarnedFen,
                  total_withdrawn_fen AS totalWithdrawnFen, total_platform_fee_fen AS totalPlatformFeeFen,
                  updated_at AS updatedAt
             FROM creator_cash_accounts
            WHERE account_id = ?
            LIMIT 1`,
        )
        .bind(accountId)
        .first<CreatorCashAccount>(),
      db
        .prepare(
          `SELECT id, kind, delta_fen AS deltaFen, balance_after_fen AS balanceAfterFen,
                  ref_type AS refType, ref_id AS refId, remark, created_at AS createdAt
             FROM creator_cash_ledger
            WHERE account_id = ?
            ORDER BY created_at DESC
            LIMIT 50`,
        )
        .bind(accountId)
        .all<CreatorCashLedgerItem>(),
      db
        .prepare(
          `SELECT id, withdrawal_no AS withdrawalNo, gross_amount_fen AS grossAmountFen,
                  platform_fee_fen AS platformFeeFen, net_payout_fen AS netPayoutFen,
                  payout_method AS payoutMethod, payout_account AS payoutAccount,
                  payout_name AS payoutName, payout_extra AS payoutExtra,
                  status, admin_remark AS adminRemark, processed_by AS processedBy,
                  processed_at AS processedAt, created_at AS createdAt
             FROM creator_withdrawals
            WHERE account_id = ?
            ORDER BY created_at DESC
            LIMIT 50`,
        )
        .bind(accountId)
        .all<CreatorWithdrawalItem>(),
      db
        .prepare(
          `SELECT pa.project_id AS projectId, pa.account_id AS accountId,
                  pa.title, pa.summary, pa.category, pa.app_kind AS appKind,
                  pa.price_fen AS priceFen, pa.status, pa.featured,
                  pa.purchase_count AS purchaseCount, pa.total_revenue_fen AS totalRevenueFen,
                  pa.view_count AS viewCount, pa.created_at AS createdAt, pa.updated_at AS updatedAt
             FROM plaza_apps pa
            WHERE pa.account_id = ?
            ORDER BY pa.updated_at DESC
            LIMIT 50`,
        )
        .bind(accountId)
        .all<any>(),
    ]);

    return {
      account: accRow
        ? {
            balanceFen: Number(accRow.balanceFen) || 0,
            frozenFen: Number(accRow.frozenFen) || 0,
            totalEarnedFen: Number(accRow.totalEarnedFen) || 0,
            totalWithdrawnFen: Number(accRow.totalWithdrawnFen) || 0,
            totalPlatformFeeFen: Number(accRow.totalPlatformFeeFen) || 0,
            updatedAt: accRow.updatedAt ?? null,
          }
        : empty,
      rules: {
        minWithdrawFen: MIN_WITHDRAW_FEN,
        platformFeeRate: WITHDRAW_PLATFORM_FEE_RATE,
      },
      ledger: ledgerRes.results.map((r) => ({
        ...r,
        deltaFen: Number(r.deltaFen) || 0,
        balanceAfterFen: Number(r.balanceAfterFen) || 0,
      })),
      withdrawals: wdRes.results.map((r) => ({
        ...r,
        grossAmountFen: Number(r.grossAmountFen) || 0,
        platformFeeFen: Number(r.platformFeeFen) || 0,
        netPayoutFen: Number(r.netPayoutFen) || 0,
      })),
      listedApps: appsRes.results.map((r) => ({
        projectId: r.projectId,
        accountId: r.accountId,
        creatorName: "我",
        title: r.title,
        summary: r.summary || "",
        category: r.category || "效率工具",
        appKind: normalizeAppKind(r.appKind),
        priceFen: Number(r.priceFen) || 0,
        status: r.status as PlazaAppStatus,
        featured: Boolean(r.featured),
        purchaseCount: Number(r.purchaseCount) || 0,
        totalRevenueFen: Number(r.totalRevenueFen) || 0,
        viewCount: Number(r.viewCount) || 0,
        publishedUrl: withBasePath(`/p/${encodeURIComponent(r.projectId)}/`),
        purchased: true,
        isCreator: true,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      })),
    };
  } catch (err) {
    if (isPlazaSchemaMissing(err)) {
      return {
        account: empty,
        rules: { minWithdrawFen: MIN_WITHDRAW_FEN, platformFeeRate: WITHDRAW_PLATFORM_FEE_RATE },
        ledger: [],
        withdrawals: [],
        listedApps: [],
      };
    }
    throw err;
  }
}

export async function createWithdrawalRequest(
  db: PlatformDatabase,
  params: {
    accountId: string;
    amountFen: number;
    payoutMethod: PayoutMethod;
    payoutAccount: string;
    payoutName: string;
    payoutExtra?: string;
  },
): Promise<CreatorWithdrawalItem> {
  const grossAmountFen = Math.trunc(Number(params.amountFen) || 0);
  if (grossAmountFen < MIN_WITHDRAW_FEN) {
    throw new ApiError(400, `累计可提现金额满 ${formatYuan(MIN_WITHDRAW_FEN)} 才可申请提现。`);
  }
  const payoutMethod: PayoutMethod =
    params.payoutMethod === "wechat" ? "wechat" : params.payoutMethod === "bank" ? "bank" : "alipay";
  const payoutAccount = params.payoutAccount.trim().slice(0, 191);
  const payoutName = params.payoutName.trim().slice(0, 120);
  const payoutExtra = params.payoutExtra?.trim().slice(0, 255) || null;
  if (!payoutAccount) throw new ApiError(400, "请填写收款账号（支付宝/微信号/银行卡号）。");
  if (!payoutName) throw new ApiError(400, "请填写收款人真实姓名，以便人工核对转账。");

  const { platformFeeFen, netPayoutFen } = calculateWithdrawalAmounts(grossAmountFen);
  const id = crypto.randomUUID();
  const withdrawalNo = generateWithdrawalNo();
  const nowIso = new Date().toISOString();

  await db.transaction(async (tx) => {
    const acc = await tx
      .prepare("SELECT balance_fen AS balanceFen, frozen_fen AS frozenFen FROM creator_cash_accounts WHERE account_id = ? FOR UPDATE")
      .bind(params.accountId)
      .first<{ balanceFen: number; frozenFen: number }>();

    const curBalance = Number(acc?.balanceFen) || 0;
    if (curBalance < grossAmountFen) {
      throw new ApiError(400, `当前可提现余额为 ${formatYuan(curBalance)}，不足以提现 ${formatYuan(grossAmountFen)}。`);
    }

    const nextBalance = curBalance - grossAmountFen;
    const nextFrozen = (Number(acc?.frozenFen) || 0) + grossAmountFen;

    await tx
      .prepare("UPDATE creator_cash_accounts SET balance_fen = ?, frozen_fen = ?, updated_at = ? WHERE account_id = ?")
      .bind(nextBalance, nextFrozen, nowIso, params.accountId)
      .run();

    await tx
      .prepare(
        `INSERT INTO creator_withdrawals
          (id, withdrawal_no, account_id, gross_amount_fen, platform_fee_fen, net_payout_fen,
           payout_method, payout_account, payout_name, payout_extra, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .bind(
        id,
        withdrawalNo,
        params.accountId,
        grossAmountFen,
        platformFeeFen,
        netPayoutFen,
        payoutMethod,
        payoutAccount,
        payoutName,
        payoutExtra,
        nowIso,
        nowIso,
      )
      .run();

    await tx
      .prepare(
        `INSERT INTO creator_cash_ledger
          (id, account_id, kind, delta_fen, balance_after_fen, ref_type, ref_id, remark, created_at)
         VALUES (?, ?, 'withdraw_freeze', ?, ?, 'withdrawal', ?, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        params.accountId,
        -grossAmountFen,
        nextBalance,
        withdrawalNo,
        `申请提现冻结 ${formatYuan(grossAmountFen)}（20%平台费 ${formatYuan(platformFeeFen)}，预计实到 ${formatYuan(netPayoutFen)}）`,
        nowIso,
      )
      .run();
  });

  return {
    id,
    withdrawalNo,
    grossAmountFen,
    platformFeeFen,
    netPayoutFen,
    payoutMethod,
    payoutAccount,
    payoutName,
    payoutExtra,
    status: "pending",
    adminRemark: null,
    processedBy: null,
    processedAt: null,
    createdAt: nowIso,
  };
}
