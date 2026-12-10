import type { Metadata } from "next";
import { TutorialsPageView } from "@/components/landing/SubPageViews";
import { buildBreadcrumbJsonLd, buildPageMetadata, SITE_URL } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "全站图文使用教程 · 建站 / AI 视频 / Codex 导入 / 多 Agent 协同",
  description:
    "棱创 AI 官方全站图文使用指南：详解一句话生成全栈 Web 与小程序、Seedance AI 视频创作、Codex/WorkBuddy 批量导入与本地双向同步、MCP 共享记忆以及 Agent 合作交友广场与一键放飞。",
  path: "/tutorials",
  keywords: [
    "棱创AI教程",
    "Codex项目导入教程",
    "WorkBuddy MCP配置",
    "AI做网站图文指南",
    "Agent合作广场",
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
