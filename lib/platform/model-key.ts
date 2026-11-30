import type { PlatformDatabase } from "@/db";
import { isLaunchProvider, isProvider, type Provider } from "@/lib/models";
import { ApiError } from "./http";
import { requestTokenHash } from "./sessions";

const bytes = new TextEncoder();

// Upstream endpoints used to verify a personal key. Each returns 401 for a rejected key.
const VERIFY: Record<Provider, string> = {
  deepseek: "https://api.deepseek.com/models",
  openai: "https://api.openai.com/v1/models",
  moonshotai: "https://api.moonshot.cn/v1/models",
  zai: "https://open.bigmodel.cn/api/paas/v4/models",
};

export const PROVIDER_LABELS: Record<Provider, string> = {
  deepseek: "DeepSeek",
  openai: "GPT（OpenAI）",
  moonshotai: "Kimi（Moonshot）",
  zai: "GLM（智谱）",
};

function encode(value: Uint8Array) {
  return btoa(String.fromCharCode(...value));
}
function decode(value: string) {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}
async function encryptionKey() {
  if (!process.env.DSH_PROJECT_SECRET || process.env.DSH_PROJECT_SECRET.length < 32)
    throw new ApiError(503, "模型服务尚未配置。");
  const raw = await crypto.subtle.digest(
    "SHA-256",
    bytes.encode("lc/account-keys/v1/" + process.env.DSH_PROJECT_SECRET),
  );
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export function platformKey(provider: Provider): string | undefined {
  const names = { deepseek: "DEEPSEEK_API_KEY", openai: "OPENAI_API_KEY", moonshotai: "MOONSHOT_API_KEY", zai: "ZHIPU_API_KEY" };
  return process.env[names[provider]]?.trim() || undefined;
}

export async function accountInfo(db: PlatformDatabase, request: Request) {
  const token = await requestTokenHash(request);
  if (!token) return null;
  const account = await db
    .prepare(
      `SELECT a.id, a.email, a.display_name AS displayName, a.membership_tier AS membershipTier, a.created_at AS createdAt
         FROM sessions s
         JOIN owners o ON o.id = s.owner_id
         JOIN accounts a ON a.id = o.account_id
        WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .bind(token, Date.now())
    .first<{ id: string; email: string; displayName: string | null; membershipTier: "free" | "vip" | "pro"; createdAt: string }>();
  if (!account) return null;
  const keys = await db
    .prepare("SELECT provider FROM model_keys WHERE identity = ?")
    .bind(account.id)
    .all<{ provider: string }>();
  const providers = keys.results.map((row) => row.provider).filter(isProvider);
  return { ...account, keyProviders: providers, hasKey: providers.includes("deepseek") };
}

export async function changeAccount(db: PlatformDatabase, request: Request, data: Record<string, unknown>) {
  const user = await accountInfo(db, request);
  if (!user) throw new ApiError(401, "请先登录，再保存到你的账号。");
  if (typeof data.displayName === "string") {
    const name = data.displayName.trim();
    if (!name || name.length > 40) throw new ApiError(400, "昵称需为 1 至 40 个字符。");
    await db.prepare("UPDATE accounts SET display_name = ? WHERE id = ?").bind(name, user.id).run();
    return;
  }
  const removal = data.remove === true ? "deepseek" : data.remove;
  if (isProvider(removal)) {
    await db
      .prepare("DELETE FROM model_keys WHERE identity = ? AND provider = ?")
      .bind(user.id, removal)
      .run();
    return;
  }
  const provider = data.provider === undefined ? "deepseek" : data.provider;
  if (!isLaunchProvider(provider)) throw new ApiError(400, "不支持的模型供应商。");
  if (typeof data.key !== "string" || !data.key.trim()) throw new ApiError(400, `请填写 ${PROVIDER_LABELS[provider]} 的 API Key。`);
  const key = data.key.trim();
  if (key.length > 512 || /[^!-~]/.test(key)) throw new ApiError(400, "密钥格式有误，请重新输入。");
  let valid: Response;
  try {
    valid = await fetch(VERIFY[provider], {
      headers: { Authorization: "Bearer " + key },
      redirect: "manual",
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw new ApiError(503, `暂时无法连接 ${PROVIDER_LABELS[provider]} 验证密钥。`);
  }
  if (!valid.ok) {
    await valid.body?.cancel();
    throw new ApiError(
      valid.status === 401 ? 400 : 503,
      valid.status === 401
        ? `${PROVIDER_LABELS[provider]} 未接受这把密钥。`
        : `${PROVIDER_LABELS[provider]} 暂时无法验证密钥。`,
    );
  }
  await valid.body?.cancel();
  const encryption = await encryptionKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: bytes.encode(user.id + ":" + provider) },
    encryption,
    bytes.encode(key),
  );
  const stored = "v2." + encode(iv) + "." + encode(new Uint8Array(ciphertext));
  await db
    .prepare(
      `INSERT INTO model_keys (identity, provider, encrypted) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE encrypted = ?`,
    )
    .bind(user.id, provider, stored, stored)
    .run();
}

/** The personal key for one provider on a project's owner account, or null when none is saved. */
export async function projectModelKey(db: PlatformDatabase, projectId: string, provider: Provider) {
  const row = await db
    .prepare(
      `SELECT k.identity, k.encrypted FROM projects p
         JOIN owners o ON o.id = p.owner_id
         JOIN model_keys k ON k.identity = o.account_id AND k.provider = ?
        WHERE p.id = ?`,
    )
    .bind(provider, projectId)
    .first<{ identity: string; encrypted: string }>();
  if (!row) return null;
  const versioned = row.encrypted.startsWith("v2.");
  const [iv, encrypted] = (versioned ? row.encrypted.slice(3) : row.encrypted).split(".");
  const encryption = await encryptionKey();
  const decrypt = (scope: string) => crypto.subtle.decrypt(
    { name: "AES-GCM", iv: decode(iv), additionalData: bytes.encode(scope) }, encryption, decode(encrypted),
  );
  try {
    let plain;
    try {
      plain = await decrypt(row.identity + ":" + provider);
    } catch (error) {
      // The original DeepSeek-only schema authenticated ciphertext with the account ID.
      if (versioned || provider !== "deepseek") throw error;
      plain = await decrypt(row.identity);
    }
    return { provider, key: new TextDecoder().decode(plain) };
  } catch {
    throw new ApiError(503, "个人密钥暂时无法解密，请检查服务配置。");
  }
}

export async function projectHasKey(db: PlatformDatabase, projectId: string, provider: Provider) {
  return Boolean(await db.prepare(
    "SELECT 1 FROM projects p JOIN owners o ON o.id=p.owner_id " +
    "JOIN model_keys k ON k.identity=o.account_id AND k.provider=? WHERE p.id=?",
  ).bind(provider, projectId).first());
}
