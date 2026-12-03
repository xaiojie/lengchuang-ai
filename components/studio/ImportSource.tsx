"use client";
import { FileArchive, GitFork, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "@/lib/browser-api";
import { withBasePath } from "@/lib/base-path";
import { workspaceLink } from "./thread-state";

export function ImportSource({ onClose, onImported }: { onClose: () => void; onImported?: (id: string) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<"file" | "git">("file"),
    [file, setFile] = useState<File | null>(null),
    [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const pending = useRef<{ source: string; id: string } | null>(null);
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  async function start(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      let name: string, data: ArrayBuffer;
      if (tab === "file" && file) {
        if (file.size > 20 * 1024 * 1024) throw Error("压缩包最多 20 MB。");
        name = file.name;
        data = await file.arrayBuffer();
      } else if (tab === "git") {
        const response = await fetch(withBasePath("/api/import/github"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url }),
        });
        if (!response.ok) {
          const info = (await response.json().catch(() => ({}))) as { error?: string };
          throw Error(info.error || "无法读取这个仓库。");
        }
        name = (url.replace(/\/$/, "").split("/").pop() || "网页") + ".zip";
        data = await response.arrayBuffer();
      } else return;
      const { unpackProject } = await import("./source-archive");
      const {html, bundle} = unpackProject(data, name);
      const page = new DOMParser().parseFromString(html, "text/html");
      if (bundle && page.querySelector("script[src],link[rel~=stylesheet][href]"))
        throw Error("全栈作品需要将前端脚本和样式内嵌在 index.html 中。后端模块可以单独保存。");
      const source = bundle ? JSON.stringify(bundle) : html;
      if (pending.current?.source !== source) pending.current = { source, id: crypto.randomUUID() };
      const title =
        page.title ||
        name.replace(/(\.tar\.gz|\.tgz|\.zip|\.html?)$/i, "");
      const result = await api<{ id: string }>("/api/projects/import", {
        title: title.slice(0, 96),
        html,
        ...(bundle && {bundle}),
        requestId: pending.current.id,
      });
      if (onImported) {
        onImported(result.id);
      } else {
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign(withBasePath(workspaceLink(result.id)));
      }
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "导入失败，请重试。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={ref}
      className="ws-dialog"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      aria-labelledby="ws-import-title"
    >
      <div>
        <button className="ws-dialog-x" aria-label="关闭" disabled={busy} onClick={onClose}>
          <X size={18} />
        </button>
        <h2 id="ws-import-title">从已有源代码开始</h2>
        <p>导入静态网页或带 Node.js、Python 后端的作品，继续预览、修改和发布。</p>
        <div className="ws-tabs" aria-label="源码来源">
          {(["file", "git"] as const).map((t) => (
            <button
              key={t}
              onClick={() => {
                setTab(t);
                setError("");
              }}
              aria-pressed={tab === t}
              disabled={busy}
            >
              {t === "file" ? "上传压缩包" : "Git 仓库"}
            </button>
          ))}
        </div>
        <form onSubmit={start}>
          {tab === "file" ? (
            <label className="ws-file">
              <FileArchive size={18} />
              {file?.name || "选择网页或压缩包"}
              <input
                type="file"
                accept=".zip,.tar.gz,.tgz,.html,.htm"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
              />
            </label>
          ) : (
            <label className="ws-field">
              <span>
                <GitFork size={16} />
                公开 GitHub 仓库
              </span>
              <input
                type="url"
                placeholder="https://github.com/作者/项目"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                required
              />
            </label>
          )}
          <ul>
            <li>支持单个 HTML、ZIP 和 tar.gz 压缩包。</li>
            <li>压缩包最多 20 MB，作品源码最多 512 KiB。</li>
            <li>全栈项目需要 lengchuang.json、内嵌脚本和样式的 index.html，以及 server.mjs 或 server.py。工作台下载的源码包可以直接导入。</li>
          </ul>
          {error && (
            <p role="alert" className="ws-error">
              {error}
            </p>
          )}
          <button className="ws-primary ws-wide" disabled={busy || (tab === "file" ? !file : !url.trim())}>
            {busy ? "正在导入…" : "开始"}
          </button>
        </form>
      </div>
    </dialog>
  );
}
