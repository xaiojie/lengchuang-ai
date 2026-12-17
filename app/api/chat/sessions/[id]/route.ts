import { stripChatDocsMarker } from "@/lib/agent/attachments";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { chatRunManager } from "@/lib/platform/chat-run-manager";
import {
  deleteChatSession,
  getChatMessages,
  getChatSession,
  renameChatSession,
} from "@/lib/platform/chat-sessions";
import { accountInfo } from "@/lib/platform/model-key";
import { ensureVisitor } from "@/lib/platform/sessions";
import { getChatSessionTotalCredits } from "@/lib/platform/usage-cost";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const visitor = await ensureVisitor(db, request);
    const account = await accountInfo(db, request);
    const session = await getChatSession(db, id, visitor.ownerId, account?.id ?? null);
    if (!session) throw new ApiError(404, "未找到该对话会话。");
    const rawMessages = await getChatMessages(db, id);
    const messages = rawMessages.map((m) =>
      m.role === "user" ? { ...m, content: stripChatDocsMarker(m.content) } : m,
    );
    const assistantIds = messages.filter((m) => m.role === "assistant").map((m) => m.id);
    const totalCredits = await getChatSessionTotalCredits(db, assistantIds);
    const activeRun = chatRunManager.getActiveRun(id);
    return reply({ session, messages, activeRun, totalCredits }, 200, visitor.cookie);
  });
}

export function PATCH(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const body = await readObject(request, 2048);
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title) throw new ApiError(400, "请输入会话名称。");
    if (Array.from(title).length > 96) throw new ApiError(400, "会话名称最多 96 个字符。");
    const visitor = await ensureVisitor(db, request);
    const account = await accountInfo(db, request);
    const ok = await renameChatSession(db, id, visitor.ownerId, account?.id ?? null, title);
    if (!ok) throw new ApiError(404, "未找到该对话会话。");
    return reply({ ok: true, id, title }, 200, visitor.cookie);
  });
}

export function DELETE(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const visitor = await ensureVisitor(db, request);
    const account = await accountInfo(db, request);
    const ok = await deleteChatSession(db, id, visitor.ownerId, account?.id ?? null);
    if (!ok) throw new ApiError(404, "未找到该对话会话。");
    return reply({ ok: true, id }, 200, visitor.cookie);
  });
}
