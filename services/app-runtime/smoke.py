"""Run synthetic, offline business requests against the private Unix socket."""
from concurrent.futures import ThreadPoolExecutor
import http.client
import json
import os
import socket
import sys
import time

NODE = {
    "labels.mjs": "export const label = text => text.trim();",
    "server.mjs": """
import { label } from './labels.mjs';
export default async function handle(request, state) {
  if (request.path === '/api/notes' && request.method === 'POST') {
    const notes = [...(state.notes ?? []), label(request.body.title)];
    return { status: 201, body: { title: notes.at(-1) }, state: { notes } };
  }
  if (request.path === '/api/notes') return { status: 200, body: state.notes ?? [] };
  return { status: 404, body: null };
}
""",
}
PYTHON = {
    "labels.py": "def label(name):\n    return name.strip()\n",
    "server.py": """
from labels import label
def handle(request, state):
    if request["path"] == "/api/contacts" and request["method"] == "POST":
        contacts = [*state.get("contacts", []), label(request["body"]["name"])]
        return {"status": 201, "body": {"name": contacts[-1]}, "state": {"contacts": contacts}}
    if request["path"] == "/api/contacts":
        return {"status": 200, "body": state.get("contacts", [])}
    return {"status": 404, "body": None}
""",
}


def work(runtime, files, method, path, body=None, state=None):
    files = {
        "index.html": "<!doctype html><title>Private smoke</title>",
        "lengchuang.json": json.dumps({"format": "lengchuang.web.v1", "runtime": runtime}),
        **files,
    }
    return {
        "bundle": {"format": "lengchuang.web.v1", "runtime": runtime, "files": files},
        "request": {"method": method, "path": path, "body": body, "viewer": "private-smoke"},
        "state": {} if state is None else state,
    }


def connect(path, payload):
    raw = json.dumps(payload, ensure_ascii=False).encode()
    sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    try:
        sock.settimeout(32)
        sock.connect(path)
        head = (f"POST /execute HTTP/1.1\r\nHost: lc\r\nContent-Length: {len(raw)}\r\n"
                "Content-Type: application/json\r\nConnection: close\r\n\r\n").encode()
        sock.sendall(head + raw)
        return sock
    except BaseException:
        sock.close()
        raise


def send(path, payload):
    started = time.monotonic()
    with connect(path, payload) as sock:
        response = http.client.HTTPResponse(sock)
        response.begin()
        answer = json.loads(response.read())
        return response.status, answer, round(time.monotonic() - started, 3)


def main(path, extended=False):
    for runtime, files, route, prop, value in (
        ("node", NODE, "/api/notes", "title", "共同便签"),
        ("python", PYTHON, "/api/contacts", "name", "小林"),
    ):
        status, created, first = send(path, work(runtime, files, "POST", route, {prop: f" {value} "}))
        assert status == 200 and created["status"] == 201 and created["body"] == {prop: value}, (status, created)
        status, listed, second = send(path, work(runtime, files, "GET", route, state=created["state"]))
        assert status == 200 and listed == {"status": 200, "body": [value]}, (status, listed)
        status, empty, third = send(path, work(runtime, files, "GET", route))
        assert status == 200 and empty == {"status": 200, "body": []}, (status, empty)
        print(json.dumps({"runtime": runtime, "create_read_fresh_seconds": [first, second, third]}), flush=True)
    if not extended:
        return
    facts_program = """import os, resource
def handle(request, state):
    flags = {k:v.strip() for k,v in (row.split(":",1) for row in open("/proc/self/status") if ":" in row)}
    seen = os.path.exists("/tmp/private-smoke-marker")
    open("/tmp/private-smoke-marker", "w").close()
    return {"status":200, "body":{
        "uid":os.getuid(), "network":os.listdir("/sys/class/net"),
        "block":os.listdir("/sys/block"), "caps":flags["CapEff"], "no_new_privs":flags["NoNewPrivs"],
        "boot_id":open("/proc/sys/kernel/random/boot_id").read().strip(), "previous_file":seen,
        "pids":resource.getrlimit(resource.RLIMIT_NPROC)[0], "cpu":resource.getrlimit(resource.RLIMIT_CPU)[0]}}
"""
    status, facts, _ = send(path, work("python", {"server.py": facts_program}, "GET", "/api/facts"))
    assert status == 200 and facts["status"] == 200, (status, facts)
    facts = facts["body"]
    assert facts["uid"] == 10000 and facts["network"] == ["lo"] and int(facts["caps"], 16) == 0, facts
    assert facts["no_new_privs"] == "1" and facts["pids"] == 24 and facts["cpu"] == 3, facts
    assert all(d.startswith(("ram", "loop")) for d in facts["block"]), facts
    status, other, _ = send(path, work("python", {"server.py": facts_program}, "GET", "/api/facts"))
    assert status == 200 and facts["boot_id"] != other["body"]["boot_id"]
    assert not facts["previous_file"] and not other["body"]["previous_file"]
    print(json.dumps({"guest": facts}), flush=True)
    invalid = work("node", NODE, "POST", "/api/notes", {"title": "x" * 65536})
    assert send(path, invalid)[:2] == (422, {"error": "invalid_application"})
    padded = {**PYTHON, "help.txt": "文" * 170000}
    carried = {"notes": ["测" * 85000]}
    report = work("python", padded, "GET", "/api/notes", state=carried)
    report["bundle"]["files"]["server.py"] = "def handle(q,s):\n print('progress'*200000)\n return {'status':200,'body':s,'state':s}"
    status, returned, _ = send(path, report)
    assert status == 200 and returned["body"] == carried and returned["state"] == carried
    delayed = work("python", {"server.py": "import time\ndef handle(q,s):\n time.sleep(20)\n return {'status':200,'body':True}"}, "GET", "/api/slow")
    status, error, delay = send(path, delayed)
    assert status == 504 and error == {"error": "execution_timeout"} and delay < 25, (status, error, delay)
    time.sleep(22 if os.environ.get("LC_APP_ACCEL") == "tcg" else 8)
    with connect(path, delayed):
        time.sleep(0.25)
    status, checked, recovery = send(path, work("python", PYTHON, "GET", "/api/health"))
    assert status == 200 and checked == {"status": 404, "body": None}, (status, checked)
    print(json.dumps({"large_multi_file_frame": "ok", "timeout_seconds": delay,
                      "fresh_request_after_disconnect_seconds": recovery}), flush=True)
    slow = work("python", {"server.py": "import time\ndef handle(q,s):\n time.sleep(1.5)\n return {'status':200,'body':True}"}, "GET", "/api/slow")
    with ThreadPoolExecutor(max_workers=5) as pool:
        statuses = list(pool.map(lambda _: send(path, slow)[0], range(5)))
    assert statuses.count(429) >= 2 and 200 in statuses, statuses
    print(json.dumps({"five_simultaneous_requests": statuses}), flush=True)


if __name__ == "__main__":
    main(sys.argv[1], "--extended" in sys.argv[2:])
