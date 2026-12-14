#!/usr/bin/env node
/**
 * Safe one-way user & credits consolidation script:
 * Reads a READ-ONLY snapshot JSON exported from prism_news (ali-server-2 SQLite) or prism-mall
 * and merges accounts + api_credits into Lengchuang AI MariaDB (SSOT) with:
 *   - Default --dry-run (no DB writes unless --apply is explicitly passed)
 *   - Idempotent credit_ledger ref_type='eco_migration' (never double-credits)
 *   - Additive credit merge (never overwrites or reduces existing balances)
 *   - Zero mutations on source SQLite databases
 *
 * Usage:
 *   node scripts/sync-ecosystem-users.mjs --source prism_news --input /tmp/prism_news_users.json [--apply]
 */
import fs from "node:fs";
import crypto from "node:crypto";
import mysql from "mysql2/promise";

function parseArgs(argv) {
  const args = { source: "prism_news", input: "", apply: false };
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--apply") args.apply = true;
    else if (a === "--source" && argv[i + 1]) args.source = argv[++i];
    else if (a === "--input" && argv[i + 1]) args.input = argv[++i];
  }
  return args;
}

function normalizeEmail(raw) {
  const s = String(raw || "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : "";
}

async function main() {
  const args = parseArgs(process.argv);
  if (!args.input || !fs.existsSync(args.input)) {
    console.error("Usage: node scripts/sync-ecosystem-users.mjs --source prism_news --input <users.json> [--apply]");
    process.exit(1);
  }
  const rows = JSON.parse(fs.readFileSync(args.input, "utf8"));
  if (!Array.isArray(rows)) {
    console.error("Input JSON must be an array of user records.");
    process.exit(1);
  }
  const dbUrl = process.env.DATABASE_URL?.trim();
  if (!dbUrl) {
    console.error("Missing DATABASE_URL environment variable.");
    process.exit(1);
  }

  const conn = await mysql.createConnection(dbUrl);
  let matched = 0;
  let skippedNoEmail = 0;
  let creditsToAdd = 0;
  let alreadyMigrated = 0;

  try {
    for (const row of rows) {
      const externalId = String(row.id ?? row.user_id ?? "").trim();
      const email = normalizeEmail(row.email || row.name || row.username);
      const extCredits = Math.max(0, Math.trunc(Number(row.api_credits ?? row.credits ?? 0) || 0));
      if (!externalId || !email) {
        skippedNoEmail += 1;
        continue;
      }

      const [accRows] = await conn.execute("SELECT id, email FROM accounts WHERE email = ? LIMIT 1", [email]);
      if (!Array.isArray(accRows) || accRows.length === 0) {
        console.log(`[SKIP-UNREGISTERED] ${email} (extId=${externalId}, extCredits=${extCredits})`);
        continue;
      }
      const account = accRows[0];
      matched += 1;

      const refType = `eco_migrate_${args.source}`;
      const refId = `${args.source}:${externalId}`;
      const [existingLedger] = await conn.execute(
        "SELECT id FROM credit_ledger WHERE ref_type = ? AND ref_id = ? LIMIT 1",
        [refType, refId],
      );
      const migrated = Array.isArray(existingLedger) && existingLedger.length > 0;
      if (migrated) {
        alreadyMigrated += 1;
        continue;
      }

      creditsToAdd += extCredits;
      console.log(
        `[${args.apply ? "APPLY" : "DRY-RUN"}] link ${email} -> account=${account.id}, extId=${externalId}, +${extCredits} credits`,
      );

      if (args.apply) {
        const nowIso = new Date().toISOString();
        await conn.beginTransaction();
        try {
          await conn.execute(
            `INSERT INTO account_external_links
              (id, account_id, provider, external_user_id, external_username, metadata_json, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               external_user_id = VALUES(external_user_id),
               external_username = VALUES(external_username),
               updated_at = VALUES(updated_at)`,
            [
              crypto.randomUUID(),
              account.id,
              args.source,
              externalId,
              String(row.name || row.username || email),
              JSON.stringify({ migratedCredits: extCredits }),
              nowIso,
              nowIso,
            ],
          );

          if (extCredits > 0) {
            const [walletRows] = await conn.execute(
              "SELECT balance_credits AS balanceCredits FROM user_wallets WHERE account_id = ? FOR UPDATE",
              [account.id],
            );
            const currentBalance =
              Array.isArray(walletRows) && walletRows.length > 0
                ? Number(walletRows[0].balanceCredits) || 0
                : 0;
            const nextBalance = currentBalance + extCredits;
            if (Array.isArray(walletRows) && walletRows.length > 0) {
              await conn.execute(
                "UPDATE user_wallets SET balance_credits = ?, updated_at = ? WHERE account_id = ?",
                [nextBalance, nowIso, account.id],
              );
            } else {
              await conn.execute(
                `INSERT INTO user_wallets
                  (account_id, balance_credits, frozen_credits, total_recharged_fen, total_spent_credits,
                   membership_tier, membership_expires_at, status, suspend_reason, updated_at)
                 VALUES (?, ?, 0, 0, 0, 'free', NULL, 'active', NULL, ?)`,
                [account.id, nextBalance, nowIso],
              );
            }
            await conn.execute(
              `INSERT INTO credit_ledger
                (id, account_id, kind, delta_credits, balance_after, ref_type, ref_id, detail_json, remark, created_at)
               VALUES (?, ?, 'admin_adjust', ?, ?, ?, ?, ?, ?, ?)`,
              [
                crypto.randomUUID(),
                account.id,
                extCredits,
                nextBalance,
                refType,
                refId,
                JSON.stringify({ source: args.source, externalId, extCredits }),
                `生态账号合并迁移（${args.source} 原积分 +${extCredits}）`,
                nowIso,
              ],
            );
          }
          await conn.commit();
        } catch (err) {
          await conn.rollback();
          throw err;
        }
      }
    }
    console.log(
      `\nSummary (${args.apply ? "APPLIED" : "DRY-RUN"}): total=${rows.length}, matched=${matched}, alreadyMigrated=${alreadyMigrated}, skippedNoEmail=${skippedNoEmail}, creditsDelta=+${creditsToAdd}`,
    );
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
