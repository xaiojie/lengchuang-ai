"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, ExternalLink, GitBranch, Link2, SlidersHorizontal, Store, X } from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import { modelGroups } from "@/lib/models";
import { keySettingsLink } from "@/lib/destination";
import { taskLabel, useTabDraft, workspaceLink, type Task, type Thread, type Versions } from "./thread-state";

export function ChatHeadActions({ project, threadId, settingsOpen, onOpenSettings, onOpenPublish }: {
  project: string; threadId: string; settingsOpen: boolean; onOpenSettings: () => void; onOpenPublish?: () => void;
}) {
  const [copyState, setCopyState] = useState("");
  useEffect(() => {
    if (!copyState) return;
    const timer = setTimeout(() => setCopyState(""), 2200);
    return () => clearTimeout(timer);
  }, [copyState]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(location.origin + workspaceLink(project, threadId));
      setCopyState("已复制");
    } catch {
      setCopyState("请从地址栏复制");
    }
  }
  return <div className="ws-chat-actions">
    {copyState && <small className="ws-copy-badge" role="status">{copyState}</small>}
    {onOpenPublish && (
      <button
        type="button"
        className="ws-earn-cta"
        onClick={onOpenPublish}
        title="发布到应用广场定价赚钱（默认 ¥9.9 可修改）"
      >
        <Store size={13} aria-hidden="true" />
        <span>发布赚钱</span>
      </button>
    )}
    <a className="ws-head-action" href={workspaceLink(project, threadId)} target="_blank" rel="noreferrer"
      title="在新标签页打开此对话" aria-label="在新标签页打开此对话"><ExternalLink size={15}/></a>
    <button type="button" className="ws-head-action" aria-label="复制对话链接" title="复制对话链接" onClick={() => void copy()}>
      {copyState === "已复制" ? <Check size={15}/> : <Link2 size={15}/>}
    </button>
    <button type="button" className="ws-head-action" aria-label="打开会话设置" aria-controls="ws-tool-panel"
      aria-expanded={settingsOpen} onClick={onOpenSettings}><SlidersHorizontal size={16}/></button>
  </div>;
}

function readAttempt(value: string) {
  try {
    const item = JSON.parse(value);
    if (typeof item?.title === "string" && typeof item.base === "string" && typeof item.id === "string")
      return item as {title: string; base: string; id: string};
  } catch {}
  return null;
}
export function NewThread({root, project, versions, starting, count, close, onCreated}: {
  root: string; project: string; versions: Versions; starting: string | null; count: number;
  close: () => void; onCreated?: (thread: Thread) => void;
}) {
  const router = useRouter();
  const [attempt, storeAttempt] = useTabDraft("lc:workspace:" + project + ":" + versions.thread.id + ":new-thread");
  const [prior] = useState(() => readAttempt(attempt));
  const [suggestion] = useState(() => `对话 ${count + 1}`);
  const [title, setTitle] = useState(prior?.title ?? "");
  const [base, setBase] = useState(starting ?? prior?.base ?? (versions.publication ? "published" : "blank"));
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null), lock = useRef(false);
  useEffect(() => { const el = dialog.current; el?.showModal(); return () => el?.close(); }, []);
  function dismiss() { storeAttempt(""); close(); }
  async function create(e: FormEvent) {
    e.preventDefault(); if (lock.current) return;
    lock.current = true; setBusy(true); setError("");
    const name = title.trim() || suggestion;
    const previous = readAttempt(attempt);
    const requestId = previous?.title === name && previous.base === base ? previous.id : crypto.randomUUID();
    storeAttempt(JSON.stringify({title: name, base, id: requestId}));
    try {
      const {thread} = await api<{thread: Thread}>(root + "/threads", {title: name, requestId,
        ...(base === "published" ? {} : {baseVersionId: base === "blank" ? null : base})});
      storeAttempt("");
      onCreated?.(thread);
      close();
      router.push(workspaceLink(project, thread.id));
    } catch (e) { setError(errorText(e)); lock.current = false; setBusy(false); }
  }
  return <dialog ref={dialog} className="ws-dialog ws-thread-dialog" aria-labelledby="new-thread-title" onCancel={e => { e.preventDefault(); if (!busy) dismiss(); }}>
    <div><button type="button" className="ws-dialog-x" aria-label="关闭" disabled={busy} onClick={dismiss}><X size={18}/></button>
      <h2 id="new-thread-title">新建对话</h2>
      <form className="ws-thread-form" onSubmit={create}>
        <label>对话名称<input autoFocus value={title} maxLength={96} placeholder={suggestion} onChange={e => setTitle(e.target.value)} /></label>
        <label>起始版本<select value={base} onChange={e => setBase(e.target.value)}>
          {versions.publication && <option value="published">已发布版本</option>}
          <option value="blank">空白网页</option>
          {versions.versions.map((v,i) => <option key={v.id} value={v.id}>V{versions.versions.length-i} · {v.label}{v.id === versions.thread.headVersionId ? "（当前草稿）" : ""}</option>)}
        </select></label>
        {error && <p className="ws-error" role="alert">{error}</p>}
        <div className="ws-buttons"><button className="ws-outlined" type="button" onClick={dismiss} disabled={busy}>取消</button>
          <button className="ws-primary" type="submit" disabled={busy}><GitBranch size={14}/>{busy ? "正在创建…" : "创建对话"}</button></div>
      </form>
    </div>
  </dialog>;
}

export function TaskStatus({task, showDetail, act, busy}: {
  task: Task; showDetail: boolean; act: (id: string, action: "cancel" | "resume") => void; busy: boolean;
}) {
  const canCancel = ["running", "queued", "waiting_key"].includes(task.status);
  const model = modelGroups.find(group => group.provider === task.provider)?.models.find(item => item.id === task.model);
  return <div className="ws-task-status">
      <p className="ws-status"><i/><span>{taskLabel(task)}</span>{model && <small>{model.name}</small>}</p>
      {showDetail && task.detail && <p className="ws-task-detail">{task.detail}</p>}
      {canCancel && <div className="ws-task-actions">
        {task.status === "waiting_key" && <><a href={keySettingsLink(task.provider)} className="ws-link" target="_blank" rel="noreferrer">配置模型密钥</a>
          <button type="button" className="ws-link" disabled={busy} onClick={() => act(task.id, "resume")}>继续此任务</button></>}
        <button type="button" className="ws-link" disabled={busy} onClick={() => act(task.id, "cancel")}>取消任务</button>
      </div>}
  </div>;
}
