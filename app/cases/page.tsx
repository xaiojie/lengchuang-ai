import type { Metadata } from "next";
import { CasesPageView } from "@/components/landing/SubPageViews";
import { buildBreadcrumbJsonLd, buildPageMetadata, SITE_URL } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "真实全栈应用案例库",
  description:
    "浏览由棱创AI 全栈云沙箱真实生成并公网部署的 5 大公开案例：室内设计工作室官网、项目报价收款工作台、拟物白噪音混音台、社区烘焙店收银台与 B2B 供应链进销存平台，支持在线预览与一键做同款。",
  path: "/cases",
  keywords: [
    "AI 生成网站案例",
    "全栈 Web 应用案例",
    "在线预览模板",
    "门店收银系统模板",
    "进销存 ERP 案例",
    "品牌官网案例",
  ],
});

export default function CasesPage() {
  const jsonLd = [
    buildBreadcrumbJsonLd([
      { name: "首页", path: "/" },
      { name: "案例", path: "/cases" },
    ]),
    {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: "棱创AI 真实全栈应用案例库",
      url: `${SITE_URL}/cases`,
      description: "由棱创AI 真实生成并部署到公网的商业系统、品牌官网、效率工作台与交互创意案例集合。",
    },
  ];
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <CasesPageView />
    </>
  );
}
