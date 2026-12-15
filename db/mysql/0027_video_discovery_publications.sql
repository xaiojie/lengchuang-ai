-- Track AI Video Studio -> Prism Discovery publications (idempotent + display badges)

CREATE TABLE IF NOT EXISTS `video_discovery_publications` (
  `video_id` varchar(64) NOT NULL,
  `owner_id` varchar(64) NOT NULL,
  `account_id` varchar(128) DEFAULT NULL,
  `discovery_post_id` varchar(128) NOT NULL,
  `discovery_media_id` varchar(128) NOT NULL DEFAULT '',
  `title` varchar(160) NOT NULL,
  `category` varchar(32) NOT NULL,
  `auto_classified` tinyint(1) NOT NULL DEFAULT 1,
  `created_at` varchar(64) NOT NULL,
  PRIMARY KEY (`video_id`),
  KEY `idx_vdp_owner` (`owner_id`, `created_at`),
  KEY `idx_vdp_account` (`account_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
