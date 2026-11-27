"use client";

import { ArrowRight, ArrowUp, ArrowUpRight, Cloud, Layers, LoaderCircle, Menu, Sparkles, X } from "lucide-react";
import { type FormEvent, type KeyboardEvent as ReactKeyboardEvent, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { clearSubmittedDraft, emptyDraft, readDraft, requestIdFor, saveDraft, subscribeToDraft } from "./draft";
import { ExampleGallery, PromptSuggestions } from "./examples";

type SessionUser = { email: string };
type Session = { user: SessionUser | null };

function Brand() {
  return (
    <a href="/" className="lc-brand" aria-label="棱创AI 首页">
      <span className="lc-brand-mark" aria-hidden="true" />
      <span>棱创<span className="lc-brand-ai">AI</span></span>
    </a>
  );
}

function Header({ user, hasDraft }: { user: SessionUser | null; hasDraft: boolean }) {
  const [open, setOpen] = useState(false);
  const header = useRef<HTMLElement>(null);
  const menu = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !header.current?.contains(event.target)) setOpen(false);
    };
    const dismissEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        menu.current?.focus();
      }
    };
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("keydown", dismissEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("keydown", dismissEscape);
    };
  }, [open]);

  return (
    <header className="lc-header" ref={header}>
      <div className="lc-container lc-header-inner">
        <Brand />
        <nav className="lc-nav" id="lc-main-nav" data-open={open} aria-label="主导航">
          <a href="#inspiration" onClick={() => setOpen(false)}>灵感示例</a>
          <a href="#how" onClick={() => setOpen(false)}>创作流程</a>
          {!user && <a href="/workspace" onClick={() => setOpen(false)}>工作台</a>}
        </nav>
        <div className="lc-account">
          {user ? (
            <a href="/workspace" className="lc-register">我的工作台 <ArrowUpRight size={15} aria-hidden="true" /></a>
          ) : (
            <>
              <a href={hasDraft ? "/login?next=%2F" : "/login"} className="lc-login">登录</a>
              <a href={hasDraft ? "/register?next=%2F" : "/register"} className="lc-register">注册</a>
            </>
          )}
          <button type="button" className="lc-menu" onClick={() => setOpen(!open)} ref={menu}
            aria-expanded={open} aria-controls="lc-main-nav" aria-label={open ? "收起导航" : "打开导航"}>
            {open ? <X size={21} /> : <Menu size={21} />}
          </button>
        </div>
      </div>
    </header>
  );
}

const steps = [
  { title: "写下想法", description: "说说网页给谁用，以及你想展示的内容或功能。" },
  { title: "创建项目", description: "点击「开始创作」，带着这份需求进入云端工作台。" },
  { title: "继续对话", description: "把修改意见写进项目，等网页生成后打开预览。" },
];

function ProcessSection() {
  return (
    <section className="lc-process" id="how" aria-labelledby="lc-process-title">
      <div className="lc-container lc-process-inner">
        <div className="lc-process-intro">
          <span className="lc-process-icon" aria-hidden="true"><Layers size={25} strokeWidth={1.6} /></span>
          <h2 id="lc-process-title">创作流程</h2>
          <p>从一句描述，到可以预览的网页。</p>
          <a className="lc-text-link" href="#create">开始一个项目 <ArrowRight size={15} aria-hidden="true" /></a>
        </div>
        <ol className="lc-steps">
          {steps.map(({ title, description }, index) => (
            <li key={title}>
              <span className="lc-step-number" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
              <div><h3>{title}</h3><p>{description}</p></div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

class CreationError extends Error {}

export function LandingPage({ formId, initialError }: { formId: string; initialError: string }) {
  const draft = useSyncExternalStore(subscribeToDraft, readDraft, emptyDraft);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<{ message: string; invalid?: boolean } | null>(initialError ? {message: initialError} : null);
  const input = useRef<HTMLTextAreaElement>(null);
  const ime = useRef({ active: false, endedAt: Number.NEGATIVE_INFINITY });
  const touchInput = useRef(false);
  const submitting = useRef(false);
  const sessionRequest = useRef<Promise<Session> | null>(null);

  const ensureSession = useCallback(() => {
    if (sessionRequest.current) return sessionRequest.current;
    const request = fetch("/api/session", { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new CreationError("暂时无法连接工作台，请稍后重试。");
        return await response.json() as Session;
      });
    sessionRequest.current = request;
    void request.catch(() => {
      if (sessionRequest.current === request) sessionRequest.current = null;
    });
    return request;
  }, []);

  useEffect(() => {
    let active = true;
    const refreshUser = () => {
      void ensureSession().then(({ user: currentUser }) => {
        if (active) setUser(currentUser);
      }).catch(() => {});
    };
    const restore = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      submitting.current = false;
      sessionRequest.current = null;
      setCreating(false);
      refreshUser();
    };
    const focusComposer = () => {
      if (window.location.hash === "#create") input.current?.focus({ preventScroll: true });
    };
    refreshUser();
    focusComposer();
    window.addEventListener("hashchange", focusComposer);
    window.addEventListener("pageshow", restore);
    return () => {
      active = false;
      window.removeEventListener("hashchange", focusComposer);
      window.removeEventListener("pageshow", restore);
    };
  }, [ensureSession]);

  function chooseExample(prompt: string, scrollToComposer: boolean) {
    if (submitting.current) return;
    saveDraft(prompt);
    setError(null);
    window.requestAnimationFrame(() => {
      const textarea = input.current;
      if (!textarea) return;
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(prompt.length, prompt.length);
      if (scrollToComposer) {
        const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        textarea.form?.scrollIntoView({ behavior: reduceMotion ? "instant" : "smooth", block: "center" });
      }
    });
  }

  function handleComposerKey(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    const native = event.nativeEvent;
    if (event.key !== "Enter" || event.shiftKey || event.altKey) return;
    if (ime.current.active || native.isComposing || native.key === "Process" || native.keyCode === 229) return;
    // Some IMEs finish composition immediately before reporting the same Enter key.
    if (event.timeStamp - ime.current.endedAt < 32) return;
    const desktopKeyboard = !touchInput.current && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    if (!desktopKeyboard && !event.metaKey && !event.ctrlKey) return;
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }

  async function startProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const prompt = input.current?.value ?? draft;
    if (!prompt.trim()) {
      setError({ message: "先写下想做的网页，或从下方选一个示例。", invalid: true });
      input.current?.focus();
      return;
    }
    submitting.current = true;
    setError(null);
    setCreating(true);
    try {
      await ensureSession();
      const response = await fetch("/api/projects", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, requestId: requestIdFor(prompt) }),
      });
      const data = await response.json().catch(() => null) as { project?: { id?: string }; error?: string } | null;
      const projectId = data?.project?.id;
      if (!response.ok || !projectId) {
        throw new CreationError(data?.error || "项目暂时未能创建，请重试。");
      }
      clearSubmittedDraft();
      // Enter the new workspace with its current session and server-rendered state.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(`/workspace/${encodeURIComponent(projectId)}`);
    } catch (reason) {
      setError({ message: reason instanceof CreationError ? reason.message : "暂时无法连接工作台，你的需求已保留，请重试。" });
      submitting.current = false;
      setCreating(false);
    }
  }

  return (
    <div className="lc-landing" id="top">
      <a href="#create" className="lc-skip">跳到项目输入框</a>
      <Header user={user} hasDraft={Boolean(draft.trim())} />
      <main>
        <section className="lc-hero" aria-labelledby="lc-hero-title">
          <div className="lc-hero-art" aria-hidden="true" />
          <div className="lc-container lc-hero-inner">
            <div className="lc-hero-copy">
              <span className="lc-eyebrow"><Sparkles size={15} strokeWidth={1.8} aria-hidden="true" /> AI 云端开发工作台</span>
              <h1 id="lc-hero-title">把想法，<br /><em>变成网页。</em></h1>
              <p><span>用中文描述你想做的网页或工具，</span><span>在工作台里继续和 AI 对话。</span></p>
            </div>
            <div className="lc-prompt-area">
              <form id="create" method="post" action="/start" className="lc-composer" onSubmit={startProject} noValidate aria-busy={creating}>
                <label htmlFor="lc-prompt" className="lc-sr-only">描述你想创建的网页</label>
                <span id="lc-keyboard-hint" className="lc-sr-only">桌面键盘按 Enter 开始创作，按 Shift + Enter 换行。</span>
                <input type="hidden" name="requestId" value={formId} />
                <textarea name="prompt" id="lc-prompt" ref={input} value={draft} maxLength={8000} rows={2} readOnly={creating}
                  placeholder="例如，给我的咖啡馆做一个网页，展示本周菜单和门店位置…"
                  aria-invalid={error?.invalid || undefined}
                  aria-describedby={error ? "lc-keyboard-hint lc-create-error" : "lc-keyboard-hint"}
                  onChange={(event) => { saveDraft(event.target.value); if (error) setError(null); }}
                  onPointerDown={(event) => { touchInput.current = event.pointerType === "touch" || event.pointerType === "pen"; }}
                  onBlur={() => { touchInput.current = false; ime.current.active = false; }}
                  onCompositionStart={() => { ime.current.active = true; }}
                  onCompositionEnd={(event) => { ime.current.active = false; ime.current.endedAt = event.timeStamp; }}
                  onKeyDown={handleComposerKey} />
                <div className="lc-composer-tools">
                  <span className="lc-cloud-note"><Cloud size={17} strokeWidth={1.65} aria-hidden="true" />{user ? "云端项目" : "无需登录即可开始"}</span>
                  {draft.length > 7200 && <span className="lc-count">{draft.length} / 8000</span>}
                  <button type="submit" className="lc-start" disabled={creating}>
                    {creating ? "正在创建" : "开始创作"}
                    {creating ? <LoaderCircle className="lc-spin" aria-hidden="true" size={17} /> : <ArrowRight aria-hidden="true" size={18} />}
                  </button>
                </div>
              </form>
              {error && <p className="lc-error" id="lc-create-error" role="alert">{error.message}</p>}
              <PromptSuggestions onChoose={chooseExample} disabled={creating} />
            </div>
          </div>
        </section>
        <ExampleGallery onChoose={chooseExample} disabled={creating} />
        <ProcessSection />
      </main>
      <footer className="lc-footer">
        <div className="lc-container lc-footer-inner">
          <Brand />
          <div><a href="/workspace">工作台</a><a href="#top">回到顶部 <ArrowUp size={14} aria-hidden="true" /></a></div>
        </div>
      </footer>
    </div>
  );
}
