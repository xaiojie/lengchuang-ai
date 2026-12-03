import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { accountInfo } from "@/lib/platform/model-key";
import {
  getAccountSshPermissions,
  listUserSshHosts,
  requireAccountSshPermissions,
  saveUserSshHost,
  type SshAuthType,
} from "@/lib/platform/ssh-hosts";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withApi(request, async (db) => {
    const account = await accountInfo(db, request);
    if (!account) {
      return reply({ enabled: false, allowSelfHost: false, hosts: [] });
    }
    const { sshEnabled, allowSelfHost } = await getAccountSshPermissions(db, account.id);
    const hosts = sshEnabled ? await listUserSshHosts(db, account.id) : [];
    return reply({ enabled: sshEnabled, allowSelfHost, hosts });
  });
}

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const account = await accountInfo(db, request);
    const { accountId, allowSelfHost } = await requireAccountSshPermissions(db, account?.id);
    const body = await readObject(request, 64 * 1024);

    const name = typeof body.name === "string" ? body.name : "";
    const host = typeof body.host === "string" ? body.host : "";
    const port = typeof body.port === "number" || typeof body.port === "string" ? Number(body.port) : 22;
    const username = typeof body.username === "string" ? body.username : "";
    const authType: SshAuthType = body.authType === "private_key" ? "private_key" : "password";
    const secret = typeof body.secret === "string" ? body.secret : undefined;
    const passphrase = typeof body.passphrase === "string" ? body.passphrase : undefined;
    const id = typeof body.id === "string" && body.id.trim() ? body.id.trim() : undefined;

    if (!name.trim() || !host.trim() || !username.trim()) {
      throw new ApiError(400, "请完整填写主机名称、主机地址与用户名。");
    }

    const saved = await saveUserSshHost(
      db,
      accountId,
      {
        id,
        name,
        host,
        port,
        username,
        authType,
        secret,
        passphrase,
      },
      { allowSelfHost },
    );
    return reply({ host: saved }, id ? 200 : 201);
  });
}
