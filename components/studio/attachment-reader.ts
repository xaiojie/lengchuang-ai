import { gunzipSync, inflateSync, unzlibSync, unzipSync } from "fflate";
import { withBasePath } from "@/lib/base-path";
import {
  ALLOWED_IMAGE_MIME_TO_EXT,
  formatAttachmentSize,
  MAX_CLIENT_FILE_BYTES,
  MAX_IMAGE_BYTES,
  MAX_RAW_BINARY_BYTES,
  type UploadedAttachmentInput,
} from "@/lib/agent/attachments";

const MAX_IMAGE_DIMENSION = 1800;
const COMPRESS_THRESHOLD_BYTES = 1.2 * 1024 * 1024;
/** Target UTF-8 byte ceiling for extracted text so it stays well below backend 512KB limit. */
const EXTRACTED_TEXT_MAX_CHARS = 120_000;

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error(`读取文件失败：${file.name}`));
    reader.readAsDataURL(file);
  });
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function compressRasterImage(
  file: File,
  originalDataUrl: string,
  forceTranscode = false,
): Promise<{ dataUrl: string; mimeType: string; size: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const { naturalWidth: w, naturalHeight: h } = img;
      if (!w || !h) {
        resolve(null);
        return;
      }
      const needsResize = w > MAX_IMAGE_DIMENSION || h > MAX_IMAGE_DIMENSION;
      const needsCompress = file.size > COMPRESS_THRESHOLD_BYTES;
      if (!needsResize && !needsCompress && !forceTranscode) {
        resolve({ dataUrl: originalDataUrl, mimeType: file.type || "image/png", size: file.size });
        return;
      }
      const scale = needsResize ? Math.min(MAX_IMAGE_DIMENSION / w, MAX_IMAGE_DIMENSION / h) : 1;
      const targetW = Math.max(1, Math.round(w * scale));
      const targetH = Math.max(1, Math.round(h * scale));
      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(forceTranscode ? null : { dataUrl: originalDataUrl, mimeType: file.type || "image/png", size: file.size });
        return;
      }
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const outMime = file.type === "image/png" ? "image/webp" : "image/jpeg";
      const compressed = canvas.toDataURL(outMime, 0.86);
      const commaIdx = compressed.indexOf(",");
      const approxBytes = commaIdx >= 0 ? Math.floor(((compressed.length - commaIdx - 1) * 3) / 4) : file.size;
      if (forceTranscode || approxBytes < file.size) {
        resolve({ dataUrl: compressed, mimeType: outMime, size: approxBytes });
      } else {
        resolve({ dataUrl: originalDataUrl, mimeType: file.type || "image/png", size: file.size });
      }
    };
    img.onerror = () => resolve(null);
    img.src = originalDataUrl;
  });
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : "";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : "";
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function clampExtractedText(header: string, body: string, totalSize: number): string {
  const cleaned = body
    .replace(/\u0000/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
  if (!cleaned) {
    return `${header}\n（文件中未检测到可直接提取的纯文本段落，原始文件元信息已附带。）`;
  }
  if (cleaned.length <= EXTRACTED_TEXT_MAX_CHARS) {
    return `${header}\n\n${cleaned}`;
  }
  return `${header}\n[提示：原文件大小 ${formatAttachmentSize(totalSize)}，文本较长，已智能截取前 ${EXTRACTED_TEXT_MAX_CHARS.toLocaleString()} 字符]\n\n${cleaned.slice(0, EXTRACTED_TEXT_MAX_CHARS)}`;
}

function extractWordXmlText(xml: string): string {
  const withStructure = xml
    .replace(/<w:tab\b[^>]*\/>/gi, "\t")
    .replace(/<w:(?:br|cr)\b[^>]*\/>/gi, "\n")
    .replace(/<\/w:tc>/gi, "\t")
    .replace(/<\/w:(?:tr|p)>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  return decodeXmlEntities(withStructure)
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractDocxFromZip(entries: Record<string, Uint8Array>): string {
  const decoder = new TextDecoder("utf-8");
  const parts: string[] = [];
  const headerKeys = Object.keys(entries)
    .filter((k) => /^word\/header\d*\.xml$/i.test(k))
    .sort();
  for (const k of headerKeys) {
    const t = extractWordXmlText(decoder.decode(entries[k]));
    if (t) parts.push(`[页眉]\n${t}`);
  }
  if (entries["word/document.xml"]) {
    const body = extractWordXmlText(decoder.decode(entries["word/document.xml"]));
    if (body) parts.push(body);
  }
  const footerKeys = Object.keys(entries)
    .filter((k) => /^word\/footer\d*\.xml$/i.test(k))
    .sort();
  for (const k of footerKeys) {
    const t = extractWordXmlText(decoder.decode(entries[k]));
    if (t) parts.push(`[页脚]\n${t}`);
  }
  return parts.join("\n\n").trim();
}

function extractXlsxFromZip(entries: Record<string, Uint8Array>): string {
  const decoder = new TextDecoder("utf-8");
  const sharedStrings: string[] = [];
  if (entries["xl/sharedStrings.xml"]) {
    const ssXml = decoder.decode(entries["xl/sharedStrings.xml"]);
    const siMatches = ssXml.match(/<si[\s>][\s\S]*?<\/si>/gi) ?? [];
    for (const si of siMatches) {
      const texts = Array.from(si.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi)).map((m) => decodeXmlEntities(m[1]));
      sharedStrings.push(texts.join(""));
    }
  }

  const sheetNames: string[] = [];
  if (entries["xl/workbook.xml"]) {
    const wbXml = decoder.decode(entries["xl/workbook.xml"]);
    for (const m of wbXml.matchAll(/<sheet\b[^>]*\bname="([^"]+)"/gi)) {
      sheetNames.push(decodeXmlEntities(m[1]));
    }
  }

  const sheetKeys = Object.keys(entries)
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = Number(a.match(/sheet(\d+)/i)?.[1] || 0);
      const nb = Number(b.match(/sheet(\d+)/i)?.[1] || 0);
      return na - nb;
    });

  const sections: string[] = [];
  sheetKeys.forEach((key, idx) => {
    const xml = decoder.decode(entries[key]);
    const rows: string[] = [];
    const rowMatches = xml.match(/<row\b[\s\S]*?<\/row>/gi) ?? [];
    for (const rowXml of rowMatches.slice(0, 600)) {
      const cells: string[] = [];
      const cellMatches = rowXml.match(/<c\b[\s\S]*?(?:\/>|<\/c>)/gi) ?? [];
      for (const cellXml of cellMatches) {
        const typeMatch = /\bt="([^"]+)"/i.exec(cellXml);
        const cellType = typeMatch ? typeMatch[1] : "";
        if (cellType === "inlineStr") {
          const inlineTexts = Array.from(cellXml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi)).map((m) =>
            decodeXmlEntities(m[1]),
          );
          cells.push(inlineTexts.join("").replace(/\s+/g, " ").trim());
        } else {
          const vMatch = /<v>([\s\S]*?)<\/v>/i.exec(cellXml);
          const rawVal = vMatch ? decodeXmlEntities(vMatch[1].trim()) : "";
          if (cellType === "s") {
            const sIdx = Number(rawVal);
            cells.push((Number.isFinite(sIdx) ? sharedStrings[sIdx] || rawVal : rawVal).replace(/\s+/g, " ").trim());
          } else {
            cells.push(rawVal);
          }
        }
      }
      if (cells.some(Boolean)) {
        rows.push(cells.join("\t"));
      }
    }
    if (rows.length > 0) {
      const title = sheetNames[idx] || `Sheet${idx + 1}`;
      sections.push(`### 工作表：${title}\n${rows.join("\n")}`);
    }
  });
  return sections.join("\n\n").trim();
}

function extractPptxFromZip(entries: Record<string, Uint8Array>): string {
  const decoder = new TextDecoder("utf-8");
  const slideKeys = Object.keys(entries)
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)/i)?.[1] || 0);
      const nb = Number(b.match(/slide(\d+)/i)?.[1] || 0);
      return na - nb;
    });

  const slides: string[] = [];
  slideKeys.forEach((key, idx) => {
    const xml = decoder.decode(entries[key]);
    const paragraphs = (xml.match(/<a:p\b[\s\S]*?<\/a:p>/gi) ?? [])
      .map((p) =>
        Array.from(p.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/gi))
          .map((m) => decodeXmlEntities(m[1]))
          .join(""),
      )
      .map((s) => s.trim())
      .filter(Boolean);
    if (paragraphs.length > 0) {
      slides.push(`### 第 ${idx + 1} 页幻灯片\n${paragraphs.join("\n")}`);
    }
  });
  return slides.join("\n\n").trim();
}

function extractOdfOrEpubFromZip(entries: Record<string, Uint8Array>): string {
  const decoder = new TextDecoder("utf-8");
  if (entries["content.xml"]) {
    const xml = decoder
      .decode(entries["content.xml"])
      .replace(/<\/table:table-cell>/gi, "\t")
      .replace(/<\/(?:text:p|text:h|table:table-row)>/gi, "\n")
      .replace(/<[^>]+>/g, "");
    return decodeXmlEntities(xml).replace(/\n{3,}/g, "\n\n").trim();
  }
  const htmlKeys = Object.keys(entries)
    .filter((k) => /\.(?:xhtml|html|htm)$/i.test(k))
    .sort();
  const chunks: string[] = [];
  for (const k of htmlKeys.slice(0, 40)) {
    const raw = decoder
      .decode(entries[k])
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<\/(?:p|div|h[1-6]|li|tr|br)>/gi, "\n")
      .replace(/<[^>]+>/g, "");
    const t = decodeXmlEntities(raw).replace(/\n{3,}/g, "\n\n").trim();
    if (t) chunks.push(t);
  }
  return chunks.join("\n\n").trim();
}

function extractGenericZipSummary(entries: Record<string, Uint8Array>): string {
  const keys = Object.keys(entries).sort();
  const listing = keys
    .slice(0, 200)
    .map((k) => `- ${k} (${formatAttachmentSize(entries[k].byteLength)})`)
    .join("\n");
  const decoder = new TextDecoder("utf-8", { fatal: false });
  const snippets: string[] = [];
  let budget = 60_000;
  for (const k of keys) {
    if (budget <= 0) break;
    const buf = entries[k];
    if (!buf || buf.byteLength === 0 || buf.byteLength > 250_000) continue;
    if (/\.(?:png|jpe?g|webp|gif|ico|pdf|mp3|mp4|woff2?|ttf|otf|exe|dll|so|dylib|zip|gz)$/i.test(k)) continue;
    let nulCount = 0;
    const checkLen = Math.min(buf.byteLength, 2048);
    for (let i = 0; i < checkLen; i++) {
      if (buf[i] === 0) nulCount++;
    }
    if (nulCount > 0) continue;
    const text = decoder.decode(buf).trim();
    if (!text) continue;
    const slice = text.slice(0, Math.min(8000, budget));
    snippets.push(`--- ${k} ---\n${slice}`);
    budget -= slice.length;
  }
  return `压缩包目录清单（共 ${keys.length} 项）：\n${listing}${snippets.length ? `\n\n压缩包内可读文件内容：\n${snippets.join("\n\n")}` : ""}`;
}

/**
 * Extracts readable Chinese & English paragraphs from legacy Word 97-2003 `.doc` / `.xls` / `.ppt` OLE2 Compound Binary files.
 */
function extractLegacyOfficeBinaryText(bytes: Uint8Array): string {
  const OLE_NOISE = new Set([
    "Root Entry",
    "WordDocument",
    "1Table",
    "0Table",
    "Data",
    "ObjectPool",
    "SummaryInformation",
    "DocumentSummaryInformation",
    "CompObj",
    "Workbook",
    "Book",
    "PowerPoint Document",
    "Current User",
    "Normal.dot",
    "Normal.dotm",
    "Microsoft Word",
    "MSWordDoc",
    "Word.Document.8",
  ]);

  const isReadableCodeUnit = (code: number): boolean => {
    if (code === 0x09 || code === 0x0a || code === 0x0d) return true;
    if (code >= 0x20 && code <= 0x7e) return true;
    if (code >= 0x4e00 && code <= 0x9fff) return true; // CJK Unified Ideographs
    if (code >= 0x3400 && code <= 0x4dbf) return true; // CJK Ext A
    if (code >= 0x3000 && code <= 0x303f) return true; // CJK Punctuation
    if (code >= 0xff01 && code <= 0xff5e) return true; // Fullwidth ASCII
    if (code >= 0x2010 && code <= 0x203a) return true; // Smart quotes / dashes
    return false;
  };

  const scanUtf16Offset = (offset: 0 | 1): string[] => {
    const blocks: string[] = [];
    let current: number[] = [];
    let cjkCount = 0;
    const flush = () => {
      if (current.length >= 5) {
        const str = String.fromCharCode(...current)
          .replace(/\r\n/g, "\n")
          .replace(/\r/g, "\n")
          .trim();
        const hasNaturalText = cjkCount >= 2 || /[A-Za-z]{3,}/.test(str);
        if (str.length >= 4 && hasNaturalText && !OLE_NOISE.has(str)) {
          blocks.push(str);
        }
      }
      current = [];
      cjkCount = 0;
    };

    for (let i = offset; i + 1 < bytes.length; i += 2) {
      const code = bytes[i] | (bytes[i + 1] << 8);
      if (isReadableCodeUnit(code)) {
        current.push(code);
        if (code >= 0x4e00 && code <= 0x9fff) cjkCount++;
      } else {
        flush();
      }
    }
    flush();
    return blocks;
  };

  const evenBlocks = scanUtf16Offset(0);
  const oddBlocks = scanUtf16Offset(1);
  const utf16Text = (evenBlocks.join("\n").length >= oddBlocks.join("\n").length ? evenBlocks : oddBlocks).join("\n");

  // Also scan ASCII/GB18030 runs for pure single-byte or GBK segments
  const asciiRuns: string[] = [];
  let start = -1;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    const ok = (b >= 0x20 && b <= 0x7e) || b === 0x09 || b === 0x0a || b === 0x0d || b >= 0x81;
    if (ok) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      if (i - start >= 12) {
        try {
          const dec = new TextDecoder("gb18030", { fatal: false }).decode(bytes.subarray(start, i)).trim();
          if (
            dec.length >= 8 &&
            !OLE_NOISE.has(dec) &&
            !/[\ufffd]{2,}/.test(dec) &&
            (/[\u4e00-\u9fff]{3,}/.test(dec) || /[A-Za-z0-9 ,.;:_-]{14,}/.test(dec))
          ) {
            asciiRuns.push(dec);
          }
        } catch {
          // ignore
        }
      }
      start = -1;
    }
  }

  const combined: string[] = [];
  if (utf16Text.trim().length >= 8) combined.push(utf16Text.trim());
  if (asciiRuns.length > 0 && utf16Text.length < 400) {
    combined.push(asciiRuns.slice(0, 120).join("\n"));
  }
  return combined.join("\n\n").trim();
}

function extractRtfText(bytes: Uint8Array): string {
  const raw = new TextDecoder("latin1").decode(bytes);
  // Strip non-body RTF destinations
  const stripped = raw
    .replace(/\{\\(?:fonttbl|colortbl|stylesheet|info|pict|\*\\[^a-zA-Z]*[a-zA-Z]+)[\s\S]*?\}/gi, "")
    .replace(/\\(?:par|line|row)\b\s?/gi, "\n")
    .replace(/\\(?:tab|cell)\b\s?/gi, "\t");

  let gbDecoder: TextDecoder | null = null;
  try {
    gbDecoder = new TextDecoder("gb18030");
  } catch {
    gbDecoder = new TextDecoder("utf-8");
  }

  let out = "";
  let i = 0;
  while (i < stripped.length) {
    if (stripped[i] === "\\" && stripped[i + 1] === "'") {
      const byteArr: number[] = [];
      while (stripped[i] === "\\" && stripped[i + 1] === "'" && /^[0-9a-fA-F]{2}$/.test(stripped.slice(i + 2, i + 4))) {
        byteArr.push(parseInt(stripped.slice(i + 2, i + 4), 16));
        i += 4;
      }
      if (byteArr.length && gbDecoder) {
        out += gbDecoder.decode(new Uint8Array(byteArr));
      }
      continue;
    }
    if (stripped[i] === "\\" && stripped[i + 1] === "u") {
      const m = /^\\u(-?\d+)\??/.exec(stripped.slice(i));
      if (m) {
        let code = parseInt(m[1], 10);
        if (code < 0) code += 65536;
        out += String.fromCodePoint(code);
        i += m[0].length;
        continue;
      }
    }
    if (stripped[i] === "\\") {
      const ctrl = /^\\[a-zA-Z]+-?\d*\s?/.exec(stripped.slice(i));
      if (ctrl) {
        i += ctrl[0].length;
        continue;
      }
      if (stripped[i + 1]) {
        out += stripped[i + 1];
        i += 2;
        continue;
      }
    }
    if (stripped[i] === "{" || stripped[i] === "}") {
      i++;
      continue;
    }
    out += stripped[i];
    i++;
  }
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

function decodePdfLiteralString(lit: string): string {
  let out = "";
  for (let i = 0; i < lit.length; i++) {
    const ch = lit[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const next = lit[++i];
    if (next === undefined) break;
    if (next === "n") out += "\n";
    else if (next === "r") out += "\r";
    else if (next === "t") out += "\t";
    else if (next >= "0" && next <= "7") {
      let oct = next;
      if (lit[i + 1] >= "0" && lit[i + 1] <= "7") oct += lit[++i];
      if (lit[i + 1] >= "0" && lit[i + 1] <= "7") oct += lit[++i];
      out += String.fromCharCode(parseInt(oct, 8));
    } else {
      out += next;
    }
  }
  if (out.length >= 2 && out.charCodeAt(0) === 0xfe && out.charCodeAt(1) === 0xff) {
    let utf16 = "";
    for (let j = 2; j + 1 < out.length; j += 2) {
      utf16 += String.fromCharCode((out.charCodeAt(j) << 8) | out.charCodeAt(j + 1));
    }
    return utf16;
  }
  return out;
}

function decodePdfHexToken(hexRaw: string): string {
  const clean = hexRaw.replace(/\s+/g, "");
  if (clean.length < 2) return "";
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  const buf = new Uint8Array(padded.length / 2);
  for (let i = 0; i < buf.length; i++) {
    buf[i] = parseInt(padded.slice(i * 2, i * 2 + 2), 16);
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    let s = "";
    for (let i = 2; i + 1 < buf.length; i += 2) {
      s += String.fromCharCode((buf[i] << 8) | buf[i + 1]);
    }
    return s;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(buf);
}

function extractPdfTextFromContentStream(content: string): string {
  const chunks: string[] = [];
  const btBlocks = content.match(/BT[\s\S]*?ET/g) ?? [content];
  for (const block of btBlocks) {
    const lineTokens: string[] = [];
    const tokenRe = /\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f\s]{4,}>|\bT[dD*]\b/g;
    let m: RegExpExecArray | null;
    while ((m = tokenRe.exec(block)) !== null) {
      const tok = m[0];
      if (tok === "Td" || tok === "TD" || tok === "T*") {
        lineTokens.push("\n");
      } else if (tok.startsWith("(")) {
        lineTokens.push(decodePdfLiteralString(tok.slice(1, -1)));
      } else if (tok.startsWith("<")) {
        lineTokens.push(decodePdfHexToken(tok.slice(1, -1)));
      }
    }
    const joined = lineTokens
      .join("")
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
      .trim();
    if (joined) chunks.push(joined);
  }
  return chunks.join("\n").trim();
}

function extractPdfText(bytes: Uint8Array): { text: string; pageEstimate: number } {
  const latin = new TextDecoder("latin1").decode(bytes);
  const pageMatches = latin.match(/\/Type\s*\/Page\b/g);
  const pageEstimate = pageMatches ? pageMatches.length : 1;
  const pieces: string[] = [];

  let cursor = 0;
  let streamCount = 0;
  while (cursor < latin.length && streamCount < 250) {
    const sIdx = latin.indexOf("stream", cursor);
    if (sIdx < 0) break;
    const eIdx = latin.indexOf("endstream", sIdx + 6);
    if (eIdx < 0) break;
    cursor = eIdx + 9;

    // Make sure "stream" wasn't part of "endstream"
    if (sIdx >= 3 && latin.slice(sIdx - 3, sIdx) === "end") continue;
    streamCount++;

    let dataStart = sIdx + 6;
    if (bytes[dataStart] === 0x0d && bytes[dataStart + 1] === 0x0a) dataStart += 2;
    else if (bytes[dataStart] === 0x0a || bytes[dataStart] === 0x0d) dataStart += 1;
    let dataEnd = eIdx;
    if (bytes[dataEnd - 2] === 0x0d && bytes[dataEnd - 1] === 0x0a) dataEnd -= 2;
    else if (bytes[dataEnd - 1] === 0x0a || bytes[dataEnd - 1] === 0x0d) dataEnd -= 1;
    if (dataEnd <= dataStart || dataEnd - dataStart > 4 * 1024 * 1024) continue;

    const dictHeader = latin.slice(Math.max(0, sIdx - 320), sIdx);
    if (/\/Subtype\s*\/Image\b/i.test(dictHeader)) continue;

    const slice = bytes.subarray(dataStart, dataEnd);
    let decodedStream = "";
    if (/\/FlateDecode\b/i.test(dictHeader)) {
      try {
        decodedStream = new TextDecoder("latin1").decode(unzlibSync(slice));
      } catch {
        try {
          decodedStream = new TextDecoder("latin1").decode(inflateSync(slice));
        } catch {
          decodedStream = "";
        }
      }
    } else if (!/\/Filter\b/i.test(dictHeader)) {
      decodedStream = new TextDecoder("latin1").decode(slice);
    }

    if (decodedStream && decodedStream.includes("BT")) {
      const extracted = extractPdfTextFromContentStream(decodedStream);
      if (extracted.replace(/\s+/g, "").length >= 2) {
        pieces.push(extracted);
      }
    }
  }

  return { text: pieces.join("\n\n").trim(), pageEstimate };
}

function tryDecodePlainText(bytes: Uint8Array): string | null {
  if (bytes.byteLength === 0) return "(空文件)";
  const sampleLen = Math.min(bytes.byteLength, 8192);
  let nulCount = 0;
  let ctrlCount = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = bytes[i];
    if (b === 0) nulCount++;
    else if (b < 0x09 || (b > 0x0d && b < 0x20 && b !== 0x1b)) ctrlCount++;
  }

  // UTF-16 BOM support
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes);
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes);
  }

  if (nulCount > 0 || ctrlCount / sampleLen > 0.05) {
    return null;
  }

  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("gb18030", { fatal: true }).decode(bytes);
    } catch {
      return null;
    }
  }
}

function detectMagicLabel(bytes: Uint8Array, ext: string): string {
  if (bytes.length >= 4) {
    if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return "PDF 文档";
    if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return "ZIP / Office Open XML 容器";
    if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return "Microsoft Office 97-2003 复合文档 (OLE2)";
    if (bytes[0] === 0x52 && bytes[1] === 0x61 && bytes[2] === 0x72 && bytes[3] === 0x21) return "RAR 压缩归档";
    if (bytes[0] === 0x37 && bytes[1] === 0x7a && bytes[2] === 0xbc && bytes[3] === 0xaf) return "7-Zip 压缩归档";
    if (bytes[0] === 0x53 && bytes[1] === 0x51 && bytes[2] === 0x4c && bytes[3] === 0x69) return "SQLite 数据库";
  }
  return ext ? `.${ext.toUpperCase()} 文件` : "二进制数据文件";
}

export async function readBrowserAttachmentFile(
  file: File,
  options?: { includeRawBinary?: boolean },
): Promise<UploadedAttachmentInput> {
  const includeRawBinary = options?.includeRawBinary !== false;
  const rawName = file.name?.trim() || `pasted-${Date.now()}.bin`;
  const mime = (file.type || "").toLowerCase();
  const extMatch = /\.([a-zA-Z0-9]{1,12})$/.exec(rawName);
  const ext = extMatch ? extMatch[1].toLowerCase() : "";

  if (file.size > MAX_CLIENT_FILE_BYTES) {
    throw new Error(`文件 ${rawName} 超过 25MB 单文件上限（当前 ${formatAttachmentSize(file.size)}），请压缩或拆分后上传。`);
  }

  // 1. Images (standard + transcodable raster images like BMP / AVIF / ICO / TIFF)
  const looksLikeImage =
    mime.startsWith("image/") || ["png", "jpg", "jpeg", "webp", "gif", "svg", "bmp", "avif", "ico"].includes(ext);

  if (looksLikeImage) {
    const resolvedMime =
      mime && Object.hasOwn(ALLOWED_IMAGE_MIME_TO_EXT, mime)
        ? mime
        : ext === "jpg" || ext === "jpeg"
          ? "image/jpeg"
          : ext === "webp"
            ? "image/webp"
            : ext === "gif"
              ? "image/gif"
              : ext === "svg"
                ? "image/svg+xml"
                : ext === "bmp"
                  ? "image/bmp"
                  : ext === "avif"
                    ? "image/avif"
                    : ext === "ico"
                      ? "image/x-icon"
                      : "image/png";

    const rawDataUrl = await readAsDataUrl(file);
    if (resolvedMime === "image/gif" || resolvedMime === "image/svg+xml") {
      if (file.size <= MAX_IMAGE_BYTES) {
        return {
          name: rawName,
          mimeType: resolvedMime,
          size: file.size,
          kind: "image",
          data: rawDataUrl,
        };
      }
      throw new Error(`图片 ${rawName} 超过 4MB 上限，请压缩后再上传。`);
    }

    const forceTranscode = !["image/png", "image/jpeg", "image/jpg", "image/webp"].includes(resolvedMime);
    const processed = await compressRasterImage(file, rawDataUrl, forceTranscode);
    if (processed) {
      if (processed.size > MAX_IMAGE_BYTES) {
        throw new Error(`图片 ${rawName} 压缩后仍超过 4MB 上限，请缩小尺寸后再试。`);
      }
      return {
        name: rawName,
        mimeType: processed.mimeType,
        size: processed.size,
        kind: "image",
        data: processed.dataUrl,
      };
    }
    // Exotic undecodable image format (e.g. PSD/HEIC/RAW) falls through cleanly to universal binary handler below!
  }

  // Read raw bytes once for universal format parsing
  const bytes = new Uint8Array(await file.arrayBuffer());
  const rawBase64 =
    includeRawBinary && bytes.byteLength > 0 && bytes.byteLength <= MAX_RAW_BINARY_BYTES
      ? uint8ToBase64(bytes)
      : undefined;
  const metaHeader = `[附件解析：${rawName} | 类型：${mime || detectMagicLabel(bytes, ext)} | 大小：${formatAttachmentSize(file.size)}]`;

  // 2. RTF rich text documents
  if (ext === "rtf" || mime === "application/rtf" || mime === "text/rtf" || (bytes[0] === 0x7b && bytes[1] === 0x5c && bytes[2] === 0x72 && bytes[3] === 0x74)) {
    const rtfText = extractRtfText(bytes);
    return {
      name: rawName,
      mimeType: mime || "application/rtf",
      size: file.size,
      kind: "text",
      data: clampExtractedText(`${metaHeader}（RTF 富文本文档）`, rtfText, file.size),
      ...(rawBase64 ? { rawBase64 } : {}),
    };
  }

  // 3. GZIP single-file decompression (.gz)
  if (ext === "gz" && bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    try {
      const gunzipped = gunzipSync(bytes);
      const plain = tryDecodePlainText(gunzipped);
      if (plain !== null) {
        return {
          name: rawName,
          mimeType: mime || "application/gzip",
          size: file.size,
          kind: "text",
          data: clampExtractedText(`${metaHeader}（GZIP 解压文本）`, plain, file.size),
          ...(rawBase64 ? { rawBase64 } : {}),
        };
      }
    } catch {
      // fall through
    }
  }

  // 4. ZIP-based Office & Archive formats (.docx, .xlsx, .xlsm, .pptx, .odt, .ods, .odp, .epub, .zip, .jar, .whl, etc.)
  const isZipMagic = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  if (isZipMagic || ["docx", "xlsx", "xlsm", "pptx", "odt", "ods", "odp", "epub", "zip"].includes(ext)) {
    try {
      const entries = unzipSync(bytes);
      let extracted = "";
      let kindLabel = "压缩归档";
      if (entries["word/document.xml"] || ext === "docx") {
        kindLabel = "Word 文档 (.docx)";
        extracted = extractDocxFromZip(entries);
      } else if (
        entries["xl/workbook.xml"] ||
        Object.keys(entries).some((k) => k.startsWith("xl/worksheets/")) ||
        ext === "xlsx" ||
        ext === "xlsm"
      ) {
        kindLabel = "Excel 表格 (.xlsx)";
        extracted = extractXlsxFromZip(entries);
      } else if (Object.keys(entries).some((k) => k.startsWith("ppt/slides/")) || ext === "pptx") {
        kindLabel = "PowerPoint 演示文稿 (.pptx)";
        extracted = extractPptxFromZip(entries);
      } else if (entries["content.xml"] || ["odt", "ods", "odp", "epub"].includes(ext)) {
        kindLabel = `开放文档 (${ext.toUpperCase() || "ODF/EPUB"})`;
        extracted = extractOdfOrEpubFromZip(entries);
      } else {
        extracted = extractGenericZipSummary(entries);
      }
      return {
        name: rawName,
        mimeType: mime || "application/octet-stream",
        size: file.size,
        kind: "text",
        data: clampExtractedText(`${metaHeader}（${kindLabel}）`, extracted, file.size),
        ...(rawBase64 ? { rawBase64 } : {}),
      };
    } catch {
      // Corrupted or encrypted zip falls through to binary fallback
    }
  }

  // 5. Legacy Microsoft Office 97-2003 OLE2 binary (.doc, .xls, .ppt, .wps)
  const isOleMagic =
    bytes.length >= 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
  if (isOleMagic || ["doc", "xls", "ppt", "wps", "et", "dps"].includes(ext)) {
    // Some ".doc" or ".xls" files exported by web systems are actually HTML/XML/plain text! Check plain text first:
    const maybePlain = !isOleMagic ? tryDecodePlainText(bytes) : null;
    if (maybePlain !== null) {
      const cleanedDocText =
        /<(?:html|body|table|w:worddocument)\b/i.test(maybePlain)
          ? decodeXmlEntities(
              maybePlain
                .replace(/<style[\s\S]*?<\/style>/gi, "")
                .replace(/<script[\s\S]*?<\/script>/gi, "")
                .replace(/<\/(?:td|th)>/gi, "\t")
                .replace(/<\/(?:p|div|tr|h[1-6]|li|br)>/gi, "\n")
                .replace(/<[^>]+>/g, ""),
            )
          : maybePlain;
      return {
        name: rawName,
        mimeType: mime || "application/msword",
        size: file.size,
        kind: "text",
        data: clampExtractedText(`${metaHeader}（Office 文档）`, cleanedDocText, file.size),
        ...(rawBase64 ? { rawBase64 } : {}),
      };
    }

    const legacyText = extractLegacyOfficeBinaryText(bytes);
    return {
      name: rawName,
      mimeType: mime || "application/msword",
      size: file.size,
      kind: "text",
      data: clampExtractedText(`${metaHeader}（Office 97-2003 文档 .${ext || "doc"}）`, legacyText, file.size),
      ...(rawBase64 ? { rawBase64 } : {}),
    };
  }

  // 6. PDF documents (.pdf) — prefer server-side Poppler (pdftotext + poppler-data CJK CMaps) for 100% accurate Chinese/patent PDFs
  const isPdfMagic = bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
  if (isPdfMagic || ext === "pdf" || mime === "application/pdf") {
    let serverParsed: { text: string; pages: number; scanned: boolean } | null = null;
    try {
      const fd = new FormData();
      fd.append("file", file);
      const resp = await fetch(withBasePath("/api/attachments/parse-pdf"), {
        method: "POST",
        credentials: "same-origin",
        body: fd,
      });
      if (resp.ok) {
        const json = (await resp.json()) as { ok?: boolean; text?: string; pages?: number; scanned?: boolean };
        if (json.ok && typeof json.text === "string") {
          serverParsed = {
            text: json.text,
            pages: Number(json.pages) || 1,
            scanned: Boolean(json.scanned),
          };
        }
      }
    } catch {
      // Fall back cleanly to local browser parser
    }

    if (serverParsed) {
      const body = serverParsed.scanned
        ? "（检测到该 PDF 为扫描图片版，未嵌入可选中文字层；建议转为文字版 PDF 或将关键页截图直接上传给视觉模型识别。）"
        : serverParsed.text;
      return {
        name: rawName,
        mimeType: "application/pdf",
        size: file.size,
        kind: "text",
        data: clampExtractedText(`${metaHeader}（PDF 文档 · Poppler 精准解析，共 ${serverParsed.pages} 页）`, body, file.size),
        ...(rawBase64 ? { rawBase64 } : {}),
      };
    }

    const { text: pdfText, pageEstimate } = extractPdfText(bytes);
    return {
      name: rawName,
      mimeType: "application/pdf",
      size: file.size,
      kind: "text",
      data: clampExtractedText(`${metaHeader}（PDF 文档，约 ${pageEstimate} 页）`, pdfText, file.size),
      ...(rawBase64 ? { rawBase64 } : {}),
    };
  }

  // 7. Universal Plain Text / Code / Config / Data (any extension, UTF-8 / UTF-16 / GB18030)
  const plainText = tryDecodePlainText(bytes);
  if (plainText !== null) {
    const trimmed =
      plainText.length > EXTRACTED_TEXT_MAX_CHARS
        ? `[提示：原文件大小 ${formatAttachmentSize(file.size)}，已截取前 ${EXTRACTED_TEXT_MAX_CHARS.toLocaleString()} 字符]\n\n${plainText.slice(0, EXTRACTED_TEXT_MAX_CHARS)}`
        : plainText;
    return {
      name: rawName,
      mimeType: mime || "text/plain",
      size: file.size,
      kind: "text",
      data: trimmed || "(空文件)",
    };
  }

  // 8. Arbitrary Binary Fallback (audio, video, PSD, SQLite, executables, encrypted archives, etc.) — NEVER fails!
  const magicLabel = detectMagicLabel(bytes, ext);
  const hexHead = Array.from(bytes.subarray(0, Math.min(32, bytes.length)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join(" ");
  const asciiStrings = extractLegacyOfficeBinaryText(bytes.subarray(0, Math.min(bytes.length, 512 * 1024))).slice(0, 12_000);
  const summaryLines = [
    metaHeader,
    `文件识别类型：${magicLabel}`,
    `文件头特征 (前 32 字节 Hex)：${hexHead || "无"}`,
    rawBase64
      ? "二进制完整副本已随附件提交（在应用工作区中可直接保存至 uploads/ 目录供程序读取处理）。"
      : "文件超过 4MB 二进制内联上限，已提取文件元信息与可读字符串特征供 AI 分析。",
    ...(asciiStrings ? [`\n文件内可识别文本片段：\n${asciiStrings}`] : []),
  ];

  return {
    name: rawName,
    mimeType: mime || "application/octet-stream",
    size: file.size,
    kind: "text",
    data: summaryLines.join("\n"),
    ...(rawBase64 ? { rawBase64 } : {}),
  };
}

interface DropEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (success: (file: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (success: (entries: DropEntryLike[]) => void, error?: (err: unknown) => void) => void;
  };
}

const IGNORED_DROP_NAMES = new Set([".ds_store", "thumbs.db", "desktop.ini", "__macosx", ".git"]);

async function collectEntryFiles(entry: DropEntryLike, out: File[], limit: number, depth = 0): Promise<void> {
  if (out.length >= limit || depth > 5) return;
  const lower = (entry.name || "").toLowerCase();
  if (IGNORED_DROP_NAMES.has(lower)) return;

  if (entry.isFile && entry.file) {
    const file = await new Promise<File | null>((resolve) => {
      entry.file!(
        (f) => resolve(f),
        () => resolve(null),
      );
    });
    if (file && !IGNORED_DROP_NAMES.has(file.name.toLowerCase())) {
      out.push(file);
    }
    return;
  }

  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    while (out.length < limit) {
      const batch = await new Promise<DropEntryLike[]>((resolve) => {
        reader.readEntries(
          (entries) => resolve(entries),
          () => resolve([]),
        );
      });
      if (!batch.length) break;
      for (const child of batch) {
        if (out.length >= limit) break;
        await collectEntryFiles(child, out, limit, depth + 1);
      }
    }
  }
}

/**
 * Extract all dropped files from a DragEvent DataTransfer, supporting both batch multi-file drops
 * and dragging folders directly from macOS Finder / Windows Explorer.
 */
export async function extractDroppedFiles(dataTransfer: DataTransfer, maxCollect = 64): Promise<File[]> {
  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  const entries: DropEntryLike[] = [];
  for (const item of items) {
    if (item.kind !== "file") continue;
    const withWebkit = item as DataTransferItem & { webkitGetAsEntry?: () => DropEntryLike | null };
    const entry = typeof withWebkit.webkitGetAsEntry === "function" ? withWebkit.webkitGetAsEntry() : null;
    if (entry) entries.push(entry);
  }

  if (entries.length > 0) {
    const collected: File[] = [];
    for (const entry of entries) {
      if (collected.length >= maxCollect) break;
      await collectEntryFiles(entry, collected, maxCollect);
    }
    if (collected.length > 0) return collected;
  }

  return Array.from(dataTransfer.files || []).filter((f) => !IGNORED_DROP_NAMES.has(f.name.toLowerCase()));
}

/**
 * Keep the serialized attachments JSON safely within gateway upload limits (default 20MB)
 * by shedding optional `rawBase64` mirrors on the largest files first while preserving 100% of extracted text.
 */
export function fitAttachmentsToPayloadBudget(
  attachments: UploadedAttachmentInput[],
  maxBytes = 20 * 1024 * 1024,
): UploadedAttachmentInput[] {
  const clone = attachments.map((a) => ({ ...a }));
  const estimateSize = (list: UploadedAttachmentInput[]) =>
    list.reduce((sum, item) => sum + item.data.length + (item.rawBase64?.length ?? 0) + 256, 0);

  if (estimateSize(clone) <= maxBytes) return clone;

  const indicesByRawSize = clone
    .map((item, idx) => ({ idx, len: item.rawBase64?.length ?? 0 }))
    .filter((entry) => entry.len > 0)
    .sort((a, b) => b.len - a.len);

  for (const { idx } of indicesByRawSize) {
    if (estimateSize(clone) <= maxBytes) break;
    delete clone[idx].rawBase64;
  }
  return clone;
}
