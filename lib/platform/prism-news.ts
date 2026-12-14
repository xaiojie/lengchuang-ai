export interface PrismNewsItem {
  id: string;
  title: string;
  summary: string;
  category: string;
  source: string;
  publishedAt: string;
  url: string;
}

export interface PrismNewsDigest {
  items: PrismNewsItem[];
  dailySummary: string | null;
  portalUrl: string;
  fetchedAt: string;
  degraded?: boolean;
}

const NEWS_CACHE_TTL_MS = 90_000;
let cachedDigest: { expiresAt: number; data: PrismNewsDigest } | null = null;

function newsPublicUrl(): string {
  return (process.env.LC_PRISM_NEWS_PUBLIC_URL?.trim() || "https://www.prism-ai.cn/prism_news/").replace(/\/+$/, "/");
}

function newsApiOrigin(): string {
  return (process.env.LC_PRISM_NEWS_API_ORIGIN?.trim() || "https://www.prism-ai.cn/prism_news_v2/api").replace(/\/+$/, "");
}

function pickItemsFromPayload(payload: unknown): PrismNewsItem[] {
  if (!payload || typeof payload !== "object") return [];
  const obj = payload as Record<string, unknown>;
  const candidates =
    (Array.isArray(obj.items) && obj.items) ||
    (Array.isArray(obj.articles) && obj.articles) ||
    (Array.isArray(obj.news) && obj.news) ||
    (Array.isArray(obj.data) && obj.data) ||
    (Array.isArray((obj.data as Record<string, unknown> | undefined)?.items) &&
      ((obj.data as Record<string, unknown>).items as unknown[])) ||
    [];

  const out: PrismNewsItem[] = [];
  for (let i = 0; i < candidates.length && out.length < 18; i += 1) {
    const raw = candidates[i];
    if (!raw || typeof raw !== "object") continue;
    const rec = raw as Record<string, unknown>;
    const title = String(rec.title ?? rec.headline ?? rec.name ?? "").trim();
    if (!title) continue;
    const summary = String(rec.summary ?? rec.description ?? rec.excerpt ?? rec.content ?? "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 220);
    const id = String(rec.id ?? rec._id ?? `news-${i}`);
    const category = String(rec.category ?? rec.topic ?? rec.channel ?? "全球快讯").trim();
    const source = String(rec.source ?? rec.media ?? rec.publisher ?? "棱视资讯").trim();
    const publishedAt = String(rec.publishedAt ?? rec.published_at ?? rec.createdAt ?? rec.time ?? new Date().toISOString());
    const url =
      typeof rec.url === "string" && /^https?:\/\//i.test(rec.url)
        ? rec.url
        : `${newsPublicUrl()}?article=${encodeURIComponent(id)}`;
    out.push({ id, title, summary, category, source, publishedAt, url });
  }
  return out;
}

export async function fetchPrismNewsDigest(options?: {
  query?: string;
  forceRefresh?: boolean;
}): Promise<PrismNewsDigest> {
  const now = Date.now();
  const q = options?.query?.trim().toLowerCase() || "";

  if (!options?.forceRefresh && cachedDigest && cachedDigest.expiresAt > now) {
    if (!q) return cachedDigest.data;
    const filtered = cachedDigest.data.items.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q),
    );
    return { ...cachedDigest.data, items: filtered.length > 0 ? filtered : cachedDigest.data.items.slice(0, 6) };
  }

  const base = newsApiOrigin();
  let items: PrismNewsItem[] = [];
  let dailySummary: string | null = null;

  try {
    const [mediaRes, summaryRes] = await Promise.all([
      fetch(`${base}/global-media`, {
        headers: { Accept: "application/json", "User-Agent": "LengchuangAI-NewsBridge/1.0" },
        signal: AbortSignal.timeout(5500),
      }).catch(() => null),
      fetch(`${base}/global-media/daily-summary`, {
        headers: { Accept: "application/json", "User-Agent": "LengchuangAI-NewsBridge/1.0" },
        signal: AbortSignal.timeout(5500),
      }).catch(() => null),
    ]);

    if (mediaRes?.ok) {
      const json = (await mediaRes.json().catch(() => null)) as unknown;
      items = pickItemsFromPayload(json);
    }
    if (summaryRes?.ok) {
      const json = (await summaryRes.json().catch(() => null)) as Record<string, unknown> | null;
      const summaryText =
        typeof json?.summary === "string"
          ? json.summary
          : typeof json?.content === "string"
            ? json.content
            : typeof (json?.data as Record<string, unknown> | undefined)?.summary === "string"
              ? String((json?.data as Record<string, unknown>).summary)
              : null;
      dailySummary = summaryText ? summaryText.trim().slice(0, 1200) : null;
      if (items.length === 0) {
        items = pickItemsFromPayload(json);
      }
    }
  } catch {
    // Graceful degradation
  }

  const result: PrismNewsDigest = {
    items,
    dailySummary,
    portalUrl: newsPublicUrl(),
    fetchedAt: new Date(now).toISOString(),
    degraded: items.length === 0 && !dailySummary,
  };

  if (!result.degraded) {
    cachedDigest = { expiresAt: now + NEWS_CACHE_TTL_MS, data: result };
  }

  if (q && result.items.length > 0) {
    const filtered = result.items.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q),
    );
    return { ...result, items: filtered.length > 0 ? filtered : result.items.slice(0, 6) };
  }
  return result;
}
