"use client";

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  AlertCircle,
  Camera,
  Check,
  Copy,
  Download,
  Film,
  ImagePlus,
  LoaderCircle,
  Play,
  RefreshCw,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { api, errorText, RequestError } from "@/lib/browser-api";
import { withBasePath } from "@/lib/base-path";
import type { PricingView } from "./PricingDialog";

type VideoMode = "t2v" | "i2v";
type VideoStatus = "preparing" | "queueing" | "processing" | "ready" | "failed";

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
    label: "极简咖啡馆清晨",
    prompt:
      "清晨第一缕暖金色阳光斜射进极简日式木质咖啡馆，手冲壶缓慢注入热水，白雾在光束中轻柔升腾，电影级浅景深，自然胶片颗粒感 [推进]",
  },
  {
    label: "未来科技产品片",
    prompt:
      "一枚深靛蓝透明水晶棱镜悬浮在暗夜微光空间中缓缓自转，折射出紫青极光光束，周围漂浮细腻金属微粒，苹果发布会商业广告质感 [环绕]",
  },
  {
    label: "江南烟雨古镇",
    prompt:
      "江南水乡细雨蒙蒙，一叶乌篷船缓缓划过青石板桥洞，水面涟漪倒映两岸暖黄灯笼，低空航拍电影质感，写意东方美学 [跟随]",
  },
  {
    label: "赛博霓虹雨夜",
    prompt:
      "雨夜东京街头霓虹倒映在湿润沥青路面，透明雨伞下的行人穿过光影斑驳的斑马线，车灯拉出柔和光轨，王家卫电影色调 [左移]",
  },
];

const CAMERA_DIRECTIVES = [
  { label: "推进", token: "[推进]" },
  { label: "拉远", token: "[拉远]" },
  { label: "左移", token: "[左移]" },
  { label: "右摇", token: "[右摇]" },
  { label: "上升", token: "[上升]" },
  { label: "环绕", token: "[环绕]" },
  { label: "跟随", token: "[跟随]" },
  { label: "固定镜头", token: "[固定镜头]" },
];

const RATIO_OPTIONS = [
  { value: "16:9", label: "16:9 横屏" },
  { value: "9:16", label: "9:16 竖屏" },
  { value: "1:1", label: "1:1 方形" },
  { value: "adaptive", label: "自适应" },
] as const;

function isH3Model(modelId?: string | null): boolean {
  return Boolean(modelId && /^minimax-h3/i.test(modelId.trim()));
}

function isPendingStatus(status: VideoStatus): boolean {
  return status === "preparing" || status === "queueing" || status === "processing";
}

function statusText(status: VideoStatus): string {
  if (status === "preparing") return "正在提交任务…";
  if (status === "queueing") return "MiniMax 云端排队中…";
  if (status === "processing") return "AI 正在渲染视频帧…";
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
  const [duration, setDuration] = useState(6);
  const [ratio, setRatio] = useState("16:9");
  const [promptOptimizer, setPromptOptimizer] = useState(true);
  const [prompt, setPrompt] = useState("");
  const [firstFrameDataUrl, setFirstFrameDataUrl] = useState<string | null>(null);
  const [firstFrameName, setFirstFrameName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [items, setItems] = useState<StudioVideoItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [previewItem, setPreviewItem] = useState<StudioVideoItem | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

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
          setDuration(def.defaultDuration || def.durations[0] || 6);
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

    return () => {
      active = false;
    };
  }, []);

  // Poll all pending video generations every 4 seconds until ready or failed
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
          // ignore transient poll error; next tick retries
        }
      }
    };

    const timer = window.setInterval(() => {
      void pollOnce();
    }, 4000);
    // Also trigger an immediate check after 1.5s when returning to page with existing pending items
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

  const currentModel = models.find((m) => m.id === selectedModelId) ?? models[0] ?? null;
  const currentIsH3 = isH3Model(currentModel?.modelId);

  function pickModel(m: StudioVideoModel) {
    setSelectedModelId(m.id);
    if (!m.modes.includes(mode)) setMode(m.modes[0] || "t2v");
    const nextRes = m.resolutions.includes(resolution) ? resolution : m.defaultResolution || m.resolutions[0] || "768P";
    setResolution(nextRes);
    let nextDur = m.durations.includes(duration) ? duration : m.defaultDuration || m.durations[0] || 6;
    if (!isH3Model(m.modelId) && nextRes === "1080P" && nextDur > 6) nextDur = 6;
    setDuration(nextDur);
    setErrorMsg("");
  }

  function pickResolution(resVal: string) {
    setResolution(resVal);
    if (!currentIsH3 && resVal === "1080P" && duration > 6) {
      setDuration(6);
    }
  }

  function appendCameraDirective(token: string) {
    setPrompt((prev) => {
      const trimmed = prev.trimEnd();
      if (!trimmed) return token;
      return `${trimmed} ${token}`;
    });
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
        duration: !currentIsH3 && resolution === "1080P" ? Math.min(6, duration) : duration,
        ...(currentIsH3 ? { ratio } : {}),
        promptOptimizer,
        ...(mode === "i2v" ? { firstFrameImage: firstFrameDataUrl } : {}),
      });
      setItems((prev) => [res.item, ...prev.filter((x) => x.id !== res.item.id)]);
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
    <section className="ws-profile ws-img-studio ws-vid-studio" aria-label="AI 视频工坊">
      <div className="ws-projects-head">
        <div>
          <div className="ws-projects-title-row">
            <h1>AI 视频</h1>
            <span className="ws-projects-count">MiniMax 海螺视频引擎</span>
          </div>
          <p className="ws-sublead">
            接入 MiniMax 海螺视频模型，支持文生视频、首帧图生视频与专业运镜指令，异步渲染完成后自动持久保存可随时播放下载。
          </p>
        </div>
      </div>

      <div className="ws-img-layout">
        <form className="ws-box ws-img-controls" onSubmit={handleGenerate}>
          <div className="ws-img-field">
            <label className="ws-img-label">视频模型（MiniMax 海螺系列）</label>
            {models.length === 0 ? (
              <p className="ws-img-hint">暂无已启用的视频模型，请在后台「视频模型管理」中开启并配置 MiniMax 密钥。</p>
            ) : (
              <div className="ws-img-model-list" role="radiogroup" aria-label="选择视频模型">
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
                        {m.providerName} · {trialFreeMode ? "试运营免扣积分" : `${m.creditsPerVideo} 积分 / 条`}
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
                <label className="ws-img-label">生成模式</label>
                <div className="ws-img-pills">
                  {currentModel.modes.includes("t2v") && (
                    <button
                      type="button"
                      className={`ws-img-pill${mode === "t2v" ? " is-active" : ""}`}
                      onClick={() => setMode("t2v")}
                    >
                      文生视频
                      <small>文字直接成片</small>
                    </button>
                  )}
                  {currentModel.modes.includes("i2v") && (
                    <button
                      type="button"
                      className={`ws-img-pill${mode === "i2v" ? " is-active" : ""}`}
                      onClick={() => setMode("i2v")}
                    >
                      图生视频
                      <small>首帧驱动运动</small>
                    </button>
                  )}
                </div>
              </div>

              {mode === "i2v" && (
                <div className="ws-img-field">
                  <label className="ws-img-label">首帧参考图（必填，≤ 6MB）</label>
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
                            更换图片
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
                      <ImagePlus size={20} aria-hidden="true" />
                      <span>点击上传首帧参考图（PNG / JPG / WebP）</span>
                    </button>
                  )}
                </div>
              )}

              <div className="ws-img-field">
                <label className="ws-img-label">清晰度与时长</label>
                <div className="ws-vid-param-row">
                  <div className="ws-img-pills">
                    {currentModel.resolutions.map((resVal) => (
                      <button
                        key={resVal}
                        type="button"
                        className={`ws-img-pill${resolution === resVal ? " is-active" : ""}`}
                        onClick={() => pickResolution(resVal)}
                      >
                        {resVal}
                      </button>
                    ))}
                  </div>
                  <div className="ws-img-pills">
                    {currentModel.durations.map((durVal) => {
                      const disabledDur = !currentIsH3 && resolution === "1080P" && durVal > 6;
                      return (
                        <button
                          key={durVal}
                          type="button"
                          disabled={disabledDur}
                          title={disabledDur ? "1080P 高清模式仅支持 6 秒时长" : undefined}
                          className={`ws-img-pill${duration === durVal ? " is-active" : ""}`}
                          onClick={() => setDuration(durVal)}
                        >
                          {durVal} 秒
                        </button>
                      );
                    })}
                  </div>
                </div>
                {!currentIsH3 && resolution === "1080P" && currentModel.durations.some((d) => d > 6) && (
                  <p className="ws-img-hint">注：Hailuo 2.3/02 的 1080P 模式固定支持 6 秒，如需更长时长请选 768P 或切 MiniMax H3。</p>
                )}
              </div>

              {currentIsH3 && (
                <div className="ws-img-field">
                  <label className="ws-img-label">画面比例（H3 专属 · 含原生立体声）</label>
                  <div className="ws-img-pills">
                    {RATIO_OPTIONS.map((r) => (
                      <button
                        key={r.value}
                        type="button"
                        className={`ws-img-pill${ratio === r.value ? " is-active" : ""}`}
                        onClick={() => setRatio(r.value)}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          <div className="ws-img-field">
            <div className="ws-vid-prompt-head">
              <label htmlFor="ws-vid-prompt" className="ws-img-label">视频脚本描述（支持中文与运镜指令）</label>
              <label className="ws-vid-opt-toggle">
                <input
                  type="checkbox"
                  checked={promptOptimizer}
                  onChange={(e) => setPromptOptimizer(e.target.checked)}
                />
                <span>智能优化提示词</span>
              </label>
            </div>
            <textarea
              id="ws-vid-prompt"
              className="ws-img-textarea"
              rows={4}
              maxLength={2000}
              value={prompt}
              disabled={submitting}
              onChange={(e) => {
                setPrompt(e.target.value);
                if (errorMsg) setErrorMsg("");
              }}
              placeholder="描述主体动作、环境氛围、光影色调与镜头运动，例如：清晨阳光斜射进极简咖啡馆，手冲咖啡白雾升腾，电影级浅景深 [推进]……"
            />
            <div className="ws-vid-camera-bar" aria-label="快捷运镜指令">
              <span className="ws-vid-camera-label">
                <Camera size={12} aria-hidden="true" />
                运镜：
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
            <div className="ws-img-presets">
              {VIDEO_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className="ws-img-preset-chip"
                  disabled={submitting}
                  onClick={() => setPrompt(p.prompt)}
                >
                  <Wand2 size={11} aria-hidden="true" />
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {errorMsg && (
            <p className="ws-img-error" role="alert">
              {errorMsg}
            </p>
          )}

          <button
            type="submit"
            className="ws-primary ws-img-submit"
            disabled={submitting || !prompt.trim() || !currentModel || !currentModel.configured}
          >
            {submitting ? (
              <>
                <LoaderCircle size={15} className="ws-spin" aria-hidden="true" />
                正在提交 MiniMax 渲染任务…
              </>
            ) : (
              <>
                <Sparkles size={15} aria-hidden="true" />
                {trialFreeMode || !currentModel?.creditsPerVideo
                  ? "立即生成视频"
                  : `生成视频（消耗 ${currentModel.creditsPerVideo} 积分）`}
              </>
            )}
          </button>
          <p className="ws-img-hint" style={{ marginTop: 8 }}>
            单条视频云端渲染通常需 1～3 分钟，提交后可继续提交其他任务；若生成失败将自动全额退回积分。
          </p>
        </form>

        <div className="ws-img-gallery-panel">
          <div className="ws-img-gallery-head">
            <h2>我的视频作品</h2>
            <span>{items.length} 条记录</span>
          </div>

          {loadingHistory ? (
            <div className="ws-box ws-img-empty">
              <LoaderCircle size={20} className="ws-spin" aria-hidden="true" />
              <p>正在加载历史视频…</p>
            </div>
          ) : items.length === 0 ? (
            <div className="ws-box ws-img-empty">
              <Film size={28} aria-hidden="true" />
              <h3>还没有生成过视频</h3>
              <p>在左侧输入画面脚本或点击灵感预设，使用 MiniMax 海螺引擎生成第一条 AI 短片。</p>
            </div>
          ) : (
            <div className="ws-img-grid">
              {items.map((item) => {
                const pending = isPendingStatus(item.status);
                const resolvedVideoUrl = item.videoUrl
                  ? item.videoUrl.startsWith("http")
                    ? item.videoUrl
                    : withBasePath(item.videoUrl)
                  : null;
                return (
                  <article key={item.id} className="ws-img-card ws-vid-card">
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
                        {item.mode === "i2v" ? "图生视频" : "文生视频"} · {item.resolution} · {item.duration}s
                      </span>
                    </div>

                    <div className="ws-img-card-body">
                      <p className="ws-img-card-prompt" title={item.prompt}>
                        {item.prompt}
                      </p>
                      <div className="ws-img-card-meta">
                        <span>
                          {item.modelDisplayName}
                          {item.fileSize > 0 ? ` · ${formatBytes(item.fileSize)}` : ""}
                        </span>
                        <div className="ws-img-card-actions">
                          {item.status === "ready" && resolvedVideoUrl && (
                            <>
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
        </dialog>
      )}
    </section>
  );
}
