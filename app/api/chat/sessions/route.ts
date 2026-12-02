import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { createChatSession, listChatSessions } from "@/lib/platform/chat-sessions";
import { accountInfo } from "@/lib/platform/model-key";
import { ensureVisitor } from "@/lib/platform/sessions";
import type { ReasoningEffort } from "@/lib/models";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const account = await accountInfo(db, request);
    const sessions = await listChatSessions(db, visitor.ownerId, account?.id ?? null);
    return reply({ sessions }, 200, visitor.cookie);
  });
}

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const body = await readObject(request, 4096);
    const title = typeof body.title === "string" && body.title.trim() ? body.title.trim() : "新对话";
    const provider = typeof body.provider === "string" && body.provider.trim() ? body.provider.trim() : "deepseek";
    const model = typeof body.model === "string" && body.model.trim() ? body.model.trim() : "deepseek-flash";
    const reasoningEffort = typeof body.reasoningEffort === "string" ? (body.reasoningEffort as ReasoningEffort) : null;
    if (title.length > 96) throw new ApiError(400, "会话名称最多 96 个字符。");

    const visitor = await ensureVisitor(db, request);
    const account = await accountInfo(db, request);
    const session = await createChatSession(db, {
      ownerId: visitor.ownerId,
      accountId: account?.id ?? null,
      title,
      provider,
      model,
      reasoningEffort,
    });
    return reply({ session }, 201, visitor.cookie);
  });
}
