"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Check, CircleAlert, LoaderCircle, Plus, Server, ShieldAlert, Terminal, Trash2 } from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import { withBasePath } from "@/lib/base-path";
import type { SshAuthType, SshHostSummary } from "@/lib/platform/ssh-hosts";

export function ProfileSshHosts() {
  const [loading, setLoading] = useState(true);
  const [enabled, setEnabled] = useState(false);
  const [allowSelfHost, setAllowSelfHost] = useState(false);
  const [hosts, setHosts] = useState<SshHostSummary[]>([]);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const [name, setName] = useState("");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("22");
  const [username, setUsername] = useState("root");
  const [authType, setAuthType] = useState<SshAuthType>("password");
  const [secret, setSecret] = useState("");
  const [passphrase, setPassphrase] = useState("");

  const loadHosts = useCallback(async () => {
    try {
      const res = await api<{ enabled: boolean; allowSelfHost?: boolean; hosts: SshHostSummary[] }>("/api/account/ssh-hosts");
      setEnabled(Boolean(res.enabled));
      setAllowSelfHost(Boolean(res.allowSelfHost));
      setHosts(res.hosts || []);
    } catch (err) {
      setFeedback({ kind: "error", text: errorText(err) });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHosts();
  }, [loadHosts]);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await api<{ host: SshHostSummary }>("/api/account/ssh-hosts", {
        name,
        host,
        port: Number(port) || 22,
        username,
        authType,
        secret,
        ...(authType === "private_key" && passphrase.trim() ? { passphrase } : {}),
      });
      setHosts((prev) => [res.host, ...prev.filter((h) => h.id !== res.host.id)]);
      setName("");
      setHost("");
      setPort("22");
      setUsername("root");
      setSecret("");
      setPassphrase("");
      setAdding(false);
      setFeedback({ kind: "success", text: `已加密保存外部主机「${res.host.name}」，Agent 可直接通过主机 ID 安全运维。` });
    } catch (err) {
      setFeedback({ kind: "error", text: errorText(err) });
    } finally {
      setSaving(false);
    }
  }

  async function handleTest(target: SshHostSummary) {
    if (testingId) return;
    setTestingId(target.id);
    setFeedback(null);
    try {
      const res = await api<{ ok: boolean; message: string; output?: string; durationMs: number }>(
        `/api/account/ssh-hosts/${encodeURIComponent(target.id)}`,
        {},
      );
      setFeedback({
        kind: res.ok ? "success" : "error",
        text: `${target.name}：${res.message}${res.output ? `（${res.output.replace(/\s+/g, " ").slice(0, 120)}）` : ""}`,
      });
      await loadHosts();
    } catch (err) {
      setFeedback({ kind: "error", text: `${target.name}：${errorText(err)}` });
      await loadHosts();
    } finally {
      setTestingId(null);
    }
  }

  async function handleDelete(target: SshHostSummary) {
    if (deletingId) return;
    setDeletingId(target.id);
    setFeedback(null);
    try {
      const resp = await fetch(withBasePath(`/api/account/ssh-hosts/${encodeURIComponent(target.id)}`), {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errBody?.error || `删除失败（HTTP ${resp.status}）`);
      }
      setHosts((prev) => prev.filter((h) => h.id !== target.id));
      setFeedback({ kind: "success", text: `已移除外部主机「${target.name}」。` });
    } catch (err) {
      setFeedback({ kind: "error", text: errorText(err) });
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <details className="profile-panel profile-ssh" id="ssh-hosts" open={enabled}>
      <summary>外部 SSH 主机托管（受控运维）</summary>
      <header className="profile-section-head">
        <h2>
          <span className="profile-icon">
            <Server size={18} aria-hidden="true" />
          </span>
          外部 SSH 主机
        </h2>
        {enabled ? (
          <button type="button" className="profile-text-action" onClick={() => setAdding((v) => !v)}>
            <Plus size={14} aria-hidden="true" />
            {adding ? "收起表单" : "添加外部主机"}
          </button>
        ) : (
          <span className="profile-key-count">需管理员授权</span>
        )}
      </header>

      {loading ? (
        <p className="profile-description">正在加载 SSH 权限与主机列表…</p>
      ) : !enabled ? (
        <div className="profile-ssh-locked">
          <ShieldAlert size={16} aria-hidden="true" />
          <p>
            当前账号暂未开通外部 SSH 运维权限。为保障服务器安全，该能力仅对管理员后台白名单授权的账号开放；且全站严禁通过 SSH 连接平台本机及内网地址。
          </p>
        </div>
      ) : (
        <>
          <p className="profile-description">
            {allowSelfHost
              ? "凭据采用 AES-256-GCM 加密存储，大模型不可见明文密码或私钥；当前账号已获管理员特别授权，允许托管外部主机及平台本机（每次命令留存审计日志）。"
              : "凭据采用 AES-256-GCM 加密存储，大模型不可见明文密码或私钥，仅可通过受控工具执行外部服务器部署与运维（默认拦截本机与内网地址，每次命令留存审计日志）。"}
          </p>

          {feedback && (
            <p className="profile-feedback" data-kind={feedback.kind} role={feedback.kind === "error" ? "alert" : "status"}>
              {feedback.kind === "error" ? <CircleAlert size={15} aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}
              {feedback.text}
            </p>
          )}

          {adding && (
            <form className="profile-ssh-form" onSubmit={handleSave}>
              <div className="profile-ssh-grid">
                <label>
                  <span>主机名称</span>
                  <input
                    required
                    maxLength={64}
                    placeholder="例如：生产测试机"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <label>
                  <span>{allowSelfHost ? "主机 IP 或域名（已授权含本机）" : "公网 IP 或域名"}</span>
                  <input
                    required
                    maxLength={255}
                    placeholder={allowSelfHost ? "支持公网 IP / 域名或本机 IP" : "严禁填写本机或内网 IP"}
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                  />
                </label>
                <label>
                  <span>端口</span>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                  />
                </label>
                <label>
                  <span>登录用户名</span>
                  <input
                    required
                    maxLength={64}
                    placeholder="root / ubuntu"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </label>
              </div>
              <div className="profile-ssh-auth">
                <label>
                  <span>认证方式</span>
                  <select value={authType} onChange={(e) => setAuthType(e.target.value as SshAuthType)}>
                    <option value="password">密码认证</option>
                    <option value="private_key">SSH 私钥认证（推荐）</option>
                  </select>
                </label>
                {authType === "private_key" ? (
                  <>
                    <label>
                      <span>私钥内容（PEM / OpenSSH 格式）</span>
                      <textarea
                        required
                        rows={4}
                        placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                        value={secret}
                        onChange={(e) => setSecret(e.target.value)}
                      />
                    </label>
                    <label>
                      <span>私钥口令（可选）</span>
                      <input
                        type="password"
                        placeholder="无口令请留空"
                        value={passphrase}
                        onChange={(e) => setPassphrase(e.target.value)}
                      />
                    </label>
                  </>
                ) : (
                  <label>
                    <span>登录密码（加密保存）</span>
                    <input
                      required
                      type="password"
                      placeholder="请输入外部主机 SSH 密码"
                      value={secret}
                      onChange={(e) => setSecret(e.target.value)}
                    />
                  </label>
                )}
              </div>
              <div className="profile-ssh-actions">
                <button type="submit" className="ws-primary" disabled={saving}>
                  {saving ? <LoaderCircle size={14} className="ws-spin" /> : <Check size={14} />}
                  {saving ? "校验并保存中…" : "保存主机"}
                </button>
                <button type="button" className="ws-outlined" onClick={() => setAdding(false)}>
                  取消
                </button>
              </div>
            </form>
          )}

          {hosts.length === 0 ? (
            <p className="profile-description">暂未添加外部 SSH 主机，点击右上角「添加外部主机」即可配置。</p>
          ) : (
            <ul className="profile-ssh-list">
              {hosts.map((h) => (
                <li key={h.id}>
                  <div className="profile-ssh-info">
                    <strong>
                      <Terminal size={14} aria-hidden="true" />
                      {h.name}
                    </strong>
                    <small>
                      {h.username}@{h.host}:{h.port} · {h.authType === "private_key" ? "私钥" : "密码"}
                      {h.lastStatus === "ok" ? " · 连接正常" : h.lastStatus === "error" ? " · 上次测试失败" : ""}
                    </small>
                  </div>
                  <div className="profile-ssh-row-btns">
                    <button
                      type="button"
                      className="ws-outlined"
                      disabled={testingId === h.id}
                      onClick={() => void handleTest(h)}
                    >
                      {testingId === h.id ? "测试中…" : "测试连接"}
                    </button>
                    <button
                      type="button"
                      className="ws-outlined"
                      disabled={deletingId === h.id}
                      onClick={() => void handleDelete(h)}
                      aria-label={`删除 ${h.name}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </details>
  );
}
