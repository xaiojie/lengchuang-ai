import { createHash } from "node:crypto";
import type { PlatformDatabase } from "@/db";
import { streamChatCompletion } from "@/lib/agent/llm-client";
import type { Provider } from "@/lib/models";
import { getCommercialConfig } from "./commercial-config";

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
  platform: "jd" | "taobao" | "pdd";
  platformLabel: string;
  title: string;
  priceText: string;
  originalPriceText?: string;
  couponText?: string;
  imageUrl?: string | null;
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
  pddOffers: ExternalCompareOffer[];
  compareMode: "union_api" | "hybrid" | "web_reference";
  unionStatus: {
    jdConfigured: boolean;
    taobaoConfigured: boolean;
    pddConfigured: boolean;
  };
  disclaimer: string;
  fetchedAt: string;
}

export interface ParsedShoppingIntent {
  rawInput: string;
  keyword: string;
  fallbackKeywords: string[];
  budgetMaxYuan: number | null;
  preferences: string[];
}

export interface AiShopCompareResult extends ShoppingCompareResult {
  intent: ParsedShoppingIntent;
  aiAdvice: string;
}

const PERIPHERAL_ITEM_RE =
  /(湿巾|干洗剂|清洗剂|清洁剂|洗涤剂|洗衣液|去污|除渍|护理剂|护理喷雾|防水喷雾|洗衣袋|护洗袋|洗护袋|网袋|收纳袋|收纳箱|收纳包|压缩袋|防尘罩|防尘袋|挂衣袋|真空袋|拍打神器|晒棉拍|除尘掸|粘毛器|修补贴|补丁|贴布|拉链头|拉链配件|修复配件|纽扣|暗扣|按扣|辅料|面料|布料|防绒布|衣壳|衣皮|半成品|九成品|充绒|补绒|翻新|改衣|改造加工|洗衣服务|干洗服务|洗鞋服务|上门干洗|手机壳|保护壳|保护套|钢化膜|贴膜|镜头膜|防尘塞|表带|替芯)/i;

const PERIPHERAL_CATEGORY_RE =
  /(收纳整理|家庭\/个人清洁|洗护清洁剂|个性定制|设计服务|生活服务|面料辅料|缝纫|洗晒用品|衣物清洁)/i;

const MAIN_APPAREL_OR_DEVICE_RE =
  /(羽绒服|冲锋衣|大衣|风衣|棉服|棉衣|毛衣|羊绒衫|卫衣|外套|夹克|西装|裤子|牛仔裤|休闲裤|西装裤|连衣裙|运动鞋|跑鞋|板鞋|靴子|手机|平板|笔记本|电脑|显示器|相机)/i;

const KIDS_QUERY_RE = /(童|儿童|宝宝|婴儿|男童|女童|中大童|幼童)/i;
const KIDS_ITEM_RE = /(童装|儿童|宝宝|婴儿|男童|女童|幼童|小童|中大童)/i;

function shouldFilterPeripheral(
  userQueryContext: string,
  itemTitle: string,
  itemCategory = "",
): boolean {
  // Never filter if the user explicitly asked for a peripheral/cleaning/storage/repair item
  if (PERIPHERAL_ITEM_RE.test(userQueryContext)) return false;
  if (PERIPHERAL_ITEM_RE.test(itemTitle)) return true;
  if (MAIN_APPAREL_OR_DEVICE_RE.test(userQueryContext) && itemCategory && PERIPHERAL_CATEGORY_RE.test(itemCategory)) {
    return true;
  }
  return false;
}

function inferMinMainProductPrice(query: string, userContext: string, budgetMaxYuan?: number | null): number {
  if (PERIPHERAL_ITEM_RE.test(userContext)) return 0;
  let floor = 0;
  if (/(羽绒服|冲锋衣|大衣|羊绒衫|皮衣)/.test(query)) floor = 45;
  else if (/(手机|平板|笔记本|电脑|显示器|相机)/.test(query)) floor = 199;
  else if (/(棉服|棉衣|外套|夹克|风衣|西装|运动鞋|跑鞋|靴子)/.test(query)) floor = 29;
  if (floor > 0 && budgetMaxYuan && budgetMaxYuan > 0 && budgetMaxYuan < floor * 1.4) {
    return Math.max(1, Math.floor(budgetMaxYuan * 0.4));
  }
  return floor;
}

export function cleanShoppingKeyword(raw: string): string {
  return raw
    .replace(/[（(][^）)]{0,24}(?:预算|以内|以下|左右|\d+\s*(?:元|块|rmb))[^）)]*[）)]/gi, " ")
    .replace(/(?:预算\s*\d{1,5}\s*(?:元|块|rmb)?|\d{1,5}\s*(?:元|块|rmb)?\s*(?:以内|以下|左右|预算)|(?<=\s|^)\d{2,5}\s*(?:元|块|rmb))/gi, " ")
    .replace(/(?:我想|我要|帮我|麻烦|请问|能不能)?(?:买|购买|入手|挑|选|找|搜|查|推荐|来)(?:一|几|两)?(?:件|条|双|套|只|支|瓶|盒|袋|台|部|本|款|个|点)(?=\S)/gi, " ")
    .replace(
      /(请|帮我|我想|我要|找一下|查一下|搜一下|检索|查询|推荐|购买|买|下单|对比|比较|比价|适合|送人|送爸妈|送朋友|家里用|办公室用|性价比高|便宜|好用|京东|淘宝|天猫|拼多多|棱创商城|棱创|商城|现货|商品|参考价|价格|多少钱|链接|网址|最优|最佳|建议|方案|以及|或者|同时|顺便|看看|的|一款|几款|一件|一条|一双|一套|[？?，,。！!、：:；;「」“”"'《》()（）])/gi,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:一|几|两)?(?:件|条|双|套|只|台|部|款)\s*/i, "")
    .replace(/(?:成衣|整机|本体)$/i, "")
    .trim();
}

function mallInternalBase(): string {
  return (process.env.LC_MALL_INTERNAL_ORIGIN?.trim() || "http://172.17.0.1:6116").replace(/\/+$/, "");
}

function mallPublicOrigin(): string {
  return (process.env.LC_MALL_PUBLIC_ORIGIN?.trim() || "https://www.prism-ai.cn/mall").replace(/\/+$/, "");
}

function md5Upper(input: string): string {
  return createHash("md5").update(input, "utf8").digest("hex").toUpperCase();
}

function formatChinaTimestamp(date = new Date()): string {
  // Format as YYYY-MM-DD HH:mm:ss in Asia/Shanghai (UTC+8) required by JD & Taobao Union APIs
  const cn = new Date(date.getTime() + 8 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${cn.getUTCFullYear()}-${pad(cn.getUTCMonth() + 1)}-${pad(cn.getUTCDate())} ${pad(cn.getUTCHours())}:${pad(cn.getUTCMinutes())}:${pad(cn.getUTCSeconds())}`;
}

function signTopOrJdParams(params: Record<string, string>, appSecret: string): string {
  const keys = Object.keys(params).sort();
  let joined = appSecret;
  for (const k of keys) {
    if (params[k] !== undefined && params[k] !== "") {
      joined += `${k}${params[k]}`;
    }
  }
  joined += appSecret;
  return md5Upper(joined);
}

async function fetchMallJson<T>(path: string, timeoutMs = 6000): Promise<T | null> {
  const candidates = [`${mallInternalBase()}${path}`, `${mallPublicOrigin()}/api${path}`];
  for (const url of candidates) {
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "LengchuangAI-MallBridge/1.0" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) continue;
      return (await res.json()) as T;
    } catch {
      // Fallback to public URL during local dev
    }
  }
  return null;
}

function normalizeMallProduct(raw: Record<string, unknown>): MallProductItem {
  const sku = String(raw.sku ?? raw.code ?? raw.id ?? "").trim();
  const name = String(raw.name ?? raw.title ?? "棱创严选商品").trim();
  const rawCat = raw.category ?? raw.category_path ?? raw.cat ?? "严选";
  const category = Array.isArray(rawCat) ? rawCat.map((c) => String(c)).join(" / ") : String(rawCat).trim();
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
  const rawUrl =
    typeof raw.url === "string" && raw.url ? raw.url : `${mallPublicOrigin()}/?sku=${encodeURIComponent(sku)}`;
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

// ---------------------------------------------------------------------------
// 1. Official JD Union API (京东联盟 jd.union.open.goods.query)
//    Env: LC_JD_UNION_APP_KEY, LC_JD_UNION_APP_SECRET, [LC_JD_UNION_API_URL]
// ---------------------------------------------------------------------------
export function isJdUnionConfigured(): boolean {
  const official = Boolean(process.env.LC_JD_UNION_APP_KEY?.trim() && process.env.LC_JD_UNION_APP_SECRET?.trim());
  const zheJd = Boolean(process.env.LC_ZHE_APPKEY?.trim() && process.env.LC_ZHE_JD_UNION_ID?.trim());
  const hjkJd = Boolean(process.env.LC_HAOJINGKE_APIKEY?.trim());
  return official || zheJd || hjkJd;
}

export function isPddUnionConfigured(): boolean {
  const official = Boolean(process.env.LC_PDD_CLIENT_ID?.trim() && process.env.LC_PDD_CLIENT_SECRET?.trim());
  const hjkPdd = Boolean(process.env.LC_HAOJINGKE_APIKEY?.trim());
  return official || hjkPdd;
}

async function fetchJdUnionOffers(query: string, budgetMaxYuan?: number | null): Promise<ExternalCompareOffer[]> {
  // 1A. ZheTaoKe JD Union gateway (only requires LC_ZHE_APPKEY + LC_ZHE_JD_UNION_ID)
  const zheKey = process.env.LC_ZHE_APPKEY?.trim();
  const zheJdUnionId = process.env.LC_ZHE_JD_UNION_ID?.trim();
  if (zheKey && zheJdUnionId) {
    try {
      const qs = new URLSearchParams({
        appkey: zheKey,
        unionId: zheJdUnionId,
        keyword: query,
        pageIndex: "1",
        pageSize: "6",
        sortName: "inOrderCount30Days",
        sort: "desc",
      });
      if (budgetMaxYuan && budgetMaxYuan > 0) qs.set("priceTo", String(Math.round(budgetMaxYuan)));
      const res = await fetch(`https://api.zhetaoke.com:10001/api/open_jing_union_open_goods_query.ashx?${qs.toString()}`, {
        signal: AbortSignal.timeout(6500),
      });
      if (res.ok) {
        const outer = (await res.json()) as Record<string, unknown>;
        const respWrap = (outer.jd_union_open_goods_query_response ||
          outer.jd_union_open_goods_query_responce) as { result?: string; queryResult?: string } | undefined;
        const innerStr = respWrap?.result || respWrap?.queryResult;
        if (innerStr) {
          const inner = JSON.parse(innerStr) as {
            data?: Array<{
              skuId?: number | string;
              skuName?: string;
              materialUrl?: string;
              priceInfo?: { price?: number; lowestPrice?: number; lowestCouponPrice?: number };
              shopInfo?: { shopName?: string };
              imageInfo?: { imageList?: Array<{ url?: string }> };
              couponInfo?: { couponList?: Array<{ discount?: number }> };
            }>;
          };
          const offers: ExternalCompareOffer[] = [];
          for (const item of (inner.data ?? []).slice(0, 5)) {
            const title = (item.skuName || "").trim();
            if (!title) continue;
            const finalPrice =
              item.priceInfo?.lowestCouponPrice ?? item.priceInfo?.lowestPrice ?? item.priceInfo?.price ?? null;
            const origPrice = item.priceInfo?.price ?? null;
            const coupon = item.couponInfo?.couponList?.[0];
            const rawUrl = (item.materialUrl || "").trim();
            const url = rawUrl
              ? /^https?:\/\//i.test(rawUrl)
                ? rawUrl
                : `https://${rawUrl}`
              : item.skuId
                ? `https://item.jd.com/${item.skuId}.html`
                : `https://search.jd.com/Search?keyword=${encodeURIComponent(query)}`;
            offers.push({
              platform: "jd",
              platformLabel: "京东联盟",
              title: title.slice(0, 76),
              priceText: finalPrice !== null ? `¥${Number(finalPrice).toFixed(2)}` : "见商品页",
              originalPriceText:
                origPrice !== null && finalPrice !== null && origPrice > finalPrice
                  ? `¥${Number(origPrice).toFixed(2)}`
                  : undefined,
              couponText: coupon?.discount ? `领 ¥${coupon.discount} 券` : undefined,
              imageUrl: item.imageInfo?.imageList?.[0]?.url || null,
              priceType: "official_api",
              priceNote: "京东联盟官方实时价",
              url,
              merchant: item.shopInfo?.shopName || "京东自营/旗舰店",
            });
          }
          if (offers.length > 0) return offers;
        }
      }
    } catch {
      // fall through to official JD Union direct call
    }
  }

  // 1B. HaoJingKe (好京客 / 蚂蚁星球) JD aggregator API (LC_HAOJINGKE_APIKEY)
  const hjkKey = process.env.LC_HAOJINGKE_APIKEY?.trim();
  if (hjkKey) {
    try {
      const qs = new URLSearchParams({
        apikey: hjkKey,
        keyword: query,
        page: "1",
        pageSize: "12",
        iscoupon: "0",
      });
      if (budgetMaxYuan && budgetMaxYuan > 0) qs.set("maxprice", String(Math.round(budgetMaxYuan)));
      const res = await fetch(`http://api-gw.haojingke.com/index.php/v1/api/jd/goodslist?${qs.toString()}`, {
        signal: AbortSignal.timeout(6500),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          data?: {
            data?: Array<{
              goods_id?: string | number;
              goods_name?: string;
              skuName?: string;
              price?: string | number;
              price_after?: string | number;
              discount?: string | number;
              picurl?: string;
              shopname?: string;
              materialUrl?: string;
            }>;
          };
        };
        const rows = Array.isArray(json.data?.data) ? json.data!.data : [];
        const offers: ExternalCompareOffer[] = [];
        for (const item of rows.slice(0, 5)) {
          const title = String(item.goods_name || item.skuName || "").trim();
          if (!title) continue;
          const after = Number(item.price_after || item.price || 0);
          const orig = Number(item.price || 0);
          const disc = Number(item.discount || 0);
          const rawUrl = (item.materialUrl || "").trim();
          const url = rawUrl
            ? /^https?:\/\//i.test(rawUrl)
              ? rawUrl
              : `https://${rawUrl}`
            : item.goods_id
              ? `https://item.jd.com/${item.goods_id}.html`
              : `https://search.jd.com/Search?keyword=${encodeURIComponent(query)}`;
          offers.push({
            platform: "jd",
            platformLabel: "京东联盟",
            title: title.slice(0, 76),
            priceText: after > 0 ? `¥${after.toFixed(2)}` : "见商品页",
            originalPriceText: orig > after && after > 0 ? `¥${orig.toFixed(2)}` : undefined,
            couponText: disc > 0 ? `领 ¥${disc} 券` : undefined,
            imageUrl: item.picurl || null,
            priceType: "official_api",
            priceNote: "京东联盟实时券后价",
            url,
            merchant: item.shopname || "京东自营/旗舰店",
          });
        }
        if (offers.length > 0) return offers;
      }
    } catch {
      // fall through to direct JD Union API
    }
  }

  // 1C. Direct Official JD Union API
  const appKey = process.env.LC_JD_UNION_APP_KEY?.trim();
  const appSecret = process.env.LC_JD_UNION_APP_SECRET?.trim();
  if (!appKey || !appSecret) return [];

  const endpoint = process.env.LC_JD_UNION_API_URL?.trim() || "https://api.jd.com/routerjson";
  const goodsReq: Record<string, unknown> = {
    keyword: query,
    pageIndex: 1,
    pageSize: 6,
    sortName: "inOrderCount30Days",
    sort: "desc",
  };
  if (budgetMaxYuan && budgetMaxYuan > 0) {
    goodsReq.priceTo = budgetMaxYuan;
  }

  const sysParams: Record<string, string> = {
    method: "jd.union.open.goods.query",
    app_key: appKey,
    timestamp: formatChinaTimestamp(),
    format: "json",
    v: "1.0",
    sign_method: "md5",
    "360buy_param_json": JSON.stringify({ goodsReqDTO: goodsReq }),
  };
  sysParams.sign = signTopOrJdParams(sysParams, appSecret);

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
      body: new URLSearchParams(sysParams).toString(),
      signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as Record<string, unknown>;
    const respWrap = json.jd_union_open_goods_query_responce as { queryResult?: string } | undefined;
    if (!respWrap?.queryResult) return [];
    const inner = JSON.parse(respWrap.queryResult) as {
      data?: Array<{
        skuId?: number | string;
        skuName?: string;
        materialUrl?: string;
        priceInfo?: { price?: number; lowestPrice?: number; lowestCouponPrice?: number };
        shopInfo?: { shopName?: string };
        imageInfo?: { imageList?: Array<{ url?: string }> };
        couponInfo?: { couponList?: Array<{ discount?: number; quota?: number }> };
      }>;
    };
    const list = Array.isArray(inner.data) ? inner.data : [];
    const offers: ExternalCompareOffer[] = [];
    for (const item of list.slice(0, 5)) {
      const title = (item.skuName || "").trim();
      if (!title) continue;
      const finalPrice =
        item.priceInfo?.lowestCouponPrice ?? item.priceInfo?.lowestPrice ?? item.priceInfo?.price ?? null;
      const origPrice = item.priceInfo?.price ?? null;
      const coupon = item.couponInfo?.couponList?.[0];
      const rawUrl = (item.materialUrl || "").trim();
      const url = rawUrl
        ? /^https?:\/\//i.test(rawUrl)
          ? rawUrl
          : `https://${rawUrl}`
        : item.skuId
          ? `https://item.jd.com/${item.skuId}.html`
          : `https://search.jd.com/Search?keyword=${encodeURIComponent(query)}`;
      offers.push({
        platform: "jd",
        platformLabel: "京东联盟",
        title: title.slice(0, 76),
        priceText: finalPrice !== null ? `¥${Number(finalPrice).toFixed(2)}` : "见商品页",
        originalPriceText:
          origPrice !== null && finalPrice !== null && origPrice > finalPrice
            ? `¥${Number(origPrice).toFixed(2)}`
            : undefined,
        couponText: coupon?.discount ? `领 ¥${coupon.discount} 券` : undefined,
        imageUrl: item.imageInfo?.imageList?.[0]?.url || null,
        priceType: "official_api",
        priceNote: "京东联盟官方实时价",
        url,
        merchant: item.shopInfo?.shopName || "京东自营/旗舰店",
      });
    }
    return offers;
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// 2. Official Taobao Union API (淘宝联盟 taobao.tbk.dg.material.optional.upgrade)
//    Env: LC_TAOBAO_APP_KEY, LC_TAOBAO_APP_SECRET, LC_TAOBAO_ADZONE_ID
//    Optional aggregator fallback: LC_ZHE_APPKEY, LC_ZHE_SID, LC_ZHE_PID (折淘客)
// ---------------------------------------------------------------------------
export function isTaobaoUnionConfigured(): boolean {
  const official = Boolean(
    process.env.LC_TAOBAO_APP_KEY?.trim() &&
      process.env.LC_TAOBAO_APP_SECRET?.trim() &&
      process.env.LC_TAOBAO_ADZONE_ID?.trim(),
  );
  const zhe = Boolean(process.env.LC_ZHE_APPKEY?.trim());
  return official || zhe;
}

async function fetchTaobaoUnionOffers(
  query: string,
  budgetMaxYuan?: number | null,
  userContext?: string,
): Promise<ExternalCompareOffer[]> {
  // 2A. Official Taobao Open Platform (TOP)
  const appKey = process.env.LC_TAOBAO_APP_KEY?.trim();
  const appSecret = process.env.LC_TAOBAO_APP_SECRET?.trim();
  const adzoneId = process.env.LC_TAOBAO_ADZONE_ID?.trim();
  if (appKey && appSecret && adzoneId) {
    const endpoint = process.env.LC_TAOBAO_API_URL?.trim() || "https://eco.taobao.com/router/rest";
    const sysParams: Record<string, string> = {
      method: "taobao.tbk.dg.material.optional.upgrade",
      app_key: appKey,
      timestamp: formatChinaTimestamp(),
      format: "json",
      v: "2.0",
      sign_method: "md5",
      adzone_id: adzoneId,
      q: query,
      page_no: "1",
      page_size: "6",
      sort: "total_sales_des",
    };
    if (budgetMaxYuan && budgetMaxYuan > 0) {
      sysParams.end_price = String(Math.round(budgetMaxYuan));
    }
    sysParams.sign = signTopOrJdParams(sysParams, appSecret);

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
        body: new URLSearchParams(sysParams).toString(),
        signal: AbortSignal.timeout(6500),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          tbk_dg_material_optional_upgrade_response?: {
            result_list?: {
              map_data?: Array<{
                item_basic_info?: {
                  title?: string;
                  pict_url?: string;
                  shop_title?: string;
                };
                price_promotion_info?: {
                  zk_final_price?: string;
                  final_promotion_price?: string;
                  final_promotion_path_list?: {
                    final_promotion_path_map_data?: Array<{ promotion_title?: string }>;
                  };
                };
                publish_info?: {
                  click_url?: string;
                  coupon_share_url?: string;
                };
              }>;
            };
          };
        };
        const rows = json.tbk_dg_material_optional_upgrade_response?.result_list?.map_data ?? [];
        const offers: ExternalCompareOffer[] = [];
        for (const item of rows.slice(0, 5)) {
          const title = (item.item_basic_info?.title || "").trim();
          if (!title) continue;
          const promoPrice = item.price_promotion_info?.final_promotion_price;
          const zkPrice = item.price_promotion_info?.zk_final_price;
          const displayPrice = promoPrice || zkPrice;
          const rawUrl = item.publish_info?.coupon_share_url || item.publish_info?.click_url || "";
          const url = rawUrl
            ? rawUrl.startsWith("//")
              ? `https:${rawUrl}`
              : rawUrl
            : `https://s.taobao.com/search?q=${encodeURIComponent(query)}`;
          const rawImg = item.item_basic_info?.pict_url || null;
          const imageUrl = rawImg && rawImg.startsWith("//") ? `https:${rawImg}` : rawImg;
          const couponTitle =
            item.price_promotion_info?.final_promotion_path_list?.final_promotion_path_map_data?.[0]?.promotion_title;
          offers.push({
            platform: "taobao",
            platformLabel: "淘宝联盟",
            title: title.slice(0, 76),
            priceText: displayPrice ? `¥${Number(displayPrice).toFixed(2)}` : "见商品页",
            originalPriceText:
              zkPrice && promoPrice && Number(zkPrice) > Number(promoPrice)
                ? `¥${Number(zkPrice).toFixed(2)}`
                : undefined,
            couponText: couponTitle || undefined,
            imageUrl,
            priceType: "official_api",
            priceNote: "淘宝联盟官方实时价",
            url,
            merchant: item.item_basic_info?.shop_title || "淘宝/天猫",
          });
        }
        if (offers.length > 0) return offers;
      }
    } catch {
      // fall through to optional zhetaoke
    }
  }

  // 2B. ZheTaoKe (折淘客) Taobao Union gateway: try full-network search (when full mm_x_y_z PID is present), then api_all catalog
  const zheKey = process.env.LC_ZHE_APPKEY?.trim();
  const zheSid = process.env.LC_ZHE_SID?.trim();
  const zhePid = process.env.LC_ZHE_PID?.trim();
  if (zheKey) {
    interface ZheRow {
      tao_title?: string;
      title?: string;
      quanhou_jiage?: string;
      zk_final_price?: string;
      size?: string;
      reserve_price?: string;
      coupon_info_money?: string;
      coupon_amount?: string;
      pict_url?: string;
      nick?: string;
      shop_title?: string;
      item_url?: string;
      coupon_click_url?: string;
      click_url?: string;
      volume?: string | number;
      provcity?: string;
      category_name?: string;
      level_one_category_name?: string;
    }

    const minFloor = inferMinMainProductPrice(query, userContext || query, budgetMaxYuan);
    const maxCeil = budgetMaxYuan && budgetMaxYuan > 0 ? Math.round(budgetMaxYuan) : null;
    const priceRangeParam =
      minFloor > 0 || maxCeil !== null ? `${minFloor}-${maxCeil ?? 99999}` : null;
    const userAskedKids = KIDS_QUERY_RE.test(userContext || query);

    const mapZheRows = (rows: ZheRow[], note: string): ExternalCompareOffer[] => {
      const valid = rows.filter((item) => {
        const title = String(item?.tao_title || item?.title || "").trim();
        if (!title) return false;
        const cat = `${item.level_one_category_name || ""} ${item.category_name || ""}`;
        if (shouldFilterPeripheral(userContext || query, title, cat)) return false;
        const numPrice = Number(item.quanhou_jiage || item.zk_final_price || 0);
        if (numPrice > 0) {
          if (minFloor > 0 && numPrice < minFloor) return false;
          if (maxCeil !== null && numPrice > maxCeil) return false;
        }
        return true;
      });

      // Prefer adult items over kids items unless user explicitly searched for kids/baby
      if (!userAskedKids) {
        valid.sort((a, b) => {
          const aKids =
            KIDS_ITEM_RE.test(`${a.level_one_category_name || ""} ${a.tao_title || a.title || ""}`) ? 1 : 0;
          const bKids =
            KIDS_ITEM_RE.test(`${b.level_one_category_name || ""} ${b.tao_title || b.title || ""}`) ? 1 : 0;
          return aKids - bKids;
        });
      }

      return valid.slice(0, 5).map((item) => {
        const finalPrice = item.quanhou_jiage || item.zk_final_price || "";
        const origPrice = item.size || item.reserve_price || "";
        const couponMoney = Number(item.coupon_info_money || item.coupon_amount || 0);
        const rawUrl = item.coupon_click_url || item.click_url || item.item_url || "";
        const url = rawUrl
          ? rawUrl.startsWith("//")
            ? `https:${rawUrl}`
            : rawUrl
          : `https://s.taobao.com/search?q=${encodeURIComponent(query)}`;
        const rawImg = item.pict_url || null;
        const imageUrl = rawImg && rawImg.startsWith("//") ? `https:${rawImg}` : rawImg;
        const shop = item.shop_title || item.nick || "淘宝/天猫";
        const sales = Number(item.volume || 0);
        return {
          platform: "taobao" as const,
          platformLabel: "淘宝联盟",
          title: String(item.tao_title || item.title || query).trim().slice(0, 76),
          priceText: finalPrice ? `¥${Number(finalPrice).toFixed(2)}` : "见商品页",
          originalPriceText:
            origPrice && finalPrice && Number(origPrice) > Number(finalPrice)
              ? `¥${Number(origPrice).toFixed(2)}`
              : undefined,
          couponText: couponMoney > 0 ? `领 ¥${couponMoney} 券` : undefined,
          imageUrl,
          priceType: "official_api" as const,
          priceNote: note,
          url,
          merchant: sales > 0 ? `${shop} · 月销${sales}` : shop,
        };
      });
    };

    const hasFullPid = Boolean(zheSid && zhePid && /^mm_\d+_\d+_\d+$/.test(zhePid));
    if (hasFullPid) {
      try {
        const qs = new URLSearchParams({
          appkey: zheKey,
          sid: zheSid!,
          pid: zhePid!,
          q: query,
          page: "1",
          page_size: "24",
          sort: "sale_num_desc",
        });
        if (minFloor > 0) qs.set("start_price", String(minFloor));
        if (maxCeil !== null) qs.set("end_price", String(maxCeil));
        const res = await fetch(`https://api.zhetaoke.com:10001/api/api_quanwang.ashx?${qs.toString()}`, {
          signal: AbortSignal.timeout(6500),
        });
        if (res.ok) {
          const json = (await res.json()) as { status?: number; content?: ZheRow[] };
          if (json.status === 200 && Array.isArray(json.content) && json.content.length > 0) {
            const mapped = mapZheRows(json.content, "淘宝联盟全网实时价");
            if (mapped.length > 0) return mapped;
          }
        }
      } catch {
        // fall through to api_all
      }
    }

    try {
      const qs = new URLSearchParams({
        appkey: zheKey,
        q: query,
        page: "1",
        page_size: "24",
        sort: "sale_num_desc",
      });
      if (priceRangeParam) qs.set("price", priceRangeParam);
      const res = await fetch(`https://api.zhetaoke.com:10001/api/api_all.ashx?${qs.toString()}`, {
        signal: AbortSignal.timeout(6500),
      });
      if (res.ok) {
        const json = (await res.json()) as { status?: number; content?: ZheRow[] };
        if (json.status === 200 && Array.isArray(json.content) && json.content.length > 0) {
          const mapped = mapZheRows(json.content, "淘宝联盟实时券后价");
          if (mapped.length > 0) return mapped;
        }
      }
    } catch {
      // ignore
    }
  }

  return [];
}

// ---------------------------------------------------------------------------
// 2C. Official Pinduoduo DuoDuoJinBao API (pdd.ddk.goods.search) + HaoJingKe PDD gateway
//     Env: LC_PDD_CLIENT_ID, LC_PDD_CLIENT_SECRET, [LC_PDD_PID] OR LC_HAOJINGKE_APIKEY
// ---------------------------------------------------------------------------
async function fetchPddUnionOffers(
  query: string,
  budgetMaxYuan?: number | null,
  userContext?: string,
): Promise<ExternalCompareOffer[]> {
  const minFloor = inferMinMainProductPrice(query, userContext || query, budgetMaxYuan);
  const maxCeil = budgetMaxYuan && budgetMaxYuan > 0 ? Math.round(budgetMaxYuan) : null;
  const userAskedKids = KIDS_QUERY_RE.test(userContext || query);

  // Path A: Official Pinduoduo Open Platform (多多进宝 pdd.ddk.goods.search)
  const clientId = process.env.LC_PDD_CLIENT_ID?.trim();
  const clientSecret = process.env.LC_PDD_CLIENT_SECRET?.trim();
  const pddPid = process.env.LC_PDD_PID?.trim();
  if (clientId && clientSecret) {
    try {
      const rangeItems: Array<{ range_id: number; range_from: number; range_to: number }> = [];
      if (minFloor > 0 || maxCeil !== null) {
        // range_id=1 represents coupon-after price in cents
        rangeItems.push({
          range_id: 1,
          range_from: Math.max(0, minFloor * 100),
          range_to: (maxCeil ?? 99999) * 100,
        });
      }
      const sysParams: Record<string, string> = {
        type: "pdd.ddk.goods.search",
        client_id: clientId,
        timestamp: String(Math.floor(Date.now() / 1000)),
        data_type: "JSON",
        keyword: query,
        page: "1",
        page_size: "24",
        sort_type: "6", // by sales desc
      };
      if (pddPid) sysParams.pid = pddPid;
      if (rangeItems.length > 0) sysParams.range_list = JSON.stringify(rangeItems);
      sysParams.sign = signTopOrJdParams(sysParams, clientSecret);

      const res = await fetch("https://gw-api.pinduoduo.com/api/router", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
        body: new URLSearchParams(sysParams).toString(),
        signal: AbortSignal.timeout(6500),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          goods_search_response?: {
            goods_list?: Array<{
              goods_id?: number | string;
              goods_sign?: string;
              goods_name?: string;
              goods_image_url?: string;
              goods_thumbnail_url?: string;
              min_group_price?: number;
              coupon_discount?: number;
              mall_name?: string;
              sales_tip?: string;
              opt_name?: string;
              cat_name?: string;
            }>;
          };
        };
        const rows = json.goods_search_response?.goods_list ?? [];
        const valid = rows.filter((item) => {
          const title = String(item.goods_name || "").trim();
          if (!title) return false;
          const cat = `${item.opt_name || ""} ${item.cat_name || ""}`;
          if (shouldFilterPeripheral(userContext || query, title, cat)) return false;
          const finalCents = Math.max(0, Number(item.min_group_price || 0) - Number(item.coupon_discount || 0));
          if (finalCents > 0) {
            if (minFloor > 0 && finalCents < minFloor * 100) return false;
            if (maxCeil !== null && finalCents > maxCeil * 100) return false;
          }
          return true;
        });

        if (!userAskedKids) {
          valid.sort((a, b) => {
            const aK = KIDS_ITEM_RE.test(String(a.goods_name || "")) ? 1 : 0;
            const bK = KIDS_ITEM_RE.test(String(b.goods_name || "")) ? 1 : 0;
            return aK - bK;
          });
        }

        const offers: ExternalCompareOffer[] = valid.slice(0, 5).map((item) => {
          const groupCents = Number(item.min_group_price || 0);
          const couponCents = Number(item.coupon_discount || 0);
          const finalCents = Math.max(0, groupCents - couponCents);
          const goodsUrl = item.goods_id
            ? `https://mobile.yangkeduo.com/goods.html?goods_id=${encodeURIComponent(String(item.goods_id))}`
            : `https://mobile.yangkeduo.com/search_result.html?search_key=${encodeURIComponent(query)}`;
          const shop = item.mall_name || "拼多多店铺";
          return {
            platform: "pdd" as const,
            platformLabel: "多多进宝",
            title: String(item.goods_name || query).trim().slice(0, 76),
            priceText: finalCents > 0 ? `¥${(finalCents / 100).toFixed(2)}` : "见商品页",
            originalPriceText: couponCents > 0 && groupCents > finalCents ? `¥${(groupCents / 100).toFixed(2)}` : undefined,
            couponText: couponCents >= 100 ? `领 ¥${Math.round(couponCents / 100)} 券` : undefined,
            imageUrl: item.goods_image_url || item.goods_thumbnail_url || null,
            priceType: "official_api" as const,
            priceNote: "多多进宝官方实时价",
            url: goodsUrl,
            merchant: item.sales_tip ? `${shop} · 已拼${item.sales_tip}` : shop,
          };
        });
        if (offers.length > 0) return offers;
      }
    } catch {
      // fall through to HaoJingKe aggregator
    }
  }

  // Path B: HaoJingKe (好京客 / 蚂蚁星球) Pinduoduo aggregator gateway (LC_HAOJINGKE_APIKEY)
  const hjkKey = process.env.LC_HAOJINGKE_APIKEY?.trim();
  if (hjkKey) {
    try {
      const qs = new URLSearchParams({
        apikey: hjkKey,
        keyword: query,
        page: "1",
        pageSize: "20",
        iscoupon: "0",
      });
      if (minFloor > 0) qs.set("minprice", String(minFloor));
      if (maxCeil !== null) qs.set("maxprice", String(maxCeil));
      const res = await fetch(`http://api-gw.haojingke.com/index.php/v1/api/pdd/goodslist?${qs.toString()}`, {
        signal: AbortSignal.timeout(6500),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          data?: {
            goods_list?: Array<{
              goods_id?: string | number;
              goods_name?: string;
              price?: string | number;
              price_after?: string | number;
              discount?: string | number;
              picurl?: string;
              goods_thumbnail_url?: string;
              mall_name?: string;
              sales_tip?: string;
            }>;
            data?: Array<{
              goods_id?: string | number;
              goods_name?: string;
              price?: string | number;
              price_after?: string | number;
              discount?: string | number;
              picurl?: string;
              mall_name?: string;
              sales_tip?: string;
            }>;
          };
        };
        const rows = json.data?.goods_list ?? json.data?.data ?? [];
        const valid = rows.filter((item) => {
          const title = String(item.goods_name || "").trim();
          if (!title) return false;
          if (shouldFilterPeripheral(userContext || query, title)) return false;
          const after = Number(item.price_after || item.price || 0);
          if (after > 0) {
            if (minFloor > 0 && after < minFloor) return false;
            if (maxCeil !== null && after > maxCeil) return false;
          }
          return true;
        });
        const offers: ExternalCompareOffer[] = valid.slice(0, 5).map((item) => {
          const after = Number(item.price_after || item.price || 0);
          const orig = Number(item.price || 0);
          const disc = Number(item.discount || 0);
          const shop = item.mall_name || "拼多多";
          return {
            platform: "pdd" as const,
            platformLabel: "多多进宝",
            title: String(item.goods_name || query).trim().slice(0, 76),
            priceText: after > 0 ? `¥${after.toFixed(2)}` : "见商品页",
            originalPriceText: orig > after && after > 0 ? `¥${orig.toFixed(2)}` : undefined,
            couponText: disc > 0 ? `领 ¥${disc} 券` : undefined,
            imageUrl: item.picurl || null,
            priceType: "official_api" as const,
            priceNote: "多多进宝实时拼团价",
            url: item.goods_id
              ? `https://mobile.yangkeduo.com/goods.html?goods_id=${encodeURIComponent(String(item.goods_id))}`
              : `https://mobile.yangkeduo.com/search_result.html?search_key=${encodeURIComponent(query)}`,
            merchant: item.sales_tip ? `${shop} · 已拼${item.sales_tip}` : shop,
          };
        });
        if (offers.length > 0) return offers;
      }
    } catch {
      // ignore
    }
  }

  return [];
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

async function fetchSmzdmReferenceOffers(query: string): Promise<{
  jd: ExternalCompareOffer[];
  taobao: ExternalCompareOffer[];
  pdd: ExternalCompareOffer[];
}> {
  const jd: ExternalCompareOffer[] = [];
  const taobao: ExternalCompareOffer[] = [];
  const pdd: ExternalCompareOffer[] = [];
  try {
    const url = `https://search.smzdm.com/?c=home&s=${encodeURIComponent(query)}&v=b`;
    const res = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "zh-CN,zh;q=0.9",
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { jd, taobao, pdd };
    const html = await res.text();
    const blocks = html.split('<li class="feed-row-wide').slice(1, 28);
    for (const block of blocks) {
      const titleMatch = block.match(
        /class="feed-block-title"[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i,
      );
      if (!titleMatch) continue;
      let href = titleMatch[1].trim();
      if (href.startsWith("//")) href = `https:${href}`;
      const title = cleanHtml(titleMatch[2]);
      if (!title) continue;
      const priceMatch = block.match(
        /class="z-highlight"[^>]*>([\s\S]*?)<\/div>|class="z-highlight"[^>]*>([\s\S]*?)<\/a>/i,
      );
      const priceText = cleanHtml(priceMatch?.[1] || priceMatch?.[2] || "见爆料页");
      const mallMatch = block.match(/class="feed-block-extras"[\s\S]*?<span[^>]*>([\s\S]*?)<\/span>/i);
      const merchant = cleanHtml(mallMatch?.[1] || "");
      const combined = `${merchant} ${block.slice(0, 1200)}`;
      if (/拼多多|百亿补贴|yangkeduo|pinduoduo/i.test(combined) && pdd.length < 4) {
        pdd.push({
          platform: "pdd",
          platformLabel: "拼多多",
          title: title.slice(0, 72),
          priceText: priceText.slice(0, 28) || "见爆料页",
          priceType: "deal_reference",
          priceNote: "百亿补贴/爆料参考价",
          url: href,
          merchant: merchant || "拼多多",
        });
      } else if (/京东|JD\.com/i.test(combined) && jd.length < 4) {
        jd.push({
          platform: "jd",
          platformLabel: "京东",
          title: title.slice(0, 72),
          priceText: priceText.slice(0, 28) || "见爆料页",
          priceType: "deal_reference",
          priceNote: "全网爆料参考价",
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
          priceNote: "全网爆料参考价",
          url: href,
          merchant: merchant || "淘宝/天猫",
        });
      }
      if (jd.length >= 4 && taobao.length >= 4 && pdd.length >= 4) break;
    }
  } catch {
    // Graceful fallback
  }
  return { jd, taobao, pdd };
}

async function fetchBochaShoppingOffers(query: string): Promise<{
  jd: ExternalCompareOffer[];
  taobao: ExternalCompareOffer[];
  pdd: ExternalCompareOffer[];
}> {
  const apiKey = process.env.LC_BOCHA_API_KEY?.trim();
  const jd: ExternalCompareOffer[] = [];
  const taobao: ExternalCompareOffer[] = [];
  const pdd: ExternalCompareOffer[] = [];
  if (!apiKey) return { jd, taobao, pdd };
  try {
    const res = await fetch("https://api.bochaai.com/v1/web-search", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: `${query} 价格 京东 OR 淘宝 OR 天猫 OR 拼多多`, count: 10, summary: false }),
      signal: AbortSignal.timeout(5500),
    });
    if (!res.ok) return { jd, taobao, pdd };
    const data = (await res.json()) as {
      data?: { webPages?: { value?: Array<{ name?: string; url?: string; snippet?: string }> } };
    };
    for (const item of data.data?.webPages?.value ?? []) {
      const url = item.url || "";
      const name = (item.name || "").trim();
      const snippet = (item.snippet || "").trim();
      if (!url || !name) continue;
      const priceHit = `${name} ${snippet}`.match(/(?:¥|￥)\s?\d+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?\s?元/);
      const priceText = priceHit ? priceHit[0].replace(/\s+/g, "") : "点击查实时价";
      if (/(?:pinduoduo|yangkeduo)\.com/i.test(url) && pdd.length < 4) {
        pdd.push({
          platform: "pdd",
          platformLabel: "拼多多",
          title: name.slice(0, 72),
          priceText,
          priceType: "deal_reference",
          priceNote: "全网检索参考价",
          url,
          merchant: "拼多多",
        });
      } else if (/jd\.com/i.test(url) && jd.length < 4) {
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
  return { jd, taobao, pdd };
}

export async function compareShoppingAcrossPlatforms(
  rawQuery: string,
  options?: { budgetMaxYuan?: number | null; fallbackKeywords?: string[]; rawUserInput?: string },
): Promise<ShoppingCompareResult> {
  const cleaned = cleanShoppingKeyword(rawQuery);
  const query = (cleaned.length >= 2 ? cleaned : rawQuery.trim()).slice(0, 80);
  const userCtx = (options?.rawUserInput || rawQuery).trim();
  const minFloor = inferMinMainProductPrice(query, userCtx, options?.budgetMaxYuan);
  const filterMallItems = (items: MallProductItem[]) =>
    items.filter((it) => {
      if (shouldFilterPeripheral(userCtx, it.name, it.category)) return false;
      if (minFloor > 0 && it.priceCents > 0 && it.priceCents < minFloor * 100) return false;
      return true;
    });

  const jdConfigured = isJdUnionConfigured();
  const taobaoConfigured = isTaobaoUnionConfigured();
  const pddConfigured = isPddUnionConfigured();

  const [mallExactRaw, jdUnionExact, tbUnionExact, pddUnionExact] = await Promise.all([
    searchPrismMallProducts({ q: query, limit: 12 }),
    jdConfigured ? fetchJdUnionOffers(query, options?.budgetMaxYuan) : Promise.resolve([]),
    taobaoConfigured ? fetchTaobaoUnionOffers(query, options?.budgetMaxYuan, userCtx) : Promise.resolve([]),
    pddConfigured ? fetchPddUnionOffers(query, options?.budgetMaxYuan, userCtx) : Promise.resolve([]),
  ]);
  const mallExact = { ...mallExactRaw, items: filterMallItems(mallExactRaw.items) };

  const fallbackCandidates = Array.from(
    new Set(
      [
        ...(options?.fallbackKeywords ?? []).map((w) => cleanShoppingKeyword(w) || w.trim()),
        ...(query.length >= 4 ? [query.slice(-3), query.slice(-2)] : []),
      ]
        .map((w) => w.trim())
        .filter((w) => w.length >= 2 && w !== query),
    ),
  ).slice(0, 3);

  const [mallResultInit, jdUnion, tbUnion, pddUnion] = await Promise.all([
    (async () => {
      if (mallExact.items.length > 0 || fallbackCandidates.length === 0) return mallExact;
      for (const kw of fallbackCandidates) {
        const broaderRaw = await searchPrismMallProducts({ q: kw, limit: 12 });
        const filtered = filterMallItems(broaderRaw.items);
        if (filtered.length > 0) return { ...broaderRaw, items: filtered };
      }
      return mallExact;
    })(),
    (async () => {
      const exactFiltered = jdUnionExact.filter((o) => !shouldFilterPeripheral(userCtx, o.title));
      if (!jdConfigured || exactFiltered.length > 0 || fallbackCandidates.length === 0) return exactFiltered;
      for (const kw of fallbackCandidates) {
        const broader = (await fetchJdUnionOffers(kw, options?.budgetMaxYuan)).filter(
          (o) => !shouldFilterPeripheral(userCtx, o.title),
        );
        if (broader.length > 0) {
          return broader.map((o) => ({ ...o, priceNote: `京东联盟相近词「${kw}」实时价` }));
        }
      }
      return exactFiltered;
    })(),
    (async () => {
      if (!taobaoConfigured || tbUnionExact.length > 0 || fallbackCandidates.length === 0) return tbUnionExact;
      for (const kw of fallbackCandidates) {
        const broader = await fetchTaobaoUnionOffers(kw, options?.budgetMaxYuan, userCtx);
        if (broader.length > 0) {
          return broader.map((o) => ({ ...o, priceNote: `淘宝联盟相近词「${kw}」实时价` }));
        }
      }
      return tbUnionExact;
    })(),
    (async () => {
      if (!pddConfigured || pddUnionExact.length > 0 || fallbackCandidates.length === 0) return pddUnionExact;
      for (const kw of fallbackCandidates) {
        const broader = await fetchPddUnionOffers(kw, options?.budgetMaxYuan, userCtx);
        if (broader.length > 0) {
          return broader.map((o) => ({ ...o, priceNote: `多多进宝相近词「${kw}」实时价` }));
        }
      }
      return pddUnionExact;
    })(),
  ]);

  const needWebFallback = jdUnion.length === 0 || tbUnion.length === 0 || pddUnion.length === 0;
  const [smzdm, bocha] = needWebFallback
    ? await Promise.all([fetchSmzdmReferenceOffers(query), fetchBochaShoppingOffers(query)])
    : [
        { jd: [] as ExternalCompareOffer[], taobao: [] as ExternalCompareOffer[], pdd: [] as ExternalCompareOffer[] },
        { jd: [] as ExternalCompareOffer[], taobao: [] as ExternalCompareOffer[], pdd: [] as ExternalCompareOffer[] },
      ];

  let mallResult = mallResultInit;

  // Filter by max budget if requested and at least one item fits
  if (options?.budgetMaxYuan && options.budgetMaxYuan > 0 && mallResult.items.length > 0) {
    const withinBudget = mallResult.items.filter((i) => i.priceCents <= options.budgetMaxYuan! * 100);
    if (withinBudget.length > 0) {
      mallResult = { ...mallResult, items: withinBudget };
    }
  }

  const filterDealOffers = (arr: ExternalCompareOffer[]) =>
    arr.filter((o) => !shouldFilterPeripheral(userCtx, o.title));

  const jdOffers: ExternalCompareOffer[] = [...jdUnion, ...filterDealOffers(bocha.jd), ...filterDealOffers(smzdm.jd)].slice(0, 5);
  const taobaoOffers: ExternalCompareOffer[] = [...tbUnion, ...filterDealOffers(bocha.taobao), ...filterDealOffers(smzdm.taobao)].slice(0, 5);
  const pddOffers: ExternalCompareOffer[] = [...pddUnion, ...filterDealOffers(bocha.pdd), ...filterDealOffers(smzdm.pdd)].slice(0, 5);

  if (jdOffers.length === 0) {
    jdOffers.push({
      platform: "jd",
      platformLabel: "京东",
      title: `京东搜索「${query}」自营与旗舰店实时报价`,
      priceText: "实时价见京东页",
      priceType: "search_entry",
      priceNote: jdConfigured ? "京东联盟暂未返回匹配商品，点击直达京东实时搜" : "待配置京东联盟 Key，点击直达京东实时比价",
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
      priceNote: taobaoConfigured ? "淘宝联盟暂未返回匹配商品，点击直达淘宝实时搜" : "待配置淘宝联盟 Key，点击直达淘宝实时比价",
      url: `https://s.taobao.com/search?q=${encodeURIComponent(query)}`,
      merchant: "淘宝搜索",
    });
  }
  if (pddOffers.length === 0) {
    pddOffers.push({
      platform: "pdd",
      platformLabel: "拼多多",
      title: `拼多多搜索「${query}」百亿补贴与拼团实时价`,
      priceText: "实时价见拼多多",
      priceType: "search_entry",
      priceNote: pddConfigured ? "多多进宝暂未返回匹配商品，点击直达拼多多搜" : "待配置多多进宝 Key，点击直达拼多多实时比价",
      url: `https://mobile.yangkeduo.com/search_result.html?search_key=${encodeURIComponent(query)}`,
      merchant: "拼多多搜索",
    });
  }

  const compareMode: ShoppingCompareResult["compareMode"] =
    jdUnion.length > 0 && tbUnion.length > 0 && pddUnion.length > 0
      ? "union_api"
      : jdUnion.length > 0 || tbUnion.length > 0 || pddUnion.length > 0
        ? "hybrid"
        : "web_reference";

  return {
    query,
    shippingCents: mallResult.shippingCents,
    mallItems: mallResult.items,
    jdOffers,
    taobaoOffers,
    pddOffers,
    compareMode,
    unionStatus: { jdConfigured, taobaoConfigured, pddConfigured },
    disclaimer:
      compareMode === "union_api"
        ? "棱创商城为自有渠道实时库存（支持站内免登下单）；京东、淘宝、拼多多数据由京东联盟 / 淘宝联盟 / 多多进宝实时接口返回，最终券后价以下单页为准。"
        : "棱创商城为自有渠道实时库存与售价（支持站内免登下单）；京东 / 淘宝 / 拼多多已支持联盟实时接口接入，未返回联盟报价时自动展示百亿补贴/全网参考价或官方搜索直达。",
    fetchedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// 3. Natural-language Shopping Intent Parser + AI Buying Advice
// ---------------------------------------------------------------------------
export function ruleParseShoppingIntent(rawInput: string): ParsedShoppingIntent {
  const s = rawInput.trim();
  const budgetMatch =
    s.match(/(?:预算)\s*(?:约|大概)?\s*(\d{1,5})\s*(?:元|块|rmb)?/i) ||
    s.match(/(\d{1,5})\s*(?:元|块|rmb)?\s*(?:以内|以下|左右|预算)/i) ||
    s.match(/(\d{1,5})\s*(?:元|块|rmb)/i);
  const budgetMaxYuan = budgetMatch ? Number(budgetMatch[1]) : null;
  const quoted = s.match(/[「“"《]([^」”"》]{2,36})[」”"》]/);
  let keyword = quoted?.[1]?.trim() ? cleanShoppingKeyword(quoted[1]) || quoted[1].trim() : "";
  if (!keyword) {
    keyword = cleanShoppingKeyword(s).slice(0, 32);
  }
  if (!keyword) keyword = s.slice(0, 24);
  const preferences: string[] = [];
  if (budgetMaxYuan) preferences.push(`预算 ≤ ¥${budgetMaxYuan}`);
  if (/送人|送礼|礼盒|送爸妈|送朋友/.test(s)) preferences.push("适合送礼");
  if (/轻薄|便携|小巧/.test(s)) preferences.push("轻便易携");
  if (/耐用|结实|品质|大牌/.test(s)) preferences.push("注重品质");
  if (/性价比|便宜|实惠|划算/.test(s)) preferences.push("高性价比");

  return {
    rawInput: s,
    keyword,
    fallbackKeywords: keyword.length >= 4 ? [keyword.slice(-3), keyword.slice(-2)] : [],
    budgetMaxYuan,
    preferences,
  };
}

async function pickFastShopLlm(db: PlatformDatabase): Promise<{ provider: Provider; model: string } | null> {
  try {
    const cfg = await getCommercialConfig(db);
    const enabled = cfg.models.filter((m) => m.enabled);
    const preferredOrder = [
      /gemini-2\.5-flash/i,
      /deepseek-v4\.1-flash|deepseek-flash|deepseek-chat/i,
      /gpt-6\.1-sol|gpt-4\.1-mini|gpt-4o-mini/i,
      /claude-fable|flash|mini|haiku/i,
    ];
    for (const pattern of preferredOrder) {
      const hit = enabled.find((m) => pattern.test(m.modelId));
      if (hit) {
        return { provider: hit.providerId as Provider, model: hit.modelId };
      }
    }
    if (enabled[0]) {
      return { provider: enabled[0].providerId as Provider, model: enabled[0].modelId };
    }
  } catch {
    // ignore
  }
  return null;
}

export async function aiShopAndCompare(db: PlatformDatabase, rawInput: string): Promise<AiShopCompareResult> {
  const ruleIntent = ruleParseShoppingIntent(rawInput);
  let intent = ruleIntent;
  const llm = await pickFastShopLlm(db);

  // Step 1: Fast LLM natural language intent extraction (only when input looks like a natural sentence)
  if (llm && rawInput.trim().length >= 8) {
    try {
      const turn = await streamChatCompletion({
        provider: llm.provider,
        model: llm.model,
        maxRetries: 0,
        signal: AbortSignal.timeout(4000),
        messages: [
          {
            role: "system",
            content:
              '你是电商导购搜索解析器。把用户的中文购物需求拆解成淘宝/京东商品标题最常用的精准检索词 JSON（不要带“成衣/整机/本体/件/条”等口语冗余词）：{"keyword":"2~8字核心商品名（如 羽绒服、男士轻薄羽绒服）","fallbackKeywords":["更宽泛的主品类词1","主品类词2"],"budgetMaxYuan":数字或null,"preferences":["偏好标签1","偏好标签2"]}。仅返回严格 JSON。',
          },
          { role: "user", content: rawInput.slice(0, 300) },
        ],
      });
      const match = turn.content.match(/\{[\s\S]*\}/);
      if (match) {
        const parsed = JSON.parse(match[0]) as {
          keyword?: string;
          fallbackKeywords?: unknown;
          budgetMaxYuan?: unknown;
          preferences?: unknown;
        };
        if (typeof parsed.keyword === "string" && parsed.keyword.trim().length >= 2) {
          intent = {
            rawInput: rawInput.trim(),
            keyword: parsed.keyword.trim().slice(0, 32),
            fallbackKeywords: Array.isArray(parsed.fallbackKeywords)
              ? parsed.fallbackKeywords.map((x) => String(x).trim()).filter(Boolean).slice(0, 3)
              : ruleIntent.fallbackKeywords,
            budgetMaxYuan:
              typeof parsed.budgetMaxYuan === "number" && parsed.budgetMaxYuan > 0
                ? parsed.budgetMaxYuan
                : ruleIntent.budgetMaxYuan,
            preferences: Array.isArray(parsed.preferences)
              ? parsed.preferences.map((x) => String(x).trim()).filter(Boolean).slice(0, 4)
              : ruleIntent.preferences,
          };
        }
      }
    } catch {
      // Keep deterministic intent
    }
  }

  // Step 2: Parallel search across Prism Mall + JD Union + Taobao Union
  const normalizedKeyword = cleanShoppingKeyword(intent.keyword) || intent.keyword;
  const compared = await compareShoppingAcrossPlatforms(normalizedKeyword, {
    budgetMaxYuan: intent.budgetMaxYuan,
    fallbackKeywords: intent.fallbackKeywords,
    rawUserInput: rawInput,
  });

  // Step 3: Concise AI buying decision summary
  let aiAdvice =
    compared.mallItems.length > 0
      ? `已为你定位核心需求「${intent.keyword}」：棱创商城当前有 ${compared.mallItems.length} 款现货（低至 ¥${Math.min(...compared.mallItems.map((i) => i.priceCents)) / 100}，单笔运费 ¥${(compared.shippingCents / 100).toFixed(0)}），支持免登直接下单；同时已列出京东、淘宝与拼多多比价入口，建议对比价差与发货时效后决策。`
      : `已为你解析需求「${intent.keyword}」：棱创商城当前暂无同名现货，已为你整理京东、淘宝与拼多多参考/直达比价入口，可直接点选对比下单。`;

  if (llm) {
    try {
      const mallBrief = compared.mallItems
        .slice(0, 4)
        .map((i) => `${i.name} ¥${i.priceYuan}`)
        .join("；");
      const jdBrief = compared.jdOffers
        .slice(0, 3)
        .map((o) => `${o.title} (${o.priceText})`)
        .join("；");
      const tbBrief = compared.taobaoOffers
        .slice(0, 3)
        .map((o) => `${o.title} (${o.priceText})`)
        .join("；");
      const pddBrief = compared.pddOffers
        .slice(0, 3)
        .map((o) => `${o.title} (${o.priceText})`)
        .join("；");
      const turn = await streamChatCompletion({
        provider: llm.provider,
        model: llm.model,
        maxRetries: 0,
        signal: AbortSignal.timeout(4500),
        messages: [
          {
            role: "system",
            content:
              "你是专业电商买手，请用 2~3 句简洁干练的中文给出客观的购买决策建议（100 字以内），优先说明棱创商城是否有高性价比现货可免登直购，再结合京东/淘宝/拼多多参考价给出决策要点，不编造不存在的价格。",
          },
          {
            role: "user",
            content: `用户需求：${rawInput}\n核心词：${intent.keyword}\n棱创商城现货：${mallBrief || "无同名现货"}\n京东：${jdBrief}\n淘宝：${tbBrief}\n拼多多：${pddBrief}`,
          },
        ],
      });
      if (turn.content.trim().length >= 12) {
        aiAdvice = turn.content.trim().slice(0, 300);
      }
    } catch {
      // keep fallback advice
    }
  }

  return {
    ...compared,
    intent,
    aiAdvice,
  };
}
