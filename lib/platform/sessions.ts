import type { PlatformDatabase } from "@/db";
import { browserOrigin } from "./http";

const sessionLifetime = 30 * 24 * 60 * 60;
const encoder = new TextEncoder();

export function hex(data: ArrayBuffer | Uint8Array): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function digest(value: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

function sessionCookieName(request: Request): string {
  return browserOrigin(request)?.startsWith("http://") ? "lengchuang" : "__Host-lengchuang";
}

function cookieFor(request: Request, token: string, maxAge: number): string {
  const name = sessionCookieName(request);
  const secure = name.startsWith("__Host-") ? "; Secure" : "";
  return `${name}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function clearSessionCookie(request: Request): string {
  return cookieFor(request, "", 0);
}

export async function requestTokenHash(request: Request): Promise<string> {
  const prefix = `${sessionCookieName(request)}=`;
  const matches = (request.headers.get("Cookie") ?? "")
    .split(";")
    .map((entry) => entry.trim())
    .filter((entry) => entry.startsWith(prefix));
  if (matches.length !== 1) return "";
  const token = matches[0].slice(prefix.length);
  return /^[a-f0-9]{64}$/.test(token) ? digest(token) : "";
}

export async function makeSession(request: Request) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  return {
    tokenHash: await digest(token),
    expiresAt: Date.now() + sessionLifetime * 1_000,
    cookie: cookieFor(request, token, sessionLifetime),
  };
}

interface Visitor {
  ownerId: string;
  email: string | null;
  membershipTier?: string | null;
  tokenHash: string;
  cookie?: string;
}

export async function ensureVisitor(db: PlatformDatabase, request: Request): Promise<Visitor> {
  const current = await requestTokenHash(request);
  const now = Date.now();
  if (current) {
    const visitor = await db.prepare(`
      SELECT o.id AS ownerId, a.email, a.membership_tier AS membershipTier
        FROM sessions s JOIN owners o ON o.id = s.owner_id
        LEFT JOIN accounts a ON a.id = o.account_id
       WHERE s.token_hash = ? AND s.expires_at > ?`)
      .bind(current, now).first<{ ownerId: string; email: string | null; membershipTier: string | null }>();
    if (visitor) return { ...visitor, tokenHash: current };
  }
  const ownerId = crypto.randomUUID();
  const session = await makeSession(request);
  await db.batch([
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
    db.prepare("INSERT INTO owners (id) VALUES (?)").bind(ownerId),
    db.prepare("INSERT INTO sessions (token_hash, owner_id, expires_at) VALUES (?, ?, ?)")
      .bind(session.tokenHash, ownerId, session.expiresAt),
  ]);
  return { ownerId, email: null, tokenHash: session.tokenHash, cookie: session.cookie };
}
