INSERT INTO `showcase_cases`
  (`id`, `title`, `category`, `summary`, `prompt`, `image_url`, `cover_bg`, `preview_url`, `stack`, `models_json`, `show_on_home`, `show_on_workspace`, `is_live`, `enabled`, `sort_order`, `created_at`, `updated_at`)
VALUES
  (
    'zhuazhua-pet',
    '爪爪账本 · 宠物美容门店管家',
    '商业系统',
    '面向社区宠物洗护门店的全栈经营管家，支持客户与多宠档案、到店洗护登记、会员储值扣款、近 7 日营收趋势看板与收支报表统计。',
    '我开了家小的宠物美容洗澡店，平时用本子记太乱了，帮我弄个网页能记一下客户和他们家猫猫狗狗的信息，还有啥时候来洗过澡、充了多少钱还剩多少，最好能看出来这个月赚了多少钱，做得好看点，我手机和电脑都要用',
    '/cases/zhuazhua-pet.jpg',
    '#f6f3fb',
    '/p/b68ecde4-f41e-4d78-beda-995af13c9874',
    'React + Recharts + Express + SQLite',
    '[{"provider":"openai","name":"GPT-6.2 Astra"}]',
    1,
    1,
    1,
    1,
    60,
    '2026-12-02T07:45:00.000Z',
    '2026-12-02T07:45:00.000Z'
  )
ON DUPLICATE KEY UPDATE
  `title` = VALUES(`title`),
  `category` = VALUES(`category`),
  `summary` = VALUES(`summary`),
  `prompt` = VALUES(`prompt`),
  `image_url` = VALUES(`image_url`),
  `cover_bg` = VALUES(`cover_bg`),
  `preview_url` = VALUES(`preview_url`),
  `stack` = VALUES(`stack`),
  `models_json` = VALUES(`models_json`),
  `show_on_home` = VALUES(`show_on_home`),
  `show_on_workspace` = VALUES(`show_on_workspace`),
  `is_live` = VALUES(`is_live`),
  `enabled` = VALUES(`enabled`),
  `sort_order` = VALUES(`sort_order`),
  `updated_at` = VALUES(`updated_at`);
