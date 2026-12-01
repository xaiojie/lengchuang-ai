import type { Metadata } from "next";
import { WorkbenchPageView } from "@/components/landing/SubPageViews";
import { buildBreadcrumbJsonLd, buildPageMetadata, SITE_URL } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "在线全栈工作台演示",
  description:
    "亲身体验棱创AI Web 工作台：左侧中文对话加功能，右侧毫秒级桌面/手机双端预览，内置 Docker 隔离容器、SQLite 数据库持久化与一键发布固定公网网址。",
  path: "/workbench",
  keywords: [
    "AI 在线工作台",
    "边聊边改实时预览",
    "全栈云沙箱演示",
    "浏览器写全栈应用",
    "一键发布网站",
  ],
});

export default function WorkbenchPage() {
  const jsonLd = [
    buildBreadcrumbJsonLd([
      { name: "首页", path: "/" },
      { name: "工作台演示", path: "/workbench" },
    ]),
    {
      "@context": "https://schema.org",
      "@type": "WebPage",
      name: "棱创AI 在线全栈工作台演示",
      url: `${SITE_URL}/workbench`,
      description: "交互式体验中文对话生成与修改全栈 Web 应用、切换桌面手机视图与一键公网发布。",
    },
  ];
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <WorkbenchPageView />
    </>
  );
}
