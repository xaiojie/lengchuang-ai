"use client";

import Link from "next/link";
import {
  ArrowUpRight,
  Check,
  Coffee,
  Globe,
  MessageSquareText,
  Monitor,
  Plus,
  Rocket,
  RotateCcw,
  Smartphone,
} from "lucide-react";
import { useState } from "react";
import "./workbench-tour.css";

type StageTab = "chat" | "responsive" | "publish";

const stageTabs: { id: StageTab; label: string; desc: string; icon: typeof MessageSquareText }[] = [
  {
    id: "chat",
    label: "对话改功能",
    desc: "一句中文加组件或改样式，右侧预览毫秒级更新",
    icon: MessageSquareText,
  },
  {
    id: "responsive",
    label: "桌面 / 手机实时切换",
    desc: "工作台内置双端视口，随时检查窄屏排版",
    icon: Smartphone,
  },
  {
    id: "publish",
    label: "一键发布固定链接",
    desc: "自动构建全栈容器，拿到可分享的独立公网网址",
    icon: Rocket,
  },
];

function CoffeeMenu({ hasStampCard }: { hasStampCard: boolean }) {
  return (
    <div className="wt-shop">
      <div className="wt-shop-nav">
        <span className="wt-shop-wordmark">
          <Coffee aria-hidden="true" />
          转角咖啡
        </span>
        <span>到店自取</span>
      </div>
      <div className="wt-shop-cover">
        <small>CORNER COFFEE</small>
        <strong>
          下一杯，
          <br />
          在转角见。
        </strong>
      </div>
      {hasStampCard && (
        <div className="wt-stamp-card">
          <div>
            <strong>会员集点卡</strong>
            <span>3 / 6</span>
          </div>
          <div className="wt-stamps" aria-hidden="true">
            {[1, 2, 3, 4, 5, 6].map((point) => (
              <i key={point} data-collected={point <= 3}>
                {point <= 3 && <Check />}
              </i>
            ))}
          </div>
          <small>集满 6 杯，下杯我们请。</small>
        </div>
      )}
      <div className="wt-shop-menu">
        <small>TODAY’S MENU</small>
        <strong>今日咖啡</strong>
        <div className="wt-shop-item">
          <span>
            <b>招牌拿铁</b>
            <small>浓缩咖啡 · 鲜奶</small>
          </span>
          <em>¥28</em>
        </div>
        <div className="wt-shop-item">
          <span>
            <b>桂花冷萃</b>
            <small>桂花 · 冷萃咖啡</small>
          </span>
          <em>¥26</em>
        </div>
      </div>
      <div className="wt-shop-hours">
        <span>营业时间</span>
        <b>09:00 – 18:00</b>
      </div>
    </div>
  );
}

export function WorkbenchTour() {
  const [activeTab, setActiveTab] = useState<StageTab>("chat");
  const [hasStampCard, setHasStampCard] = useState(true);
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");

  function selectTab(tab: StageTab) {
    setActiveTab(tab);
    if (tab === "chat") {
      setViewport("desktop");
      setHasStampCard(true);
    } else if (tab === "responsive") {
      setViewport("mobile");
      setHasStampCard(true);
    } else {
      setViewport("desktop");
      setHasStampCard(true);
    }
  }

  return (
    <section id="workbench" className="wt-section" aria-labelledby="wt-title">
      <div className="mk-container">
        <div className="mk-center-head" data-reveal="">
          <span className="mk-eyebrow">
            <span lang="en">WEB WORKSPACE</span>
            <i aria-hidden="true">/</i>
            <span>交互工作台</span>
          </span>
          <h2 id="wt-title" className="mk-heading">
            边聊边改，<span>所见即所得</span>
          </h2>
          <p>
            无需本地配置环境，左边用中文提需求，右边实时运行完整前后端应用。点击下方场景标签，亲自感受工作台操作流。
          </p>
        </div>

        <div className="wt-tabs" role="tablist" aria-label="工作台核心体验切换" data-reveal="">
          {stageTabs.map(({ id, label, desc, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`wt-tab${active ? " is-active" : ""}`}
                onClick={() => selectTab(id)}
              >
                <span className="wt-tab-icon">
                  <Icon size={16} aria-hidden="true" />
                </span>
                <span className="wt-tab-text">
                  <strong>{label}</strong>
                  <small>{desc}</small>
                </span>
              </button>
            );
          })}
        </div>

        <div className="wt-stage-shell" role="group" aria-label="转角咖啡工作台全宽交互演示">
          <div className="wt-browser">
            <div className="wt-browser-bar">
              <div className="wt-browser-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </div>
              <div className="wt-url-pill">
                <Globe size={13} aria-hidden="true" />
                <span>
                  {activeTab === "publish"
                    ? "https://lengchuang.papaclaoud.top/p/corner-coffee"
                    : "lengchuang.ai / workspace / 转角咖啡"}
                </span>
                {activeTab === "publish" && <em className="wt-live-dot">已上线 · HTTP 200</em>}
              </div>
              <div className="wt-viewport-switch" role="group" aria-label="切换预览视口">
                <button
                  type="button"
                  aria-pressed={viewport === "desktop"}
                  onClick={() => setViewport("desktop")}
                  title="桌面视图"
                >
                  <Monitor size={14} aria-hidden="true" />
                  <span>桌面</span>
                </button>
                <button
                  type="button"
                  aria-pressed={viewport === "mobile"}
                  onClick={() => setViewport("mobile")}
                  title="手机视图"
                >
                  <Smartphone size={14} aria-hidden="true" />
                  <span>手机</span>
                </button>
              </div>
            </div>

            <div className="wt-browser-content">
              <div className="wt-chat">
                <div className="wt-chat-header">
                  <span>AI 全栈对话</span>
                  <small>DeepSeek V4.1 · 云沙箱运行中</small>
                </div>
                <div className="wt-chat-feed">
                  <p className="wt-question">给转角咖啡做个网页，放上今天的菜单，支持手机浏览。</p>
                  <p className="wt-answer">菜单与门店信息已生成完毕，并自动通过桌面与窄屏渲染检查。</p>
                  {hasStampCard && (
                    <>
                      <p className="wt-question">菜单上方加张会员集点卡，集满 6 杯换一杯。</p>
                      <p className="wt-answer" role="status">
                        已在菜单上方加入交互式会员集点卡，宽屏与手机端同步生效。
                      </p>
                    </>
                  )}
                  {activeTab === "publish" && (
                    <div className="wt-publish-toast">
                      <Check size={14} aria-hidden="true" />
                      <span>已打包构建并发布到独立公网链接，后续改版地址不变。</span>
                    </div>
                  )}
                </div>
                <div className="wt-chat-actions">
                  <button
                    className="wt-demo-action"
                    type="button"
                    aria-controls="wt-coffee-preview"
                    onClick={() => setHasStampCard((visible) => !visible)}
                  >
                    {hasStampCard ? <RotateCcw size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
                    {hasStampCard ? "试着移除集点卡" : "试着加张集点卡"}
                  </button>
                  <Link href="/workspace" prefetch={false} className="wt-open-inline">
                    进入工作台 <ArrowUpRight size={14} aria-hidden="true" />
                  </Link>
                </div>
              </div>

              <div className="wt-preview-canvas">
                <div
                  className={`wt-preview-frame${viewport === "mobile" ? " is-mobile" : ""}`}
                  id="wt-coffee-preview"
                  role="img"
                  aria-label={`转角咖啡的网页预览。${hasStampCard ? "会员集点卡已集 3 杯，集满 6 杯可换一杯。" : ""}今日菜单有招牌拿铁 28 元、桂花冷萃 26 元。`}
                >
                  <CoffeeMenu hasStampCard={hasStampCard} />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
