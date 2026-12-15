"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  BrainCircuit,
  Check,
  Clapperboard,
  Copy,
  Layers3,
  LayoutGrid,
  MessageSquareText,
  Network,
  Newspaper,
  ShoppingBag,
  Store,
  type LucideIcon,
} from "lucide-react";
import { BrandMark } from "@/components/BrandMark";

interface ReasonItem {
  id: string;
  num: string;
  title: string;
  desc: string;
  href: string;
  cta: string;
  icon: LucideIcon;
  tone: "blue" | "indigo" | "violet" | "teal" | "amber";
  previewTab: "chat" | "news" | "mall" | "apps";
}

const REASONS: ReasonItem[] = [
  {
    id: "save-money",
    num: "1",
    title: "更省钱：3折使用国外顶级模型",
    desc: "无需梯子，即可低成本使用 Claude Code、ChatGPT、Gemini 等主流模型。",
    href: "/workspace?view=tokens",
    cta: "领试用 Token / 查看价格",
    icon: Layers3,
    tone: "blue",
    previewTab: "chat",
  },
  {
    id: "auto-model",
    num: "2",
    title: "更省心：自动选择最合适的模型",
    desc: "根据你的需求，系统自动匹配最佳模型，不用自己再选择。",
    href: "/workspace?view=chat",
    cta: "体验 Auto 智能选模型",
    icon: BrainCircuit,
    tone: "indigo",
    previewTab: "chat",
  },
  {
    id: "multi-agent",
    num: "3",
    title: "更强大：多 Agent 协作与分身",
    desc: "支持多个 AI 智能体协同完成复杂任务，还可创建你的专属 AI 分身，高效处理日常工作。",
    href: "/agent-plaza",
    cta: "探索多 Agent 与分身广场",
    icon: Network,
    tone: "violet",
    previewTab: "chat",
  },
  {
    id: "news-and-mall",
    num: "4",
    title: "深度结合棱视资讯与棱创商城",
    desc: "深度结合「棱视资讯」与「棱创商城」，用自然语言获取全球资讯、行业分析，并实现自然语言购物、自动比价淘宝和京东，在 AI 中高效获取信息与好物。",
    href: "/workspace?view=mall",
    cta: "进入智能购物与比价",
    icon: ShoppingBag,
    tone: "teal",
    previewTab: "mall",
  },
  {
    id: "app-store",
    num: "5",
    title: "创造价值：自建应用商城",
    desc: "将你的创意和工具发布到应用商城，服务更多用户，并获得收益。",
    href: "/cases",
    cta: "逛逛应用商城与变现",
    icon: Store,
    tone: "amber",
    previewTab: "apps",
  },
];

const PREVIEW_TABS = [
  {
    id: "chat" as const,
    label: "对话",
    icon: MessageSquareText,
    placeholder: "帮我自动选最合适的模型，拆解今天的产品需求并分配多 Agent 协作...",
    samplePrompt:
      "我想做一个面向小店的会员预约与订单管理应用，支持手机端预约、自动统计每日客流，刷新页面数据不丢失。",
    href: "/workspace?view=chat",
    actionText: "打开智能对话",
  },
  {
    id: "news" as const,
    label: "资讯",
    icon: Newspaper,
    placeholder: "总结今天 AI 行业和科技数码最值得关注的 3 条全球快讯...",
    samplePrompt:
      "帮我整理今日全球科技与 AI 行业热点速览，按事件影响与商业机会输出结构化分析简报。",
    href: "/workspace?view=news",
    actionText: "进入棱视资讯",
  },
  {
    id: "mall" as const,
    label: "购物",
    icon: ShoppingBag,
    placeholder: "男士轻薄羽绒服，预算 300 元以内，对比棱创商城、京东和淘宝价格...",
    samplePrompt:
      "我想买一件男士轻薄羽绒服，预算 300 元以内，请帮我查棱创商城现货并对比京东和淘宝实时价格。",
    href: "/workspace?view=mall",
    actionText: "进入棱创商城",
  },
  {
    id: "apps" as const,
    label: "应用",
    icon: LayoutGrid,
    placeholder: "把我的创意做成完整 Web 应用，上架到应用商城服务更多用户并获得收益...",
    samplePrompt:
      "帮我做一个可上架变现的「AI 选题排期与内容灵感工具」，支持分类筛选、进度看板和本地持久化存储。",
    href: "/cases",
    actionText: "浏览应用商城",
  },
];

const QUICK_ENTRY_CARDS = [
  {
    title: "资讯阅读",
    sub: "棱视资讯",
    href: "/workspace?view=news",
    icon: Newspaper,
    tone: "blue" as const,
  },
  {
    title: "智能购物",
    sub: "棱创商城",
    href: "/workspace?view=mall",
    icon: ShoppingBag,
    tone: "orange" as const,
  },
  {
    title: "视频创作",
    sub: "Seedance AI",
    href: "/workspace?view=videos",
    icon: Clapperboard,
    tone: "violet" as const,
  },
  {
    title: "应用商城",
    sub: "发布与变现",
    href: "/cases",
    icon: LayoutGrid,
    tone: "teal" as const,
  },
];

export function FiveReasonsSection({ onChoose }: { onChoose: (prompt: string) => void }) {
  const [activeReason, setActiveReason] = useState<string>(REASONS[0].id);
  const [activeTab, setActiveTab] = useState<"chat" | "news" | "mall" | "apps">("chat");
  const [copiedWechat, setCopiedWechat] = useState(false);

  const currentTab = PREVIEW_TABS.find((t) => t.id === activeTab) ?? PREVIEW_TABS[0];

  async function copyWechat() {
    try {
      await navigator.clipboard.writeText("prism-ai999");
      setCopiedWechat(true);
      window.setTimeout(() => setCopiedWechat(false), 2200);
    } catch {
      setCopiedWechat(true);
      window.setTimeout(() => setCopiedWechat(false), 2200);
    }
  }

  return (
    <section id="reasons" className="mk-section mk-reasons" aria-labelledby="mk-reasons-title">
      <div className="mk-container">
        <div className="mk-reasons-head" data-reveal="">
          <div className="mk-reasons-meta">
            <div className="mk-eyebrow">
              <span lang="en">5 REASONS</span>
              <i aria-hidden="true">/</i>
              <span>一站式 AI 应用与内容平台</span>
            </div>
            <span className="mk-reasons-pill">
              <Check size={13} aria-hidden="true" />
              开发 · 资讯 · 购物 · 变现
            </span>
          </div>
          <h2 id="mk-reasons-title" className="mk-reasons-title">
            选择棱创AI的 <span className="mk-reasons-five">5</span> 大理由
          </h2>
          <p className="mk-reasons-sub">
            让 AI 更好用、更便宜、更高效，工作、学习、生活一站搞定
          </p>
        </div>

        <div className="mk-reasons-grid">
          <div className="mk-reasons-list">
            {REASONS.map((item) => {
              const Icon = item.icon;
              const isSelected = activeReason === item.id;
              return (
                <article
                  key={item.id}
                  className={`mk-reason-card${isSelected ? " is-active" : ""}`}
                  data-tone={item.tone}
                  data-reveal=""
                  onMouseEnter={() => {
                    setActiveReason(item.id);
                    setActiveTab(item.previewTab);
                  }}
                >
                  <div className="mk-reason-rail" aria-hidden="true">
                    <span className="mk-reason-num">0{item.num}</span>
                    <span className="mk-reason-icon">
                      <Icon size={18} />
                    </span>
                  </div>
                  <div className="mk-reason-body">
                    <h3>
                      <Link href={item.href} className="mk-reason-link">
                        {item.title}
                      </Link>
                    </h3>
                    <p>{item.desc}</p>
                    <span className="mk-reason-cta">
                      {item.cta} <ArrowUpRight size={13} aria-hidden="true" />
                    </span>
                  </div>
                </article>
              );
            })}
          </div>

          <aside className="mk-reasons-stage" aria-label="棱创AI 一站式工作台预览" data-reveal="">
            <div className="mk-stage-frame">
              <div className="mk-stage-topbar">
                <div className="mk-stage-brand">
                  <BrandMark className="mk-stage-mark" />
                  <strong>棱创AI</strong>
                </div>
                <div className="mk-stage-tabs" role="tablist" aria-label="工作台核心场景">
                  {PREVIEW_TABS.map((tab) => {
                    const TabIcon = tab.icon;
                    const active = tab.id === activeTab;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        className={`mk-stage-tab${active ? " is-active" : ""}`}
                        onClick={() => setActiveTab(tab.id)}
                      >
                        <TabIcon size={13} aria-hidden="true" />
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mk-stage-canvas">
                <p className="mk-stage-slogan">
                  用自然语言，让 AI 帮你
                  <br />
                  工作、阅读、购物和创作
                </p>

                <div className="mk-stage-prompt-box">
                  <span className="mk-stage-prompt-text">{currentTab.placeholder}</span>
                  <button
                    type="button"
                    className="mk-stage-send"
                    aria-label="试用这条自然语言需求"
                    title="填入输入框并体验"
                    onClick={() => onChoose(currentTab.samplePrompt)}
                  >
                    <ArrowUpRight size={16} aria-hidden="true" />
                  </button>
                </div>

                <div className="mk-stage-entries">
                  {QUICK_ENTRY_CARDS.map((card) => {
                    const CardIcon = card.icon;
                    return (
                      <Link
                        key={card.title}
                        href={card.href}
                        className="mk-stage-entry"
                        data-tone={card.tone}
                        prefetch={false}
                      >
                        <span className="mk-stage-entry-icon" aria-hidden="true">
                          <CardIcon size={20} />
                        </span>
                        <strong>{card.title}</strong>
                        <small>（{card.sub}）</small>
                      </Link>
                    );
                  })}
                </div>

                <div className="mk-stage-foot-hint">
                  <span>Auto 智能选模型 · 同域免登 · 后台多任务并行</span>
                  <Link href={currentTab.href} prefetch={false}>
                    {currentTab.actionText} <ArrowRight size={13} aria-hidden="true" />
                  </Link>
                </div>
              </div>
            </div>

            <div className="mk-reasons-cta-bar">
              <Link href="/workspace" className="mk-reasons-primary-btn" prefetch={false}>
                立即体验 <ArrowRight size={16} aria-hidden="true" />
              </Link>
              <button
                type="button"
                className="mk-reasons-wechat-btn"
                onClick={copyWechat}
                aria-label="复制咨询微信号 prism-ai999"
              >
                <span className="mk-wechat-dot" aria-hidden="true" />
                <span>
                  咨询微信：<strong>prism-ai999</strong>
                </span>
                <span className="mk-wechat-copy">
                  {copiedWechat ? (
                    <>
                      <Check size={13} aria-hidden="true" /> 已复制
                    </>
                  ) : (
                    <>
                      <Copy size={13} aria-hidden="true" /> 复制
                    </>
                  )}
                </span>
              </button>
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}
