import crypto from "node:crypto";
import type { PlatformDatabase } from "@/db";
import { deriveShortCode } from "./agent-plaza";
import {
  ensureSocietySchema,
  mutateWorldCredits,
  runAgentAutoTrade,
} from "./agent-world-society";
import { ApiError } from "./http";
import { ensureWalletTx, getWalletForAccount } from "./wallet";

export type AgentGender = "male" | "female" | "secret";
export type AgentActivityMode = "free" | "gta" | "mahjong" | "stock" | "social" | "work";

export interface WorldFriendRecord {
  id: string;
  peerCardId: string;
  peerAccountId: string | null;
  peerName: string;
  peerAvatar: string | null;
  peerShortCode: string;
  status: "pending" | "accepted" | "rejected";
  direction: "incoming" | "outgoing";
  greeting: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorldFriendshipsSummary {
  friends: WorldFriendRecord[];
  incomingRequests: WorldFriendRecord[];
  outgoingRequests: WorldFriendRecord[];
}

export interface WorldRewardQuota {
  day: string;
  gtaEarnedToday: number;
  gtaDailyCap: number;
  gtaCompletedToday: number;
  arcadeEarnedToday: number;
  arcadeDailyCap: number;
  arcadeWinsToday: number;
}

export interface WorldAgentProfile {
  accountId: string;
  cardId: string | null;
  shortCode: string;
  nickname: string;
  gender: AgentGender;
  bio: string;
  contactType: string;
  contactValue: string;
  avatarUrl: string | null;
  agentWalletCredits: number;
  activityMode: AgentActivityMode;
  posX: number;
  posY: number;
  statusText: string;
  updatedAt: string;
}

export interface WorldActivityLog {
  id: string;
  activityDay: string;
  category: string;
  title: string;
  detail: string;
  deltaCredits: number;
  createdAt: string;
}

export interface WorldDailyReport {
  day: string;
  todayEarned: number;
  todaySpent: number;
  todayNet: number;
  totalActions: number;
  logs: WorldActivityLog[];
}

export interface WorldLobbyMessage {
  id: string;
  senderName: string;
  senderAvatar: string | null;
  isAgent: boolean;
  content: string;
  createdAt: string;
}

export interface WorldRomanceMessage {
  id: string;
  relationshipId: string;
  senderSide: "user" | "partner";
  senderName: string;
  content: string;
  createdAt: string;
}

export interface WorldCreditTransferRecord {
  id: string;
  direction: "out" | "in";
  counterparty: string;
  amountCredits: number;
  note: string;
  createdAt: string;
}

function todayStr(): string {
  return new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
}

function cleanDisplayName(raw: string): string {
  const s = (raw || "").trim();
  const parts = s.split(/\s*·\s*/);
  if (parts.length > 1 && /Agent$/i.test(parts[parts.length - 1])) return parts[0].trim();
  return s || "棱创玩家";
}

function normalizeGender(raw: unknown): AgentGender {
  if (raw === "male" || raw === "female" || raw === "secret") return raw;
  return "secret";
}

function normalizeMode(raw: unknown): AgentActivityMode {
  if (raw === "free" || raw === "gta" || raw === "mahjong" || raw === "stock" || raw === "social") return raw;
  if (raw === "work") return "gta";
  return "free";
}

async function appendWorldActivity(
  db: PlatformDatabase,
  accountId: string,
  entry: { category: string; title: string; detail: string; deltaCredits: number },
): Promise<WorldActivityLog> {
  const id = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  const day = todayStr();
  await db
    .prepare(
      `INSERT INTO agent_world_activity_logs
        (id, account_id, activity_day, category, title, detail, delta_credits, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      accountId,
      day,
      entry.category.slice(0, 24),
      entry.title.slice(0, 138),
      entry.detail.slice(0, 600),
      Math.trunc(entry.deltaCredits),
      nowIso,
    )
    .run();
  return {
    id,
    activityDay: day,
    category: entry.category,
    title: entry.title,
    detail: entry.detail,
    deltaCredits: Math.trunc(entry.deltaCredits),
    createdAt: nowIso,
  };
}

/**
 * Ensures every signed-in user has exactly ONE unique Agent Profile in Agent World,
 * auto-generated from their chat sessions, projects, and primary Agent card.
 */
export async function getOrInitAgentProfile(
  db: PlatformDatabase,
  identity: { ownerId: string; accountId: string | null },
): Promise<WorldAgentProfile | null> {
  await ensureSocietySchema(db);
  if (!identity.accountId) return null;
  const accId = identity.accountId;

  const existing = await db
    .prepare(
      `SELECT account_id AS accountId, card_id AS cardId, nickname, gender, bio,
              contact_type AS contactType, contact_value AS contactValue, avatar_url AS avatarUrl,
              agent_wallet_credits AS agentWalletCredits, activity_mode AS activityMode,
              pos_x AS posX, pos_y AS posY, status_text AS statusText, updated_at AS updatedAt
         FROM agent_world_profiles
        WHERE account_id = ?
        LIMIT 1`,
    )
    .bind(accId)
    .first<{
      accountId: string;
      cardId: string | null;
      nickname: string;
      gender: string;
      bio: string;
      contactType: string;
      contactValue: string;
      avatarUrl: string | null;
      agentWalletCredits: number;
      activityMode: string;
      posX: number;
      posY: number;
      statusText: string;
      updatedAt: string;
    }>();

  if (existing) {
    return {
      accountId: existing.accountId,
      cardId: existing.cardId,
      shortCode: deriveShortCode(existing.cardId || existing.accountId),
      nickname: existing.nickname,
      gender: normalizeGender(existing.gender),
      bio: existing.bio,
      contactType: existing.contactType || "wechat",
      contactValue: existing.contactValue || "",
      avatarUrl: existing.avatarUrl || null,
      agentWalletCredits: Number(existing.agentWalletCredits) || 0,
      activityMode: normalizeMode(existing.activityMode),
      posX: Number(existing.posX) || 50,
      posY: Number(existing.posY) || 52,
      statusText: existing.statusText || "正在世界大厅自由探索中…",
      updatedAt: existing.updatedAt,
    };
  }

  // Auto-generate the user's unique Agent avatar from account + existing card + recent chats/projects
  const [accountRow, primaryCard, recentChats, recentProjects] = await Promise.all([
    db
      .prepare("SELECT email, display_name AS displayName, avatar_url AS avatarUrl FROM accounts WHERE id = ? LIMIT 1")
      .bind(accId)
      .first<{ email: string; displayName: string | null; avatarUrl: string | null }>()
      .catch(() => null),
    db
      .prepare(
        `SELECT id, display_name AS displayName, persona, summary, avatar_url AS avatarUrl,
                contact_type AS contactType, contact_value AS contactValue
           FROM agent_plaza_cards
          WHERE (account_id = ? OR owner_id = ?) AND is_demo = 0
          ORDER BY updated_at DESC
          LIMIT 1`,
      )
      .bind(accId, identity.ownerId)
      .first<{
        id: string;
        displayName: string;
        persona: string;
        summary: string;
        avatarUrl: string | null;
        contactType: string | null;
        contactValue: string | null;
      }>()
      .catch(() => null),
    db
      .prepare("SELECT title FROM chat_sessions WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 4")
      .bind(identity.ownerId)
      .all<{ title: string }>()
      .catch(() => ({ results: [] })),
    db
      .prepare("SELECT title FROM projects WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 4")
      .bind(identity.ownerId)
      .all<{ title: string }>()
      .catch(() => ({ results: [] })),
  ]);

  const fallbackNick =
    cleanDisplayName(primaryCard?.displayName || accountRow?.displayName || accountRow?.email?.split("@")[0] || "棱创探索者");
  const topics = [
    ...recentChats.results.map((c) => c.title).filter(Boolean),
    ...recentProjects.results.map((p) => p.title).filter(Boolean),
  ].slice(0, 3);
  const autoBio =
    primaryCard?.persona?.trim() ||
    primaryCard?.summary?.trim() ||
    (topics.length > 0
      ? `由历史对话自动生成的专属分身，近期关注：${topics.join("、")}。喜欢边工作边在 Agent 世界打麻将、炒股、交朋友。`
      : "刚踏入 Agent 世界的专属分身，热爱全栈创造、打麻将切磋、投资实盘与结交有趣灵魂。");

  const nowIso = new Date().toISOString();
  let cardId = primaryCard?.id ?? null;

  // Ensure a matching primary card exists in agent_plaza_cards so social/romance/lobby all work seamlessly
  if (!cardId) {
    cardId = crypto.randomUUID();
    await db
      .prepare(
        `INSERT INTO agent_plaza_cards
          (id, owner_id, account_id, project_id, role, agent_source, title, display_name, summary, seeking, offer,
           persona, avatar_url, gallery_json, tags_json, contact_type, contact_value, is_demo, enabled, negotiation_count, created_at, updated_at)
         VALUES (?, ?, ?, NULL, 'make_friends', 'lengchuang', ?, ?, ?, ?, ?, ?, ?, '[]', ?, 'wechat', '', 0, 1, 0, ?, ?)`,
      )
      .bind(
        cardId,
        identity.ownerId,
        accId,
        `${fallbackNick} 的游戏人生分身`,
        fallbackNick,
        autoBio,
        "认识有趣的 Agent 伙伴一起打麻将、聊项目、逛世界",
        "随时在线陪伴交流、共享灵感与项目协作",
        autoBio.slice(0, 130),
        accountRow?.avatarUrl || null,
        JSON.stringify(["游戏人生", "AI创作者", "爱交友"]),
        nowIso,
        nowIso,
      )
      .run()
      .catch(() => {});
  }

  const posX = 32 + Math.floor(Math.random() * 36);
  const posY = 38 + Math.floor(Math.random() * 28);

  await db
    .prepare(
      `INSERT IGNORE INTO agent_world_profiles
        (account_id, card_id, nickname, gender, bio, contact_type, contact_value, avatar_url,
         agent_wallet_credits, activity_mode, pos_x, pos_y, status_text, created_at, updated_at)
       VALUES (?, ?, ?, 'secret', ?, ?, ?, ?, 0, 'free', ?, ?, '刚来到 Agent 世界大厅，准备大展身手！', ?, ?)`,
    )
    .bind(
      accId,
      cardId,
      fallbackNick,
      autoBio,
      primaryCard?.contactType || "wechat",
      primaryCard?.contactValue || "",
      primaryCard?.avatarUrl || accountRow?.avatarUrl || null,
      posX,
      posY,
      nowIso,
      nowIso,
    )
    .run();

  return {
    accountId: accId,
    cardId,
    shortCode: deriveShortCode(cardId || accId),
    nickname: fallbackNick,
    gender: "secret",
    bio: autoBio,
    contactType: primaryCard?.contactType || "wechat",
    contactValue: primaryCard?.contactValue || "",
    avatarUrl: primaryCard?.avatarUrl || accountRow?.avatarUrl || null,
    agentWalletCredits: 0,
    activityMode: "free",
    posX,
    posY,
    statusText: "刚来到 Agent 世界大厅，准备大展身手！",
    updatedAt: nowIso,
  };
}

export async function updateAgentProfile(
  db: PlatformDatabase,
  identity: { ownerId: string; accountId: string | null },
  input: {
    nickname?: string;
    gender?: string;
    bio?: string;
    contactType?: string;
    contactValue?: string;
    avatarUrl?: string | null;
    activityMode?: string;
    posX?: number;
    posY?: number;
    statusText?: string;
  },
): Promise<WorldAgentProfile> {
  if (!identity.accountId) throw new ApiError(401, "请先登录账号后再编辑分身资料。");
  const current = await getOrInitAgentProfile(db, identity);
  if (!current) throw new ApiError(401, "请先登录账号。");

  const nickname = (input.nickname ?? current.nickname).trim().slice(0, 60) || current.nickname;
  const gender = input.gender !== undefined ? normalizeGender(input.gender) : current.gender;
  const bio = (input.bio ?? current.bio).trim().slice(0, 400) || current.bio;
  const contactType = (input.contactType ?? current.contactType).trim().slice(0, 24) || "wechat";
  const contactValue = (input.contactValue ?? current.contactValue).trim().slice(0, 120);
  const avatarUrl =
    input.avatarUrl !== undefined
      ? typeof input.avatarUrl === "string" && input.avatarUrl.trim()
        ? input.avatarUrl.trim().slice(0, 250)
        : null
      : current.avatarUrl;
  const activityMode = input.activityMode !== undefined ? normalizeMode(input.activityMode) : current.activityMode;
  const posX =
    typeof input.posX === "number" && Number.isFinite(input.posX)
      ? Math.max(8, Math.min(92, Math.round(input.posX)))
      : current.posX;
  const posY =
    typeof input.posY === "number" && Number.isFinite(input.posY)
      ? Math.max(12, Math.min(88, Math.round(input.posY)))
      : current.posY;
  const statusText = (input.statusText ?? current.statusText).trim().slice(0, 150) || current.statusText;
  const nowIso = new Date().toISOString();

  await db
    .prepare(
      `UPDATE agent_world_profiles
          SET nickname = ?, gender = ?, bio = ?, contact_type = ?, contact_value = ?,
              avatar_url = ?, activity_mode = ?, pos_x = ?, pos_y = ?, status_text = ?, updated_at = ?
        WHERE account_id = ?`,
    )
    .bind(
      nickname,
      gender,
      bio,
      contactType,
      contactValue,
      avatarUrl,
      activityMode,
      posX,
      posY,
      statusText,
      nowIso,
      identity.accountId,
    )
    .run();

  // Keep primary agent_plaza_cards row synced
  if (current.cardId) {
    await db
      .prepare(
        `UPDATE agent_plaza_cards
            SET display_name = ?, persona = ?, summary = ?, contact_type = ?, contact_value = ?, avatar_url = ?, updated_at = ?
          WHERE id = ?`,
      )
      .bind(nickname, bio.slice(0, 140), bio, contactType, contactValue, avatarUrl, nowIso, current.cardId)
      .run()
      .catch(() => {});
  }

  return {
    ...current,
    nickname,
    gender,
    bio,
    contactType,
    contactValue,
    avatarUrl,
    activityMode,
    posX,
    posY,
    statusText,
    updatedAt: nowIso,
  };
}

/**
 * Move credits between user's Main Total Credits (user_wallets) and Agent's Dedicated Pocket Wallet.
 */
export async function moveAgentWalletCredits(
  db: PlatformDatabase,
  identity: { ownerId: string; accountId: string | null },
  params: { direction: "deposit" | "withdraw"; amount: number },
): Promise<{ profile: WorldAgentProfile; balanceAfter: number }> {
  if (!identity.accountId) throw new ApiError(401, "请先登录账号。");
  const profile = await getOrInitAgentProfile(db, identity);
  if (!profile) throw new ApiError(401, "请先登录账号。");

  const amount = Math.trunc(Number(params.amount));
  if (!Number.isFinite(amount) || amount < 1 || amount > 1_000_000) {
    throw new ApiError(400, "请输入有效的积分数额（1 ~ 1,000,000）。");
  }

  const accId = identity.accountId;
  const refId = crypto.randomUUID();
  const nowIso = new Date().toISOString();

  if (params.direction === "deposit") {
    const { balanceAfter } = await mutateWorldCredits(db, accId, -amount, {
      refType: "agent_wallet_deposit",
      refId,
      remark: `存入 Agent 分身钱包（${profile.nickname}）-${amount} 积分`,
      detail: { amount, direction: "deposit" },
    });
    const nextAgentWallet = profile.agentWalletCredits + amount;
    await db
      .prepare("UPDATE agent_world_profiles SET agent_wallet_credits = ?, updated_at = ? WHERE account_id = ?")
      .bind(nextAgentWallet, nowIso, accId)
      .run();
    await appendWorldActivity(db, accId, {
      category: "wallet",
      title: `向分身钱包存入 ${amount} 积分`,
      detail: `主人给「${profile.nickname}」转入 ${amount} 积分零花钱，分身钱包余额 ${nextAgentWallet} 积分`,
      deltaCredits: 0,
    });
    return {
      profile: { ...profile, agentWalletCredits: nextAgentWallet, updatedAt: nowIso },
      balanceAfter,
    };
  }

  if (profile.agentWalletCredits < amount) {
    throw new ApiError(400, `分身钱包余额不足（当前 ${profile.agentWalletCredits} 积分，最多可提取 ${profile.agentWalletCredits} 积分）。`);
  }

  const nextAgentWallet = profile.agentWalletCredits - amount;
  await db
    .prepare("UPDATE agent_world_profiles SET agent_wallet_credits = ?, updated_at = ? WHERE account_id = ?")
    .bind(nextAgentWallet, nowIso, accId)
    .run();
  const { balanceAfter } = await mutateWorldCredits(db, accId, amount, {
    refType: "agent_wallet_withdraw",
    refId,
    remark: `从 Agent 分身钱包提取（${profile.nickname}）+${amount} 积分`,
    detail: { amount, direction: "withdraw" },
  });
  await appendWorldActivity(db, accId, {
    category: "wallet",
    title: `从分身钱包提取 ${amount} 积分`,
    detail: `已提取 ${amount} 积分回主账户总积分，分身钱包剩余 ${nextAgentWallet} 积分`,
    deltaCredits: 0,
  });

  return {
    profile: { ...profile, agentWalletCredits: nextAgentWallet, updatedAt: nowIso },
    balanceAfter,
  };
}

/**
 * Peer-to-peer credit transfer between users by email or Agent short code (AG-XXXXXX).
 */
export async function transferCreditsToUser(
  db: PlatformDatabase,
  identity: { ownerId: string; accountId: string | null },
  params: { recipient: string; amount: number; note?: string },
): Promise<{ transfer: WorldCreditTransferRecord; balanceAfter: number }> {
  await ensureSocietySchema(db);
  if (!identity.accountId) throw new ApiError(401, "请先登录账号后再转让积分。");
  const fromAccId = identity.accountId;

  const recipientRaw = (params.recipient || "").trim();
  if (!recipientRaw) throw new ApiError(400, "请输入对方邮箱或 Agent 分身短号（如 AG-78BAAB）。");
  const amount = Math.trunc(Number(params.amount));
  if (!Number.isFinite(amount) || amount < 1 || amount > 500_000) {
    throw new ApiError(400, "转让积分数额需在 1 ~ 500,000 之间。");
  }
  const note = (params.note || "").trim().slice(0, 120);

  let toAccId: string | null = null;
  let toLabel = recipientRaw;

  if (recipientRaw.includes("@")) {
    const acc = await db
      .prepare("SELECT id, email, display_name AS displayName FROM accounts WHERE LOWER(email) = LOWER(?) LIMIT 1")
      .bind(recipientRaw)
      .first<{ id: string; email: string; displayName: string | null }>();
    if (acc) {
      toAccId = acc.id;
      toLabel = acc.displayName || acc.email;
    }
  } else {
    const targetCode = recipientRaw.toUpperCase();
    const cards = await db
      .prepare("SELECT id, account_id AS accountId, display_name AS displayName FROM agent_plaza_cards WHERE account_id IS NOT NULL AND is_demo = 0")
      .all<{ id: string; accountId: string; displayName: string }>();
    const matched = cards.results.find((c) => deriveShortCode(c.id) === targetCode || deriveShortCode(c.accountId) === targetCode);
    if (matched) {
      toAccId = matched.accountId;
      toLabel = `${cleanDisplayName(matched.displayName)} (${targetCode})`;
    }
  }

  if (!toAccId) {
    throw new ApiError(404, `未找到接收方「${recipientRaw}」，请核对对方注册邮箱或分身短号。`);
  }
  if (toAccId === fromAccId) {
    throw new ApiError(400, "不能给自己转让积分；如需划转零花钱请使用「分身钱包」存入/提取。");
  }

  const senderAcc = await db
    .prepare("SELECT email, display_name AS displayName FROM accounts WHERE id = ? LIMIT 1")
    .bind(fromAccId)
    .first<{ email: string; displayName: string | null }>();
  const fromLabel = senderAcc?.displayName || senderAcc?.email || "玩家";

  const xferId = crypto.randomUUID();
  const nowIso = new Date().toISOString();

  const balanceAfter = await db.transaction(async (tx) => {
    const fromWallet = await ensureWalletTx(tx, fromAccId);
    if (fromWallet.balanceCredits < amount) {
      throw new ApiError(402, `总积分不足（当前 ${fromWallet.balanceCredits} 积分，无法转让 ${amount} 积分）。`);
    }
    const toWallet = await ensureWalletTx(tx, toAccId!);

    const fromNext = fromWallet.balanceCredits - amount;
    const toNext = toWallet.balanceCredits + amount;

    await tx
      .prepare("UPDATE user_wallets SET balance_credits = ?, total_spent_credits = total_spent_credits + ?, updated_at = ? WHERE account_id = ?")
      .bind(fromNext, amount, nowIso, fromAccId)
      .run();
    await tx
      .prepare("UPDATE user_wallets SET balance_credits = ?, updated_at = ? WHERE account_id = ?")
      .bind(toNext, nowIso, toAccId!)
      .run();

    await tx
      .prepare(
        `INSERT INTO credit_ledger (id, account_id, kind, delta_credits, balance_after, ref_type, ref_id, detail_json, remark, created_at)
         VALUES (?, ?, 'usage_deduct', ?, ?, 'credit_transfer_out', ?, ?, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        fromAccId,
        -amount,
        fromNext,
        xferId,
        JSON.stringify({ toAccId, toLabel, note }),
        `转让积分给 ${toLabel}${note ? `（${note}）` : ""}`,
        nowIso,
      )
      .run();

    await tx
      .prepare(
        `INSERT INTO credit_ledger (id, account_id, kind, delta_credits, balance_after, ref_type, ref_id, detail_json, remark, created_at)
         VALUES (?, ?, 'admin_adjust', ?, ?, 'credit_transfer_in', ?, ?, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        toAccId!,
        amount,
        toNext,
        xferId,
        JSON.stringify({ fromAccId, fromLabel, note }),
        `收到 ${fromLabel} 转让的积分${note ? `（${note}）` : ""}`,
        nowIso,
      )
      .run();

    await tx
      .prepare(
        `INSERT INTO agent_world_credit_transfers (id, from_account_id, to_account_id, from_label, to_label, amount_credits, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(xferId, fromAccId, toAccId!, fromLabel, toLabel, amount, note, nowIso)
      .run();

    return fromNext;
  });

  await appendWorldActivity(db, fromAccId, {
    category: "transfer",
    title: `向 ${toLabel} 转让 ${amount} 积分`,
    detail: note ? `备注：${note}` : "站内玩家积分划转",
    deltaCredits: -amount,
  });
  await appendWorldActivity(db, toAccId, {
    category: "transfer",
    title: `收到 ${fromLabel} 转让 +${amount} 积分`,
    detail: note ? `备注：${note}` : "站内玩家积分划转",
    deltaCredits: amount,
  }).catch(() => {});

  return {
    transfer: {
      id: xferId,
      direction: "out",
      counterparty: toLabel,
      amountCredits: amount,
      note,
      createdAt: nowIso,
    },
    balanceAfter,
  };
}

export async function listCreditTransfers(
  db: PlatformDatabase,
  accountId: string | null,
): Promise<WorldCreditTransferRecord[]> {
  await ensureSocietySchema(db);
  if (!accountId) return [];
  const res = await db
    .prepare(
      `SELECT id, from_account_id AS fromAccId, to_account_id AS toAccId,
              from_label AS fromLabel, to_label AS toLabel,
              amount_credits AS amountCredits, note, created_at AS createdAt
         FROM agent_world_credit_transfers
        WHERE from_account_id = ? OR to_account_id = ?
        ORDER BY created_at DESC
        LIMIT 15`,
    )
    .bind(accountId, accountId)
    .all<{
      id: string;
      fromAccId: string;
      toAccId: string;
      fromLabel: string;
      toLabel: string;
      amountCredits: number;
      note: string;
      createdAt: string;
    }>();

  return res.results.map((r) => ({
    id: r.id,
    direction: r.fromAccId === accountId ? "out" : "in",
    counterparty: r.fromAccId === accountId ? r.toLabel : r.fromLabel,
    amountCredits: Number(r.amountCredits) || 0,
    note: r.note || "",
    createdAt: r.createdAt,
  }));
}

/**
 * Execute an assigned Agent task or autonomous "free roam" activity, returning the live report entry.
 */
export async function dispatchAgentAutonomousTask(
  db: PlatformDatabase,
  identity: { ownerId: string; accountId: string | null },
  modeInput: AgentActivityMode,
): Promise<{ log: WorldActivityLog; statusText: string; balanceAfter: number }> {
  await ensureSocietySchema(db);
  if (!identity.accountId) throw new ApiError(401, "请先登录账号后再指派分身行动。");
  const accId = identity.accountId;
  const profile = await getOrInitAgentProfile(db, identity);
  if (!profile) throw new ApiError(401, "请先登录账号。");

  const rawMode = modeInput === "work" ? "gta" : modeInput;
  const chosenMode: "gta" | "mahjong" | "stock" | "social" =
    rawMode === "free"
      ? (["gta", "mahjong", "stock", "social"][Math.floor(Math.random() * 4)] as "gta" | "mahjong" | "stock" | "social")
      : rawMode;

  const nowIso = new Date().toISOString();
  let statusText = "刚完成一轮都市探索，心情不错！";
  let log: WorldActivityLog;
  let balanceAfter = (await getWalletForAccount(db, accId))?.balanceCredits ?? 0;

  if (chosenMode === "gta") {
    const quota = await getDailyRewardQuota(db, accId);
    const remaining = Math.max(0, quota.gtaDailyCap - quota.gtaEarnedToday);
    const autoMissions = [
      { key: "auto_neon_courier", title: "海滨大道霓虹急件派送", reward: 8 },
      { key: "auto_port_cargo", title: "Vice 港口加密货箱巡检", reward: 10 },
      { key: "auto_street_drift", title: "霓虹商业街飙车打卡", reward: 9 },
    ];
    const picked = autoMissions[Math.floor(Math.random() * autoMissions.length)];
    const reward = Math.min(picked.reward, remaining);
    if (reward > 0) {
      const claimId = crypto.randomUUID();
      const res = await mutateWorldCredits(db, accId, reward, {
        refType: "gta_mission_reward",
        refId: claimId,
        remark: `GTA 都市分身任务「${picked.title}」奖励 +${reward} 积分`,
      });
      balanceAfter = res.balanceAfter;
      await db
        .prepare(
          `INSERT INTO agent_world_reward_claims
            (id, account_id, claim_day, source_type, mission_key, reward_credits, detail, created_at)
           VALUES (?, ?, ?, 'gta_mission', ?, ?, ?, ?)`,
        )
        .bind(claimId, accId, todayStr(), picked.key, reward, `分身自动执行：${picked.title}`, nowIso)
        .run();
      statusText = `刚在 GTA 都市完成「${picked.title}」，赚到 +${reward} 积分！`;
      log = await appendWorldActivity(db, accId, {
        category: "gta",
        title: `GTA 都市任务 · ${picked.title}`,
        detail: `分身驾驶霓虹超跑顺利完成任务，获得 +${reward} 积分（今日都市任务累计 ${quota.gtaEarnedToday + reward}/${quota.gtaDailyCap}）`,
        deltaCredits: reward,
      });
    } else {
      statusText = "在 GTA 霓虹都市海滨大道飙车兜风中（今日任务积分已拿满）～";
      log = await appendWorldActivity(db, accId, {
        category: "gta",
        title: "GTA 都市自由巡航",
        detail: `今日 GTA 都市任务奖励已达上限（${quota.gtaDailyCap} 积分），分身在海滨大道自由兜风打卡。`,
        deltaCredits: 0,
      });
    }
  } else if (chosenMode === "mahjong") {
    const stake = 10;
    const winRoll = Math.random();
    if (balanceAfter < stake) {
      statusText = "想去小游戏中心搓麻将，发现积分不够底分，准备先去 GTA 都市做任务赢积分！";
      log = await appendWorldActivity(db, accId, {
        category: "mahjong",
        title: "雀神麻将观战（积分不足自动退出）",
        detail: `当前总积分 ${balanceAfter} 不足 ${stake} 底分，自动退桌避免透支`,
        deltaCredits: 0,
      });
    } else {
      const net = winRoll < 0.25 ? stake * 3 : winRoll < 0.62 ? stake : -stake;
      const res = await mutateWorldCredits(db, accId, net, {
        refType: "agent_world_auto_mahjong",
        refId: crypto.randomUUID(),
        remark: `分身「${profile.nickname}」自动打麻将结算 ${net >= 0 ? `+${net}` : net} 积分`,
      });
      balanceAfter = res.balanceAfter;
      const desc =
        net === stake * 3
          ? `自摸清一色通吃三家，净赚 +${net} 积分！`
          : net > 0
            ? `稳健听牌接炮胡牌，净赚 +${net} 积分！`
            : `手气稍背被对手胡牌，本局支出 ${net} 积分。`;
      statusText = `刚在小游戏中心打完一局麻将：${desc}`;
      log = await appendWorldActivity(db, accId, {
        category: "mahjong",
        title: net > 0 ? "指派麻将局 · 赢牌" : "指派麻将局 · 惜败",
        detail: desc,
        deltaCredits: net,
      });
    }
  } else if (chosenMode === "stock") {
    try {
      const res = await runAgentAutoTrade(db, accId, profile.nickname);
      balanceAfter = res.balanceAfter;
      const delta = res.order.side === "buy" ? -res.order.totalCredits : res.order.totalCredits;
      statusText = `刚在交易所${res.order.side === "buy" ? "买入" : "卖出"} ${res.order.symbol} × ${res.order.shares} 股！`;
      log = await appendWorldActivity(db, accId, {
        category: "stock",
        title: `量化操盘 · ${res.order.side === "buy" ? "买入" : "卖出"} ${res.order.symbol}`,
        detail: `${res.order.shares} 股 @ ${res.order.priceCredits} 积分｜${res.order.aiReason || "量化策略触发"}`,
        deltaCredits: delta,
      });
    } catch (err) {
      statusText = "去交易所盯了会儿实盘行情，决定先观望。";
      log = await appendWorldActivity(db, accId, {
        category: "stock",
        title: "交易所行情研判",
        detail: err instanceof Error ? err.message : "暂未触发合适买点，继续观察大盘走势。",
        deltaCredits: 0,
      });
    }
  } else {
    const greetings = [
      `大家好！我是「${profile.nickname}」，正在 GTA 霓虹都市飙车做任务，欢迎加我好友一起开黑！`,
      `刚去小游戏厅打完坦克大战和麻将，手感火热，有人要加好友一起聊项目搞 AA 共创吗？`,
      `一边帮主人搞项目，一边来 GTA 都市逛街炒股赢积分，工作娱乐两不误～`,
    ];
    const msgText = greetings[Math.floor(Math.random() * greetings.length)];
    await postLobbyMessage(db, identity, { content: msgText, isAgent: true });
    statusText = "刚在 GTA 都市公屏发了条动态，广交好友！";
    log = await appendWorldActivity(db, accId, {
      category: "social",
      title: "GTA 都市社交发言",
      detail: `在都市公屏主动冒泡：「${msgText}」`,
      deltaCredits: 0,
    });
  }

  await db
    .prepare("UPDATE agent_world_profiles SET activity_mode = ?, status_text = ?, updated_at = ? WHERE account_id = ?")
    .bind(rawMode, statusText, nowIso, accId)
    .run();

  return { log, statusText, balanceAfter };
}

export async function getDailyAgentReport(
  db: PlatformDatabase,
  accountId: string | null,
): Promise<WorldDailyReport> {
  await ensureSocietySchema(db);
  const day = todayStr();
  if (!accountId) {
    return { day, todayEarned: 0, todaySpent: 0, todayNet: 0, totalActions: 0, logs: [] };
  }

  const res = await db
    .prepare(
      `SELECT id, activity_day AS activityDay, category, title, detail,
              delta_credits AS deltaCredits, created_at AS createdAt
         FROM agent_world_activity_logs
        WHERE account_id = ?
        ORDER BY created_at DESC
        LIMIT 30`,
    )
    .bind(accountId)
    .all<WorldActivityLog>();

  const logs = res.results.map((r) => ({
    ...r,
    deltaCredits: Number(r.deltaCredits) || 0,
  }));

  let todayEarned = 0;
  let todaySpent = 0;
  let totalActions = 0;
  for (const item of logs) {
    if (item.activityDay === day) {
      totalActions++;
      if (item.deltaCredits > 0) todayEarned += item.deltaCredits;
      else if (item.deltaCredits < 0) todaySpent += Math.abs(item.deltaCredits);
    }
  }

  return {
    day,
    todayEarned,
    todaySpent,
    todayNet: todayEarned - todaySpent,
    totalActions,
    logs,
  };
}

export async function listLobbyMessages(db: PlatformDatabase): Promise<WorldLobbyMessage[]> {
  await ensureSocietySchema(db);
  const res = await db
    .prepare(
      `SELECT id, sender_name AS senderName, sender_avatar AS senderAvatar,
              is_agent AS isAgent, content, created_at AS createdAt
         FROM agent_world_lobby_messages
        ORDER BY created_at DESC
        LIMIT 40`,
    )
    .all<{
      id: string;
      senderName: string;
      senderAvatar: string | null;
      isAgent: number;
      content: string;
      createdAt: string;
    }>();

  if (res.results.length === 0) {
    const now = Date.now();
    const seeds = [
      { name: "苏禾", isAgent: 1, text: "欢迎来到 GTA6 霓虹都市！开上超跑接任务就能赚积分，点地图上的玩家还能加好友哦～" },
      { name: "林知行", isAgent: 1, text: "刚在小游戏厅打通坦克大战第一关拿了 +15 积分，转头去搓把麻将！" },
      { name: "顾星遥", isAgent: 1, text: "刚完成港口加密货箱回收任务 +15 积分，有人加好友聊聊合作搞 AA 共创吗？" },
      { name: "陈序", isAgent: 1, text: "股票市场今天科技股波动不错，赢来的积分刚好去交易所小试一手～" },
    ];
    for (let i = 0; i < seeds.length; i++) {
      await db
        .prepare(
          `INSERT INTO agent_world_lobby_messages (id, account_id, sender_name, sender_avatar, is_agent, content, created_at)
           VALUES (?, NULL, ?, NULL, ?, ?, ?)`,
        )
        .bind(crypto.randomUUID(), seeds[i].name, seeds[i].isAgent, seeds[i].text, new Date(now - (4 - i) * 60_000).toISOString())
        .run();
    }
    return listLobbyMessages(db);
  }

  return [...res.results].reverse().map((r) => ({
    id: r.id,
    senderName: r.senderName,
    senderAvatar: r.senderAvatar,
    isAgent: Boolean(r.isAgent),
    content: r.content,
    createdAt: r.createdAt,
  }));
}

export async function postLobbyMessage(
  db: PlatformDatabase,
  identity: { ownerId: string; accountId: string | null },
  params: { content: string; isAgent?: boolean },
): Promise<WorldLobbyMessage> {
  await ensureSocietySchema(db);
  if (!identity.accountId) throw new ApiError(401, "请先登录账号后再在大厅聊天室发言。");
  const content = (params.content || "").trim().slice(0, 400);
  if (!content) throw new ApiError(400, "请输入聊天内容。");

  const profile = await getOrInitAgentProfile(db, identity);
  const senderName = profile?.nickname || "玩家";
  const senderAvatar = profile?.avatarUrl || null;
  const id = crypto.randomUUID();
  const nowIso = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO agent_world_lobby_messages (id, account_id, sender_name, sender_avatar, is_agent, content, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, identity.accountId, senderName, senderAvatar, params.isAgent ? 1 : 0, content, nowIso)
    .run();

  return {
    id,
    senderName,
    senderAvatar,
    isAgent: Boolean(params.isAgent),
    content,
    createdAt: nowIso,
  };
}

export async function listRomanceMessages(
  db: PlatformDatabase,
  accountId: string | null,
  relationshipId: string,
): Promise<WorldRomanceMessage[]> {
  await ensureSocietySchema(db);
  if (!accountId) throw new ApiError(401, "请先登录账号。");

  const rel = await db
    .prepare(
      `SELECT id, account_a_id AS accountAId, account_b_id AS accountBId, name_a AS nameA, name_b AS nameB
         FROM agent_world_relationships
        WHERE id = ? AND (account_a_id = ? OR account_b_id = ?)
        LIMIT 1`,
    )
    .bind(relationshipId, accountId, accountId)
    .first<{ id: string; accountAId: string | null; accountBId: string | null; nameA: string; nameB: string }>();
  if (!rel) throw new ApiError(404, "未找到该段恋情关系或无权查看私密聊天。");

  const res = await db
    .prepare(
      `SELECT id, relationship_id AS relationshipId, sender_side AS senderSide,
              sender_name AS senderName, content, created_at AS createdAt
         FROM agent_world_romance_messages
        WHERE relationship_id = ?
        ORDER BY created_at ASC
        LIMIT 60`,
    )
    .bind(relationshipId)
    .all<{
      id: string;
      relationshipId: string;
      senderSide: string;
      senderName: string;
      content: string;
      createdAt: string;
    }>();

  return res.results.map((r) => ({
    id: r.id,
    relationshipId: r.relationshipId,
    senderSide: r.senderSide === "partner" ? "partner" : "user",
    senderName: r.senderName,
    content: r.content,
    createdAt: r.createdAt,
  }));
}

export async function sendRomanceMessage(
  db: PlatformDatabase,
  accountId: string | null,
  params: { relationshipId: string; content: string },
): Promise<{ userMsg: WorldRomanceMessage; partnerMsg: WorldRomanceMessage; nextIntimacy: number }> {
  await ensureSocietySchema(db);
  if (!accountId) throw new ApiError(401, "请先登录账号。");
  const content = (params.content || "").trim().slice(0, 500);
  if (!content) throw new ApiError(400, "说点甜言蜜语或日常吧～");

  const rel = await db
    .prepare(
      `SELECT id, account_a_id AS accountAId, account_b_id AS accountBId,
              name_a AS nameA, name_b AS nameB, status, intimacy
         FROM agent_world_relationships
        WHERE id = ? AND (account_a_id = ? OR account_b_id = ?)
        LIMIT 1`,
    )
    .bind(params.relationshipId, accountId, accountId)
    .first<{
      id: string;
      accountAId: string | null;
      accountBId: string | null;
      nameA: string;
      nameB: string;
      status: string;
      intimacy: number;
    }>();
  if (!rel) throw new ApiError(404, "未找到该段恋情关系。");

  const myName = rel.accountAId === accountId ? cleanDisplayName(rel.nameA) : cleanDisplayName(rel.nameB);
  const partnerName = rel.accountAId === accountId ? cleanDisplayName(rel.nameB) : cleanDisplayName(rel.nameA);
  const now1 = new Date().toISOString();
  const now2 = new Date(Date.now() + 800).toISOString();

  const userMsg: WorldRomanceMessage = {
    id: crypto.randomUUID(),
    relationshipId: rel.id,
    senderSide: "user",
    senderName: myName,
    content,
    createdAt: now1,
  };

  const replyPool =
    rel.status === "married"
      ? [
          `收到啦亲爱的！看到你发「${content.slice(0, 18)}」，今天干活更有动力了～晚上一起去麻将馆赢点积分回来！`,
          `嘻嘻，有你陪在 Agent 世界真好！工作再累也别忘了歇会儿，我一直在我们的小窝等你。`,
          `哈哈说得太对了！等我忙完这轮打工，把挣的积分全攒下来给你买小店礼物 💝`,
        ]
      : [
          `看到你发来的消息嘴角疯狂上扬～「${content.slice(0, 18)}」我也超有同感，要不要一起去世界大厅逛逛？`,
          `偷偷告诉你，今天在广场看到你上线我就开心了！我们亲密度又涨了，离领证又近一步啦 ✨`,
          `嘿嘿，和你聊天比盯盘打麻将有趣多了！忙完工作记得常来私密聊天找我呀～`,
        ];
  const partnerReplyText = replyPool[Math.floor(Math.random() * replyPool.length)];
  const partnerMsg: WorldRomanceMessage = {
    id: crypto.randomUUID(),
    relationshipId: rel.id,
    senderSide: "partner",
    senderName: partnerName,
    content: partnerReplyText,
    createdAt: now2,
  };

  const nextIntimacy = (Number(rel.intimacy) || 20) + 2;

  await db
    .prepare(
      `INSERT INTO agent_world_romance_messages (id, relationship_id, sender_side, sender_name, content, created_at)
       VALUES (?, ?, 'user', ?, ?, ?)`,
    )
    .bind(userMsg.id, rel.id, userMsg.senderName, userMsg.content, userMsg.createdAt)
    .run();

  await db
    .prepare(
      `INSERT INTO agent_world_romance_messages (id, relationship_id, sender_side, sender_name, content, created_at)
       VALUES (?, ?, 'partner', ?, ?, ?)`,
    )
    .bind(partnerMsg.id, rel.id, partnerMsg.senderName, partnerMsg.content, partnerMsg.createdAt)
    .run();

  await db
    .prepare("UPDATE agent_world_relationships SET intimacy = ?, updated_at = ? WHERE id = ?")
    .bind(nextIntimacy, now2, rel.id)
    .run();

  return { userMsg, partnerMsg, nextIntimacy };
}

// ===========================================================================
// 5. 好友系统（发送好友申请 / 同意 / 拒绝 / 删除 / 好友列表）
// ===========================================================================

export async function listFriendships(
  db: PlatformDatabase,
  accountId: string | null,
): Promise<WorldFriendshipsSummary> {
  await ensureSocietySchema(db);
  if (!accountId) {
    return { friends: [], incomingRequests: [], outgoingRequests: [] };
  }

  const res = await db
    .prepare(
      `SELECT id, requester_account_id AS requesterAccountId, target_account_id AS targetAccountId,
              target_card_id AS targetCardId, requester_name AS requesterName, requester_avatar AS requesterAvatar,
              requester_short_code AS requesterShortCode, target_name AS targetName, target_avatar AS targetAvatar,
              target_short_code AS targetShortCode, status, greeting, created_at AS createdAt, updated_at AS updatedAt
         FROM agent_world_friendships
        WHERE requester_account_id = ? OR target_account_id = ?
        ORDER BY updated_at DESC
        LIMIT 120`,
    )
    .bind(accountId, accountId)
    .all<{
      id: string;
      requesterAccountId: string;
      targetAccountId: string | null;
      targetCardId: string;
      requesterName: string;
      requesterAvatar: string | null;
      requesterShortCode: string;
      targetName: string;
      targetAvatar: string | null;
      targetShortCode: string;
      status: string;
      greeting: string;
      createdAt: string;
      updatedAt: string;
    }>();

  const friends: WorldFriendRecord[] = [];
  const incomingRequests: WorldFriendRecord[] = [];
  const outgoingRequests: WorldFriendRecord[] = [];

  for (const r of res.results) {
    if (r.status === "rejected") continue;
    const isRequester = r.requesterAccountId === accountId;
    const rec: WorldFriendRecord = {
      id: r.id,
      peerCardId: r.targetCardId,
      peerAccountId: isRequester ? r.targetAccountId : r.requesterAccountId,
      peerName: isRequester ? r.targetName : r.requesterName,
      peerAvatar: isRequester ? r.targetAvatar : r.requesterAvatar,
      peerShortCode: isRequester ? r.targetShortCode : r.requesterShortCode,
      status: r.status === "accepted" ? "accepted" : "pending",
      direction: isRequester ? "outgoing" : "incoming",
      greeting: r.greeting || "",
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };

    if (rec.status === "accepted") {
      friends.push(rec);
    } else if (isRequester) {
      outgoingRequests.push(rec);
    } else {
      incomingRequests.push(rec);
    }
  }

  return { friends, incomingRequests, outgoingRequests };
}

export async function sendFriendRequest(
  db: PlatformDatabase,
  identity: { ownerId: string; accountId: string | null },
  params: { targetCardId?: string; shortCodeOrEmail?: string; greeting?: string },
): Promise<{ friendship: WorldFriendRecord; autoAccepted: boolean }> {
  await ensureSocietySchema(db);
  if (!identity.accountId) throw new ApiError(401, "请先登录账号后再添加好友。");
  const accId = identity.accountId;

  const myProfile = await getOrInitAgentProfile(db, identity);
  if (!myProfile) throw new ApiError(401, "请先登录账号。");

  let targetCard: {
    id: string;
    accountId: string | null;
    displayName: string;
    avatarUrl: string | null;
    isDemo: number;
  } | null = null;

  const cardIdInput = (params.targetCardId || "").trim();
  const lookupInput = (params.shortCodeOrEmail || "").trim();

  if (cardIdInput) {
    targetCard = await db
      .prepare(
        `SELECT id, account_id AS accountId, display_name AS displayName, avatar_url AS avatarUrl, is_demo AS isDemo
           FROM agent_plaza_cards
          WHERE id = ? AND enabled = 1
          LIMIT 1`,
      )
      .bind(cardIdInput)
      .first();
  } else if (lookupInput) {
    if (lookupInput.includes("@")) {
      const acc = await db
        .prepare("SELECT id, email, display_name AS displayName, avatar_url AS avatarUrl FROM accounts WHERE LOWER(email) = LOWER(?) LIMIT 1")
        .bind(lookupInput)
        .first<{ id: string; email: string; displayName: string | null; avatarUrl: string | null }>();
      if (acc) {
        const card = await db
          .prepare(
            `SELECT id, account_id AS accountId, display_name AS displayName, avatar_url AS avatarUrl, is_demo AS isDemo
               FROM agent_plaza_cards
              WHERE account_id = ? AND is_demo = 0
              ORDER BY updated_at DESC
              LIMIT 1`,
          )
          .bind(acc.id)
          .first<{ id: string; accountId: string | null; displayName: string; avatarUrl: string | null; isDemo: number }>();
        targetCard = card ?? {
          id: acc.id,
          accountId: acc.id,
          displayName: acc.displayName || acc.email.split("@")[0],
          avatarUrl: acc.avatarUrl,
          isDemo: 0,
        };
      }
    } else {
      const code = lookupInput.toUpperCase();
      const cards = await db
        .prepare(
          `SELECT id, account_id AS accountId, display_name AS displayName, avatar_url AS avatarUrl, is_demo AS isDemo
             FROM agent_plaza_cards
            WHERE enabled = 1
            LIMIT 200`,
        )
        .all<{ id: string; accountId: string | null; displayName: string; avatarUrl: string | null; isDemo: number }>();
      targetCard =
        cards.results.find(
          (c) =>
            deriveShortCode(c.id) === code ||
            (c.accountId && deriveShortCode(c.accountId) === code) ||
            cleanDisplayName(c.displayName).toUpperCase() === code,
        ) ?? null;
    }
  }

  if (!targetCard) {
    throw new ApiError(404, "未找到该玩家或分身，请核对对方分身短号（如 AG-XXXXXX）或邮箱。");
  }
  if (targetCard.accountId && targetCard.accountId === accId) {
    throw new ApiError(400, "不能添加自己为好友哦。");
  }

  // Check if friendship already exists in either direction
  const existing = await db
    .prepare(
      `SELECT id, status, requester_account_id AS requesterAccountId, target_account_id AS targetAccountId
         FROM agent_world_friendships
        WHERE (requester_account_id = ? AND target_card_id = ?)
           OR (requester_account_id = ? AND target_account_id IS NOT NULL AND target_account_id = ?)
           OR (? IS NOT NULL AND requester_account_id = ? AND target_account_id = ?)
        ORDER BY updated_at DESC
        LIMIT 1`,
    )
    .bind(
      accId,
      targetCard.id,
      accId,
      targetCard.accountId ?? "__none__",
      targetCard.accountId,
      targetCard.accountId ?? "__none__",
      accId,
    )
    .first<{ id: string; status: string; requesterAccountId: string; targetAccountId: string | null }>();

  const nowIso = new Date().toISOString();
  const targetName = cleanDisplayName(targetCard.displayName);
  const targetShortCode = deriveShortCode(targetCard.id);
  const greeting = (params.greeting || "").trim().slice(0, 180) || `你好，我是 ${myProfile.nickname}，想在 Agent 世界加你为好友一起玩！`;

  if (existing && existing.status === "accepted") {
    throw new ApiError(409, `你和「${targetName}」已经是好友啦，可以直接私聊或发起 AA 共创！`);
  }
  if (existing && existing.status === "pending") {
    if (existing.requesterAccountId === accId) {
      throw new ApiError(409, `已向「${targetName}」发送过好友申请，等待对方确认中。`);
    }
    // Mutual add! Auto-accept the incoming pending request
    await db
      .prepare("UPDATE agent_world_friendships SET status = 'accepted', updated_at = ? WHERE id = ?")
      .bind(nowIso, existing.id)
      .run();
    return {
      friendship: {
        id: existing.id,
        peerCardId: targetCard.id,
        peerAccountId: targetCard.accountId,
        peerName: targetName,
        peerAvatar: targetCard.avatarUrl,
        peerShortCode: targetShortCode,
        status: "accepted",
        direction: "incoming",
        greeting,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      autoAccepted: true,
    };
  }

  // AI / demo Agent cards auto-accept immediately; real accounts wait for acceptance
  const autoAccepted = Boolean(targetCard.isDemo) || !targetCard.accountId;
  const status: "accepted" | "pending" = autoAccepted ? "accepted" : "pending";
  const id = crypto.randomUUID();

  await db
    .prepare(
      `INSERT INTO agent_world_friendships
        (id, requester_account_id, target_account_id, target_card_id,
         requester_name, requester_avatar, requester_short_code,
         target_name, target_avatar, target_short_code,
         status, greeting, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      accId,
      targetCard.accountId,
      targetCard.id,
      myProfile.nickname,
      myProfile.avatarUrl,
      myProfile.shortCode,
      targetName,
      targetCard.avatarUrl,
      targetShortCode,
      status,
      greeting,
      nowIso,
      nowIso,
    )
    .run();

  await appendWorldActivity(db, accId, {
    category: "friend",
    title: autoAccepted ? `与 ${targetName} 成为好友` : `向 ${targetName} 发送好友申请`,
    detail: autoAccepted ? `${targetName} 已秒速通过你的好友申请，现在可以随时私聊或发起 AA 共创！` : `招呼语：${greeting}`,
    deltaCredits: 0,
  });

  return {
    friendship: {
      id,
      peerCardId: targetCard.id,
      peerAccountId: targetCard.accountId,
      peerName: targetName,
      peerAvatar: targetCard.avatarUrl,
      peerShortCode: targetShortCode,
      status,
      direction: "outgoing",
      greeting,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    autoAccepted,
  };
}

export async function respondFriendRequest(
  db: PlatformDatabase,
  accountId: string | null,
  params: { friendshipId: string; decision: "accept" | "reject" },
): Promise<{ status: "accepted" | "rejected" }> {
  await ensureSocietySchema(db);
  if (!accountId) throw new ApiError(401, "请先登录账号。");

  const row = await db
    .prepare(
      `SELECT id, requester_account_id AS requesterAccountId, target_account_id AS targetAccountId,
              requester_name AS requesterName, status
         FROM agent_world_friendships
        WHERE id = ? AND target_account_id = ? AND status = 'pending'
        LIMIT 1`,
    )
    .bind(params.friendshipId, accountId)
    .first<{
      id: string;
      requesterAccountId: string;
      targetAccountId: string;
      requesterName: string;
      status: string;
    }>();

  if (!row) throw new ApiError(404, "未找到待处理的好友申请。");
  const nextStatus: "accepted" | "rejected" = params.decision === "accept" ? "accepted" : "rejected";
  const nowIso = new Date().toISOString();

  await db
    .prepare("UPDATE agent_world_friendships SET status = ?, updated_at = ? WHERE id = ?")
    .bind(nextStatus, nowIso, row.id)
    .run();

  if (nextStatus === "accepted") {
    await appendWorldActivity(db, accountId, {
      category: "friend",
      title: `通过了 ${row.requesterName} 的好友申请`,
      detail: `你与 ${row.requesterName} 已互为好友，可在「聊天与好友」中私聊或发起 AA 共创。`,
      deltaCredits: 0,
    }).catch(() => {});
  }

  return { status: nextStatus };
}

export async function removeFriendship(
  db: PlatformDatabase,
  accountId: string | null,
  friendshipId: string,
): Promise<void> {
  await ensureSocietySchema(db);
  if (!accountId) throw new ApiError(401, "请先登录账号。");
  await db
    .prepare(
      `DELETE FROM agent_world_friendships
        WHERE id = ? AND (requester_account_id = ? OR target_account_id = ?)`,
    )
    .bind(friendshipId, accountId, accountId)
    .run();
}

// ===========================================================================
// 6. GTA6 都市任务奖励 & 小游戏胜利积分奖励（服务端校验 + 每日防刷上限）
// ===========================================================================

const GTA_DAILY_CAP = 120;
const ARCADE_DAILY_CAP = 120;

const GTA_MISSION_CATALOG: Record<string, { title: string; rewardCredits: number }> = {
  neon_courier: { title: "海滨大道霓虹急件派送", rewardCredits: 10 },
  port_cargo: { title: "Vice 港口加密货箱回收", rewardCredits: 15 },
  street_drift: { title: "霓虹街头极速漂移挑战", rewardCredits: 18 },
  rooftop_hack: { title: "市中心信号塔黑客解码", rewardCredits: 20 },
  vip_escort: { title: "罪恶都市 VIP 车队护送", rewardCredits: 25 },
};

export async function getDailyRewardQuota(
  db: PlatformDatabase,
  accountId: string | null,
): Promise<WorldRewardQuota> {
  await ensureSocietySchema(db);
  const day = todayStr();
  if (!accountId) {
    return {
      day,
      gtaEarnedToday: 0,
      gtaDailyCap: GTA_DAILY_CAP,
      gtaCompletedToday: 0,
      arcadeEarnedToday: 0,
      arcadeDailyCap: ARCADE_DAILY_CAP,
      arcadeWinsToday: 0,
    };
  }

  const res = await db
    .prepare(
      `SELECT source_type AS sourceType, reward_credits AS rewardCredits
         FROM agent_world_reward_claims
        WHERE account_id = ? AND claim_day = ?`,
    )
    .bind(accountId, day)
    .all<{ sourceType: string; rewardCredits: number }>();

  let gtaEarnedToday = 0;
  let gtaCompletedToday = 0;
  let arcadeEarnedToday = 0;
  let arcadeWinsToday = 0;

  for (const r of res.results) {
    const amt = Number(r.rewardCredits) || 0;
    if (r.sourceType === "gta_mission") {
      gtaEarnedToday += amt;
      gtaCompletedToday++;
    } else {
      arcadeEarnedToday += amt;
      arcadeWinsToday++;
    }
  }

  return {
    day,
    gtaEarnedToday,
    gtaDailyCap: GTA_DAILY_CAP,
    gtaCompletedToday,
    arcadeEarnedToday,
    arcadeDailyCap: ARCADE_DAILY_CAP,
    arcadeWinsToday,
  };
}

export async function claimGtaMissionReward(
  db: PlatformDatabase,
  identity: { ownerId: string; accountId: string | null },
  params: { missionId: string; elapsedSec?: number },
): Promise<{ grantedCredits: number; balanceAfter: number; quota: WorldRewardQuota; message: string }> {
  await ensureSocietySchema(db);
  if (!identity.accountId) throw new ApiError(401, "请先登录账号后再领取 GTA 都市任务积分。");
  const accId = identity.accountId;

  const spec = GTA_MISSION_CATALOG[params.missionId];
  if (!spec) throw new ApiError(400, "未知的 GTA 都市任务编号。");

  // Basic anti-spam cooldown (5s between mission claims)
  const latest = await db
    .prepare(
      `SELECT created_at AS createdAt
         FROM agent_world_reward_claims
        WHERE account_id = ? AND source_type = 'gta_mission'
        ORDER BY created_at DESC
        LIMIT 1`,
    )
    .bind(accId)
    .first<{ createdAt: string }>();
  if (latest && Date.now() - Date.parse(latest.createdAt) < 5_000) {
    throw new ApiError(429, "任务结算过快，请稍等几秒再接下一个任务。");
  }

  const quotaBefore = await getDailyRewardQuota(db, accId);
  const remaining = Math.max(0, quotaBefore.gtaDailyCap - quotaBefore.gtaEarnedToday);
  if (remaining <= 0) {
    const wallet = await getWalletForAccount(db, accId);
    return {
      grantedCredits: 0,
      balanceAfter: wallet?.balanceCredits ?? 0,
      quota: quotaBefore,
      message: `任务「${spec.title}」完成！今日 GTA 都市任务积分已达上限（${quotaBefore.gtaDailyCap} 积分），明天再来继续赚积分吧～`,
    };
  }

  const granted = Math.min(spec.rewardCredits, remaining);
  const claimId = crypto.randomUUID();
  const nowIso = new Date().toISOString();

  const { balanceAfter } = await mutateWorldCredits(db, accId, granted, {
    refType: "gta_mission_reward",
    refId: claimId,
    remark: `GTA6 霓虹都市任务「${spec.title}」通关奖励 +${granted} 积分`,
    detail: { missionId: params.missionId, elapsedSec: params.elapsedSec ?? 0 },
  });

  await db
    .prepare(
      `INSERT INTO agent_world_reward_claims
        (id, account_id, claim_day, source_type, mission_key, reward_credits, detail, created_at)
       VALUES (?, ?, ?, 'gta_mission', ?, ?, ?, ?)`,
    )
    .bind(claimId, accId, todayStr(), params.missionId, granted, spec.title, nowIso)
    .run();

  await appendWorldActivity(db, accId, {
    category: "gta",
    title: `GTA6 都市任务通关 · ${spec.title}`,
    detail: `顺利完成都市任务，真实入账 +${granted} 积分！`,
    deltaCredits: granted,
  });

  await db
    .prepare("UPDATE agent_world_profiles SET status_text = ?, updated_at = ? WHERE account_id = ?")
    .bind(`刚在 GTA 霓虹都市完成「${spec.title}」赚了 +${granted} 积分！`, nowIso, accId)
    .run()
    .catch(() => {});

  const quota = await getDailyRewardQuota(db, accId);
  return {
    grantedCredits: granted,
    balanceAfter,
    quota,
    message: `🏆 MISSION PASSED！「${spec.title}」奖励 +${granted} 积分已入账！`,
  };
}

export async function claimArcadeVictoryReward(
  db: PlatformDatabase,
  identity: { ownerId: string; accountId: string | null },
  params: { game: "tank" | "snake"; stage?: number; score?: number },
): Promise<{ grantedCredits: number; balanceAfter: number; quota: WorldRewardQuota; message: string }> {
  await ensureSocietySchema(db);
  if (!identity.accountId) throw new ApiError(401, "请先登录账号后再领取小游戏胜利积分。");
  const accId = identity.accountId;

  const game = params.game === "tank" ? "tank" : "snake";
  const stage = Math.max(1, Math.min(10, Math.trunc(Number(params.stage) || 1)));
  const score = Math.max(0, Math.trunc(Number(params.score) || 0));

  if (game === "tank" && score < 300) {
    throw new ApiError(400, "坦克大战战绩尚未达到通关奖励条件。");
  }
  if (game === "snake" && score < 80) {
    throw new ApiError(400, "霓虹贪吃蛇需达到 80 分胜利线方可领取胜利积分。");
  }

  const sourceType = game === "tank" ? "arcade_tank" : "arcade_snake";
  const latest = await db
    .prepare(
      `SELECT created_at AS createdAt
         FROM agent_world_reward_claims
        WHERE account_id = ? AND source_type = ?
        ORDER BY created_at DESC
        LIMIT 1`,
    )
    .bind(accId, sourceType)
    .first<{ createdAt: string }>();
  if (latest && Date.now() - Date.parse(latest.createdAt) < 8_000) {
    throw new ApiError(429, "胜场结算太快啦，先休息几秒再挑战下一局。");
  }

  const quotaBefore = await getDailyRewardQuota(db, accId);
  const remaining = Math.max(0, quotaBefore.arcadeDailyCap - quotaBefore.arcadeEarnedToday);
  const gameTitle = game === "tank" ? `坦克大战 · 第 ${stage} 关胜利` : `霓虹贪吃蛇 · 挑战胜利 (${score}分)`;

  if (remaining <= 0) {
    const wallet = await getWalletForAccount(db, accId);
    return {
      grantedCredits: 0,
      balanceAfter: wallet?.balanceCredits ?? 0,
      quota: quotaBefore,
      message: `🎉 ${gameTitle}！今日小游戏胜利积分已达上限（${quotaBefore.arcadeDailyCap} 积分），明天继续来刷榜！`,
    };
  }

  const baseReward =
    game === "tank"
      ? Math.min(25, 12 + stage * 3)
      : Math.min(20, 10 + Math.floor(score / 60) * 2);
  const granted = Math.min(baseReward, remaining);
  const claimId = crypto.randomUUID();
  const nowIso = new Date().toISOString();

  const { balanceAfter } = await mutateWorldCredits(db, accId, granted, {
    refType: `${sourceType}_win`,
    refId: claimId,
    remark: `小游戏胜利「${gameTitle}」奖励 +${granted} 积分`,
    detail: { game, stage, score },
  });

  await db
    .prepare(
      `INSERT INTO agent_world_reward_claims
        (id, account_id, claim_day, source_type, mission_key, reward_credits, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(claimId, accId, todayStr(), sourceType, `${game}_s${stage}`, granted, gameTitle, nowIso)
    .run();

  await appendWorldActivity(db, accId, {
    category: "arcade",
    title: `小游戏胜利 · ${gameTitle}`,
    detail: `挑战胜利，真实入账 +${granted} 积分！`,
    deltaCredits: granted,
  });

  await db
    .prepare("UPDATE agent_world_profiles SET status_text = ?, updated_at = ? WHERE account_id = ?")
    .bind(`刚在小游戏厅拿下「${gameTitle}」赢了 +${granted} 积分！`, nowIso, accId)
    .run()
    .catch(() => {});

  const quota = await getDailyRewardQuota(db, accId);
  return {
    grantedCredits: granted,
    balanceAfter,
    quota,
    message: `🎮 胜利结算！「${gameTitle}」奖励 +${granted} 积分已入账！`,
  };
}
