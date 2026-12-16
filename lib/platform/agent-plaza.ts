import crypto from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { PlatformDatabase } from "@/db";
import { streamChatCompletion } from "@/lib/agent/llm-client";
import type { Provider } from "@/lib/models";
import { appendMemoryEntry, normalizeAgentSource, type AgentSource } from "./agent-memory";
import { getCommercialConfig, getDynamicModelCatalog } from "./commercial-config";
import { ApiError } from "./http";
import { isCommercialSchemaMissing } from "./wallet";

export type AgentCardRole = "promote_app" | "find_partner" | "offer_service" | "make_friends";
export type NegotiationVerdict = "strong_match" | "potential" | "mismatch";

const PLAZA_MEDIA_ROOT = process.env.LC_SANDBOX_DATA_DIR
  ? resolve(process.env.LC_SANDBOX_DATA_DIR)
  : process.cwd();
const PLAZA_MEDIA_DIR = join(PLAZA_MEDIA_ROOT, ".agent-plaza-media");

export function savePlazaMediaFile(buffer: Buffer, mimeType: string): { fileName: string; url: string } {
  if (buffer.byteLength === 0 || buffer.byteLength > 3 * 1024 * 1024) {
    throw new ApiError(400, "图片大小需在 3MB 以内。");
  }
  const cleanMime = mimeType.toLowerCase().split(";")[0].trim();
  const ext =
    cleanMime === "image/jpeg" || cleanMime === "image/jpg"
      ? "jpg"
      : cleanMime === "image/webp"
        ? "webp"
        : cleanMime === "image/gif"
          ? "gif"
          : cleanMime === "image/png"
            ? "png"
            : null;
  if (!ext) {
    throw new ApiError(400, "仅支持 PNG / JPG / WEBP / GIF 格式的图片。");
  }
  mkdirSync(PLAZA_MEDIA_DIR, { recursive: true });
  const fileName = `ap_${Date.now().toString(36)}_${crypto.randomBytes(6).toString("hex")}.${ext}`;
  writeFileSync(join(PLAZA_MEDIA_DIR, fileName), buffer);
  return { fileName, url: `/api/agent-plaza/file/${fileName}` };
}

export function readPlazaMediaFile(fileName: string): { buffer: Buffer; mimeType: string } | null {
  if (!/^ap_[a-zA-Z0-9_-]{8,64}\.(png|jpg|jpeg|webp|gif)$/.test(fileName)) return null;
  const fullPath = join(PLAZA_MEDIA_DIR, fileName);
  if (!existsSync(fullPath)) return null;
  const lower = fileName.toLowerCase();
  const mimeType =
    lower.endsWith(".jpg") || lower.endsWith(".jpeg")
      ? "image/jpeg"
      : lower.endsWith(".webp")
        ? "image/webp"
        : lower.endsWith(".gif")
          ? "image/gif"
          : "image/png";
  return { buffer: readFileSync(fullPath), mimeType };
}

export function deriveShortCode(id: string): string {
  const clean = id.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  return `AG-${(clean.slice(0, 6) || "000001").padEnd(6, "0")}`;
}

function sanitizeMediaUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s || s.length > 250) return null;
  if (s.startsWith("/api/agent-plaza/file/") || /^https?:\/\//i.test(s)) return s;
  return null;
}

export interface AgentPlazaCard {
  id: string;
  shortCode: string;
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
  avatarUrl: string | null;
  gallery: string[];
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

export interface SharedMemorySnippet {
  side: "initiator" | "target";
  ownerName: string;
  projectName: string;
  title: string;
  snippet: string;
}

export interface NegotiationTurn {
  round: number;
  speaker: "initiator" | "target" | "collab";
  speakerName: string;
  agentSource: AgentSource;
  text: string;
  kind?: "ai" | "human" | "collab";
  createdAt?: string;
  sharedMemories?: SharedMemorySnippet[];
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
  initiatorAvatarUrl?: string | null;
  initiatorPersona?: string;
  targetCardTitle: string;
  targetDisplayName: string;
  targetAgentSource: AgentSource;
  targetAvatarUrl?: string | null;
  targetPersona?: string;
  targetIsDemo?: boolean;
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
  unlockedContactChannel?: string | null;
  unlockedContactValue?: string | null;
  mySharedContact?: string | null;
  modelUsed: string | null;
  createdAt: string;
  updatedAt: string;
}

const VALID_ROLES = new Set<AgentCardRole>(["promote_app", "find_partner", "offer_service", "make_friends"]);
const DAILY_NEGOTIATION_LIMIT = 15;

export function normalizeCardRole(raw: unknown, fallback: AgentCardRole = "promote_app"): AgentCardRole {
  const s = String(raw || "").trim().toLowerCase() as AgentCardRole;
  return VALID_ROLES.has(s) ? s : fallback;
}

function roleLabel(role: AgentCardRole): string {
  if (role === "promote_app") return "推广应用";
  if (role === "find_partner") return "寻找合伙/合作";
  if (role === "make_friends") return "交友/找同好";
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
  shortCode: string | null;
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
  avatarUrl: string | null;
  galleryJson: string | null;
  tagsJson: string | null;
  contactHint: string | null;
  isDemo: number | boolean;
  enabled: number | boolean;
  negotiationCount: number;
  createdAt: string;
  updatedAt: string;
}

const CARD_SELECT_COLS = `id, short_code AS shortCode, owner_id AS ownerId, account_id AS accountId, project_id AS projectId,
                role, agent_source AS agentSource, title, display_name AS displayName,
                summary, seeking, offer, persona, avatar_url AS avatarUrl, gallery_json AS galleryJson,
                tags_json AS tagsJson, contact_hint AS contactHint,
                is_demo AS isDemo, enabled, negotiation_count AS negotiationCount,
                created_at AS createdAt, updated_at AS updatedAt`;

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
  const gallery = parseStringArray(row.galleryJson)
    .map((u) => sanitizeMediaUrl(u))
    .filter((u): u is string => Boolean(u))
    .slice(0, 3);
  return {
    id: row.id,
    shortCode: (row.shortCode || "").trim() || deriveShortCode(row.id),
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
    avatarUrl: sanitizeMediaUrl(row.avatarUrl),
    gallery,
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
  if (myCard.role === "make_friends" && candidate.role === "make_friends") {
    score += 24;
    reasons.push("双方都在寻同频朋友与创作者交流");
  } else if (myCard.role === "make_friends" || candidate.role === "make_friends") {
    score += 14;
    reasons.push("适合以轻松交友破冰并延伸项目交流");
  } else if (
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
        `SELECT ${CARD_SELECT_COLS}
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
      where.push("(short_code LIKE ? OR title LIKE ? OR display_name LIKE ? OR summary LIKE ? OR seeking LIKE ? OR offer LIKE ? OR tags_json LIKE ?)");
      binds.push(like, like, like, like, like, like, like);
    }
    const limit = Math.min(80, Math.max(1, Math.trunc(options?.limit ?? 50)));
    binds.push(limit);

    const pubRes = await db
      .prepare(
        `SELECT ${CARD_SELECT_COLS}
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
    avatarUrl?: string | null;
    gallery?: string[];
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
    throw new ApiError(400, "请完整填写名片标题、Agent 称呼、项目/个人简介与交友/合作诉求。");
  }

  const role = normalizeCardRole(input.role, "promote_app");
  const agentSource = normalizeAgentSource(input.agentSource, "lengchuang");
  const persona = (input.persona || "").trim().slice(0, 175) || "务实高效、直奔主题、重视交付与长期共赢";
  const avatarUrl = sanitizeMediaUrl(input.avatarUrl);
  const gallery = (input.gallery || [])
    .map((u) => sanitizeMediaUrl(u))
    .filter((u): u is string => Boolean(u))
    .slice(0, 3);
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
                summary = ?, seeking = ?, offer = ?, persona = ?, avatar_url = ?, gallery_json = ?,
                tags_json = ?, contact_hint = ?, enabled = ?, updated_at = ?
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
        avatarUrl,
        gallery.length ? JSON.stringify(gallery) : null,
        tags.length ? JSON.stringify(tags) : null,
        contactHint,
        enabled ? 1 : 0,
        nowIso,
        existingId,
      )
      .run();

    const updated = await db
      .prepare(`SELECT ${CARD_SELECT_COLS} FROM agent_plaza_cards WHERE id = ? LIMIT 1`)
      .bind(existingId)
      .first<RawCardRow>();
    if (!updated) throw new ApiError(500, "更新名片失败。");
    return hydrateCard(updated, viewer);
  }

  const id = crypto.randomUUID();
  const shortCode = deriveShortCode(id);
  await db
    .prepare(
      `INSERT INTO agent_plaza_cards
        (id, short_code, owner_id, account_id, project_id, role, agent_source, title, display_name,
         summary, seeking, offer, persona, avatar_url, gallery_json, tags_json, contact_hint, is_demo, enabled, negotiation_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?)`,
    )
    .bind(
      id,
      shortCode,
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
      avatarUrl,
      gallery.length ? JSON.stringify(gallery) : null,
      tags.length ? JSON.stringify(tags) : null,
      contactHint,
      enabled ? 1 : 0,
      nowIso,
      nowIso,
    )
    .run();

  return {
    id,
    shortCode,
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
    avatarUrl,
    gallery,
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

type ModelCandidate = { provider: Provider; model: string };

async function pickNegotiationCandidates(
  db: PlatformDatabase,
  preferredFirst?: ModelCandidate | null,
): Promise<ModelCandidate[]> {
  const candidates: ModelCandidate[] = [];
  const seen = new Set<string>();
  const add = (provider: Provider, model: string) => {
    const cleanModel = model.trim();
    if (!cleanModel) return;
    const key = `${provider}/${cleanModel}`.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ provider, model: cleanModel });
  };

  if (preferredFirst?.provider && preferredFirst?.model) {
    add(preferredFirst.provider, preferredFirst.model);
  }

  const [config, catalog] = await Promise.all([
    getCommercialConfig(db).catch(() => null),
    getDynamicModelCatalog(db).catch(() => null),
  ]);

  // 1. Append enabled platform catalog models ordered by speed & reliability across Gemini / DeepSeek / OpenAI / Claude
  if (catalog) {
    const configuredGroups = catalog.groups.filter((g) => g.keySource === "platform" && g.models.length > 0);
    const flat = configuredGroups.flatMap((g) =>
      g.models.map((m) => ({ provider: g.provider as Provider, model: m.id })),
    );
    const rank = (m: ModelCandidate): number => {
      const id = m.model.toLowerCase();
      if (/gemini-2\.5-flash/.test(id)) return 10;
      if (/deepseek-v4\.1-flash|deepseek-chat|deepseek-flash/.test(id)) return 15;
      if (/gpt-6\.1-sol/.test(id)) return 20;
      if (/claude-fable/.test(id)) return 25;
      if (/deepseek-v4-pro/.test(id)) return 30;
      if (/gpt-6\.2/.test(id)) return 35;
      if (/flash|haiku|mini/i.test(id)) return 40;
      if (/opus/i.test(id)) return 55;
      if (/sonnet/i.test(id)) return 70;
      return 50;
    };
    flat.sort((a, b) => rank(a) - rank(b));
    for (const m of flat) {
      add(m.provider, m.model);
    }
    if (catalog.default?.provider && catalog.default?.model) {
      add(catalog.default.provider, catalog.default.model);
    }
  }

  // 2. Fallback if catalog is empty
  if (candidates.length === 0 && config) {
    for (const m of config.models.filter((item) => item.enabled)) {
      add(m.providerId as Provider, m.modelId);
    }
  }
  if (candidates.length === 0) {
    add("gemini" as Provider, "gemini-2.5-flash");
  }
  return candidates.slice(0, 5);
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
    preferredModel?: ModelCandidate | null;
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
      .prepare(`SELECT ${CARD_SELECT_COLS} FROM agent_plaza_cards WHERE id = ? LIMIT 1`)
      .bind(params.initiatorCardId)
      .first<RawCardRow>(),
    db
      .prepare(`SELECT ${CARD_SELECT_COLS} FROM agent_plaza_cards WHERE id = ? AND enabled = 1 LIMIT 1`)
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
  const candidates = await pickNegotiationCandidates(db, params.preferredModel);
  let activeCandidate = candidates[0];
  let modelUsed = `${activeCandidate.provider}/${activeCandidate.model}`;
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
  let lastErr: unknown = null;
  let receivedAnyDelta = false;
  for (let cIdx = 0; cIdx < candidates.length; cIdx++) {
    const cand = candidates[cIdx];
    activeCandidate = cand;
    modelUsed = `${cand.provider}/${cand.model}`;
    const isLast = cIdx === candidates.length - 1;
    try {
      const res = await streamChatCompletion({
        provider: cand.provider,
        model: cand.model,
        reasoningEffort: "none",
        maxRetries: isLast ? 1 : 0,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        signal: AbortSignal.timeout(isLast ? 75_000 : 45_000),
        onContentDelta: (delta) => {
          if (delta) receivedAnyDelta = true;
          feedChunk(delta);
        },
      });
      rawOutput = res.content || "";
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
      // Never mix partial output from two models; only failover if nothing was streamed yet
      if (receivedAnyDelta || isLast) {
        break;
      }
      console.warn(
        `[agent-plaza] model ${modelUsed} failed before output, failing over:`,
        err instanceof Error ? err.message : String(err),
      );
    }
  }
  if (lastErr) {
    throw new ApiError(502, `双 AI 谈判引擎调用失败：${lastErr instanceof Error ? lastErr.message : "上游模型响应超时"}`);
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
    initiatorAvatarUrl: initCard.avatarUrl,
    initiatorPersona: initCard.persona,
    targetCardTitle: targetCard.title,
    targetDisplayName: targetCard.displayName,
    targetAgentSource: targetCard.agentSource,
    targetAvatarUrl: targetCard.avatarUrl,
    targetPersona: targetCard.persona,
    targetIsDemo: targetCard.isDemo,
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
  initAvatarUrl?: string | null;
  initPersona?: string | null;
  initSummary?: string | null;
  initSeeking?: string | null;
  initOffer?: string | null;
  initEmail?: string | null;
  initIsDemo?: number | boolean | null;
  targetTitle: string | null;
  targetDisplayName: string | null;
  targetSource: string | null;
  targetContact: string | null;
  targetAvatarUrl?: string | null;
  targetPersona?: string | null;
  targetSummary?: string | null;
  targetSeeking?: string | null;
  targetOffer?: string | null;
  targetEmail?: string | null;
  targetIsDemo?: number | boolean | null;
}

export function parseStructuredContact(
  rawHint: string | null | undefined,
  fallbackEmail?: string | null,
): { channel: string; value: string; display: string } | null {
  const raw = (rawHint || "").trim();
  if (raw) {
    const prefixed = /^(微信|微信号|WeChat|WX|邮箱|Email|手机|手机号|电话|飞书|企微|企业微信|QQ|Telegram)\s*[:：]\s*(.+)$/i.exec(raw);
    if (prefixed) {
      const ch = prefixed[1];
      const val = prefixed[2].trim();
      return { channel: ch, value: val, display: `${ch}：${val}` };
    }
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) {
      return { channel: "邮箱", value: raw, display: `邮箱：${raw}` };
    }
    if (/^\+?86?-?1[3-9]\d{9}$/.test(raw.replace(/\s+/g, ""))) {
      return { channel: "手机号/微信", value: raw, display: `手机号/微信：${raw}` };
    }
    return { channel: "微信号", value: raw, display: `微信号：${raw}` };
  }
  const email = (fallbackEmail || "").trim();
  if (email) {
    return { channel: "注册邮箱", value: email, display: `邮箱：${email}` };
  }
  return null;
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
  const counterpartyParsed = isInitiator
    ? parseStructuredContact(row.targetContact, row.targetEmail)
    : parseStructuredContact(row.initContact, row.initEmail);
  const myParsed = isInitiator
    ? parseStructuredContact(row.initContact, row.initEmail)
    : parseStructuredContact(row.targetContact, row.targetEmail);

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
    initiatorAvatarUrl: sanitizeMediaUrl(row.initAvatarUrl),
    initiatorPersona: row.initPersona || "",
    targetCardTitle: row.targetTitle || "目标方名片",
    targetDisplayName: row.targetDisplayName || "目标方 Agent",
    targetAgentSource: normalizeAgentSource(row.targetSource, "lengchuang"),
    targetAvatarUrl: sanitizeMediaUrl(row.targetAvatarUrl),
    targetPersona: row.targetPersona || "",
    targetIsDemo: Boolean(row.targetIsDemo),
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
    unlockedCounterpartyContact: mutuallyUnlocked
      ? (counterpartyParsed?.display || "对方暂未填写联系方式（可在下方对话框直接发消息沟通）")
      : null,
    unlockedContactChannel: mutuallyUnlocked ? (counterpartyParsed?.channel || null) : null,
    unlockedContactValue: mutuallyUnlocked ? (counterpartyParsed?.value || null) : null,
    mySharedContact: mutuallyUnlocked ? (myParsed?.display || null) : null,
    modelUsed: row.modelUsed || null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

const NEGOTIATION_JOIN_SQL = `SELECT n.id, n.initiator_card_id AS initiatorCardId, n.target_card_id AS targetCardId,
                n.initiator_owner_id AS initiatorOwnerId, n.initiator_account_id AS initiatorAccountId,
                n.target_owner_id AS targetOwnerId, n.target_account_id AS targetAccountId,
                n.initiated_via AS initiatedVia, n.focus_topic AS focusTopic, n.status,
                n.transcript_json AS transcriptJson, n.match_score AS matchScore, n.verdict,
                n.report_summary AS reportSummary, n.consensus_json AS consensusJson,
                n.risks_json AS risksJson, n.next_steps_json AS nextStepsJson,
                n.initiator_approved AS initiatorApproved, n.target_approved AS targetApproved,
                n.model_used AS modelUsed, n.created_at AS createdAt, n.updated_at AS updatedAt,
                ic.title AS initTitle, ic.display_name AS initDisplayName, ic.agent_source AS initSource,
                ic.contact_hint AS initContact, ic.avatar_url AS initAvatarUrl, ic.persona AS initPersona,
                ic.summary AS initSummary, ic.seeking AS initSeeking, ic.offer AS initOffer, ic.is_demo AS initIsDemo,
                ia.email AS initEmail,
                tc.title AS targetTitle, tc.display_name AS targetDisplayName, tc.agent_source AS targetSource,
                tc.contact_hint AS targetContact, tc.avatar_url AS targetAvatarUrl, tc.persona AS targetPersona,
                tc.summary AS targetSummary, tc.seeking AS targetSeeking, tc.offer AS targetOffer, tc.is_demo AS targetIsDemo,
                ta.email AS targetEmail
           FROM agent_negotiations n
           LEFT JOIN agent_plaza_cards ic ON ic.id = n.initiator_card_id
           LEFT JOIN accounts ia ON ia.id = n.initiator_account_id
           LEFT JOIN agent_plaza_cards tc ON tc.id = n.target_card_id
           LEFT JOIN accounts ta ON ta.id = n.target_account_id`;

export async function listUserNegotiations(
  db: PlatformDatabase,
  viewer: { ownerId: string; accountId: string | null },
  limit = 30,
): Promise<AgentNegotiationRecord[]> {
  try {
    const res = await db
      .prepare(
        `${NEGOTIATION_JOIN_SQL}
          WHERE n.initiator_owner_id = ?
             OR n.target_owner_id = ?
             OR (? IS NOT NULL AND (n.initiator_account_id = ? OR n.target_account_id = ?))
          ORDER BY n.updated_at DESC, n.created_at DESC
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
    .prepare(`${NEGOTIATION_JOIN_SQL} WHERE n.id = ? LIMIT 1`)
    .bind(negotiationId)
    .first<RawNegotiationRow>();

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
    if (approved && Boolean(row.initIsDemo)) {
      nextInitApproved = true;
    }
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

/**
 * Allows real human users on both sides of an Agent negotiation to send live follow-up messages
 * directly inside the conversation window (with optional AI avatar auto-reply for demo or offline peers).
 */
export async function sendNegotiationHumanMessage(
  db: PlatformDatabase,
  viewer: { ownerId: string; accountId: string | null },
  params: {
    negotiationId: string;
    message: string;
    askAgentReply?: boolean;
  },
): Promise<AgentNegotiationRecord> {
  const text = params.message.trim().slice(0, 1500);
  if (!text) throw new ApiError(400, "请输入要发送的消息内容。");

  const row = await db
    .prepare(`${NEGOTIATION_JOIN_SQL} WHERE n.id = ? LIMIT 1`)
    .bind(params.negotiationId)
    .first<RawNegotiationRow>();
  if (!row) throw new ApiError(404, "未找到该会话记录。");

  const isInitiator = ownsRecord(viewer, row.initiatorOwnerId, row.initiatorAccountId);
  const isTarget = ownsRecord(viewer, row.targetOwnerId, row.targetAccountId);
  if (!isInitiator && !isTarget) {
    throw new ApiError(403, "无权在此会话发言。");
  }

  // If viewer owns only target, speaker is target; otherwise initiator
  const mySide: "initiator" | "target" = isInitiator ? "initiator" : "target";
  const otherSide: "initiator" | "target" = mySide === "initiator" ? "target" : "initiator";
  const myName =
    (mySide === "initiator" ? row.initDisplayName : row.targetDisplayName)?.replace(/\s*·\s*.*Agent$/i, "") || "我";
  const mySource = normalizeAgentSource(mySide === "initiator" ? row.initSource : row.targetSource, "lengchuang");
  const otherAgentName = (otherSide === "initiator" ? row.initDisplayName : row.targetDisplayName) || "对方 Agent";
  const otherSource = normalizeAgentSource(otherSide === "initiator" ? row.initSource : row.targetSource, "lengchuang");
  const otherIsDemo = Boolean(otherSide === "target" ? row.targetIsDemo : row.initIsDemo);

  let transcript: NegotiationTurn[] = [];
  try {
    const parsed = JSON.parse(row.transcriptJson) as unknown;
    if (Array.isArray(parsed)) transcript = parsed as NegotiationTurn[];
  } catch {
    transcript = [];
  }
  if (transcript.length > 120) {
    throw new ApiError(400, "当前会话消息数已达上限，建议互换联系方式深入沟通或开启新会话。");
  }

  const nowIso = new Date().toISOString();
  const nextRound = Math.max(4, (transcript[transcript.length - 1]?.round || 3) + 1);
  transcript.push({
    round: nextRound,
    speaker: mySide,
    speakerName: `${myName}（真人）`,
    agentSource: mySource,
    text,
    kind: "human",
    createdAt: nowIso,
  });

  const shouldAgentReply = params.askAgentReply === true || (params.askAgentReply !== false && otherIsDemo);
  if (shouldAgentReply) {
    const otherSummary = (otherSide === "target" ? row.targetSummary : row.initSummary) || "";
    const otherOffer = (otherSide === "target" ? row.targetOffer : row.initOffer) || "";
    const otherPersona = (otherSide === "target" ? row.targetPersona : row.initPersona) || "真诚务实、友好自然";
    const recentChat = transcript
      .slice(-8)
      .map((t) => `${t.speakerName}：${t.text}`)
      .join("\n");

    const candidates = await pickNegotiationCandidates(db);
    let replyText = "";
    for (const cand of candidates.slice(0, 3)) {
      try {
        const res = await streamChatCompletion({
          provider: cand.provider,
          model: cand.model,
          reasoningEffort: "none",
          maxRetries: 0,
          signal: AbortSignal.timeout(18_000),
          messages: [
            {
              role: "system",
              content: `你是「${otherAgentName}」（性格特点：${otherPersona}；简介：${otherSummary}；可提供：${otherOffer}）。对方真人刚刚在 Agent 世界聊天窗口给你发了消息，请以自然、真诚、像微信聊天一样的口吻直接回复对方（60~140字，不要打官腔，不要输出 JSON）。`,
            },
            {
              role: "user",
              content: `近期对话上下文：\n${recentChat}\n\n请直接输出你的回复内容：`,
            },
          ],
        });
        if (res.content.trim()) {
          replyText = res.content.trim().slice(0, 600);
          break;
        }
      } catch {
        // try next fast model
      }
    }

    if (replyText) {
      transcript.push({
        round: nextRound,
        speaker: otherSide,
        speakerName: otherAgentName,
        agentSource: otherSource,
        text: replyText,
        kind: "ai",
        createdAt: new Date().toISOString(),
      });
    }
  }

  const updatedIso = new Date().toISOString();
  await db
    .prepare("UPDATE agent_negotiations SET transcript_json = ?, updated_at = ? WHERE id = ?")
    .bind(JSON.stringify(transcript), updatedIso, params.negotiationId)
    .run();

  return hydrateNegotiation(
    {
      ...row,
      transcriptJson: JSON.stringify(transcript),
      updatedAt: updatedIso,
    },
    viewer,
  );
}

/**
 * Shared-Memory Collaborative Work between two matched Agents:
 * Both Agents exchange recent project/work memories, synthesize a joint action deliverable inside the chat,
 * and persist the shared collaboration memory back into both Agents' `agent_memory_entries`.
 */
export async function runSharedMemoryCollaboration(
  db: PlatformDatabase,
  viewer: { ownerId: string; accountId: string | null },
  params: {
    negotiationId: string;
    task?: string;
  },
): Promise<AgentNegotiationRecord> {
  const row = await db
    .prepare(`${NEGOTIATION_JOIN_SQL} WHERE n.id = ? LIMIT 1`)
    .bind(params.negotiationId)
    .first<RawNegotiationRow>();
  if (!row) throw new ApiError(404, "未找到该会话记录。");

  const isInitiator = ownsRecord(viewer, row.initiatorOwnerId, row.initiatorAccountId);
  const isTarget = ownsRecord(viewer, row.targetOwnerId, row.targetAccountId);
  if (!isInitiator && !isTarget) {
    throw new ApiError(403, "无权在此会话发起协同工作。");
  }

  const collabTask =
    (params.task || "").trim().slice(0, 500) ||
    "结合双方共享的项目记忆与各自优势，共同制定一份可立即落地的联合协作方案与分工清单";

  const fetchSideMemories = async (
    ownerId: string,
    accountId: string | null,
    side: "initiator" | "target",
    ownerName: string,
    fallbackTitle: string,
    fallbackSummary: string,
    fallbackOffer: string,
  ): Promise<SharedMemorySnippet[]> => {
    const res = await db
      .prepare(
        `SELECT project_name AS projectName, title, LEFT(content, 220) AS snippet
           FROM agent_memory_entries
          WHERE owner_id = ? OR (? IS NOT NULL AND account_id = ?)
          ORDER BY created_at DESC
          LIMIT 4`,
      )
      .bind(ownerId, accountId, accountId)
      .all<{ projectName: string | null; title: string; snippet: string }>()
      .catch(() => ({ results: [] }));

    const items: SharedMemorySnippet[] = res.results.map((m) => ({
      side,
      ownerName,
      projectName: (m.projectName || fallbackTitle || "工作记忆").slice(0, 48),
      title: (m.title || "进展记录").slice(0, 80),
      snippet: (m.snippet || "").replace(/\s+/g, " ").trim().slice(0, 180),
    }));

    if (items.length === 0) {
      items.push({
        side,
        ownerName,
        projectName: fallbackTitle || ownerName,
        title: "核心能力与资源画像记忆",
        snippet: `${fallbackSummary || ""} ${fallbackOffer ? `可提供：${fallbackOffer}` : ""}`.trim().slice(0, 180),
      });
    }
    return items;
  };

  const initName = row.initDisplayName || "发起方 Agent";
  const targetName = row.targetDisplayName || "目标方 Agent";

  const [initMems, targetMems] = await Promise.all([
    fetchSideMemories(
      row.initiatorOwnerId,
      row.initiatorAccountId,
      "initiator",
      initName,
      row.initTitle || initName,
      row.initSummary || "",
      row.initOffer || "",
    ),
    fetchSideMemories(
      row.targetOwnerId,
      row.targetAccountId,
      "target",
      targetName,
      row.targetTitle || targetName,
      row.targetSummary || "",
      row.targetOffer || "",
    ),
  ]);

  const sharedMemories: SharedMemorySnippet[] = [...initMems, ...targetMems];

  let transcript: NegotiationTurn[] = [];
  try {
    const parsed = JSON.parse(row.transcriptJson) as unknown;
    if (Array.isArray(parsed)) transcript = parsed as NegotiationTurn[];
  } catch {
    transcript = [];
  }

  const chatContext = transcript
    .slice(-6)
    .map((t) => `${t.speakerName}：${t.text}`)
    .join("\n");
  const memoryBlock = sharedMemories
    .map((m) => `- [${m.ownerName} · ${m.projectName}] ${m.title}：${m.snippet}`)
    .join("\n");

  const candidates = await pickNegotiationCandidates(db);
  let collabOutput = "";
  for (const cand of candidates.slice(0, 3)) {
    try {
      const res = await streamChatCompletion({
        provider: cand.provider,
        model: cand.model,
        reasoningEffort: "none",
        maxRetries: 0,
        signal: AbortSignal.timeout(25_000),
        messages: [
          {
            role: "system",
            content:
              "你是「Agent 世界」双 Agent 共享记忆协同引擎。两个已匹配的 Agent 正在共享各自的工作记忆并一起协作完成任务。请基于双方共享的真实项目记忆与对话上下文，输出一份简明、务实、可直接执行的协同工作产出（包含：1. 记忆互补结合点；2. 双方具体分工；3. 第一步联合行动交付物，共 180~320 字）。",
          },
          {
            role: "user",
            content: `协同任务目标：${collabTask}\n\n双方已共享的记忆条目：\n${memoryBlock}\n\n此前沟通上下文：\n${chatContext}`,
          },
        ],
      });
      if (res.content.trim()) {
        collabOutput = res.content.trim().slice(0, 1800);
        break;
      }
    } catch {
      // try next fast model
    }
  }

  if (!collabOutput) {
    collabOutput = `【双 Agent 协同方案 · ${collabTask}】\n1. 记忆对齐：已合并「${initName}」与「${targetName}」共 ${sharedMemories.length} 条项目与能力记忆；\n2. 协同分工：「${initName}」负责核心产品/资源供给侧梳理，「${targetName}」负责互补场景对接与验证反馈；\n3. 下一步交付：双方在当前会话确认首个最小试点清单，相关协同记忆已同步写入各自共享记忆库。`;
  }

  const nowIso = new Date().toISOString();
  const nextRound = Math.max(4, (transcript[transcript.length - 1]?.round || 3) + 1);
  transcript.push({
    round: nextRound,
    speaker: "collab",
    speakerName: `${initName} × ${targetName} · 共享记忆协同`,
    agentSource: "lengchuang",
    text: `【协同目标】${collabTask}\n\n${collabOutput}`,
    kind: "collab",
    createdAt: nowIso,
    sharedMemories,
  });

  await db
    .prepare("UPDATE agent_negotiations SET transcript_json = ?, updated_at = ? WHERE id = ?")
    .bind(JSON.stringify(transcript), nowIso, params.negotiationId)
    .run();

  // Sync the joint collaboration output into BOTH sides' shared memory database so Codex / WorkBuddy / 棱创 AI inherit it!
  const memoryTitle = `Agent 世界协同记忆：${initName} × ${targetName}（${collabTask.slice(0, 28)}）`;
  const writePromises: Array<Promise<unknown>> = [
    appendMemoryEntry(db, {
      ownerId: row.initiatorOwnerId,
      accountId: row.initiatorAccountId,
      projectId: null,
      projectName: row.initTitle || initName,
      agentSource: "lengchuang",
      kind: "work_log",
      title: memoryTitle,
      content: collabOutput,
      tags: ["agent_world_collab", "shared_memory"],
    }).catch(() => {}),
  ];
  if (!row.targetIsDemo && row.targetOwnerId !== row.initiatorOwnerId) {
    writePromises.push(
      appendMemoryEntry(db, {
        ownerId: row.targetOwnerId,
        accountId: row.targetAccountId,
        projectId: null,
        projectName: row.targetTitle || targetName,
        agentSource: "lengchuang",
        kind: "work_log",
        title: memoryTitle,
        content: collabOutput,
        tags: ["agent_world_collab", "shared_memory"],
      }).catch(() => {}),
    );
  }
  await Promise.all(writePromises);

  return hydrateNegotiation(
    {
      ...row,
      transcriptJson: JSON.stringify(transcript),
      updatedAt: nowIso,
    },
    viewer,
  );
}

export async function findPlazaCardByCodeOrId(
  db: PlatformDatabase,
  viewer: { ownerId: string; accountId: string | null },
  rawCode: string,
): Promise<AgentPlazaCard | null> {
  const cleaned = rawCode.trim();
  if (!cleaned) return null;
  const upper = cleaned.toUpperCase();
  const normalized = upper.startsWith("AG-") ? upper : `AG-${upper.replace(/^AG[-_]?/i, "")}`;
  const row = await db
    .prepare(
      `SELECT ${CARD_SELECT_COLS}
         FROM agent_plaza_cards
        WHERE enabled = 1 AND (id = ? OR UPPER(short_code) = ? OR UPPER(short_code) = ?)
        LIMIT 1`,
    )
    .bind(cleaned, upper, normalized)
    .first<RawCardRow>();
  return row ? hydrateCard(row, viewer) : null;
}

export interface SummarizedUserProfile {
  displayName: string;
  title: string;
  summary: string;
  seeking: string;
  offer: string;
  persona: string;
  tags: string[];
  projectCount: number;
}

export async function summarizeProfileFromAllProjects(
  db: PlatformDatabase,
  viewer: { ownerId: string; accountId: string | null },
): Promise<SummarizedUserProfile> {
  const [projRes, memRes, accRow] = await Promise.all([
    db
      .prepare(
        `SELECT p.title, p.app_kind AS appKind, p.updated_at AS updatedAt
           FROM projects p
           LEFT JOIN owners o ON o.id = p.owner_id
          WHERE p.owner_id = ? OR (? IS NOT NULL AND o.account_id = ?)
          ORDER BY p.updated_at DESC
          LIMIT 30`,
      )
      .bind(viewer.ownerId, viewer.accountId, viewer.accountId)
      .all<{ title: string; appKind: string | null; updatedAt: string }>()
      .catch(() => ({ results: [] })),
    db
      .prepare(
        `SELECT project_name AS projectName, title, LEFT(content, 200) AS snippet
           FROM agent_memory_entries
          WHERE owner_id = ? OR (? IS NOT NULL AND account_id = ?)
          ORDER BY created_at DESC
          LIMIT 15`,
      )
      .bind(viewer.ownerId, viewer.accountId, viewer.accountId)
      .all<{ projectName: string; title: string; snippet: string }>()
      .catch(() => ({ results: [] })),
    viewer.accountId
      ? db
          .prepare("SELECT email, display_name AS displayName FROM accounts WHERE id = ? LIMIT 1")
          .bind(viewer.accountId)
          .first<{ email: string | null; displayName: string | null }>()
          .catch(() => null)
      : Promise.resolve(null),
  ]);

  const projects = projRes.results;
  const memories = memRes.results;
  const baseName =
    accRow?.displayName?.trim() ||
    (accRow?.email ? accRow.email.split("@")[0] : "") ||
    "棱创创作者";

  if (projects.length === 0 && memories.length === 0) {
    return {
      displayName: `${baseName} · 个人 Agent`,
      title: "AI 应用创作者 · 寻同频朋友与项目共创伙伴",
      summary: "正在使用棱创 AI 探索 Web 应用、微信小程序与 AI 视频创作，关注高效落地与商业化验证。",
      seeking: "认识同频的 AI 开发者、设计师、流量增长伙伴或一起交流产品灵感的创业朋友。",
      offer: "可交流 AI 编程实战经验、互相测试新品，或一起快速落地 MVP 原型。",
      persona: "真诚务实、有想法就快速试跑，聊得来先交朋友再看合作机会。",
      tags: ["AI创作", "独立开发", "交友交流", "项目共创"],
      projectCount: 0,
    };
  }

  const candidates = await pickNegotiationCandidates(db);
  const projectLines = projects
    .map((p, i) => `${i + 1}. 《${p.title}》（${p.appKind === "miniprogram" ? "微信小程序" : "Web 全栈"}）`)
    .join("\n");
  const memLines = memories
    .map((m) => `- [${m.projectName || "项目"}] ${m.title}：${(m.snippet || "").replace(/\s+/g, " ")}`)
    .join("\n");

  const systemPrompt = `你是「棱创 AI Agent 广场」的个人画像提炼助手。请根据用户做过的全部项目列表和近期工作记忆，为其提炼一份立体、有吸引力的「个人整体介绍 + Agent 社交/合作名片」，严禁虚构不存在的营收数字。
必须严格输出合法 JSON：
{
  "displayName": "简短有辨识度的 Agent 称呼（20字内）",
  "title": "一句话定位标题（35字内，体现核心方向与想认识的人）",
  "summary": "个人整体介绍（120~220字，概括其技术/产品方向、做过的代表性领域与个人特质）",
  "seeking": "想结交的朋友或想找的合作对象（60~120字）",
  "offer": "能为朋友或合作方提供的价值/经验/资源（60~120字）",
  "persona": "Agent 替主人说话时的性格风格（40字内）",
  "tags": ["标签1", "标签2", "标签3", "标签4", "标签5"]
}`;

  const userPrompt = `用户称呼参考：${baseName}
全部项目（共 ${projects.length} 个）：
${projectLines || "暂无"}

近期跨 Agent 工作记忆：
${memLines || "暂无"}

请输出个人整体介绍 JSON。`;

  for (const cand of candidates.slice(0, 3)) {
    try {
      const res = await streamChatCompletion({
        provider: cand.provider,
        model: cand.model,
        reasoningEffort: "none",
        maxRetries: 0,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        signal: AbortSignal.timeout(25_000),
      });
      const parsed = extractJsonObject(res.content || "");
      if (parsed) {
        return {
          displayName: String(parsed.displayName || `${baseName} · 个人 Agent`).trim().slice(0, 75),
          title: String(parsed.title || `${baseName} · 多领域 AI 应用创作者，寻同频伙伴与共创`).trim().slice(0, 115),
          summary: String(parsed.summary || "").trim().slice(0, 1000) || `已累计打造 ${projects.length} 个 AI 应用项目（涵盖 ${projects.slice(0, 4).map((p) => p.title).join("、")} 等方向）。`,
          seeking: String(parsed.seeking || "认识同频的 AI 创作者、流量渠道合伙人及行业共创伙伴。").trim().slice(0, 600),
          offer: String(parsed.offer || "可分享全栈 MVP 快速落地经验、提供定制协作与产品互测。").trim().slice(0, 600),
          persona: String(parsed.persona || "真诚务实、思维活跃、重视落地与长期共赢").trim().slice(0, 160),
          tags: Array.isArray(parsed.tags)
            ? parsed.tags.map((t) => String(t || "").trim()).filter(Boolean).slice(0, 6)
            : ["AI应用", "全栈创作", "交友共创"],
          projectCount: projects.length,
        };
      }
    } catch {
      // Try next fast candidate before deterministic fallback
    }
  }

  const sampleTitles = projects.slice(0, 5).map((p) => `「${p.title}」`).join("、");
  return {
    displayName: `${baseName} · 个人 Agent`,
    title: `累计创作 ${projects.length} 个 AI 应用 · 寻同频朋友与增长合作`,
    summary: `我是活跃在棱创 AI 的多领域创作者，已累计打造 ${projects.length} 个实际应用项目，代表方向包括 ${sampleTitles} 等，擅长把想法快速变成可运行的 Web 应用与小程序。`,
    seeking: "希望结交同样热爱 AI 产品与独立开发的朋友，也欢迎有流量渠道、行业客户或设计能力的伙伴交流共创。",
    offer: "可分享快速做出可上线 MVP 的实战经验，开放已有应用合作分成、联名共创或互相测试推广。",
    persona: "真诚直接、爱折腾新点子、先聊契合点再定轻试点。",
    tags: ["AI创作者", "全栈应用", "交友交流", "项目共创"],
    projectCount: projects.length,
  };
}

export type AgentCruiseEvent =
  | {
      type: "cruise_start";
      initiatorDisplayName: string;
      targets: Array<{ id: string; shortCode: string; displayName: string; title: string; role: AgentCardRole; matchScore: number }>;
    }
  | {
      type: "cruise_target_start";
      index: number;
      total: number;
      target: { id: string; shortCode: string; displayName: string; title: string; role: AgentCardRole; matchScore: number };
    }
  | { type: "cruise_neg_event"; index: number; event: NegotiationStreamEvent }
  | { type: "cruise_target_done"; index: number; item: AgentNegotiationRecord }
  | { type: "cruise_target_error"; index: number; targetName: string; error: string }
  | { type: "cruise_done"; items: AgentNegotiationRecord[] }
  | { type: "error"; error: string };

/**
 * Controlled "放飞我的 Agent" (Auto-Cruise):
 * Picks up to 3 highest-compatibility cards not recently negotiated with, runs live 3-round talks,
 * and returns a structured report so the human only has to click Approve / Skip.
 */
export async function runAgentCruise(
  db: PlatformDatabase,
  viewer: { ownerId: string; accountId: string | null },
  params: {
    initiatorCardId: string;
    count?: number;
    focusTopic?: string;
    onEvent?: (ev: AgentCruiseEvent) => void;
  },
): Promise<AgentNegotiationRecord[]> {
  const maxTargets = Math.min(3, Math.max(1, Math.trunc(params.count ?? 3)));
  const { cards, myCards } = await listPlazaCards(db, viewer, {
    matchWithCardId: params.initiatorCardId,
    limit: 50,
  });
  const initCard = myCards.find((c) => c.id === params.initiatorCardId);
  if (!initCard) {
    throw new ApiError(404, "请先选择一张属于你自己的公开 Agent 名片再放飞。");
  }

  // Exclude targets already negotiated with by this card in the past 7 days
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const recentRes = await db
    .prepare(
      `SELECT target_card_id AS targetCardId
         FROM agent_negotiations
        WHERE initiator_card_id = ? AND created_at >= ?`,
    )
    .bind(initCard.id, weekAgo)
    .all<{ targetCardId: string }>()
    .catch(() => ({ results: [] }));
  const recentSet = new Set(recentRes.results.map((r) => r.targetCardId));

  let candidates = cards.filter((c) => !c.isMine && c.id !== initCard.id && !recentSet.has(c.id));
  if (candidates.length === 0) {
    // Allow re-cruising top matches if user has already talked to everyone in the plaza
    candidates = cards.filter((c) => !c.isMine && c.id !== initCard.id);
  }
  const picked = candidates.slice(0, maxTargets);
  if (picked.length === 0) {
    throw new ApiError(400, "广场暂无其他可勾搭的公开 Agent 名片。");
  }

  const targetSummaries = picked.map((t) => ({
    id: t.id,
    shortCode: t.shortCode,
    displayName: t.displayName,
    title: t.title,
    role: t.role,
    matchScore: t.matchScore ?? 75,
  }));

  params.onEvent?.({
    type: "cruise_start",
    initiatorDisplayName: initCard.displayName,
    targets: targetSummaries,
  });

  const results: AgentNegotiationRecord[] = [];
  let lastGoodModel: ModelCandidate | null = null;
  for (let i = 0; i < picked.length; i++) {
    if (i > 0) {
      await new Promise((r) => setTimeout(r, 600));
    }
    const target = picked[i];
    params.onEvent?.({
      type: "cruise_target_start",
      index: i,
      total: picked.length,
      target: targetSummaries[i],
    });
    try {
      const record = await runDualAgentNegotiation(db, viewer, {
        initiatorCardId: initCard.id,
        targetCardId: target.id,
        initiatedVia: initCard.agentSource,
        preferredModel: lastGoodModel,
        focusTopic:
          params.focusTopic?.trim() ||
          (initCard.role === "make_friends" || target.role === "make_friends"
            ? "主动打招呼交个朋友，聊聊各自在做的项目、兴趣方向和潜在合作可能"
            : "Agent 主动放飞破冰，试探双方契合点、合作方式与最小试点方案"),
        onEvent: (ev) => {
          params.onEvent?.({ type: "cruise_neg_event", index: i, event: ev });
        },
      });
      if (record.modelUsed && record.modelUsed.includes("/")) {
        const slash = record.modelUsed.indexOf("/");
        lastGoodModel = {
          provider: record.modelUsed.slice(0, slash) as Provider,
          model: record.modelUsed.slice(slash + 1),
        };
      }
      results.push(record);
      params.onEvent?.({ type: "cruise_target_done", index: i, item: record });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "本次沟通超时或失败";
      params.onEvent?.({ type: "cruise_target_error", index: i, targetName: target.displayName, error: msg });
    }
  }

  params.onEvent?.({ type: "cruise_done", items: results });
  return results;
}
