"""What the tests of Fleet's scripts share: the Bun that runs one, and a Fleet page whose
server and `leaf` are the test's own."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from http.server import BaseHTTPRequestHandler
from pathlib import Path

from leaf.base.state import PLUGIN_ROOT

SCRIPTS = PLUGIN_ROOT / "packages" / "fleet" / "scripts"
# The options `leaf package run` gives Bun.
BUN = [
    shutil.which("bun", path=f"{os.environ.get('PATH', '')}:{Path.home()}/.bun/bin")
    or "bun",
    "--no-install",
    "--no-env-file",
    "--config=/dev/null",
    "--tsconfig-override=/dev/null",
]

# A `leaf` that logs its calls, prints the log, the pages and the sources that stand
# beside it, and writes the sources that the page's server then gives.
LEAF = f"""#!{sys.executable}
import json, sys, time
from pathlib import Path
beside = Path(__file__).parent
calls = beside / "calls.jsonl"
arguments = sys.argv[1:]
with calls.open("a") as log:
    log.write(json.dumps(arguments) + "\\n")
if arguments[:2] == ["page", "list"]:
    print((beside / "pages.json").read_text())
elif arguments[:2] == ["page", "events"]:
    print((beside / "events.jsonl").read_text(), end="")
elif arguments[:2] == ["thread", "create"]:
    def created():
        return [c for c in map(json.loads, calls.read_text().splitlines())
                if c[:2] == ["thread", "create"]]
    id = f"t{{len(created())}}"
    # Where the test has two answers at once, give the other the time to come between.
    waited = time.monotonic() + 1
    while (beside / "together").exists() and len(created()) < 2:
        if time.monotonic() > waited:
            break
        time.sleep(0.02)
    print(json.dumps({{"id": id}}))
elif arguments[:2] == ["data", "set"]:
    path = beside / "sources.json"
    sources = json.loads(path.read_text())
    sources[arguments[3]] = {{"value": json.load(sys.stdin)}}
    path.write_text(json.dumps(sources))
"""


class FleetPage:
    """A Fleet page at `directory`, served by an HTTP server that gives each reader of its
    news the next of `readings`, a list of listings, and then ends the stream."""

    def __init__(self, directory: Path):
        self.directory = directory
        self.beside = directory.parent / "fake"
        self.beside.mkdir()
        self.leaf = self.beside / "leaf"
        self.leaf.write_text(LEAF, encoding="utf-8")
        self.leaf.chmod(0o755)
        self.sources = {}
        self.listings: list[list[dict]] = []
        self.port = 0

        fleet = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                path, _, query = self.path.partition("?")
                assert "t=key" in query
                if path == "/api/state":
                    body = json.dumps({"data": {"sources": fleet.sources}})
                else:
                    assert (path, "pages=1" in query) == ("/api/news", True)
                    body = ": open\n\nevent: news\ndata: {}\n\n" + "".join(
                        "event: pages\ndata: "
                        + json.dumps({"reading": str(number), "pages": pages})
                        + "\n\n"
                        for number, pages in enumerate(fleet.listings)
                    )
                self.send_response(200)
                self.end_headers()
                self.wfile.write(body.encode())

            def log_message(self, format, *args):
                pass

        self.handler = Handler

    @property
    def sources(self) -> dict:
        return json.loads((self.beside / "sources.json").read_text(encoding="utf-8"))

    @sources.setter
    def sources(self, value: dict) -> None:
        (self.beside / "sources.json").write_text(json.dumps(value), encoding="utf-8")

    def serve(self, port: int, *others: dict) -> None:
        """List the page as served on `port`, held by `holder`, and `others` beside it."""
        own = {
            "page": str(self.directory),
            "page_key": "fleet",
            "url": f"http://127.0.0.1:{port}/?t=key",
            "claim_session": "holder",
        }
        pages = [{"page": "/gone", "url": None, **other} for other in others]
        (self.beside / "pages.json").write_text(json.dumps({"pages": [own, *pages]}))

    def command(self, script: str, *arguments: str) -> list[str]:
        return [*BUN, str(SCRIPTS / script), *arguments]

    def env(self) -> dict[str, str]:
        return {**os.environ, "LEAF_BIN": str(self.leaf)}

    def run(self, script: str, *arguments: str, stdin: str = ""):
        return subprocess.run(
            self.command(script, *arguments),
            env=self.env(),
            input=stdin,
            capture_output=True,
            text=True,
            check=False,
        )

    def calls(self) -> list[list[str]]:
        log = (self.beside / "calls.jsonl").read_text(encoding="utf-8")
        return [json.loads(line) for line in log.splitlines()]
