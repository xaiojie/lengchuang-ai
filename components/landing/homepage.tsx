"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { encodeShortUuid } from "@/lib/short-id";
import { withBasePath } from "@/lib/base-path";
import { ArrowDown, ArrowRight, ArrowUp, ArrowUpRight, ChevronDown, LoaderCircle, Menu, Moon, Sun, X } from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  clearSubmittedDraft,
  emptyDraft,
  homeInteractive,
  readDraft,
  readDraftModel,
  requestIdFor,
  saveDraft,
  saveDraftModel,
  subscribeToDraft,
} from "./draft";
import { AccountLink } from "@/components/studio/AccountDialog";
import { AUTO_MODEL_SELECTION } from "@/lib/models";
import { encodeModelChoice, ModelPicker, readModelChoice, useModelCatalog } from "@/components/studio/ModelPicker";
import { ChapterAccents } from "./chapter-accents";
import { useBrandTheme } from "@/lib/local-preference";
import { BrandMark } from "@/components/BrandMark";
import { ShowcaseGallery } from "./gallery";
import { OrbitBackdrop, ReadingRail } from "./orbit";
import { WorkbenchTour } from "./workbench-tour";
import { MembershipBadge, type MembershipTier } from "@/components/MembershipBadge";
import { FiveReasonsSection } from "./five-reasons";
import { HowItWorks, MarketingDetails, marketingLinks, solutionLinks } from "./sections";

type SessionUser = { email: string; membershipTier?: MembershipTier };
type Session = { user: SessionUser | null };

const quickPrompts = [
  {
    label: "咖啡馆菜单与集点卡",
    prompt: "为独立咖啡馆做一个现代精致的线上菜单网页，展示 6 款招牌饮品、价格与售罄切换，底部附带一张可点击打卡的会员集点卡，适配手机浏览。",
  },
  {
    label: "个人记账本（含后端）",
    prompt: "做一个带 Python 后端的个人消费记账本 Web 应用，支持新增和删除账单、按分类筛选，顶部展示本月总支出、笔数与分类占比统计，刷新页面数据不丢失。",
  },
  {
    label: "创意工作室作品集",
    prompt: "给一家室内与品牌设计工作室做极简高级的官网，包含精选作品集筛选、项目详情弹窗、服务流程介绍与在线预约表单。",
  },
  {
    label: "翻牌记忆小游戏",
    prompt: "做一个画面精致的网页版翻牌记忆小游戏，支持难度切换、计步与计时器、连击反馈，并自动保存最佳通关成绩。",
  },
] as const;

export function Brand() {
  return (
    <Link href="/" className="lc-brand" aria-label="棱创AI 首页">
      <BrandMark className="lc-brand-mark" />
      <span>
        棱创<span className="lc-brand-ai">AI</span>
      </span>
    </Link>
  );
}

export function SiteHeader({
  user,
  hasDraft,
  onSignedIn,
  dark,
  toggleTheme,
}: {
  user: SessionUser | null;
  hasDraft: boolean;
  onSignedIn?: (user: SessionUser) => void;
  dark: boolean;
  toggleTheme: () => void;
}) {
  const pathname = usePathname() || "/";
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [solutionsOpen, setSolutionsOpen] = useState(false);
  const [isWide, setIsWide] = useState(true);
  const hoverPreview = useRef(false);
  const headerRef = useRef<HTMLElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const solutionsWrapRef = useRef<HTMLDivElement>(null);
  const solutionsTriggerRef = useRef<HTMLButtonElement>(null);
  const solutionsPanelRef = useRef<HTMLDivElement>(null);

  const supportsPopover = () =>
    typeof HTMLElement !== "undefined" && Object.hasOwn(HTMLElement.prototype, "popover");

  // Track narrow vs wide layout so Solutions is a top-layer popover on desktop and inline disclosure on mobile.
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 901px)");
    const syncLayout = () => {
      const wide = mq.matches;
      setIsWide(wide);
      const panel = solutionsPanelRef.current;
      if (!panel) return;
      if (wide && supportsPopover()) {
        panel.setAttribute("popover", "auto");
        panel.hidden = false;
      } else {
        if (supportsPopover() && panel.matches(":popover-open")) {
          try {
            (panel as HTMLElement & { hidePopover?: () => void }).hidePopover?.();
          } catch {}
        }
        panel.removeAttribute("popover");
      }
      hoverPreview.current = false;
      setSolutionsOpen(false);
    };
    syncLayout();
    mq.addEventListener("change", syncLayout);
    return () => mq.removeEventListener("change", syncLayout);
  }, []);

  // Sync native popover toggle events + fallback positioning when CSS Anchor Positioning isn't supported
  useEffect(() => {
    const panel = solutionsPanelRef.current;
    if (!panel) return;
    const onToggle = (event: Event) => {
      const toggleEvent = event as ToggleEvent;
      const opening = toggleEvent.newState === "open";
      setSolutionsOpen(opening);
      if (!opening) {
        hoverPreview.current = false;
        return;
      }
      const trigger = solutionsTriggerRef.current;
      const supportsAnchor =
        typeof CSS !== "undefined" &&
        typeof CSS.supports === "function" &&
        CSS.supports("position-area", "block-end");
      if (!supportsAnchor && trigger) {
        const tRect = trigger.getBoundingClientRect();
        const pRect = panel.getBoundingClientRect();
        const top =
          tRect.bottom + 8 + pRect.height > window.innerHeight
            ? Math.max(8, tRect.top - pRect.height - 8)
            : tRect.bottom + 8;
        const left = Math.min(
          Math.max(12, tRect.left + tRect.width / 2 - pRect.width / 2),
          window.innerWidth - pRect.width - 12,
        );
        panel.style.top = `${top}px`;
        panel.style.left = `${left}px`;
      }
    };
    panel.addEventListener("toggle", onToggle);
    return () => panel.removeEventListener("toggle", onToggle);
  }, []);

  const hideSolutions = useCallback(() => {
    hoverPreview.current = false;
    const panel = solutionsPanelRef.current;
    if (panel && isWide && supportsPopover()) {
      try {
        if (panel.matches(":popover-open")) {
          (panel as HTMLElement & { hidePopover?: () => void }).hidePopover?.();
        }
      } catch {}
    }
    setSolutionsOpen(false);
  }, [isWide]);

  const handleSolutionsPointerEnter = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!isWide || event.pointerType === "touch") return;
    if (!window.matchMedia("(hover: hover)").matches) return;
    const panel = solutionsPanelRef.current;
    if (panel && supportsPopover()) {
      if (!panel.matches(":popover-open")) {
        hoverPreview.current = true;
        try {
          (panel as HTMLElement & { showPopover?: (opts?: { source?: HTMLElement }) => void }).showPopover?.({
            source: solutionsTriggerRef.current ?? undefined,
          });
        } catch {
          try {
            (panel as HTMLElement & { showPopover?: () => void }).showPopover?.();
          } catch {}
        }
      }
    } else {
      hoverPreview.current = true;
      setSolutionsOpen(true);
    }
  };

  const handleSolutionsPointerLeave = () => {
    if (!isWide || !hoverPreview.current) return;
    hideSolutions();
  };

  const handleSolutionsTriggerClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (!isWide) {
      setSolutionsOpen((v) => !v);
      return;
    }
    if (supportsPopover()) {
      // If currently open only via hover preview, clicking pins it open instead of closing it (per navbar guide).
      if (hoverPreview.current && solutionsPanelRef.current?.matches(":popover-open")) {
        hoverPreview.current = false;
        event.preventDefault();
        return;
      }
      hoverPreview.current = false;
      return;
    }
    event.preventDefault();
    hoverPreview.current = false;
    setSolutionsOpen((v) => !v);
  };

  const handleSolutionsBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    if (!isWide) return;
    const next = event.relatedTarget as Node | null;
    if (next && !solutionsWrapRef.current?.contains(next) && !solutionsPanelRef.current?.contains(next)) {
      hideSolutions();
    }
  };

  // Mobile nav Escape & outside dismiss (desktop popover handles Escape/light-dismiss natively)
  useEffect(() => {
    if (!mobileNavOpen && (isWide && supportsPopover())) return;
    if (!mobileNavOpen && !solutionsOpen) return;
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !headerRef.current?.contains(event.target)) {
        setMobileNavOpen(false);
        if (!supportsPopover() || !isWide) setSolutionsOpen(false);
      }
    };
    const dismissEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileNavOpen(false);
        if (!supportsPopover() || !isWide) setSolutionsOpen(false);
        menuBtnRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("keydown", dismissEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("keydown", dismissEscape);
    };
  }, [mobileNavOpen, solutionsOpen, isWide]);

  const accountLink = {
    next: hasDraft ? "/" : undefined,
    onSignedIn: hasDraft ? onSignedIn : undefined,
    onOpen: () => {
      setMobileNavOpen(false);
      hideSolutions();
    },
  };

  const isSolutionActive = solutionLinks.some(
    (s) => s.href !== "/agent-plaza" && (pathname === s.href || pathname.startsWith(`${s.href}/`)),
  );

  return (
    <header className="mk-header" ref={headerRef}>
      <Link href="/pricing" className="mk-announcement">
        <span>限时 3 折</span>
        <strong>3折使用国外顶级模型</strong>
        <i>无需梯子，低成本直连 Claude Code、ChatGPT、Gemini</i>
        <ArrowRight size={13} aria-hidden="true" />
      </Link>
      <div className="mk-navline">
        <Brand />
        <nav id="lc-main-nav" data-open={mobileNavOpen} aria-label="主导航">
          <Link
            href="/"
            aria-current={pathname === "/" ? "page" : undefined}
            onClick={() => {
              setMobileNavOpen(false);
              hideSolutions();
            }}
          >
            首页
          </Link>
          <Link
            href="/cases"
            aria-current={pathname === "/cases" || pathname.startsWith("/cases/") ? "page" : undefined}
            onClick={() => {
              setMobileNavOpen(false);
              hideSolutions();
            }}
          >
            应用与案例
          </Link>

          <div
            ref={solutionsWrapRef}
            className={`mk-nav-dropdown${solutionsOpen ? " is-open" : ""}`}
            onPointerEnter={handleSolutionsPointerEnter}
            onPointerLeave={handleSolutionsPointerLeave}
            onBlur={handleSolutionsBlur}
          >
            <button
              ref={solutionsTriggerRef}
              type="button"
              className="mk-nav-drop-trigger"
              aria-expanded={solutionsOpen}
              aria-controls="lc-solutions-popover"
              aria-current={isSolutionActive ? "page" : undefined}
              {...(isWide ? ({ popoverTarget: "lc-solutions-popover" } as Record<string, string>) : {})}
              onClick={handleSolutionsTriggerClick}
            >
              解决方案
              <ChevronDown size={14} aria-hidden="true" className={solutionsOpen ? "is-rotated" : ""} />
            </button>
            <div
              ref={solutionsPanelRef}
              id="lc-solutions-popover"
              className="mk-nav-drop-panel"
              aria-label="解决方案导航"
              hidden={!isWide && !solutionsOpen}
            >
              {solutionLinks.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="mk-nav-drop-item"
                  onClick={() => {
                    setMobileNavOpen(false);
                    hideSolutions();
                  }}
                >
                  <div className="mk-nav-drop-top">
                    <strong>{item.title}</strong>
                    <span>{item.tag}</span>
                  </div>
                  <p>{item.desc}</p>
                </Link>
              ))}
            </div>
          </div>

          {marketingLinks.slice(2).map(([title, href]) => {
            const active = pathname === href || pathname.startsWith(`${href}/`);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                onClick={() => {
                  setMobileNavOpen(false);
                  hideSolutions();
                }}
              >
                {title}
              </Link>
            );
          })}
        </nav>
        <div className="mk-actions">
          <button
            type="button"
            className="mk-icon-button"
            aria-label={dark ? "切换浅色模式" : "切换深色模式"}
            onClick={toggleTheme}
          >
            {dark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
          </button>
          {user ? (
            <Link href="/workspace" className="mk-join">
              {user.membershipTier && <MembershipBadge tier={user.membershipTier} />} 我的工作台 <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          ) : (
            <>
              <AccountLink className="mk-login" mode="login" {...accountLink}>
                登录
              </AccountLink>
              <AccountLink className="mk-join" mode="register" {...accountLink}>
                开始使用 <ArrowUpRight size={14} aria-hidden="true" />
              </AccountLink>
            </>
          )}
          <button
            type="button"
            className="mk-menu"
            onClick={() => setMobileNavOpen(!mobileNavOpen)}
            ref={menuBtnRef}
            aria-expanded={mobileNavOpen}
            aria-controls="lc-main-nav"
            aria-label={mobileNavOpen ? "收起导航" : "打开导航"}
          >
            {mobileNavOpen ? <X size={19} aria-hidden="true" /> : <Menu size={19} aria-hidden="true" />}
          </button>
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="mk-footer">
      <div className="mk-container">
        <div className="mk-footer-main">
          <div>
            <Brand />
            <p>一站式 AI 应用与内容平台 · 开发 · 资讯 · 购物 · 变现（咨询微信：prism-ai999）</p>
          </div>
          <Link className="mk-end-link" href="/#create">
            开始创作 <ArrowUpRight size={22} />
          </Link>
        </div>
        <div className="mk-footer-bottom">
          <small>© 2026 棱创AI</small>
          <nav aria-label="页脚导航">
            {marketingLinks.map(([name, href]) => (
              <Link key={href} href={href}>
                {name}
              </Link>
            ))}
          </nav>
          <a href="#top">
            回到顶部 <ArrowUp size={13} />
          </a>
        </div>
      </div>
    </footer>
  );
}

class CreationError extends Error {}

export function LandingPage({ formId, initialError }: { formId: string; initialError: string }) {
  const { dark, setTheme } = useBrandTheme();
  function toggleTheme() {
    setTheme(dark ? "light" : "dark");
  }
  const draft = useSyncExternalStore(subscribeToDraft, readDraft, emptyDraft);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<{ message: string; invalid?: boolean } | null>(
    initialError ? { message: initialError } : null,
  );
  const catalog = useModelCatalog();
  const savedModel = useSyncExternalStore(subscribeToDraft, readDraftModel, emptyDraft);
  const model = readModelChoice(savedModel) ?? AUTO_MODEL_SELECTION;
  const input = useRef<HTMLTextAreaElement>(null);
  const ime = useRef({ active: false, endedAt: Number.NEGATIVE_INFINITY });
  const touchInput = useRef(false);
  const submitting = useRef(false);
  const sessionRequest = useRef<Promise<Session> | null>(null);

  const ensureSession = useCallback(() => {
    if (sessionRequest.current) return sessionRequest.current;
    const request = fetch(withBasePath("/api/session"), { credentials: "same-origin", cache: "no-store" }).then(
      async (response) => {
        if (!response.ok) throw new CreationError("暂时无法连接工作台，请稍后重试。");
        return (await response.json()) as Session;
      },
    );
    sessionRequest.current = request;
    void request.catch(() => {
      if (sessionRequest.current === request) sessionRequest.current = null;
    });
    return request;
  }, []);

  useEffect(() => {
    document.dispatchEvent(new Event(homeInteractive));
    let active = true;
    const refreshUser = () => {
      const request = ensureSession();
      void request
        .then(({ user: currentUser }) => {
          if (active && sessionRequest.current === request) setUser(currentUser);
        })
        .catch(() => {});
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
    if (ime.current.active || native.isComposing || native.key === "Process" || native.keyCode === 229)
      return;
    // Some IMEs finish composition immediately before reporting the same Enter key.
    if (event.timeStamp - ime.current.endedAt < 32) return;
    const desktopKeyboard =
      !touchInput.current && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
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
      const response = await fetch(withBasePath("/api/projects"), {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, ...model, requestId: requestIdFor(prompt, model) }),
      });
      const data = (await response.json().catch(() => null)) as {
        project?: { id?: string };
        error?: string;
      } | null;
      const projectId = data?.project?.id;
      if (!response.ok || !projectId) {
        throw new CreationError(data?.error || "项目暂时未能创建，请重试。");
      }
      clearSubmittedDraft();
      // Enter the new workspace with its current session and server-rendered state.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(withBasePath(`/w/${encodeURIComponent(encodeShortUuid(projectId))}`));
    } catch (reason) {
      setError({
        message:
          reason instanceof CreationError ? reason.message : "暂时无法连接工作台，你的需求已保留，请重试。",
      });
      submitting.current = false;
      setCreating(false);
    }
  }

  return (
    <div className="mk-landing" data-theme={dark ? "dark" : "light"} id="top">
      <a href="#create" className="lc-skip">
        跳到项目输入框
      </a>
      <SiteHeader user={user} hasDraft={Boolean(draft.trim())} dark={dark} toggleTheme={toggleTheme}
        onSignedIn={member => {
          sessionRequest.current = Promise.resolve({ user: member });
          setUser(member);
          requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
        }} />
      <main>
        <section className="mk-hero" aria-labelledby="lc-hero-title">
          <OrbitBackdrop />
          <div className="mk-hero-content">
            <p className="mk-hero-kicker">
              <span lang="en">PRISM-AI</span>
              <i aria-hidden="true">/</i>
              <span>一站式 AI 应用与内容平台 · 开发 · 资讯 · 购物 · 变现</span>
            </p>
            <h1 id="lc-hero-title">
              用自然语言，<em>一站搞定工作与生活。</em>
            </h1>
            <p className="mk-lead">
              3折免梯使用 Claude Code、ChatGPT、Gemini，系统自动匹配最佳模型；支持多 Agent 协作与分身，深度结合「棱视资讯」与「棱创商城」淘宝京东自动比价，还能自建应用上架变现。
            </p>
            <div className="mk-prompt-area">
              <form
                id="create"
                method="post"
                action="/start"
                className="lc-composer"
                onSubmit={startProject}
                noValidate
                aria-busy={creating}
              >
                <label htmlFor="lc-prompt" className="lc-sr-only">
                  描述你想创建的网页
                </label>
                <span id="lc-keyboard-hint" className="lc-sr-only">
                  桌面键盘按 Enter 开始创作，按 Shift + Enter 换行。
                </span>
                <input type="hidden" name="requestId" value={formId} />
                <textarea
                  name="prompt"
                  id="lc-prompt"
                  ref={input}
                  value={draft}
                  maxLength={8000}
                  rows={2}
                  readOnly={creating}
                  placeholder="想做什么？比如：给小店做个会员预约页，或带 Python 后端的记账本……"
                  aria-invalid={error?.invalid || undefined}
                  aria-describedby={error ? "lc-keyboard-hint lc-create-error" : "lc-keyboard-hint"}
                  onChange={(event) => {
                    saveDraft(event.target.value);
                    if (error) setError(null);
                  }}
                  onPointerDown={(event) => {
                    touchInput.current = event.pointerType === "touch" || event.pointerType === "pen";
                  }}
                  onBlur={() => {
                    touchInput.current = false;
                    ime.current.active = false;
                  }}
                  onCompositionStart={() => {
                    ime.current.active = true;
                  }}
                  onCompositionEnd={(event) => {
                    ime.current.active = false;
                    ime.current.endedAt = event.timeStamp;
                  }}
                  onKeyDown={handleComposerKey}
                />
                <div className="lc-composer-tools">
                  <ModelPicker catalog={catalog} value={model} disabled={creating} native
                    onChange={choice => saveDraftModel(encodeModelChoice(choice))} />
                  <div className="lc-submit-tools">
                    {draft.length > 7200 ? (
                      <span className="lc-count">{draft.length} / 8000</span>
                    ) : (
                      <span className="lc-kbd-hint" aria-hidden="true">Enter 发送</span>
                    )}
                    <button type="submit" className="lc-start" disabled={creating}>
                      <span>{creating ? "正在创建" : "开始创作"}</span>
                      {creating ? (
                        <LoaderCircle className="lc-spin" aria-hidden="true" size={16} />
                      ) : (
                        <ArrowUp aria-hidden="true" size={16} />
                      )}
                    </button>
                  </div>
                </div>
              </form>
              {error && (
                <p className="lc-error" id="lc-create-error" role="alert">
                  {error.message}
                </p>
              )}
              <div className="mk-quick-prompts" role="group" aria-label="快速灵感示例">
                {quickPrompts.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    className="mk-quick-chip"
                    disabled={creating}
                    onClick={() => chooseExample(item.prompt, false)}
                  >
                    <span>{item.label}</span>
                    <ArrowUpRight size={13} aria-hidden="true" />
                  </button>
                ))}
              </div>
              <div className="mk-hero-links">
                <a href="#reasons">
                  选择棱创AI的 5 大理由 <ArrowDown size={13} aria-hidden="true" />
                </a>
                <i aria-hidden="true" />
                <a href="#cases">
                  逛应用商城 <ArrowDown size={13} aria-hidden="true" />
                </a>
                <i aria-hidden="true" />
                <Link href="/workspace" prefetch={false}>
                  直接进入工作台 <ArrowUpRight size={13} aria-hidden="true" />
                </Link>
              </div>
            </div>
          </div>
          <div className="mk-hero-baseline">
            <span>
              Auto 智能选模型 · 3折免梯顶级模型 · 棱视资讯 & 棱创商城 · 自建应用商城变现
            </span>
            <a href="#reasons">
              查看 5 大理由 <ArrowDown size={13} aria-hidden="true" />
            </a>
          </div>
        </section>
        <FiveReasonsSection onChoose={(prompt) => chooseExample(prompt, true)} />
        <HowItWorks />
        <ShowcaseGallery onChoose={(prompt) => chooseExample(prompt, true)} disabled={creating} />
        <WorkbenchTour />
        <MarketingDetails onChoose={(prompt) => chooseExample(prompt, true)} />
      </main>
      <SiteFooter />
      <ReadingRail />
      <ChapterAccents />
    </div>
  );
}
