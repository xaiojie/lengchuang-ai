import { inference } from "@/lib/platform/inference";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string; provider: string }> }) {
  const { id, provider } = await params;
  if (provider !== "openai") return new Response(null, { status: 404 });
  return inference(request, id, provider, "responses");
}
