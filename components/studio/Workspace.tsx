"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from "react";
import {
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  CircleUserRound,
  Folder,
  FolderGit2,
  Gamepad2,
  Globe,
  Grid2X2,
  Layers3,
  MessageCircle,
  Monitor,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import { useBrandTheme, usePreference } from "@/lib/local-preference";
import { encodeModelChoice, ModelPicker, readModelChoice, useModelCatalog } from "./ModelPicker";
import type { ModelSelection, Provider } from "@/lib/models";
import { BrandMark } from "@/components/BrandMark";
import { api, errorText, RequestError } from "@/lib/browser-api";
import { Sidebar, type Appearance, type ProjectSummary, type ThreadSummary } from "./Sidebar";
import { ProjectTools, type Tool } from "./ProjectTools";
import { ChatHeadActions, NewThread } from "./ThreadControls";
import { ConversationTurn } from "./ConversationTurn";
import { ThreadGoal } from "./ThreadGoal";
import { CurrentProgress, taskAnchor } from "./GenerationActivity";
import { conversationTurns, taskLabel, useTabDraft, visibleTasks, working, workspaceLink, type Detail, type Thread } from "./thread-state";
import { clearThreadDataCache, evictProjectCache, updateCachedProjectTitle, useThreadData } from "./useThreadData";
import { DeleteProjectDialog, RenameProjectDialog } from "./ProjectDialogs";
import { ProfilePage } from "./Profile";
import { ImportSource } from "./ImportSource";
import { AccountLink } from "./AccountDialog";
import type { MembershipTier } from "@/components/MembershipBadge";
import { PricingDialog } from "./PricingDialog";
import { PanelDivider, useWorkspaceWidths } from "./PanelDivider";
import "./workspace.css";
import "./workspace-models.css";
import "./workspace-activity.css";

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
  keyProvider,
  view = "new",
}: {
  projectId?: string;
  threadId?: string;
  keyProvider?: Provider;
  view?: "new" | "projects" | "profile" | "cases";
}) {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null),
    [name, setName] = useState(""),
    [projects, setProjects] = useState<ProjectSummary[]>([]);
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
    [savingGoal, setSavingGoal] = useState(false),
    [more, setMore] = useState(false),
    [showImport, setShowImport] = useState(false);
  const [tool, setTool] = useState<Tool | null>(null),
    [previewState, setPreviewState] = useState<{ scope: string; version: string | null }>({ scope: "", version: null }),
    [toolsOpen, setToolsOpen] = useState(false),
    [showPricing, setShowPricing] = useState<"plans" | "credits" | null>(null),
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
  const scope = projectId ? `lc:workspace:${projectId}:${selected}:` : "lc:workspace:new:";
  const [prompt, setPrompt] = useTabDraft(scope + "prompt");
  const [choice, setChoice] = useTabDraft(scope + "model");
  const [previousRequest, setPreviousRequest] = useTabDraft(scope + "send");
  const [newThreadState, setNewThreadState] = useState<{ scope: string; base: string | null } | null>(null);
  const [taskBusy, setTaskBusy] = useState<string[]>([]);
  const [taskNoticeState, setTaskNoticeState] = useState<{ scope: string; text: string }>({ scope: "", text: "" });
  const sendError = sendErrorState.scope === scope ? sendErrorState.text : "";
  const setSendError = useCallback((text: string) => setSendErrorState({ scope, text }), [scope]);
  const taskNotice = taskNoticeState.scope === scope ? taskNoticeState.text : "";
  const setTaskNotice = useCallback((text: string) => setTaskNoticeState({ scope, text }), [scope]);
  const previewVersion = previewState.scope === scope ? previewState.version : null;
  const setPreviewVersion = useCallback((version: string | null) => setPreviewState({ scope, version }), [scope]);
  const newThread = newThreadState?.scope === scope ? { base: newThreadState.base } : null;
  const setNewThread = useCallback((next: { base: string | null } | null) => setNewThreadState(next ? { scope, base: next.base } : null), [scope]);

  const {detail, versions, threads, runner, live, error: threadError, warning, root, runnerRoot, query, accept,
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
      router.push("/workspace/" + encodeURIComponent(targetProjectId));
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
      router.push(fallback ? "/workspace/" + encodeURIComponent(fallback.id) : "/workspace");
    }
  }, [projects, projectId, router]);
  const thread = detail?.thread;
  const threadSelection = thread && readModelChoice([thread.provider, thread.model, thread.reasoningEffort].join(":"));
  const replacement = catalog.groups.find(group => group.provider === thread?.provider)?.models[0];
  const model = readModelChoice(choice) ?? threadSelection ??
    (thread && replacement && readModelChoice(thread.provider + ":" + replacement.id)) ?? catalog.default;
  function selectModel(selection: ModelSelection) { setChoice(encodeModelChoice(selection)); }
  const appearance: Appearance = {
    theme,
    color: color === "blue" || color === "green" || color === "violet" ? color : "indigo",
  };
  const field = useRef<HTMLTextAreaElement>(null),
    log = useRef<HTMLDivElement>(null),
    followLog = useRef(true),
    lock = useRef(false), taskLocks = useRef(new Set<string>());
  const returnTo = projectId ? workspaceLink(projectId, threadId) : view === "new" ? "/workspace" : "/workspace?view=" + view;
  useEffect(() => {
    const c = new AbortController(),
      signal = c.signal;
    async function boot() {
      setLoading(true);
      setError("");
      try {
        const session = await api<{ user: User | null }>("/api/session", undefined, signal);
        setUser(session.user);
        await refreshProjectsList(signal);
        if (session.user) {
          void api<{ account: { displayName: string | null } | null }>(
            "/api/account/model",
            undefined,
            signal,
          )
            .then((x) => {
              if (!signal.aborted) setName(x.account?.displayName || "");
            })
            .catch(() => {});
        }
      } catch (ex) {
        if (!signal.aborted)
          setError(
            ex instanceof RequestError && ex.status === 404
              ? "当前身份无法打开这个项目。请使用创建它的账号登录。"
              : errorText(ex),
          );
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }
    void boot();
    return () => c.abort();
  }, [retry, refreshProjectsList]);
  const tasks = useMemo(() => detail ? visibleTasks(detail) : [], [detail]);
  const conversation = useMemo(() => detail && conversationTurns(detail, tasks), [detail, tasks]);
  const versionNumbers = useMemo(() => new Map(versions?.versions.map((item, i) => [item.id, versions.versions.length - i])), [versions]);
  const pending = tasks.some(working);
  const foreground = tasks.find(task => task.status === "running") ?? tasks.find(working);
  const progress = foreground && conversation?.byJob.get(foreground.id);
  const focusJob = foreground?.id ?? detail?.task?.id;
  const [disclosure, setDisclosure] = useState<{scope: string; focusJob?: string; open: string | null} | null>(null);
  const expandedActivity = disclosure && disclosure.scope === scope && disclosure.focusJob === focusJob ? disclosure.open : foreground?.id;
  const status = tasks.length ? taskLabel(foreground ?? tasks[0])
    : versions?.thread.headVersionId ? "当前草稿已就绪" : "等待项目需求";
  const chatReady = Boolean(!loading && detail && versions && !error && !threadError);
  useLayoutEffect(() => {
    if (log.current && followLog.current) log.current.scrollTop = log.current.scrollHeight;
  }, [scope, chatReady, detail?.messages.length, progress?.activity?.revision]);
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
  async function send(e: FormEvent) {
    e.preventDefault();
    if (!prompt.trim() || lock.current || savingGoal) return;
    lock.current = true;
    setSending(true);
    setSendError("");
    const identity = JSON.stringify([prompt, model.provider, model.model, model.reasoningEffort]);
    const remembered = previousRequest.indexOf("\n");
    const requestId = remembered > 0 && previousRequest.slice(remembered + 1) === identity
      ? previousRequest.slice(0, remembered) : crypto.randomUUID();
    selectModel(model);
    setPreviousRequest(requestId + "\n" + identity);
    try {
      const data = { prompt, provider: model.provider, model: model.model, reasoningEffort: model.reasoningEffort, requestId };
      if (!projectId) {
        const result = await api<{ project: ProjectSummary }>("/api/projects", data);
        setPrompt(""); setChoice(""); setPreviousRequest("");
        const created: ProjectSummary = {
          ...result.project,
          threads: [{ id: result.project.id, projectId: result.project.id, title: "默认对话", updatedAt: result.project.updatedAt }],
        };
        setProjects((prev) => [created, ...prev.filter((p) => p.id !== created.id)]);
        setThreadsByProject((prev) => ({ ...prev, [created.id]: created.threads! }));
        router.push("/workspace/" + encodeURIComponent(result.project.id));
        return;
      }
      const d = await api<Detail>(root + "/messages" + query, data);
      followLog.current = true;
      accept(d);
      setPrompt(""); setChoice(""); setPreviousRequest("");
    } catch (ex) {
      setSendError(errorText(ex));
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
  async function openHarness() {
    const r = await api<{ url: string }>(runnerRoot + "/launch" + query, {});
    window.location.assign(r.url);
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
    selectTool("preview");
  }
  const composer = (
    <form className={"ws-composer size-" + inputSize} onSubmit={send}>
      <textarea
        ref={field}
        aria-label={projectId ? "补充需求" : "描述新应用"}
        value={prompt}
        readOnly={sending}
        onKeyDown={followKeys}
        onChange={(e) => {
          setPrompt(e.target.value);
          setSendError("");
        }}
        placeholder={projectId ? "接下来，想怎么改？" : "例如，帮我做一个记账工具"}
        maxLength={8000}
      />
      {sendError && (
        <p role="alert" className="ws-error">
          {sendError}
        </p>
      )}
      <div className="ws-composer-bar">
        {!projectId ? (
          <button
            className="ws-plus"
            type="button"
            title="从已有源代码开始"
            aria-label="从源码创建"
            onClick={() => setShowImport(true)}
          >
            <Plus size={20} />
          </button>
        ) : (
          <button type="button" className="ws-plain" onClick={() => selectTool("code")}>
            <FolderGit2 size={16} /> 源码
          </button>
        )}
        <ModelPicker disabled={sending} catalog={catalog} value={model} onChange={selectModel} label={projectId ? "下一轮模型" : "生成模型"} />
        <button
          className="ws-submit"
          type="submit"
          disabled={!prompt.trim() || sending || savingGoal}
          aria-label={projectId ? "发送" : "开始创作"}
          title={projectId ? "发送" : "开始创作"}
        >
          <ArrowUp size={19} />
        </button>
      </div>
    </form>
  );
  return (
    <main
      className={"ws-app" + (collapsed ? " is-collapsed" : "")}
      data-theme={appearance.theme}
      data-color={appearance.color}
      style={{"--ws-nav-width": widths.left.value + "px", "--ws-tools-width": widths.right.value + "px"} as CSSProperties}
    >
      <Sidebar
        id={projectId}
        activeView={!projectId ? view : undefined}
        activeThreadId={detail?.thread.id ?? selected}
        projects={displayProjects}
        threadsByProject={effectiveThreadsByProject}
        loadingThreads={loadingThreads}
        onExpandProject={loadProjectThreads}
        onCreateThread={handleCreateThread}
        onRenameProject={handleRenameProject}
        onRequestDeleteProject={setDeleteTarget}
        user={user}
        membershipTier={user?.membershipTier ?? null}
        onRecharge={() => setShowPricing("credits")}
        name={name}
        appearance={appearance}
        onAppearance={manageAppearance}
        open={drawer}
        onOpen={setDrawer}
        collapsed={collapsed}
        onCollapse={() => setFold(String(!collapsed))}
        onOpenPricing={() => setShowPricing("plans")}
        divider={!collapsed && <PanelDivider side="left" width={widths.left} />}
        onLogout={() => {
          clearThreadDataCache();
          void api("/api/auth/logout", {})
            .then(() => location.replace("/"))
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
          <ProfilePage onName={setName} projects={displayProjects} initialProvider={keyProvider} onOpenPricing={() => setShowPricing("plans")} />
        ) : !projectId && view === "cases" ? (
          <section className="ws-profile ws-cases-page" aria-label="案例库">
            <div className="ws-projects-head">
              <div>
                <span className="ws-kicker"><Sparkles size={13} /> 工作台模板中心</span>
                <h1>案例库</h1>
                <p className="ws-sublead">精选可一键复用的 Web 应用模板与灵感范例正在打磨中，很快就会在这里上线。</p>
              </div>
              <Link className="ws-primary" href="/workspace" prefetch={false}>
                <Plus size={15} />
                新建应用
              </Link>
            </div>
            <div className="ws-cases-placeholder">
              <div className="ws-cases-placeholder-hero">
                <span className="ws-cases-placeholder-icon" aria-hidden="true"><Grid2X2 size={24} /></span>
                <h2>工作台案例库即将上线</h2>
                <p>届时你可以在工作台内按行业和场景浏览应用模板，一键复制源码和对话起点继续创作。</p>
                <div className="ws-buttons">
                  <Link className="ws-primary" href="/workspace" prefetch={false}>
                    <Plus size={15} />
                    现在开始新建应用
                  </Link>
                  <Link className="ws-outlined" href="/workspace?view=projects" prefetch={false}>
                    查看我的项目
                  </Link>
                </div>
              </div>
              <div className="ws-cases-teaser-grid" aria-hidden="true">
                {[
                  { title: "门店与品牌官网", desc: "菜单、作品集、预约页与会员小店模板", icon: Globe },
                  { title: "效率与业务工具", desc: "记账本、CRM 客户管理、排期看板与表单", icon: Layers3 },
                  { title: "互动与创意应用", desc: "小游戏、图鉴展示、问卷测验与可视化工具", icon: Gamepad2 },
                ].map(({ title, desc, icon: Icon }) => (
                  <article key={title} className="ws-cases-teaser-card">
                    <span className="ws-cases-teaser-icon"><Icon size={18} /></span>
                    <h3>{title}</h3>
                    <p>{desc}</p>
                    <small>即将开放</small>
                  </article>
                ))}
              </div>
            </div>
          </section>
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
                      <Link className="project-card-link" href={"/workspace/" + encodeURIComponent(p.id)} prefetch={false}>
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
          <section className="ws-welcome" aria-label="新应用对话">
            <div className="ws-welcome-intro">
              <div className="ws-welcome-hero">
                <span className="ws-welcome-pill">
                  <Sparkles size={13} aria-hidden="true" />
                  棱创AI 创作工作台
                </span>
                <BrandMark className="ws-welcome-mark" />
                <h1>想做什么？说一句话就行</h1>
                <p>描述使用场景与功能，AI 会自动命名项目并生成可交互、可发布的 Web 应用。</p>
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
          <div role="status" className="ws-empty">
            正在打开项目…
          </div>
        ) : (
          <div className={"ws-project" + (toolsOpen ? " show-tools" : "")}>
            <section className="ws-chat" aria-label="项目对话">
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
                />
              </div>
              {detail.goal && <ThreadGoal goal={detail.goal} endpoint={root + "/goal" + query} onSaving={setSavingGoal}/>}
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
                  message={message} task={task} reply={reply}
                  usage={detail.usage?.[task?.id ?? (message.role === "assistant" ? message.id : "")]}
                  versionNumber={versionNumbers.get(task?.id ?? (message.role === "assistant" ? message.id : ""))}
                  open={Boolean(task && expandedActivity === task.id)} toggle={() => task && toggleActivity(task.id)}
                  act={taskAction} busy={Boolean(task && taskBusy.includes(task.id))} preview={previewTurn}/>)}
                {!detail.messages.length && (
                  <p className="ws-log-empty">
                    <MessageCircle size={19} />
                    {versions.thread.headVersionId ? "从这个版本继续，告诉棱创AI你想改哪里。" : "写下第一条需求，开始这个对话。"}
                  </p>
                )}
                {conversation.unlinked.map(task => <ConversationTurn key={task.id} task={task}
                  usage={detail.usage?.[task.id]}
                  versionNumber={detail.messages.some(message => message.id === task.id) ? undefined : versionNumbers.get(task.id)}
                  open={expandedActivity === task.id} toggle={() => toggleActivity(task.id)}
                  act={taskAction} busy={taskBusy.includes(task.id)} preview={previewTurn}/>)}
                {!tasks.length && !detail.messages.length && <p className="ws-status"><i/>{status}</p>}
                {taskNotice && <p role="status" className="ws-task-detail">{taskNotice}</p>}
                {versions.versions.some(v => v.detached && v.id === detail.task?.id) &&
                  <button className="ws-link" onClick={() => selectTool("history")}>查看冲突保留稿</button>}
                {warning && <p role="status" className="ws-task-detail">{warning}</p>}
                {pending && (runner?.state === "unavailable" || runner?.state === "unconfigured") && (
                  <div className="ws-task-actions"><small>{runner.state === "unconfigured" ? "等待配置生成服务" : "暂时无法连接生成服务"}</small>
                    <button className="ws-link" onClick={() => setRetry(v => v + 1)}>重新连接</button></div>
                )}
              </div>
              <div className="ws-reply">
                {!user && (
                  <AccountLink className="ws-register-note" mode="register" next={returnTo}>
                    <CircleUserRound size={14} />
                    保存到账号
                  </AccountLink>
                )}
                {progress && <CurrentProgress task={progress} reveal={() => revealProgress(progress.id)}/>}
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
              onHarness={openHarness}
              harnessReady={Boolean(runner?.canLaunch)}
              size={inputSize}
              setSize={setInputSize}
              model={model} signedIn={Boolean(user)}
            />
          </div>
        )}
      </div>
      {activeNewThread && projectId && versions && <NewThread root={root} project={projectId} versions={versions} starting={activeNewThread.base}
        count={(effectiveThreadsByProject[projectId] ?? threads).length} close={() => { setNewThread(null); setPendingNewThread(null); }} onCreated={handleThreadCreated}/>}
      {showImport && <ImportSource onClose={() => setShowImport(false)} onImported={(newId) => {
        setShowImport(false);
        void refreshProjectsList().catch(() => {});
        router.push("/workspace/" + encodeURIComponent(newId));
      }} />}
      {showPricing && <PricingDialog initialView={showPricing} onClose={() => setShowPricing(null)} />}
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
    </main>
  );
}
