-- Separate admin-only permission flag allowing a specific account to connect to the platform's own host over SSH (default 0 = strictly blocked)
ALTER TABLE `accounts`
  ADD COLUMN `ssh_allow_self_host` tinyint(1) NOT NULL DEFAULT 0 AFTER `ssh_enabled`;
