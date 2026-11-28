import { checkApp } from "@/lib/platform/check-app";
import { withApi } from "@/lib/platform/http";

export function POST(request: Request, {params}: {params: Promise<{id: string}>}) {
  return withApi(request, async db => checkApp(db, request, (await params).id));
}
