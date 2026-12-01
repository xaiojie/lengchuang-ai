import type { Metadata } from "next";
import { ServicesPageView } from "@/components/landing/SubPageViews";
import { buildBreadcrumbJsonLd, buildPageMetadata, SITE_URL } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "全栈能力与多模型服务",
  description:
    "棱创AI 提供 React + TypeScript 前端、Python / Node.js 后端与 SQLite 持久化、自动化真浏览器验收、DeepSeek / Kimi / 智谱 GLM 多模型托管及完整源码导出服务。",
  path: "/services",
  keywords: [
    "AI 全栈开发服务",
    "DeepSeek Kimi GLM 多模型",
    "自动化浏览器测试",
    "全栈源码导出",
    "云端沙箱托管",
  ],
});

export default function ServicesPage() {
  const jsonLd = [
    buildBreadcrumbJsonLd([
      { name: "首页", path: "/" },
      { name: "服务", path: "/services" },
    ]),
    {
      "@context": "https://schema.org",
      "@type": "Service",
      name: "棱创AI 全栈应用生成与云端托管服务",
      provider: { "@type": "Organization", name: "棱创AI", url: SITE_URL },
      url: `${SITE_URL}/services`,
      description: "集成国产顶级多模型、独立 Docker 全栈沙箱、自动化浏览器验证与公网发布的一站式 AI 应用生产平台。",
    },
  ];
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <ServicesPageView />
    </>
  );
}
