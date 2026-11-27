"use client";

import { useEffect, useState } from "react";
import { Activity, ChevronDown } from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import { modelGroups, type Provider } from "@/lib/models";
import { workspaceLink } from "./thread-state";

type Usage = { id: string; jobId?: string | null; projectId: string; projectTitle: string; threadId?: string; provider: Provider; model: string;
  keySource: "personal" | "platform" | null; status: string; inputTokens: number|null; outputTokens: number|null; createdAt: string;
  failureKind?: string | null; upstreamStatus?: number | null };
type Page = { usage: Usage[]; nextCursor: string | null };
const digits = new Intl.NumberFormat("zh-CN");
const statuses: Record<string, string> = { queued: "排队中", running: "进行中", pending: "进行中", success: "成功", succeeded: "成功", completed:"成功", failed: "失败", failure: "失败", error: "失败", aborted: "已中止" };
const failureReasons: Record<string,string> = {rate_limit:"供应商限流", credentials:"供应商拒绝了密钥", credit:"供应商账户额度不足",
  network:"无法连接供应商", provider:"供应商返回错误", response:"供应商响应异常", cancelled:"请求已取消"};
function formatTokens(tokens: number|null) { return typeof tokens === "number" ? digits.format(tokens) : "未知"; }

export function UsageRecords({ projectId, threadId, signedIn = true }: { projectId?: string; threadId?: string; signedIn?: boolean }) {
  const [items, setItems] = useState<Usage[]>([]);
  const [cursor, setCursor] = useState<string|null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const query = new URLSearchParams();
  if (projectId) query.set("projectId", projectId);
  if (threadId) query.set("thread", threadId);
  const path = "/api/account/usage" + (query.size ? "?" + query : "");
  useEffect(() => {
    if (!signedIn) return;
    const abort = new AbortController();
    api<Page>(path, undefined, abort.signal).then(data => {
      if (abort.signal.aborted) return;
      setItems(data.usage); setCursor(data.nextCursor);
    }).catch(err => { if (!abort.signal.aborted) setError(errorText(err)); })
      .finally(() => { if (!abort.signal.aborted) setBusy(false); });
    return () => abort.abort();
  }, [path, signedIn, refresh]);
  async function more() {
    if (!cursor || busy) return;
    setError(""); setBusy(true);
    try {
      const data = await api<Page>(path + (projectId ? "&" : "?") + "cursor=" + encodeURIComponent(cursor));
      setItems(previous => {
        const seen = new Set(previous.map(row => row.id));
        return [...previous,...data.usage.filter(row => !seen.has(row.id))];
      }); setCursor(data.nextCursor);
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }
  return <section className="ws-box usage-panel" id="usage">
    <div className="usage-head"><h2><Activity size={18}/> {threadId ? "本对话调用记录" : projectId ? "本项目调用记录" : "模型调用记录"}</h2>
      {signedIn && <button type="button" className="ws-link" disabled={busy} onClick={() => { setBusy(true); setError(""); setRefresh(value => value+1); }}>刷新</button>}</div>
    <p>每一行对应一次上游调用。输入和输出均以 token 计，供应商未返回时显示“未知”。</p>
    {!signedIn ? <a className="ws-link" href={"/login?next=" + encodeURIComponent(projectId ? workspaceLink(projectId, threadId) : "/workspace?view=profile")}>登录查看用量</a> :
      <>{error && <p className="ws-error" role="alert">{error}</p>}
      {!error && !busy && !items.length && <p className="usage-empty">还没有模型调用记录。</p>}
      {items.length > 0 && <ul className="usage-list">{items.map(row => {
        const group = modelGroups.find(item => item.provider === row.provider);
        const model = group?.models.find(item => item.id === row.model);
        return <li key={row.id}><div className="usage-item-head"><strong>{model?.name || row.model}</strong>
          <span>{statuses[row.status] || row.status}</span></div>
          <small>{group?.name || row.provider} · {row.keySource === "personal" ? "个人密钥" : row.keySource === "platform" ? "平台密钥" : "来源未知"} · {new Date(row.createdAt).toLocaleString("zh-CN")}</small>
          {row.failureKind && <small>{failureReasons[row.failureKind] || "调用失败"}{row.upstreamStatus ? " · HTTP " + row.upstreamStatus : ""}</small>}
          {row.jobId && <small title={row.jobId}>任务 {row.jobId.slice(0,8)}</small>}
          {!projectId && <a href={workspaceLink(row.projectId, row.threadId)}>{row.projectTitle || "查看项目"}</a>}
          <div className="usage-tokens"><span>输入 <b>{formatTokens(row.inputTokens)}</b></span><span>输出 <b>{formatTokens(row.outputTokens)}</b></span></div></li>;
      })}</ul>}
      {busy && <p role="status">正在读取调用记录…</p>}
      {cursor && <button type="button" className="ws-outlined" onClick={more} disabled={busy}>更多记录 <ChevronDown size={14}/></button>}</>}
  </section>;
}
