"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type CSSProperties, type DragEvent, type FormEvent, type KeyboardEvent } from "react";
import {
  ArrowRight,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  CircleUserRound,
  Coins,
  FileText,
  Folder,
  FolderGit2,
  Gamepad2,
  Globe,
  ListPlus,
  LoaderCircle,
  MessageCircle,
  Monitor,
  Paperclip,
  Pencil,
  Plus,
  Search,
  Server,
  Smartphone,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import { useBrandTheme, usePreference } from "@/lib/local-preference";
import { encodeModelChoice, ModelPicker, readModelChoice, useModelCatalog } from "./ModelPicker";
import { AUTO_MODEL_SELECTION, type ModelSelection, type Provider } from "@/lib/models";
import { BrandMark } from "@/components/BrandMark";
import { api, errorText, RequestError } from "@/lib/browser-api";
import { withBasePath } from "@/lib/base-path";
import { Sidebar, type Appearance, type ChatSessionItem, type ProjectSummary, type ThreadSummary } from "./Sidebar";
import { ProjectTools, type Tool } from "./ProjectTools";
import { ChatHeadActions, NewThread } from "./ThreadControls";
import { ConversationTurn, type ForwardMode } from "./ConversationTurn";
import { CurrentProgress, taskAnchor } from "./GenerationActivity";
import {
  FILE_INPUT_ACCEPT,
  formatAttachmentSize,
  MAX_ATTACHMENTS_PER_TURN,
  stripAttachmentMarker,
  type UploadedAttachmentInput,
} from "@/lib/agent/attachments";
import { isTerminalRun } from "@/lib/agent/types";
import {
  extractDroppedFiles,
  fitAttachmentsToPayloadBudget,
  readBrowserAttachmentFile,
} from "./attachment-reader";
import { useSandboxStream } from "./useSandboxStream";
import type { SandboxInfo } from "@/lib/sandbox/types";
import { conversationTurns, taskLabel, useTabDraft, visibleTasks, working, workspaceLink, type Detail, type Thread } from "./thread-state";
import { clearThreadDataCache, evictProjectCache, updateCachedProjectTitle, useThreadData } from "./useThreadData";
import { DeleteProjectDialog, RenameProjectDialog } from "./ProjectDialogs";
import { WorkspaceCases } from "./WorkspaceCases";
import { WorkspacePlaza } from "./WorkspacePlaza";
import { WorkspaceBilling, type BillingTab } from "./WorkspaceBilling";
import { WorkspaceChat } from "./WorkspaceChat";
import { WorkspaceImageStudio } from "./WorkspaceImageStudio";
import { WorkspaceVideoStudio } from "./WorkspaceVideoStudio";
import { WorkspaceAgentHub } from "./WorkspaceAgentHub";
import { WorkspaceAgentPlaza } from "./WorkspaceAgentPlaza";
import { WorkspaceMall } from "./WorkspaceMall";
import { WorkspaceNews } from "./WorkspaceNews";
import { WorkspaceTokenCenter } from "./WorkspaceTokenCenter";
import { BackgroundTasksCapsule } from "./BackgroundTasksCapsule";
import type { ChatSessionSummary } from "@/lib/platform/chat-sessions";
import type { ShowcaseCase } from "@/components/landing/gallery-data";
import { ProfilePage } from "./Profile";
import { ImportSource } from "./ImportSource";
import { AccountLink } from "./AccountDialog";
import type { MembershipTier } from "@/components/MembershipBadge";
import type { SshHostSummary } from "@/lib/platform/ssh-hosts";
import { PricingDialog, type PricingView } from "./PricingDialog";
import { PanelDivider, useWorkspaceWidths } from "./PanelDivider";
import "./workspace.css";
import "./workspace-models.css";
import "./workspace-activity.css";
import "./ecosystem-hub.css";

const SSH_QUICK_PROMPTS: Array<{ label: string; text: string }> = [
  {
    label: "查看服务器状态",
    text: "请通过 SSH 连接该主机，检查系统负载、内存、磁盘空间以及当前运行的服务/容器状态。",
  },
  {
    label: "部署当前项目",
    text: "请先在沙箱构建当前项目，再通过 SSH 上传并部署到该主机（部署前先检查目标目录和端口占用，不要影响无关服务）。",
  },
  {
    label: "排查服务日志",
    text: "请通过 SSH 登录该主机，查看最近的服务运行日志与报错信息，并总结排查结果与修复建议。",
  },
  {
    label: "只读环境巡检",
    text: "请通过 SSH 登录该主机（仅执行只读检查命令，不做修改），帮我梳理当前 Nginx、Docker 和端口监听情况。",
  },
];

type User = { email: string; membershipTier?: MembershipTier };
const suggestions = [
  {
    title: "做一个公司官网",
    icon: Globe,
    prompt: "给一家室内设计工作室做公司官网，有作品集、服务介绍和联系方式。",
  },
  {
    title: "做一个客户管理系统",
    icon: Users,
    prompt: "给一家小店做会员登记网页，可以新增姓名和手机号码、查看列表并按手机号搜索。",
  },
  {
    title: "做一个小游戏",
    icon: Gamepad2,
    prompt: "做一个网页版翻牌记忆小游戏，支持重新开始，记录最佳成绩。",
  },
];
function followKeys(e: KeyboardEvent<HTMLTextAreaElement>) {
  if (
    e.key !== "Enter" ||
    e.shiftKey ||
    e.altKey ||
    e.nativeEvent.isComposing ||
    e.nativeEvent.keyCode === 229
  )
    return;
  if (!e.metaKey && !e.ctrlKey && window.matchMedia("(pointer:coarse)").matches) return;
  e.preventDefault();
  e.currentTarget.form?.requestSubmit();
}
export function Workspace({
  projectId,
  threadId,
  chatId,
  keyProvider,
  view = "new",
  billingTab = "credits",
  plazaBuyProjectId,
  plazaPurchasedProjectId,
  initialQuery,
}: {
  projectId?: string;
  threadId?: string;
  chatId?: string;
  keyProvider?: Provider;
  view?: "new" | "projects" | "profile" | "cases" | "plaza" | "images" | "videos" | "agents" | "agent-world" | "chat" | "billing" | "mall" | "news" | "tokens";
  billingTab?: BillingTab;
  plazaBuyProjectId?: string;
  plazaPurchasedProjectId?: string;
  initialQuery?: string;
}) {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null),
    [name, setName] = useState(""),
    [avatarUrl, setAvatarUrl] = useState<string | null>(null),
    [projects, setProjects] = useState<ProjectSummary[]>([]),
    [chatSessions, setChatSessions] = useState<ChatSessionItem[]>([]),
    [chatModelsById, setChatModelsById] = useState<Record<string, { provider: string; model: string; reasoningEffort: string | null }>>({}),
    [imageStudioState, setImageStudioState] = useState<{ loaded: boolean; enabled: boolean }>({
      loaded: false,
      enabled: false,
    }),
    [videoStudioState, setVideoStudioState] = useState<{ loaded: boolean; enabled: boolean }>({
      loaded: false,
      enabled: false,
    });
  const [threadsByProject, setThreadsByProject] = useState<Record<string, ThreadSummary[]>>({});
  const [loadingThreads, setLoadingThreads] = useState<Record<string, boolean>>({});
  const [pendingNewThread, setPendingNewThread] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProjectSummary | null>(null);
  const [renameTarget, setRenameTarget] = useState<ProjectSummary | null>(null);
  const [projectQuery, setProjectQuery] = useState("");
  const [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [sendErrorState, setSendErrorState] = useState<{ scope: string; text: string }>({ scope: "", text: "" }),
    [retry, setRetry] = useState(0);
  const [sending, setSending] = useState(false),
    [more, setMore] = useState(false),
    [showImport, setShowImport] = useState(false);
  const [newAppKind, setNewAppKind] = useState<"web" | "miniprogram">("web");
  const [sandboxUrlState, setSandboxUrlState] = useState<{ scope: string; url: string | null }>({ scope: "", url: null });
  const [focusFileState, setFocusFileState] = useState<{ scope: string; path: string | null }>({ scope: "", path: null });
  const [tool, setTool] = useState<Tool | null>(null),
    [previewState, setPreviewState] = useState<{ scope: string; version: string | null }>({ scope: "", version: null }),
    [toolsOpen, setToolsOpen] = useState(false),
    [showPricing, setShowPricing] = useState<{ view: PricingView; banner?: string } | null>(null),
    [drawer, setDrawer] = useState(false);
  const { theme, setTheme } = useBrandTheme();
  const [color, setColor] = usePreference("lc-studio-color", "indigo");
  const [inputSize, setInputSize] = usePreference("lc-workspace-input", "标准");
  const [fold, setFold] = usePreference("lc-workspace-collapsed", "false");
  const collapsed = fold === "true";
  const widths = useWorkspaceWidths(collapsed);
  const mobileToolsButton = useRef<HTMLButtonElement>(null);
  const backToChatButton = useRef<HTMLButtonElement>(null);
  const moveMobileFocus = useRef(false);
  useLayoutEffect(() => {
    if (!moveMobileFocus.current) return;
    moveMobileFocus.current = false;
    (toolsOpen ? backToChatButton : mobileToolsButton).current?.focus({preventScroll: true});
  }, [toolsOpen]);
  const catalog = useModelCatalog();
  const selected = threadId ?? projectId ?? "";
  const scope = projectId
    ? `lc:workspace:project:${projectId}:${selected}:`
    : view === "chat"
      ? chatId
        ? `lc:workspace:chat:${chatId}:`
        : "lc:workspace:chat:new:"
      : "lc:workspace:new:";
  const [prompt, setPrompt] = useTabDraft(scope + "prompt");
  useEffect(() => {
    if (projectId || view !== "new") return;
    try {
      const prefill = sessionStorage.getItem("lc-prefill-new-app-prompt");
      if (prefill) {
        sessionStorage.removeItem("lc-prefill-new-app-prompt");
        setPrompt(prefill);
      }
    } catch {
      // ignore
    }
  }, [projectId, view, setPrompt]);
  const [choice, setChoice] = useTabDraft(scope + "model");
  const [previousRequest, setPreviousRequest] = useTabDraft(scope + "send");
  const [attachmentsState, setAttachmentsState] = useState<{ scope: string; items: UploadedAttachmentInput[] }>({
    scope: "",
    items: [],
  });
  const [sshState, setSshState] = useState<{ loaded: boolean; enabled: boolean; hosts: SshHostSummary[] }>({
    loaded: false,
    enabled: false,
    hosts: [],
  });
  const [selectedSshState, setSelectedSshState] = useState<{ scope: string; hostId: string | null }>({
    scope: "",
    hostId: null,
  });
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const plusMenuRef = useRef<HTMLDivElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const dragDepthRef = useRef(0);
  const [parsingAttachments, setParsingAttachments] = useState<{ done: number; total: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const selectedSshHost = useMemo(() => {
    if (selectedSshState.scope !== scope || !selectedSshState.hostId) return null;
    return sshState.hosts.find((h) => h.id === selectedSshState.hostId) ?? null;
  }, [selectedSshState, scope, sshState.hosts]);
  const setSelectedSshHostId = useCallback(
    (hostId: string | null) => {
      setSelectedSshState({ scope, hostId });
    },
    [scope],
  );
  const refreshSshHosts = useCallback(async () => {
    try {
      const res = await api<{ enabled: boolean; hosts: SshHostSummary[] }>("/api/account/ssh-hosts");
      setSshState({ loaded: true, enabled: Boolean(res.enabled), hosts: res.hosts || [] });
    } catch {
      setSshState((prev) => ({ ...prev, loaded: true }));
    }
  }, []);
  useEffect(() => {
    if (!user?.email) {
      setSshState({ loaded: true, enabled: false, hosts: [] });
      return;
    }
    void refreshSshHosts();
  }, [user?.email, view, refreshSshHosts]);
  useEffect(() => {
    if (!plusMenuOpen) return;
    function onPointerDown(e: MouseEvent) {
      if (plusMenuRef.current && !plusMenuRef.current.contains(e.target as Node)) {
        setPlusMenuOpen(false);
      }
    }
    function onKeyDown(e: globalThis.KeyboardEvent) {
      if (e.key === "Escape") setPlusMenuOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [plusMenuOpen]);
  const attachments = useMemo(
    () => (attachmentsState.scope === scope ? attachmentsState.items : []),
    [attachmentsState, scope],
  );
  const setAttachments = useCallback(
    (updater: UploadedAttachmentInput[] | ((prev: UploadedAttachmentInput[]) => UploadedAttachmentInput[])) => {
      setAttachmentsState((prev) => {
        const current = prev.scope === scope ? prev.items : [];
        const next = typeof updater === "function" ? updater(current) : updater;
        return { scope, items: next };
      });
    },
    [scope],
  );
  const [newThreadState, setNewThreadState] = useState<{ scope: string; base: string | null } | null>(null);
  const [taskBusy, setTaskBusy] = useState<string[]>([]);
  const [taskNoticeState, setTaskNoticeState] = useState<{ scope: string; text: string }>({ scope: "", text: "" });
  const sendError = sendErrorState.scope === scope ? sendErrorState.text : "";
  const setSendError = useCallback((text: string) => setSendErrorState({ scope, text }), [scope]);
  const taskNotice = taskNoticeState.scope === scope ? taskNoticeState.text : "";
  const setTaskNotice = useCallback((text: string) => setTaskNoticeState({ scope, text }), [scope]);
  const previewVersion = previewState.scope === scope ? previewState.version : null;
  const setPreviewVersion = useCallback((version: string | null) => setPreviewState({ scope, version }), [scope]);
  const sandboxPreviewUrl = sandboxUrlState.scope === scope ? sandboxUrlState.url : null;
  const setSandboxPreviewUrl = useCallback((url: string | null) => setSandboxUrlState({ scope, url }), [scope]);
  const focusFile = focusFileState.scope === scope ? focusFileState.path : null;
  const setFocusFile = useCallback((path: string | null) => setFocusFileState({ scope, path }), [scope]);
  const newThread = newThreadState?.scope === scope ? { base: newThreadState.base } : null;
  const setNewThread = useCallback((next: { base: string | null } | null) => setNewThreadState(next ? { scope, base: next.base } : null), [scope]);

  const {detail, versions, threads, live, error: threadError, warning, root, query, accept,
    refreshDetail, loadVersions} = useThreadData(projectId, selected, retry);

  const effectiveThreadsByProject = useMemo(() => {
    if (!projectId || !threads.length) return threadsByProject;
    return {
      ...threadsByProject,
      [projectId]: threads.map((t) => ({ id: t.id, projectId: t.projectId, title: t.title, updatedAt: t.updatedAt })),
    };
  }, [threadsByProject, projectId, threads]);

  const displayProjects = useMemo(() => {
    if (!projectId || !detail?.project.title) return projects;
    let changed = false;
    const next = projects.map((p) => {
      if (p.id === projectId && p.title !== detail.project.title) {
        changed = true;
        return { ...p, title: detail.project.title };
      }
      return p;
    });
    return changed ? next : projects;
  }, [projects, projectId, detail]);

  const filteredProjects = useMemo(() => {
    const q = projectQuery.trim().toLowerCase();
    if (!q) return displayProjects;
    return displayProjects.filter((p) => p.title.toLowerCase().includes(q));
  }, [displayProjects, projectQuery]);

  const activeNewThread = newThread ?? (pendingNewThread && pendingNewThread === projectId && versions ? { base: null } : null);

  const loadProjectThreads = useCallback((targetId: string) => {
    if (effectiveThreadsByProject[targetId]?.length || loadingThreads[targetId]) return;
    const fromProjects = projects.find((p) => p.id === targetId)?.threads;
    if (fromProjects?.length) {
      setThreadsByProject((prev) => ({ ...prev, [targetId]: fromProjects }));
      return;
    }
    setLoadingThreads((prev) => ({ ...prev, [targetId]: true }));
    void api<{ threads: Thread[] }>("/api/projects/" + encodeURIComponent(targetId) + "/threads")
      .then((res) => {
        setThreadsByProject((prev) => ({
          ...prev,
          [targetId]: res.threads.map((t) => ({ id: t.id, projectId: t.projectId, title: t.title, updatedAt: t.updatedAt })),
        }));
      })
      .catch(() => {})
      .finally(() => {
        setLoadingThreads((prev) => {
          const next = { ...prev };
          delete next[targetId];
          return next;
        });
      });
  }, [effectiveThreadsByProject, loadingThreads, projects]);

  const handleCreateThread = useCallback((targetProjectId: string) => {
    if (targetProjectId === projectId && versions) {
      setPendingNewThread(null);
      setNewThread({ base: null });
      return;
    }
    setPendingNewThread(targetProjectId);
    if (targetProjectId !== projectId) {
      router.push(workspaceLink(targetProjectId));
    }
  }, [projectId, versions, router, setNewThread]);

  const handleThreadCreated = useCallback((created: Thread) => {
    setThreadsByProject((prev) => {
      const existing = prev[created.projectId] ?? [];
      if (existing.some((t) => t.id === created.id)) return prev;
      const summary: ThreadSummary = { id: created.id, projectId: created.projectId, title: created.title, updatedAt: created.updatedAt };
      const defaultThread = existing.find((t) => t.id === created.projectId);
      const rest = existing.filter((t) => t.id !== created.projectId);
      return { ...prev, [created.projectId]: defaultThread ? [defaultThread, summary, ...rest] : [summary, ...rest] };
    });
  }, []);

  const refreshProjectsList = useCallback(async (signal?: AbortSignal) => {
    const list = await api<{ projects: ProjectSummary[] }>("/api/projects", undefined, signal);
    if (signal?.aborted) return;
    setProjects(list.projects);
    setThreadsByProject((prev) => {
      const next = { ...prev };
      for (const p of list.projects) {
        if (p.threads?.length) next[p.id] = p.threads;
      }
      return next;
    });
  }, []);

  const handleRenameProject = useCallback(async (targetId: string, nextTitle: string) => {
    const { project: updated } = await api<{ project: ProjectSummary }>(
      "/api/projects/" + encodeURIComponent(targetId),
      { title: nextTitle },
      undefined,
      "PATCH",
    );
    setProjects((prev) => prev.map((p) => (p.id === targetId ? { ...p, title: updated.title } : p)));
    updateCachedProjectTitle(targetId, updated.title);
    if (targetId === projectId && detail) {
      accept({ ...detail, project: { ...detail.project, title: updated.title } });
    }
  }, [projectId, detail, accept]);

  const handleDeleteProject = useCallback(async (targetId: string) => {
    await api<{ ok: true; id: string }>(
      "/api/projects/" + encodeURIComponent(targetId),
      undefined,
      undefined,
      "DELETE",
    );
    evictProjectCache(targetId);
    const remaining = projects.filter((p) => p.id !== targetId);
    setProjects(remaining);
    setThreadsByProject((prev) => {
      if (!(targetId in prev)) return prev;
      const next = { ...prev };
      delete next[targetId];
      return next;
    });
    setDeleteTarget(null);
    if (targetId === projectId) {
      const fallback = remaining[0];
      router.push(fallback ? workspaceLink(fallback.id) : "/workspace");
    }
  }, [projects, projectId, router]);
  const handleRenameChat = useCallback(async (targetChatId: string, nextTitle: string) => {
    const { session } = await api<{ session: ChatSessionSummary }>(
      "/api/chat/sessions/" + encodeURIComponent(targetChatId),
      { title: nextTitle },
      undefined,
      "PATCH",
    );
    setChatSessions((prev) => prev.map((c) => (c.id === targetChatId ? { ...c, title: session.title, updatedAt: session.updatedAt } : c)));
  }, []);

  const handleDeleteChat = useCallback(async (targetChatId: string) => {
    await api<{ ok: true; id: string }>(
      "/api/chat/sessions/" + encodeURIComponent(targetChatId),
      undefined,
      undefined,
      "DELETE",
    );
    setChatSessions((prev) => prev.filter((c) => c.id !== targetChatId));
    if (view === "chat" && chatId === targetChatId) {
      router.push("/workspace?view=chat");
    }
  }, [view, chatId, router]);

  const handleChatCreated = useCallback((created: ChatSessionSummary) => {
    setChatSessions((prev) => [
      { id: created.id, title: created.title, updatedAt: created.updatedAt },
      ...prev.filter((c) => c.id !== created.id),
    ]);
    setChatModelsById((prev) => ({
      ...prev,
      [created.id]: {
        provider: created.provider,
        model: created.model,
        reasoningEffort: created.reasoningEffort ?? null,
      },
    }));
    // Clear the transient "new chat" model override so the next new chat starts on default
    try {
      sessionStorage.removeItem("lc:workspace:chat:new:model");
      window.dispatchEvent(new Event("lc:tab-draft:lc:workspace:chat:new:model"));
    } catch {
      // ignore
    }
    router.replace(`/workspace?view=chat&chatId=${encodeURIComponent(created.id)}`);
  }, [router]);

  const handleChatSessionLoaded = useCallback((loaded: ChatSessionSummary) => {
    setChatModelsById((prev) => ({
      ...prev,
      [loaded.id]: {
        provider: loaded.provider,
        model: loaded.model,
        reasoningEffort: loaded.reasoningEffort ?? null,
      },
    }));
  }, []);

  const handleChatModelUsed = useCallback((targetChatId: string, used: ModelSelection) => {
    setChatModelsById((prev) => ({
      ...prev,
      [targetChatId]: {
        provider: used.provider,
        model: used.model,
        reasoningEffort: used.reasoningEffort ?? null,
      },
    }));
    setChoice("");
  }, [setChoice]);

  const handleChatTitleUpdated = useCallback((targetChatId: string, nextTitle: string) => {
    setChatSessions((prev) =>
      prev.map((c) => (c.id === targetChatId ? { ...c, title: nextTitle, updatedAt: new Date().toISOString() } : c)),
    );
  }, []);

  const model = readModelChoice(choice, catalog) ?? AUTO_MODEL_SELECTION;
  function selectModel(selection: ModelSelection) { setChoice(encodeModelChoice(selection)); }
  const appearance: Appearance = {
    theme,
    color: color === "blue" || color === "green" || color === "violet" ? color : "indigo",
  };
  const field = useRef<HTMLTextAreaElement>(null),
    log = useRef<HTMLDivElement>(null),
    followLog = useRef(true),
    lock = useRef(false), taskLocks = useRef(new Set<string>());
  const returnTo = projectId
    ? workspaceLink(projectId, threadId)
    : view === "new"
      ? "/workspace"
      : view === "chat" && chatId
        ? `/workspace?view=chat&chatId=${encodeURIComponent(chatId)}`
        : "/workspace?view=" + view;
  useEffect(() => {
    let cancelled = false;
    async function boot() {
      setLoading(true);
      setError("");
      try {
        const session = await api<{ user: User | null }>("/api/session");
        if (cancelled) return;
        setUser(session.user);
        await refreshProjectsList();
        if (cancelled) return;
        void api<{ sessions: ChatSessionSummary[] }>("/api/chat/sessions")
          .then((res) => {
            if (!cancelled) {
              setChatSessions(res.sessions.map((s) => ({ id: s.id, title: s.title, updatedAt: s.updatedAt })));
              setChatModelsById((prev) => {
                const next = { ...prev };
                for (const s of res.sessions) {
                  next[s.id] = {
                    provider: s.provider,
                    model: s.model,
                    reasoningEffort: s.reasoningEffort ?? null,
                  };
                }
                return next;
              });
            }
          })
          .catch(() => {});
        void api<{ enabled?: boolean }>("/api/image-studio/models")
          .then((res) => {
            if (!cancelled) {
              setImageStudioState({ loaded: true, enabled: Boolean(res.enabled) });
            }
          })
          .catch(() => {
            if (!cancelled) setImageStudioState({ loaded: true, enabled: false });
          });
        void api<{ enabled?: boolean }>("/api/video-studio/models")
          .then((res) => {
            if (!cancelled) {
              setVideoStudioState({ loaded: true, enabled: Boolean(res.enabled) });
            }
          })
          .catch(() => {
            if (!cancelled) setVideoStudioState({ loaded: true, enabled: false });
          });
        if (session.user) {
          void api<{ account: { displayName: string | null; avatarUrl?: string | null } | null }>("/api/account/model")
            .then((x) => {
              if (!cancelled) {
                setName(x.account?.displayName || "");
                setAvatarUrl(x.account?.avatarUrl || null);
              }
            })
            .catch(() => {});
        }
      } catch (ex) {
        if (!cancelled)
          setError(
            ex instanceof RequestError && ex.status === 404
              ? "当前身份无法打开这个项目。请使用创建它的账号登录。"
              : errorText(ex),
          );
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void boot();
    return () => { cancelled = true; };
  }, [retry, refreshProjectsList]);
  const tasks = useMemo(() => detail ? visibleTasks(detail) : [], [detail]);
  const conversation = useMemo(() => detail && conversationTurns(detail, tasks), [detail, tasks]);
  const versionNumbers = useMemo(() => new Map(versions?.versions.map((item, i) => [item.id, versions.versions.length - i])), [versions]);
  const pending = tasks.some(working);
  const foreground = tasks.find(task => task.status === "running") ?? tasks.find(working);
  const runningTask = tasks.find(task => task.status === "running" || task.status === "cancelling");
  const queuedTasks = useMemo(() => tasks.filter(task => task.status === "queued"), [tasks]);
  const queuedCount = queuedTasks.length;
  const [sandboxRefreshKey, setSandboxRefreshKey] = useState(0);
  const [justFinished, setJustFinished] = useState<{ scope: string; jobId: string; status: string } | null>(null);
  const [dismissedNoticeKey, setDismissedNoticeKey] = useState<string | null>(null);
  const followUpRefresh = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (followUpRefresh.current) clearTimeout(followUpRefresh.current); }, []);
  const handleStreamDone = useCallback((info: { jobId: string; status: string }) => {
    void refreshDetail();
    void loadVersions();
    const finalStatus = info.status;
    if (["ready", "failed", "cancelled"].includes(finalStatus)) {
      setSandboxRefreshKey(v => v + 1);
      setDismissedNoticeKey(null);
      setJustFinished({ scope, jobId: info.jobId, status: finalStatus });
    }
    // The server promotes the next queued turn right after the finished run settles; poll once
    // more so the newly running job is picked up and streamed without a manual reload.
    if (followUpRefresh.current) clearTimeout(followUpRefresh.current);
    followUpRefresh.current = setTimeout(() => {
      void refreshDetail();
      if (queuedCount > 0) {
        followUpRefresh.current = setTimeout(() => void refreshDetail(), 1500);
      }
    }, 700);
  }, [refreshDetail, loadVersions, scope, queuedCount]);
  const handleStreamPreview = useCallback((url: string) => {
    setSandboxPreviewUrl(url);
    if (typeof window !== "undefined" && window.matchMedia("(min-width: 960px)").matches) {
      setTool((currentTool) => currentTool ?? "preview");
      setToolsOpen(true);
    }
  }, [setSandboxPreviewUrl]);
  const handleStreamPreviewRefresh = useCallback(() => {
    setSandboxRefreshKey((v) => v + 1);
  }, []);
  const liveSnapshots = useSandboxStream({
    projectId,
    threadId: selected,
    activeJobId: foreground?.id,
    onDone: handleStreamDone,
    onPreviewUrl: handleStreamPreview,
    onPreviewRefresh: handleStreamPreviewRefresh,
  });
  const activeV2Snapshot = foreground?.id ? liveSnapshots[foreground.id] : undefined;
  const latestV2Preview = useMemo(() => {
    if (activeV2Snapshot?.previewUrl) return activeV2Snapshot.previewUrl;
    for (let i = (detail?.activities?.length ?? 0) - 1; i >= 0; i--) {
      const url = detail?.activities?.[i]?.v2Activity?.previewUrl;
      if (url) return url;
    }
    return detail?.task?.previewUrl ?? null;
  }, [activeV2Snapshot, detail]);
  const effectiveSandboxUrl = sandboxPreviewUrl ?? latestV2Preview;
  const isSandboxProject = Boolean(
    effectiveSandboxUrl ||
    activeV2Snapshot ||
    detail?.activities?.some((a) => Boolean(a.v2Activity)) ||
    !versions?.source,
  );
  useEffect(() => {
    if (!projectId || !selected) return;
    let cancelled = false;
    api<{ sandbox: SandboxInfo }>(
      `/api/sandbox/${encodeURIComponent(projectId)}/status?thread=${encodeURIComponent(selected)}`,
    )
      .then((res) => {
        if (!cancelled && res.sandbox.previewUrl) {
          setSandboxPreviewUrl(res.sandbox.previewUrl);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [projectId, selected, setSandboxPreviewUrl]);
  const progress = foreground && conversation?.byJob.get(foreground.id);
  const focusJob = foreground?.id ?? detail?.task?.id;
  const [disclosure, setDisclosure] = useState<{scope: string; focusJob?: string; open: string | null} | null>(null);
  const expandedActivity = disclosure && disclosure.scope === scope && disclosure.focusJob === focusJob ? disclosure.open : foreground?.id;
  const status = activeV2Snapshot?.phase ?? (tasks.length ? taskLabel(foreground ?? tasks[0])
    : versions?.thread.headVersionId ? "当前草稿已就绪" : "等待项目需求");
  const chatReady = Boolean(!loading && detail && versions && !error && !threadError);
  useLayoutEffect(() => {
    if (log.current && followLog.current) log.current.scrollTop = log.current.scrollHeight;
  }, [scope, chatReady, detail?.messages.length, progress?.activity?.revision, activeV2Snapshot?.updatedAt]);
  function toggleActivity(id: string) {
    followLog.current = false;
    setDisclosure({scope, focusJob, open: expandedActivity === id ? null : id});
  }
  function revealProgress(id: string) {
    followLog.current = false;
    setDisclosure({scope, focusJob, open: id});
    requestAnimationFrame(() => {
      const element = document.getElementById(taskAnchor(id));
      element?.scrollIntoView({block: "start"});
      (element?.querySelector<HTMLButtonElement>(".ws-activity-toggle") ?? element)?.focus({preventScroll: true});
    });
  }
  function manageAppearance(v: Appearance) {
    setTheme(v.theme);
    setColor(v.color);
  }
  function choose(text: string) {
    setPrompt(text);
    field.current?.focus();
  }
  const handleUseCasePrompt = useCallback((text: string) => {
    setPrompt(text);
    router.push("/workspace");
    requestAnimationFrame(() => field.current?.focus());
  }, [router, setPrompt]);
  const handleQuickCreateCase = useCallback(async (item: ShowcaseCase) => {
    if (lock.current) return;
    lock.current = true;
    setSending(true);
    setSendError("");
    try {
      const data = {
        prompt: item.prompt,
        title: item.title,
        provider: model.provider,
        model: model.model,
        reasoningEffort: model.reasoningEffort,
        requestId: crypto.randomUUID(),
      };
      const result = await api<{ project: ProjectSummary }>("/api/projects", data);
      const created: ProjectSummary = {
        ...result.project,
        threads: [{ id: result.project.id, projectId: result.project.id, title: "默认对话", updatedAt: result.project.updatedAt }],
      };
      setProjects((prev) => [created, ...prev.filter((p) => p.id !== created.id)]);
      setThreadsByProject((prev) => ({ ...prev, [created.id]: created.threads! }));
      router.push(workspaceLink(result.project.id));
    } catch (ex) {
      setError(errorText(ex));
    } finally {
      lock.current = false;
      setSending(false);
    }
  }, [model, router, setSendError]);
  const addAttachmentFiles = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files);
      if (!list.length) return;
      setSendError("");
      const remaining = MAX_ATTACHMENTS_PER_TURN - attachments.length;
      if (remaining <= 0) {
        setSendError(`单条消息最多上传 ${MAX_ATTACHMENTS_PER_TURN} 个图片或文件。`);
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
          const file = slice[i];
          try {
            added.push(await readBrowserAttachmentFile(file));
          } catch (err) {
            errors.push(err instanceof Error ? err.message : `读取 ${file.name} 失败。`);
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
        setSendError(errors.join(" "));
      }
    },
    [attachments.length, setAttachments, setSendError],
  );

  function handleComposerPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const items = event.clipboardData?.items;
    if (!items?.length) return;
    const files: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === "file") {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length) {
      event.preventDefault();
      void addAttachmentFiles(files);
    }
  }

  function hasDraggedFiles(dt: DataTransfer | null): boolean {
    if (!dt) return false;
    return Array.from(dt.types || []).includes("Files");
  }

  function handleZoneDragEnter(event: DragEvent<HTMLElement>) {
    if (!hasDraggedFiles(event.dataTransfer)) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDragOver(true);
  }

  function handleZoneDragOver(event: DragEvent<HTMLElement>) {
    if (!hasDraggedFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (!dragOver) setDragOver(true);
  }

  function handleZoneDragLeave(event: DragEvent<HTMLElement>) {
    if (!hasDraggedFiles(event.dataTransfer)) return;
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setDragOver(false);
    }
  }

  function handleZoneDrop(event: DragEvent<HTMLElement>) {
    if (!hasDraggedFiles(event.dataTransfer)) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setDragOver(false);
    const dt = event.dataTransfer;
    void extractDroppedFiles(dt).then((dropped) => {
      if (dropped.length) {
        void addAttachmentFiles(dropped);
      }
    });
  }

  async function send(e: FormEvent) {
    e.preventDefault();
    if ((!prompt.trim() && attachments.length === 0) || lock.current) return;
    lock.current = true;
    setSending(true);
    setSendError("");
    const attFingerprint = attachments.map((a) => `${a.name}:${a.size}:${a.kind}`).join(",");
    const sshPrefix = selectedSshHost
      ? `[指定 SSH 主机：${selectedSshHost.name} (${selectedSshHost.username}@${selectedSshHost.host}:${selectedSshHost.port}，host_id=${selectedSshHost.id})]\n`
      : "";
    const finalPrompt = sshPrefix ? `${sshPrefix}${prompt.trim()}` : prompt;
    const identity = JSON.stringify([finalPrompt, attFingerprint, model.provider, model.model, model.reasoningEffort]);
    const remembered = previousRequest.indexOf("\n");
    const requestId = remembered > 0 && previousRequest.slice(remembered + 1) === identity
      ? previousRequest.slice(0, remembered) : crypto.randomUUID();
    selectModel(model);
    setPreviousRequest(requestId + "\n" + identity);
    try {
      const payloadAttachments = attachments.length > 0 ? fitAttachmentsToPayloadBudget(attachments) : [];
      const data = {
        prompt: finalPrompt,
        ...(payloadAttachments.length > 0 ? { attachments: payloadAttachments } : {}),
        provider: model.provider,
        model: model.model,
        reasoningEffort: model.reasoningEffort,
        requestId,
      };
      if (!projectId) {
        const result = await api<{ project: ProjectSummary }>("/api/projects", {
          ...data,
          appKind: newAppKind,
        });
        setPrompt(""); setChoice(""); setPreviousRequest(""); setAttachments([]);
        const created: ProjectSummary = {
          ...result.project,
          threads: [{ id: result.project.id, projectId: result.project.id, title: "默认对话", updatedAt: result.project.updatedAt }],
        };
        setProjects((prev) => [created, ...prev.filter((p) => p.id !== created.id)]);
        setThreadsByProject((prev) => ({ ...prev, [created.id]: created.threads! }));
        router.push(workspaceLink(result.project.id));
        return;
      }
      const d = await api<Detail>(root + "/messages" + query, data);
      followLog.current = true;
      setJustFinished(null);
      accept(d);
      setPrompt(""); setChoice(""); setPreviousRequest(""); setAttachments([]);
    } catch (ex) {
      const msg = errorText(ex);
      setSendError(msg);
      if (ex instanceof RequestError && ex.status === 402) {
        const targetView: PricingView = ex.code === "INSUFFICIENT_CREDITS" ? "credits" : "plans";
        setShowPricing({ view: targetView, banner: msg });
      }
    } finally {
      lock.current = false;
      setSending(false);
    }
  }
  async function taskAction(id: string, action: "cancel" | "resume") {
    if (taskLocks.current.has(id)) return;
    taskLocks.current.add(id); setTaskBusy(Array.from(taskLocks.current)); setSendError(""); setTaskNotice("");
    try {
      await api(root + "/tasks" + query, {action, jobId: id});
      await refreshDetail();
      setTaskNotice(action === "resume" ? "已提交继续请求。" : "已提交取消请求。");
    } catch (ex) { setSendError(errorText(ex)); }
    finally { taskLocks.current.delete(id); setTaskBusy(Array.from(taskLocks.current)); }
  }
  function selectTool(t: Tool) {
    if (!toolsOpen) moveMobileFocus.current = window.matchMedia("(max-width: 660px)").matches;
    setTool(t);
    setToolsOpen(true);
  }
  function closeTools() {
    moveMobileFocus.current = window.matchMedia("(max-width: 660px)").matches;
    setToolsOpen(false);
  }
  function previewTurn(id: string) {
    setPreviewVersion(id);
    setSandboxRefreshKey((k) => k + 1);
    selectTool("preview");
  }
  function openAndRefreshSandboxPreview() {
    setPreviewVersion(null);
    setSandboxRefreshKey((k) => k + 1);
    selectTool("preview");
    setTaskNotice("已打开并刷新右侧实时沙箱预览。");
    setTimeout(() => setTaskNotice(""), 2400);
  }
  function handleForwardMessage(text: string, mode: ForwardMode) {
    if (mode === "chat") {
      try {
        sessionStorage.setItem("lc-prefill-chat-prompt", text);
      } catch {
        // ignore
      }
      router.push("/workspace?view=chat");
      return;
    }
    if (mode === "composer") {
      setPrompt(prompt.trim() ? `${prompt.trim()}\n\n${text}` : text);
      setSendError("");
      requestAnimationFrame(() => field.current?.focus());
    }
  }
  async function handleGenerateMiniProgram() {
    if (!projectId || lock.current) return;
    const mpPrompt =
      "请基于当前项目的完整功能、页面结构与接口逻辑，在工作区 `/workspace/miniprogram/` 目录下生成一套可直接导入微信开发者工具运行的原生微信小程序工程（包含 `app.json`、`app.js`、`app.wxss`、`project.config.json` 及各核心页面 WXML/WXSS/JS/JSON），同时保留原有 Web 预览不受影响。完成后执行构建验证，并提示用户可在右侧「源码 / 导出」中直接一键下载 ZIP 到本地电脑。";
    lock.current = true;
    setSending(true);
    setSendError("");
    try {
      const d = await api<Detail>(root + "/messages" + query, {
        prompt: mpPrompt,
        provider: model.provider,
        model: model.model,
        reasoningEffort: model.reasoningEffort,
        requestId: crypto.randomUUID(),
      });
      followLog.current = true;
      setJustFinished(null);
      accept(d);
    } catch (ex) {
      const msg = errorText(ex);
      setSendError(msg);
      if (ex instanceof RequestError && ex.status === 402) {
        const targetView: PricingView = ex.code === "INSUFFICIENT_CREDITS" ? "credits" : "plans";
        setShowPricing({ view: targetView, banner: msg });
      }
    } finally {
      lock.current = false;
      setSending(false);
    }
  }
  const canSubmit = (Boolean(prompt.trim()) || attachments.length > 0) && !sending && !parsingAttachments;
  const remainingSlots = Math.max(0, MAX_ATTACHMENTS_PER_TURN - attachments.length);
  const dropOverlay = dragOver ? (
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
  ) : null;
  const composer = (
    <form
      className={"ws-composer size-" + inputSize + (dragOver ? " is-drag-over" : "")}
      onSubmit={send}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={FILE_INPUT_ACCEPT}
        hidden
        onChange={(e) => {
          if (e.target.files?.length) void addAttachmentFiles(e.target.files);
          e.currentTarget.value = "";
        }}
      />
      {selectedSshHost && (
        <div className="ws-ssh-bar" aria-label="已选 SSH 主机与快捷提示词">
          <div className="ws-ssh-chip-row">
            <span className="ws-ssh-chip">
              <Terminal size={13} aria-hidden="true" />
              <strong>{selectedSshHost.name}</strong>
              <small>{selectedSshHost.username}@{selectedSshHost.host}:{selectedSshHost.port}</small>
            </span>
            <button
              type="button"
              className="ws-ssh-chip-btn"
              onClick={() => {
                setPlusMenuOpen(true);
                void refreshSshHosts();
              }}
            >
              切换主机
            </button>
            <button
              type="button"
              className="ws-ssh-chip-close"
              aria-label="取消指定 SSH 主机"
              onClick={() => setSelectedSshHostId(null)}
            >
              <X size={13} />
            </button>
          </div>
          <div className="ws-ssh-prompts" role="group" aria-label="SSH 快捷提示词">
            {SSH_QUICK_PROMPTS.map((tpl) => (
              <button
                key={tpl.label}
                type="button"
                className="ws-ssh-prompt-pill"
                disabled={sending}
                onClick={() => {
                  setPrompt(prompt.trim() ? `${prompt.trim()}\n${tpl.text}` : tpl.text);
                  setSendError("");
                  requestAnimationFrame(() => field.current?.focus());
                }}
              >
                {tpl.label}
              </button>
            ))}
          </div>
        </div>
      )}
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
                setSendError("");
              }}
            >
              清空全部
            </button>
          )}
        </div>
      )}
      <textarea
        ref={field}
        aria-label={projectId ? "补充需求" : "描述新应用"}
        value={prompt}
        readOnly={sending}
        onKeyDown={followKeys}
        onPaste={handleComposerPaste}
        onChange={(e) => {
          setPrompt(e.target.value);
          setSendError("");
        }}
        placeholder={!projectId ? `例如，帮我做一个记账工具（支持批量拖拽上传，最多 ${MAX_ATTACHMENTS_PER_TURN} 个文件）`
          : runningTask ? "当前任务执行中，发送后将自动加入队列顺序执行…" : `接下来，想怎么改？（支持粘贴截图 / 批量拖拽上传，最多 ${MAX_ATTACHMENTS_PER_TURN} 个文件）`}
        maxLength={8000}
      />
      {sendError && (
        <p role="alert" className="ws-error">
          {sendError}
        </p>
      )}
      <div className="ws-composer-bar">
        <div className="ws-composer-left">
          {sshState.enabled ? (
            <div className="ws-plus-wrap" ref={plusMenuRef}>
              <button
                className={"ws-plus" + (plusMenuOpen || selectedSshHost ? " is-active" : "")}
                type="button"
                title={projectId ? "选择 SSH 主机" : "从源码导入或选择 SSH 主机"}
                aria-label="更多操作（源码导入 / SSH 主机）"
                aria-expanded={plusMenuOpen}
                onClick={() => {
                  setPlusMenuOpen((prev) => {
                    const next = !prev;
                    if (next) void refreshSshHosts();
                    return next;
                  });
                }}
              >
                <Plus size={20} />
              </button>
              {plusMenuOpen && (
                <div className="ws-plus-menu" role="menu">
                  {!projectId && (
                    <button
                      type="button"
                      className="ws-plus-menu-item"
                      role="menuitem"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        setShowImport(true);
                      }}
                    >
                      <FolderGit2 size={15} aria-hidden="true" />
                      <span>
                        <strong>从已有源码导入</strong>
                        <small>上传压缩包或导入 GitHub 仓库</small>
                      </span>
                    </button>
                  )}
                  <div className="ws-plus-menu-head">
                    <span>
                      <Server size={13} aria-hidden="true" /> SSH 托管主机
                    </span>
                    <button
                      type="button"
                      className="ws-plus-menu-link"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        router.push("/workspace?view=profile#ssh-hosts");
                      }}
                    >
                      管理主机
                    </button>
                  </div>
                  {sshState.hosts.length === 0 ? (
                    <button
                      type="button"
                      className="ws-plus-menu-empty"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        router.push("/workspace?view=profile#ssh-hosts");
                      }}
                    >
                      暂未配置主机，前往个人中心添加 →
                    </button>
                  ) : (
                    <div className="ws-plus-menu-hosts">
                      {sshState.hosts.map((h) => {
                        const active = selectedSshHost?.id === h.id;
                        return (
                          <button
                            key={h.id}
                            type="button"
                            className={"ws-plus-menu-host" + (active ? " is-selected" : "")}
                            role="menuitemradio"
                            aria-checked={active}
                            onClick={() => {
                              setSelectedSshHostId(active ? null : h.id);
                              setPlusMenuOpen(false);
                              requestAnimationFrame(() => field.current?.focus());
                            }}
                          >
                            <Terminal size={14} aria-hidden="true" />
                            <span className="ws-plus-menu-host-info">
                              <strong>{h.name}</strong>
                              <small>{h.username}@{h.host}:{h.port}</small>
                            </span>
                            {active && <Check size={14} className="ws-plus-menu-check" aria-hidden="true" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : !projectId ? (
            <button
              className="ws-plus"
              type="button"
              title="从已有源代码开始"
              aria-label="从源码创建"
              onClick={() => setShowImport(true)}
            >
              <Plus size={20} />
            </button>
          ) : null}
          {projectId && (
            <button type="button" className="ws-plain" onClick={() => selectTool("code")}>
              <FolderGit2 size={16} /> 源码
            </button>
          )}
          {projectId && (
            <button
              type="button"
              className="ws-attach-btn ws-miniprogram-btn"
              disabled={sending}
              title="一键基于当前项目生成原生微信小程序工程（/workspace/miniprogram/，支持导出 ZIP 到本地）"
              onClick={() => void handleGenerateMiniProgram()}
            >
              <Smartphone size={14} aria-hidden="true" />
              <span>生成微信小程序</span>
            </button>
          )}
          <button
            type="button"
            className="ws-attach-btn"
            disabled={sending || Boolean(parsingAttachments) || attachments.length >= MAX_ATTACHMENTS_PER_TURN}
            title={`上传图片或文件（最多 ${MAX_ATTACHMENTS_PER_TURN} 个，支持多选、粘贴截图或批量拖拽上传）`}
            aria-label="上传图片或文件"
            onClick={() => fileInputRef.current?.click()}
          >
            <Paperclip size={15} aria-hidden="true" />
            <span>{attachments.length > 0 ? `附件 ${attachments.length}/${MAX_ATTACHMENTS_PER_TURN}` : "图片/文件"}</span>
          </button>
          {projectId && (
            <span className="ws-composer-credits" title="当前项目累计消耗积分">
              <Coins size={13} aria-hidden="true" />
              <span>
                本项目已耗 <strong>{(detail?.totalCredits ?? 0).toLocaleString("zh-CN")}</strong> 积分
              </span>
            </span>
          )}
        </div>
        <ModelPicker disabled={sending} catalog={catalog} value={model} onChange={selectModel} label={projectId ? "下一轮模型" : "生成模型"} />
        {projectId && runningTask ? (
          <button
            className="ws-submit ws-submit-queue"
            type="submit"
            disabled={!canSubmit}
            aria-label="加入队列"
            title="当前任务完成后自动执行"
          >
            <ListPlus size={16} /> 加入队列
          </button>
        ) : (
          <button
            className="ws-submit"
            type="submit"
            disabled={!canSubmit}
            aria-label={projectId ? "发送" : "开始创作"}
            title={projectId ? "发送" : "开始创作"}
          >
            <ArrowUp size={19} />
          </button>
        )}
      </div>
    </form>
  );
  const promptOf = (task: { prompt?: string; messageId?: string }) =>
    stripAttachmentMarker(task.prompt ?? detail?.messages.find(m => m.id === task.messageId)?.content ?? "");
  const latestTask = detail?.task;
  const noticeKey = latestTask ? `${scope}:${latestTask.id}` : null;
  const finishedNotice = !runningTask && !queuedCount && latestTask && noticeKey !== dismissedNoticeKey && (detail?.activities?.some(a => a.jobId === latestTask.id && a.v2Activity) || justFinished?.jobId === latestTask.id) && isTerminalRun(latestTask.status)
    ? { status: latestTask.status, refreshed: justFinished?.scope === scope && justFinished.jobId === latestTask.id && justFinished.status === "ready" }
    : null;
  const statusDock = projectId && (runningTask || queuedCount > 0 || finishedNotice) ? (
    <div className="ws-run-dock" role="status" aria-live="polite">
      {runningTask && (
        <div className="ws-run-row is-running">
          <span className="ws-run-pulse" aria-hidden="true" />
          <span className="ws-run-text">
            <strong>{runningTask.status === "cancelling" ? "正在停止" : "执行中"}</strong>
            <span>{runningTask.status === "running" ? (activeV2Snapshot?.phase ?? taskLabel(runningTask)) : taskLabel(runningTask)}</span>
          </span>
          <button
            type="button"
            className="ws-run-stop"
            disabled={runningTask.status === "cancelling" || taskBusy.includes(runningTask.id)}
            onClick={() => void taskAction(runningTask.id, "cancel")}
          >
            <Square size={12} /> 停止生成
          </button>
        </div>
      )}
      {queuedTasks.map((task, index) => (
        <div className="ws-run-row is-queued" key={task.id}>
          <span className="ws-run-badge">排队 #{index + 1}</span>
          <span className="ws-run-prompt" title={promptOf(task)}>{promptOf(task) || "等待执行的需求"}</span>
          <button
            type="button"
            className="ws-run-cancel"
            disabled={taskBusy.includes(task.id)}
            onClick={() => void taskAction(task.id, "cancel")}
            aria-label="取消排队"
          >
            <X size={12} /> 取消
          </button>
        </div>
      ))}
      {finishedNotice && (
        <div className={"ws-run-row " + (finishedNotice.status === "ready" ? "is-done" : "is-ended")}>
          <CheckCircle2 size={15} aria-hidden="true" />
          <span className="ws-run-text">
            <strong>
              {finishedNotice.status === "ready" ? "本轮已完成" : finishedNotice.status === "cancelled" ? "本轮已停止" : "本轮未完成"}
            </strong>
            <span>{finishedNotice.status === "ready" ? (finishedNotice.refreshed ? "右侧预览已自动刷新" : "可以打开本轮预览") : "工作区文件已保留"}</span>
          </span>
          {finishedNotice.status === "ready" && (
            <button type="button" className="ws-run-open" onClick={() => { setPreviewVersion(null); selectTool("preview"); }}>
              打开预览
            </button>
          )}
          <button
            type="button"
            className="ws-run-cancel"
            aria-label="关闭提示"
            onClick={() => {
              setJustFinished(null);
              if (noticeKey) setDismissedNoticeKey(noticeKey);
            }}
          >
            <X size={12} />
          </button>
        </div>
      )}
    </div>
  ) : null;
  return (
    <main
      className={"ws-app" + (collapsed ? " is-collapsed" : "")}
      data-theme={appearance.theme}
      data-color={appearance.color}
      style={{"--ws-nav-width": widths.left.value + "px", "--ws-tools-width": widths.right.value + "px"} as CSSProperties}
    >
      <Sidebar
        id={projectId}
        activeChatId={chatId}
        activeView={!projectId ? view : undefined}
        activeThreadId={detail?.thread.id ?? selected}
        projects={displayProjects}
        chatSessions={chatSessions}
        threadsByProject={effectiveThreadsByProject}
        loadingThreads={loadingThreads}
        onExpandProject={loadProjectThreads}
        onCreateThread={handleCreateThread}
        onRenameProject={handleRenameProject}
        onRequestDeleteProject={setDeleteTarget}
        onRenameChat={handleRenameChat}
        onDeleteChat={handleDeleteChat}
        showImageStudio={imageStudioState.enabled}
        showVideoStudio={videoStudioState.enabled}
        user={user}
        membershipTier={user?.membershipTier ?? null}
        name={name}
        avatarUrl={avatarUrl}
        appearance={appearance}
        onAppearance={manageAppearance}
        open={drawer}
        onOpen={setDrawer}
        collapsed={collapsed}
        onCollapse={() => setFold(String(!collapsed))}
        onOpenPricing={() => {
          setDrawer(false);
          router.push("/workspace?view=billing&tab=all");
        }}
        divider={!collapsed && <PanelDivider side="left" width={widths.left} />}
        onLogout={() => {
          clearThreadDataCache();
          void api("/api/auth/logout", {})
            .then(() => location.replace(withBasePath("/")))
            .catch((ex) => setError(errorText(ex)));
        }}
      />
      <div className="ws-main">
        {error || threadError ? (
          <section className="ws-empty">
            <h1>打开工作台</h1>
            <p role="alert">{error || threadError}</p>
            <div className="ws-buttons">
              <button className="ws-outlined" onClick={() => setRetry((v) => v + 1)}>
                重新加载
              </button>
              <AccountLink mode="login" next={returnTo} className="ws-link">
                登录账号
              </AccountLink>
            </div>
          </section>
        ) : !projectId && view === "profile" ? (
          <ProfilePage onName={setName} onAvatar={setAvatarUrl} projects={displayProjects} initialProvider={keyProvider} onOpenPricing={() => router.push("/workspace?view=billing&tab=plans")} />
        ) : !projectId && view === "billing" ? (
          <WorkspaceBilling
            initialTab={billingTab}
            user={user}
            onWalletUpdated={() => setRetry((v) => v + 1)}
          />
        ) : !projectId && view === "cases" ? (
          <WorkspaceCases
            creating={sending}
            onUsePrompt={handleUseCasePrompt}
            onQuickCreate={handleQuickCreateCase}
          />
        ) : !projectId && view === "plaza" ? (
          <WorkspacePlaza
            initialBuyProjectId={plazaBuyProjectId}
            initialPurchasedProjectId={plazaPurchasedProjectId}
            signedIn={Boolean(user)}
          />
        ) : !projectId && view === "chat" ? (
          <WorkspaceChat
            sessionId={chatId}
            catalog={catalog}
            model={model}
            onSelectModel={selectModel}
            onSessionLoaded={handleChatSessionLoaded}
            onSessionModelUsed={handleChatModelUsed}
            onSessionCreated={handleChatCreated}
            onSessionTitleUpdated={handleChatTitleUpdated}
            onStartNewChat={() => router.push("/workspace?view=chat")}
            onOpenPricing={(targetView, banner) => setShowPricing({ view: targetView, banner })}
          />
        ) : !projectId && view === "images" ? (
          imageStudioState.loaded && !imageStudioState.enabled ? (
            <section className="ws-empty">
              <h1>AI 生图暂未开放</h1>
              <p>管理员当前已在后台关闭工作台「AI 生图」栏目，如需使用可在后台管理系统的「生图模型管理」或「系统设置」中重新开启。</p>
              <div className="ws-buttons">
                <Link href="/workspace" prefetch={false} className="ws-primary">
                  返回新建应用
                </Link>
                <Link href="/workspace?view=chat" prefetch={false} className="ws-outlined">
                  前往自由对话
                </Link>
              </div>
            </section>
          ) : (
            <WorkspaceImageStudio
              onOpenPricing={(targetView, banner) => setShowPricing({ view: targetView, banner })}
            />
          )
        ) : !projectId && view === "videos" ? (
          videoStudioState.loaded && !videoStudioState.enabled ? (
            <section className="ws-empty">
              <h1>AI 视频暂未开放</h1>
              <p>管理员当前已在后台关闭工作台「AI 视频」栏目，如需使用可在后台管理系统的「视频模型管理」或「全局计费参数」中重新开启。</p>
              <div className="ws-buttons">
                <Link href="/workspace" prefetch={false} className="ws-primary">
                  返回新建应用
                </Link>
                <Link href="/workspace?view=chat" prefetch={false} className="ws-outlined">
                  前往自由对话
                </Link>
              </div>
            </section>
          ) : (
            <WorkspaceVideoStudio
              onOpenPricing={(targetView, banner) => setShowPricing({ view: targetView, banner })}
            />
          )
        ) : !projectId && view === "agent-world" ? (
          <section className="ws-profile ws-hub-page ws-agent-world-page" aria-label="Agent 世界">
            <WorkspaceAgentPlaza />
          </section>
        ) : !projectId && view === "agents" ? (
          <WorkspaceAgentHub
            hidePlazaTab
            onOpenProject={(targetProjectId) => {
              void refreshProjectsList().catch(() => {});
              router.push(workspaceLink(targetProjectId));
            }}
            onRequireSignIn={() => router.push("/login?next=/workspace?view=agents")}
          />
        ) : !projectId && view === "mall" ? (
          <WorkspaceMall
            initialQuery={initialQuery ?? ""}
            signedIn={Boolean(user)}
            onRequireSignIn={() => router.push("/login?next=/workspace?view=mall")}
            onAskAiCompare={(prefill) => {
              try {
                sessionStorage.setItem("lc-prefill-chat-prompt", prefill);
              } catch {
                // ignore
              }
              router.push("/workspace?view=chat");
            }}
          />
        ) : !projectId && view === "news" ? (
          <WorkspaceNews
            signedIn={Boolean(user)}
            onRequireSignIn={() => router.push("/login?next=/workspace?view=news")}
            onAskAiAnalyze={(prefill) => {
              try {
                sessionStorage.setItem("lc-prefill-chat-prompt", prefill);
              } catch {
                // ignore
              }
              router.push("/workspace?view=chat");
            }}
          />
        ) : !projectId && view === "tokens" ? (
          <WorkspaceTokenCenter
            onRequireSignIn={() => router.push("/login?next=/workspace?view=tokens")}
          />
        ) : !projectId && view === "projects" ? (
          <section className="ws-profile ws-projects">
            <div className="ws-projects-head">
              <div>
                <div className="ws-projects-title-row">
                  <h1>我的项目</h1>
                  {!loading && <span className="ws-projects-count">{displayProjects.length} 个项目</span>}
                </div>
                <p className="ws-sublead">管理你的所有 Web 应用草稿、对话分支与线上作品。</p>
              </div>
              <div className="ws-projects-toolbar">
                {displayProjects.length > 0 && (
                  <label className="ws-project-search">
                    <Search size={14} aria-hidden="true" />
                    <input
                      type="search"
                      aria-label="搜索项目"
                      placeholder="搜索项目名称…"
                      value={projectQuery}
                      onChange={(e) => setProjectQuery(e.target.value)}
                    />
                  </label>
                )}
                <Link className="ws-primary" href="/workspace" prefetch={false}>
                  <Plus size={15} />
                  新建应用
                </Link>
              </div>
            </div>
            {loading ? (
              <div className="ws-projects-loading" role="status">正在读取项目…</div>
            ) : !displayProjects.length ? (
              <div className="ws-box ws-projects-empty">
                <span className="ws-projects-empty-icon" aria-hidden="true"><Folder size={24} /></span>
                <h2>从一个网页想法开始</h2>
                <p>新建应用后，所有项目和历史对话都会整齐收纳在这里。</p>
                <Link className="ws-primary" href="/workspace" prefetch={false}>
                  <Plus size={15} />
                  创建第一个应用
                </Link>
              </div>
            ) : !filteredProjects.length ? (
              <div className="ws-box ws-projects-empty">
                <h2>没有匹配的项目</h2>
                <p>换一个关键词试试，或清空搜索条件查看全部项目。</p>
                <button type="button" className="ws-outlined" onClick={() => setProjectQuery("")}>
                  清空搜索
                </button>
              </div>
            ) : (
              <div className="ws-project-grid">
                {filteredProjects.map((p) => {
                  const count = (effectiveThreadsByProject[p.id] ?? p.threads)?.length || 1;
                  return (
                    <article className="project-card" key={p.id}>
                      <Link className="project-card-link" href={workspaceLink(p.id)} prefetch={false}>
                        <div className="project-card-top">
                          <span className="project-card-icon" aria-hidden="true">
                            <Folder size={19} />
                          </span>
                          <span className="project-card-threads">
                            <MessageCircle size={12} aria-hidden="true" />
                            {count} 个对话
                          </span>
                        </div>
                        <h2 title={p.title}>{p.title}</h2>
                        <div className="project-card-foot">
                          <small>更新于 {new Date(p.updatedAt).toLocaleDateString("zh-CN")}</small>
                          <span className="project-card-enter">
                            进入 <ArrowRight size={13} aria-hidden="true" />
                          </span>
                        </div>
                      </Link>
                      <div className="project-card-actions">
                        <button
                          type="button"
                          className="ws-card-action"
                          title="重命名项目"
                          aria-label={`重命名 ${p.title}`}
                          onClick={() => setRenameTarget(p)}
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          className="ws-card-action is-danger"
                          title="删除项目"
                          aria-label={`删除 ${p.title}`}
                          onClick={() => setDeleteTarget(p)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        ) : !projectId ? (
          <section
            className={"ws-welcome" + (dragOver ? " is-drop-active" : "")}
            aria-label="新应用对话"
            onDragEnter={handleZoneDragEnter}
            onDragOver={handleZoneDragOver}
            onDragLeave={handleZoneDragLeave}
            onDrop={handleZoneDrop}
          >
            {dropOverlay}
            <div className="ws-welcome-intro">
              <div className="ws-welcome-hero">
                <span className="ws-welcome-pill">
                  <Sparkles size={13} aria-hidden="true" />
                  棱创AI 创作工作台
                </span>
                <BrandMark className="ws-welcome-mark" />
                <h1>想做什么？说一句话就行</h1>
                <p>
                  {newAppKind === "miniprogram"
                    ? "描述小程序场景与功能，AI 会同时生成原生微信小程序工程（支持一键下载导入微信开发者工具）与实时手机仿真预览。"
                    : "描述使用场景与功能，AI 会自动命名项目并生成可交互、可发布的 Web 全栈应用。"}
                </p>
                <div className="ws-appkind-switch" role="group" aria-label="应用形态选择">
                  <button
                    type="button"
                    className={newAppKind === "web" ? "is-active" : ""}
                    onClick={() => setNewAppKind("web")}
                  >
                    <Globe size={14} aria-hidden="true" /> Web 全栈应用
                  </button>
                  <button
                    type="button"
                    className={newAppKind === "miniprogram" ? "is-active" : ""}
                    onClick={() => setNewAppKind("miniprogram")}
                  >
                    <Smartphone size={14} aria-hidden="true" /> 微信小程序
                    <em>开发者工具直导</em>
                  </button>
                </div>
                <div className="ws-suggestions">
                  {suggestions.map(({ icon: Icon, title, prompt: text }) => (
                    <button key={title} type="button" onClick={() => choose(text)}>
                      <span className="ws-suggestion-icon" aria-hidden="true"><Icon size={15} /></span>
                      <span>{title}</span>
                    </button>
                  ))}
                </div>
                <button type="button" className="ws-more" onClick={() => setMore(!more)} aria-expanded={more}>
                  更多选项 <ChevronDown size={14} />
                </button>
                {more && (
                  <button type="button" className="ws-outlined" onClick={() => setShowImport(true)}>
                    <FolderGit2 size={15} />
                    从已有源代码开始
                  </button>
                )}
              </div>
            </div>
            <div className="ws-reply">{composer}</div>
          </section>
        ) : loading || !detail || !versions || !conversation ? (
          <div role="status" className="ws-project-loader" aria-live="polite">
            <div className="ws-loader-orbit" aria-hidden="true">
              <span className="ws-loader-ring" />
              <span className="ws-loader-ring is-inner" />
              <span className="ws-loader-core">
                <BrandMark className="ws-loader-mark" />
              </span>
            </div>
            <div className="ws-loader-title">
              <span>正在打开项目</span>
              <span className="ws-loader-dots" aria-hidden="true">
                <i /><i /><i />
              </span>
            </div>
            <p className="ws-loader-sub">正在加载对话记录与全栈沙箱工作区</p>
          </div>
        ) : (
          <div className={"ws-project" + (toolsOpen ? " show-tools" : "")}>
            <section
              className={"ws-chat" + (dragOver ? " is-drop-active" : "")}
              aria-label="项目对话"
              onDragEnter={handleZoneDragEnter}
              onDragOver={handleZoneDragOver}
              onDragLeave={handleZoneDragLeave}
              onDrop={handleZoneDrop}
            >
              {dropOverlay}
              <div className="ws-chat-head">
                <Link href="/workspace?view=projects" prefetch={false} className="ws-project-index">
                  <ChevronLeft size={13} />
                  我的项目
                </Link>
                <div className="ws-chat-title">
                  <h1 title={detail.project.title}>{detail.project.title}</h1>
                  <button
                    type="button"
                    className="ws-title-edit"
                    title="重命名项目"
                    aria-label="重命名当前项目"
                    onClick={() => setRenameTarget({ id: projectId, title: detail.project.title, updatedAt: detail.project.updatedAt })}
                  >
                    <Pencil size={13} />
                  </button>
                  <span className="ws-chat-thread-tag" title={detail.thread.title}>{detail.thread.title}</span>
                </div>
                <ChatHeadActions
                  project={projectId}
                  threadId={detail.thread.id}
                  settingsOpen={toolsOpen && tool === "settings"}
                  onOpenSettings={() => selectTool("settings")}
                  onOpenPublish={() => selectTool("publish")}
                />
              </div>
              <div className="ws-mobile-tools">
                <button ref={mobileToolsButton} aria-controls="ws-tool-panel" aria-expanded={toolsOpen} onClick={() => selectTool(tool ?? "preview")}>
                  <Monitor size={14} />
                  预览与工具
                </button>
              </div>
              <div className="ws-log" ref={log} aria-live="polite" aria-relevant="additions" onScroll={e => {
                const element = e.currentTarget;
                followLog.current = element.scrollHeight - element.scrollTop - element.clientHeight < 36;
              }}>
                {conversation.turns.map(({message, task, reply}) => <ConversationTurn key={message.id}
                  projectId={projectId} threadId={selected}
                  message={message} task={task}
                  liveSnapshot={task ? liveSnapshots[task.id] : undefined}
                  reply={reply}
                  usage={detail.usage?.[task?.id ?? (message.role === "assistant" ? message.id : "")]}
                  versionNumber={versionNumbers.get(task?.id ?? (message.role === "assistant" ? message.id : ""))}
                  open={Boolean(task && expandedActivity === task.id)} toggle={() => task && toggleActivity(task.id)}
                  act={taskAction} busy={Boolean(task && taskBusy.includes(task.id))} preview={previewTurn}
                  onOpenSandboxPreview={openAndRefreshSandboxPreview}
                  onOpenSandboxFile={(filePath) => { setFocusFile(filePath); selectTool("code"); }}
                  onForwardMessage={handleForwardMessage}/>)}
                {!detail.messages.length && (
                  <p className="ws-log-empty">
                    <MessageCircle size={19} />
                    {versions.thread.headVersionId ? "从这个版本继续，告诉棱创AI你想改哪里。" : "写下第一条需求，开始这个对话。"}
                  </p>
                )}
                {conversation.unlinked.map(task => <ConversationTurn key={task.id} projectId={projectId} threadId={selected} task={task}
                  liveSnapshot={liveSnapshots[task.id]}
                  usage={detail.usage?.[task.id]}
                  versionNumber={detail.messages.some(message => message.id === task.id) ? undefined : versionNumbers.get(task.id)}
                  open={expandedActivity === task.id} toggle={() => toggleActivity(task.id)}
                  act={taskAction} busy={taskBusy.includes(task.id)} preview={previewTurn}
                  onOpenSandboxPreview={openAndRefreshSandboxPreview}
                  onOpenSandboxFile={(filePath) => { setFocusFile(filePath); selectTool("code"); }}
                  onForwardMessage={handleForwardMessage}/>)}
                {!tasks.length && !detail.messages.length && <p className="ws-status"><i/>{status}</p>}
                {taskNotice && <p role="status" className="ws-task-detail">{taskNotice}</p>}
                {versions.versions.some(v => v.detached && v.id === detail.task?.id) &&
                  <button className="ws-link" onClick={() => selectTool("history")}>查看冲突保留稿</button>}
                {warning && <p role="status" className="ws-task-detail">{warning}</p>}
              </div>
              <div className="ws-reply">
                {!user && (
                  <AccountLink className="ws-register-note" mode="register" next={returnTo}>
                    <CircleUserRound size={14} />
                    保存到账号
                  </AccountLink>
                )}
                {progress && !activeV2Snapshot && !progress.v2Activity && <CurrentProgress task={progress} reveal={() => revealProgress(progress.id)}/>}
                {statusDock}
                {composer}
              </div>
            </section>
            <ProjectTools
              id={projectId}
              threadId={selected}
              title={detail.project.title}
              onBranch={base => setNewThread({base})}
              tool={tool}
              previewVersion={previewVersion}
              setPreviewVersion={setPreviewVersion}
              expanded={toolsOpen}
              onSelect={selectTool}
              onCollapse={closeTools}
              backButton={backToChatButton}
              divider={toolsOpen && <PanelDivider side="right" width={widths.right} />}
              setTool={setTool}
              data={versions}
              load={loadVersions}
              live={live}
              status={status}
              pending={pending}
              size={inputSize}
              setSize={setInputSize}
              model={model} signedIn={Boolean(user)}
              sandboxMode={isSandboxProject}
              appKind={detail.project.appKind ?? "web"}
              sandboxPreviewUrl={effectiveSandboxUrl}
              onSandboxPreviewUrl={setSandboxPreviewUrl}
              sandboxRefreshKey={sandboxRefreshKey}
              focusFile={focusFile}
              onFilesUpdated={() => setSandboxRefreshKey((k) => k + 1)}
              onOpenAgentHub={() => router.push("/workspace?view=agents")}
            />
          </div>
        )}
      </div>
      {activeNewThread && projectId && versions && <NewThread root={root} project={projectId} versions={versions} starting={activeNewThread.base}
        count={(effectiveThreadsByProject[projectId] ?? threads).length} close={() => { setNewThread(null); setPendingNewThread(null); }} onCreated={handleThreadCreated}/>}
      {showImport && <ImportSource onClose={() => setShowImport(false)} onImported={(newId) => {
        setShowImport(false);
        void refreshProjectsList().catch(() => {});
        router.push(workspaceLink(newId));
      }} />}
      {showPricing && (
        <PricingDialog
          initialView={showPricing.view}
          bannerMessage={showPricing.banner}
          onClose={() => setShowPricing(null)}
        />
      )}
      {renameTarget && (
        <RenameProjectDialog
          project={renameTarget}
          onConfirm={handleRenameProject}
          onClose={() => setRenameTarget(null)}
        />
      )}
      {deleteTarget && (
        <DeleteProjectDialog
          project={deleteTarget}
          onConfirm={handleDeleteProject}
          onClose={() => setDeleteTarget(null)}
        />
      )}
      <BackgroundTasksCapsule currentView={projectId ? "project" : view} />
    </main>
  );
}
