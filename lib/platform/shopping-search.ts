export interface MallProductItem {
  sku: string;
  name: string;
  category: string;
  priceCents: number;
  priceYuan: string;
  stock: number | null;
  sizes: string[];
  imageUrl: string | null;
  productUrl: string;
  source: "prism_mall";
}

export interface ExternalCompareOffer {
  platform: "jd" | "taobao";
  platformLabel: string;
  title: string;
  priceText: string;
  priceType: "official_api" | "deal_reference" | "search_entry";
  priceNote: string;
  url: string;
  merchant?: string;
}

export interface ShoppingCompareResult {
  query: string;
  shippingCents: number;
  mallItems: MallProductItem[];
  jdOffers: ExternalCompareOffer[];
  taobaoOffers: ExternalCompareOffer[];
  compareMode: "union_api" | "web_reference";
  disclaimer: string;
  fetchedAt: string;
}

function mallInternalBase(): string {
  return (process.env.LC_MALL_INTERNAL_ORIGIN?.trim() || "http://172.17.0.1:6116").replace(/\/+$/, "");
}

function mallPublicOrigin(): string {
  return (process.env.LC_MALL_PUBLIC_ORIGIN?.trim() || "https://www.prism-ai.cn/mall").replace(/\/+$/, "");
}

async function fetchMallJson<T>(path: string, timeoutMs = 6000): Promise<T | null> {
  const candidates = [
    `${mallInternalBase()}${path}`,
    `${mallPublicOrigin()}/api${path}`,
  ];
  for (const url of candidates) {
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "LengchuangAI-MallBridge/1.0" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) continue;
      return (await res.json()) as T;
    } catch {
      // Try fallback URL (useful during local Mac dev when 172.17.0.1:6116 is unreachable)
    }
  }
  return null;
}

function normalizeMallProduct(raw: Record<string, unknown>): MallProductItem {
  const sku = String(raw.sku ?? raw.code ?? raw.id ?? "").trim();
  const name = String(raw.name ?? raw.title ?? "棱创严选商品").trim();
  const category = String(raw.category ?? raw.category_path ?? raw.cat ?? "严选").trim();
  const rawPrice = Number(raw.price_cents ?? raw.priceCents ?? raw.price ?? 0);
  const priceCents = Number.isFinite(rawPrice) ? Math.max(0, Math.round(rawPrice)) : 0;
  const stockRaw = raw.stock;
  const stock = typeof stockRaw === "number" && Number.isFinite(stockRaw) ? stockRaw : null;
  const sizes = Array.isArray(raw.sizes) ? raw.sizes.map((s) => String(s)).filter(Boolean) : [];
  const rawImg =
    typeof raw.image === "string"
      ? raw.image
      : typeof raw.image_url === "string"
        ? raw.image_url
        : Array.isArray(raw.images) && typeof raw.images[0] === "string"
          ? raw.images[0]
          : null;
  let imageUrl: string | null = rawImg;
  if (imageUrl && !/^https?:\/\//i.test(imageUrl)) {
    imageUrl = imageUrl.startsWith("/") ? `https://www.prism-ai.cn${imageUrl}` : `${mallPublicOrigin()}/${imageUrl}`;
  }
  const rawUrl = typeof raw.url === "string" && raw.url ? raw.url : `${mallPublicOrigin()}/?sku=${encodeURIComponent(sku)}`;
  const productUrl = /^https?:\/\//i.test(rawUrl)
    ? rawUrl
    : `https://www.prism-ai.cn${rawUrl.startsWith("/") ? rawUrl : `/mall/${rawUrl}`}`;

  return {
    sku,
    name,
    category,
    priceCents,
    priceYuan: (priceCents / 100).toFixed(2),
    stock,
    sizes,
    imageUrl,
    productUrl,
    source: "prism_mall",
  };
}

export async function searchPrismMallProducts(params: {
  q?: string;
  category?: string;
  limit?: number;
  offset?: number;
  inStock?: boolean;
}): Promise<{ items: MallProductItem[]; total: number; shippingCents: number }> {
  const qs = new URLSearchParams();
  if (params.q?.trim()) qs.set("q", params.q.trim());
  if (params.category?.trim()) qs.set("category", params.category.trim());
  qs.set("limit", String(Math.min(Math.max(params.limit ?? 12, 1), 40)));
  if (params.offset && params.offset > 0) qs.set("offset", String(params.offset));
  if (params.inStock) qs.set("in_stock", "1");

  const [listData, shipData] = await Promise.all([
    fetchMallJson<Record<string, unknown>>(`/agent/products?${qs.toString()}`),
    fetchMallJson<Record<string, unknown>>("/agent/shipping", 3000),
  ]);

  const rawItems = Array.isArray(listData?.items)
    ? listData.items
    : Array.isArray(listData?.products)
      ? listData.products
      : Array.isArray(listData)
        ? listData
        : [];
  const items = rawItems
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"))
    .map(normalizeMallProduct);
  const total = Number(listData?.total ?? items.length) || items.length;
  const shippingCents = Number(shipData?.shipping_cents ?? shipData?.amount_cents ?? 0) || 0;

  return { items, total, shippingCents };
}

export async function listPrismMallCategories(): Promise<Array<{ name: string; count: number }>> {
  const data = await fetchMallJson<Record<string, unknown>>("/agent/categories");
  const raw = Array.isArray(data?.categories) ? data.categories : Array.isArray(data) ? data : [];
  return raw
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"))
    .map((entry) => ({
      name: String(entry.name ?? entry.path ?? entry.category ?? "").trim(),
      count: Number(entry.count ?? 0) || 0,
    }))
    .filter((c) => Boolean(c.name));
}

function cleanHtml(text: string): string {
  return text
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Lightweight public deal aggregator (SMZDM search) for JD/Taobao reference prices.
 * Never scrapes anti-bot protected jd.com/taobao.com item pages directly.
 */
async function fetchSmzdmReferenceOffers(query: string): Promise<{
  jd: ExternalCompareOffer[];
  taobao: ExternalCompareOffer[];
}> {
  const jd: ExternalCompareOffer[] = [];
  const taobao: ExternalCompareOffer[] = [];
  try {
    const url = `https://search.smzdm.com/?c=home&s=${encodeURIComponent(query)}&v=b`;
    const res = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "zh-CN,zh;q=0.9",
      },
      signal: AbortSignal.timeout(5500),
    });
    if (!res.ok) return { jd, taobao };
    const html = await res.text();
    const blocks = html.split('<li class="feed-row-wide').slice(1, 20);
    for (const block of blocks) {
      const titleMatch = block.match(/class="feed-block-title"[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
      if (!titleMatch) continue;
      let href = titleMatch[1].trim();
      if (href.startsWith("//")) href = `https:${href}`;
      const title = cleanHtml(titleMatch[2]);
      if (!title) continue;
      const priceMatch = block.match(/class="z-highlight"[^>]*>([\s\S]*?)<\/div>|class="z-highlight"[^>]*>([\s\S]*?)<\/a>/i);
      const priceText = cleanHtml(priceMatch?.[1] || priceMatch?.[2] || "见爆料页");
      const mallMatch = block.match(/class="feed-block-extras"[\s\S]*?<span[^>]*>([\s\S]*?)<\/span>/i);
      const merchant = cleanHtml(mallMatch?.[1] || "");
      const combined = `${merchant} ${block.slice(0, 1200)}`;
      if (/京东|JD\.com/i.test(combined) && jd.length < 4) {
        jd.push({
          platform: "jd",
          platformLabel: "京东",
          title: title.slice(0, 72),
          priceText: priceText.slice(0, 28) || "见爆料页",
          priceType: "deal_reference",
          priceNote: "全网爆料参考价（实际以下单页为准）",
          url: href,
          merchant: merchant || "京东",
        });
      } else if (/天猫|淘宝|Taobao|Tmall/i.test(combined) && taobao.length < 4) {
        taobao.push({
          platform: "taobao",
          platformLabel: "淘宝/天猫",
          title: title.slice(0, 72),
          priceText: priceText.slice(0, 28) || "见爆料页",
          priceType: "deal_reference",
          priceNote: "全网爆料参考价（实际以下单页为准）",
          url: href,
          merchant: merchant || "淘宝/天猫",
        });
      }
      if (jd.length >= 4 && taobao.length >= 4) break;
    }
  } catch {
    // Graceful fallback to search links below
  }
  return { jd, taobao };
}

/**
 * Optional Bocha Web Search adapter if LC_BOCHA_API_KEY is configured.
 */
async function fetchBochaShoppingOffers(query: string): Promise<{
  jd: ExternalCompareOffer[];
  taobao: ExternalCompareOffer[];
}> {
  const apiKey = process.env.LC_BOCHA_API_KEY?.trim();
  const jd: ExternalCompareOffer[] = [];
  const taobao: ExternalCompareOffer[] = [];
  if (!apiKey) return { jd, taobao };
  try {
    const res = await fetch("https://api.bochaai.com/v1/web-search", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: `${query} 价格 京东 OR 淘宝 OR 天猫`,
        count: 8,
        summary: false,
      }),
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return { jd, taobao };
    const data = (await res.json()) as {
      data?: { webPages?: { value?: Array<{ name?: string; url?: string; snippet?: string }> } };
    };
    const items = data.data?.webPages?.value ?? [];
    for (const item of items) {
      const url = item.url || "";
      const name = (item.name || "").trim();
      const snippet = (item.snippet || "").trim();
      if (!url || !name) continue;
      const priceHit = `${name} ${snippet}`.match(/(?:¥|￥)\s?\d+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?\s?元/);
      const priceText = priceHit ? priceHit[0].replace(/\s+/g, "") : "点击查实时价";
      if (/jd\.com/i.test(url) && jd.length < 4) {
        jd.push({
          platform: "jd",
          platformLabel: "京东",
          title: name.slice(0, 72),
          priceText,
          priceType: "deal_reference",
          priceNote: "全网检索参考价",
          url,
          merchant: "京东",
        });
      } else if (/(?:taobao|tmall)\.com/i.test(url) && taobao.length < 4) {
        taobao.push({
          platform: "taobao",
          platformLabel: "淘宝/天猫",
          title: name.slice(0, 72),
          priceText,
          priceType: "deal_reference",
          priceNote: "全网检索参考价",
          url,
          merchant: /tmall\.com/i.test(url) ? "天猫" : "淘宝",
        });
      }
    }
  } catch {
    // ignore
  }
  return { jd, taobao };
}

export async function compareShoppingAcrossPlatforms(rawQuery: string): Promise<ShoppingCompareResult> {
  const query = rawQuery.trim().slice(0, 80);
  const [mallExact, smzdm, bocha] = await Promise.all([
    searchPrismMallProducts({ q: query, limit: 6 }),
    fetchSmzdmReferenceOffers(query),
    fetchBochaShoppingOffers(query),
  ]);

  let mallResult = mallExact;
  // If exact multi-word phrase had 0 hits in Prism Mall, try a broader trailing category keyword (last 2-3 chars)
  if (mallResult.items.length === 0 && query.length >= 4) {
    const shortKeyword = query.slice(-3);
    const broader = await searchPrismMallProducts({ q: shortKeyword, limit: 6 });
    if (broader.items.length > 0) {
      mallResult = broader;
    } else {
      const twoChar = query.slice(-2);
      const broader2 = await searchPrismMallProducts({ q: twoChar, limit: 6 });
      if (broader2.items.length > 0) mallResult = broader2;
    }
  }

  const jdOffers: ExternalCompareOffer[] = [...bocha.jd, ...smzdm.jd].slice(0, 4);
  const taobaoOffers: ExternalCompareOffer[] = [...bocha.taobao, ...smzdm.taobao].slice(0, 4);

  // Always provide direct compliant search links as transparent fallback when external deals are scarce
  if (jdOffers.length === 0) {
    jdOffers.push({
      platform: "jd",
      platformLabel: "京东",
      title: `京东搜索「${query}」自营与旗舰店实时报价`,
      priceText: "实时价见京东页",
      priceType: "search_entry",
      priceNote: "京东商品页有人机校验，点击直达官方实时检索",
      url: `https://search.jd.com/Search?keyword=${encodeURIComponent(query)}&enc=utf-8`,
      merchant: "京东搜索",
    });
  }
  if (taobaoOffers.length === 0) {
    taobaoOffers.push({
      platform: "taobao",
      platformLabel: "淘宝/天猫",
      title: `淘宝/天猫搜索「${query}」同款实时报价`,
      priceText: "实时价见淘宝页",
      priceType: "search_entry",
      priceNote: "点击直达淘宝官方实时搜索结果比价",
      url: `https://s.taobao.com/search?q=${encodeURIComponent(query)}`,
      merchant: "淘宝搜索",
    });
  }

  return {
    query,
    shippingCents: mallResult.shippingCents,
    mallItems: mallResult.items,
    jdOffers,
    taobaoOffers,
    compareMode: "web_reference",
    disclaimer:
      "棱创商城展示为实时真实库存与售价（支持站内免登下单）；京东/淘宝为全网公开导购参考价或官方搜索入口，最终价格与发货地请以下单页为准。",
    fetchedAt: new Date().toISOString(),
  };
}
