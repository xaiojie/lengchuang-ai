import { inference } from "@/lib/platform/inference";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return inference(request, (await params).id, "deepseek");
}
