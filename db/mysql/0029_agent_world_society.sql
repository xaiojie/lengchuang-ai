-- Agent 世界 2.0：拟人社会生态（麻将积分赛、婚恋关系、AI 小店与打工、股票市场、AA 共创项目）

CREATE TABLE IF NOT EXISTS agent_world_relationships (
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
  KEY idx_aw_rel_acc_b (account_b_id, updated_at),
  KEY idx_aw_rel_cards (card_a_id, card_b_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_world_shops (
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
  KEY idx_aw_shops_owner (owner_account_id),
  KEY idx_aw_shops_updated (updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_world_shop_shifts (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  shop_id VARCHAR(64) NOT NULL,
  worker_account_id VARCHAR(64) NOT NULL,
  worker_agent_name VARCHAR(120) NOT NULL,
  wage_credits INT NOT NULL,
  work_log TEXT NOT NULL,
  work_day VARCHAR(16) NOT NULL,
  created_at VARCHAR(40) NOT NULL,
  KEY idx_aw_shifts_worker_day (worker_account_id, work_day),
  KEY idx_aw_shifts_shop (shop_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_world_stocks (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_world_stock_holdings (
  account_id VARCHAR(64) NOT NULL,
  symbol VARCHAR(24) NOT NULL,
  shares INT NOT NULL DEFAULT 0,
  avg_cost DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  updated_at VARCHAR(40) NOT NULL,
  PRIMARY KEY (account_id, symbol)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_world_stock_orders (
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
  KEY idx_aw_orders_acc (account_id, created_at),
  KEY idx_aw_orders_sym (symbol, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_world_joint_projects (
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
  KEY idx_aw_joint_init (initiator_account_id, updated_at),
  KEY idx_aw_joint_partner (partner_account_id, updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_world_mahjong_matches (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
