import { ArrowUpRight, CalendarDays, ChartColumn, Grid2X2, LayoutDashboard, List, Mountain, Wallet } from "lucide-react";

const examples = [
  {
    id: "travel",
    title: "山野旅行手记",
    type: "旅行网站",
    short: "旅行手记",
    icon: Mountain,
    prompt: "做一个叫「山野手记」的旅行网站。用山林照片和路线卡片展示川西的徒步路线，标出每条路线的难度、用时和出发地点。整体用松绿色和米白色，像一本安静的旅行杂志。",
  },
  {
    id: "market",
    title: "周末创意市集",
    type: "活动页面",
    short: "活动页面",
    icon: CalendarDays,
    prompt: "为「周末创意市集」做一个活动页。用橙色和奶油黄搭配海报式排版，展示举办时间、地点、摊主名单和两天的日程，在首页放一个醒目的报名入口。",
  },
  {
    id: "finance",
    title: "个人收支看板",
    type: "数据工具",
    short: "收支看板",
    icon: ChartColumn,
    prompt: "做一个个人收支看板，分别显示本月收入、支出和结余。用柱状图展示每周支出，在下方列出最近的账目。使用浅紫色，支持选择月份查看记录。",
  },
] as const;

type ExamplePicker = (prompt: string, scrollToComposer: boolean) => void;

export function PromptSuggestions({ onChoose, disabled }: { onChoose: ExamplePicker; disabled: boolean }) {
  return (
    <div className="lc-suggestions" aria-label="提示词示例">
      <span className="lc-suggestions-label">试试看</span>
      {examples.map(({ id, short, prompt, icon: Icon }) => (
        <button key={id} type="button" onClick={() => onChoose(prompt, false)} disabled={disabled}>
          <Icon aria-hidden="true" size={14} strokeWidth={1.7} />
          {short}
        </button>
      ))}
    </div>
  );
}

function MountainPreview() {
  return (
    <div className="lc-visual lc-travel" aria-hidden="true">
      <div className="lc-travel-page lc-mini-page">
        <div className="lc-travel-nav"><b><Mountain />山野手记</b><span>目的地　·　徒步路线　·　关于</span></div>
        <div className="lc-travel-hero">
          <strong>去山野，<br />慢下来。</strong>
          <span>探索徒步路线 <ArrowUpRight /></span>
        </div>
        <div className="lc-travel-bottom"><b>本季路线</b><span>川西 · 贡嘎山</span></div>
      </div>
    </div>
  );
}

function MarketPreview() {
  return (
    <div className="lc-visual lc-market" aria-hidden="true">
      <div className="lc-market-page lc-mini-page">
        <div className="lc-market-nav"><b>间奏市集<span>✳</span></b><span>活动日程　　摊主名单</span></div>
        <div className="lc-market-poster">
          <div className="lc-market-copy"><span>11.28 — 11.29</span><strong>周末<br />创意市集</strong><i>查看日程 ↗</i></div>
          <div className="lc-market-art">
            <div className="lc-market-rings">
              {Array.from({ length: 13 }, (_, index) => (
                <i key={index} style={{ left: `${index * 2.25}%`, transform: `rotate(${-37 + index * 3.1}deg)` }} />
              ))}
            </div>
            <span>✳</span>
          </div>
        </div>
        <div className="lc-market-bottom"><span>本周摊主</span><span>手作　/　印刷　/　咖啡</span></div>
      </div>
    </div>
  );
}

const spending = [45, 32, 61, 46, 76, 54, 43, 68, 51, 86, 56, 72, 48, 93];

function FinancePreview() {
  return (
    <div className="lc-visual lc-finance" aria-hidden="true">
      <div className="lc-finance-page lc-mini-page">
        <div className="lc-finance-sidebar">
          <b><Wallet />晴账</b>
          <span className="lc-finance-current"><LayoutDashboard />总览</span>
          <span><List />账目</span><span><Grid2X2 />分类</span>
        </div>
        <div className="lc-finance-main">
          <div className="lc-finance-heading"><strong>收支概览</strong><span>11 月 ▾</span></div>
          <div className="lc-finance-amounts">
            <div><span>本月收入</span><b>¥ 8,720</b></div>
            <div><span>本月支出</span><b>¥ 3,260</b></div>
          </div>
          <div className="lc-finance-chart">
            <b>支出趋势</b>
            <div>{spending.map((height, index) => <i key={index} style={{ height: `${height}%` }} />)}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

const previews = { travel: MountainPreview, market: MarketPreview, finance: FinancePreview };

export function ExampleGallery({ onChoose, disabled }: { onChoose: ExamplePicker; disabled: boolean }) {
  return (
    <section className="lc-examples lc-container" id="inspiration" aria-labelledby="lc-examples-title">
      <div className="lc-section-heading">
        <h2 id="lc-examples-title">灵感示例</h2>
        <p>选一个示例，把它改成你自己的需求。</p>
      </div>
      <div className="lc-example-grid">
        {examples.map(({ id, title, type, prompt }) => {
          const Preview = previews[id];
          return (
            <button key={id} type="button" className="lc-example" disabled={disabled}
              onClick={() => onChoose(prompt, true)} aria-label={`使用「${title}」示例`}>
              <Preview />
              <span className="lc-example-caption">
                <span><strong>{title}</strong><small>{type}</small></span>
                <span className="lc-card-arrow"><ArrowUpRight aria-hidden="true" size={17} /></span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
