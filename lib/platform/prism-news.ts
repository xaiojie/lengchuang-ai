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
  categories: string[];
  dailySummary: string | null;
  portalUrl: string;
  fetchedAt: string;
  degraded?: boolean;
}

const NEWS_CACHE_TTL_MS = 60_000;
let cachedDigest: { expiresAt: number; data: PrismNewsDigest } | null = null;

export function invalidatePrismNewsCache(): void {
  cachedDigest = null;
}

function newsPublicUrl(): string {
  return (process.env.LC_PRISM_NEWS_PUBLIC_URL?.trim() || "https://www.prism-ai.cn/prism_news/").replace(/\/+$/, "/");
}

function discoveryEndpoints(): string[] {
  const configured = process.env.LC_PRISM_NEWS_DISCOVERY_ORIGIN?.trim();
  const list = [
    configured ? `${configured.replace(/\/+$/, "")}/api/discovery` : "http://172.17.0.1:8892/api/discovery",
    "https://www.prism-ai.cn/prism_news/api/discovery",
  ];
  return Array.from(new Set(list));
}

function cleanText(raw: unknown, maxLen: number): string {
  return String(raw ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function normalizeDiscoveryItems(payload: unknown): { items: PrismNewsItem[]; categories: string[] } {
  if (!payload || typeof payload !== "object") return { items: [], categories: [] };
  const obj = payload as Record<string, unknown>;
  const categories = Array.isArray(obj.categories)
    ? obj.categories.map((c) => String(c).trim()).filter(Boolean)
    : [];
  const rawList = Array.isArray(obj.items) ? obj.items : [];
  const portal = newsPublicUrl();
  const items: PrismNewsItem[] = [];

  for (let i = 0; i < rawList.length && items.length < 30; i += 1) {
    const raw = rawList[i];
    if (!raw || typeof raw !== "object") continue;
    const rec = raw as Record<string, unknown>;
    const title = cleanText(rec.title ?? rec.headline, 140);
    if (!title) continue;
    const rawContent = cleanText(rec.summary ?? rec.content ?? rec.description, 260);
    const summary = rawContent.startsWith(title) ? rawContent.slice(title.length).trim() || rawContent : rawContent;
    const id = String(rec.id ?? `news-${i}`);
    const category = cleanText(rec.category ?? rec.topic ?? "精选快讯", 24) || "精选快讯";
    const source = cleanText(rec.author_name ?? rec.source ?? "棱视精选", 32) || "棱视精选";
    const publishedAt = String(rec.created_at ?? rec.publishedAt ?? new Date().toISOString());
    const url =
      typeof rec.url === "string" && /^https?:\/\//i.test(rec.url)
        ? rec.url
        : `${portal}?discovery=${encodeURIComponent(id)}`;
    items.push({ id, title, summary, category, source, publishedAt, url });
  }

  return { items, categories };
}

export async function fetchPrismNewsDigest(options?: {
  query?: string;
  category?: string;
  forceRefresh?: boolean;
}): Promise<PrismNewsDigest> {
  const now = Date.now();
  const q = options?.query?.trim().toLowerCase() || "";
  const cat = options?.category?.trim() || "";

  let baseData: PrismNewsDigest | null = null;
  if (!options?.forceRefresh && cachedDigest && cachedDigest.expiresAt > now) {
    baseData = cachedDigest.data;
  }

  if (!baseData) {
    let items: PrismNewsItem[] = [];
    let categories: string[] = [];

    for (const url of discoveryEndpoints()) {
      try {
        const res = await fetch(url, {
          headers: { Accept: "application/json", "User-Agent": "LengchuangAI-NewsBridge/1.0" },
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) continue;
        const json = (await res.json().catch(() => null)) as unknown;
        const parsed = normalizeDiscoveryItems(json);
        if (parsed.items.length > 0) {
          items = parsed.items;
          categories = parsed.categories;
          break;
        }
      } catch {
        // try next endpoint
      }
    }

    const dailySummary =
      items.length > 0
        ? `棱视资讯当前共聚合 ${items.length} 条精选热点，覆盖 ${categories.slice(0, 5).join("、") || "全球焦点"}。头条关注：${items
            .slice(0, 3)
            .map((it) => `「${it.title}」`)
            .join("；")}。`
        : null;

    baseData = {
      items,
      categories,
      dailySummary,
      portalUrl: newsPublicUrl(),
      fetchedAt: new Date(now).toISOString(),
      degraded: items.length === 0,
    };

    if (!baseData.degraded) {
      cachedDigest = { expiresAt: now + NEWS_CACHE_TTL_MS, data: baseData };
    }
  }

  let filtered = baseData.items;
  if (cat) {
    filtered = filtered.filter((item) => item.category === cat);
  }
  if (q) {
    const matched = filtered.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q),
    );
    if (matched.length > 0) filtered = matched;
  }

  return { ...baseData, items: filtered };
}
