import { defaultSelection, launchGroups } from "@/lib/models";
import { platformKey } from "@/lib/platform/model-key";
import { reply, withApi } from "@/lib/platform/http";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withApi(request, async () => {
    const groups = launchGroups.map(group => ({
      ...group,
      keySource: platformKey(group.provider) ? ("platform" as const) : null,
    }));
    return reply({ default: defaultSelection, groups });
  });
}
