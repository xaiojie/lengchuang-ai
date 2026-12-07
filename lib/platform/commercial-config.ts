import type { PlatformDatabase } from "@/db";
import {
  defaultEffort,
  defaultSelection,
  effortOptions,
  isLaunchProvider,
  isValidProviderId,
  launchGroups,
  type ModelSelection,
  type Provider,
  type ReasoningEffort,
} from "@/lib/models";
import { platformKey } from "./model-key";
import { multiplyRates, OFFICIAL_PRICING_CNY, readBillingMultiplier, readRateCard, type RateCard } from "./usage-cost";

export type MembershipTier = "free" | "vip" | "pro";

export interface DynamicProviderConfig {
  id: string;
  name: string;
  protocol: "openai_chat" | "anthropic_messages";
  baseUrl: string;
  encryptedApiKey: string | null;
  isDomestic: boolean;
  enabled: boolean;
  sortOrder: number;
}

export interface DynamicModelConfig {
  id: string;
  providerId: string;
  modelId: string;
  displayName: string;
  icon: string | null;
  description: string | null;
  contextLength: number;
  effortOptions: ReasoningEffort[];
  defaultEffort: ReasoningEffort;
  officialInputCny: string;
  officialCacheReadCny: string;
  officialOutputCny: string;
  billingMultiplier: string | null;
  minTier: MembershipTier;
  isDefault: boolean;
  enabled: boolean;
  sortOrder: number;
}

export interface DynamicPricingPlan {
  id: string;
  kind: "subscription" | "credit_pack";
  tier: MembershipTier | null;
  name: string;
  description: string | null;
  badge: string | null;
  priceFen: number;
  originalPriceFen: number | null;
  durationDays: number;
  grantCredits: number;
  discountMultiplier: string;
  maxProjects: number;
  maxSandboxes: number;
  features: string[];
  isFeatured: boolean;
  enabled: boolean;
  sortOrder: number;
}

export interface CommercialSettings {
  creditsPerYuan: number;
  globalBillingMultiplier: string;
  trialFreeMode: boolean;
  registerBonusCredits: number;
  minCreditsToStart: number;
  imageStudioEnabled: boolean;
  videoStudioEnabled: boolean;
  // Registration anti-abuse & email verification policy
  authRequireEmailVerify: boolean;
  authRequireCaptcha: boolean;
  authBlockDisposableEmail: boolean;
  authOnlyMainstreamEmail: boolean;
  authEmailDomainWhitelist: string;
  authEmailDomainBlacklist: string;
  authIpDailyRegisterLimit: number;
  authIpBonusLimit: number;
  // Mail delivery configuration (SMTP or Resend)
  mailProvider: "smtp" | "resend";
  mailFromName: string;
  mailFromEmail: string;
  mailSmtpHost: string;
  mailSmtpPort: number;
  mailSmtpSecure: boolean;
  mailSmtpUser: string;
  mailSmtpPassEncrypted: string;
  mailResendApiKeyEncrypted: string;
}

export interface CommercialConfigSnapshot {
  source: "db" | "fallback";
  loadedAt: number;
  providers: DynamicProviderConfig[];
  models: DynamicModelConfig[];
  plans: DynamicPricingPlan[];
  settings: CommercialSettings;
}

const CACHE_TTL_MS = 30_000;
const textBytes = new TextEncoder();

const DEFAULT_BASE_URLS: Record<string, string> = {
  deepseek: "https://api.deepseek.com/v1/chat/completions",
  moonshotai: "https://api.moonshot.cn/v1/chat/completions",
};

const VALID_EFFORTS = new Set<ReasoningEffort>(["none", "low", "medium", "high", "xhigh", "max"]);

const TIER_RANK: Record<MembershipTier, number> = {
  free: 0,
  vip: 1,
  pro: 2,
};

export function normalizeTier(value: unknown): MembershipTier {
  if (value === "vip" || value === "pro") return value;
  return "free";
}

export function tierSatisfies(current: MembershipTier, required: MembershipTier): boolean {
  return TIER_RANK[current] >= TIER_RANK[required];
}

export function tierLabel(tier: MembershipTier): string {
  if (tier === "pro") return "专业版";
  if (tier === "vip") return "个人版";
  return "免费版";
}

function parseBool(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["1", "true", "yes", "on"].includes(normalized)) return true;
    if (["0", "false", "no", "off"].includes(normalized)) return false;
  }
  return fallback;
}

function parsePositiveInt(value: unknown, fallback: number, allowZero = false): number {
  const num = typeof value === "number" ? value : Number(String(value ?? "").trim());
  if (!Number.isFinite(num) || !Number.isInteger(num)) return fallback;
  if (allowZero ? num < 0 : num <= 0) return fallback;
  return num;
}

function trimDecimal(value: unknown, fallback: string): string {
  if (value == null) return fallback;
  const text = String(value).trim();
  if (!/^(0|[1-9]\d{0,8})(\.\d{1,6})?$/.test(text)) return fallback;
  const [whole, fraction] = text.split(".");
  const digits = fraction?.replace(/0+$/, "");
  return digits ? `${whole}.${digits}` : whole;
}

function parseEffortList(raw: unknown, provider: string, modelId: string): ReasoningEffort[] {
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const list = parsed.filter((item): item is ReasoningEffort => typeof item === "string" && VALID_EFFORTS.has(item as ReasoningEffort));
        if (list.length) return list;
      }
    } catch {
      // fall back
    }
  }
  if (isLaunchProvider(provider)) {
    const opts = effortOptions(provider, modelId);
    if (opts.length) return [...opts];
  }
  return ["none", "low", "high"];
}

function parseFeaturesList(raw: unknown): string[] {
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item).trim()).filter(Boolean);
      }
    } catch {
      // fall back
    }
  }
  return [];
}

function encodeBase64(value: Uint8Array): string {
  return Buffer.from(value).toString("base64");
}

function decodeBase64(value: string): Uint8Array<ArrayBuffer> {
  const buf = Buffer.from(value, "base64");
  const arr = new Uint8Array(new ArrayBuffer(buf.length));
  arr.set(buf);
  return arr;
}

async function providerCryptoKey(): Promise<CryptoKey | null> {
  const secret = process.env.DSH_PROJECT_SECRET;
  if (!secret || secret.length < 32) return null;
  const raw = await crypto.subtle.digest(
    "SHA-256",
    textBytes.encode("lc/platform-providers/v1/" + secret),
  );
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptProviderApiKey(providerId: string, plainKey: string): Promise<string> {
  const key = await providerCryptoKey();
  if (!key) throw new Error("DSH_PROJECT_SECRET 未配置或长度不足 32 位，无法加密供应商密钥。");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: textBytes.encode(`platform-provider:${providerId}`) },
    key,
    textBytes.encode(plainKey.trim()),
  );
  return `v2.${encodeBase64(iv)}.${encodeBase64(new Uint8Array(ciphertext))}`;
}

export async function decryptProviderApiKey(providerId: string, stored: string | null | undefined): Promise<string | null> {
  if (!stored || !stored.trim()) return null;
  const trimmed = stored.trim();
  if (!trimmed.startsWith("v2.")) {
    // Support plain non-versioned secret only if explicitly stored during dev migration, never preferred
    return trimmed;
  }
  const parts = trimmed.slice(3).split(".");
  if (parts.length !== 2) return null;
  const key = await providerCryptoKey();
  if (!key) return null;
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: decodeBase64(parts[0]), additionalData: textBytes.encode(`platform-provider:${providerId}`) },
      key,
      decodeBase64(parts[1]),
    );
    return new TextDecoder().decode(plain).trim() || null;
  } catch {
    return null;
  }
}

export function maskApiKey(plainKey: string | null | undefined): string | null {
  if (!plainKey) return null;
  const trimmed = plainKey.trim();
  if (trimmed.length <= 8) return "****";
  return `${trimmed.slice(0, 5)}****${trimmed.slice(-4)}`;
}

export function fallbackPricingPlans(): DynamicPricingPlan[] {
  return [
    {
      id: "plan_free",
      kind: "subscription",
      tier: "free",
      name: "免费版",
      description: "先做出第一个完整应用，发给朋友或客户试用。",
      badge: null,
      priceFen: 0,
      originalPriceFen: null,
      durationDays: 0,
      grantCredits: 300,
      discountMultiplier: "1",
      maxProjects: 3,
      maxSandboxes: 1,
      features: ["注册即赠 300 体验积分", "最多 3 个可编辑项目", "同时运行 1 个云端沙箱", "1 个公开在线作品与完整源码导出"],
      isFeatured: false,
      enabled: true,
      sortOrder: 10,
    },
    {
      id: "plan_vip_monthly",
      kind: "subscription",
      tier: "vip",
      name: "个人版",
      description: "适合持续打磨多个项目，长期托管线上作品。",
      badge: "最受欢迎",
      priceFen: 2900,
      originalPriceFen: 3900,
      durationDays: 30,
      grantCredits: 3500,
      discountMultiplier: "0.9",
      maxProjects: 15,
      maxSandboxes: 2,
      features: ["开通立赠 3,500 积分（约 ¥35 额度）", "调用全系模型享 9 折会员优惠", "最多 15 个可编辑项目", "支持 5 个长期在线公开作品"],
      isFeatured: true,
      enabled: true,
      sortOrder: 20,
    },
    {
      id: "plan_pro_monthly",
      kind: "subscription",
      tier: "pro",
      name: "专业版",
      description: "多项目并行开发，更充裕的云端生成时长与托管配额。",
      badge: "高阶推荐",
      priceFen: 9900,
      originalPriceFen: 12900,
      durationDays: 30,
      grantCredits: 12500,
      discountMultiplier: "0.8",
      maxProjects: 50,
      maxSandboxes: 4,
      features: ["开通立赠 12,500 积分（约 ¥125 额度）", "调用全系模型享 8 折尊享优惠", "最多 50 个项目与 4 个并发沙箱", "支持 20 个长期在线公开作品与优先队列"],
      isFeatured: false,
      enabled: true,
      sortOrder: 30,
    },
    {
      id: "pack_credits_10",
      kind: "credit_pack",
      tier: null,
      name: "1,000 积分体验包",
      description: "轻量按需加购，积分永久有效不过期。",
      badge: null,
      priceFen: 1000,
      originalPriceFen: null,
      durationDays: 0,
      grantCredits: 1000,
      discountMultiplier: "1",
      maxProjects: 0,
      maxSandboxes: 0,
      features: ["立得 1,000 平台通用积分", "积分永久有效，支持全系国产模型"],
      isFeatured: false,
      enabled: true,
      sortOrder: 110,
    },
    {
      id: "pack_credits_30",
      kind: "credit_pack",
      tier: null,
      name: "3,200 积分加油包",
      description: "多赠 200 积分，适合高频迭代与改版。",
      badge: "多赠 200",
      priceFen: 3000,
      originalPriceFen: 3200,
      durationDays: 0,
      grantCredits: 3200,
      discountMultiplier: "1",
      maxProjects: 0,
      maxSandboxes: 0,
      features: ["实得 3,200 积分（含 200 赠分）", "积分永久有效，可与会员折扣叠加"],
      isFeatured: true,
      enabled: true,
      sortOrder: 120,
    },
    {
      id: "pack_credits_100",
      kind: "credit_pack",
      tier: null,
      name: "11,500 积分畅享包",
      description: "多赠 1,500 积分，团队与重度创作首选。",
      badge: "立省 15%",
      priceFen: 10000,
      originalPriceFen: 11500,
      durationDays: 0,
      grantCredits: 11500,
      discountMultiplier: "1",
      maxProjects: 0,
      maxSandboxes: 0,
      features: ["实得 11,500 积分（含 1,500 赠分）", "积分永久有效，可与会员折扣叠加"],
      isFeatured: false,
      enabled: true,
      sortOrder: 130,
    },
  ];
}

export function buildFallbackConfig(): CommercialConfigSnapshot {
  const providers: DynamicProviderConfig[] = launchGroups.map((group, idx) => ({
    id: group.provider,
    name: group.name,
    protocol: "openai_chat",
    baseUrl: DEFAULT_BASE_URLS[group.provider] ?? "",
    encryptedApiKey: null,
    isDomestic: true,
    enabled: true,
    sortOrder: (idx + 1) * 10,
  }));

  const models: DynamicModelConfig[] = [];
  let sort = 10;
  for (const group of launchGroups) {
    for (const item of group.models) {
      const key = `${group.provider}/${item.id}`;
      const official = OFFICIAL_PRICING_CNY[key] ?? { input: "2", cacheRead: "0.04", output: "8" };
      models.push({
        id: key,
        providerId: group.provider,
        modelId: item.id,
        displayName: item.name,
        icon: null,
        description: null,
        contextLength: group.provider === "moonshotai" ? 256000 : 128000,
        effortOptions: [...effortOptions(group.provider, item.id)],
        defaultEffort: defaultEffort(group.provider, item.id),
        officialInputCny: official.input,
        officialCacheReadCny: official.cacheRead,
        officialOutputCny: official.output,
        billingMultiplier: null,
        minTier: "free",
        isDefault: group.provider === defaultSelection.provider && item.id === defaultSelection.model,
        enabled: true,
        sortOrder: sort,
      });
      sort += 10;
    }
  }

  return {
    source: "fallback",
    loadedAt: Date.now(),
    providers,
    models,
    plans: fallbackPricingPlans(),
    settings: {
      creditsPerYuan: parsePositiveInt(process.env.LC_CREDITS_PER_YUAN, 100),
      globalBillingMultiplier: trimDecimal(process.env.LC_BILLING_MULTIPLIER, "1"),
      trialFreeMode: parseBool(process.env.LC_TRIAL_FREE_MODE, true),
      registerBonusCredits: parsePositiveInt(process.env.LC_REGISTER_BONUS_CREDITS, 300, true),
      minCreditsToStart: parsePositiveInt(process.env.LC_MIN_CREDITS_TO_START, 5, true),
      imageStudioEnabled: parseBool(process.env.LC_IMAGE_STUDIO_ENABLED, true),
      videoStudioEnabled: parseBool(process.env.LC_VIDEO_STUDIO_ENABLED, true),
      authRequireEmailVerify: parseBool(process.env.LC_AUTH_REQUIRE_EMAIL_VERIFY, false),
      authRequireCaptcha: parseBool(process.env.LC_AUTH_REQUIRE_CAPTCHA, false),
      authBlockDisposableEmail: parseBool(process.env.LC_AUTH_BLOCK_DISPOSABLE_EMAIL, true),
      authOnlyMainstreamEmail: parseBool(process.env.LC_AUTH_ONLY_MAINSTREAM_EMAIL, false),
      authEmailDomainWhitelist: process.env.LC_AUTH_EMAIL_DOMAIN_WHITELIST?.trim() || "",
      authEmailDomainBlacklist: process.env.LC_AUTH_EMAIL_DOMAIN_BLACKLIST?.trim() || "",
      authIpDailyRegisterLimit: parsePositiveInt(process.env.LC_AUTH_IP_DAILY_REGISTER_LIMIT, 2, true),
      authIpBonusLimit: parsePositiveInt(process.env.LC_AUTH_IP_BONUS_LIMIT, 1, true),
      mailProvider: (process.env.LC_MAIL_PROVIDER || "smtp").toLowerCase() === "resend" ? "resend" : "smtp",
      mailFromName: process.env.LC_MAIL_FROM_NAME?.trim() || "棱创AI",
      mailFromEmail: process.env.LC_MAIL_FROM_EMAIL?.trim() || "",
      mailSmtpHost: process.env.LC_SMTP_HOST?.trim() || "",
      mailSmtpPort: parsePositiveInt(process.env.LC_SMTP_PORT, 465),
      mailSmtpSecure: parseBool(process.env.LC_SMTP_SECURE, true),
      mailSmtpUser: process.env.LC_SMTP_USER?.trim() || "",
      mailSmtpPassEncrypted: "",
      mailResendApiKeyEncrypted: "",
    },
  };
}

interface ConfigCacheBucket {
  snapshot: CommercialConfigSnapshot | null;
  expiresAt: number;
  inflight: Promise<CommercialConfigSnapshot> | null;
}

const globalCache = globalThis as typeof globalThis & { __lcCommercialConfigCache?: ConfigCacheBucket };

function cacheBucket(): ConfigCacheBucket {
  return (globalCache.__lcCommercialConfigCache ??= {
    snapshot: null,
    expiresAt: 0,
    inflight: null,
  });
}

export function invalidateCommercialConfigCache(): void {
  const bucket = cacheBucket();
  bucket.snapshot = null;
  bucket.expiresAt = 0;
}

function isMissingTableError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? String(error.code) : "";
  const message = "message" in error ? String(error.message) : "";
  return code === "ER_NO_SUCH_TABLE" || /no such table|doesn't exist/i.test(message);
}

async function fetchConfigFromDb(db: PlatformDatabase): Promise<CommercialConfigSnapshot> {
  try {
    const [providersRes, modelsRes, plansRes, settingsRes] = await Promise.all([
      db.prepare(
        `SELECT id, name, protocol, base_url AS baseUrl, encrypted_api_key AS encryptedApiKey,
                is_domestic AS isDomestic, enabled, sort_order AS sortOrder
           FROM ai_providers
          ORDER BY sort_order ASC, id ASC`,
      ).bind().all<{
        id: string;
        name: string;
        protocol: string;
        baseUrl: string;
        encryptedApiKey: string | null;
        isDomestic: number | boolean;
        enabled: number | boolean;
        sortOrder: number;
      }>(),
      db.prepare(
        `SELECT id, provider_id AS providerId, model_id AS modelId, display_name AS displayName,
                icon, description, context_length AS contextLength, effort_options_json AS effortOptionsJson,
                default_effort AS defaultEffort, official_input_cny AS officialInputCny,
                official_cache_read_cny AS officialCacheReadCny, official_output_cny AS officialOutputCny,
                billing_multiplier AS billingMultiplier, min_tier AS minTier, is_default AS isDefault,
                enabled, sort_order AS sortOrder
           FROM ai_models
          ORDER BY sort_order ASC, id ASC`,
      ).bind().all<{
        id: string;
        providerId: string;
        modelId: string;
        displayName: string;
        icon: string | null;
        description: string | null;
        contextLength: number;
        effortOptionsJson: string;
        defaultEffort: string;
        officialInputCny: string | number;
        officialCacheReadCny: string | number;
        officialOutputCny: string | number;
        billingMultiplier: string | number | null;
        minTier: string;
        isDefault: number | boolean;
        enabled: number | boolean;
        sortOrder: number;
      }>(),
      db.prepare(
        `SELECT id, kind, tier, name, description, badge, price_fen AS priceFen,
                original_price_fen AS originalPriceFen, duration_days AS durationDays,
                grant_credits AS grantCredits, discount_multiplier AS discountMultiplier,
                max_projects AS maxProjects, max_sandboxes AS maxSandboxes,
                features_json AS featuresJson, is_featured AS isFeatured, enabled,
                sort_order AS sortOrder
           FROM pricing_plans
          ORDER BY sort_order ASC, id ASC`,
      ).bind().all<{
        id: string;
        kind: string;
        tier: string | null;
        name: string;
        description: string | null;
        badge: string | null;
        priceFen: number;
        originalPriceFen: number | null;
        durationDays: number;
        grantCredits: number | string;
        discountMultiplier: string | number;
        maxProjects: number;
        maxSandboxes: number;
        featuresJson: string;
        isFeatured: number | boolean;
        enabled: number | boolean;
        sortOrder: number;
      }>(),
      db.prepare(
        "SELECT setting_key AS settingKey, setting_value AS settingValue FROM system_settings",
      ).bind().all<{ settingKey: string; settingValue: string }>(),
    ]);

    const fallback = buildFallbackConfig();
    const settingsMap = new Map<string, string>();
    for (const row of settingsRes.results) {
      settingsMap.set(row.settingKey, row.settingValue);
    }

    const providers: DynamicProviderConfig[] = providersRes.results.length
      ? providersRes.results.map((row) => ({
          id: row.id,
          name: row.name,
          protocol: row.protocol === "anthropic_messages" ? "anthropic_messages" : "openai_chat",
          baseUrl: row.baseUrl,
          encryptedApiKey: row.encryptedApiKey,
          isDomestic: parseBool(row.isDomestic, true),
          enabled: parseBool(row.enabled, true),
          sortOrder: Number(row.sortOrder) || 100,
        }))
      : fallback.providers;

    const models: DynamicModelConfig[] = modelsRes.results.length
      ? modelsRes.results.map((row) => {
          const efforts = parseEffortList(row.effortOptionsJson, row.providerId, row.modelId);
          const defEffort = VALID_EFFORTS.has(row.defaultEffort as ReasoningEffort)
            ? (row.defaultEffort as ReasoningEffort)
            : efforts[0] ?? "high";
          return {
            id: row.id,
            providerId: row.providerId,
            modelId: row.modelId,
            displayName: row.displayName,
            icon: row.icon ? String(row.icon).trim() : null,
            description: row.description,
            contextLength: Number(row.contextLength) || 128000,
            effortOptions: efforts,
            defaultEffort: defEffort,
            officialInputCny: trimDecimal(row.officialInputCny, "0"),
            officialCacheReadCny: trimDecimal(row.officialCacheReadCny, "0"),
            officialOutputCny: trimDecimal(row.officialOutputCny, "0"),
            billingMultiplier: row.billingMultiplier != null ? trimDecimal(row.billingMultiplier, "1") : null,
            minTier: normalizeTier(row.minTier),
            isDefault: parseBool(row.isDefault, false),
            enabled: parseBool(row.enabled, true),
            sortOrder: Number(row.sortOrder) || 100,
          };
        })
      : fallback.models;

    const plans: DynamicPricingPlan[] = plansRes.results.length
      ? plansRes.results.map((row) => ({
          id: row.id,
          kind: row.kind === "credit_pack" ? "credit_pack" : "subscription",
          tier: row.tier ? normalizeTier(row.tier) : null,
          name: row.name,
          description: row.description,
          badge: row.badge,
          priceFen: Number(row.priceFen) || 0,
          originalPriceFen: row.originalPriceFen != null ? Number(row.originalPriceFen) : null,
          durationDays: Number(row.durationDays) || 0,
          grantCredits: Number(row.grantCredits) || 0,
          discountMultiplier: trimDecimal(row.discountMultiplier, "1"),
          maxProjects: Number(row.maxProjects) || 0,
          maxSandboxes: Number(row.maxSandboxes) || 0,
          features: parseFeaturesList(row.featuresJson),
          isFeatured: parseBool(row.isFeatured, false),
          enabled: parseBool(row.enabled, true),
          sortOrder: Number(row.sortOrder) || 100,
        }))
      : fallback.plans;

    const settings: CommercialSettings = {
      creditsPerYuan: parsePositiveInt(settingsMap.get("credits_per_yuan"), fallback.settings.creditsPerYuan),
      globalBillingMultiplier: trimDecimal(
        settingsMap.get("global_billing_multiplier"),
        trimDecimal(process.env.LC_BILLING_MULTIPLIER, "1.5"),
      ),
      trialFreeMode: parseBool(settingsMap.get("trial_free_mode"), fallback.settings.trialFreeMode),
      registerBonusCredits: parsePositiveInt(
        settingsMap.get("register_bonus_credits"),
        fallback.settings.registerBonusCredits,
        true,
      ),
      minCreditsToStart: parsePositiveInt(
        settingsMap.get("min_credits_to_start"),
        fallback.settings.minCreditsToStart,
        true,
      ),
      imageStudioEnabled: parseBool(
        settingsMap.get("image_studio_enabled"),
        fallback.settings.imageStudioEnabled,
      ),
      videoStudioEnabled: parseBool(
        settingsMap.get("video_studio_enabled"),
        fallback.settings.videoStudioEnabled,
      ),
      authRequireEmailVerify: parseBool(
        settingsMap.get("auth_require_email_verify"),
        fallback.settings.authRequireEmailVerify,
      ),
      authRequireCaptcha: parseBool(
        settingsMap.get("auth_require_captcha"),
        fallback.settings.authRequireCaptcha,
      ),
      authBlockDisposableEmail: parseBool(
        settingsMap.get("auth_block_disposable_email"),
        fallback.settings.authBlockDisposableEmail,
      ),
      authOnlyMainstreamEmail: parseBool(
        settingsMap.get("auth_only_mainstream_email"),
        fallback.settings.authOnlyMainstreamEmail,
      ),
      authEmailDomainWhitelist: (settingsMap.get("auth_email_domain_whitelist") ?? fallback.settings.authEmailDomainWhitelist).trim(),
      authEmailDomainBlacklist: (settingsMap.get("auth_email_domain_blacklist") ?? fallback.settings.authEmailDomainBlacklist).trim(),
      authIpDailyRegisterLimit: parsePositiveInt(
        settingsMap.get("auth_ip_daily_register_limit"),
        fallback.settings.authIpDailyRegisterLimit,
        true,
      ),
      authIpBonusLimit: parsePositiveInt(
        settingsMap.get("auth_ip_bonus_limit"),
        fallback.settings.authIpBonusLimit,
        true,
      ),
      mailProvider:
        (settingsMap.get("mail_provider") || fallback.settings.mailProvider).toLowerCase() === "resend"
          ? "resend"
          : "smtp",
      mailFromName: (settingsMap.get("mail_from_name") ?? fallback.settings.mailFromName).trim() || "棱创AI",
      mailFromEmail: (settingsMap.get("mail_from_email") ?? fallback.settings.mailFromEmail).trim(),
      mailSmtpHost: (settingsMap.get("mail_smtp_host") ?? fallback.settings.mailSmtpHost).trim(),
      mailSmtpPort: parsePositiveInt(settingsMap.get("mail_smtp_port"), fallback.settings.mailSmtpPort),
      mailSmtpSecure: parseBool(settingsMap.get("mail_smtp_secure"), fallback.settings.mailSmtpSecure),
      mailSmtpUser: (settingsMap.get("mail_smtp_user") ?? fallback.settings.mailSmtpUser).trim(),
      mailSmtpPassEncrypted: (settingsMap.get("mail_smtp_pass_encrypted") ?? "").trim(),
      mailResendApiKeyEncrypted: (settingsMap.get("mail_resend_api_key_encrypted") ?? "").trim(),
    };

    return {
      source: "db",
      loadedAt: Date.now(),
      providers,
      models,
      plans,
      settings,
    };
  } catch (error) {
    if (isMissingTableError(error)) {
      return buildFallbackConfig();
    }
    console.warn("Failed to load commercial config from DB; falling back to env defaults.", error instanceof Error ? error.message : "");
    return buildFallbackConfig();
  }
}

export async function getCommercialConfig(db: PlatformDatabase, forceRefresh = false): Promise<CommercialConfigSnapshot> {
  const bucket = cacheBucket();
  const now = Date.now();
  if (!forceRefresh && bucket.snapshot && now < bucket.expiresAt) {
    return bucket.snapshot;
  }
  if (!forceRefresh && bucket.inflight) {
    return bucket.inflight;
  }
  const loader = fetchConfigFromDb(db).then((snapshot) => {
    bucket.snapshot = snapshot;
    bucket.expiresAt = Date.now() + CACHE_TTL_MS;
    bucket.inflight = null;
    return snapshot;
  }).catch((err) => {
    bucket.inflight = null;
    throw err;
  });
  bucket.inflight = loader;
  return loader;
}

export function envPlatformKeyFor(providerId: string): string | undefined {
  if (isLaunchProvider(providerId)) {
    return platformKey(providerId);
  }
  const envKey = `${String(providerId).toUpperCase().replace(/[^A-Z0-9]/g, "_")}_API_KEY`;
  return process.env[envKey]?.trim() || undefined;
}

export async function resolveProviderRuntime(
  db: PlatformDatabase,
  providerId: string,
): Promise<{
  id: string;
  name: string;
  protocol: "openai_chat" | "anthropic_messages";
  baseUrl: string;
  apiKey: string | null;
  enabled: boolean;
} | null> {
  const config = await getCommercialConfig(db);
  const provider = config.providers.find((item) => item.id === providerId);
  if (!provider) {
    const envKey = envPlatformKeyFor(providerId);
    const defaultUrl = DEFAULT_BASE_URLS[providerId];
    if (!defaultUrl) return null;
    return {
      id: providerId,
      name: providerId,
      protocol: "openai_chat",
      baseUrl: defaultUrl,
      apiKey: envKey ?? null,
      enabled: true,
    };
  }
  const dbKey = await decryptProviderApiKey(provider.id, provider.encryptedApiKey);
  const apiKey = dbKey || envPlatformKeyFor(provider.id) || null;
  return {
    id: provider.id,
    name: provider.name,
    protocol: provider.protocol,
    baseUrl: provider.baseUrl || DEFAULT_BASE_URLS[provider.id] || "",
    apiKey,
    enabled: provider.enabled,
  };
}

export function memberDiscountForTier(config: CommercialConfigSnapshot, tier: MembershipTier): string {
  const plan = config.plans.find((item) => item.kind === "subscription" && item.tier === tier && item.enabled);
  if (plan) return trimDecimal(plan.discountMultiplier, "1");
  if (tier === "pro") return "0.8";
  if (tier === "vip") return "0.9";
  return "1";
}

export async function resolveDynamicRateCard(
  db: PlatformDatabase,
  providerId: string,
  modelId: string,
  membershipTier: MembershipTier = "free",
): Promise<{
  card: RateCard | null;
  modelMultiplier: string;
  memberDiscount: string;
  effectiveMultiplier: string;
  creditsPerYuan: number;
  trialFreeMode: boolean;
}> {
  const config = await getCommercialConfig(db);
  const model = config.source === "db"
    ? config.models.find((item) => item.providerId === providerId && item.modelId === modelId)
    : undefined;
  const memberDiscount = memberDiscountForTier(config, membershipTier);

  if (model) {
    const modelMultiplier = model.billingMultiplier && model.billingMultiplier !== "0"
      ? model.billingMultiplier
      : config.settings.globalBillingMultiplier;
    const effectiveMultiplier = multiplyRates(modelMultiplier, memberDiscount);
    const providerCfg = config.providers.find((item) => item.id === providerId);
    const cacheWriteCny =
      providerCfg?.protocol === "anthropic_messages"
        ? multiplyRates(model.officialInputCny, "1.25")
        : model.officialInputCny;
    const card: RateCard = {
      currency: "CNY",
      perTokens: 1000000,
      protocol: "chat",
      input: model.officialInputCny,
      output: model.officialOutputCny,
      cacheRead: model.officialCacheReadCny,
      cacheWrite: cacheWriteCny,
      multiplier: effectiveMultiplier,
    };
    return {
      card,
      modelMultiplier,
      memberDiscount,
      effectiveMultiplier,
      creditsPerYuan: config.settings.creditsPerYuan,
      trialFreeMode: config.settings.trialFreeMode,
    };
  }

  // Fallback to env/static pricing table
  const fallbackMultiplier = readBillingMultiplier(providerId, modelId);
  const effectiveMultiplier = multiplyRates(fallbackMultiplier, memberDiscount);
  const fallbackCard = readRateCard(providerId, modelId, process.env.LC_MODEL_PRICING_CNY, effectiveMultiplier);
  return {
    card: fallbackCard,
    modelMultiplier: fallbackMultiplier,
    memberDiscount,
    effectiveMultiplier,
    creditsPerYuan: config.settings.creditsPerYuan,
    trialFreeMode: config.settings.trialFreeMode,
  };
}

export async function getDynamicModelCatalog(db: PlatformDatabase) {
  const config = await getCommercialConfig(db);
  const enabledProviders = config.providers.filter((item) => item.enabled);
  const groups = [];

  for (const provider of enabledProviders) {
    const providerModels = config.models
      .filter((item) => item.providerId === provider.id && item.enabled)
      .map((item) => {
        const effectiveMultiplier = item.billingMultiplier && item.billingMultiplier !== "0"
          ? item.billingMultiplier
          : config.settings.globalBillingMultiplier;
        return {
          id: item.modelId,
          name: item.displayName,
          icon: item.icon,
          description: item.description,
          contextLength: item.contextLength,
          effortOptions: item.effortOptions,
          defaultEffort: item.defaultEffort,
          minTier: item.minTier,
          billingMultiplier: effectiveMultiplier,
          officialPricing: {
            inputCny: item.officialInputCny,
            cacheReadCny: item.officialCacheReadCny,
            outputCny: item.officialOutputCny,
          },
        };
      });
    if (!providerModels.length) continue;
    const dbKey = await decryptProviderApiKey(provider.id, provider.encryptedApiKey);
    const hasKey = Boolean(dbKey || envPlatformKeyFor(provider.id));
    groups.push({
      provider: provider.id as Provider,
      name: provider.name,
      models: providerModels,
      keySource: hasKey ? ("platform" as const) : null,
    });
  }

  const defaultModel = config.models.find((item) => item.enabled && item.isDefault)
    ?? config.models.find((item) => item.enabled);
  const selection: ModelSelection = defaultModel && isValidProviderId(defaultModel.providerId)
    ? {
        provider: defaultModel.providerId,
        model: defaultModel.modelId,
        reasoningEffort: defaultModel.defaultEffort,
      }
    : defaultSelection;

  return {
    default: selection,
    groups,
    settings: {
      creditsPerYuan: config.settings.creditsPerYuan,
      trialFreeMode: config.settings.trialFreeMode,
    },
  };
}

export async function getDynamicPricingCatalog(db: PlatformDatabase) {
  const config = await getCommercialConfig(db);
  const enabled = config.plans.filter((item) => item.enabled);
  return {
    subscriptions: enabled.filter((item) => item.kind === "subscription"),
    creditPacks: enabled.filter((item) => item.kind === "credit_pack"),
    settings: {
      creditsPerYuan: config.settings.creditsPerYuan,
      trialFreeMode: config.settings.trialFreeMode,
      registerBonusCredits: config.settings.registerBonusCredits,
      minCreditsToStart: config.settings.minCreditsToStart,
      globalBillingMultiplier: config.settings.globalBillingMultiplier,
    },
    source: config.source,
  };
}
