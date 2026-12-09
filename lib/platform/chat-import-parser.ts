export type ImportedAgentSource = "codex" | "workbuddy" | "cursor" | "claude" | "custom";

export interface ParsedChatTurn {
  role: "user" | "assistant" | "system";
  text: string;
  timestamp?: string;
}

export interface ParsedChatTranscript {
  source: ImportedAgentSource;
  title: string;
  turnCount: number;
  turns: ParsedChatTurn[];
  summaryMarkdown: string;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === "object" && !Array.isArray(v));
}

function extractTextFromContent(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const item of content) {
      if (typeof item === "string") {
        if (item.trim()) parts.push(item.trim());
      } else if (isRecord(item)) {
        const text =
          (typeof item.text === "string" && item.text) ||
          (typeof item.content === "string" && item.content) ||
          (typeof item.value === "string" && item.value) ||
          "";
        if (text.trim()) parts.push(text.trim());
      }
    }
    return parts.join("\n").trim();
  }
  if (isRecord(content)) {
    if (typeof content.text === "string") return content.text.trim();
    if (typeof content.value === "string") return content.value.trim();
    if (Array.isArray(content.parts)) return extractTextFromContent(content.parts);
  }
  return "";
}

function normalizeRole(raw: unknown): "user" | "assistant" | "system" | null {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return null;
  if (s === "user" || s === "human" || s === "用户" || s === "me" || s === "提问") return "user";
  if (s === "assistant" || s === "ai" || s === "model" || s === "bot" || s === "codex" || s === "workbuddy" || s === "助手") {
    return "assistant";
  }
  if (s === "system") return "system";
  return null;
}

function detectSourceHint(fileName: string, rawText: string, explicit?: string): ImportedAgentSource {
  if (explicit === "codex" || explicit === "workbuddy" || explicit === "cursor" || explicit === "claude") {
    return explicit;
  }
  const lowerName = fileName.toLowerCase();
  const sample = rawText.slice(0, 4000).toLowerCase();
  if (lowerName.includes("codex") || lowerName.endsWith(".jsonl") && (sample.includes("response_item") || sample.includes("session_meta") || sample.includes("codex"))) {
    return "codex";
  }
  if (lowerName.includes("workbuddy") || sample.includes("workbuddy")) {
    return "workbuddy";
  }
  if (lowerName.includes("cursor") || sample.includes("cursor")) {
    return "cursor";
  }
  if (lowerName.includes("claude") || sample.includes("claude")) {
    return "claude";
  }
  return "custom";
}

function parseCodexJsonl(lines: string[]): ParsedChatTurn[] {
  const turns: ParsedChatTurn[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.startsWith("{")) continue;
    let obj: unknown;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!isRecord(obj)) continue;
    const timestamp = typeof obj.timestamp === "string" ? obj.timestamp : undefined;

    // Format 1: Codex CLI session JSONL { type: "response_item", payload: { type: "message", role, content } }
    if (obj.type === "response_item" && isRecord(obj.payload)) {
      const p = obj.payload;
      if (p.type === "message") {
        const role = normalizeRole(p.role);
        const text = extractTextFromContent(p.content);
        if (role && role !== "system" && text) {
          turns.push({ role, text, timestamp });
        }
      }
      continue;
    }

    // Format 2: Codex event_msg { type: "event_msg", payload: { type: "user_message"|"agent_message", message } }
    if (obj.type === "event_msg" && isRecord(obj.payload)) {
      const p = obj.payload;
      if (p.type === "user_message" && typeof p.message === "string" && p.message.trim()) {
        turns.push({ role: "user", text: p.message.trim(), timestamp });
      } else if (p.type === "agent_message" && typeof p.message === "string" && p.message.trim()) {
        turns.push({ role: "assistant", text: p.message.trim(), timestamp });
      }
      continue;
    }

    // Format 3: Direct JSONL { role, content } or { sender, text }
    const role = normalizeRole(obj.role ?? obj.sender ?? obj.author);
    const text = extractTextFromContent(obj.content ?? obj.message ?? obj.text);
    if (role && role !== "system" && text) {
      turns.push({ role, text, timestamp });
    }
  }
  return turns;
}

function parseJsonExport(raw: string): { title?: string; turns: ParsedChatTurn[] } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  let title: string | undefined;
  let arr: unknown[] | null = null;

  if (Array.isArray(parsed)) {
    arr = parsed;
  } else if (isRecord(parsed)) {
    if (typeof parsed.title === "string" && parsed.title.trim()) title = parsed.title.trim();
    else if (typeof parsed.name === "string" && parsed.name.trim()) title = parsed.name.trim();

    if (Array.isArray(parsed.messages)) arr = parsed.messages;
    else if (Array.isArray(parsed.items)) arr = parsed.items;
    else if (Array.isArray(parsed.history)) arr = parsed.history;
    else if (Array.isArray(parsed.turns)) arr = parsed.turns;
    else if (Array.isArray(parsed.conversations) && isRecord(parsed.conversations[0])) {
      const first = parsed.conversations[0];
      if (!title && typeof first.title === "string") title = first.title;
      if (Array.isArray(first.messages)) arr = first.messages;
    } else if (isRecord(parsed.mapping)) {
      // ChatGPT / OpenAI export mapping tree
      const mapped: unknown[] = [];
      for (const node of Object.values(parsed.mapping)) {
        if (isRecord(node) && isRecord(node.message)) {
          mapped.push(node.message);
        }
      }
      arr = mapped;
    }
  }

  if (!arr) return null;
  const turns: ParsedChatTurn[] = [];
  for (const item of arr) {
    if (!isRecord(item)) continue;
    const authorRole = isRecord(item.author) ? item.author.role : undefined;
    const role = normalizeRole(item.role ?? authorRole ?? item.sender ?? item.from);
    const text = extractTextFromContent(item.content ?? item.text ?? item.message ?? item.parts);
    if (role && role !== "system" && text) {
      const ts = typeof item.created_at === "string" ? item.created_at : typeof item.timestamp === "string" ? item.timestamp : undefined;
      turns.push({ role, text, timestamp: ts });
    }
  }
  return { title, turns };
}

function parsePlainOrMarkdown(raw: string): ParsedChatTurn[] {
  const normalized = raw.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const headingRegex = /^(?:#{1,3}\s*)?(User|Human|Assistant|AI|Codex|WorkBuddy|用户|助手|我)\s*[:：]\s*(.*)$/i;
  const lines = normalized.split("\n");
  const turns: ParsedChatTurn[] = [];
  let currentRole: "user" | "assistant" | null = null;
  let buffer: string[] = [];

  const flush = () => {
    if (currentRole && buffer.length) {
      const text = buffer.join("\n").trim();
      if (text) turns.push({ role: currentRole, text });
    }
    buffer = [];
  };

  for (const line of lines) {
    const m = line.match(headingRegex);
    if (m) {
      flush();
      const role = normalizeRole(m[1]);
      currentRole = role === "user" ? "user" : "assistant";
      if (m[2]?.trim()) buffer.push(m[2].trim());
    } else if (currentRole) {
      buffer.push(line);
    }
  }
  flush();

  if (turns.length === 0) {
    turns.push({ role: "user", text: normalized });
  }
  return turns;
}

function dedupeAdjacentTurns(turns: ParsedChatTurn[]): ParsedChatTurn[] {
  const result: ParsedChatTurn[] = [];
  for (const turn of turns) {
    const prev = result[result.length - 1];
    if (prev && prev.role === turn.role && prev.text === turn.text) continue;
    result.push(turn);
  }
  return result;
}

function buildSummaryMarkdown(source: ImportedAgentSource, title: string, turns: ParsedChatTurn[]): string {
  const sourceLabel =
    source === "codex"
      ? "Codex"
      : source === "workbuddy"
        ? "WorkBuddy"
        : source === "cursor"
          ? "Cursor"
          : source === "claude"
            ? "Claude"
            : "外部 AI";

  const maxTurns = 36;
  const sliced = turns.length > maxTurns ? turns.slice(-maxTurns) : turns;
  const header = [
    `### 来源：${sourceLabel} 对话导入（${title}）`,
    `共解析 ${turns.length} 条对话${turns.length > maxTurns ? `（保留最近 ${maxTurns} 条关键上下文）` : ""}：`,
    "",
  ];
  const body = sliced.map((t, idx) => {
    const who = t.role === "user" ? "用户" : sourceLabel;
    const clipped = t.text.length > 900 ? `${t.text.slice(0, 900)}…` : t.text;
    return `**${idx + 1}. [${who}]**\n${clipped}`;
  });
  return [...header, ...body].join("\n\n").slice(0, 28_000);
}

export function parseImportedChatTranscript(input: {
  rawText: string;
  fileName?: string;
  sourceHint?: string;
  customTitle?: string;
}): ParsedChatTranscript {
  const fileName = (input.fileName || "").trim();
  const rawText = (input.rawText || "").trim();
  const source = detectSourceHint(fileName, rawText, input.sourceHint);

  let turns: ParsedChatTurn[] = [];
  let detectedTitle: string | undefined;

  if (rawText.startsWith("{") || rawText.startsWith("[")) {
    const asJson = parseJsonExport(rawText);
    if (asJson && asJson.turns.length > 0) {
      turns = asJson.turns;
      detectedTitle = asJson.title;
    }
  }

  if (turns.length === 0) {
    const lines = rawText.split(/\r?\n/);
    const jsonlHits = lines.slice(0, 10).filter((l) => l.trim().startsWith("{")).length;
    if (jsonlHits >= 1) {
      turns = parseCodexJsonl(lines);
    }
  }

  if (turns.length === 0) {
    turns = parsePlainOrMarkdown(rawText);
  }

  turns = dedupeAdjacentTurns(turns);

  const firstUserLine = turns.find((t) => t.role === "user")?.text.split("\n")[0]?.trim() || "";
  const cleanFileName = fileName.replace(/\.[^.]+$/, "").trim();
  const title = (
    input.customTitle?.trim() ||
    detectedTitle ||
    (cleanFileName && cleanFileName.length <= 64 ? cleanFileName : "") ||
    firstUserLine.slice(0, 48) ||
    `${source.toUpperCase()} 导入对话`
  ).slice(0, 120);

  return {
    source,
    title,
    turnCount: turns.length,
    turns,
    summaryMarkdown: buildSummaryMarkdown(source, title, turns),
  };
}
