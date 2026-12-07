-- Video Studio (MiniMax Hailuo): ai_video_models, video_generations, minimax provider seed, and video_studio_enabled toggle

CREATE TABLE IF NOT EXISTS `ai_video_models` (
  `id` varchar(128) NOT NULL,
  `provider_id` varchar(64) DEFAULT NULL,
  `provider_name` varchar(64) NOT NULL DEFAULT 'MiniMax',
  `model_id` varchar(128) NOT NULL,
  `display_name` varchar(128) NOT NULL,
  `description` varchar(500) NOT NULL DEFAULT '',
  `base_url` varchar(255) NOT NULL DEFAULT '',
  `encrypted_api_key` text DEFAULT NULL,
  `modes_json` varchar(255) NOT NULL DEFAULT '["t2v","i2v"]',
  `resolutions_json` varchar(255) NOT NULL DEFAULT '["768P","1080P"]',
  `durations_json` varchar(255) NOT NULL DEFAULT '[6,10]',
  `default_resolution` varchar(32) NOT NULL DEFAULT '768P',
  `default_duration` int NOT NULL DEFAULT 6,
  `credits_per_video` int NOT NULL DEFAULT 80,
  `min_tier` varchar(16) NOT NULL DEFAULT 'free',
  `is_default` tinyint(1) NOT NULL DEFAULT 0,
  `enabled` tinyint(1) NOT NULL DEFAULT 1,
  `sort_order` int NOT NULL DEFAULT 100,
  `updated_at` varchar(64) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_video_models_provider` (`provider_id`),
  KEY `idx_video_models_enabled_sort` (`enabled`, `sort_order`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `video_generations` (
  `id` varchar(64) NOT NULL,
  `owner_id` varchar(64) NOT NULL,
  `account_id` varchar(64) DEFAULT NULL,
  `video_model_id` varchar(128) NOT NULL,
  `model_display_name` varchar(128) NOT NULL,
  `mode` varchar(16) NOT NULL DEFAULT 't2v',
  `prompt` text NOT NULL,
  `resolution` varchar(32) NOT NULL DEFAULT '768P',
  `duration` int NOT NULL DEFAULT 6,
  `prompt_optimizer` tinyint(1) NOT NULL DEFAULT 1,
  `has_first_frame` tinyint(1) NOT NULL DEFAULT 0,
  `upstream_task_id` varchar(128) DEFAULT NULL,
  `upstream_file_id` varchar(128) DEFAULT NULL,
  `upstream_download_url` text DEFAULT NULL,
  `file_name` varchar(191) NOT NULL DEFAULT '',
  `file_size` bigint NOT NULL DEFAULT 0,
  `video_width` int DEFAULT NULL,
  `video_height` int DEFAULT NULL,
  `credits_cost` int NOT NULL DEFAULT 0,
  `credits_refunded` tinyint(1) NOT NULL DEFAULT 0,
  `status` varchar(24) NOT NULL DEFAULT 'preparing',
  `error_message` varchar(500) DEFAULT NULL,
  `created_at` varchar(64) NOT NULL,
  `updated_at` varchar(64) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_video_gen_owner_created` (`owner_id`, `created_at`),
  KEY `idx_video_gen_account_created` (`account_id`, `created_at`),
  KEY `idx_video_gen_model` (`video_model_id`),
  KEY `idx_video_gen_status` (`status`, `updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--> statement-breakpoint

INSERT IGNORE INTO `ai_providers`
  (`id`, `name`, `protocol`, `base_url`, `encrypted_api_key`, `is_domestic`, `enabled`, `sort_order`, `updated_at`)
VALUES
  ('minimax', 'MiniMax 海螺', 'openai_chat', 'https://api.minimaxi.com/v1', NULL, 1, 1, 50, '2026-12-07T13:00:00.000Z');

--> statement-breakpoint

INSERT IGNORE INTO `ai_video_models`
  (`id`, `provider_id`, `provider_name`, `model_id`, `display_name`, `description`, `base_url`, `encrypted_api_key`, `modes_json`, `resolutions_json`, `durations_json`, `default_resolution`, `default_duration`, `credits_per_video`, `min_tier`, `is_default`, `enabled`, `sort_order`, `updated_at`)
VALUES
  ('minimax/MiniMax-Hailuo-2.3', 'minimax', 'MiniMax 海螺', 'MiniMax-Hailuo-2.3', '海螺 Hailuo 2.3', 'MiniMax 最新旗舰视频模型，支持文生视频与首帧图生视频，物理运动自然、电影级光影质感。', '', NULL, '["t2v","i2v"]', '["768P","1080P"]', '[6,10]', '768P', 6, 80, 'free', 1, 1, 10, '2026-12-07T13:00:00.000Z'),
  ('minimax/MiniMax-Hailuo-2.3-Fast', 'minimax', 'MiniMax 海螺', 'MiniMax-Hailuo-2.3-Fast', '海螺 Hailuo 2.3 Fast', 'MiniMax 高速图生视频模型，响应更快、性价比更高，适合根据首帧图片快速生成动态短片。', '', NULL, '["i2v"]', '["768P","1080P"]', '[6,10]', '768P', 6, 55, 'free', 0, 1, 20, '2026-12-07T13:00:00.000Z'),
  ('minimax/MiniMax-Hailuo-02', 'minimax', 'MiniMax 海螺', 'MiniMax-Hailuo-02', '海螺 Hailuo 02', '经典高性价比影视级视频模型，支持文生/图生视频与专业运镜指令。', '', NULL, '["t2v","i2v"]', '["768P","1080P"]', '[6,10]', '768P', 6, 60, 'free', 0, 1, 30, '2026-12-07T13:00:00.000Z');

--> statement-breakpoint

INSERT IGNORE INTO `system_settings` (`setting_key`, `setting_value`, `description`, `updated_by`, `updated_at`)
VALUES ('video_studio_enabled', 'true', '是否在工作台显示并启用「AI 视频」栏目', 'system', '2026-12-07T13:00:00.000Z');
