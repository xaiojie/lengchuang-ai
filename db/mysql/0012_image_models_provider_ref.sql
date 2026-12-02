ALTER TABLE `ai_image_models`
  ADD COLUMN `provider_id` varchar(64) DEFAULT NULL AFTER `id`,
  ADD INDEX `ai_image_models_provider_idx` (`provider_id`, `enabled`, `sort_order`);
--> statement-breakpoint
UPDATE `ai_image_models`
   SET `provider_id` = SUBSTRING_INDEX(`id`, '/', 1)
 WHERE `provider_id` IS NULL AND LOCATE('/', `id`) > 0;
--> statement-breakpoint
UPDATE `ai_image_models`
   SET `base_url` = ''
 WHERE `provider_id` = 'openai' AND `base_url` = 'https://api.openai.com/v1/images/generations';
