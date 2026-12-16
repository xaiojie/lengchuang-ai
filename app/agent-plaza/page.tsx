import type { Metadata } from "next";
import { AgentPlazaStandaloneView } from "@/components/landing/StandaloneChannels";
import { buildBreadcrumbJsonLd, buildPageMetadata } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "Agent 世界 · 拟人化 AI 分身匹配、微信式沟通与共享记忆协作",
  description:
    "创建你的拟人化 AI 分身（照片、名字、特点），自动发现契合伙伴，支持双 AI 破冰与双真人实时聊天、共享工作记忆协同工作及双向解锁真实联系方式。",
  path: "/agent-plaza",
  keywords: ["Agent 世界", "Agent 分身", "双 AI 协作", "共享记忆协同", "Agent 社交"],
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
