import { isIP } from "node:net";
import { isDuplicateKey, type PlatformDatabase } from "@/db";
import { getCommercialConfig } from "./commercial-config";
import { ApiError, readObject, reply } from "./http";
import { clearSessionCookie, digest, hex, makeSession, requestTokenHash } from "./sessions";
import { ensureWalletTx, isCommercialSchemaMissing } from "./wallet";

const iterations = 100_000;
const algorithm = "pbkdf2-sha256";
const dummyHash = [algorithm, iterations, "00".repeat(16), "00".repeat(32)].join("$");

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

async function limitAttempts(db: PlatformDatabase, request: Request, email: string): Promise<void> {
  const now = Date.now();
  const expires = now + 15 * 60 * 1_000;
  // Deployments behind a trusted proxy can set this to the single IP header it overwrites.
  const ipHeader = process.env.TRUSTED_CLIENT_IP_HEADER;
  const address = ipHeader ? request.headers.get(ipHeader)?.trim() : null;
  const [ipKey, emailKey] = await Promise.all([digest(address && isIP(address) ? address : "local"), digest(email)]);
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
}

export async function authenticate(db: PlatformDatabase, request: Request, mode: "login" | "register") {
  const body = await readObject(request, 4_096);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = body.password;
  if (email.length > 254 || !/^[^\s@\p{C}]+@[^\s@\p{C}]+\.[^\s@\p{C}]+$/u.test(email)) {
    throw new ApiError(400, "请输入有效的邮箱地址。");
  }
  if (typeof password !== "string" || password.length < 8 || password.length > 128) {
    throw new ApiError(400, "密码长度需为 8 到 128 个字符。");
  }
  await limitAttempts(db, request, email);
  let accountId: string;
  let membershipTier = "free";
  let passwordHash: string | undefined;
  if (mode === "register") {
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
  const [oldToken, session, config] = await Promise.all([
    requestTokenHash(request),
    makeSession(request),
    mode === "register" ? getCommercialConfig(db).catch(() => null) : Promise.resolve(null),
  ]);
  await db.transaction(async (tx) => {
    const now = Date.now();
    if (passwordHash !== undefined) {
      const nowIso = new Date(now).toISOString();
      try {
        await tx.prepare("INSERT INTO accounts (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)")
          .bind(accountId, email, passwordHash, nowIso).run();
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
          grantRegisterBonus: true,
          bonusCredits: config?.settings.registerBonusCredits ?? 300,
          nowIso,
        });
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
  return reply({ user: { email, membershipTier } }, mode === "register" ? 201 : 200, session.cookie);
}

export async function logout(db: PlatformDatabase, request: Request) {
  const token = await requestTokenHash(request);
  if (token) await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(token).run();
  return reply({ ok: true }, 200, clearSessionCookie(request));
}
