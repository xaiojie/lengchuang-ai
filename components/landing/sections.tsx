import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  Code2,
  Eye,
  Globe2,
  KeyRound,
  Layers3,
  Link2,
  MessageCircle,
  PanelsTopLeft,
  Wallet,
  type LucideIcon,
} from "lucide-react";

export const marketingLinks = [
  ["首页", "#top"],
  ["案例", "#cases"],
  ["服务", "#services"],
  ["工作台演示", "#workbench"],
  ["关于", "#about"],
  ["教程", "#tutorials"],
  ["价格", "#pricing"],
] as const;

const steps = [
  {
    title: "说出想法",
    copy: "写下给谁用、要做什么。菜单、报名表、作品集，都可以从一句话开始。",
    icon: MessageCircle,
  },
  { title: "边看边改", copy: "打开网页预览，试点按钮。想改颜色或加搜索，就在同一段对话里说。", icon: Eye },
  {
    title: "一键发布",
    copy: "满意后发布这一版，拿到独立链接。下次改好再发布，还是同一个地址。",
    icon: Link2,
  },
];

function Chapter({ code, title }: { code: string; title: string }) {
  return (
    <div className="mk-chapter">
      <span lang="en">{code}</span>
      <span>{title}</span>
    </div>
  );
}

export function HowItWorks() {
  const words = [
    "说出想法",
    "AI 帮你实现",
    "生意工具",
    "内容创作",
    "边看边改",
    "交互游戏",
    "一键发布",
    "下载源码",
  ];
  return (
    <>
      <div className="mk-marquee" aria-hidden="true">
        <div>
          {[0, 1].map((copy) => (
            <span key={copy}>
              {words.map((word) => (
                <b key={word}>
                  {word}
                  <i>✦</i>
                </b>
              ))}
            </span>
          ))}
        </div>
      </div>
      <section id="how" className="mk-section mk-how">
        <div className="mk-container">
          <Chapter code="01 / HOW IT WORKS" title="创作流程" />
          <div className="mk-split-head">
            <h2 className="mk-heading">
              说出想法，
              <br />
              <span>一起做出来。</span>
            </h2>
            <p>
              你熟悉自己的生意和生活。
              <br />
              让棱创AI把这些细节写进网页里。
            </p>
          </div>
          <div className="mk-step-grid">
            {steps.map(({ title, copy, icon: Icon }, i) => (
              <article key={title}>
                <div>
                  <small>0{i + 1}</small>
                  <Icon size={21} />
                </div>
                <h3>{title}</h3>
                <p>{copy}</p>
              </article>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}

const services: { title: string; text: string; icon: LucideIcon }[] = [
  {
    title: "对话开发",
    text: "把需求留给 AI，先做出能操作的第一版。下一句话可以接着改同一个项目。",
    icon: MessageCircle,
  },
  {
    title: "运行与预览",
    text: "在工作台打开真实网页，核对布局、输入框和按钮，随时查看当前源码。",
    icon: PanelsTopLeft,
  },
  {
    title: "发布与版本",
    text: "把满意的版本放到独立网址。新版先在工作台试，发布后才会替换读者看到的内容。",
    icon: Globe2,
  },
  {
    title: "源码交付",
    text: "把生成的网页源码带走，在自己的电脑上打开，也可以放到自己的静态网站空间。",
    icon: Code2,
  },
];
const guides = [
  {
    title: "怎样让 AI 做出第一版？",
    note: "从零开始",
    content:
      "用一句话说明使用者和他们要完成的事，再列出页面必需的内容。比如做一张店内菜单，告诉它菜品名称、价格和售罄状态就够了。",
    sample:
      "给我的咖啡馆做一个菜单网页，列出 4 种饮品、价格和售罄状态。顾客用手机浏览，店员可以切换售罄状态。",
  },
  {
    title: "怎样在预览旁继续改？",
    note: "多轮修改",
    content:
      "先在预览里试一次实际操作。回到左侧对话，说清要改哪个位置、希望怎样变化。例如「保留菜单和价格，在顶部加一个只看有货的开关」。",
  },
  {
    title: "怎样发布和更新同一个网址？",
    note: "发布网页",
    content:
      "打开工作台右侧的「发布」，先试跑当前版本，确认后发布。复制作品链接即可打开成品。以后接着修改，再发布一次，链接会指向新版本。本机运行时，链接在本机访问。",
  },
  {
    title: "怎样带走自己做好的网页？",
    note: "下载源码",
    content:
      "在「源码」中查看当前网页，下载后解压，用浏览器打开 index.html。单文件网页里的样式和交互会随源码一起保存。",
  },
];
export function MarketingDetails({ onChoose }: { onChoose: (prompt: string) => void }) {
  return (
    <>
      <section className="mk-section mk-services" id="services">
        <div className="mk-container">
          <Chapter code="04 / SERVICES" title="服务项目" />
          <div className="mk-split-head">
            <h2 className="mk-heading">
              一个工作台，
              <br />
              <span>从开发到交付。</span>
            </h2>
            <p>
              把写需求、试用和发布放在一起，
              <br />
              每一次修改都有地方接着做。
            </p>
          </div>
          <div className="mk-service-grid">
            {services.map(({ title, text, icon: Icon }) => (
              <article key={title}>
                <Icon size={24} />
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>
      <section className="mk-section mk-about" id="about">
        <div className="mk-container">
          <Chapter code="05 / ABOUT" title="关于棱创AI" />
          <div className="mk-about-layout">
            <div>
              <h2 className="mk-heading">
                好用的小工具，
                <br />
                <span>常从小事开始。</span>
              </h2>
            </div>
            <div className="mk-about-text">
              <p>
                一位店主想给熟客记下偏爱的口味，一名摄影师想把新作品排成一页。知道它该怎么用的人，往往也是最适合决定它怎么做的人。
              </p>
              <p>
                棱创AI是为这些具体想法做的 Web 创作工作台。你描述使用场景，AI
                写网页，你在旁边试。项目、对话和每次发布，都可以回来继续。
              </p>
              <a href="#cases">
                看看能做什么 <ArrowUpRight size={16} />
              </a>
            </div>
          </div>
        </div>
      </section>
      <section className="mk-section" id="tutorials">
        <div className="mk-container">
          <Chapter code="06 / FIELD GUIDE" title="使用教程" />
          <div className="mk-guide-layout">
            <div>
              <BookOpen className="mk-section-icon" />
              <h2 className="mk-heading">
                第一次做网页，
                <br />
                <span>从这里开始。</span>
              </h2>
            </div>
            <div className="mk-guides">
              {guides.map(({ title, note, content, sample }, i) => (
                <details key={title} open={i === 0}>
                  <summary>
                    <span>
                      <small>{note}</small>
                      {title}
                    </span>
                    <ChevronDown size={19} />
                  </summary>
                  <p>{content}</p>
                  {sample && (
                    <button type="button" className="mk-text-link" onClick={() => onChoose(sample)}>
                      用这条需求试试 <ArrowRight size={15} />
                    </button>
                  )}
                </details>
              ))}
            </div>
          </div>
        </div>
      </section>
      <section className="mk-section mk-pricing" id="pricing">
        <div className="mk-container">
          <Chapter code="07 / PRICING" title="价格与用量" />
          <div className="mk-split-head">
            <h2 className="mk-heading">
              选择适合你的
              <br />
              <span>模型用法。</span>
            </h2>
            <p>
              开发、预览和源码下载在本机体验版开放。
              <br />
              生成网页时，费用取决于所用模型和对话长度。
            </p>
          </div>
          <div className="mk-plans">
            <article>
              <Layers3 />
              <h3>本机体验</h3>
              <strong>
                ¥0<small> / 软件使用</small>
              </strong>
              <p>适合先做出第一个网页。</p>
              <ul>
                <li>
                  <Check />
                  项目对话与实时预览
                </li>
                <li>
                  <Check />
                  本机发布与源码下载
                </li>
              </ul>
              <a href="#create">
                开始体验 <ArrowUpRight size={16} />
              </a>
            </article>
            <article>
              <KeyRound />
              <h3>自带密钥</h3>
              <strong>按模型用量</strong>
              <p>模型调用从你自己的服务商账户扣费。</p>
              <ul>
                <li>
                  <Check />
                  在个人中心管理密钥
                </li>
                <li>
                  <Check />
                  当前可使用 DeepSeek
                </li>
              </ul>
              <a href="/workspace?view=profile">
                管理模型密钥 <ArrowUpRight size={16} />
              </a>
            </article>
            <article>
              <Wallet />
              <h3>平台余额</h3>
              <strong>正式版开放</strong>
              <p>计划用一份余额选择不同模型。</p>
              <ul>
                <li>
                  <Check />
                  计划支持 DeepSeek、GPT、Kimi、GLM
                </li>
                <li>
                  <Check />
                  单价与充值规则将在开放时公布
                </li>
              </ul>
              <span className="mk-plan-status">充值筹备中</span>
            </article>
          </div>
        </div>
      </section>
    </>
  );
}
