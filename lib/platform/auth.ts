import { ApiError, readObject, reply } from "./http";
import { clearSessionCookie, digest, hex, makeSession, requestTokenHash } from "./sessions";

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

async function limitAttempts(db: D1Database, request: Request, email: string): Promise<void> {
  const now = Date.now();
  const expires = now + 15 * 60 * 1_000;
  const address = request.headers.get("CF-Connecting-IP") || "local";
  const [ipKey, emailKey] = await Promise.all([digest(address), digest(email)]);
  const take = (key: string, maximum: number) => db.prepare(`
    INSERT INTO auth_limits (key, attempts, expires_at) VALUES (?, 1, ?)
    ON CONFLICT(key) DO UPDATE SET attempts = attempts + 1
       WHERE attempts < ? RETURNING attempts`).bind(key, expires, maximum);
  const limited = () => new ApiError(429, "尝试次数过多，请在 15 分钟后再试。");
  const [, network] = await db.batch([
    db.prepare("DELETE FROM auth_limits WHERE expires_at <= ?").bind(now),
    take(`ip:${ipKey}`, 60),
  ]);
  if (!network.results.length) throw limited();
  if (!(await take(`email:${emailKey}`, 12).first())) throw limited();
}

export async function authenticate(db: D1Database, request: Request, mode: "login" | "register") {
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
  const statements: D1PreparedStatement[] = [];
  let accountId: string;
  if (mode === "register") {
    accountId = crypto.randomUUID();
    statements.push(
      db.prepare(`INSERT INTO accounts (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(email) DO NOTHING`)
        .bind(accountId, email, await hashPassword(password), new Date().toISOString()),
      db.prepare("INSERT INTO owners (id, account_id) SELECT id, id FROM accounts WHERE id = ?")
        .bind(accountId),
    );
  } else {
    const account = await db.prepare("SELECT id, password_hash AS passwordHash FROM accounts WHERE email = ?")
      .bind(email).first<{ id: string; passwordHash: string }>();
    const verified = await matchesPassword(password, account?.passwordHash ?? dummyHash);
    if (!account || !verified) throw new ApiError(401, "邮箱或密码有误。");
    accountId = account.id;
  }
  const [oldToken, session] = await Promise.all([requestTokenHash(request), makeSession(request)]);
  const now = Date.now();
  // Only the holder of an active guest session can claim its projects. The
  // account-existence guard also makes duplicate registrations leave it alone.
  statements.push(
    db.prepare(`UPDATE owners SET account_id = ?
       WHERE account_id IS NULL
         AND id = (SELECT owner_id FROM sessions WHERE token_hash = ? AND expires_at > ?)
         AND EXISTS (SELECT 1 FROM accounts WHERE id = ?)`)
      .bind(accountId, oldToken, now, accountId),
    db.prepare(`DELETE FROM sessions WHERE (token_hash = ? OR expires_at <= ?)
         AND EXISTS (SELECT 1 FROM accounts WHERE id = ?)`).bind(oldToken, now, accountId),
    db.prepare(`INSERT INTO sessions (token_hash, owner_id, expires_at)
       SELECT ?, id, ? FROM owners WHERE id = ?`).bind(session.tokenHash, session.expiresAt, accountId),
  );
  const results = await db.batch(statements);
  if (mode === "register" && results[0].meta.changes === 0) {
    throw new ApiError(409, "该邮箱已注册，请直接登录。");
  }
  return reply({ user: { email } }, mode === "register" ? 201 : 200, session.cookie);
}

export async function logout(db: D1Database, request: Request) {
  const token = await requestTokenHash(request);
  if (token) await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(token).run();
  return reply({ ok: true }, 200, clearSessionCookie(request));
}
