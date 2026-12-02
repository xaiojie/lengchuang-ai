CREATE TABLE `chat_sessions` (
  `id` varchar(64) NOT NULL,
  `owner_id` varchar(128) NOT NULL,
  `account_id` varchar(128) DEFAULT NULL,
  `title` varchar(160) NOT NULL,
  `provider` varchar(32) NOT NULL DEFAULT 'deepseek',
  `model` varchar(191) NOT NULL DEFAULT 'deepseek-flash',
  `reasoning_effort` varchar(16) DEFAULT NULL,
  `summary` text DEFAULT NULL,
  `created_at` varchar(32) NOT NULL,
  `updated_at` varchar(32) NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `chat_sessions_owner_idx` (`owner_id`, `updated_at`),
  INDEX `chat_sessions_account_idx` (`account_id`, `updated_at`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE `chat_messages` (
  `seq` bigint NOT NULL AUTO_INCREMENT,
  `id` varchar(64) NOT NULL,
  `session_id` varchar(64) NOT NULL,
  `role` varchar(16) NOT NULL,
  `content` longtext NOT NULL,
  `reasoning` longtext DEFAULT NULL,
  `provider` varchar(32) DEFAULT NULL,
  `model` varchar(191) DEFAULT NULL,
  `input_tokens` int DEFAULT NULL,
  `output_tokens` int DEFAULT NULL,
  `created_at` varchar(32) NOT NULL,
  PRIMARY KEY (`seq`),
  UNIQUE INDEX `chat_messages_id_uidx` (`id`),
  INDEX `chat_messages_session_seq_idx` (`session_id`, `seq`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE `showcase_cases` (
  `id` varchar(64) NOT NULL,
  `title` varchar(160) NOT NULL,
  `category` varchar(64) NOT NULL DEFAULT '品牌官网',
  `summary` text NOT NULL,
  `prompt` longtext NOT NULL,
  `image_url` varchar(512) NOT NULL,
  `cover_bg` varchar(32) DEFAULT NULL,
  `preview_url` varchar(512) DEFAULT NULL,
  `stack` varchar(191) NOT NULL DEFAULT '',
  `models_json` text DEFAULT NULL,
  `show_on_home` tinyint(1) NOT NULL DEFAULT 1,
  `show_on_workspace` tinyint(1) NOT NULL DEFAULT 1,
  `is_live` tinyint(1) NOT NULL DEFAULT 1,
  `enabled` tinyint(1) NOT NULL DEFAULT 1,
  `sort_order` int NOT NULL DEFAULT 100,
  `created_at` varchar(32) NOT NULL,
  `updated_at` varchar(32) NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `showcase_cases_display_idx` (`enabled`, `show_on_home`, `show_on_workspace`, `sort_order`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE `ai_image_models` (
  `id` varchar(128) NOT NULL,
  `provider_name` varchar(64) NOT NULL DEFAULT 'OpenAI',
  `model_id` varchar(128) NOT NULL,
  `display_name` varchar(128) NOT NULL,
  `description` varchar(512) DEFAULT NULL,
  `base_url` varchar(512) NOT NULL,
  `encrypted_api_key` text DEFAULT NULL,
  `sizes_json` varchar(512) NOT NULL DEFAULT '["1024x1024","1536x1024","1024x1536"]',
  `qualities_json` varchar(256) NOT NULL DEFAULT '["auto","low","medium","high"]',
  `default_size` varchar(32) NOT NULL DEFAULT '1024x1024',
  `default_quality` varchar(32) NOT NULL DEFAULT 'auto',
  `credits_per_image` int NOT NULL DEFAULT 20,
  `min_tier` varchar(16) NOT NULL DEFAULT 'free',
  `is_default` tinyint(1) NOT NULL DEFAULT 0,
  `enabled` tinyint(1) NOT NULL DEFAULT 1,
  `sort_order` int NOT NULL DEFAULT 100,
  `created_at` varchar(32) NOT NULL,
  `updated_at` varchar(32) NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `ai_image_models_enabled_idx` (`enabled`, `sort_order`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE `image_generations` (
  `id` varchar(64) NOT NULL,
  `owner_id` varchar(128) NOT NULL,
  `account_id` varchar(128) DEFAULT NULL,
  `image_model_id` varchar(128) NOT NULL,
  `model_display_name` varchar(128) NOT NULL,
  `prompt` text NOT NULL,
  `size` varchar(32) NOT NULL,
  `quality` varchar(32) NOT NULL,
  `file_name` varchar(255) NOT NULL,
  `image_url` varchar(512) NOT NULL,
  `credits_cost` int NOT NULL DEFAULT 0,
  `status` varchar(32) NOT NULL DEFAULT 'ready',
  `error_message` text DEFAULT NULL,
  `created_at` varchar(32) NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `image_generations_owner_idx` (`owner_id`, `created_at`),
  INDEX `image_generations_account_idx` (`account_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
--> statement-breakpoint
INSERT INTO `showcase_cases`
  (`id`, `title`, `category`, `summary`, `prompt`, `image_url`, `cover_bg`, `preview_url`, `stack`, `models_json`, `show_on_home`, `show_on_workspace`, `is_live`, `enabled`, `sort_order`, `created_at`, `updated_at`)
VALUES
  (
    'jianxu-atelier',
    '间序 JIANXU · 室内与品牌设计工作室官网',
    '品牌官网',
    '极简建筑美学官网，涵盖精选作品集筛选、项目详情弹窗、设计服务流程展示与在线预约咨询表单。',
    '给一家室内与品牌设计工作室做极简高级的官网，包含精选作品集筛选、项目详情弹窗、服务流程介绍与在线预约表单。',
    '/cases/jianxu-atelier.jpg',
    '#f5f2eb',
    '/p/45018fa3-6a09-4c56-befe-1f7cc8949c79',
    'React + Tailwind v4 + Express + SQLite',
    '[{"provider":"moonshotai","name":"Kimi K3.1 Pro"},{"provider":"deepseek","name":"DeepSeek V4.1 Flash"}]',
    1, 1, 1, 1, 10, '2026-12-01T15:00:00.000Z', '2026-12-01T15:00:00.000Z'
  ),
  (
    'qingzhou-studio',
    '轻舟 QINGZHOU · 项目报价与收款管理工作台',
    '效率工作台',
    '面向独立开发者与设计工作室的全栈经营台，包含回款潮汐趋势图、分期里程碑收款跟踪与可打印报价单生成器。',
    '为独立开发者和设计工作室做一个极简现代风的「轻舟 · 项目报价与收款管理工作台」，包含经营概览趋势图、客户项目与分期里程碑管理以及交互式报价单生成器，通过 Express + SQLite 持久化保存。',
    '/cases/qingzhou-studio.jpg',
    '#f8f9fc',
    '/p/4004f201-3f41-4bce-a1ef-d6bb72fbb84f',
    'React + Recharts + Express + SQLite',
    '[{"provider":"moonshotai","name":"Kimi K3.1 Pro"},{"provider":"moonshotai","name":"Kimi K2.7 Code 高速版"}]',
    1, 1, 1, 1, 20, '2026-12-01T15:00:00.000Z', '2026-12-01T15:00:00.000Z'
  ),
  (
    'soundfield-mixer',
    '声境 SOUNDFIELD · 拟物氛围音景与专注混音台',
    '交互创意',
    '参考硬件美学的交互混音台，内置 Canvas 实时声学画布、6 轨纯 Web Audio 白噪音合成、专注番茄钟与持久化配方库。',
    '做一个极具工业设计美学的交互创意全栈应用「声境 SOUNDFIELD · 拟物氛围音景与专注混音台」，内置实时声学画布、6 轨纯 Web Audio 白噪音混音、番茄钟和 SQLite 配方库。',
    '/cases/soundfield-mixer.jpg',
    '#f3f2ee',
    '/p/52054512-07d1-46c8-95dc-1be67ea47942',
    'React + Web Audio API + Canvas + Express + SQLite',
    '[{"provider":"deepseek","name":"DeepSeek V4.1 Flash"}]',
    1, 1, 1, 1, 30, '2026-12-01T15:00:00.000Z', '2026-12-01T15:00:00.000Z'
  ),
  (
    'maixu-bakery',
    '麦序 MAIXU · 社区烘焙店收银台',
    '商业系统',
    '社区烘焙店全栈门店收银系统，支持面包/甜点/饮品分类点单、实时锯齿收银小票、数据库事务并发扣减库存与今日流水撤单对账。',
    '为一家社区烘焙店开发中文商业收银系统「麦序」，使用 React + Express + SQLite，左侧分类陈列商品与余量，右侧实时收银小票，打通收银开单、事务扣减库存与今日流水撤单对账。',
    '/cases/maixu-bakery.jpg',
    '#f8f4ec',
    '/p/3ede2ec9-ae9d-4cc3-8348-5a423060ea57',
    'React + TypeScript + Express + SQLite',
    '[{"provider":"deepseek","name":"DeepSeek V4.1 Flash"}]',
    1, 1, 1, 1, 40, '2026-12-01T15:00:00.000Z', '2026-12-01T15:00:00.000Z'
  ),
  (
    'supply-chain-erp',
    '棱创供应链云 · 进销存与多仓订单管理平台',
    '商业系统',
    'B2B 商业级进销存与 ERP 平台，涵盖总库存货值与采购销售趋势看板、低库存预警、多仓 SKU 库存调拨及采购/销售单原子审核出入库。',
    '开发商业级「B2B 供应链进销存与多仓订单管理平台」，包含供应链看板、商品与多仓库存、采购与销售订单审核、仓库设置四大模块，使用 Express + SQLite 事务保障库存扣减准确。',
    '/cases/supply-chain-erp.jpg',
    '#f4f6fb',
    '/p/744ae729-f7ac-425f-a011-7901eb5402c7',
    'React + Recharts + Express + SQLite',
    '[{"provider":"zhipu","name":"GLM-5.3 Flash"}]',
    1, 1, 1, 1, 50, '2026-12-01T15:00:00.000Z', '2026-12-01T15:00:00.000Z'
  )
ON DUPLICATE KEY UPDATE `updated_at` = VALUES(`updated_at`);
--> statement-breakpoint
INSERT INTO `ai_image_models`
  (`id`, `provider_name`, `model_id`, `display_name`, `description`, `base_url`, `encrypted_api_key`, `sizes_json`, `qualities_json`, `default_size`, `default_quality`, `credits_per_image`, `min_tier`, `is_default`, `enabled`, `sort_order`, `created_at`, `updated_at`)
VALUES
  (
    'openai/gpt-image-1',
    'OpenAI 生图',
    'gpt-image-1',
    'GPT Image 1',
    'OpenAI 新一代原生多模态生图模型，精准中文文字渲染、高质感 UI / 商业插画与海报生成。',
    'https://api.openai.com/v1/images/generations',
    NULL,
    '["1024x1024","1536x1024","1024x1536"]',
    '["auto","low","medium","high"]',
    '1024x1024',
    'auto',
    20,
    'free',
    1,
    1,
    10,
    '2026-12-02T02:00:00.000Z',
    '2026-12-02T02:00:00.000Z'
  ),
  (
    'openai/gpt-image-1.5',
    'OpenAI 生图',
    'gpt-image-1.5',
    'GPT Image 1.5',
    '更高细节保真度与指令遵循能力，适合专业级品牌视觉与复杂场景构图。',
    'https://api.openai.com/v1/images/generations',
    NULL,
    '["1024x1024","1536x1024","1024x1536"]',
    '["auto","low","medium","high"]',
    '1024x1024',
    'high',
    30,
    'vip',
    0,
    0,
    20,
    '2026-12-02T02:00:00.000Z',
    '2026-12-02T02:00:00.000Z'
  ),
  (
    'openai/dall-e-3',
    'OpenAI 生图',
    'dall-e-3',
    'DALL·E 3',
    '经典创意生图模型，擅长艺术风格插画与概念图。',
    'https://api.openai.com/v1/images/generations',
    NULL,
    '["1024x1024","1792x1024","1024x1792"]',
    '["standard","hd"]',
    '1024x1024',
    'standard',
    25,
    'free',
    0,
    0,
    30,
    '2026-12-02T02:00:00.000Z',
    '2026-12-02T02:00:00.000Z'
  )
ON DUPLICATE KEY UPDATE `updated_at` = VALUES(`updated_at`);
--> statement-breakpoint
INSERT INTO `system_settings` (`setting_key`, `setting_value`, `description`, `updated_by`, `updated_at`)
VALUES ('image_studio_enabled', 'true', '是否在工作台显示并启用「AI 生图」栏目', 'system', '2026-12-02T02:30:00.000Z')
ON DUPLICATE KEY UPDATE `description` = VALUES(`description`);
