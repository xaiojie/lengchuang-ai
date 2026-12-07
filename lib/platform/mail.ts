import { randomBytes } from "node:crypto";
import net from "node:net";
import tls from "node:tls";
import { decryptProviderApiKey, type CommercialSettings } from "./commercial-config";
import { ApiError } from "./http";

export interface ResolvedMailConfig {
  provider: "smtp" | "resend";
  fromName: string;
  fromEmail: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPass: string;
  resendApiKey: string;
}

export async function resolveMailConfig(settings: CommercialSettings): Promise<ResolvedMailConfig> {
  const provider: "smtp" | "resend" =
    (settings.mailProvider || process.env.LC_MAIL_PROVIDER || "smtp").toLowerCase() === "resend"
      ? "resend"
      : "smtp";

  const [dbSmtpPass, dbResendKey] = await Promise.all([
    decryptProviderApiKey("mail:smtp", settings.mailSmtpPassEncrypted),
    decryptProviderApiKey("mail:resend", settings.mailResendApiKeyEncrypted),
  ]);

  const smtpHost = settings.mailSmtpHost || process.env.LC_SMTP_HOST?.trim() || "";
  const smtpPort = settings.mailSmtpPort || Number(process.env.LC_SMTP_PORT || 465) || 465;
  const smtpSecure =
    settings.mailSmtpHost
      ? settings.mailSmtpSecure
      : process.env.LC_SMTP_SECURE
        ? process.env.LC_SMTP_SECURE !== "false"
        : smtpPort === 465;
  const smtpUser = settings.mailSmtpUser || process.env.LC_SMTP_USER?.trim() || "";
  const smtpPass = dbSmtpPass || process.env.LC_SMTP_PASS?.trim() || "";
  const resendApiKey = dbResendKey || process.env.LC_RESEND_API_KEY?.trim() || "";

  const fromName = settings.mailFromName || process.env.LC_MAIL_FROM_NAME?.trim() || "棱创AI";
  const fromEmail =
    settings.mailFromEmail ||
    process.env.LC_MAIL_FROM_EMAIL?.trim() ||
    (provider === "smtp" ? smtpUser : "");

  return {
    provider,
    fromName,
    fromEmail,
    smtpHost,
    smtpPort,
    smtpSecure,
    smtpUser,
    smtpPass,
    resendApiKey,
  };
}

export function isMailConfigReady(cfg: ResolvedMailConfig): boolean {
  if (!cfg.fromEmail) return false;
  if (cfg.provider === "resend") {
    return Boolean(cfg.resendApiKey);
  }
  return Boolean(cfg.smtpHost && cfg.smtpUser && cfg.smtpPass);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function encodeMimeWord(text: string): string {
  return `=?UTF-8?B?${Buffer.from(text, "utf8").toString("base64")}?=`;
}

function wrapBase64(text: string): string {
  const b64 = Buffer.from(text, "utf8").toString("base64");
  return b64.replace(/.{1,76}/g, "$&\r\n").trimEnd();
}

function sanitizeHeaderAddr(addr: string): string {
  return addr.replace(/[\r\n<>]/g, "").trim();
}

function buildVerificationEmailHtml(params: {
  brandName: string;
  code: string;
  expiresMinutes: number;
  isTest?: boolean;
}): { subject: string; html: string; text: string } {
  const brand = escapeHtml(params.brandName);
  const code = escapeHtml(params.code);
  const title = params.isTest ? "发信配置测试邮件" : "邮箱验证码";
  const subject = params.isTest
    ? `【${params.brandName}】发信服务测试成功`
    : `【${params.brandName}】您的注册验证码：${params.code}`;

  const text = params.isTest
    ? `${params.brandName} 邮件发信通道测试成功，示例验证码：${params.code}。`
    : `欢迎注册 ${params.brandName}！您的邮箱验证码是：${params.code}，${params.expiresMinutes} 分钟内有效。如非本人操作，请忽略此邮件。`;

  const html = `<!doctype html>
<html lang="zh-CN">
<body style="margin:0;padding:32px 16px;background:#f4f6fb;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;color:#111827;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:16px;border:1px solid #e5e7eb;overflow:hidden;box-shadow:0 12px 32px rgba(15,23,42,0.06);">
    <div style="padding:24px 28px;background:linear-gradient(135deg,#312e81 0%,#4f46e5 100%);color:#ffffff;">
      <div style="font-size:18px;font-weight:700;letter-spacing:0.5px;">${brand}</div>
      <div style="margin-top:4px;font-size:13px;opacity:0.86;">${title}</div>
    </div>
    <div style="padding:28px;">
      <p style="margin:0 0 14px;font-size:15px;line-height:1.7;color:#374151;">
        ${params.isTest ? "恭喜！您刚刚在管理后台配置的邮件发信服务已成功连通，可正常发送注册验证码邮件。" : `感谢选择 ${brand}，请使用下方 6 位验证码完成账号注册：`}
      </p>
      <div style="margin:22px 0;padding:18px 20px;border-radius:12px;background:#f5f3ff;border:1px dashed #818cf8;text-align:center;">
        <span style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:32px;font-weight:800;letter-spacing:8px;color:#312e81;">${code}</span>
      </div>
      <p style="margin:0;font-size:13px;line-height:1.65;color:#6b7280;">
        验证码将在 <strong>${params.expiresMinutes} 分钟</strong>后失效，且仅限本人本次操作使用，请勿泄露给他人。如非本人发起，请直接忽略本邮件。
      </p>
    </div>
    <div style="padding:14px 28px;background:#f9fafb;border-top:1px solid #f3f4f6;font-size:12px;color:#9ca3af;">
      本邮件由 ${brand} 系统自动发送，请勿直接回复。
    </div>
  </div>
</body>
</html>`;

  return { subject, html, text };
}

class SmtpLineReader {
  private buffer = "";
  private socket: net.Socket | tls.TLSSocket;
  private waiters: Array<{
    resolve: (res: { code: number; lines: string[] }) => void;
    reject: (err: Error) => void;
    lines: string[];
  }> = [];
  private closedError: Error | null = null;
  private onDataBound: (chunk: Buffer) => void;
  private onErrorBound: (err: Error) => void;
  private onCloseBound: () => void;

  constructor(socket: net.Socket | tls.TLSSocket) {
    this.socket = socket;
    this.onDataBound = (chunk) => this.handleData(chunk);
    this.onErrorBound = (err) => this.failAll(err);
    this.onCloseBound = () => this.failAll(new Error("SMTP 连接意外中断"));
    this.attach(socket);
  }

  attach(socket: net.Socket | tls.TLSSocket) {
    this.socket = socket;
    this.buffer = "";
    socket.on("data", this.onDataBound);
    socket.on("error", this.onErrorBound);
    socket.on("close", this.onCloseBound);
  }

  detach() {
    this.socket.off("data", this.onDataBound);
    this.socket.off("error", this.onErrorBound);
    this.socket.off("close", this.onCloseBound);
  }

  private failAll(err: Error) {
    if (this.closedError) return;
    this.closedError = err;
    while (this.waiters.length) {
      this.waiters.shift()!.reject(err);
    }
  }

  private handleData(chunk: Buffer) {
    this.buffer += chunk.toString("utf8");
    let idx: number;
    while ((idx = this.buffer.indexOf("\n")) !== -1) {
      const line = this.buffer.slice(0, idx).replace(/\r$/, "");
      this.buffer = this.buffer.slice(idx + 1);
      const current = this.waiters[0];
      if (!current) continue;
      current.lines.push(line);
      // Multi-line SMTP responses have '-' after 3-digit code; final line has ' ' or ends after code
      const match = /^(\d{3})([ -]|$)/.exec(line);
      if (match && match[2] !== "-") {
        this.waiters.shift();
        current.resolve({ code: Number(match[1]), lines: current.lines });
      }
    }
  }

  nextResponse(timeoutMs = 12_000): Promise<{ code: number; lines: string[] }> {
    if (this.closedError) return Promise.reject(this.closedError);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.indexOf(entry);
        if (idx !== -1) this.waiters.splice(idx, 1);
        reject(new Error("SMTP 服务器响应超时"));
      }, timeoutMs);
      const entry = {
        lines: [] as string[],
        resolve: (res: { code: number; lines: string[] }) => {
          clearTimeout(timer);
          resolve(res);
        },
        reject: (err: Error) => {
          clearTimeout(timer);
          reject(err);
        },
      };
      this.waiters.push(entry);
    });
  }

  async command(cmd: string, expectedCodes: number[]): Promise<{ code: number; lines: string[] }> {
    const responsePromise = this.nextResponse();
    this.socket.write(`${cmd}\r\n`, "utf8");
    const res = await responsePromise;
    if (!expectedCodes.includes(res.code)) {
      throw new Error(`SMTP ${res.code}: ${res.lines.join(" | ").slice(0, 180)}`);
    }
    return res;
  }
}

async function sendViaSmtp(
  cfg: ResolvedMailConfig,
  payload: { to: string; subject: string; html: string; text: string },
): Promise<void> {
  const fromEmail = sanitizeHeaderAddr(cfg.fromEmail);
  const toEmail = sanitizeHeaderAddr(payload.to);
  const ehloHost = fromEmail.split("@")[1] || "prism-ai.cn";

  let socket: net.Socket | tls.TLSSocket = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("连接 SMTP 服务器超时")), 10_000);
    const onConnect = () => {
      clearTimeout(timer);
      s.off("error", onErr);
      resolve(s);
    };
    const onErr = (err: Error) => {
      clearTimeout(timer);
      reject(err);
    };
    const s = cfg.smtpSecure
      ? tls.connect({ host: cfg.smtpHost, port: cfg.smtpPort, servername: cfg.smtpHost }, onConnect)
      : net.connect({ host: cfg.smtpHost, port: cfg.smtpPort }, onConnect);
    s.once("error", onErr);
  });

  const reader = new SmtpLineReader(socket);
  try {
    const banner = await reader.nextResponse();
    if (banner.code !== 220) {
      throw new Error(`SMTP 握手失败 (${banner.code}): ${banner.lines.join(" ")}`);
    }

    let ehlo = await reader.command(`EHLO ${ehloHost}`, [250]);

    if (!cfg.smtpSecure && ehlo.lines.some((line) => /\bSTARTTLS\b/i.test(line))) {
      await reader.command("STARTTLS", [220]);
      reader.detach();
      socket = await new Promise<tls.TLSSocket>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("SMTP STARTTLS 升级超时")), 10_000);
        const tlsSock = tls.connect({ socket, servername: cfg.smtpHost }, () => {
          clearTimeout(timer);
          tlsSock.off("error", onErr);
          resolve(tlsSock);
        });
        const onErr = (err: Error) => {
          clearTimeout(timer);
          reject(err);
        };
        tlsSock.once("error", onErr);
      });
      reader.attach(socket);
      ehlo = await reader.command(`EHLO ${ehloHost}`, [250]);
    }

    const authLine = ehlo.lines.find((line) => /\bAUTH\b/i.test(line)) || "";
    if (/\bPLAIN\b/i.test(authLine) && !/\bLOGIN\b/i.test(authLine)) {
      const token = Buffer.from(`\u0000${cfg.smtpUser}\u0000${cfg.smtpPass}`, "utf8").toString("base64");
      await reader.command(`AUTH PLAIN ${token}`, [235]);
    } else {
      await reader.command("AUTH LOGIN", [334]);
      await reader.command(Buffer.from(cfg.smtpUser, "utf8").toString("base64"), [334]);
      await reader.command(Buffer.from(cfg.smtpPass, "utf8").toString("base64"), [235]);
    }

    await reader.command(`MAIL FROM:<${fromEmail}>`, [250]);
    await reader.command(`RCPT TO:<${toEmail}>`, [250, 251]);
    await reader.command("DATA", [354]);

    const boundary = `lc_${randomBytes(12).toString("hex")}`;
    const msgId = `<${randomBytes(12).toString("hex")}@${ehloHost}>`;
    const fromFormatted = cfg.fromName ? `${encodeMimeWord(cfg.fromName)} <${fromEmail}>` : `<${fromEmail}>`;

    const mime = [
      `From: ${fromFormatted}`,
      `To: <${toEmail}>`,
      `Subject: ${encodeMimeWord(payload.subject)}`,
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: ${msgId}`,
      `MIME-Version: 1.0`,
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      ``,
      `--${boundary}`,
      `Content-Type: text/plain; charset=UTF-8`,
      `Content-Transfer-Encoding: base64`,
      ``,
      wrapBase64(payload.text),
      `--${boundary}`,
      `Content-Type: text/html; charset=UTF-8`,
      `Content-Transfer-Encoding: base64`,
      ``,
      wrapBase64(payload.html),
      `--${boundary}--`,
      ``,
    ].join("\r\n");

    const dataResPromise = reader.nextResponse(15_000);
    socket.write(`${mime}\r\n.\r\n`, "utf8");
    const dataRes = await dataResPromise;
    if (dataRes.code !== 250) {
      throw new Error(`SMTP DATA 被拒 (${dataRes.code}): ${dataRes.lines.join(" ")}`);
    }

    await reader.command("QUIT", [221, 250]).catch(() => {});
  } finally {
    reader.detach();
    socket.destroy();
  }
}

async function deliverEmail(
  cfg: ResolvedMailConfig,
  payload: { to: string; subject: string; html: string; text: string },
): Promise<void> {
  if (!isMailConfigReady(cfg)) {
    throw new ApiError(
      503,
      "系统尚未完成邮件发信配置，请联系管理员在管理后台「全局计费与系统参数」配置 SMTP 或 Resend 后重试。",
    );
  }

  if (cfg.provider === "resend") {
    const fromHeader = cfg.fromName
      ? `"${cfg.fromName.replace(/"/g, "")}" <${sanitizeHeaderAddr(cfg.fromEmail)}>`
      : sanitizeHeaderAddr(cfg.fromEmail);
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromHeader,
        to: [sanitizeHeaderAddr(payload.to)],
        subject: payload.subject,
        html: payload.html,
        text: payload.text,
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new ApiError(502, `Resend 发信失败（HTTP ${res.status}）：${body.slice(0, 180) || res.statusText}`);
    }
    return;
  }

  try {
    await sendViaSmtp(cfg, payload);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new ApiError(502, `SMTP 发信失败：${msg.slice(0, 180)}`);
  }
}

export async function sendVerificationCodeEmail(
  settings: CommercialSettings,
  params: { to: string; code: string; expiresMinutes?: number },
): Promise<void> {
  const cfg = await resolveMailConfig(settings);
  const content = buildVerificationEmailHtml({
    brandName: cfg.fromName,
    code: params.code,
    expiresMinutes: params.expiresMinutes ?? 10,
  });
  await deliverEmail(cfg, { to: params.to, ...content });
}

export async function sendTestMail(
  settings: CommercialSettings,
  to: string,
): Promise<{ provider: string; from: string }> {
  const cfg = await resolveMailConfig(settings);
  const content = buildVerificationEmailHtml({
    brandName: cfg.fromName,
    code: "884216",
    expiresMinutes: 10,
    isTest: true,
  });
  await deliverEmail(cfg, { to, ...content });
  return { provider: cfg.provider, from: cfg.fromEmail };
}
