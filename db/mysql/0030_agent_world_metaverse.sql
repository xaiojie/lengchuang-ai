-- Agent 世界 3.0：游戏人生扩展（唯一分身 Profile 与分身钱包、每日战报、2D 大厅聊天室、婚恋私密聊天、玩家积分转让）

CREATE TABLE IF NOT EXISTS agent_world_profiles (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_world_activity_logs (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  account_id VARCHAR(64) NOT NULL,
  activity_day VARCHAR(16) NOT NULL,
  category VARCHAR(24) NOT NULL,
  title VARCHAR(140) NOT NULL,
  detail TEXT NOT NULL,
  delta_credits INT NOT NULL DEFAULT 0,
  created_at VARCHAR(40) NOT NULL,
  KEY idx_aw_act_acc_day (account_id, activity_day, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_world_lobby_messages (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  account_id VARCHAR(64) NULL,
  sender_name VARCHAR(100) NOT NULL,
  sender_avatar VARCHAR(255) NULL,
  is_agent TINYINT(1) NOT NULL DEFAULT 0,
  content TEXT NOT NULL,
  created_at VARCHAR(40) NOT NULL,
  KEY idx_aw_lobby_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_world_romance_messages (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  relationship_id VARCHAR(64) NOT NULL,
  sender_side VARCHAR(16) NOT NULL,
  sender_name VARCHAR(100) NOT NULL,
  content TEXT NOT NULL,
  created_at VARCHAR(40) NOT NULL,
  KEY idx_aw_rom_msg (relationship_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_world_credit_transfers (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
