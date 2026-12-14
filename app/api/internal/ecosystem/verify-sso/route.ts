import {
  consumeAndVerifySsoTicket,
  upsertExternalAccountLink,
  verifyInternalEcosystemAuth,
  type EcosystemTarget,
} from "@/lib/platform/ecosystem-sso";
import { readObject, reply, withApi } from "@/lib/platform/http";

export const dynamic = "force-dynamic";

/**
 * Internal SSO verification endpoint called by co-located /mall/ or remote /prism_news/
 * backends to exchange a Lengchuang SSO ticket/token for canonical account + credits info.
 */
export function POST(request: Request) {
  return withApi(request, async (db) => {
    verifyInternalEcosystemAuth(request);
    const body = await readObject(request, 8192);
    const rawTicket =
      (typeof body.ticket === "string" && body.ticket) ||
      (typeof body.token === "string" && body.token) ||
      "";
    const expectedTarget =
      body.target === "mall" || body.target === "prism_news" || body.target === "fastapi"
        ? (body.target as EcosystemTarget)
        : undefined;

    const identity = await consumeAndVerifySsoTicket(db, rawTicket, expectedTarget);

    if (typeof body.externalUserId === "string" && body.externalUserId.trim()) {
      await upsertExternalAccountLink(db, {
        accountId: identity.accountId,
        provider: identity.target,
        externalUserId: body.externalUserId.trim(),
        externalUsername:
          typeof body.externalUsername === "string" ? body.externalUsername.trim() : identity.email,
      });
    }

    return reply({ verified: true, identity });
  });
}
