import { resolveMx } from "node:dns/promises";
import { isIP } from "node:net";
import type { PlatformDatabase } from "@/db";
import type { CommercialSettings } from "./commercial-config";
import { ApiError } from "./http";
import { isCommercialSchemaMissing } from "./wallet";

/**
 * Common disposable / temporary / fake email domains widely used to farm free register credits.
 */
const DISPOSABLE_EMAIL_DOMAINS = new Set([
  // Common fake/test short domains observed in abuse logs
  "example.com", "example.org", "example.net", "test.com", "localhost",
  "11.com", "12.com", "16.com", "123.com", "111.com", "222.com", "abc.com", "aa.com", "a.com",
  // Chinese & international temp-mail services
  "2925.com", "linshiyouxiang.net", "linshiyou.com", "snapmail.cc", "bccto.me", "chacuo.net",
  "027168.com", "10mail.org", "10minutemail.com", "10minutemail.net", "10minutemail.org",
  "10minutemail.co.uk", "10minutemail.de", "10minemail.com", "minutemail.com",
  "guerrillamail.com", "guerrillamail.net", "guerrillamail.org", "guerrillamail.biz",
  "guerrillamail.de", "guerrillamail.info", "guerrillamailblock.com", "sharklasers.com",
  "grr.la", "pokemail.net", "spam4.me",
  "mailinator.com", "mailinator.net", "mailinator2.com", "mailinater.com", "notmailinator.com",
  "yopmail.com", "yopmail.fr", "yopmail.net", "cool.fr.nf", "jetable.fr.nf", "courriel.fr.nf",
  "tempmail.com", "tempmail.net", "tempmail.org", "tempmail.de", "tempmail.plus",
  "temp-mail.org", "temp-mail.io", "temp-mail.ru", "temp-mail.de", "tmpmail.org", "tmpmail.net",
  "tempmailo.com", "tempmailaddress.com", "tempail.com", "tempr.email", "tempinbox.com",
  "maildrop.cc", "mailnesia.com", "mailcatch.com", "mailnull.com", "mailsac.com", "mail.tm",
  "mail.gw", "dropmail.me", "mohmal.com", "moakt.com", "moakt.ws", "moakt.cc", "moakt.co",
  "getnada.com", "nada.email", "dispostable.com", "discard.email", "trashmail.com",
  "trashmail.net", "trashmail.org", "trashmail.me", "trashmail.de", "trash-mail.com",
  "throwawaymail.com", "throwaway.email", "fakeinbox.com", "fakemail.net", "fakemailgenerator.com",
  "emailondeck.com", "getairmail.com", "mintemail.com", "mytemp.email", "burnermail.io",
  "inboxkitten.com", "harakirimail.com", "spamgourmet.com", "spambox.us", "spambog.com",
  "crazymailing.com", "anonymbox.com", "binkmail.com", "bobmail.info", "deadaddress.com",
  "dodgit.com", "e4ward.com", "filzmail.com", "gishpuppy.com", "incognitomail.org",
  "jetable.org", "koszmail.pl", "kurzepost.de", "mailexpire.com", "mailmoat.com",
  "meltmail.com", "mt2015.com", "mytrashmail.com", "nobulk.com", "nomail.xl.cx",
  "nospamfor.us", "nowmymail.com", "objectmail.com", "obobbo.com", "oneoffemail.com",
  "pookmail.com", "proxymail.eu", "rcpt.at", "rmqkr.net", "safe-mail.net", "selfdestructingmail.com",
  "sneakemail.com", "sogetthis.com", "spamfree24.org", "spamherelots.com", "superrito.com",
  "teleworm.us", "dayrep.com", "armyspy.com", "cuvox.de", "einrot.com", "fleckens.hu",
  "gustr.com", "jourrapide.com", "rhyta.com", "mail7.io", "internxt.com", "tmailor.com",
  "duck.com", "simplelogin.co", "simplelogin.com", "addy.io", "anonaddy.com", "anonaddy.me",
  "relay.firefox.com",
]);

/**
 * Trusted mainstream consumer & enterprise email providers (used when strict mainstream-only mode is turned on).
 */
export const MAINSTREAM_EMAIL_DOMAINS = new Set([
  "qq.com", "foxmail.com", "vip.qq.com",
  "163.com", "126.com", "yeah.net", "vip.163.com", "vip.126.com", "netease.com",
  "sina.com", "sina.cn", "sohu.com", "aliyun.com", "139.com", "189.cn", "wo.cn",
  "gmail.com", "googlemail.com",
  "outlook.com", "hotmail.com", "live.com", "live.cn", "msn.com",
  "icloud.com", "me.com", "mac.com",
  "yahoo.com", "yahoo.co.jp", "proton.me", "protonmail.com", "zoho.com", "fastmail.com",
  "dingtalk.com", "feishu.cn", "bytedance.com", "tencent.com", "alibaba-inc.com",
]);

export interface CanonicalEmailInfo {
  email: string;
  local: string;
  domain: string;
  hasPlusAlias: boolean;
  canonicalEmail: string;
}

export function extractClientIp(request: Request): string {
  const ipHeader = process.env.TRUSTED_CLIENT_IP_HEADER?.trim();
  if (ipHeader) {
    const raw = request.headers.get(ipHeader)?.trim();
    if (raw) {
      const first = raw.split(",")[0]?.trim() || "";
      if (isIP(first)) return first;
    }
  }
  const xff = request.headers.get("x-forwarded-for")?.trim();
  if (xff) {
    const first = xff.split(",")[0]?.trim() || "";
    if (isIP(first)) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp && isIP(realIp)) return realIp;
  return "local";
}

export function parseDomainList(raw: string | null | undefined): Set<string> {
  const set = new Set<string>();
  if (!raw) return set;
  for (const part of raw.split(/[\s,;，；]+/)) {
    const cleaned = part.trim().toLowerCase().replace(/^@+/, "");
    if (cleaned) set.add(cleaned);
  }
  return set;
}

export function canonicalizeEmail(rawEmail: string): CanonicalEmailInfo {
  const email = rawEmail.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@\p{C}]+@[^\s@\p{C}]+\.[^\s@\p{C}]{2,}$/u.test(email)) {
    throw new ApiError(400, "请输入有效的邮箱地址。");
  }
  const atIdx = email.lastIndexOf("@");
  const local = email.slice(0, atIdx);
  const domain = email.slice(atIdx + 1);
  if (!local || local.length > 64 || !domain || domain.includes("..") || domain.startsWith(".") || domain.endsWith(".")) {
    throw new ApiError(400, "请输入有效的邮箱地址。");
  }

  const plusIdx = local.indexOf("+");
  const hasPlusAlias = plusIdx !== -1;
  let canonicalLocal = hasPlusAlias ? local.slice(0, plusIdx) : local;
  let canonicalDomain = domain;

  if (canonicalDomain === "googlemail.com") {
    canonicalDomain = "gmail.com";
  }
  if (canonicalDomain === "gmail.com") {
    canonicalLocal = canonicalLocal.replace(/\./g, "");
  }

  return {
    email,
    local,
    domain,
    hasPlusAlias,
    canonicalEmail: `${canonicalLocal}@${canonicalDomain}`,
  };
}

function matchesDomainOrSubdomain(domain: string, domainSet: Set<string>): boolean {
  if (domainSet.has(domain)) return true;
  const parts = domain.split(".");
  for (let i = 1; i < parts.length - 1; i++) {
    const parent = parts.slice(i).join(".");
    if (domainSet.has(parent)) return true;
  }
  return false;
}

async function hasValidMxRecord(domain: string): Promise<boolean> {
  // Fast path for known mainstream domains so we never pay a DNS round-trip for QQ/163/Gmail
  if (MAINSTREAM_EMAIL_DOMAINS.has(domain)) return true;
  try {
    const records = await Promise.race([
      resolveMx(domain),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
    ]);
    // On DNS timeout (null), fail-open so transient DNS slowness does not block legitimate corporate domains
    if (records === null) return true;
    return Array.isArray(records) && records.length > 0;
  } catch (err: unknown) {
    const code = err && typeof err === "object" && "code" in err ? String((err as { code?: unknown }).code) : "";
    if (code === "ENOTFOUND" || code === "ENODATA" || code === "NXDOMAIN") {
      return false;
    }
    return true;
  }
}

export async function validateRegistrationEmailPolicy(
  rawEmail: string,
  settings: CommercialSettings,
  options?: { checkMx?: boolean },
): Promise<CanonicalEmailInfo> {
  const info = canonicalizeEmail(rawEmail);
  const whitelist = parseDomainList(settings.authEmailDomainWhitelist);
  const blacklist = parseDomainList(settings.authEmailDomainBlacklist);

  if (matchesDomainOrSubdomain(info.domain, blacklist)) {
    throw new ApiError(400, "暂不支持该邮箱域名注册，请更换常用邮箱（如 QQ、163、Gmail、企业邮箱）。");
  }

  const explicitlyWhitelisted = matchesDomainOrSubdomain(info.domain, whitelist);

  if (settings.authBlockDisposableEmail && !explicitlyWhitelisted) {
    if (info.hasPlusAlias) {
      throw new ApiError(400, "暂不支持带 + 号的邮箱别名注册，请使用原始邮箱地址。");
    }
    if (matchesDomainOrSubdomain(info.domain, DISPOSABLE_EMAIL_DOMAINS)) {
      throw new ApiError(400, "暂不支持临时邮箱或一次性邮箱注册，请使用常用个人或企业邮箱。");
    }
  }

  if (settings.authOnlyMainstreamEmail && !explicitlyWhitelisted) {
    if (!matchesDomainOrSubdomain(info.domain, MAINSTREAM_EMAIL_DOMAINS)) {
      throw new ApiError(400, "当前仅支持主流邮箱服务商（QQ、163、126、Gmail、Outlook、iCloud 等）或白名单企业邮箱注册。");
    }
  }

  if (options?.checkMx !== false && !explicitlyWhitelisted) {
    const mxOk = await hasValidMxRecord(info.domain);
    if (!mxOk) {
      throw new ApiError(400, "该邮箱域名无法接收邮件，请检查邮箱拼写或更换常用邮箱。");
    }
  }

  return info;
}

export interface RegistrationRiskDecision {
  allowBonus: boolean;
  bonusSkipReason: string | null;
}

/**
 * Checks per-IP 24h registration cap and decides whether this new account is eligible
 * for the newcomer register bonus (based on per-IP bonus cap & canonical email uniqueness).
 */
export async function evaluateRegistrationRisk(
  db: PlatformDatabase,
  ipHash: string,
  canonicalEmail: string,
  settings: CommercialSettings,
): Promise<RegistrationRiskDecision> {
  const now = Date.now();
  const dayAgo = now - 24 * 60 * 60 * 1_000;
  const monthAgo = now - 30 * 24 * 60 * 60 * 1_000;

  try {
    const [ipRecentRow, ipBonusRow, canonicalBonusRow] = await Promise.all([
      db
        .prepare("SELECT COUNT(*) AS cnt FROM registration_risk_logs WHERE ip_hash = ? AND created_at >= ?")
        .bind(ipHash, dayAgo)
        .first<{ cnt: number | string }>(),
      db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM registration_risk_logs WHERE ip_hash = ? AND bonus_granted = 1 AND created_at >= ?",
        )
        .bind(ipHash, monthAgo)
        .first<{ cnt: number | string }>(),
      db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM registration_risk_logs WHERE canonical_email = ? AND bonus_granted = 1",
        )
        .bind(canonicalEmail)
        .first<{ cnt: number | string }>(),
    ]);

    const ipRecentCount = Number(ipRecentRow?.cnt) || 0;
    const ipBonusCount = Number(ipBonusRow?.cnt) || 0;
    const canonicalBonusCount = Number(canonicalBonusRow?.cnt) || 0;

    if (settings.authIpDailyRegisterLimit > 0 && ipRecentCount >= settings.authIpDailyRegisterLimit) {
      throw new ApiError(
        429,
        `当前网络 24 小时内注册账号数已达上限（最多 ${settings.authIpDailyRegisterLimit} 个），请明日再试或直接登录已有账号。`,
      );
    }

    if (canonicalBonusCount > 0) {
      return { allowBonus: false, bonusSkipReason: "同规范邮箱已领取过新人积分" };
    }

    if (settings.authIpBonusLimit > 0 && ipBonusCount >= settings.authIpBonusLimit) {
      return { allowBonus: false, bonusSkipReason: `同 IP 近 30 天内已达新人赠分上限（${settings.authIpBonusLimit} 次）` };
    }

    return { allowBonus: true, bonusSkipReason: null };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (isCommercialSchemaMissing(err)) {
      return { allowBonus: true, bonusSkipReason: null };
    }
    throw err;
  }
}
