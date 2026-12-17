import type { PlatformDatabase } from "@/db";
import type { UploadedAttachmentInput } from "@/lib/agent/attachments";
import type { Provider, ReasoningEffort } from "@/lib/models";
import { getCommercialConfig } from "@/lib/platform/commercial-config";
import { fetchPrismNewsDigest, type PrismNewsDigest } from "@/lib/platform/prism-news";
import {
  cleanShoppingKeyword,
  compareShoppingAcrossPlatforms,
  ruleParseShoppingIntent,
  type ShoppingCompareResult,
} from "@/lib/platform/shopping-search";

export type AutoRouteIntent =
  | "shopping"
  | "news"
  | "video"
  | "image"
  | "coding"
  | "multi_agent"
  | "reasoning"
  | "general";

export interface AutoRouteCandidate {
  provider: Provider;
  model: string;
  reasoningEffort: ReasoningEffort | null;
}

export interface AutoRouteDecision {
  intent: AutoRouteIntent;
  intentLabel: string;
  reason: string;
  provider: Provider;
  model: string;
  reasoningEffort: ReasoningEffort | null;
  autoSelected: boolean;
  agentsDispatched: string[];
  fallbackCandidates?: AutoRouteCandidate[];
}

export interface MultiAgentSubtaskResult {
  id: string;
  agentName: string;
  role: string;
  status: "done" | "degraded";
  durationMs: number;
  summary: string;
}

export type LcCardPayload =
  | {
      type: "shopping_compare";
      data: ShoppingCompareResult;
    }
  | {
      type: "news_digest";
      data: PrismNewsDigest;
    }
  | {
      type: "multi_agent_plan";
      data: {
        coordinator: string;
        goal: string;
        subtasks: MultiAgentSubtaskResult[];
      };
    }
  | {
      type: "action_handoff";
      data: {
        kind: "video" | "image" | "app" | "mall" | "news" | "tokens";
        title: string;
        description: string;
        ctaLabel: string;
        href: string;
        prefillPrompt?: string;
      };
    };

export interface OrchestrationContext {
  decision: AutoRouteDecision;
  systemAddendum: string;
  cards: LcCardPayload[];
}

const COMPLAINT_OR_NEGATION_RE =
  /(为什么|为啥|怎么).{0,24}(加了|出现|返回|输出|带了|附带).{0,24}(新闻|资讯|商城|商品|比价|卡片|不相干|无关)|(不要|别再|别加|关闭|去掉|取消).{0,16}(新闻|资讯|商城|商品|比价|卡片|多\s*agent)/i;

// Require explicit shopping / compare / purchase action intent (never trigger on stray nouns like "商品/价格/商城/键盘" inside legal/patent/tech docs)
const SHOPPING_RE =
  /(想买|要买|帮我买|买一件|买个|买一台|买款|求推荐.{0,8}(买|入手)|比价|四平台|京东.{0,12}淘宝|淘宝.{0,12}(京东|拼多多)|查.{0,8}棱创商城|去棱创商城|帮我挑一款|推荐几款.{0,12}(买|送礼|性价比)|多少钱能买|哪里买便宜)/i;

// Require explicit news/digest query intent (never trigger on stray mentions of "新闻/热点/资讯" inside analysis or complaints)
const NEWS_RE =
  /(今日|今天|最新|近期|实时|看看|查一下|查一查|汇总|速览|早报|晚报).{0,10}(棱视资讯|新闻|资讯|热点|头条|大事|行业动态|财经新闻|科技新闻|国际局势)|(打开|查|看|刷).{0,6}棱视资讯/i;

const VIDEO_RE =
  /(生成.{0,8}视频|做.{0,6}视频|拍.{0,6}视频|短视频脚本|带货视频|图生视频|文生视频|seedance|minimax.{0,6}视频|海螺视频|15秒.{0,6}视频|10秒.{0,6}视频)/i;

const IMAGE_RE =
  /(画一张|生成.{0,6}(图片|海报|插画|封面)|设计.{0,6}海报|做个.{0,6}logo|帮我画|ai\s*生图|头像设计)/i;

const CODING_RE =
  /(做个网站|做一个.{0,10}网站|帮我开发.{0,12}(应用|系统|网站|小程序)|搭建.{0,10}(网站|系统|后台)|写个.{0,8}小程序|生成.{0,8}(全栈应用|网页应用|小程序))/i;

// Require explicit multi-agent orchestration intent (NEVER match plain domain words like "协同作用" / "并行处理" / "分工")
const MULTI_AGENT_RE =
  /(启动.{0,6}多\s*agent|多\s*agent.{0,8}(协同|并行|分工|调研)|orca.{0,8}(协同|并行|编排)|多智能体.{0,8}(协同|并行|分工))/i;

const REASONING_RE =
  /(架构设计|深度分析|全面评估|排查.{0,8}报错|根因|商业计划|PRD|需求拆解|对比分析|策略规划|推导|算法|专利|权利要求|复审|审查意见|合同审查|法律分析)/i;

const INTENT_LABELS: Record<AutoRouteIntent, string> = {
  shopping: "AI 购物比价",
  news: "棱视资讯速览",
  video: "AI 视频导演",
  image: "AI 视觉设计",
  coding: "应用开发策划",
  multi_agent: "多 Agent 协同编排",
  reasoning: "深度推理分析",
  general: "智能快速问答",
};

export function extractShoppingQuery(prompt: string): string {
  const parsed = ruleParseShoppingIntent(prompt);
  if (parsed.keyword && parsed.keyword.length >= 2) {
    return parsed.keyword.slice(0, 42);
  }
  const cleaned = cleanShoppingKeyword(prompt);
  return (cleaned || prompt.trim()).slice(0, 42);
}

export function classifyIntent(
  prompt: string,
  attachments: UploadedAttachmentInput[] = [],
): { intent: AutoRouteIntent; subIntents: AutoRouteIntent[] } {
  const trimmed = prompt.trim();
  // Never fire shopping/news/multi-agent cards when user is complaining about them or negating them
  if (COMPLAINT_OR_NEGATION_RE.test(trimmed)) {
    return { intent: "general", subIntents: ["general"] };
  }

  // Document-analysis / long-text guard: when user uploads documents or pastes a long professional text
  // (e.g. patent review, contract, essay), default straight to deep reasoning unless they explicitly invoke multi-agent/shopping/news.
  const hasDocAttachment = attachments.some((a) => a.kind === "text");
  const isLongDocPrompt = trimmed.length > 360 || hasDocAttachment;

  const hits: AutoRouteIntent[] = [];
  if (SHOPPING_RE.test(trimmed)) hits.push("shopping");
  if (NEWS_RE.test(trimmed)) hits.push("news");
  if (!isLongDocPrompt && VIDEO_RE.test(trimmed)) hits.push("video");
  if (!isLongDocPrompt && IMAGE_RE.test(trimmed)) hits.push("image");
  if (!isLongDocPrompt && CODING_RE.test(trimmed)) hits.push("coding");

  if (isLongDocPrompt && hits.length === 0 && !MULTI_AGENT_RE.test(trimmed)) {
    return { intent: "reasoning", subIntents: ["reasoning"] };
  }

  if (hits.length >= 2 || (MULTI_AGENT_RE.test(trimmed) && hits.length >= 1)) {
    return { intent: "multi_agent", subIntents: hits };
  }
  if (hits.length === 1) {
    return { intent: hits[0], subIntents: hits };
  }
  if (REASONING_RE.test(trimmed) || trimmed.length > 260) {
    return { intent: "reasoning", subIntents: ["reasoning"] };
  }
  return { intent: "general", subIntents: ["general"] };
}

export async function pickOptimalModelForIntent(
  db: PlatformDatabase,
  intent: AutoRouteIntent,
  attachments: UploadedAttachmentInput[],
  fallback: { provider: Provider; model: string; reasoningEffort: ReasoningEffort | null },
): Promise<{
  provider: Provider;
  model: string;
  reasoningEffort: ReasoningEffort | null;
  reason: string;
  fallbackCandidates: AutoRouteCandidate[];
}> {
  try {
    const config = await getCommercialConfig(db);
    const enabled = config.models.filter((m) => m.enabled);
    const hasImage = attachments.some((a) => a.kind === "image");
    const wantDeep = intent === "reasoning" || intent === "coding";

    const candidates: AutoRouteCandidate[] = [];
    const seen = new Set<string>();
    const pushUnique = (c: AutoRouteCandidate) => {
      const k = `${c.provider}/${c.model}`;
      if (seen.has(k)) return;
      seen.add(k);
      candidates.push(c);
    };

    // Score enabled models across the 4 flagship families (Gemini / OpenAI / DeepSeek / Claude)
    // matched to each intent's latency, multimodal, coding, and reasoning strengths.
    const scoreModel = (m: (typeof enabled)[number]): number => {
      const p = m.providerId.toLowerCase();
      const mid = m.modelId.toLowerCase();
      const id = `${p}/${mid}`;
      let score = m.isDefault ? 18 : 10;

      // Deprioritize historically slow/congested sonnet queue in auto mode (still available as last resort)
      if (/claude-sonnet-4-6/.test(mid)) score -= 35;

      if (hasImage) {
        if (p === "gemini" || /gemini/.test(mid)) score += 90;
        else if (/gpt-6\.3|gpt-6|gpt-4o|gpt-4\.1/.test(mid)) score += 75;
        else if (/claude-fable|claude-opus/.test(mid)) score += 60;
        else score -= 40;
        return score;
      }

      switch (intent) {
        case "coding":
          if (/claude-fable/.test(mid)) score += 95;
          else if (/gpt-6\.3/.test(mid)) score += 92;
          else if (/gpt-6\.2|gpt-6\.1/.test(mid)) score += 82;
          else if (/deepseek-v4-pro/.test(mid)) score += 76;
          else if (/claude-opus/.test(mid)) score += 68;
          else if (/gemini-2\.5/.test(mid)) score += 50;
          break;

        case "reasoning":
          if (/gpt-6\.3/.test(mid)) score += 96;
          else if (/deepseek-v4-pro|deepseek-reasoner|deepseek-r1/.test(mid)) score += 93;
          else if (/gpt-6\.2/.test(mid)) score += 86;
          else if (/claude-fable|claude-opus/.test(mid)) score += 76;
          else if (/gpt-6\.1/.test(mid)) score += 68;
          else if (/gemini-2\.5/.test(mid)) score += 55;
          break;

        case "multi_agent":
          if (/gpt-6\.3/.test(mid)) score += 95;
          else if (/gpt-6\.1-sol|gpt-6\.2/.test(mid)) score += 90;
          else if (/gemini-2\.5-flash/.test(mid)) score += 84;
          else if (/deepseek-v4\.1-flash/.test(mid)) score += 78;
          else if (/claude-fable/.test(mid)) score += 72;
          break;

        case "shopping":
        case "news":
          if (/deepseek-v4\.1-flash|deepseek-chat/.test(mid)) score += 94;
          else if (/gemini-2\.5-flash/.test(mid)) score += 88;
          else if (/gpt-6\.1-sol/.test(mid)) score += 76;
          else if (/claude-fable/.test(mid)) score += 68;
          break;

        case "video":
        case "image":
        case "general":
        default:
          if (/gemini-2\.5-flash/.test(mid)) score += 94;
          else if (/deepseek-v4\.1-flash|deepseek-chat/.test(mid)) score += 86;
          else if (/gpt-6\.1-sol/.test(mid)) score += 78;
          else if (/claude-fable/.test(mid)) score += 70;
          else if (/opus/.test(id)) score -= 15;
          break;
      }

      return score;
    };

    const sorted = [...enabled].sort((a, b) => scoreModel(b) - scoreModel(a) || a.sortOrder - b.sortOrder);
    for (const m of sorted) {
      pushUnique({
        provider: m.providerId as Provider,
        model: m.modelId,
        reasoningEffort: wantDeep ? ((m.defaultEffort as ReasoningEffort) || "medium") : null,
      });
    }

    const picked = candidates[0] ?? fallback;
    const reason = hasImage
      ? `识别到图片附件，自动调度多模态模型 ${picked.model}`
      : wantDeep
        ? `识别为「${INTENT_LABELS[intent]}」，自动匹配高阶模型 ${picked.model}`
        : `识别为「${INTENT_LABELS[intent]}」，自动匹配极速模型 ${picked.model}`;

    return {
      provider: picked.provider,
      model: picked.model,
      reasoningEffort: picked.reasoningEffort,
      reason,
      fallbackCandidates: candidates.slice(1, 5),
    };
  } catch {
    return { ...fallback, reason: "智能路由默认匹配", fallbackCandidates: [] };
  }
}

export async function prepareChatOrchestration(
  db: PlatformDatabase,
  params: {
    prompt: string;
    attachments: UploadedAttachmentInput[];
    autoRoute: boolean;
    requestedProvider: Provider;
    requestedModel: string;
    requestedEffort: ReasoningEffort | null;
  },
): Promise<OrchestrationContext> {
  const { intent, subIntents } = classifyIntent(params.prompt, params.attachments);
  const picked = params.autoRoute
    ? await pickOptimalModelForIntent(db, intent, params.attachments, {
        provider: params.requestedProvider,
        model: params.requestedModel,
        reasoningEffort: params.requestedEffort,
      })
    : {
        provider: params.requestedProvider,
        model: params.requestedModel,
        reasoningEffort: params.requestedEffort,
        reason: "用户手动指定模型",
        fallbackCandidates: [] as AutoRouteCandidate[],
      };

  const cards: LcCardPayload[] = [];
  const systemParts: string[] = [];
  const agentsDispatched: string[] = [];

  if (intent === "shopping") {
    agentsDispatched.push("棱创商城 Agent", "跨平台比价 Agent");
    const parsedShop = ruleParseShoppingIntent(params.prompt);
    const compare = await compareShoppingAcrossPlatforms(parsedShop.keyword, {
      budgetMaxYuan: parsedShop.budgetMaxYuan,
      fallbackKeywords: parsedShop.fallbackKeywords,
      rawUserInput: params.prompt,
    });
    cards.push({ type: "shopping_compare", data: compare });
    const mallSummary =
      compare.mallItems.length > 0
        ? compare.mallItems
            .slice(0, 5)
            .map(
              (item) =>
                `- [棱创商城] ${item.name}（货号 ${item.sku}）：¥${item.priceYuan}，库存 ${item.stock ?? "充足"}，分类 ${item.category}`,
            )
            .join("\n")
        : "- 棱创商城当前未匹配到完全同名现货（可引导用户调整关键词或在商城逛逛）。";
    const jdSummary = compare.jdOffers
      .map((o) => `- [京东] ${o.title}：${o.priceText}（${o.priceNote}）`)
      .join("\n");
    const tbSummary = compare.taobaoOffers
      .map((o) => `- [淘宝/天猫] ${o.title}：${o.priceText}（${o.priceNote}）`)
      .join("\n");
    const pddSummary = compare.pddOffers
      .map((o) => `- [拼多多] ${o.title}：${o.priceText}（${o.priceNote}）`)
      .join("\n");
    systemParts.push(
      `【系统已实时拉取四平台购物比价数据（关键词：${compare.query}，棱创商城单笔运费 ¥${(compare.shippingCents / 100).toFixed(2)}）】\n` +
        `棱创商城现货：\n${mallSummary}\n\n京东参考：\n${jdSummary}\n\n淘宝/天猫参考：\n${tbSummary}\n\n拼多多参考：\n${pddSummary}\n\n` +
        `请基于以上真实数据直接给出清晰的对比结论与选购建议：优先突出棱创商城中合适的自营/严选商品（说明可站内免登直接下单），客观对比京东、淘宝和拼多多的价格差异，诚实提醒外部平台价格最终以下单页为准。下方页面会自动渲染交互式比价卡片，你无需手写冗长 URL。`,
    );
  } else if (intent === "news") {
    agentsDispatched.push("棱视资讯 Agent");
    const digest = await fetchPrismNewsDigest({ query: params.prompt });
    cards.push({ type: "news_digest", data: digest });
    const headlines = digest.items
      .slice(0, 8)
      .map((n, idx) => `${idx + 1}. [${n.category}/${n.source}] ${n.title}${n.summary ? ` — ${n.summary}` : ""}`)
      .join("\n");
    systemParts.push(
      `【系统已实时拉取棱视资讯最新内容】\n` +
        (digest.dailySummary ? `今日 AI 摘要：\n${digest.dailySummary}\n\n` : "") +
        (headlines ? `最新热点：\n${headlines}\n\n` : "（当前资讯流暂无新条目，请基于通用知识回答并引导打开工作台「棱视资讯」完整版）\n") +
        `请为用户提炼要点、洞察趋势，并给出可延伸讨论的方向。`,
    );
  } else if (intent === "video") {
    agentsDispatched.push("AI 视频导演 Agent");
    cards.push({
      type: "action_handoff",
      data: {
        kind: "video",
        title: "一键进入 AI 视频工坊生成",
        description: "已为你备好视频脚本与运镜思路，点击即可在工作台提交 MiniMax / Seedance 异步渲染（渲染期间可随时切去逛商城或看新闻）。",
        ctaLabel: "打开 AI 视频工坊",
        href: "/workspace?view=videos",
        prefillPrompt: params.prompt,
      },
    });
    systemParts.push(
      "用户希望制作/生成视频。请直接输出一份结构化的影视级视频生成提示词（包含画面主体、场景光影、镜头运动、节奏与时长建议），方便用户一键复制到 AI 视频工坊直接生成。",
    );
  } else if (intent === "image") {
    agentsDispatched.push("AI 视觉设计 Agent");
    cards.push({
      type: "action_handoff",
      data: {
        kind: "image",
        title: "一键进入 AI 生图工坊绘制",
        description: "把精炼后的视觉提示词带入 AI 生图工坊，支持多尺寸与高清出图。",
        ctaLabel: "打开 AI 生图",
        href: "/workspace?view=images",
        prefillPrompt: params.prompt,
      },
    });
    systemParts.push("用户希望生成图片/海报/视觉稿。请给出可直接用于生图模型的高质量中英文提示词与构图建议。");
  } else if (intent === "coding") {
    agentsDispatched.push("全栈架构规划 Agent");
    cards.push({
      type: "action_handoff",
      data: {
        kind: "app",
        title: "一键启动全栈应用沙箱开发",
        description: "进入「新建应用」沙箱环境，AI 会自动建库、写前后端代码并启动实时预览。",
        ctaLabel: "前往新建应用",
        href: "/workspace",
        prefillPrompt: params.prompt,
      },
    });
    systemParts.push(
      "用户有建站/开发应用意图。先快速给出清晰的功能拆解、页面结构与技术选型建议，并提示点击下方卡片即可在棱创 AI 应用工坊一键生成可运行全栈应用。",
    );
  } else if (intent === "multi_agent") {
    // Orca-style Coordinator: fan-out ONLY to specialist sub-agents explicitly matched by subIntents
    const subtasks: MultiAgentSubtaskResult[] = [];
    const needShop = subIntents.includes("shopping");
    const needNews = subIntents.includes("news");

    const parallelJobs: Array<Promise<void>> = [];

    if (needNews) {
      agentsDispatched.push("棱视资讯子 Agent");
      parallelJobs.push(
        (async () => {
          const t0 = Date.now();
          const digest = await fetchPrismNewsDigest({ query: params.prompt });
          const durationMs = Date.now() - t0;
          subtasks.push({
            id: "sub-news",
            agentName: "棱视资讯 Agent",
            role: "热点情报采集",
            status: digest.degraded ? "degraded" : "done",
            durationMs,
            summary:
              digest.items.length > 0
                ? `检索到 ${digest.items.length} 条实时热点（头条：${digest.items[0].title.slice(0, 32)}）`
                : "已接入棱视资讯频道待命",
          });
          if (digest.items.length > 0 || digest.dailySummary) {
            cards.push({ type: "news_digest", data: digest });
            systemParts.push(
              `[子 Agent · 棱视资讯回报]：\n` +
                digest.items
                  .slice(0, 5)
                  .map((n, i) => `${i + 1}. ${n.title}（${n.source}）`)
                  .join("\n"),
            );
          }
        })(),
      );
    }

    if (needShop) {
      agentsDispatched.push("购物比价子 Agent");
      parallelJobs.push(
        (async () => {
          const t0 = Date.now();
          const parsedShop = ruleParseShoppingIntent(params.prompt);
          const compare = await compareShoppingAcrossPlatforms(parsedShop.keyword, {
            budgetMaxYuan: parsedShop.budgetMaxYuan,
            fallbackKeywords: parsedShop.fallbackKeywords,
            rawUserInput: params.prompt,
          });
          const durationMs = Date.now() - t0;
          subtasks.push({
            id: "sub-shop",
            agentName: "购物比价 Agent",
            role: "四平台商品检索",
            status: "done",
            durationMs,
            summary: `关键词「${compare.query}」：匹配棱创商城 ${compare.mallItems.length} 款、京东 ${compare.jdOffers.length} 条、淘宝 ${compare.taobaoOffers.length} 条、拼多多 ${compare.pddOffers.length} 条`,
          });
          cards.push({ type: "shopping_compare", data: compare });
          systemParts.push(
            `[子 Agent · 购物比价回报（${compare.query}）]：\n` +
              (compare.mallItems.length
                ? compare.mallItems
                    .slice(0, 3)
                    .map((item) => `- 棱创商城：${item.name} ¥${item.priceYuan}`)
                    .join("\n")
                : "- 棱创商城暂无同名现货") +
              "\n" +
              compare.jdOffers
                .slice(0, 2)
                .map((o) => `- 京东：${o.title} (${o.priceText})`)
                .join("\n") +
              "\n" +
              compare.taobaoOffers
                .slice(0, 2)
                .map((o) => `- 淘宝：${o.title} (${o.priceText})`)
                .join("\n") +
              "\n" +
              compare.pddOffers
                .slice(0, 2)
                .map((o) => `- 拼多多：${o.title} (${o.priceText})`)
                .join("\n"),
          );
        })(),
      );
    }

    agentsDispatched.push("主控统筹 Agent");
    await Promise.all(parallelJobs);

    subtasks.push({
      id: "sub-synth",
      agentName: "主控统筹 Agent",
      role: "综合研判与行动输出",
      status: "done",
      durationMs: 12,
      summary: `汇总 ${subtasks.length} 路并行子 Agent 情报，交由 ${picked.model} 生成最终方案`,
    });

    cards.unshift({
      type: "multi_agent_plan",
      data: {
        coordinator: "棱创多 Agent 协调引擎（Orca 协同范式）",
        goal: params.prompt.slice(0, 120),
        subtasks,
      },
    });

    if (subIntents.includes("video")) {
      cards.push({
        type: "action_handoff",
        data: {
          kind: "video",
          title: "并行转交 AI 视频工坊",
          description: "可将本次汇总脚本一键发往视频渲染队列。",
          ctaLabel: "打开 AI 视频",
          href: "/workspace?view=videos",
        },
      });
    } else if (subIntents.includes("coding")) {
      cards.push({
        type: "action_handoff",
        data: {
          kind: "app",
          title: "并行转交应用工坊落地",
          description: "可将本次多 Agent 方案一键发往全栈应用沙箱开发。",
          ctaLabel: "前往新建应用",
          href: "/workspace",
        },
      });
    }

    systemParts.push(
      "你正在担任「棱创多 Agent 协调总控（Coordinator）」，请把上述多路并行子 Agent 采集的情报有机整合成一份条理清晰的最终结论与可执行建议，不要机械重复原始清单。",
    );
  } else {
    agentsDispatched.push(INTENT_LABELS[intent]);
  }

  return {
    decision: {
      intent,
      intentLabel: INTENT_LABELS[intent],
      reason: picked.reason,
      provider: picked.provider,
      model: picked.model,
      reasoningEffort: picked.reasoningEffort,
      autoSelected: params.autoRoute,
      agentsDispatched,
      fallbackCandidates: picked.fallbackCandidates,
    },
    systemAddendum: systemParts.join("\n\n"),
    cards,
  };
}

export function serializeLcCardsMarkdown(cards: LcCardPayload[]): string {
  if (!cards.length) return "";
  return (
    "\n\n" +
    cards
      .map((card) => `\`\`\`lc-card\n${JSON.stringify(card)}\n\`\`\``)
      .join("\n\n")
  );
}
