import type { PlatformDatabase } from "@/db";
import {
  analyzeImagesWithVisionBridge,
  supportsNativeVision,
  type ChatContentPart,
  type ChatMessageParam,
} from "@/lib/agent/llm-client";
import { MAX_TEXT_IN_PROMPT_CHARS, parseChatMessageDocs, type UploadedAttachmentInput } from "@/lib/agent/attachments";
import type { Provider, ReasoningEffort } from "@/lib/models";
import { resolveProviderRuntime } from "./commercial-config";
import { platformKey } from "./model-key";
import { deriveInitialTitle } from "./project-title";

export interface ChatSessionSummary {
  id: string;
  title: string;
  provider: string;
  model: string;
  reasoningEffort?: ReasoningEffort | null;
  updatedAt: string;
  createdAt: string;
}

export interface ChatMessageRecord {
  id: string;
  role: "user" | "assistant";
  content: string;
  reasoning?: string | null;
  provider?: string | null;
  model?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  createdAt: string;
}

export const CHAT_SYSTEM_PROMPT =
  "你是棱创AI 的智能对话助手。请用清晰、自然、结构化的中文与用户进行多轮连续对话，准确记住前文上下文与用户偏好，直接给出高质量回答（支持标准 Markdown 排版与代码块）。无需调用代码沙箱或生成整个工程文件，除非用户明确只想要某段代码示例。";

export async function listChatSessions(
  db: PlatformDatabase,
  ownerId: string,
  accountId: string | null,
  limit = 60,
): Promise<ChatSessionSummary[]> {
  const safeLimit = Math.min(100, Math.max(1, Math.trunc(limit)));
  try {
    const sql = accountId
      ? `SELECT id, title, provider, model, reasoning_effort AS reasoningEffort,
                created_at AS createdAt, updated_at AS updatedAt
           FROM chat_sessions
          WHERE account_id = ? OR owner_id = ?
          ORDER BY updated_at DESC
          LIMIT ${safeLimit}`
      : `SELECT id, title, provider, model, reasoning_effort AS reasoningEffort,
                created_at AS createdAt, updated_at AS updatedAt
           FROM chat_sessions
          WHERE owner_id = ?
          ORDER BY updated_at DESC
          LIMIT ${safeLimit}`;
    const stmt = accountId ? db.prepare(sql).bind(accountId, ownerId) : db.prepare(sql).bind(ownerId);
    const res = await stmt.all<ChatSessionSummary>();
    return res.results;
  } catch {
    return [];
  }
}

export async function getChatSession(
  db: PlatformDatabase,
  id: string,
  ownerId: string,
  accountId: string | null,
): Promise<(ChatSessionSummary & { summary: string | null }) | null> {
  const sql = accountId
    ? `SELECT id, title, provider, model, reasoning_effort AS reasoningEffort, summary,
              created_at AS createdAt, updated_at AS updatedAt
         FROM chat_sessions
        WHERE id = ? AND (account_id = ? OR owner_id = ?)`
    : `SELECT id, title, provider, model, reasoning_effort AS reasoningEffort, summary,
              created_at AS createdAt, updated_at AS updatedAt
         FROM chat_sessions
        WHERE id = ? AND owner_id = ?`;
  const stmt = accountId ? db.prepare(sql).bind(id, accountId, ownerId) : db.prepare(sql).bind(id, ownerId);
  return stmt.first<ChatSessionSummary & { summary: string | null }>();
}

export async function getChatMessages(
  db: PlatformDatabase,
  sessionId: string,
  limit = 120,
): Promise<ChatMessageRecord[]> {
  const safeLimit = Math.min(200, Math.max(1, Math.trunc(limit)));
  const res = await db
    .prepare(
      `SELECT id, role, content, reasoning, provider, model,
              input_tokens AS inputTokens, output_tokens AS outputTokens,
              created_at AS createdAt
         FROM chat_messages
        WHERE session_id = ?
        ORDER BY seq ASC
        LIMIT ${safeLimit}`,
    )
    .bind(sessionId)
    .all<ChatMessageRecord>();
  return res.results;
}

export async function createChatSession(
  db: PlatformDatabase,
  params: {
    ownerId: string;
    accountId: string | null;
    title: string;
    provider: string;
    model: string;
    reasoningEffort?: ReasoningEffort | null;
  },
): Promise<ChatSessionSummary> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const title = params.title.trim().slice(0, 120) || "新对话";
  await db
    .prepare(
      `INSERT INTO chat_sessions
        (id, owner_id, account_id, title, provider, model, reasoning_effort, summary, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    )
    .bind(
      id,
      params.ownerId,
      params.accountId,
      title,
      params.provider,
      params.model,
      params.reasoningEffort ?? null,
      now,
      now,
    )
    .run();
  return {
    id,
    title,
    provider: params.provider,
    model: params.model,
    reasoningEffort: params.reasoningEffort ?? null,
    createdAt: now,
    updatedAt: now,
  };
}

export async function renameChatSession(
  db: PlatformDatabase,
  id: string,
  ownerId: string,
  accountId: string | null,
  title: string,
): Promise<boolean> {
  const clean = title.trim().replace(/\s+/g, " ").slice(0, 96);
  if (!clean) return false;
  const now = new Date().toISOString();
  const res = accountId
    ? await db
        .prepare("UPDATE chat_sessions SET title = ?, updated_at = ? WHERE id = ? AND (account_id = ? OR owner_id = ?)")
        .bind(clean, now, id, accountId, ownerId)
        .run()
    : await db
        .prepare("UPDATE chat_sessions SET title = ?, updated_at = ? WHERE id = ? AND owner_id = ?")
        .bind(clean, now, id, ownerId)
        .run();
  return res.meta.changes > 0;
}

export async function deleteChatSession(
  db: PlatformDatabase,
  id: string,
  ownerId: string,
  accountId: string | null,
): Promise<boolean> {
  const existing = await getChatSession(db, id, ownerId, accountId);
  if (!existing) return false;
  await db.transaction(async (tx) => {
    await tx.prepare("DELETE FROM chat_messages WHERE session_id = ?").bind(id).run();
    await tx.prepare("DELETE FROM chat_sessions WHERE id = ?").bind(id).run();
  });
  return true;
}

export async function buildChatLlmMessages(params: {
  history: ChatMessageRecord[];
  summary: string | null;
  currentPrompt: string;
  attachments: UploadedAttachmentInput[];
  provider: Provider;
  model: string;
  signal?: AbortSignal;
}): Promise<ChatMessageParam[]> {
  const out: ChatMessageParam[] = [{ role: "system", content: CHAT_SYSTEM_PROMPT }];
  if (params.summary) {
    out.push({ role: "system", content: `此前对话摘要记忆：\n${params.summary}` });
  }

  // Keep latest 24 turns of exact history for strong multi-turn continuity (preserving persisted PDF/Docx text across turns!)
  const recent = params.history.slice(-24);
  for (const m of recent) {
    if (m.role === "user") {
      const { displayText, docs } = parseChatMessageDocs(m.content);
      if (docs.length > 0) {
        const docBlocks = docs
          .map((d) => `[历史附带文件：${d.name}]\n\`\`\`\n${d.data.slice(0, MAX_TEXT_IN_PROMPT_CHARS)}\n\`\`\``)
          .join("\n\n");
        out.push({ role: "user", content: `${displayText}\n\n${docBlocks}`.trim() });
      } else {
        out.push({ role: "user", content: displayText });
      }
    } else {
      out.push({ role: m.role, content: m.content });
    }
  }

  if (params.attachments.length === 0) {
    out.push({ role: "user", content: params.currentPrompt });
    return out;
  }

  const textBlocks: string[] = [];
  const imageParts: ChatContentPart[] = [];
  const bridgeImages: Array<{ name: string; dataUrl: string }> = [];

  for (const att of params.attachments) {
    if (att.kind === "image") {
      textBlocks.push(`[附带图片：${att.name}]`);
      if (att.mimeType !== "image/svg+xml") {
        imageParts.push({ type: "image_url", image_url: { url: att.data } });
        bridgeImages.push({ name: att.name, dataUrl: att.data });
      } else {
        const commaIdx = att.data.indexOf(",");
        const rawSvg = commaIdx >= 0 ? Buffer.from(att.data.slice(commaIdx + 1), "base64").toString("utf8") : "";
        textBlocks.push(`\`\`\`xml\n${rawSvg.slice(0, MAX_TEXT_IN_PROMPT_CHARS)}\n\`\`\``);
      }
    } else {
      textBlocks.push(`[附带文件：${att.name}]\n\`\`\`\n${att.data.slice(0, MAX_TEXT_IN_PROMPT_CHARS)}\n\`\`\``);
    }
  }

  let finalText = `${params.currentPrompt}\n\n${textBlocks.join("\n\n")}`.trim();
  if (imageParts.length > 0 && supportsNativeVision(params.provider, params.model)) {
    out.push({
      role: "user",
      content: [{ type: "text", text: finalText }, ...imageParts],
    });
  } else {
    if (bridgeImages.length > 0) {
      const visionNote = await analyzeImagesWithVisionBridge(bridgeImages, params.currentPrompt, params.signal);
      if (visionNote) {
        finalText += `\n\n[视觉解析参考]\n${visionNote}`;
      }
    }
    out.push({ role: "user", content: finalText });
  }
  return out;
}

const DEFAULT_ENDPOINTS: Record<string, string> = {
  deepseek: "https://api.deepseek.com/v1/chat/completions",
  moonshotai: "https://api.moonshot.cn/v1/chat/completions",
};

/**
 * Generates a concise 4-14 char Chinese chat session title via a fast LLM call.
 */
export async function generateAiChatTitle(
  db: PlatformDatabase,
  params: {
    userPrompt: string;
    assistantReply: string;
    provider: Provider;
    model: string;
  },
): Promise<string> {
  const fallback = deriveInitialTitle(params.userPrompt);
  const candidates: Array<{ provider: Provider; model: string; disableThinking?: boolean }> = [
    { provider: "deepseek", model: "deepseek-flash", disableThinking: true },
    { provider: params.provider, model: params.model, disableThinking: params.provider !== "zhipu" },
  ];

  for (const cand of candidates) {
    const runtime = await resolveProviderRuntime(db, cand.provider).catch(() => null);
    if (runtime && !runtime.enabled) continue;
    const key = runtime?.apiKey || platformKey(cand.provider);
    const endpoint = runtime?.baseUrl || DEFAULT_ENDPOINTS[cand.provider];
    if (!key || !endpoint) continue;

    try {
      const body: Record<string, unknown> = {
        model: cand.model,
        max_tokens: 40,
        messages: [
          {
            role: "system",
            content:
              "请根据用户问题与回复，生成一个 4 到 14 个字的简洁中文会话标题。不要引号、不要标点、不要解释，只输出标题本身。",
          },
          {
            role: "user",
            content: `用户：${params.userPrompt.slice(0, 300)}\n助手：${params.assistantReply.slice(0, 300)}`,
          },
        ],
      };
      if (cand.disableThinking) {
        body.thinking = { type: "disabled" };
      }
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const raw = json.choices?.[0]?.message?.content?.trim() || "";
      const cleaned = raw
        .replace(/^["'「『《【\s]+|["'」』》】\s。！!？?]+$/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (cleaned.length >= 2 && cleaned.length <= 28) {
        return cleaned;
      }
    } catch {
      // try next candidate
    }
  }
  return fallback;
}
