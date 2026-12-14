import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { PlatformDatabase } from "@/db";
import { ensureEcosystemSchema, upsertExternalAccountLink } from "./ecosystem-sso";
import { ApiError } from "./http";

const DEFAULT_INTERNAL_ORIGIN = "http://172.17.0.1:6104";
const DEFAULT_PUBLIC_BASE = "https://www.prism-ai.cn/fastapi";
const DEFAULT_QUOTA_PER_UNIT = 500_000;
const DEFAULT_TRIAL_UNITS = 1;

export interface TrialApiTokenView {
  claimed: boolean;
  apiBaseUrl: string;
  consoleUrl: string;
  trialQuotaUnits: number;
  configured: boolean;
  token?: {
    id: string;
    name: string;
    tokenPrefix: string;
    tokenValue: string | null;
    quotaUnits: number;
    rawQuota: number;
    status: string;
    createdAt: string;
    liveRemainQuota?: number | null;
    liveUsedQuota?: number | null;
  };
}

function getFastApiConfig() {
  const internalOrigin = (process.env.LC_FASTAPI_INTERNAL_ORIGIN?.trim() || DEFAULT_INTERNAL_ORIGIN).replace(/\/+$/, "");
  const publicBase = (process.env.LC_FASTAPI_PUBLIC_URL?.trim() || DEFAULT_PUBLIC_BASE).replace(/\/+$/, "");
  const adminToken = process.env.LC_FASTAPI_ADMIN_TOKEN?.trim() || "";
  const adminUserId = process.env.LC_FASTAPI_ADMIN_USER_ID?.trim() || "1";
  const quotaPerUnit = Number(process.env.LC_FASTAPI_QUOTA_PER_UNIT) || DEFAULT_QUOTA_PER_UNIT;
  const trialUnits = Number(process.env.LC_FASTAPI_TRIAL_UNITS) || DEFAULT_TRIAL_UNITS;
  const rawTrialQuota = Math.round(trialUnits * quotaPerUnit);
  return { internalOrigin, publicBase, adminToken, adminUserId, quotaPerUnit, trialUnits, rawTrialQuota };
}

function cipherKey(): Buffer {
  const secret = process.env.DSH_PROJECT_SECRET?.trim() || "lc-dev-fastapi-token-key";
  return createHash("sha256").update(`lc/fastapi-trial-token/v1/${secret}`).digest();
}

function encryptTokenValue(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", cipherKey(), iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString("base64url")}.${tag.toString("base64url")}.${ct.toString("base64url")}`;
}

function decryptTokenValue(stored: string | null): string | null {
  if (!stored) return null;
  const parts = stored.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return null;
  try {
    const iv = Buffer.from(parts[1], "base64url");
    const tag = Buffer.from(parts[2], "base64url");
    const ct = Buffer.from(parts[3], "base64url");
    const decipher = createDecipheriv("aes-256-gcm", cipherKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

function maskTokenPrefix(token: string): string {
  if (!token) return "";
  if (token.length <= 12) return `${token.slice(0, 6)}...`;
  return `${token.slice(0, 8)}...${token.slice(-4)}`;
}

async function callNewApi<T>(
  path: string,
  options: { method?: string; body?: unknown; timeoutMs?: number } = {},
): Promise<{ success?: boolean; message?: string; data?: T }> {
  const cfg = getFastApiConfig();
  if (!cfg.adminToken) {
    throw new ApiError(503, "API 令牌发放通道尚未配置管理员访问密钥（LC_FASTAPI_ADMIN_TOKEN）。");
  }
  const url = `${cfg.internalOrigin}${path.startsWith("/") ? path : `/${path}`}`;
  const res = await fetch(url, {
    method: options.method || "GET",
    headers: {
      Authorization: `Bearer ${cfg.adminToken}`,
      "New-Api-User": cfg.adminUserId,
      "Content-Type": "application/json",
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(options.timeoutMs ?? 12_000),
  });
  const text = await res.text();
  let parsed: { success?: boolean; message?: string; data?: T } = {};
  try {
    parsed = JSON.parse(text) as { success?: boolean; message?: string; data?: T };
  } catch {
    throw new ApiError(502, `API 令牌网关返回异常响应（HTTP ${res.status}）。`);
  }
  if (!res.ok || parsed.success === false) {
    throw new ApiError(502, parsed.message || `API 令牌网关请求失败（HTTP ${res.status}）。`);
  }
  return parsed;
}

export async function getTrialApiTokenStatus(
  db: PlatformDatabase,
  accountId: string,
): Promise<TrialApiTokenView> {
  await ensureEcosystemSchema(db);
  const cfg = getFastApiConfig();
  const row = await db
    .prepare(
      `SELECT id, external_token_id AS externalTokenId, token_name AS tokenName,
              token_prefix AS tokenPrefix, encrypted_token AS encryptedToken,
              quota_units AS quotaUnits, raw_quota AS rawQuota, status, created_at AS createdAt
         FROM api_trial_tokens
        WHERE account_id = ? AND provider = 'fastapi'
        LIMIT 1`,
    )
    .bind(accountId)
    .first<{
      id: string;
      externalTokenId: string | null;
      tokenName: string;
      tokenPrefix: string;
      encryptedToken: string | null;
      quotaUnits: number | string;
      rawQuota: number | string;
      status: string;
      createdAt: string;
    }>();

  if (!row) {
    return {
      claimed: false,
      apiBaseUrl: `${cfg.publicBase}/v1`,
      consoleUrl: `${cfg.publicBase}/`,
      trialQuotaUnits: cfg.trialUnits,
      configured: Boolean(cfg.adminToken),
    };
  }

  let liveRemainQuota: number | null = null;
  let liveUsedQuota: number | null = null;
  if (cfg.adminToken && row.externalTokenId) {
    try {
      const resp = await callNewApi<{ remain_quota?: number; used_quota?: number }>(
        `/api/token/${encodeURIComponent(row.externalTokenId)}`,
        { timeoutMs: 4000 },
      );
      if (resp.data && typeof resp.data.remain_quota === "number") {
        liveRemainQuota = resp.data.remain_quota;
      }
      if (resp.data && typeof resp.data.used_quota === "number") {
        liveUsedQuota = resp.data.used_quota;
      }
    } catch {
      // Ignore live balance probe failures
    }
  }

  return {
    claimed: true,
    apiBaseUrl: `${cfg.publicBase}/v1`,
    consoleUrl: `${cfg.publicBase}/`,
    trialQuotaUnits: cfg.trialUnits,
    configured: Boolean(cfg.adminToken),
    token: {
      id: row.id,
      name: row.tokenName,
      tokenPrefix: row.tokenPrefix,
      tokenValue: decryptTokenValue(row.encryptedToken),
      quotaUnits: Number(row.quotaUnits) || cfg.trialUnits,
      rawQuota: Number(row.rawQuota) || cfg.rawTrialQuota,
      status: row.status,
      createdAt: row.createdAt,
      liveRemainQuota,
      liveUsedQuota,
    },
  };
}

/**
 * Claims a one-time 1-unit trial API key from the co-located New-API instance (/fastapi/).
 * Strictly limited to once per Lengchuang account.
 */
export async function claimTrialApiToken(
  db: PlatformDatabase,
  params: { accountId: string; email: string; displayName: string },
): Promise<TrialApiTokenView> {
  await ensureEcosystemSchema(db);
  const existing = await getTrialApiTokenStatus(db, params.accountId);
  if (existing.claimed) {
    return existing;
  }

  const cfg = getFastApiConfig();
  if (!cfg.adminToken) {
    throw new ApiError(
      503,
      "管理员尚未在服务端配置 LC_FASTAPI_ADMIN_TOKEN，暂时无法自动签发试用令牌，请先前往 /fastapi/ 控制台手动创建。",
    );
  }

  const safeLabel = params.email.split("@")[0].replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 18) || "user";
  const tokenName = `lc-trial-${safeLabel}-${params.accountId.slice(0, 6)}`;

  // Create a scoped token with fixed 1-unit trial quota under New-API
  await callNewApi("/api/token/", {
    method: "POST",
    body: {
      name: tokenName,
      remain_quota: cfg.rawTrialQuota,
      expired_time: -1,
      unlimited_quota: false,
      model_limits_enabled: false,
      model_limits: "",
      allow_ips: "",
      group: "default",
    },
  });

  // Search the newly created token to retrieve its ID and key
  interface NewApiTokenRow {
    id: number;
    name: string;
    key: string;
    remain_quota?: number;
    used_quota?: number;
  }
  const searchResp = await callNewApi<NewApiTokenRow[] | { items?: NewApiTokenRow[] }>(
    `/api/token/search?keyword=${encodeURIComponent(tokenName)}`,
  );
  const rows: NewApiTokenRow[] = Array.isArray(searchResp.data)
    ? searchResp.data
    : Array.isArray(searchResp.data?.items)
      ? searchResp.data.items
      : [];
  const created = rows.find((item) => item.name === tokenName) ?? rows[0];
  if (!created?.key) {
    throw new ApiError(502, "试用令牌已提交创建，但未能回读密钥，请稍后刷新查看。");
  }

  const fullKey = created.key.startsWith("sk-") ? created.key : `sk-${created.key}`;
  const nowIso = new Date().toISOString();
  const recordId = crypto.randomUUID();

  await db
    .prepare(
      `INSERT INTO api_trial_tokens
        (id, account_id, provider, external_user_id, external_token_id, token_name, token_prefix,
         encrypted_token, quota_units, raw_quota, status, created_at, updated_at)
       VALUES (?, ?, 'fastapi', ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
    )
    .bind(
      recordId,
      params.accountId,
      cfg.adminUserId,
      String(created.id),
      tokenName,
      maskTokenPrefix(fullKey),
      encryptTokenValue(fullKey),
      cfg.trialUnits,
      cfg.rawTrialQuota,
      nowIso,
      nowIso,
    )
    .run();

  await upsertExternalAccountLink(db, {
    accountId: params.accountId,
    provider: "fastapi",
    externalUserId: String(created.id),
    externalUsername: tokenName,
    metadata: { trialQuotaUnits: cfg.trialUnits, rawQuota: cfg.rawTrialQuota },
  });

  return getTrialApiTokenStatus(db, params.accountId);
}
