"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ExternalLink,
  LoaderCircle,
  Package,
  Scale,
  ShoppingBag,
  Sparkles,
  Store,
  X,
} from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import type { AiShopCompareResult, MallProductItem } from "@/lib/platform/shopping-search";

interface MallCatalogResp {
  items: MallProductItem[];
  total: number;
  shippingCents: number;
  categories: Array<{ name: string; count: number }>;
  mallUrl: string;
}

const QUICK_SHOP_PROMPTS = [
  "150元以内高腰垂坠阔腿西装裤",
  "实用耐摔的保温杯或水杯",
  "厨房好用收纳盒，预算50元以内",
  "男士轻薄羽绒服，对比京东、淘宝和拼多多",
];

export function WorkspaceMall({
  initialQuery = "",
  signedIn,
  onRequireSignIn,
}: {
  initialQuery?: string;
  signedIn: boolean;
  onAskAiCompare?: (prompt: string) => void;
  onRequireSignIn?: () => void;
}) {
  const [prompt, setPrompt] = useState(initialQuery);
  const [category, setCategory] = useState("");
  const [items, setItems] = useState<MallProductItem[]>([]);
  const [categories, setCategories] = useState<Array<{ name: string; count: number }>>([]);
  const [shippingCents, setShippingCents] = useState(0);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [error, setError] = useState("");

  const [aiResult, setAiResult] = useState<AiShopCompareResult | null>(null);
  const [searchingAi, setSearchingAi] = useState(false);

  const [embeddedOpen, setEmbeddedOpen] = useState(false);
  const [embeddedUrl, setEmbeddedUrl] = useState("https://www.prism-ai.cn/mall/");
  const [ssoLoading, setSsoLoading] = useState(false);

  const loadProducts = useCallback(async (cat: string) => {
    setLoadingCatalog(true);
    setError("");
    try {
      const qs = new URLSearchParams();
      if (cat.trim()) qs.set("category", cat.trim());
      qs.set("limit", "24");
      const data = await api<MallCatalogResp>(`/api/ecosystem/mall/products?${qs.toString()}`);
      setItems(data.items || []);
      setShippingCents(data.shippingCents || 0);
      if (data.categories?.length) setCategories(data.categories);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoadingCatalog(false);
    }
  }, []);

  const runAiShop = useCallback(async (text: string) => {
    const clean = text.trim();
    if (!clean) {
      setAiResult(null);
      return;
    }
    setEmbeddedOpen(false);
    setSearchingAi(true);
    setError("");
    try {
      const res = await api<AiShopCompareResult>("/api/ecosystem/mall/ai-shop", { prompt: clean });
      setAiResult(res);
      setShippingCents(res.shippingCents || 0);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSearchingAi(false);
    }
  }, []);

  useEffect(() => {
    void loadProducts("");
    if (initialQuery.trim()) {
      void runAiShop(initialQuery);
    }
  }, [initialQuery, loadProducts, runAiShop]);

  async function openEmbeddedMall(sku?: string) {
    setEmbeddedOpen(true);
    if (!signedIn) {
      setEmbeddedUrl(
        sku ? `https://www.prism-ai.cn/mall/?sku=${encodeURIComponent(sku)}` : "https://www.prism-ai.cn/mall/",
      );
      return;
    }
    setSsoLoading(true);
    try {
      const res = await api<{ ssoUrl: string }>("/api/ecosystem/sso-ticket", { target: "mall" });
      const base = new URL(res.ssoUrl);
      if (sku) base.searchParams.set("sku", sku);
      setEmbeddedUrl(base.toString());
    } catch {
      setEmbeddedUrl(
        sku ? `https://www.prism-ai.cn/mall/?sku=${encodeURIComponent(sku)}` : "https://www.prism-ai.cn/mall/",
      );
    } finally {
      setSsoLoading(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void runAiShop(prompt);
  }

  return (
    <section className="eco-page eco-mall-page" aria-label="棱创商城 AI 比价购">
      <header className="eco-head">
        <div>
          <h1>
            <Store size={20} />
            棱创商城
            <span className="eco-pill">AI 自然语言选品 · 四平台同屏比价</span>
          </h1>
          <p>
            直接说出你想买的东西和预算，AI 自动匹配棱创商城现货（运费 ¥{(shippingCents / 100).toFixed(0)}，免登直购）并同步列出京东、淘宝与拼多多价格供决策。
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {embeddedOpen ? (
            <button type="button" className="eco-btn-ghost" onClick={() => setEmbeddedOpen(false)}>
              <ArrowLeft size={14} /> 返回 AI 比价购
            </button>
          ) : (
            <button type="button" className="eco-btn-ghost" onClick={() => void openEmbeddedMall()}>
              <Package size={14} /> 我的订单 / 完整商城
            </button>
          )}
        </div>
      </header>

      {embeddedOpen ? (
        <div className="eco-iframe-wrap">
          <div className="eco-iframe-bar">
            <span>
              {ssoLoading
                ? "正在同步棱创统一账号免登态…"
                : signedIn
                  ? "已免登接入棱创商城，可直接加购结算与查看订单"
                  : "访客浏览模式，登录棱创 AI 账号即可免登下单"}
            </span>
            <div style={{ display: "flex", gap: 8 }}>
              {!signedIn && onRequireSignIn && (
                <button
                  type="button"
                  className="eco-btn-primary"
                  style={{ padding: "4px 10px", fontSize: 12 }}
                  onClick={onRequireSignIn}
                >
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
      ) : (
        <>
          {/* Single unified natural-language shopping bar */}
          <form className="eco-ai-shop-box" onSubmit={handleSubmit}>
            <div className="eco-ai-shop-input-row">
              <Sparkles size={17} className="eco-ai-shop-icon" aria-hidden="true" />
              <input
                type="text"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="直接说需求，例如：想买 150 元以内适合送人的保温杯 / 男士轻薄羽绒服…"
                maxLength={500}
              />
              {prompt && !searchingAi && (
                <button
                  type="button"
                  className="eco-icon-clear"
                  aria-label="清空输入"
                  onClick={() => {
                    setPrompt("");
                    setAiResult(null);
                  }}
                >
                  <X size={15} />
                </button>
              )}
              <button type="submit" className="eco-btn-primary eco-ai-shop-submit" disabled={searchingAi || !prompt.trim()}>
                {searchingAi ? (
                  <>
                    <LoaderCircle size={14} className="ws-spin" /> AI 比价中…
                  </>
                ) : (
                  <>
                    <Scale size={14} /> AI 查货比价
                  </>
                )}
              </button>
            </div>
            <div className="eco-quick-prompts" aria-label="快捷需求示例">
              <span>试试这样问：</span>
              {QUICK_SHOP_PROMPTS.map((sample) => (
                <button
                  key={sample}
                  type="button"
                  className="eco-quick-chip"
                  disabled={searchingAi}
                  onClick={() => {
                    setPrompt(sample);
                    void runAiShop(sample);
                  }}
                >
                  {sample}
                </button>
              ))}
            </div>
          </form>

          {error && (
            <p role="alert" className="ws-error" style={{ margin: 0 }}>
              {error}
            </p>
          )}

          {/* Unified AI Analysis + 3-Platform Comparison Result */}
          {searchingAi ? (
            <div className="eco-card" style={{ alignItems: "center", padding: 36 }}>
              <LoaderCircle size={24} className="ws-spin" />
              <p style={{ margin: 0, color: "var(--eco-muted)" }}>
                AI 正在解析你的购物需求，并同步检索棱创商城现货、京东、淘宝与拼多多报价…
              </p>
            </div>
          ) : aiResult ? (
            <div className="eco-card">
              <div className="lc-rich-card-head">
                <div className="lc-rich-card-title">
                  <Sparkles size={16} />
                  <span>AI 选品与四平台比价 · 「{aiResult.intent.keyword}」</span>
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                  {aiResult.intent.preferences.map((tag) => (
                    <span key={tag} className="eco-pill">{tag}</span>
                  ))}
                  <button
                    type="button"
                    className="eco-btn-ghost"
                    style={{ padding: "4px 9px", fontSize: 11.5 }}
                    onClick={() => setAiResult(null)}
                  >
                    收起结果，浏览全站现货
                  </button>
                </div>
              </div>

              <div className="eco-news-summary" style={{ padding: "12px 14px" }}>
                <strong style={{ display: "block", marginBottom: 4, fontSize: 12.5 }}>AI 买手决策建议</strong>
                <div>{aiResult.aiAdvice}</div>
              </div>

              <div className="lc-compare-cols">
                <div className="lc-compare-col is-highlight">
                  <h4>
                    <span>棱创商城（自有现货 · 免登直购）</span>
                    <span className="eco-pill">{aiResult.mallItems.length} 款</span>
                  </h4>
                  {aiResult.mallItems.length === 0 ? (
                    <p className="lc-compare-note">
                      当前未在自有商城找到同名现货，可参考右侧京东/淘宝报价，或下方切换分类逛逛其他好物。
                    </p>
                  ) : (
                    aiResult.mallItems.map((item) => (
                      <div key={item.sku} className="lc-compare-item">
                        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                          {item.imageUrl && (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img src={item.imageUrl} alt={item.name} className="eco-mini-thumb" loading="lazy" />
                          )}
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <strong style={{ color: "var(--eco-ink)", display: "block" }}>{item.name}</strong>
                            <span className="lc-compare-note">
                              货号 {item.sku}{item.stock !== null ? ` · 余 ${item.stock}` : ""}
                            </span>
                          </div>
                        </div>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 4 }}>
                          <span className="eco-price" style={{ fontSize: 15.5 }}>¥{item.priceYuan}</span>
                          <button
                            type="button"
                            className="eco-btn-primary"
                            style={{ padding: "4px 10px", fontSize: 11.5 }}
                            onClick={() => void openEmbeddedMall(item.sku)}
                          >
                            站内免登下单
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="lc-compare-col">
                  <h4>
                    <span>京东价格参考</span>
                    <span className="eco-pill">
                      {aiResult.unionStatus.jdConfigured ? "京东联盟实时" : "公开比价"}
                    </span>
                  </h4>
                  {aiResult.jdOffers.map((offer, i) => (
                    <div key={`jd-${i}`} className="lc-compare-item">
                      <div style={{ display: "flex", gap: 9, alignItems: "center" }}>
                        {offer.imageUrl && (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img src={offer.imageUrl} alt={offer.title} className="eco-mini-thumb" loading="lazy" />
                        )}
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <a href={offer.url} target="_blank" rel="noopener noreferrer">
                            {offer.title} <ExternalLink size={11} style={{ display: "inline" }} />
                          </a>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginTop: 3, flexWrap: "wrap" }}>
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                              <strong style={{ color: "#f43f5e" }}>{offer.priceText}</strong>
                              {offer.originalPriceText && (
                                <s className="lc-compare-note">{offer.originalPriceText}</s>
                              )}
                              {offer.couponText && <span className="eco-pill">{offer.couponText}</span>}
                            </span>
                            <span className="lc-compare-note">{offer.merchant || offer.priceNote}</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="lc-compare-col">
                  <h4>
                    <span>淘宝 / 天猫价格参考</span>
                    <span className="eco-pill">
                      {aiResult.unionStatus.taobaoConfigured ? "淘宝联盟实时" : "公开比价"}
                    </span>
                  </h4>
                  {aiResult.taobaoOffers.map((offer, i) => (
                    <div key={`tb-${i}`} className="lc-compare-item">
                      <div style={{ display: "flex", gap: 9, alignItems: "center" }}>
                        {offer.imageUrl && (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img src={offer.imageUrl} alt={offer.title} className="eco-mini-thumb" loading="lazy" />
                        )}
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <a href={offer.url} target="_blank" rel="noopener noreferrer">
                            {offer.title} <ExternalLink size={11} style={{ display: "inline" }} />
                          </a>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginTop: 3, flexWrap: "wrap" }}>
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                              <strong style={{ color: "#f43f5e" }}>{offer.priceText}</strong>
                              {offer.originalPriceText && (
                                <s className="lc-compare-note">{offer.originalPriceText}</s>
                              )}
                              {offer.couponText && <span className="eco-pill">{offer.couponText}</span>}
                            </span>
                            <span className="lc-compare-note">{offer.merchant || offer.priceNote}</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="lc-compare-col">
                  <h4>
                    <span>拼多多价格参考</span>
                    <span className="eco-pill">
                      {aiResult.unionStatus?.pddConfigured ? "多多进宝实时" : "百亿补贴/比价"}
                    </span>
                  </h4>
                  {(aiResult.pddOffers ?? []).map((offer, i) => (
                    <div key={`pdd-${i}`} className="lc-compare-item">
                      <div style={{ display: "flex", gap: 9, alignItems: "center" }}>
                        {offer.imageUrl && (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img src={offer.imageUrl} alt={offer.title} className="eco-mini-thumb" loading="lazy" />
                        )}
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <a href={offer.url} target="_blank" rel="noopener noreferrer">
                            {offer.title} <ExternalLink size={11} style={{ display: "inline" }} />
                          </a>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginTop: 3, flexWrap: "wrap" }}>
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                              <strong style={{ color: "#f43f5e" }}>{offer.priceText}</strong>
                              {offer.originalPriceText && (
                                <s className="lc-compare-note">{offer.originalPriceText}</s>
                              )}
                              {offer.couponText && <span className="eco-pill">{offer.couponText}</span>}
                            </span>
                            <span className="lc-compare-note">{offer.merchant || offer.priceNote}</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <p className="lc-compare-note" style={{ margin: 0 }}>{aiResult.disclaimer}</p>
            </div>
          ) : null}

          {/* Clean single-row scrollable categories + Prism Mall in-stock shelf */}
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <strong style={{ fontSize: 14.5 }}>棱创商城精选现货</strong>
              <small style={{ color: "var(--eco-muted)" }}>点「比价」可一键对比京东 / 淘宝 / 拼多多同款</small>
            </div>

            {categories.length > 0 && (
              <div className="eco-cats eco-cats-scroll" aria-label="商品分类">
                <button
                  type="button"
                  className={`eco-cat-chip${category === "" ? " is-active" : ""}`}
                  onClick={() => {
                    setCategory("");
                    void loadProducts("");
                  }}
                >
                  全部现货
                </button>
                {categories.slice(0, 16).map((c) => (
                  <button
                    key={c.name}
                    type="button"
                    className={`eco-cat-chip${category === c.name ? " is-active" : ""}`}
                    onClick={() => {
                      setCategory(c.name);
                      void loadProducts(c.name);
                    }}
                  >
                    {c.name.split(",").pop()} ({c.count})
                  </button>
                ))}
              </div>
            )}

            {loadingCatalog ? (
              <div className="ws-chat-mode-empty" style={{ minHeight: 200 }}>
                <LoaderCircle size={22} className="ws-spin" />
                <p>正在加载棱创商城精选现货…</p>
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
                        <span>{item.category.split(",").pop()}</span>
                        <span>货号 {item.sku}</span>
                      </div>
                      <div className="eco-product-meta">
                        <span className="eco-price">¥{item.priceYuan}</span>
                        <span>{item.stock !== null ? `库存 ${item.stock}` : "现货可拍"}</span>
                      </div>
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
                          onClick={() => {
                            const q = item.name.slice(0, 24);
                            setPrompt(q);
                            void runAiShop(q);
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
          </div>
        </>
      )}
    </section>
  );
}
