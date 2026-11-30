#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""Host-only lifecycle service. It accepts fixed operations and UUIDs on a private Unix socket."""
from __future__ import print_function
import errno
import fcntl
import hashlib
import json
import os
import re
import stat
import subprocess
import sys
import threading
import time
try:
    import socketserver
except ImportError:
    import SocketServer as socketserver

uuid = re.compile(r'^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\Z')
tag = re.compile(r'^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}\Z')
token_format = re.compile(r'^[0-9a-f]{64}\Z')
old_paths = u'/Users/jay/Library/Application Support/棱创AI/projects'
label = 'io.lengchuang.runtime'
lock = threading.RLock()
samples = {}
null = open(os.devnull, 'r+b')
VM_HOST_MEMORY_MB = 192
VM_STOP_SECONDS = 12


class Capacity(Exception):
    pass


def command(args, env=None, allowed=(0,)):
    # Explicit UTF-8 also preserves the original macOS session paths under the host's C locale.
    p = subprocess.Popen([x.encode('utf-8') if not isinstance(x, bytes) else x for x in args],
                         stdin=null, stdout=subprocess.PIPE, stderr=null, env=env)
    output = p.communicate()[0]
    if p.returncode not in allowed:
        raise RuntimeError('%s exited %d' % (args[0], p.returncode))
    return output.decode('utf-8').strip()


def private_dir(path, owner=0):
    if not os.path.isdir(path):
        os.mkdir(path, 0o700)
    if os.path.islink(path):
        raise RuntimeError('unexpected symbolic link')
    os.chown(path, owner, owner)
    os.chmod(path, 0o700)


def private_kvm_device():
    # Docker copies this node's device number and ownership into the VM container's /dev.
    # Some hosts keep the system KVM node at root:root 0600, even for a KVM group member.
    system_node = os.stat('/dev/kvm')
    if not stat.S_ISCHR(system_node.st_mode):
        raise RuntimeError('KVM device unavailable')
    directory = os.path.join(store, 'devices')
    private_dir(directory)
    node = os.path.join(directory, 'kvm')
    if not os.path.lexists(node):
        os.mknod(node, stat.S_IFCHR | 0o600, system_node.st_rdev)
    info = os.lstat(node)
    if not stat.S_ISCHR(info.st_mode) or info.st_rdev != system_node.st_rdev:
        raise RuntimeError('invalid private KVM device')
    os.chown(node, 1000, 1000)
    os.chmod(node, 0o600)
    return node


def clear_control_socket(uid):
    # The broker owns inference.sock and may keep it open across a worker restart.
    try:
        os.unlink(os.path.join(channels, uid, 'unit', 'control.sock'))
    except OSError as exc:
        if exc.errno != errno.ENOENT:
            raise


def mountpoint(path):
    return os.path.ismount(path)


def bounded(name, default, low, high):
    n = cfg.get(name, default)
    if type(n) is not int or not low <= n <= high:
        raise ValueError('invalid ' + name)
    return n


def disk_path(uid):
    return os.path.join(disks, uid + '.ext4')


def mounted_path(uid):
    return os.path.join(mounts, uid)


def unmount(uid):
    mount = mounted_path(uid)
    if mountpoint(mount):
        command(['umount', mount])


def prepare_disk(uid, direct=False):
    disk, mount = disk_path(uid), mounted_path(uid)
    if os.path.lexists(disk) and not stat.S_ISREG(os.lstat(disk).st_mode):
        raise RuntimeError('invalid work disk')
    if not os.path.isdir(mount):
        private_dir(mount)
    if mountpoint(mount):
        if not direct and os.path.isfile(disk):
            return mount
        unmount(uid)
    if not os.path.isfile(disk):
        space = os.statvfs(disks)
        if space.f_bavail * space.f_frsize < (disk_mb + reserve_mb) * 1048576:
            raise Capacity()
        # Commit the image only after copying legacy state into a completed, unmounted filesystem.
        # Each retry starts a fresh image after a power failure during the first copy.
        temp = disk + '.building'
        if os.path.exists(temp):
            os.unlink(temp)
        try:
            command(['fallocate', '-l', str(disk_mb) + 'M', temp])
            os.chmod(temp, 0o600)
            command(['mkfs.ext4', '-q', '-F', '-m', '0', '-E', 'lazy_itable_init=0,lazy_journal_init=0', temp])
            # mkfs may discard blocks. Reserve the backing file after formatting as well.
            command(['fallocate', '-l', str(disk_mb) + 'M', temp])
            command(['mount', '-o', 'loop,nodev,nosuid,noexec', temp, mount])
            try:
                for name in ('workspace', 'state', 'user'):
                    dest = os.path.join(mount, name)
                    private_dir(dest, 1000)
                    source = os.path.join(legacy, uid, name)
                    if os.path.islink(os.path.join(legacy, uid)) or os.path.islink(source):
                        raise RuntimeError('invalid legacy directory')
                    if os.path.isdir(source):
                        command(['rsync', '-rltx', '--safe-links', '--', source + '/', dest + '/'])
                        # rsync -rlt omits owner preservation. Set ownership inside only this offline filesystem.
                        command(['chown', '-hR', '1000:1000', dest])
            finally:
                unmount(uid)
            os.rename(temp, disk)
        except Exception:
            if not mountpoint(mount) and os.path.exists(temp):
                os.unlink(temp)
            raise
    if direct:
        # Only initial population mounts a fresh, trusted filesystem on the host. The guest
        # checks and mounts its own existing disk, including after an unclean shutdown.
        os.chown(disk, 1000, 1000)
        os.chmod(disk, 0o600)
        return disk
    command(['e2fsck', '-p', disk], allowed=(0, 1))
    command(['mount', '-o', 'loop,nodev,nosuid,noexec', disk, mount])
    return mount


def name_of(uid):
    return 'lc-unit-' + scope + '-' + uid


def units():
    ids = command(['docker', 'ps', '-aq', '--filter', 'label=' + label + '.scope=' + scope]).split()
    if not ids:
        return {}
    fmt = '{{.Name}} {{.State.Status}} {{.State.Pid}} {{.State.OOMKilled}} {{.HostConfig.NetworkMode}} {{index .Config.Labels "io.lengchuang.isolation"}} {{index .Config.Labels "' + label + '.id"}} {{index .Config.Labels "' + label + '.expires"}}'
    records = command(['docker', 'inspect', '--format', fmt] + ids)
    result = {}
    for line in records.splitlines():
        name, status, pid, oom, network, protocol, uid, expires = line.split()
        if uuid.match(uid) and name == '/' + name_of(uid):
            result[uid] = (status, network, protocol, int(expires), int(pid), oom == "true")
    return result


def number(path):
    try:
        with open(path) as f:
            return int(f.read().strip())
    except (ValueError, IOError):
        return None


def sample(uid, pid):
    if not pid:
        return
    try:
        with open('/proc/%d/cgroup' % pid) as f:
            groups = [line.rstrip().split(':', 2) for line in f]
    except IOError:
        return
    roots = {}
    for _, controllers, relative in groups:
        if relative == '/' or not relative.startswith('/') or '..' in relative.split('/'):
            continue  # Never attribute the host's root cgroup to a unit.
        for controller in controllers.split(','):
            roots[controller] = '/sys/fs/cgroup' + ('/' + controller if controller else '') + relative

    def counter(controller, legacy, unified):
        if controller in roots:
            value = number(roots[controller] + '/' + legacy)
            if value is not None:
                return value
        if '' in roots and unified:
            return number(roots[''] + '/' + unified)

    mem = counter('memory', 'memory.max_usage_in_bytes', 'memory.peak')
    mem_limit = counter('memory', 'memory.limit_in_bytes', 'memory.max')
    tasks = counter('pids', 'pids.current', 'pids.current')
    task_peak = counter('pids', 'pids.peak', 'pids.peak')
    cpu_ns = counter('cpuacct', 'cpuacct.usage', None)
    if cpu_ns is None and '' in roots:
        try:
            with open(roots[''] + '/cpu.stat') as f:
                cpu_ns = int(dict(line.split() for line in f)['usage_usec']) * 1000
        except (IOError, KeyError, ValueError):
            pass
    current = samples.setdefault(uid, {})
    if mem_limit is not None:
        current['memory_limit_bytes'] = mem_limit
    for key, value in [('memory_peak_bytes', mem), ('pids_peak_kernel', task_peak), ('pids_peak_sampled', tasks)]:
        if value is not None:
            current[key] = max(current.get(key, 0), value)
    if cpu_ns is not None:
        now = time.time()
        prior = current.get('last_cpu')
        if prior and now - prior[0] >= 1:
            rate = max(0, cpu_ns - prior[1]) / (1000000000.0 * (now - prior[0]))
            current['cpu_peak_cores_sampled'] = max(current.get('cpu_peak_cores_sampled', 0), round(rate, 3))
        if not prior or now - prior[0] >= 1:
            current['last_cpu'] = (now, cpu_ns)
        current['cpu_used_ms'] = cpu_ns // 1000000


def log_usage(uid, reason, oom):
    current = samples.pop(uid, {})
    current.pop('last_cpu', None)
    now = int(time.time())
    identity = hashlib.sha256((scope + ':' + uid).encode('ascii')).hexdigest()[:16]
    current.update({'time': now, 'runtime_hash': identity, 'stop_reason': reason, 'oom_killed': oom})
    mount = mounted_path(uid)
    if mountpoint(mount):
        fs = os.statvfs(mount)
        current['disk_used_bytes_at_stop'] = (fs.f_blocks - fs.f_bfree) * fs.f_frsize
    path = os.path.join(store, 'usage.jsonl')
    if os.path.isfile(path) and os.path.getsize(path) >= 2 * 1048576:
        for suffix in (3, 2, 1):
            old = path if suffix == 1 else path + '.' + str(suffix-1)
            if os.path.isfile(old):
                os.rename(old,path + '.' + str(suffix))
    fd = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
    with os.fdopen(fd,'a') as out:
        out.write(json.dumps(current,sort_keys=True) + '\n')
        out.flush()
        os.fsync(out.fileno())


def remove(uid, reason, record):
    # Read the kernel high-water counters while this worker's cgroup still exists.
    sample(uid, record[4])
    if record[2] == 'vm-v1':
        if record[0] in ('running', 'restarting'):
            # SIGTERM asks the guest to quiesce Harness and flush/unmount its ext4 disk.
            command(['docker', 'stop', '--time', str(VM_STOP_SECONDS), name_of(uid)])
        command(['docker', 'rm', name_of(uid)])
        clear_control_socket(uid)
    else:
        command(['docker', 'rm', '-f', name_of(uid)])
    try:
        log_usage(uid, reason, record[5])
    except (IOError,OSError):
        print('runtime metric write failed', file=sys.stderr)
    unmount(uid)


def reconcile(include_mounts=False):
    found = units()
    live = {}
    for uid, record in found.items():
        status, network, protocol, expires, pid, oom = record
        # A compatible unit can finish an already-admitted turn across a release. The next cold boot uses the chosen image.
        active = status == 'running' or (protocol == 'vm-v1' and status == 'restarting')
        if not active or expires <= time.time() or network != 'none' or protocol not in ('unix-v1', 'vm-v1'):
            reason = 'exited' if not active else ('lifetime' if expires <= time.time() else 'invalid_unit')
            remove(uid,reason,record)
        else:
            sample(uid,pid)
            live[uid] = expires
    if include_mounts:
        for uid in os.listdir(mounts):
            if uuid.match(uid) and uid not in live:
                if uid in samples:
                    log_usage(uid,'orphaned_mount',False)
                unmount(uid)
    return live


def start(uid, token, live, engine=None):
    if engine is None:
        engine = cfg.get('agent_engine', 'lc-agent')
    if engine not in ('lc-agent', 'dsh'):
        raise ValueError('invalid engine')
    if uid in live:
        return
    if len(live) >= max_units:
        raise Capacity()
    channel = os.path.join(channels, uid)
    # Parent owned by root. Each unit sees only its own subdirectories, one read-only.
    if not os.path.isdir(channel):
        os.mkdir(channel, 0o751)
    if os.path.islink(channel):
        raise RuntimeError('invalid unit channel')
    if vm_mode:
        os.chown(channel, 0, 1000)
        os.chmod(channel, 0o710)
    else:
        os.chmod(channel, 0o751)
    for leaf in ('gate', 'unit'):
        private_dir(os.path.join(channel, leaf), 1000)
    secure_flag = '1' if cfg.get('secure', True) else '0'
    common = ['docker', 'run', '-d', '--name', name_of(uid), '--init', '--network', 'none',
              '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
              '--restart', 'no',
              '--log-driver', 'json-file', '--log-opt', 'max-size=1m', '--log-opt', 'max-file=2',
              '--label', label + '.scope=' + scope, '--label', label + '.id=' + uid,
              '--label', label + '.expires=' + str(int(time.time()) + lifetime)]
    common += ['--env', 'LC_AGENT_ENGINE=' + engine]
    for leaf, flag in [('gate', ',readonly'), ('unit', '')]:
        common += ['--mount', 'type=bind,src=' + os.path.join(channel, leaf) + ',dst=/run/lc-' + leaf + flag]
    if vm_mode:
        device = private_kvm_device()
        disk = prepare_disk(uid, direct=True)
        clear_control_socket(uid)
        total_mb = memory_mb + VM_HOST_MEMORY_MB
        args = common + [
            '--user', '1000:1000',
            '--stop-timeout', str(VM_STOP_SECONDS),
            '--pids-limit', str(pids), '--cpus', str(cpu),
            '--memory', str(total_mb) + 'm', '--memory-swap', str(total_mb) + 'm',
            '--ulimit', 'nofile=512:512', '--ulimit', 'core=0:0', '--shm-size', '8m',
            '--tmpfs', '/tmp:rw,nosuid,nodev,noexec,size=32m,mode=1777',
            '--device', device + ':/dev/kvm:rw',
            '--env', 'LC_PROJECT_TOKEN', '--env', 'LC_PROJECT_ID=' + uid,
            '--env', 'LC_DISK_PATH=/work/work.ext4',
            '--env', 'LC_VM_MEMORY_MB=' + str(memory_mb),
            '--env', 'LC_PUBLIC_ORIGIN=http://127.0.0.1:3080',
            '--env', 'LC_EDITOR_SECURE=' + secure_flag,
            '--env', 'LC_TURN_SECONDS=' + str(turn_seconds),
            '--mount', 'type=bind,src=' + disk + ',dst=/work/work.ext4',
            image,
        ]
    else:
        # unix-v1: original Docker-container isolation (shared kernel).
        mount = prepare_disk(uid)
        root = old_paths + '/' + uid
        args = common + [
            '--user', '1000:1000',
            '--pids-limit', str(pids), '--cpus', str(cpu),
            '--memory', str(memory_mb) + 'm', '--memory-swap', str(memory_mb) + 'm',
            '--ulimit', 'nofile=512:512', '--shm-size', '8m',
            '--tmpfs', '/tmp:rw,nosuid,nodev,noexec,size=32m,mode=1777',
            '--env', 'LC_PROJECT_TOKEN', '--env', 'LC_PROJECT_ID=' + uid,
            '--env', 'HOME=' + root + '/user',
            '--env', 'DSH_HOME=' + root + '/state',
            '--env', 'LC_WORKSPACE=' + root + '/workspace',
            '--env', 'LC_BIND_HOST=127.0.0.1',
            '--env', 'LC_PUBLIC_ORIGIN=http://127.0.0.1:3080',
            '--env', 'LC_PLATFORM_ORIGIN=http://127.0.0.1:3081',
            '--env', 'LC_EDITOR_PATH=/runtime/' + uid + '/',
            '--env', 'LC_EDITOR_SECURE=' + secure_flag,
            '--env', 'LC_TURN_SECONDS=' + str(turn_seconds),
            '--env', 'NARB_DISABLE_NATIVE_CACHE=1',
        ]
        for leaf in ('workspace', 'state', 'user'):
            args += ['--mount', 'type=bind,src=' + os.path.join(mount, leaf) + ',dst=' + root + '/' + leaf]
        args += [image, 'node', '/opt/lingchuang/unit-entry.mjs']
    env = dict(os.environ)
    env['LC_PROJECT_TOKEN'] = token.encode('ascii') if sys.version_info[0] == 2 else token
    try:
        command(args, env=env)
    except Exception:
        record = units().get(uid)
        if record:
            remove(uid, 'startup_failed', record)
        else:
            unmount(uid)
        raise
    if vm_mode:
        # Keep an initial measurement even if the guest exits before the first watchdog tick.
        try:
            pid = int(command(['docker', 'inspect', '--format', '{{.State.Pid}}', name_of(uid)]))
            sample(uid, pid)
        except (RuntimeError, ValueError):
            pass


def operation(data):
    action, uid = data.get('action'), data.get('id', '')
    if action == 'list':
        return {'ids': list(reconcile().keys())}
    if not uuid.match(uid):
        raise ValueError('invalid id')
    if action == 'exists':
        return {'exists': os.path.isfile(disk_path(uid)) or os.path.isdir(os.path.join(legacy, uid, 'state'))}
    if action == 'start' and token_format.match(data.get('token', '')):
        start(uid, data['token'], reconcile(), data.get('engine'))
    elif action == 'stop':
        record = units().get(uid)
        if record:
            reason = data.get('reason','idle')
            if reason not in ('idle','startup_timeout'):
                raise ValueError('invalid stop reason')
            remove(uid,reason,record)
    else:
        raise ValueError('invalid operation')
    return {}


class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(5)
        try:
            raw = self.rfile.readline(1025)
            if len(raw) > 1024 or not raw.endswith(b'\n'):
                raise ValueError()
            with lock:
                value = operation(json.loads(raw.decode('ascii')))
            result = dict(value, ok=True)
        except Capacity:
            result = {'ok': False, 'error': 'capacity'}
        except Exception as exc:
            print('unit operation failed:', str(exc) if isinstance(exc, RuntimeError) else type(exc).__name__, file=sys.stderr)
            result = {'ok': False, 'error': 'unavailable'}
        self.wfile.write((json.dumps(result) + '\n').encode('ascii'))


class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True
    request_queue_size = 16


def watchdog():
    while True:
        time.sleep(min(10, max(1, lifetime // 4)))
        try:
            with lock:
                reconcile(True)
        except Exception:
            print('runtime reconciliation will retry', file=sys.stderr)


if __name__ == '__main__':
    with open(sys.argv[1]) as config:
        cfg = json.load(config)
    scope, image, store, legacy, channels = [cfg[k] for k in ('scope','image','store','legacy','channels')]
    if not re.match(r'^[a-z][a-z0-9-]{0,15}\Z', scope) or not re.match(r'^lengchuang-runner(-vm)?:', image) or not tag.match(image.split(':', 1)[1]):
        raise ValueError('invalid deployment')
    for path in [store, legacy, channels]:
        if not os.path.isabs(path) or os.path.realpath(path) != path or ',' in path:
            raise ValueError('invalid host path')
    if cfg.get('agent_engine', 'lc-agent') not in ('lc-agent', 'dsh'):
        raise ValueError('invalid agent_engine')
    max_units = bounded('max_units', 2, 1, 8)
    cpu = float(cfg.get('cpus', 1))
    if not 0.1 <= cpu <= 4:
        raise ValueError('cpu limit')
    memory_mb, pids = bounded('memory_mb', 512, 128, 2048), bounded('pids', 80, 24, 256)
    disk_mb, reserve_mb = bounded('disk_mb', 128, 32, 2048), bounded('reserve_mb', 2048, 1024, 32768)
    lifetime, turn_seconds = bounded('lifetime_seconds', 1800, 15, 7200), bounded('turn_seconds', 600, 1, 3600)
    isolation = command(['docker', 'image', 'inspect', '--format', '{{index .Config.Labels "io.lengchuang.isolation"}}', image])
    if isolation not in ('unix-v1', 'vm-v1'):
        raise ValueError('release lacks isolated runtime support')
    vm_mode = isolation == 'vm-v1'
    private_dir(store)
    disks, mounts = os.path.join(store, 'disks'), os.path.join(store, 'mounted')
    for directory in (disks, mounts):
        private_dir(directory)
    if not os.path.isdir(channels):
        os.mkdir(channels, 0o751)
    os.chown(channels, 0, 0)
    os.chmod(channels, 0o751)
    # One trusted lifecycle owner per store across process restarts.
    process_lock = open(os.path.join(store, 'manager.lock'), 'a')
    fcntl.flock(process_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    path = os.path.join(channels, 'manager.sock')
    if os.path.lexists(path):
        os.unlink(path)
    reconcile(True)
    server = Server(path, Handler)
    os.chown(path, 0, 1000)
    os.chmod(path, 0o660)
    cleaner = threading.Thread(target=watchdog)
    cleaner.daemon = True
    cleaner.start()
    server.serve_forever()
