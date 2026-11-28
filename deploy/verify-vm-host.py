# -*- coding: utf-8 -*-
"""Host evidence for the disposable KVM verifier; compatible with CentOS 7 Python 2.7."""
from __future__ import print_function
import errno
import hashlib
import json
import numbers
import os
import re
import stat
import subprocess
import sys

MIB = 1048576
UUID = re.compile(r'^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\Z')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def contents(path):
    with open(path, 'r') as stream:
        return stream.read().strip()


def docker(*args):
    return subprocess.check_output(['docker'] + list(args)).decode('utf-8')


def mode_owner(path, kind, mode, owner):
    info = os.lstat(path)
    require(kind(info.st_mode) and stat.S_IMODE(info.st_mode) == mode and
            (info.st_uid, info.st_gid) == (owner, owner), 'unexpected file type, owner or mode: ' + path)
    return info


def cgroup_roots(pid):
    groups = {}
    for line in contents('/proc/%d/cgroup' % pid).splitlines():
        _, controllers, path = line.split(':', 2)
        require(path.startswith('/') and '..' not in path.split('/'), 'invalid cgroup path')
        for controller in controllers.split(','):
            groups[controller] = path
    roots = {}
    for line in contents('/proc/self/mountinfo').splitlines():
        mounted, fs = line.split(' - ', 1)
        fstype, _, options = fs.split()[:3]
        if fstype not in ('cgroup', 'cgroup2'):
            continue
        root, destination = mounted.split()[3:5]
        for controller in ([''] if fstype == 'cgroup2' else options.split(',')):
            path = groups.get(controller)
            if path is not None and (path == root or path.startswith(root.rstrip('/') + '/')):
                roots[controller] = os.path.join(destination, path[len(root):].lstrip('/'))
    return roots


def live_cgroup(pid, config):
    roots = cgroup_roots(pid)

    def read(controller, v1, v2):
        if controller in roots:
            return contents(os.path.join(roots[controller], v1))
        require('' in roots, 'cannot locate cgroup controller: ' + controller)
        return contents(os.path.join(roots[''], v2))

    limit = int(read('memory', 'memory.limit_in_bytes', 'memory.max'))
    peak = int(read('memory', 'memory.max_usage_in_bytes', 'memory.peak'))
    current = int(read('memory', 'memory.usage_in_bytes', 'memory.current'))
    pid_limit = int(read('pids', 'pids.max', 'pids.max'))
    tasks = int(read('pids', 'pids.current', 'pids.current'))
    if 'cpu' in roots:
        quota = int(contents(os.path.join(roots['cpu'], 'cpu.cfs_quota_us')))
        period = int(contents(os.path.join(roots['cpu'], 'cpu.cfs_period_us')))
    else:
        quota, period = map(int, read('cpu', '', 'cpu.max').split())
    if 'cpuacct' in roots:
        cpu_ms = int(contents(os.path.join(roots['cpuacct'], 'cpuacct.usage'))) // 1000000
    else:
        fields = dict(line.split() for line in read('cpuacct', '', 'cpu.stat').splitlines())
        cpu_ms = int(fields['usage_usec']) // 1000
    require(limit == (config['memory_mb'] + 192) * MIB, 'wrong kernel memory limit')
    require(period > 0 and quota == period * config['cpus'], 'wrong kernel CPU quota')
    require(pid_limit == config['pids'], 'wrong kernel PID limit')
    require(peak > 0 and current > 0 and 0 < tasks <= pid_limit and cpu_ms > 0, 'missing live cgroup measurement')
    return dict(memory_limit_bytes=limit, memory_current_bytes=current, memory_peak_bytes=peak,
                cpu_used_ms=cpu_ms, cpu_quota_us=quota, cpu_period_us=period, pids_current=tasks, pids_limit=pid_limit)


def kvm_guest(name):
    processes = docker('top', name, '-eo', 'pid,comm').splitlines()[1:]
    qemu = [line.split()[0] for line in processes if len(line.split()) == 2 and line.split()[1].startswith('qemu-system-')]
    require(len(qemu) == 1, 'expected one QEMU process in the vm-v1 container')
    fd_dir = '/proc/%s/fd' % qemu[0]
    targets = []
    for fd in os.listdir(fd_dir):
        try:
            targets.append(os.readlink(os.path.join(fd_dir, fd)))
        except OSError as exc:
            if exc.errno != errno.ENOENT:
                raise
    require(any('kvm-vm' in fd for fd in targets) and any('kvm-vcpu' in fd for fd in targets),
            'QEMU has no live KVM VM/vCPU file descriptors')
    entries = []
    # Guest startup logs can also contain non-JSON status messages. Only the
    # explicit guest-ready receipt is part of the acceptance result.
    log = subprocess.check_output(['docker', 'logs', name], stderr=subprocess.STDOUT).decode('utf-8', 'replace')
    for line in log.splitlines():
        try:
            item = json.loads(line)
        except ValueError:
            continue
        if isinstance(item, dict) and item.get('event') == 'vm-ready':
            entries.append(item)
    require(len(entries) == 1, 'expected exactly one guest-authenticated vm-ready receipt')
    entry = entries[0]
    require(UUID.match(entry.get('bootId', '')) and entry['bootId'] != contents('/proc/sys/kernel/random/boot_id'),
            'invalid or host kernel boot identity')
    require(entry.get('uid') == 1000 and re.match(r'^[0-9]+\.[0-9]+\.[0-9]+[a-zA-Z0-9._+-]*\Z', entry.get('kernel', '')),
            'missing guest kernel or non-root Harness identity')
    return entry


def inspect_live(uid, config, image_id):
    name = 'lc-unit-' + config['scope'] + '-' + uid
    record = json.loads(docker('inspect', name))[0]
    state, host = record['State'], record['HostConfig']
    labels = record['Config']['Labels']
    require(state['Running'] and not state['OOMKilled'] and record['Image'] == image_id, 'unexpected image or container state')
    require(labels.get('io.lengchuang.isolation') == 'vm-v1' and labels.get('io.lengchuang.runtime.id') == uid and
            labels.get('io.lengchuang.runtime.scope') == config['scope'], 'unexpected unit labels')
    require(host['NetworkMode'] == 'none' and host['ReadonlyRootfs'] and not host['Privileged'] and
            record['Config']['User'] == '1000:1000', 'unexpected network, root filesystem, or user')
    require(not host['CapAdd'] and set(host['CapDrop']) == set(['ALL']) and
            any(s in ('no-new-privileges', 'no-new-privileges:true', 'no-new-privileges=true')
                for s in host['SecurityOpt']), 'unexpected process privileges')
    total = (config['memory_mb'] + 192) * MIB
    require(host['Memory'] == total and host['MemorySwap'] == total and host['PidsLimit'] == config['pids'] and
            host['NanoCpus'] == int(config['cpus'] * 1e9), 'incorrect Docker resource limits')
    disk = os.path.join(config['store'], 'disks', uid + '.ext4')
    channel = os.path.join(config['channels'], uid)
    expected = {'/work/work.ext4': (disk, True), '/run/lc-unit': (os.path.join(channel, 'unit'), True),
                '/run/lc-gate': (os.path.join(channel, 'gate'), False)}
    mounts = record['Mounts']
    actual = dict((m['Destination'], (m['Source'], m['RW'])) for m in mounts if m['Type'] == 'bind')
    require(actual == expected and all(m['Type'] == 'bind' or
            (m['Type'] == 'tmpfs' and m['Destination'] == '/tmp') for m in mounts), 'unit mounts do not match its private disk and channels')
    tmpfs = host.get('Tmpfs') or {}
    require(set(tmpfs) == set(['/tmp']) and set(['rw','nodev','noexec','nosuid']).issubset(tmpfs['/tmp'].split(',')), 'unexpected temporary mounts')
    devices = host.get('Devices') or []
    require(len(devices) == 1 and devices[0]['PathInContainer'] == '/dev/kvm' and devices[0]['CgroupPermissions'] == 'rw', 'unexpected KVM device policy')
    kvm = os.path.join(config['store'], 'devices', 'kvm')
    require(devices[0]['PathOnHost'] == kvm, 'KVM device is outside the fixture')
    require(mode_owner(kvm, stat.S_ISCHR, 0o600, 1000).st_rdev == os.stat('/dev/kvm').st_rdev, 'incorrect KVM character device')
    for leaf, sock in [('unit', 'control.sock'), ('gate', 'inference.sock')]:
        directory = os.path.join(channel, leaf)
        mode_owner(directory, stat.S_ISDIR, 0o700, 1000)
        mode_owner(os.path.join(directory, sock), stat.S_ISSOCK, 0o600, 1000)
    file_stat = mode_owner(disk, stat.S_ISREG, 0o600, 1000)
    require(file_stat.st_size == config['disk_mb'] * MIB and file_stat.st_nlink == 1, 'incorrect project disk allocation')
    require(not os.path.ismount(os.path.join(config['store'], 'mounted', uid)), 'active VM disk is simultaneously mounted on the host')
    receipt = kvm_guest(name)
    measured = live_cgroup(int(state['Pid']), config)
    measured.update(kernel=receipt['kernel'], guest_boot_id=receipt['bootId'], guest_uid=receipt['uid'],
                    disk_bytes=file_stat.st_size, disk_allocated_bytes=file_stat.st_blocks * 512)
    return measured


def verify_stopped(stage, config, ids):
    running = docker('ps', '-aq', '--filter', 'label=io.lengchuang.runtime.scope=' + config['scope']).strip()
    require(not running, 'fixture units still present after idle collection')
    usage = contents(os.path.join(config['store'], 'usage.jsonl'))
    require(not any(uid in usage for uid in ids), 'raw project UUID in usage log')
    events = [json.loads(line) for line in usage.splitlines()]
    require(len(events) == len(ids), 'expected one usage event for every fixture unit')
    for index, uid in enumerate(ids, 1):
        key = hashlib.sha256((config['scope'] + ':' + uid).encode('ascii')).hexdigest()[:16]
        rows = [entry for entry in events if entry.get('runtime_hash') == key]
        require(len(rows) == 1 and rows[0]['stop_reason'] == 'idle' and rows[0]['oom_killed'] is False,
                'missing normal idle stop for fixture unit')
        event = rows[0]
        for field in ('memory_peak_bytes', 'pids_peak_sampled', 'cpu_used_ms'):
            require(isinstance(event.get(field), numbers.Integral) and event[field] > 0,
                    'missing stop measurement: ' + field)
        disk = os.path.join(config['store'], 'disks', uid + '.ext4')
        require(os.path.getsize(disk) == config['disk_mb'] * MIB, 'work disk did not persist after idle stop')
        marker = contents(os.path.join(stage, 'fixture', 'expected-%d' % index))
        with open(os.devnull, 'wb') as quiet:
            saved = subprocess.check_output(['debugfs', '-R', 'cat /workspace/index.html', disk], stderr=quiet)
            summary = subprocess.check_output(['debugfs', '-R', 'stats -h', disk], stderr=quiet,
                                              env=dict(os.environ, LC_ALL='C')).decode('ascii', 'replace')
        require(saved.decode('utf-8') == marker and marker.startswith('<h1>'), 'stopped disk lost its verified project marker')
        fields = dict(re.findall(r'^(Block count|Free blocks|Block size):\s+([0-9]+)\s*$', summary, re.M))
        blocks, free, size = [int(fields[name]) for name in ('Block count', 'Free blocks', 'Block size')]
        require(0 <= free < blocks and blocks * size == os.path.getsize(disk), 'invalid stopped ext4 usage measurement')
        event['disk_used_bytes_at_stop'] = (blocks - free) * size
        print('unit_%d_stop %s' % (index, json.dumps(event, sort_keys=True)))


def main():
    mode, stage, image_id = sys.argv[1:4]
    ids = sys.argv[4:]
    with open(os.path.join(stage, 'settings.json')) as stream:
        config = json.load(stream)
    if mode == 'stopped':
        verify_stopped(stage, config, ids)
        return
    require(mode == 'live', 'unknown inspection operation')
    boots = set()
    for index, uid in enumerate(ids, 1):
        measured = inspect_live(uid, config, image_id)
        require(measured['guest_boot_id'] not in boots, 'two projects share a guest kernel boot identity')
        boots.add(measured['guest_boot_id'])
        print('unit_%d_live %s' % (index, json.dumps(measured, sort_keys=True)))


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, IOError, OSError, subprocess.CalledProcessError) as error:
        sys.exit('VM host verification failed: %s' % error)
