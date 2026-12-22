"""For each hook and common command: which modules holding a deferred import it loads, and
which of the deferred ones it loads already. A deferral only spares a process that loads
the holder and not the deferred module."""

import json
import re
import subprocess
import sys
import time

from lab import Lab

DEFERRED = {
    "jmespath": "leaf.source.data_contracts",
    "markdown_it": "leaf.source.passages",
    "mdit_py_plugins.tasklists": "leaf.source.passages",
    "regress": "leaf.source.registry.schema",
    "jsonschema": "leaf.source.registry.schema",
    "tree_sitter": "leaf.source.resource_urls",
    "tree_sitter_javascript": "leaf.source.resource_urls",
    "watchdog.observers": "leaf.log.file_changes",
    "psutil": "leaf.base.machine",
    "leaf.source.registry.validation": "leaf.source.layer",
    "leaf.records.authored_checks.declarations": "leaf.records.authored_checks.source",
    "leaf.agents.llm": "leaf.serving.http_routes",
    "leaf.serving.http_connections": "leaf.serving.http_routes",
    "leaf.serving.page_inspection": "leaf.serving.http_routes",
    "anyio.from_thread": "leaf.serving.http",
    "anyio._backends._asyncio": "leaf.serving.http",
}
lab = Lab("hookmods")
lab.direct = True
rows = {}


def traced(label, sid, *args, payload=None):
    done = subprocess.run(
        [sys.executable, "-X", "importtime", "-P", "-m", "leaf", *map(str, args)],
        env=lab.session_env(sid),
        cwd=lab.root,
        input=None if payload is None else json.dumps(payload),
        capture_output=True,
        text=True,
        timeout=180,
    )
    loaded = {
        match[1].strip()
        for match in re.finditer(r"^import time:.*\|\s*\d+ \|(.*)$", done.stderr, re.M)
    }
    rows[label] = loaded
    return done


def hook(label, sid, event, **more):
    payload = {
        "session_id": sid,
        "hook_event_name": event,
        "cwd": str(lab.root),
        **more,
    }
    return traced(
        label, sid, "hook", "--harness", "claude-code", "--if-claimed", payload=payload
    )


try:
    lab.session("s1")
    lab.session("s0")
    hook("prompt, no page", "s0", "UserPromptSubmit", prompt="hi", prompt_id="p0")
    page = lab.page(None, "alpha")
    lab.serve(None, page, sid="s1")
    time.sleep(3)
    hook("prompt, one page", "s1", "UserPromptSubmit", prompt="hi", prompt_id="p1")
    hook("tool batch, one page", "s1", "PostToolBatch", prompt_id="p1")
    hook("stop, one page", "s1", "Stop", prompt_id="p1")
    traced("page state", "s1", "page", "state", page)
    traced("page check", "s1", "page", "check", page)
    traced("server start (client)", "s1", "server", "start", page)
finally:
    lab.close()
labels = list(rows)
print(f"{'deferred module':44}", *(f"{n}" for n in range(len(labels))))
for deferred, holder in DEFERRED.items():
    marks = []
    for label in labels:
        loaded = rows[label]
        marks.append("L" if deferred in loaded else "." if holder in loaded else " ")
    print(f"{deferred:44}", *marks, "  held by", holder)
print(
    "L loaded already   . the holder is loaded, so moving the import up would cost it"
)
for n, label in enumerate(labels):
    print(n, label, len(rows[label]), "modules")
