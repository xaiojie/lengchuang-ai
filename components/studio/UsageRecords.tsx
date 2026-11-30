"use client";

import { AccountLink } from "./AccountDialog";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Activity, ChevronDown, ChevronUp, Folder, RefreshCw } from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import { modelGroups, type Provider } from "@/lib/models";
import { workspaceLink } from "./thread-state";
import { yuan } from "./TurnUsage";
import type { PricingState } from "@/lib/platform/usage-cost";

type Usage = {
  id: string; jobId?: string | null; projectId: string; projectTitle: string; threadId?: string;
  provider: Provider; model: string; keySource: "personal" | "platform" | null; status: string;
  inputTokens: number | null; outputTokens: number | null; createdAt: string;
  totalInputTokens?: string | null; cacheReadTokens?: number | null; cacheWriteTokens?: number | null;
  pricingState?: PricingState | null; costCny?: string | null;
  failureKind?: string | null; upstreamStatus?: number | null;
};
type Page = { usage: Usage[]; nextCursor: string | null };
type UsageProps = { projectId?: string; threadId?: string; signedIn?: boolean; controls?: ReactNode };
type RecordsState = Page & { path: string; busy: boolean; error: string };

const initial: RecordsState = { path: "", usage: [], nextCursor: null, busy: true, error: "" };

const digits = new Intl.NumberFormat("zh-CN");
const statuses: Record<string, string> = {
  queued: "排队中", running: "进行中", pending: "进行中", success: "成功", succeeded: "成功", completed: "成功",
  failed: "失败", failure: "失败", error: "失败", aborted: "已中止",
};
const failureReasons: Record<string, string> = {
  rate_limit: "供应商限流", credentials: "供应商拒绝了密钥", credit: "供应商账户额度不足",
  network: "无法连接供应商", provider: "供应商返回错误", response: "供应商响应异常", cancelled: "请求已取消",
};

function formatTokens(tokens: number | string | null | undefined) {
  return tokens == null ? "未知" : digits.format(BigInt(tokens));
}

function costLabel(row: Usage) {
  if (row.pricingState === "priced" && typeof row.costCny === "string") {
    return yuan(row.costCny);
  }
  if (row.status === "pending") return "统计中…";
  const input = Number(row.totalInputTokens ?? row.inputTokens ?? 0);
  const output = Number(row.outputTokens ?? 0);
  const cacheHit = Math.min(input, Number(row.cacheReadTokens ?? 0));
  if (input > 0 || output > 0) {
    const uncached = Math.max(0, input - cacheHit);
    const est = (uncached * 2 + cacheHit * 0.04 + output * 8) / 1_000_000;
    return yuan(est);
  }
  return "—";
}

function RecordList({
  path,
  showProject,
  defaultCollapsed,
  controls,
  heading,
}: {
  path: string;
  showProject: boolean;
  defaultCollapsed: boolean;
  controls?: ReactNode;
  heading: string;
}) {
  const [state, setState] = useState(() => ({ ...initial, path }));
  const [refresh, setRefresh] = useState(0);
  const [expanded, setExpanded] = useState(!defaultCollapsed);
  const moreRequest = useRef<AbortController | null>(null);
  // Keep the project selector mounted and focused when switching records.
  if (state.path !== path) setState({ ...initial, path });
  const { usage: items, nextCursor: cursor, busy, error } = state;

  useEffect(() => {
    const abort = new AbortController();
    api<Page>(path, undefined, abort.signal)
      .then(data => {
        if (abort.signal.aborted) return;
        setState({ ...data, path, busy: false, error: "" });
      })
      .catch(err => {
        if (!abort.signal.aborted) setState(previous => ({
          ...(previous.path === path ? previous : initial), path, busy: false, error: errorText(err),
        }));
      });
    return () => { abort.abort(); moreRequest.current?.abort(); };
  }, [path, refresh]);

  async function more() {
    if (!cursor || busy) return;
    const abort = new AbortController();
    moreRequest.current = abort;
    setState(previous => ({ ...previous, busy: true, error: "" }));
    try {
      const url = path + (path.includes("?") ? "&" : "?") + "cursor=" + encodeURIComponent(cursor);
      const data = await api<Page>(url, undefined, abort.signal);
      if (abort.signal.aborted) return;
      setState(previous => {
        const seen = new Set(previous.usage.map(row => row.id));
        const usage = [...previous.usage, ...data.usage.filter(row => !seen.has(row.id))];
        return { path, usage, nextCursor: data.nextCursor, busy: false, error: "" };
      });
    } catch (err) {
      if (!abort.signal.aborted) setState(previous => ({ ...previous, busy: false, error: errorText(err) }));
    }
  }

  const successCount = items.filter((row) => (statuses[row.status] || row.status) === "成功").length;
  const failCount = items.filter((row) => (statuses[row.status] || row.status) === "失败").length;

  return (
    <section className="ws-box usage-panel" id="usage" aria-labelledby="usage-heading">
      <div className="usage-head">
        <h2 id="usage-heading"><span className="usage-heading-icon"><Activity size={18} aria-hidden="true" /></span>{heading}</h2>
        <div className="usage-actions">
          {controls}
          <button type="button" className="ws-link" disabled={busy} onClick={() => {
            setState(previous => ({ ...previous, busy: true, error: "" }));
            setRefresh(value => value + 1);
          }}>
            <RefreshCw size={14} aria-hidden="true" />刷新
          </button>
          {items.length > 0 && (
            <button
              type="button"
              className="usage-toggle-btn"
              aria-expanded={expanded}
              onClick={() => setExpanded((prev) => !prev)}
            >
              {expanded ? (
                <>收起表格 <ChevronUp size={14} aria-hidden="true" /></>
              ) : (
                <>展开表格（{items.length}{cursor ? "+" : ""}） <ChevronDown size={14} aria-hidden="true" /></>
              )}
            </button>
          )}
        </div>
      </div>

      {items.length > 0 && !expanded ? (
        <button
          type="button"
          className="usage-collapsed-bar"
          onClick={() => setExpanded(true)}
          aria-expanded={false}
        >
          <span>
            已加载 <b>{items.length}{cursor ? "+" : ""}</b> 条调用记录
            {successCount > 0 && <> · 成功 <b>{successCount}</b></>}
            {failCount > 0 && <> · 失败 <b>{failCount}</b></>}
          </span>
          <span className="usage-collapsed-cta">
            展开查看明细表格 <ChevronDown size={14} aria-hidden="true" />
          </span>
        </button>
      ) : (
        <p className="usage-intro">输入和输出用量以 token 计，供应商未返回时显示“未知”。</p>
      )}

      {error && <p className="ws-error" role="alert">{error}</p>}
      {!error && !busy && !items.length && <p className="usage-empty">还没有模型调用记录。</p>}

      {items.length > 0 && expanded && (
        <div className="usage-table-wrap">
          <table className="usage-table">
            <thead>
              <tr>
                <th>模型与状态</th>
                {showProject && <th>项目</th>}
                <th>时间</th>
                <th>用量（Token）与费用</th>
              </tr>
            </thead>
            <tbody>
              {items.map(row => {
                const group = modelGroups.find(item => item.provider === row.provider);
                const model = group?.models.find(item => item.id === row.model);
                const status = statuses[row.status] || row.status;
                return (
                  <tr key={row.id}>
                    <td className="usage-cell-model">
                      <div className="usage-item-head">
                        <strong>{model?.name || row.model}</strong>
                        <span data-status={status}>{status}</span>
                      </div>
                      <small>{group?.name || row.provider} · {row.keySource === "personal" ? "个人密钥" : row.keySource === "platform" ? "平台密钥" : "来源未知"}</small>
                      {row.failureKind && <small className="usage-fail-note">{failureReasons[row.failureKind] || "调用失败"}{row.upstreamStatus ? " · HTTP " + row.upstreamStatus : ""}</small>}
                      {row.jobId && <small title={row.jobId}>任务 {row.jobId.slice(0, 8)}</small>}
                    </td>
                    {showProject && (
                      <td className="usage-cell-project">
                        <a href={workspaceLink(row.projectId, row.threadId)}>
                          <Folder size={13} aria-hidden="true" />
                          <span>{row.projectTitle || "查看项目"}</span>
                        </a>
                      </td>
                    )}
                    <td className="usage-cell-time">
                      <time dateTime={row.createdAt}>{new Date(row.createdAt).toLocaleString("zh-CN")}</time>
                    </td>
                    <td className="usage-cell-tokens">
                      <div className="usage-tokens">
                        <span>输入 <b>{formatTokens(row.totalInputTokens ?? row.inputTokens)}</b></span>
                        <span>输出 <b>{formatTokens(row.outputTokens)}</b></span>
                        <span>缓存命中 <b>{formatTokens(row.cacheReadTokens)}</b></span>
                        <span>缓存写入 <b>{formatTokens(row.cacheWriteTokens)}</b></span>
                        <span className="usage-cost-chip">{costLabel(row)}</span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {busy && <p role="status" className="usage-status-line">正在读取调用记录…</p>}
      {cursor && expanded && (
        <button type="button" className="ws-outlined usage-more-btn" onClick={more} disabled={busy}>
          更多记录 <ChevronDown size={14} aria-hidden="true" />
        </button>
      )}
    </section>
  );
}

export function UsageRecords({ projectId, threadId, signedIn = true, controls }: UsageProps) {
  const heading = threadId ? "本对话调用记录" : projectId ? "本项目调用记录" : "模型调用记录";
  if (!signedIn) {
    const destination = projectId ? workspaceLink(projectId, threadId) : "/workspace?view=profile#usage";
    return (
      <section className="ws-box usage-panel" id="usage">
        <h2><Activity size={18} aria-hidden="true" />{heading}</h2>
        <AccountLink className="ws-link" mode="login" next={destination}>登录查看用量</AccountLink>
      </section>
    );
  }
  const query = new URLSearchParams();
  if (projectId) query.set("projectId", projectId);
  if (threadId) query.set("thread", threadId);
  const path = "/api/account/usage" + (query.size ? "?" + query : "");
  return (
    <RecordList
      path={path}
      heading={heading}
      controls={controls}
      showProject={!projectId}
      defaultCollapsed={!projectId && !threadId}
    />
  );
}
