"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronDown, ExternalLink, GitBranch, Link2, MessageCircle, Plus, X } from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import { modelGroups } from "@/lib/models";
import { keySettingsLink } from "@/lib/destination";
import { taskLabel, useTabDraft, visibleTasks, workspaceLink, type Detail, type Thread, type Versions } from "./thread-state";

export function ThreadPicker({project, current, threads, onCreate}: {
  project: string; current: Thread; threads: Thread[]; onCreate: () => void;
}) {
  const [copyState, setCopyState] = useState("");
  const list = threads.some(item => item.id === current.id) ? threads : [current, ...threads];
  async function copy() {
    try { await navigator.clipboard.writeText(location.origin + workspaceLink(project, current.id)); setCopyState("对话链接已复制"); }
    catch { setCopyState("请从地址栏复制当前对话的网址。"); }
  }
  return <div className="ws-thread-bar">
    <label className="ws-thread-choice" title="切换对话"><MessageCircle size={15}/>
      <select aria-label="切换对话" value={current.id} onChange={e => location.assign(workspaceLink(project, e.target.value))}>
        {list.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select><ChevronDown size={13}/>
    </label>
    <button type="button" className="ws-plain" onClick={onCreate}><Plus size={15}/> 新建对话</button>
    <a className="ws-plain" href={workspaceLink(project, current.id)} target="_blank" rel="noreferrer"
      title="在新标签页打开此对话" aria-label="在新标签页打开此对话"><ExternalLink size={15}/></a>
    <button type="button" className="ws-plain" aria-label="复制对话链接" title="复制对话链接" onClick={() => void copy()}><Link2 size={15}/></button>
    {copyState && <small role="status">{copyState}</small>}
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
export function NewThread({root, project, versions, starting, count, close}: {
  root: string; project: string; versions: Versions; starting: string | null; count: number; close: () => void;
}) {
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
      location.assign(workspaceLink(project, thread.id));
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

export function TaskList({detail, act, busy}: {detail: Detail; act: (id: string, action: "cancel" | "resume") => void; busy: string[]}) {
  const tasks = visibleTasks(detail);
  return <div className="ws-tasks" aria-label="对话任务">{tasks.map(task => {
    const canCancel = ["running", "queued", "waiting_key"].includes(task.status);
    const model = modelGroups.find(group => group.provider === task.provider)?.models.find(item => item.id === task.model);
    return <div className="ws-task" key={task.id} data-state={task.status}>
      <p className="ws-status"><i/><span>{taskLabel(task)}</span>{model && <small>{model.name}</small>}</p>
      {task.prompt && tasks.length > 1 && <small className="ws-task-prompt" title={task.prompt}>{task.prompt}</small>}
      {task.detail && <p className="ws-task-detail">{task.detail}</p>}
      {canCancel && <div className="ws-task-actions">
        {task.status === "waiting_key" && <><a href={keySettingsLink(task.provider)} className="ws-link" target="_blank" rel="noreferrer">配置模型密钥</a>
          <button className="ws-link" disabled={busy.includes(task.id)} onClick={() => act(task.id, "resume")}>继续此任务</button></>}
        {canCancel && <button className="ws-link" disabled={busy.includes(task.id)} onClick={() => act(task.id, "cancel")}>取消任务</button>}
      </div>}
    </div>;
  })}</div>;
}
