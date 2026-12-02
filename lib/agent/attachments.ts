export type AttachmentKind = "image" | "text";

export interface UploadedAttachmentInput {
  name: string;
  mimeType: string;
  size: number;
  kind: AttachmentKind;
  /** For image: data URL (`data:image/...;base64,...`). For text: raw UTF-8 text. */
  data: string;
}

export interface StoredAttachmentMeta {
  name: string;
  mimeType: string;
  size: number;
  kind: AttachmentKind;
  workspacePath: string;
  publicUrl?: string;
}

export const MAX_ATTACHMENTS_PER_TURN = 5;
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB
export const MAX_TEXT_FILE_BYTES = 200 * 1024; // 200 KB
export const MAX_TEXT_IN_PROMPT_CHARS = 12_000;

export const ALLOWED_IMAGE_MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
};

export const ALLOWED_TEXT_EXTS = new Set([
  "txt",
  "md",
  "markdown",
  "json",
  "csv",
  "tsv",
  "xml",
  "yaml",
  "yml",
  "toml",
  "ini",
  "env",
  "html",
  "htm",
  "css",
  "scss",
  "js",
  "mjs",
  "cjs",
  "ts",
  "tsx",
  "jsx",
  "py",
  "sql",
  "sh",
  "svg",
  "log",
]);

export const FILE_INPUT_ACCEPT = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/svg+xml",
  ".txt",
  ".md",
  ".json",
  ".csv",
  ".tsv",
  ".xml",
  ".yaml",
  ".yml",
  ".html",
  ".css",
  ".js",
  ".ts",
  ".tsx",
  ".jsx",
  ".py",
  ".sql",
].join(",");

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
  const match = /\.([a-zA-Z0-9]{1,10})$/.exec(rawName.trim());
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
): { workspacePath: string; publicUrl?: string } {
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
  const ext = extractExt(att.name) || "txt";
  const safeExt = ALLOWED_TEXT_EXTS.has(ext) ? ext : "txt";
  return {
    workspacePath: `uploads/${slug}-${hash}.${safeExt}`,
  };
}

export function validateAttachments(raw: unknown): { ok: true; items: UploadedAttachmentInput[] } | { ok: false; error: string } {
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
    const name = typeof r.name === "string" ? r.name.trim().slice(0, 120) : "";
    const mimeType = typeof r.mimeType === "string" ? r.mimeType.trim().toLowerCase() : "";
    const kind = r.kind === "image" || r.kind === "text" ? r.kind : null;
    const data = typeof r.data === "string" ? r.data : "";
    if (!name || !kind || !data) {
      return { ok: false, error: "附件缺少文件名、类型或内容。" };
    }

    if (kind === "image") {
      if (!Object.hasOwn(ALLOWED_IMAGE_MIME_TO_EXT, mimeType)) {
        return { ok: false, error: `暂不支持图片格式：${name}（支持 PNG/JPG/WebP/GIF/SVG）。` };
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
      const ext = extractExt(name);
      if (ext && !ALLOWED_TEXT_EXTS.has(ext) && !mimeType.startsWith("text/") && mimeType !== "application/json") {
        return { ok: false, error: `暂不支持该文件格式：${name}（支持常见文本、代码、JSON、CSV、Markdown 等文件）。` };
      }
      const byteLength = new TextEncoder().encode(data).byteLength;
      if (byteLength > MAX_TEXT_FILE_BYTES) {
        return { ok: false, error: `文件 ${name} 超过 200KB 上限，请精简后再上传。` };
      }
      items.push({ name, mimeType: mimeType || "text/plain", size: byteLength, kind: "text", data });
    }
  }

  return { ok: true, items };
}
