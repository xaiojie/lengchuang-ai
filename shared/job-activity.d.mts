export const MAX_PLAN_STEPS: number;
export const MAX_FILE_EVENTS: number;
export const MAX_APP_CHECKS: number;
export type AppCheck = {
  id: number; kind: "source" | "api"; status: "done" | "failed";
  code: "ok" | "structure" | "syntax" | "cases" | "unavailable";
  path?: string; line?: number; passed?: number; total?: number; current?: boolean;
};
export type JobActivity = {
  revision: number;
  plan: { text: string; status: "pending" | "active" | "done" }[];
  events: { id: number; kind: "read" | "write" | "edit"; path: string; status: "running" | "done" | "failed" }[];
  checks?: AppCheck[];
};
export function sanitizeActivity(value: unknown): JobActivity | null;
