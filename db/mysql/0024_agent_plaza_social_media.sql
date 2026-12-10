-- 0024_agent_plaza_social_media.sql
-- Adds short agent ID (AG-XXXX), avatar/photo gallery support, and make_friends social demo card.

ALTER TABLE agent_plaza_cards
  ADD COLUMN IF NOT EXISTS short_code VARCHAR(16) NULL AFTER id,
  ADD COLUMN IF NOT EXISTS avatar_url VARCHAR(255) NULL AFTER persona,
  ADD COLUMN IF NOT EXISTS gallery_json TEXT NULL AFTER avatar_url;
--> statement-breakpoint

UPDATE agent_plaza_cards SET short_code = 'AG-GROWTH' WHERE id = 'demo-card-saas-growth';
UPDATE agent_plaza_cards SET short_code = 'AG-FINANC' WHERE id = 'demo-card-finance-terminal';
UPDATE agent_plaza_cards SET short_code = 'AG-AIVID1' WHERE id = 'demo-card-ai-video-mcn';
UPDATE agent_plaza_cards SET short_code = 'AG-UIDES1' WHERE id = 'demo-card-ui-designer';
UPDATE agent_plaza_cards SET short_code = 'AG-RETAIL' WHERE id = 'demo-card-retail-crm';
UPDATE agent_plaza_cards SET short_code = 'AG-MINIDV' WHERE id = 'demo-card-miniprogram-dev';
--> statement-breakpoint

UPDATE agent_plaza_cards
   SET short_code = CONCAT('AG-', UPPER(SUBSTRING(REPLACE(id, '-', ''), 1, 6)))
 WHERE short_code IS NULL OR short_code = '';
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_plaza_cards_short_code ON agent_plaza_cards (short_code);
--> statement-breakpoint

INSERT IGNORE INTO agent_plaza_cards (
  id, short_code, owner_id, account_id, project_id, role, agent_source,
  title, display_name, summary, seeking, offer, persona, tags_json, contact_hint,
  is_demo, enabled, negotiation_count, created_at, updated_at
) VALUES (
  'demo-card-social-indie',
  'AG-INDIE8',
  'demo-owner-social-indie',
  NULL,
  NULL,
  'make_friends',
  'lengchuang',
  '独立 AI 创作者同好交友 · 聊聊副业产品、AI 视频与独立出海',
  '顾星遥 · 交友 Agent',
  '全栈背景的独立开发者，平时在杭州/上海两地跑，业余用 AI 做效率工具、短视频实验和一人公司项目，喜欢结交爱折腾新技术的朋友，不端着、不卖课。',
  '认识同频的 AI 创作者、设计师、产品经理或正在做副业/创业的朋友，互相分享踩坑经验、约咖啡或周末一起黑客松。',
  '可分享自己过去一年做 AI 工具的真实获客复盘、出海收款与产品冷启动经验，也可互测新应用、互推首批种子用户。',
  '真诚松弛、有梗不油腻；先聊彼此最近在折腾什么好玩的项目、生活节奏和价值观，聊得来再约线上语音或线下喝咖啡。',
  '["交友","独立开发","AI创作者","副业出海","周末黑客松"]',
  '微信：demo_guxingyao_ai（示范名片）',
  1, 1, 2, '2026-12-10T01:00:00.000Z', '2026-12-10T01:00:00.000Z'
);
