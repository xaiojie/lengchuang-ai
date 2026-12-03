-- App Plaza (Marketplace), Creator Cash Accounts, Withdrawals (20% platform fee, >= 100 CNY), and Mini Program project kind

ALTER TABLE projects
  ADD COLUMN app_kind varchar(32) NOT NULL DEFAULT 'web' AFTER title;

CREATE TABLE IF NOT EXISTS plaza_apps (
  project_id varchar(191) NOT NULL,
  account_id varchar(191) NOT NULL,
  title varchar(120) NOT NULL,
  summary varchar(600) NOT NULL DEFAULT '',
  category varchar(64) NOT NULL DEFAULT '效率工具',
  app_kind varchar(32) NOT NULL DEFAULT 'web',
  price_fen int NOT NULL DEFAULT 0,
  status varchar(24) NOT NULL DEFAULT 'listed',
  featured tinyint(1) NOT NULL DEFAULT 0,
  purchase_count int NOT NULL DEFAULT 0,
  total_revenue_fen bigint NOT NULL DEFAULT 0,
  view_count int NOT NULL DEFAULT 0,
  created_at varchar(64) NOT NULL,
  updated_at varchar(64) NOT NULL,
  PRIMARY KEY (project_id),
  KEY idx_plaza_apps_public (status, featured, updated_at),
  KEY idx_plaza_apps_account (account_id, updated_at),
  KEY idx_plaza_apps_category (category, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS plaza_app_purchases (
  id varchar(191) NOT NULL,
  project_id varchar(191) NOT NULL,
  buyer_account_id varchar(191) NOT NULL,
  creator_account_id varchar(191) NOT NULL,
  order_no varchar(128) NOT NULL,
  amount_fen int NOT NULL DEFAULT 0,
  created_at varchar(64) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_plaza_purchase_order (order_no),
  UNIQUE KEY uq_plaza_buyer_app (project_id, buyer_account_id),
  KEY idx_plaza_purchases_creator (creator_account_id, created_at),
  KEY idx_plaza_purchases_buyer (buyer_account_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS creator_cash_accounts (
  account_id varchar(191) NOT NULL,
  balance_fen bigint NOT NULL DEFAULT 0,
  frozen_fen bigint NOT NULL DEFAULT 0,
  total_earned_fen bigint NOT NULL DEFAULT 0,
  total_withdrawn_fen bigint NOT NULL DEFAULT 0,
  total_platform_fee_fen bigint NOT NULL DEFAULT 0,
  updated_at varchar(64) NOT NULL,
  PRIMARY KEY (account_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS creator_cash_ledger (
  id varchar(191) NOT NULL,
  account_id varchar(191) NOT NULL,
  kind varchar(32) NOT NULL,
  delta_fen bigint NOT NULL,
  balance_after_fen bigint NOT NULL,
  ref_type varchar(32) NOT NULL,
  ref_id varchar(191) NOT NULL,
  remark varchar(255) NOT NULL DEFAULT '',
  created_at varchar(64) NOT NULL,
  PRIMARY KEY (id),
  KEY idx_creator_cash_ledger_acc (account_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS creator_withdrawals (
  id varchar(191) NOT NULL,
  withdrawal_no varchar(64) NOT NULL,
  account_id varchar(191) NOT NULL,
  gross_amount_fen bigint NOT NULL,
  platform_fee_fen bigint NOT NULL,
  net_payout_fen bigint NOT NULL,
  payout_method varchar(32) NOT NULL,
  payout_account varchar(191) NOT NULL,
  payout_name varchar(120) NOT NULL,
  payout_extra varchar(255) DEFAULT NULL,
  status varchar(24) NOT NULL DEFAULT 'pending',
  admin_remark varchar(255) DEFAULT NULL,
  processed_by varchar(120) DEFAULT NULL,
  processed_at varchar(64) DEFAULT NULL,
  created_at varchar(64) NOT NULL,
  updated_at varchar(64) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_creator_withdrawal_no (withdrawal_no),
  KEY idx_creator_withdrawals_status (status, created_at),
  KEY idx_creator_withdrawals_acc (account_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
