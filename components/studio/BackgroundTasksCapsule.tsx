"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Film,
  LoaderCircle,
  MessageSquare,
  X,
} from "lucide-react";
import { api } from "@/lib/browser-api";
import type { ActiveWorkspaceTaskItem } from "@/app/api/workspace/active-tasks/route";

interface ActiveTasksResponse {
  runningCount: number;
  tasks: ActiveWorkspaceTaskItem[];
}

export function BackgroundTasksCapsule({ currentView }: { currentView?: string }) {
  const [tasks, setTasks] = useState<ActiveWorkspaceTaskItem[]>([]);
  const [runningCount, setRunningCount] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [dismissedIds, setDismissedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    async function poll() {
      try {
        const res = await api<ActiveTasksResponse>("/api/workspace/active-tasks");
        if (!alive) return;
        setTasks(Array.isArray(res.tasks) ? res.tasks : []);
        setRunningCount(Number(res.runningCount) || 0);
      } catch {
        // Silent retry on transient network error
      } finally {
        if (alive) {
          timer = setTimeout(poll, 4500);
        }
      }
    }

    void poll();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, []);

  const visibleTasks = tasks.filter(
    (t) => t.status === "running" || t.status === "queued" || !dismissedIds[t.id],
  );

  if (visibleTasks.length === 0) return null;

  const doneCount = visibleTasks.filter((t) => t.status === "done").length;
  const isWaitingCompanionView = currentView === "mall" || currentView === "news";

  return (
    <div className="eco-task-capsule-region" role="region" aria-label="后台 AI 任务进度">
      {expanded && (
        <div className="eco-task-panel">
          <div className="eco-task-panel-head">
            <span>
              后台 AI 任务（{runningCount > 0 ? `${runningCount} 个进行中` : `${doneCount} 个已完成`}）
            </span>
            <button
              type="button"
              className="eco-btn-ghost"
              style={{ padding: "2px 6px", fontSize: 11 }}
              aria-label="收起任务列表"
              onClick={() => setExpanded(false)}
            >
              <X size={13} />
            </button>
          </div>
          <div className="eco-task-list">
            {visibleTasks.map((task) => {
              const Icon =
                task.kind === "video" ? Film : task.kind === "chat" ? MessageSquare : Code2;
              return (
                <div key={task.id} className="eco-task-row">
                  <Link href={task.href} prefetch={false} className="eco-task-row-info" style={{ textDecoration: "none", color: "inherit" }}>
                    <strong style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <Icon size={13} aria-hidden="true" />
                      <span>{task.title}</span>
                    </strong>
                    <small>{task.detail}</small>
                  </Link>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {task.status === "running" || task.status === "queued" ? (
                      <LoaderCircle size={15} className="ws-spin" aria-label="进行中" />
                    ) : task.status === "done" ? (
                      <CheckCircle2 size={15} color="#10b981" aria-label="已完成" />
                    ) : (
                      <AlertCircle size={15} color="#ef4444" aria-label="失败" />
                    )}
                    {(task.status === "done" || task.status === "failed") && (
                      <button
                        type="button"
                        aria-label="关闭此通知"
                        onClick={() => setDismissedIds((prev) => ({ ...prev, [task.id]: true }))}
                        style={{ border: 0, background: "transparent", cursor: "pointer", color: "var(--muted)" }}
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {runningCount > 0 && !isWaitingCompanionView && (
            <div className="eco-task-foot-hint">
              <span>等待 AI 干活时顺手逛逛：</span>
              <span style={{ display: "inline-flex", gap: 10 }}>
                <Link href="/workspace?view=mall" prefetch={false}>逛商城</Link>
                <Link href="/workspace?view=news" prefetch={false}>看资讯</Link>
              </span>
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        className="eco-task-pill"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      >
        <span className={`eco-task-dot${runningCount === 0 ? " is-done" : ""}`} aria-hidden="true" />
        <span>
          {runningCount > 0
            ? `AI 后台运行中（${runningCount}）`
            : `${doneCount} 个 AI 任务已完成，点击查看`}
        </span>
        {expanded ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
      </button>
    </div>
  );
}
