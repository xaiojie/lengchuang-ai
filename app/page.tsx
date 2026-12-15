import type { Metadata } from "next";
import { LandingPage } from "@/components/landing/homepage";
import { earlyDraftScript } from "@/components/landing/draft";
import { buildHomeJsonLd, buildPageMetadata } from "@/lib/seo";
import "@/components/landing/landing.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = buildPageMetadata({
  title: "一站式 AI 应用与内容平台 · 开发 · 资讯 · 购物 · 变现",
  description:
    "棱创AI 是一站式 AI 应用与内容平台：3折免梯直连 Claude Code、ChatGPT、Gemini 等顶级模型，系统自动匹配最佳模型，支持多 Agent 协作与 AI 分身、深度结合棱视资讯与棱创商城淘宝京东自动比价、以及自建应用商城发布变现。",
  path: "/",
  keywords: [
    "棱创AI",
    "一站式AI平台",
    "3折Claude Code",
    "自动选模型",
    "多Agent协作",
    "棱视资讯",
    "棱创商城AI比价",
    "自建应用商城",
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
