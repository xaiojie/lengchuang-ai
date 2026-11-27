import { env } from "cloudflare:workers";
import { ApiError } from "./http";
import { requestTokenHash } from "./sessions";

const bytes = new TextEncoder();
function encode(value: Uint8Array) {
  return btoa(String.fromCharCode(...value));
}
function decode(value: string) {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}
async function encryptionKey() {
  if (!env.DSH_PROJECT_SECRET || env.DSH_PROJECT_SECRET.length < 32)
    throw new ApiError(503, "模型服务尚未配置。");
  const raw = await crypto.subtle.digest(
    "SHA-256",
    bytes.encode("lc/account-keys/v1/" + env.DSH_PROJECT_SECRET),
  );
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function accountInfo(db: D1Database, request: Request) {
  return db
    .prepare(
      `SELECT a.id, a.email, a.display_name AS displayName, a.created_at AS createdAt,
    EXISTS(SELECT 1 FROM model_keys WHERE identity=a.id) AS hasKey FROM sessions s
    JOIN owners o ON o.id=s.owner_id JOIN accounts a ON a.id=o.account_id
    WHERE s.token_hash=? AND s.expires_at>?`,
    )
    .bind(await requestTokenHash(request), Date.now())
    .first<{ id: string; email: string; displayName: string | null; createdAt: string; hasKey: number }>();
}

export async function changeAccount(db: D1Database, request: Request, data: Record<string, unknown>) {
  const user = await accountInfo(db, request);
  if (!user) throw new ApiError(401, "请先登录，再保存到你的账号。");
  if (typeof data.displayName === "string") {
    const name = data.displayName.trim();
    if (!name || name.length > 40) throw new ApiError(400, "昵称需为 1 至 40 个字符。");
    await db.prepare("UPDATE accounts SET display_name=? WHERE id=?").bind(name, user.id).run();
    return;
  }
  if (data.remove === true) {
    await db.prepare("DELETE FROM model_keys WHERE identity=?").bind(user.id).run();
    return;
  }
  if (typeof data.key !== "string" || !/^sk-[A-Za-z0-9_-]{12,200}$/.test(data.key.trim()))
    throw new ApiError(400, "请填写完整的 DeepSeek API Key。");
  if (env.DSH_ORIGIN_TEMPLATE && !env.DSH_LOCAL_BROKER && env.DSH_MODEL_GATEWAY !== "1")
    throw new ApiError(503, "此部署的生成服务需要启用个人密钥功能。");
  const key = data.key.trim();
  const encryption = await encryptionKey();
  let valid;
  try {
    valid = await fetch("https://api.deepseek.com/models", {
      headers: { Authorization: "Bearer " + key },
      redirect: "manual",
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw new ApiError(503, "暂时无法连接 DeepSeek 验证密钥。");
  }
  if (!valid.ok)
    throw new ApiError(
      valid.status === 401 ? 400 : 503,
      valid.status === 401 ? "DeepSeek 未接受这把密钥。" : "DeepSeek 暂时无法验证密钥。",
    );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: bytes.encode(user.id) },
    encryption,
    bytes.encode(key),
  );
  await db
    .prepare(
      "INSERT INTO model_keys(identity,encrypted) VALUES(?,?) ON CONFLICT(identity) DO UPDATE SET encrypted=excluded.encrypted",
    )
    .bind(user.id, encode(iv) + "." + encode(new Uint8Array(ciphertext)))
    .run();
}

export async function projectModel(db: D1Database, id: string) {
  const row = await db
    .prepare(
      "SELECT k.identity,k.encrypted FROM projects p JOIN owners o ON p.owner_id=o.id JOIN model_keys k ON k.identity=o.account_id WHERE p.id=?",
    )
    .bind(id)
    .first<{ identity: string; encrypted: string }>();
  if (!row) return null;
  const [iv, encrypted] = row.encrypted.split(".");
  const key = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: decode(iv), additionalData: bytes.encode(row.identity) },
    await encryptionKey(),
    decode(encrypted),
  );
  return { provider: "deepseek", key: new TextDecoder().decode(key) };
}

export async function projectHasKey(db: D1Database, id: string) {
  return Boolean(await db.prepare(
    "SELECT 1 FROM projects p JOIN owners o ON o.id=p.owner_id JOIN model_keys k ON k.identity=o.account_id WHERE p.id=?",
  ).bind(id).first());
}
