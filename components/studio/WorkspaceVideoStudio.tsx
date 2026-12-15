"use client";

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  AlertCircle,
  Camera,
  Check,
  CheckCircle2,
  Clapperboard,
  Copy,
  Download,
  ExternalLink,
  Film,
  ImagePlus,
  LoaderCircle,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  Volume2,
  Wand2,
  X,
} from "lucide-react";
import { api, errorText, RequestError } from "@/lib/browser-api";
import { withBasePath } from "@/lib/base-path";
import type { PricingView } from "./PricingDialog";

const DISCOVERY_CATEGORIES = [
  "科技数码",
  "国际观察",
  "财经商业",
  "人文生活",
  "自然科学",
  "奇闻探索",
  "其他",
] as const;

interface DiscoveryPubInfo {
  videoId: string;
  discoveryPostId: string;
  title: string;
  category: string;
  autoClassified: boolean;
  discoveryUrl: string;
  createdAt: string;
}

type VideoMode = "t2v" | "i2v";
type VideoStatus = "preparing" | "queueing" | "processing" | "ready" | "failed";
type GalleryFilter = "all" | "ready" | "pending";

interface StudioVideoModel {
  id: string;
  providerName: string;
  modelId: string;
  displayName: string;
  description: string;
  modes: VideoMode[];
  resolutions: string[];
  durations: number[];
  defaultResolution: string;
  defaultDuration: number;
  creditsPerVideo: number;
  minTier: "free" | "vip" | "pro";
  isDefault: boolean;
  configured: boolean;
}

interface StudioVideoItem {
  id: string;
  videoModelId: string;
  modelDisplayName: string;
  mode: VideoMode;
  prompt: string;
  resolution: string;
  duration: number;
  promptOptimizer: boolean;
  hasFirstFrame: boolean;
  fileName: string;
  fileSize: number;
  videoWidth: number | null;
  videoHeight: number | null;
  videoUrl: string | null;
  creditsCost: number;
  creditsRefunded: boolean;
  status: VideoStatus;
  errorMessage: string | null;
  createdAt: string;
}

const VIDEO_PRESETS = [
  {
    tag: "电影实拍 · 雨夜音效",
    label: "雨夜霓虹涩谷",
    prompt:
      "电影级实拍画面，深夜细雨中的东京涩谷小巷，一名穿透明雨衣的年轻女子撑伞缓缓走过湿漉漉的青石板路，霓虹灯牌在积水中倒映出蓝紫与暖橙色的涟漪。镜头低角度缓慢推进，伴随清晰的落雨声与轻柔脚步声，35mm 胶片质感 [推进]",
  },
  {
    tag: "微距流体 · 立体声",
    label: "东方茶道慢镜头",
    prompt:
      "特写慢镜头，静谧的中式木质茶室里，一束午后暖阳穿过竹帘斜洒在深色陶壶上。清澈琥珀色茶汤缓缓注入白瓷盖碗中，水面泛起细密涟漪并升腾起轻盈热气，镜头轻微环绕推近，伴随清脆倒茶水声与古琴余韵 [环绕]",
  },
  {
    tag: "商业广告 · 极简质感",
    label: "未来水晶棱镜",
    prompt:
      "一枚深靛蓝透明水晶棱镜悬浮在暗夜微光空间中缓缓自转，内部折射出紫青极光光束，周围漂浮细腻金属微粒与空气尘埃，苹果发布会级商业产品大片布光，超高动态范围 [环绕]",
  },
  {
    tag: "科幻大片 · 大场景",
    label: "黄昏海上发射台",
    prompt:
      "好莱坞科幻大片风格，黄昏海平面上的未来海上发射台，一台银灰色流线型探索飞行器启动蓝色等离子引擎，机身周围掀起白色水雾与热浪气流，随后垂直拔地而起冲向金红云层，IMAX 电影画质与震撼引擎轰鸣声 [上升]",
  },
];

const CAMERA_DIRECTIVES = [
  { label: "推进", token: "[推进]" },
  { label: "拉远", token: "[拉远]" },
  { label: "环绕", token: "[环绕]" },
  { label: "跟随", token: "[跟随]" },
  { label: "上升", token: "[上升]" },
  { label: "左移", token: "[左移]" },
  { label: "右摇", token: "[右摇]" },
  { label: "固定镜头", token: "[固定镜头]" },
];

const RATIO_OPTIONS = [
  { value: "16:9", label: "16:9", sub: "横屏", boxClass: "is-wide" },
  { value: "9:16", label: "9:16", sub: "竖屏", boxClass: "is-tall" },
  { value: "1:1", label: "1:1", sub: "方形", boxClass: "is-square" },
  { value: "adaptive", label: "自适应", sub: "智能", boxClass: "is-auto" },
] as const;

function isSeedanceModel(modelId?: string | null): boolean {
  return Boolean(modelId && /seedance/i.test(modelId.trim()));
}

function isH3Model(modelId?: string | null): boolean {
  return Boolean(modelId && /^minimax-h3/i.test(modelId.trim()));
}

function supportsRatioAndAudio(modelId?: string | null): boolean {
  return isSeedanceModel(modelId) || isH3Model(modelId);
}

function modelBadge(model: StudioVideoModel): string {
  if (/seedance-2\.5/i.test(model.modelId)) return "1080p · 长叙事旗舰";
  if (/seedance-2\.0-mini/i.test(model.modelId)) return "720p · 高性价比";
  if (/seedance-2\.0/i.test(model.modelId)) return "1080p · 音画品质";
  if (/^minimax-h3$/i.test(model.modelId)) return "2K · 原生音画";
  if (/^minimax-h3-highspeed$/i.test(model.modelId)) return "极速 · 音画";
  if (/^minimax-h3-lite$/i.test(model.modelId)) return "轻量 · 高性价比";
  if (model.modes.length === 1 && model.modes[0] === "i2v") return "仅图生视频";
  return `${model.resolutions[model.resolutions.length - 1] || "768P"}`;
}

function isPendingStatus(status: VideoStatus): boolean {
  return status === "preparing" || status === "queueing" || status === "processing";
}

function statusText(status: VideoStatus): string {
  if (status === "preparing") return "正在提交渲染任务…";
  if (status === "queueing") return "云端队列调度中…";
  if (status === "processing") return "AI 正在逐帧渲染视频…";
  if (status === "ready") return "生成完成";
  return "生成失败";
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function WorkspaceVideoStudio({
  onOpenPricing,
}: {
  onOpenPricing: (view: PricingView, banner?: string) => void;
}) {
  const [models, setModels] = useState<StudioVideoModel[]>([]);
  const [trialFreeMode, setTrialFreeMode] = useState(true);
  const [selectedModelId, setSelectedModelId] = useState("");
  const [mode, setMode] = useState<VideoMode>("t2v");
  const [resolution, setResolution] = useState("768P");
  const [duration, setDuration] = useState(5);
  const [ratio, setRatio] = useState("16:9");
  const [promptOptimizer, setPromptOptimizer] = useState(true);
  const [prompt, setPrompt] = useState("");
  const [firstFrameDataUrl, setFirstFrameDataUrl] = useState<string | null>(null);
  const [firstFrameName, setFirstFrameName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [items, setItems] = useState<StudioVideoItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [filter, setFilter] = useState<GalleryFilter>("all");
  const [previewItem, setPreviewItem] = useState<StudioVideoItem | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [publications, setPublications] = useState<Record<string, DiscoveryPubInfo>>({});
  const [publishTarget, setPublishTarget] = useState<StudioVideoItem | null>(null);
  const [publishTitle, setPublishTitle] = useState("");
  const [publishCategory, setPublishCategory] = useState<string>("auto");
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState("");

  const fileInputRef = useRef<HTMLInputElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const publishDialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    let active = true;
    api<{ models: StudioVideoModel[]; trialFreeMode: boolean }>("/api/video-studio/models")
      .then((res) => {
        if (!active) return;
        const list = res.models || [];
        setModels(list);
        setTrialFreeMode(Boolean(res.trialFreeMode));
        const def = list.find((m) => m.isDefault) ?? list[0];
        if (def) {
          setSelectedModelId(def.id);
          setMode(def.modes.includes("t2v") ? "t2v" : def.modes[0] || "t2v");
          setResolution(def.defaultResolution || def.resolutions[0] || "768P");
          setDuration(def.defaultDuration || def.durations[0] || 5);
        }
      })
      .catch(() => {});

    api<{ items: StudioVideoItem[] }>("/api/video-studio/history")
      .then((res) => {
        if (active) setItems(res.items || []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingHistory(false);
      });

    api<{ publications: Record<string, DiscoveryPubInfo> }>("/api/video-studio/publish-discovery")
      .then((res) => {
        if (active && res.publications) setPublications(res.publications);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  const pendingIdsKey = items
    .filter((item) => isPendingStatus(item.status))
    .map((item) => item.id)
    .join(",");

  useEffect(() => {
    if (!pendingIdsKey) return;
    let cancelled = false;
    const ids = pendingIdsKey.split(",").filter(Boolean);

    const pollOnce = async () => {
      for (const id of ids) {
        if (cancelled) return;
        try {
          const res = await api<{ item: StudioVideoItem }>(`/api/video-studio/status/${encodeURIComponent(id)}`);
          if (cancelled || !res.item) continue;
          setItems((prev) => prev.map((it) => (it.id === res.item.id ? res.item : it)));
        } catch {
          // ignore transient poll error
        }
      }
    };

    const timer = window.setInterval(() => {
      void pollOnce();
    }, 4000);
    const initial = window.setTimeout(() => {
      void pollOnce();
    }, 1500);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.clearTimeout(initial);
    };
  }, [pendingIdsKey]);

  useEffect(() => {
    const el = dialogRef.current;
    if (!previewItem || !el) return;
    el.showModal();
    return () => el.close();
  }, [previewItem]);

  useEffect(() => {
    const el = publishDialogRef.current;
    if (!publishTarget || !el) return;
    el.showModal();
    return () => el.close();
  }, [publishTarget]);

  function openPublishDialog(item: StudioVideoItem) {
    setPublishTarget(item);
    setPublishTitle("");
    setPublishCategory("auto");
    setPublishError("");
  }

  async function handleConfirmPublish(e: FormEvent) {
    e.preventDefault();
    if (!publishTarget || publishing) return;
    setPublishing(true);
    setPublishError("");
    try {
      const res = await api<{ publication: DiscoveryPubInfo; alreadyPublished: boolean }>(
        "/api/video-studio/publish-discovery",
        {
          videoId: publishTarget.id,
          title: publishTitle.trim() || undefined,
          category: publishCategory,
        },
      );
      if (res.publication) {
        setPublications((prev) => ({ ...prev, [res.publication.videoId]: res.publication }));
      }
      setPublishTarget(null);
    } catch (err) {
      setPublishError(errorText(err));
    } finally {
      setPublishing(false);
    }
  }

  const currentModel = models.find((m) => m.id === selectedModelId) ?? models[0] ?? null;
  const currentSupportsRatio = supportsRatioAndAudio(currentModel?.modelId);
  const currentIsSeedance = isSeedanceModel(currentModel?.modelId);
  const pendingCount = items.filter((it) => isPendingStatus(it.status)).length;
  const readyCount = items.filter((it) => it.status === "ready").length;
  const visibleItems = items.filter((it) => {
    if (filter === "ready") return it.status === "ready";
    if (filter === "pending") return isPendingStatus(it.status);
    return true;
  });

  function pickModel(m: StudioVideoModel) {
    setSelectedModelId(m.id);
    if (!m.modes.includes(mode)) setMode(m.modes[0] || "t2v");
    const nextRes = m.resolutions.includes(resolution) ? resolution : m.defaultResolution || m.resolutions[0] || "720p";
    setResolution(nextRes);
    let nextDur = m.durations.includes(duration) ? duration : m.defaultDuration || m.durations[0] || 5;
    if (!supportsRatioAndAudio(m.modelId) && nextRes === "1080P" && nextDur > 6) nextDur = 6;
    setDuration(nextDur);
    setErrorMsg("");
  }

  function pickResolution(resVal: string) {
    setResolution(resVal);
    if (!currentSupportsRatio && resVal === "1080P" && duration > 6) {
      setDuration(6);
    }
  }

  function applyPresetPrompt(text: string) {
    setPrompt(text);
    setErrorMsg("");
    window.requestAnimationFrame(() => {
      promptRef.current?.focus();
    });
  }

  function appendCameraDirective(token: string) {
    setPrompt((prev) => {
      const trimmed = prev.trimEnd();
      if (!trimmed) return token;
      return `${trimmed} ${token}`;
    });
    promptRef.current?.focus();
  }

  function handleFirstFrameFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!/^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) {
      setErrorMsg("首帧图片仅支持 PNG、JPG、WebP 格式。");
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      setErrorMsg("首帧图片大小请控制在 6MB 以内。");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setFirstFrameDataUrl(reader.result);
        setFirstFrameName(file.name);
        setErrorMsg("");
      }
    };
    reader.readAsDataURL(file);
    event.target.value = "";
  }

  async function handleGenerate(event: FormEvent) {
    event.preventDefault();
    if (!prompt.trim() || submitting) return;
    if (mode === "i2v" && !firstFrameDataUrl) {
      setErrorMsg("图生视频模式请先上传一张首帧参考图。");
      return;
    }
    setSubmitting(true);
    setErrorMsg("");
    try {
      const res = await api<{ item: StudioVideoItem }>("/api/video-studio/generate", {
        modelId: currentModel?.id || selectedModelId,
        mode,
        prompt: prompt.trim(),
        resolution,
        duration: !currentSupportsRatio && resolution === "1080P" ? Math.min(6, duration) : duration,
        ...(currentSupportsRatio ? { ratio } : {}),
        promptOptimizer,
        ...(mode === "i2v" ? { firstFrameImage: firstFrameDataUrl } : {}),
      });
      setItems((prev) => [res.item, ...prev.filter((x) => x.id !== res.item.id)]);
      setFilter("all");
    } catch (err) {
      const msg = errorText(err);
      setErrorMsg(msg);
      if (err instanceof RequestError && err.status === 402) {
        onOpenPricing(err.code === "INSUFFICIENT_CREDITS" ? "credits" : "plans", msg);
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRefreshItem(id: string) {
    try {
      const res = await api<{ item: StudioVideoItem }>(`/api/video-studio/status/${encodeURIComponent(id)}`);
      if (res.item) {
        setItems((prev) => prev.map((it) => (it.id === res.item.id ? res.item : it)));
      }
    } catch {
      // ignore
    }
  }

  async function handleDelete(item: StudioVideoItem) {
    if (deletingId) return;
    setDeletingId(item.id);
    try {
      await fetch(withBasePath("/api/video-studio/history"), {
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
    <section className="ws-profile ws-vid-studio" aria-label="AI 视频工坊">
      <header className="ws-vid-hero">
        <div className="ws-vid-hero-left">
          <div className="ws-vid-title-row">
            <h1>AI 视频</h1>
            <span className="ws-vid-engine-badge">
              <Clapperboard size={12} aria-hidden="true" />
              {currentIsSeedance ? "Seedance 2.0/2.5 · 原生音画引擎" : "AI 电影级音画视频引擎"}
            </span>
          </div>
          <p className="ws-vid-lead">
            支持文生视频、首帧图生视频与专业运镜指令，云端异步渲染并自动持久保存，可随时回放或导出 MP4。
          </p>
        </div>
        <div className="ws-vid-hero-stats">
          {pendingCount > 0 && (
            <span className="ws-vid-stat-pill is-live">
              <LoaderCircle size={12} className="ws-spin" aria-hidden="true" />
              {pendingCount} 条渲染中
            </span>
          )}
          <span className="ws-vid-stat-pill">
            <Film size={12} aria-hidden="true" />
            共 {items.length} 条作品
          </span>
        </div>
      </header>

      <div className="ws-vid-layout">
        <form className="ws-box ws-vid-deck" onSubmit={handleGenerate}>
          {/* 1. 模式分段切换 */}
          {currentModel && (
            <div className="ws-vid-seg" role="tablist" aria-label="生成模式">
              <button
                type="button"
                role="tab"
                aria-selected={mode === "t2v"}
                disabled={!currentModel.modes.includes("t2v")}
                className={`ws-vid-seg-btn${mode === "t2v" ? " is-active" : ""}`}
                onClick={() => setMode("t2v")}
              >
                <Film size={14} aria-hidden="true" />
                <span>文生视频</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "i2v"}
                disabled={!currentModel.modes.includes("i2v")}
                className={`ws-vid-seg-btn${mode === "i2v" ? " is-active" : ""}`}
                onClick={() => setMode("i2v")}
              >
                <ImagePlus size={14} aria-hidden="true" />
                <span>图生视频</span>
              </button>
            </div>
          )}

          {/* 2. 首帧参考图（仅图生视频） */}
          {mode === "i2v" && (
            <div className="ws-vid-section">
              <div className="ws-vid-sec-head">
                <label className="ws-vid-sec-label">首帧参考图</label>
                <span className="ws-vid-sec-meta">必填 · PNG/JPG/WebP ≤ 6MB</span>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                hidden
                onChange={handleFirstFrameFile}
              />
              {firstFrameDataUrl ? (
                <div className="ws-vid-frame-preview">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={firstFrameDataUrl} alt="首帧参考图预览" />
                  <div className="ws-vid-frame-meta">
                    <span>{firstFrameName || "已选择首帧图片"}</span>
                    <div className="ws-vid-frame-actions">
                      <button type="button" className="ws-outlined" onClick={() => fileInputRef.current?.click()}>
                        更换
                      </button>
                      <button
                        type="button"
                        className="ws-outlined"
                        onClick={() => {
                          setFirstFrameDataUrl(null);
                          setFirstFrameName("");
                        }}
                      >
                        移除
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="ws-vid-upload-drop"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <ImagePlus size={18} aria-hidden="true" />
                  <span>点击上传首帧参考图</span>
                </button>
              )}
            </div>
          )}

          {/* 3. 脚本提示词（置顶核心交互） */}
          <div className="ws-vid-section">
            <div className="ws-vid-sec-head">
              <label htmlFor="ws-vid-prompt" className="ws-vid-sec-label">
                画面脚本描述
              </label>
              <div className="ws-vid-prompt-tools">
                <span className="ws-vid-char-count">{prompt.length}/2000</span>
                <label className="ws-vid-opt-chip" title="由模型自动扩写镜头与画面细节">
                  <input
                    type="checkbox"
                    checked={promptOptimizer}
                    onChange={(e) => setPromptOptimizer(e.target.checked)}
                  />
                  <span>AI 润色</span>
                </label>
              </div>
            </div>
            <div className="ws-vid-composer">
              <textarea
                ref={promptRef}
                id="ws-vid-prompt"
                className="ws-vid-textarea"
                rows={4}
                maxLength={2000}
                value={prompt}
                disabled={submitting}
                onChange={(e) => {
                  setPrompt(e.target.value);
                  if (errorMsg) setErrorMsg("");
                }}
                placeholder="描述主体动作、光影氛围、镜头运动与声音细节，例如：清晨阳光斜射进极简咖啡馆，手冲咖啡白雾升腾，35mm 胶片浅景深 [推进]……"
              />
              <div className="ws-vid-camera-bar" aria-label="快捷运镜指令">
                <span className="ws-vid-camera-label">
                  <Camera size={11} aria-hidden="true" />
                  运镜
                </span>
                {CAMERA_DIRECTIVES.map((c) => (
                  <button
                    key={c.token}
                    type="button"
                    className="ws-vid-camera-chip"
                    disabled={submitting}
                    onClick={() => appendCameraDirective(c.token)}
                  >
                    +{c.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 4. 紧凑 2 列视频模型选择器 */}
          <div className="ws-vid-section">
            <div className="ws-vid-sec-head">
              <label className="ws-vid-sec-label">视频模型</label>
              {currentModel && (
                <span className="ws-vid-sec-meta">
                  {trialFreeMode ? "试运营免扣积分" : `${currentModel.creditsPerVideo} 积分 / 条`}
                </span>
              )}
            </div>
            {models.length === 0 ? (
              <p className="ws-vid-empty-models">
                暂无已启用的视频模型，请在后台「视频模型管理」中开启并配置密钥。
              </p>
            ) : (
              <div className="ws-vid-model-grid" role="radiogroup" aria-label="选择视频模型">
                {models.map((m) => {
                  const active = currentModel?.id === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`ws-vid-model-tile${active ? " is-active" : ""}`}
                      onClick={() => pickModel(m)}
                    >
                      <div className="ws-vid-model-tile-top">
                        <strong>{m.displayName}</strong>
                        <span
                          className={`ws-vid-dot${m.configured ? " is-ready" : ""}`}
                          title={m.configured ? "已就绪" : "待配密钥"}
                        />
                      </div>
                      <div className="ws-vid-model-tile-sub">
                        <span className="ws-vid-model-cap">{modelBadge(m)}</span>
                        <span className="ws-vid-model-cost">
                          {trialFreeMode ? "免费" : `${m.creditsPerVideo} 积分`}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
            {currentModel?.description && (
              <p className="ws-vid-model-desc">{currentModel.description}</p>
            )}
          </div>

          {/* 5. 统一参数收纳盒（画质 / 时长 / 画幅） */}
          {currentModel && (
            <div className="ws-vid-params-box">
              <div className="ws-vid-param-line">
                <span className="ws-vid-param-key">画质</span>
                <div className="ws-vid-pills">
                  {currentModel.resolutions.map((resVal) => (
                    <button
                      key={resVal}
                      type="button"
                      className={`ws-vid-pill${resolution === resVal ? " is-active" : ""}`}
                      onClick={() => pickResolution(resVal)}
                    >
                      {resVal}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ws-vid-param-line">
                <span className="ws-vid-param-key">时长</span>
                <div className="ws-vid-pills">
                  {currentModel.durations.map((durVal) => {
                    const disabledDur = !currentSupportsRatio && resolution === "1080P" && durVal > 6;
                    return (
                      <button
                        key={durVal}
                        type="button"
                        disabled={disabledDur}
                        title={disabledDur ? "Hailuo 1080P 仅支持 6 秒时长" : undefined}
                        className={`ws-vid-pill${duration === durVal ? " is-active" : ""}`}
                        onClick={() => setDuration(durVal)}
                      >
                        {durVal}s
                      </button>
                    );
                  })}
                </div>
              </div>

              {currentSupportsRatio && (
                <div className="ws-vid-param-line">
                  <span className="ws-vid-param-key">画幅</span>
                  <div className="ws-vid-pills">
                    {RATIO_OPTIONS.map((r) => (
                      <button
                        key={r.value}
                        type="button"
                        className={`ws-vid-pill ws-vid-ratio-pill${ratio === r.value ? " is-active" : ""}`}
                        onClick={() => setRatio(r.value)}
                      >
                        <i className={`ws-vid-ratio-glyph ${r.boxClass}`} aria-hidden="true" />
                        <span>{r.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {currentSupportsRatio && (
                <div className="ws-vid-audio-note">
                  <Volume2 size={12} aria-hidden="true" />
                  <span>
                    {currentIsSeedance
                      ? "Seedance 原生支持音视频联合生成，可在脚本中直接描述对白、环境声与配乐"
                      : "H3 原生支持 32kHz 立体声音画同步，可在脚本中直接描述环境声与配乐"}
                  </span>
                </div>
              )}

              {!currentSupportsRatio && resolution === "1080P" && currentModel.durations.some((d) => d > 6) && (
                <p className="ws-vid-param-tip">Hailuo 1080P 固定为 6 秒；需要更长镜头可选 768P 或切换 Seedance / H3。</p>
              )}
            </div>
          )}

          {errorMsg && (
            <div className="ws-vid-error" role="alert">
              <AlertCircle size={15} aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="ws-vid-submit-wrap">
            <button
              type="submit"
              className="ws-vid-submit-btn"
              disabled={submitting || !prompt.trim() || !currentModel || !currentModel.configured}
            >
              {submitting ? (
                <>
                  <LoaderCircle size={16} className="ws-spin" aria-hidden="true" />
                  <span>正在提交渲染任务…</span>
                </>
              ) : (
                <>
                  <Sparkles size={16} aria-hidden="true" />
                  <span>
                    {trialFreeMode || !currentModel?.creditsPerVideo
                      ? "立即生成视频"
                      : `立即生成视频 · ${currentModel.creditsPerVideo} 积分`}
                  </span>
                </>
              )}
            </button>
            <p className="ws-vid-foot-note">云端渲染通常需 1～3 分钟，可连续提交多条；渲染失败自动全额退还积分。</p>
          </div>
        </form>

        {/* 右侧：电影院级作品展示与灵感空态 */}
        <div className="ws-vid-stage">
          <div className="ws-vid-stage-bar">
            <div className="ws-vid-stage-title">
              <h2>我的视频作品</h2>
              <span className="ws-vid-stage-count">{visibleItems.length} 条</span>
            </div>
            {items.length > 0 && (
              <div className="ws-vid-filters" role="tablist" aria-label="筛选视频状态">
                <button
                  type="button"
                  className={filter === "all" ? "is-active" : ""}
                  onClick={() => setFilter("all")}
                >
                  全部 ({items.length})
                </button>
                <button
                  type="button"
                  className={filter === "ready" ? "is-active" : ""}
                  onClick={() => setFilter("ready")}
                >
                  已完成 ({readyCount})
                </button>
                <button
                  type="button"
                  className={filter === "pending" ? "is-active" : ""}
                  onClick={() => setFilter("pending")}
                >
                  渲染中 ({pendingCount})
                </button>
              </div>
            )}
          </div>

          {loadingHistory ? (
            <div className="ws-box ws-vid-empty-stage">
              <LoaderCircle size={24} className="ws-spin" aria-hidden="true" />
              <p>正在加载视频作品…</p>
            </div>
          ) : items.length === 0 ? (
            <div className="ws-box ws-vid-empty-stage">
              <div className="ws-vid-empty-hero">
                <div className="ws-vid-empty-icon">
                  <Clapperboard size={26} aria-hidden="true" />
                </div>
                <h3>开始创作你的第一条 AI 电影短片</h3>
                <p>
                  输入画面与声音脚本，或点击下方精选灵感卡一键填入，由云端音画视频引擎为你生成电影级短片。
                </p>
                <div className="ws-vid-feature-chips">
                  <span><Volume2 size={12} aria-hidden="true" /> 原生音视频联合生成</span>
                  <span><Sparkles size={12} aria-hidden="true" /> 最高 1080p · 15 秒长镜头</span>
                  <span><ImagePlus size={12} aria-hidden="true" /> 支持首帧图生视频</span>
                </div>
              </div>

              <div className="ws-vid-preset-block">
                <div className="ws-vid-preset-head">
                  <span><Wand2 size={13} aria-hidden="true" /> 一键填入精选测试脚本</span>
                  <small>点击卡片即可填入左侧脚本框</small>
                </div>
                <div className="ws-vid-preset-grid">
                  {VIDEO_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      className="ws-vid-preset-card"
                      onClick={() => applyPresetPrompt(p.prompt)}
                    >
                      <div className="ws-vid-preset-card-top">
                        <strong>{p.label}</strong>
                        <span>{p.tag}</span>
                      </div>
                      <p>{p.prompt}</p>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="ws-box ws-vid-empty-stage is-compact">
              <Film size={24} aria-hidden="true" />
              <p>当前筛选条件下暂无视频记录。</p>
            </div>
          ) : (
            <div className="ws-vid-grid">
              {visibleItems.map((item) => {
                const pending = isPendingStatus(item.status);
                const resolvedVideoUrl = item.videoUrl
                  ? item.videoUrl.startsWith("http")
                    ? item.videoUrl
                    : withBasePath(item.videoUrl)
                  : null;
                return (
                  <article key={item.id} className="ws-vid-card">
                    <div className="ws-vid-card-stage">
                      {item.status === "ready" && resolvedVideoUrl ? (
                        <video
                          src={resolvedVideoUrl}
                          controls
                          playsInline
                          preload="metadata"
                          className="ws-vid-player"
                        />
                      ) : pending ? (
                        <div className="ws-vid-status-placeholder is-pending">
                          <LoaderCircle size={26} className="ws-spin" aria-hidden="true" />
                          <strong>{statusText(item.status)}</strong>
                          <small>{item.modelDisplayName} · {item.resolution} · {item.duration}s</small>
                          <button
                            type="button"
                            className="ws-outlined ws-vid-refresh-btn"
                            onClick={() => void handleRefreshItem(item.id)}
                          >
                            <RefreshCw size={12} aria-hidden="true" />
                            刷新进度
                          </button>
                        </div>
                      ) : (
                        <div className="ws-vid-status-placeholder is-failed">
                          <AlertCircle size={24} aria-hidden="true" />
                          <strong>生成失败</strong>
                          <small>{item.errorMessage || "上游渲染异常，请修改描述后重试"}</small>
                          {item.creditsRefunded && (
                            <span className="ws-vid-refund-badge">已自动退回 {item.creditsCost} 积分</span>
                          )}
                        </div>
                      )}
                      <span className="ws-vid-mode-badge">
                        {item.mode === "i2v" ? "图生" : "文生"} · {item.resolution} · {item.duration}s
                      </span>
                    </div>

                    <div className="ws-vid-card-body">
                      <p className="ws-vid-card-prompt" title={item.prompt}>
                        {item.prompt}
                      </p>
                      <div className="ws-vid-card-meta">
                        <span className="ws-vid-card-model">
                          {item.modelDisplayName}
                          {item.fileSize > 0 ? ` · ${formatBytes(item.fileSize)}` : ""}
                        </span>
                        <div className="ws-img-card-actions">
                          {item.status === "ready" && resolvedVideoUrl && (
                            <>
                              {publications[item.id] ? (
                                <a
                                  href={publications[item.id].discoveryUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="ws-vid-published-chip"
                                  title={`已发布到棱视发现「${publications[item.id].category}」，点击查看`}
                                >
                                  <CheckCircle2 size={12} aria-hidden="true" />
                                  <span>已发 · {publications[item.id].category}</span>
                                </a>
                              ) : (
                                <button
                                  type="button"
                                  className="ws-vid-publish-btn"
                                  title="一键发布到棱视发现（自动归类）"
                                  onClick={() => openPublishDialog(item)}
                                >
                                  <Send size={12} aria-hidden="true" />
                                  <span>发到发现</span>
                                </button>
                              )}
                              <button
                                type="button"
                                title="放大播放"
                                aria-label="放大播放"
                                onClick={() => setPreviewItem(item)}
                              >
                                <Play size={13} />
                              </button>
                              <a
                                href={resolvedVideoUrl}
                                download={item.fileName || `${item.id}.mp4`}
                                title="下载 MP4"
                                aria-label="下载 MP4"
                              >
                                <Download size={13} />
                              </a>
                            </>
                          )}
                          <button
                            type="button"
                            title="填入同款脚本再做一条"
                            aria-label="填入同款脚本再做一条"
                            onClick={() => applyPresetPrompt(item.prompt)}
                          >
                            <RotateCcw size={13} />
                          </button>
                          <button
                            type="button"
                            title="复制提示词"
                            aria-label="复制提示词"
                            onClick={() => void copyPrompt(item.id, item.prompt)}
                          >
                            {copiedId === item.id ? <Check size={13} /> : <Copy size={13} />}
                          </button>
                          <button
                            type="button"
                            title="删除"
                            aria-label="删除"
                            disabled={deletingId === item.id}
                            onClick={() => void handleDelete(item)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {previewItem && previewItem.videoUrl && (
        <dialog
          ref={dialogRef}
          className="ws-dialog ws-img-modal"
          aria-label="视频全屏预览"
          onCancel={(e) => {
            e.preventDefault();
            setPreviewItem(null);
          }}
          onClick={(e) => {
            if (e.target === dialogRef.current) setPreviewItem(null);
          }}
        >
          <div className="ws-img-modal-inner">
            <button
              type="button"
              className="ws-dialog-x"
              aria-label="关闭预览"
              onClick={() => setPreviewItem(null)}
            >
              <X size={18} />
            </button>
            <video
              src={previewItem.videoUrl.startsWith("http") ? previewItem.videoUrl : withBasePath(previewItem.videoUrl)}
              controls
              autoPlay
              playsInline
              className="ws-vid-modal-player"
            />
            <div className="ws-img-modal-foot">
              <div>
                <strong>
                  {previewItem.modelDisplayName} · {previewItem.resolution} · {previewItem.duration} 秒
                </strong>
                <p>{previewItem.prompt}</p>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {publications[previewItem.id] ? (
                  <a
                    className="ws-outlined"
                    href={publications[previewItem.id].discoveryUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <ExternalLink size={14} aria-hidden="true" />
                    已在棱视发现 · {publications[previewItem.id].category}
                  </a>
                ) : (
                  <button
                    type="button"
                    className="ws-outlined"
                    onClick={() => {
                      const target = previewItem;
                      setPreviewItem(null);
                      openPublishDialog(target);
                    }}
                  >
                    <Send size={14} aria-hidden="true" />
                    发布到棱视发现
                  </button>
                )}
                <a
                  className="ws-primary"
                  href={previewItem.videoUrl.startsWith("http") ? previewItem.videoUrl : withBasePath(previewItem.videoUrl)}
                  download={previewItem.fileName || `${previewItem.id}.mp4`}
                >
                  <Download size={14} aria-hidden="true" />
                  下载 MP4
                </a>
              </div>
            </div>
          </div>
        </dialog>
      )}

      {publishTarget && (
        <dialog
          ref={publishDialogRef}
          className="ws-dialog ws-vid-discovery-dialog"
          aria-label="发布 AI 视频到棱视发现"
          onCancel={(e) => {
            e.preventDefault();
            if (!publishing) setPublishTarget(null);
          }}
          onClick={(e) => {
            if (e.target === publishDialogRef.current && !publishing) setPublishTarget(null);
          }}
        >
          <form className="ws-vid-discovery-form" onSubmit={handleConfirmPublish}>
            <div className="ws-vid-discovery-head">
              <div>
                <h3>
                  <Send size={16} aria-hidden="true" />
                  发布到棱视发现
                </h3>
                <p>视频将自动归类到棱视发现对应频道并公开展示（保留 3 个月）。</p>
              </div>
              <button
                type="button"
                className="ws-dialog-x"
                aria-label="关闭发布弹窗"
                disabled={publishing}
                onClick={() => setPublishTarget(null)}
              >
                <X size={17} />
              </button>
            </div>

            <label className="ws-vid-discovery-field">
              <span>作品标题（留空由 AI 根据视频脚本自动提炼）</span>
              <input
                type="text"
                maxLength={80}
                value={publishTitle}
                disabled={publishing}
                onChange={(e) => setPublishTitle(e.target.value)}
                placeholder="例如：雨夜霓虹涩谷 35mm 电影感短片（留空自动生成）"
              />
            </label>

            <div className="ws-vid-discovery-field">
              <span>归类频道</span>
              <div className="eco-cats">
                <button
                  type="button"
                  disabled={publishing}
                  className={`eco-cat-chip${publishCategory === "auto" ? " is-active" : ""}`}
                  onClick={() => setPublishCategory("auto")}
                >
                  ✨ AI 自动归类（推荐）
                </button>
                {DISCOVERY_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    disabled={publishing}
                    className={`eco-cat-chip${publishCategory === cat ? " is-active" : ""}`}
                    onClick={() => setPublishCategory(cat)}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="ws-vid-discovery-preview">
              <small>将同步附带创作脚本：</small>
              <p>{publishTarget.prompt}</p>
            </div>

            {publishError && (
              <p role="alert" className="ws-error" style={{ margin: 0 }}>
                {publishError}
              </p>
            )}

            <div className="ws-vid-discovery-foot">
              <button
                type="button"
                className="eco-btn-ghost"
                disabled={publishing}
                onClick={() => setPublishTarget(null)}
              >
                取消
              </button>
              <button type="submit" className="eco-btn-primary" disabled={publishing}>
                {publishing ? (
                  <>
                    <LoaderCircle size={14} className="ws-spin" aria-hidden="true" />
                    正在 AI 归类并上传视频…
                  </>
                ) : (
                  <>
                    <Send size={14} aria-hidden="true" />
                    立即发布到棱视发现
                  </>
                )}
              </button>
            </div>
          </form>
        </dialog>
      )}
    </section>
  );
}
