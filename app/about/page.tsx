import type { Metadata } from "next";
import { AboutPageView } from "@/components/landing/SubPageViews";
import { buildBreadcrumbJsonLd, buildPageMetadata, SITE_URL } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "关于棱创AI",
  description:
    "了解棱创AI 的品牌理念与技术路线：坚持交付真实前后端与持久化数据库、基于独立 Docker 沙箱与国产多模型引擎，并始终开放完整源码导出权。",
  path: "/about",
  keywords: [
    "关于棱创AI",
    "AI 全栈应用平台团队",
    "棱创AI 理念",
    "国产 AI 编程工具",
  ],
});

export default function AboutPage() {
  const jsonLd = [
    buildBreadcrumbJsonLd([
      { name: "首页", path: "/" },
      { name: "关于", path: "/about" },
    ]),
    {
      "@context": "https://schema.org",
      "@type": "AboutPage",
      name: "关于棱创AI",
      url: `${SITE_URL}/about`,
      description: "棱创AI 致力于把工程门槛留给平台，把创造力还给每一个中文创作者与团队。",
    },
  ];
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <AboutPageView />
    </>
  );
}
