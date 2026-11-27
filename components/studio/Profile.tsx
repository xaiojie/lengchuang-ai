"use client";
import { Check, CircleUserRound, Database, KeyRound, Pencil, Wallet, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { api, errorText } from "@/lib/browser-api";
type Profile = {
  account: {
    id: string;
    email: string;
    createdAt: string;
    displayName: string | null;
    hasKey: boolean;
  } | null;
  counts?: { projects: number; published: number; bytes: number };
};
export function ProfilePage({ onName }: { onName: (name: string) => void }) {
  const [info, setInfo] = useState<Profile | null>(null),
    [edit, setEdit] = useState(false),
    [name, setName] = useState(""),
    [key, setKey] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  useEffect(() => {
    const c = new AbortController();
    api<Profile>("/api/account/model", undefined, c.signal)
      .then(setInfo)
      .catch((ex) => {
        if (!c.signal.aborted) setError(errorText(ex));
      });
    return () => c.abort();
  }, []);
  async function save(data: Record<string, unknown>, success: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api("/api/account/model", data);
      setInfo(await api<Profile>("/api/account/model"));
      setNotice(success);
      if (typeof data.displayName === "string") {
        onName(data.displayName);
        setEdit(false);
      }
      setKey("");
    } catch (ex) {
      setError(errorText(ex));
    } finally {
      setBusy(false);
    }
  }
  const a = info?.account;
  function saveKey(e: FormEvent) {
    e.preventDefault();
    void save({ key }, "密钥已验证，下次生成将使用你的 DeepSeek 账户。");
  }
  return (
    <section className="ws-profile">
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
        <div className="ws-box">
          <CircleUserRound size={32} />
          <h2>保存你的项目和模型设置</h2>
          <p>登录后可以管理自己的密钥，也能在另一台设备继续对话。</p>
          <a className="ws-primary" href="/login?next=%2Fworkspace%3Fview%3Dprofile">
            登录账号
          </a>{" "}
          <a className="ws-link" href="/register?next=%2Fworkspace%3Fview%3Dprofile">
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
            <p>本机测试期间，平台测试密钥用于体验。正式充值开放后，这里将显示余额和扣费记录。</p>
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
            <p>
              {a.hasKey
                ? "已配置个人 DeepSeek 密钥，后续生成使用你自己的额度。"
                : "当前使用平台配置。你也可以接入自己的 DeepSeek 账户，按服务商实际用量计费。"}
            </p>
            <form className="ws-key-form" onSubmit={saveKey}>
              <label>
                DeepSeek API Key
                <input
                  type="password"
                  autoComplete="off"
                  value={key}
                  placeholder={a.hasKey ? "输入新密钥以替换" : "输入自己的 API Key"}
                  onChange={(e) => setKey(e.target.value)}
                />
              </label>
              <button className="ws-primary" disabled={!key.trim() || busy}>
                {busy ? "处理中…" : "验证并保存"}
              </button>
            </form>
            {a.hasKey && (
              <button
                className="ws-link"
                disabled={busy}
                onClick={() => void save({ remove: true }, "已切换至平台配置。")}
              >
                <X size={13} />
                移除个人密钥
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
