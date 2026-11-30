import { defaultSelection, launchGroups } from "@/lib/models";
import { accountInfo, platformKey } from "@/lib/platform/model-key";
import { reply, withApi } from "@/lib/platform/http";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withApi(request, async db => {
    const account = await accountInfo(db, request);
    const groups = launchGroups.map(group => ({
      ...group,
      keySource: account?.keyProviders.includes(group.provider) ? "personal" : platformKey(group.provider) ? "platform" : null,
    }));
    return reply({ default: defaultSelection, groups });
  });
}
