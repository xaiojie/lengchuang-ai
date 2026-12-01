import type { Metadata } from "next";
import { LandingPage } from "@/components/landing/homepage";
import { earlyDraftScript } from "@/components/landing/draft";
import { buildHomeJsonLd, buildPageMetadata } from "@/lib/seo";
import "@/components/landing/landing.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = buildPageMetadata({
  title: "用中文对话制作全栈 Web 应用",
  description:
    "棱创AI 是新一代全栈 AI Web 应用生成与发布平台。无需配置开发环境，用中文说清需求，几分钟生成带 React 前端、Python / Node.js 后端、SQLite 持久化与真浏览器自检的完整应用，支持一键发布固定公网网址与源码导出。",
  path: "/",
  keywords: [
    "AI 网站生成器",
    "中文对话做网站",
    "全栈 Web 应用生成",
    "一键发布网页",
    "免费 AI 建站",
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
