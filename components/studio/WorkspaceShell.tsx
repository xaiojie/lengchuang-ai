"use client";

import { useParams, useSearchParams } from "next/navigation";
import { isProvider } from "@/lib/models";
import { decodeShortUuid } from "@/lib/short-id";
import { Workspace } from "./Workspace";
import type { BillingTab } from "./WorkspaceBilling";

export function WorkspaceShell() {
  const params = useParams<{ id?: string | string[] }>();
  const search = useSearchParams();
  const rawId = Array.isArray(params?.id) ? params.id[0] : params?.id;
  let projectId: string | undefined;
  if (rawId) {
    try {
      projectId = decodeShortUuid(decodeURIComponent(rawId));
    } catch {
      projectId = decodeShortUuid(rawId);
    }
  }
  const threadValues = search.getAll("t").length ? search.getAll("t") : search.getAll("thread");
  const rawThread = projectId ? (threadValues.length > 1 ? "" : (threadValues[0] ?? undefined)) : undefined;
  const threadId = rawThread ? decodeShortUuid(rawThread) : rawThread;
  const rawView = search.get("view");
  const rawSub = search.get("sub");
  const view =
    rawView === "agent-world" || (rawView === "agents" && rawSub === "plaza")
      ? "agent-world"
      : rawView === "profile" ||
          rawView === "projects" ||
          rawView === "cases" ||
          rawView === "plaza" ||
          rawView === "images" ||
          rawView === "videos" ||
          rawView === "agents" ||
          rawView === "chat" ||
          rawView === "billing" ||
          rawView === "mall" ||
          rawView === "news" ||
          rawView === "tokens"
        ? rawView
        : "new";
  const rawTab = search.get("tab");
  const billingTab: BillingTab =
    rawTab === "all" || rawTab === "credits" || rawTab === "plans" || rawTab === "deploy" || rawTab === "storage"
      ? rawTab
      : "credits";
  const chatId = search.get("chatId") ?? undefined;
  const rawProvider = search.get("provider") ?? undefined;
  const keyProvider = isProvider(rawProvider) ? rawProvider : undefined;
  const plazaBuyProjectId = search.get("buy") ?? undefined;
  const plazaPurchasedProjectId = search.get("purchased") ?? undefined;
  const initialQuery = search.get("q") ?? undefined;
  return (
    <Workspace
      projectId={projectId}
      threadId={threadId}
      view={view}
      billingTab={billingTab}
      chatId={chatId}
      keyProvider={keyProvider}
      plazaBuyProjectId={plazaBuyProjectId}
      plazaPurchasedProjectId={plazaPurchasedProjectId}
      initialQuery={initialQuery}
    />
  );
}
