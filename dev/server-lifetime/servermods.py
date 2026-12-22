"""When a real server loads each module only functions import: before its URL is printed,
in its first seconds on its own, or at which request."""

import json
import re
import subprocess
import sys
import time

from hookmods_names import DEFERRED
from lab import Lab, get

lab = Lab("servermods")
lab.direct = True
trace = lab.root / "trace"
seen = {}


def stage(name):
    loaded = set(re.findall(r"^import time:.*\|\s*(\S+)$", trace.read_text(), re.M))
    for module in DEFERRED:
        if module in loaded:
            seen.setdefault(module, name)


try:
    page = lab.page(None, "alpha")
    with trace.open("w") as err:
        server = subprocess.Popen(
            [
                sys.executable,
                "-u",
                "-X",
                "importtime",
                "-P",
                "-m",
                "leaf",
                "server",
                "run",
                "--lifetime",
                "persistent",
                str(page),
            ],
            env=lab.session_env(None),
            cwd=lab.root,
            stdout=subprocess.PIPE,
            stderr=err,
            text=True,
        )
    url = json.loads(server.stdout.readline())["url"]
    stage("before the URL")
    time.sleep(4)
    stage("on its own, first 4 s")
    base, _, token = url.partition("/?t=")
    layer = None

    def ask(name, path, posted=None, **headers):
        global layer
        status, answered, body = get(
            f"{base}{path}{'&' if '?' in path else '?'}t={token}",
            data=None if posted is None else json.dumps(posted).encode(),
            headers={
                "Content-Type": "application/json",
                "Leaf-Layer": layer or "",
                **headers,
            },
            timeout=60,
        )
        layer = answered.get("Leaf-Layer") or layer
        time.sleep(0.5)
        stage(name)
        print(
            f"  {name:22} {status} {body[:110] if status >= 400 or posted else len(body)}"
        )

    ask("first state", "/api/state")
    ask("document", "/")
    ask(
        "comment",
        "/api/event",
        {
            "kind": "comment",
            "revision": 1,
            "attempt": "attempt-000000000001",
            "text": "Is **this** `kept`?\n\n- [ ] one",
        },
    )
    ask("news-less state", "/api/state")
    page.joinpath("index.html").write_text(
        page.joinpath("index.html")
        .read_text()
        .replace(
            "</main>",
            "<p>Saved.</p><script type='module' src='/page/a.js'></script></main>",
        )
    )
    (page / "page").mkdir(exist_ok=True)
    (page / "page/a.js").write_text("export const a = 1;\n")
    ask("save with a module", "/api/state")
    ask("inspect", "/api/inspect?revision=1")
    ask(
        "sample",
        "/api/samples",
        {
            "source": "<!doctype html><html lang='en'><head><title>S</title></head><body><main><h1>S</h1></main></body></html>"
        },
    )
    server.terminate()
    server.wait(20)
finally:
    lab.close()
for module in DEFERRED:
    print(f"{module:44} {seen.get(module, 'NEVER')}")
