import { summarizeProfileFromAllProjects } from "@/lib/platform/agent-plaza";
import { reply, withApi } from "@/lib/platform/http";
import { ensureVisitor } from "@/lib/platform/sessions";

export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const ownerRow = await db
      .prepare("SELECT account_id AS accountId FROM owners WHERE id = ? LIMIT 1")
      .bind(visitor.ownerId)
      .first<{ accountId: string | null }>();
    const profile = await summarizeProfileFromAllProjects(db, {
      ownerId: visitor.ownerId,
      accountId: ownerRow?.accountId ?? null,
    });
    return reply({ profile }, 200, visitor.cookie);
  });
}
