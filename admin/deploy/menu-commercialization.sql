-- Run against lengchuang_cool_admin to register the 4 commercialization menu groups & 14 views.
-- Idempotent: safe to re-run without duplicating existing menus.
START TRANSACTION;

-- 1. Upgrade home/dashboard route to point to the commercialization dashboard
UPDATE base_sys_menu
   SET name = '经营总览',
       viewPath = 'modules/lengchuang/views/dashboard.vue',
       updateTime = NOW()
 WHERE router = '/'
   AND (viewPath = 'modules/demo/views/home/index.vue' OR viewPath = 'modules/lengchuang/views/dashboard.vue');

-- 2. Ensure top-level directories (type = 0)
INSERT INTO base_sys_menu (parentId, name, router, perms, type, icon, orderNum, viewPath, keepAlive, isShow, createTime, updateTime)
SELECT NULL, dirs.name, NULL, NULL, 0, dirs.icon, dirs.orderNum, NULL, 1, 1, NOW(), NOW()
FROM (
  SELECT '模型与计费中心' AS name, 'icon-cpu' AS icon, 10 AS orderNum
  UNION ALL SELECT '商品与财务中心', 'icon-wallet', 20
  UNION ALL SELECT '用户与平台运维', 'icon-setting', 30
) AS dirs
WHERE NOT EXISTS (
  SELECT 1 FROM base_sys_menu m WHERE m.parentId IS NULL AND m.name = dirs.name AND m.type = 0
);

-- Share the desired routes between new installations and in-place upgrades.
CREATE TEMPORARY TABLE lc_menu_items AS
  SELECT '模型与计费中心' AS dirName, '供应商与密钥' AS name, '/lengchuang/providers' AS router,
         'lengchuang:providers:list,lengchuang:providers:save,lengchuang:providers:delete,lengchuang:providers:test' AS perms,
         'icon-key' AS icon, 10 AS orderNum, 'modules/lengchuang/views/providers.vue' AS viewPath
  UNION ALL SELECT '模型与计费中心', '模型与收费配置', '/lengchuang/models',
         'lengchuang:models:list,lengchuang:models:save,lengchuang:models:delete,lengchuang:models:batchMultiplier',
         'icon-cpu', 20, 'modules/lengchuang/views/models.vue'
  UNION ALL SELECT '模型与计费中心', '生图模型管理', '/lengchuang/image-models',
         'lengchuang:imageModels:list,lengchuang:imageModels:save,lengchuang:imageModels:delete,lengchuang:imageModels:test',
         'icon-picture', 25, 'modules/lengchuang/views/image-models.vue'
  UNION ALL SELECT '模型与计费中心', '视频模型管理', '/lengchuang/video-models',
         'lengchuang:videoModels:feature,lengchuang:videoModels:toggleFeature,lengchuang:videoModels:list,lengchuang:videoModels:save,lengchuang:videoModels:toggle,lengchuang:videoModels:delete',
         'icon-video-camera', 26, 'modules/lengchuang/views/video-models.vue'
  UNION ALL SELECT '模型与计费中心', '全局计费参数', '/lengchuang/settings',
         'lengchuang:settings:get,lengchuang:settings:save',
         'icon-setting', 30, 'modules/lengchuang/views/settings.vue'
  UNION ALL SELECT '商品与财务中心', '定价方案与套餐', '/lengchuang/plans',
         'lengchuang:plans:list,lengchuang:plans:save,lengchuang:plans:delete',
         'icon-goods', 10, 'modules/lengchuang/views/plans.vue'
  UNION ALL SELECT '商品与财务中心', '支付订单管理', '/lengchuang/orders',
         'lengchuang:orders:page,lengchuang:orders:manualSettle,lengchuang:orders:refund',
         'icon-list', 20, 'modules/lengchuang/views/orders.vue'
  UNION ALL SELECT '商品与财务中心', '兑换码管理', '/lengchuang/redemption',
         'lengchuang:redemption:page,lengchuang:redemption:generate,lengchuang:redemption:toggle',
         'icon-ticket', 30, 'modules/lengchuang/views/redemption.vue'
  UNION ALL SELECT '商品与财务中心', '积分账本与调账', '/lengchuang/credits',
         'lengchuang:credits:page,lengchuang:credits:adjust',
         'icon-coin', 40, 'modules/lengchuang/views/credits.vue'
  UNION ALL SELECT '用户与平台运维', '账号与会员管理', '/lengchuang/accounts',
         'lengchuang:accounts:page,lengchuang:accounts:updateCommercial,lengchuang:credits:adjust',
         'icon-user', 10, 'modules/lengchuang/views/accounts.vue'
  UNION ALL SELECT '用户与平台运维', '项目管理', '/lengchuang/projects',
         'lengchuang:business:projects',
         'icon-folder', 20, 'modules/lengchuang/views/projects.vue'
  UNION ALL SELECT '用户与平台运维', '生成任务', '/lengchuang/jobs',
         'lengchuang:business:jobs',
         'icon-clock', 30, 'modules/lengchuang/views/jobs.vue'
  UNION ALL SELECT '用户与平台运维', '公开作品', '/lengchuang/publications',
         'lengchuang:business:publications,lengchuang:business:unpublish',
         'icon-link', 40, 'modules/lengchuang/views/publications.vue'
  UNION ALL SELECT '用户与平台运维', '案例库管理', '/lengchuang/cases',
         'lengchuang:cases:list,lengchuang:cases:save,lengchuang:cases:delete,lengchuang:cases:toggle',
         'icon-goods', 45, 'modules/lengchuang/views/cases.vue'
  UNION ALL SELECT '用户与平台运维', 'Agent 广场与谈判', '/lengchuang/agent-plaza',
         'lengchuang:agent-plaza:cardsPage,lengchuang:agent-plaza:updateCard,lengchuang:agent-plaza:deleteCard,lengchuang:agent-plaza:negotiationsPage,lengchuang:agent-plaza:deleteNegotiation',
         'icon-user', 47, 'modules/lengchuang/views/agent-plaza.vue'
  UNION ALL SELECT '用户与平台运维', 'MCP 协同与令牌', '/lengchuang/agent-mcp',
         'lengchuang:agent-mcp:tokensPage,lengchuang:agent-mcp:revokeToken,lengchuang:agent-mcp:entriesPage,lengchuang:agent-mcp:deleteEntry',
         'icon-connection', 48, 'modules/lengchuang/views/agent-mcp.vue'
  UNION ALL SELECT '用户与平台运维', '模型用量明细', '/lengchuang/usage',
         'lengchuang:business:usage',
         'icon-data', 50, 'modules/lengchuang/views/usage.vue'
  UNION ALL SELECT '用户与平台运维', '沙箱容器运维', '/lengchuang/sandboxes',
         'lengchuang:sandboxes:list,lengchuang:sandboxes:action',
         'icon-box', 60, 'modules/lengchuang/views/sandboxes.vue';

UPDATE base_sys_menu m
JOIN lc_menu_items items ON m.router=items.router AND m.viewPath=items.viewPath
JOIN base_sys_menu p ON p.name=items.dirName AND p.parentId IS NULL AND p.type=0
SET m.parentId=p.id, m.name=items.name, m.orderNum=items.orderNum, m.perms=items.perms, m.icon=items.icon, m.updateTime=NOW()
WHERE m.type=1 AND m.parentId<>p.id;

-- 3. Register child views (type = 1)
INSERT INTO base_sys_menu (parentId, name, router, perms, type, icon, orderNum, viewPath, keepAlive, isShow, createTime, updateTime)
SELECT p.id, items.name, items.router, items.perms, 1, items.icon, items.orderNum, items.viewPath, 1, 1, NOW(), NOW()
FROM lc_menu_items AS items
JOIN base_sys_menu p ON p.name = items.dirName AND p.parentId IS NULL AND p.type = 0
WHERE NOT EXISTS (
  SELECT 1 FROM base_sys_menu existing WHERE existing.router = items.router AND existing.type = 1
);

UPDATE base_sys_menu m LEFT JOIN base_sys_menu child ON child.parentId=m.id
SET m.isShow=0 WHERE m.router='/lengchuang' AND m.type=0 AND child.id IS NULL;
DROP TEMPORARY TABLE lc_menu_items;
COMMIT;
