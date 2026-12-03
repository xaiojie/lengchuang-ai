"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Banknote,
  Check,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  ExternalLink,
  LoaderCircle,
  ReceiptText,
  Store,
} from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import type {
  CreatorCashAccount,
  CreatorCashLedgerItem,
  CreatorWithdrawalItem,
  PayoutMethod,
  PlazaAppItem,
} from "@/lib/platform/plaza";

type CreatorWalletResponse = {
  account: CreatorCashAccount;
  rules: { minWithdrawFen: number; platformFeeRate: number };
  ledger: CreatorCashLedgerItem[];
  withdrawals: CreatorWithdrawalItem[];
  listedApps: PlazaAppItem[];
};

const yuan = (fen: number) => `¥${(Math.max(0, Number(fen) || 0) / 100).toFixed(2)}`;
const signedYuan = (fen: number) => {
  const n = Number(fen) || 0;
  return `${n >= 0 ? "+" : "-"}¥${(Math.abs(n) / 100).toFixed(2)}`;
};
const dtFmt = new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

const LEDGER_KINDS: Record<string, string> = {
  app_sale: "应用售卖入账",
  withdraw_freeze: "提现申请冻结",
  withdraw_paid: "提现打款完成",
  withdraw_refund: "提现驳回退回",
};

const PAYOUT_LABELS: Record<string, string> = {
  alipay: "支付宝",
  wechat: "微信收款",
  bank: "银行卡",
};

const WD_STATUS_LABELS: Record<string, string> = {
  pending: "待人工打款",
  paid: "已人工打款",
  rejected: "已驳回退回",
};

export function ProfileCreatorEarnings() {
  const [data, setData] = useState<CreatorWalletResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [showWithdraw, setShowWithdraw] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const [amountYuan, setAmountYuan] = useState("");
  const [payoutMethod, setPayoutMethod] = useState<PayoutMethod>("alipay");
  const [payoutAccount, setPayoutAccount] = useState("");
  const [payoutName, setPayoutName] = useState("");
  const [payoutExtra, setPayoutExtra] = useState("");

  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [wdOpen, setWdOpen] = useState(false);
  const [appsOpen, setAppsOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api<CreatorWalletResponse>("/api/account/creator-wallet");
      setData(res);
    } catch {
      // ignore if not signed in
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading || !data) return null;

  const { account, rules, ledger, withdrawals, listedApps } = data;
  const minYuan = rules.minWithdrawFen / 100;
  const canWithdraw = account.balanceFen >= rules.minWithdrawFen;
  const shortfallFen = Math.max(0, rules.minWithdrawFen - account.balanceFen);

  const parsedGrossFen = Math.round((Number(amountYuan) || 0) * 100);
  const previewFeeFen = Math.round(Math.max(0, parsedGrossFen) * rules.platformFeeRate);
  const previewNetFen = Math.max(0, parsedGrossFen - previewFeeFen);

  async function handleSubmitWithdraw(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await api<{ withdrawal: CreatorWithdrawalItem }>("/api/account/withdrawals", {
        amountYuan: Number(amountYuan),
        payoutMethod,
        payoutAccount,
        payoutName,
        payoutExtra: payoutExtra.trim() || undefined,
      });
      setFeedback({
        kind: "success",
        text: `提现申请 ${res.withdrawal.withdrawalNo} 已提交！申请 ${yuan(res.withdrawal.grossAmountFen)}，扣除 20% 平台费 ${yuan(res.withdrawal.platformFeeFen)}，管理员审核后将人工转账 ${yuan(res.withdrawal.netPayoutFen)} 至您的账户。`,
      });
      setShowWithdraw(false);
      setWdOpen(true);
      setAmountYuan("");
      await load();
    } catch (err) {
      setFeedback({ kind: "error", text: errorText(err) });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="profile-panel profile-wallet profile-creator" id="creator-earnings" aria-labelledby="creator-earnings-heading">
      <header className="profile-wallet-head">
        <div>
          <h2 id="creator-earnings-heading">
            <Banknote size={17} aria-hidden="true" /> 创作者资金账户与提现
          </h2>
          <p className="profile-description">
            买家付费使用您发布到应用广场的作品时，全额收益实时记入此账户；累计可提现余额满 ¥{minYuan.toFixed(0)} 可申请提现（提现收取 {Math.round(rules.platformFeeRate * 100)}% 平台服务费，后台人工转账打款）。
          </p>
        </div>
        <div className="profile-wallet-actions">
          <button
            type="button"
            className="ws-primary"
            disabled={!canWithdraw}
            title={canWithdraw ? "申请提现到个人账户" : `还差 ${yuan(shortfallFen)} 即可满 ¥${minYuan} 提现`}
            onClick={() => {
              setShowWithdraw((v) => !v);
              if (!amountYuan && canWithdraw) {
                setAmountYuan((account.balanceFen / 100).toFixed(2));
              }
              setFeedback(null);
            }}
          >
            <Banknote size={14} aria-hidden="true" />
            {showWithdraw ? "收起提现表单" : canWithdraw ? "申请提现" : `满 ¥${minYuan} 可提现`}
          </button>
        </div>
      </header>

      <dl className="profile-wallet-metrics">
        <div>
          <dt>可提现资金余额</dt>
          <dd>
            <strong>{yuan(account.balanceFen)}</strong>
            <small>{canWithdraw ? "已达提现门槛，可立即申请" : `再赚 ${yuan(shortfallFen)} 即可提现`}</small>
          </dd>
        </div>
        <div>
          <dt>提现审核冻结中</dt>
          <dd>
            <strong>{yuan(account.frozenFen)}</strong>
            <small>等待后台人工打款</small>
          </dd>
        </div>
        <div>
          <dt>累计应用售卖收益</dt>
          <dd>
            <strong>{yuan(account.totalEarnedFen)}</strong>
            <small>共上架 {listedApps.length} 个广场应用</small>
          </dd>
        </div>
        <div>
          <dt>累计已提现总额</dt>
          <dd>
            <strong>{yuan(account.totalWithdrawnFen)}</strong>
            <small>累计平台费 {yuan(account.totalPlatformFeeFen)}</small>
          </dd>
        </div>
      </dl>

      {feedback && (
        <p className="profile-feedback" data-kind={feedback.kind} role={feedback.kind === "error" ? "alert" : "status"}>
          {feedback.kind === "error" ? <CircleAlert size={15} /> : <Check size={15} />}
          {feedback.text}
        </p>
      )}

      {showWithdraw && (
        <form className="profile-ssh-form" onSubmit={handleSubmitWithdraw}>
          <div className="profile-ssh-grid">
            <label>
              <span>申请提现金额（元，最低 ¥{minYuan}）</span>
              <input
                type="number"
                step="0.01"
                min={minYuan}
                max={account.balanceFen / 100}
                required
                value={amountYuan}
                onChange={(e) => setAmountYuan(e.target.value)}
              />
            </label>
            <label>
              <span>收款方式</span>
              <select value={payoutMethod} onChange={(e) => setPayoutMethod(e.target.value as PayoutMethod)}>
                <option value="alipay">支付宝（推荐，人工转账快）</option>
                <option value="wechat">微信收款</option>
                <option value="bank">银行卡转账</option>
              </select>
            </label>
            <label>
              <span>收款账号（支付宝号/微信号/银行卡号）</span>
              <input
                required
                maxLength={191}
                placeholder="请输入您的个人收款账号"
                value={payoutAccount}
                onChange={(e) => setPayoutAccount(e.target.value)}
              />
            </label>
            <label>
              <span>收款人真实姓名</span>
              <input
                required
                maxLength={120}
                placeholder="用于人工核对收款账户姓名"
                value={payoutName}
                onChange={(e) => setPayoutName(e.target.value)}
              />
            </label>
          </div>
          <label>
            <span>开户行 / 收款补充说明（选填）</span>
            <input
              maxLength={255}
              placeholder="若为银行卡请填写开户行，或补充微信收款手机号"
              value={payoutExtra}
              onChange={(e) => setPayoutExtra(e.target.value)}
            />
          </label>
          {parsedGrossFen >= rules.minWithdrawFen && (
            <div className="profile-withdraw-calc">
              <span>申请提现：<b>{yuan(parsedGrossFen)}</b></span>
              <span>平台服务费 (20%)：<b>-{yuan(previewFeeFen)}</b></span>
              <span>预计人工转账实到：<strong style={{ color: "#16854d" }}>{yuan(previewNetFen)}</strong></span>
            </div>
          )}
          <div className="profile-ssh-actions">
            <button type="submit" className="ws-primary" disabled={submitting}>
              {submitting ? <LoaderCircle size={14} className="ws-spin" /> : <Check size={14} />}
              {submitting ? "正在提交…" : "确认提交提现申请"}
            </button>
            <button type="button" className="ws-outlined" onClick={() => setShowWithdraw(false)}>
              取消
            </button>
          </div>
        </form>
      )}

      {/* Collapsible: Creator's Listed Plaza Apps */}
      {listedApps.length > 0 && (
        <div className="profile-ledger">
          <div className="profile-ledger-head">
            <h3><Store size={15} aria-hidden="true" /> 我上架的应用广场作品</h3>
            <button type="button" className="profile-ledger-toggle" onClick={() => setAppsOpen((v) => !v)}>
              {appsOpen ? <>收起表格 <ChevronUp size={14} /></> : <>展开表格（{listedApps.length}） <ChevronDown size={14} /></>}
            </button>
          </div>
          {appsOpen && (
            <div className="profile-ledger-table-wrap">
              <table className="profile-ledger-table">
                <thead>
                  <tr>
                    <th>应用名称</th>
                    <th>分类</th>
                    <th>状态</th>
                    <th className="num">定价</th>
                    <th className="num">销量</th>
                    <th className="num">累计收益</th>
                    <th>链接</th>
                  </tr>
                </thead>
                <tbody>
                  {listedApps.map((a) => (
                    <tr key={a.projectId}>
                      <td><strong>{a.title}</strong></td>
                      <td><span className="profile-ledger-kind">{a.category}</span></td>
                      <td>{a.status === "listed" ? "已上架" : a.status === "removed" ? "管理员下架" : "已下架"}</td>
                      <td className="num">{a.priceFen > 0 ? yuan(a.priceFen) : "免费"}</td>
                      <td className="num">{a.purchaseCount}</td>
                      <td className="num"><strong className="profile-ledger-delta" data-sign="plus">{yuan(a.totalRevenueFen)}</strong></td>
                      <td>
                        <a href={a.publishedUrl} target="_blank" rel="noreferrer" className="profile-text-action">
                          打开 <ExternalLink size={12} />
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Collapsible: Cash Ledger */}
      <div className="profile-ledger">
        <div className="profile-ledger-head">
          <h3><ReceiptText size={15} aria-hidden="true" /> 创作者资金变动流水</h3>
          {ledger.length > 0 && (
            <button type="button" className="profile-ledger-toggle" onClick={() => setLedgerOpen((v) => !v)}>
              {ledgerOpen ? <>收起表格 <ChevronUp size={14} /></> : <>展开表格（{ledger.length}） <ChevronDown size={14} /></>}
            </button>
          )}
        </div>
        {ledger.length === 0 ? (
          <p className="profile-description">暂无资金变动记录，上架付费应用并产生订单后会实时入账显示。</p>
        ) : ledgerOpen ? (
          <div className="profile-ledger-table-wrap">
            <table className="profile-ledger-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>类型</th>
                  <th>说明</th>
                  <th className="num">金额变动</th>
                  <th className="num">变动后余额</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((item) => {
                  const ts = Date.parse(item.createdAt);
                  const positive = item.deltaFen >= 0;
                  return (
                    <tr key={item.id}>
                      <td className="profile-ledger-time">{Number.isFinite(ts) ? dtFmt.format(ts) : item.createdAt}</td>
                      <td><span className="profile-ledger-kind">{LEDGER_KINDS[item.kind] ?? item.kind}</span></td>
                      <td className="profile-ledger-remark">{item.remark}</td>
                      <td className="num">
                        <strong className="profile-ledger-delta" data-sign={positive ? "plus" : "minus"}>
                          {signedYuan(item.deltaFen)}
                        </strong>
                      </td>
                      <td className="num profile-ledger-balance">{yuan(item.balanceAfterFen)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <button type="button" className="profile-ledger-collapsed" onClick={() => setLedgerOpen(true)}>
            <span>共 <b>{ledger.length}</b> 条资金流水 · 最近一笔：{LEDGER_KINDS[ledger[0].kind] ?? ledger[0].kind} ({signedYuan(ledger[0].deltaFen)})</span>
            <span className="profile-ledger-cta">展开查看明细表格 <ChevronDown size={14} /></span>
          </button>
        )}
      </div>

      {/* Collapsible: Withdrawal Requests */}
      <div className="profile-ledger">
        <div className="profile-ledger-head">
          <h3><Banknote size={15} aria-hidden="true" /> 提现申请记录</h3>
          {withdrawals.length > 0 && (
            <button type="button" className="profile-ledger-toggle" onClick={() => setWdOpen((v) => !v)}>
              {wdOpen ? <>收起表格 <ChevronUp size={14} /></> : <>展开表格（{withdrawals.length}） <ChevronDown size={14} /></>}
            </button>
          )}
        </div>
        {withdrawals.length === 0 ? (
          <p className="profile-description">暂无提现申请记录。</p>
        ) : wdOpen ? (
          <div className="profile-ledger-table-wrap">
            <table className="profile-ledger-table">
              <thead>
                <tr>
                  <th>申请时间</th>
                  <th>提现单号</th>
                  <th className="num">申请金额</th>
                  <th className="num">平台费 (20%)</th>
                  <th className="num">实付金额 (80%)</th>
                  <th>收款账户</th>
                  <th>状态与备注</th>
                </tr>
              </thead>
              <tbody>
                {withdrawals.map((w) => {
                  const ts = Date.parse(w.createdAt);
                  return (
                    <tr key={w.id}>
                      <td className="profile-ledger-time">{Number.isFinite(ts) ? dtFmt.format(ts) : w.createdAt}</td>
                      <td className="profile-ledger-time">{w.withdrawalNo}</td>
                      <td className="num">{yuan(w.grossAmountFen)}</td>
                      <td className="num">-{yuan(w.platformFeeFen)}</td>
                      <td className="num"><strong className="profile-ledger-delta" data-sign="plus">{yuan(w.netPayoutFen)}</strong></td>
                      <td>
                        {PAYOUT_LABELS[w.payoutMethod] ?? w.payoutMethod} · {w.payoutName} ({w.payoutAccount})
                      </td>
                      <td>
                        <span className="profile-ledger-kind">{WD_STATUS_LABELS[w.status] ?? w.status}</span>
                        {w.adminRemark ? ` · ${w.adminRemark}` : ""}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <button type="button" className="profile-ledger-collapsed" onClick={() => setWdOpen(true)}>
            <span>共 <b>{withdrawals.length}</b> 条提现记录 · 最新状态：<b>{WD_STATUS_LABELS[withdrawals[0].status] ?? withdrawals[0].status}</b>（实付 {yuan(withdrawals[0].netPayoutFen)}）</span>
            <span className="profile-ledger-cta">展开查看提现记录 <ChevronDown size={14} /></span>
          </button>
        )}
      </div>
    </section>
  );
}
