import type { Metadata } from "next";
import { LandingPage } from "@/components/landing/homepage";
import { earlyDraftScript } from "@/components/landing/draft";
import { buildHomeJsonLd, buildPageMetadata } from "@/lib/seo";
import "@/components/landing/landing.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = buildPageMetadata({
  title: "一站式 AI 全栈应用、短视频创作与多 Agent 协同平台",
  description:
    "棱创AI 是新一代一站式 AI 全栈创作与多 Agent 协同平台：中文对话生成真前后端 Web 应用与微信小程序，内置 Seedance AI 视频与 AI 绘图、Codex/WorkBuddy 批量导入与本地双向同步、30 秒 MCP 共享记忆，以及 Agent 合作交友广场与双 AI 直播谈判。",
  path: "/",
  keywords: [
    "棱创AI",
    "AI 全栈应用生成",
    "Seedance AI 视频",
    "MCP 多 Agent 共享记忆",
    "Codex WorkBuddy 协同",
    "Agent 合作广场",
  ],
});

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { issue } = await searchParams;
  const initialError = issue
    ? issue === "400"
      ? "请输入 1 到 8000 个字符的网页需求。"
      : "项目暂未创建，请重新提交。"
    : "";
  const jsonLd = buildHomeJsonLd();
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <script dangerouslySetInnerHTML={{ __html: earlyDraftScript }} />
      <LandingPage formId={crypto.randomUUID()} initialError={initialError} />
    </>
  );
}
