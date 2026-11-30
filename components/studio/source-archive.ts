import { Gunzip, strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { MAX_SOURCE_BYTES, normalizeBundle, readBundleManifest, type WebBundle } from "../../shared/web-bundle.mjs";
import { nodeLauncher, pythonLauncher } from "./source-launchers.mjs";

const maxBytes = 20 * 1024 * 1024;
const allowed = (path: string) =>
  !path.startsWith("/") &&
  !path.includes("\\") &&
  !path.split("/").some((part) => part.startsWith(".") || part === "node_modules" || part === "prototype" || Object.hasOwn(Object.prototype, part));
const text = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);

function unpackTar(raw: Uint8Array) {
  const pieces: Uint8Array[] = [];
  let sum = 0;
  const unzip = new Gunzip((chunk) => {
    sum += chunk.length;
    if (sum > maxBytes) throw Error("解压后的文件超过 20 MB。");
    pieces.push(chunk);
  });
  for (let off = 0; off < raw.length; off += 8192)
    unzip.push(raw.subarray(off, off + 8192), off + 8192 >= raw.length);
  const tar = new Uint8Array(sum);
  let offset = 0;
  for (const chunk of pieces) {
    tar.set(chunk, offset);
    offset += chunk.length;
  }
  const files: Record<string, Uint8Array> = Object.create(null);
  const field = (offset: number, len: number) => strFromU8(tar.subarray(offset, offset + len)).split("\0")[0];
  for (let pos = 0; pos + 512 <= tar.length && tar[pos]; ) {
    const size = parseInt(field(pos + 124, 12).trim(), 8),
      prefix = field(pos + 345, 155),
      file = field(pos, 100);
    const name = ((prefix ? prefix + "/" : "") + file).replace(/^\.\//, "");
    if (!Number.isSafeInteger(size) || size < 0 || pos + 512 + size > tar.length) throw Error("压缩包损坏。");
    if ((tar[pos + 156] === 48 || tar[pos + 156] === 0) && allowed(name))
      files[name] = tar.subarray(pos + 512, pos + 512 + size);
    pos += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}
export function unpackProject(buffer: ArrayBuffer, fileName: string): {html: string; bundle?: WebBundle} {
  const bytes = new Uint8Array(buffer);
  if (bytes.length > maxBytes) throw Error("文件超过 20 MB。");
  if (/\.html?$/i.test(fileName)) return {html: checked(text(bytes))};
  let total = 0;
  const files =
    bytes[0] === 31 && bytes[1] === 139
      ? unpackTar(bytes)
      : unzipSync(bytes, {
          filter(entry) {
            if (!allowed(entry.name) || entry.name.endsWith("/")) return false;
            total += entry.originalSize;
            if (total > maxBytes) throw Error("解压后的文件超过 20 MB。");
            return true;
          },
        });
  const manifests = Object.keys(files).filter(path => /(^|\/)lengchuang\.json$/.test(path))
    .sort((a, b) => a.split("/").length - b.split("/").length);
  if (manifests.length) {
    const manifestPath = manifests[0], root = manifestPath.slice(0, -"lengchuang.json".length);
    if (manifests.some(path => !path.startsWith(root))) throw Error("压缩包包含多个全栈项目，请选择其中一个单独打包。");
    const manifest = readBundleManifest(text(files[manifestPath]));
    let sourceBytes = 0;
    const sources: Record<string, string> = Object.create(null);
    for (const [path, bytes] of Object.entries(files)) {
      if (!path.startsWith(root)) continue;
      sourceBytes += bytes.length;
      if (sourceBytes > MAX_SOURCE_BYTES) throw Error("全栈源码总量超过 512 KiB。");
      // Preserve a leading UTF-8 BOM as part of the selected file, including on ZIP round-trips.
      sources[path.slice(root.length)] = new TextDecoder("utf-8", {fatal: true, ignoreBOM: true}).decode(bytes);
    }
    const bundle = normalizeBundle({format: manifest.format, runtime: manifest.runtime, files: sources});
    return {html: bundle.files["index.html"], bundle};
  }
  const entries = Object.keys(files)
    .filter((name) => /(^|\/)index\.html?$/i.test(name))
    .sort((a, b) => a.split("/").length - b.split("/").length);
  if (!entries.length) throw Error("没有找到 index.html，请上传包含网页入口的压缩包。");
  const entry = entries[0];
  const doc = new DOMParser().parseFromString(text(files[entry]), "text/html");
  function fileAt(src: string, from = entry) {
    if (/^(?:[a-z]+:|\/\/|#)/i.test(src)) return null;
    const name = decodeURIComponent(new URL(src, "https://files.local/" + from).pathname.slice(1));
    if (!Object.hasOwn(files, name)) throw Error("压缩包缺少网页文件 " + src);
    return { name, bytes: files[name] };
  }
  function dataUrl(path: string, raw: Uint8Array) {
    const types: Record<string, string> = {
      webp: "image/webp",
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      svg: "image/svg+xml",
      gif: "image/gif",
      woff2: "font/woff2",
      ico: "image/x-icon",
    };
    const mime = types[path.split(".").pop()?.toLowerCase() || ""];
    if (!mime) throw Error("这个文件类型暂时不能内嵌进单页。");
    let bin = "";
    for (let i = 0; i < raw.length; i += 8192) bin += String.fromCharCode(...raw.subarray(i, i + 8192));
    return "data:" + mime + ";base64," + btoa(bin);
  }
  for (const tag of doc.querySelectorAll("script[src],link[rel=stylesheet][href],img[src]")) {
    const url = tag.getAttribute("src") || tag.getAttribute("href") || "";
    const asset = fileAt(url);
    if (!asset) {
      if (!url.startsWith("data:")) throw Error("此网页依赖外部资源，请先导出为自包含的静态网页。");
      continue;
    }
    if (tag.tagName === "SCRIPT") {
      tag.removeAttribute("src");
      tag.textContent = text(asset.bytes).replace(/<\/script/gi, "<\\/script");
    }
    if (tag.tagName === "IMG") tag.setAttribute("src", dataUrl(asset.name, asset.bytes));
    if (tag.tagName === "LINK") {
      const style = doc.createElement("style");
      style.textContent = text(asset.bytes).replace(
        /url\(\s*['"]?([^'")\s]+)['"]?\s*\)/g,
        (full, path: string) => {
          const inner = fileAt(path, asset.name);
          return inner ? "url(" + dataUrl(inner.name, inner.bytes) + ")" : full;
        },
      );
      tag.replaceWith(style);
    }
  }
  return {html: checked("<!doctype html>\n" + doc.documentElement.outerHTML)};
}
export function unpackPage(buffer: ArrayBuffer, fileName: string) { return unpackProject(buffer, fileName).html; }
function checked(html: string) {
  if (!html.trim() || new Blob([html]).size > 512 * 1024) throw Error("合并后的网页需在 512 KB 以内。");
  return html;
}
export function createSourceArchive(html: string, bundle?: WebBundle | null) {
  if (!bundle) return zipSync({"index.html": strToU8(html)});
  const source = normalizeBundle(bundle), files: Record<string, Uint8Array> = Object.create(null);
  for (const [name, content] of Object.entries(source.files)) files["app/" + name] = strToU8(content);
  const frontend = readBundleManifest(source.files["lengchuang.json"]).frontend;
  if (frontend) files["index.html"] = strToU8(checked(html));
  if (source.runtime === "static") {
    files["README.md"] = strToU8([
      "# 运行作品", "", "解压整个 ZIP，双击最外层的 index.html 即可离线使用。",
      "", "app/ 保留所选版本的全部源码，前端入口为 app/" + frontend!.entry + "。JSX 组件通过 `import logo from \"./logo.svg\"` 引入本地图像，再写 `<img src={logo}/>`。将整个 ZIP 重新导入工作台后可以继续修改并生成新版。", "",
    ].join("\n"));
    return zipSync(files);
  }
  const node = source.runtime === "node";
  files[node ? "start.mjs" : "start.py"] = strToU8(node ? nodeLauncher : pythonLauncher);
  files["README.md"] = strToU8([
    "# 在自己电脑上运行作品", "", "1. 解压整个 ZIP，进入包含本说明的目录。",
    "2. 安装 " + (node ? "Node.js 22 或更新版本，在终端运行 `node start.mjs`。" : "Python 3.9 或更新版本，在终端运行 `python3 start.py`（Windows 可用 `py -3 start.py`）。"),
    "3. 在浏览器打开终端打印的地址，默认是 http://127.0.0.1:8000。按 Ctrl+C 停止。", "",
    "`app/` 内是所选版本的完整源码。重新导入工作台时可选择这个 ZIP。" +
      (frontend ? "组件入口为 `app/" + frontend.entry + "`，启动器使用最外层已编译的 `index.html`。组件图像通过本地模块 import 引入。" :
        "前端入口是 `app/index.html`，样式和脚本内嵌在页面中。") + "后端入口是 `app/" + (node ? "server.mjs" : "server.py") + "`。",
    "", "启动器仅监听本机。请求 `/api/...` 会调用后端，成功写入的业务数据保存在同级 `data/` 目录。重启时会继续读取这里的记录。保留此目录即可保留本地数据。",
    "", "`app/lengchuang.json` 的 `dataAccess` 默认为 `visitor`，每个浏览器访客有独立数据。设为 `shared` 时，所有访客读写同一份数据。", "",
  ].join("\n"));
  return zipSync(files);
}

export function downloadSource(html: string, name: string, bundle?: WebBundle | null) {
  const zip = createSourceArchive(html, bundle);
  const url = URL.createObjectURL(new Blob([new Uint8Array(zip).buffer], { type: "application/zip" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = (name.slice(0, 60).replace(/[^\p{L}\p{N}._-]+/gu, "-") || "网页") + ".zip";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
