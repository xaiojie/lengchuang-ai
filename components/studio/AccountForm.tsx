"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import { withBasePath } from "@/lib/base-path";
import "./account-form.css";

export type AccountMode = "login" | "register";

export function accountHref(mode: AccountMode, next?: string) {
  return "/" + mode + (next ? "?next=" + encodeURIComponent(next) : "");
}

type Props = {
  mode: AccountMode;
  next: string;
  initialError?: string;
  titleId?: string;
  onSwitch?: (mode: AccountMode) => void;
  onSuccess?: (user: { email: string }) => void;
};

export function AccountForm({ mode, next, initialError = "", titleId, onSwitch, onSuccess }: Props) {
  const registering = mode === "register";
  const Heading = onSwitch ? "h2" : "h1";
  const other = registering ? "login" : "register";
  const otherLabel = registering ? "去登录" : "注册账号";
  const emailId = useId();
  const passwordId = useId();
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const data = new FormData(event.currentTarget);
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ user: { email: string } }>("/api/auth/" + mode,
        { email: data.get("email"), password: data.get("password") }, request.signal);
      if (request.signal.aborted) return;
      if (onSuccess) onSuccess(result.user);
      else window.location.replace(withBasePath(next));
    } catch (err) {
      if (request.signal.aborted) return;
      setError(errorText(err));
      pending.current = null;
      setBusy(false);
    }
  }

  return <div className="account-form-wrap">
    <Heading id={titleId}>{registering ? "创建棱创AI账号" : "欢迎回来"}</Heading>
    <p>{registering ? "用邮箱保存你的项目，随时回来继续创作。" : "登录棱创AI，继续你的网页项目。"}</p>
    <form method="post" action={withBasePath("/auth/" + mode)} onSubmit={submit} className="account-form" aria-busy={busy}>
      <input type="hidden" name="next" value={next} />
      <label htmlFor={emailId}>邮箱</label>
      <input id={emailId} name="email" type="email" placeholder="you@example.com" autoComplete="email"
        inputMode="email" autoCapitalize="none" maxLength={254} required />
      <label htmlFor={passwordId}>密码</label>
      <div className="password-field">
        <input key={mode} id={passwordId} name="password" type={visible ? "text" : "password"}
          placeholder={registering ? "设置密码，至少 8 位" : "输入密码"}
          autoComplete={registering ? "new-password" : "current-password"}
          minLength={registering ? 8 : undefined} maxLength={128} required />
        <button type="button" title={visible ? "隐藏密码" : "显示密码"} aria-label={visible ? "隐藏密码" : "显示密码"}
          aria-pressed={visible} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={19} /> : <Eye size={19} />}</button>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button type="submit" className="account-submit" disabled={busy}>{busy ? "正在提交…" : registering ? "注册并继续" : "登录"}</button>
    </form>
    <p className="switch-mode">{registering ? "已经有账号？" : "还没有账号？"} {onSwitch ? (
      <button type="button" disabled={busy} onClick={() => {
        setError("");
        setVisible(false);
        onSwitch(other);
      }}>{otherLabel}</button>
    ) : <a href={accountHref(other, next)}>{otherLabel}</a>}</p>
  </div>;
}
