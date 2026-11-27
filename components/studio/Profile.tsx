"use client";

import { Check, CircleUserRound, Database, KeyRound, Pencil, Wallet, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorText } from "@/lib/browser-api";
import { defaultSelection, modelGroups, type Provider } from "@/lib/models";
import { keySettingsLink } from "@/lib/destination";
import { UsageRecords } from "./UsageRecords";

type Profile = { account: { id: string; email: string; createdAt: string; displayName: string|null; keyProviders: Provider[] } | null;
  counts?: { projects: number; published: number; bytes: number }; };

export function ProfilePage({ onName, projects, initialProvider }: { onName: (name: string) => void; projects: {id:string;title:string}[]; initialProvider?: Provider }) {
  const [filter,setFilter] = useState("");
  const [info, setInfo] = useState<Profile|null>(null);
  const [edit, setEdit] = useState(false);
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [provider, setProvider] = useState(initialProvider ?? defaultSelection.provider);
  const accountReturn = "?next=" + encodeURIComponent(initialProvider ? keySettingsLink(initialProvider) : "/workspace?view=profile");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    api<Profile>("/api/account/model", undefined, abort.signal).then(setInfo)
      .catch(err => { if (!abort.signal.aborted) setError(errorText(err)); });
    return () => abort.abort();
  }, []);
  const loaded = Boolean(info);
  useEffect(() => {
    if (!loaded) return;
    function anchor() {
      const id = window.location.hash.slice(1);
      if (id === "keys" || id === "usage") document.getElementById(id)?.scrollIntoView({ block:"start" });
    }
    const frame = requestAnimationFrame(anchor);
    window.addEventListener("hashchange",anchor);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("hashchange",anchor); };
  }, [loaded]);
  async function save(data: Record<string, unknown>, success: string) {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await api("/api/account/model", data);
      setKey("");
      setInfo(await api<Profile>("/api/account/model"));
      if (typeof data.displayName === "string") { onName(data.displayName); setEdit(false); }
      setNotice(success);
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }
  const a = info?.account;
  const group = modelGroups.find(item => item.provider === provider)!;
  const hasKey = a?.keyProviders?.includes(provider) ?? false;
  return (<section className="ws-profile">
      <h1>个人中心</h1>
      {error && (
        <p role="alert" className="ws-error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="ws-success">
          <Check size={16} />
          {notice}
        </p>
      )}
      {!info ? (
        <p>正在读取账户…</p>
      ) : !a ? (
        <div className="ws-box" id="keys">
          <CircleUserRound size={32} />
          <h2>保存你的项目和模型设置</h2>
          <p>登录后可以管理自己的密钥，也能在另一台设备继续对话。</p>
          <a className="ws-primary" href={"/login" + accountReturn}>
            登录账号
          </a>{" "}
          <a className="ws-link" href={"/register" + accountReturn}>
            注册账号
          </a>
        </div>
      ) : (
        <>
          <div className="ws-box ws-id-card">
            <span className="ws-avatar big">{(a.displayName || a.email).slice(0, 1).toUpperCase()}</span>
            <div>
              <h2>{a.displayName || a.email.split("@")[0]}</h2>
              <p>{a.email}</p>
              <small>注册于 {new Date(a.createdAt).toLocaleDateString("zh-CN")}</small>
            </div>
            <button
              className="ws-outlined"
              onClick={() => {
                setName(a.displayName || a.email.split("@")[0]);
                setEdit(!edit);
              }}
            >
              <Pencil size={14} />
              编辑资料
            </button>
            {edit && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void save({ displayName: name.trim() }, "昵称已更新。");
                }}
              >
                <label>
                  昵称{" "}
                  <input required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
                </label>
                <button className="ws-primary" disabled={!name.trim() || busy}>
                  保存
                </button>
              </form>
            )}
          </div>
          <div className="ws-box">
            <h2>
              <Wallet /> 我的余额
            </h2>
            <p>在线充值尚未开放。使用个人密钥时，费用由对应供应商结算。每次调用的实际用量可在本页下方查看。</p>
            <a className="ws-link" href="/#pricing">
              查看价格与用量
            </a>
          </div>
          <div className="ws-box">
            <h2>
              <Database /> 项目与存储
            </h2>
            <div className="ws-stats">
              {[
                [info.counts?.projects || 0, "个项目"],
                [info.counts?.published || 0, "个已发布"],
                [Math.ceil((info.counts?.bytes || 0) / 1024), "KB 源码与历史版本"],
              ].map(([n, l]) => (
                <div key={l}>
                  <strong>{n}</strong>
                  <span>{l}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="ws-box" id="keys">
            <h2>
              <KeyRound /> 模型密钥
            </h2>
            <p>每家供应商单独管理密钥，后续调用优先使用对应的个人密钥。</p>
        <div className="provider-tabs" aria-label="密钥供应商">{modelGroups.map(item => <button key={item.provider} type="button" disabled={busy} aria-pressed={provider === item.provider}
          onClick={() => { if (provider !== item.provider) {setProvider(item.provider); setKey(""); setError(""); setNotice("");} }}>
          <b>{item.name}</b><small>{a.keyProviders?.includes(item.provider) ? "已配置" : "未设置"}</small></button>)}</div>
        <form className="ws-key-form" onSubmit={e => { e.preventDefault(); void save({provider,key:key.trim()},group.name + " 个人密钥已保存。"); }}>
          <label>{group.name} API Key<input required type="password" autoComplete="off" spellCheck={false} value={key} placeholder={hasKey ? "输入新的密钥以替换" : "输入此供应商的 API Key"} onChange={e => setKey(e.target.value)}/></label>
          <button className="ws-primary" disabled={!key.trim() || busy}>{busy ? "处理中…" : "验证并保存"}</button>
        </form>
        {hasKey && <button className="ws-link" disabled={busy} onClick={() => void save({remove:provider},group.name + " 个人密钥已移除。")}><X size={13}/>移除个人密钥</button>}
          </div>
          <div className="ws-usage-filter">
            <label>按项目查看用量 <select value={filter} onChange={e => setFilter(e.target.value)}>
              <option value="">全部项目</option>
              {projects.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
            </select></label>
          </div>
          <UsageRecords key={filter} projectId={filter || undefined}/>
        </>
      )}
    </section>
  );
}
