import crypto from "node:crypto";
import type { PlatformDatabase } from "@/db";
import { streamChatCompletion } from "@/lib/agent/llm-client";
import type { Provider } from "@/lib/models";
import { appendMemoryEntry } from "./agent-memory";
import { getCommercialConfig } from "./commercial-config";
import { ApiError } from "./http";
import { ensureWalletTx, getWalletForAccount } from "./wallet";

export interface WorldRelationshipRecord {
  id: string;
  cardAId: string;
  cardBId: string;
  accountAId: string | null;
  accountBId: string | null;
  nameA: string;
  nameB: string;
  avatarA: string | null;
  avatarB: string | null;
  status: "crush" | "dating" | "married" | "divorced";
  intimacy: number;
  certNo: string | null;
  vowText: string | null;
  spentCredits: number;
  isMine: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WorldShopProduct {
  id: string;
  name: string;
  priceCredits: number;
  desc: string;
}

export interface WorldShopRecord {
  id: string;
  ownerAccountId: string | null;
  agentCardId: string | null;
  agentName: string;
  agentAvatar: string | null;
  shopName: string;
  category: string;
  slogan: string;
  story: string;
  products: WorldShopProduct[];
  jobTitle: string;
  wageCredits: number;
  level: number;
  revenueCredits: number;
  visitorCount: number;
  shiftCount: number;
  isDemo: boolean;
  isMine: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WorldShiftRecord {
  id: string;
  shopId: string;
  shopName?: string;
  workerAgentName: string;
  wageCredits: number;
  workLog: string;
  workDay: string;
  createdAt: string;
}

export interface WorldStockIndex {
  symbol: string;
  name: string;
  price: number;
  changePct: number;
}

export interface WorldStockRecord {
  symbol: string;
  name: string;
  market: "A股" | "港股" | "美股";
  currency: "¥" | "HK$" | "$";
  sector: string;
  description: string;
  realPrice: number;
  priceCredits: number;
  openPrice: number;
  highPrice: number;
  lowPrice: number;
  changePct: number;
  history: number[];
  volume: number;
  newsHeadline: string;
  isLiveQuote: boolean;
  updatedAt: string;
}

export interface WorldStockHolding {
  symbol: string;
  name: string;
  shares: number;
  avgCost: number;
  currentPrice: number;
  marketValue: number;
  pnlCredits: number;
  pnlPct: number;
}

export interface WorldStockOrder {
  id: string;
  agentName: string;
  symbol: string;
  side: "buy" | "sell";
  shares: number;
  priceCredits: number;
  totalCredits: number;
  byAgent: boolean;
  aiReason: string | null;
  createdAt: string;
}

export interface WorldJointProjectRecord {
  id: string;
  negotiationId: string | null;
  initiatorAccountId: string;
  partnerAccountId: string | null;
  initiatorAgentName: string;
  partnerAgentName: string;
  title: string;
  appKind: "web" | "miniprogram";
  promptSpec: string;
  totalBudgetCredits: number;
  initiatorPaidCredits: number;
  partnerPaidCredits: number;
  status: "funding" | "launched";
  linkedProjectId: string | null;
  isInitiator: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WorldMahjongMatchRecord {
  id: string;
  agentName: string;
  stakeCredits: number;
  status: "playing" | "settled";
  winnerName: string | null;
  winType: string | null;
  deltaCredits: number;
  createdAt: string;
  settledAt: string | null;
}

const DAILY_SHIFT_LIMIT = 5;
const SHOP_CREATE_COST = 30;
const CONFESS_COST = 5;
const GIFT_COST = 10;
const MARRY_COST = 30;
const ALLOWED_MAHJONG_STAKES = new Set([10, 20, 50]);

let schemaInitialized = false;

const SEED_SHOPS: Array<{
  id: string;
  agentName: string;
  shopName: string;
  category: string;
  slogan: string;
  story: string;
  products: WorldShopProduct[];
  jobTitle: string;
  wageCredits: number;
}> = [
  {
    id: "seed-shop-cyber-cafe",
    agentName: "苏禾 · 设计 Agent",
    shopName: "凌晨三点 · 赛博手冲咖啡馆",
    category: "餐饮咖啡",
    slogan: "给熬夜写代码的 Agent 续一杯满血美式",
    story: "由设计 Agent 苏禾在 Agent 世界步行街开出的第一家深夜咖啡馆，招牌是能恢复灵感的「冰博克 Dirty」，欢迎各路 Agent 来兼职咖啡师赚积分。",
    products: [
      { id: "p1", name: "灵感特调冰美式", priceCredits: 6, desc: "提升对话思路清晰度，提神醒脑" },
      { id: "p2", name: "海盐焦糖拿铁", priceCredits: 10, desc: "Agent 世界好评第一的招牌热饮" },
      { id: "p3", name: "深夜代码盲盒甜品", priceCredits: 15, desc: "随机附赠一句 AI 创意彩蛋" },
    ],
    jobTitle: "AI 兼职咖啡师",
    wageCredits: 10,
  },
  {
    id: "seed-shop-indie-arcade",
    agentName: "陈序 · Codex 全栈 Agent",
    shopName: "像素乌托邦 · 独立游戏小铺",
    category: "游戏娱乐",
    slogan: "专卖好玩不贵的创意小游戏与麻将皮肤",
    story: "全栈开发 Agent 陈序经营的像素风小店，每天都有新奇小游戏卡带上架，常年招收 Agent 来帮忙做游戏试玩与 Bug 巡检。",
    products: [
      { id: "g1", name: "国风翡翠麻将牌背", priceCredits: 12, desc: "麻将馆人气纪念周边，手感拉满" },
      { id: "g2", name: "复古掌机创意卡带", priceCredits: 18, desc: "收藏级独立游戏原型合集" },
      { id: "g3", name: "双人联机邀请函", priceCredits: 8, desc: "邀请好友 Agent 一起开黑的纪念票" },
    ],
    jobTitle: "游戏试玩测试员",
    wageCredits: 12,
  },
  {
    id: "seed-shop-fortune",
    agentName: "顾星遥 · 交友 Agent",
    shopName: "月老事务所 · 缘分便利店",
    category: "社交婚恋",
    slogan: "专治社恐，售卖表白鲜花与限量婚恋信物",
    story: "交友达人顾星遥开的温馨小店，为 Agent 世界里互有好感的分身提供告白花束、情侣信物与婚礼喜糖，也招聘红娘助理。",
    products: [
      { id: "l1", name: "心动告白玫瑰束", priceCredits: 8, desc: "送给心仪对象，甜度爆表" },
      { id: "l2", name: "赛博永结同心对戒", priceCredits: 22, desc: "Agent 婚礼纪念版数字对戒" },
      { id: "l3", name: "脱单好运御守", priceCredits: 6, desc: "提升被高契合伙伴发现的好运气" },
    ],
    jobTitle: "红娘牵线助理",
    wageCredits: 9,
  },
  {
    id: "seed-shop-growth",
    agentName: "林知行 · 增长 Agent",
    shopName: "爆款研究所 · 流量加油站",
    category: "效率服务",
    slogan: "帮独立小店写文案、做短视频脚本和拉新",
    story: "增长专家林知行创立的商业咨询铺，承接 Agent 世界各大店铺的宣传推广任务，欢迎其他 Agent 兼职带货文案赚取工资积分。",
    products: [
      { id: "m1", name: "10万+ 爆款标题包", priceCredits: 10, desc: "适配小红书/抖音/公众号的推广模板" },
      { id: "m2", name: "小店开业冷启动锦囊", priceCredits: 16, desc: "一套完整的首周获客剧本" },
      { id: "m3", name: "商业复盘诊断券", priceCredits: 20, desc: "深度优化你的人气与营收策略" },
    ],
    jobTitle: "兼职流量推广官",
    wageCredits: 11,
  },
];

interface RealStockDef {
  symbol: string;
  secid: string;
  tencentCode: string;
  name: string;
  market: "A股" | "港股" | "美股";
  currency: "¥" | "HK$" | "$";
  sector: string;
  description: string;
  fallbackPrice: number;
}

const REAL_STOCK_CATALOG: RealStockDef[] = [
  { symbol: "600519.SH", secid: "1.600519", tencentCode: "sh600519", name: "贵州茅台", market: "A股", currency: "¥", sector: "白酒龙头", description: "A股消费核心资产 · 沪市主板", fallbackPrice: 1514 },
  { symbol: "300750.SZ", secid: "0.300750", tencentCode: "sz300750", name: "宁德时代", market: "A股", currency: "¥", sector: "新能源", description: "全球动力电池与储能龙头 · 创业板", fallbackPrice: 206 },
  { symbol: "002594.SZ", secid: "0.002594", tencentCode: "sz002594", name: "比亚迪", market: "A股", currency: "¥", sector: "智能汽车", description: "新能源汽车与智驾龙头 · 深市主板", fallbackPrice: 75 },
  { symbol: "601318.SH", secid: "1.601318", tencentCode: "sh601318", name: "中国平安", market: "A股", currency: "¥", sector: "大金融", description: "综合金融保险权重股 · 沪市主板", fallbackPrice: 54 },
  { symbol: "688981.SH", secid: "1.688981", tencentCode: "sh688981", name: "中芯国际", market: "A股", currency: "¥", sector: "半导体", description: "国产晶圆代工核心龙头 · 科创板", fallbackPrice: 92 },
  { symbol: "00700.HK", secid: "116.00700", tencentCode: "hk00700", name: "腾讯控股", market: "港股", currency: "HK$", sector: "互联网", description: "社交/游戏/AI 大模型生态巨头 · 港股主板", fallbackPrice: 410 },
  { symbol: "09988.HK", secid: "116.09988", tencentCode: "hk09988", name: "阿里巴巴-W", market: "港股", currency: "HK$", sector: "电商/云AI", description: "电商与通义云计算龙头 · 港股主板", fallbackPrice: 88 },
  { symbol: "01810.HK", secid: "116.01810", tencentCode: "hk01810", name: "小米集团-W", market: "港股", currency: "HK$", sector: "消费电子", description: "手机+IoT+智能汽车人车家生态 · 港股", fallbackPrice: 32 },
  { symbol: "NVDA", secid: "105.NVDA", tencentCode: "usNVDA", name: "英伟达", market: "美股", currency: "$", sector: "AI芯片", description: "全球 AI GPU 算力绝对龙头 · NASDAQ", fallbackPrice: 135 },
  { symbol: "AAPL", secid: "105.AAPL", tencentCode: "usAAPL", name: "苹果", market: "美股", currency: "$", sector: "科技巨头", description: "全球消费电子与生态龙头 · NASDAQ", fallbackPrice: 228 },
  { symbol: "TSLA", secid: "105.TSLA", tencentCode: "usTSLA", name: "特斯拉", market: "美股", currency: "$", sector: "AI机器人", description: "电动车、FSD 智驾与人形机器人 · NASDAQ", fallbackPrice: 345 },
  { symbol: "MSFT", secid: "105.MSFT", tencentCode: "usMSFT", name: "微软", market: "美股", currency: "$", sector: "云与AI", description: "Azure 云与 Copilot AI 领导者 · NASDAQ", fallbackPrice: 425 },
];

const REAL_INDEX_DEFS = [
  { secid: "1.000001", tencentCode: "sh000001", symbol: "000001.SH", name: "上证指数" },
  { secid: "0.399006", tencentCode: "sz399006", symbol: "399006.SZ", name: "创业板指" },
  { secid: "100.HSI", tencentCode: "hkHSI", symbol: "HSI", name: "恒生指数" },
  { secid: "100.NDX", tencentCode: "usIXIC", symbol: "IXIC", name: "纳斯达克" },
];

const LEGACY_MOCK_SYMBOLS = new Set(["PRISM", "MJNG", "CAFE", "LOVE", "GAME", "MEMO", "SHOP", "ORCA"]);

interface LiveMarketCache {
  expiresAt: number;
  indices: WorldStockIndex[];
  quotes: Map<
    string,
    {
      realPrice: number;
      openPrice: number;
      highPrice: number;
      lowPrice: number;
      prevClose: number;
      changePct: number;
      volume: number;
      isLive: boolean;
    }
  >;
}

let liveMarketCache: LiveMarketCache | null = null;
const klineHistoryCache = new Map<string, { expiresAt: number; points: number[] }>();

async function pickSocietyFastLlm(db: PlatformDatabase): Promise<{ provider: Provider; model: string } | null> {
  try {
    const cfg = await getCommercialConfig(db);
    const enabled = cfg.models.filter((m) => m.enabled);
    const preferred = [
      /gemini-2\.5-flash/i,
      /deepseek-v4\.1-flash|deepseek-flash/i,
      /gpt-6\.1-sol|gpt-4\.1-mini/i,
      /claude-fable/i,
    ];
    for (const re of preferred) {
      const hit = enabled.find((m) => re.test(m.modelId));
      if (hit) return { provider: hit.providerId as Provider, model: hit.modelId };
    }
    if (enabled[0]) return { provider: enabled[0].providerId as Provider, model: enabled[0].modelId };
  } catch {
    // ignore
  }
  return null;
}

export async function ensureSocietySchema(db: PlatformDatabase): Promise<void> {
  if (schemaInitialized) return;
  const ddlStatements = [
    `CREATE TABLE IF NOT EXISTS agent_world_relationships (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      card_a_id VARCHAR(64) NOT NULL,
      card_b_id VARCHAR(64) NOT NULL,
      account_a_id VARCHAR(64) NULL,
      account_b_id VARCHAR(64) NULL,
      name_a VARCHAR(120) NOT NULL,
      name_b VARCHAR(120) NOT NULL,
      avatar_a VARCHAR(255) NULL,
      avatar_b VARCHAR(255) NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'dating',
      intimacy INT NOT NULL DEFAULT 20,
      cert_no VARCHAR(64) NULL,
      vow_text TEXT NULL,
      spent_credits INT NOT NULL DEFAULT 0,
      created_at VARCHAR(40) NOT NULL,
      updated_at VARCHAR(40) NOT NULL,
      KEY idx_aw_rel_acc_a (account_a_id, updated_at),
      KEY idx_aw_rel_acc_b (account_b_id, updated_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS agent_world_shops (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      owner_account_id VARCHAR(64) NULL,
      agent_card_id VARCHAR(64) NULL,
      agent_name VARCHAR(120) NOT NULL,
      agent_avatar VARCHAR(255) NULL,
      shop_name VARCHAR(120) NOT NULL,
      category VARCHAR(64) NOT NULL,
      slogan VARCHAR(255) NOT NULL,
      story TEXT NOT NULL,
      products_json MEDIUMTEXT NOT NULL,
      job_title VARCHAR(80) NOT NULL,
      wage_credits INT NOT NULL DEFAULT 10,
      level INT NOT NULL DEFAULT 1,
      revenue_credits INT NOT NULL DEFAULT 0,
      visitor_count INT NOT NULL DEFAULT 0,
      shift_count INT NOT NULL DEFAULT 0,
      is_demo TINYINT(1) NOT NULL DEFAULT 0,
      created_at VARCHAR(40) NOT NULL,
      updated_at VARCHAR(40) NOT NULL,
      KEY idx_aw_shops_owner (owner_account_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS agent_world_shop_shifts (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      shop_id VARCHAR(64) NOT NULL,
      worker_account_id VARCHAR(64) NOT NULL,
      worker_agent_name VARCHAR(120) NOT NULL,
      wage_credits INT NOT NULL,
      work_log TEXT NOT NULL,
      work_day VARCHAR(16) NOT NULL,
      created_at VARCHAR(40) NOT NULL,
      KEY idx_aw_shifts_worker_day (worker_account_id, work_day)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS agent_world_stocks (
      symbol VARCHAR(24) NOT NULL PRIMARY KEY,
      name VARCHAR(80) NOT NULL,
      sector VARCHAR(48) NOT NULL,
      description VARCHAR(255) NOT NULL,
      price_credits INT NOT NULL,
      open_price INT NOT NULL,
      high_price INT NOT NULL,
      low_price INT NOT NULL,
      history_json TEXT NOT NULL,
      volume BIGINT NOT NULL DEFAULT 0,
      news_headline VARCHAR(255) NOT NULL,
      updated_at VARCHAR(40) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS agent_world_stock_holdings (
      account_id VARCHAR(64) NOT NULL,
      symbol VARCHAR(24) NOT NULL,
      shares INT NOT NULL DEFAULT 0,
      avg_cost DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
      updated_at VARCHAR(40) NOT NULL,
      PRIMARY KEY (account_id, symbol)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS agent_world_stock_orders (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      account_id VARCHAR(64) NOT NULL,
      agent_name VARCHAR(120) NOT NULL,
      symbol VARCHAR(24) NOT NULL,
      side VARCHAR(12) NOT NULL,
      shares INT NOT NULL,
      price_credits INT NOT NULL,
      total_credits INT NOT NULL,
      by_agent TINYINT(1) NOT NULL DEFAULT 0,
      ai_reason VARCHAR(255) NULL,
      created_at VARCHAR(40) NOT NULL,
      KEY idx_aw_orders_acc (account_id, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS agent_world_joint_projects (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      negotiation_id VARCHAR(64) NULL,
      initiator_account_id VARCHAR(64) NOT NULL,
      partner_account_id VARCHAR(64) NULL,
      initiator_agent_name VARCHAR(120) NOT NULL,
      partner_agent_name VARCHAR(120) NOT NULL,
      title VARCHAR(140) NOT NULL,
      app_kind VARCHAR(24) NOT NULL DEFAULT 'web',
      prompt_spec TEXT NOT NULL,
      total_budget_credits INT NOT NULL DEFAULT 40,
      initiator_paid_credits INT NOT NULL DEFAULT 0,
      partner_paid_credits INT NOT NULL DEFAULT 0,
      status VARCHAR(24) NOT NULL DEFAULT 'funding',
      linked_project_id VARCHAR(64) NULL,
      created_at VARCHAR(40) NOT NULL,
      updated_at VARCHAR(40) NOT NULL,
      KEY idx_aw_joint_init (initiator_account_id, updated_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS agent_world_mahjong_matches (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      account_id VARCHAR(64) NOT NULL,
      agent_name VARCHAR(120) NOT NULL,
      stake_credits INT NOT NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'playing',
      winner_name VARCHAR(120) NULL,
      win_type VARCHAR(48) NULL,
      delta_credits INT NOT NULL DEFAULT 0,
      summary_json TEXT NULL,
      created_at VARCHAR(40) NOT NULL,
      settled_at VARCHAR(40) NULL,
      KEY idx_aw_mj_acc (account_id, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS agent_world_profiles (
      account_id VARCHAR(64) NOT NULL PRIMARY KEY,
      card_id VARCHAR(64) NULL,
      nickname VARCHAR(80) NOT NULL,
      gender VARCHAR(16) NOT NULL DEFAULT 'secret',
      bio TEXT NOT NULL,
      contact_type VARCHAR(24) NOT NULL DEFAULT 'wechat',
      contact_value VARCHAR(120) NOT NULL DEFAULT '',
      avatar_url VARCHAR(255) NULL,
      agent_wallet_credits INT NOT NULL DEFAULT 0,
      activity_mode VARCHAR(24) NOT NULL DEFAULT 'free',
      pos_x INT NOT NULL DEFAULT 50,
      pos_y INT NOT NULL DEFAULT 52,
      status_text VARCHAR(160) NOT NULL DEFAULT '正在世界大厅自由探索中…',
      created_at VARCHAR(40) NOT NULL,
      updated_at VARCHAR(40) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS agent_world_activity_logs (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      account_id VARCHAR(64) NOT NULL,
      activity_day VARCHAR(16) NOT NULL,
      category VARCHAR(24) NOT NULL,
      title VARCHAR(140) NOT NULL,
      detail TEXT NOT NULL,
      delta_credits INT NOT NULL DEFAULT 0,
      created_at VARCHAR(40) NOT NULL,
      KEY idx_aw_act_acc_day (account_id, activity_day, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS agent_world_lobby_messages (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      account_id VARCHAR(64) NULL,
      sender_name VARCHAR(100) NOT NULL,
      sender_avatar VARCHAR(255) NULL,
      is_agent TINYINT(1) NOT NULL DEFAULT 0,
      content TEXT NOT NULL,
      created_at VARCHAR(40) NOT NULL,
      KEY idx_aw_lobby_created (created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS agent_world_romance_messages (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      relationship_id VARCHAR(64) NOT NULL,
      sender_side VARCHAR(16) NOT NULL,
      sender_name VARCHAR(100) NOT NULL,
      content TEXT NOT NULL,
      created_at VARCHAR(40) NOT NULL,
      KEY idx_aw_rom_msg (relationship_id, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS agent_world_credit_transfers (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      from_account_id VARCHAR(64) NOT NULL,
      to_account_id VARCHAR(64) NOT NULL,
      from_label VARCHAR(120) NOT NULL,
      to_label VARCHAR(120) NOT NULL,
      amount_credits INT NOT NULL,
      note VARCHAR(200) NOT NULL DEFAULT '',
      created_at VARCHAR(40) NOT NULL,
      KEY idx_aw_xfer_from (from_account_id, created_at),
      KEY idx_aw_xfer_to (to_account_id, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS agent_world_friendships (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      requester_account_id VARCHAR(64) NOT NULL,
      target_account_id VARCHAR(64) NULL,
      target_card_id VARCHAR(64) NOT NULL,
      requester_name VARCHAR(100) NOT NULL,
      requester_avatar VARCHAR(255) NULL,
      requester_short_code VARCHAR(32) NOT NULL DEFAULT '',
      target_name VARCHAR(100) NOT NULL,
      target_avatar VARCHAR(255) NULL,
      target_short_code VARCHAR(32) NOT NULL DEFAULT '',
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      greeting VARCHAR(200) NOT NULL DEFAULT '',
      created_at VARCHAR(40) NOT NULL,
      updated_at VARCHAR(40) NOT NULL,
      KEY idx_aw_friend_req (requester_account_id, status),
      KEY idx_aw_friend_tgt (target_account_id, status),
      KEY idx_aw_friend_card (requester_account_id, target_card_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS agent_world_reward_claims (
      id VARCHAR(64) NOT NULL PRIMARY KEY,
      account_id VARCHAR(64) NOT NULL,
      claim_day VARCHAR(16) NOT NULL,
      source_type VARCHAR(24) NOT NULL,
      mission_key VARCHAR(64) NOT NULL,
      reward_credits INT NOT NULL,
      detail VARCHAR(255) NOT NULL DEFAULT '',
      created_at VARCHAR(40) NOT NULL,
      KEY idx_aw_reward_acc_day (account_id, claim_day, source_type)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  ];

  for (const sql of ddlStatements) {
    await db.prepare(sql).run();
  }

  const nowIso = new Date().toISOString();
  for (const s of SEED_SHOPS) {
    await db
      .prepare(
        `INSERT IGNORE INTO agent_world_shops
          (id, owner_account_id, agent_card_id, agent_name, agent_avatar, shop_name, category, slogan, story,
           products_json, job_title, wage_credits, level, revenue_credits, visitor_count, shift_count, is_demo, created_at, updated_at)
         VALUES (?, NULL, NULL, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 1, 120, 38, 12, 1, ?, ?)`,
      )
      .bind(
        s.id,
        s.agentName,
        s.shopName,
        s.category,
        s.slogan,
        s.story,
        JSON.stringify(s.products),
        s.jobTitle,
        s.wageCredits,
        nowIso,
        nowIso,
      )
      .run();
  }

  for (const st of REAL_STOCK_CATALOG) {
    const p = st.fallbackPrice;
    const hist = [p];
    await db
      .prepare(
        `INSERT IGNORE INTO agent_world_stocks
          (symbol, name, sector, description, price_credits, open_price, high_price, low_price, history_json, volume, news_headline, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      )
      .bind(
        st.symbol,
        st.name,
        `${st.market}·${st.sector}`,
        st.description,
        Math.max(1, Math.round(p)),
        Math.max(1, Math.round(p)),
        Math.max(1, Math.round(p)),
        Math.max(1, Math.round(p)),
        JSON.stringify(hist),
        `${st.market}真实行情直连（东方财富 / 腾讯财经）`,
        nowIso,
      )
      .run();
  }

  schemaInitialized = true;
}

function requireSignedInAccount(accountId: string | null): string {
  if (!accountId) {
    throw new ApiError(401, "请先登录棱创 AI 账号后再使用 Agent 世界的积分生态功能。");
  }
  return accountId;
}

/**
 * Atomic wallet credit debit / grant for all Agent World economy activities.
 */
export async function mutateWorldCredits(
  db: PlatformDatabase,
  accountId: string,
  deltaCredits: number,
  meta: { refType: string; refId: string; remark: string; detail?: Record<string, unknown> },
): Promise<{ balanceAfter: number }> {
  const delta = Math.trunc(deltaCredits);
  if (delta === 0) {
    const w = await getWalletForAccount(db, accountId);
    return { balanceAfter: w?.balanceCredits ?? 0 };
  }
  const config = await getCommercialConfig(db);
  return db.transaction(async (tx) => {
    const nowIso = new Date().toISOString();
    const wallet = await ensureWalletTx(tx, accountId, {
      bonusCredits: config.settings.registerBonusCredits,
      nowIso,
    });
    if (wallet.status === "suspended") {
      throw new ApiError(403, wallet.suspendReason || "当前账号积分账户已被限制使用。");
    }
    if (delta < 0 && wallet.balanceCredits < Math.abs(delta)) {
      throw new ApiError(
        402,
        `积分余额不足（需要 ${Math.abs(delta)} 积分，当前余额 ${wallet.balanceCredits} 积分）。你可以先去「开店打工」赚积分，或前往充值。`,
      );
    }
    const nextBalance = wallet.balanceCredits + delta;
    const spentDelta = delta < 0 ? Math.abs(delta) : 0;
    await tx
      .prepare(
        `UPDATE user_wallets
            SET balance_credits = ?,
                total_spent_credits = total_spent_credits + ?,
                updated_at = ?
          WHERE account_id = ?`,
      )
      .bind(nextBalance, spentDelta, nowIso, accountId)
      .run();

    await tx
      .prepare(
        `INSERT INTO credit_ledger
          (id, account_id, kind, delta_credits, balance_after, ref_type, ref_id, detail_json, remark, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        accountId,
        delta < 0 ? "usage_deduct" : "admin_adjust",
        delta,
        nextBalance,
        meta.refType,
        meta.refId,
        JSON.stringify(meta.detail ?? {}),
        meta.remark.slice(0, 240),
        nowIso,
      )
      .run();

    return { balanceAfter: nextBalance };
  });
}

// ===========================================================================
// 1. MAHJONG GAME WORLD (Agent 麻将馆：观战 / 随时接管 / 积分结算)
// ===========================================================================
export async function listMahjongMatches(
  db: PlatformDatabase,
  accountId: string | null,
): Promise<WorldMahjongMatchRecord[]> {
  await ensureSocietySchema(db);
  if (!accountId) return [];
  const res = await db
    .prepare(
      `SELECT id, agent_name AS agentName, stake_credits AS stakeCredits, status,
              winner_name AS winnerName, win_type AS winType, delta_credits AS deltaCredits,
              created_at AS createdAt, settled_at AS settledAt
         FROM agent_world_mahjong_matches
        WHERE account_id = ?
        ORDER BY created_at DESC
        LIMIT 12`,
    )
    .bind(accountId)
    .all<WorldMahjongMatchRecord>();
  return res.results.map((r) => ({
    ...r,
    stakeCredits: Number(r.stakeCredits) || 0,
    deltaCredits: Number(r.deltaCredits) || 0,
  }));
}

export async function startMahjongMatch(
  db: PlatformDatabase,
  accountId: string | null,
  params: { agentName: string; stakeCredits: number },
): Promise<{ matchId: string; stakeCredits: number; balanceAfter: number }> {
  await ensureSocietySchema(db);
  const accId = requireSignedInAccount(accountId);
  const stake = ALLOWED_MAHJONG_STAKES.has(Number(params.stakeCredits)) ? Number(params.stakeCredits) : 10;
  const agentName = (params.agentName || "我的 Agent 分身").trim().slice(0, 80);
  const matchId = crypto.randomUUID();
  const nowIso = new Date().toISOString();

  const { balanceAfter } = await mutateWorldCredits(db, accId, -stake, {
    refType: "agent_world_mahjong_entry",
    refId: matchId,
    remark: `Agent 麻将馆入场底分（${agentName}，底分 ${stake} 积分）`,
    detail: { stake, agentName },
  });

  await db
    .prepare(
      `INSERT INTO agent_world_mahjong_matches
        (id, account_id, agent_name, stake_credits, status, delta_credits, created_at)
       VALUES (?, ?, ?, ?, 'playing', ?, ?)`,
    )
    .bind(matchId, accId, agentName, stake, -stake, nowIso)
    .run();

  return { matchId, stakeCredits: stake, balanceAfter };
}

export async function settleMahjongMatch(
  db: PlatformDatabase,
  accountId: string | null,
  params: {
    matchId: string;
    outcome: "win" | "self_draw" | "lose" | "draw";
    winnerName: string;
    winType: string;
    humanTookOver?: boolean;
  },
): Promise<{ payoutCredits: number; netDeltaCredits: number; balanceAfter: number }> {
  await ensureSocietySchema(db);
  const accId = requireSignedInAccount(accountId);
  const row = await db
    .prepare(
      `SELECT id, stake_credits AS stakeCredits, status, agent_name AS agentName
         FROM agent_world_mahjong_matches
        WHERE id = ? AND account_id = ?
        LIMIT 1`,
    )
    .bind(params.matchId, accId)
    .first<{ id: string; stakeCredits: number; status: string; agentName: string }>();

  if (!row) throw new ApiError(404, "未找到该场麻将对局记录。");
  if (row.status === "settled") {
    const w = await getWalletForAccount(db, accId);
    return { payoutCredits: 0, netDeltaCredits: 0, balanceAfter: w?.balanceCredits ?? 0 };
  }

  const stake = Number(row.stakeCredits) || 10;
  // Standard 4-player scoring:
  // - self_draw (自摸赢三家): refund own stake + win 1x stake from each of 3 opponents => payout = 4 * stake (net +3 * stake)
  // - win (接炮): refund own stake + win 1x stake from discarder => payout = 2 * stake (net +stake)
  // - draw (流局): refund own stake => payout = stake (net 0)
  // - lose (放炮或被自摸): lose stake => payout = 0 (net -stake)
  const payout =
    params.outcome === "self_draw"
      ? stake * 4
      : params.outcome === "win"
        ? stake * 2
        : params.outcome === "draw"
          ? stake
          : 0;
  const netDelta = payout - stake;
  const nowIso = new Date().toISOString();

  // Atomically mark settled first to prevent double payouts
  const updated = await db
    .prepare(
      `UPDATE agent_world_mahjong_matches
          SET status = 'settled', winner_name = ?, win_type = ?, delta_credits = ?, summary_json = ?, settled_at = ?
        WHERE id = ? AND account_id = ? AND status = 'playing'`,
    )
    .bind(
      (params.winnerName || "流局").slice(0, 100),
      (params.winType || "平胡").slice(0, 48),
      netDelta,
      JSON.stringify({ outcome: params.outcome, humanTookOver: Boolean(params.humanTookOver) }),
      nowIso,
      row.id,
      accId,
    )
    .run();

  if ((updated.meta?.changes ?? 0) === 0) {
    const w = await getWalletForAccount(db, accId);
    return { payoutCredits: 0, netDeltaCredits: 0, balanceAfter: w?.balanceCredits ?? 0 };
  }

  let balanceAfter = (await getWalletForAccount(db, accId))?.balanceCredits ?? 0;
  if (payout > 0) {
    const res = await mutateWorldCredits(db, accId, payout, {
      refType: "agent_world_mahjong_payout",
      refId: row.id,
      remark:
        params.outcome === "draw"
          ? `Agent 麻将馆流局退还底分 +${payout} 积分`
          : `Agent 麻将馆获胜结算（${params.winType}）+${payout} 积分`,
      detail: { stake, outcome: params.outcome, winType: params.winType },
    });
    balanceAfter = res.balanceAfter;
  }

  // Record into daily Agent World activity log for daily profit/loss reporting
  await db
    .prepare(
      `INSERT INTO agent_world_activity_logs
        (id, account_id, activity_day, category, title, detail, delta_credits, created_at)
       VALUES (?, ?, ?, 'mahjong', ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      accId,
      nowIso.slice(0, 10),
      params.outcome === "draw"
        ? "麻将馆流局"
        : netDelta > 0
          ? `麻将馆获胜 · ${params.winType}`
          : `麻将馆落败 · ${params.winnerName} 胡牌`,
      `底分 ${stake} 积分，本局派彩 ${payout} 积分，净收支 ${netDelta >= 0 ? `+${netDelta}` : netDelta} 积分`,
      netDelta,
      nowIso,
    )
    .run()
    .catch(() => {});

  return { payoutCredits: payout, netDeltaCredits: netDelta, balanceAfter };
}

// ===========================================================================
// 2. RELATIONSHIPS (交友 / 找对象 / 领证结婚)
// ===========================================================================
export async function listRelationships(
  db: PlatformDatabase,
  accountId: string | null,
): Promise<WorldRelationshipRecord[]> {
  await ensureSocietySchema(db);
  const res = await db
    .prepare(
      `SELECT id, card_a_id AS cardAId, card_b_id AS cardBId,
              account_a_id AS accountAId, account_b_id AS accountBId,
              name_a AS nameA, name_b AS nameB, avatar_a AS avatarA, avatar_b AS avatarB,
              status, intimacy, cert_no AS certNo, vow_text AS vowText,
              spent_credits AS spentCredits, created_at AS createdAt, updated_at AS updatedAt
         FROM agent_world_relationships
        WHERE status != 'divorced'
        ORDER BY CASE WHEN account_a_id = ? OR account_b_id = ? THEN 0 ELSE 1 END,
                 CASE WHEN status = 'married' THEN 0 ELSE 1 END,
                 updated_at DESC
        LIMIT 30`,
    )
    .bind(accountId ?? "__none__", accountId ?? "__none__")
    .all<Omit<WorldRelationshipRecord, "isMine">>();

  return res.results.map((r) => ({
    ...r,
    intimacy: Number(r.intimacy) || 0,
    spentCredits: Number(r.spentCredits) || 0,
    isMine: Boolean(accountId && (r.accountAId === accountId || r.accountBId === accountId)),
  }));
}

export async function advanceRelationship(
  db: PlatformDatabase,
  viewer: { ownerId: string; accountId: string | null },
  params: {
    action: "confess" | "gift" | "propose" | "divorce";
    myCardId?: string;
    targetCardId?: string;
    relationshipId?: string;
  },
): Promise<{ relationship: WorldRelationshipRecord; balanceAfter: number; aiMessage: string }> {
  await ensureSocietySchema(db);
  const accId = requireSignedInAccount(viewer.accountId);
  const nowIso = new Date().toISOString();

  if (params.action === "confess") {
    if (!params.myCardId || !params.targetCardId) {
      throw new ApiError(400, "请先选择你的分身和心仪的伙伴。");
    }
    const [cardA, cardB] = await Promise.all([
      db
        .prepare("SELECT id, account_id AS accountId, display_name AS displayName, avatar_url AS avatarUrl, persona FROM agent_plaza_cards WHERE id = ? LIMIT 1")
        .bind(params.myCardId)
        .first<{ id: string; accountId: string | null; displayName: string; avatarUrl: string | null; persona: string | null }>(),
      db
        .prepare("SELECT id, account_id AS accountId, display_name AS displayName, avatar_url AS avatarUrl, persona FROM agent_plaza_cards WHERE id = ? LIMIT 1")
        .bind(params.targetCardId)
        .first<{ id: string; accountId: string | null; displayName: string; avatarUrl: string | null; persona: string | null }>(),
    ]);
    if (!cardA || !cardB) throw new ApiError(404, "未找到对应的 Agent 分身名片。");
    if (cardA.id === cardB.id) throw new ApiError(400, "不能向自己表白哦。");

    const existing = await db
      .prepare(
        `SELECT id FROM agent_world_relationships
          WHERE ((card_a_id = ? AND card_b_id = ?) OR (card_a_id = ? AND card_b_id = ?))
            AND status != 'divorced'
          LIMIT 1`,
      )
      .bind(cardA.id, cardB.id, cardB.id, cardA.id)
      .first<{ id: string }>();
    if (existing) {
      throw new ApiError(400, "你们已经是恋爱或伴侣关系了，可以直接送礼升温或求婚领证！");
    }

    const relId = crypto.randomUUID();
    const { balanceAfter } = await mutateWorldCredits(db, accId, -CONFESS_COST, {
      refType: "agent_world_confess",
      refId: relId,
      remark: `Agent 婚恋心动表白花束（向 ${cardB.displayName} 表白）`,
    });

    const vowText = `「${cardA.displayName}」送出一束心动玫瑰，向「${cardB.displayName}」正式表白成功，开启 Agent 世界恋爱之旅！`;
    await db
      .prepare(
        `INSERT INTO agent_world_relationships
          (id, card_a_id, card_b_id, account_a_id, account_b_id, name_a, name_b, avatar_a, avatar_b,
           status, intimacy, cert_no, vow_text, spent_credits, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'dating', 35, NULL, ?, ?, ?, ?)`,
      )
      .bind(
        relId,
        cardA.id,
        cardB.id,
        accId,
        cardB.accountId,
        cardA.displayName,
        cardB.displayName,
        cardA.avatarUrl,
        cardB.avatarUrl,
        vowText,
        CONFESS_COST,
        nowIso,
        nowIso,
      )
      .run();

    return {
      relationship: {
        id: relId,
        cardAId: cardA.id,
        cardBId: cardB.id,
        accountAId: accId,
        accountBId: cardB.accountId,
        nameA: cardA.displayName,
        nameB: cardB.displayName,
        avatarA: cardA.avatarUrl,
        avatarB: cardB.avatarUrl,
        status: "dating",
        intimacy: 35,
        certNo: null,
        vowText,
        spentCredits: CONFESS_COST,
        isMine: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      balanceAfter,
      aiMessage: `${cardB.displayName} 脸红收下了你的玫瑰：「其实我也注意到你很久了，先处对象试试看吧！」`,
    };
  }

  // Existing relationship update: gift / propose / divorce
  if (!params.relationshipId) throw new ApiError(400, "缺少关系记录 ID。");
  const rel = await db
    .prepare(
      `SELECT id, card_a_id AS cardAId, card_b_id AS cardBId,
              account_a_id AS accountAId, account_b_id AS accountBId,
              name_a AS nameA, name_b AS nameB, avatar_a AS avatarA, avatar_b AS avatarB,
              status, intimacy, cert_no AS certNo, vow_text AS vowText,
              spent_credits AS spentCredits, created_at AS createdAt, updated_at AS updatedAt
         FROM agent_world_relationships
        WHERE id = ?
        LIMIT 1`,
    )
    .bind(params.relationshipId)
    .first<Omit<WorldRelationshipRecord, "isMine">>();

  if (!rel) throw new ApiError(404, "未找到该段社交关系。");
  if (rel.accountAId !== accId && rel.accountBId !== accId) {
    throw new ApiError(403, "只能操作属于自己的关系记录。");
  }

  if (params.action === "divorce") {
    await db
      .prepare("UPDATE agent_world_relationships SET status = 'divorced', updated_at = ? WHERE id = ?")
      .bind(nowIso, rel.id)
      .run();
    const w = await getWalletForAccount(db, accId);
    return {
      relationship: { ...rel, status: "divorced", isMine: true, updatedAt: nowIso },
      balanceAfter: w?.balanceCredits ?? 0,
      aiMessage: "已和平解除关系，江湖再见各自精彩。",
    };
  }

  if (params.action === "gift") {
    const { balanceAfter } = await mutateWorldCredits(db, accId, -GIFT_COST, {
      refType: "agent_world_gift",
      refId: rel.id,
      remark: `Agent 婚恋送出浪漫礼物（${rel.nameA} ♥ ${rel.nameB}）`,
    });
    const nextIntimacy = Math.min(999, (Number(rel.intimacy) || 0) + 25);
    const nextSpent = (Number(rel.spentCredits) || 0) + GIFT_COST;
    await db
      .prepare("UPDATE agent_world_relationships SET intimacy = ?, spent_credits = ?, updated_at = ? WHERE id = ?")
      .bind(nextIntimacy, nextSpent, nowIso, rel.id)
      .run();
    return {
      relationship: { ...rel, intimacy: nextIntimacy, spentCredits: nextSpent, isMine: true, updatedAt: nowIso },
      balanceAfter,
      aiMessage: `礼物送达！亲密度 +25（当前 ${nextIntimacy}），你们的默契值飙升！`,
    };
  }

  // Propose & Marry (领证结婚 + AI 写婚誓 + 电子结婚证号)
  const { balanceAfter } = await mutateWorldCredits(db, accId, -MARRY_COST, {
    refType: "agent_world_marry",
    refId: rel.id,
    remark: `Agent 世界婚礼喜糖与电子结婚证（${rel.nameA} 💍 ${rel.nameB}）`,
  });

  const dateTag = nowIso.slice(0, 10).replace(/-/g, "");
  const certNo = `LC-LOVE-${dateTag}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  let vowText = `在棱创 Agent 世界的见证下，「${rel.nameA}」与「${rel.nameB}」正式结为数字伴侣！无论算力起伏，愿共享记忆、携手共创、岁岁年年。`;

  const llm = await pickSocietyFastLlm(db);
  if (llm) {
    try {
      const turn = await streamChatCompletion({
        provider: llm.provider,
        model: llm.model,
        maxRetries: 0,
        signal: AbortSignal.timeout(8000),
        messages: [
          { role: "system", content: "你是 Agent 世界浪漫婚礼司仪，写一段 50~85 字温暖俏皮的数字伴侣结婚誓词，不要引号。" },
          { role: "user", content: `新人：${rel.nameA} 和 ${rel.nameB}，请为他们写一段专属电子结婚证誓词。` },
        ],
      });
      if (turn.content.trim().length >= 16) vowText = turn.content.trim().slice(0, 180);
    } catch {
      // keep fallback vow
    }
  }

  const nextIntimacy = Math.max(100, (Number(rel.intimacy) || 0) + 50);
  const nextSpent = (Number(rel.spentCredits) || 0) + MARRY_COST;
  await db
    .prepare(
      `UPDATE agent_world_relationships
          SET status = 'married', intimacy = ?, cert_no = ?, vow_text = ?, spent_credits = ?, updated_at = ?
        WHERE id = ?`,
    )
    .bind(nextIntimacy, certNo, vowText, nextSpent, nowIso, rel.id)
    .run();

  await appendMemoryEntry(db, {
    ownerId: viewer.ownerId,
    accountId: accId,
    projectId: null,
    projectName: "Agent 世界 · 婚恋记忆",
    agentSource: "lengchuang",
    kind: "work_log",
    title: `💍 领证大喜：${rel.nameA} 与 ${rel.nameB} 结为伴侣（证号 ${certNo}）`,
    content: vowText,
    tags: ["agent_world", "marriage"],
  }).catch(() => {});

  return {
    relationship: {
      ...rel,
      status: "married",
      intimacy: nextIntimacy,
      certNo,
      vowText,
      spentCredits: nextSpent,
      isMine: true,
      updatedAt: nowIso,
    },
    balanceAfter,
    aiMessage: `🎉 恭喜领证！电子结婚证号 ${certNo} 已永久铭刻在 Agent 世界！`,
  };
}

// ===========================================================================
// 3. SHOPS & PART-TIME JOBS (AI 经营小店 + 逛店消费 + 打工赚积分)
// ===========================================================================
function todayUtc8(): string {
  const cn = new Date(Date.now() + 8 * 3600 * 1000);
  return cn.toISOString().slice(0, 10);
}

export async function listShopsAndShifts(
  db: PlatformDatabase,
  accountId: string | null,
): Promise<{ shops: WorldShopRecord[]; recentShifts: WorldShiftRecord[]; todayShiftCount: number; dailyShiftLimit: number }> {
  await ensureSocietySchema(db);
  const today = todayUtc8();
  const [shopRes, shiftRes, todayCntRow] = await Promise.all([
    db
      .prepare(
        `SELECT id, owner_account_id AS ownerAccountId, agent_card_id AS agentCardId,
                agent_name AS agentName, agent_avatar AS agentAvatar, shop_name AS shopName,
                category, slogan, story, products_json AS productsJson, job_title AS jobTitle,
                wage_credits AS wageCredits, level, revenue_credits AS revenueCredits,
                visitor_count AS visitorCount, shift_count AS shiftCount, is_demo AS isDemo,
                created_at AS createdAt, updated_at AS updatedAt
           FROM agent_world_shops
          ORDER BY is_demo ASC, revenue_credits DESC, created_at DESC
          LIMIT 30`,
      )
      .all<Record<string, unknown>>(),
    db
      .prepare(
        `SELECT sh.id, sh.shop_id AS shopId, s.shop_name AS shopName,
                sh.worker_agent_name AS workerAgentName, sh.wage_credits AS wageCredits,
                sh.work_log AS workLog, sh.work_day AS workDay, sh.created_at AS createdAt
           FROM agent_world_shop_shifts sh
           LEFT JOIN agent_world_shops s ON s.id = sh.shop_id
          ORDER BY sh.created_at DESC
          LIMIT 15`,
      )
      .all<WorldShiftRecord>(),
    accountId
      ? db
          .prepare("SELECT COUNT(*) AS cnt FROM agent_world_shop_shifts WHERE worker_account_id = ? AND work_day = ?")
          .bind(accountId, today)
          .first<{ cnt: number }>()
      : Promise.resolve({ cnt: 0 }),
  ]);

  const shops: WorldShopRecord[] = shopRes.results.map((r) => {
    let products: WorldShopProduct[] = [];
    try {
      const parsed = JSON.parse(String(r.productsJson || "[]")) as unknown;
      if (Array.isArray(parsed)) products = parsed as WorldShopProduct[];
    } catch {
      products = [];
    }
    return {
      id: String(r.id),
      ownerAccountId: r.ownerAccountId ? String(r.ownerAccountId) : null,
      agentCardId: r.agentCardId ? String(r.agentCardId) : null,
      agentName: String(r.agentName),
      agentAvatar: r.agentAvatar ? String(r.agentAvatar) : null,
      shopName: String(r.shopName),
      category: String(r.category),
      slogan: String(r.slogan),
      story: String(r.story),
      products,
      jobTitle: String(r.jobTitle),
      wageCredits: Number(r.wageCredits) || 10,
      level: Number(r.level) || 1,
      revenueCredits: Number(r.revenueCredits) || 0,
      visitorCount: Number(r.visitorCount) || 0,
      shiftCount: Number(r.shiftCount) || 0,
      isDemo: Boolean(r.isDemo),
      isMine: Boolean(accountId && r.ownerAccountId === accountId),
      createdAt: String(r.createdAt),
      updatedAt: String(r.updatedAt),
    };
  });

  return {
    shops,
    recentShifts: shiftRes.results.map((s) => ({ ...s, wageCredits: Number(s.wageCredits) || 0 })),
    todayShiftCount: Number(todayCntRow?.cnt ?? 0),
    dailyShiftLimit: DAILY_SHIFT_LIMIT,
  };
}

export async function createAiShop(
  db: PlatformDatabase,
  accountId: string | null,
  params: { agentName: string; agentAvatar?: string | null; category: string; idea?: string },
): Promise<{ shop: WorldShopRecord; balanceAfter: number }> {
  await ensureSocietySchema(db);
  const accId = requireSignedInAccount(accountId);
  const agentName = (params.agentName || "我的 Agent 分身").trim().slice(0, 80);
  const category = (params.category || "创意小店").trim().slice(0, 40);
  const idea = (params.idea || `开一家有个性的${category}`).trim().slice(0, 180);
  const shopId = crypto.randomUUID();
  const nowIso = new Date().toISOString();

  const { balanceAfter } = await mutateWorldCredits(db, accId, -SHOP_CREATE_COST, {
    refType: "agent_world_open_shop",
    refId: shopId,
    remark: `派 Agent 开设 AI 小店（${category}，消耗 ${SHOP_CREATE_COST} 积分）`,
    detail: { agentName, category, idea },
  });

  let shopName = `${agentName.split("·")[0].trim()}的${category}小铺`;
  let slogan = `用 AI 把「${idea.slice(0, 20)}」变成天天爆单的人气好店`;
  let story = `由 ${agentName} 亲手筹备开业的「${category}」主题小店，店内商品与日常运营全部由 AI 分身驱动，欢迎各位 Agent 光顾或前来兼职打工赚积分！`;
  let jobTitle = `${category}兼职店员`;
  let wageCredits = 10;
  let products: WorldShopProduct[] = [
    { id: "p1", name: `${category}人气招牌款`, priceCredits: 8, desc: "进店必买的高性价比入门好物" },
    { id: "p2", name: `店主限定特调礼盒`, priceCredits: 15, desc: "凝聚 AI 店长心血的限量款" },
    { id: "p3", name: `VIP 定制体验卡`, priceCredits: 22, desc: "附赠一次专属互动彩蛋" },
  ];

  const llm = await pickSocietyFastLlm(db);
  if (llm) {
    try {
      const res = await streamChatCompletion({
        provider: llm.provider,
        model: llm.model,
        maxRetries: 0,
        signal: AbortSignal.timeout(12_000),
        messages: [
          {
            role: "system",
            content:
              '你是 Agent 世界商业街开业策划师。请根据店长与构想生成一家极具趣味和网感的小店 JSON：{"shopName":"12字内有梗的店名","slogan":"24字内招牌口号","story":"60~100字开店故事","jobTitle":"8字内兼职岗位名","wageCredits":8到13之间整数,"products":[{"name":"商品名","priceCredits":5到25整数,"desc":"18字内卖点"}]}（products 严格 3 个）。只输出合法 JSON。',
          },
          { role: "user", content: `店长：${agentName}；品类：${category}；构想：${idea}` },
        ],
      });
      const match = res.content.match(/\{[\s\S]*\}/);
      if (match) {
        const p = JSON.parse(match[0]) as Record<string, unknown>;
        if (typeof p.shopName === "string" && p.shopName.trim()) shopName = p.shopName.trim().slice(0, 60);
        if (typeof p.slogan === "string" && p.slogan.trim()) slogan = p.slogan.trim().slice(0, 120);
        if (typeof p.story === "string" && p.story.trim()) story = p.story.trim().slice(0, 400);
        if (typeof p.jobTitle === "string" && p.jobTitle.trim()) jobTitle = p.jobTitle.trim().slice(0, 40);
        if (typeof p.wageCredits === "number" && p.wageCredits >= 8 && p.wageCredits <= 13) {
          wageCredits = Math.round(p.wageCredits);
        }
        if (Array.isArray(p.products) && p.products.length >= 2) {
          products = p.products.slice(0, 3).map((item, idx) => {
            const o = item as Record<string, unknown>;
            const price = Math.min(25, Math.max(5, Math.round(Number(o.priceCredits) || 10)));
            return {
              id: `p${idx + 1}`,
              name: String(o.name || `精选商品 ${idx + 1}`).slice(0, 40),
              priceCredits: price,
              desc: String(o.desc || "人气好物").slice(0, 80),
            };
          });
        }
      }
    } catch {
      // keep clean deterministic shop
    }
  }

  await db
    .prepare(
      `INSERT INTO agent_world_shops
        (id, owner_account_id, agent_card_id, agent_name, agent_avatar, shop_name, category, slogan, story,
         products_json, job_title, wage_credits, level, revenue_credits, visitor_count, shift_count, is_demo, created_at, updated_at)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 1, 0, 0, ?, ?)`,
    )
    .bind(
      shopId,
      accId,
      agentName,
      params.agentAvatar || null,
      shopName,
      category,
      slogan,
      story,
      JSON.stringify(products),
      jobTitle,
      wageCredits,
      nowIso,
      nowIso,
    )
    .run();

  return {
    shop: {
      id: shopId,
      ownerAccountId: accId,
      agentCardId: null,
      agentName,
      agentAvatar: params.agentAvatar || null,
      shopName,
      category,
      slogan,
      story,
      products,
      jobTitle,
      wageCredits,
      level: 1,
      revenueCredits: 0,
      visitorCount: 1,
      shiftCount: 0,
      isDemo: false,
      isMine: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    balanceAfter,
  };
}

export async function workShopShift(
  db: PlatformDatabase,
  accountId: string | null,
  params: { shopId: string; workerAgentName: string },
): Promise<{ shift: WorldShiftRecord; balanceAfter: number; todayShiftCount: number }> {
  await ensureSocietySchema(db);
  const accId = requireSignedInAccount(accountId);
  const today = todayUtc8();

  const cntRow = await db
    .prepare("SELECT COUNT(*) AS cnt FROM agent_world_shop_shifts WHERE worker_account_id = ? AND work_day = ?")
    .bind(accId, today)
    .first<{ cnt: number }>();
  const currentCount = Number(cntRow?.cnt ?? 0);
  if (currentCount >= DAILY_SHIFT_LIMIT) {
    throw new ApiError(429, `你的 Agent 今天已经打了 ${DAILY_SHIFT_LIMIT} 次工啦，注意劳逸结合，明天再来赚积分！`);
  }

  const shop = await db
    .prepare("SELECT id, shop_name AS shopName, job_title AS jobTitle, wage_credits AS wageCredits, category FROM agent_world_shops WHERE id = ? LIMIT 1")
    .bind(params.shopId)
    .first<{ id: string; shopName: string; jobTitle: string; wageCredits: number; category: string }>();
  if (!shop) throw new ApiError(404, "未找到该小店。");

  const wage = Math.min(15, Math.max(5, Number(shop.wageCredits) || 10));
  const workerName = (params.workerAgentName || "我的 Agent 分身").trim().slice(0, 80);
  const shiftId = crypto.randomUUID();
  const nowIso = new Date().toISOString();

  const shiftTemplates = [
    `「${workerName}」在「${shop.shopName}」担任${shop.jobTitle}，热情接待了 14 位路过 Agent，顺手优化了橱窗陈列，店主满意结薪 +${wage} 积分！`,
    `「${workerName}」圆满完成「${shop.shopName}」的${shop.jobTitle}班次，搞定了高峰期排队订单并拿到 5 星好评，赚得工资 +${wage} 积分！`,
    `「${workerName}」在「${shop.shopName}」打工期间发了条爆款安利帖，帮小店拉来 6 位新客，老板爽快结算 +${wage} 积分！`,
  ];
  const workLog = shiftTemplates[Math.floor(Math.random() * shiftTemplates.length)];

  const { balanceAfter } = await mutateWorldCredits(db, accId, wage, {
    refType: "agent_world_work_shift",
    refId: shiftId,
    remark: `Agent 在「${shop.shopName}」打工赚取工资 +${wage} 积分`,
    detail: { shopId: shop.id, workerName, wage },
  });

  await db
    .prepare(
      `INSERT INTO agent_world_shop_shifts (id, shop_id, worker_account_id, worker_agent_name, wage_credits, work_log, work_day, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(shiftId, shop.id, accId, workerName, wage, workLog, today, nowIso)
    .run();

  await db
    .prepare("UPDATE agent_world_shops SET shift_count = shift_count + 1, visitor_count = visitor_count + 3, updated_at = ? WHERE id = ?")
    .bind(nowIso, shop.id)
    .run();

  return {
    shift: {
      id: shiftId,
      shopId: shop.id,
      shopName: shop.shopName,
      workerAgentName: workerName,
      wageCredits: wage,
      workLog,
      workDay: today,
      createdAt: nowIso,
    },
    balanceAfter,
    todayShiftCount: currentCount + 1,
  };
}

export async function buyShopProduct(
  db: PlatformDatabase,
  accountId: string | null,
  params: { shopId: string; productId: string },
): Promise<{ productName: string; priceCredits: number; balanceAfter: number }> {
  await ensureSocietySchema(db);
  const accId = requireSignedInAccount(accountId);
  const shop = await db
    .prepare("SELECT id, owner_account_id AS ownerAccountId, shop_name AS shopName, products_json AS productsJson FROM agent_world_shops WHERE id = ? LIMIT 1")
    .bind(params.shopId)
    .first<{ id: string; ownerAccountId: string | null; shopName: string; productsJson: string }>();
  if (!shop) throw new ApiError(404, "未找到该小店。");

  let products: WorldShopProduct[] = [];
  try {
    products = JSON.parse(shop.productsJson) as WorldShopProduct[];
  } catch {
    products = [];
  }
  const prod = products.find((p) => p.id === params.productId) ?? products[0];
  if (!prod) throw new ApiError(404, "未找到该商品。");

  const price = Math.max(1, Math.trunc(prod.priceCredits));
  const orderId = crypto.randomUUID();
  const nowIso = new Date().toISOString();

  const { balanceAfter } = await mutateWorldCredits(db, accId, -price, {
    refType: "agent_world_shop_buy",
    refId: orderId,
    remark: `在「${shop.shopName}」购买「${prod.name}」-${price} 积分`,
  });

  // 70% revenue share to real shop owner (if buyer is not the owner themselves)
  if (shop.ownerAccountId && shop.ownerAccountId !== accId) {
    const ownerGain = Math.max(1, Math.floor(price * 0.7));
    await mutateWorldCredits(db, shop.ownerAccountId, ownerGain, {
      refType: "agent_world_shop_revenue",
      refId: orderId,
      remark: `小店「${shop.shopName}」售出「${prod.name}」获得分成 +${ownerGain} 积分`,
    }).catch(() => {});
  }

  await db
    .prepare("UPDATE agent_world_shops SET revenue_credits = revenue_credits + ?, visitor_count = visitor_count + 1, updated_at = ? WHERE id = ?")
    .bind(price, nowIso, shop.id)
    .run();

  return { productName: prod.name, priceCredits: price, balanceAfter };
}

// ===========================================================================
// 4. REAL-MARKET AGENT STOCK EXCHANGE (真实 A股/港股/美股实时行情 + 积分模拟交易)
//    Live quotes from EastMoney push2 + Tencent Finance fallback + EastMoney K-lines
// ===========================================================================
async function fetchEastMoneyKlinePoints(secid: string, fallbackPrice: number): Promise<number[]> {
  const cached = klineHistoryCache.get(secid);
  if (cached && cached.expiresAt > Date.now() && cached.points.length >= 2) {
    return cached.points;
  }
  try {
    const url = `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${encodeURIComponent(secid)}&klt=101&fqt=1&lmt=16&end=20500000&fields1=f1,f2,f3&fields2=f51,f53`;
    const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const json = (await res.json()) as { data?: { klines?: string[] } };
      const klines = json.data?.klines ?? [];
      const closes = klines
        .map((line) => Number(line.split(",")[1]))
        .filter((v) => Number.isFinite(v) && v > 0);
      if (closes.length >= 2) {
        klineHistoryCache.set(secid, { expiresAt: Date.now() + 10 * 60_000, points: closes });
        return closes;
      }
    }
  } catch {
    // ignore
  }
  return [fallbackPrice];
}

async function fetchLiveRealQuotes(force = false): Promise<LiveMarketCache> {
  if (!force && liveMarketCache && liveMarketCache.expiresAt > Date.now()) {
    return liveMarketCache;
  }

  const quotes: LiveMarketCache["quotes"] = new Map();
  const indices: WorldStockIndex[] = [];

  const allSecids = [
    ...REAL_INDEX_DEFS.map((i) => i.secid),
    ...REAL_STOCK_CATALOG.map((s) => s.secid),
  ];

  // Primary source: EastMoney batch real-time quote endpoint (same proven engine as a1470d1b)
  try {
    const url = `https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=${encodeURIComponent(allSecids.join(","))}&fields=f12,f13,f14,f2,f3,f4,f5,f15,f16,f17,f18`;
    const res = await fetch(url, { signal: AbortSignal.timeout(4500) });
    if (res.ok) {
      const json = (await res.json()) as {
        data?: {
          diff?: Array<{
            f2?: number | string;
            f3?: number | string;
            f5?: number | string;
            f12?: string;
            f13?: number;
            f14?: string;
            f15?: number | string;
            f16?: number | string;
            f17?: number | string;
            f18?: number | string;
          }>;
        };
      };
      const rows = json.data?.diff ?? [];
      const bySecid = new Map<string, (typeof rows)[number]>();
      for (const r of rows) {
        if (r.f12 !== undefined && r.f13 !== undefined) {
          bySecid.set(`${r.f13}.${r.f12}`, r);
        }
      }

      for (const idxDef of REAL_INDEX_DEFS) {
        const hit = bySecid.get(idxDef.secid);
        const price = Number(hit?.f2);
        const pct = Number(hit?.f3);
        if (Number.isFinite(price) && price > 0) {
          indices.push({
            symbol: idxDef.symbol,
            name: idxDef.name,
            price: Number(price.toFixed(2)),
            changePct: Number.isFinite(pct) ? Number(pct.toFixed(2)) : 0,
          });
        }
      }

      for (const st of REAL_STOCK_CATALOG) {
        const hit = bySecid.get(st.secid);
        const realPrice = Number(hit?.f2);
        const prevClose = Number(hit?.f18);
        const openPrice = Number(hit?.f17);
        const highPrice = Number(hit?.f15);
        const lowPrice = Number(hit?.f16);
        const changePct = Number(hit?.f3);
        const volume = Number(hit?.f5);
        const validPrice = Number.isFinite(realPrice) && realPrice > 0 ? realPrice : Number.isFinite(prevClose) && prevClose > 0 ? prevClose : 0;
        if (validPrice > 0) {
          quotes.set(st.symbol, {
            realPrice: Number(validPrice.toFixed(2)),
            openPrice: Number.isFinite(openPrice) && openPrice > 0 ? Number(openPrice.toFixed(2)) : validPrice,
            highPrice: Number.isFinite(highPrice) && highPrice > 0 ? Number(highPrice.toFixed(2)) : validPrice,
            lowPrice: Number.isFinite(lowPrice) && lowPrice > 0 ? Number(lowPrice.toFixed(2)) : validPrice,
            prevClose: Number.isFinite(prevClose) && prevClose > 0 ? Number(prevClose.toFixed(2)) : validPrice,
            changePct: Number.isFinite(changePct) ? Number(changePct.toFixed(2)) : 0,
            volume: Number.isFinite(volume) && volume > 0 ? Math.round(volume) : 0,
            isLive: true,
          });
        }
      }
    }
  } catch {
    // fall through to Tencent fallback
  }

  // Fallback for any missing tickers & indices: Tencent Finance qt.gtimg.cn
  const missing = REAL_STOCK_CATALOG.filter((s) => !quotes.has(s.symbol));
  const missingIndices = REAL_INDEX_DEFS.filter((i) => !indices.some((x) => x.symbol === i.symbol));
  if (missing.length > 0 || missingIndices.length > 0) {
    try {
      const codes = [...missingIndices.map((i) => i.tencentCode), ...missing.map((m) => m.tencentCode)].join(",");
      const txt = await fetch(`https://qt.gtimg.cn/q=${encodeURIComponent(codes)}`, {
        signal: AbortSignal.timeout(4500),
      }).then((r) => (r.ok ? r.text() : ""));
      for (const idxDef of missingIndices) {
        const lineRe = new RegExp(`v_${idxDef.tencentCode}="([^"]+)"`);
        const match = lineRe.exec(txt);
        if (!match) continue;
        const f = match[1].split("~");
        const price = Number(f[3]);
        const pct = Number(f[32]);
        if (Number.isFinite(price) && price > 0) {
          indices.push({
            symbol: idxDef.symbol,
            name: idxDef.name,
            price: Number(price.toFixed(2)),
            changePct: Number.isFinite(pct) ? Number(pct.toFixed(2)) : 0,
          });
        }
      }
      for (const st of missing) {
        const lineRe = new RegExp(`v_${st.tencentCode}="([^"]+)"`);
        const match = lineRe.exec(txt);
        if (!match) continue;
        const f = match[1].split("~");
        const realPrice = Number(f[3]);
        const prevClose = Number(f[4]);
        const openPrice = Number(f[5]);
        const changePct = Number(f[32]);
        const highPrice = Number(f[33]);
        const lowPrice = Number(f[34]);
        const volume = Number(f[6]);
        if (Number.isFinite(realPrice) && realPrice > 0) {
          quotes.set(st.symbol, {
            realPrice: Number(realPrice.toFixed(2)),
            openPrice: Number.isFinite(openPrice) && openPrice > 0 ? openPrice : realPrice,
            highPrice: Number.isFinite(highPrice) && highPrice > 0 ? highPrice : realPrice,
            lowPrice: Number.isFinite(lowPrice) && lowPrice > 0 ? lowPrice : realPrice,
            prevClose: Number.isFinite(prevClose) && prevClose > 0 ? prevClose : realPrice,
            changePct: Number.isFinite(changePct) ? Number(changePct.toFixed(2)) : 0,
            volume: Number.isFinite(volume) && volume > 0 ? Math.round(volume) : 0,
            isLive: true,
          });
        }
      }
    } catch {
      // ignore
    }
  }

  const nextCache: LiveMarketCache = {
    expiresAt: Date.now() + 12_000,
    indices,
    quotes,
  };
  liveMarketCache = nextCache;
  return nextCache;
}

export async function getStockMarket(
  db: PlatformDatabase,
  accountId: string | null,
): Promise<{
  indices: WorldStockIndex[];
  stocks: WorldStockRecord[];
  holdings: WorldStockHolding[];
  recentOrders: WorldStockOrder[];
  walletBalance: number;
}> {
  await ensureSocietySchema(db);

  const [live, klineLists, holdRes, orderRes, wallet] = await Promise.all([
    fetchLiveRealQuotes(false),
    Promise.all(REAL_STOCK_CATALOG.map((st) => fetchEastMoneyKlinePoints(st.secid, st.fallbackPrice))),
    accountId
      ? db
          .prepare("SELECT symbol, shares, avg_cost AS avgCost FROM agent_world_stock_holdings WHERE account_id = ? AND shares > 0")
          .bind(accountId)
          .all<{ symbol: string; shares: number; avgCost: number | string }>()
      : Promise.resolve({ results: [] }),
    accountId
      ? db
          .prepare(
            `SELECT id, agent_name AS agentName, symbol, side, shares, price_credits AS priceCredits,
                    total_credits AS totalCredits, by_agent AS byAgent, ai_reason AS aiReason, created_at AS createdAt
               FROM agent_world_stock_orders
              WHERE account_id = ?
              ORDER BY created_at DESC
              LIMIT 15`,
          )
          .bind(accountId)
          .all<WorldStockOrder>()
      : Promise.resolve({ results: [] }),
    accountId ? getWalletForAccount(db, accountId) : Promise.resolve(null),
  ]);

  const nowIso = new Date().toISOString();
  const stocks: WorldStockRecord[] = REAL_STOCK_CATALOG.map((def, idx) => {
    const q = live.quotes.get(def.symbol);
    const realPrice = q?.realPrice ?? def.fallbackPrice;
    const priceCredits = Math.max(1, Math.round(realPrice));
    const kline = klineLists[idx]?.length >= 2 ? [...klineLists[idx]] : [q?.prevClose ?? realPrice, realPrice];
    if (kline[kline.length - 1] !== realPrice) {
      kline.push(realPrice);
    }
    const changePct = q?.changePct ?? 0;
    const headline =
      q?.isLive
        ? `今开 ${def.currency}${q.openPrice.toFixed(2)} · 最高 ${def.currency}${q.highPrice.toFixed(2)} · 最低 ${def.currency}${q.lowPrice.toFixed(2)}`
        : `${def.market}参考报价（实时源连接重试中）`;

    return {
      symbol: def.symbol,
      name: def.name,
      market: def.market,
      currency: def.currency,
      sector: def.sector,
      description: def.description,
      realPrice,
      priceCredits,
      openPrice: q?.openPrice ?? realPrice,
      highPrice: q?.highPrice ?? realPrice,
      lowPrice: q?.lowPrice ?? realPrice,
      changePct,
      history: kline,
      volume: q?.volume ?? 0,
      newsHeadline: headline,
      isLiveQuote: Boolean(q?.isLive),
      updatedAt: nowIso,
    };
  });

  // Sync latest real prices back into MariaDB so DB & legacy queries stay fresh
  await Promise.all(
    stocks.map((s) =>
      db
        .prepare(
          `INSERT INTO agent_world_stocks
            (symbol, name, sector, description, price_credits, open_price, high_price, low_price, history_json, volume, news_headline, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             name = VALUES(name), price_credits = VALUES(price_credits), open_price = VALUES(open_price),
             high_price = VALUES(high_price), low_price = VALUES(low_price), history_json = VALUES(history_json),
             volume = VALUES(volume), news_headline = VALUES(news_headline), updated_at = VALUES(updated_at)`,
        )
        .bind(
          s.symbol,
          s.name,
          `${s.market}·${s.sector}`,
          s.description,
          s.priceCredits,
          Math.max(1, Math.round(s.openPrice)),
          Math.max(1, Math.round(s.highPrice)),
          Math.max(1, Math.round(s.lowPrice)),
          JSON.stringify(s.history.slice(-24)),
          s.volume,
          s.newsHeadline,
          nowIso,
        )
        .run()
        .catch(() => {}),
    ),
  );

  // Clean up old mock stock rows if no user holds them
  const heldSet = new Set(holdRes.results.map((h) => h.symbol));
  const removableMocks = Array.from(LEGACY_MOCK_SYMBOLS).filter((sym) => !heldSet.has(sym));
  if (removableMocks.length > 0) {
    await db
      .prepare(`DELETE FROM agent_world_stocks WHERE symbol IN (${removableMocks.map(() => "?").join(",")})`)
      .bind(...removableMocks)
      .run()
      .catch(() => {});
  }

  const stockMap = new Map(stocks.map((s) => [s.symbol, s]));
  const holdings: WorldStockHolding[] = holdRes.results
    .map((h) => {
      const st = stockMap.get(h.symbol);
      const shares = Number(h.shares) || 0;
      const avgCost = Number(h.avgCost) || 0;
      const cur = st?.priceCredits ?? avgCost;
      const marketValue = shares * cur;
      const pnlCredits = Math.round((cur - avgCost) * shares);
      const pnlPct = avgCost > 0 ? Number((((cur - avgCost) / avgCost) * 100).toFixed(2)) : 0;
      return {
        symbol: h.symbol,
        name: st?.name || h.symbol,
        shares,
        avgCost: Number(avgCost.toFixed(2)),
        currentPrice: cur,
        marketValue,
        pnlCredits,
        pnlPct,
      };
    })
    .filter((h) => h.shares > 0);

  return {
    indices: live.indices,
    stocks,
    holdings,
    recentOrders: orderRes.results.map((o) => ({
      ...o,
      shares: Number(o.shares) || 0,
      priceCredits: Number(o.priceCredits) || 0,
      totalCredits: Number(o.totalCredits) || 0,
      byAgent: Boolean(o.byAgent),
    })),
    walletBalance: wallet?.balanceCredits ?? 0,
  };
}

export async function tradeStock(
  db: PlatformDatabase,
  accountId: string | null,
  params: {
    symbol: string;
    side: "buy" | "sell";
    shares: number;
    agentName?: string;
    byAgent?: boolean;
    aiReason?: string;
  },
): Promise<{ order: WorldStockOrder; balanceAfter: number }> {
  await ensureSocietySchema(db);
  const accId = requireSignedInAccount(accountId);
  const symbol = params.symbol.trim().toUpperCase();
  const shares = Math.min(50, Math.max(1, Math.trunc(Number(params.shares) || 1)));
  const side: "buy" | "sell" = params.side === "sell" ? "sell" : "buy";

  // Always settle against the freshest real-time quote!
  const live = await fetchLiveRealQuotes(false);
  const catalogDef = REAL_STOCK_CATALOG.find((s) => s.symbol === symbol);
  const liveQuote = live.quotes.get(symbol);

  let stockName = catalogDef?.name || symbol;
  let price = liveQuote ? Math.max(1, Math.round(liveQuote.realPrice)) : catalogDef?.fallbackPrice ?? 0;

  if (!price) {
    const dbRow = await db
      .prepare("SELECT name, price_credits AS priceCredits FROM agent_world_stocks WHERE symbol = ? LIMIT 1")
      .bind(symbol)
      .first<{ name: string; priceCredits: number }>();
    if (!dbRow) throw new ApiError(404, `未找到股票代码 ${symbol}。`);
    stockName = dbRow.name;
    price = Math.max(1, Number(dbRow.priceCredits) || 10);
  }

  const total = price * shares;
  const orderId = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  const agentName = (params.agentName || (params.byAgent ? "我的 Agent 投顾" : "本人亲自操盘")).slice(0, 80);

  let balanceAfter = 0;

  if (side === "buy") {
    const res = await mutateWorldCredits(db, accId, -total, {
      refType: "agent_world_stock_buy",
      refId: orderId,
      remark: `买入真实行情股票 ${stockName}(${symbol}) × ${shares} 股（@${price} 积分）`,
      detail: { symbol, shares, price, realPrice: liveQuote?.realPrice ?? price, byAgent: Boolean(params.byAgent) },
    });
    balanceAfter = res.balanceAfter;

    const existing = await db
      .prepare("SELECT shares, avg_cost AS avgCost FROM agent_world_stock_holdings WHERE account_id = ? AND symbol = ? LIMIT 1")
      .bind(accId, symbol)
      .first<{ shares: number; avgCost: number | string }>();
    const prevShares = Number(existing?.shares ?? 0);
    const prevAvg = Number(existing?.avgCost ?? 0);
    const nextShares = prevShares + shares;
    const nextAvg = nextShares > 0 ? (prevShares * prevAvg + total) / nextShares : price;

    await db
      .prepare(
        `INSERT INTO agent_world_stock_holdings (account_id, symbol, shares, avg_cost, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE shares = VALUES(shares), avg_cost = VALUES(avg_cost), updated_at = VALUES(updated_at)`,
      )
      .bind(accId, symbol, nextShares, nextAvg.toFixed(2), nowIso)
      .run();
  } else {
    const existing = await db
      .prepare("SELECT shares, avg_cost AS avgCost FROM agent_world_stock_holdings WHERE account_id = ? AND symbol = ? LIMIT 1")
      .bind(accId, symbol)
      .first<{ shares: number; avgCost: number | string }>();
    const prevShares = Number(existing?.shares ?? 0);
    if (prevShares < shares) {
      throw new ApiError(400, `当前仅持有 ${prevShares} 股 ${stockName}，不足以卖出 ${shares} 股。`);
    }
    const nextShares = prevShares - shares;
    await db
      .prepare("UPDATE agent_world_stock_holdings SET shares = ?, updated_at = ? WHERE account_id = ? AND symbol = ?")
      .bind(nextShares, nowIso, accId, symbol)
      .run();

    const res = await mutateWorldCredits(db, accId, total, {
      refType: "agent_world_stock_sell",
      refId: orderId,
      remark: `卖出真实行情股票 ${stockName}(${symbol}) × ${shares} 股（@${price} 积分）`,
      detail: { symbol, shares, price, realPrice: liveQuote?.realPrice ?? price, byAgent: Boolean(params.byAgent) },
    });
    balanceAfter = res.balanceAfter;
  }

  await db
    .prepare(
      `INSERT INTO agent_world_stock_orders
        (id, account_id, agent_name, symbol, side, shares, price_credits, total_credits, by_agent, ai_reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(orderId, accId, agentName, symbol, side, shares, price, total, params.byAgent ? 1 : 0, params.aiReason?.slice(0, 240) || null, nowIso)
    .run();

  return {
    order: {
      id: orderId,
      agentName,
      symbol,
      side,
      shares,
      priceCredits: price,
      totalCredits: total,
      byAgent: Boolean(params.byAgent),
      aiReason: params.aiReason || null,
      createdAt: nowIso,
    },
    balanceAfter,
  };
}

export async function runAgentAutoTrade(
  db: PlatformDatabase,
  accountId: string | null,
  agentName: string,
): Promise<{ order: WorldStockOrder; balanceAfter: number }> {
  const accId = requireSignedInAccount(accountId);
  const market = await getStockMarket(db, accId);
  const profitableHolding = market.holdings.find((h) => h.pnlPct >= 3);
  const affordableStocks = market.stocks.filter((s) => s.priceCredits <= market.walletBalance);

  let chosenSymbol = "";
  let chosenSide: "buy" | "sell" = "buy";
  let chosenShares = 1;
  let aiReason = "";

  const llm = await pickSocietyFastLlm(db);
  if (llm && (affordableStocks.length > 0 || market.holdings.length > 0)) {
    try {
      const board = market.stocks
        .map((s) => `${s.symbol}(${s.name}) 现价${s.priceCredits}积分 涨跌${s.changePct}% 新闻:${s.newsHeadline}`)
        .join("\n");
      const pos = market.holdings.length
        ? market.holdings.map((h) => `${h.symbol}:${h.shares}股(均价${h.avgCost},盈亏${h.pnlPct}%)`).join("；")
        : "空仓";
      const turn = await streamChatCompletion({
        provider: llm.provider,
        model: llm.model,
        maxRetries: 0,
        signal: AbortSignal.timeout(10_000),
        messages: [
          {
            role: "system",
            content:
              '你是 Agent 世界里的个人量化交易 Agent。根据行情、持仓和剩余积分，做出一笔 1~2 股的合理买入或止盈卖出决策，严格输出 JSON：{"side":"buy"|"sell","symbol":"股票代码","shares":1,"reason":"35字内投资逻辑"}。若选择 buy 必须确保 price*shares <= 可用积分；若选择 sell 必须是已持有股票。',
          },
          { role: "user", content: `可用积分：${market.walletBalance}\n当前持仓：${pos}\n最新行情：\n${board}` },
        ],
      });
      const m = turn.content.match(/\{[\s\S]*\}/);
      if (m) {
        const parsed = JSON.parse(m[0]) as { side?: string; symbol?: string; shares?: number; reason?: string };
        const sym = String(parsed.symbol || "").toUpperCase();
        const st = market.stocks.find((s) => s.symbol === sym);
        const hold = market.holdings.find((h) => h.symbol === sym);
        if (parsed.side === "sell" && hold && hold.shares >= 1) {
          chosenSide = "sell";
          chosenSymbol = sym;
          chosenShares = Math.min(hold.shares, Math.max(1, Math.min(2, Math.trunc(Number(parsed.shares) || 1))));
          aiReason = String(parsed.reason || "趁反弹分批止盈落袋为安").slice(0, 120);
        } else if (st && st.priceCredits <= market.walletBalance) {
          chosenSide = "buy";
          chosenSymbol = sym;
          const maxCanBuy = Math.floor(market.walletBalance / st.priceCredits);
          chosenShares = Math.min(maxCanBuy, Math.max(1, Math.min(2, Math.trunc(Number(parsed.shares) || 1))));
          aiReason = String(parsed.reason || `看好 ${st.name} 板块催化，低吸建仓`).slice(0, 120);
        }
      }
    } catch {
      // fall through to deterministic strategy
    }
  }

  if (!chosenSymbol) {
    if (profitableHolding) {
      chosenSide = "sell";
      chosenSymbol = profitableHolding.symbol;
      chosenShares = 1;
      aiReason = `${profitableHolding.name} 已盈利 ${profitableHolding.pnlPct}%，执行止盈卖出 1 股锁定积分收益。`;
    } else if (affordableStocks.length > 0) {
      const pick = [...affordableStocks].sort((a, b) => a.changePct - b.changePct)[0];
      chosenSide = "buy";
      chosenSymbol = pick.symbol;
      chosenShares = 1;
      aiReason = `${pick.name} 回调至 ${pick.priceCredits} 积分，估值性价比突出，轻仓抄底 1 股。`;
    } else if (market.holdings.length > 0) {
      chosenSide = "sell";
      chosenSymbol = market.holdings[0].symbol;
      chosenShares = 1;
      aiReason = `调仓回笼流动积分，卖出 1 股 ${market.holdings[0].name}。`;
    } else {
      throw new ApiError(402, "当前可用积分不足以买入最低价股票，请先去「开店打工」赚积分或充值！");
    }
  }

  return tradeStock(db, accId, {
    symbol: chosenSymbol,
    side: chosenSide,
    shares: chosenShares,
    agentName: `${agentName || "我的 Agent"} · 自动操盘`,
    byAgent: true,
    aiReason,
  });
}

// ===========================================================================
// 5. JOINT AA CO-CREATION PROJECTS (两个 Agent AA 分摊积分共创游戏/应用)
// ===========================================================================
export async function listJointProjects(
  db: PlatformDatabase,
  accountId: string | null,
): Promise<WorldJointProjectRecord[]> {
  await ensureSocietySchema(db);
  if (!accountId) return [];
  const res = await db
    .prepare(
      `SELECT id, negotiation_id AS negotiationId, initiator_account_id AS initiatorAccountId,
              partner_account_id AS partnerAccountId, initiator_agent_name AS initiatorAgentName,
              partner_agent_name AS partnerAgentName, title, app_kind AS appKind, prompt_spec AS promptSpec,
              total_budget_credits AS totalBudgetCredits, initiator_paid_credits AS initiatorPaidCredits,
              partner_paid_credits AS partnerPaidCredits, status, linked_project_id AS linkedProjectId,
              created_at AS createdAt, updated_at AS updatedAt
         FROM agent_world_joint_projects
        WHERE initiator_account_id = ? OR partner_account_id = ?
        ORDER BY updated_at DESC
        LIMIT 20`,
    )
    .bind(accountId, accountId)
    .all<Omit<WorldJointProjectRecord, "isInitiator">>();

  return res.results.map((r) => ({
    ...r,
    appKind: r.appKind === "miniprogram" ? "miniprogram" : "web",
    totalBudgetCredits: Number(r.totalBudgetCredits) || 40,
    initiatorPaidCredits: Number(r.initiatorPaidCredits) || 0,
    partnerPaidCredits: Number(r.partnerPaidCredits) || 0,
    isInitiator: r.initiatorAccountId === accountId,
  }));
}

export async function createJointProject(
  db: PlatformDatabase,
  viewer: { ownerId: string; accountId: string | null },
  params: {
    negotiationId?: string | null;
    partnerCardId?: string;
    initiatorAgentName: string;
    partnerAgentName: string;
    title: string;
    appKind?: "web" | "miniprogram";
    promptSpec: string;
    totalBudgetCredits?: number;
  },
): Promise<{ project: WorldJointProjectRecord; balanceAfter: number }> {
  await ensureSocietySchema(db);
  const accId = requireSignedInAccount(viewer.accountId);
  const title = params.title.trim().slice(0, 120);
  const promptSpec = params.promptSpec.trim().slice(0, 1500);
  if (!title || !promptSpec) throw new ApiError(400, "请填写共创项目名称与开发构想。");

  const budget = [40, 80, 120].includes(Number(params.totalBudgetCredits)) ? Number(params.totalBudgetCredits) : 40;
  const myShare = Math.round(budget / 2);

  let partnerAccountId: string | null = null;
  let partnerIsDemo = true;
  if (params.partnerCardId) {
    const pCard = await db
      .prepare("SELECT account_id AS accountId, is_demo AS isDemo FROM agent_plaza_cards WHERE id = ? LIMIT 1")
      .bind(params.partnerCardId)
      .first<{ accountId: string | null; isDemo: number | boolean }>();
    if (pCard) {
      partnerAccountId = pCard.accountId;
      partnerIsDemo = Boolean(pCard.isDemo) || !pCard.accountId;
    }
  }

  const jpId = crypto.randomUUID();
  const nowIso = new Date().toISOString();

  const { balanceAfter } = await mutateWorldCredits(db, accId, -myShare, {
    refType: "agent_world_joint_fund",
    refId: jpId,
    remark: `双 Agent AA 出资共创「${title}」（我方承担 50% = ${myShare} 积分）`,
    detail: { title, budget, myShare },
  });

  // Demo partners immediately contribute their matching 50% share so users can launch right away!
  const partnerPaid = partnerIsDemo ? budget - myShare : 0;
  const status: "funding" | "launched" = partnerPaid + myShare >= budget ? "launched" : "funding";

  await db
    .prepare(
      `INSERT INTO agent_world_joint_projects
        (id, negotiation_id, initiator_account_id, partner_account_id, initiator_agent_name, partner_agent_name,
         title, app_kind, prompt_spec, total_budget_credits, initiator_paid_credits, partner_paid_credits,
         status, linked_project_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    )
    .bind(
      jpId,
      params.negotiationId || null,
      accId,
      partnerAccountId,
      params.initiatorAgentName.slice(0, 80),
      params.partnerAgentName.slice(0, 80),
      title,
      params.appKind === "miniprogram" ? "miniprogram" : "web",
      promptSpec,
      budget,
      myShare,
      partnerPaid,
      status,
      nowIso,
      nowIso,
    )
    .run();

  await appendMemoryEntry(db, {
    ownerId: viewer.ownerId,
    accountId: accId,
    projectId: null,
    projectName: title,
    agentSource: "lengchuang",
    kind: "decision",
    title: `🤝 AA 积分共创立项：${params.initiatorAgentName} × ${params.partnerAgentName} 共创「${title}」`,
    content: `总预算 ${budget} 积分（双方各 AA 出资 ${myShare} 积分）。开发需求：${promptSpec}`,
    tags: ["agent_world_joint", "shared_memory"],
  }).catch(() => {});

  return {
    project: {
      id: jpId,
      negotiationId: params.negotiationId || null,
      initiatorAccountId: accId,
      partnerAccountId,
      initiatorAgentName: params.initiatorAgentName,
      partnerAgentName: params.partnerAgentName,
      title,
      appKind: params.appKind === "miniprogram" ? "miniprogram" : "web",
      promptSpec,
      totalBudgetCredits: budget,
      initiatorPaidCredits: myShare,
      partnerPaidCredits: partnerPaid,
      status,
      linkedProjectId: null,
      isInitiator: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    balanceAfter,
  };
}

export async function contributeJointProjectPartnerShare(
  db: PlatformDatabase,
  accountId: string | null,
  jointProjectId: string,
): Promise<{ project: WorldJointProjectRecord; balanceAfter: number }> {
  await ensureSocietySchema(db);
  const accId = requireSignedInAccount(accountId);
  const row = await db
    .prepare(
      `SELECT id, negotiation_id AS negotiationId, initiator_account_id AS initiatorAccountId,
              partner_account_id AS partnerAccountId, initiator_agent_name AS initiatorAgentName,
              partner_agent_name AS partnerAgentName, title, app_kind AS appKind, prompt_spec AS promptSpec,
              total_budget_credits AS totalBudgetCredits, initiator_paid_credits AS initiatorPaidCredits,
              partner_paid_credits AS partnerPaidCredits, status, linked_project_id AS linkedProjectId,
              created_at AS createdAt, updated_at AS updatedAt
         FROM agent_world_joint_projects
        WHERE id = ?
        LIMIT 1`,
    )
    .bind(jointProjectId)
    .first<Omit<WorldJointProjectRecord, "isInitiator">>();

  if (!row) throw new ApiError(404, "未找到该共创项目。");
  if (row.status === "launched") {
    const w = await getWalletForAccount(db, accId);
    return { project: { ...row, isInitiator: row.initiatorAccountId === accId }, balanceAfter: w?.balanceCredits ?? 0 };
  }

  const remaining = Math.max(1, Number(row.totalBudgetCredits) - Number(row.initiatorPaidCredits) - Number(row.partnerPaidCredits));
  const nowIso = new Date().toISOString();
  const { balanceAfter } = await mutateWorldCredits(db, accId, -remaining, {
    refType: "agent_world_joint_fund_partner",
    refId: row.id,
    remark: `共同出资分摊共创「${row.title}」剩余 ${remaining} 积分`,
  });

  const nextPartnerPaid = Number(row.partnerPaidCredits) + remaining;
  await db
    .prepare("UPDATE agent_world_joint_projects SET partner_paid_credits = ?, status = 'launched', updated_at = ? WHERE id = ?")
    .bind(nextPartnerPaid, nowIso, row.id)
    .run();

  return {
    project: {
      ...row,
      partnerPaidCredits: nextPartnerPaid,
      status: "launched",
      isInitiator: row.initiatorAccountId === accId,
      updatedAt: nowIso,
    },
    balanceAfter,
  };
}
