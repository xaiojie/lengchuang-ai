import { reply, withApi } from "@/lib/platform/http";
import { ensureVisitor } from "@/lib/platform/sessions";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    return reply({ user: visitor.email ? { email: visitor.email, membershipTier: visitor.membershipTier } : null }, 200, visitor.cookie);
  });
}
