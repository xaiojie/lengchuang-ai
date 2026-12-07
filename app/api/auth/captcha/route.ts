import { getPublicAuthPolicy } from "@/lib/platform/auth";
import { createCaptchaChallenge } from "@/lib/platform/captcha";
import { reply, withApi } from "@/lib/platform/http";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withApi(request, async (db) => {
    const policy = await getPublicAuthPolicy(db);
    const captcha = policy.requireCaptcha ? createCaptchaChallenge() : null;
    return reply({ policy, captcha });
  });
}
