import { Inject, Get, Post } from '@midwayjs/core';
import { BaseController, CoolController } from '@cool-midway/core';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { LengchuangBusinessDbService } from '../../service/business-db';

const execFileAsync = promisify(execFile);

@CoolController()
export class AdminLengchuangDashboardController extends BaseController {
  @Inject()
  bizDb: LengchuangBusinessDbService;

  private async countSandboxes() {
    try {
      const { stdout } = await execFileAsync(
        'docker',
        ['ps', '-a', '--filter', 'name=lc-', '--format', '{{.Names}}\t{{.State}}'],
        { timeout: 3000 }
      );
      const lines = stdout
        .split('\n')
        .map(l => l.trim())
        .filter(l => /^lc-(?:sbx|pub)-/.test(l));
      return {
        dockerAvailable: true,
        running: lines.filter(l => l.endsWith('\trunning')).length,
        total: lines.length,
      };
    } catch {
      return { dockerAvailable: false, running: 0, total: 0 };
    }
  }

  @Get('/summary', { summary: '经营毛利与平台总览看板' })
  @Post('/summary', { summary: '经营毛利与平台总览看板' })
  async summary() {
    const now = new Date();
    const todayPrefix = now.toISOString().slice(0, 10);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 86_400_000).toISOString();
    const fourteenDaysAgo = new Date(now.getTime() - 13 * 86_400_000).toISOString().slice(0, 10);

    const [
      settings,
      sandboxes,
      counts,
      revenue,
      usage,
      dailyRev,
      dailyUsage,
      leaderboard,
    ] = await Promise.all([
      this.bizDb.getCommercialSettings(),
      this.countSandboxes(),
      this.bizDb.first<any>(
        `SELECT
           (SELECT COUNT(*) FROM accounts) AS totalAccounts,
           (SELECT COUNT(*) FROM user_wallets WHERE membership_tier IN ('vip','pro') AND (membership_expires_at IS NULL OR membership_expires_at > ?)) AS paidMembers,
           (SELECT COUNT(*) FROM projects) AS totalProjects,
           (SELECT COUNT(*) FROM publications) AS totalPublications,
           (SELECT COUNT(*) FROM jobs WHERE status IN ('queued','running')) AS activeJobs`,
        [now.toISOString()]
      ),
      this.bizDb.first<any>(
        `SELECT
           COALESCE(SUM(CASE WHEN status='paid' AND paid_at LIKE ? THEN paid_fen ELSE 0 END), 0) AS todayFen,
           COALESCE(SUM(CASE WHEN status='paid' AND paid_at >= ? THEN paid_fen ELSE 0 END), 0) AS monthFen,
           COALESCE(SUM(CASE WHEN status='paid' THEN paid_fen ELSE 0 END), 0) AS totalFen,
           COALESCE(SUM(CASE WHEN status='paid' THEN 1 ELSE 0 END), 0) AS paidOrders
         FROM payment_orders`,
        [`${todayPrefix}%`, thirtyDaysAgo]
      ),
      this.bizDb.first<any>(
        `SELECT
           COALESCE(SUM(CASE WHEN created_at LIKE ? THEN COALESCE(official_cost_cny, cost_cny, 0) ELSE 0 END), 0) AS todayOfficialCny,
           COALESCE(SUM(CASE WHEN created_at >= ? THEN COALESCE(official_cost_cny, cost_cny, 0) ELSE 0 END), 0) AS monthOfficialCny,
           COALESCE(SUM(CASE WHEN created_at >= ? THEN COALESCE(billed_cost_cny, cost_cny, 0) ELSE 0 END), 0) AS monthBilledCny,
           COALESCE(SUM(CASE WHEN created_at >= ? THEN COALESCE(billed_credits, 0) ELSE 0 END), 0) AS monthBilledCredits,
           COUNT(CASE WHEN created_at >= ? THEN 1 END) AS monthCalls
         FROM model_usage
        WHERE status = 'success'`,
        [`${todayPrefix}%`, thirtyDaysAgo, thirtyDaysAgo, thirtyDaysAgo, thirtyDaysAgo]
      ),
      this.bizDb.query<{ day: string; fen: number }>(
        `SELECT SUBSTRING(paid_at, 1, 10) AS day, COALESCE(SUM(paid_fen), 0) AS fen
           FROM payment_orders
          WHERE status = 'paid' AND paid_at >= ?
          GROUP BY SUBSTRING(paid_at, 1, 10)
          ORDER BY day ASC`,
        [fourteenDaysAgo]
      ),
      this.bizDb.query<{ day: string; calls: number; officialCny: number; billedCny: number }>(
        `SELECT SUBSTRING(created_at, 1, 10) AS day, COUNT(*) AS calls,
                COALESCE(SUM(COALESCE(official_cost_cny, cost_cny, 0)), 0) AS officialCny,
                COALESCE(SUM(COALESCE(billed_cost_cny, cost_cny, 0)), 0) AS billedCny
           FROM model_usage
          WHERE status = 'success' AND created_at >= ?
          GROUP BY SUBSTRING(created_at, 1, 10)
          ORDER BY day ASC`,
        [fourteenDaysAgo]
      ),
      this.bizDb.query<any>(
        `SELECT provider, model, COUNT(*) AS calls,
                COALESCE(SUM(COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0)), 0) AS totalTokens,
                COALESCE(SUM(COALESCE(official_cost_cny, cost_cny, 0)), 0) AS officialCostCny,
                COALESCE(SUM(COALESCE(billed_cost_cny, cost_cny, 0)), 0) AS billedCostCny,
                COALESCE(SUM(COALESCE(billed_credits, 0)), 0) AS billedCredits
           FROM model_usage
          WHERE status = 'success' AND created_at >= ?
          GROUP BY provider, model
          ORDER BY billedCostCny DESC, calls DESC
          LIMIT 20`,
        [thirtyDaysAgo]
      ),
    ]);

    const todayRevenueCny = Number(revenue?.todayFen ?? 0) / 100;
    const monthRevenueCny = Number(revenue?.monthFen ?? 0) / 100;
    const totalRevenueCny = Number(revenue?.totalFen ?? 0) / 100;
    const todayOfficialCostCny = Number(usage?.todayOfficialCny ?? 0);
    const monthOfficialCostCny = Number(usage?.monthOfficialCny ?? 0);
    const monthBilledCny = Number(usage?.monthBilledCny ?? 0);
    const monthGrossProfitCny = monthRevenueCny - monthOfficialCostCny;
    const monthGrossMarginPct =
      monthRevenueCny > 0 ? Number(((monthGrossProfitCny / monthRevenueCny) * 100).toFixed(1)) : null;
    const monthBilledMarginPct =
      monthBilledCny > 0 ? Number((((monthBilledCny - monthOfficialCostCny) / monthBilledCny) * 100).toFixed(1)) : null;

    const revByDay = new Map(dailyRev.map(r => [r.day, Number(r.fen) / 100]));
    const usageByDay = new Map(
      dailyUsage.map(r => [
        r.day,
        { calls: Number(r.calls) || 0, officialCny: Number(r.officialCny) || 0, billedCny: Number(r.billedCny) || 0 },
      ])
    );

    const trend = [];
    for (let offset = 13; offset >= 0; offset--) {
      const day = new Date(now.getTime() - offset * 86_400_000).toISOString().slice(0, 10);
      const rev = revByDay.get(day) ?? 0;
      const u = usageByDay.get(day) ?? { calls: 0, officialCny: 0, billedCny: 0 };
      trend.push({
        day,
        revenueCny: Number(rev.toFixed(2)),
        officialCostCny: Number(u.officialCny.toFixed(4)),
        billedCostCny: Number(u.billedCny.toFixed(4)),
        grossProfitCny: Number((rev - u.officialCny).toFixed(2)),
        calls: u.calls,
      });
    }

    return this.ok({
      kpis: {
        todayRevenueCny: Number(todayRevenueCny.toFixed(2)),
        monthRevenueCny: Number(monthRevenueCny.toFixed(2)),
        totalRevenueCny: Number(totalRevenueCny.toFixed(2)),
        paidOrders: Number(revenue?.paidOrders ?? 0),
        todayOfficialCostCny: Number(todayOfficialCostCny.toFixed(4)),
        monthOfficialCostCny: Number(monthOfficialCostCny.toFixed(4)),
        monthBilledCny: Number(monthBilledCny.toFixed(4)),
        monthBilledCredits: Number(usage?.monthBilledCredits ?? 0),
        monthCalls: Number(usage?.monthCalls ?? 0),
        monthGrossProfitCny: Number(monthGrossProfitCny.toFixed(2)),
        monthGrossMarginPct,
        monthBilledMarginPct,
        totalAccounts: Number(counts?.totalAccounts ?? 0),
        paidMembers: Number(counts?.paidMembers ?? 0),
        totalProjects: Number(counts?.totalProjects ?? 0),
        totalPublications: Number(counts?.totalPublications ?? 0),
        activeJobs: Number(counts?.activeJobs ?? 0),
        runningSandboxes: sandboxes.running,
        totalSandboxes: sandboxes.total,
        dockerAvailable: sandboxes.dockerAvailable,
      },
      settings,
      trend,
      modelLeaderboard: leaderboard.map(row => {
        const official = Number(row.officialCostCny) || 0;
        const billed = Number(row.billedCostCny) || 0;
        const profit = billed - official;
        return {
          provider: row.provider,
          model: row.model,
          calls: Number(row.calls) || 0,
          totalTokens: Number(row.totalTokens) || 0,
          officialCostCny: Number(official.toFixed(4)),
          billedCostCny: Number(billed.toFixed(4)),
          billedCredits: Number(row.billedCredits) || 0,
          profitCny: Number(profit.toFixed(4)),
          marginPct: billed > 0 ? Number(((profit / billed) * 100).toFixed(1)) : 0,
        };
      }),
    });
  }
}
