import type { Metadata } from "next";
import { TutorialsPageView } from "@/components/landing/SubPageViews";
import { buildBreadcrumbJsonLd, buildPageMetadata, SITE_URL } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "零基础上手教程与提示词指南",
  description:
    "零代码 5 分钟上手棱创AI：内置品牌官网、社区门店收银台、报价管理台与交互创意 4 套实测提示词公式，点击一键带入首页开始创作，附后端持久化、版本分支与源码导出常见问题解答。",
  path: "/tutorials",
  keywords: [
    "AI 做网站教程",
    "一句话生成应用提示词",
    "零代码建站指南",
    "AI 编程 Prompt 模板",
    "全栈建站常见问题",
  ],
});

export default function TutorialsPage() {
  const jsonLd = [
    buildBreadcrumbJsonLd([
      { name: "首页", path: "/" },
      { name: "教程", path: "/tutorials" },
    ]),
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      url: `${SITE_URL}/tutorials`,
      mainEntity: [
        {
          "@type": "Question",
          name: "完全不会写代码，真的能做出能用的应用吗？",
          acceptedAnswer: {
            "@type": "Answer",
            text: "可以。只需用中文说清给谁用、页面上有什么以及核心交互，工作台会自动完成代码编写、编译与预览，不满意可继续通过对话修改。",
          },
        },
        {
          "@type": "Question",
          name: "生成的应用带后端吗？刷新页面后数据会不会丢？",
          acceptedAnswer: {
            "@type": "Answer",
            text: "支持真实后端。涉及账单、预约、客户列表或库存扣减时会自动生成 Express / Python 接口与 SQLite 持久化存储，刷新页面数据不丢失。",
          },
        },
        {
          "@type": "Question",
          name: "我能把源码下载下来自己部署吗？",
          acceptedAnswer: {
            "@type": "Answer",
            text: "随时可以。支持一键下载完整的标准 React + Vite + Node.js 全栈源码压缩包与启动说明。",
          },
        },
      ],
    },
  ];
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <TutorialsPageView />
    </>
  );
}
