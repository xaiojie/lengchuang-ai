"use client";

import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Eye, EyeOff, ExternalLink } from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import { validDestination } from "@/lib/destination";
import { useBrandTheme } from "@/lib/local-preference";
import { Brand } from "./Brand";
import "./studio.css";

function destination() {
  const explicit = validDestination(new URLSearchParams(window.location.search).get("next"));
  if (explicit) return explicit;
  try { if (sessionStorage.getItem("lc-home-draft")) return "/"; } catch {}
  return "/workspace";
}

function listenNavigation(change: () => void) {
  window.addEventListener("popstate", change);
  return () => window.removeEventListener("popstate", change);
}

export function AccountScreen({ mode, initialNext, initialError }: { mode: "login" | "register"; initialNext: string; initialError: string }) {
  const registering = mode === "register";
  const { dark } = useBrandTheme();
  const next = useSyncExternalStore(listenNavigation, destination, () => initialNext);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);
  const lock = useRef(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    const data = new FormData(event.currentTarget);
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await api("/api/auth/" + mode, { email: data.get("email"), password: data.get("password") });
      window.location.replace(next);
    } catch (err) {
      setError(errorText(err));
      lock.current = false;
      setBusy(false);
    }
  }
  const other = registering ? "login" : "register";
  return <main className="account-page" data-theme={dark ? "dark" : "light"}>
    <header className="studio-nav"><Brand /><a className="quiet-link" href="/">返回首页 <ExternalLink size={15} /></a></header>
    <div className="account-grid">
      <aside className="account-art" aria-hidden="true" />
      <section className="account-panel">
        <div className="account-form-wrap">
          <h1>{registering ? "创建棱创AI账号" : "欢迎回来"}</h1>
          <p>{registering ? "用邮箱保存你的项目，随时回来继续创作。" : "登录棱创AI，继续你的网页项目。"}</p>
          <form method="post" action={"/auth/" + mode} onSubmit={submit} className="account-form">
            <input type="hidden" name="next" value={next} />
            <label htmlFor="email">邮箱</label>
            <input id="email" name="email" type="email" placeholder="you@example.com" autoComplete="email" inputMode="email" autoCapitalize="none" maxLength={254} required />
            <label htmlFor="password">密码</label>
            <div className="password-field"><input id="password" name="password" type={visible ? "text" : "password"}
              placeholder={registering ? "设置密码，至少 8 位" : "输入密码"}
              autoComplete={registering ? "new-password" : "current-password"}
              minLength={registering ? 8 : undefined} maxLength={128} required />
              <button type="button" title={visible ? "隐藏密码" : "显示密码"} aria-label={visible ? "隐藏密码" : "显示密码"} aria-pressed={visible} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={19} /> : <Eye size={19} />}</button>
            </div>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button type="submit" className="primary-button account-submit" disabled={busy}>{busy ? "正在提交…" : registering ? "注册并继续" : "登录"}</button>
          </form>
          <p className="switch-mode">{registering ? "已经有账号？" : "还没有账号？"} <a href={"/" + other + "?next=" + encodeURIComponent(next)}>{registering ? "去登录" : "注册账号"}</a></p>
        </div>
      </section>
    </div>
  </main>;
}
