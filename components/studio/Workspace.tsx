"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  CircleUserRound,
  Folder,
  FolderGit2,
  Gamepad2,
  Globe,
  MessageCircle,
  Monitor,
  Plus,
  SlidersHorizontal,
  Users,
} from "lucide-react";
import { useBrandTheme, usePreference } from "@/lib/local-preference";
import { ModelPicker, useModelCatalog } from "./ModelPicker";
import { validSelection, type ModelSelection } from "@/lib/models";
import { BrandMark } from "@/components/BrandMark";
import { api, errorText, RequestError } from "@/lib/browser-api";
import { Sidebar, type Appearance, type ProjectSummary } from "./Sidebar";
import { ProjectTools, emptyVersions, type Versions, type Tool } from "./ProjectTools";
import { ProfilePage } from "./Profile";
import { ImportSource } from "./ImportSource";
import "./workspace.css";
import "./workspace-models.css";

type User = { email: string };
type Message = { id: string; role: string; content: string; createdAt: string };
type Detail = {
  project: ProjectSummary & Partial<ModelSelection>;
  messages: Message[];
  task: { status: "queued" | "running" | "ready" | "failed"; detail?: string } | null;
};
type Runner = { state: "active" | "idle" | "unconfigured" | "unavailable"; canLaunch?: boolean };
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
  view = "new",
}: {
  projectId?: string;
  view?: "new" | "projects" | "profile";
}) {
  const [user, setUser] = useState<User | null>(null),
    [name, setName] = useState(""),
    [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [detail, setDetail] = useState<Detail | null>(null),
    [runner, setRunner] = useState<Runner | null>(null),
    [versions, setVersions] = useState<Versions>(emptyVersions),
    [live, setLive] = useState<string | null>(null);
  const [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [sendError, setSendError] = useState(""),
    [retry, setRetry] = useState(0);
  const [prompt, setPrompt] = useState(""),
    [sending, setSending] = useState(false),
    [more, setMore] = useState(false),
    [showImport, setShowImport] = useState(false);
  const [tool, setTool] = useState<Tool>("preview"),
    [mobilePanel, setMobilePanel] = useState(false),
    [drawer, setDrawer] = useState(false);
  const { theme, setTheme } = useBrandTheme();
  const [color, setColor] = usePreference("lc-studio-color", "indigo");
  const [inputSize, setInputSize] = usePreference("lc-workspace-input", "标准");
  const [fold, setFold] = usePreference("lc-workspace-collapsed", "false");
  const collapsed = fold === "true";
  const catalog = useModelCatalog();
  const [chosen, setChosen] = useState<{project: string; selection: ModelSelection} | null>(null);
  const scope = projectId || "new";
  const saved = detail?.project;
  const savedSelection = saved?.provider && saved.model && validSelection(saved.provider, saved.model)
    ? {provider: saved.provider, model: saved.model} : null;
  const model = (chosen?.project === scope ? chosen.selection : null) ?? savedSelection ?? catalog.default;
  function selectModel(selection: ModelSelection) { setChosen({project: scope, selection}); }
  const appearance: Appearance = {
    theme,
    color: color === "blue" || color === "green" || color === "violet" ? color : "indigo",
  };
  const field = useRef<HTMLTextAreaElement>(null),
    log = useRef<HTMLDivElement>(null),
    lock = useRef(false),
    request = useRef<{ prompt: string; id: string } | null>(null);
  const endpoint = "/api/projects/" + encodeURIComponent(projectId || "");
  const runnerPath = "/api/runner/" + encodeURIComponent(projectId || "");
  const returnTo = projectId
    ? "/workspace/" + projectId
    : view === "new"
      ? "/workspace"
      : "/workspace?view=" + view;
  const next = "?next=" + encodeURIComponent(returnTo);
  const getVersions = useCallback(
    async (signal?: AbortSignal) => {
      const data = await api<Versions>(endpoint + "/versions", undefined, signal);
      if (!signal?.aborted) setVersions(data);
    },
    [endpoint],
  );
  const run = useCallback(
    async (signal?: AbortSignal) => {
      const result = await api<Runner>(runnerPath + "/dispatch", {}, signal);
      if (!signal?.aborted) setRunner(result);
      return result;
    },
    [runnerPath],
  );
  useEffect(() => {
    const c = new AbortController(),
      signal = c.signal;
    async function boot() {
      setLoading(true);
      setError("");
      try {
        const session = await api<{ user: User | null }>("/api/session", undefined, signal);
        setUser(session.user);
        const list = await api<{ projects: ProjectSummary[] }>("/api/projects", undefined, signal);
        setProjects(list.projects);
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
        if (projectId) {
          const d = await api<Detail>(endpoint, undefined, signal);
          setDetail(d);
          await getVersions(signal);
          if (d.task) {
            void run(signal).catch(() => {
              if (!signal.aborted) setRunner({ state: "unavailable" });
            });
          }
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
  }, [projectId, endpoint, run, getVersions, retry]);

  const pending = detail?.task?.status === "queued" || detail?.task?.status === "running";
  useEffect(() => {
    if (!projectId || !pending || runner?.state === "unconfigured") return;
    const c = new AbortController();
    let working = false;
    async function poll() {
      if (working || document.hidden) return;
      working = true;
      try {
        const state = await run(c.signal);
        const d = await api<Detail>(endpoint, undefined, c.signal);
        if (c.signal.aborted) return;
        setDetail(d);
        if (!d.task || d.task.status === "ready" || d.task.status === "failed") {
          await getVersions(c.signal);
          setLive(null);
        } else if (state.canLaunch) {
          const result = await api<{ html: string | null }>(runnerPath + "/preview", undefined, c.signal);
          if (!c.signal.aborted) setLive(result.html);
        }
      } catch {
        /* A transient disconnect is retried while the page remains open. */
      } finally {
        working = false;
      }
    }
    const timer = setInterval(poll, 2800);
    return () => {
      clearInterval(timer);
      c.abort();
    };
  }, [projectId, pending, runner?.state, endpoint, getVersions, run, runnerPath]);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [detail?.messages.length]);
  const status =
    runner?.state === "unconfigured"
      ? "需求已保存，等待配置生成服务"
      : runner?.state === "unavailable"
        ? "正在重新连接生成服务"
        : detail?.task?.status === "failed"
          ? "这一轮生成未完成"
          : pending
            ? "棱创AI 正在制作网页…"
            : versions.versions.length
              ? "当前版本已就绪"
              : "等待项目需求";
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
    if (!prompt.trim() || lock.current) return;
    lock.current = true;
    setSending(true);
    setSendError("");
    const messageIdentity = JSON.stringify([prompt,model.provider,model.model]);
    if (request.current?.prompt !== messageIdentity) request.current = { prompt:messageIdentity, id:crypto.randomUUID() };
    try {
      const data = { prompt, ...model, requestId: request.current.id };
      if (!projectId) {
        const result = await api<{ project: ProjectSummary }>("/api/projects", data);
        // A new project must load with the current session cookie, including in the built Vinext app.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign("/workspace/" + result.project.id);
        return;
      }
      const d = await api<Detail>(endpoint + "/messages", data);
      setDetail(d);
      setPrompt("");
      request.current = null;
      void run().catch(() => setRunner({ state: "unavailable" }));
    } catch (ex) {
      setSendError(errorText(ex));
    } finally {
      lock.current = false;
      setSending(false);
    }
  }
  async function openHarness() {
    try {
      const r = await api<{ url: string }>(runnerPath + "/launch", {});
      window.location.assign(r.url);
    } catch (ex) {
      setSendError(errorText(ex));
    }
  }
  function selectTool(t: Tool) {
    setTool(t);
    setMobilePanel(true);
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
        <ModelPicker catalog={catalog} value={model} onChange={selectModel} label={projectId ? "下一轮模型" : "生成模型"} />
        <button
          className="ws-submit"
          type="submit"
          disabled={!prompt.trim() || sending}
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
    >
      <Sidebar
        id={projectId}
        projects={projects}
        user={user}
        name={name}
        appearance={appearance}
        onAppearance={manageAppearance}
        open={drawer}
        onOpen={setDrawer}
        collapsed={collapsed}
        onCollapse={() => setFold(String(!collapsed))}
        onLogout={() =>
          void api("/api/auth/logout", {})
            .then(() => location.replace("/"))
            .catch((ex) => setError(errorText(ex)))
        }
      />
      <div className="ws-main">
        {error ? (
          <section className="ws-empty">
            <h1>打开工作台</h1>
            <p role="alert">{error}</p>
            <div className="ws-buttons">
              <button className="ws-outlined" onClick={() => setRetry((v) => v + 1)}>
                重新加载
              </button>
              <a href={"/login" + next} className="ws-link">
                登录账号
              </a>
            </div>
          </section>
        ) : !projectId && view === "profile" ? (
          <ProfilePage onName={setName} projects={projects} />
        ) : !projectId && view === "projects" ? (
          <section className="ws-profile ws-projects">
            <h1>我的项目</h1>
            <a className="ws-primary" href="/workspace">
              <Plus size={15} />
              新建应用
            </a>
            {loading ? (
              <p>正在读取…</p>
            ) : !projects.length ? (
              <div className="ws-box">
                <h2>从一个网页想法开始</h2>
                <p>新建应用后，可以在这里回来继续。</p>
              </div>
            ) : (
              <div className="ws-project-grid">
                {projects.map((p) => (
                  <a className="project-card" key={p.id} href={"/workspace/" + p.id}>
                    <Folder size={23} />
                    <h2>{p.title}</h2>
                    <small>更新于 {new Date(p.updatedAt).toLocaleDateString("zh-CN")}</small>
                  </a>
                ))}
              </div>
            )}
          </section>
        ) : !projectId ? (
          <section className="ws-welcome">
            <div>
              <BrandMark className="ws-welcome-mark" />
              <h1>想做什么？说一句话就行</h1>
              <p>告诉棱创AI，你想做一个怎样的网页。</p>
              {composer}
              <div className="ws-suggestions">
                {suggestions.map(({ icon: Icon, title, prompt: text }) => (
                  <button key={title} onClick={() => choose(text)}>
                    <Icon size={15} />
                    {title}
                  </button>
                ))}
              </div>
              <button className="ws-more" onClick={() => setMore(!more)} aria-expanded={more}>
                更多选项 <ChevronDown size={14} />
              </button>
              {more && (
                <button className="ws-outlined" onClick={() => setShowImport(true)}>
                  <FolderGit2 size={15} />
                  从已有源代码开始
                </button>
              )}
            </div>
          </section>
        ) : loading || !detail ? (
          <div role="status" className="ws-empty">
            正在打开项目…
          </div>
        ) : (
          <div className={"ws-project" + (mobilePanel ? " show-tools" : "")}>
            <section className="ws-chat" aria-label="项目对话">
              <div className="ws-chat-head">
                <a href="/workspace?view=projects" className="ws-project-index">
                  <ChevronLeft size={13} />
                  我的项目
                </a>
                <h1 title={detail.project.title}>{detail.project.title}</h1>
                <button aria-label="打开会话设置" onClick={() => selectTool("settings")}>
                  <SlidersHorizontal size={17} />
                </button>
              </div>
              <div className="ws-mobile-tools">
                <button onClick={() => selectTool("preview")}>
                  <Monitor size={14} />
                  预览与工具
                </button>
              </div>
              <div className="ws-log" ref={log} aria-live="polite">
                {detail.messages.map((m) => (
                  <article key={m.id} className={"ws-turn " + m.role}>
                    <div>
                      <strong>{m.role === "user" ? "你" : "棱创AI"}</strong>
                      <small>
                        {new Date(m.createdAt).toLocaleTimeString("zh-CN", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </small>
                    </div>
                    <p className="turn-content">{m.content}</p>
                  </article>
                ))}
                {!detail.messages.length && (
                  <p className="ws-log-empty">
                    <MessageCircle size={19} />
                    已有网页已导入，可以从这里继续对话。
                  </p>
                )}
                <p className="ws-status">
                  <i />
                  {status}
                </p>
                {detail.task?.status === "failed" && detail.task.detail && <p className="ws-error">{detail.task.detail}</p>}
                {(runner?.state === "unavailable" || runner?.state === "unconfigured") && (
                  <button className="ws-link" onClick={() => setRetry((v) => v + 1)}>
                    重新连接
                  </button>
                )}
              </div>
              <div className="ws-reply">
                {!user && (
                  <a className="ws-register-note" href={"/register" + next}>
                    <CircleUserRound size={14} />
                    保存到账号
                  </a>
                )}
                {composer}
              </div>
            </section>
            <ProjectTools
              id={projectId}
              title={detail.project.title}
              tool={tool}
              setTool={setTool}
              data={versions}
              load={getVersions}
              live={live}
              status={status}
              pending={pending}
              onHarness={() => void openHarness()}
              harnessReady={Boolean(runner?.canLaunch)}
              size={inputSize}
              setSize={setInputSize}
              model={model} signedIn={Boolean(user)}
              onReturnChat={() => setMobilePanel(false)}
            />
          </div>
        )}
      </div>
      {showImport && <ImportSource onClose={() => setShowImport(false)} />}
    </main>
  );
}
