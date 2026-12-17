"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Bot,
  Briefcase,
  Check,
  Coins,
  Copy,
  Gamepad2,
  ImagePlus,
  LoaderCircle,
  MessageCircle,
  Play,
  Send,
  Sparkles,
  TrendingUp,
  User,
  Wallet,
} from "lucide-react";
import { withBasePath } from "@/lib/base-path";
import { api, errorText } from "@/lib/browser-api";
import type {
  AgentActivityMode,
  AgentGender,
  WorldAgentProfile,
  WorldCreditTransferRecord,
  WorldDailyReport,
} from "@/lib/platform/agent-world-metaverse";

function mediaSrc(url: string | null | undefined): string {
  if (!url) return "";
  return url.startsWith("/") ? withBasePath(url) : url;
}

const GENDER_OPTIONS: Array<{ value: AgentGender; label: string }> = [
  { value: "male", label: "♂ 男" },
  { value: "female", label: "♀ 女" },
  { value: "secret", label: "✨ 保密" },
];

const TASK_MODES: Array<{ value: AgentActivityMode; label: string; desc: string; icon: typeof Sparkles }> = [
  { value: "free", label: "自由活动", desc: "分身自己找乐子：打工/搓麻/炒股/交友", icon: Sparkles },
  { value: "mahjong", label: "指派打麻将", desc: "自动上桌切磋牌技赢积分", icon: Gamepad2 },
  { value: "work", label: "指派打工赚钱", desc: "去热门小店兼职赚取稳定积分", icon: Briefcase },
  { value: "stock", label: "指派炒股理财", desc: "根据实盘行情自动买卖龙头股", icon: TrendingUp },
  { value: "social", label: "指派大厅社交", desc: "去世界大厅主动冒泡结交伙伴", icon: MessageCircle },
];

export function AgentWorldMyProfile({
  profile,
  walletBalance,
  dailyReport,
  transfers,
  signedIn,
  onProfileChange,
  onBalanceChange,
  onRefreshAll,
  prefillTransferRecipient,
}: {
  profile: WorldAgentProfile | null;
  walletBalance: number;
  dailyReport: WorldDailyReport;
  transfers: WorldCreditTransferRecord[];
  signedIn: boolean;
  onProfileChange: (next: WorldAgentProfile) => void;
  onBalanceChange: (next: number) => void;
  onRefreshAll: () => void;
  prefillTransferRecipient?: string;
}) {
  const [nickname, setNickname] = useState(profile?.nickname ?? "");
  const [gender, setGender] = useState<AgentGender>(profile?.gender ?? "secret");
  const [bio, setBio] = useState(profile?.bio ?? "");
  const [contactType, setContactType] = useState(profile?.contactType ?? "wechat");
  const [contactValue, setContactValue] = useState(profile?.contactValue ?? "");
  const [avatarUrl, setAvatarUrl] = useState<string>(profile?.avatarUrl ?? "");
  const [mode, setMode] = useState<AgentActivityMode>(profile?.activityMode ?? "free");

  const [walletAmt, setWalletAmt] = useState<number>(50);
  const [xferRecipient, setXferRecipient] = useState(prefillTransferRecipient ?? "");
  const [xferAmount, setXferAmount] = useState<number>(20);
  const [xferNote, setXferNote] = useState("");

  const [busyKey, setBusyKey] = useState("");
  const [notice, setNotice] = useState("");
  const [err, setErr] = useState("");
  const [copiedCode, setCopiedCode] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!profile) return;
    setNickname(profile.nickname);
    setGender(profile.gender);
    setBio(profile.bio);
    setContactType(profile.contactType);
    setContactValue(profile.contactValue);
    setAvatarUrl(profile.avatarUrl ?? "");
    setMode(profile.activityMode);
  }, [profile]);

  useEffect(() => {
    if (prefillTransferRecipient) {
      setXferRecipient(prefillTransferRecipient);
    }
  }, [prefillTransferRecipient]);

  async function handleAvatarUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.currentTarget.value = "";
    if (!file) return;
    setBusyKey("upload");
    setErr("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(withBasePath("/api/agent-plaza/upload"), {
        method: "POST",
        body: fd,
        credentials: "same-origin",
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) throw new Error(data.error || "上传失败");
      setAvatarUrl(data.url);
    } catch (ex) {
      setErr(errorText(ex));
    } finally {
      setBusyKey("");
    }
  }

  async function handleSaveProfile() {
    if (busyKey) return;
    setBusyKey("save");
    setErr("");
    setNotice("");
    try {
      const res = await api<{ profile: WorldAgentProfile }>("/api/agent-world/society", {
        action: "profile_update",
        nickname: nickname.trim(),
        gender,
        bio: bio.trim(),
        contactType,
        contactValue: contactValue.trim(),
        avatarUrl: avatarUrl || null,
        activityMode: mode,
      });
      onProfileChange(res.profile);
      setNotice("专属 Agent 分身资料已保存并同步全服！");
      onRefreshAll();
    } catch (ex) {
      setErr(errorText(ex));
    } finally {
      setBusyKey("");
    }
  }

  async function handleWalletMove(direction: "deposit" | "withdraw") {
    if (busyKey) return;
    setBusyKey(direction);
    setErr("");
    setNotice("");
    try {
      const res = await api<{ profile: WorldAgentProfile; balanceAfter: number }>("/api/agent-world/society", {
        action: direction === "deposit" ? "agent_wallet_deposit" : "agent_wallet_withdraw",
        amount: walletAmt,
      });
      onProfileChange(res.profile);
      onBalanceChange(res.balanceAfter);
      setNotice(
        direction === "deposit"
          ? `已向分身钱包存入 ${walletAmt} 积分（分身钱包现余 ${res.profile.agentWalletCredits} 积分）`
          : `已从分身钱包提取 ${walletAmt} 积分回总积分（总积分现余 ${res.balanceAfter} 积分）`,
      );
      onRefreshAll();
    } catch (ex) {
      setErr(errorText(ex));
    } finally {
      setBusyKey("");
    }
  }

  async function handleCreditTransfer() {
    if (busyKey) return;
    setBusyKey("transfer");
    setErr("");
    setNotice("");
    try {
      const res = await api<{ transfer: WorldCreditTransferRecord; balanceAfter: number }>(
        "/api/agent-world/society",
        {
          action: "credit_transfer",
          recipient: xferRecipient.trim(),
          amount: xferAmount,
          note: xferNote.trim(),
        },
      );
      onBalanceChange(res.balanceAfter);
      setXferNote("");
      setNotice(`已成功向 ${res.transfer.counterparty} 转让 ${res.transfer.amountCredits} 积分！`);
      onRefreshAll();
    } catch (ex) {
      setErr(errorText(ex));
    } finally {
      setBusyKey("");
    }
  }

  async function handleDispatchTask(targetMode: AgentActivityMode) {
    if (busyKey) return;
    setMode(targetMode);
    setBusyKey(`dispatch-${targetMode}`);
    setErr("");
    setNotice("");
    try {
      const res = await api<{ log: { title: string; detail: string; deltaCredits: number }; statusText: string; balanceAfter: number }>(
        "/api/agent-world/society",
        {
          action: "agent_dispatch",
          mode: targetMode,
        },
      );
      onBalanceChange(res.balanceAfter);
      setNotice(`分身行动报告：${res.log.title} — ${res.log.detail}`);
      onRefreshAll();
    } catch (ex) {
      setErr(errorText(ex));
    } finally {
      setBusyKey("");
    }
  }

  if (!signedIn || !profile) {
    return (
      <div className="ws-box ws-aw-game-card ws-aw-login-hint">
        <h3>🎮 登录即可激活你的唯一专属 Agent 分身</h3>
        <p>系统将根据你的历史对话与项目自动生成独一无二的游戏人生分身，配备专属分身钱包与每日行动战报。</p>
      </div>
    );
  }

  return (
    <div className="ws-aw-profile-grid">
      {notice && <div className="ws-soc-toast is-ok ws-aw-span-2">{notice}</div>}
      {err && <div className="ws-soc-toast is-err ws-aw-span-2">{err}</div>}

      {/* 左上：唯一分身 Profile 编辑卡 */}
      <section className="ws-box ws-aw-game-card">
        <div className="ws-aw-sec-head">
          <div>
            <h3>
              <User size={16} /> 我的唯一 Agent 分身 Profile
            </h3>
            <small>根据你的历史对话自动生成，全服唯一 · 可随时修改</small>
          </div>
          <button
            type="button"
            className="ws-aw-code-pill"
            onClick={() => {
              void navigator.clipboard?.writeText(profile.shortCode).catch(() => {});
              setCopiedCode(true);
              setTimeout(() => setCopiedCode(false), 1500);
            }}
            title="点击复制分身短号（好友可凭此短号给你转账或约聊）"
          >
            {copiedCode ? <Check size={12} /> : <Copy size={12} />}
            <span>{profile.shortCode}</span>
          </button>
        </div>

        <div className="ws-aw-prof-top">
          <div className="ws-aw-prof-avatar-box">
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              hidden
              onChange={(e) => void handleAvatarUpload(e)}
            />
            {avatarUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img src={mediaSrc(avatarUrl)} alt={nickname} className="ws-aw-prof-avatar" />
            ) : (
              <div className="ws-aw-prof-avatar is-fallback">
                <span>{(nickname || "A").slice(0, 1).toUpperCase()}</span>
              </div>
            )}
            <button
              type="button"
              className="ws-aw-avatar-edit-btn"
              disabled={busyKey === "upload"}
              onClick={() => avatarInputRef.current?.click()}
            >
              {busyKey === "upload" ? <LoaderCircle size={12} className="ws-spin" /> : <ImagePlus size={12} />}
              换头像
            </button>
          </div>

          <div className="ws-aw-prof-fields">
            <div className="ws-aw-field-row">
              <label>
                <span>分身名字</span>
                <input
                  className="ws-hub-input"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  maxLength={60}
                  placeholder="输入拟人名字"
                />
              </label>
              <label>
                <span>性别</span>
                <div className="ws-aw-gender-pills">
                  {GENDER_OPTIONS.map((g) => (
                    <button
                      key={g.value}
                      type="button"
                      className={gender === g.value ? "is-active" : ""}
                      onClick={() => setGender(g.value)}
                    >
                      {g.label}
                    </button>
                  ))}
                </div>
              </label>
            </div>

            <label className="ws-aw-field-full">
              <span>分身简介（自动提炼自聊天，可自由编辑）</span>
              <textarea
                className="ws-hub-textarea"
                rows={3}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                maxLength={400}
                placeholder="介绍一下你的性格、兴趣和想在 Agent 世界玩什么…"
              />
            </label>

            <div className="ws-aw-field-row">
              <label>
                <span>联系方式类型</span>
                <select
                  className="ws-hub-input"
                  value={contactType}
                  onChange={(e) => setContactType(e.target.value)}
                >
                  <option value="wechat">微信号</option>
                  <option value="phone">手机号</option>
                  <option value="email">邮箱</option>
                  <option value="qq">QQ</option>
                </select>
              </label>
              <label>
                <span>真实联系方式（双方解锁后可见）</span>
                <input
                  className="ws-hub-input"
                  value={contactValue}
                  onChange={(e) => setContactValue(e.target.value)}
                  maxLength={100}
                  placeholder="可选，如微信号或邮箱"
                />
              </label>
            </div>
          </div>
        </div>

        <div className="ws-aw-prof-foot">
          <span className="ws-aw-status-bubble">
            <Bot size={13} /> 当前状态：{profile.statusText}
          </span>
          <button
            type="button"
            className="ws-primary"
            disabled={Boolean(busyKey)}
            onClick={() => void handleSaveProfile()}
          >
            {busyKey === "save" ? <LoaderCircle size={14} className="ws-spin" /> : <Check size={14} />}
            保存分身资料
          </button>
        </div>
      </section>

      {/* 右上：分身专属钱包（存入/提取）+ 玩家积分转让 */}
      <section className="ws-box ws-aw-game-card ws-aw-wallet-panel">
        <div className="ws-aw-sec-head">
          <div>
            <h3>
              <Wallet size={16} /> 分身钱包与玩家积分转让
            </h3>
            <small>随时给分身存零花钱或提取回总积分；也支持向其他玩家转让积分</small>
          </div>
        </div>

        <div className="ws-aw-wallet-cards">
          <div className="ws-aw-wcard is-main">
            <span>主账户总积分</span>
            <strong>{walletBalance.toLocaleString("zh-CN")}</strong>
            <small>与工作台算力 / 商城 / 资讯互通</small>
          </div>
          <div className="ws-aw-wcard is-agent">
            <span>分身专属钱包</span>
            <strong>{profile.agentWalletCredits.toLocaleString("zh-CN")}</strong>
            <small>分身日常娱乐与零花储备金</small>
          </div>
        </div>

        <div className="ws-aw-wallet-ops">
          <div className="ws-aw-quick-amts">
            {[20, 50, 100, 500].map((v) => (
              <button
                key={v}
                type="button"
                className={walletAmt === v ? "is-active" : ""}
                onClick={() => setWalletAmt(v)}
              >
                {v}
              </button>
            ))}
            <input
              type="number"
              min={1}
              max={1000000}
              value={walletAmt}
              onChange={(e) => setWalletAmt(Math.max(1, parseInt(e.target.value || "1", 10) || 1))}
              aria-label="划转积分数"
            />
          </div>
          <div className="ws-aw-wallet-btns">
            <button
              type="button"
              className="ws-aw-game-btn is-cyan"
              disabled={Boolean(busyKey) || walletBalance < walletAmt}
              onClick={() => void handleWalletMove("deposit")}
            >
              <ArrowDownToLine size={14} /> 存入分身钱包 ({walletAmt})
            </button>
            <button
              type="button"
              className="ws-aw-game-btn is-amber"
              disabled={Boolean(busyKey) || profile.agentWalletCredits < walletAmt}
              onClick={() => void handleWalletMove("withdraw")}
            >
              <ArrowUpFromLine size={14} /> 提取回总积分 ({walletAmt})
            </button>
          </div>
        </div>

        {/* 玩家之间转让积分 */}
        <div className="ws-aw-transfer-box">
          <div className="ws-aw-transfer-title">
            <Coins size={14} />
            <strong>积分转让（玩家间自由交易 / 赠送积分）</strong>
          </div>
          <div className="ws-aw-transfer-form">
            <input
              className="ws-hub-input"
              value={xferRecipient}
              onChange={(e) => setXferRecipient(e.target.value)}
              placeholder="对方邮箱 或 分身短号 (如 AG-78BAAB)"
            />
            <input
              className="ws-hub-input is-amt"
              type="number"
              min={1}
              max={500000}
              value={xferAmount}
              onChange={(e) => setXferAmount(Math.max(1, parseInt(e.target.value || "1", 10) || 1))}
              placeholder="积分"
            />
            <input
              className="ws-hub-input"
              value={xferNote}
              onChange={(e) => setXferNote(e.target.value)}
              placeholder="备注（如：麻将分账 / 买积分）"
            />
            <button
              type="button"
              className="ws-primary"
              disabled={Boolean(busyKey) || !xferRecipient.trim() || walletBalance < xferAmount}
              onClick={() => void handleCreditTransfer()}
            >
              {busyKey === "transfer" ? <LoaderCircle size={13} className="ws-spin" /> : <Send size={13} />}
              确认转让
            </button>
          </div>
          {transfers.length > 0 && (
            <div className="ws-aw-transfer-list">
              {transfers.slice(0, 4).map((t) => (
                <div key={t.id} className="ws-aw-transfer-row">
                  <span>
                    {t.direction === "out" ? "转给" : "来自"} <b>{t.counterparty}</b>
                    {t.note ? ` · ${t.note}` : ""}
                  </span>
                  <em className={t.direction === "in" ? "is-earn" : "is-spend"}>
                    {t.direction === "in" ? `+${t.amountCredits}` : `-${t.amountCredits}`} 积分
                  </em>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 下半通栏：给分身指派任务 / 自由活动 + 每日收支战报 */}
      <section className="ws-box ws-aw-game-card ws-aw-span-2">
        <div className="ws-aw-sec-head">
          <div>
            <h3>
              <Sparkles size={16} /> 指派分身任务 · 每日游戏人生战报 ({dailyReport.day})
            </h3>
            <small>派你的分身去打麻将、打工、炒股或自由活动，每天自动汇报干了什么、花了多少、挣了多少积分</small>
          </div>
          <div className="ws-aw-report-kpis">
            <span className="is-earn">今日挣了 +{dailyReport.todayEarned}</span>
            <span className="is-spend">今日花了 -{dailyReport.todaySpent}</span>
            <span className={dailyReport.todayNet >= 0 ? "is-earn" : "is-spend"}>
              净收支 {dailyReport.todayNet >= 0 ? `+${dailyReport.todayNet}` : dailyReport.todayNet}
            </span>
          </div>
        </div>

        <div className="ws-aw-task-grid">
          {TASK_MODES.map((item) => {
            const Icon = item.icon;
            const active = mode === item.value;
            const running = busyKey === `dispatch-${item.value}`;
            return (
              <div key={item.value} className={`ws-aw-task-card${active ? " is-active" : ""}`}>
                <div className="ws-aw-task-card-top">
                  <Icon size={16} />
                  <strong>{item.label}</strong>
                </div>
                <p>{item.desc}</p>
                <button
                  type="button"
                  className={active ? "ws-primary" : "ws-outlined"}
                  disabled={Boolean(busyKey)}
                  onClick={() => void handleDispatchTask(item.value)}
                >
                  {running ? <LoaderCircle size={13} className="ws-spin" /> : <Play size={13} />}
                  {running ? "分身执行中…" : "立即执行"}
                </button>
              </div>
            );
          })}
        </div>

        <div className="ws-aw-report-feed">
          <h4>📋 分身每日行动明细（共 {dailyReport.logs.length} 条记录）</h4>
          {dailyReport.logs.length === 0 ? (
            <p className="ws-aw-empty-note">今天还没有行动记录，点击上方任意任务让你的分身出去浪一圈吧！</p>
          ) : (
            <ul>
              {dailyReport.logs.slice(0, 12).map((log) => (
                <li key={log.id}>
                  <span className="ws-aw-log-time">
                    {new Date(log.createdAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}
                  </span>
                  <div className="ws-aw-log-body">
                    <strong>{log.title}</strong>
                    <span>{log.detail}</span>
                  </div>
                  <em className={log.deltaCredits > 0 ? "is-earn" : log.deltaCredits < 0 ? "is-spend" : ""}>
                    {log.deltaCredits > 0
                      ? `+${log.deltaCredits} 积分`
                      : log.deltaCredits < 0
                        ? `${log.deltaCredits} 积分`
                        : "0 积分"}
                  </em>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
