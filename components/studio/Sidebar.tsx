"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccountLink } from "./AccountDialog";
import { validDestination } from "@/lib/destination";
import { BrandMark } from "@/components/BrandMark";
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  ChevronsUpDown,
  CircleUserRound,
  Folder,
  Folders,
  Globe,
  Grid2X2,
  KeyRound,
  LogOut,
  Menu,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Sun,
  Wallet,
} from "lucide-react";
export type ProjectSummary = { id: string; title: string; updatedAt: string };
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
          <a href="/workspace" title="新建应用">
            <Plus /> <span>新建应用</span>
          </a>
          <a href="/workspace?view=projects" title="项目列表">
            <Folders /> <span>项目列表</span>
          </a>
        </nav>
        <div className="ws-recent">
          <small>最近项目</small>
          {projects.length === 0 ? (
            <p>创建的网页会出现在这里。</p>
          ) : (
            projects.map((project) => (
              <a
                key={project.id}
                href={"/workspace/" + project.id}
                title={project.title}
                aria-current={project.id === id ? "page" : undefined}
              >
                <Folder size={15} />
                <span>{project.title}</span>
                <ChevronRight size={13} />
              </a>
            ))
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
              <a href="/workspace?view=profile">
                <CircleUserRound />
                个人中心
              </a>
              <a href="/workspace?view=profile#keys">
                <KeyRound />
                模型密钥
              </a>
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
