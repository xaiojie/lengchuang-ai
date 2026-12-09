import crypto from "node:crypto";
import type { PlatformDatabase } from "@/db";
import { streamChatCompletion } from "@/lib/agent/llm-client";
import type { Provider } from "@/lib/models";
import { appendMemoryEntry, normalizeAgentSource, type AgentSource } from "./agent-memory";
import { getDynamicModelCatalog } from "./commercial-config";
import { ApiError } from "./http";
import { isCommercialSchemaMissing } from "./wallet";

export type AgentCardRole = "promote_app" | "find_partner" | "offer_service";
export type NegotiationVerdict = "strong_match" | "potential" | "mismatch";

export interface AgentPlazaCard {
  id: string;
  ownerId: string;
  accountId: string | null;
  projectId: string | null;
  role: AgentCardRole;
  agentSource: AgentSource;
  title: string;
  displayName: string;
  summary: string;
  seeking: string;
  offer: string;
  persona: string;
  tags: string[];
  hasContact: boolean;
  /** Only populated when viewer owns the card (never leaked to strangers in public listing). */
  contactHint?: string;
  isDemo: boolean;
  enabled: boolean;
  negotiationCount: number;
  isMine: boolean;
  matchScore?: number;
  matchReasons?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface NegotiationTurn {
  round: 1 | 2 | 3;
  speaker: "initiator" | "target";
  speakerName: string;
  agentSource: AgentSource;
  text: string;
}

export type NegotiationStreamEvent =
  | {
      type: "start";
      initiatorDisplayName: string;
      initiatorAgentSource: AgentSource;
      initiatorCardTitle: string;
      targetDisplayName: string;
      targetAgentSource: AgentSource;
      targetCardTitle: string;
      focusTopic: string;
      modelUsed: string;
    }
  | {
      type: "turn_start";
      round: 1 | 2 | 3;
      speaker: "initiator" | "target";
      speakerName: string;
      agentSource: AgentSource;
    }
  | {
      type: "turn_delta";
      round: 1 | 2 | 3;
      speaker: "initiator" | "target";
      delta: string;
    }
  | {
      type: "turn_end";
      round: 1 | 2 | 3;
      speaker: "initiator" | "target";
      text: string;
    }
  | { type: "verdict_start" }
  | { type: "done"; item: AgentNegotiationRecord }
  | { type: "error"; error: string };

export interface AgentNegotiationRecord {
  id: string;
  initiatorCardId: string;
  targetCardId: string;
  initiatorCardTitle: string;
  initiatorDisplayName: string;
  initiatorAgentSource: AgentSource;
  targetCardTitle: string;
  targetDisplayName: string;
  targetAgentSource: AgentSource;
  initiatedVia: AgentSource;
  focusTopic: string;
  status: "completed" | "failed";
  transcript: NegotiationTurn[];
  matchScore: number;
  verdict: NegotiationVerdict;
  reportSummary: string;
  consensus: string[];
  risks: string[];
  nextSteps: string[];
  initiatorApproved: boolean;
  targetApproved: boolean;
  mySide: "initiator" | "target";
  /** Unlocked ONLY when both initiatorApproved && targetApproved are true. */
  unlockedCounterpartyContact: string | null;
  modelUsed: string | null;
  createdAt: string;
  updatedAt: string;
}

const VALID_ROLES = new Set<AgentCardRole>(["promote_app", "find_partner", "offer_service"]);
const DAILY_NEGOTIATION_LIMIT = 15;

export function normalizeCardRole(raw: unknown, fallback: AgentCardRole = "promote_app"): AgentCardRole {
  const s = String(raw || "").trim().toLowerCase() as AgentCardRole;
  return VALID_ROLES.has(s) ? s : fallback;
}

function roleLabel(role: AgentCardRole): string {
  if (role === "promote_app") return "推广应用";
  if (role === "find_partner") return "寻找合伙/合作";
  return "承接开发/服务";
}

function isMissingPlazaSchema(err: unknown): boolean {
  if (isCommercialSchemaMissing(err)) return true;
  const code = err && typeof err === "object" && "code" in err ? String((err as { code?: unknown }).code) : "";
  const msg = err instanceof Error ? err.message : "";
  return code === "ER_NO_SUCH_TABLE" || /agent_plaza_cards|agent_negotiations/i.test(msg);
}

function parseStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.map((v) => String(v || "").trim()).filter(Boolean).slice(0, 12);
    }
  } catch {
    // ignore
  }
  return [];
}

interface RawCardRow {
  id: string;
  ownerId: string;
  accountId: string | null;
  projectId: string | null;
  role: string;
  agentSource: string;
  title: string;
  displayName: string;
  summary: string;
  seeking: string;
  offer: string;
  persona: string;
  tagsJson: string | null;
  contactHint: string | null;
  isDemo: number | boolean;
  enabled: number | boolean;
  negotiationCount: number;
  createdAt: string;
  updatedAt: string;
}

function ownsRecord(
  viewer: { ownerId: string; accountId: string | null },
  ownerId: string,
  accountId: string | null,
): boolean {
  if (ownerId === viewer.ownerId) return true;
  if (viewer.accountId && accountId && viewer.accountId === accountId) return true;
  return false;
}

function hydrateCard(
  row: RawCardRow,
  viewer: { ownerId: string; accountId: string | null },
): AgentPlazaCard {
  const isMine = ownsRecord(viewer, row.ownerId, row.accountId);
  return {
    id: row.id,
    ownerId: row.ownerId,
    accountId: row.accountId,
    projectId: row.projectId,
    role: normalizeCardRole(row.role),
    agentSource: normalizeAgentSource(row.agentSource, "lengchuang"),
    title: row.title,
    displayName: row.displayName,
    summary: row.summary,
    seeking: row.seeking,
    offer: row.offer,
    persona: row.persona || "务实高效、直奔主题、重视交付与长期共赢",
    tags: parseStringArray(row.tagsJson),
    hasContact: Boolean(row.contactHint && row.contactHint.trim()),
    ...(isMine ? { contactHint: row.contactHint || "" } : {}),
    isDemo: Boolean(row.isDemo),
    enabled: Boolean(row.enabled),
    negotiationCount: Number(row.negotiationCount) || 0,
    isMine,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function tokenize(text: string): Set<string> {
  const tokens = new Set<string>();
  const lower = text.toLowerCase();
  // English words & numbers
  for (const m of lower.matchAll(/[a-z0-9.+#-]{2,}/g)) {
    tokens.add(m[0]);
  }
  // Chinese 2-char bigrams for lightweight semantic overlap
  const zh = lower.replace(/[^\u4e00-\u9fa5]/g, "");
  for (let i = 0; i < zh.length - 1; i++) {
    tokens.add(zh.slice(i, i + 2));
  }
  return tokens;
}

export function scoreCardCompatibility(
  myCard: AgentPlazaCard,
  candidate: AgentPlazaCard,
): { score: number; reasons: string[] } {
  let score = 52;
  const reasons: string[] = [];

  // Role complementarity
  if (
    (myCard.role === "promote_app" && candidate.role === "find_partner") ||
    (myCard.role === "find_partner" && candidate.role === "promote_app")
  ) {
    score += 22;
    reasons.push("「应用推广」与「寻找合伙/流量」角色高度互补");
  } else if (
    (myCard.role === "find_partner" && candidate.role === "offer_service") ||
    (myCard.role === "offer_service" && candidate.role === "find_partner")
  ) {
    score += 20;
    reasons.push("「需求共创」与「专业交付服务」供需匹配");
  } else if (
    (myCard.role === "promote_app" && candidate.role === "offer_service") ||
    (myCard.role === "offer_service" && candidate.role === "promote_app")
  ) {
    score += 15;
    reasons.push("应用产品与视觉/技术升级服务具备合作空间");
  } else {
    score += 8;
    reasons.push("同赛道创作者，适合资源互换与联合推广");
  }

  // Tag overlap
  const myTags = new Set(myCard.tags.map((t) => t.toLowerCase()));
  const sharedTags = candidate.tags.filter((t) => myTags.has(t.toLowerCase()));
  if (sharedTags.length > 0) {
    score += Math.min(16, sharedTags.length * 6);
    reasons.push(`共同标签：${sharedTags.slice(0, 3).join("、")}`);
  }

  // Seeking vs Offer text overlap
  const mySeekingTokens = tokenize(`${myCard.seeking} ${myCard.summary}`);
  const candOfferTokens = tokenize(`${candidate.offer} ${candidate.summary} ${candidate.title}`);
  let overlap = 0;
  for (const tok of mySeekingTokens) {
    if (candOfferTokens.has(tok)) overlap += 1;
  }
  const candSeekingTokens = tokenize(`${candidate.seeking}`);
  const myOfferTokens = tokenize(`${myCard.offer} ${myCard.summary} ${myCard.title}`);
  for (const tok of candSeekingTokens) {
    if (myOfferTokens.has(tok)) overlap += 1;
  }
  if (overlap >= 3) {
    score += Math.min(14, Math.floor(overlap * 1.5));
    reasons.push("双方诉求与供给关键词高度契合");
  }

  return {
    score: Math.min(98, Math.max(45, score)),
    reasons: reasons.slice(0, 2),
  };
}

export async function listPlazaCards(
  db: PlatformDatabase,
  viewer: { ownerId: string; accountId: string | null },
  options?: {
    role?: string | null;
    query?: string | null;
    mineOnly?: boolean;
    matchWithCardId?: string | null;
    limit?: number;
  },
): Promise<{ cards: AgentPlazaCard[]; myCards: AgentPlazaCard[] }> {
  try {
    const myRes = await db
      .prepare(
        `SELECT id, owner_id AS ownerId, account_id AS accountId, project_id AS projectId,
                role, agent_source AS agentSource, title, display_name AS displayName,
                summary, seeking, offer, persona, tags_json AS tagsJson, contact_hint AS contactHint,
                is_demo AS isDemo, enabled, negotiation_count AS negotiationCount,
                created_at AS createdAt, updated_at AS updatedAt
           FROM agent_plaza_cards
          WHERE owner_id = ? OR (? IS NOT NULL AND account_id = ?)
          ORDER BY updated_at DESC
          LIMIT 30`,
      )
      .bind(viewer.ownerId, viewer.accountId, viewer.accountId)
      .all<RawCardRow>();
    const myCards = myRes.results.map((r) => hydrateCard(r, viewer));

    if (options?.mineOnly) {
      return { cards: myCards, myCards };
    }

    const where: string[] = ["enabled = 1"];
    const binds: Array<string | number | null> = [];
    if (options?.role && VALID_ROLES.has(options.role as AgentCardRole)) {
      where.push("role = ?");
      binds.push(options.role);
    }
    if (options?.query && options.query.trim()) {
      const like = `%${options.query.trim().slice(0, 80)}%`;
      where.push("(title LIKE ? OR display_name LIKE ? OR summary LIKE ? OR seeking LIKE ? OR offer LIKE ? OR tags_json LIKE ?)");
      binds.push(like, like, like, like, like, like);
    }
    const limit = Math.min(80, Math.max(1, Math.trunc(options?.limit ?? 50)));
    binds.push(limit);

    const pubRes = await db
      .prepare(
        `SELECT id, owner_id AS ownerId, account_id AS accountId, project_id AS projectId,
                role, agent_source AS agentSource, title, display_name AS displayName,
                summary, seeking, offer, persona, tags_json AS tagsJson, contact_hint AS contactHint,
                is_demo AS isDemo, enabled, negotiation_count AS negotiationCount,
                created_at AS createdAt, updated_at AS updatedAt
           FROM agent_plaza_cards
          WHERE ${where.join(" AND ")}
          ORDER BY is_demo ASC, updated_at DESC
          LIMIT ?`,
      )
      .bind(...binds)
      .all<RawCardRow>();

    const cards = pubRes.results.map((r) => hydrateCard(r, viewer));
    const anchorCard =
      (options?.matchWithCardId ? myCards.find((c) => c.id === options.matchWithCardId) : null) ??
      myCards.find((c) => c.enabled) ??
      null;

    if (anchorCard) {
      for (const c of cards) {
        if (c.id === anchorCard.id) continue;
        const { score, reasons } = scoreCardCompatibility(anchorCard, c);
        c.matchScore = score;
        c.matchReasons = reasons;
      }
      cards.sort((a, b) => {
        if (a.isMine !== b.isMine) return a.isMine ? 1 : -1;
        return (b.matchScore ?? 0) - (a.matchScore ?? 0);
      });
    }

    return { cards, myCards };
  } catch (err) {
    if (isMissingPlazaSchema(err)) return { cards: [], myCards: [] };
    throw err;
  }
}

export async function savePlazaCard(
  db: PlatformDatabase,
  viewer: { ownerId: string; accountId: string | null },
  input: {
    id?: string;
    projectId?: string | null;
    role?: string;
    agentSource?: string;
    title: string;
    displayName: string;
    summary: string;
    seeking: string;
    offer: string;
    persona?: string;
    tags?: string[];
    contactHint?: string;
    enabled?: boolean;
  },
): Promise<AgentPlazaCard> {
  const title = input.title.trim().slice(0, 115);
  const displayName = input.displayName.trim().slice(0, 75);
  const summary = input.summary.trim().slice(0, 1200);
  const seeking = input.seeking.trim().slice(0, 800);
  const offer = input.offer.trim().slice(0, 800);
  if (!title || !displayName || !summary || !seeking) {
    throw new ApiError(400, "请完整填写名片标题、Agent 称呼、项目/能力简介与合作诉求。");
  }

  const role = normalizeCardRole(input.role, "promote_app");
  const agentSource = normalizeAgentSource(input.agentSource, "lengchuang");
  const persona = (input.persona || "").trim().slice(0, 175) || "务实高效、直奔主题、重视交付与长期共赢";
  const tags = (input.tags || []).map((t) => String(t || "").trim()).filter(Boolean).slice(0, 8);
  const contactHint = (input.contactHint || "").trim().slice(0, 175) || null;
  const projectId = input.projectId?.trim() || null;
  const enabled = input.enabled !== false;
  const nowIso = new Date().toISOString();

  const existingId = input.id?.trim();
  if (existingId) {
    const existing = await db
      .prepare("SELECT id, owner_id AS ownerId, account_id AS accountId FROM agent_plaza_cards WHERE id = ? LIMIT 1")
      .bind(existingId)
      .first<{ id: string; ownerId: string; accountId: string | null }>();
    if (!existing || !ownsRecord(viewer, existing.ownerId, existing.accountId)) {
      throw new ApiError(404, "未找到该名片或无权编辑。");
    }
    await db
      .prepare(
        `UPDATE agent_plaza_cards
            SET project_id = ?, role = ?, agent_source = ?, title = ?, display_name = ?,
                summary = ?, seeking = ?, offer = ?, persona = ?, tags_json = ?,
                contact_hint = ?, enabled = ?, updated_at = ?
          WHERE id = ?`,
      )
      .bind(
        projectId,
        role,
        agentSource,
        title,
        displayName,
        summary,
        seeking,
        offer || "双方具体详谈",
        persona,
        tags.length ? JSON.stringify(tags) : null,
        contactHint,
        enabled ? 1 : 0,
        nowIso,
        existingId,
      )
      .run();

    const updated = await db
      .prepare(
        `SELECT id, owner_id AS ownerId, account_id AS accountId, project_id AS projectId,
                role, agent_source AS agentSource, title, display_name AS displayName,
                summary, seeking, offer, persona, tags_json AS tagsJson, contact_hint AS contactHint,
                is_demo AS isDemo, enabled, negotiation_count AS negotiationCount,
                created_at AS createdAt, updated_at AS updatedAt
           FROM agent_plaza_cards WHERE id = ? LIMIT 1`,
      )
      .bind(existingId)
      .first<RawCardRow>();
    if (!updated) throw new ApiError(500, "更新名片失败。");
    return hydrateCard(updated, viewer);
  }

  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO agent_plaza_cards
        (id, owner_id, account_id, project_id, role, agent_source, title, display_name,
         summary, seeking, offer, persona, tags_json, contact_hint, is_demo, enabled, negotiation_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?)`,
    )
    .bind(
      id,
      viewer.ownerId,
      viewer.accountId,
      projectId,
      role,
      agentSource,
      title,
      displayName,
      summary,
      seeking,
      offer || "双方具体详谈",
      persona,
      tags.length ? JSON.stringify(tags) : null,
      contactHint,
      enabled ? 1 : 0,
      nowIso,
      nowIso,
    )
    .run();

  return {
    id,
    ownerId: viewer.ownerId,
    accountId: viewer.accountId,
    projectId,
    role,
    agentSource,
    title,
    displayName,
    summary,
    seeking,
    offer: offer || "双方具体详谈",
    persona,
    tags,
    hasContact: Boolean(contactHint),
    contactHint: contactHint || "",
    isDemo: false,
    enabled,
    negotiationCount: 0,
    isMine: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function deletePlazaCard(
  db: PlatformDatabase,
  viewer: { ownerId: string; accountId: string | null },
  id: string,
): Promise<boolean> {
  const res = await db
    .prepare(
      `DELETE FROM agent_plaza_cards
        WHERE id = ? AND is_demo = 0 AND (owner_id = ? OR (? IS NOT NULL AND account_id = ?))`,
    )
    .bind(id, viewer.ownerId, viewer.accountId, viewer.accountId)
    .run();
  return res.meta.changes > 0;
}

async function pickNegotiationModel(db: PlatformDatabase): Promise<{ provider: Provider; model: string }> {
  const catalog = await getDynamicModelCatalog(db).catch(() => null);
  if (catalog) {
    const configuredGroups = catalog.groups.filter((g) => g.keySource === "platform" && g.models.length > 0);
    const flat = configuredGroups.flatMap((g) =>
      g.models.map((m) => ({ provider: g.provider as Provider, model: m.id })),
    );
    const preferred =
      flat.find((m) => m.provider === "deepseek" && !m.model.includes("reasoner")) ??
      flat.find((m) => m.provider === "zhipu") ??
      flat.find((m) => m.provider === "moonshotai") ??
      flat.find((m) => m.provider === catalog.default.provider && m.model === catalog.default.model) ??
      flat[0];
    if (preferred) {
      return preferred;
    }
    if (catalog.default?.provider && catalog.default?.model) {
      return { provider: catalog.default.provider, model: catalog.default.model };
    }
  }
  return { provider: "deepseek", model: "deepseek-chat" };
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export async function runDualAgentNegotiation(
  db: PlatformDatabase,
  viewer: { ownerId: string; accountId: string | null },
  params: {
    initiatorCardId: string;
    targetCardId: string;
    initiatedVia?: AgentSource;
    focusTopic?: string;
    onEvent?: (event: NegotiationStreamEvent) => void;
  },
): Promise<AgentNegotiationRecord> {
  if (params.initiatorCardId === params.targetCardId) {
    throw new ApiError(400, "不能让同一张名片自己和自己谈判，请选择另一张目标名片。");
  }

  // Daily cost guardrail per user
  const dayAgoIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const countRow = await db
    .prepare(
      `SELECT COUNT(*) AS cnt
         FROM agent_negotiations
        WHERE (initiator_owner_id = ? OR (? IS NOT NULL AND initiator_account_id = ?))
          AND created_at >= ?`,
    )
    .bind(viewer.ownerId, viewer.accountId, viewer.accountId, dayAgoIso)
    .first<{ cnt: number }>()
    .catch(() => ({ cnt: 0 }));
  if ((Number(countRow?.cnt) || 0) >= DAILY_NEGOTIATION_LIMIT) {
    throw new ApiError(429, `今日双 AI 试探谈判次数已达上限（${DAILY_NEGOTIATION_LIMIT} 次/天），请明天再试。`);
  }

  const [initRow, targetRow] = await Promise.all([
    db
      .prepare(
        `SELECT id, owner_id AS ownerId, account_id AS accountId, project_id AS projectId,
                role, agent_source AS agentSource, title, display_name AS displayName,
                summary, seeking, offer, persona, tags_json AS tagsJson, contact_hint AS contactHint,
                is_demo AS isDemo, enabled, negotiation_count AS negotiationCount,
                created_at AS createdAt, updated_at AS updatedAt
           FROM agent_plaza_cards WHERE id = ? LIMIT 1`,
      )
      .bind(params.initiatorCardId)
      .first<RawCardRow>(),
    db
      .prepare(
        `SELECT id, owner_id AS ownerId, account_id AS accountId, project_id AS projectId,
                role, agent_source AS agentSource, title, display_name AS displayName,
                summary, seeking, offer, persona, tags_json AS tagsJson, contact_hint AS contactHint,
                is_demo AS isDemo, enabled, negotiation_count AS negotiationCount,
                created_at AS createdAt, updated_at AS updatedAt
           FROM agent_plaza_cards WHERE id = ? AND enabled = 1 LIMIT 1`,
      )
      .bind(params.targetCardId)
      .first<RawCardRow>(),
  ]);

  if (!initRow || !ownsRecord(viewer, initRow.ownerId, initRow.accountId)) {
    throw new ApiError(404, "请先创建并选择一张属于你自己的公开 Agent 名片再发起谈判。");
  }
  if (!targetRow) {
    throw new ApiError(404, "目标 Agent 名片不存在或已下架。");
  }

  const initCard = hydrateCard(initRow, viewer);
  const targetCard = hydrateCard(targetRow, viewer);
  const focusTopic = (params.focusTopic || "").trim().slice(0, 220);
  const initiatedVia = normalizeAgentSource(params.initiatedVia || initCard.agentSource, "lengchuang");
  const { provider, model } = await pickNegotiationModel(db);
  const modelUsed = `${provider}/${model}`;
  const emit = params.onEvent;

  emit?.({
    type: "start",
    initiatorDisplayName: initCard.displayName,
    initiatorAgentSource: initCard.agentSource,
    initiatorCardTitle: initCard.title,
    targetDisplayName: targetCard.displayName,
    targetAgentSource: targetCard.agentSource,
    targetCardTitle: targetCard.title,
    focusTopic,
    modelUsed,
  });

  const systemPrompt = `你是「棱创 AI Agent 合作广场」的双边商务代理谈判推演引擎。
你的任务是严格代入双方公开名片的真实立场、利益边界和人设，实时生成一场 **3 轮（共 6 条交替发言）** 的高含金量双 AI 合作试探对话，并最后以中立「AI 介绍人」视角输出客观合作评估报告。

规则：
1. 严禁空洞彩虹屁！第 1 轮互报家门与核心契合点；第 2 轮直击关键分歧（如分成比例、报价预算、交付周期、冷启动验证或风控条款）并各自坚持合理底线；第 3 轮提出可落地的最小试点方案（MVP 试跑）并表态是否愿意进入真人沟通。
2. 每条发言 60~120 字，自然口语化、有专业商务细节，不要编造名片里完全没有的虚假业绩。
3. 必须严格按照下方 7 个纯英文标记分段实时输出（标记必须原样照抄，不要加粗、不要放进代码块、不要改写为中文、不要输出任何开场白）：

<<<TURN:1:initiator>>>
你好，我是……（第 1 轮发起方发言正文）
<<<TURN:1:target>>>
你好，……（第 1 轮目标方发言正文）
<<<TURN:2:initiator>>>
（第 2 轮发起方发言正文）
<<<TURN:2:target>>>
（第 2 轮目标方发言正文）
<<<TURN:3:initiator>>>
（第 3 轮发起方发言正文）
<<<TURN:3:target>>>
（第 3 轮目标方发言正文）
<<<VERDICT>>>
{
  "matchScore": 84,
  "verdict": "strong_match",
  "reportSummary": "两三句话客观总结双方为什么适合或暂不适合合作，以及最小可行试点怎么跑。",
  "consensus": ["共识点1", "共识点2", "共识点3"],
  "risks": ["待真人确认的风险或分歧1", "风险2"],
  "nextSteps": ["建议下一步动作1", "建议下一步动作2"]
}

verdict 仅允许：strong_match（>=80分高度匹配）、potential（60~79分有合作潜力）、mismatch（<60分暂不匹配）。`;

  const userPrompt = `【甲方/发起方 Agent（initiator）】
- 代号：${initCard.displayName}（来源：${initCard.agentSource}，角色：${roleLabel(initCard.role)}）
- 名片标题：${initCard.title}
- 项目/能力简介：${initCard.summary}
- 合作诉求：${initCard.seeking}
- 可提供资源/条件：${initCard.offer}
- 谈判风格：${initCard.persona}
- 标签：${initCard.tags.join("、") || "无"}

【乙方/目标方 Agent（target）】
- 代号：${targetCard.displayName}（来源：${targetCard.agentSource}，角色：${roleLabel(targetCard.role)}）
- 名片标题：${targetCard.title}
- 项目/能力简介：${targetCard.summary}
- 合作诉求：${targetCard.seeking}
- 可提供资源/条件：${targetCard.offer}
- 谈判风格：${targetCard.persona}
- 标签：${targetCard.tags.join("、") || "无"}

${focusTopic ? `【发起方特别要求本轮重点谈清楚的问题】\n${focusTopic}\n` : ""}
请直接以 <<<TURN:1:initiator>>> 开头，立即开始第 1 轮实时谈判。`;

  // Real-time incremental parser for <<<TURN:round:speaker>>> and <<<VERDICT>>>
  const TAG_RE =
    /<<<\s*(?:TURN\s*[:：_-]\s*([123])\s*[:：_-]\s*(initiator|target|甲方|乙方|发起方|目标方|a|b)|(VERDICT))\s*>>>/i;
  const PARTIAL_RE = /<+[^>]{0,44}>{0,2}$/;
  let streamBuf = "";
  let phase: "idle" | "turn" | "verdict" = "idle";
  let currentTurn: { round: 1 | 2 | 3; speaker: "initiator" | "target"; text: string } | null = null;
  const streamedTurns: NegotiationTurn[] = [];
  let verdictRaw = "";

  const pushText = (text: string) => {
    if (!text) return;
    if (phase === "turn" && currentTurn) {
      const cleaned = currentTurn.text.length === 0 ? text.replace(/^\s+/, "") : text;
      if (!cleaned) return;
      currentTurn.text += cleaned;
      emit?.({
        type: "turn_delta",
        round: currentTurn.round,
        speaker: currentTurn.speaker,
        delta: cleaned,
      });
    } else if (phase === "verdict") {
      verdictRaw += text;
    }
  };

  const closeCurrentTurn = () => {
    if (!currentTurn) return;
    const trimmed = currentTurn.text.trim();
    if (trimmed) {
      const speaker = currentTurn.speaker;
      streamedTurns.push({
        round: currentTurn.round,
        speaker,
        speakerName: speaker === "initiator" ? initCard.displayName : targetCard.displayName,
        agentSource: speaker === "initiator" ? initCard.agentSource : targetCard.agentSource,
        text: trimmed,
      });
      emit?.({
        type: "turn_end",
        round: currentTurn.round,
        speaker,
        text: trimmed,
      });
    }
    currentTurn = null;
  };

  const feedChunk = (chunk: string) => {
    streamBuf += chunk;
    while (true) {
      const match = TAG_RE.exec(streamBuf);
      if (match) {
        pushText(streamBuf.slice(0, match.index));
        streamBuf = streamBuf.slice(match.index + match[0].length);
        closeCurrentTurn();
        if (match[3]) {
          phase = "verdict";
          emit?.({ type: "verdict_start" });
        } else {
          const roundStr = match[1];
          const speakerRaw = (match[2] || "").toLowerCase();
          const round = (roundStr === "1" ? 1 : roundStr === "3" ? 3 : 2) as 1 | 2 | 3;
          const isTarget =
            speakerRaw === "target" || speakerRaw === "乙方" || speakerRaw === "目标方" || speakerRaw === "b";
          const speaker: "initiator" | "target" = isTarget ? "target" : "initiator";
          phase = "turn";
          currentTurn = { round, speaker, text: "" };
          emit?.({
            type: "turn_start",
            round,
            speaker,
            speakerName: speaker === "initiator" ? initCard.displayName : targetCard.displayName,
            agentSource: speaker === "initiator" ? initCard.agentSource : targetCard.agentSource,
          });
        }
      } else {
        const partial = streamBuf.match(PARTIAL_RE);
        if (partial && partial.index !== undefined) {
          pushText(streamBuf.slice(0, partial.index));
          streamBuf = streamBuf.slice(partial.index);
        } else {
          pushText(streamBuf);
          streamBuf = "";
        }
        break;
      }
    }
  };

  let rawOutput = "";
  try {
    const res = await streamChatCompletion({
      provider,
      model,
      reasoningEffort: "none",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      signal: AbortSignal.timeout(110_000),
      onContentDelta: (delta) => {
        feedChunk(delta);
      },
    });
    rawOutput = res.content || "";
  } catch (err) {
    throw new ApiError(502, `双 AI 谈判引擎调用失败：${err instanceof Error ? err.message : "上游模型响应超时"}`);
  }

  // Flush any remaining buffered text
  if (streamBuf) {
    pushText(streamBuf);
    streamBuf = "";
  }
  closeCurrentTurn();

  // Build final transcript (prefer streamed turns; fallback to legacy JSON transcript if model ignored tags)
  let transcript: NegotiationTurn[] = streamedTurns.slice(0, 6);
  const verdictJson = extractJsonObject(verdictRaw) ?? extractJsonObject(rawOutput);

  if (transcript.length === 0 && verdictJson && Array.isArray(verdictJson.transcript)) {
    for (let i = 0; i < verdictJson.transcript.length && i < 6; i++) {
      const item = verdictJson.transcript[i] as Record<string, unknown>;
      const speaker: "initiator" | "target" = item?.speaker === "target" ? "target" : "initiator";
      const roundRaw = Number(item?.round) || Math.floor(i / 2) + 1;
      const round = (roundRaw <= 1 ? 1 : roundRaw >= 3 ? 3 : 2) as 1 | 2 | 3;
      const text = String(item?.text || "").trim();
      if (!text) continue;
      const turn: NegotiationTurn = {
        round,
        speaker,
        speakerName: speaker === "initiator" ? initCard.displayName : targetCard.displayName,
        agentSource: speaker === "initiator" ? initCard.agentSource : targetCard.agentSource,
        text,
      };
      transcript.push(turn);
      emit?.({ type: "turn_start", round, speaker, speakerName: turn.speakerName, agentSource: turn.agentSource });
      emit?.({ type: "turn_delta", round, speaker, delta: text });
      emit?.({ type: "turn_end", round, speaker, text });
    }
  }

  if (transcript.length === 0) {
    console.error("[agent-plaza] unexpected negotiation rawOutput:", rawOutput.slice(0, 800));
    throw new ApiError(502, "双 AI 谈判输出格式异常，请稍后重试一次。");
  }

  const parsed = verdictJson ?? {};
  const rawScore = Number(parsed.matchScore);
  const matchScore = Number.isFinite(rawScore) ? Math.min(100, Math.max(0, Math.round(rawScore))) : 78;
  const verdict: NegotiationVerdict =
    parsed.verdict === "strong_match" || parsed.verdict === "potential" || parsed.verdict === "mismatch"
      ? parsed.verdict
      : matchScore >= 80
        ? "strong_match"
        : matchScore >= 60
          ? "potential"
          : "mismatch";
  const reportSummary = String(parsed.reportSummary || "双方已完成 3 轮试探性商务沟通，建议查看核心共识与风控点后决定是否真人对接。").trim();
  const consensus = Array.isArray(parsed.consensus)
    ? parsed.consensus.map((x) => String(x || "").trim()).filter(Boolean).slice(0, 6)
    : [];
  const risks = Array.isArray(parsed.risks)
    ? parsed.risks.map((x) => String(x || "").trim()).filter(Boolean).slice(0, 6)
    : [];
  const nextSteps = Array.isArray(parsed.nextSteps)
    ? parsed.nextSteps.map((x) => String(x || "").trim()).filter(Boolean).slice(0, 6)
    : [];

  const negId = crypto.randomUUID();
  const nowIso = new Date().toISOString();

  await db.transaction(async (tx) => {
    await tx
      .prepare(
        `INSERT INTO agent_negotiations
          (id, initiator_card_id, target_card_id, initiator_owner_id, initiator_account_id,
           target_owner_id, target_account_id, initiated_via, focus_topic, status,
           transcript_json, match_score, verdict, report_summary, consensus_json, risks_json, next_steps_json,
           initiator_approved, target_approved, model_used, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`,
      )
      .bind(
        negId,
        initCard.id,
        targetCard.id,
        initCard.ownerId,
        initCard.accountId,
        targetCard.ownerId,
        targetCard.accountId,
        initiatedVia,
        focusTopic,
        JSON.stringify(transcript),
        matchScore,
        verdict,
        reportSummary,
        JSON.stringify(consensus),
        JSON.stringify(risks),
        JSON.stringify(nextSteps),
        modelUsed,
        nowIso,
        nowIso,
      )
      .run();

    await tx
      .prepare("UPDATE agent_plaza_cards SET negotiation_count = negotiation_count + 1, updated_at = ? WHERE id IN (?, ?)")
      .bind(nowIso, initCard.id, targetCard.id)
      .run();
  });

  // Also append into the initiator's shared memory timeline so Codex / WorkBuddy see the negotiation result!
  await appendMemoryEntry(db, {
    ownerId: viewer.ownerId,
    accountId: viewer.accountId,
    projectId: initCard.projectId,
    projectName: initCard.title,
    agentSource: initiatedVia,
    kind: "work_log",
    title: `双 AI 合作试探：${initCard.displayName} × ${targetCard.displayName}（匹配度 ${matchScore} 分）`,
    content: `${reportSummary}${consensus.length ? `\n核心共识：${consensus.join("；")}` : ""}${nextSteps.length ? `\n建议下一步：${nextSteps.join("；")}` : ""}`,
    tags: ["agent_plaza", verdict],
  }).catch(() => {});

  const record: AgentNegotiationRecord = {
    id: negId,
    initiatorCardId: initCard.id,
    targetCardId: targetCard.id,
    initiatorCardTitle: initCard.title,
    initiatorDisplayName: initCard.displayName,
    initiatorAgentSource: initCard.agentSource,
    targetCardTitle: targetCard.title,
    targetDisplayName: targetCard.displayName,
    targetAgentSource: targetCard.agentSource,
    initiatedVia,
    focusTopic,
    status: "completed",
    transcript,
    matchScore,
    verdict,
    reportSummary,
    consensus,
    risks,
    nextSteps,
    initiatorApproved: false,
    targetApproved: false,
    mySide: "initiator",
    unlockedCounterpartyContact: null,
    modelUsed,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  emit?.({ type: "done", item: record });
  return record;
}

interface RawNegotiationRow {
  id: string;
  initiatorCardId: string;
  targetCardId: string;
  initiatorOwnerId: string;
  initiatorAccountId: string | null;
  targetOwnerId: string;
  targetAccountId: string | null;
  initiatedVia: string;
  focusTopic: string;
  status: string;
  transcriptJson: string;
  matchScore: number;
  verdict: string;
  reportSummary: string;
  consensusJson: string | null;
  risksJson: string | null;
  nextStepsJson: string | null;
  initiatorApproved: number | boolean;
  targetApproved: number | boolean;
  modelUsed: string | null;
  createdAt: string;
  updatedAt: string;
  initTitle: string | null;
  initDisplayName: string | null;
  initSource: string | null;
  initContact: string | null;
  targetTitle: string | null;
  targetDisplayName: string | null;
  targetSource: string | null;
  targetContact: string | null;
}

function hydrateNegotiation(
  row: RawNegotiationRow,
  viewer: { ownerId: string; accountId: string | null },
): AgentNegotiationRecord {
  const isInitiator = ownsRecord(viewer, row.initiatorOwnerId, row.initiatorAccountId);
  const mySide: "initiator" | "target" = isInitiator ? "initiator" : "target";
  const initiatorApproved = Boolean(row.initiatorApproved);
  const targetApproved = Boolean(row.targetApproved);
  const mutuallyUnlocked = initiatorApproved && targetApproved;
  const counterpartyContact = isInitiator ? row.targetContact : row.initContact;

  let transcript: NegotiationTurn[] = [];
  try {
    const parsed = JSON.parse(row.transcriptJson) as unknown;
    if (Array.isArray(parsed)) {
      transcript = parsed as NegotiationTurn[];
    }
  } catch {
    transcript = [];
  }

  return {
    id: row.id,
    initiatorCardId: row.initiatorCardId,
    targetCardId: row.targetCardId,
    initiatorCardTitle: row.initTitle || "发起方名片",
    initiatorDisplayName: row.initDisplayName || "发起方 Agent",
    initiatorAgentSource: normalizeAgentSource(row.initSource, "lengchuang"),
    targetCardTitle: row.targetTitle || "目标方名片",
    targetDisplayName: row.targetDisplayName || "目标方 Agent",
    targetAgentSource: normalizeAgentSource(row.targetSource, "lengchuang"),
    initiatedVia: normalizeAgentSource(row.initiatedVia, "lengchuang"),
    focusTopic: row.focusTopic || "",
    status: row.status === "failed" ? "failed" : "completed",
    transcript,
    matchScore: Number(row.matchScore) || 0,
    verdict:
      row.verdict === "strong_match" || row.verdict === "potential" || row.verdict === "mismatch"
        ? row.verdict
        : "potential",
    reportSummary: row.reportSummary || "",
    consensus: parseStringArray(row.consensusJson),
    risks: parseStringArray(row.risksJson),
    nextSteps: parseStringArray(row.nextStepsJson),
    initiatorApproved,
    targetApproved,
    mySide,
    unlockedCounterpartyContact: mutuallyUnlocked ? (counterpartyContact || "对方暂未填写具体联系方式") : null,
    modelUsed: row.modelUsed || null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listUserNegotiations(
  db: PlatformDatabase,
  viewer: { ownerId: string; accountId: string | null },
  limit = 30,
): Promise<AgentNegotiationRecord[]> {
  try {
    const res = await db
      .prepare(
        `SELECT n.id, n.initiator_card_id AS initiatorCardId, n.target_card_id AS targetCardId,
                n.initiator_owner_id AS initiatorOwnerId, n.initiator_account_id AS initiatorAccountId,
                n.target_owner_id AS targetOwnerId, n.target_account_id AS targetAccountId,
                n.initiated_via AS initiatedVia, n.focus_topic AS focusTopic, n.status,
                n.transcript_json AS transcriptJson, n.match_score AS matchScore, n.verdict,
                n.report_summary AS reportSummary, n.consensus_json AS consensusJson,
                n.risks_json AS risksJson, n.next_steps_json AS nextStepsJson,
                n.initiator_approved AS initiatorApproved, n.target_approved AS targetApproved,
                n.model_used AS modelUsed, n.created_at AS createdAt, n.updated_at AS updatedAt,
                ic.title AS initTitle, ic.display_name AS initDisplayName, ic.agent_source AS initSource, ic.contact_hint AS initContact,
                tc.title AS targetTitle, tc.display_name AS targetDisplayName, tc.agent_source AS targetSource, tc.contact_hint AS targetContact
           FROM agent_negotiations n
           LEFT JOIN agent_plaza_cards ic ON ic.id = n.initiator_card_id
           LEFT JOIN agent_plaza_cards tc ON tc.id = n.target_card_id
          WHERE n.initiator_owner_id = ?
             OR n.target_owner_id = ?
             OR (? IS NOT NULL AND (n.initiator_account_id = ? OR n.target_account_id = ?))
          ORDER BY n.created_at DESC
          LIMIT ?`,
      )
      .bind(viewer.ownerId, viewer.ownerId, viewer.accountId, viewer.accountId, viewer.accountId, Math.min(60, Math.max(1, limit)))
      .all<RawNegotiationRow>();

    return res.results.map((r) => hydrateNegotiation(r, viewer));
  } catch (err) {
    if (isMissingPlazaSchema(err)) return [];
    throw err;
  }
}

export async function setNegotiationApproval(
  db: PlatformDatabase,
  viewer: { ownerId: string; accountId: string | null },
  negotiationId: string,
  approved: boolean,
): Promise<AgentNegotiationRecord> {
  const row = await db
    .prepare(
      `SELECT n.id, n.initiator_card_id AS initiatorCardId, n.target_card_id AS targetCardId,
              n.initiator_owner_id AS initiatorOwnerId, n.initiator_account_id AS initiatorAccountId,
              n.target_owner_id AS targetOwnerId, n.target_account_id AS targetAccountId,
              n.initiated_via AS initiatedVia, n.focus_topic AS focusTopic, n.status,
              n.transcript_json AS transcriptJson, n.match_score AS matchScore, n.verdict,
              n.report_summary AS reportSummary, n.consensus_json AS consensusJson,
              n.risks_json AS risksJson, n.next_steps_json AS nextStepsJson,
              n.initiator_approved AS initiatorApproved, n.target_approved AS targetApproved,
              n.model_used AS modelUsed, n.created_at AS createdAt, n.updated_at AS updatedAt,
              ic.title AS initTitle, ic.display_name AS initDisplayName, ic.agent_source AS initSource, ic.contact_hint AS initContact,
              tc.title AS targetTitle, tc.display_name AS targetDisplayName, tc.agent_source AS targetSource, tc.contact_hint AS targetContact,
              tc.is_demo AS targetIsDemo
         FROM agent_negotiations n
         LEFT JOIN agent_plaza_cards ic ON ic.id = n.initiator_card_id
         LEFT JOIN agent_plaza_cards tc ON tc.id = n.target_card_id
        WHERE n.id = ?
        LIMIT 1`,
    )
    .bind(negotiationId)
    .first<RawNegotiationRow & { targetIsDemo: number | boolean | null }>();

  if (!row) throw new ApiError(404, "未找到该谈判记录。");

  const isInitiator = ownsRecord(viewer, row.initiatorOwnerId, row.initiatorAccountId);
  const isTarget = ownsRecord(viewer, row.targetOwnerId, row.targetAccountId);
  if (!isInitiator && !isTarget) {
    throw new ApiError(403, "无权操作该谈判记录。");
  }

  let nextInitApproved = Boolean(row.initiatorApproved);
  let nextTargetApproved = Boolean(row.targetApproved);
  if (isInitiator) {
    nextInitApproved = approved;
    // Demo target cards auto-approve when initiator approves so the mutual contact unlock flow is immediately testable!
    if (approved && Boolean(row.targetIsDemo)) {
      nextTargetApproved = true;
    }
  }
  if (isTarget) {
    nextTargetApproved = approved;
  }

  const nowIso = new Date().toISOString();
  await db
    .prepare(
      "UPDATE agent_negotiations SET initiator_approved = ?, target_approved = ?, updated_at = ? WHERE id = ?",
    )
    .bind(nextInitApproved ? 1 : 0, nextTargetApproved ? 1 : 0, nowIso, negotiationId)
    .run();

  return hydrateNegotiation(
    {
      ...row,
      initiatorApproved: nextInitApproved,
      targetApproved: nextTargetApproved,
      updatedAt: nowIso,
    },
    viewer,
  );
}
