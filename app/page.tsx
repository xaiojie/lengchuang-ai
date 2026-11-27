import { LandingPage } from "@/components/landing/homepage";
import { earlyDraftScript } from "@/components/landing/draft";
import "@/components/landing/landing.css";

export const dynamic = "force-dynamic";
export default async function Home({searchParams}: {searchParams: Promise<Record<string, string | string[] | undefined>>}) {
  const { issue } = await searchParams;
  const initialError = issue ? issue === "400" ? "请输入 1 到 8000 个字符的网页需求。" : "项目暂未创建，请重新提交。" : "";
  return <><script dangerouslySetInnerHTML={{__html: earlyDraftScript}}/>
    <LandingPage formId={crypto.randomUUID()} initialError={initialError} /></>;
}
