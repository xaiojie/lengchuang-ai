-- Seed MiniMax H3 / H3 Highspeed / H3 Lite (V2 omni-modal video generation with native stereo audio, up to 2K & 15s)

UPDATE `ai_video_models` SET `is_default` = 0 WHERE `id` = 'minimax/MiniMax-Hailuo-2.3';

--> statement-breakpoint

INSERT IGNORE INTO `ai_video_models`
  (`id`, `provider_id`, `provider_name`, `model_id`, `display_name`, `description`, `base_url`, `encrypted_api_key`, `modes_json`, `resolutions_json`, `durations_json`, `default_resolution`, `default_duration`, `credits_per_video`, `min_tier`, `is_default`, `enabled`, `sort_order`, `updated_at`)
VALUES
  ('minimax/MiniMax-H3', 'minimax', 'MiniMax 海螺', 'MiniMax-H3', 'MiniMax H3 旗舰版', '最新一代全模态视频旗舰，支持原生 32kHz 立体声音画同步、最高 2K 超清、5~15 秒长镜头与多画幅比例。', '', NULL, '["t2v","i2v"]', '["768P","2K"]', '[5,8,10,15]', '768P', 5, 100, 'free', 1, 1, 5, '2026-12-07T13:48:00.000Z'),
  ('minimax/MiniMax-H3-Highspeed', 'minimax', 'MiniMax 海螺', 'MiniMax-H3-Highspeed', 'MiniMax H3 高速版', 'MiniMax H3 高速生成版本，兼顾原生音画质量与极速出片，支持 480P / 768P 与 5~15 秒时长。', '', NULL, '["t2v","i2v"]', '["480P","768P"]', '[5,8,10,15]', '768P', 5, 65, 'free', 0, 1, 7, '2026-12-07T13:48:00.000Z'),
  ('minimax/MiniMax-H3-Lite', 'minimax', 'MiniMax 海螺', 'MiniMax-H3-Lite', 'MiniMax H3 轻量版', 'MiniMax H3 轻量高性价比版本，适合日常短视频创意探索与快速分镜试片。', '', NULL, '["t2v","i2v"]', '["480P","768P"]', '[5,8,10]', '768P', 5, 45, 'free', 0, 1, 9, '2026-12-07T13:48:00.000Z');
