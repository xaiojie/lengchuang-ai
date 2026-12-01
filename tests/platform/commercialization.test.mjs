import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../../", import.meta.url));
const built = await build({
  absWorkingDir: root,
  stdin: {
    resolveDir: root,
    loader: "ts",
    contents: `
      export * from "./lib/platform/commercial-config";
      export * from "./lib/platform/usage-cost";
      export * from "./lib/platform/wallet";
      export * from "./lib/payment/providers/redemption";
      export * from "./lib/payment/service";
    `,
  },
  platform: "node",
  format: "esm",
  bundle: true,
  write: false,
  plugins: [
    {
      name: "mock-db-entry",
      setup(builder) {
        builder.onResolve({ filter: /^@\/db$/ }, () => ({ path: "db", namespace: "comm-test" }));
        builder.onLoad({ filter: /.*/, namespace: "comm-test" }, () => ({
          contents: "export const getDb = () => { throw new Error('use injected mock db'); };",
        }));
      },
    },
  ],
});

const {
  decryptProviderApiKey,
  encryptProviderApiKey,
  getCommercialConfig,
  getDynamicModelCatalog,
  getDynamicPricingCatalog,
  invalidateCommercialConfigCache,
  maskApiKey,
  resolveDynamicRateCard,
  multiplyRates,
  priceUsageBreakdown,
  assertCanStartGeneration,
  ensureWalletTx,
  listCreditLedger,
  resolveEffectiveTier,
  settleUsageBilling,
  redeemCodeForAccount,
  listPaymentChannels,
  settlePaidOrder,
} = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));

/**
 * Lightweight SQLite adapter implementing PlatformDatabase's prepare/transaction API
 * (strips MySQL-only FOR UPDATE / INSERT IGNORE syntax for fast unit tests).
 */
function createMockDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE accounts (id TEXT PRIMARY KEY, email TEXT, membership_tier TEXT DEFAULT 'free', created_at TEXT);
    CREATE TABLE owners (id TEXT PRIMARY KEY, account_id TEXT);
    CREATE TABLE ai_providers (
      id TEXT PRIMARY KEY, name TEXT, protocol TEXT, base_url TEXT,
      encrypted_api_key TEXT, is_domestic INTEGER, enabled INTEGER, sort_order INTEGER, updated_at TEXT
    );
    CREATE TABLE ai_models (
      id TEXT PRIMARY KEY, provider_id TEXT, model_id TEXT, display_name TEXT, description TEXT,
      context_length INTEGER, effort_options_json TEXT, default_effort TEXT,
      official_input_cny TEXT, official_cache_read_cny TEXT, official_output_cny TEXT,
      billing_multiplier TEXT, min_tier TEXT, is_default INTEGER, enabled INTEGER, sort_order INTEGER, updated_at TEXT
    );
    CREATE TABLE pricing_plans (
      id TEXT PRIMARY KEY, kind TEXT, tier TEXT, name TEXT, description TEXT, badge TEXT,
      price_fen INTEGER, original_price_fen INTEGER, duration_days INTEGER, grant_credits INTEGER,
      discount_multiplier TEXT, max_projects INTEGER, max_sandboxes INTEGER,
      features_json TEXT, is_featured INTEGER, enabled INTEGER, sort_order INTEGER, updated_at TEXT
    );
    CREATE TABLE user_wallets (
      account_id TEXT PRIMARY KEY, balance_credits INTEGER DEFAULT 0, frozen_credits INTEGER DEFAULT 0,
      total_recharged_fen INTEGER DEFAULT 0, total_spent_credits INTEGER DEFAULT 0,
      membership_tier TEXT DEFAULT 'free', membership_expires_at TEXT,
      status TEXT DEFAULT 'active', suspend_reason TEXT, updated_at TEXT
    );
    CREATE TABLE credit_ledger (
      id TEXT PRIMARY KEY, account_id TEXT, kind TEXT, delta_credits INTEGER, balance_after INTEGER,
      ref_type TEXT, ref_id TEXT, detail_json TEXT, remark TEXT, created_at TEXT
    );
    CREATE TABLE payment_orders (
      order_no TEXT PRIMARY KEY, trade_no TEXT UNIQUE, account_id TEXT, plan_id TEXT,
      plan_snapshot_json TEXT, amount_fen INTEGER, paid_fen INTEGER DEFAULT 0,
      channel TEXT, status TEXT DEFAULT 'pending', paid_at TEXT, expires_at TEXT,
      raw_notify_json TEXT, created_at TEXT
    );
    CREATE TABLE redemption_codes (
      code TEXT PRIMARY KEY, plan_id TEXT, grant_credits INTEGER DEFAULT 0,
      membership_tier TEXT, duration_days INTEGER DEFAULT 0, status TEXT DEFAULT 'active',
      used_by_account_id TEXT, used_at TEXT, expires_at TEXT, batch_note TEXT, created_at TEXT
    );
    CREATE TABLE system_settings (
      setting_key TEXT PRIMARY KEY, setting_value TEXT, description TEXT, updated_by TEXT, updated_at TEXT
    );
  `);

  function translateSql(sql) {
    return sql
      .replace(/\s+FOR\s+UPDATE\b/gi, "")
      .replace(/\bINSERT\s+IGNORE\s+INTO\b/gi, "INSERT OR IGNORE INTO");
  }

  const db = {
    sqlite,
    prepare(sql) {
      const normalized = translateSql(sql);
      const make = (params = []) => ({
        bind: (...args) => make(args),
        async run() {
          const stmt = sqlite.prepare(normalized);
          if (/^\s*SELECT\b/i.test(normalized)) {
            return { results: stmt.all(...params), meta: { changes: 0 } };
          }
          const info = stmt.run(...params);
          return { results: [], meta: { changes: Number(info.changes ?? 0) } };
        },
        async all() {
          return this.run();
        },
        async first(col) {
          const { results } = await this.all();
          if (!results.length) return null;
          return col === undefined ? results[0] : (results[0][col] ?? null);
        },
      });
      return make();
    },
    async transaction(work) {
      return work(db);
    },
  };
  return db;
}

function seedBaseline(sqlite) {
  const now = "2026-12-01T00:00:00.000Z";
  sqlite.exec(`
    INSERT INTO ai_providers VALUES
      ('deepseek','DeepSeek','openai_chat','https://api.deepseek.com/v1/chat/completions',NULL,1,1,10,'${now}'),
      ('moonshotai','Kimi','openai_chat','https://api.moonshot.cn/v1/chat/completions',NULL,1,1,20,'${now}');
    INSERT INTO ai_models VALUES
      ('deepseek/deepseek-flash','deepseek','deepseek-flash','DeepSeek V4.1 Flash','快',128000,'["none","low","high","max"]','high','2','0.04','8',NULL,'free',1,1,10,'${now}'),
      ('deepseek/deepseek-v4-pro','deepseek','deepseek-v4-pro','DeepSeek V4 Pro','强',128000,'["none","low","high","max"]','high','9','0.3','27','2.0','pro',0,1,20,'${now}');
    INSERT INTO pricing_plans VALUES
      ('plan_free','subscription','free','免费版','desc',NULL,0,NULL,0,300,'1.0000',3,1,'["300积分"]',0,1,10,'${now}'),
      ('plan_vip_monthly','subscription','vip','个人版','desc','热门',2900,3900,30,3500,'0.9000',15,2,'["3500积分"]',1,1,20,'${now}'),
      ('plan_pro_monthly','subscription','pro','专业版','desc','推荐',9900,12900,30,12500,'0.8000',50,4,'["12500积分"]',0,1,30,'${now}'),
      ('pack_credits_10','credit_pack',NULL,'1000积分包','desc',NULL,1000,NULL,0,1000,'1.0000',0,0,'["1000积分"]',0,1,110,'${now}');
    INSERT INTO system_settings VALUES
      ('credits_per_yuan','100','', 'system','${now}'),
      ('global_billing_multiplier','1.5','', 'system','${now}'),
      ('trial_free_mode','true','', 'system','${now}'),
      ('register_bonus_credits','300','', 'system','${now}'),
      ('min_credits_to_start','5','', 'system','${now}');
    INSERT INTO accounts VALUES ('acc-1','user@example.com','free','${now}');
    INSERT INTO owners VALUES ('own-1','acc-1');
  `);
}

test("0010_commercialization.sql contains all required tables, ALTER columns, and idempotent seeds", async () => {
  const sql = await readFile(new URL("../../db/mysql/0010_commercialization.sql", import.meta.url), "utf8");
  const statements = sql.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean);
  assert.ok(statements.length >= 13, "expected at least 13 migration statements");
  for (const table of [
    "ai_providers",
    "ai_models",
    "pricing_plans",
    "user_wallets",
    "credit_ledger",
    "payment_orders",
    "redemption_codes",
    "system_settings",
  ]) {
    assert.match(sql, new RegExp("CREATE TABLE IF NOT EXISTS `" + table + "`"));
  }
  for (const col of ["official_cost_cny", "billed_cost_cny", "billed_credits", "billing_multiplier"]) {
    assert.match(sql, new RegExp("ADD COLUMN `" + col + "`"));
  }
});

test("provider API key AES-256-GCM encryption/decryption and masking work reliably", async () => {
  const prev = process.env.DSH_PROJECT_SECRET;
  process.env.DSH_PROJECT_SECRET = "0123456789abcdef0123456789abcdef";
  try {
    const encrypted = await encryptProviderApiKey("moonshotai", "sk-ms-secret-123456789");
    assert.ok(encrypted.startsWith("v2."));
    assert.equal(await decryptProviderApiKey("moonshotai", encrypted), "sk-ms-secret-123456789");
    assert.equal(await decryptProviderApiKey("deepseek", encrypted), null, "AAD binds ciphertext to providerId");
    assert.equal(maskApiKey("sk-ms-secret-123456789"), "sk-ms****6789");
  } finally {
    if (prev === undefined) delete process.env.DSH_PROJECT_SECRET;
    else process.env.DSH_PROJECT_SECRET = prev;
  }
});

test("BigInt fixed-point pricing breakdown computes exact official cost, billed cost, and ceil credits", () => {
  assert.equal(multiplyRates("1.5", "0.9"), "1.35");
  assert.equal(multiplyRates("2", "0.8"), "1.6");
  const breakdown = priceUsageBreakdown(
    {
      currency: "CNY",
      perTokens: 1000000,
      protocol: "chat",
      input: "2",
      cacheRead: "0.04",
      cacheWrite: "2",
      output: "8",
      multiplier: "1.5",
    },
    { inputTokens: 100_000, outputTokens: 20_000, cacheReadTokens: 50_000, cacheWriteTokens: null },
    true,
    100,
  );
  // ordinary input = 50k * 2 / 1M = 0.10; cacheRead = 50k * 0.04 / 1M = 0.002; output = 20k * 8 / 1M = 0.16
  // officialCost = 0.262; billedCost = 0.262 * 1.5 = 0.393; credits = ceil(0.393 * 100) = 40
  assert.equal(breakdown.state, "priced");
  assert.equal(breakdown.officialCostCny, "0.262");
  assert.equal(breakdown.billedCostCny, "0.393");
  assert.equal(breakdown.billedCredits, 40);
  assert.equal(breakdown.multiplier, "1.5");
});

test("dynamic config 30s hot cache, cache invalidation hook, dynamic rate card, and pricing catalog", async () => {
  const db = createMockDb();
  try {
    seedBaseline(db.sqlite);
    invalidateCommercialConfigCache();

    const cfg1 = await getCommercialConfig(db);
    assert.equal(cfg1.source, "db");
    assert.equal(cfg1.settings.globalBillingMultiplier, "1.5");
    assert.equal(cfg1.settings.trialFreeMode, true);

    // VIP discount on default model: 1.5 * 0.9 = 1.35
    const vipRate = await resolveDynamicRateCard(db, "deepseek", "deepseek-flash", "vip");
    assert.equal(vipRate.effectiveMultiplier, "1.35");
    // Pro discount on custom multiplier model: 2 * 0.8 = 1.6
    const proRate = await resolveDynamicRateCard(db, "deepseek", "deepseek-v4-pro", "pro");
    assert.equal(proRate.effectiveMultiplier, "1.6");

    // Mutate DB and verify cache holds until invalidateCommercialConfigCache()
    db.sqlite.exec("UPDATE system_settings SET setting_value='2.5' WHERE setting_key='global_billing_multiplier'");
    const cached = await getCommercialConfig(db);
    assert.equal(cached.settings.globalBillingMultiplier, "1.5");

    invalidateCommercialConfigCache();
    const refreshed = await getCommercialConfig(db);
    assert.equal(refreshed.settings.globalBillingMultiplier, "2.5");

    const models = await getDynamicModelCatalog(db);
    assert.equal(models.default.model, "deepseek-flash");
    assert.equal(models.groups[0].models.length, 2);

    const pricing = await getDynamicPricingCatalog(db);
    assert.equal(pricing.subscriptions.length, 3);
    assert.equal(pricing.creditPacks.length, 1);
  } finally {
    invalidateCommercialConfigCache();
    db.sqlite.close();
  }
});

test("wallet pre-flight 402 gating, trial_free_mode toggle, and idempotent credit deduction", async () => {
  const db = createMockDb();
  try {
    seedBaseline(db.sqlite);
    invalidateCommercialConfigCache();

    // Free user on free model passes in trial mode and initializes wallet with 300 credits
    const ok = await assertCanStartGeneration(db, "own-1", "deepseek", "deepseek-flash");
    assert.equal(ok.accountId, "acc-1");
    assert.equal(ok.effectiveTier, "free");

    // Free user blocked with 402 TIER_REQUIRED on pro-only model
    await assert.rejects(
      () => assertCanStartGeneration(db, "own-1", "deepseek", "deepseek-v4-pro"),
      (err) => err.status === 402 && err.payload?.code === "TIER_REQUIRED",
    );

    // Trial mode ON: settleUsageBilling does NOT deduct wallet balance
    const trialRes = await settleUsageBilling(db, {
      usageId: "usage-trial-1",
      accountId: "acc-1",
      projectId: "proj-1",
      jobId: "job-1",
      provider: "deepseek",
      model: "deepseek-flash",
      officialCostCny: "0.2",
      billedCostCny: "0.3",
      billedCredits: 30,
      modelMultiplier: "1.5",
      memberDiscount: "1",
      effectiveMultiplier: "1.5",
      trialFreeMode: true,
    });
    assert.equal(trialRes.deducted, false);

    // Turn trial_free_mode OFF
    db.sqlite.exec("UPDATE system_settings SET setting_value='false' WHERE setting_key='trial_free_mode'");
    invalidateCommercialConfigCache();

    // Deduct 298 credits -> leaves 2 credits (< minCreditsToStart 5)
    const bill1 = await settleUsageBilling(db, {
      usageId: "usage-real-1",
      accountId: "acc-1",
      projectId: "proj-1",
      jobId: "job-1",
      provider: "deepseek",
      model: "deepseek-flash",
      officialCostCny: "1.98",
      billedCostCny: "2.98",
      billedCredits: 298,
      modelMultiplier: "1.5",
      memberDiscount: "1",
      effectiveMultiplier: "1.5",
      trialFreeMode: false,
    });
    assert.equal(bill1.deducted, true);
    assert.equal(bill1.balanceAfter, 2);

    // Duplicate settlement for same usageId is idempotent (no double-deduction)
    const dup = await settleUsageBilling(db, {
      usageId: "usage-real-1",
      accountId: "acc-1",
      projectId: "proj-1",
      jobId: "job-1",
      provider: "deepseek",
      model: "deepseek-flash",
      officialCostCny: "1.98",
      billedCostCny: "2.98",
      billedCredits: 298,
      modelMultiplier: "1.5",
      memberDiscount: "1",
      effectiveMultiplier: "1.5",
      trialFreeMode: false,
    });
    assert.equal(dup.deducted, false);
    assert.equal(dup.balanceAfter, 2);

    // Next generation blocked by 402 INSUFFICIENT_CREDITS
    await assert.rejects(
      () => assertCanStartGeneration(db, "own-1", "deepseek", "deepseek-flash"),
      (err) => err.status === 402 && err.payload?.code === "INSUFFICIENT_CREDITS" && err.payload?.balanceCredits === 2,
    );

    // Expired membership resolves to free
    assert.equal(resolveEffectiveTier("pro", "2020-01-01T00:00:00.000Z"), "free");
    assert.equal(resolveEffectiveTier("pro", "2099-01-01T00:00:00.000Z"), "pro");

    // Suspended account blocked with 403
    db.sqlite.exec("UPDATE user_wallets SET status='suspended', suspend_reason='异常刷量' WHERE account_id='acc-1'");
    await assert.rejects(
      () => assertCanStartGeneration(db, "own-1", "deepseek", "deepseek-flash"),
      (err) => err.status === 403 && err.payload?.code === "ACCOUNT_SUSPENDED",
    );
  } finally {
    invalidateCommercialConfigCache();
    db.sqlite.close();
  }
});

test("redemption code atomic activation and idempotent payment order settlement", async () => {
  const db = createMockDb();
  try {
    seedBaseline(db.sqlite);
    invalidateCommercialConfigCache();

    db.sqlite.exec(`
      INSERT INTO redemption_codes VALUES
        ('LC-VIP-TEST01','plan_vip_monthly',3500,'vip',30,'active',NULL,NULL,'2099-01-01T00:00:00.000Z','内测批次','2026-12-01T00:00:00.000Z'),
        ('LC-EXPIRED-01',NULL,500,NULL,0,'active',NULL,NULL,'2020-01-01T00:00:00.000Z','过期','2026-12-01T00:00:00.000Z');
    `);

    const redeemed = await redeemCodeForAccount(db, "acc-1", "lc-vip-test01");
    assert.equal(redeemed.grantedCredits, 3500);
    assert.equal(redeemed.membershipTier, "vip");
    assert.equal(redeemed.wallet.balanceCredits, 3800); // 300 register bonus + 3500 redeemed
    assert.equal(redeemed.wallet.effectiveTier, "vip");

    // Second redemption of same code must fail with 409
    await assert.rejects(
      () => redeemCodeForAccount(db, "acc-1", "LC-VIP-TEST01"),
      (err) => err.status === 409,
    );

    // Expired code fails with 400
    await assert.rejects(
      () => redeemCodeForAccount(db, "acc-1", "LC-EXPIRED-01"),
      (err) => err.status === 400,
    );

    // Seed a pending online order and settle idempotently
    const planSnap = JSON.stringify({
      id: "plan_pro_monthly",
      kind: "subscription",
      tier: "pro",
      name: "专业版",
      durationDays: 30,
      grantCredits: 12500,
    });
    db.sqlite
      .prepare(
        `INSERT INTO payment_orders (order_no, trade_no, account_id, plan_id, plan_snapshot_json, amount_fen, paid_fen, channel, status, created_at)
         VALUES (?, NULL, ?, ?, ?, ?, 0, 'wechat', 'pending', ?)`,
      )
      .run("LC20261201TEST01", "acc-1", "plan_pro_monthly", planSnap, 9900, "2026-12-01T00:00:00.000Z");

    // Mismatched amount rejected
    await assert.rejects(
      () =>
        settlePaidOrder(db, {
          orderNo: "LC20261201TEST01",
          tradeNo: "WX-TX-BAD",
          paidFen: 100,
          rawNotifyJson: "{}",
          channel: "wechat",
        }),
      (err) => err.status === 400,
    );

    // First valid settlement credits 12500 and upgrades to pro
    const first = await settlePaidOrder(db, {
      orderNo: "LC20261201TEST01",
      tradeNo: "WX-TX-001",
      paidFen: 9900,
      rawNotifyJson: '{"trade_state":"SUCCESS"}',
      channel: "wechat",
    });
    assert.equal(first.alreadyPaid, false);
    assert.equal(first.wallet?.balanceCredits, 16300); // 3800 + 12500
    assert.equal(first.wallet?.effectiveTier, "pro");
    assert.equal(first.wallet?.totalRechargedFen, 9900);

    // Duplicate callback is strictly idempotent
    const second = await settlePaidOrder(db, {
      orderNo: "LC20261201TEST01",
      tradeNo: "WX-TX-001",
      paidFen: 9900,
      rawNotifyJson: '{"trade_state":"SUCCESS"}',
      channel: "wechat",
    });
    assert.equal(second.alreadyPaid, true);

    const walletCheck = await ensureWalletTx(db, "acc-1");
    assert.equal(walletCheck.balanceCredits, 16300);

    const ledger = await listCreditLedger(db, "acc-1");
    assert.equal(ledger.items.length, 3); // register_bonus, redeem, subscription_grant

    const channels = listPaymentChannels();
    assert.equal(channels.find((c) => c.channel === "redemption")?.configured, true);
  } finally {
    invalidateCommercialConfigCache();
    db.sqlite.close();
  }
});
