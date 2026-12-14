"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ExternalLink,
  LoaderCircle,
  Package,
  Scale,
  Search,
  ShoppingBag,
  Sparkles,
  Store,
} from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import type { MallProductItem, ShoppingCompareResult } from "@/lib/platform/shopping-search";

interface MallCatalogResp {
  items: MallProductItem[];
  total: number;
  shippingCents: number;
  categories: Array<{ name: string; count: number }>;
  mallUrl: string;
}

export function WorkspaceMall({
  initialQuery = "",
  signedIn,
  onAskAiCompare,
  onRequireSignIn,
}: {
  initialQuery?: string;
  signedIn: boolean;
  onAskAiCompare?: (prompt: string) => void;
  onRequireSignIn?: () => void;
}) {
  const [mode, setMode] = useState<"browse" | "compare" | "embedded">("browse");
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState("");
  const [items, setItems] = useState<MallProductItem[]>([]);
  const [categories, setCategories] = useState<Array<{ name: string; count: number }>>([]);
  const [shippingCents, setShippingCents] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [compareResult, setCompareResult] = useState<ShoppingCompareResult | null>(null);
  const [comparing, setComparing] = useState(false);
  const [embeddedUrl, setEmbeddedUrl] = useState("https://www.prism-ai.cn/mall/");
  const [ssoLoading, setSsoLoading] = useState(false);

  const loadProducts = useCallback(async (q: string, cat: string) => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams();
      if (q.trim()) qs.set("q", q.trim());
      if (cat.trim()) qs.set("category", cat.trim());
      qs.set("limit", "24");
      const data = await api<MallCatalogResp>(`/api/ecosystem/mall/products?${qs.toString()}`);
      setItems(data.items || []);
      setShippingCents(data.shippingCents || 0);
      if (data.categories?.length) setCategories(data.categories);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProducts(initialQuery, "");
  }, [initialQuery, loadProducts]);

  async function runCompare(targetQuery: string) {
    const q = targetQuery.trim();
    if (!q) return;
    setMode("compare");
    setComparing(true);
    setError("");
    try {
      const res = await api<ShoppingCompareResult>(`/api/ecosystem/mall/compare?q=${encodeURIComponent(q)}`);
      setCompareResult(res);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setComparing(false);
    }
  }

  async function openEmbeddedMall(sku?: string) {
    setMode("embedded");
    if (!signedIn) {
      setEmbeddedUrl(sku ? `https://www.prism-ai.cn/mall/?sku=${encodeURIComponent(sku)}` : "https://www.prism-ai.cn/mall/");
      return;
    }
    setSsoLoading(true);
    try {
      const res = await api<{ ssoUrl: string }>("/api/ecosystem/sso-ticket", {
        method: "POST",
        body: JSON.stringify({ target: "mall" }),
      });
      const base = new URL(res.ssoUrl);
      if (sku) base.searchParams.set("sku", sku);
      setEmbeddedUrl(base.toString());
    } catch {
      setEmbeddedUrl(sku ? `https://www.prism-ai.cn/mall/?sku=${encodeURIComponent(sku)}` : "https://www.prism-ai.cn/mall/");
    } finally {
      setSsoLoading(false);
    }
  }

  function handleSearchSubmit(e: FormEvent) {
    e.preventDefault();
    if (mode === "compare") {
      void runCompare(query);
    } else {
      setMode("browse");
      void loadProducts(query, category);
    }
  }

  return (
    <section className="eco-page" aria-label="棱创商城">
      <header className="eco-head">
        <div>
          <h1>
            <Store size={20} />
            棱创商城
            <span className="eco-pill">同域免登 · 边等 AI 边逛</span>
          </h1>
          <p>
            实时直连自有渠道现货库存（单笔快递费 ¥{(shippingCents / 100).toFixed(2)}），支持与京东/淘宝一键同屏比价；无需跳出工作台，后台 AI 任务持续运行不中断。
          </p>
        </div>
        <div className="eco-tabs" role="tablist" aria-label="商城视图切换">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "browse"}
            className={`eco-tab${mode === "browse" ? " is-active" : ""}`}
            onClick={() => setMode("browse")}
          >
            <ShoppingBag size={14} /> 现货严选
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "compare"}
            className={`eco-tab${mode === "compare" ? " is-active" : ""}`}
            onClick={() => {
              setMode("compare");
              if (query.trim() && !compareResult) void runCompare(query);
            }}
          >
            <Scale size={14} /> 三平台比价
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "embedded"}
            className={`eco-tab${mode === "embedded" ? " is-active" : ""}`}
            onClick={() => void openEmbeddedMall()}
          >
            <Package size={14} /> 完整商城 & 订单
          </button>
        </div>
      </header>

      <form className="eco-searchbar" onSubmit={handleSearchSubmit}>
        <label className="eco-search-input">
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜商品名称、货号，或输入想买的东西（如：男士轻薄羽绒服）对比京东/淘宝…"
          />
        </label>
        <button type="submit" className="eco-btn-primary">
          搜索现货
        </button>
        <button
          type="button"
          className="eco-btn-ghost"
          disabled={!query.trim() || comparing}
          onClick={() => void runCompare(query)}
        >
          <Scale size={14} /> 对比京东 / 淘宝
        </button>
        {onAskAiCompare && query.trim() && (
          <button
            type="button"
            className="eco-btn-ghost"
            onClick={() =>
              onAskAiCompare(
                `我想买「${query.trim()}」，请帮我同时检索棱创商城现货以及京东、淘宝的参考价格和链接，给出最优购买建议。`,
              )
            }
          >
            <Sparkles size={14} /> 让 AI 深度帮选
          </button>
        )}
      </form>

      {error && (
        <p role="alert" className="ws-error" style={{ margin: 0 }}>
          {error}
        </p>
      )}

      {mode === "browse" && (
        <>
          {categories.length > 0 && (
            <div className="eco-cats" aria-label="商品分类">
              <button
                type="button"
                className={`eco-cat-chip${category === "" ? " is-active" : ""}`}
                onClick={() => {
                  setCategory("");
                  void loadProducts(query, "");
                }}
              >
                全部分类
              </button>
              {categories.slice(0, 14).map((c) => (
                <button
                  key={c.name}
                  type="button"
                  className={`eco-cat-chip${category === c.name ? " is-active" : ""}`}
                  onClick={() => {
                    setCategory(c.name);
                    void loadProducts(query, c.name);
                  }}
                >
                  {c.name} ({c.count})
                </button>
              ))}
            </div>
          )}

          {loading ? (
            <div className="ws-chat-mode-empty" style={{ minHeight: 240 }}>
              <LoaderCircle size={22} className="ws-spin" />
              <p>正在同步棱创商城实时商品目录…</p>
            </div>
          ) : items.length === 0 ? (
            <div className="eco-card" style={{ alignItems: "center", textAlign: "center", padding: 36 }}>
              <p style={{ margin: 0, color: "var(--muted)" }}>
                未在棱创商城找到「{query || category}」对应现货，你可以试试切换关键词，或直接点「对比京东 / 淘宝」查看全网参考价。
              </p>
              <div style={{ display: "flex", gap: 10 }}>
                <button
                  type="button"
                  className="eco-btn-ghost"
                  onClick={() => {
                    setQuery("");
                    setCategory("");
                    void loadProducts("", "");
                  }}
                >
                  查看全部现货
                </button>
                {query.trim() && (
                  <button type="button" className="eco-btn-primary" onClick={() => void runCompare(query)}>
                    全网三平台比价
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="eco-product-grid">
              {items.map((item) => (
                <article key={item.sku} className="eco-product-card">
                  {item.imageUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img src={item.imageUrl} alt={item.name} className="eco-product-thumb" loading="lazy" />
                  ) : (
                    <div className="eco-product-thumb">
                      <ShoppingBag size={28} />
                    </div>
                  )}
                  <div className="eco-product-body">
                    <div className="eco-product-name" title={item.name}>{item.name}</div>
                    <div className="eco-product-meta">
                      <span>{item.category}</span>
                      <span>货号 {item.sku}</span>
                    </div>
                    <div className="eco-product-meta">
                      <span className="eco-price">¥{item.priceYuan}</span>
                      <span>{item.stock !== null ? `库存 ${item.stock}` : "现货可拍"}</span>
                    </div>
                    {item.sizes.length > 0 && (
                      <div className="lc-compare-note">尺码：{item.sizes.slice(0, 6).join(" / ")}</div>
                    )}
                    <div className="eco-product-actions">
                      <button
                        type="button"
                        className="eco-btn-primary"
                        style={{ flex: 1 }}
                        onClick={() => void openEmbeddedMall(item.sku)}
                      >
                        站内免登下单
                      </button>
                      <button
                        type="button"
                        className="eco-btn-ghost"
                        title="对比京东与淘宝同款价格"
                        onClick={() => {
                          setQuery(item.name.slice(0, 24));
                          void runCompare(item.name.slice(0, 24));
                        }}
                      >
                        比价
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}

      {mode === "compare" && (
        <div className="eco-card">
          {comparing ? (
            <div className="ws-chat-mode-empty" style={{ minHeight: 200 }}>
              <LoaderCircle size={22} className="ws-spin" />
              <p>正在并行查询棱创商城、京东与淘宝比价数据…</p>
            </div>
          ) : !compareResult ? (
            <p style={{ margin: 0, color: "var(--muted)" }}>
              在上方输入你想买的商品名称（例如：雪中飞轻薄羽绒服、降噪耳机、咖啡豆），点击「对比京东 / 淘宝」即可同屏比价。
            </p>
          ) : (
            <>
              <div className="lc-rich-card-head">
                <div className="lc-rich-card-title">
                  <Scale size={16} />
                  <span>「{compareResult.query}」三平台比价结果</span>
                </div>
                <span className="eco-pill">棱创商城运费 ¥{(compareResult.shippingCents / 100).toFixed(2)}</span>
              </div>

              <div className="lc-compare-cols">
                <div className="lc-compare-col is-highlight">
                  <h4>
                    <span>棱创商城（真实库存）</span>
                    <span className="eco-pill">{compareResult.mallItems.length} 款</span>
                  </h4>
                  {compareResult.mallItems.length === 0 ? (
                    <p className="lc-compare-note">暂无同名现货，可返回现货严选按分类挑选。</p>
                  ) : (
                    compareResult.mallItems.map((item) => (
                      <div key={item.sku} className="lc-compare-item">
                        <strong style={{ color: "var(--ink)" }}>{item.name}</strong>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <span className="eco-price" style={{ fontSize: 15 }}>¥{item.priceYuan}</span>
                          <button
                            type="button"
                            className="eco-btn-primary"
                            style={{ padding: "4px 9px", fontSize: 11.5 }}
                            onClick={() => void openEmbeddedMall(item.sku)}
                          >
                            免登直购
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="lc-compare-col">
                  <h4>
                    <span>京东参考</span>
                    <span className="lc-compare-note">{compareResult.jdOffers.length} 条</span>
                  </h4>
                  {compareResult.jdOffers.map((offer, i) => (
                    <div key={`jd-${i}`} className="lc-compare-item">
                      <a href={offer.url} target="_blank" rel="noopener noreferrer">
                        {offer.title} <ExternalLink size={11} style={{ display: "inline" }} />
                      </a>
                      <div style={{ display: "flex", justifyContent: "space-between" }}>
                        <strong>{offer.priceText}</strong>
                        <span className="lc-compare-note">{offer.priceNote}</span>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="lc-compare-col">
                  <h4>
                    <span>淘宝 / 天猫参考</span>
                    <span className="lc-compare-note">{compareResult.taobaoOffers.length} 条</span>
                  </h4>
                  {compareResult.taobaoOffers.map((offer, i) => (
                    <div key={`tb-${i}`} className="lc-compare-item">
                      <a href={offer.url} target="_blank" rel="noopener noreferrer">
                        {offer.title} <ExternalLink size={11} style={{ display: "inline" }} />
                      </a>
                      <div style={{ display: "flex", justifyContent: "space-between" }}>
                        <strong>{offer.priceText}</strong>
                        <span className="lc-compare-note">{offer.priceNote}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <p className="lc-compare-note" style={{ margin: 0 }}>{compareResult.disclaimer}</p>
            </>
          )}
        </div>
      )}

      {mode === "embedded" && (
        <div className="eco-iframe-wrap">
          <div className="eco-iframe-bar">
            <span>
              {ssoLoading
                ? "正在同步棱创统一账号免登态…"
                : signedIn
                  ? "已通过棱创 AI 统一账号同步免登票据，直接在工作台完成加购与支付"
                  : "当前为访客浏览模式，登录棱创 AI 账号即可免登下单"}
            </span>
            <div style={{ display: "flex", gap: 8 }}>
              {!signedIn && onRequireSignIn && (
                <button type="button" className="eco-btn-primary" style={{ padding: "4px 10px", fontSize: 12 }} onClick={onRequireSignIn}>
                  登录同步免登
                </button>
              )}
              <a
                href={embeddedUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="eco-btn-ghost"
                style={{ padding: "4px 10px", fontSize: 12 }}
              >
                新标签打开 <ExternalLink size={12} />
              </a>
            </div>
          </div>
          <iframe src={embeddedUrl} title="棱创商城完整版" className="eco-iframe" />
        </div>
      )}
    </section>
  );
}
