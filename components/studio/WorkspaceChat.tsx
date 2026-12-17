"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  ArrowUp,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Coins,
  Copy,
  FileText,
  Forward,
  LoaderCircle,
  MessageSquare,
  Paperclip,
  Plus,
  Reply,
  Sparkles,
  Square,
  Upload,
  X,
} from "lucide-react";
import {
  FILE_INPUT_ACCEPT,
  formatAttachmentSize,
  MAX_ATTACHMENTS_PER_TURN,
  type UploadedAttachmentInput,
} from "@/lib/agent/attachments";
import { api, errorText } from "@/lib/browser-api";
import { withBasePath } from "@/lib/base-path";
import type { AutoRouteDecision } from "@/lib/agent/auto-router";
import { isAutoSelection, type ModelSelection } from "@/lib/models";
import type { ActiveChatRunSnapshot } from "@/lib/platform/chat-run-manager";
import type { ChatMessageRecord, ChatSessionSummary } from "@/lib/platform/chat-sessions";
import {
  extractDroppedFiles,
  fitAttachmentsToPayloadBudget,
  readBrowserAttachmentFile,
} from "./attachment-reader";
import { RichMessageContent } from "./ChatRichCards";
import { ModelPicker, type ModelCatalog } from "./ModelPicker";
import type { PricingView } from "./PricingDialog";

const CHAT_STARTERS = [
  {
    label: "四平台购物比价",
    prompt: "我想买一件男士轻薄羽绒服，请帮我同时查棱创商城现货，并对比京东、淘宝和拼多多的价格与链接，给我最优推荐。",
  },
  {
    label: "今日棱视资讯速览",
    prompt: "帮我看看今日棱视资讯有哪些值得关注的全球热点新闻，并提炼 3 个对科技/商业最有启发的观点。",
  },
  {
    label: "Orca 多 Agent 协同调研",
    prompt: "启动多 Agent 并行协同：一边查今天棱视资讯的最新科技热点，一边去棱创商城和京东/淘宝比价一款适合送礼的数码耳机，最后汇总给我一份报告。",
  },
  {
    label: "15 秒商品带货视频脚本",
    prompt: "帮我写一段 15 秒人物讲解商品的短视频提示词（含镜头运动与光影细节），方便我直接去 AI 视频工坊生成。",
  },
];

interface LiveMessage extends ChatMessageRecord {
  streaming?: boolean;
  routeDecision?: AutoRouteDecision;
}

export function WorkspaceChat({
  sessionId,
  catalog,
  model,
  onSelectModel,
  onSessionLoaded,
  onSessionModelUsed,
  onSessionCreated,
  onSessionTitleUpdated,
  onStartNewChat,
  onOpenPricing,
}: {
  sessionId?: string;
  catalog: ModelCatalog;
  model: ModelSelection;
  onSelectModel: (choice: ModelSelection) => void;
  onSessionLoaded?: (session: ChatSessionSummary) => void;
  onSessionModelUsed?: (sessionId: string, model: ModelSelection) => void;
  onSessionCreated: (session: ChatSessionSummary) => void;
  onSessionTitleUpdated: (sessionId: string, title: string) => void;
  onStartNewChat: () => void;
  onOpenPricing: (view: PricingView, banner?: string) => void;
}) {
  const [title, setTitle] = useState("自由对话");
  const [messages, setMessages] = useState<LiveMessage[]>([]);
  const [loading, setLoading] = useState(Boolean(sessionId));
  const [prompt, setPrompt] = useState("");
  const [attachments, setAttachments] = useState<UploadedAttachmentInput[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const dragDepthRef = useRef(0);
  const [parsingAttachments, setParsingAttachments] = useState<{ done: number; total: number } | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [forwardMenuId, setForwardMenuId] = useState<string | null>(null);
  const [forwardedNoteId, setForwardedNoteId] = useState<string | null>(null);
  const [totalCredits, setTotalCredits] = useState(0);
  const [openReasoning, setOpenReasoning] = useState<Record<string, boolean>>({});
  const autoRoute = isAutoSelection(model);

  useEffect(() => {
    try {
      const prefill = sessionStorage.getItem("lc-prefill-chat-prompt");
      if (prefill) {
        sessionStorage.removeItem("lc-prefill-chat-prompt");
        setPrompt(prefill);
      }
    } catch {
      // ignore
    }
  }, [sessionId]);
  const activeSessionRef = useRef<string | undefined>(sessionId);
  const sseAbortRef = useRef<AbortController | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const skipNextFetchRef = useRef<string | null>(null);
  const onSessionLoadedRef = useRef(onSessionLoaded);
  onSessionLoadedRef.current = onSessionLoaded;
  const onSessionTitleUpdatedRef = useRef(onSessionTitleUpdated);
  onSessionTitleUpdatedRef.current = onSessionTitleUpdated;

  const consumeChatStream = useCallback(
    async (
      response: Response,
      opts: {
        initialSessionId?: string;
        placeholderId: string;
        controller: AbortController;
        sentModel: ModelSelection;
        nowIso: string;
      },
    ) => {
      let boundSessionId = opts.initialSessionId;
      const isCurrentSession = () => activeSessionRef.current === boundSessionId;
      const reader = response.body?.getReader();
      if (!reader) throw new Error("未收到流式响应");
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buffer.indexOf("\n\n")) !== -1) {
          const block = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          let evt = "message";
          let dataStr = "";
          for (const line of block.split("\n")) {
            if (line.startsWith("event:")) evt = line.slice(6).trim();
            else if (line.startsWith("data:")) dataStr += line.slice(5).trim();
          }
          if (!dataStr) continue;
          interface StreamPayload {
            sessionId?: string;
            isNew?: boolean;
            title?: string;
            chunk?: string;
            message?: string;
            assistantMessage?: LiveMessage;
            billedCredits?: number;
            content?: string;
            reasoning?: string;
            provider?: string;
            model?: string;
            createdAt?: string;
            route?: AutoRouteDecision;
          }
          let payload: StreamPayload;
          try {
            payload = JSON.parse(dataStr) as StreamPayload;
          } catch {
            continue;
          }
          if (evt === "meta" && payload.sessionId) {
            boundSessionId = payload.sessionId;
            if (payload.route) {
              const decision = payload.route;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === opts.placeholderId
                    ? {
                        ...m,
                        provider: decision.provider,
                        model: decision.model,
                        routeDecision: decision,
                      }
                    : m,
                ),
              );
            }
            if (payload.isNew) {
              activeSessionRef.current = payload.sessionId;
              skipNextFetchRef.current = payload.sessionId;
              setTitle(payload.title || "新对话");
              onSessionCreated({
                id: payload.sessionId,
                title: payload.title || "新对话",
                provider: opts.sentModel.provider,
                model: opts.sentModel.model,
                reasoningEffort: opts.sentModel.reasoningEffort,
                createdAt: opts.nowIso,
                updatedAt: opts.nowIso,
              });
            }
          } else if (evt === "snapshot") {
            if (!isCurrentSession()) continue;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === opts.placeholderId
                  ? {
                      ...m,
                      content: typeof payload.content === "string" ? payload.content : m.content,
                      reasoning: typeof payload.reasoning === "string" ? payload.reasoning : m.reasoning,
                      provider: payload.provider || m.provider,
                      model: payload.model || m.model,
                      streaming: true,
                    }
                  : m,
              ),
            );
            if (payload.reasoning) {
              setOpenReasoning((prev) =>
                prev[opts.placeholderId] === undefined ? { ...prev, [opts.placeholderId]: true } : prev,
              );
            }
          } else if (evt === "reasoning" && typeof payload.chunk === "string") {
            if (!isCurrentSession()) continue;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === opts.placeholderId ? { ...m, reasoning: (m.reasoning || "") + payload.chunk } : m,
              ),
            );
            setOpenReasoning((prev) =>
              prev[opts.placeholderId] === undefined ? { ...prev, [opts.placeholderId]: true } : prev,
            );
          } else if (evt === "delta" && typeof payload.chunk === "string") {
            if (!isCurrentSession()) continue;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === opts.placeholderId ? { ...m, content: m.content + payload.chunk } : m,
              ),
            );
          } else if (evt === "title" && payload.sessionId && payload.title) {
            onSessionTitleUpdatedRef.current(payload.sessionId, payload.title);
            if (activeSessionRef.current === payload.sessionId) {
              setTitle(payload.title);
            }
          } else if (evt === "done" && payload.assistantMessage) {
            if (!isCurrentSession()) continue;
            const finalMsg = payload.assistantMessage as ChatMessageRecord;
            setMessages((prev) =>
              prev.map((m) => (m.id === opts.placeholderId ? { ...finalMsg, streaming: false } : m)),
            );
            if (typeof payload.billedCredits === "number" && payload.billedCredits > 0) {
              setTotalCredits((prev) => prev + payload.billedCredits!);
            }
            setStreaming(false);
          } else if (evt === "error") {
            if (!isCurrentSession()) continue;
            setErrorMsg(payload.message || "对话生成中断");
            setMessages((prev) =>
              prev.map((m) =>
                m.id === opts.placeholderId
                  ? { ...m, content: m.content || `（生成失败：${payload.message || "请重试"}）`, streaming: false }
                  : m,
              ),
            );
            setStreaming(false);
          }
        }
      }
      if (!opts.controller.signal.aborted && isCurrentSession()) {
        setStreaming(false);
        setMessages((prev) => prev.map((m) => (m.id === opts.placeholderId ? { ...m, streaming: false } : m)));
      }
    },
    [onSessionCreated],
  );

  useEffect(() => {
    // Skip re-fetching if we just created and are actively streaming this exact session in-place
    if (sessionId && skipNextFetchRef.current === sessionId) {
      skipNextFetchRef.current = null;
      activeSessionRef.current = sessionId;
      return;
    }

    // Detach previous local SSE listener ONLY; background generation on server continues uninterrupted!
    sseAbortRef.current?.abort();
    sseAbortRef.current = null;
    activeSessionRef.current = sessionId;

    let active = true;
    async function syncSession() {
      if (!sessionId) {
        await Promise.resolve();
        if (!active) return;
        setTitle("自由对话");
        setMessages([]);
        setTotalCredits(0);
        setStreaming(false);
        setLoading(false);
        setErrorMsg("");
        return;
      }
      await Promise.resolve();
      if (!active) return;
      setStreaming(false);
      setLoading(true);
      setErrorMsg("");
      try {
        const res = await api<{
          session: ChatSessionSummary;
          messages: ChatMessageRecord[];
          activeRun?: ActiveChatRunSnapshot | null;
          totalCredits?: number;
        }>(`/api/chat/sessions/${encodeURIComponent(sessionId)}`);
        if (!active) return;
        setTitle(res.session.title);
        setTotalCredits(typeof res.totalCredits === "number" ? res.totalCredits : 0);
        onSessionLoadedRef.current?.(res.session);

        const baseMessages: LiveMessage[] = res.messages || [];
        const liveRun = res.activeRun;
        if (liveRun && liveRun.status === "running") {
          const placeholderId = liveRun.assistantMessageId;
          const alreadySaved = baseMessages.some((m) => m.id === placeholderId);
          setMessages(
            alreadySaved
              ? baseMessages
              : [
                  ...baseMessages,
                  {
                    id: placeholderId,
                    role: "assistant",
                    content: liveRun.content || "",
                    reasoning: liveRun.reasoning || "",
                    provider: liveRun.provider,
                    model: liveRun.model,
                    createdAt: liveRun.createdAt,
                    streaming: true,
                  },
                ],
          );
          if (liveRun.reasoning) {
            setOpenReasoning((prev) => ({ ...prev, [placeholderId]: true }));
          }
          setStreaming(true);
          setLoading(false);

          const controller = new AbortController();
          sseAbortRef.current = controller;
          try {
            const streamRes = await fetch(
              withBasePath(`/api/chat/stream?sessionId=${encodeURIComponent(sessionId)}`),
              {
                method: "GET",
                credentials: "same-origin",
                signal: controller.signal,
              },
            );
            if (streamRes.ok && active) {
              await consumeChatStream(streamRes, {
                initialSessionId: sessionId,
                placeholderId,
                controller,
                sentModel: {
                  provider: liveRun.provider,
                  model: liveRun.model,
                  reasoningEffort: liveRun.reasoningEffort ?? undefined,
                },
                nowIso: liveRun.createdAt,
              });
            }
          } catch {
            // Detached while switching away; server continues running cleanly
          } finally {
            if (sseAbortRef.current === controller) {
              sseAbortRef.current = null;
            }
          }
          return;
        }

        setMessages(baseMessages);
      } catch (err) {
        if (active) setErrorMsg(errorText(err));
      } finally {
        if (active) setLoading(false);
      }
    }
    void syncSession();
    return () => {
      active = false;
    };
  }, [sessionId, consumeChatStream]);

  useEffect(() => {
    const el = logRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, streaming]);

  useEffect(() => {
    return () => {
      // Only detach browser SSE reader on unmount; server-side chat generation continues & saves!
      sseAbortRef.current?.abort();
    };
  }, []);

  const addFiles = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files);
      if (!list.length) return;
      setErrorMsg("");
      const remaining = MAX_ATTACHMENTS_PER_TURN - attachments.length;
      if (remaining <= 0) {
        setErrorMsg(`单条消息最多上传 ${MAX_ATTACHMENTS_PER_TURN} 个图片或文件。`);
        return;
      }
      const slice = list.slice(0, remaining);
      const errors: string[] = [];
      if (list.length > remaining) {
        errors.push(`超出数量上限，已自动选取前 ${remaining} 个文件（单次最多 ${MAX_ATTACHMENTS_PER_TURN} 个）。`);
      }
      setParsingAttachments({ done: 0, total: slice.length });
      const added: UploadedAttachmentInput[] = [];
      try {
        for (let i = 0; i < slice.length; i++) {
          const f = slice[i];
          try {
            added.push(await readBrowserAttachmentFile(f, { includeRawBinary: false }));
          } catch (err) {
            errors.push(err instanceof Error ? err.message : `读取 ${f.name} 失败`);
          }
          setParsingAttachments({ done: i + 1, total: slice.length });
        }
      } finally {
        setParsingAttachments(null);
      }
      if (added.length) {
        setAttachments((prev) => [...prev, ...added].slice(0, MAX_ATTACHMENTS_PER_TURN));
      }
      if (errors.length) {
        setErrorMsg(errors.join(" "));
      }
    },
    [attachments.length],
  );

  function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const items = e.clipboardData?.items;
    if (!items?.length) return;
    const files: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === "file") {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length) {
      e.preventDefault();
      void addFiles(files);
    }
  }

  function hasDraggedFiles(dt: DataTransfer | null): boolean {
    if (!dt) return false;
    return Array.from(dt.types || []).includes("Files");
  }

  function handleDragEnter(e: DragEvent<HTMLElement>) {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragOver(true);
  }

  function handleDragOver(e: DragEvent<HTMLElement>) {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (!dragOver) setDragOver(true);
  }

  function handleDragLeave(e: DragEvent<HTMLElement>) {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setDragOver(false);
    }
  }

  function handleDrop(e: DragEvent<HTMLElement>) {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragOver(false);
    const dt = e.dataTransfer;
    void extractDroppedFiles(dt).then((dropped) => {
      if (dropped.length) {
        void addFiles(dropped);
      }
    });
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== "Enter" || e.shiftKey || e.altKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    e.currentTarget.form?.requestSubmit();
  }

  function stopStreaming() {
    const targetSessionId = activeSessionRef.current;
    if (targetSessionId) {
      void fetch(withBasePath(`/api/chat/stream?sessionId=${encodeURIComponent(targetSessionId)}`), {
        method: "DELETE",
        credentials: "same-origin",
      }).catch(() => {});
    }
    sseAbortRef.current?.abort();
    sseAbortRef.current = null;
    setStreaming(false);
    setMessages((prev) => prev.map((m) => (m.streaming ? { ...m, streaming: false } : m)));
  }

  async function sendChat(event: FormEvent) {
    event.preventDefault();
    if ((!prompt.trim() && attachments.length === 0) || streaming) return;
    const userText = prompt.trim() || "请帮我分析上传的图片或文件内容。";
    const sendAtts = [...attachments];
    const sentModel = { ...model };
    const initialSessionId = activeSessionRef.current || undefined;
    const displayText =
      sendAtts.length > 0
        ? `${userText}\n\n${sendAtts.map((a) => `[已附带${a.kind === "image" ? "图片" : "文件"}: ${a.name}]`).join(" ")}`
        : userText;

    const tempUserId = `u-${Date.now()}`;
    const tempAssistantId = `a-${Date.now()}`;
    const nowIso = new Date().toISOString();

    if (initialSessionId) {
      onSessionModelUsed?.(initialSessionId, sentModel);
    }

    setPrompt("");
    setAttachments([]);
    setErrorMsg("");
    setStreaming(true);
    setMessages((prev) => [
      ...prev,
      { id: tempUserId, role: "user", content: displayText, createdAt: nowIso },
      {
        id: tempAssistantId,
        role: "assistant",
        content: "",
        reasoning: "",
        provider: sentModel.provider,
        model: sentModel.model,
        createdAt: nowIso,
        streaming: true,
      },
    ]);

    const controller = new AbortController();
    sseAbortRef.current = controller;

    try {
      const response = await fetch(withBasePath("/api/chat/stream"), {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: initialSessionId,
          prompt: userText,
          attachments: sendAtts.length ? fitAttachmentsToPayloadBudget(sendAtts) : undefined,
          provider: sentModel.provider,
          model: sentModel.model,
          reasoningEffort: sentModel.reasoningEffort,
          autoRoute,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errBody = (await response.json().catch(() => null)) as { error?: string; code?: string } | null;
        const msg = errBody?.error || `请求失败（HTTP ${response.status}）`;
        if (activeSessionRef.current === initialSessionId) {
          setErrorMsg(msg);
          setMessages((prev) => prev.filter((m) => m.id !== tempAssistantId));
        }
        if (response.status === 402) {
          onOpenPricing(errBody?.code === "INSUFFICIENT_CREDITS" ? "credits" : "plans", msg);
        }
        return;
      }

      await consumeChatStream(response, {
        initialSessionId,
        placeholderId: tempAssistantId,
        controller,
        sentModel,
        nowIso,
      });
    } catch (err) {
      if (!controller.signal.aborted && activeSessionRef.current === initialSessionId) {
        setErrorMsg(err instanceof Error ? err.message : "网络连接失败，请重试。");
        setMessages((prev) => prev.map((m) => (m.id === tempAssistantId ? { ...m, streaming: false } : m)));
      }
    } finally {
      if (sseAbortRef.current === controller) {
        sseAbortRef.current = null;
        setStreaming(false);
      }
    }
  }

  async function copyContent(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
    } catch {
      // ignore
    }
  }

  const canSend = (Boolean(prompt.trim()) || attachments.length > 0) && !streaming && !parsingAttachments;
  const remainingSlots = Math.max(0, MAX_ATTACHMENTS_PER_TURN - attachments.length);

  return (
    <section
      className={`ws-chat-mode${dragOver ? " is-drop-active" : ""}`}
      aria-label="自由多轮对话"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {dragOver && (
        <div className="ws-drop-overlay" aria-hidden="true">
          <div className="ws-drop-overlay-card">
            <span className="ws-drop-overlay-icon">
              <Upload size={26} />
            </span>
            <strong>松开鼠标，批量上传文件</strong>
            <p>
              支持同时拖入多个文件或文件夹 · 单次最多 {MAX_ATTACHMENTS_PER_TURN} 个
              {remainingSlots > 0 ? `（当前还可添加 ${remainingSlots} 个）` : "（已达上限）"}
            </p>
          </div>
        </div>
      )}
      <div className="ws-chat-mode-head">
        <div className="ws-chat-mode-title">
          <MessageSquare size={16} aria-hidden="true" />
          <h1 title={title}>{title}</h1>
          <span className="ws-chat-mode-badge">
            {autoRoute ? "智能选模型 · 比价 / 资讯 / 多 Agent 一站式总台" : "手动模型 · 多轮记忆对话"}
          </span>
        </div>
        <button type="button" className="ws-outlined" onClick={onStartNewChat}>
          <Plus size={14} aria-hidden="true" />
          新建对话
        </button>
      </div>

      <div className="ws-chat-mode-log" ref={logRef}>
        {loading ? (
          <div className="ws-chat-mode-empty">
            <LoaderCircle size={22} className="ws-spin" />
            <p>正在加载历史对话上下文…</p>
          </div>
        ) : messages.length === 0 ? (
          <div className="ws-chat-mode-empty">
            <span className="ws-welcome-pill">
              <Sparkles size={13} aria-hidden="true" />
              棱创AI 智能总台 · 自动匹配最优模型与工具
            </span>
            <h2>想干什么？直接说需求就行</h2>
            <p>
              无需纠结选模型或切换平台：买东西自动对比棱创商城、京东与淘宝；看热点直连棱视资讯；复杂任务自动拉起多 Agent 并行协调，写代码和生视频在后台跑完随时提醒你。
            </p>
            <div className="ws-chat-starters">
              {CHAT_STARTERS.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className="ws-chat-starter"
                  onClick={() => setPrompt(item.prompt)}
                >
                  <strong>{item.label}</strong>
                  <span>{item.prompt}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="ws-chat-mode-messages">
            {messages.map((m) => {
              const reasoningOpen = Boolean(openReasoning[m.id]);
              return (
                <article key={m.id} className={`ws-turn ${m.role}`}>
                  <div className="ws-turn-meta">
                    <strong>{m.role === "user" ? "你" : m.model ? `棱创AI · ${m.model}` : "棱创AI"}</strong>
                    <time dateTime={m.createdAt}>
                      {new Date(m.createdAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}
                    </time>
                  </div>
                  {m.role === "assistant" && m.reasoning && (
                    <div className="ws-chat-reasoning">
                      <button
                        type="button"
                        className="ws-chat-reasoning-toggle"
                        onClick={() => setOpenReasoning((prev) => ({ ...prev, [m.id]: !prev[m.id] }))}
                      >
                        <Brain size={13} aria-hidden="true" />
                        <span>{m.streaming && !m.content ? "正在深度思考…" : "深度思考过程"}</span>
                        {reasoningOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      </button>
                      {reasoningOpen && <pre className="ws-chat-reasoning-body">{m.reasoning}</pre>}
                    </div>
                  )}
                  {m.role === "assistant" && m.routeDecision && (
                    <div className="ws-route-banner">
                      <Sparkles size={11} aria-hidden="true" />
                      <span>
                        {m.routeDecision.intentLabel} · {m.routeDecision.reason}
                      </span>
                    </div>
                  )}
                  {m.role === "assistant" ? (
                    <>
                      {m.content ? (
                        <RichMessageContent text={m.content} />
                      ) : m.streaming ? (
                        <p className="ws-chat-typing">正在智能匹配模型并调度子 Agent…</p>
                      ) : null}
                      {!m.streaming && m.content && (
                        <div className="ws-msg-actions">
                          {forwardedNoteId === m.id && <span className="ws-msg-action-note">已转发</span>}
                          <button
                            type="button"
                            className="ws-msg-action-btn"
                            onClick={() => void copyContent(m.id, m.content)}
                          >
                            {copiedId === m.id ? <Check size={12} /> : <Copy size={12} />}
                            <span>{copiedId === m.id ? "已拷贝" : "拷贝"}</span>
                          </button>
                          <div className="ws-msg-forward-wrap">
                            <button
                              type="button"
                              className="ws-msg-action-btn"
                              onClick={() => setForwardMenuId((prev) => (prev === m.id ? null : m.id))}
                            >
                              <Forward size={12} />
                              <span>转发</span>
                            </button>
                            {forwardMenuId === m.id && (
                              <div className="ws-msg-forward-menu" role="menu">
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setForwardMenuId(null);
                                    setPrompt(m.content);
                                    setForwardedNoteId(m.id);
                                    setTimeout(() => setForwardedNoteId((p) => (p === m.id ? null : p)), 1500);
                                  }}
                                >
                                  <Reply size={12} /> 填入当前输入框
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setForwardMenuId(null);
                                    void copyContent(m.id, `【转发自 棱创AI】\n${m.content}`);
                                    setForwardedNoteId(m.id);
                                    setTimeout(() => setForwardedNoteId((p) => (p === m.id ? null : p)), 1500);
                                  }}
                                >
                                  <Copy size={12} /> 复制为转发文本
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <p className="turn-content">{m.content}</p>
                      {m.content && (
                        <div className="ws-msg-actions">
                          {forwardedNoteId === m.id && <span className="ws-msg-action-note">已转发</span>}
                          <button
                            type="button"
                            className="ws-msg-action-btn"
                            onClick={() => void copyContent(m.id, m.content)}
                          >
                            {copiedId === m.id ? <Check size={12} /> : <Copy size={12} />}
                            <span>{copiedId === m.id ? "已拷贝" : "拷贝"}</span>
                          </button>
                          <div className="ws-msg-forward-wrap">
                            <button
                              type="button"
                              className="ws-msg-action-btn"
                              onClick={() => setForwardMenuId((prev) => (prev === m.id ? null : m.id))}
                            >
                              <Forward size={12} />
                              <span>转发</span>
                            </button>
                            {forwardMenuId === m.id && (
                              <div className="ws-msg-forward-menu" role="menu">
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setForwardMenuId(null);
                                    setPrompt(m.content);
                                    setForwardedNoteId(m.id);
                                    setTimeout(() => setForwardedNoteId((p) => (p === m.id ? null : p)), 1500);
                                  }}
                                >
                                  <Reply size={12} /> 填入当前输入框
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setForwardMenuId(null);
                                    void copyContent(m.id, `【转发自 我的提问】\n${m.content}`);
                                    setForwardedNoteId(m.id);
                                    setTimeout(() => setForwardedNoteId((p) => (p === m.id ? null : p)), 1500);
                                  }}
                                >
                                  <Copy size={12} /> 复制为转发文本
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>

      <div className="ws-chat-mode-footer">
        <form
          className={`ws-composer size-md${dragOver ? " is-drag-over" : ""}`}
          onSubmit={sendChat}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={FILE_INPUT_ACCEPT}
            hidden
            onChange={(e) => {
              if (e.target.files?.length) void addFiles(e.target.files);
              e.currentTarget.value = "";
            }}
          />
          {(attachments.length > 0 || parsingAttachments) && (
            <div className="ws-attach-tray" aria-label="已选附件">
              {attachments.map((att, idx) => (
                <div key={`${att.name}-${att.size}-${idx}`} className="ws-attach-chip">
                  {att.kind === "image" ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img src={att.data} alt={att.name} className="ws-attach-thumb" />
                  ) : (
                    <span className="ws-attach-file-icon" aria-hidden="true">
                      <FileText size={16} />
                    </span>
                  )}
                  <div className="ws-attach-meta">
                    <span title={att.name}>{att.name}</span>
                    <small>{formatAttachmentSize(att.size)}</small>
                  </div>
                  <button
                    type="button"
                    className="ws-attach-remove"
                    aria-label={`移除 ${att.name}`}
                    onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
              {parsingAttachments && (
                <div className="ws-attach-parsing" role="status">
                  <LoaderCircle size={14} className="ws-spin" aria-hidden="true" />
                  <span>
                    正在批量解析 ({parsingAttachments.done}/{parsingAttachments.total})…
                  </span>
                </div>
              )}
              {attachments.length >= 2 && !parsingAttachments && (
                <button
                  type="button"
                  className="ws-attach-clear-btn"
                  onClick={() => {
                    setAttachments([]);
                    setErrorMsg("");
                  }}
                >
                  清空全部
                </button>
              )}
            </div>
          )}
          <textarea
            value={prompt}
            readOnly={streaming}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            onChange={(e) => {
              setPrompt(e.target.value);
              if (errorMsg) setErrorMsg("");
            }}
            placeholder={`输入问题开始连续对话（支持粘贴截图 / 批量拖拽上传，最多 ${MAX_ATTACHMENTS_PER_TURN} 个文件）…`}
            maxLength={8000}
          />
          {errorMsg && (
            <p role="alert" className="ws-error">
              {errorMsg}
            </p>
          )}
          <div className="ws-composer-bar">
            <div className="ws-composer-left">
              <button
                type="button"
                className="ws-attach-btn"
                disabled={streaming || Boolean(parsingAttachments) || attachments.length >= MAX_ATTACHMENTS_PER_TURN}
                title={`上传图片或文件（最多 ${MAX_ATTACHMENTS_PER_TURN} 个，支持多选、粘贴截图或批量拖拽上传）`}
                onClick={() => fileInputRef.current?.click()}
              >
                <Paperclip size={15} aria-hidden="true" />
                <span>{attachments.length > 0 ? `附件 ${attachments.length}/${MAX_ATTACHMENTS_PER_TURN}` : "图片/文件"}</span>
              </button>
              {(sessionId || totalCredits > 0) && (
                <span className="ws-composer-credits" title="当前对话累计消耗积分">
                  <Coins size={13} aria-hidden="true" />
                  <span>
                    本对话已耗 <strong>{totalCredits.toLocaleString("zh-CN")}</strong> 积分
                  </span>
                </span>
              )}
            </div>
            <div className="ws-composer-model-slot">
              <ModelPicker disabled={streaming} catalog={catalog} value={model} onChange={onSelectModel} label="对话模型" />
            </div>
            {streaming ? (
              <button
                type="button"
                className="ws-submit ws-submit-stop"
                aria-label="停止回复"
                title="停止回复"
                onClick={stopStreaming}
              >
                <Square size={14} />
              </button>
            ) : (
              <button type="submit" className="ws-submit" disabled={!canSend} aria-label="发送" title="发送">
                <ArrowUp size={19} />
              </button>
            )}
          </div>
        </form>
      </div>
    </section>
  );
}
