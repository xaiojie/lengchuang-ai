"""Trusted PID 1 for a single job in a diskless, offline guest."""
import os
from pathlib import Path
import resource
import signal
import struct
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, "/opt/runtime")
from protocol import FRAME_LIMIT, READY, RESULT_LIMIT, encode, parse, validate_result, validate_work


def read_exact(stream, count):
    data = bytearray()
    while len(data) < count:
        part = stream.read(count - len(data))
        if not part:
            raise EOFError
        data.extend(part)
    return data


def drop_privileges():
    os.setsid()
    for kind, ceiling in (
        (resource.RLIMIT_CORE, 0), (resource.RLIMIT_FSIZE, RESULT_LIMIT),
        (resource.RLIMIT_NPROC, 24), (resource.RLIMIT_NOFILE, 64),
        (resource.RLIMIT_CPU, 3),
    ):
        resource.setrlimit(kind, (ceiling, ceiling))
    os.setgroups([])
    os.setgid(10000)
    os.setuid(10000)
    # Unprivileged children must never regain privilege through guest binaries.
    import ctypes
    if ctypes.CDLL(None).prctl(38, 1, 0, 0, 0) != 0:
        os._exit(1)


def handle(work):
    validate_work(work)
    for name, content in work["bundle"]["files"].items():
        target = Path("/app") / name
        target.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
        with target.open("x", encoding="utf-8") as output:
            output.write(content)
    Path("/app-input.json").write_bytes(encode({"request": work["request"], "state": work["state"]}))
    commands = {
        "node": ["/usr/bin/node", "--max-old-space-size=48", "/opt/runtime/worker.mjs"],
        "python": ["/usr/bin/python3", "-I", "-B", "/opt/runtime/worker.py"],
    }
    with tempfile.TemporaryFile(dir="/run/runtime") as result:
        env = {"PATH": "/usr/bin:/bin", "HOME": "/tmp", "LC_RESULT_FD": str(result.fileno())}
        with subprocess.Popen(
            commands[work["bundle"]["runtime"]], cwd="/app", env=env,
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            pass_fds=(result.fileno(),), preexec_fn=drop_privileges,
        ) as proc:
            try:
                exit_code = proc.wait(timeout=3.5)
            finally:
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
        if exit_code != 0:
            raise ValueError
        result.seek(0)
        return validate_result(parse(result.read(RESULT_LIMIT + 1)))


def serve():
    port = None
    for _ in range(500):
        try:
            port = open("/dev/vport0p1", "r+b", buffering=0)
            break
        except FileNotFoundError:
            time.sleep(0.01)
    if port is None:
        return
    with port:
        port.write(READY)
        try:
            size, = struct.unpack("!I", read_exact(port, 4))
            if not 0 < size <= FRAME_LIMIT:
                raise ValueError
            answer = encode({"result": handle(parse(read_exact(port, size)))})
        except subprocess.TimeoutExpired:
            answer = b'{"error":"execution_timeout"}'
        except Exception:
            answer = b'{"error":"execution_failed"}'
        packet = memoryview(struct.pack("!I", len(answer)) + answer)
        while packet:
            packet = packet[port.write(packet):]
    # The supervisor outside the guest reaps QEMU immediately after receiving the frame.


if __name__ == "__main__":
    serve()
    while True:
        signal.pause()
