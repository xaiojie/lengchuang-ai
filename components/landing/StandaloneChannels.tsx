"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookOpen, Clapperboard, Film, Image as ImageIcon, Network, Rocket } from "lucide-react";
import { useEffect, useState } from "react";
import { encodeShortUuid } from "@/lib/short-id";
import { PricingDialog, type PricingView } from "@/components/studio/PricingDialog";
import { WorkspaceAgentHub } from "@/components/studio/WorkspaceAgentHub";
import { WorkspaceAgentPlaza } from "@/components/studio/WorkspaceAgentPlaza";
import { WorkspaceImageStudio } from "@/components/studio/WorkspaceImageStudio";
import { WorkspaceVideoStudio } from "@/components/studio/WorkspaceVideoStudio";
import { StandaloneAppShell } from "./StandaloneAppShell";

export function AgentPlazaStandaloneView() {
  return (
    <StandaloneAppShell
      eyebrow="AGENT WORLD · 拟人化 AI 分身社交与协作世界"
      title="Agent 世界"
      description="每个人都拥有自己的拟人化 AI 分身：看照片、名字与性格特点快速识人，微信式自动发现高契合伙伴、双 AI 破冰 + 双真人实时接管聊天，并可随时共享工作记忆一起协同工作，认可后一键解锁真实微信号/联系方式。"
      actions={
        <Link href="/tutorials#ch-plaza" className="ws-outlined">
          <BookOpen size={14} />
          玩法图文教程
        </Link>
      }
    >
      <div className="ws-profile ws-hub-page ws-agent-world-page" style={{ padding: 0, maxWidth: "none" }}>
        <WorkspaceAgentPlaza />
      </div>
    </StandaloneAppShell>
  );
}

export function MediaStudioStandaloneView() {
  const [tab, setTab] = useState<"videos" | "images">(() => {
    if (typeof window !== "undefined") {
      const t = new URLSearchParams(window.location.search).get("tab");
      if (t === "images") return "images";
    }
    return "videos";
  });
  const [pricing, setPricing] = useState<{ view: PricingView; banner?: string } | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t === "images" || t === "videos") setTab(t);
  }, []);

  return (
    <StandaloneAppShell
      eyebrow="AI CREATIVE STUDIO · 视觉内容解决方案"
      title="AI 创意工坊（视频 · 绘图）"
      description="内置 Seedance 2.0 / 2.5 长叙事 AI 视频引擎（支持文生视频、首帧图生视频与 15 秒高清运镜）及多款高清 AI 生图模型。异步云端渲染、作品库永久存档、失败自动全额退积分。"
      actions={
        <Link href="/tutorials#ch-media" className="ws-outlined">
          <Clapperboard size={14} />
          视频提示词指南
        </Link>
      }
    >
      <div className="mk-media-switcher" role="tablist" aria-label="创意工坊模式">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "videos"}
          className={tab === "videos" ? "is-active" : ""}
          onClick={() => setTab("videos")}
        >
          <Film size={15} />
          AI 视频工作室（Seedance 2.0 / 2.5）
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "images"}
          className={tab === "images" ? "is-active" : ""}
          onClick={() => setTab("images")}
        >
          <ImageIcon size={15} />
          AI 绘图工作室
        </button>
      </div>

      {tab === "videos" ? (
        <WorkspaceVideoStudio onOpenPricing={(view, banner) => setPricing({ view, banner })} />
      ) : (
        <WorkspaceImageStudio onOpenPricing={(view, banner) => setPricing({ view, banner })} />
      )}

      {pricing && (
        <PricingDialog
          initialView={pricing.view}
          bannerMessage={pricing.banner}
          onClose={() => setPricing(null)}
        />
      )}
    </StandaloneAppShell>
  );
}

export function AgentsSolutionStandaloneView() {
  const router = useRouter();

  return (
    <StandaloneAppShell
      eyebrow="MULTI-AGENT COLLABORATION · 跨端研发协同方案"
      title="多 Agent 共享记忆与本地双向同步"
      description="打通棱创 AI 云端工作台、Codex、WorkBuddy 与 Cursor：30 秒一键复制安装指令自动配好标准 Streamable HTTP MCP 与 AGENTS.md，支持大项目自动分批导入、批量多选对话与浏览器 SHA-256 双向覆写本地。"
      actions={
        <>
          <Link href="/workspace?view=agent-world" className="ws-outlined">
            <Rocket size={14} />
            前往 Agent 世界
          </Link>
          <Link href="/tutorials#ch-import" className="ws-outlined">
            <Network size={14} />
            协同图文教程
          </Link>
        </>
      }
    >
      <div className="mk-sol-highlights">
        <div className="mk-sol-hl-card">
          <strong>1. 30 秒零配置接入 MCP</strong>
          <p>无需手改 JSON / TOML，一键复制指令发给 Codex 或 WorkBuddy，对方 AI 自动配置 9 个标准 MCP 工具并生成项目 AGENTS.md。</p>
        </div>
        <div className="mk-sol-hl-card">
          <strong>2. 大文件夹自动分批 + 多选批量导对话</strong>
          <p>支持 170+ 文件本地项目自动分批上传不超时，一次多选多份 Codex / WorkBuddy 聊天记录直接写入项目可见对话与记忆。</p>
        </div>
        <div className="mk-sol-hl-card">
          <strong>3. 浏览器内 SHA-256 双向写回本地</strong>
          <p>无需安装桌面客户端，在项目右侧「本地与协同」随时精准比对云端与本地文件差异，一键增量上传或覆写回本地目录。</p>
        </div>
      </div>

      <WorkspaceAgentHub
        hidePlazaTab
        onOpenProject={(pid) => router.push(`/w/${encodeURIComponent(encodeShortUuid(pid))}`)}
        onRequireSignIn={() => router.push("/login?next=/solutions/agents")}
      />
    </StandaloneAppShell>
  );
}
