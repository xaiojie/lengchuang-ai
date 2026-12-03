import { ApiError, reply, withApi } from "@/lib/platform/http";
import { accountInfo } from "@/lib/platform/model-key";
import {
  deleteUserSshHost,
  requireAccountSshEnabled,
  testUserSshHost,
} from "@/lib/platform/ssh-hosts";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export function POST(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const account = await accountInfo(db, request);
    const accountId = await requireAccountSshEnabled(db, account?.id);
    const result = await testUserSshHost(db, accountId, id);
    return reply(result, result.ok ? 200 : 400);
  });
}

export function DELETE(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const account = await accountInfo(db, request);
    const accountId = await requireAccountSshEnabled(db, account?.id);
    const deleted = await deleteUserSshHost(db, accountId, id);
    if (!deleted) throw new ApiError(404, "未找到该 SSH 主机配置。");
    return reply({ ok: true, id });
  });
}
