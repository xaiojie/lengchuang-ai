-- 0022_agent_sync_memory.sql
-- Multi-Agent Shared Memory (MCP) & Cross-Platform Chat/Workspace Sync

CREATE TABLE IF NOT EXISTS agent_mcp_tokens (
  id VARCHAR(36) PRIMARY KEY,
  account_id VARCHAR(36) NOT NULL,
  owner_id VARCHAR(36) NOT NULL,
  label VARCHAR(64) NOT NULL DEFAULT '默认协同令牌',
  token_hash CHAR(64) NOT NULL UNIQUE,
  token_prefix VARCHAR(32) NOT NULL,
  last_used_at VARCHAR(40) NULL,
  created_at VARCHAR(40) NOT NULL,
  revoked_at VARCHAR(40) NULL,
  INDEX idx_agent_mcp_tokens_account (account_id, revoked_at),
  INDEX idx_agent_mcp_tokens_owner (owner_id, revoked_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS agent_memory_entries (
  id VARCHAR(36) PRIMARY KEY,
  owner_id VARCHAR(36) NOT NULL,
  account_id VARCHAR(36) NULL,
  project_id VARCHAR(36) NULL,
  project_name VARCHAR(128) NOT NULL DEFAULT '',
  agent_source VARCHAR(32) NOT NULL DEFAULT 'lengchuang',
  kind VARCHAR(32) NOT NULL DEFAULT 'work_log',
  title VARCHAR(180) NOT NULL,
  content LONGTEXT NOT NULL,
  files_json TEXT NULL,
  tags_json TEXT NULL,
  created_at VARCHAR(40) NOT NULL,
  updated_at VARCHAR(40) NOT NULL,
  INDEX idx_agent_memory_owner_proj (owner_id, project_id, created_at),
  INDEX idx_agent_memory_account_time (account_id, created_at),
  INDEX idx_agent_memory_source (agent_source, kind)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
