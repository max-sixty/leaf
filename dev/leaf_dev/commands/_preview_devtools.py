"""Opt-in Effect UI DevTools bridge for `leaf-dev preview --devtools`.

Starts `@effect/ui-devtools`'s local server (web viewer and Streamable HTTP MCP
endpoint) in a child Node process that exits when its stdin pipe closes, builds the
browser-side attach bundle into `bundle_dir`, and supplies a `PageEndpoint` subclass
that injects the DevTools `<meta>` tag and client `<script type="module">` ahead of
`/leaf.js`.
"""

from __future__ import annotations

import json
import subprocess
from dataclasses import replace
from pathlib import Path

from leaf.serving.http import PageEndpoint
from leaf.serving.revision_delivery import runtime_element

DEFAULT_DEVTOOLS_PORT = 4774
DEVTOOLS_CLIENT_PATH = "/__leaf-devtools/client.js"
_SCRIPT = Path(__file__).with_name("_preview_devtools.mjs")


class DevToolsProcess:
    """Running `@effect/ui-devtools` server and bundled browser client for one preview."""

    def __init__(self, runtime: Path, bundle_dir: Path, port: int) -> None:
        bundle_dir.mkdir(parents=True, exist_ok=True)
        self.client_path = bundle_dir / "effect-ui-devtools-client.js"
        stderr_path = bundle_dir / "stderr.log"
        # Send stderr to a log file rather than a pipe so an active session never blocks
        # waiting for an undrained pipe buffer.
        with stderr_path.open("wb") as stderr_file:
            self._process = subprocess.Popen(
                ["node", str(_SCRIPT), str(self.client_path), str(port)],
                cwd=runtime,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=stderr_file,
                text=True,
            )
        try:
            assert self._process.stdout is not None
            ready = self._process.stdout.readline()
            if not ready:
                stderr = stderr_path.read_text(
                    encoding="utf-8", errors="replace"
                ).strip()
                raise RuntimeError(
                    f"Effect UI DevTools server failed to start on port {port}"
                    + (f": {stderr}" if stderr else "")
                )
            info = json.loads(ready)
            self.url: str = info["url"]
            self.mcp_url: str = info["mcp"]
            self.client_bytes: bytes = self.client_path.read_bytes()
        except BaseException:
            self.stop()
            raise

    @property
    def running(self) -> bool:
        return self._process.poll() is None

    def stop(self) -> None:
        if self._process.stdin is not None and not self._process.stdin.closed:
            self._process.stdin.close()
        if self._process.poll() is None:
            self._process.terminate()
            try:
                self._process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self._process.kill()
                self._process.wait()
        if self._process.stdout is not None and not self._process.stdout.closed:
            self._process.stdout.close()


def devtools_endpoint(url: str, client_bytes: bytes) -> type[PageEndpoint]:
    """A `PageEndpoint` that serves the DevTools client bundle and attaches it before
    `/leaf.js` on top-level preview documents."""
    meta_content = json.dumps({"url": url})
    head_tags = runtime_element(
        "meta", {"name": "effect-ui-devtools", "content": meta_content}
    ) + runtime_element("script", {"type": "module", "src": DEVTOOLS_CLIENT_PATH})

    class DevToolsEndpoint(PageEndpoint):
        def _get(self):
            if self.path == DEVTOOLS_CLIENT_PATH:
                self.housekeeping = True
                return self.content(
                    200,
                    "application/javascript; charset=utf-8",
                    client_bytes,
                )
            return super()._get()

        def _delivery(self, artifact, revision):
            delivery = super()._delivery(artifact, revision)
            return replace(delivery, head=delivery.head + head_tags)

    return DevToolsEndpoint
