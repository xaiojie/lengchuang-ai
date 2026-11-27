import { serveApp } from "@/lib/platform/app-backend";
import { withApi } from "@/lib/platform/http";

export async function POST(request: Request, {params}: {params: Promise<{id: string}>}) {
  return withApi(request, async db => serveApp(db, request, (await params).id, "published"));
}
