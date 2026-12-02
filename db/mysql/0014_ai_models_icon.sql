-- Add optional icon column to ai_models (preset brand key like 'openai'/'zhipu'/'deepseek' or custom image URL; NULL = auto-detect)
ALTER TABLE `ai_models`
  ADD COLUMN `icon` varchar(255) DEFAULT NULL AFTER `display_name`;
