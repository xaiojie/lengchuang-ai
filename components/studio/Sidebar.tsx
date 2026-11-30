"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccountLink } from "./AccountDialog";
import { validDestination } from "@/lib/destination";
import { BrandMark } from "@/components/BrandMark";
import { workspaceLink } from "./thread-state";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  CircleUserRound,
  Folder,
  FolderOpen,
  Folders,
  Globe,
  Grid2X2,
  KeyRound,
  LogOut,
  Menu,
  MessageCircle,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Sun,
  Wallet,
} from "lucide-react";

export type ThreadSummary = { id: string; projectId: string; title: string; updatedAt: string };
export type ProjectSummary = { id: string; title: string; updatedAt: string; threads?: ThreadSummary[] };
export type Appearance = { theme: "light" | "system" | "dark"; color: "indigo" | "blue" | "green" | "violet" };
const colors = [
  ["indigo", "品牌靛蓝"],
  ["blue", "钴蓝"],
  ["green", "薄荷青"],
  ["violet", "鸢尾紫"],
] as const;

export function Sidebar({
  projects,
  id,
  activeThreadId,
  threadsByProject,
  loadingThreads,
  onExpandProject,
  onCreateThread,
  user,
  name,
  appearance,
  onAppearance,
  onLogout,
  collapsed,
  onCollapse,
  onOpenPricing,
  divider,
  open,
  onOpen,
}: {
  projects: ProjectSummary[];
  id?: string;
  activeThreadId?: string;
  threadsByProject: Record<string, ThreadSummary[]>;
  loadingThreads: Record<string, boolean>;
  onExpandProject: (projectId: string) => void;
  onCreateThread: (projectId: string) => void;
  user: { email: string } | null;
  name: string;
  appearance: Appearance;
  onAppearance: (v: Appearance) => void;
  onLogout: () => void;
  collapsed: boolean;
  onCollapse: () => void;
  onOpenPricing: () => void;
  divider: ReactNode;
  open: boolean;
  onOpen: (v: boolean) => void;
}) {
  const [accountReturn, setAccountReturn] = useState<string | null>(null);
  const [manuallyOpened, setManuallyOpened] = useState<Record<string, boolean>>({});
  const [collapsedForActive, setCollapsedForActive] = useState<Record<string, string>>({});
  const foot = useRef<HTMLDivElement>(null);
  const accountButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!accountReturn) return;
    function click(e: PointerEvent) {
      if (e.target instanceof Node && !foot.current?.contains(e.target)) setAccountReturn(null);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") setAccountReturn(null);
    }
    document.addEventListener("pointerdown", click);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", click);
      document.removeEventListener("keydown", escape);
    };
  }, [accountReturn]);

  function isFolderExpanded(projectId: string) {
    if (projectId === id) return collapsedForActive[projectId] !== id;
    return Boolean(manuallyOpened[projectId]);
  }

  function toggleFolder(projectId: string) {
    const currentlyExpanded = isFolderExpanded(projectId);
    const nextOpen = !currentlyExpanded;
    if (nextOpen) onExpandProject(projectId);
    if (projectId === id) {
      setCollapsedForActive((prev) => {
        const next = { ...prev };
        if (nextOpen) delete next[projectId];
        else next[projectId] = id;
        return next;
      });
    }
    setManuallyOpened((prev) => ({ ...prev, [projectId]: nextOpen }));
  }

  function openFolder(projectId: string) {
    setCollapsedForActive((prev) => {
      if (!(projectId in prev)) return prev;
      const next = { ...prev };
      delete next[projectId];
      return next;
    });
    setManuallyOpened((prev) => (prev[projectId] ? prev : { ...prev, [projectId]: true }));
    onExpandProject(projectId);
    onOpen(false);
  }

  const label = name || user?.email.split("@")[0] || "访客";
  return (
    <>
      <button
        type="button"
        aria-label="打开工作台导航"
        className="ws-mobile-open"
        onClick={() => onOpen(true)}
      >
        <Menu size={19} />
      </button>
      {open && <button className="ws-scrim" aria-label="关闭工作台导航" onClick={() => onOpen(false)} />}
      <aside id="ws-navigation" className={"ws-sidebar" + (open ? " is-open" : "")} aria-label="工作台导航">
        <div className="ws-sidebar-head">
          <a href="/" className="ws-brand" aria-label="棱创AI 首页">
            <BrandMark className="ws-brand-icon" />
            <span>
              棱创AI<small>你的 Web 应用创作工作台</small>
            </span>
          </a>
          <button
            className="ws-collapse"
            aria-label={open || !collapsed ? "收起侧栏" : "展开侧栏"}
            aria-expanded={open || !collapsed}
            onClick={() => {
              if (open) onOpen(false);
              else onCollapse();
            }}
          >
            {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
          </button>
        </div>
        <nav className="ws-nav">
          <a href="/#cases" title="案例库">
            <Grid2X2 /> <span>案例库</span>
          </a>
          <Link href="/workspace" prefetch={false} title="新建应用" onClick={() => onOpen(false)}>
            <Plus /> <span>新建应用</span>
          </Link>
          <Link href="/workspace?view=projects" prefetch={false} title="项目列表" onClick={() => onOpen(false)}>
            <Folders /> <span>项目列表</span>
          </Link>
        </nav>
        <div className="ws-recent">
          <small>最近项目</small>
          {projects.length === 0 ? (
            <p>创建的网页会出现在这里。</p>
          ) : (
            <div className="ws-folder-list" role="list" aria-label="项目与对话">
              {projects.map((project) => {
                const isActiveProject = project.id === id;
                const isExpanded = isFolderExpanded(project.id);
                const rawThreads = threadsByProject[project.id] ?? project.threads;
                const folderThreads = rawThreads?.length
                  ? rawThreads
                  : [{ id: project.id, projectId: project.id, title: "默认对话", updatedAt: project.updatedAt }];
                const currentThreadId = isActiveProject ? (activeThreadId || project.id) : undefined;
                return (
                  <div
                    key={project.id}
                    role="listitem"
                    className={"ws-folder" + (isExpanded ? " is-expanded" : "") + (isActiveProject ? " is-active" : "")}
                  >
                    <div className="ws-folder-row">
                      <button
                        type="button"
                        className="ws-folder-toggle"
                        aria-expanded={isExpanded}
                        aria-label={isExpanded ? `收起 ${project.title} 的对话` : `展开 ${project.title} 的对话`}
                        onClick={() => toggleFolder(project.id)}
                      >
                        {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      </button>
                      <Link
                        className="ws-folder-link"
                        href={"/workspace/" + encodeURIComponent(project.id)}
                        prefetch={false}
                        title={project.title}
                        aria-current={isActiveProject && !isExpanded ? "page" : undefined}
                        onClick={() => openFolder(project.id)}
                      >
                        {isExpanded ? <FolderOpen size={15} /> : <Folder size={15} />}
                        <span>{project.title}</span>
                      </Link>
                      <button
                        type="button"
                        className="ws-folder-add"
                        title="新建对话"
                        aria-label={`在 ${project.title} 新建对话`}
                        onClick={() => {
                          openFolder(project.id);
                          onCreateThread(project.id);
                        }}
                      >
                        <Plus size={13} />
                      </button>
                    </div>
                    {isExpanded && (
                      <div className="ws-folder-threads" role="group" aria-label={`${project.title} 的对话`}>
                        {loadingThreads[project.id] && !rawThreads?.length ? (
                          <span className="ws-thread-loading">正在读取对话…</span>
                        ) : (
                          folderThreads.map((thread) => {
                            const isCurrentThread = isActiveProject && thread.id === currentThreadId;
                            return (
                              <Link
                                key={thread.id}
                                className="ws-thread-item"
                                href={workspaceLink(project.id, thread.id)}
                                prefetch={false}
                                title={thread.title}
                                aria-current={isCurrentThread ? "page" : undefined}
                                onClick={() => onOpen(false)}
                              >
                                <MessageCircle size={13} />
                                <span>{thread.title}</span>
                              </Link>
                            );
                          })
                        )}
                        <button
                          type="button"
                          className="ws-thread-new"
                          onClick={() => {
                            onOpen(false);
                            onCreateThread(project.id);
                          }}
                        >
                          <Plus size={13} />
                          <span>新建对话</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <div className="ws-side-foot" ref={foot}>
          <button className="ws-price-link" title="价格方案" aria-label="价格方案" aria-haspopup="dialog"
            onClick={event => { event.currentTarget.focus({preventScroll: true}); setAccountReturn(null); onOpenPricing(); }}>
            <span className="ws-tile">
              <Wallet size={17} />
            </span>
            <span>
              价格方案<small>查看购买方案</small>
            </span>
            <ChevronRight size={14} />
          </button>
          {accountReturn && (
            <div className="ws-account-menu">
              <strong>{label}</strong>
              <small>{user?.email || "本机访客"}</small>
              <Link href="/workspace?view=profile" prefetch={false} onClick={() => { setAccountReturn(null); onOpen(false); }}>
                <CircleUserRound />
                个人中心
              </Link>
              <Link href="/workspace?view=profile#keys" prefetch={false} onClick={() => { setAccountReturn(null); onOpen(false); }}>
                <KeyRound />
                模型密钥
              </Link>
              <button className="ws-account-item" aria-haspopup="dialog" onClick={() => {
                accountButton.current?.focus({preventScroll: true});
                setAccountReturn(null);
                onOpenPricing();
              }}>
                <Wallet />
                价格方案
              </button>
              <a href="/">
                <Globe />
                官网首页
              </a>
              <div className="ws-preference">
                <span>主题</span>
                <div>
                  {(
                    [
                      ["light", "浅色", Sun],
                      ["system", "跟随系统", Monitor],
                      ["dark", "深色", Moon],
                    ] as const
                  ).map(([theme, label, Icon]) => (
                    <button
                      key={theme}
                      title={label}
                      aria-label={label}
                      aria-pressed={appearance.theme === theme}
                      onClick={() => onAppearance({ ...appearance, theme })}
                    >
                      <Icon size={15} />
                    </button>
                  ))}
                </div>
              </div>
              <div className="ws-preference">
                <span>配色</span>
                <div>
                  {colors.map(([color, title]) => (
                    <button
                      title={title}
                      key={color}
                      className={"ws-color " + color}
                      aria-label={title}
                      aria-pressed={appearance.color === color}
                      onClick={() => onAppearance({ ...appearance, color })}
                    >
                      {appearance.color === color && <Check size={13} />}
                    </button>
                  ))}
                </div>
              </div>
              {user ? (
                <button className="ws-logout" onClick={onLogout}>
                  <LogOut />
                  退出登录
                </button>
              ) : (
                <AccountLink mode="login" next={accountReturn} onOpen={() => {
                  setAccountReturn(null);
                  return accountButton.current;
                }}>
                  <ArrowUpRight />
                  登录账号
                </AccountLink>
              )}
            </div>
          )}
          <button
            ref={accountButton}
            className="ws-account-trigger"
            aria-expanded={Boolean(accountReturn)}
            aria-label="账户菜单"
            onClick={() => setAccountReturn(accountReturn ? null :
              validDestination(window.location.pathname + window.location.search + window.location.hash) || "/workspace")}
          >
            <span className="ws-avatar">{label.slice(0, 1).toUpperCase()}</span>
            <span>
              {label}
              <small>{user ? "已登录" : "访客体验"}</small>
            </span>
            <ChevronsUpDown size={14} />
          </button>
        </div>
        {divider}
      </aside>
    </>
  );
}
