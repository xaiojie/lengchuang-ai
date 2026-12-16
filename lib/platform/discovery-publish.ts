import { readFileSync } from "node:fs";
import type { PlatformDatabase } from "@/db";
import { streamChatCompletion } from "@/lib/agent/llm-client";
import type { Provider } from "@/lib/models";
import { getCommercialConfig } from "./commercial-config";
import { getEcosystemSharedSecret } from "./ecosystem-sso";
import { ApiError } from "./http";
import { invalidatePrismNewsCache } from "./prism-news";
import { resolveGeneratedVideoFile } from "./video-studio";

export const DISCOVERY_CATEGORIES = [
  "科技数码",
  "国际观察",
  "财经商业",
  "人文生活",
  "自然科学",
  "奇闻探索",
  "其他",
] as const;

export type DiscoveryCategory = (typeof DISCOVERY_CATEGORIES)[number];

export interface VideoDiscoveryPublication {
  videoId: string;
  discoveryPostId: string;
  discoveryMediaId: string;
  title: string;
  category: DiscoveryCategory;
  autoClassified: boolean;
  discoveryUrl: string;
  createdAt: string;
}

const MAX_DISCOVERY_VIDEO_BYTES = 40 * 1024 * 1024; // prism-discovery-service limit is 40MB

let ensuredTable = false;

export async function ensureVideoDiscoveryTable(db: PlatformDatabase): Promise<void> {
  if (ensuredTable) return;
  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS video_discovery_publications (
          video_id varchar(64) NOT NULL,
          owner_id varchar(64) NOT NULL,
          account_id varchar(128) DEFAULT NULL,
          discovery_post_id varchar(128) NOT NULL,
          discovery_media_id varchar(128) NOT NULL DEFAULT '',
          title varchar(160) NOT NULL,
          category varchar(32) NOT NULL,
          auto_classified tinyint(1) NOT NULL DEFAULT 1,
          created_at varchar(64) NOT NULL,
          PRIMARY KEY (video_id),
          KEY idx_vdp_owner (owner_id, created_at),
          KEY idx_vdp_account (account_id, created_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      )
      .run();
    ensuredTable = true;
  } catch {
    // Allow fallback when migration 0027 already created the table
  }
}

export function isDiscoveryCategory(value: unknown): value is DiscoveryCategory {
  return typeof value === "string" && (DISCOVERY_CATEGORIES as readonly string[]).includes(value);
}

function discoveryInternalBase(): string {
  return (process.env.LC_PRISM_NEWS_DISCOVERY_ORIGIN?.trim() || "http://172.17.0.1:8892").replace(/\/+$/, "");
}

function discoveryPublicUrl(postId?: string): string {
  const base = (process.env.LC_PRISM_NEWS_PUBLIC_URL?.trim() || "https://www.prism-ai.cn/prism_news/").replace(/\/+$/, "/");
  return postId ? `${base}?discovery=${encodeURIComponent(postId)}` : base;
}

/**
 * Deterministic multi-signal classifier aligned with Prism Discovery's 7 channels.
 */
export function ruleClassifyDiscovery(text: string): DiscoveryCategory {
  const s = text.trim();
  const rules: Array<[RegExp, DiscoveryCategory]> = [
    [
      /(AI|人工智能|大模型|机器人|芯片|手机|电脑|数码|耳机|无人机|赛博|科幻|全息|未来科技|自动驾驶|算法|代码|软件|硬件|智能眼镜|电动车|新能源车)/i,
      "科技数码",
    ],
    [
      /(国际|外交|总统|白宫|联合国|地缘|战争|军事|欧美|日本|韩国|中东|俄罗斯|欧洲|全球局势|峰会|边境)/i,
      "国际观察",
    ],
    [
      /(带货|商品|电商|品牌|商业|营销|财经|股票|金融|投资|创业|零售|门店|消费|财报|咖啡店|开店|产品展示|好物|羽绒服|促销|卖点)/i,
      "财经商业",
    ],
    [
      /(宇宙|星空|星云|太空|火箭|地球|自然|山川|海洋|森林|雪山|极光|冰川|动物|宠物|猫|狗|植物|花卉|生态|海洋生物|科学实验|物理|化学)/i,
      "自然科学",
    ],
    [
      /(UFO|外星|神秘|奇闻|未解之谜|古墓|魔幻|奇幻|穿越|异世界|秘境|怪兽|超自然|都市传说|悬疑|探险)/i,
      "奇闻探索",
    ],
    [
      /(生活|咖啡|美食|烹饪|旅行|古镇|江南|城市|街头|穿搭|时尚|艺术|电影|音乐|摄影|清晨|夕阳|治愈|日常|情感|书房|茶道|汉服|国风|人物)/i,
      "人文生活",
    ],
  ];
  for (const [re, cat] of rules) {
    if (re.test(s)) return cat;
  }
  return "其他";
}

function fallbackTitleFromPrompt(prompt: string): string {
  const cleaned = prompt
    .replace(/\[[^\]]+\]/g, " ")
    .replace(/（[^）]*运镜[^）]*）/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const firstSentence = cleaned.split(/[。！？!?\n；;]/)[0]?.trim() || cleaned;
  const trimmed = firstSentence.slice(0, 32).trim();
  return trimmed.length >= 4 ? trimmed : `AI 视频作品 · ${cleaned.slice(0, 18) || "精选短片"}`;
}

/**
 * Uses a fast available LLM (with 4.5s timeout + deterministic fallback) to auto-classify
 * the video into one of Prism Discovery's 7 categories and craft a concise title.
 */
export async function classifyAndTitleVideoForDiscovery(
  db: PlatformDatabase,
  prompt: string,
  options?: { manualCategory?: DiscoveryCategory | null; manualTitle?: string | null },
): Promise<{ category: DiscoveryCategory; title: string; autoClassified: boolean }> {
  const fallbackCat = ruleClassifyDiscovery(prompt);
  const fallbackTitle = fallbackTitleFromPrompt(prompt);

  if (options?.manualCategory && options?.manualTitle?.trim()) {
    return {
      category: options.manualCategory,
      title: options.manualTitle.trim().slice(0, 80),
      autoClassified: false,
    };
  }

  let llmCategory: DiscoveryCategory | null = null;
  let llmTitle: string | null = null;

  try {
    const config = await getCommercialConfig(db);
    const enabled = config.models.filter((m) => m.enabled);
    enabled.sort((a, b) => {
      const rank = (id: string) =>
        /gemini-2\.5-flash/i.test(id)
          ? 1
          : /deepseek-v4\.1-flash|deepseek-chat/i.test(id)
            ? 2
            : /gpt-6\.1-sol/i.test(id)
              ? 3
              : /claude-fable/i.test(id)
                ? 4
                : 10;
      return rank(a.modelId) - rank(b.modelId);
    });
    for (const picked of enabled.slice(0, 3)) {
      try {
        const turn = await streamChatCompletion({
          provider: picked.providerId as Provider,
          model: picked.modelId,
          maxRetries: 0,
          signal: AbortSignal.timeout(5000),
          messages: [
            {
              role: "system",
              content:
                `你是「棱视发现」内容分类编辑。请根据用户的 AI 视频画面脚本，从以下 7 个固定分类中选出最贴切的一个：${DISCOVERY_CATEGORIES.join("、")}；并提炼一个 8~24 字的自然中文视频标题（不要带书名号或引号）。仅返回严格 JSON：{"category":"...","title":"..."}`,
            },
            {
              role: "user",
              content: prompt.slice(0, 800),
            },
          ],
        });
        const match = turn.content.match(/\{[\s\S]*\}/);
        if (match) {
          const parsed = JSON.parse(match[0]) as { category?: string; title?: string };
          if (isDiscoveryCategory(parsed.category)) {
            llmCategory = parsed.category;
          }
          if (typeof parsed.title === "string" && parsed.title.trim().length >= 3) {
            llmTitle = parsed.title.trim().replace(/^["'「《“]+|["'」》”]+$/g, "").slice(0, 60);
          }
          if (llmCategory && llmTitle) break;
        }
      } catch {
        // try next fast candidate
      }
    }
  } catch {
    // Silent fast fallback to deterministic classifier
  }

  return {
    category: options?.manualCategory ?? llmCategory ?? fallbackCat,
    title: options?.manualTitle?.trim().slice(0, 80) || llmTitle || fallbackTitle,
    autoClassified: !options?.manualCategory,
  };
}

export async function listVideoDiscoveryPublications(
  db: PlatformDatabase,
  ownerId: string,
  accountId: string | null,
): Promise<Record<string, VideoDiscoveryPublication>> {
  await ensureVideoDiscoveryTable(db);
  try {
    const sql = accountId
      ? `SELECT video_id AS videoId, discovery_post_id AS discoveryPostId,
                discovery_media_id AS discoveryMediaId, title, category,
                auto_classified AS autoClassified, created_at AS createdAt
           FROM video_discovery_publications
          WHERE owner_id = ? OR account_id = ?
          ORDER BY created_at DESC
          LIMIT 200`
      : `SELECT video_id AS videoId, discovery_post_id AS discoveryPostId,
                discovery_media_id AS discoveryMediaId, title, category,
                auto_classified AS autoClassified, created_at AS createdAt
           FROM video_discovery_publications
          WHERE owner_id = ?
          ORDER BY created_at DESC
          LIMIT 200`;
    const stmt = accountId ? db.prepare(sql).bind(ownerId, accountId) : db.prepare(sql).bind(ownerId);
    const { results } = await stmt.all<{
      videoId: string;
      discoveryPostId: string;
      discoveryMediaId: string;
      title: string;
      category: string;
      autoClassified: number | boolean;
      createdAt: string;
    }>();

    const map: Record<string, VideoDiscoveryPublication> = {};
    for (const r of results) {
      map[r.videoId] = {
        videoId: r.videoId,
        discoveryPostId: r.discoveryPostId,
        discoveryMediaId: r.discoveryMediaId,
        title: r.title,
        category: isDiscoveryCategory(r.category) ? r.category : "其他",
        autoClassified: Boolean(r.autoClassified),
        discoveryUrl: discoveryPublicUrl(r.discoveryPostId),
        createdAt: r.createdAt,
      };
    }
    return map;
  } catch {
    return {};
  }
}

export async function publishVideoToDiscovery(
  db: PlatformDatabase,
  params: {
    videoId: string;
    ownerId: string;
    accountId: string;
    authorName: string;
    manualTitle?: string | null;
    manualCategory?: DiscoveryCategory | null;
  },
): Promise<{ publication: VideoDiscoveryPublication; alreadyPublished: boolean }> {
  await ensureVideoDiscoveryTable(db);

  // 1. Check idempotency — prevent duplicate publishing of the same video
  const existing = await db
    .prepare(
      `SELECT video_id AS videoId, discovery_post_id AS discoveryPostId,
              discovery_media_id AS discoveryMediaId, title, category,
              auto_classified AS autoClassified, created_at AS createdAt
         FROM video_discovery_publications
        WHERE video_id = ?
        LIMIT 1`,
    )
    .bind(params.videoId)
    .first<{
      videoId: string;
      discoveryPostId: string;
      discoveryMediaId: string;
      title: string;
      category: string;
      autoClassified: number | boolean;
      createdAt: string;
    }>();

  if (existing) {
    return {
      alreadyPublished: true,
      publication: {
        videoId: existing.videoId,
        discoveryPostId: existing.discoveryPostId,
        discoveryMediaId: existing.discoveryMediaId,
        title: existing.title,
        category: isDiscoveryCategory(existing.category) ? existing.category : "其他",
        autoClassified: Boolean(existing.autoClassified),
        discoveryUrl: discoveryPublicUrl(existing.discoveryPostId),
        createdAt: existing.createdAt,
      },
    };
  }

  // 2. Verify video ownership and ready status
  const videoRow = await db
    .prepare(
      `SELECT id, prompt, model_display_name AS modelDisplayName, resolution, duration,
              file_name AS fileName, file_size AS fileSize, status
         FROM video_generations
        WHERE id = ? AND (owner_id = ? OR account_id = ?)
        LIMIT 1`,
    )
    .bind(params.videoId, params.ownerId, params.accountId)
    .first<{
      id: string;
      prompt: string;
      modelDisplayName: string;
      resolution: string;
      duration: number;
      fileName: string;
      fileSize: number;
      status: string;
    }>();

  if (!videoRow) {
    throw new ApiError(404, "未找到该视频作品或无权发布。");
  }
  if (videoRow.status !== "ready" || !videoRow.fileName) {
    throw new ApiError(400, "视频尚未渲染完成，请待生成完成后再发布到棱视发现。");
  }

  const resolvedFile = resolveGeneratedVideoFile(videoRow.fileName);
  if (!resolvedFile) {
    throw new ApiError(404, "视频文件不存在或已被清理，无法发布。");
  }
  if (resolvedFile.size > MAX_DISCOVERY_VIDEO_BYTES) {
    throw new ApiError(413, "视频文件超过棱视发现 40MB 限制，暂无法直接发布。");
  }

  const sharedSecret = getEcosystemSharedSecret();
  if (!sharedSecret) {
    throw new ApiError(503, "内部协同密钥尚未配置，无法连接棱视发现存储服务。");
  }

  // 3. Auto-classify into Prism Discovery's 7 channels & craft concise title
  const { category, title, autoClassified } = await classifyAndTitleVideoForDiscovery(db, videoRow.prompt, {
    manualCategory: params.manualCategory ?? null,
    manualTitle: params.manualTitle ?? null,
  });

  const discoveryUserId = `lc_${params.accountId}`;
  const authorNameB64 = Buffer.from(params.authorName || "棱创创作者", "utf8").toString("base64");
  const authHeaders: Record<string, string> = {
    "X-LC-Ecosystem-Secret": sharedSecret,
    "X-User-Id": discoveryUserId,
    "X-User-Name-B64": authorNameB64,
  };
  const base = discoveryInternalBase();

  // 4. Upload MP4 binary to co-located prism-discovery-storage
  const mp4Buffer = readFileSync(resolvedFile.fullPath);
  const uploadRes = await fetch(`${base}/api/discovery/uploads`, {
    method: "POST",
    headers: {
      ...authHeaders,
      "Content-Type": "application/octet-stream",
    },
    body: mp4Buffer,
    signal: AbortSignal.timeout(45_000),
  });
  const uploadJson = (await uploadRes.json().catch(() => null)) as { id?: string; error?: string } | null;
  if (!uploadRes.ok || !uploadJson?.id) {
    throw new ApiError(502, uploadJson?.error || `上传视频至棱视发现失败（HTTP ${uploadRes.status}）。`);
  }
  const mediaId = uploadJson.id;

  // 5. Create discovery post with auto-assigned category and video attachment
  const contentBody = `${videoRow.prompt.trim()}\n\n—— 由棱创 AI 视频工坊创作（${videoRow.modelDisplayName} · ${videoRow.resolution} · ${videoRow.duration}s）`;
  const postRes = await fetch(`${base}/api/discovery`, {
    method: "POST",
    headers: {
      ...authHeaders,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      title,
      content: contentBody,
      category,
      media: [mediaId],
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const postJson = (await postRes.json().catch(() => null)) as { id?: string; error?: string } | null;
  if (!postRes.ok || !postJson?.id) {
    throw new ApiError(502, postJson?.error || `发布至棱视发现失败（HTTP ${postRes.status}）。`);
  }

  const nowIso = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO video_discovery_publications
        (video_id, owner_id, account_id, discovery_post_id, discovery_media_id, title, category, auto_classified, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      params.videoId,
      params.ownerId,
      params.accountId,
      postJson.id,
      mediaId,
      title,
      category,
      autoClassified ? 1 : 0,
      nowIso,
    )
    .run();

  // Invalidate local discovery feed cache so WorkspaceNews shows the new video immediately
  invalidatePrismNewsCache();

  return {
    alreadyPublished: false,
    publication: {
      videoId: params.videoId,
      discoveryPostId: postJson.id,
      discoveryMediaId: mediaId,
      title,
      category,
      autoClassified,
      discoveryUrl: discoveryPublicUrl(postJson.id),
      createdAt: nowIso,
    },
  };
}
