import { getCommercialConfig } from "@/lib/platform/commercial-config";
import { reply, withApi } from "@/lib/platform/http";
import { listPublicVideoModels } from "@/lib/platform/video-studio";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withApi(request, async (db) => {
    const [models, commercial] = await Promise.all([
      listPublicVideoModels(db),
      getCommercialConfig(db),
    ]);
    const enabled = commercial.settings.videoStudioEnabled;
    return reply({
      enabled,
      models: enabled ? models : [],
      trialFreeMode: commercial.settings.trialFreeMode,
      creditsPerYuan: commercial.settings.creditsPerYuan,
    });
  });
}
