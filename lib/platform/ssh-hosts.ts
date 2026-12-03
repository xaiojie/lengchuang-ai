import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { promises as dns } from "node:dns";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { isIP } from "node:net";
import os from "node:os";
import path from "node:path";
import { Client } from "ssh2";
import type { PlatformDatabase } from "@/db";
import { ApiError } from "./http";

export type SshAuthType = "password" | "private_key";

export interface SshHostSummary {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authType: SshAuthType;
  lastTestedAt: string | null;
  lastStatus: string | null;
  createdAt: string;
  updatedAt: string;
}

interface SshHostRow {
  id: string;
  accountId: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authType: string;
  encryptedSecret: string;
  passphraseEncrypted: string | null;
  lastTestedAt: string | null;
  lastStatus: string | null;
  createdAt: string;
  updatedAt: string;
}

const DEFAULT_BLOCKED_HOSTS = [
  "localhost",
  "host.docker.internal",
  "prism-ai.cn",
  "www.prism-ai.cn",
  "lengchuang.prism-ai.cn",
  "8.140.223.30",
];

function sshSecretKey(): Buffer {
  const secret = process.env.DSH_PROJECT_SECRET?.trim() || "";
  if (secret.length < 32) {
    throw new ApiError(500, "服务端缺少 DSH_PROJECT_SECRET 加密密钥配置。");
  }
  return createHash("sha256").update(`lc/user-ssh-hosts/v1/${secret}`, "utf8").digest();
}

export function encryptSshSecret(aad: string, plaintext: string): string {
  const key = sshSecretKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptSshSecret(aad: string, ciphertext: string | null | undefined): string | null {
  if (!ciphertext || !ciphertext.startsWith("v1:")) return null;
  try {
    const [, ivB64, tagB64, ctB64] = ciphertext.split(":");
    if (!ivB64 || !tagB64 || !ctB64) return null;
    const key = sshSecretKey();
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
    decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(ctB64, "base64")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

function collectBlockedHostsAndIps(): { hostnames: Set<string>; ips: Set<string> } {
  const hostnames = new Set<string>();
  const ips = new Set<string>();
  const extras = (process.env.LC_SSH_BLOCKED_HOSTS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const siteOrigin = (process.env.LC_SITE_ORIGIN || "").trim();
  if (siteOrigin) {
    try {
      extras.push(new URL(siteOrigin).hostname);
    } catch {
      // ignore
    }
  }
  for (const raw of [...DEFAULT_BLOCKED_HOSTS, ...extras]) {
    const clean = raw.trim().toLowerCase();
    if (!clean) continue;
    if (isIP(clean)) ips.add(clean);
    else hostnames.add(clean);
  }
  // Auto-block every IP assigned to this host's network interfaces
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    if (!list) continue;
    for (const info of list) {
      if (info.address) ips.add(info.address.toLowerCase());
    }
  }
  return { hostnames, ips };
}

function isForbiddenIpv4(ip: string, blockedIps: Set<string>, allowSelfHost = false): string | null {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return "非法的 IPv4 地址";
  }
  const [a, b] = parts;
  if (a === 0) return "禁止连接 0.0.0.0/8 地址";
  if (a === 169 && b === 254) return "禁止连接链路本地/云元数据地址（169.254.0.0/16）";
  if (a >= 224) return "禁止连接保留/组播地址";
  if (!allowSelfHost) {
    if (blockedIps.has(ip)) return "禁止连接当前平台服务器本机 IP";
    if (a === 127) return "禁止连接本机环回地址（127.0.0.0/8）";
    if (a === 10) return "禁止连接内网地址（10.0.0.0/8）";
    if (a === 172 && b >= 16 && b <= 31) return "禁止连接内网地址（172.16.0.0/12）";
    if (a === 192 && b === 168) return "禁止连接内网地址（192.168.0.0/16）";
    if (a === 100 && b >= 64 && b <= 127) return "禁止连接运营商内网地址（100.64.0.0/10）";
  }
  return null;
}

function isForbiddenIp(rawIp: string, blockedIps: Set<string>, allowSelfHost = false): string | null {
  const ip = rawIp.trim().toLowerCase();
  if (!allowSelfHost && blockedIps.has(ip)) return "禁止连接当前平台服务器本机 IP";
  const v = isIP(ip);
  if (v === 4) return isForbiddenIpv4(ip, blockedIps, allowSelfHost);
  if (v === 6) {
    if (ip === "::") return "禁止连接未指定 IPv6 地址";
    if (ip === "::1") return allowSelfHost ? null : "禁止连接本机 IPv6 环回地址";
    if (ip.startsWith("::ffff:")) {
      const mapped = ip.slice(7);
      if (isIP(mapped) === 4) return isForbiddenIpv4(mapped, blockedIps, allowSelfHost);
    }
    if (ip.startsWith("fe80:") || ip.startsWith("ff")) {
      return "禁止连接链路本地或组播 IPv6 地址";
    }
    if (!allowSelfHost && (ip.startsWith("fc") || ip.startsWith("fd"))) {
      return "禁止连接内网 IPv6 地址";
    }
    return null;
  }
  return "无效的 IP 地址";
}

/**
 * Strictly validates an SSH target host & port, resolving DNS and rejecting
 * localhost, RFC1918/private/cloud-metadata IPs, and this platform server itself
 * unless the account has explicitly been granted `allowSelfHost` by an admin.
 */
export async function assertAllowedSshTarget(
  rawHost: string,
  rawPort: number,
  opts?: { allowSelfHost?: boolean },
): Promise<{ host: string; resolvedIp: string; port: number }> {
  const host = rawHost.trim().toLowerCase();
  const port = Math.trunc(Number(rawPort) || 22);
  const allowSelfHost = Boolean(opts?.allowSelfHost);
  if (!host || host.length > 253 || !/^[a-z0-9.:-]+$/.test(host)) {
    throw new ApiError(400, "请输入合法的主机 IP 或域名。");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ApiError(400, "SSH 端口需为 1-65535 之间的整数。");
  }

  const { hostnames, ips } = collectBlockedHostsAndIps();
  if (
    !allowSelfHost &&
    (hostnames.has(host) ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host.endsWith(".prism-ai.cn"))
  ) {
    throw new ApiError(403, `安全策略拦截：禁止通过 SSH 连接当前平台本机或保留域名（${host}）。`);
  }

  if (isIP(host)) {
    const reason = isForbiddenIp(host, ips, allowSelfHost);
    if (reason) throw new ApiError(403, `安全策略拦截：${reason}（${host}）。`);
    return { host, resolvedIp: host, port };
  }

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await dns.lookup(host, { all: true, verbatim: false });
  } catch {
    throw new ApiError(400, `无法解析目标域名：${host}`);
  }
  if (!resolved.length) {
    throw new ApiError(400, `域名未返回有效 IP：${host}`);
  }

  for (const item of resolved) {
    const reason = isForbiddenIp(item.address, ips, allowSelfHost);
    if (reason) {
      throw new ApiError(403, `安全策略拦截：域名 ${host} 解析到受禁地址 ${item.address}（${reason}）。`);
    }
  }

  const ipv4 = resolved.find((r) => r.family === 4);
  return { host, resolvedIp: (ipv4 ?? resolved[0]).address, port };
}

const DANGEROUS_COMMAND_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /\brm\s+-[a-z]*r[a-z]*f[a-z]*\s+\/(?:\s|$|\*)/i, reason: "禁止执行 rm -rf / 根目录清空命令" },
  { re: /\brm\s+-[a-z]*f[a-z]*r[a-z]*\s+\/(?:\s|$|\*)/i, reason: "禁止执行 rm -fr / 根目录清空命令" },
  { re: /\bmkfs(?:\.[a-z0-9]+)?\b/i, reason: "禁止执行磁盘格式化命令（mkfs）" },
  { re: /\bdd\b[^\n]*\bof=\/dev\/(?:sd|vd|nvme|hd|xvd)/i, reason: "禁止直接写块设备（dd of=/dev/...）" },
  { re: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/, reason: "禁止执行 Fork 炸弹" },
  { re: /\b(?:shutdown|poweroff|halt|reboot|init\s+[06])\b/i, reason: "禁止通过 Agent 远程关机或重启服务器" },
];

export function assertSafeSshCommand(command: string): void {
  const trimmed = command.trim();
  if (!trimmed) throw new ApiError(400, "执行命令不能为空。");
  if (trimmed.length > 8000) throw new ApiError(400, "单次远程命令不能超过 8000 字符。");
  for (const rule of DANGEROUS_COMMAND_PATTERNS) {
    if (rule.re.test(trimmed)) {
      throw new ApiError(403, `高危命令已被安全拦截：${rule.reason}`);
    }
  }
}

export interface AccountSshPermissions {
  sshEnabled: boolean;
  allowSelfHost: boolean;
}

export async function getAccountSshPermissions(
  db: PlatformDatabase,
  accountId: string | null | undefined,
): Promise<AccountSshPermissions> {
  if (!accountId) return { sshEnabled: false, allowSelfHost: false };
  try {
    const row = await db
      .prepare("SELECT ssh_enabled AS sshEnabled, ssh_allow_self_host AS allowSelfHost FROM accounts WHERE id = ? LIMIT 1")
      .bind(accountId)
      .first<{ sshEnabled: number | boolean | null; allowSelfHost: number | boolean | null }>();
    const sshEnabled = Boolean(row?.sshEnabled);
    return { sshEnabled, allowSelfHost: sshEnabled && Boolean(row?.allowSelfHost) };
  } catch {
    try {
      const row = await db
        .prepare("SELECT ssh_enabled AS sshEnabled FROM accounts WHERE id = ? LIMIT 1")
        .bind(accountId)
        .first<{ sshEnabled: number | boolean | null }>();
      return { sshEnabled: Boolean(row?.sshEnabled), allowSelfHost: false };
    } catch {
      return { sshEnabled: false, allowSelfHost: false };
    }
  }
}

export async function isAccountSshEnabled(db: PlatformDatabase, accountId: string | null | undefined): Promise<boolean> {
  return (await getAccountSshPermissions(db, accountId)).sshEnabled;
}

export async function requireAccountSshPermissions(
  db: PlatformDatabase,
  accountId: string | null | undefined,
): Promise<{ accountId: string; allowSelfHost: boolean }> {
  if (!accountId) throw new ApiError(401, "请先登录账号。");
  const perms = await getAccountSshPermissions(db, accountId);
  if (!perms.sshEnabled) {
    throw new ApiError(403, "当前账号未开通外部 SSH 运维权限，请联系管理员在后台开启。");
  }
  return { accountId, allowSelfHost: perms.allowSelfHost };
}

export async function requireAccountSshEnabled(db: PlatformDatabase, accountId: string | null | undefined): Promise<string> {
  const { accountId: id } = await requireAccountSshPermissions(db, accountId);
  return id;
}

export async function listUserSshHosts(db: PlatformDatabase, accountId: string): Promise<SshHostSummary[]> {
  try {
    const { results } = await db
      .prepare(
        `SELECT id, name, host, port, username, auth_type AS authType,
                last_tested_at AS lastTestedAt, last_status AS lastStatus,
                created_at AS createdAt, updated_at AS updatedAt
           FROM user_ssh_hosts
          WHERE account_id = ?
          ORDER BY updated_at DESC`,
      )
      .bind(accountId)
      .all<SshHostSummary>();
    return results.map((r) => ({
      ...r,
      port: Number(r.port) || 22,
      authType: r.authType === "private_key" ? "private_key" : "password",
    }));
  } catch {
    return [];
  }
}

async function loadSshHostRow(db: PlatformDatabase, accountId: string, hostId: string): Promise<SshHostRow | null> {
  const row = await db
    .prepare(
      `SELECT id, account_id AS accountId, name, host, port, username, auth_type AS authType,
              encrypted_secret AS encryptedSecret, passphrase_encrypted AS passphraseEncrypted,
              last_tested_at AS lastTestedAt, last_status AS lastStatus,
              created_at AS createdAt, updated_at AS updatedAt
         FROM user_ssh_hosts
        WHERE id = ? AND account_id = ?
        LIMIT 1`,
    )
    .bind(hostId, accountId)
    .first<SshHostRow>();
  return row ?? null;
}

export async function saveUserSshHost(
  db: PlatformDatabase,
  accountId: string,
  input: {
    id?: string;
    name: string;
    host: string;
    port?: number;
    username: string;
    authType: SshAuthType;
    secret?: string;
    passphrase?: string;
  },
  opts?: { allowSelfHost?: boolean },
): Promise<SshHostSummary> {
  const name = input.name.trim();
  const username = input.username.trim();
  const authType: SshAuthType = input.authType === "private_key" ? "private_key" : "password";
  if (!name || name.length > 64) throw new ApiError(400, "主机名称需为 1-64 个字符。");
  if (!username || username.length > 64 || !/^[a-zA-Z0-9._-]+$/.test(username)) {
    throw new ApiError(400, "请输入合法的 SSH 用户名。");
  }

  // Strictly block localhost / private / platform self IP unless admin granted allowSelfHost
  const target = await assertAllowedSshTarget(input.host, input.port ?? 22, { allowSelfHost: opts?.allowSelfHost });

  const existing = input.id ? await loadSshHostRow(db, accountId, input.id) : null;
  if (input.id && !existing) throw new ApiError(404, "未找到该 SSH 主机配置。");

  if (!existing) {
    const existingList = await listUserSshHosts(db, accountId);
    if (existingList.length >= 10) {
      throw new ApiError(400, "单个账号最多配置 10 台外部 SSH 主机。");
    }
  }

  const hostId = existing ? existing.id : crypto.randomUUID();
  const aad = `${accountId}:${hostId}`;
  const rawSecret = typeof input.secret === "string" ? input.secret.trim() : "";
  if (!existing && !rawSecret) {
    throw new ApiError(400, authType === "private_key" ? "请填写 SSH 私钥内容。" : "请填写 SSH 登录密码。");
  }

  const encryptedSecret = rawSecret ? encryptSshSecret(aad, rawSecret) : existing!.encryptedSecret;
  const rawPassphrase = typeof input.passphrase === "string" ? input.passphrase.trim() : "";
  const passphraseEncrypted = rawPassphrase
    ? encryptSshSecret(`${aad}:pass`, rawPassphrase)
    : existing?.passphraseEncrypted ?? null;

  const nowIso = new Date().toISOString();
  if (existing) {
    await db
      .prepare(
        `UPDATE user_ssh_hosts
            SET name = ?, host = ?, port = ?, username = ?, auth_type = ?,
                encrypted_secret = ?, passphrase_encrypted = ?, updated_at = ?
          WHERE id = ? AND account_id = ?`,
      )
      .bind(name, target.host, target.port, username, authType, encryptedSecret, passphraseEncrypted, nowIso, hostId, accountId)
      .run();
  } else {
    await db
      .prepare(
        `INSERT INTO user_ssh_hosts
          (id, account_id, name, host, port, username, auth_type, encrypted_secret, passphrase_encrypted, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(hostId, accountId, name, target.host, target.port, username, authType, encryptedSecret, passphraseEncrypted, nowIso, nowIso)
      .run();
  }

  return {
    id: hostId,
    name,
    host: target.host,
    port: target.port,
    username,
    authType,
    lastTestedAt: existing?.lastTestedAt ?? null,
    lastStatus: existing?.lastStatus ?? null,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };
}

export async function deleteUserSshHost(db: PlatformDatabase, accountId: string, hostId: string): Promise<boolean> {
  const res = await db
    .prepare("DELETE FROM user_ssh_hosts WHERE id = ? AND account_id = ?")
    .bind(hostId, accountId)
    .run();
  return Number(res.meta?.changes ?? 0) > 0;
}

async function openSshClient(row: SshHostRow, resolvedIp: string, timeoutMs = 15_000): Promise<Client> {
  const aad = `${row.accountId}:${row.id}`;
  const secret = decryptSshSecret(aad, row.encryptedSecret);
  if (!secret) {
    throw new ApiError(500, "无法解密该 SSH 主机的登录凭据，请重新保存凭据。");
  }
  const passphrase = row.passphraseEncrypted ? decryptSshSecret(`${aad}:pass`, row.passphraseEncrypted) : null;

  return new Promise<Client>((resolve, reject) => {
    const conn = new Client();
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      conn.end();
      reject(new Error(`连接 SSH 主机 ${row.host}:${row.port} 超时（${Math.round(timeoutMs / 1000)}s）。`));
    }, timeoutMs);

    conn
      .on("ready", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(conn);
      })
      .on("error", (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(`SSH 连接失败：${err.message}`));
      })
      .connect({
        host: resolvedIp,
        port: Number(row.port) || 22,
        username: row.username,
        readyTimeout: timeoutMs,
        ...(row.authType === "private_key"
          ? { privateKey: secret, ...(passphrase ? { passphrase } : {}) }
          : { password: secret }),
      });
  });
}

async function recordSshAudit(
  db: PlatformDatabase,
  entry: {
    accountId: string;
    projectId?: string | null;
    hostId: string;
    targetHost: string;
    command: string;
    exitCode?: number | null;
    outputPreview?: string | null;
    blockedReason?: string | null;
    durationMs?: number | null;
  },
) {
  try {
    await db
      .prepare(
        `INSERT INTO ssh_audit_logs
          (id, account_id, project_id, host_id, target_host, command, exit_code, output_preview, blocked_reason, duration_ms, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        entry.accountId,
        entry.projectId ?? null,
        entry.hostId,
        entry.targetHost,
        entry.command.slice(0, 4000),
        entry.exitCode ?? null,
        entry.outputPreview ? entry.outputPreview.slice(0, 2000) : null,
        entry.blockedReason ?? null,
        entry.durationMs ?? null,
        new Date().toISOString(),
      )
      .run();
  } catch {
    // Non-fatal if audit table write fails
  }
}

export async function execUserSshCommand(
  db: PlatformDatabase,
  params: {
    accountId: string;
    projectId?: string | null;
    hostId: string;
    command: string;
    timeoutMs?: number;
    signal?: AbortSignal;
    onChunk?: (chunk: string) => void;
  },
): Promise<{ exitCode: number; output: string; durationMs: number; hostName: string; targetHost: string }> {
  const { allowSelfHost } = await requireAccountSshPermissions(db, params.accountId);
  const row = await loadSshHostRow(db, params.accountId, params.hostId);
  if (!row) throw new ApiError(404, `未找到 ID 为 ${params.hostId} 的 SSH 主机，请先调用 ssh_list_hosts 核对。`);

  try {
    assertSafeSshCommand(params.command);
  } catch (err) {
    const reason = err instanceof Error ? err.message : "高危命令拦截";
    await recordSshAudit(db, {
      accountId: params.accountId,
      projectId: params.projectId,
      hostId: row.id,
      targetHost: `${row.username}@${row.host}:${row.port}`,
      command: params.command,
      blockedReason: reason,
    });
    throw err;
  }

  let target: { host: string; resolvedIp: string; port: number };
  try {
    target = await assertAllowedSshTarget(row.host, Number(row.port) || 22, { allowSelfHost });
  } catch (err) {
    const reason = err instanceof Error ? err.message : "受禁主机地址";
    await recordSshAudit(db, {
      accountId: params.accountId,
      projectId: params.projectId,
      hostId: row.id,
      targetHost: `${row.username}@${row.host}:${row.port}`,
      command: params.command,
      blockedReason: reason,
    });
    throw err;
  }

  const startedAt = Date.now();
  const timeoutMs = Math.min(120_000, Math.max(5_000, Math.trunc(params.timeoutMs || 45_000)));
  const conn = await openSshClient(row, target.resolvedIp, Math.min(15_000, timeoutMs));

  let output = "";
  const MAX_OUTPUT = 24_000;
  const append = (chunk: string) => {
    if (!chunk) return;
    output = (output + chunk).slice(-MAX_OUTPUT);
    params.onChunk?.(chunk);
  };

  try {
    const exitCode = await new Promise<number>((resolve, reject) => {
      let finished = false;
      const done = (err: Error | null, code?: number) => {
        if (finished) return;
        finished = true;
        clearTimeout(execTimer);
        params.signal?.removeEventListener("abort", onAbort);
        if (err) reject(err);
        else resolve(code ?? 0);
      };
      const onAbort = () => {
        conn.end();
        done(new Error("远程 SSH 命令已取消。"));
      };
      params.signal?.addEventListener("abort", onAbort, { once: true });
      const execTimer = setTimeout(() => {
        conn.end();
        done(new Error(`远程 SSH 命令执行超时（${Math.round(timeoutMs / 1000)}s）。`));
      }, timeoutMs);

      conn.exec(params.command, (err, stream) => {
        if (err) {
          done(new Error(`执行远程命令失败：${err.message}`));
          return;
        }
        stream.on("data", (data: Buffer) => append(data.toString("utf8")));
        stream.stderr.on("data", (data: Buffer) => append(data.toString("utf8")));
        stream.on("close", (code: number | null) => done(null, typeof code === "number" ? code : 0));
      });
    });

    const durationMs = Date.now() - startedAt;
    await recordSshAudit(db, {
      accountId: params.accountId,
      projectId: params.projectId,
      hostId: row.id,
      targetHost: `${row.username}@${row.host}:${row.port}`,
      command: params.command,
      exitCode,
      outputPreview: output,
      durationMs,
    });
    return {
      exitCode,
      output,
      durationMs,
      hostName: row.name,
      targetHost: `${row.username}@${row.host}:${row.port}`,
    };
  } finally {
    conn.end();
  }
}

export async function testUserSshHost(
  db: PlatformDatabase,
  accountId: string,
  hostId: string,
): Promise<{ ok: boolean; message: string; output?: string; durationMs: number }> {
  const startedAt = Date.now();
  try {
    const res = await execUserSshCommand(db, {
      accountId,
      hostId,
      command: "echo LC_SSH_OK && whoami && uname -srm",
      timeoutMs: 15_000,
    });
    const ok = res.exitCode === 0 && res.output.includes("LC_SSH_OK");
    const nowIso = new Date().toISOString();
    await db
      .prepare("UPDATE user_ssh_hosts SET last_tested_at = ?, last_status = ?, updated_at = ? WHERE id = ? AND account_id = ?")
      .bind(nowIso, ok ? "ok" : "error", nowIso, hostId, accountId)
      .run();
    return {
      ok,
      message: ok ? "SSH 连接测试成功" : `命令返回退出码 ${res.exitCode}`,
      output: res.output.trim().slice(0, 300),
      durationMs: res.durationMs,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "SSH 连接测试失败";
    const nowIso = new Date().toISOString();
    await db
      .prepare("UPDATE user_ssh_hosts SET last_tested_at = ?, last_status = ?, updated_at = ? WHERE id = ? AND account_id = ?")
      .bind(nowIso, "error", nowIso, hostId, accountId)
      .run()
      .catch(() => {});
    return { ok: false, message: msg, durationMs: Date.now() - startedAt };
  }
}

export async function uploadWorkspaceFileOverSsh(
  db: PlatformDatabase,
  params: {
    accountId: string;
    projectId?: string | null;
    hostId: string;
    localAbsPath: string;
    remotePath: string;
  },
): Promise<{ bytes: number; remotePath: string; durationMs: number; hostName: string }> {
  const { allowSelfHost } = await requireAccountSshPermissions(db, params.accountId);
  const row = await loadSshHostRow(db, params.accountId, params.hostId);
  if (!row) throw new ApiError(404, `未找到 ID 为 ${params.hostId} 的 SSH 主机。`);

  const remotePath = params.remotePath.trim();
  if (!remotePath || !remotePath.startsWith("/") || remotePath.includes("\0") || remotePath.includes("\n")) {
    throw new ApiError(400, "远程路径必须为合法的 Linux 绝对路径（例如 /srv/myapp/index.html）。");
  }

  const st = await stat(params.localAbsPath);
  if (!st.isFile()) throw new ApiError(400, "只能上传单个普通文件。");
  if (st.size > 20 * 1024 * 1024) throw new ApiError(400, "单次上传文件不能超过 20 MB。");

  const target = await assertAllowedSshTarget(row.host, Number(row.port) || 22, { allowSelfHost });
  const startedAt = Date.now();
  const conn = await openSshClient(row, target.resolvedIp, 15_000);

  try {
    const remoteDir = path.posix.dirname(remotePath);
    if (remoteDir && remoteDir !== "/") {
      await new Promise<void>((resolve, reject) => {
        const safeDir = remoteDir.replace(/'/g, "'\\''");
        conn.exec(`mkdir -p '${safeDir}'`, (err, stream) => {
          if (err) return reject(err);
          stream.on("close", () => resolve());
        });
      });
    }

    await new Promise<void>((resolve, reject) => {
      conn.sftp((err, sftp) => {
        if (err) return reject(new Error(`SFTP 初始化失败：${err.message}`));
        const rs = createReadStream(params.localAbsPath);
        const ws = sftp.createWriteStream(remotePath);
        rs.on("error", (e) => reject(e));
        ws.on("error", (e: Error) => reject(new Error(`SFTP 写入失败：${e.message}`)));
        ws.on("close", () => resolve());
        rs.pipe(ws);
      });
    });

    const durationMs = Date.now() - startedAt;
    await recordSshAudit(db, {
      accountId: params.accountId,
      projectId: params.projectId,
      hostId: row.id,
      targetHost: `${row.username}@${row.host}:${row.port}`,
      command: `[SFTP UPLOAD] ${path.basename(params.localAbsPath)} -> ${remotePath} (${st.size} B)`,
      exitCode: 0,
      durationMs,
    });
    return { bytes: st.size, remotePath, durationMs, hostName: row.name };
  } finally {
    conn.end();
  }
}
