import { requireProject, requireThread } from "@/lib/platform/access";
import { ApiError, reply, withApi } from "@/lib/platform/http";
import { accountInfo } from "@/lib/platform/model-key";
import { reportedInputSql } from "@/lib/platform/usage-cost";

export const dynamic = "force-dynamic";
const pageSize = 40;

function decodeCursor(value: string | null): [string, string] | null {
  if (value === null) return null;
  if (value.length <= 128) {
    const parts = Buffer.from(value, "base64url").toString().split("|");
    if (parts.length === 2 && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(parts[0]) && /^[a-f0-9-]{36}$/.test(parts[1]))
      return [parts[0], parts[1]];
  }
  throw new ApiError(400, "用量页码无效，请重新刷新。");
}

export function GET(request: Request) {
  return withApi(request, async db => {
    const user = await accountInfo(db, request);
    if (!user) throw new ApiError(401, "请登录后查看模型用量。");
    const query = new URL(request.url).searchParams;
    const project = query.get("projectId");
    const thread=query.get("thread");
    if(thread && !project) throw new ApiError(400,"请指定对话所属的项目。");
    if(project && thread) await requireThread(db,request,project,thread);
    else if (project) await requireProject(db, request, project);
    const cursor = decodeCursor(query.get("cursor"));
    const rows = await db.prepare(
      `SELECT u.id, u.job_id AS jobId, u.project_id AS projectId, p.title AS projectTitle, COALESCE(u.thread_id,u.project_id) AS threadId, u.provider, u.model,
              u.key_source AS keySource, u.failure_kind AS failureKind, u.upstream_status AS upstreamStatus, u.status, u.input_tokens AS inputTokens,
              u.output_tokens AS outputTokens, CAST(${reportedInputSql} AS CHAR) AS totalInputTokens,
              u.cache_read_tokens AS cacheReadTokens, u.cache_write_tokens AS cacheWriteTokens,
              u.pricing_state AS pricingState, CAST(u.cost_cny AS CHAR) AS costCny, u.created_at AS createdAt
         FROM model_usage u JOIN projects p ON p.id=u.project_id JOIN owners o ON o.id=p.owner_id
        WHERE o.account_id=?` + (project ? " AND p.id=?" : "") + (thread ? " AND COALESCE(u.thread_id,u.project_id)=?" : "") +
        (cursor ? " AND (u.created_at,u.id) < (?,?)" : "") +
        ` ORDER BY u.created_at DESC,u.id DESC LIMIT ${pageSize+1}`,
    ).bind(user.id, ...(project ? [project] : []), ...(thread ? [thread] : []), ...(cursor ?? [])).all<{ id: string; createdAt: string }>();
    const usage = rows.results.slice(0, pageSize);
    const last = usage.at(-1);
    const nextCursor = rows.results.length > pageSize && last
      ? Buffer.from(last.createdAt + "|" + last.id).toString("base64url") : null;
    return reply({ usage, nextCursor });
  });
}
