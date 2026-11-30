"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Pencil, Trash2, X } from "lucide-react";
import { errorText } from "@/lib/browser-api";
import type { ProjectSummary } from "./Sidebar";

export function RenameProjectDialog({
  project,
  onConfirm,
  onClose,
}: {
  project: ProjectSummary;
  onConfirm: (projectId: string, title: string) => Promise<void>;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(project.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const lock = useRef(false);

  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    input.current?.focus();
    input.current?.select();
    return () => el?.close();
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (lock.current) return;
    const normalized = title.trim().replace(/\s+/g, " ");
    if (!normalized) {
      setError("请输入项目名称。");
      input.current?.focus();
      return;
    }
    if (normalized === project.title) {
      onClose();
      return;
    }
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await onConfirm(project.id, normalized);
      onClose();
    } catch (ex) {
      setError(errorText(ex));
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="ws-dialog ws-manage-dialog"
      aria-labelledby="rename-project-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(e) => {
        if (e.target === dialog.current && !busy) onClose();
      }}
    >
      <div>
        <button type="button" className="ws-dialog-x" aria-label="关闭" disabled={busy} onClick={onClose}>
          <X size={18} />
        </button>
        <h2 id="rename-project-title">重命名项目</h2>
        <form className="ws-thread-form" onSubmit={submit}>
          <label>
            项目名称
            <input
              ref={input}
              value={title}
              maxLength={96}
              disabled={busy}
              placeholder="输入新的项目名称"
              onChange={(e) => {
                setTitle(e.target.value);
                setError("");
              }}
            />
          </label>
          {error && (
            <p className="ws-error" role="alert">
              {error}
            </p>
          )}
          <div className="ws-buttons">
            <button className="ws-outlined" type="button" onClick={onClose} disabled={busy}>
              取消
            </button>
            <button className="ws-primary" type="submit" disabled={busy}>
              <Pencil size={14} />
              {busy ? "正在保存…" : "保存名称"}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
}

export function DeleteProjectDialog({
  project,
  onConfirm,
  onClose,
}: {
  project: ProjectSummary;
  onConfirm: (projectId: string) => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const lock = useRef(false);

  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);

  async function confirmDelete() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await onConfirm(project.id);
    } catch (ex) {
      setError(errorText(ex));
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="ws-dialog ws-manage-dialog ws-confirm-dialog"
      aria-labelledby="delete-project-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(e) => {
        if (e.target === dialog.current && !busy) onClose();
      }}
    >
      <div>
        <button type="button" className="ws-dialog-x" aria-label="关闭" disabled={busy} onClick={onClose}>
          <X size={18} />
        </button>
        <h2 id="delete-project-title">删除项目</h2>
        <p>
          确定要永久删除项目「<strong>{project.title}</strong>」吗？该项目下的所有对话、版本历史、应用数据和已发布链接都会一并删除，且无法恢复。
        </p>
        {error && (
          <p className="ws-error" role="alert">
            {error}
          </p>
        )}
        <div className="ws-buttons">
          <button className="ws-outlined" type="button" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button className="ws-danger" type="button" onClick={() => void confirmDelete()} disabled={busy}>
            <Trash2 size={14} />
            {busy ? "正在删除…" : "确认删除"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
