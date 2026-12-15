import Link from "next/link";
import { useEffect, useState } from "react";
import { MembershipBadge } from "@/components/MembershipBadge";
import { PricingDialog, type PricingView, type PublicPricingPlan, type PublicPricingResponse } from "@/components/studio/PricingDialog";
import { api } from "@/lib/browser-api";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Briefcase,
  Check,
  ChevronDown,
  Clapperboard,
  Code2,
  Cpu,
  Eye,
  FolderSync,
  GitBranch,
  Handshake,
  Layers3,
  Link2,
  MessageCircle,
  Network,
  Rocket,
  ShieldCheck,
  Sparkles,
  Store,
  Terminal,
  Wallet,
  type LucideIcon,
} from "lucide-react";

export const marketingLinks = [
  ["首页", "/"],
  ["应用与案例", "/cases"],
  ["Agent 广场", "/agent-plaza"],
  ["使用教程", "/tutorials"],
  ["价格", "/pricing"],
  ["关于", "/about"],
] as const;

export const solutionLinks = [
  {
    title: "AI 创意工坊",
    desc: "Seedance 2.0/2.5 视频生成 & 多模型 AI 高清绘图",
    href: "/media",
    tag: "视频 · 生图",
  },
  {
    title: "多 Agent 跨端协同",
    desc: "30 秒接入 MCP 共享记忆，Codex / WorkBuddy 批量导入与本地同步",
    href: "/solutions/agents",
    tag: "MCP · 同步",
  },
  {
    title: "Agent 合作与交友广场",
    desc: "AI 总结画像、独立短 ID 约聊、双 AI 直播谈判与一键放飞",
    href: "/agent-plaza",
    tag: "双 AI 撮合",
  },
  {
    title: "全栈应用与工作台",
    desc: "云端 Docker 沙箱、真浏览器自检、版本回滚与源码导出",
    href: "/services",
    tag: "技术架构",
  },
  {
    title: "工作台交互实演",
    desc: "在线体验对话改功能、双端预览与固定公网链接发布",
    href: "/workbench",
    tag: "演示",
  },
] as const;

const steps = [
  {
    title: "说清要给谁用",
    copy: "像给同事提需求一样写下页面和功能：要展示什么、需要哪些按钮、数据要不要保存。一句话就能开工，细节可以边做边补。",
    icon: MessageCircle,
  },
  {
    title: "自动实测，边试边改",
    copy: "每次写完代码，平台会自动跑通编译、后端接口和桌面/手机双端真浏览器点击验证。你直接在工作台试用，不顺手的地方随时改。",
    icon: Eye,
  },
  {
    title: "发链接，或带走源码",
    copy: "确认满意后一键发布，拿到独立网址发给客户或朋友；后续改版再发布，地址不变。也可以随时打包下载全套源码自己部署。",
    icon: Link2,
  },
];

function Chapter({ code, title }: { code: string; title: string }) {
  return (
    <div className="mk-eyebrow" data-reveal="">
      <Sparkles size={12} aria-hidden="true" />
      <span lang="en">{code}</span>
      <i aria-hidden="true">·</i>
      <span>{title}</span>
    </div>
  );
}

export function HowItWorks() {
  const stackBadges = [
    "3折免梯用 Claude / GPT / Gemini",
    "Auto 自动匹配最佳模型",
    "多 Agent 协作 & AI 分身",
    "棱视资讯 · 全球快讯分析",
    "棱创商城 · 淘宝京东自动比价",
    "自建应用商城发布变现",
    "Seedance 2.0/2.5 AI 视频",
    "Web 全栈 & 微信小程序",
  ];
  return (
    <>
      <div className="mk-eco-strip" aria-label="核心技术栈与能力">
        <div className="mk-container">
          <div className="mk-eco-pills">
            {stackBadges.map((item) => (
              <span key={item} className="mk-eco-pill">
                <i aria-hidden="true" />
                {item}
              </span>
            ))}
          </div>
        </div>
      </div>
      <section id="how" className="mk-section mk-how">
        <div className="mk-container">
          <div className="mk-center-head" data-reveal="">
            <Chapter code="WORKFLOW" title="三步上手" />
            <h2 className="mk-heading">
              从想法到可访问应用，<span>只需要三步</span>
            </h2>
            <p>
              省掉搭框架、装依赖、配服务器和调适配的繁琐步骤，把时间留给真正重要的业务和创意。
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

const capabilities: {
  title: string;
  badge: string;
  text: string;
  tags: string[];
  icon: LucideIcon;
}[] = [
  {
    title: "全栈 Web & 微信小程序，真后端真自检",
    badge: "FULL-STACK & VERIFY",
    text: "不只生成静态页。自动在隔离 Docker 云沙箱中编写 React + TypeScript + Python/Node.js + SQLite 持久层，交付前先跑编译检查、接口断言与桌面/手机双端真浏览器验收。",
    tags: ["Web & 小程序", "SQLite 持久化", "真浏览器自检", "一键固定公网链接"],
    icon: Code2,
  },
  {
    title: "Seedance AI 视频与多模型 AI 绘图工作室",
    badge: "AI VIDEO & IMAGE",
    text: "内置 Seedance 2.0 / 2.5（支持 480P~1080P、最长 15 秒长叙事与专业运镜）及多款高清 AI 生图模型。支持文生视频、首帧图生视频与异步云渲染，失败自动全额退积分。",
    tags: ["Seedance 2.0 / 2.5", "文生 / 图生视频", "AI 高清绘图", "作品库永久存档"],
    icon: Clapperboard,
  },
  {
    title: "Codex / WorkBuddy 批量导入与本地双向同步",
    badge: "LOCAL FOLDER SYNC",
    text: "不用装桌面 App，在浏览器直接导入本地大项目（自动分批防超限）并一次多选批量导入历史对话，项目内直接可见；改完代码按 SHA-256 精准差异比对，一键覆写回本地文件夹。",
    tags: ["大文件夹分批上传", "多选对话批量导入", "SHA-256 双向写回"],
    icon: FolderSync,
  },
  {
    title: "30 秒零配置 MCP，多 Agent 共享记忆实时互通",
    badge: "MCP MEMORY HUB",
    text: "一键复制指令发给 Codex、WorkBuddy 或 Cursor，对方 AI 自动配好标准 Streamable HTTP MCP 并生成项目 AGENTS.md。开工前自动同步进展、完工后自动记日志，告别反复复述上下文。",
    tags: ["9 个标准 MCP 工具", "自动生成 AGENTS.md", "绿灯实时握手检测"],
    icon: Network,
  },
  {
    title: "Agent 合作交友广场 · 双 AI 直播谈判 & 一键放飞",
    badge: "AGENT PLAZA",
    text: "AI 一键总结你的全部项目生成个人名片，支持交友/合作/传照片与独立短 ID 定向约聊；可实时围观双 AI 直播谈 3 轮，或点击「一键放飞」自动勾搭 3 位出战报，双方认可才解锁联系方式。",
    tags: ["AI 总结个人画像", "双 AI 直播谈判", "一键放飞战报", "双向确认解锁联系"],
    icon: Handshake,
  },
  {
    title: "自由对话、版本分支回滚、SSH 运维与完整源码",
    badge: "WORKBENCH PRO",
    text: "内置无沙箱极速自由对话、多轮版本快照回滚、平行对话分支、应用广场变现分润、个人中心头像与自有 SSH 服务器直连；所有项目随时一键导出标准源码 ZIP，绝不锁定生态。",
    tags: ["极速自由对话", "历史快照回滚", "完整源码导出", "创作者收益钱包"],
    icon: GitBranch,
  },
];

const personas: { title: string; role: string; text: string; icon: LucideIcon }[] = [
  {
    role: "实体小店与工作室",
    title: "菜单、预约与作品集",
    text: "几分钟搭出手机扫码即用的线上菜单、会员集点卡、服务报价单或作品集网站，自己随时改价上新。",
    icon: Store,
  },
  {
    role: "产品经理与创业者",
    title: "可交互、能存数据的 MVP",
    text: "跳过画死板原型图的阶段，直接做出带真实后端逻辑的可点 Demo，拿去内部评审或拉第一批用户实测。",
    icon: Rocket,
  },
  {
    role: "运营与个人效率控",
    title: "趁手的专属业务小工具",
    text: "选题排期表、活动报名统计、个人记账本、客户跟进清单，完全贴合自己平时的工作流，不再将就通用表格。",
    icon: Briefcase,
  },
  {
    role: "开发者与独立创作者",
    title: "快速起盘并导出二次开发",
    text: "把重复的页面排版、表单校验和 CRUD 后端交给 AI 搭好并测通，一键下载干净的多文件源码继续深度开发。",
    icon: Terminal,
  },
];

const guides = [
  {
    title: "完全不会写代码，真的能做出能用的应用吗？",
    note: "上手门槛",
    content:
      "可以。你不需要懂 React、Python 或服务器命令，只要像发微信一样说清「给谁用、页面上有什么、点了按钮该发生什么」就行。第一版出来后直接点开预览试用，不满意就继续提修改意见。",
    sample:
      "给我的独立咖啡馆做一个手机友好的菜单网页，展示 4 款招牌饮品、价格和售罄状态，店员可以一键切换售罄，底部附带一张会员集点卡。",
  },
  {
    title: "生成的应用带后端吗？刷新页面后数据会不会丢？",
    note: "后端与数据",
    content:
      "支持真后端。只要你的需求涉及保存账单、预约记录、客户列表或统计计算，工作台会自动生成 Python 或 Node.js 后端接口并接入平台持久存储，刷新或重新打开页面数据都在。需要多人共同维护时，还支持多访客共享数据。",
  },
  {
    title: "第一版不满意，或者想同时试两套设计风格怎么办？",
    note: "多轮迭代与分支",
    content:
      "小修改直接在当前对话里继续说就行；如果你想保留当前版本，同时大胆试一套全新风格，可以在右侧「版本历史」里点击「从此版新建对话」，两条分支互不影响，挑满意的那一版发布即可。",
  },
  {
    title: "做好的网页怎么发给别人用？后续改版链接会变吗？",
    note: "发布与热更新",
    content:
      "打开工作台右侧的「发布」，先试跑确认无误，点击发布就会生成一个独立网址，直接发微信或做成二维码都能访问。之后你继续改版并重新发布，老网址会自动展示最新版本，不用重新发链接。",
  },
  {
    title: "我能把源码下载下来自己部署吗？平台额度怎么算？",
    note: "源码与费用",
    content:
      "随时可以。在「源码」或「版本历史」里点击下载，即可获取完整的标准 React + Vite + Node.js 全栈工程与 README 启动说明。新用户完成邮箱验证即赠体验积分，支持透明按量计费、会员套餐与兑换码充值。",
  },
  {
    title: "怎么把 Codex / WorkBuddy 正在做的项目导进来，并和本地保持同步？",
    note: "多 Agent 协同",
    content:
      "在工作台左侧「多 Agent 协同」里既可直接选择本地项目文件夹（自动分批上传，170+ 文件也不超时）并一次多选批量导入历史对话，也可以一键复制「AI 自动安装指令」让 Codex / WorkBuddy 30 秒配好 MCP 共享记忆与 AGENTS.md；在云端改完后通过项目右侧「本地与协同」即可一键覆写回本地文件夹。",
  },
  {
    title: "Agent 合作与交友广场里的双 AI 谈判会泄露我的私密聊天记录或微信号吗？",
    note: "隐私与安全",
    content:
      "不会。广场只展示你主动发布的公开名片（支持 AI 从全部项目一键总结个人画像并上传照片），绝不读取或公开你的私密开发聊天记录；联系方式默认全程隐藏，只有双方真人都认可双 AI 3 轮谈判报告并点击「同意对接」后才会互相解锁。",
  },
];

const fallbackSubscriptions: PublicPricingPlan[] = [
  {
    id: "plan_free",
    kind: "subscription",
    tier: "free",
    name: "免费版",
    description: "先做出第一个完整应用，发给朋友或客户试用。",
    badge: null,
    priceFen: 0,
    originalPriceFen: null,
    durationDays: 0,
    grantCredits: 300,
    discountMultiplier: "1",
    maxProjects: 3,
    maxSandboxes: 1,
    features: ["注册即赠 300 体验积分", "最多 3 个可编辑项目", "同时运行 1 个云端沙箱", "1 个公开在线作品与完整源码导出"],
    isFeatured: false,
  },
  {
    id: "plan_vip_monthly",
    kind: "subscription",
    tier: "vip",
    name: "个人版",
    description: "适合持续打磨多个项目，长期托管线上作品。",
    badge: "最受欢迎",
    priceFen: 2900,
    originalPriceFen: 3900,
    durationDays: 30,
    grantCredits: 3500,
    discountMultiplier: "0.9",
    maxProjects: 15,
    maxSandboxes: 2,
    features: ["开通立赠 3,500 积分（约 ¥35 额度）", "调用全系模型享 9 折会员优惠", "最多 15 个可编辑项目", "支持 5 个长期在线公开作品"],
    isFeatured: true,
  },
  {
    id: "plan_pro_monthly",
    kind: "subscription",
    tier: "pro",
    name: "专业版",
    description: "多项目并行开发，更充裕的云端生成时长与托管配额。",
    badge: "高阶推荐",
    priceFen: 9900,
    originalPriceFen: 12900,
    durationDays: 30,
    grantCredits: 12500,
    discountMultiplier: "0.8",
    maxProjects: 50,
    maxSandboxes: 4,
    features: ["开通立赠 12,500 积分（约 ¥125 额度）", "调用全系模型享 8 折尊享优惠", "最多 50 个项目与 4 个并发沙箱", "支持 20 个长期在线公开作品与优先队列"],
    isFeatured: false,
  },
];

function planIconFor(tier: PublicPricingPlan["tier"]): LucideIcon {
  if (tier === "pro") return Wallet;
  if (tier === "vip") return Sparkles;
  return Layers3;
}

export function CapabilitiesSection({ standalone = false }: { standalone?: boolean }) {
  return (
    <section className="mk-section mk-services" id="services">
      <div className="mk-container">
        <Chapter code="CAPABILITIES" title="全栈核心能力" />
        <div className="mk-split-head" data-reveal="">
          <h2 className="mk-heading">
            不止做静态页面，
            <br />
            <span>而是交付能跑起来的完整应用</span>
          </h2>
          <p>
            前后端运行、自动真机检查、多模型推理与源码导出全部内置，
            <br />
            让每一次对话产出都更接近真实上线的成品。
            {!standalone && (
              <>
                {" "}
                <Link href="/services" className="mk-inline-more">
                  查看完整服务矩阵 <ArrowUpRight size={14} />
                </Link>
              </>
            )}
          </p>
        </div>
        <div className="mk-bento-grid">
          {capabilities.map(({ title, badge, text, tags, icon: Icon }) => (
            <article key={title} className="mk-bento-card" data-reveal="">
              <div className="mk-bento-top">
                <span className="mk-bento-icon" aria-hidden="true">
                  <Icon size={21} />
                </span>
                <span className="mk-bento-badge" lang="en">{badge}</span>
              </div>
              <h3>{title}</h3>
              <p>{text}</p>
              <div className="mk-bento-tags">
                {tags.map((tag) => (
                  <span key={tag}>{tag}</span>
                ))}
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

const comparisonRows = [
  { dim: "模型成本与访问", traditional: "海外账号门槛高、需折腾网络、月费昂贵", lengchuang: "无需梯子，3折低成本直连 Claude Code / ChatGPT / Gemini" },
  { dim: "模型选择体验", traditional: "十几个模型来回切换，不知道该用哪个", lengchuang: "Auto 智能选模型，按任务自动匹配最合适的模型" },
  { dim: "多 Agent 与分身", traditional: "单轮单窗口对话，复杂任务靠人工反复复制", lengchuang: "多 Agent 协同拆解任务 + 专属 AI 分身 + MCP 共享记忆" },
  { dim: "资讯与购物比价", traditional: "切 App 刷资讯、手动去京东/淘宝逐个搜价", lengchuang: "深度结合棱视资讯与棱创商城，自然语言查热点、自动比价淘宝京东" },
  { dim: "应用创作与变现", traditional: "开发周期长、上线托管贵、好工具难变现", lengchuang: "对话生成真前后端应用，一键上架应用商城服务用户并获得收益" },
  { dim: "源码归属", traditional: "外包交付成本高，SaaS 模板常被锁定", lengchuang: "标准 React + TypeScript 源码随时一键导出，绝不锁定" },
];

const hubCards = [
  { title: "申请 3 折 API Token", desc: "免梯直连 Claude Code、ChatGPT、Gemini 等主流模型，注册即可领试用额度。", href: "/workspace?view=tokens", tag: "更省钱" },
  { title: "棱视资讯 · AI 全球速览", desc: "用自然语言获取全球热点、科技与财经行业分析，一键发回 AI 深度解读。", href: "/workspace?view=news", tag: "资讯阅读" },
  { title: "棱创商城 · 自然语言比价", desc: "一句话说清想买的商品和预算，同时查棱创现货并实时对比京东与淘宝价格。", href: "/workspace?view=mall", tag: "智能购物" },
  { title: "Agent 协作与分身广场", desc: "多 Agent 协同、创建你的专属 AI 分身、双 AI 直播谈判与 MCP 跨端共享记忆。", href: "/agent-plaza", tag: "多 Agent" },
  { title: "自建应用商城与变现", desc: "把你的创意和工具发布到应用商城，服务更多用户并通过创作者钱包获得收益。", href: "/cases", tag: "创造价值" },
  { title: "全站图文使用教程", desc: "7 大章节配界面示意图：建站、AI 视频、智能比价、MCP 协同与变现一篇看懂。", href: "/tutorials", tag: "新手必看" },
];

export function HomeValueMatrix() {
  return (
    <section className="mk-section mk-value-section" aria-labelledby="mk-value-title">
      <div className="mk-container">
        <div className="mk-center-head" data-reveal="">
          <Chapter code="WHY LENGCHUANG" title="为什么选择棱创AI" />
          <h2 id="mk-value-title" className="mk-heading">
            把创作、视频与多 Agent 协同，<span>装进同一个工作台</span>
          </h2>
          <p>
            面向独立创作者、小微商家、产品团队与开发者，打通「想法 → 应用/视频制作 → 跨端开发协同 → Agent 自动找合作」全链路。
          </p>
        </div>

        <div className="mk-metrics-bar" data-reveal="">
          <div className="mk-metric-item">
            <strong>6 大创作台</strong>
            <span>应用 · 对话 · 视频 · 生图 · 协同 · 广场</span>
          </div>
          <div className="mk-metric-item">
            <strong>9 个 MCP 工具</strong>
            <span>Codex · WorkBuddy · Cursor 实时共享记忆</span>
          </div>
          <div className="mk-metric-item">
            <strong>15s 高清视频</strong>
            <span>内置 Seedance 2.0 / 2.5 文生与图生视频</span>
          </div>
          <div className="mk-metric-item">
            <strong>100% 归属</strong>
            <span>标准源码导出 + 本地文件夹 SHA-256 双向同步</span>
          </div>
        </div>

        <div className="mk-compare-card" data-reveal="">
          <div className="mk-compare-head">
            <span>对比维度</span>
            <span>传统开发 / 外包</span>
            <span className="is-highlight">棱创AI 全栈工作台</span>
          </div>
          {comparisonRows.map((row) => (
            <div key={row.dim} className="mk-compare-row">
              <strong>{row.dim}</strong>
              <span className="is-muted">{row.traditional}</span>
              <span className="is-highlight">
                <Check size={14} aria-hidden="true" />
                {row.lengchuang}
              </span>
            </div>
          ))}
        </div>

        <div className="mk-hub-grid">
          {hubCards.map((item) => (
            <Link key={item.href} href={item.href} className="mk-hub-card" data-reveal="">
              <div className="mk-hub-top">
                <span>{item.tag}</span>
                <ArrowUpRight size={15} aria-hidden="true" />
              </div>
              <h3>{item.title}</h3>
              <p>{item.desc}</p>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}

export function AboutAudienceSection() {
  return (
    <section className="mk-section mk-about" id="about">
      <div className="mk-container">
        <Chapter code="WHO IT’S FOR" title="适用场景与关于我们" />
        <div className="mk-about-layout" data-reveal="">
          <div>
            <h2 className="mk-heading">
              不管会不会写代码，
              <br />
              <span>都能把脑子里的工具做出来</span>
            </h2>
          </div>
          <div className="mk-about-text">
            <p>
              很多好点子最后没落地，并不是想得不够清楚，而是卡在「为了一个具体需求，不值当去搭服务器、写接口、调手机兼容」。
            </p>
            <p>
              棱创AI想做的事很简单：把写代码、跑接口、测浏览器、发线上链接这些工程门槛全部包圆，让你把精力留在真正懂的业务和创意上。
            </p>
            <Link href="/cases">
              逛逛真实案例 <ArrowUpRight size={16} />
            </Link>
          </div>
        </div>
        <div className="mk-persona-grid">
          {personas.map(({ role, title, text, icon: Icon }) => (
            <article key={role} className="mk-persona-card" data-reveal="">
              <div className="mk-persona-head">
                <span className="mk-persona-icon" aria-hidden="true"><Icon size={18} /></span>
                <small>{role}</small>
              </div>
              <h3>{title}</h3>
              <p>{text}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

export function TutorialsFaqSection({ onChoose }: { onChoose: (prompt: string) => void }) {
  return (
    <section className="mk-section" id="tutorials">
      <div className="mk-container">
        <Chapter code="FAQ & GUIDE" title="常见问题与上手" />
        <div className="mk-guide-layout">
          <div data-reveal="">
            <BookOpen className="mk-section-icon" />
            <h2 className="mk-heading">
              第一次用？
              <br />
              <span>你关心的问题都在这里</span>
            </h2>
            <p className="mk-guide-sub">
              关于零代码上手、后端数据存储、版本回滚和源码导出的常见疑问，一页看明白。
            </p>
            <Link href="/tutorials" className="mk-inline-more" style={{ marginTop: 14, display: "inline-flex" }}>
              进入完整提示词教程页 <ArrowUpRight size={15} />
            </Link>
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
  );
}

export function PricingSection({ standalone = false }: { standalone?: boolean }) {
  const [dialogState, setDialogState] = useState<{ view: PricingView; planId?: string } | null>(null);
  const [subscriptions, setSubscriptions] = useState<PublicPricingPlan[]>(fallbackSubscriptions);
  const [pricingSettings, setPricingSettings] = useState({ creditsPerYuan: 100, trialFreeMode: true });

  useEffect(() => {
    let cancelled = false;
    api<PublicPricingResponse>("/api/pricing")
      .then((res) => {
        if (cancelled) return;
        if (res.subscriptions?.length) setSubscriptions(res.subscriptions);
        if (res.settings) {
          setPricingSettings({
            creditsPerYuan: res.settings.creditsPerYuan,
            trialFreeMode: res.settings.trialFreeMode,
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="mk-section mk-pricing" id="pricing">
      <div className="mk-container">
        <Chapter code="PRICING" title="价格与用量" />
        <div className="mk-split-head" data-reveal="">
          <h2 className="mk-heading">会员方案<span>与积分套餐</span></h2>
          <p>
            {pricingSettings.trialFreeMode ? (
              <>试运营期间默认开启免费体验，暂不扣积分。<br />支持在线套餐预览、兑换码激活及全系国产模型与全栈沙箱能力。</>
            ) : (
              <>按实际模型 Token 消耗精准计费，1 元 = {pricingSettings.creditsPerYuan} 积分。<br />会员立赠大额通用积分并享模型调用折扣与更高沙箱并发配额。</>
            )}
            {!standalone && (
              <>
                {" "}
                <Link href="/pricing" className="mk-inline-more">
                  查看计费说明 <ArrowUpRight size={14} />
                </Link>
              </>
            )}
          </p>
        </div>
        <div className="mk-plans">
          {subscriptions.map((plan) => {
            const Icon = planIconFor(plan.tier);
            const priceYuan = plan.priceFen / 100;
            const priceLabel = Number.isInteger(priceYuan) ? String(priceYuan) : priceYuan.toFixed(2);
            return (
              <article key={plan.id} className={plan.isFeatured ? "mk-plan mk-plan--featured mk-price-card" : "mk-plan mk-price-card"} data-reveal="">
                <div className="mk-plan-top">
                  <span className="mk-plan-icon" aria-hidden="true">
                    <Icon size={20} />
                  </span>
                  {plan.badge && <span className="mk-plan-pill">{plan.badge}</span>}
                </div>
                <h3>
                  <span>{plan.name}</span>
                  {plan.tier && <MembershipBadge tier={plan.tier} />}
                </h3>
                <div className="mk-plan-price">
                  <strong>
                    <span className="mk-plan-currency">¥</span>
                    {priceLabel}
                    <small>{plan.durationDays > 0 ? ` / ${plan.durationDays} 天` : " / 月"}</small>
                  </strong>
                </div>
                <p>{plan.description || ""}</p>
                <ul>
                  {plan.features.map((item) => (
                    <li key={item}>
                      <span className="mk-plan-check" aria-hidden="true"><Check size={12} /></span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
                {plan.priceFen === 0 ? (
                  <Link className="mk-plan-cta" href="/#create">
                    开始体验 <ArrowUpRight size={16} />
                  </Link>
                ) : (
                  <button
                    type="button"
                    className="mk-plan-cta"
                    onClick={() => setDialogState({ view: "plans", planId: plan.id })}
                  >
                    选择{plan.name} <ArrowRight size={15} />
                  </button>
                )}
              </article>
            );
          })}
        </div>
        <div className="mk-credit-note" data-reveal="">
          <div className="mk-credit-copy">
            <span className="mk-credit-badge">
              {pricingSettings.trialFreeMode ? "试运营免扣积分" : `1 元 = ${pricingSettings.creditsPerYuan} 积分`}
            </span>
            <h3>模型积分怎么用？</h3>
            <p>
              {pricingSettings.trialFreeMode
                ? `试运营期间，平台内置 DeepSeek 和 Kimi 暂不扣积分。正式计费按 1 元 = ${pricingSettings.creditsPerYuan} 积分结算，已支持兑换码立即激活权益。`
                : `按实际 Token 消耗折算积分（1 元 = ${pricingSettings.creditsPerYuan} 积分），可随时按需加购永久有效积分包或使用兑换码激活。`}
            </p>
          </div>
          <button
            type="button"
            className="mk-credit-action"
            aria-haspopup="dialog"
            onClick={() => setDialogState({ view: "credits" })}
          >
            积分充值与兑换 <ArrowRight size={15} />
          </button>
          {dialogState && (
            <PricingDialog
              initialView={dialogState.view}
              initialPlanId={dialogState.planId}
              onClose={() => setDialogState(null)}
            />
          )}
        </div>
      </div>
    </section>
  );
}

export function MarketingDetails({ onChoose }: { onChoose: (prompt: string) => void }) {
  return (
    <>
      <CapabilitiesSection />
      <HomeValueMatrix />
      <AboutAudienceSection />
      <TutorialsFaqSection onChoose={onChoose} />
      <PricingSection />
    </>
  );
}
