import { Gunzip, strFromU8, strToU8, unzipSync, zipSync } from "fflate";

const maxBytes = 20 * 1024 * 1024;
const allowed = (path: string) =>
  !path.startsWith("/") &&
  !path.includes("\\") &&
  !path.split("/").some((part) => part.startsWith(".") || part === "node_modules");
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
export function unpackPage(buffer: ArrayBuffer, fileName: string) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length > maxBytes) throw Error("文件超过 20 MB。");
  if (/\.html?$/i.test(fileName)) return checked(text(bytes));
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
  return checked("<!doctype html>\n" + doc.documentElement.outerHTML);
}
function checked(html: string) {
  if (!html.trim() || new Blob([html]).size > 512 * 1024) throw Error("合并后的网页需在 512 KB 以内。");
  return html;
}
export function downloadSource(html: string, name: string) {
  const zip = zipSync({ "index.html": strToU8(html) });
  const url = URL.createObjectURL(new Blob([new Uint8Array(zip).buffer], { type: "application/zip" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = (name.slice(0, 60).replace(/[^\p{L}\p{N}._-]+/gu, "-") || "网页") + ".zip";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
