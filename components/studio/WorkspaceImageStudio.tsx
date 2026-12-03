"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  LoaderCircle,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { api, errorText, RequestError } from "@/lib/browser-api";
import { withBasePath } from "@/lib/base-path";
import type { PricingView } from "./PricingDialog";

interface StudioImageModel {
  id: string;
  providerName: string;
  modelId: string;
  displayName: string;
  description: string;
  sizes: string[];
  qualities: string[];
  defaultSize: string;
  defaultQuality: string;
  creditsPerImage: number;
  minTier: "free" | "vip" | "pro";
  isDefault: boolean;
  configured: boolean;
}

interface StudioImageItem {
  id: string;
  imageModelId: string;
  modelDisplayName: string;
  prompt: string;
  size: string;
  quality: string;
  fileName: string;
  imageUrl: string;
  creditsCost: number;
  createdAt: string;
}

const IMAGE_PRESETS = [
  {
    label: "极简品牌官网主图",
    prompt: "极简现代室内设计工作室官网首屏视觉大片，温润米白灰泥墙面与原木长桌，清晨自然斜射阳光穿过百叶窗，建筑杂志摄影质感，干净高级留白",
  },
  {
    label: "烘焙店招牌插画",
    prompt: "社区精品烘焙店海盐可颂与手冲咖啡插画，温暖奶油白底色，细腻手绘水彩与现代平面插画结合，柔和烘焙橙与深墨绿点缀，适合餐饮小程序头图",
  },
  {
    label: "科技产品 3D 图标",
    prompt: "深靛蓝玻璃拟态 AI 棱镜立体图标，内部折射紫青极光渐变光束，极简工业设计，柔和环境反射，纯深色背景，苹果发布会级别渲染质感",
  },
  {
    label: "商业 SaaS 宣传海报",
    prompt: "现代 B2B 智能供应链云平台宣传主视觉，清爽浅色空间中悬浮半透明磨砂数据卡片与流畅折线图，靛蓝与薄荷青主色调，极简科技美学",
  },
];

function sizeLabel(size: string): string {
  if (size === "1024x1024") return "1:1 方形";
  if (size === "1536x1024" || size === "1792x1024") return "3:2 横版";
  if (size === "1024x1536" || size === "1024x1792") return "2:3 竖版";
  return size;
}

function qualityLabel(q: string): string {
  const map: Record<string, string> = {
    auto: "自动画质",
    low: "快速草稿",
    medium: "标准画质",
    high: "超清精绘",
    standard: "标准",
    hd: "高清 HD",
  };
  return map[q] || q;
}

export function WorkspaceImageStudio({
  onOpenPricing,
}: {
  onOpenPricing: (view: PricingView, banner?: string) => void;
}) {
  const [models, setModels] = useState<StudioImageModel[]>([]);
  const [trialFreeMode, setTrialFreeMode] = useState(true);
  const [selectedModelId, setSelectedModelId] = useState("");
  const [size, setSize] = useState("1024x1024");
  const [quality, setQuality] = useState("auto");
  const [prompt, setPrompt] = useState("");
  const [generating, setGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [items, setItems] = useState<StudioImageItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [previewItem, setPreviewItem] = useState<StudioImageItem | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    let active = true;
    api<{ models: StudioImageModel[]; trialFreeMode: boolean }>("/api/image-studio/models")
      .then((res) => {
        if (!active) return;
        setModels(res.models || []);
        setTrialFreeMode(Boolean(res.trialFreeMode));
        const def = res.models?.find((m) => m.isDefault) ?? res.models?.[0];
        if (def) {
          setSelectedModelId(def.id);
          setSize(def.defaultSize || def.sizes[0] || "1024x1024");
          setQuality(def.defaultQuality || def.qualities[0] || "auto");
        }
      })
      .catch(() => {});

    api<{ items: StudioImageItem[] }>("/api/image-studio/history")
      .then((res) => {
        if (active) setItems(res.items || []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingHistory(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const el = dialogRef.current;
    if (!previewItem || !el) return;
    el.showModal();
    return () => el.close();
  }, [previewItem]);

  const currentModel = models.find((m) => m.id === selectedModelId) ?? models[0] ?? null;

  function pickModel(m: StudioImageModel) {
    setSelectedModelId(m.id);
    if (!m.sizes.includes(size)) setSize(m.defaultSize || m.sizes[0] || "1024x1024");
    if (!m.qualities.includes(quality)) setQuality(m.defaultQuality || m.qualities[0] || "auto");
    setErrorMsg("");
  }

  async function handleGenerate(event: FormEvent) {
    event.preventDefault();
    if (!prompt.trim() || generating) return;
    setGenerating(true);
    setErrorMsg("");
    try {
      const res = await api<{ item: StudioImageItem }>("/api/image-studio/generate", {
        modelId: currentModel?.id || selectedModelId,
        prompt: prompt.trim(),
        size,
        quality,
      });
      setItems((prev) => [res.item, ...prev.filter((x) => x.id !== res.item.id)]);
    } catch (err) {
      const msg = errorText(err);
      setErrorMsg(msg);
      if (err instanceof RequestError && err.status === 402) {
        onOpenPricing(err.code === "INSUFFICIENT_CREDITS" ? "credits" : "plans", msg);
      }
    } finally {
      setGenerating(false);
    }
  }

  async function handleDelete(item: StudioImageItem) {
    if (deletingId) return;
    setDeletingId(item.id);
    try {
      await fetch(withBasePath("/api/image-studio/history"), {
        method: "DELETE",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id }),
      });
      setItems((prev) => prev.filter((x) => x.id !== item.id));
      if (previewItem?.id === item.id) setPreviewItem(null);
    } finally {
      setDeletingId(null);
    }
  }

  async function copyPrompt(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1600);
    } catch {
      // ignore
    }
  }

  return (
    <section className="ws-profile ws-img-studio" aria-label="AI 生图工坊">
      <div className="ws-projects-head">
        <div>
          <div className="ws-projects-title-row">
            <h1>AI 生图</h1>
            <span className="ws-projects-count">独立 GPT 生图引擎</span>
          </div>
          <p className="ws-sublead">
            专为网页配图、品牌主视觉、商品插画与海报打造的独立生图工坊，生成后可直接下载或拖入工作台对话复用。
          </p>
        </div>
      </div>

      <div className="ws-img-layout">
        <form className="ws-box ws-img-controls" onSubmit={handleGenerate}>
          <div className="ws-img-field">
            <label className="ws-img-label">生图模型（独立于对话模型）</label>
            {models.length === 0 ? (
              <p className="ws-img-hint">暂无已启用的生图模型，请在后台「生图模型管理」中开启并配置密钥。</p>
            ) : (
              <div className="ws-img-model-list" role="radiogroup" aria-label="选择生图模型">
                {models.map((m) => {
                  const active = currentModel?.id === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`ws-img-model-card${active ? " is-active" : ""}`}
                      onClick={() => pickModel(m)}
                    >
                      <div className="ws-img-model-top">
                        <strong>{m.displayName}</strong>
                        <span className={`ws-img-status${m.configured ? " is-ready" : ""}`}>
                          {m.configured ? "已就绪" : "待配密钥"}
                        </span>
                      </div>
                      <small>
                        {m.providerName} · {trialFreeMode ? "试运营免扣积分" : `${m.creditsPerImage} 积分 / 张`}
                      </small>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {currentModel && (
            <>
              <div className="ws-img-field">
                <label className="ws-img-label">画面比例与尺寸</label>
                <div className="ws-img-pills">
                  {currentModel.sizes.map((s) => (
                    <button
                      key={s}
                      type="button"
                      className={`ws-img-pill${size === s ? " is-active" : ""}`}
                      onClick={() => setSize(s)}
                    >
                      {sizeLabel(s)}
                      <small>{s}</small>
                    </button>
                  ))}
                </div>
              </div>

              <div className="ws-img-field">
                <label className="ws-img-label">生成画质</label>
                <div className="ws-img-pills">
                  {currentModel.qualities.map((q) => (
                    <button
                      key={q}
                      type="button"
                      className={`ws-img-pill${quality === q ? " is-active" : ""}`}
                      onClick={() => setQuality(q)}
                    >
                      {qualityLabel(q)}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          <div className="ws-img-field">
            <label htmlFor="ws-img-prompt" className="ws-img-label">画面描述（支持中文）</label>
            <textarea
              id="ws-img-prompt"
              className="ws-img-textarea"
              rows={4}
              maxLength={4000}
              value={prompt}
              disabled={generating}
              onChange={(e) => {
                setPrompt(e.target.value);
                if (errorMsg) setErrorMsg("");
              }}
              placeholder="描述画面主体、构图、光线、色调与用途，例如：极简建筑美学咖啡馆官网首屏大图，自然晨光，米白与胡桃木配色……"
            />
            <div className="ws-img-presets">
              {IMAGE_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className="ws-img-preset-chip"
                  disabled={generating}
                  onClick={() => setPrompt(p.prompt)}
                >
                  <Wand2 size={11} aria-hidden="true" />
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {errorMsg && (
            <p className="ws-error" role="alert">
              {errorMsg}
            </p>
          )}

          <button
            type="submit"
            className="ws-primary ws-img-submit"
            disabled={!prompt.trim() || generating || !currentModel}
          >
            {generating ? (
              <>
                <LoaderCircle size={15} className="ws-spin" aria-hidden="true" />
                正在绘制中（约 15~30 秒）…
              </>
            ) : (
              <>
                <Sparkles size={15} aria-hidden="true" />
                立即生成图片
                {currentModel && !trialFreeMode ? `（消耗 ${currentModel.creditsPerImage} 积分）` : ""}
              </>
            )}
          </button>
        </form>

        <div className="ws-img-gallery-panel">
          <div className="ws-img-gallery-head">
            <h2>生成作品画廊</h2>
            <span>{items.length} 张作品</span>
          </div>

          {loadingHistory ? (
            <div className="ws-box ws-projects-empty">正在读取历史生图作品…</div>
          ) : items.length === 0 ? (
            <div className="ws-box ws-projects-empty">
              <span className="ws-projects-empty-icon" aria-hidden="true">
                <ImageIcon size={24} />
              </span>
              <h2>还没有生成过图片</h2>
              <p>在左侧选择 GPT 生图模型并写下画面描述，或点击一个灵感模板即可快速出图。</p>
            </div>
          ) : (
            <div className="ws-img-grid">
              {items.map((item) => (
                <article key={item.id} className="ws-img-card">
                  <button
                    type="button"
                    className="ws-img-card-media"
                    onClick={() => setPreviewItem(item)}
                    aria-label="放大查看生成图片"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={withBasePath(item.imageUrl)} alt={item.prompt.slice(0, 60)} loading="lazy" decoding="async" />
                    <span className="ws-img-size-tag">{item.size}</span>
                  </button>
                  <div className="ws-img-card-body">
                    <p title={item.prompt}>{item.prompt}</p>
                    <div className="ws-img-card-meta">
                      <span>{item.modelDisplayName}</span>
                      <div className="ws-img-card-actions">
                        <button
                          type="button"
                          title="复制提示词"
                          onClick={() => void copyPrompt(item.id, item.prompt)}
                        >
                          {copiedId === item.id ? <Check size={13} /> : <Copy size={13} />}
                        </button>
                        <a href={withBasePath(item.imageUrl)} download={item.fileName} title="下载原图">
                          <Download size={13} />
                        </a>
                        <button
                          type="button"
                          title="删除记录"
                          disabled={deletingId === item.id}
                          onClick={() => void handleDelete(item)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </div>

      {previewItem && (
        <dialog
          ref={dialogRef}
          className="ws-dialog ws-case-modal"
          onCancel={(e) => {
            e.preventDefault();
            setPreviewItem(null);
          }}
          onClick={(e) => {
            if (e.target === dialogRef.current) setPreviewItem(null);
          }}
        >
          <div className="ws-case-modal-inner">
            <button
              type="button"
              className="ws-dialog-x"
              aria-label="关闭大图预览"
              onClick={() => setPreviewItem(null)}
            >
              <X size={18} />
            </button>
            <div className="ws-img-modal-media">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={withBasePath(previewItem.imageUrl)} alt={previewItem.prompt} />
            </div>
            <div className="ws-case-modal-content">
              <span className="ws-kicker">
                {previewItem.modelDisplayName} · {previewItem.size} · {qualityLabel(previewItem.quality)}
              </span>
              <p style={{ margin: "10px 0 16px", lineHeight: 1.65 }}>{previewItem.prompt}</p>
              <div className="ws-buttons">
                <button
                  type="button"
                  className="ws-outlined"
                  onClick={() => {
                    setPrompt(previewItem.prompt);
                    setPreviewItem(null);
                  }}
                >
                  <Wand2 size={14} aria-hidden="true" />
                  填入微调再生成
                </button>
                <a className="ws-primary" href={withBasePath(previewItem.imageUrl)} download={previewItem.fileName}>
                  <Download size={14} aria-hidden="true" />
                  下载高清原图
                </a>
              </div>
            </div>
          </div>
        </dialog>
      )}
    </section>
  );
}
