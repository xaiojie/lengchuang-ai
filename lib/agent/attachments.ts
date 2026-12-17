export type AttachmentKind = "image" | "text";

export interface UploadedAttachmentInput {
  name: string;
  mimeType: string;
  size: number;
  kind: AttachmentKind;
  /** For image: data URL (`data:image/...;base64,...`). For text/document/binary: extracted UTF-8 text or structured metadata summary. */
  data: string;
  /** Optional raw base64 payload (for binary/office/pdf/archive files <= 4MB) so Project Studio can also persist the original binary file into `/workspace/uploads/`. */
  rawBase64?: string;
}

export interface StoredAttachmentMeta {
  name: string;
  mimeType: string;
  size: number;
  kind: AttachmentKind;
  workspacePath: string;
  rawWorkspacePath?: string;
  publicUrl?: string;
}

export const MAX_ATTACHMENTS_PER_TURN = 10;
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB
export const MAX_TEXT_FILE_BYTES = 512 * 1024; // 512 KB extracted UTF-8 payload
export const MAX_RAW_BINARY_BYTES = 4 * 1024 * 1024; // 4 MB optional raw binary mirror
export const MAX_CLIENT_FILE_BYTES = 25 * 1024 * 1024; // 25 MB client file parse cap
export const MAX_TEXT_IN_PROMPT_CHARS = 18_000;

export const ALLOWED_IMAGE_MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "image/bmp": "bmp",
  "image/avif": "avif",
  "image/x-icon": "ico",
  "image/vnd.microsoft.icon": "ico",
};

export const ALLOWED_TEXT_EXTS = new Set([
  "txt",
  "md",
  "markdown",
  "json",
  "jsonl",
  "csv",
  "tsv",
  "xml",
  "yaml",
  "yml",
  "toml",
  "ini",
  "cfg",
  "conf",
  "env",
  "html",
  "htm",
  "css",
  "scss",
  "less",
  "js",
  "mjs",
  "cjs",
  "ts",
  "tsx",
  "jsx",
  "vue",
  "svelte",
  "astro",
  "py",
  "rb",
  "php",
  "java",
  "kt",
  "kts",
  "swift",
  "go",
  "rs",
  "c",
  "h",
  "cpp",
  "hpp",
  "cs",
  "sql",
  "sh",
  "bash",
  "zsh",
  "ps1",
  "bat",
  "svg",
  "log",
  "proto",
  "graphql",
  "gql",
  "prisma",
  "dockerfile",
  "makefile",
]);

/** Allow selecting all file formats (Word .doc/.docx, Excel, PPT, PDF, ZIP, code, media, binary, etc.). */
export const FILE_INPUT_ACCEPT = "*/*";

const META_MARKER_RE = /\n?<!--lc-attachments:(\[[\s\S]*?\])-->\s*$/;

export function encodeMessageWithAttachments(text: string, attachments: StoredAttachmentMeta[]): string {
  if (!attachments.length) return text;
  const serialized = JSON.stringify(attachments).replace(/-->/g, "--\\u003e");
  return `${text}\n<!--lc-attachments:${serialized}-->`;
}

export function parseMessageAttachments(content: string): {
  text: string;
  attachments: StoredAttachmentMeta[];
} {
  if (!content) return { text: "", attachments: [] };
  const match = META_MARKER_RE.exec(content);
  if (!match) return { text: content, attachments: [] };
  try {
    const parsed = JSON.parse(match[1]) as unknown;
    if (!Array.isArray(parsed)) return { text: content, attachments: [] };
    const attachments: StoredAttachmentMeta[] = parsed
      .filter((item): item is StoredAttachmentMeta => {
        if (!item || typeof item !== "object") return false;
        const r = item as Record<string, unknown>;
        return (
          typeof r.name === "string" &&
          typeof r.mimeType === "string" &&
          (r.kind === "image" || r.kind === "text") &&
          typeof r.workspacePath === "string"
        );
      })
      .map((item) => ({
        name: item.name,
        mimeType: item.mimeType,
        size: typeof item.size === "number" ? item.size : 0,
        kind: item.kind,
        workspacePath: item.workspacePath,
        ...(typeof item.rawWorkspacePath === "string" ? { rawWorkspacePath: item.rawWorkspacePath } : {}),
        ...(typeof item.publicUrl === "string" ? { publicUrl: item.publicUrl } : {}),
      }));
    return {
      text: content.slice(0, match.index).trimEnd(),
      attachments,
    };
  } catch {
    return { text: content, attachments: [] };
  }
}

export function stripAttachmentMarker(content: string): string {
  return parseMessageAttachments(content).text;
}

const CHAT_DOCS_MARKER_RE = /\n?<!--lc-chat-docs:(\[[\s\S]*?\])-->\s*$/;

export interface PersistedChatDoc {
  name: string;
  data: string;
}

/**
 * Embeds extracted document text inside a hidden HTML comment on Smart Chat user messages
 * so multi-turn follow-up turns ALWAYS retain full PDF/Word/document contents for the LLM,
 * while the UI strips the hidden block cleanly.
 */
export function encodeChatMessageWithDocs(displayContent: string, docs: PersistedChatDoc[]): string {
  if (!docs.length) return displayContent;
  const maxPerDoc = 32_000;
  const maxTotal = 180_000;
  let total = 0;
  const packed: PersistedChatDoc[] = [];
  for (const d of docs) {
    if (total >= maxTotal) break;
    const room = Math.min(maxPerDoc, maxTotal - total);
    const body = d.data.length > room ? `${d.data.slice(0, room)}\n...(历史文档内容已适度截取)` : d.data;
    packed.push({ name: d.name, data: body });
    total += body.length;
  }
  const serialized = JSON.stringify(packed).replace(/-->/g, "--\\u003e");
  return `${displayContent}\n<!--lc-chat-docs:${serialized}-->`;
}

export function parseChatMessageDocs(content: string): {
  displayText: string;
  docs: PersistedChatDoc[];
} {
  if (!content) return { displayText: "", docs: [] };
  const match = CHAT_DOCS_MARKER_RE.exec(content);
  if (!match) return { displayText: content, docs: [] };
  try {
    const parsed = JSON.parse(match[1]) as unknown;
    const docs = Array.isArray(parsed)
      ? parsed.filter(
          (item): item is PersistedChatDoc =>
            Boolean(item && typeof item === "object" && typeof (item as PersistedChatDoc).name === "string" && typeof (item as PersistedChatDoc).data === "string"),
        )
      : [];
    return {
      displayText: content.slice(0, match.index).trimEnd(),
      docs,
    };
  } catch {
    return { displayText: content.slice(0, match.index).trimEnd(), docs: [] };
  }
}

export function stripChatDocsMarker(content: string): string {
  return parseChatMessageDocs(content).displayText;
}

export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function sanitizeSlug(rawName: string): string {
  const withoutExt = rawName.replace(/\.[^.]+$/, "");
  const ascii = withoutExt
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return ascii || "file";
}

function extractExt(rawName: string): string {
  const match = /\.([a-zA-Z0-9]{1,12})$/.exec(rawName.trim());
  return match ? match[1].toLowerCase() : "";
}

function shortStableHash(seed: string): string {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).padStart(6, "0").slice(0, 6);
}

export function buildAttachmentWorkspacePath(
  att: UploadedAttachmentInput,
  seed: string,
): { workspacePath: string; rawWorkspacePath?: string; publicUrl?: string } {
  const slug = sanitizeSlug(att.name);
  const hash = shortStableHash(`${seed}:${att.name}:${att.size}`);
  if (att.kind === "image") {
    const ext = ALLOWED_IMAGE_MIME_TO_EXT[att.mimeType.toLowerCase()] || extractExt(att.name) || "png";
    const fileName = `${slug}-${hash}.${ext}`;
    return {
      workspacePath: `public/uploads/${fileName}`,
      publicUrl: `./uploads/${fileName}`,
    };
  }
  const origExt = extractExt(att.name);
  if (att.rawBase64) {
    const binExt = origExt || "bin";
    const rawWorkspacePath = `uploads/${slug}-${hash}.${binExt}`;
    return {
      workspacePath: `uploads/${slug}-${hash}.${binExt}.txt`,
      rawWorkspacePath,
    };
  }
  const safeExt = origExt && ALLOWED_TEXT_EXTS.has(origExt) ? origExt : origExt ? `${origExt}.txt` : "txt";
  return {
    workspacePath: `uploads/${slug}-${hash}.${safeExt}`,
  };
}

export function validateAttachments(
  raw: unknown,
): { ok: true; items: UploadedAttachmentInput[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, items: [] };
  if (!Array.isArray(raw)) return { ok: false, error: "附件列表格式无效。" };
  if (raw.length > MAX_ATTACHMENTS_PER_TURN) {
    return { ok: false, error: `单次最多上传 ${MAX_ATTACHMENTS_PER_TURN} 个图片或文件。` };
  }

  const items: UploadedAttachmentInput[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") {
      return { ok: false, error: "存在无效的附件项。" };
    }
    const r = entry as Record<string, unknown>;
    const name = typeof r.name === "string" ? r.name.trim().slice(0, 160) : "";
    const mimeType = typeof r.mimeType === "string" ? r.mimeType.trim().toLowerCase().slice(0, 120) : "";
    const kind = r.kind === "image" || r.kind === "text" ? r.kind : null;
    const data = typeof r.data === "string" ? r.data : "";
    if (!name || !kind || !data) {
      return { ok: false, error: "附件缺少文件名、类型或内容。" };
    }

    if (kind === "image") {
      if (!Object.hasOwn(ALLOWED_IMAGE_MIME_TO_EXT, mimeType)) {
        return { ok: false, error: `图片编码类型无效：${name}。` };
      }
      const dataUrlMatch = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(data);
      if (!dataUrlMatch) {
        return { ok: false, error: `图片编码格式无效：${name}。` };
      }
      const approxBytes = Math.floor((dataUrlMatch[2].length * 3) / 4);
      if (approxBytes > MAX_IMAGE_BYTES) {
        return { ok: false, error: `图片 ${name} 超过 4MB 上限，请压缩后再上传。` };
      }
      items.push({ name, mimeType, size: approxBytes, kind: "image", data });
    } else {
      const byteLength = new TextEncoder().encode(data).byteLength;
      if (byteLength > MAX_TEXT_FILE_BYTES) {
        return { ok: false, error: `文件 ${name} 解析后的文本内容超过 512KB 上限，请精简后再上传。` };
      }
      let rawBase64: string | undefined;
      if (typeof r.rawBase64 === "string" && r.rawBase64.length > 0) {
        if (!/^[A-Za-z0-9+/=\s]+$/.test(r.rawBase64)) {
          return { ok: false, error: `附件 ${name} 原始二进制编码无效。` };
        }
        const cleanedB64 = r.rawBase64.replace(/\s+/g, "");
        const rawBytes = Math.floor((cleanedB64.length * 3) / 4);
        if (rawBytes <= MAX_RAW_BINARY_BYTES) {
          rawBase64 = cleanedB64;
        }
      }
      const reportedSize =
        typeof r.size === "number" && Number.isFinite(r.size) && r.size > 0 ? Math.trunc(r.size) : byteLength;
      items.push({
        name,
        mimeType: mimeType || "application/octet-stream",
        size: reportedSize,
        kind: "text",
        data,
        ...(rawBase64 ? { rawBase64 } : {}),
      });
    }
  }

  return { ok: true, items };
}
