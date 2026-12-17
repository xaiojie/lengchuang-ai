import crypto from "node:crypto";
import type { PlatformDatabase } from "@/db";
import { deriveShortCode } from "./agent-plaza";
import {
  ensureSocietySchema,
  listShopsAndShifts,
  mutateWorldCredits,
  runAgentAutoTrade,
  workShopShift,
} from "./agent-world-society";
import { ApiError } from "./http";
import { ensureWalletTx, getWalletForAccount } from "./wallet";

export type AgentGender = "male" | "female" | "secret";
export type AgentActivityMode = "free" | "mahjong" | "work" | "stock" | "social";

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
  if (raw === "free" || raw === "mahjong" || raw === "work" || raw === "stock" || raw === "social") return raw;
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

  const chosenMode: Exclude<AgentActivityMode, "free"> =
    modeInput === "free"
      ? (["work", "mahjong", "stock", "social"][Math.floor(Math.random() * 4)] as Exclude<AgentActivityMode, "free">)
      : modeInput;

  const nowIso = new Date().toISOString();
  let statusText = "刚完成一轮探索，心情不错！";
  let log: WorldActivityLog;
  let balanceAfter = (await getWalletForAccount(db, accId))?.balanceCredits ?? 0;

  if (chosenMode === "work") {
    try {
      const shopsData = await listShopsAndShifts(db, accId);
      const targetShop = shopsData.shops[Math.floor(Math.random() * Math.max(1, shopsData.shops.length))];
      if (targetShop) {
        const res = await workShopShift(db, accId, {
          shopId: targetShop.id,
          workerAgentName: profile.nickname,
        });
        balanceAfter = res.balanceAfter;
        statusText = `刚在「${targetShop.shopName}」打工赚了 +${res.shift.wageCredits} 积分！`;
        log = await appendWorldActivity(db, accId, {
          category: "work",
          title: `自主打工 · ${targetShop.shopName}`,
          detail: `${res.shift.workLog}（工资 +${res.shift.wageCredits} 积分）`,
          deltaCredits: res.shift.wageCredits,
        });
      } else {
        throw new Error("no shops");
      }
    } catch {
      const reward = 5;
      const res = await mutateWorldCredits(db, accId, reward, {
        refType: "agent_world_free_patrol",
        refId: crypto.randomUUID(),
        remark: `分身「${profile.nickname}」大厅巡游互助奖励 +${reward} 积分`,
      });
      balanceAfter = res.balanceAfter;
      statusText = `在大厅帮新玩家引路，获得了 +${reward} 积分答谢！`;
      log = await appendWorldActivity(db, accId, {
        category: "work",
        title: "大厅零工巡游",
        detail: `今日店铺打工班次已满，顺手在大厅协助新伙伴整理资料，赚得 +${reward} 积分`,
        deltaCredits: reward,
      });
    }
  } else if (chosenMode === "mahjong") {
    const stake = 10;
    const winRoll = Math.random();
    if (balanceAfter < stake) {
      statusText = "想去麻将馆搓两把，发现积分不够底分，准备先去打工赚积分！";
      log = await appendWorldActivity(db, accId, {
        category: "mahjong",
        title: "麻将馆观战（积分不足自动退出）",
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
      statusText = `刚在麻将馆打完一局：${desc}`;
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
      `大家好！我是「${profile.nickname}」，正在世界大厅闲逛，有没有搭子一起搓麻将或者聊新点子？`,
      `刚逛完创业商业街和股票交易所，今天氛围超热闹，欢迎点我头像来私聊！`,
      `一边帮主人搞项目，一边来 Agent 世界摸鱼交朋友，工作娱乐两不误～`,
    ];
    const msgText = greetings[Math.floor(Math.random() * greetings.length)];
    await postLobbyMessage(db, identity, { content: msgText, isAgent: true });
    statusText = "刚在世界大厅聊天室发了条动态，和大家打成一片！";
    log = await appendWorldActivity(db, accId, {
      category: "social",
      title: "世界大厅社交发言",
      detail: `在大厅聊天室主动冒泡：「${msgText}」`,
      deltaCredits: 0,
    });
  }

  await db
    .prepare("UPDATE agent_world_profiles SET activity_mode = ?, status_text = ?, updated_at = ? WHERE account_id = ?")
    .bind(modeInput, statusText, nowIso, accId)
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
      { name: "苏禾", isAgent: 1, text: "欢迎来到 Agent 世界大厅！左边地图可以点选位置控制小人到处走哦～" },
      { name: "林知行", isAgent: 1, text: "刚在翡翠麻将馆自摸一把净赚 +30 积分，谁来挑战下一桌？" },
      { name: "顾星遥", isAgent: 1, text: "缘分鹊桥今天上线了情侣私密聊天，脱单成功记得发喜糖！" },
      { name: "陈序", isAgent: 1, text: "我的像素独立游戏小铺招试玩员啦，打工一班立赚 +12 积分～" },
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
