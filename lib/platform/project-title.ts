import type { PlatformDatabase } from "@/db";
import type { ModelSelection, Provider } from "@/lib/models";
import { platformKey, projectModelKey } from "./model-key";

const QUOTE_PATTERN = /[「『“"《]([^「」『』“”"《》\n]{2,18})[」』”"》]/;
const LEAD_NOISE = /^(?:请|帮我|帮忙|麻烦|我想|我要|给我|为我|请你|请帮我|做|做一个|做个|做一张|做一份|开发|开发一个|写|写一个|创建|创建一个|生成|生成一个|搭建|搭建一个|设计|设计一个|构建|构建一个|打造|打造一个|实现|实现一个)+/;
const MODIFIER_NOISE = /^(?:一款|一个|一份|一张|一套|支持|基于|带\s*[A-Za-z0-9.+/# -]{1,18}\s*后端的|带后端的|全栈|现代|精致|极简|响应式|网页版|在线|可视化|的)+/;

function cleanTitleText(raw: string): string {
  return raw
    .replace(/[\r\n]+/g, " ")
    .replace(/^(?:项目名称|应用名称|名称|标题)\s*[：:]\s*/i, "")
    .replace(/^[\s"'`「」『』《》【】\[\]()（）*#\-—·•:：]+/, "")
    .replace(/[\s"'`「」『』《》【】\[\]()（）*#\-—·•。，,！!？?;；:：]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Produces a concise, clean initial project title immediately on creation
 * instead of dumping the entire raw user prompt into the sidebar.
 */
export function deriveInitialTitle(prompt: string): string {
  const compact = prompt.trim().replace(/\s+/g, " ");
  if (!compact) return "新应用";

  const quoted = QUOTE_PATTERN.exec(compact);
  if (quoted) {
    const picked = cleanTitleText(quoted[1]);
    if (Array.from(picked).length >= 2) return picked;
  }

  let candidate = compact.split(/[。！？；\n]/, 1)[0] ?? compact;
  // Strip natural-language lead-in phrases iteratively
  for (let i = 0; i < 4; i++) {
    const next = candidate.replace(LEAD_NOISE, "").replace(MODIFIER_NOISE, "").trim();
    if (next === candidate) break;
    candidate = next;
  }

  // Prefer the clause before the first comma/colon if it already describes the app
  const clause = candidate.split(/[，,:：]/, 1)[0]?.trim() ?? candidate;
  if (Array.from(clause).length >= 3) candidate = clause;

  // Strip trailing generic suffixes when a descriptive core remains
  const trimmedSuffix = candidate.replace(/(?:的)?(?:Web\s*应用|网页应用|小工具|网页|网站|应用|页面)$/i, "").trim();
  if (Array.from(trimmedSuffix).length >= 3) candidate = trimmedSuffix;

  candidate = cleanTitleText(candidate);
  if (!candidate) candidate = cleanTitleText(compact);
  const chars = Array.from(candidate);
  if (!chars.length) return "新应用";
  return chars.length > 16 ? chars.slice(0, 16).join("") : candidate;
}

type KeyCandidate = { provider: Provider; key: string; model: string };

async function resolveTitleCredential(
  db: PlatformDatabase,
  projectId: string,
  selection: ModelSelection,
): Promise<KeyCandidate | null> {
  const candidates: Provider[] = [selection.provider, "deepseek", "openai"];
  const order = candidates.filter((item, idx, arr) => arr.indexOf(item) === idx);
  for (const provider of order) {
    try {
      const personal = await projectModelKey(db, projectId, provider);
      const key = personal?.key ?? platformKey(provider);
      if (!key) continue;
      if (provider === "deepseek") return { provider, key, model: "deepseek-chat" };
      if (provider === "openai") {
        return {
          provider,
          key,
          model: selection.provider === "openai" ? selection.model : "gpt-4o-mini",
        };
      }
      return { provider, key, model: selection.model };
    } catch {
      // Ignore decryption/lookup issues and try next candidate.
    }
  }
  return null;
}

async function requestAiTitle(cred: KeyCandidate, prompt: string): Promise<string | null> {
  const system = "你是应用命名助手。根据用户的网页或应用需求，提炼一个简洁、自然、像产品名字的中文项目名（4到12个字）。禁止输出标点、引号、书名号、序号或任何解释，只输出名称本身。";
  const userText = "用户需求：\n" + prompt.trim().slice(0, 800);
  const signal = AbortSignal.timeout(8000);

  if (cred.provider === "deepseek") {
    const res = await fetch("https://api.deepseek.com/anthropic/v1/messages", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + cred.key,
        "x-api-key": cred.key,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "deepseek-chat",
        max_tokens: 36,
        temperature: 0.2,
        system,
        messages: [{ role: "user", content: userText }],
      }),
      signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { content?: { type?: string; text?: string }[] };
    const text = data.content?.find((b) => b.type === "text")?.text ?? "";
    return cleanTitleText(text);
  }

  const endpoint =
    cred.provider === "openai"
      ? "https://api.openai.com/v1/responses"
      : cred.provider === "moonshotai"
        ? "https://api.moonshot.cn/v1/chat/completions"
        : "https://open.bigmodel.cn/api/paas/v4/chat/completions";

  if (cred.provider === "openai") {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + cred.key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: cred.model,
        max_output_tokens: 40,
        instructions: system,
        input: userText,
      }),
      signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      output_text?: string;
      output?: { content?: { text?: string }[] }[];
    };
    const text =
      data.output_text ||
      data.output?.flatMap((item) => item.content ?? []).map((c) => c.text ?? "").join("") ||
      "";
    return cleanTitleText(text);
  }

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + cred.key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: cred.model,
      max_tokens: 36,
      temperature: 0.2,
      messages: [
        { role: "system", content: system },
        { role: "user", content: userText },
      ],
    }),
    signal,
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return cleanTitleText(data.choices?.[0]?.message?.content ?? "");
}

/**
 * Generates a concise AI project title in the background after creation.
 * Uses optimistic matching (`WHERE id=? AND title=?`) so any manual rename by the user is never overwritten.
 */
export function scheduleAiProjectTitle(
  db: PlatformDatabase,
  projectId: string,
  initialTitle: string,
  prompt: string,
  selection: ModelSelection,
) {
  if (process.env.LC_DISABLE_AI_TITLE === "1") return;
  void (async () => {
    const cred = await resolveTitleCredential(db, projectId, selection);
    if (!cred) return;
    const generated = await requestAiTitle(cred, prompt);
    if (!generated) return;
    const chars = Array.from(generated);
    if (chars.length < 2 || chars.length > 24 || generated === initialTitle) return;
    await db
      .prepare("UPDATE projects SET title=? WHERE id=? AND title=?")
      .bind(generated, projectId, initialTitle)
      .run();
  })().catch(() => {});
}
