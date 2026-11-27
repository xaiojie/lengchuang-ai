import json
import os
import sys

with open("/app-input.json", encoding="utf-8") as source:
    work = json.load(source)

sys.path.insert(0, "/app")
from server import handle

result = handle(work["request"], work["state"])
with os.fdopen(int(os.environ["LC_RESULT_FD"]), "w", encoding="utf-8") as out:
    json.dump(result, out, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
