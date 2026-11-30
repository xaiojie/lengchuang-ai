import importlib.util
import io
import json
import os
import socket
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


SOURCE = Path(__file__).resolve().parents[2] / 'deploy' / 'unit-manager.py'
UUID = 'ef310726-4d5c-4ad6-8f86-a9740a6d11a3'


class UnitManagerTests(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location('unit_manager', SOURCE)
        self.manager = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.manager)
        self.addCleanup(self.manager.null.close)
        tmp = tempfile.TemporaryDirectory(prefix='lcm-', dir='/tmp')
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        for directory in ('store', 'channels', 'legacy', 'disks', 'mounts'):
            target = root / directory
            target.mkdir()
            setattr(self.manager, directory, str(target))
        self.manager.cfg = {}
        self.manager.scope = 'fixture'
        self.manager.image = 'lengchuang-runner-vm:fixture'
        self.manager.vm_mode = True
        self.manager.max_units, self.manager.lifetime, self.manager.turn_seconds = 2, 600, 60
        self.manager.cpu, self.manager.memory_mb, self.manager.pids = 1, 512, 64
        self.disk = Path(self.manager.disk_path(UUID))
        self.disk.write_bytes(b'persisted-work-disk')
        self.channel = Path(self.manager.channels) / UUID
        for name in ('gate', 'unit'):
            (self.channel / name).mkdir(parents=True)
        self.control = self.channel / 'unit' / 'control.sock'
        with socket.socket(socket.AF_UNIX) as sock:
            sock.bind(str(self.control))

    def test_cold_vm_reuses_offline_disk_and_only_its_channels(self):
        manager = self.manager
        private_device = manager.store + '/devices/kvm'
        calls = []

        def command(args, **kwargs):
            calls.append(args)
            return '0' if args[:2] == ['docker', 'inspect'] else ''

        with patch.object(manager, 'command', command), patch.object(os, 'chown') as chown, \
                patch.object(manager, 'private_kvm_device', return_value=private_device, create=True):
            manager.start(UUID, 'f' * 64, {})
        self.assertFalse(self.control.exists(), 'a previous READY socket survived a cold boot')
        self.assertEqual(self.disk.read_bytes(), b'persisted-work-disk')
        self.assertFalse(any(cmd[0] in ('mount', 'e2fsck', 'mkfs.ext4') for cmd in calls),
                         'a guest-owned existing filesystem was opened by the host')
        chown.assert_any_call(str(self.disk), 1000, 1000)
        self.assertEqual(self.disk.stat().st_mode & 0o777, 0o600)
        args = next(cmd for cmd in calls if cmd[:2] == ['docker', 'run'])
        self.assertEqual(args[args.index('--device') + 1], private_device + ':/dev/kvm:rw')
        self.assertEqual(args[args.index('--memory') + 1], '704m')
        self.assertEqual(args[args.index('--memory-swap') + 1], '704m')
        self.assertIn('LC_VM_MEMORY_MB=512', args)
        self.assertIn('LC_AGENT_ENGINE=lc-agent', args)
        mounts = {value for index, value in enumerate(args) if index and args[index - 1] == '--mount'}
        self.assertEqual(mounts, {'type=bind,src=%s/gate,dst=/run/lc-gate,readonly' % self.channel,
                                  'type=bind,src=%s/unit,dst=/run/lc-unit' % self.channel,
                                  'type=bind,src=%s,dst=/work/work.ext4' % self.disk})

    def test_engine_reaches_cold_unix_and_vm_units_from_config_or_broker(self):
        manager = self.manager
        manager.cfg = {'agent_engine': 'dsh'}
        for vm in (False, True):
            for override, expected in ((None, 'dsh'), ('lc-agent', 'lc-agent')):
                with self.subTest(vm=vm, override=override):
                    manager.vm_mode = vm
                    request = {'action': 'start', 'id': UUID, 'token': 'f' * 64}
                    if override:
                        request['engine'] = override
                    with patch.object(manager, 'reconcile', return_value={}), \
                            patch.object(manager, 'prepare_disk', return_value=str(self.disk)), \
                            patch.object(manager, 'private_kvm_device', return_value='/fixture/kvm'), \
                            patch.object(os, 'chown'), patch.object(manager, 'command', return_value='0') as command:
                        manager.operation(request)
                    args = command.call_args_list[0].args[0]
                    self.assertIn('LC_AGENT_ENGINE=' + expected, args)
                    self.assertEqual(args.count('LC_AGENT_ENGINE=' + expected), 1)
        with patch.object(manager, 'reconcile', return_value={}), patch.object(manager, 'command') as command:
            with self.assertRaises(ValueError):
                manager.operation({'action': 'start', 'id': UUID, 'token': 'f' * 64, 'engine': 'other'})
            command.assert_not_called()

    def test_stopping_vm_requests_guest_shutdown_and_retires_only_control_socket(self):
        manager = self.manager
        inference = self.channel / 'gate' / 'inference.sock'
        with socket.socket(socket.AF_UNIX) as sock:
            sock.bind(str(inference))
        calls = []
        with patch.object(manager, 'command', side_effect=lambda args, **kwargs: calls.append(args) or ''):
            manager.remove(UUID, 'idle', ('running', 'none', 'vm-v1', 123456, 0, False))
        self.assertEqual([cmd[1] for cmd in calls if cmd[0] == 'docker'][:2], ['stop', 'rm'])
        self.assertFalse(self.control.exists())
        self.assertTrue(inference.is_socket())
        self.assertEqual(self.disk.read_bytes(), b'persisted-work-disk')
        row = json.loads((Path(manager.store) / 'usage.jsonl').read_text())
        self.assertEqual(row['stop_reason'], 'idle')
        self.assertNotIn(UUID, str(row))

    def test_manager_adopts_a_restarting_vm_without_collecting_its_disk_or_channel(self):
        manager = self.manager
        record = ('restarting', 'none', 'vm-v1', 9000000000, 0, False)
        with patch.object(manager, 'units', return_value={UUID: record}), \
                patch.object(manager, 'command') as command:
            self.assertIn(UUID, manager.reconcile(include_mounts=True))
            command.assert_not_called()
        self.assertTrue(self.control.is_socket())

    def test_hybrid_cgroup_membership_keeps_v1_kernel_measurement(self):
        manager = self.manager
        reads = {'/proc/23/cgroup': '8:memory:/test\n0::/system.slice/docker-test.scope\n',
                 '/sys/fs/cgroup/memory/test/memory.limit_in_bytes': '738197504',
                 '/sys/fs/cgroup/memory/test/memory.max_usage_in_bytes': '66060288'}

        def read(path):
            if path not in reads:
                raise IOError(path)
            return io.StringIO(reads[path])

        with patch('builtins.open', read):
            manager.sample(UUID, 23)
        self.assertEqual(manager.samples[UUID].get('memory_limit_bytes'), 738197504)
        self.assertEqual(manager.samples[UUID].get('memory_peak_bytes'), 66060288)

    def test_cgroup_v1_reports_enforced_limit_and_retains_kernel_peak_across_samples(self):
        manager = self.manager
        readings = {'/proc/42/cgroup': '8:memory:/test\n7:cpu,cpuacct:/test\n6:pids:/test\n',
                    '/sys/fs/cgroup/memory/test/memory.limit_in_bytes': '738197504',
                    '/sys/fs/cgroup/memory/test/memory.max_usage_in_bytes': '475529216',
                    '/sys/fs/cgroup/cpuacct/test/cpuacct.usage': '360000000',
                    '/sys/fs/cgroup/pids/test/pids.current': '26'}

        def read(path):
            if path not in readings:
                raise IOError(path)
            return io.StringIO(readings[path])

        with patch('builtins.open', read):
            manager.sample(UUID, 42)
            readings['/sys/fs/cgroup/memory/test/memory.max_usage_in_bytes'] = '12345'
            manager.sample(UUID, 42)
        manager.log_usage(UUID, 'idle', False)
        row = json.loads((Path(manager.store) / 'usage.jsonl').read_text())
        self.assertEqual(row.get('memory_limit_bytes'), 738197504)
        self.assertEqual(row['memory_peak_bytes'], 475529216)
        self.assertEqual(row['pids_peak_sampled'], 26)
        self.assertEqual(row['cpu_used_ms'], 360)


if __name__ == '__main__':
    unittest.main()
