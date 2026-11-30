export const BUNDLE_FORMAT = "lengchuang.web.v1";
export const MAX_SOURCE_BYTES = 512 * 1024;
export const MAX_SOURCE_FILES = 64;
// A handoff contains the HTML twice, plus the prompt and JSON escaping.
export const MAX_HANDOFF_BYTES = 4 * 1024 * 1024;
const encoder = new TextEncoder();
const extensions = /\.(?:mjs|js|jsx|ts|tsx|cjs|py|htm|html|css|json|md|txt|svg|csv|tsv|xml|yaml|yml|toml|sql)$/i;
const reservedNames = new Set([
  ...Object.getOwnPropertyNames(Object.prototype).map(name => name.toLowerCase()), "prototype",
  "node_modules", "vendor", "build", "dist", "out", "target", "coverage", "cache", "tmp",
  "venv", "virtualenv", "env", "__pycache__", "site-packages", "bower_components", "lost+found",
  "conda-meta", "egg-info", "dist-info", "certs", "keystore", "ssh", "gnupg", "keychains",
]);
const credentials = /(?:^|[._-])(?:credentials?|secrets?|private[_-]?keys?|api[_-]?keys?|access[_-]?tokens?|refresh[_-]?tokens?|service[_-]?accounts?|client[_-]?secrets?|id_rsa|id_ed25519|id_ecdsa|id_dsa)(?:$|[._-])/i;
const device = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;

function plainRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function recordWithKeys(value, allowed) {
  if (!plainRecord(value)) return false;
  return Reflect.ownKeys(value).every(key => {
    const property = Object.getOwnPropertyDescriptor(value, key);
    return typeof key === "string" && (!allowed || allowed.includes(key)) && property.enumerable && "value" in property;
  });
}

export function validateSourcePath(path, directory = false) {
  if (typeof path !== "string" || path.length > 240) throw Error("源码路径最多可用 240 个字符。");
  const parts = path.split("/");
  if (parts.length > 8) throw Error("源码目录最多可用八层。");
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/.test(part) || part.endsWith(".") ||
        reservedNames.has(lower) || reservedNames.has(lower.split(".")[0]) || credentials.test(part) ||
        /\.(?:egg-info|dist-info)$/.test(lower) || device.test(part))
      throw Error("请使用常规英文源码路径，并移除隐藏项、凭据、依赖和构建目录。");
  }
  if (!directory && parts.at(-1) !== "LICENSE" && !extensions.test(parts.at(-1)))
    throw Error("项目只能包含支持的文本源码文件。");
}

export function readBundleManifest(source) {
  let manifest;
  try { manifest = JSON.parse(source.replace(/^\uFEFF/, "")); } catch { throw Error("lengchuang.json 需要是有效的 JSON 文件。"); }
  if (!recordWithKeys(manifest, ["format", "runtime", "dataAccess", "frontend"]) || !Object.hasOwn(manifest, "format") ||
      !Object.hasOwn(manifest, "runtime") || manifest.format !== BUNDLE_FORMAT ||
      !["static", "node", "python"].includes(manifest.runtime) ||
      (Object.hasOwn(manifest, "dataAccess") && !["visitor", "shared"].includes(manifest.dataAccess)))
    throw Error("请在 lengchuang.json 中指定 lengchuang.web.v1 和 static、node 或 python，dataAccess 可选 visitor 或 shared。");
  if (Object.hasOwn(manifest, "frontend")) {
    const frontend = manifest.frontend;
    if (!recordWithKeys(frontend, ["entry"]) || typeof frontend.entry !== "string" ||
        !/^src\/.+\.(?:[jt]sx?|mjs)$/.test(frontend.entry))
      throw Error("frontend.entry 需要指向 src/ 下的 JS、TS、JSX 或 TSX 文件。");
    validateSourcePath(frontend.entry);
  }
  if (manifest.runtime === "static" && !manifest.frontend)
    throw Error("静态多文件项目需要指定 frontend.entry。单页作品只需 index.html。");
  return manifest;
}

export function normalizeBundle(value) {
  if (!recordWithKeys(value, ["format", "runtime", "files"]) || !["format", "runtime", "files"].every(key => Object.hasOwn(value, key)) || value.format !== BUNDLE_FORMAT ||
      !["static", "node", "python"].includes(value.runtime) || !recordWithKeys(value.files))
    throw Error("全栈源码包的格式无效。");
  const paths = Object.keys(value.files).sort();
  if (paths.length > MAX_SOURCE_FILES) throw Error("全栈源码包最多可包含 64 个文件。");
  const filePaths = new Map();
  const files = {};
  let bytes = 0;
  for (const path of paths) {
    validateSourcePath(path);
    let prefix = "";
    for (const part of path.split("/")) {
      prefix = prefix ? prefix + "/" + part : part;
      const lower = prefix.toLowerCase();
      const existing = filePaths.get(lower);
      if (existing !== undefined && (existing !== prefix || Object.hasOwn(value.files, prefix)))
        throw Error("源码包含仅大小写不同或文件与目录重名的路径。");
      filePaths.set(lower, prefix);
    }
    const source = value.files[path];
    if (typeof source !== "string" || !source.isWellFormed() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(source))
      throw Error("项目源码需要使用 UTF-8 文本。");
    bytes += encoder.encode(source).length;
    if (bytes > MAX_SOURCE_BYTES) throw Error("全栈项目的源码总量超过 512 KiB。");
    files[path] = source;
  }
  const requiredPaths = ["lengchuang.json", "index.html"];
  if (value.runtime !== "static") requiredPaths.push(value.runtime === "node" ? "server.mjs" : "server.py");
  for (const required of requiredPaths) {
    if (!files[required]?.trim()) throw Error("全栈源码缺少有效的 " + required + "。");
  }
  const manifest = readBundleManifest(files["lengchuang.json"]);
  if (manifest.frontend && !files[manifest.frontend.entry]?.trim())
    throw Error("前端源码缺少有效的 " + manifest.frontend.entry + "。");
  if (manifest.runtime !== value.runtime)
    throw Error("源码包与 lengchuang.json 指定的运行环境不一致。");
  return { format: BUNDLE_FORMAT, runtime: value.runtime, files };
}

export function bundleDataAccess(bundle) {
  return readBundleManifest(bundle.files["lengchuang.json"]).dataAccess ?? "visitor";
}
