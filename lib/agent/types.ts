import type { DiffLine } from "@/lib/sandbox/types";

export type AgentStep =
  | {
      id: string;
      kind: "thinking";
      status: "running" | "interrupted" | "done";
      text: string;
      startedAt: number;
      endedAt?: number;
    }
  | {
      id: string;
      kind: "text";
      status: "running" | "interrupted" | "done";
      text: string;
      startedAt: number;
      endedAt?: number;
    }
  | {
      id: string;
      kind: "file";
      action: "create" | "update" | "edit" | "delete" | "read" | "list";
      path: string;
      status: "running" | "interrupted" | "done" | "error";
      addedLines?: number;
      removedLines?: number;
      diff?: DiffLine[];
      summary?: string;
      error?: string;
      startedAt: number;
      endedAt?: number;
    }
  | {
      id: string;
      kind: "command";
      command: string;
      status: "running" | "interrupted" | "done" | "error";
      output: string;
      exitCode?: number;
      durationMs?: number;
      startedAt: number;
      endedAt?: number;
    }
  | {
      id: string;
      kind: "logs";
      status: "running" | "interrupted" | "done" | "error";
      output: string;
      startedAt: number;
      endedAt?: number;
    };

export interface AgentRunSnapshot {
  version: 2;
  jobId: string;
  status: "queued" | "running" | "ready" | "failed" | "cancelled";
  phase: string;
  previewUrl: string | null;
  previewRevision?: number;
  steps: AgentStep[];
  error?: string;
  updatedAt: number;
}

export function isV2Snapshot(value: unknown): value is AgentRunSnapshot {
  return Boolean(
    value &&
      typeof value === "object" &&
      (value as { version?: unknown }).version === 2 &&
      Array.isArray((value as { steps?: unknown }).steps),
  );
}

export type TerminalRunStatus = "ready" | "failed" | "cancelled";

export function isTerminalRun(status: unknown): status is TerminalRunStatus {
  return status === "ready" || status === "failed" || status === "cancelled";
}

// A progress frame cannot reopen a job after its database transaction has settled.
export function reconcileSnapshot(snapshot: AgentRunSnapshot, status: string): AgentRunSnapshot {
  if (!isTerminalRun(status)) return snapshot;
  const completed = status === "ready";
  const phase = completed ? "本轮已完成" : status === "cancelled" ? "本轮已停止" : "本轮生成已中断";
  return {
    ...snapshot, status, phase: snapshot.status === status ? snapshot.phase : phase,
    steps: snapshot.steps.map(step => step.status === "running"
      ? { ...step, status: completed ? "done" : "interrupted" } : step),
  };
}

/** Return complete JSON under the MySQL TEXT limit, measured in UTF-8 bytes. */
export function compactSnapshotForDb(snapshot: AgentRunSnapshot): string {
  const clone: AgentRunSnapshot = {
    ...snapshot, phase: snapshot.phase.slice(0, 400), error: snapshot.error?.slice(0, 1000), steps: [],
  };
  // Keep recent steps first. Never cut the serialized JSON or split a large diff into every frame.
  let bytes = Buffer.byteLength(JSON.stringify(clone));
  for (const step of snapshot.steps.slice(-48).reverse()) {
    let item: AgentStep;
    switch (step.kind) {
      case "text":
      case "thinking":
        item = { ...step, text: step.text.slice(0, step.kind === "text" ? 3000 : 1600) };
        break;
      case "command":
        item = { ...step, command: step.command.slice(0, 1000), output: step.output.slice(-2400) };
        break;
      case "logs":
        item = { ...step, output: step.output.slice(-2000) };
        break;
      case "file":
        item = { ...step, path: step.path.slice(0, 500), summary: step.summary?.slice(0, 600),
          error: step.error?.slice(0, 600), diff: step.diff?.slice(0, 40).map(line => ({ ...line, text: line.text.slice(0, 160) })) };
        break;
    }
    let size = Buffer.byteLength(JSON.stringify(item)) + 1;
    if (bytes + size > 56_000 && item.kind === "file") {
      delete item.diff;
      size = Buffer.byteLength(JSON.stringify(item)) + 1;
    }
    if (bytes + size > 56_000) break;
    bytes += size;
    clone.steps.unshift(item);
  }
  return JSON.stringify(clone);
}
