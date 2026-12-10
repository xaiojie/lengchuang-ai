"use client";

import { MembershipBadge, type MembershipTier } from "@/components/MembershipBadge";
import Link from "next/link";
import {
  ArrowRight, CalendarDays, Camera, ChartNoAxesColumn, Check, ChevronDown, ChevronUp, CircleAlert,
  CircleUserRound, Coins, Gift, HardDrive, KeyRound, LoaderCircle, Pencil, ReceiptText, Wallet,
} from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ChangeEvent } from "react";
import { api, errorText } from "@/lib/browser-api";
import { withBasePath } from "@/lib/base-path";
import { keySettingsLink } from "@/lib/destination";
import { defaultSelection, launchGroups, isLaunchProvider, type Provider } from "@/lib/models";
import { PricingDialog, type PricingView } from "./PricingDialog";
import { ProfileCreatorEarnings } from "./ProfileCreatorEarnings";
import { ProfilePreferences } from "./ProfilePreferences";
import { ProfileSshHosts } from "./ProfileSshHosts";
import { AccountLink } from "./AccountDialog";
import { UsageRecords } from "./UsageRecords";
import "./profile.css";

type Account = {
  id: string;
  email: string;
  displayName: string | null;
  avatarUrl?: string | null;
  createdAt: string;
  keyProviders: Provider[];
  membershipTier: MembershipTier;
};
type Counts = { projects: number | string; published: number | string; bytes: number | string };
type Profile = { account: Account | null; counts?: Counts };
type WalletSummary = {
  balanceCredits: number;
  frozenCredits: number;
  totalRechargedFen: number;
  totalSpentCredits: number;
  membershipTier: MembershipTier;
  effectiveTier: MembershipTier;
  membershipExpiresAt: string | null;
  status: "active" | "suspended";
};
type LedgerItem = {
  id: string;
  kind: string;
  deltaCredits: number;
  balanceAfter: number;
  remark: string | null;
  createdAt: string;
};
type WalletResponse = {
  wallet: WalletSummary;
  settings: { creditsPerYuan: number; trialFreeMode: boolean; minCreditsToStart: number };
  ledger: LedgerItem[];
  nextCursor: string | null;
};
type AccountChange = { displayName: string } | { provider: Provider; key: string } | { remove: Provider };
type Message = { area: "identity" | "keys"; kind: "success" | "error"; text: string };

const LEDGER_LABELS: Record<string, string> = {
  register_bonus: "注册赠分",
  recharge: "积分充值",
  subscription_grant: "会员赠分",
  usage_deduct: "模型扣费",
  admin_adjust: "人工调账",
  refund: "订单退款",
  redeem: "兑换码",
};

const dateTimeFormat = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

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
  onAvatar?: (avatarUrl: string | null) => void;
  onOpenPricing: () => void;
  projects: { id: string; title: string }[];
  initialProvider?: Provider;
};

export function ProfilePage({ onName, onAvatar, onOpenPricing, projects, initialProvider }: ProfilePageProps) {
  const [info, setInfo] = useState<Profile | null>(null);
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [provider, setProvider] = useState<Provider>(isLaunchProvider(initialProvider) ? initialProvider : defaultSelection.provider);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState<"identity" | "avatar" | "verify" | "remove" | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const avatarFileRef = useRef<HTMLInputElement>(null);
  const [walletData, setWalletData] = useState<WalletResponse | null>(null);
  const [ledgerExpanded, setLedgerExpanded] = useState(false);
  const [ledgerMoreBusy, setLedgerMoreBusy] = useState(false);
  const [localPricing, setLocalPricing] = useState<PricingView | null>(null);
  const [walletTick, setWalletTick] = useState(0);
  const hash = useSyncExternalStore(subscribeToHash, () => window.location.hash, () => "");
  const account = info?.account;
  const displayName = account?.displayName || account?.email.split("@")[0] || "";
  const registrationTime = Date.parse(account?.createdAt ?? "");
  const group = launchGroups.find(item => item.provider === provider) ?? launchGroups[0];
  const accountReturn = hash === "#usage" ? "/workspace?view=profile#usage"
    : initialProvider || hash === "#keys" ? keySettingsLink(initialProvider) : "/workspace?view=profile";
  const accountState = !info ? "loading" : account ? "member" : "guest";

  useEffect(() => {
    let cancelled = false;
    api<Profile>("/api/account/model")
      .then(data => { if (!cancelled) setInfo(data); })
      .catch(err => { if (!cancelled) setLoadError(errorText(err)); });
    return () => { cancelled = true; };
  }, [loadAttempt, walletTick]);

  const accountId = account?.id;
  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    api<WalletResponse>("/api/account/wallet?limit=20")
      .then((data) => { if (!cancelled) setWalletData(data); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [accountId, walletTick]);

  async function loadMoreLedger() {
    if (!walletData?.nextCursor || ledgerMoreBusy) return;
    setLedgerMoreBusy(true);
    try {
      const next = await api<WalletResponse>(`/api/account/wallet?limit=20&cursor=${encodeURIComponent(walletData.nextCursor)}`);
      setWalletData((prev) =>
        prev
          ? {
              ...prev,
              wallet: next.wallet,
              ledger: [...prev.ledger, ...next.ledger],
              nextCursor: next.nextCursor,
            }
          : next,
      );
    } catch {
      // ignore transient pagination error
    } finally {
      setLedgerMoreBusy(false);
    }
  }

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

  async function handleAvatarChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || busy || !account) return;
    if (file.size > 3 * 1024 * 1024) {
      setMessage({ area: "identity", kind: "error", text: "头像图片大小请控制在 3MB 以内。" });
      return;
    }
    setBusy("avatar");
    setMessage(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const resp = await fetch(withBasePath("/api/account/avatar"), {
        method: "POST",
        credentials: "same-origin",
        body: fd,
      });
      const data = (await resp.json().catch(() => null)) as { avatarUrl?: string; error?: string } | null;
      if (!resp.ok || !data?.avatarUrl) {
        throw new Error(data?.error || `上传头像失败（HTTP ${resp.status}）`);
      }
      setInfo((previous) =>
        previous?.account ? { ...previous, account: { ...previous.account, avatarUrl: data.avatarUrl } } : previous,
      );
      onAvatar?.(data.avatarUrl);
      setMessage({ area: "identity", kind: "success", text: "头像已更新。" });
    } catch (err) {
      setMessage({ area: "identity", kind: "error", text: err instanceof Error ? err.message : errorText(err) });
    } finally {
      setBusy(null);
    }
  }

  async function handleResetAvatar() {
    if (busy || !account?.avatarUrl) return;
    setBusy("avatar");
    setMessage(null);
    try {
      const resp = await fetch(withBasePath("/api/account/avatar"), {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!resp.ok) throw new Error("恢复默认头像失败，请稍后重试。");
      setInfo((previous) =>
        previous?.account ? { ...previous, account: { ...previous.account, avatarUrl: null } } : previous,
      );
      onAvatar?.(null);
      setMessage({ area: "identity", kind: "success", text: "已恢复默认头像。" });
    } catch (err) {
      setMessage({ area: "identity", kind: "error", text: err instanceof Error ? err.message : errorText(err) });
    } finally {
      setBusy(null);
    }
  }

  function selectProvider(next: Provider) {
    if (provider === next) return;
    setProvider(next);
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
                <input
                  ref={avatarFileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  hidden
                  onChange={(event) => void handleAvatarChange(event)}
                />
                <button
                  type="button"
                  className={`profile-avatar profile-avatar-btn${account.avatarUrl ? " has-photo" : ""}`}
                  disabled={Boolean(busy)}
                  onClick={() => avatarFileRef.current?.click()}
                  title="点击上传或更换头像（支持 PNG / JPG / WEBP / GIF，3MB 以内）"
                  aria-label="上传或更换头像"
                >
                  {account.avatarUrl ? (
                    <img
                      src={account.avatarUrl.startsWith("/") ? withBasePath(account.avatarUrl) : account.avatarUrl}
                      alt={displayName}
                    />
                  ) : (
                    Array.from(displayName)[0]?.toUpperCase()
                  )}
                  <span className="profile-avatar-overlay" aria-hidden="true">
                    {busy === "avatar" ? <LoaderCircle size={15} className="ws-spin" /> : <Camera size={15} />}
                  </span>
                </button>
                <div className="profile-person-text">
                  <h2>{displayName} <MembershipBadge tier={account.membershipTier} /></h2>
                  <p>{account.email}</p>
                </div>
              </div>
              <div className="profile-identity-meta">
                {Number.isFinite(registrationTime) && <span><CalendarDays size={14} aria-hidden="true" /><time dateTime={account.createdAt}>注册于 {dateFormat.format(registrationTime)}</time></span>}
                <div className="profile-identity-actions">
                  <button
                    type="button"
                    className="profile-text-action"
                    disabled={Boolean(busy)}
                    onClick={() => avatarFileRef.current?.click()}
                  >
                    <Camera size={13} aria-hidden="true" />{busy === "avatar" ? "上传中…" : account.avatarUrl ? "更换头像" : "上传头像"}
                  </button>
                  {account.avatarUrl && (
                    <button
                      type="button"
                      className="profile-text-action is-muted"
                      disabled={Boolean(busy)}
                      onClick={() => void handleResetAvatar()}
                    >
                      恢复默认
                    </button>
                  )}
                  <button type="button" className="profile-text-action" aria-expanded={editing} disabled={Boolean(busy)}
                    onClick={() => { setName(displayName); setEditing(!editing); if (message?.area === "identity") setMessage(null); }}>
                    <Pencil size={13} aria-hidden="true" />编辑资料
                  </button>
                </div>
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

          {walletData && (
            <section className="profile-panel profile-wallet" aria-labelledby="profile-wallet-heading">
              <header className="profile-wallet-head">
                <div>
                  <h2 id="profile-wallet-heading"><Coins size={17} aria-hidden="true" /> 积分钱包与会员权益</h2>
                  <p className="profile-description">
                    {walletData.settings.trialFreeMode
                      ? "当前处于试运营免扣费期，调用模型记录消耗但不扣减积分余额。"
                      : `当前按 1 元 = ${walletData.settings.creditsPerYuan} 积分结算，余额低于 ${walletData.settings.minCreditsToStart} 积分时需先充值。`}
                  </p>
                </div>
                <div className="profile-wallet-actions">
                  <button type="button" className="ws-outlined" onClick={() => setLocalPricing("redeem")}>
                    <Gift size={14} aria-hidden="true" /> 兑换码
                  </button>
                  <button type="button" className="ws-primary" onClick={() => setLocalPricing("credits")}>
                    <Wallet size={14} aria-hidden="true" /> 充值 / 升级
                  </button>
                </div>
              </header>
              <dl className="profile-wallet-metrics">
                <div>
                  <dt>可用积分余额</dt>
                  <dd>
                    <strong>{countFormat.format(walletData.wallet.balanceCredits)}</strong>
                    <small>
                      约 ¥{(walletData.wallet.balanceCredits / Math.max(1, walletData.settings.creditsPerYuan)).toFixed(2)}
                    </small>
                  </dd>
                </div>
                <div>
                  <dt>当前会员等级</dt>
                  <dd>
                    <MembershipBadge tier={walletData.wallet.effectiveTier} />
                    <small>
                      {walletData.wallet.membershipExpiresAt && walletData.wallet.effectiveTier !== "free"
                        ? `到期：${dateFormat.format(Date.parse(walletData.wallet.membershipExpiresAt))}`
                        : walletData.wallet.effectiveTier === "free"
                          ? "基础体验版"
                          : "长期有效"}
                    </small>
                  </dd>
                </div>
                <div>
                  <dt>累计消耗积分</dt>
                  <dd><strong>{countFormat.format(walletData.wallet.totalSpentCredits)}</strong></dd>
                </div>
                <div>
                  <dt>累计充值金额</dt>
                  <dd><strong>¥{(walletData.wallet.totalRechargedFen / 100).toFixed(2)}</strong></dd>
                </div>
              </dl>

              <div className="profile-ledger" id="wallet-ledger">
                <div className="profile-ledger-head">
                  <h3><ReceiptText size={15} aria-hidden="true" /> 积分变动流水</h3>
                  {walletData.ledger.length > 0 && (
                    <button
                      type="button"
                      className="profile-ledger-toggle"
                      aria-expanded={ledgerExpanded}
                      onClick={() => setLedgerExpanded((prev) => !prev)}
                    >
                      {ledgerExpanded ? (
                        <>收起表格 <ChevronUp size={14} aria-hidden="true" /></>
                      ) : (
                        <>展开表格（{walletData.ledger.length}{walletData.nextCursor ? "+" : ""}） <ChevronDown size={14} aria-hidden="true" /></>
                      )}
                    </button>
                  )}
                </div>

                {walletData.ledger.length === 0 ? (
                  <p className="profile-description">暂无积分变动记录。</p>
                ) : !ledgerExpanded ? (
                  (() => {
                    const latest = walletData.ledger[0];
                    const latestPositive = latest.deltaCredits >= 0;
                    return (
                      <button
                        type="button"
                        className="profile-ledger-collapsed"
                        aria-expanded={false}
                        onClick={() => setLedgerExpanded(true)}
                      >
                        <span>
                          已加载 <b>{walletData.ledger.length}{walletData.nextCursor ? "+" : ""}</b> 条变动记录 · 最近一笔：
                          {LEDGER_LABELS[latest.kind] ?? latest.kind}{" "}
                          <strong data-sign={latestPositive ? "plus" : "minus"}>
                            {latestPositive ? `+${countFormat.format(latest.deltaCredits)}` : countFormat.format(latest.deltaCredits)} 积分
                          </strong>
                        </span>
                        <span className="profile-ledger-cta">
                          展开查看明细表格 <ChevronDown size={14} aria-hidden="true" />
                        </span>
                      </button>
                    );
                  })()
                ) : (
                  <>
                    <div className="profile-ledger-table-wrap">
                      <table className="profile-ledger-table">
                        <thead>
                          <tr>
                            <th>时间</th>
                            <th>类型</th>
                            <th>明细说明</th>
                            <th className="num">积分变动</th>
                            <th className="num">变动后余额</th>
                          </tr>
                        </thead>
                        <tbody>
                          {walletData.ledger.map((item) => {
                            const positive = item.deltaCredits >= 0;
                            const ts = Date.parse(item.createdAt);
                            return (
                              <tr key={item.id}>
                                <td className="profile-ledger-time">
                                  <time dateTime={item.createdAt}>
                                    {Number.isFinite(ts) ? dateTimeFormat.format(ts) : item.createdAt}
                                  </time>
                                </td>
                                <td>
                                  <span className="profile-ledger-kind" data-kind={item.kind}>
                                    {LEDGER_LABELS[item.kind] ?? item.kind}
                                  </span>
                                </td>
                                <td className="profile-ledger-remark">{item.remark || "系统记录"}</td>
                                <td className="num">
                                  <strong className="profile-ledger-delta" data-sign={positive ? "plus" : "minus"}>
                                    {positive ? `+${countFormat.format(item.deltaCredits)}` : countFormat.format(item.deltaCredits)}
                                  </strong>
                                </td>
                                <td className="num profile-ledger-balance">
                                  {countFormat.format(item.balanceAfter)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    {walletData.nextCursor && (
                      <div className="profile-ledger-footer">
                        <button
                          type="button"
                          className="ws-outlined"
                          disabled={ledgerMoreBusy}
                          onClick={loadMoreLedger}
                        >
                          {ledgerMoreBusy ? "加载中…" : "加载更多流水"}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </section>
          )}

          {localPricing && (
            <PricingDialog
              initialView={localPricing}
              onClose={() => setLocalPricing(null)}
              onUpdated={() => setWalletTick((v) => v + 1)}
            />
          )}

          <ProfileCreatorEarnings />

          <div className="profile-settings">
            <details className="profile-panel profile-keys" id="keys" open={hash === "#keys" || Boolean(initialProvider)}>
              <summary>平台内置模型服务</summary>
              <header className="profile-section-head">
                <h2 id="profile-keys-heading"><span className="profile-icon"><KeyRound size={18} aria-hidden="true" /></span>合规国产模型引擎</h2>
                <span className="profile-key-count">已托管 <b>{launchGroups.length}</b> 家平台引擎</span>
              </header>
              <p className="profile-description">DeepSeek 与 Kimi 已由棱创AI平台统一接入并托管密钥，面向国内用户合规直连，无需填写个人 API Key 即可开箱使用。</p>
              <div className="profile-providers" role="group" aria-label="平台内置模型供应商">
                {launchGroups.map(item => (
                  <button type="button" key={item.provider} aria-pressed={provider === item.provider}
                    onClick={() => selectProvider(item.provider)}>
                    <strong>{item.name}</strong>
                    <small data-configured={true}><i aria-hidden="true" />棱创AI平台内置</small>
                  </button>
                ))}
              </div>
              <p className="profile-description">当前选中的 {group.name} 包含：{group.models.map(m => m.name).join("、")}。</p>
            </details>
            <ProfileSshHosts />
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
