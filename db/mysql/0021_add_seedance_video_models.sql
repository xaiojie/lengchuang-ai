-- 0021_add_seedance_video_models.sql
-- Seedance 2.0 / 2.5 视频模型（百度千帆 fireseries 网关，单模型独立密钥）

INSERT INTO ai_providers (id, name, protocol, base_url, is_domestic, enabled, sort_order, updated_at)
VALUES (
  'seedance',
  'Seedance 视频引擎',
  'openai-compatible',
  'https://aigateway.ruielife.com/qianfan/beta/video/generations/qianfan-video/fireseries',
  1,
  1,
  75,
  '2026-12-08T16:00:00.000Z'
)
ON DUPLICATE KEY UPDATE
  name = VALUES(name),
  base_url = VALUES(base_url),
  enabled = 1,
  updated_at = VALUES(updated_at);
--> statement-breakpoint

UPDATE ai_video_models SET is_default = 0 WHERE is_default = 1;
--> statement-breakpoint

INSERT INTO ai_video_models
  (id, provider_id, provider_name, model_id, display_name, description, base_url,
   modes_json, resolutions_json, durations_json, default_resolution, default_duration,
   credits_per_video, min_tier, is_default, enabled, sort_order, updated_at)
VALUES
  (
    'seedance/Seedance-2.0-Mini-Atlas',
    'seedance',
    'Seedance 视频引擎',
    'Seedance-2.0-Mini-Atlas',
    'Seedance 2.0 Mini',
    'Seedance 2.0 轻量高性价比版本，支持文生视频、首帧图生视频与原生音画同步，适合日常短视频素材制作与多方案试片。',
    'https://aigateway.ruielife.com/qianfan/beta/video/generations/qianfan-video/fireseries',
    '["t2v","i2v"]',
    '["480p","720p"]',
    '[5,8,10,12]',
    '480p',
    5,
    100,
    'free',
    1,
    1,
    1,
    '2026-12-08T16:00:00.000Z'
  ),
  (
    'seedance/Seedance-2.0-Atlas',
    'seedance',
    'Seedance 视频引擎',
    'Seedance-2.0-Atlas',
    'Seedance 2.0 品质版',
    'Seedance 2.0 侧重生成品质的版本，支持最高 1080p 超清与音视频联合生成，角色特征、动作与镜头风格高度一致。',
    'https://aigateway.ruielife.com/qianfan/beta/video/generations/qianfan-video/fireseries',
    '["t2v","i2v"]',
    '["480p","720p","1080p"]',
    '[5,8,10,12]',
    '720p',
    5,
    260,
    'free',
    0,
    1,
    2,
    '2026-12-08T16:00:00.000Z'
  ),
  (
    'seedance/Seedance-2.5-Atlas',
    'seedance',
    'Seedance 视频引擎',
    'Seedance-2.5-Atlas',
    'Seedance 2.5 旗舰版',
    '新一代旗舰视频模型，以长叙事与精细化控制为特点，增强镜头衔接、多模态参考与音视频联合表现，适合连贯故事与专业成片。',
    'https://aigateway.ruielife.com/qianfan/beta/video/generations/qianfan-video/fireseries',
    '["t2v","i2v"]',
    '["480p","720p","1080p"]',
    '[5,8,10,12,15]',
    '720p',
    5,
    400,
    'free',
    0,
    1,
    3,
    '2026-12-08T16:00:00.000Z'
  )
ON DUPLICATE KEY UPDATE
  provider_id = VALUES(provider_id),
  provider_name = VALUES(provider_name),
  display_name = VALUES(display_name),
  description = VALUES(description),
  base_url = VALUES(base_url),
  modes_json = VALUES(modes_json),
  resolutions_json = VALUES(resolutions_json),
  durations_json = VALUES(durations_json),
  default_resolution = VALUES(default_resolution),
  default_duration = VALUES(default_duration),
  credits_per_video = VALUES(credits_per_video),
  is_default = VALUES(is_default),
  enabled = VALUES(enabled),
  sort_order = VALUES(sort_order),
  updated_at = VALUES(updated_at);
