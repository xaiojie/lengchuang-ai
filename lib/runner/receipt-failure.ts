import type { PlatformDatabase } from "@/db";
import { unattributedTurnFailure, upstreamFailures } from "../../shared/inference-failure.mjs";
import type { Job } from "./scheduler";

// Earlier runners returned these strings for every runtime error or inferred
// them from the relay's HTTP status. A specific check/build/timeout receipt
// belongs to the runner and must take precedence over any earlier inference.
const legacyFailures = new Map<string, string | null>([
  ["", null],
  [unattributedTurnFailure, null],
  ["生成失败", null],
  ["本轮生成未完成，请检查模型额度或稍后重试。", null],
  ["这一轮生成未完成，请检查模型额度或稍后重试。", null],
  ["模型密钥无效或无权限，请检查所选供应商密钥。", "credentials"],
  ["模型供应商余额不足，请检查额度后重试。", "credit"],
  ["模型供应商请求过于频繁，请稍后重试。", "rate_limit"],
]);
export async function failedReceiptDetail(
  db: PlatformDatabase,
  job: Pick<Job, "id" | "projectId" | "threadId">,
  text?: unknown,
) {
  if (text != null && typeof text !== "string") return { cause: "runtime", detail: unattributedTurnFailure };
  const claimed = legacyFailures.get(text ?? "");
  if (claimed === undefined && text) {
    const diagnostic = Object.values(upstreamFailures).find(entry => entry.text === text);
    return { cause: diagnostic?.cause ?? "runtime", detail: text };
  }
  // IDs are random, and calls can start in the same millisecond. Only use the
  // latest call if its position is unambiguous, including success/pending rows.
  const { results } = await db.prepare(`SELECT status,failure_kind AS kind,key_source AS keySource,created_at AS started
    FROM model_usage WHERE job_id=? AND project_id=? AND COALESCE(thread_id,project_id)=?
    ORDER BY created_at DESC LIMIT 2`).bind(job.id, job.projectId, job.threadId)
    .all<{ status: string; kind: string | null; keySource: string; started: string }>();
  const [last, previous] = results;
  if (last?.status === "failure" && last.started !== previous?.started && (!claimed || claimed === last.kind)) {
    const personal = last.keySource === "personal";
    switch (last.kind) {
      case "rate_limit": return { cause: last.kind, detail: "模型供应商正在限流，本轮已停止。稍后可以重新发送。" };
      case "credentials": return { cause: last.kind, detail: personal ? "模型供应商拒绝了个人密钥或该密钥的调用权限，请检查个人中心的配置。" : "模型供应商拒绝了本次调用使用的密钥或权限。" };
      case "credit": return { cause: last.kind, detail: personal ? "模型供应商报告个人账号额度不足，请检查该账号的可用额度。" : "模型供应商报告本次调用使用的账号额度不足。" };
      case "network": return { cause: last.kind, detail: "与模型供应商的连接中断，请稍后重试。" };
      case "provider": return { cause: last.kind, detail: "模型供应商返回错误，本轮生成未完成。" };
      case "response": return { cause: last.kind, detail: "模型供应商未返回完整有效的结果。" };
    }
  }
  return { cause: "runtime", detail: unattributedTurnFailure };
}
