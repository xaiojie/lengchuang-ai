"use client";

import { MembershipBadge, type MembershipTier } from "@/components/MembershipBadge";
import Link from "next/link";
import {
  ArrowRight, CalendarDays, ChartNoAxesColumn, Check, ChevronDown, CircleAlert,
  CircleUserRound, HardDrive, KeyRound, LockKeyhole, Pencil, Trash2, Wallet,
} from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { api, errorText } from "@/lib/browser-api";
import { keySettingsLink } from "@/lib/destination";
import { defaultSelection, launchGroups, isLaunchProvider, type Provider } from "@/lib/models";
import { ProfilePreferences } from "./ProfilePreferences";
import { AccountLink } from "./AccountDialog";
import { UsageRecords } from "./UsageRecords";
import "./profile.css";

type Account = {
  id: string;
  email: string;
  displayName: string | null;
  createdAt: string;
  keyProviders: Provider[];
  membershipTier: MembershipTier;
};
type Counts = { projects: number | string; published: number | string; bytes: number | string };
type Profile = { account: Account | null; counts?: Counts };
type AccountChange = { displayName: string } | { provider: Provider; key: string } | { remove: Provider };
type Message = { area: "identity" | "keys"; kind: "success" | "error"; text: string };

const countFormat = new Intl.NumberFormat("zh-CN");
const sizeFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
const dateFormat = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric" });

function readableSize(value: Counts["bytes"] | undefined) {
  if (value == null || !Number.isFinite(Number(value))) return { amount: "—", unit: "" };
  let size = Number(value);
  const units = ["B", "KB", "MB", "GB", "TB"];
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index++;
  }
  return { amount: sizeFormat.format(size), unit: units[index] };
}

function subscribeToHash(change: () => void) {
  window.addEventListener("hashchange", change);
  return () => window.removeEventListener("hashchange", change);
}

function Feedback({ message }: { message: Message }) {
  const Icon = message.kind === "error" ? CircleAlert : Check;
  return (
    <p className="profile-feedback" data-kind={message.kind} role={message.kind === "error" ? "alert" : "status"}>
      <Icon size={15} aria-hidden="true" />{message.text}
    </p>
  );
}

function ProjectStats({ counts }: { counts?: Counts }) {
  const storage = readableSize(counts?.bytes);
  return (
    <section className="profile-stats" aria-labelledby="profile-stat-heading">
      <header>
        <h2 id="profile-stat-heading"><HardDrive size={17} aria-hidden="true" />项目与存储</h2>
        <Link className="profile-text-action" href="/workspace?view=projects" prefetch={false}>项目列表<ArrowRight size={14} aria-hidden="true" /></Link>
      </header>
      <dl>
        <div><dt>项目总数</dt><dd>{counts?.projects == null ? "—" : countFormat.format(Number(counts.projects))}</dd></div>
        <div><dt>已发布</dt><dd>{counts?.published == null ? "—" : countFormat.format(Number(counts.published))}</dd></div>
        <div><dt>源码与历史版本</dt><dd>{storage.amount}<small>{storage.unit}</small></dd></div>
      </dl>
    </section>
  );
}

type ProfilePageProps = {
  onName: (name: string) => void;
  onOpenPricing: () => void;
  projects: { id: string; title: string }[];
  initialProvider?: Provider;
};

export function ProfilePage({ onName, onOpenPricing, projects, initialProvider }: ProfilePageProps) {
  const [info, setInfo] = useState<Profile | null>(null);
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [provider, setProvider] = useState<Provider>(isLaunchProvider(initialProvider) ? initialProvider : defaultSelection.provider);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState<"identity" | "verify" | "remove" | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const hash = useSyncExternalStore(subscribeToHash, () => window.location.hash, () => "");
  const account = info?.account;
  const displayName = account?.displayName || account?.email.split("@")[0] || "";
  const registrationTime = Date.parse(account?.createdAt ?? "");
  const providers: Provider[] = (account?.keyProviders ?? []).filter(isLaunchProvider);
  const group = launchGroups.find(item => item.provider === provider)!;
  const hasKey = providers.includes(provider);
  const accountReturn = hash === "#usage" ? "/workspace?view=profile#usage"
    : initialProvider || hash === "#keys" ? keySettingsLink(initialProvider) : "/workspace?view=profile";
  const accountState = !info ? "loading" : account ? "member" : "guest";

  useEffect(() => {
    const abort = new AbortController();
    api<Profile>("/api/account/model", undefined, abort.signal)
      .then(data => { if (!abort.signal.aborted) setInfo(data); })
      .catch(err => { if (!abort.signal.aborted) setLoadError(errorText(err)); });
    return () => abort.abort();
  }, [loadAttempt]);

  useEffect(() => {
    if (accountState === "loading" || (hash !== "#keys" && hash !== "#usage")) return;
    const target = accountState === "member" ? hash.slice(1) : "profile-access";
    const frame = requestAnimationFrame(() => document.getElementById(target)?.scrollIntoView({ block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, [accountState, hash]);

  async function save(change: AccountChange) {
    if (busy || !account) return;
    const action = "displayName" in change ? "identity" : "remove" in change ? "remove" : "verify";
    const area = action === "identity" ? "identity" : "keys";
    setBusy(action);
    setMessage(null);
    try {
      await api("/api/account/model", change);
      if ("displayName" in change) {
        setInfo(previous => previous?.account ? { ...previous, account: { ...previous.account, displayName: change.displayName } } : previous);
        onName(change.displayName);
        setEditing(false);
        setMessage({ area, kind: "success", text: "昵称已更新。" });
      } else {
        const removing = "remove" in change;
        const changedProvider = removing ? change.remove : change.provider;
        setInfo(previous => {
          if (!previous?.account) return previous;
          const updated = (previous.account.keyProviders ?? []).filter(item => item !== changedProvider);
          if (!removing) updated.push(changedProvider);
          return { ...previous, account: { ...previous.account, keyProviders: updated } };
        });
        setKey("");
        setMessage({ area, kind: "success", text: group.name + (removing ? " 个人密钥已移除。" : " 个人密钥已保存。") });
      }
      // A confirmed change stays visible if refreshing the remaining account settings fails.
      const refreshed = await api<Profile>("/api/account/model").catch(() => null);
      if (refreshed) setInfo(refreshed);
    } catch (err) {
      setMessage({ area, kind: "error", text: errorText(err) });
    } finally {
      setBusy(null);
    }
  }

  function selectProvider(next: Provider) {
    if (provider === next) return;
    setProvider(next);
    setKey("");
    if (message?.area === "keys") setMessage(null);
  }

  return (
    <section className="account-center" aria-labelledby="profile-heading">
      <header className="profile-titlebar">
        <h1 id="profile-heading">个人中心</h1>
        <div className="profile-title-actions">
          {account && <a className="profile-jump" href="#usage"><ChartNoAxesColumn size={15} aria-hidden="true" />查看用量</a>}
          <button type="button" className="profile-plan" onClick={event => {
            event.currentTarget.focus({ preventScroll: true });
            onOpenPricing();
          }}><Wallet size={15} aria-hidden="true" />查看方案</button>
        </div>
      </header>

      {!info ? (
        <div className="profile-panel profile-load">
          {loadError ? <>
            <p role="alert"><CircleAlert size={18} aria-hidden="true" />{loadError}</p>
            <button className="ws-outlined" type="button" onClick={() => { setLoadError(""); setLoadAttempt(value => value + 1); }}>重新加载</button>
          </> : <p role="status">正在读取账号资料…</p>}
        </div>
      ) : !account ? (
        <div className="profile-panel profile-guest" id="profile-access">
          <span className="profile-guest-mark"><CircleUserRound size={32} aria-hidden="true" /></span>
          <div><h2>登录你的工作台</h2><p>登录后可跨设备打开项目、管理个人模型密钥和查看调用记录。</p></div>
          <div className="profile-guest-actions">
            <AccountLink className="ws-primary" mode="login" next={accountReturn}>登录账号<ArrowRight size={15} aria-hidden="true" /></AccountLink>
            <AccountLink className="ws-outlined" mode="register" next={accountReturn}>注册账号</AccountLink>
          </div>
        </div>
      ) : (
        <>
          <div className="profile-overview">
            <section className="profile-identity" aria-label="账号资料">
              <div className="profile-person">
                <span className="profile-avatar" aria-hidden="true">{Array.from(displayName)[0]?.toUpperCase()}</span>
                <div className="profile-person-text">
                  <h2>{displayName} <MembershipBadge tier={account.membershipTier} /></h2>
                  <p>{account.email}</p>
                </div>
              </div>
              <div className="profile-identity-meta">
                {Number.isFinite(registrationTime) && <span><CalendarDays size={14} aria-hidden="true" /><time dateTime={account.createdAt}>注册于 {dateFormat.format(registrationTime)}</time></span>}
                <button type="button" className="profile-text-action" aria-expanded={editing} disabled={Boolean(busy)}
                  onClick={() => { setName(displayName); setEditing(!editing); if (message?.area === "identity") setMessage(null); }}>
                  <Pencil size={13} aria-hidden="true" />编辑资料
                </button>
              </div>
              {editing && (
                <form className="profile-edit" onSubmit={event => { event.preventDefault(); void save({ displayName: name.trim() }); }}>
                  <label htmlFor="profile-name">昵称</label>
                  <div>
                    <input id="profile-name" required maxLength={40} disabled={Boolean(busy)} value={name} onChange={event => setName(event.target.value)} autoComplete="nickname" />
                    <button className="ws-primary" disabled={!name.trim() || Boolean(busy)}>{busy === "identity" ? "保存中…" : "保存"}</button>
                    <button className="profile-text-action" type="button" disabled={Boolean(busy)} onClick={() => setEditing(false)}>取消</button>
                  </div>
                </form>
              )}
              {message?.area === "identity" && <Feedback message={message} />}
            </section>
            <ProjectStats counts={info.counts} />
          </div>

          <div className="profile-settings">
            <details className="profile-panel profile-keys" id="keys" open={hash === "#keys" || Boolean(initialProvider)}>
              <summary>高级设置 · 模型服务</summary>
              <header className="profile-section-head">
                <h2 id="profile-keys-heading"><span className="profile-icon"><KeyRound size={18} aria-hidden="true" /></span>模型密钥</h2>
                <span className="profile-key-count">已配置 <b>{providers.length}</b> / {launchGroups.length}</span>
              </header>
              <p className="profile-description">默认使用棱创AI平台模型。保存个人密钥后，此供应商改由你的账户结算；移除后恢复平台模型。</p>
              <div className="profile-providers" role="group" aria-label="密钥供应商">
                {launchGroups.map(item => {
                  const configured = providers.includes(item.provider);
                  return (
                    <button type="button" key={item.provider} aria-pressed={provider === item.provider} disabled={Boolean(busy)}
                      onClick={() => selectProvider(item.provider)}>
                      <strong>{item.name}</strong>
                      <small data-configured={configured}><i aria-hidden="true" />{configured ? "已配置" : "未设置"}</small>
                    </button>
                  );
                })}
              </div>
              <form className="profile-key-form" onSubmit={event => { event.preventDefault(); void save({ provider, key: key.trim() }); }}>
                <div className="profile-key-label">
                  <label htmlFor="profile-key">{group.name} API Key</label>
                  {hasKey && <button className="profile-text-action profile-remove" type="button" disabled={Boolean(busy)} onClick={() => void save({ remove: provider })}>
                    <Trash2 size={13} aria-hidden="true" />{busy === "remove" ? "正在移除…" : "移除个人密钥"}
                  </button>}
                </div>
                <div className="profile-key-entry">
                  <div className="profile-secret">
                    <LockKeyhole size={15} aria-hidden="true" />
                    <input id="profile-key" type="password" required autoComplete="off" spellCheck={false} disabled={Boolean(busy)}
                      value={key} placeholder={hasKey ? "输入新的密钥以替换" : "输入此供应商的 API Key"} onChange={event => setKey(event.target.value)} />
                  </div>
                  <button className="ws-primary" disabled={!key.trim() || Boolean(busy)}>{busy === "verify" ? "验证中…" : "验证并保存"}</button>
                </div>
              </form>
              {message?.area === "keys" && <Feedback message={message} />}
            </details>
            <ProfilePreferences />
          </div>

          <UsageRecords projectId={filter || undefined} controls={
            <label className="profile-project-filter">
              <select aria-label="按项目查看用量" value={filter} onChange={event => setFilter(event.target.value)}>
                <option value="">全部项目</option>
                {projects.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
              </select>
              <ChevronDown size={13} aria-hidden="true" />
            </label>
          } />
        </>
      )}
    </section>
  );
}
