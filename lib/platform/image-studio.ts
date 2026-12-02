import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { PlatformDatabase } from "@/db";
import {
  decryptProviderApiKey,
  envPlatformKeyFor,
  getCommercialConfig,
  normalizeTier,
  type MembershipTier,
} from "./commercial-config";
import { ApiError } from "./http";
import { ensureWalletTx, isCommercialSchemaMissing } from "./wallet";

export interface ImageModelConfig {
  id: string;
  providerId: string | null;
  providerName: string;
  modelId: string;
  displayName: string;
  description: string;
  baseUrl: string;
  sizes: string[];
  qualities: string[];
  defaultSize: string;
  defaultQuality: string;
  creditsPerImage: number;
  minTier: MembershipTier;
  isDefault: boolean;
  enabled: boolean;
  configured: boolean;
  sortOrder: number;
}

interface InternalImageModel extends ImageModelConfig {
  encryptedApiKey: string | null;
  providerEncryptedApiKey: string | null;
}

export interface ImageGenerationRecord {
  id: string;
  imageModelId: string;
  modelDisplayName: string;
  prompt: string;
  size: string;
  quality: string;
  fileName: string;
  imageUrl: string;
  creditsCost: number;
  status: string;
  createdAt: string;
}

const CACHE_TTL_MS = 30_000;
let cachedImageModels: { items: InternalImageModel[]; loadedAt: number } | null = null;

export function invalidateImageModelsCache() {
  cachedImageModels = null;
}

const IMAGE_DATA_ROOT = process.env.LC_SANDBOX_DATA_DIR
  ? resolve(process.env.LC_SANDBOX_DATA_DIR)
  : process.cwd();
const GENERATED_IMAGES_DIR = join(IMAGE_DATA_ROOT, ".generated-images");

function ensureImagesDir(): string {
  mkdirSync(GENERATED_IMAGES_DIR, { recursive: true });
  return GENERATED_IMAGES_DIR;
}

export function readGeneratedImageFile(fileName: string): { buffer: Buffer; mimeType: string } | null {
  if (!/^[a-zA-Z0-9_-]{8,96}\.(png|jpg|jpeg|webp)$/.test(fileName)) return null;
  const fullPath = join(GENERATED_IMAGES_DIR, fileName);
  if (!existsSync(fullPath)) return null;
  const lower = fileName.toLowerCase();
  const mimeType = lower.endsWith(".jpg") || lower.endsWith(".jpeg")
    ? "image/jpeg"
    : lower.endsWith(".webp")
      ? "image/webp"
      : "image/png";
  return { buffer: readFileSync(fullPath), mimeType };
}

function parseJsonList(raw: string | null | undefined, fallback: string[]): string[] {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      const clean = parsed.map((v) => String(v || "").trim()).filter(Boolean);
      if (clean.length) return clean;
    }
  } catch {
    // ignore
  }
  return fallback;
}

const TIER_RANK: Record<MembershipTier, number> = { free: 0, vip: 1, pro: 2 };

async function resolveImageModelKey(item: {
  id: string;
  providerId: string | null;
  encryptedApiKey: string | null;
  providerEncryptedApiKey: string | null;
}): Promise<string | null> {
  if (item.providerId) {
    const provKey =
      (await decryptProviderApiKey(item.providerId, item.providerEncryptedApiKey)) ||
      envPlatformKeyFor(item.providerId) ||
      null;
    if (provKey) return provKey;
  }
  const legacyModelKey = await decryptProviderApiKey(`image-model:${item.id}`, item.encryptedApiKey);
  if (legacyModelKey) return legacyModelKey;
  if (!item.providerId || item.providerId === "openai") {
    return process.env.OPENAI_IMAGE_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim() || null;
  }
  return null;
}

function deriveImageEndpointFromBaseUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  if (!clean) return "https://api.openai.com/v1/images/generations";
  if (clean.endsWith("/images/generations")) return clean;
  for (const suffix of ["/chat/completions", "/responses", "/messages", "/models"]) {
    if (clean.endsWith(suffix)) {
      return `${clean.slice(0, -suffix.length)}/images/generations`;
    }
  }
  if (/\/v\d+(?:alpha|beta)?$/i.test(clean) || /\/openai$/i.test(clean)) {
    return `${clean}/images/generations`;
  }
  return `${clean}/v1/images/generations`;
}

async function loadInternalImageModels(db: PlatformDatabase, forceRefresh = false): Promise<InternalImageModel[]> {
  const now = Date.now();
  if (!forceRefresh && cachedImageModels && now - cachedImageModels.loadedAt < CACHE_TTL_MS) {
    return cachedImageModels.items;
  }
  try {
    const res = await db
      .prepare(
        `SELECT m.id, m.provider_id AS providerId,
                COALESCE(p.name, m.provider_name) AS providerName,
                m.model_id AS modelId, m.display_name AS displayName,
                m.description, m.base_url AS customBaseUrl, p.base_url AS providerBaseUrl,
                m.encrypted_api_key AS encryptedApiKey, p.encrypted_api_key AS providerEncryptedApiKey,
                m.sizes_json AS sizesJson, m.qualities_json AS qualitiesJson,
                m.default_size AS defaultSize, m.default_quality AS defaultQuality,
                m.credits_per_image AS creditsPerImage, m.min_tier AS minTier,
                m.is_default AS isDefault, m.enabled, m.sort_order AS sortOrder
           FROM ai_image_models m
           LEFT JOIN ai_providers p ON p.id = m.provider_id
          WHERE m.enabled = 1
            AND (p.id IS NULL OR p.enabled = 1)
          ORDER BY m.is_default DESC, m.sort_order ASC, m.id ASC`,
      )
      .all<{
        id: string;
        providerId: string | null;
        providerName: string;
        modelId: string;
        displayName: string;
        description: string | null;
        customBaseUrl: string | null;
        providerBaseUrl: string | null;
        encryptedApiKey: string | null;
        providerEncryptedApiKey: string | null;
        sizesJson: string;
        qualitiesJson: string;
        defaultSize: string;
        defaultQuality: string;
        creditsPerImage: number;
        minTier: string;
        isDefault: number | boolean;
        enabled: number | boolean;
        sortOrder: number;
      }>();

    const items: InternalImageModel[] = [];
    for (const row of res.results) {
      const effectiveBaseUrl = row.customBaseUrl?.trim()
        ? row.customBaseUrl.trim()
        : row.providerBaseUrl?.trim()
          ? deriveImageEndpointFromBaseUrl(row.providerBaseUrl)
          : "https://api.openai.com/v1/images/generations";
      const resolvedKey = await resolveImageModelKey({
        id: row.id,
        providerId: row.providerId,
        encryptedApiKey: row.encryptedApiKey,
        providerEncryptedApiKey: row.providerEncryptedApiKey,
      });
      const sizes = parseJsonList(row.sizesJson, ["1024x1024", "1536x1024", "1024x1536"]);
      const qualities = parseJsonList(row.qualitiesJson, ["auto", "low", "medium", "high"]);
      items.push({
        id: row.id,
        providerId: row.providerId,
        providerName: row.providerName,
        modelId: row.modelId,
        displayName: row.displayName,
        description: row.description || "",
        baseUrl: effectiveBaseUrl,
        encryptedApiKey: row.encryptedApiKey,
        providerEncryptedApiKey: row.providerEncryptedApiKey,
        sizes,
        qualities,
        defaultSize: row.defaultSize || sizes[0] || "1024x1024",
        defaultQuality: row.defaultQuality || qualities[0] || "auto",
        creditsPerImage: Math.max(0, Number(row.creditsPerImage) || 0),
        minTier: normalizeTier(row.minTier),
        isDefault: Boolean(row.isDefault),
        enabled: Boolean(row.enabled),
        configured: Boolean(resolvedKey),
        sortOrder: Number(row.sortOrder) || 100,
      });
    }
    cachedImageModels = { items, loadedAt: now };
    return items;
  } catch {
    return [];
  }
}

export async function listPublicImageModels(db: PlatformDatabase): Promise<ImageModelConfig[]> {
  const items = await loadInternalImageModels(db);
  return items.map((item) => {
    const pub: ImageModelConfig = {
      id: item.id,
      providerId: item.providerId,
      providerName: item.providerName,
      modelId: item.modelId,
      displayName: item.displayName,
      description: item.description,
      baseUrl: item.baseUrl,
      sizes: item.sizes,
      qualities: item.qualities,
      defaultSize: item.defaultSize,
      defaultQuality: item.defaultQuality,
      creditsPerImage: item.creditsPerImage,
      minTier: item.minTier,
      isDefault: item.isDefault,
      enabled: item.enabled,
      configured: item.configured,
      sortOrder: item.sortOrder,
    };
    return pub;
  });
}

function resolveEndpoint(baseUrl: string): string {
  return deriveImageEndpointFromBaseUrl(baseUrl);
}

export async function generateStudioImage(
  db: PlatformDatabase,
  params: {
    ownerId: string;
    accountId: string | null;
    accountTier: MembershipTier;
    modelId: string;
    prompt: string;
    size?: string;
    quality?: string;
  },
): Promise<{ item: ImageGenerationRecord; creditsCharged: number }> {
  const commercial = await getCommercialConfig(db);
  if (!commercial.settings.imageStudioEnabled) {
    throw new ApiError(403, "「AI 生图」功能当前未开启，管理员可在后台「生图模型管理」中随时打开。");
  }

  const models = await loadInternalImageModels(db);
  const chosen = models.find((m) => m.id === params.modelId) ?? models.find((m) => m.isDefault) ?? models[0];
  if (!chosen) {
    throw new ApiError(503, "暂未配置可用的 AI 生图模型，请联系管理员在后台「生图模型管理」中开启。");
  }

  const apiKey = await resolveImageModelKey(chosen);
  if (!apiKey) {
    throw new ApiError(503, `生图模型「${chosen.displayName}」所属供应商尚未配置 API Key，请先在后台「供应商与密钥」中配置。`);
  }

  if (TIER_RANK[params.accountTier] < TIER_RANK[chosen.minTier]) {
    throw new ApiError(402, `生图模型「${chosen.displayName}」需要 ${chosen.minTier.toUpperCase()} 及以上会员权限。`, {
      code: "TIER_REQUIRED",
    });
  }

  const trialFree = commercial.settings.trialFreeMode;
  const creditsCost = trialFree ? 0 : chosen.creditsPerImage;

  if (!trialFree && creditsCost > 0) {
    if (!params.accountId) {
      throw new ApiError(401, "请先登录后再使用 AI 生图功能。");
    }
    const walletRow = await db
      .prepare("SELECT balance_credits AS balanceCredits FROM user_wallets WHERE account_id = ?")
      .bind(params.accountId)
      .first<{ balanceCredits: number }>();
    const balance = walletRow ? Number(walletRow.balanceCredits) : commercial.settings.registerBonusCredits;
    if (balance < creditsCost) {
      throw new ApiError(402, `当前可用积分（${balance}）不足本次生图消耗（${creditsCost} 积分），请先充值或兑换积分。`, {
        code: "INSUFFICIENT_CREDITS",
      });
    }
  }

  const size = params.size && chosen.sizes.includes(params.size) ? params.size : chosen.defaultSize;
  const quality = params.quality && chosen.qualities.includes(params.quality) ? params.quality : chosen.defaultQuality;
  const endpoint = resolveEndpoint(chosen.baseUrl);

  const isGptImage = /^gpt-image/i.test(chosen.modelId);
  const payload: Record<string, unknown> = {
    model: chosen.modelId,
    prompt: params.prompt,
    n: 1,
    size,
  };
  if (quality && quality !== "auto") {
    payload.quality = quality;
  }
  if (!isGptImage) {
    payload.response_format = "b64_json";
  }

  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(120_000),
    });
  } catch (err) {
    throw new ApiError(502, `调用生图接口失败：${err instanceof Error ? err.message : "网络超时"}`);
  }

  const rawText = await res.text();
  if (!res.ok) {
    let errMsg = rawText.slice(0, 260);
    try {
      const parsed = JSON.parse(rawText) as { error?: { message?: string }; message?: string };
      errMsg = parsed.error?.message || parsed.message || errMsg;
    } catch {
      // ignore
    }
    throw new ApiError(502, `生图模型返回错误（HTTP ${res.status}）：${errMsg}`);
  }

  let imgBuffer: Buffer | null = null;
  let ext = "png";
  try {
    const json = JSON.parse(rawText) as {
      data?: Array<{ b64_json?: string; url?: string }>;
    };
    const first = json.data?.[0];
    if (first?.b64_json) {
      imgBuffer = Buffer.from(first.b64_json, "base64");
    } else if (first?.url) {
      const dl = await fetch(first.url, { signal: AbortSignal.timeout(45_000) });
      if (!dl.ok) throw new Error(`下载生成图片失败（HTTP ${dl.status}）`);
      const ct = (dl.headers.get("content-type") || "").toLowerCase();
      if (ct.includes("jpeg") || ct.includes("jpg")) ext = "jpg";
      else if (ct.includes("webp")) ext = "webp";
      imgBuffer = Buffer.from(await dl.arrayBuffer());
    }
  } catch (err) {
    throw new ApiError(502, `解析生图结果失败：${err instanceof Error ? err.message : "响应格式异常"}`);
  }

  if (!imgBuffer || imgBuffer.byteLength < 64) {
    throw new ApiError(502, "生图接口未返回有效图片数据，请检查上游模型配置。");
  }

  const id = crypto.randomUUID().replace(/-/g, "").slice(0, 20);
  const fileName = `img_${id}.${ext}`;
  const dir = ensureImagesDir();
  writeFileSync(join(dir, fileName), imgBuffer);

  const imageUrl = `/api/image-studio/file/${fileName}`;
  const createdAt = new Date().toISOString();

  await db.transaction(async (tx) => {
    await tx
      .prepare(
        `INSERT INTO image_generations
          (id, owner_id, account_id, image_model_id, model_display_name, prompt,
           size, quality, file_name, image_url, credits_cost, status, error_message, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', NULL, ?)`,
      )
      .bind(
        id,
        params.ownerId,
        params.accountId,
        chosen.id,
        chosen.displayName,
        params.prompt,
        size,
        quality,
        fileName,
        imageUrl,
        creditsCost,
        createdAt,
      )
      .run();

    if (!trialFree && creditsCost > 0 && params.accountId) {
      try {
        const wallet = await ensureWalletTx(tx, params.accountId, {
          bonusCredits: commercial.settings.registerBonusCredits,
        });
        const nextBalance = Math.max(0, wallet.balanceCredits - creditsCost);
        await tx
          .prepare(
            `UPDATE user_wallets
                SET balance_credits = ?, total_consumed_credits = total_consumed_credits + ?, updated_at = ?
              WHERE account_id = ?`,
          )
          .bind(nextBalance, creditsCost, createdAt, params.accountId)
          .run();
        await tx
          .prepare(
            `INSERT INTO credit_ledger
              (id, account_id, kind, delta_credits, balance_after, ref_type, ref_id, remark, detail_json, created_at)
             VALUES (?, ?, 'usage_deduct', ?, ?, 'image_gen', ?, ?, ?, ?)`,
          )
          .bind(
            crypto.randomUUID(),
            params.accountId,
            -creditsCost,
            nextBalance,
            id,
            `AI 生图消耗：${chosen.displayName} (${size})`,
            JSON.stringify({ imageModelId: chosen.id, size, quality, creditsCost }),
            createdAt,
          )
          .run();
      } catch (err) {
        if (!isCommercialSchemaMissing(err)) throw err;
      }
    }
  });

  return {
    item: {
      id,
      imageModelId: chosen.id,
      modelDisplayName: chosen.displayName,
      prompt: params.prompt,
      size,
      quality,
      fileName,
      imageUrl,
      creditsCost,
      status: "ready",
      createdAt,
    },
    creditsCharged: creditsCost,
  };
}

export async function listUserImageGenerations(
  db: PlatformDatabase,
  ownerId: string,
  accountId: string | null,
  limit = 40,
): Promise<ImageGenerationRecord[]> {
  const safeLimit = Math.min(80, Math.max(1, Math.trunc(limit)));
  try {
    const sql = accountId
      ? `SELECT id, image_model_id AS imageModelId, model_display_name AS modelDisplayName,
                prompt, size, quality, file_name AS fileName, image_url AS imageUrl,
                credits_cost AS creditsCost, status, created_at AS createdAt
           FROM image_generations
          WHERE account_id = ? OR owner_id = ?
          ORDER BY created_at DESC
          LIMIT ${safeLimit}`
      : `SELECT id, image_model_id AS imageModelId, model_display_name AS modelDisplayName,
                prompt, size, quality, file_name AS fileName, image_url AS imageUrl,
                credits_cost AS creditsCost, status, created_at AS createdAt
           FROM image_generations
          WHERE owner_id = ?
          ORDER BY created_at DESC
          LIMIT ${safeLimit}`;
    const stmt = accountId ? db.prepare(sql).bind(accountId, ownerId) : db.prepare(sql).bind(ownerId);
    const rows = await stmt.all<ImageGenerationRecord>();
    return rows.results.map((r) => ({
      ...r,
      creditsCost: Number(r.creditsCost) || 0,
    }));
  } catch {
    return [];
  }
}

export async function deleteUserImageGeneration(
  db: PlatformDatabase,
  id: string,
  ownerId: string,
  accountId: string | null,
): Promise<boolean> {
  const row = await db
    .prepare(
      accountId
        ? "SELECT id, file_name AS fileName FROM image_generations WHERE id = ? AND (account_id = ? OR owner_id = ?)"
        : "SELECT id, file_name AS fileName FROM image_generations WHERE id = ? AND owner_id = ?",
    )
    .bind(...(accountId ? [id, accountId, ownerId] : [id, ownerId]))
    .first<{ id: string; fileName: string }>();
  if (!row) return false;
  await db.prepare("DELETE FROM image_generations WHERE id = ?").bind(row.id).run();
  if (row.fileName && /^[a-zA-Z0-9_-]{8,96}\.(png|jpg|jpeg|webp)$/.test(row.fileName)) {
    try {
      rmSync(join(GENERATED_IMAGES_DIR, row.fileName), { force: true });
    } catch {
      // ignore
    }
  }
  return true;
}
