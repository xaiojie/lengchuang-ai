"use client";

import { useEffect, useRef, useState } from "react";
import { isTerminalRun, type AgentRunSnapshot, type TerminalRunStatus } from "@/lib/agent/types";
import { withBasePath } from "@/lib/base-path";

export function useSandboxStream({
  projectId,
  threadId,
  activeJobId,
  onDone,
  onPreviewUrl,
  onPreviewRefresh,
}: {
  projectId: string | undefined;
  threadId: string;
  activeJobId: string | undefined;
  onDone: (info: { jobId: string; status: TerminalRunStatus }) => void;
  onPreviewUrl?: (url: string) => void;
  onPreviewRefresh?: (revision: number) => void;
}) {
  const [snapshots, setSnapshots] = useState<Record<string, AgentRunSnapshot>>({});
  const callbacksRef = useRef({ onDone, onPreviewUrl, onPreviewRefresh });
  const lastPreviewRevRef = useRef<Record<string, number>>({});

  useEffect(() => {
    callbacksRef.current = { onDone, onPreviewUrl, onPreviewRefresh };
  }, [onDone, onPreviewUrl, onPreviewRefresh]);

  useEffect(() => {
    if (!projectId || !activeJobId) return;
    const params = new URLSearchParams({ thread: threadId, jobId: activeJobId });
    const url = withBasePath(`/api/sandbox/${encodeURIComponent(projectId)}/stream?${params.toString()}`);
    const source = new EventSource(url);

    let attached = true;
    source.addEventListener("snapshot", (event) => {
      try {
        const parsed = JSON.parse((event as MessageEvent<string>).data) as AgentRunSnapshot;
        if (!attached || parsed.jobId !== activeJobId) return;
        setSnapshots({ [activeJobId]: parsed });
        if (parsed.previewUrl) {
          callbacksRef.current.onPreviewUrl?.(parsed.previewUrl);
        }
        const rev = typeof parsed.previewRevision === "number" ? parsed.previewRevision : 0;
        const prevRev = lastPreviewRevRef.current[activeJobId] ?? 0;
        if (rev > prevRev) {
          lastPreviewRevRef.current[activeJobId] = rev;
          callbacksRef.current.onPreviewRefresh?.(rev);
        }
      } catch {
        // ignore malformed frame
      }
    });

    source.addEventListener("done", (event) => {
      let status: string | undefined;
      try {
        status = (JSON.parse((event as MessageEvent<string>).data) as { status?: string }).status;
      } catch {
        // ignore malformed frame
      }
      if (attached && isTerminalRun(status)) {
        attached = false;
        source.close();
        callbacksRef.current.onDone({ jobId: activeJobId, status });
      }
    });

    return () => {
      attached = false;
      source.close();
    };
  }, [projectId, threadId, activeJobId]);

  return snapshots;
}
