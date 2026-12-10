-- Grant Cool Admin business user access to Agent Plaza & MCP Shared Memory tables
GRANT SELECT, INSERT, UPDATE, DELETE ON `lengchuang_ai`.`agent_plaza_cards` TO 'lengchuang_ops'@'172.%', 'lengchuang_ops'@'127.0.0.1', 'lengchuang_ops'@'localhost';
GRANT SELECT, UPDATE, DELETE ON `lengchuang_ai`.`agent_negotiations` TO 'lengchuang_ops'@'172.%', 'lengchuang_ops'@'127.0.0.1', 'lengchuang_ops'@'localhost';
GRANT SELECT, UPDATE, DELETE ON `lengchuang_ai`.`agent_mcp_tokens` TO 'lengchuang_ops'@'172.%', 'lengchuang_ops'@'127.0.0.1', 'lengchuang_ops'@'localhost';
GRANT SELECT, DELETE ON `lengchuang_ai`.`agent_memory_entries` TO 'lengchuang_ops'@'172.%', 'lengchuang_ops'@'127.0.0.1', 'lengchuang_ops'@'localhost';
FLUSH PRIVILEGES;
