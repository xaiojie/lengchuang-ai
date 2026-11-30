"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { MembershipBadge, type MembershipTier } from "@/components/MembershipBadge";
import { AccountLink } from "./AccountDialog";
import { validDestination } from "@/lib/destination";
import { BrandMark } from "@/components/BrandMark";
import { errorText } from "@/lib/browser-api";
import { workspaceLink } from "./thread-state";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  CircleUserRound,
  ExternalLink,
  Folder,
  FolderOpen,
  Folders,
  Globe,
  Grid2X2,
  Coins,
  LogOut,
  Menu,
  MessageCircle,
  Monitor,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Sun,
  Trash2,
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
  activeView,
  activeThreadId,
  threadsByProject,
  loadingThreads,
  onExpandProject,
  onCreateThread,
  onRenameProject,
  onRequestDeleteProject,
  user,
  name,
  appearance,
  onAppearance,
  onLogout,
  collapsed,
  onCollapse,
  onOpenPricing, onRecharge, membershipTier,
  divider,
  open,
  onOpen,
}: {
  projects: ProjectSummary[];
  id?: string;
  activeView?: "new" | "projects" | "profile" | "cases";
  activeThreadId?: string;
  threadsByProject: Record<string, ThreadSummary[]>;
  loadingThreads: Record<string, boolean>;
  onExpandProject: (projectId: string) => void;
  onCreateThread: (projectId: string) => void;
  onRenameProject: (projectId: string, title: string) => Promise<void>;
  onRequestDeleteProject: (project: ProjectSummary) => void;
  user: { email: string } | null;
  name: string;
  appearance: Appearance;
  onAppearance: (v: Appearance) => void;
  onLogout: () => void;
  collapsed: boolean;
  onCollapse: () => void;
  onOpenPricing: () => void;
  onRecharge: () => void;
  membershipTier: MembershipTier | null;
  divider: ReactNode;
  open: boolean;
  onOpen: (v: boolean) => void;
}) {
  const [accountReturn, setAccountReturn] = useState<string | null>(null);
  const [manuallyOpened, setManuallyOpened] = useState<Record<string, boolean>>({});
  const [collapsedForActive, setCollapsedForActive] = useState<Record<string, string>>({});
  const [contextMenu, setContextMenu] = useState<{ projectId: string; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<{ projectId: string; value: string; saving: boolean; error: string } | null>(null);
  const foot = useRef<HTMLDivElement>(null);
  const accountButton = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const renameSubmitting = useRef(false);

  const menuProject = contextMenu ? projects.find((project) => project.id === contextMenu.projectId) ?? null : null;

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

  useEffect(() => {
    if (!contextMenu) return;
    function onPointerDown(e: PointerEvent) {
      if (e.target instanceof Node && !menuRef.current?.contains(e.target)) setContextMenu(null);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setContextMenu(null);
    }
    function onDismiss() {
      setContextMenu(null);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onDismiss);
    window.addEventListener("scroll", onDismiss, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onDismiss);
      window.removeEventListener("scroll", onDismiss, true);
    };
  }, [contextMenu]);

  const renamingProjectId = renaming?.projectId ?? null;
  useEffect(() => {
    if (!renamingProjectId) return;
    renameInputRef.current?.focus();
    renameInputRef.current?.select();
  }, [renamingProjectId]);

  function openMenuAt(projectId: string, clientX: number, clientY: number) {
    const menuWidth = 180;
    const menuHeight = 176;
    const x = Math.max(8, Math.min(clientX, window.innerWidth - menuWidth - 8));
    const y = Math.max(8, Math.min(clientY, window.innerHeight - menuHeight - 8));
    setAccountReturn(null);
    setContextMenu({ projectId, x, y });
  }

  function handleRowContextMenu(e: ReactMouseEvent, projectId: string) {
    if (renaming?.projectId === projectId) return;
    e.preventDefault();
    e.stopPropagation();
    openMenuAt(projectId, e.clientX, e.clientY);
  }

  function handleMoreClick(e: ReactMouseEvent<HTMLButtonElement>, projectId: string) {
    e.preventDefault();
    e.stopPropagation();
    if (contextMenu?.projectId === projectId) {
      setContextMenu(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    openMenuAt(projectId, rect.left, rect.bottom + 4);
  }

  function startInlineRename(project: ProjectSummary) {
    setContextMenu(null);
    setRenaming({ projectId: project.id, value: project.title, saving: false, error: "" });
  }

  function cancelInlineRename() {
    if (renameSubmitting.current) return;
    setRenaming(null);
  }

  async function commitInlineRename(requireNonEmpty: boolean) {
    if (!renaming || renameSubmitting.current) return;
    const current = projects.find((project) => project.id === renaming.projectId);
    if (!current) {
      setRenaming(null);
      return;
    }
    const normalized = renaming.value.trim().replace(/\s+/g, " ");
    if (!normalized) {
      if (requireNonEmpty) {
        setRenaming((prev) => (prev ? { ...prev, error: "请输入项目名称。" } : null));
        renameInputRef.current?.focus();
      } else {
        setRenaming(null);
      }
      return;
    }
    if (normalized === current.title) {
      setRenaming(null);
      return;
    }
    renameSubmitting.current = true;
    setRenaming((prev) => (prev ? { ...prev, saving: true, error: "" } : null));
    try {
      await onRenameProject(current.id, normalized);
      setRenaming(null);
    } catch (ex) {
      setRenaming((prev) => (prev ? { ...prev, saving: false, error: errorText(ex) } : null));
      renameInputRef.current?.focus();
    } finally {
      renameSubmitting.current = false;
    }
  }

  function submitInlineRename(e: FormEvent) {
    e.preventDefault();
    void commitInlineRename(true);
  }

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
          <Link href="/workspace?view=cases" prefetch={false} title="案例库" aria-current={activeView === "cases" ? "page" : undefined} onClick={() => onOpen(false)}>
            <Grid2X2 /> <span>案例库</span>
          </Link>
          <Link href="/workspace" prefetch={false} title="新建应用" aria-current={activeView === "new" ? "page" : undefined} onClick={() => onOpen(false)}>
            <Plus /> <span>新建应用</span>
          </Link>
          <Link href="/workspace?view=projects" prefetch={false} title="项目列表" aria-current={activeView === "projects" ? "page" : undefined} onClick={() => onOpen(false)}>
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
                const isRenaming = renaming?.projectId === project.id;
                const isMenuTarget = menuProject?.id === project.id;
                return (
                  <div
                    key={project.id}
                    role="listitem"
                    className={
                      "ws-folder" +
                      (isExpanded ? " is-expanded" : "") +
                      (isActiveProject ? " is-active" : "") +
                      (isMenuTarget ? " is-menu-open" : "")
                    }
                  >
                    <div
                      className="ws-folder-row"
                      onContextMenu={(e) => handleRowContextMenu(e, project.id)}
                    >
                      <button
                        type="button"
                        className="ws-folder-toggle"
                        aria-expanded={isExpanded}
                        aria-label={isExpanded ? `收起 ${project.title} 的对话` : `展开 ${project.title} 的对话`}
                        onClick={() => toggleFolder(project.id)}
                      >
                        {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      </button>
                      {isRenaming ? (
                        <form className="ws-folder-rename-form" onSubmit={submitInlineRename}>
                          <input
                            ref={renameInputRef}
                            className="ws-folder-rename"
                            aria-label="重命名项目"
                            value={renaming.value}
                            maxLength={96}
                            disabled={renaming.saving}
                            onChange={(e) =>
                              setRenaming((prev) => (prev ? { ...prev, value: e.target.value, error: "" } : null))
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                e.preventDefault();
                                cancelInlineRename();
                              }
                            }}
                            onBlur={() => {
                              if (!renameSubmitting.current) void commitInlineRename(false);
                            }}
                          />
                        </form>
                      ) : (
                        <>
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
                            className="ws-folder-more"
                            title="更多操作（右键亦可）"
                            aria-label={`管理项目 ${project.title}`}
                            aria-haspopup="menu"
                            aria-expanded={isMenuTarget}
                            onClick={(e) => handleMoreClick(e, project.id)}
                          >
                            <MoreHorizontal size={13} />
                          </button>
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
                        </>
                      )}
                    </div>
                    {isRenaming && renaming.error && (
                      <p className="ws-folder-rename-error" role="alert">
                        {renaming.error}
                      </p>
                    )}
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
          <button className="ws-price-link" title="积分充值" aria-label="积分充值" aria-haspopup="dialog" onClick={onRecharge}>
            <span className="ws-tile"><Coins size={17} /></span><span>积分充值</span><ChevronRight size={14} />
          </button>
          {accountReturn && (
            <div className="ws-account-menu">
              <strong>{label}</strong>
              <small>{user?.email || "本机访客"}</small>
              <Link href="/workspace?view=profile" prefetch={false} onClick={() => { setAccountReturn(null); onOpen(false); }}>
                <CircleUserRound />
                个人中心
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
              <small>{user && membershipTier ? <MembershipBadge tier={membershipTier} /> : user ? "已登录" : "访客体验"}</small>
            </span>
            <ChevronsUpDown size={14} />
          </button>
        </div>
        {divider}
      </aside>
      {menuProject && contextMenu && (
        <div
          ref={menuRef}
          className="ws-context-menu"
          role="menu"
          aria-label="项目操作"
          style={{ left: contextMenu.x, top: contextMenu.y }}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const targetId = menuProject.id;
              setContextMenu(null);
              openFolder(targetId);
              onCreateThread(targetId);
            }}
          >
            <Plus size={14} />
            <span>新建对话</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => startInlineRename(menuProject)}
          >
            <Pencil size={14} />
            <span>重命名</span>
          </button>
          <a
            role="menuitem"
            href={"/workspace/" + encodeURIComponent(menuProject.id)}
            target="_blank"
            rel="noreferrer"
            onClick={() => setContextMenu(null)}
          >
            <ExternalLink size={14} />
            <span>新标签页打开</span>
          </a>
          <div className="ws-context-divider" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="is-danger"
            onClick={() => {
              const target = menuProject;
              setContextMenu(null);
              onRequestDeleteProject(target);
            }}
          >
            <Trash2 size={14} />
            <span>删除项目</span>
          </button>
        </div>
      )}
    </>
  );
}
