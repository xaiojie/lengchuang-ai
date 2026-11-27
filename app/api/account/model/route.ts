import { accountInfo, changeAccount } from "@/lib/platform/model-key";
import { readObject, reply, withApi } from "@/lib/platform/http";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withApi(request, async (db) => {
    const account = await accountInfo(db, request);
    if (!account) return reply({ account: null });
    const counts = await db
      .prepare(
        `SELECT count(*) AS projects, count(pub.project_id) AS published,
          (SELECT coalesce(sum(octet_length(COALESCE(b.bundle_json,v.html))), 0) FROM versions v
            LEFT JOIN version_bundles b ON b.version_id=v.id AND b.project_id=v.project_id
            JOIN projects p ON v.project_id = p.id
            JOIN owners o ON o.id = p.owner_id
           WHERE o.account_id = ?) AS bytes
          FROM projects p
          JOIN owners o ON o.id = p.owner_id
          LEFT JOIN publications pub ON pub.project_id = p.id
         WHERE o.account_id = ?`,
      )
      .bind(account.id, account.id)
      .first();
    return reply({ account, counts });
  });
}

export function POST(request: Request) {
  return withApi(request, async (db) => {
    await changeAccount(db, request, await readObject(request, 4096));
    return reply({ saved: true });
  });
}
