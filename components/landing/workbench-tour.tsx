"use client";

import { ArrowUpRight, Check, Coffee, FolderOpen, Globe, MessageSquareText, Monitor, Plus, RotateCcw } from "lucide-react";
import { useState } from "react";
import "./workbench-tour.css";

const features = [
  { icon: MessageSquareText, title: "左边提修改，右边立刻见效", detail: "换配色、加筛选、补一个后端统计接口，全在同一段对话里自然接续。" },
  { icon: Monitor, title: "桌面与手机同步看效果", detail: "支持随时切换宽屏与窄屏预览，手机浏览器也能顺畅操作和调试。" },
  { icon: FolderOpen, title: "多分支试方案，随时回来接着改", detail: "项目、历史版本与多条对话全部云端保留，想试新点子不用怕改坏原版。" },
];

function CoffeeMenu({ hasStampCard }: { hasStampCard: boolean }) {
  return (
    <div className="wt-shop">
      <div className="wt-shop-nav">
        <span className="wt-shop-wordmark"><Coffee aria-hidden="true" />转角咖啡</span>
        <span>到店自取</span>
      </div>
      <div className="wt-shop-cover">
        <small>CORNER COFFEE</small>
        <strong>下一杯，<br />在转角见。</strong>
      </div>
      {hasStampCard && (
        <div className="wt-stamp-card">
          <div><strong>会员集点卡</strong><span>3 / 6</span></div>
          <div className="wt-stamps" aria-hidden="true">
            {[1, 2, 3, 4, 5, 6].map((point) => <i key={point} data-collected={point <= 3}>{point <= 3 && <Check />}</i>)}
          </div>
          <small>集满 6 杯，下杯我们请。</small>
        </div>
      )}
      <div className="wt-shop-menu">
        <small>TODAY’S MENU</small>
        <strong>今日咖啡</strong>
        <div className="wt-shop-item"><span><b>招牌拿铁</b><small>浓缩咖啡 · 鲜奶</small></span><em>¥28</em></div>
        <div className="wt-shop-item"><span><b>桂花冷萃</b><small>桂花 · 冷萃咖啡</small></span><em>¥26</em></div>
      </div>
      <div className="wt-shop-hours"><span>营业时间</span><b>09:00 – 18:00</b></div>
    </div>
  );
}

function WorkbenchDemo() {
  const [hasStampCard, setHasStampCard] = useState(false);

  return (
    <div className="wt-demo" role="group" aria-label="转角咖啡工作台操作示例">
      <div className="wt-browser">
        <div className="wt-browser-bar">
          <div className="wt-browser-dots" aria-hidden="true"><i /><i /><i /></div>
          <span><Globe aria-hidden="true" />棱创AI · 操作示例</span>
        </div>
        <div className="wt-browser-content">
          <div className="wt-chat">
            <p className="wt-question">{hasStampCard ? "菜单上方加张集点卡，集满 6 杯换一杯。" : "给转角咖啡做个网页，放上今天的菜单。"}</p>
            <p className="wt-answer" role="status">{hasStampCard ? "集点卡已放在菜单上方，宽屏和窄屏都能看到。" : "菜单做好了。要不要给熟客加张集点卡？"}</p>
            <button className="wt-demo-action" type="button" aria-controls="wt-coffee-preview" onClick={() => setHasStampCard((visible) => !visible)}>
              {hasStampCard ? <RotateCcw aria-hidden="true" /> : <Plus aria-hidden="true" />}
              {hasStampCard ? "还原菜单" : "加张集点卡"}
            </button>
          </div>
          <div className="wt-wide-preview" id="wt-coffee-preview" role="img"
            aria-label={`转角咖啡的网页预览。${hasStampCard ? "会员集点卡已集 3 杯，集满 6 杯可换一杯。" : ""}今日菜单有招牌拿铁 28 元、桂花冷萃 26 元。`}>
            <CoffeeMenu hasStampCard={hasStampCard} />
          </div>
        </div>
      </div>
      <div className="wt-narrow-preview" aria-hidden="true">
        <div className="wt-narrow-bar"><Globe />窄屏网页</div>
        <CoffeeMenu hasStampCard={hasStampCard} />
      </div>
    </div>
  );
}

export function WorkbenchTour() {
  return (
    <section id="workbench" className="wt-section" aria-labelledby="wt-title">
      <div className="mk-container">
        <div className="mk-chapter"><span lang="en">03 / WEB WORKSPACE</span><span>Web 工作台</span></div>
        <div className="wt-layout">
          <div className="wt-copy">
            <p className="wt-edition"><i aria-hidden="true" />网页版工作台</p>
            <h2 id="wt-title" className="mk-heading">边聊边改，所见即所得</h2>
            <p className="wt-intro">点一下右侧演示里的「加张集点卡」，<br />直接感受一句需求如何同步更新桌面与手机预览。</p>
            <a href="/workspace" className="wt-open"><Globe aria-hidden="true" />进入 Web 工作台<ArrowUpRight aria-hidden="true" /></a>
            <p className="wt-access-note">免登录即可先试用，满意后再绑定账号永久保存。</p>
            <ul className="wt-features">
              {features.map(({ icon: Icon, title, detail }) => (
                <li key={title}><Icon aria-hidden="true" /><div><strong>{title}</strong><p>{detail}</p></div></li>
              ))}
            </ul>
          </div>
          <WorkbenchDemo />
        </div>
      </div>
    </section>
  );
}
