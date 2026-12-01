import { Body, Post } from '@midwayjs/core';
import { BaseController, CoolCommException, CoolController } from '@cool-midway/core';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const SANDBOX_RE = /^lc-(?:sbx|pub)-[a-z0-9-]+$/;

@CoolController()
export class AdminLengchuangSandboxesController extends BaseController {
  @Post('/list', { summary: '沙箱容器列表与实时资源占用' })
  async list() {
    try {
      const { stdout } = await execFileAsync(
        'docker',
        ['ps', '-a', '--filter', 'name=lc-', '--format', '{{.Names}}\t{{.Image}}\t{{.State}}\t{{.Status}}\t{{.CreatedAt}}'],
        { timeout: 5000 }
      );
      const containers = stdout
        .split('\n')
        .map(l => l.trim())
        .filter(Boolean)
        .map(line => {
          const [name = '', image = '', state = '', status = '', createdAt = ''] = line.split('\t');
          return {
            name,
            kind: name.startsWith('lc-pub-') ? 'published' : 'dev',
            image,
            state,
            status,
            createdAt,
            cpuPerc: null as string | null,
            memUsage: null as string | null,
          };
        })
        .filter(c => SANDBOX_RE.test(c.name));

      const running = containers.filter(c => c.state === 'running').map(c => c.name);
      if (running.length) {
        try {
          const stats = await execFileAsync(
            'docker',
            ['stats', '--no-stream', '--format', '{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}', ...running],
            { timeout: 6000 }
          );
          const map = new Map<string, { cpu: string; mem: string }>();
          for (const line of stats.stdout.split('\n').map(l => l.trim()).filter(Boolean)) {
            const [n, cpu, mem] = line.split('\t');
            if (n) map.set(n, { cpu, mem });
          }
          for (const c of containers) {
            const s = map.get(c.name);
            if (s) {
              c.cpuPerc = s.cpu;
              c.memUsage = s.mem;
            }
          }
        } catch {}
      }

      return this.ok({
        dockerAvailable: true,
        maxContainers: Number(process.env.LC_SANDBOX_MAX_CONTAINERS || 10),
        list: containers,
      });
    } catch (err: any) {
      return this.ok({
        dockerAvailable: false,
        maxContainers: Number(process.env.LC_SANDBOX_MAX_CONTAINERS || 10),
        list: [],
        error: err?.message || 'Docker 不可用',
      });
    }
  }

  @Post('/action', { summary: '休眠、移除或清理孤儿沙箱容器' })
  async action(@Body() body: { action: 'stop' | 'remove' | 'prune_exited'; containerName?: string }) {
    if (body.action === 'prune_exited') {
      const { stdout } = await execFileAsync(
        'docker',
        ['ps', '-a', '--filter', 'status=exited', '--filter', 'name=lc-', '--format', '{{.Names}}'],
        { timeout: 5000 }
      );
      const targets = stdout.split('\n').map(s => s.trim()).filter(s => SANDBOX_RE.test(s));
      if (targets.length) await execFileAsync('docker', ['rm', ...targets], { timeout: 15_000 });
      return this.ok({ removed: targets.length, targets });
    }
    const name = String(body.containerName || '').trim();
    if (!SANDBOX_RE.test(name)) throw new CoolCommException('仅允许操作棱创沙箱容器（lc-sbx-* / lc-pub-*）');
    if (body.action === 'stop') {
      await execFileAsync('docker', ['stop', '-t', '5', name], { timeout: 15_000 });
      return this.ok({ action: 'stop', containerName: name });
    }
    if (body.action === 'remove') {
      await execFileAsync('docker', ['rm', '-f', name], { timeout: 15_000 });
      return this.ok({ action: 'remove', containerName: name });
    }
    throw new CoolCommException('不支持的操作');
  }

  @Post('/batchAction', { summary: '批量休眠或删除勾选的沙箱容器' })
  async batchAction(@Body() body: { action: 'stop' | 'remove'; names?: string[] }) {
    const names = Array.isArray(body.names)
      ? [...new Set(body.names.map(v => String(v || '').trim()).filter(n => SANDBOX_RE.test(n)))]
      : [];
    if (!names.length) throw new CoolCommException('请先勾选有效的棱创沙箱容器');
    if (body.action === 'stop') {
      await execFileAsync('docker', ['stop', '-t', '5', ...names], { timeout: 25_000 });
      return this.ok({ action: 'stop', affected: names.length });
    }
    if (body.action === 'remove') {
      await execFileAsync('docker', ['rm', '-f', ...names], { timeout: 25_000 });
      return this.ok({ action: 'remove', affected: names.length });
    }
    throw new CoolCommException('不支持的批量操作');
  }
}
