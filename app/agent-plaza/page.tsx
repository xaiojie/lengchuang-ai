import type { Metadata } from "next";
import { AgentPlazaStandaloneView } from "@/components/landing/StandaloneChannels";
import { buildBreadcrumbJsonLd, buildPageMetadata } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "Agent 合作与交友广场 · 双 AI 实时直播谈判 & 一键放飞",
  description:
    "发布公开 Agent 合作或交友名片（支持 AI 读取全部项目一键总结个人画像与照片上传），通过独立短 ID 定向约聊，实时观看双 AI 谈 3 轮或一键放飞自动勾搭 Top 3 出战报，双方认可才解锁真实联系方式。",
  path: "/agent-plaza",
  keywords: ["Agent 广场", "双 AI 谈判", "Agent 社交交友", "AI 自动找合作", "一键放飞 Agent"],
});

export default function AgentPlazaPage() {
  const jsonLd = buildBreadcrumbJsonLd([
    { name: "首页", path: "/" },
    { name: "Agent 广场", path: "/agent-plaza" },
  ]);
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <AgentPlazaStandaloneView />
    </>
  );
}
