"""Limits at both ends of the private VM transport."""
import json
import re

FRAME_LIMIT = 4 * 1024 * 1024
SOURCE_LIMIT = 512 * 1024
BODY_LIMIT = 64 * 1024
VALUE_LIMIT = 256 * 1024
RESULT_LIMIT = 2 * VALUE_LIMIT + 1024
READY = b"LCVM1\n"
SEGMENT = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}\Z")
METHODS = {"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"}


def reject():
    raise ValueError("invalid runtime envelope")


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")


def parse(data):
    def reject_constant(_):
        reject()

    return json.loads(data.decode("utf-8"), parse_constant=reject_constant)


def valid_files(bundle):
    if not isinstance(bundle, dict) or bundle.get("format") != "lengchuang.web.v1":
        reject()
    runtime = bundle.get("runtime")
    if runtime not in ("node", "python"):
        reject()
    files = bundle.get("files")
    entry = "server.mjs" if runtime == "node" else "server.py"
    if not isinstance(files, dict) or not 1 <= len(files) <= 64 or entry not in files:
        reject()
    size = 0
    paths = {}
    for path, content in files.items():
        parts = path.split("/")
        if len(path) > 240 or len(parts) > 8 or not isinstance(content, str):
            reject()
        for n, part in enumerate(parts, start=1):
            if not SEGMENT.fullmatch(part) or part.endswith("."):
                reject()
            prefix = "/".join(parts[:n])
            marker = (prefix, n == len(parts))
            if paths.setdefault(prefix.lower(), marker) != marker:
                reject()
        size += len(content.encode("utf-8"))
        if size > SOURCE_LIMIT or "\0" in content:
            reject()
    return files


def validate_work(work):
    if not isinstance(work, dict) or set(work) != {"bundle", "request", "state"}:
        reject()
    valid_files(work["bundle"])
    req = work["request"]
    if not isinstance(req, dict) or set(req) != {"method", "path", "body", "viewer"}:
        reject()
    path = req["path"]
    viewer = req["viewer"]
    if not isinstance(path, str) or len(path) > 2048 or any(ord(c) < 32 for c in path):
        reject()
    route = path.partition("?")[0]
    if (route != "/api" and not route.startswith("/api/")) or req["method"] not in METHODS:
        reject()
    if not isinstance(viewer, str) or not 1 <= len(viewer) <= 256:
        reject()
    if len(encode(req["body"])) > BODY_LIMIT:
        reject()
    if not isinstance(work["state"], dict) or len(encode(work["state"])) > VALUE_LIMIT:
        reject()


def validate_result(result):
    if not isinstance(result, dict) or "body" not in result:
        reject()
    status = result.get("status")
    if type(status) is not int or not 200 <= status <= 599 or len(encode(result["body"])) > VALUE_LIMIT:
        reject()
    fixed = {"status": status, "body": result["body"]}
    if "state" in result:
        state = result["state"]
        if not isinstance(state, dict) or len(encode(state)) > VALUE_LIMIT:
            reject()
        fixed["state"] = state
    return fixed
