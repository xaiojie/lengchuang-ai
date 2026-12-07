-- Grant Cool Admin business user access to AI video models & video generation history tables
GRANT SELECT, INSERT, UPDATE, DELETE ON `lengchuang_ai`.`ai_video_models` TO 'lc_cool_business'@'%';
GRANT SELECT ON `lengchuang_ai`.`video_generations` TO 'lc_cool_business'@'%';
FLUSH PRIVILEGES;
