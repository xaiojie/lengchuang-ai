import { createRequire } from "node:module";
import { buildFrontend } from "../../shared/web-build.mjs";
import { createHash } from "node:crypto";
import {
  closeSync, constants, fstatSync, lstatSync, mkdirSync, opendirSync, openSync, readdirSync,
  readSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { BUNDLE_FORMAT, MAX_SOURCE_BYTES, MAX_SOURCE_FILES, normalizeBundle, readBundleManifest, validateSourcePath } from "../../shared/web-bundle.mjs";

const lstat = path => lstatSync(path, { throwIfNoEntry: false });
const restoreDirectory = ".lengchuang-restore";

export function readText(path, limit, preserveBOM) {
  const entry = lstatSync(path);
  if (!entry.isFile() || entry.nlink !== 1) throw Error("请移除源码中的链接和特殊文件。");
  const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1) throw Error("请移除源码中的链接和特殊文件。");
    if (stat.size > limit) throw new RangeError("项目源码总量超过 512 KiB。");
    const bytes = Buffer.alloc(stat.size + 1);
    let size = 0;
    while (size < bytes.length) {
      const read = readSync(file, bytes, size, bytes.length - size, size);
      if (!read) break;
      size += read;
    }
    if (size !== stat.size) throw Error("源码在读取期间发生了变化，请重试。");
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: preserveBOM }).decode(bytes.subarray(0, size));
    return { text, size };
  } finally { closeSync(file); }
}

function readPreview(root) {
  try { return { html: readText(join(root, "index.html"), MAX_SOURCE_BYTES, false).text }; }
  catch (error) { return { html: null, tooLarge: error instanceof RangeError }; }
}

const compilerDependencies = createRequire(import.meta.url);

export async function previewHtml(root) {
  return (await buildCompletionResult(root, "")).html;
}

export function sourceDigest(html, bundle) {
  // normalizeBundle sorts every relative filename before the capture is stored.
  return createHash("sha256").update(bundle ? "bundle\0" + JSON.stringify(bundle) : "html\0" + html).digest("hex");
}

function captureBundle(root) {
  const files = Object.create(null);
  let bytesLeft = MAX_SOURCE_BYTES, count = 0, directories = 0;
  function walk(relative) {
    const directory = opendirSync(join(root, relative));
    try {
      let entry;
      while ((entry = directory.readSync()) !== null) {
        // Hidden files include the platform's volume marker and restoration journal.
        if (entry.name.startsWith(".")) continue;
        const path = relative ? relative + "/" + entry.name : entry.name;
        const absolute = join(root, path);
        const info = lstatSync(absolute);
        validateSourcePath(path, info.isDirectory());
        if (info.isDirectory()) {
          if (++directories > MAX_SOURCE_FILES * 8) throw Error("项目中的目录过多。");
          walk(path);
        } else {
          if (!info.isFile() || info.nlink !== 1) throw Error("请移除源码中的链接和特殊文件。");
          if (++count > MAX_SOURCE_FILES) throw Error("全栈源码包最多可包含 64 个文件。");
          const source = readText(absolute, bytesLeft, true);
          bytesLeft -= source.size;
          files[path] = source.text;
        }
      }
    } finally { directory.closeSync(); }
  }
  walk("");
  const { runtime } = readBundleManifest(files["lengchuang.json"]);
  return normalizeBundle({ format: BUNDLE_FORMAT, runtime, files });
}

export function completionResult(root, text) {
  try {
    if (lstat(join(root, "lengchuang.json"))) {
      const bundle = captureBundle(root);
      return { state: "ready", text, html: bundle.files["index.html"], bundle };
    }
    if (lstat(join(root, "src")))
      throw Error("多文件前端缺少 lengchuang.json，请指定运行环境和 frontend.entry。");
    if (lstat(join(root, "server.mjs")) || lstat(join(root, "server.py")))
      throw Error("全栈项目缺少 lengchuang.json，请补全运行环境配置。");
    const snapshot = readPreview(root);
    if (snapshot.tooLarge) throw Error("本轮生成的 index.html 超过 512 KiB 预览上限。");
    return { state: "ready", text, html: snapshot.html };
  } catch (error) {
    const detail = error.code === "ERR_ENCODING_INVALID_ENCODED_DATA" ? "项目源码需要使用 UTF-8 文本。" :
      error.code ? "项目源码读取失败。" : error.message;
    return { state: "failed", text: detail + "工作副本已保留，可继续修改。", html: null };
  }
}

// Capture the entire immutable input before yielding, including at the end of an agent turn.
export async function buildCompletionResult(root, text, onSnapshot) {
  const snapshot = completionResult(root, text);
  // Identify the exact captured input even when compiling its frontend fails.
  if (onSnapshot && snapshot.html?.trim()) onSnapshot(sourceDigest(snapshot.html, snapshot.bundle));
  if (!snapshot.bundle) return snapshot;
  try {
    return { ...snapshot, html: await buildFrontend(snapshot.bundle, compilerDependencies) };
  } catch (error) {
    return { state: "failed", text: "前端构建失败。" + error.message + " 工作副本已保留，可继续修改。",
      html: null, ...(error.path && {path: error.path}), ...(error.line && {line: error.line}) };
  }
}

// The workspace itself is a bind mount. Move each top-level entry on its own
// filesystem and journal the phase so a restarted worker can finish the swap.
// No generated tool can address this hidden directory. The harness holds the
// idle agent lock throughout the synchronous swap.
export function recoverSourceWorkspace(root) {
  const transaction = join(root, restoreDirectory);
  const existing = lstat(transaction);
  if (!existing) return;
  if (!existing.isDirectory()) throw Error("Invalid source restoration directory");
  const previous = join(transaction, "previous"), next = join(transaction, "next");
  const prepared = join(transaction, "prepared"), installing = join(transaction, "installing");
  if (lstat(prepared)) {
    if (!lstat(previous)?.isDirectory() || !lstat(next)?.isDirectory()) throw Error("Incomplete source restoration journal");
    for (const entry of readdirSync(root)) {
      if (!entry.startsWith(".")) renameSync(join(root, entry), join(previous, entry));
    }
    renameSync(prepared, installing);
  }
  if (lstat(installing)) {
    if (!lstat(next)?.isDirectory()) throw Error("Incomplete source installation journal");
    for (const entry of readdirSync(next)) renameSync(join(next, entry), join(root, entry));
    renameSync(installing, join(transaction, "installed"));
  }
  // Before "prepared", all writes were private. After "installed", the new
  // tree is complete. Both states can be safely discarded after a crash.
  rmSync(transaction, { recursive: true, force: true });
}

function stageSourceWorkspace(root, files) {
  recoverSourceWorkspace(root);
  const transaction = join(root, restoreDirectory);
  const next = join(transaction, "next");
  mkdirSync(transaction, { mode: 0o700 });
  try {
    mkdirSync(next, { mode: 0o700 });
    mkdirSync(join(transaction, "previous"), { mode: 0o700 });
    for (const [path, text] of Object.entries(files)) {
      validateSourcePath(path);
      const target = join(next, path);
      mkdirSync(dirname(target), { mode: 0o700, recursive: true });
      writeFileSync(target, text, { flag: "wx", mode: 0o600, flush: true });
    }
  } catch (error) {
    rmSync(transaction, { recursive: true, force: true });
    throw error;
  }
  return transaction;
}

function commitWorkspace(root, transaction) {
  try { writeFileSync(join(transaction, "prepared"), "", { flag: "wx", mode: 0o600, flush: true }); }
  catch (error) {
    rmSync(transaction, { recursive: true, force: true });
    throw error;
  }
  recoverSourceWorkspace(root);
}

export function restoreSourceWorkspace(root, files) {
  commitWorkspace(root, stageSourceWorkspace(root, files));
}

// Keep the old tree visible while staging. Deliver pending cancellation before the
// synchronous commit point; a crash after that point uses the same recovery journal.
export async function replaceToolFiles(root, files, signal) {
  signal.throwIfAborted();
  const transaction = stageSourceWorkspace(root, files);
  await new Promise(resolve => setImmediate(resolve));
  if (signal.aborted) {
    rmSync(transaction, { recursive: true, force: true });
    signal.throwIfAborted();
  }
  commitWorkspace(root, transaction);
}
