import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { PlatformDatabase } from "@/db";
import { ApiError } from "./http";

const CAPTCHA_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CAPTCHA_TTL_MS = 5 * 60 * 1_000;

let fallbackRuntimeSecret: string | null = null;

function captchaSecret(): string {
  const configured = process.env.DSH_PROJECT_SECRET?.trim() || process.env.LC_CAPTCHA_SECRET?.trim();
  if (configured && configured.length >= 16) return configured;
  if (!fallbackRuntimeSecret) {
    fallbackRuntimeSecret = randomBytes(32).toString("hex");
  }
  return fallbackRuntimeSecret;
}

function answerHash(nonce: string, normalizedCode: string): string {
  return createHash("sha256")
    .update(`lc-captcha:${nonce}:${normalizedCode}:${captchaSecret()}`)
    .digest("hex");
}

function signPayload(payloadB64: string): string {
  return createHmac("sha256", `lc-captcha-sig:${captchaSecret()}`)
    .update(payloadB64)
    .digest("base64url");
}

function buildCaptchaSvg(code: string): string {
  const width = 136;
  const height = 46;
  const palette = ["#4f46e5", "#7c3aed", "#0284c7", "#0d9488", "#db2777", "#d97706"];

  const lines: string[] = [];
  for (let i = 0; i < 4; i++) {
    const x1 = randomInt(4, 24);
    const y1 = randomInt(6, height - 6);
    const cx = randomInt(40, width - 40);
    const cy = randomInt(4, height - 4);
    const x2 = randomInt(width - 24, width - 4);
    const y2 = randomInt(6, height - 6);
    const color = palette[randomInt(0, palette.length)];
    lines.push(
      `<path d="M${x1} ${y1} Q${cx} ${cy} ${x2} ${y2}" fill="none" stroke="${color}" stroke-opacity="0.32" stroke-width="1.5" stroke-linecap="round"/>`,
    );
  }

  const dots: string[] = [];
  for (let i = 0; i < 18; i++) {
    const cx = randomInt(4, width - 4);
    const cy = randomInt(4, height - 4);
    const r = (randomInt(8, 18) / 10).toFixed(1);
    const color = palette[randomInt(0, palette.length)];
    dots.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" fill-opacity="0.28"/>`);
  }

  const chars: string[] = [];
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    const x = 18 + i * 28 + randomInt(-2, 3);
    const y = 31 + randomInt(-3, 4);
    const rotate = randomInt(-18, 19);
    const fontSize = randomInt(23, 27);
    const color = palette[randomInt(0, palette.length)];
    chars.push(
      `<text x="${x}" y="${y}" fill="${color}" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="${fontSize}" font-weight="800" transform="rotate(${rotate} ${x} ${y})">${ch}</text>`,
    );
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="图形验证码">`,
    `<rect width="${width}" height="${height}" rx="8" fill="#f4f5fb"/>`,
    ...lines,
    ...dots,
    ...chars,
    `</svg>`,
  ].join("");
}

export interface CaptchaChallenge {
  token: string;
  svg: string;
  expiresInSeconds: number;
}

export function createCaptchaChallenge(): CaptchaChallenge {
  let code = "";
  for (let i = 0; i < 4; i++) {
    code += CAPTCHA_ALPHABET[randomInt(0, CAPTCHA_ALPHABET.length)];
  }
  const nonce = randomBytes(12).toString("hex");
  const exp = Date.now() + CAPTCHA_TTL_MS;
  const payloadB64 = Buffer.from(
    JSON.stringify({ n: nonce, e: exp, h: answerHash(nonce, code) }),
    "utf8",
  ).toString("base64url");
  const sig = signPayload(payloadB64);
  return {
    token: `${payloadB64}.${sig}`,
    svg: buildCaptchaSvg(code),
    expiresInSeconds: Math.floor(CAPTCHA_TTL_MS / 1000),
  };
}

export async function verifyAndConsumeCaptcha(
  db: PlatformDatabase,
  token: unknown,
  inputCode: unknown,
): Promise<void> {
  if (typeof token !== "string" || !token.includes(".") || typeof inputCode !== "string") {
    throw new ApiError(400, "请输入正确的图形验证码。");
  }
  const normalized = inputCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(normalized)) {
    throw new ApiError(400, "图形验证码格式不正确，请重新输入。");
  }

  const dotIdx = token.indexOf(".");
  const payloadB64 = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  const expectedSig = signPayload(payloadB64);
  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    throw new ApiError(400, "图形验证码无效，请点击图片刷新。");
  }

  let parsed: { n?: string; e?: number; h?: string };
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
      n?: string;
      e?: number;
      h?: string;
    };
  } catch {
    throw new ApiError(400, "图形验证码无效，请点击图片刷新。");
  }

  const now = Date.now();
  if (!parsed.n || !parsed.h || !parsed.e || parsed.e < now) {
    throw new ApiError(400, "图形验证码已过期，请点击图片刷新。");
  }

  const actualHash = answerHash(parsed.n, normalized);
  const aBuf = Buffer.from(actualHash, "utf8");
  const hBuf = Buffer.from(parsed.h, "utf8");
  if (aBuf.length !== hBuf.length || !timingSafeEqual(aBuf, hBuf)) {
    throw new ApiError(400, "图形验证码不正确，请重新输入。");
  }

  // One-time replay guard stored in auth_limits (cleans up automatically when expired)
  const key = `cap:${parsed.n}`;
  const inserted = await db
    .prepare(
      `INSERT INTO auth_limits (\`key\`, attempts, expires_at) VALUES (?, 1, ?)
       ON DUPLICATE KEY UPDATE attempts = attempts`,
    )
    .bind(key, parsed.e + 60_000)
    .run();
  if (inserted.meta.changes === 0) {
    throw new ApiError(400, "图形验证码已被使用，请点击图片刷新。");
  }
}
