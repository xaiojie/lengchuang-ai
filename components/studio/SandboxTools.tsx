"use client";

import {
  ExternalLink,
  FileCode2,
  Monitor,
  Play,
  RefreshCw,
  Save,
  Smartphone,
  Terminal,
} from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, errorText } from "@/lib/browser-api";
import type { SandboxFileEntry, SandboxInfo } from "@/lib/sandbox/types";

export function SandboxPreviewPane({
  projectId,
  threadId,
  previewUrl,
  onUrlChange,
}: {
  projectId: string;
  threadId: string;
  previewUrl: string | null;
  onUrlChange: (url: string | null) => void;
}) {
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [nonce, setNonce] = useState(0);
  const [starting, setStarting] = useState(false);
  const [err, setErr] = useState("");

  const wakeSandbox = useCallback(async () => {
    if (starting) return;
    setStarting(true);
    setErr("");
    try {
      const res = await api<{ sandbox: SandboxInfo }>(
        `/api/sandbox/${encodeURIComponent(projectId)}/status?thread=${encodeURIComponent(threadId)}`,
        {},
      );
      onUrlChange(res.sandbox.previewUrl);
      setNonce((n) => n + 1);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setStarting(false);
    }
  }, [projectId, threadId, starting, onUrlChange]);

  return (
    <div className="sbx-preview-wrap">
      <div className="sbx-preview-bar">
        <span className="sbx-preview-url" title={previewUrl || "沙箱未启动"}>
          {previewUrl || "等待全栈容器启动…"}
        </span>
        <button
          type="button"
          className="sbx-icon-btn"
          aria-pressed={viewport === "desktop"}
          onClick={() => setViewport("desktop")}
          title="桌面视图"
        >
          <Monitor size={14} />
        </button>
        <button
          type="button"
          className="sbx-icon-btn"
          aria-pressed={viewport === "mobile"}
          onClick={() => setViewport("mobile")}
          title="手机视图 (390px)"
        >
          <Smartphone size={14} />
        </button>
        <button
          type="button"
          className="sbx-icon-btn"
          onClick={() => (previewUrl ? setNonce((n) => n + 1) : void wakeSandbox())}
          disabled={starting}
          title="刷新预览"
        >
          <RefreshCw size={14} />
        </button>
        {previewUrl && (
          <a
            className="sbx-icon-btn"
            href={previewUrl}
            target="_blank"
            rel="noreferrer"
            title="新窗口打开"
          >
            <ExternalLink size={14} />
          </a>
        )}
      </div>

      {err && <p className="ws-error">{err}</p>}

      {previewUrl ? (
        <div className="sbx-iframe-stage" data-viewport={viewport}>
          <iframe
            key={`${previewUrl}-${nonce}`}
            src={previewUrl}
            title="全栈应用实时预览"
            allow="clipboard-read; clipboard-write"
          />
        </div>
      ) : (
        <div className="ws-empty">
          <Monitor size={32} strokeWidth={1.5} />
          <h3>全栈沙箱尚未启动</h3>
          <p>发送需求后会自动启动 Docker 全栈容器，也可以手动立即唤醒。</p>
          <button type="button" className="ws-primary" disabled={starting} onClick={() => void wakeSandbox()}>
            <Play size={14} />
            {starting ? "正在启动容器…" : "启动实时预览沙箱"}
          </button>
        </div>
      )}
    </div>
  );
}

export function SandboxCodePane({
  projectId,
  threadId,
  focusFile,
}: {
  projectId: string;
  threadId: string;
  focusFile?: string | null;
}) {
  const [files, setFiles] = useState<SandboxFileEntry[]>([]);
  const [selectedState, setSelectedState] = useState<{ focus?: string | null; path: string }>({ path: "" });
  const [content, setContent] = useState<string>("");
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [refreshTick, setRefreshTick] = useState(0);

  const selected =
    focusFile && selectedState.focus !== focusFile
      ? focusFile
      : selectedState.path;

  const base = `/api/sandbox/${encodeURIComponent(projectId)}/files?thread=${encodeURIComponent(threadId)}`;

  useEffect(() => {
    let cancelled = false;
    api<{ files: SandboxFileEntry[] }>(base)
      .then((res) => {
        if (cancelled) return;
        setFiles(res.files);
        setErr("");
        setLoading(false);
        setSelectedState((prev) => {
          if (focusFile && res.files.some((f) => f.path === focusFile)) return { focus: focusFile, path: focusFile };
          if (prev.path && res.files.some((f) => f.path === prev.path)) return prev;
          const fallback = res.files.find((f) => f.path === "src/App.tsx")?.path ?? res.files[0]?.path ?? "";
          return { focus: focusFile, path: fallback };
        });
      })
      .catch((e) => {
        if (cancelled) return;
        setErr(errorText(e));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [base, focusFile, refreshTick]);

  useEffect(() => {
    if (!selected) return;
    let cancelled = false;
    api<{ content: string }>(`${base}&path=${encodeURIComponent(selected)}`)
      .then((res) => {
        if (!cancelled) {
          setContent(res.content);
          setDirty(false);
          setMsg("");
        }
      })
      .catch((e) => {
        if (!cancelled) setErr(errorText(e));
      });
    return () => {
      cancelled = true;
    };
  }, [base, selected]);

  const refreshFiles = () => {
    setLoading(true);
    setRefreshTick((t) => t + 1);
  };

  async function saveFile() {
    if (!selected || saving) return;
    setSaving(true);
    setErr("");
    setMsg("");
    try {
      await api(base, { path: selected, content }, undefined, "PUT");
      setDirty(false);
      setMsg("已保存到沙箱，Vite / 后端会自动热更新。");
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="ws-code-view">
      <div className="ws-panel-title">
        <FileCode2 size={16} />
        <h2>沙箱源码（{files.length} 个文件）</h2>
        <button type="button" className="sbx-icon-btn" onClick={() => void refreshFiles()} disabled={loading}>
          <RefreshCw size={13} /> 刷新
        </button>
      </div>
      {err && <p className="ws-error">{err}</p>}
      {msg && <p className="ws-success">{msg}</p>}
      {files.length === 0 ? (
        <div className="ws-empty">
          <FileCode2 size={28} strokeWidth={1.5} />
          <h3>沙箱暂无文件</h3>
          <p>发送一条需求让 AI 开始编写代码，文件会实时出现在这里。</p>
        </div>
      ) : (
        <div className="sbx-code-layout">
          <div className="sbx-file-tree" role="list" aria-label="项目文件列表">
            {files.map((item) => (
              <button
                key={item.path}
                type="button"
                className="sbx-file-item"
                data-active={selected === item.path}
                onClick={() => setSelectedState({ focus: focusFile, path: item.path })}
                title={item.path}
              >
                <span>{item.path}</span>
              </button>
            ))}
          </div>
          <div className="sbx-code-editor">
            <textarea
              aria-label={`编辑 ${selected}`}
              spellCheck={false}
              value={content}
              onChange={(e) => {
                setContent(e.target.value);
                setDirty(true);
                setMsg("");
              }}
            />
            <div className="ws-code-actions">
              <small style={{ marginRight: "auto", color: "var(--w-muted)" }}>{selected}</small>
              <button type="button" className="ws-primary" disabled={!dirty || saving} onClick={() => void saveFile()}>
                <Save size={14} />
                {saving ? "保存中…" : "保存并热更新"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function SandboxTerminalPane({
  projectId,
  threadId,
}: {
  projectId: string;
  threadId: string;
}) {
  const [logs, setLogs] = useState("");
  const [command, setCommand] = useState("");
  const [cmdOutput, setCmdOutput] = useState("");
  const [running, setRunning] = useState(false);
  const [err, setErr] = useState("");

  const endpoint = `/api/sandbox/${encodeURIComponent(projectId)}/exec?thread=${encodeURIComponent(threadId)}`;

  const fetchLogs = useCallback(async () => {
    try {
      const res = await api<{ logs: string }>(endpoint, { action: "logs" });
      setLogs(res.logs || "(开发服务器暂无日志输出)");
    } catch (e) {
      setErr(errorText(e));
    }
  }, [endpoint]);

  useEffect(() => {
    let cancelled = false;
    const poll = () => {
      api<{ logs: string }>(endpoint, { action: "logs" })
        .then((res) => {
          if (!cancelled) setLogs(res.logs || "(开发服务器暂无日志输出)");
        })
        .catch((e) => {
          if (!cancelled) setErr(errorText(e));
        });
    };
    poll();
    const timer = setInterval(poll, 4000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [endpoint]);

  async function runCmd(e: FormEvent) {
    e.preventDefault();
    const cmd = command.trim();
    if (!cmd || running) return;
    setRunning(true);
    setErr("");
    setCmdOutput(`$ ${cmd}\n执行中…`);
    try {
      const res = await api<{ result: { exitCode: number; output: string; durationMs: number } }>(endpoint, { command: cmd });
      setCmdOutput(`$ ${cmd}\n[退出码 ${res.result.exitCode} · ${(res.result.durationMs / 1000).toFixed(1)}s]\n${res.result.output}`);
      setCommand("");
      void fetchLogs();
    } catch (ex) {
      setErr(errorText(ex));
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="sbx-term-panel">
      <div className="ws-panel-title">
        <Terminal size={16} />
        <h2>沙箱终端与运行日志</h2>
        <button type="button" className="sbx-icon-btn" onClick={() => void fetchLogs()}>
          <RefreshCw size={13} /> 刷新日志
        </button>
      </div>
      {err && <p className="ws-error">{err}</p>}
      <pre className="sbx-term-log">{cmdOutput ? `${cmdOutput}\n\n--- Vite / Express 实时服务日志 ---\n${logs}` : logs}</pre>
      <form className="sbx-term-form" onSubmit={runCmd}>
        <input
          type="text"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          placeholder="在沙箱容器内执行命令，例如 npm run build 或 ls -la"
          disabled={running}
        />
        <button type="submit" className="ws-primary" disabled={!command.trim() || running}>
          {running ? "执行中…" : "执行"}
        </button>
      </form>
    </div>
  );
}
