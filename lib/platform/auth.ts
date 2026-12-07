import { randomInt, timingSafeEqual } from "node:crypto";
import { isDuplicateKey, type PlatformDatabase } from "@/db";
import { verifyAndConsumeCaptcha } from "./captcha";
import { getCommercialConfig } from "./commercial-config";
import {
  evaluateRegistrationRisk,
  extractClientIp,
  validateRegistrationEmailPolicy,
} from "./email-risk";
import { ApiError, readObject, reply } from "./http";
import { isMailConfigReady, resolveMailConfig, sendVerificationCodeEmail } from "./mail";
import { clearSessionCookie, digest, hex, makeSession, requestTokenHash } from "./sessions";
import { ensureWalletTx, isCommercialSchemaMissing } from "./wallet";

const iterations = 100_000;
const algorithm = "pbkdf2-sha256";
const dummyHash = [algorithm, iterations, "00".repeat(16), "00".repeat(32)].join("$");

const EMAIL_CODE_TTL_MS = 10 * 60 * 1_000;
const EMAIL_CODE_COOLDOWN_MS = 60 * 1_000;
const EMAIL_CODE_MAX_ATTEMPTS = 5;
const EMAIL_CODE_PER_EMAIL_DAILY = 5;
const EMAIL_CODE_PER_IP_HOURLY = 10;

async function passwordDigest(password: string, salt: Uint8Array<ArrayBuffer>) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256,
  );
  return hex(bits);
}

async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return [algorithm, iterations, hex(salt), await passwordDigest(password, salt)].join("$");
}

async function matchesPassword(password: string, stored: string): Promise<boolean> {
  const [name, cost, saltHex, expected] = stored.split("$");
  if (name !== algorithm || cost !== String(iterations)
    || !/^[0-9a-f]{32}$/.test(saltHex ?? "") || !/^[0-9a-f]{64}$/.test(expected ?? "")) {
    return false;
  }
  const salt = Uint8Array.from(saltHex.match(/../g)!, (pair) => parseInt(pair, 16));
  const actual = await passwordDigest(password, salt);
  let difference = 0;
  for (let i = 0; i < actual.length; i++) {
    difference |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return difference === 0;
}

async function hashVerificationCode(email: string, code: string): Promise<string> {
  const pepper = process.env.DSH_PROJECT_SECRET?.trim() || "lc-evc-pepper";
  return digest(`evc:v1:${email}:${code}:${pepper}`);
}

function safeHashEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

async function limitAttempts(db: PlatformDatabase, request: Request, email: string): Promise<{ ipHash: string }> {
  const now = Date.now();
  const expires = now + 15 * 60 * 1_000;
  const address = extractClientIp(request);
  const [ipKey, emailKey] = await Promise.all([digest(address), digest(email)]);
  const allowed = await db.transaction(async (tx) => {
    const take = async (key: string, maximum: number) => {
      const result = await tx.prepare(`
        INSERT INTO auth_limits (\`key\`, attempts, expires_at) VALUES (?, 1, ?)
        ON DUPLICATE KEY UPDATE
          attempts = CASE WHEN expires_at <= ? THEN 1 WHEN attempts < ? THEN attempts + 1 ELSE attempts END,
          expires_at = CASE WHEN expires_at <= ? THEN ? ELSE expires_at END`)
        .bind(key, expires, now, maximum, now, expires).run();
      return result.meta.changes > 0;
    };
    // Keep charging network attempts when the per-email quota has been reached.
    const accepted = await take(`ip:${ipKey}`, 60) && await take(`email:${emailKey}`, 12);
    await tx.prepare("DELETE FROM auth_limits WHERE expires_at <= ? LIMIT 128").bind(now).run();
    return accepted;
  });
  if (!allowed) throw new ApiError(429, "尝试次数过多，请在 15 分钟后再试。");
  return { ipHash: ipKey };
}

export async function getPublicAuthPolicy(db: PlatformDatabase) {
  const config = await getCommercialConfig(db);
  const mailCfg = await resolveMailConfig(config.settings);
  return {
    requireEmailVerify: config.settings.authRequireEmailVerify,
    requireCaptcha: config.settings.authRequireCaptcha,
    onlyMainstreamEmail: config.settings.authOnlyMainstreamEmail,
    blockDisposableEmail: config.settings.authBlockDisposableEmail,
    mailReady: isMailConfigReady(mailCfg),
    registerBonusCredits: config.settings.registerBonusCredits,
  };
}

export async function sendRegisterEmailCode(db: PlatformDatabase, request: Request) {
  const body = await readObject(request, 4_096);
  const rawEmail = typeof body.email === "string" ? body.email : "";
  const config = await getCommercialConfig(db);
  const emailInfo = await validateRegistrationEmailPolicy(rawEmail, config.settings, { checkMx: true });
  const { ipHash } = await limitAttempts(db, request, emailInfo.email);

  // Verify mail delivery is configured before consuming user's captcha
  const mailCfg = await resolveMailConfig(config.settings);
  if (!isMailConfigReady(mailCfg)) {
    throw new ApiError(
      503,
      "系统尚未配置邮件发信服务，请联系管理员在管理后台「全局计费与系统参数」配置 SMTP 或 Resend。",
    );
  }

  // Require built-in SVG captcha before sending verification mail to prevent mail-bombing
  if (config.settings.authRequireCaptcha) {
    await verifyAndConsumeCaptcha(db, body.captchaToken, body.captchaCode);
  }

  // Check if email already registered
  const existing = await db
    .prepare("SELECT id FROM accounts WHERE email = ? LIMIT 1")
    .bind(emailInfo.email)
    .first<{ id: string }>();
  if (existing) {
    throw new ApiError(409, "该邮箱已注册，请直接登录。");
  }

  // Enforce IP daily registration limit early before sending mail
  await evaluateRegistrationRisk(db, ipHash, emailInfo.canonicalEmail, config.settings);

  const now = Date.now();
  const hourAgo = now - 60 * 60 * 1_000;
  const dayAgo = now - 24 * 60 * 60 * 1_000;

  try {
    const [latestRow, emailDailyRow, ipHourlyRow] = await Promise.all([
      db
        .prepare(
          `SELECT created_at AS createdAt
             FROM email_verification_codes
            WHERE email = ? AND purpose = 'register'
            ORDER BY created_at DESC
            LIMIT 1`,
        )
        .bind(emailInfo.email)
        .first<{ createdAt: number | string }>(),
      db
        .prepare(
          `SELECT COUNT(*) AS cnt
             FROM email_verification_codes
            WHERE email = ? AND purpose = 'register' AND created_at >= ?`,
        )
        .bind(emailInfo.email, dayAgo)
        .first<{ cnt: number | string }>(),
      db
        .prepare(
          `SELECT COUNT(*) AS cnt
             FROM email_verification_codes
            WHERE ip_hash = ? AND created_at >= ?`,
        )
        .bind(ipHash, hourAgo)
        .first<{ cnt: number | string }>(),
    ]);

    const latestCreatedAt = Number(latestRow?.createdAt) || 0;
    if (latestCreatedAt > 0 && now - latestCreatedAt < EMAIL_CODE_COOLDOWN_MS) {
      const waitSec = Math.max(1, Math.ceil((EMAIL_CODE_COOLDOWN_MS - (now - latestCreatedAt)) / 1000));
      throw new ApiError(429, `验证码发送过于频繁，请 ${waitSec} 秒后再试。`);
    }
    if ((Number(emailDailyRow?.cnt) || 0) >= EMAIL_CODE_PER_EMAIL_DAILY) {
      throw new ApiError(429, "该邮箱今日验证码发送次数已达上限，请明日再试。");
    }
    if ((Number(ipHourlyRow?.cnt) || 0) >= EMAIL_CODE_PER_IP_HOURLY) {
      throw new ApiError(429, "当前网络验证码请求过于频繁，请 1 小时后再试。");
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (isCommercialSchemaMissing(err)) {
      throw new ApiError(503, "邮箱验证数据表尚未初始化，请管理员先执行 0018 数据库迁移。");
    }
    throw err;
  }

  const code = String(randomInt(100_000, 1_000_000));
  const codeId = crypto.randomUUID();
  const codeHash = await hashVerificationCode(emailInfo.email, code);

  await db
    .prepare(
      `INSERT INTO email_verification_codes
        (id, email, canonical_email, purpose, code_hash, ip_hash, attempts, expires_at, consumed_at, created_at)
       VALUES (?, ?, ?, 'register', ?, ?, 0, ?, NULL, ?)`,
    )
    .bind(codeId, emailInfo.email, emailInfo.canonicalEmail, codeHash, ipHash, now + EMAIL_CODE_TTL_MS, now)
    .run();

  try {
    await sendVerificationCodeEmail(config.settings, {
      to: emailInfo.email,
      code,
      expiresMinutes: Math.floor(EMAIL_CODE_TTL_MS / 60_000),
    });
  } catch (err) {
    // Clean up unsent code so user is not locked in cooldown after a delivery error
    await db.prepare("DELETE FROM email_verification_codes WHERE id = ?").bind(codeId).run().catch(() => {});
    throw err;
  }

  // Opportunistic cleanup of expired codes
  await db
    .prepare("DELETE FROM email_verification_codes WHERE expires_at <= ? LIMIT 128")
    .bind(now - 24 * 60 * 60 * 1_000)
    .run()
    .catch(() => {});

  return reply({
    ok: true,
    cooldownSeconds: Math.floor(EMAIL_CODE_COOLDOWN_MS / 1000),
    expiresMinutes: Math.floor(EMAIL_CODE_TTL_MS / 60_000),
  });
}

export async function authenticate(db: PlatformDatabase, request: Request, mode: "login" | "register") {
  const body = await readObject(request, 4_096);
  const rawEmail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = body.password;
  if (rawEmail.length > 254 || !/^[^\s@\p{C}]+@[^\s@\p{C}]+\.[^\s@\p{C}]+$/u.test(rawEmail)) {
    throw new ApiError(400, "请输入有效的邮箱地址。");
  }
  if (typeof password !== "string" || password.length < 8 || password.length > 128) {
    throw new ApiError(400, "密码长度需为 8 到 128 个字符。");
  }
  const { ipHash } = await limitAttempts(db, request, rawEmail);

  let email = rawEmail;
  let canonicalEmail = rawEmail;
  let accountId: string;
  let membershipTier = "free";
  let passwordHash: string | undefined;
  let verifiedCodeId: string | null = null;
  let grantBonus = true;
  let bonusCreditsToGrant = 0;

  const [oldToken, session, config] = await Promise.all([
    requestTokenHash(request),
    makeSession(request),
    mode === "register" ? getCommercialConfig(db).catch(() => null) : Promise.resolve(null),
  ]);

  if (mode === "register") {
    const settings = config?.settings;
    if (settings) {
      const emailInfo = await validateRegistrationEmailPolicy(rawEmail, settings, { checkMx: true });
      email = emailInfo.email;
      canonicalEmail = emailInfo.canonicalEmail;

      const risk = await evaluateRegistrationRisk(db, ipHash, canonicalEmail, settings);
      grantBonus = risk.allowBonus;
      bonusCreditsToGrant = risk.allowBonus ? settings.registerBonusCredits : 0;

      if (settings.authRequireEmailVerify) {
        const emailCode = typeof body.emailCode === "string" ? body.emailCode.trim() : "";
        if (!/^\d{6}$/.test(emailCode)) {
          throw new ApiError(400, "请输入 6 位邮箱验证码。");
        }
        const now = Date.now();
        let codeRow: { id: string; codeHash: string; attempts: number; expiresAt: number } | null = null;
        try {
          codeRow = await db
            .prepare(
              `SELECT id, code_hash AS codeHash, attempts, expires_at AS expiresAt
                 FROM email_verification_codes
                WHERE email = ? AND purpose = 'register' AND consumed_at IS NULL
                ORDER BY created_at DESC
                LIMIT 1`,
            )
            .bind(email)
            .first<{ id: string; codeHash: string; attempts: number; expiresAt: number }>();
        } catch (err) {
          if (isCommercialSchemaMissing(err)) {
            throw new ApiError(503, "邮箱验证数据表尚未初始化，请管理员先执行 0018 数据库迁移。");
          }
          throw err;
        }
        if (!codeRow || Number(codeRow.expiresAt) < now) {
          throw new ApiError(400, "邮箱验证码无效或已过期，请重新获取。");
        }
        if (Number(codeRow.attempts) >= EMAIL_CODE_MAX_ATTEMPTS) {
          throw new ApiError(400, "验证码错误次数过多，请重新获取新的验证码。");
        }
        const providedHash = await hashVerificationCode(email, emailCode);
        if (!safeHashEqual(providedHash, codeRow.codeHash)) {
          await db
            .prepare("UPDATE email_verification_codes SET attempts = attempts + 1 WHERE id = ?")
            .bind(codeRow.id)
            .run()
            .catch(() => {});
          const left = Math.max(0, EMAIL_CODE_MAX_ATTEMPTS - Number(codeRow.attempts) - 1);
          throw new ApiError(
            400,
            left > 0 ? `邮箱验证码不正确，还可重试 ${left} 次。` : "验证码错误次数过多，请重新获取。",
          );
        }
        verifiedCodeId = codeRow.id;
      } else if (settings.authRequireCaptcha) {
        await verifyAndConsumeCaptcha(db, body.captchaToken, body.captchaCode);
      }
    } else {
      bonusCreditsToGrant = 300;
    }

    accountId = crypto.randomUUID();
    passwordHash = await hashPassword(password);
  } else {
    const account = await db.prepare("SELECT id, password_hash AS passwordHash, membership_tier AS membershipTier FROM accounts WHERE email = ?")
      .bind(email).first<{ id: string; passwordHash: string; membershipTier: string }>();
    const verified = await matchesPassword(password, account?.passwordHash ?? dummyHash);
    if (!account || !verified) throw new ApiError(401, "邮箱或密码有误。");
    accountId = account.id;
    membershipTier = account.membershipTier;
  }

  await db.transaction(async (tx) => {
    const now = Date.now();
    if (passwordHash !== undefined) {
      const nowIso = new Date(now).toISOString();

      // Atomically consume the email verification code inside the registration transaction
      if (verifiedCodeId) {
        const consumed = await tx
          .prepare(
            `UPDATE email_verification_codes
                SET consumed_at = ?
              WHERE id = ? AND consumed_at IS NULL AND expires_at >= ?`,
          )
          .bind(now, verifiedCodeId, now)
          .run();
        if (consumed.meta.changes === 0) {
          throw new ApiError(400, "邮箱验证码已被使用或已过期，请重新获取。");
        }
      }

      try {
        try {
          await tx
            .prepare("INSERT INTO accounts (id, email, password_hash, email_verified_at, created_at) VALUES (?, ?, ?, ?, ?)")
            .bind(accountId, email, passwordHash, verifiedCodeId ? nowIso : null, nowIso)
            .run();
        } catch (colErr) {
          if (!isCommercialSchemaMissing(colErr)) throw colErr;
          await tx
            .prepare("INSERT INTO accounts (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)")
            .bind(accountId, email, passwordHash, nowIso)
            .run();
        }
      } catch (error) {
        if (isDuplicateKey(error) && await tx.prepare("SELECT id FROM accounts WHERE email = ?").bind(email).first()) {
          throw new ApiError(409, "该邮箱已注册，请直接登录。");
        }
        throw error;
      }

      await tx.prepare("INSERT INTO owners (id, account_id) VALUES (?, ?)").bind(accountId, accountId).run();
      try {
        await ensureWalletTx(tx, accountId, {
          initialTier: "free",
          grantRegisterBonus: grantBonus,
          bonusCredits: bonusCreditsToGrant,
          nowIso,
        });
      } catch (error) {
        if (!isCommercialSchemaMissing(error)) throw error;
      }

      try {
        await tx
          .prepare(
            `INSERT INTO registration_risk_logs
              (id, account_id, email, canonical_email, ip_hash, bonus_granted, bonus_credits, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            crypto.randomUUID(),
            accountId,
            email,
            canonicalEmail,
            ipHash,
            grantBonus && bonusCreditsToGrant > 0 ? 1 : 0,
            grantBonus ? bonusCreditsToGrant : 0,
            now,
          )
          .run();
      } catch (error) {
        if (!isCommercialSchemaMissing(error)) throw error;
      }
    }
    if (oldToken) {
      const previous = await tx.prepare("SELECT owner_id FROM sessions WHERE token_hash = ? AND expires_at > ? FOR UPDATE")
        .bind(oldToken, now).first<string>("owner_id");
      if (previous) {
        await tx.prepare("UPDATE owners SET account_id = ? WHERE id = ? AND account_id IS NULL")
          .bind(accountId, previous).run();
      }
      await tx.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(oldToken).run();
    }
    await tx.prepare("DELETE FROM sessions WHERE expires_at <= ? LIMIT 128").bind(now).run();
    await tx.prepare("INSERT INTO sessions (token_hash, owner_id, expires_at) VALUES (?, ?, ?)")
      .bind(session.tokenHash, accountId, session.expiresAt).run();
  });
  return reply(
    {
      user: { email, membershipTier },
      ...(mode === "register" ? { bonusGranted: grantBonus && bonusCreditsToGrant > 0, bonusCredits: grantBonus ? bonusCreditsToGrant : 0 } : {}),
    },
    mode === "register" ? 201 : 200,
    session.cookie,
  );
}

export async function logout(db: PlatformDatabase, request: Request) {
  const token = await requestTokenHash(request);
  if (token) await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(token).run();
  return reply({ ok: true }, 200, clearSessionCookie(request));
}
