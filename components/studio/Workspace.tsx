"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ChevronLeft, ExternalLink, Folder, Globe, Layers, LogOut, MessageSquare, Monitor, Plus, Send } from "lucide-react";
import { api, errorText, RequestError } from "@/lib/browser-api";
import { Brand } from "./Brand";
import { previewDocument } from "./preview";
import "./studio.css";

type Account = { email: string };
type Project = { id: string; title: string; updatedAt: string };
type Message = { id: string; role: string; content: string; createdAt: string };
type Task = { status: "queued" | "running" | "ready" | "failed"; detail?: string; previewUrl?: string };
type Detail = { project: Project; messages: Message[]; task: Task | null };
type Dispatch = { state: "unconfigured" | "unavailable" | "active" | "idle"; detail?: string; canLaunch?: boolean };

export function Workspace({ projectId }: { projectId?: string }) {
  const [user, setUser] = useState<Account | null>(null);
  const [sessionReady, setSessionReady] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [runner, setRunner] = useState<Dispatch | null>(null);
  const [html, setHtml] = useState<string | null>(null);
  const frameDocument = useMemo(() => html ? previewDocument(html) : null, [html]);
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"chat" | "preview">("chat");
  const [prompt, setPrompt] = useState("");
  const [formError, setFormError] = useState("");
  const [sending, setSending] = useState(false);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState("");
  const sendLock = useRef(false);
  const pendingRequest = useRef<{ prompt: string; key: string } | null>(null);
  const [retry, setRetry] = useState(0);
  const log = useRef<HTMLDivElement>(null);

  const projectPath = "/api/projects/" + encodeURIComponent(projectId || "");
  const returnPath = projectId ? "/workspace/" + encodeURIComponent(projectId) : "/workspace";
  const next = "?next=" + encodeURIComponent(returnPath);

  const dispatch = useCallback(async (signal?: AbortSignal) => {
    const result = await api<Dispatch>("/api/runner/" + encodeURIComponent(projectId!) + "/dispatch", {}, signal);
    if (!signal?.aborted) setRunner(result);
  }, [projectId]);

  useEffect(() => {
    const control = new AbortController();
    const { signal } = control;
    async function loadPage() {
      setLoading(true);
      setNotice("");
      setDetail(null);
      setRunner(null);
      setHtml(null);
      try {
        const session = await api<{ user: Account | null }>("/api/session", undefined, signal);
        if (signal.aborted) return;
        setUser(session.user);
        setSessionReady(true);
        if (projectId) {
          const project = await api<Detail>(projectPath, undefined, signal);
          if (signal.aborted) return;
          setDetail(project);
          setLoading(false);
          await dispatch(signal).catch(err => {
            if (!signal.aborted) setRunner({ state: "unavailable", detail: errorText(err) });
          });
        } else {
          const data = await api<{ projects: Project[] }>("/api/projects", undefined, signal);
          if (!signal.aborted) setProjects(data.projects);
        }
      } catch (err) {
        if (!signal.aborted) {
          setNotice(err instanceof RequestError && (err.status === 404 || err.status === 403)
            ? "当前身份无法打开这个项目。请使用创建项目的账号登录。" : errorText(err));
        }
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }
    void loadPage();
    return () => control.abort();
  }, [projectId, projectPath, dispatch, retry]);

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [detail?.messages.length, tab]);

  useEffect(() => {
    if (!projectId || !runner?.canLaunch) return;
    const ctrl = new AbortController();
    let fetching = false;
    const read = async () => {
      if (fetching || document.hidden) return;
      fetching = true;
      try {
        const result = await api<{ html: string | null }>("/api/runner/" + encodeURIComponent(projectId) + "/preview", undefined, ctrl.signal);
        if (!ctrl.signal.aborted) setHtml(result.html);
      } catch { /* Keep the last successful preview if the connection drops. */ }
      finally { fetching = false; }
    };
    void read();
    const timer = window.setInterval(read, 5000);
    return () => { clearInterval(timer); ctrl.abort(); };
  }, [projectId, runner?.canLaunch]);

  useEffect(() => {
    if (!projectId || runner?.state !== "active") return;
    const ctrl = new AbortController();
    let working = false;
    const tick = async () => {
      if (working || document.hidden) return;
      working = true;
      try {
        await dispatch(ctrl.signal);
        const update = await api<Detail>(projectPath, undefined, ctrl.signal);
        if (!ctrl.signal.aborted) setDetail(update);
      } catch { /* Reload on the next poll. User-submitted messages stay in storage. */ }
      finally { working = false; }
    };
    const timer = window.setInterval(tick, 5500);
    return () => { clearInterval(timer); ctrl.abort(); };
  }, [projectId, projectPath, runner?.state, dispatch]);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!prompt.trim() || sendLock.current || !detail) return;
    sendLock.current = true;
    setSending(true);
    setFormError("");
    if (pendingRequest.current?.prompt !== prompt) pendingRequest.current = { prompt, key: crypto.randomUUID() };
    try {
      const result = await api<Detail>(projectPath + "/messages", { prompt, requestId: pendingRequest.current.key });
      setDetail(result);
      setPrompt("");
      pendingRequest.current = null;
      try { await dispatch(); } catch (err) { setRunner({ state: "unavailable", detail: errorText(err) }); }
    } catch (err) {
      setFormError(errorText(err));
    } finally {
      setSending(false);
      sendLock.current = false;
    }
  }

  async function logOut() {
    try { await api("/api/auth/logout", {}); window.location.replace("/"); }
    catch (err) { setNotice(errorText(err)); }
  }

  const state = detail?.task?.status;
  const active = runner?.canLaunch === true;
  const preview = permittedPreview(detail?.task?.previewUrl);
  const status = runner?.state === "unconfigured" ? "需求已保存，等待连接生成服务"
    : runner?.state === "unavailable" ? "生成服务暂时无法连接"
    : state === "failed" ? "生成遇到问题"
    : active ? "已连接 DeepSeek 工作台"
    : state === "ready" ? "版本已就绪" : "需求已保存";
  async function openHarness() {
    setOpening(true);
    setOpenError("");
    try {
      const result = await api<{ url: string }>("/api/runner/" + encodeURIComponent(projectId!) + "/launch", {});
      window.location.assign(result.url);
    } catch (err) {
      setOpenError(errorText(err));
      setOpening(false);
    }
  }
  return <main className="studio">
    <header className="studio-nav">
      <div className="studio-breadcrumb"><Brand /><i aria-hidden="true" /><Link prefetch={false} href="/workspace">工作台</Link></div>
      <div className="studio-user">
        {sessionReady && (user ? <>
          <span className="user-email" title={user.email}>{user.email}</span>
          <button type="button" className="quiet-link" onClick={logOut}><LogOut size={16} />退出</button>
        </> : <><Link prefetch={false} className="quiet-link" href={"/login" + next}>登录</Link><Link prefetch={false} className="small-primary" href={"/register" + next}>注册账号</Link></>)}
      </div>
    </header>

    {loading ? <section className="studio-message" role="status">正在打开工作台…</section>
    : notice ? <section className="studio-message"><h1>打开工作台</h1><p role="alert">{notice}</p><div className="row-actions"><button className="standard-button" onClick={() => setRetry(v => v + 1)}>重新加载</button><Link prefetch={false} className="standard-link" href={"/login" + next}>登录账号</Link></div></section>
    : !projectId ? <section className="projects">
      <div className="projects-heading"><div><Link prefetch={false} className="overlink" href="/"><ChevronLeft size={16} />官网首页</Link><h1>我的项目</h1></div><Link prefetch={false} className="primary-button" href="/#create"><Plus size={18} />创建项目</Link></div>
      {!user && projects.length > 0 && <div className="guest-note"><Folder size={18} /><span>这些项目保存在当前访客身份下。<Link prefetch={false} href={"/register" + next}>注册账号</Link>后可在其他设备继续。</span></div>}
      {projects.length === 0 ? <div className="empty-projects"><Layers size={36} strokeWidth={1.4} /><h2>从一个网页想法开始</h2><p>在首页描述你的需求，创建的项目就会出现在这里。</p><Link prefetch={false} className="standard-link" href="/#create">去写第一句话</Link></div> :
      <div className="project-grid">{projects.map((project, index) => <Link prefetch={false} key={project.id} className="project-card" href={"/workspace/" + encodeURIComponent(project.id)}>
        <span className={"project-tile tint-" + (index % 3)}><Layers size={23} strokeWidth={1.6} /></span>
        <div><h2>{project.title}</h2><p>更新于 {formatDate(project.updatedAt)}</p></div>
      </Link>)}</div>}
    </section>
    : detail && <div className="work">
      <div className="work-heading"><Link prefetch={false} className="overlink" href="/workspace"><ChevronLeft size={16} />我的项目</Link><h1 title={detail.project.title}>{detail.project.title}</h1>
        {!user && <Link prefetch={false} className="save-account" href={"/register" + next}>保存到账号</Link>}
      </div>
      <div className="mobile-tabs" aria-label="工作区域">
        <button aria-pressed={tab === "chat"} onClick={() => setTab("chat")}><MessageSquare size={16} />项目对话</button>
        <button aria-pressed={tab === "preview"} onClick={() => setTab("preview")}><Monitor size={16} />应用预览</button>
      </div>
      <div className={"work-grid viewing-" + tab}>
        <section className="chat-panel" aria-label="项目对话">
          <div className="panel-bar"><MessageSquare size={18} /><h2>项目对话</h2></div>
          <div ref={log} className="chat-log" aria-live="polite">
            {detail.messages.map(msg => <article key={msg.id} className={"turn " + (msg.role === "user" ? "user-turn" : "agent-turn")}>
              <div className="turn-by"><span>{msg.role === "user" ? "你" : "棱创AI"}</span><time dateTime={msg.createdAt}>{formatTime(msg.createdAt)}</time></div>
              <div className="turn-content">{msg.content}</div>
            </article>)}
            <div className="task-status" role="status"><span className="status-dot" />{status}</div>
            {runner?.state === "unavailable" && <button className="text-button" onClick={() => setRetry(v => v + 1)}>重新连接</button>}
            {state === "failed" && detail.task?.detail && <p className="form-error">{detail.task.detail}</p>}
          </div>
          <form className="reply" onSubmit={send}>
            <label className="visually-hidden" htmlFor="reply-prompt">补充需求</label>
            <span className="visually-hidden" id="reply-shortcut">电脑上按回车发送，按 Shift 和回车换行。</span>
            <textarea id="reply-prompt" maxLength={8000} value={prompt} onChange={e => setPrompt(e.target.value)}
              placeholder="还想怎么改？写下你的想法…"
              aria-describedby="reply-shortcut"
              onKeyDown={e => {
                if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
                if (!e.ctrlKey && !e.metaKey && window.matchMedia("(pointer: coarse)").matches) return;
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }} />
            {formError && <p className="form-error" role="alert">{formError}</p>}
            <div className="reply-actions"><span>补充网页需求</span><button className="small-primary" type="submit" disabled={!prompt.trim() || sending}><Send size={15} />{sending ? "保存中…" : "发送"}</button></div>
          </form>
        </section>
        <section className="preview-panel" aria-label="应用预览">
          <div className="panel-bar preview-bar"><Monitor size={18} /><h2>应用预览</h2>{active && (frameDocument || preview) && <button className="text-button open-native" onClick={openHarness} disabled={opening}>打开生成工作台 <ExternalLink size={14} /></button>}{preview && <a href={preview} target="_blank" rel="noopener noreferrer" aria-label="在新窗口打开应用预览"><ExternalLink size={17} /></a>}</div>
          {(frameDocument || preview) && openError && <p className="form-error" role="alert">{openError}</p>}
          {preview ? <iframe title="Web 应用预览" src={preview} sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer" /> :
           frameDocument ? <iframe title="Web 应用预览" sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={frameDocument} /> :
          <div className="preview-empty">
            <div className="window-illustration" aria-hidden="true"><span className="window-top"><i /><i /><i /></span><Globe size={41} strokeWidth={1.3} /></div>
            <h2>{active ? "进入生成工作台" : "等待第一个网页版本"}</h2>
            <p>{active ? "查看 AI 的回复和文件改动，继续在 DeepSeek Harness 中制作网页。" : runner?.state === "unconfigured" ? "生成服务尚未连接。需求已保存，你可以继续补充或稍后回来。" : runner?.state === "unavailable" ? "需求已保存。生成服务恢复连接后，可继续创建网页。" : "生成的网页准备好后，可以在这里查看。"}</p>
            {active && <button className="primary-button launch-button" type="button" disabled={opening} onClick={openHarness}>{opening ? "正在打开…" : "打开生成工作台"} <ExternalLink size={16} /></button>}
            {openError && <p role="alert" className="form-error">{openError}</p>}
          </div>}
        </section>
      </div>
    </div>}
  </main>;
}

function permittedPreview(raw?: string) {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && url.origin !== window.location.origin ? url.href : null;
  } catch { return null; }
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric" }).format(new Date(value));
}
function formatTime(value: string) {
  return new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value));
}
