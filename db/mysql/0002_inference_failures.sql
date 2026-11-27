ALTER TABLE `model_usage` ADD COLUMN `upstream_status` int unsigned,
  ADD COLUMN `failure_kind` varchar(32), ALGORITHM=INSTANT;
