-- Agent World 4.0: Friendships & GTA6/Arcade Victory Reward Ledger
CREATE TABLE IF NOT EXISTS agent_world_friendships (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_world_reward_claims (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  account_id VARCHAR(64) NOT NULL,
  claim_day VARCHAR(16) NOT NULL,
  source_type VARCHAR(24) NOT NULL,
  mission_key VARCHAR(64) NOT NULL,
  reward_credits INT NOT NULL,
  detail VARCHAR(255) NOT NULL DEFAULT '',
  created_at VARCHAR(40) NOT NULL,
  KEY idx_aw_reward_acc_day (account_id, claim_day, source_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
