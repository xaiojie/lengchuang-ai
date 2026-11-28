import { sanitizeActivity } from "../../shared/job-activity.mjs";
import { projectFileForActivity, publicPlan } from "./access.mjs";

// The SDK's committed sequence numbers persist across restart. A result points
// to its exact tool/call sequence, even if the model reuses a provider call ID.
export function observeActivity(previous, event, turn, workspace, messageId) {
  if (!Number.isInteger(event.seq) || event.seq <= (previous?.revision ?? 0) || event.seq > 0xffffffff) return previous;
  const { type, data, seq } = event;
  if (type === "todo/write") {
    const plan = publicPlan(data.todos);
    return plan ? { ...previous, revision: seq, plan, events: previous?.events ?? [] } : previous;
  }
  if (data.turn !== turn) return previous;
  if (type === "plugin:lingchuang/check" && event.ignorable === true && messageId && data.messageId === messageId) {
    const next = sanitizeActivity({ plan: [], events: [], ...previous, revision: seq,
      checks: [...(previous?.checks ?? []), { ...data.check, id: seq, current: undefined }] });
    return next.checks?.at(-1)?.id === seq ? next : previous;
  }
  if (type === "tool/call") {
    const path = projectFileForActivity(workspace, data.name, data.arguments);
    if (!path) return previous;
    const call = { id: seq, kind: data.name, path, status: "running" };
    const next = sanitizeActivity({ plan: [], ...previous, revision: seq, events: [...(previous?.events ?? []), call] });
    return next.events.at(-1)?.id === seq ? next : previous;
  }
  if (type === "tool/result" && event.surfaceOp === "append" && event.sourceEventSeqs?.length === 1 && data.message) {
    const id = event.sourceEventSeqs[0];
    if (!previous?.events.some(item => item.id === id && item.status === "running")) return previous;
    const status = data.message.isError === true ? "failed" : "done";
    return { ...previous, revision: seq, events: previous.events.map(item => item.id === id ? { ...item, status } : item) };
  }
  return previous;
}

// Cancellation and process loss can close a turn before the tool returns an
// outcome. A terminal receipt cannot continue to show that call as running.
export function closeActivity(activity) {
  if (!activity?.events.some(item => item.status === "running")) return activity;
  return { ...activity, revision: Math.min(activity.revision + 1, 0xffffffff),
    events: activity.events.map(item => item.status === "running" ? { ...item, status: "failed" } : item) };
}

export function readActivity(encoded) {
  return encoded ? sanitizeActivity(JSON.parse(encoded)) : null;
}
