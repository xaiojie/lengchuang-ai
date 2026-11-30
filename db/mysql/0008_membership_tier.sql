ALTER TABLE `accounts` ADD COLUMN `membership_tier` varchar(16) DEFAULT 'free' NOT NULL, ALGORITHM=INSTANT;
