import type { DiffLine } from "@/lib/sandbox/types";

export type AgentStep =
  | {
      id: string;
      kind: "thinking";
      status: "running" | "done";
      text: string;
      startedAt: number;
      endedAt?: number;
    }
  | {
      id: string;
      kind: "text";
      status: "running" | "done";
      text: string;
      startedAt: number;
      endedAt?: number;
    }
  | {
      id: string;
      kind: "file";
      action: "create" | "update" | "edit" | "delete" | "read" | "list";
      path: string;
      status: "running" | "done" | "error";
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
      status: "running" | "done" | "error";
      output: string;
      exitCode?: number;
      durationMs?: number;
      startedAt: number;
      endedAt?: number;
    }
  | {
      id: string;
      kind: "logs";
      status: "running" | "done" | "error";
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

/**
 * Compacts a v2 snapshot so it safely fits in MySQL TEXT (64 KiB) while preserving
 * all steps, file diffs, and command outputs.
 */
export function compactSnapshotForDb(snapshot: AgentRunSnapshot): string {
  const clone: AgentRunSnapshot = {
    ...snapshot,
    steps: snapshot.steps.slice(-48).map((step) => {
      if (step.kind === "thinking") {
        return { ...step, text: step.text.length > 1600 ? step.text.slice(0, 1600) + "…" : step.text };
      }
      if (step.kind === "text") {
        return { ...step, text: step.text.length > 3000 ? step.text.slice(0, 3000) + "…" : step.text };
      }
      if (step.kind === "command") {
        const out = step.output.length > 2400 ? "…(前略)…\n" + step.output.slice(-2400) : step.output;
        return { ...step, output: out };
      }
      if (step.kind === "logs") {
        const out = step.output.length > 2000 ? "…(前略)…\n" + step.output.slice(-2000) : step.output;
        return { ...step, output: out };
      }
      if (step.kind === "file" && step.diff && step.diff.length > 80) {
        return {
          ...step,
          diff: step.diff.slice(0, 80).map((line) => ({
            type: line.type,
            text: line.text.length > 200 ? line.text.slice(0, 200) + "…" : line.text,
          })),
        };
      }
      return step;
    }),
  };

  let json = JSON.stringify(clone);
  if (Buffer.byteLength(json, "utf8") <= 56_000) return json;

  // Second pass: drop inline diff arrays on older steps if still huge
  clone.steps = clone.steps.map((step, idx) => {
    if (step.kind === "file" && idx < clone.steps.length - 6 && step.diff) {
      return { ...step, diff: step.diff.slice(0, 24) };
    }
    if (step.kind === "command" && step.output.length > 800) {
      return { ...step, output: step.output.slice(-800) };
    }
    if (step.kind === "thinking" && step.text.length > 400) {
      return { ...step, text: step.text.slice(0, 400) + "…" };
    }
    return step;
  });
  json = JSON.stringify(clone);
  if (Buffer.byteLength(json, "utf8") <= 58_000) return json;

  // Final safety cap
  clone.steps = clone.steps.map((step) =>
    step.kind === "file" ? { ...step, diff: undefined } : step.kind === "command" ? { ...step, output: step.output.slice(-400) } : step,
  );
  return JSON.stringify(clone).slice(0, 58_000);
}
