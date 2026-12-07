"use client";

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Eye, EyeOff, MailCheck, RefreshCw, ShieldCheck } from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import { withBasePath } from "@/lib/base-path";
import "./account-form.css";

export type AccountMode = "login" | "register";

export function accountHref(mode: AccountMode, next?: string) {
  return "/" + mode + (next ? "?next=" + encodeURIComponent(next) : "");
}

interface AuthPolicy {
  requireEmailVerify: boolean;
  requireCaptcha: boolean;
  onlyMainstreamEmail: boolean;
  blockDisposableEmail: boolean;
  mailReady: boolean;
  registerBonusCredits: number;
}

interface CaptchaData {
  token: string;
  svg: string;
  expiresInSeconds: number;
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
  const captchaId = useId();
  const emailCodeId = useId();

  const [email, setEmail] = useState("");
  const [captchaCode, setCaptchaCode] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState(initialError);

  const [policy, setPolicy] = useState<AuthPolicy | null>(null);
  const [captcha, setCaptcha] = useState<CaptchaData | null>(null);
  const [loadingCaptcha, setLoadingCaptcha] = useState(false);

  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  const loadChallenge = useCallback(async () => {
    setLoadingCaptcha(true);
    try {
      const res = await fetch(withBasePath("/api/auth/captcha"), {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as { policy?: AuthPolicy; captcha?: CaptchaData | null };
      if (data.policy) setPolicy(data.policy);
      setCaptcha(data.captcha ?? null);
      setCaptchaCode("");
    } catch {
      // ignore transient network errors
    } finally {
      setLoadingCaptcha(false);
    }
  }, []);

  useEffect(() => {
    if (!registering) return;
    let cancelled = false;
    (async () => {
      setLoadingCaptcha(true);
      try {
        const res = await fetch(withBasePath("/api/auth/captcha"), {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { policy?: AuthPolicy; captcha?: CaptchaData | null };
        if (cancelled) return;
        if (data.policy) setPolicy(data.policy);
        setCaptcha(data.captcha ?? null);
      } catch {
        // ignore
      } finally {
        if (!cancelled) setLoadingCaptcha(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [registering]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const requireEmailVerify = Boolean(registering && policy?.requireEmailVerify);
  const requireCaptcha = Boolean(registering && policy?.requireCaptcha);

  async function handleSendEmailCode() {
    if (sendingCode || cooldown > 0 || busy) return;
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmedEmail)) {
      setError("请先输入有效的邮箱地址。");
      return;
    }
    if (requireCaptcha && captchaCode.trim().length !== 4) {
      setError("请先输入 4 位图形验证码。");
      return;
    }

    setSendingCode(true);
    setError("");
    setNotice("");
    try {
      const res = await api<{ ok: boolean; cooldownSeconds?: number; expiresMinutes?: number }>(
        "/api/auth/send-code",
        {
          email: trimmedEmail,
          captchaToken: captcha?.token,
          captchaCode: captchaCode.trim(),
        },
      );
      setCooldown(res.cooldownSeconds || 60);
      setNotice(`验证码已发送至 ${trimmedEmail}，${res.expiresMinutes || 10} 分钟内有效（若未收到请查看垃圾箱）。`);
      // Refresh graphic captcha since the previous one was consumed
      if (requireCaptcha) {
        void loadChallenge();
      }
    } catch (err) {
      setError(errorText(err));
      if (requireCaptcha) {
        void loadChallenge();
      }
    } finally {
      setSendingCode(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const data = new FormData(event.currentTarget);
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError("");
    try {
      const payload: Record<string, unknown> = {
        email: data.get("email"),
        password: data.get("password"),
      };
      if (registering) {
        if (requireEmailVerify) {
          payload.emailCode = emailCode.trim();
        } else if (requireCaptcha) {
          payload.captchaToken = captcha?.token;
          payload.captchaCode = captchaCode.trim();
        }
      }
      const result = await api<{ user: { email: string } }>("/api/auth/" + mode, payload, request.signal);
      if (request.signal.aborted) return;
      if (onSuccess) onSuccess(result.user);
      else window.location.replace(withBasePath(next));
    } catch (err) {
      if (request.signal.aborted) return;
      setError(errorText(err));
      if (registering && !requireEmailVerify && requireCaptcha) {
        void loadChallenge();
      }
      pending.current = null;
      setBusy(false);
    }
  }

  return <div className="account-form-wrap">
    <Heading id={titleId}>{registering ? "创建棱创AI账号" : "欢迎回来"}</Heading>
    <p>
      {registering
        ? policy?.onlyMainstreamEmail
          ? "请使用常用主流邮箱（QQ、163、Gmail、Outlook 等）完成验证并保存你的项目。"
          : "用真实邮箱验证后保存你的项目，随时回来继续创作。"
        : "登录棱创AI，继续你的网页项目。"}
    </p>
    <form method="post" action={withBasePath("/auth/" + mode)} onSubmit={submit} className="account-form" aria-busy={busy}>
      <input type="hidden" name="next" value={next} />
      {captcha?.token && <input type="hidden" name="captchaToken" value={captcha.token} />}
      <label htmlFor={emailId}>邮箱</label>
      <input
        id={emailId}
        name="email"
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="you@example.com"
        autoComplete="email"
        inputMode="email"
        autoCapitalize="none"
        maxLength={254}
        required
      />

      {requireCaptcha && (
        <>
          <label htmlFor={captchaId}>
            <span className="account-label-inline">
              <ShieldCheck size={14} aria-hidden="true" />
              图形验证码
            </span>
          </label>
          <div className="account-verify-row">
            <input
              id={captchaId}
              name="captchaCode"
              type="text"
              value={captchaCode}
              onChange={(e) => setCaptchaCode(e.target.value.replace(/[^a-zA-Z0-9]/g, "").slice(0, 4))}
              placeholder={requireEmailVerify ? "发验证码前填写 4 位码" : "输入右侧 4 位验证码"}
              autoComplete="off"
              autoCapitalize="characters"
              maxLength={4}
              required={!requireEmailVerify}
            />
            <button
              type="button"
              className="account-captcha-btn"
              onClick={() => void loadChallenge()}
              disabled={loadingCaptcha || busy}
              title="点击刷新图形验证码"
              aria-label="刷新图形验证码"
            >
              {captcha?.svg ? (
                <span
                  className="account-captcha-svg"
                  // Server-generated deterministic SVG captcha (no user HTML)
                  dangerouslySetInnerHTML={{ __html: captcha.svg }}
                />
              ) : (
                <span className="account-captcha-loading">
                  <RefreshCw size={15} className={loadingCaptcha ? "account-spin" : ""} />
                </span>
              )}
            </button>
          </div>
        </>
      )}

      {requireEmailVerify && (
        <>
          <label htmlFor={emailCodeId}>
            <span className="account-label-inline">
              <MailCheck size={14} aria-hidden="true" />
              邮箱验证码
            </span>
          </label>
          <div className="account-verify-row">
            <input
              id={emailCodeId}
              name="emailCode"
              type="text"
              value={emailCode}
              onChange={(e) => setEmailCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="输入 6 位数字验证码"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              required
            />
            <button
              type="button"
              className="account-send-code-btn"
              disabled={sendingCode || cooldown > 0 || busy}
              onClick={() => void handleSendEmailCode()}
            >
              {sendingCode ? "发送中…" : cooldown > 0 ? `${cooldown}s 后重发` : "获取验证码"}
            </button>
          </div>
        </>
      )}

      <label htmlFor={passwordId}>密码</label>
      <div className="password-field">
        <input key={mode} id={passwordId} name="password" type={visible ? "text" : "password"}
          placeholder={registering ? "设置密码，至少 8 位" : "输入密码"}
          autoComplete={registering ? "new-password" : "current-password"}
          minLength={registering ? 8 : undefined} maxLength={128} required />
        <button type="button" title={visible ? "隐藏密码" : "显示密码"} aria-label={visible ? "隐藏密码" : "显示密码"}
          aria-pressed={visible} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={19} /> : <Eye size={19} />}</button>
      </div>
      {notice && <p className="form-notice" role="status">{notice}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <button type="submit" className="account-submit" disabled={busy}>{busy ? "正在提交…" : registering ? "验证并注册" : "登录"}</button>
    </form>
    <p className="switch-mode">{registering ? "已经有账号？" : "还没有账号？"} {onSwitch ? (
      <button type="button" disabled={busy} onClick={() => {
        setError("");
        setNotice("");
        setVisible(false);
        onSwitch(other);
      }}>{otherLabel}</button>
    ) : <a href={accountHref(other, next)}>{otherLabel}</a>}</p>
  </div>;
}
