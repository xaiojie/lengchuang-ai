import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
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

export type VideoGenMode = "t2v" | "i2v";
export type VideoGenStatus = "preparing" | "queueing" | "processing" | "ready" | "failed";

export interface VideoModelConfig {
  id: string;
  providerId: string | null;
  providerName: string;
  modelId: string;
  displayName: string;
  description: string;
  baseUrl: string;
  modes: VideoGenMode[];
  resolutions: string[];
  durations: number[];
  defaultResolution: string;
  defaultDuration: number;
  creditsPerVideo: number;
  minTier: MembershipTier;
  isDefault: boolean;
  enabled: boolean;
  configured: boolean;
  sortOrder: number;
}

interface InternalVideoModel extends VideoModelConfig {
  encryptedApiKey: string | null;
  providerEncryptedApiKey: string | null;
}

export interface VideoGenerationRecord {
  id: string;
  videoModelId: string;
  modelDisplayName: string;
  mode: VideoGenMode;
  prompt: string;
  resolution: string;
  duration: number;
  promptOptimizer: boolean;
  hasFirstFrame: boolean;
  upstreamTaskId: string | null;
  fileName: string;
  fileSize: number;
  videoWidth: number | null;
  videoHeight: number | null;
  videoUrl: string | null;
  creditsCost: number;
  creditsRefunded: boolean;
  status: VideoGenStatus;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

const CACHE_TTL_MS = 30_000;
let cachedVideoModels: { items: InternalVideoModel[]; loadedAt: number } | null = null;

export function invalidateVideoModelsCache() {
  cachedVideoModels = null;
}

const VIDEO_DATA_ROOT = process.env.LC_SANDBOX_DATA_DIR
  ? resolve(process.env.LC_SANDBOX_DATA_DIR)
  : process.cwd();
const GENERATED_VIDEOS_DIR = join(VIDEO_DATA_ROOT, ".generated-videos");

function ensureVideosDir(): string {
  mkdirSync(GENERATED_VIDEOS_DIR, { recursive: true });
  return GENERATED_VIDEOS_DIR;
}

export function resolveGeneratedVideoFile(fileName: string): { fullPath: string; size: number } | null {
  if (!/^[a-zA-Z0-9_-]{8,96}\.mp4$/.test(fileName)) return null;
  const fullPath = join(GENERATED_VIDEOS_DIR, fileName);
  if (!existsSync(fullPath)) return null;
  const stat = statSync(fullPath);
  if (!stat.isFile()) return null;
  return { fullPath, size: stat.size };
}

export type VideoProtocol = "seedance_qianfan" | "minimax_v2" | "minimax_v1";

export function detectVideoProtocol(modelId: string, baseUrl?: string | null): VideoProtocol {
  const url = String(baseUrl || "").trim().toLowerCase();
  const mid = modelId.trim().toLowerCase();
  if (url.includes("/qianfan/") || url.includes("fireseries") || mid.includes("seedance")) {
    return "seedance_qianfan";
  }
  if (/^minimax-h3/i.test(mid)) {
    return "minimax_v2";
  }
  return "minimax_v1";
}

export function deriveSeedanceEndpoint(baseUrl: string | null | undefined): string {
  const clean = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (!clean) {
    return "https://aigateway.ruielife.com/qianfan/beta/video/generations/qianfan-video/fireseries";
  }
  if (clean.includes("/video/generations")) {
    return clean;
  }
  const root = clean.replace(/\/v1$/i, "");
  return `${root}/qianfan/beta/video/generations/qianfan-video/fireseries`;
}

export function deriveMiniMaxApiRoot(baseUrl: string | null | undefined): string {
  const clean = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (!clean) return "https://api.minimaxi.com";
  for (const suffix of [
    "/v2/video_generation",
    "/v1/video_generation",
    "/v1/chat/completions",
    "/v1/responses",
    "/v1/messages",
    "/v1/models",
    "/v2",
    "/v1",
  ]) {
    if (clean.endsWith(suffix)) {
      return clean.slice(0, -suffix.length);
    }
  }
  return clean;
}

export function isMiniMaxV2Model(modelId: string): boolean {
  return /^minimax-h3/i.test(modelId.trim());
}

function parseStringList(raw: string | null | undefined, fallback: string[]): string[] {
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

function parseNumberList(raw: string | null | undefined, fallback: number[]): number[] {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      const clean = parsed.map((v) => Math.trunc(Number(v))).filter((v) => Number.isFinite(v) && v > 0);
      if (clean.length) return clean;
    }
  } catch {
    // ignore
  }
  return fallback;
}

function parseModes(raw: string | null | undefined): VideoGenMode[] {
  const list = parseStringList(raw, ["t2v", "i2v"])
    .map((v) => v.toLowerCase())
    .filter((v): v is VideoGenMode => v === "t2v" || v === "i2v");
  return list.length ? list : ["t2v", "i2v"];
}

const TIER_RANK: Record<MembershipTier, number> = { free: 0, vip: 1, pro: 2 };

async function resolveVideoModelKey(item: {
  id: string;
  providerId: string | null;
  encryptedApiKey: string | null;
  providerEncryptedApiKey: string | null;
}): Promise<string | null> {
  // Per-model key takes precedence (needed by Seedance where each model has an independent billing group key)
  const modelKey = await decryptProviderApiKey(`video-model:${item.id}`, item.encryptedApiKey);
  if (modelKey) return modelKey;
  if (item.providerId) {
    const provKey =
      (await decryptProviderApiKey(item.providerId, item.providerEncryptedApiKey)) ||
      envPlatformKeyFor(item.providerId) ||
      null;
    if (provKey) return provKey;
  }
  if (!item.providerId || item.providerId === "minimax") {
    return process.env.MINIMAX_API_KEY?.trim() || null;
  }
  return null;
}

async function loadInternalVideoModels(db: PlatformDatabase, forceRefresh = false): Promise<InternalVideoModel[]> {
  const now = Date.now();
  if (!forceRefresh && cachedVideoModels && now - cachedVideoModels.loadedAt < CACHE_TTL_MS) {
    return cachedVideoModels.items;
  }
  try {
    const res = await db
      .prepare(
        `SELECT m.id, m.provider_id AS providerId,
                COALESCE(p.name, m.provider_name) AS providerName,
                m.model_id AS modelId, m.display_name AS displayName,
                m.description, m.base_url AS customBaseUrl, p.base_url AS providerBaseUrl,
                m.encrypted_api_key AS encryptedApiKey, p.encrypted_api_key AS providerEncryptedApiKey,
                m.modes_json AS modesJson, m.resolutions_json AS resolutionsJson,
                m.durations_json AS durationsJson, m.default_resolution AS defaultResolution,
                m.default_duration AS defaultDuration, m.credits_per_video AS creditsPerVideo,
                m.min_tier AS minTier, m.is_default AS isDefault, m.enabled, m.sort_order AS sortOrder
           FROM ai_video_models m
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
        modesJson: string;
        resolutionsJson: string;
        durationsJson: string;
        defaultResolution: string;
        defaultDuration: number;
        creditsPerVideo: number;
        minTier: string;
        isDefault: number | boolean;
        enabled: number | boolean;
        sortOrder: number;
      }>();

    const items: InternalVideoModel[] = [];
    for (const row of res.results) {
      const key = await resolveVideoModelKey({
        id: row.id,
        providerId: row.providerId,
        encryptedApiKey: row.encryptedApiKey,
        providerEncryptedApiKey: row.providerEncryptedApiKey,
      });
      const rawBase = row.customBaseUrl?.trim() || row.providerBaseUrl?.trim();
      const protocol = detectVideoProtocol(row.modelId, rawBase);
      const effectiveBaseUrl =
        protocol === "seedance_qianfan"
          ? deriveSeedanceEndpoint(rawBase)
          : deriveMiniMaxApiRoot(rawBase);
      const resolutions = parseStringList(row.resolutionsJson, ["768P", "1080P"]);
      const durations = parseNumberList(row.durationsJson, [6, 10]);
      items.push({
        id: row.id,
        providerId: row.providerId,
        providerName: row.providerName || (protocol === "seedance_qianfan" ? "Seedance 视频引擎" : "MiniMax 海螺"),
        modelId: row.modelId,
        displayName: row.displayName,
        description: row.description || "",
        baseUrl: effectiveBaseUrl,
        modes: parseModes(row.modesJson),
        resolutions,
        durations,
        defaultResolution: row.defaultResolution || resolutions[0] || "768P",
        defaultDuration: Number(row.defaultDuration) || durations[0] || 6,
        creditsPerVideo: Math.max(0, Math.trunc(Number(row.creditsPerVideo) || 0)),
        minTier: normalizeTier(row.minTier),
        isDefault: Boolean(row.isDefault),
        enabled: Boolean(row.enabled),
        configured: Boolean(key),
        sortOrder: Number(row.sortOrder) || 100,
        encryptedApiKey: row.encryptedApiKey,
        providerEncryptedApiKey: row.providerEncryptedApiKey,
      });
    }

    cachedVideoModels = { items, loadedAt: now };
    return items;
  } catch (err) {
    if (isCommercialSchemaMissing(err)) {
      return [];
    }
    throw err;
  }
}

export async function listPublicVideoModels(db: PlatformDatabase, forceRefresh = false): Promise<VideoModelConfig[]> {
  const items = await loadInternalVideoModels(db, forceRefresh);
  return items.map((item) => ({
    id: item.id,
    providerId: item.providerId,
    providerName: item.providerName,
    modelId: item.modelId,
    displayName: item.displayName,
    description: item.description,
    baseUrl: item.baseUrl,
    modes: item.modes,
    resolutions: item.resolutions,
    durations: item.durations,
    defaultResolution: item.defaultResolution,
    defaultDuration: item.defaultDuration,
    creditsPerVideo: item.creditsPerVideo,
    minTier: item.minTier,
    isDefault: item.isDefault,
    enabled: item.enabled,
    configured: item.configured,
    sortOrder: item.sortOrder,
  }));
}

interface RawVideoGenRow {
  id: string;
  ownerId: string;
  accountId: string | null;
  videoModelId: string;
  modelDisplayName: string;
  mode: string;
  prompt: string;
  resolution: string;
  duration: number;
  promptOptimizer: number | boolean;
  hasFirstFrame: number | boolean;
  upstreamTaskId: string | null;
  upstreamFileId: string | null;
  upstreamDownloadUrl: string | null;
  fileName: string;
  fileSize: number | string;
  videoWidth: number | null;
  videoHeight: number | null;
  creditsCost: number;
  creditsRefunded: number | boolean;
  status: string;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

function hydrateVideoRecord(row: RawVideoGenRow): VideoGenerationRecord {
  const status = (["preparing", "queueing", "processing", "ready", "failed"].includes(row.status)
    ? row.status
    : "preparing") as VideoGenStatus;
  const videoUrl =
    status === "ready" && row.fileName
      ? `/api/video-studio/file/${row.fileName}`
      : status === "ready" && row.upstreamDownloadUrl
        ? row.upstreamDownloadUrl
        : null;

  return {
    id: row.id,
    videoModelId: row.videoModelId,
    modelDisplayName: row.modelDisplayName,
    mode: row.mode === "i2v" ? "i2v" : "t2v",
    prompt: row.prompt,
    resolution: row.resolution,
    duration: Number(row.duration) || 6,
    promptOptimizer: Boolean(row.promptOptimizer),
    hasFirstFrame: Boolean(row.hasFirstFrame),
    upstreamTaskId: row.upstreamTaskId,
    fileName: row.fileName || "",
    fileSize: Number(row.fileSize) || 0,
    videoWidth: row.videoWidth != null ? Number(row.videoWidth) : null,
    videoHeight: row.videoHeight != null ? Number(row.videoHeight) : null,
    videoUrl,
    creditsCost: Number(row.creditsCost) || 0,
    creditsRefunded: Boolean(row.creditsRefunded),
    status,
    errorMessage: row.errorMessage || null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function normalizeUpstreamVideoStatus(raw: unknown): VideoGenStatus {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "success" || s === "succeeded" || s === "completed" || s === "finished" || s === "done") return "ready";
  if (s === "fail" || s === "failed" || s === "failure" || s === "error" || s === "cancelled" || s === "canceled" || s === "expired") {
    return "failed";
  }
  if (s === "processing" || s === "running" || s === "in_progress" || s === "generating") return "processing";
  if (s === "queueing" || s === "queued" || s === "pending" || s === "submitted" || s === "not_start") return "queueing";
  return "preparing";
}

function unwrapReadableMessage(msg: string): string {
  const trimmed = msg.trim();
  const jsonStart = trimmed.indexOf("{");
  const jsonEnd = trimmed.lastIndexOf("}");
  if (jsonStart >= 0 && jsonEnd > jsonStart) {
    try {
      const inner = JSON.parse(trimmed.slice(jsonStart, jsonEnd + 1)) as Record<string, unknown>;
      if (isRecord(inner.error) && typeof inner.error.message === "string" && inner.error.message.trim()) {
        return inner.error.message.trim();
      }
      if (typeof inner.message === "string" && inner.message.trim()) {
        return inner.message.trim();
      }
    } catch {
      // keep original
    }
  }
  return trimmed;
}

function parseMiniMaxBaseRespError(data: Record<string, unknown>): string | null {
  const baseResp = data.base_resp as { status_code?: number; status_msg?: string } | undefined;
  if (baseResp && typeof baseResp.status_code === "number" && baseResp.status_code !== 0) {
    return `${baseResp.status_msg || "上游返回错误"} (code ${baseResp.status_code})`;
  }
  const errObj = data.error as { message?: string; type?: string; code?: string | number } | undefined;
  if (errObj && typeof errObj === "object" && errObj.message) {
    return unwrapReadableMessage(String(errObj.message));
  }
  if (typeof data.code === "string") {
    const lcCode = data.code.trim().toLowerCase();
    if (lcCode && lcCode !== "success" && lcCode !== "ok" && lcCode !== "0" && typeof data.message === "string" && data.message.trim()) {
      return unwrapReadableMessage(data.message);
    }
  }
  if (typeof data.err_code === "string" && data.err_code.trim()) {
    const errText =
      typeof data.err_msg === "string" && data.err_msg.trim()
        ? data.err_msg.trim()
        : typeof data.message === "string" && data.message.trim()
          ? data.message.trim()
          : `上游返回错误 (${data.err_code.trim()})`;
    return unwrapReadableMessage(errText);
  }
  return null;
}

function extractTaskId(parsed: Record<string, unknown>): string {
  const direct = parsed.task_id ?? parsed.id;
  if (typeof direct === "string" && direct.trim()) return direct.trim();
  if (typeof parsed.data === "string" && parsed.data.trim()) return parsed.data.trim();
  if (isRecord(parsed.task)) {
    const t = parsed.task.task_id ?? parsed.task.id;
    if (typeof t === "string" && t.trim()) return t.trim();
  }
  if (isRecord(parsed.data)) {
    const d = parsed.data.task_id ?? parsed.data.id;
    if (typeof d === "string" && d.trim()) return d.trim();
    if (isRecord(parsed.data.data)) {
      const dd = parsed.data.data.task_id ?? parsed.data.data.id;
      if (typeof dd === "string" && dd.trim()) return dd.trim();
    }
  }
  return "";
}

function extractVideoDownloadUrl(obj: Record<string, unknown>, depth = 0): string {
  if (depth > 3) return "";
  const candidates: unknown[] = [
    obj.video_url,
    obj.download_url,
    obj.url,
  ];
  for (const cand of candidates) {
    if (typeof cand === "string" && /^https?:\/\//i.test(cand.trim())) {
      return cand.trim();
    }
  }
  for (const key of ["content", "result", "output", "video", "data", "task"]) {
    const nested = obj[key];
    if (isRecord(nested)) {
      const found = extractVideoDownloadUrl(nested, depth + 1);
      if (found) return found;
    } else if (Array.isArray(nested)) {
      for (const item of nested) {
        if (isRecord(item)) {
          const found = extractVideoDownloadUrl(item, depth + 1);
          if (found) return found;
        }
      }
    }
  }
  return "";
}

export async function generateStudioVideo(
  db: PlatformDatabase,
  params: {
    ownerId: string;
    accountId: string | null;
    accountTier: MembershipTier;
    modelId: string;
    mode: VideoGenMode;
    prompt: string;
    resolution?: string;
    duration?: number;
    ratio?: string;
    promptOptimizer?: boolean;
    firstFrameImage?: string | null;
  },
): Promise<{ item: VideoGenerationRecord; balanceAfter: number | null }> {
  const commercial = await getCommercialConfig(db);
  if (!commercial.settings.videoStudioEnabled) {
    throw new ApiError(403, "管理员当前已关闭工作台「AI 视频」功能。");
  }

  const allModels = await loadInternalVideoModels(db);
  const target =
    allModels.find((m) => m.id === params.modelId || m.modelId === params.modelId) ??
    allModels.find((m) => m.isDefault) ??
    allModels[0];

  if (!target) {
    throw new ApiError(503, "当前暂无已启用的视频模型，请联系管理员在后台「视频模型管理」开启。");
  }

  const apiKey = await resolveVideoModelKey(target);
  if (!apiKey) {
    throw new ApiError(503, `视频模型「${target.displayName}」尚未配置 API Key，请在管理后台「供应商与密钥」配置 MiniMax 密钥。`);
  }

  const mode: VideoGenMode = params.mode === "i2v" ? "i2v" : "t2v";
  if (!target.modes.includes(mode)) {
    throw new ApiError(
      400,
      mode === "i2v"
        ? `模型「${target.displayName}」仅支持文生视频，请切换支持图生视频的模型。`
        : `模型「${target.displayName}」仅支持首帧图生视频，请上传首帧图片或切换支持文生视频的模型。`,
    );
  }

  const firstFrame = typeof params.firstFrameImage === "string" ? params.firstFrameImage.trim() : "";
  if (mode === "i2v") {
    if (!firstFrame) {
      throw new ApiError(400, "图生视频模式请先上传一张首帧参考图。");
    }
    const validDataUrl = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(firstFrame);
    const validHttpsUrl = /^https:\/\/[^\s]{6,2048}$/i.test(firstFrame);
    if (!validDataUrl && !validHttpsUrl) {
      throw new ApiError(400, "首帧参考图仅支持 PNG / JPG / WebP 格式图片或 HTTPS 图片链接。");
    }
    if (firstFrame.length > 9 * 1024 * 1024) {
      throw new ApiError(400, "首帧参考图体积过大，请控制在 6MB 以内。");
    }
  }

  // Enforce membership tier & balance gate before calling MiniMax
  let effectiveTier: MembershipTier = params.accountTier;
  let currentBalance: number | null = null;
  if (params.accountId) {
    try {
      const wallet = await db.transaction((tx) =>
        ensureWalletTx(tx, params.accountId!, { bonusCredits: commercial.settings.registerBonusCredits }),
      );
      if (wallet.status === "suspended") {
        throw new ApiError(403, wallet.suspendReason ? `账号已被限制使用：${wallet.suspendReason}` : "当前账号已被限制使用。");
      }
      effectiveTier = wallet.effectiveTier;
      currentBalance = wallet.balanceCredits;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (!isCommercialSchemaMissing(err)) throw err;
    }
  }

  if (TIER_RANK[effectiveTier] < TIER_RANK[target.minTier]) {
    throw new ApiError(
      402,
      `视频模型「${target.displayName}」需要 ${target.minTier.toUpperCase()} 及以上会员方可使用。`,
      { code: "TIER_REQUIRED", requiredTier: target.minTier, currentTier: effectiveTier },
    );
  }

  const creditsCost = commercial.settings.trialFreeMode ? 0 : target.creditsPerVideo;
  if (!commercial.settings.trialFreeMode && target.creditsPerVideo > 0) {
    if (!params.accountId || currentBalance === null) {
      throw new ApiError(402, "请先登录账号并保持足够积分后再生成视频。", {
        code: "LOGIN_REQUIRED_FOR_BILLING",
        requiredCredits: target.creditsPerVideo,
      });
    }
    if (currentBalance < target.creditsPerVideo) {
      throw new ApiError(
        402,
        `积分余额不足（当前 ${currentBalance} 积分，生成本条视频需 ${target.creditsPerVideo} 积分），请先充值或升级套餐。`,
        {
          code: "INSUFFICIENT_CREDITS",
          balanceCredits: currentBalance,
          requiredCredits: target.creditsPerVideo,
        },
      );
    }
  }

  const chosenResolution =
    params.resolution && target.resolutions.includes(params.resolution)
      ? params.resolution
      : target.defaultResolution;

  let chosenDuration =
    params.duration && target.durations.includes(params.duration)
      ? params.duration
      : target.defaultDuration;

  const protocol = detectVideoProtocol(target.modelId, target.baseUrl);
  const useV2 = protocol === "minimax_v2";

  // MiniMax V1 Hailuo constraint: 1080P only supports 6s duration
  if (protocol === "minimax_v1" && chosenResolution === "1080P" && chosenDuration > 6) {
    chosenDuration = 6;
  }

  const promptOptimizer = params.promptOptimizer !== false;
  const endpoint =
    protocol === "seedance_qianfan"
      ? deriveSeedanceEndpoint(target.baseUrl)
      : useV2
        ? `${target.baseUrl}/v2/video_generation`
        : `${target.baseUrl}/v1/video_generation`;

  let reqPayload: Record<string, unknown>;
  if (protocol === "seedance_qianfan") {
    const contentItems: Array<Record<string, unknown>> = [
      { type: "text", text: params.prompt },
    ];
    if (mode === "i2v" && firstFrame) {
      contentItems.push({
        type: "image_url",
        image_url: { url: firstFrame },
        role: "first_frame",
      });
    }
    const validRatios = new Set(["16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "adaptive"]);
    const chosenRatio = params.ratio && validRatios.has(params.ratio) ? params.ratio : "16:9";
    reqPayload = {
      model: target.modelId,
      content: contentItems,
      resolution: chosenResolution.toLowerCase(),
      duration: Math.max(4, Math.min(15, chosenDuration)),
      ratio: chosenRatio,
      generate_audio: true,
    };
  } else if (useV2) {
    const contentItems: Array<Record<string, unknown>> = [
      { type: "text", text: params.prompt },
    ];
    if (mode === "i2v" && firstFrame) {
      contentItems.push({
        type: "image_url",
        image_url: { url: firstFrame },
        role: "first_frame",
      });
    }
    const validRatios = new Set(["16:9", "9:16", "1:1", "4:3", "3:4", "adaptive"]);
    const chosenRatio = params.ratio && validRatios.has(params.ratio) ? params.ratio : "16:9";
    reqPayload = {
      model: target.modelId,
      content: contentItems,
      resolution: chosenResolution,
      duration: Math.max(4, Math.min(15, chosenDuration)),
      ratio: chosenRatio,
    };
  } else {
    reqPayload = {
      model: target.modelId,
      prompt: params.prompt,
      duration: chosenDuration,
      resolution: chosenResolution,
      prompt_optimizer: promptOptimizer,
    };
    if (mode === "i2v" && firstFrame) {
      reqPayload.first_frame_image = firstFrame;
    }
  }

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(reqPayload),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    throw new ApiError(502, `连接视频生成接口失败：${err instanceof Error ? err.message : "网络超时"}`);
  }

  const rawText = await upstreamRes.text().catch(() => "");
  let parsed: Record<string, unknown> = {};
  try {
    parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
  } catch {
    // ignore non-json
  }

  const engineLabel = protocol === "seedance_qianfan" ? "Seedance" : "MiniMax";

  if (!upstreamRes.ok) {
    const rawErr = parseMiniMaxBaseRespError(parsed) || rawText.slice(0, 220) || upstreamRes.statusText;
    const hint =
      upstreamRes.status === 503 && /task request failed/i.test(rawErr)
        ? "（上游中转站/当前密钥分组暂未开通该视频模型渠道，请在后台「视频模型管理」核对接口地址与密钥权限）"
        : "";
    throw new ApiError(502, `${engineLabel} 视频任务提交失败（HTTP ${upstreamRes.status}）：${rawErr}${hint}`);
  }

  const respErr = parseMiniMaxBaseRespError(parsed);
  if (respErr) {
    const hint = /1013|task request failed/i.test(respErr)
      ? "（上游中转站/当前密钥分组暂未开通该视频模型渠道，请在后台「视频模型管理」核对接口地址与视频模型权限）"
      : "";
    throw new ApiError(502, `${engineLabel} 视频任务被拒绝：${respErr}${hint}`);
  }

  const taskId = extractTaskId(parsed);
  if (!taskId) {
    throw new ApiError(502, `${engineLabel} 视频接口未返回有效的 task_id，请检查所选模型或 API Key 权限。`);
  }

  const genId = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  let balanceAfter: number | null = currentBalance;

  await db.transaction(async (tx) => {
    if (creditsCost > 0 && params.accountId) {
      const wallet = await ensureWalletTx(tx, params.accountId, {
        bonusCredits: commercial.settings.registerBonusCredits,
      });
      if (wallet.balanceCredits < creditsCost) {
        throw new ApiError(402, `积分余额不足（当前 ${wallet.balanceCredits} 积分，需 ${creditsCost} 积分）。`, {
          code: "INSUFFICIENT_CREDITS",
          balanceCredits: wallet.balanceCredits,
          requiredCredits: creditsCost,
        });
      }
      balanceAfter = wallet.balanceCredits - creditsCost;
      await tx
        .prepare(
          `UPDATE user_wallets
              SET balance_credits = ?, total_spent_credits = total_spent_credits + ?, updated_at = ?
            WHERE account_id = ?`,
        )
        .bind(balanceAfter, creditsCost, nowIso, params.accountId)
        .run();
      await tx
        .prepare(
          `INSERT INTO credit_ledger
            (id, account_id, kind, delta_credits, balance_after, ref_type, ref_id, detail_json, remark, created_at)
           VALUES (?, ?, 'usage_deduct', ?, ?, 'video_gen', ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          params.accountId,
          -creditsCost,
          balanceAfter,
          genId,
          JSON.stringify({
            videoModelId: target.id,
            modelId: target.modelId,
            mode,
            resolution: chosenResolution,
            duration: chosenDuration,
            upstreamTaskId: taskId,
          }),
          `AI 视频生成扣费（${target.displayName} · ${chosenResolution} ${chosenDuration}s）`,
          nowIso,
        )
        .run();
    }

    await tx
      .prepare(
        `INSERT INTO video_generations
          (id, owner_id, account_id, video_model_id, model_display_name, mode, prompt,
           resolution, duration, prompt_optimizer, has_first_frame, upstream_task_id,
           file_name, file_size, credits_cost, credits_refunded, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 0, ?, 0, 'preparing', ?, ?)`,
      )
      .bind(
        genId,
        params.ownerId,
        params.accountId,
        target.id,
        target.displayName,
        mode,
        params.prompt,
        chosenResolution,
        chosenDuration,
        promptOptimizer ? 1 : 0,
        mode === "i2v" ? 1 : 0,
        taskId,
        creditsCost,
        nowIso,
        nowIso,
      )
      .run();
  });

  return {
    item: {
      id: genId,
      videoModelId: target.id,
      modelDisplayName: target.displayName,
      mode,
      prompt: params.prompt,
      resolution: chosenResolution,
      duration: chosenDuration,
      promptOptimizer,
      hasFirstFrame: mode === "i2v",
      upstreamTaskId: taskId,
      fileName: "",
      fileSize: 0,
      videoWidth: null,
      videoHeight: null,
      videoUrl: null,
      creditsCost,
      creditsRefunded: false,
      status: "preparing",
      errorMessage: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    balanceAfter,
  };
}

async function refundFailedVideoTx(
  db: PlatformDatabase,
  row: RawVideoGenRow,
  errorMessage: string,
): Promise<boolean> {
  const nowIso = new Date().toISOString();
  return db.transaction(async (tx) => {
    const updated = await tx
      .prepare(
        `UPDATE video_generations
            SET status = 'failed',
                error_message = ?,
                credits_refunded = CASE WHEN credits_cost > 0 AND account_id IS NOT NULL THEN 1 ELSE credits_refunded END,
                updated_at = ?
          WHERE id = ? AND status <> 'ready'`,
      )
      .bind(errorMessage.slice(0, 480), nowIso, row.id)
      .run();

    if (updated.meta.changes === 0) return false;

    const shouldRefund =
      Number(row.creditsCost) > 0 &&
      !row.creditsRefunded &&
      Boolean(row.accountId);

    if (shouldRefund && row.accountId) {
      const existingRefund = await tx
        .prepare("SELECT id FROM credit_ledger WHERE ref_type = 'video_refund' AND ref_id = ? LIMIT 1")
        .bind(row.id)
        .first<{ id: string }>();
      if (!existingRefund) {
        const wallet = await ensureWalletTx(tx, row.accountId);
        const refundAmount = Math.trunc(Number(row.creditsCost));
        const nextBalance = wallet.balanceCredits + refundAmount;
        await tx
          .prepare(
            `UPDATE user_wallets
                SET balance_credits = ?,
                    total_spent_credits = GREATEST(0, total_spent_credits - ?),
                    updated_at = ?
              WHERE account_id = ?`,
          )
          .bind(nextBalance, refundAmount, nowIso, row.accountId)
          .run();
        await tx
          .prepare(
            `INSERT INTO credit_ledger
              (id, account_id, kind, delta_credits, balance_after, ref_type, ref_id, detail_json, remark, created_at)
             VALUES (?, ?, 'refund', ?, ?, 'video_refund', ?, ?, ?, ?)`,
          )
          .bind(
            crypto.randomUUID(),
            row.accountId,
            refundAmount,
            nextBalance,
            row.id,
            JSON.stringify({ videoModelId: row.videoModelId, reason: errorMessage }),
            `AI 视频生成失败自动退回积分（${row.modelDisplayName}）`,
            nowIso,
          )
          .run();
        return true;
      }
    }
    return false;
  });
}

async function loadOwnedVideoRow(
  db: PlatformDatabase,
  id: string,
  ownerId: string,
  accountId: string | null,
): Promise<RawVideoGenRow | null> {
  return db
    .prepare(
      `SELECT id, owner_id AS ownerId, account_id AS accountId,
              video_model_id AS videoModelId, model_display_name AS modelDisplayName,
              mode, prompt, resolution, duration, prompt_optimizer AS promptOptimizer,
              has_first_frame AS hasFirstFrame, upstream_task_id AS upstreamTaskId,
              upstream_file_id AS upstreamFileId, upstream_download_url AS upstreamDownloadUrl,
              file_name AS fileName, file_size AS fileSize,
              video_width AS videoWidth, video_height AS videoHeight,
              credits_cost AS creditsCost, credits_refunded AS creditsRefunded,
              status, error_message AS errorMessage, created_at AS createdAt, updated_at AS updatedAt
         FROM video_generations
        WHERE id = ? AND (owner_id = ? OR (? IS NOT NULL AND account_id = ?))
        LIMIT 1`,
    )
    .bind(id, ownerId, accountId, accountId)
    .first<RawVideoGenRow>();
}

export async function pollStudioVideoStatus(
  db: PlatformDatabase,
  id: string,
  ownerId: string,
  accountId: string | null,
): Promise<VideoGenerationRecord> {
  const row = await loadOwnedVideoRow(db, id, ownerId, accountId);
  if (!row) {
    throw new ApiError(404, "未找到该视频生成记录。");
  }
  if (row.status === "ready" || row.status === "failed" || !row.upstreamTaskId) {
    return hydrateVideoRecord(row);
  }

  // Load model credentials (including disabled models so already-started tasks can still finish)
  const modelRow = await db
    .prepare(
      `SELECT m.id, m.model_id AS modelId, m.provider_id AS providerId, m.base_url AS customBaseUrl,
              p.base_url AS providerBaseUrl,
              m.encrypted_api_key AS encryptedApiKey, p.encrypted_api_key AS providerEncryptedApiKey
         FROM ai_video_models m
         LEFT JOIN ai_providers p ON p.id = m.provider_id
        WHERE m.id = ?
        LIMIT 1`,
    )
    .bind(row.videoModelId)
    .first<{
      id: string;
      modelId: string;
      providerId: string | null;
      customBaseUrl: string | null;
      providerBaseUrl: string | null;
      encryptedApiKey: string | null;
      providerEncryptedApiKey: string | null;
    }>();

  const apiKey = modelRow
    ? await resolveVideoModelKey(modelRow)
    : process.env.MINIMAX_API_KEY?.trim() || null;
  if (!apiKey) {
    return hydrateVideoRecord(row);
  }
  const rawBaseUrl = modelRow?.customBaseUrl || modelRow?.providerBaseUrl;
  const resolvedModelId = modelRow?.modelId || row.videoModelId.split("/").pop() || "";
  const protocol = detectVideoProtocol(resolvedModelId, rawBaseUrl);
  const apiRoot = deriveMiniMaxApiRoot(rawBaseUrl);
  const queryUrl =
    protocol === "seedance_qianfan"
      ? `${deriveSeedanceEndpoint(rawBaseUrl)}/${encodeURIComponent(row.upstreamTaskId)}`
      : protocol === "minimax_v2"
        ? `${apiRoot}/v2/query/video_generation/${encodeURIComponent(row.upstreamTaskId)}`
        : `${apiRoot}/v1/query/video_generation?task_id=${encodeURIComponent(row.upstreamTaskId)}`;

  let queryRes: Response;
  try {
    queryRes = await fetch(queryUrl, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    // Transient network error: keep current status so next poll retries cleanly
    return hydrateVideoRecord(row);
  }

  const queryText = await queryRes.text().catch(() => "");
  let queryData: Record<string, unknown> = {};
  try {
    queryData = queryText ? (JSON.parse(queryText) as Record<string, unknown>) : {};
  } catch {
    return hydrateVideoRecord(row);
  }

  if (!queryRes.ok) {
    return hydrateVideoRecord(row);
  }

  // Unwrap New-API / Qianfan / MiniMax nested response wrappers: { data: { data: {...} } } or { task: {...} }
  const outerPayload = isRecord(queryData.data)
    ? queryData.data
    : isRecord(queryData.task)
      ? queryData.task
      : queryData;
  const taskPayload = isRecord(outerPayload.data)
    ? outerPayload.data
    : isRecord(outerPayload.task)
      ? outerPayload.task
      : outerPayload;

  const baseErr =
    parseMiniMaxBaseRespError(queryData) ||
    parseMiniMaxBaseRespError(outerPayload) ||
    parseMiniMaxBaseRespError(taskPayload);
  const rawStatus = taskPayload.status ?? outerPayload.status ?? queryData.status;
  const nextStatus = baseErr ? "failed" : normalizeUpstreamVideoStatus(rawStatus);
  const nowIso = new Date().toISOString();

  if (nextStatus === "failed") {
    const errMsg =
      baseErr ||
      String(
        taskPayload.error_message ||
          taskPayload.fail_reason ||
          outerPayload.fail_reason ||
          outerPayload.error_message ||
          "视频生成失败，请调整提示词后重试。",
      );
    const refunded = await refundFailedVideoTx(db, row, errMsg);
    return hydrateVideoRecord({
      ...row,
      status: "failed",
      errorMessage: errMsg,
      creditsRefunded: refunded || row.creditsRefunded,
      updatedAt: nowIso,
    });
  }

  if (nextStatus !== "ready") {
    if (nextStatus !== row.status) {
      await db
        .prepare("UPDATE video_generations SET status = ?, updated_at = ? WHERE id = ? AND status NOT IN ('ready','failed')")
        .bind(nextStatus, nowIso, row.id)
        .run()
        .catch(() => {});
    }
    return hydrateVideoRecord({ ...row, status: nextStatus, updatedAt: nowIso });
  }

  // Status === ready: extract download_url from Seedance / MiniMax V2 / V1 file_id
  const fileId = typeof taskPayload.file_id === "string" ? taskPayload.file_id.trim() : "";
  const videoWidth = typeof taskPayload.video_width === "number" ? taskPayload.video_width : null;
  const videoHeight = typeof taskPayload.video_height === "number" ? taskPayload.video_height : null;

  let downloadUrl =
    extractVideoDownloadUrl(taskPayload) ||
    extractVideoDownloadUrl(outerPayload) ||
    extractVideoDownloadUrl(queryData);

  if (!downloadUrl && fileId) {
    try {
      const fileRes = await fetch(
        `${apiRoot}/v1/files/retrieve?file_id=${encodeURIComponent(fileId)}`,
        {
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(20_000),
        },
      );
      if (fileRes.ok) {
        const fileJson = (await fileRes.json().catch(() => ({}))) as {
          file?: { download_url?: string };
          download_url?: string;
        };
        downloadUrl = (fileJson.file?.download_url || fileJson.download_url || "").trim();
      }
    } catch {
      // keep processing and retry on next poll
      return hydrateVideoRecord({ ...row, status: "processing", updatedAt: nowIso });
    }
  }

  if (!downloadUrl) {
    return hydrateVideoRecord({ ...row, status: "processing", updatedAt: nowIso });
  }

  // Download .mp4 locally so playback never breaks after MiniMax's signed URL expires
  let savedFileName = "";
  let savedFileSize = 0;
  try {
    const dlRes = await fetch(downloadUrl, { signal: AbortSignal.timeout(90_000) });
    if (dlRes.ok) {
      const arrayBuf = await dlRes.arrayBuffer();
      const buf = Buffer.from(arrayBuf);
      if (buf.length > 1024) {
        const safeId = row.id.replace(/[^a-zA-Z0-9_-]/g, "");
        savedFileName = `${safeId}.mp4`;
        ensureVideosDir();
        writeFileSync(join(GENERATED_VIDEOS_DIR, savedFileName), buf);
        savedFileSize = buf.length;
      }
    }
  } catch {
    // Fallback to upstreamDownloadUrl if local download temporarily fails
  }

  await db
    .prepare(
      `UPDATE video_generations
          SET status = 'ready',
              upstream_file_id = ?,
              upstream_download_url = ?,
              file_name = ?,
              file_size = ?,
              video_width = ?,
              video_height = ?,
              error_message = NULL,
              updated_at = ?
        WHERE id = ?`,
    )
    .bind(fileId || null, downloadUrl, savedFileName, savedFileSize, videoWidth, videoHeight, nowIso, row.id)
    .run();

  return hydrateVideoRecord({
    ...row,
    status: "ready",
    upstreamFileId: fileId || null,
    upstreamDownloadUrl: downloadUrl,
    fileName: savedFileName,
    fileSize: savedFileSize,
    videoWidth,
    videoHeight,
    errorMessage: null,
    updatedAt: nowIso,
  });
}

export async function listUserVideoGenerations(
  db: PlatformDatabase,
  ownerId: string,
  accountId: string | null,
  limit = 40,
): Promise<VideoGenerationRecord[]> {
  try {
    const res = await db
      .prepare(
        `SELECT id, owner_id AS ownerId, account_id AS accountId,
                video_model_id AS videoModelId, model_display_name AS modelDisplayName,
                mode, prompt, resolution, duration, prompt_optimizer AS promptOptimizer,
                has_first_frame AS hasFirstFrame, upstream_task_id AS upstreamTaskId,
                upstream_file_id AS upstreamFileId, upstream_download_url AS upstreamDownloadUrl,
                file_name AS fileName, file_size AS fileSize,
                video_width AS videoWidth, video_height AS videoHeight,
                credits_cost AS creditsCost, credits_refunded AS creditsRefunded,
                status, error_message AS errorMessage, created_at AS createdAt, updated_at AS updatedAt
           FROM video_generations
          WHERE owner_id = ? OR (? IS NOT NULL AND account_id = ?)
          ORDER BY created_at DESC
          LIMIT ?`,
      )
      .bind(ownerId, accountId, accountId, Math.min(100, Math.max(1, limit)))
      .all<RawVideoGenRow>();

    return res.results.map(hydrateVideoRecord);
  } catch (err) {
    if (isCommercialSchemaMissing(err)) return [];
    throw err;
  }
}

export async function deleteUserVideoGeneration(
  db: PlatformDatabase,
  id: string,
  ownerId: string,
  accountId: string | null,
): Promise<boolean> {
  const row = await loadOwnedVideoRow(db, id, ownerId, accountId);
  if (!row) return false;

  await db.prepare("DELETE FROM video_generations WHERE id = ?").bind(id).run();
  if (row.fileName) {
    const resolved = resolveGeneratedVideoFile(row.fileName);
    if (resolved) {
      rmSync(resolved.fullPath, { force: true });
    }
  }
  return true;
}
