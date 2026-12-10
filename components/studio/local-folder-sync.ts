"use client";

export interface LocalScannedFile {
  path: string;
  size: number;
  sha256: string;
  isBinary: boolean;
  file: File;
}

export interface CloudManifestFile {
  path: string;
  size: number;
  sha256: string;
}

export interface SyncDiffResult {
  localOnly: LocalScannedFile[];
  localChanged: LocalScannedFile[];
  cloudOnly: CloudManifestFile[];
  cloudChanged: CloudManifestFile[];
  unchangedCount: number;
}

export interface DirectoryPickerHandle {
  name: string;
  kind: "directory";
  entries(): AsyncIterableIterator<[string, FileSystemHandleLike]>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryPickerHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandleLike>;
  queryPermission?(desc?: { mode?: "read" | "readwrite" }): Promise<"granted" | "denied" | "prompt">;
  requestPermission?(desc?: { mode?: "read" | "readwrite" }): Promise<"granted" | "denied" | "prompt">;
}

interface FileHandleLike {
  name: string;
  kind: "file";
  getFile(): Promise<File>;
  createWritable(): Promise<{
    write(data: Blob | BufferSource | string): Promise<void>;
    close(): Promise<void>;
  }>;
}

type FileSystemHandleLike = DirectoryPickerHandle | FileHandleLike;

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  "dist",
  "build",
  ".turbo",
  ".cache",
  ".venv",
  "__pycache__",
  "target",
  ".idea",
  ".vscode",
]);

const IGNORED_FILES = new Set([".DS_Store", "Thumbs.db", "package-lock.json", "pnpm-lock.yaml", "yarn.lock"]);

const BINARY_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".ico",
  ".bmp",
  ".pdf",
  ".zip",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".mp3",
  ".mp4",
  ".wav",
]);

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_SCAN_FILES = 300;

export function isFileSystemAccessSupported(): boolean {
  return typeof window !== "undefined" && typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === "function";
}

export async function pickLocalDirectory(): Promise<DirectoryPickerHandle> {
  const picker = (window as unknown as {
    showDirectoryPicker?: (opts?: { mode?: "read" | "readwrite" }) => Promise<DirectoryPickerHandle>;
  }).showDirectoryPicker;
  if (!picker) {
    throw new Error("当前浏览器不支持直接读写本地文件夹，请使用桌面端 Chrome 或 Edge。");
  }
  const handle = await picker({ mode: "readwrite" });
  if (handle.requestPermission) {
    const perm = await handle.requestPermission({ mode: "readwrite" });
    if (perm !== "granted") {
      throw new Error("未授予文件夹读写权限，无法同步本地文件。");
    }
  }
  return handle;
}

function isBinaryPath(path: string): boolean {
  const lower = path.toLowerCase();
  const dot = lower.lastIndexOf(".");
  return dot >= 0 && BINARY_EXTS.has(lower.slice(dot));
}

export async function sha256Buffer(buf: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function scanDirectoryHandle(
  rootHandle: DirectoryPickerHandle,
): Promise<{ files: LocalScannedFile[]; skipped: string[] }> {
  const files: LocalScannedFile[] = [];
  const skipped: string[] = [];

  async function walk(dir: DirectoryPickerHandle, prefix: string) {
    for await (const [name, entry] of dir.entries()) {
      if (files.length >= MAX_SCAN_FILES) {
        skipped.push(`${prefix}${name} (超出 ${MAX_SCAN_FILES} 文件上限)`);
        continue;
      }
      if (entry.kind === "directory") {
        if (IGNORED_DIRS.has(name) || (name.startsWith(".") && name !== ".ai-sync")) continue;
        await walk(entry as DirectoryPickerHandle, `${prefix}${name}/`);
      } else {
        if (IGNORED_FILES.has(name) || name.startsWith("._")) continue;
        const relPath = `${prefix}${name}`;
        try {
          const file = await (entry as FileHandleLike).getFile();
          if (file.size > MAX_FILE_BYTES) {
            skipped.push(`${relPath} (> 2MB)`);
            continue;
          }
          const buf = await file.arrayBuffer();
          const sha256 = await sha256Buffer(buf);
          files.push({
            path: relPath,
            size: file.size,
            sha256,
            isBinary: isBinaryPath(relPath),
            file,
          });
        } catch {
          skipped.push(relPath);
        }
      }
    }
  }

  await walk(rootHandle, "");
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { files, skipped };
}

export async function scanFileListInput(
  fileList: FileList,
): Promise<{ rootName: string; files: LocalScannedFile[]; skipped: string[] }> {
  const files: LocalScannedFile[] = [];
  const skipped: string[] = [];
  let rootName = "";

  const all = Array.from(fileList);
  for (const file of all) {
    const rawRel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const parts = rawRel.replace(/\\/g, "/").split("/").filter(Boolean);
    if (!rootName && parts.length > 1) rootName = parts[0];
    const relParts = parts.length > 1 ? parts.slice(1) : parts;
    const relPath = relParts.join("/");
    if (!relPath) continue;
    if (relParts.some((seg) => IGNORED_DIRS.has(seg) || (seg.startsWith(".") && seg !== ".ai-sync"))) continue;
    if (IGNORED_FILES.has(relParts[relParts.length - 1])) continue;
    if (files.length >= MAX_SCAN_FILES) {
      skipped.push(relPath);
      continue;
    }
    if (file.size > MAX_FILE_BYTES) {
      skipped.push(`${relPath} (> 2MB)`);
      continue;
    }
    const buf = await file.arrayBuffer();
    const sha256 = await sha256Buffer(buf);
    files.push({
      path: relPath,
      size: file.size,
      sha256,
      isBinary: isBinaryPath(relPath),
      file,
    });
  }

  files.sort((a, b) => a.path.localeCompare(b.path));
  return { rootName: rootName || "导入项目", files, skipped };
}

export function diffLocalVsCloud(
  localFiles: LocalScannedFile[],
  cloudFiles: CloudManifestFile[],
): SyncDiffResult {
  const localMap = new Map(localFiles.map((f) => [f.path, f]));
  const cloudMap = new Map(cloudFiles.map((f) => [f.path, f]));

  const localOnly: LocalScannedFile[] = [];
  const localChanged: LocalScannedFile[] = [];
  const cloudOnly: CloudManifestFile[] = [];
  const cloudChanged: CloudManifestFile[] = [];
  let unchangedCount = 0;

  for (const lf of localFiles) {
    const cf = cloudMap.get(lf.path);
    if (!cf) {
      localOnly.push(lf);
    } else if (cf.sha256 !== lf.sha256) {
      localChanged.push(lf);
      cloudChanged.push(cf);
    } else {
      unchangedCount += 1;
    }
  }

  for (const cf of cloudFiles) {
    if (!localMap.has(cf.path)) {
      cloudOnly.push(cf);
    }
  }

  return { localOnly, localChanged, cloudOnly, cloudChanged, unchangedCount };
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export interface SerializedUploadFile {
  path: string;
  encoding: "utf8" | "base64";
  content: string;
}

export async function serializeLocalFilesForUpload(
  files: LocalScannedFile[],
): Promise<SerializedUploadFile[]> {
  const out: SerializedUploadFile[] = [];
  for (const item of files) {
    if (item.isBinary) {
      const buf = await item.file.arrayBuffer();
      out.push({ path: item.path, encoding: "base64", content: arrayBufferToBase64(buf) });
    } else {
      const text = await item.file.text();
      out.push({ path: item.path, encoding: "utf8", content: text });
    }
  }
  return out;
}

/**
 * Splits serialized files into gateway-safe batches (default <= 16 files and <= 550KB payload each)
 * so large projects (e.g. 170+ files) never hit reverse-proxy HTTP 413 request-body limits.
 */
export function chunkSerializedFiles(
  files: SerializedUploadFile[],
  maxBatchFiles = 16,
  maxBatchBytes = 550_000,
): SerializedUploadFile[][] {
  const batches: SerializedUploadFile[][] = [];
  let current: SerializedUploadFile[] = [];
  let currentBytes = 0;

  for (const f of files) {
    const approxBytes = f.path.length + f.content.length + 128;
    if (current.length > 0 && (current.length >= maxBatchFiles || currentBytes + approxBytes > maxBatchBytes)) {
      batches.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(f);
    currentBytes += approxBytes;
  }
  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

export async function writeBinaryOrTextToLocalDir(
  rootHandle: DirectoryPickerHandle,
  relPath: string,
  data: Blob | ArrayBuffer | string,
): Promise<void> {
  const segments = relPath.replace(/\\/g, "/").split("/").filter(Boolean);
  if (segments.length === 0) return;
  let current = rootHandle;
  for (let i = 0; i < segments.length - 1; i++) {
    current = await current.getDirectoryHandle(segments[i], { create: true });
  }
  const fileHandle = await current.getFileHandle(segments[segments.length - 1], { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(data);
  await writable.close();
}

export function buildAgentsSyncGuideMarkdown(projectTitle: string, projectId: string): string {
  return `# 多 Agent 协同约定（棱创 AI · Codex · WorkBuddy）

本项目已接入 **棱创 AI 共享记忆 MCP**（项目名：\`${projectTitle}\`，\`project_id\`：\`${projectId}\`）。

## 每次开工前（必须执行）
1. 调用 MCP 工具 \`memory_read_context\`（参数 \`project_id: "${projectId}"\`），查看棱创 AI / Codex / WorkBuddy 最近完成的工作、架构决策与待办事项。
2. 如需核对棱创 AI 云端最新改动，可调用 \`memory_read_project_files\`。

## 每次完工后（必须执行）
1. 调用 MCP 工具 \`memory_log_work\`，传入：
   - \`project_id\`: \`"${projectId}"\`
   - \`agent_source\`: 你的身份（\`"codex"\` 或 \`"workbuddy"\` 或 \`"cursor"\`）
   - \`kind\`: \`"work_log"\`（或 \`"decision"\` / \`"todo"\`）
   - \`title\`: 简短工作标题
   - \`content\`: 完成了什么、关键变更、踩坑点与下一步建议
   - \`files\`: 本次修改的文件列表
`;
}
