"""Developer tooling checks."""

import itertools
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.request
from contextlib import contextmanager
from email.message import Message
from pathlib import Path
from types import SimpleNamespace

import pytest
from click.testing import CliRunner
from interact_support import (
    PAGE,
    PAGE_GROUP,
    STATED_TIMEOUT,
)
from playwright.sync_api import TimeoutError as PlaywrightTimeout

from leaf_dev import ROOT, startup, website
from leaf_dev.commands.site import verify as verify_site
from leaf_dev.page_io import read_events
from leaf_dev.render_probes import OUTSTANDING


def get(url: str) -> tuple[bytes, Message]:
    with urllib.request.urlopen(url) as response:
        return response.read(), response.headers


def write_manifest(site: Path, pages: dict[str, tuple[str, str]]) -> None:
    """Give a focused server fixture the same generated routing authority as a build."""
    manifest = {
        "release": "0" * 64,
        "pages": {
            route: {
                "directory": directory,
                "assets": f"/_leaf-release/{'0' * 64}/{route.strip('/').replace('/', '--') or 'root'}",
                "states": {},
                "revisions": [],
                "kind": kind,
                "title": f"The {route} page",
                "description": f"What a user does at {route}.",
                "image": "/media/card.png",
            }
            for route, (directory, kind) in pages.items()
        },
    }
    target = site / website.SITE_MANIFEST
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(manifest), encoding="utf-8")


class _Read:
    ok = True
    status = 200

    def __init__(
        self,
        payload: dict | list,
        body: str = "",
        headers: dict | None = None,
        *,
        url: str = "",
        request=None,
    ):
        self.payload = payload
        self.body = body
        self.headers = headers or {}
        self.url = url
        self.request = request

    def json(self):
        return self.payload

    def text(self) -> str:
        return self.body


class _DeployedPage:
    """The page the agent pass opens, reloads after its turn, and reads back."""

    def __init__(
        self,
        recorded: str,
        revision: int,
        presented_at: float,
        reload_ok: bool = True,
        status: str | None = None,
        follows_revision: bool = False,
        presentation_pending: bool = False,
        initial_presented_at: float | None = None,
        reload_stalls_at: str | None = None,
    ):
        self.recorded = recorded
        self.reload_stalls_at = reload_stalls_at
        self.reloaded = False
        self.revision = revision
        self.presented_at = presented_at
        self.reload_ok = reload_ok
        self.status = status
        self.follows_revision = follows_revision
        self.presentation_pending = presentation_pending
        self.initial_presented_at = (
            presented_at if initial_presented_at is None else initial_presented_at
        )
        self.init_scripts: list[Path] = []
        # The context that opened the page, which sets its default deadline.
        self.context: object = None
        self.presentation_waits: list[int | None] = []
        self.revision_waits: list[int] = []

    def add_init_script(self, *, path: Path) -> None:
        self.init_scripts.append(path)

    def on(self, event: str, handler) -> None:
        pass

    def remove_listener(self, event: str, handler) -> None:
        pass

    def goto(self, url: str, **kwargs) -> _Read:
        return _Read({})

    def reload(self, **kwargs) -> _Read:
        self.reloaded = True
        answered = _Read({})
        answered.ok = self.reload_ok
        return answered

    def wait_for_function(
        self, expression: str, *, arg=None, timeout: int | None = None, polling=None
    ):
        if expression == OUTSTANDING:
            return SimpleNamespace(json_value=lambda: self.reload_stalls_at)
        if arg is None:
            # What the page's presentation waits on, which it doesn't say.
            return SimpleNamespace(json_value=lambda: None)
        if expression != "window.__leafVerifier.revisionAtLeast":
            # The readiness the verifier waits on (`wait_until_ready`).
            assert arg["asked"] == {"held": None, "through": "presented"}
            self.presentation_waits.append(timeout)
            if self.reloaded and self.reload_stalls_at is not None:
                raise PlaywrightTimeout("the page never got ready")
            return SimpleNamespace(json_value=lambda: "ready")
        self.revision_waits.append(arg)
        if self.revision >= arg and not self.presentation_pending:
            return
        if self.follows_revision:
            self.revision = arg
            return
        raise PlaywrightTimeout("revision did not arrive")

    def evaluate(self, script: str, arg=None):
        if "document.body.children" in script:
            # The page's text, less Leaf's own elements.
            return self.recorded
        if script == "window.__leafVerifier.startVisibleReplyClock":
            return 100.0
        if script == "window.__leafVerifier.replyShownAt":
            return {"at": 12_600.0, "by": "message", "message": 12_600.0}
        if script == "window.__leafStartup.reading":
            presented_at = (
                self.presented_at
                if len(self.presentation_waits) > 1
                else self.initial_presented_at
            )
            return {
                "first_byte": 100.0,
                "document": 200.0,
                "paint": {"first-contentful-paint": 250.0},
                "shifts": [],
                "upgraded": {"at": 300.0},
                "presented": {
                    "at": presented_at,
                    "js_loaded": 275.0,
                    "js_requests": 16,
                    "js_bytes": 150 * 1024,
                    "code_requests": 20,
                    "code_bytes": 330 * 1024,
                    "requests": 24,
                    "bytes": 335 * 1024,
                },
            }
        if "presented?.at" in script:
            return self.presented_at
        if script == "window.__leafVerifier.revision":
            return str(self.revision)
        if script == "window.__leafVerifier.revisionAtLeast":
            assert arg is not None
            return self.revision >= arg and not self.presentation_pending
        if script == "window.__leafVerifier.status":
            return self.status
        if "innerText" in script:
            return self.recorded
        return []


class _DeployedContainer:
    """The private container one activated user session reaches, serving `release`."""

    def __init__(self, release: str, page: _DeployedPage):
        self.release = release
        self.page = page
        self.request = self
        self.closed = False

    def set_default_timeout(self, timeout: int) -> None:
        pass

    def add_init_script(self, *, path: Path) -> None:
        pass

    def new_page(self) -> _DeployedPage:
        self.page.context = self
        return self.page

    def get(self, url: str, headers: dict | None = None, **kwargs) -> _Read:
        answered = {"leaf-session": "active", "leaf-release": self.release}
        if url.endswith("/api/events"):
            return _Read(TURN_LOG, headers=answered)
        return _Read(
            {
                "active": {"revision": 1, "url": "revisions/1.html"},
                "layer": {"identity": "layer-1"},
                "release": self.release,
                "browser": {"basis": {"through_seq": TURN_LOG[-1]["seq"]}},
                "events": [],
                "now": "2026-10-04T12:01:00.000-07:00",
            },
            headers=answered,
        )

    def close(self) -> None:
        self.closed = True


class _PreviousImageContainer:
    """An allocation the image rollout has not reached. Its container runs the
    previous image, which exits as the page store refuses its release, so the
    activating read gets the Containers SDK's failure to start it."""

    def __init__(self, release: str, page: _DeployedPage):
        self.release = release
        self.page = page
        self.request = self
        self.closed = False

    def set_default_timeout(self, timeout: int) -> None:
        pass

    def add_init_script(self, *, path: Path) -> None:
        pass

    def new_page(self) -> _DeployedPage:
        self.page.context = self
        return self.page

    def get(self, url: str, headers: dict | None = None, **kwargs) -> _Read:
        if "api/view" not in url:
            return _Read(
                {
                    "active": {"revision": 1, "url": "revisions/1.html"},
                    "layer": {"identity": "layer-1"},
                    "release": self.release,
                    "browser": {"basis": {"through_seq": 0}},
                    "events": [],
                },
                headers={"leaf-release": self.release, "leaf-session": "passive"},
            )
        return _answered(
            500,
            {"leaf-release": self.release, "leaf-session": "active"},
            "Failed to start container: the container exited before its port was ready",
        )

    def close(self) -> None:
        self.closed = True


class _Allocations:
    """Successive allocations, so the gate's retry gets a fresh one each time."""

    def __init__(self, contexts: list):
        self.contexts = list(contexts)
        self.opened: list = []

    def new_context(self):
        context = self.contexts.pop(0) if len(self.contexts) > 1 else self.contexts[0]
        self.opened.append(context)
        return context


def _rolling_clock(monkeypatch, samples: list[float], slept: list[float]) -> None:
    readings = iter(samples)
    monkeypatch.setattr(
        website,
        "time",
        SimpleNamespace(monotonic=readings.__next__, sleep=slept.append),
    )


def _answered(status: int, headers: dict | None = None, body: str = "") -> _Read:
    answer = _Read({}, body, headers=headers)
    answer.ok = status < 400
    answer.status = status
    return answer


TURN_LOG: list[dict] = [
    {
        "kind": "comment",
        "id": "test-comment",
        "seq": 1,
        "author": "user",
        "attention": True,
        "ts": "2026-10-04T12:00:00.000-07:00",
    },
    {
        "kind": "thread_title",
        "id": "test-title",
        "seq": 2,
        "author": "agent",
        "thread": "test-comment",
        "title": "Deployment heading",
        "ts": "2026-10-04T12:00:02.250-07:00",
    },
    {
        "kind": "reply",
        "id": "test-answer",
        "seq": 3,
        "author": "agent",
        "parent": "test-comment",
        "responds": "test-comment",
        "text": "deployment verified",
        "ts": "2026-10-04T12:00:12.500-07:00",
    },
]


def test_local_verification_settles_host_network(monkeypatch):
    @contextmanager
    def worker():
        yield website.LocalWorker(
            "http://127.0.0.1:8787", "release", "test-worker", ROOT / ".tmp"
        )

    attempts = []

    def verify(origin, release, *, settle_after_activation=None, worker=None):
        assert worker is not None
        assert worker.origin == origin
        attempts.append(settle_after_activation)
        raise RuntimeError("page did not present: net::ERR_NETWORK_CHANGED")

    monkeypatch.setattr(verify_site, "built_release", lambda: "release")
    monkeypatch.setattr(verify_site, "local_worker", worker)
    monkeypatch.setattr(verify_site, "run_verification", verify)

    result = CliRunner().invoke(verify_site.verify_site, ["website-worker"])

    assert isinstance(result.exception, RuntimeError)
    assert attempts == [website.wait_for_host_network]


def test_local_worker_name_is_valid_when_run_suffix_starts_with_underscore(
    monkeypatch, tmp_path
):
    run = tmp_path / "run-_up9yvbg"
    monkeypatch.setattr(website, "run_directory", lambda parent: run)

    def stop_before_build(*args, **kwargs):
        raise RuntimeError("stop before building")

    calls = []

    def docker(*args, **kwargs):
        calls.append(args[0])
        return subprocess.CompletedProcess(args[0], 0, stdout="")

    monkeypatch.setattr(website, "copy_working", stop_before_build)
    monkeypatch.setattr(website.subprocess, "run", docker)

    with (
        pytest.raises(RuntimeError, match="stop before building"),
        website.local_worker(),
    ):
        pass

    name = calls[0][-1].removeprefix("name=^workerd-[0-9a-f]+-").removesuffix("-")
    assert re.fullmatch(r"[a-z0-9]+(?:[._]|__|[-]+[a-z0-9]+)*", name)


def test_host_network_waits_for_addresses_to_stop_changing(monkeypatch):
    now = [0.0]
    readings = itertools.chain(["before", "before"], itertools.repeat("after"))
    monkeypatch.setattr(website.time, "monotonic", lambda: now[0])
    monkeypatch.setattr(
        website.time, "sleep", lambda seconds: now.__setitem__(0, now[0] + seconds)
    )
    monkeypatch.setattr(website, "host_addresses", lambda: next(readings))

    website.wait_for_host_network()

    # Quiet for 2.5 s from the change at 0.2 s.
    assert now[0] > 2.6


def test_a_refused_answer_carries_what_the_server_said_about_it():
    """A status alone cannot separate one 500 from another, so the body travels with
    it, bounded so a page of HTML served by mistake does not become the run log."""
    url = "https://leaf.page/examples/triage-board/api/state"
    assert website.answered(_answered(200), url).status == 200

    fault = json.dumps({"error": "KeyError: 'browser'"})
    with pytest.raises(RuntimeError) as faulted:
        website.answered(_answered(500, body=fault), url)
    assert str(faulted.value) == f"{url} returned 500: {fault}"

    with pytest.raises(RuntimeError) as refused:
        website.answered(_answered(502, body="b" * 4000), url)
    assert len(str(refused.value)) < len(url) + 600


def test_startup_line_distinguishes_an_unobserved_first_paint():
    reading = {
        "first_byte": 20,
        "document": 30,
        "paint": {},
        "shifts": [],
        "upgraded": {"at": 50},
        "presented": {
            "at": 60,
            "js_loaded": 45,
            "requests": 3,
            "bytes": 3072,
            "code_requests": 2,
            "code_bytes": 2048,
            "js_requests": 1,
            "js_bytes": 1024,
        },
    }

    line = startup.startup_line("page", reading)

    assert "first contentful paint not observed" in line
    assert "first contentful paint 0 ms" not in line


def test_the_agent_pass_waits_out_an_allocation_the_rollout_has_not_reached(
    monkeypatch,
):
    """The release pass can verify one allocation while the rollout has yet to reach
    the next. `api/view` activates a session, and a container still on the previous
    image fails to start, so the agent pass tries a fresh session rather than ending
    the deploy."""
    release = "a471af1a" + "0" * 56
    starting = _PreviousImageContainer(
        release, _DeployedPage("", revision=1, presented_at=900.0)
    )
    ready = _DeployedContainer(
        release, _DeployedPage("", revision=1, presented_at=900.0)
    )
    slept: list[float] = []
    _rolling_clock(monkeypatch, [0.0, 12.0], slept)

    site = _Allocations([starting, ready])
    session = website.agent_session(site, release, origin="https://leaf.page")

    assert session.context is ready
    # The unseated allocation is dropped rather than carried into the turn.
    assert starting.closed and not ready.closed
    assert site.opened == [starting, ready]
    assert slept == [10]


def test_the_agent_pass_retries_a_reset_activation_on_a_fresh_session(monkeypatch):
    release = "a471af1a" + "0" * 56
    page = _DeployedPage("", revision=1, presented_at=900.0)

    class Resetting(_PreviousImageContainer):
        def get(self, url: str, headers: dict | None = None, **kwargs):
            if "api/view" in url:
                raise website.PlaywrightError("APIRequestContext.get: read ECONNRESET")
            return super().get(url, headers=headers, **kwargs)

    resetting = Resetting(release, page)
    ready = _DeployedContainer(release, page)
    slept: list[float] = []
    _rolling_clock(monkeypatch, [0.0, 12.0], slept)

    site = _Allocations([resetting, ready])
    session = website.agent_session(site, release, origin="https://leaf.page")

    assert session.context is ready
    assert resetting.closed and not ready.closed
    assert site.opened == [resetting, ready]
    assert slept == [10]


def test_a_rollout_that_never_lands_ends_the_agent_pass_naming_it(monkeypatch):
    """The bound still holds, and the message says which reading ran it out."""
    release = "a471af1a" + "0" * 56
    starting = _PreviousImageContainer(
        release, _DeployedPage("", revision=1, presented_at=900.0)
    )
    slept: list[float] = []
    _rolling_clock(monkeypatch, [0.0, 400.0], slept)

    with pytest.raises(RuntimeError) as failure:
        website.agent_session(
            _Allocations([starting]), release, origin="https://leaf.page"
        )

    assert "reached no container able to admit its agent's turn" in str(failure.value)
    assert "returned 500: Failed to start container" in str(failure.value)
    assert slept == []


def test_saved_state_verifier_fixture_returns_the_admitted_event_ids(
    page_dir, tmp_path, monkeypatch
):
    """Run the exact container fixture against a real server, with only the standard
    library to import, as in the container."""
    (page_dir / "index.html").write_text(
        PAGE.replace(PAGE_GROUP, '<lf-options id="heat-first">').replace(
            'id="backfill-first"', 'id="heat-opt-window"'
        )
    )
    site = tmp_path / "site"
    private = site / "page"
    shutil.copytree(page_dir, private)
    write_manifest(site, {"/examples/heat-loss": ("page", "example")})
    monkeypatch.setenv("LEAF_SITE_ROOT", str(site))
    log = tmp_path / "server.log"
    with (
        website.logged(log) as output,
        website.serving(
            [*website.serve_site(), "--port", "0"],
            output,
            lambda: website.ready_origin(log, "container_http_ready", "/health"),
            STATED_TIMEOUT,
        ) as origin,
    ):
        result = subprocess.run(
            [sys.executable, "-I", "-S", "-c", verify_site.saved_state_fixture(origin)],
            check=False,
            capture_output=True,
            text=True,
            timeout=STATED_TIMEOUT,
        )
    assert result.returncode == 0, result.stderr
    seeded = json.loads(result.stdout)
    events = {event["id"]: event for event in read_events(private)}
    assert events[seeded["choice"]]["detail"]["value"] == ["heat-opt-window"]
    assert events[seeded["comment"]]["text"] == "Saved before the container stopped."
    # The site answers the choice in words on the page, which goes live as another revision
    live = max(
        (event for event in events.values() if event["kind"] == "activation"),
        key=lambda event: event["revision"],
    )
    assert seeded["revision"] == live["revision"]
    assert seeded["revision_name"] == live["activation"] + ".html"
    assert (private / "page/saved-state-recall.css").read_text() == seeded["stylesheet"]


def test_the_local_adapter_owns_its_process_and_disposable_codex_home(
    tmp_path, monkeypatch
):
    """Exercise real build/process/file ownership with a stand-in for the hosted agent."""
    root = tmp_path / "checkout"
    (root / "worker").mkdir(parents=True)
    host_home = tmp_path / "host-codex"
    host_home.mkdir()
    (host_home / "auth.json").write_text('{"test": "login"}')
    (host_home / "auth.json").chmod(0o600)
    (root / "worker" / "codex-config.toml").write_text('model = "test"')
    # Each invocation builds directly into its private site destination.
    build_site = tmp_path / "build_site.py"
    build_site.write_text(
        "import sys\n"
        "from pathlib import Path\n"
        "site = Path(sys.argv[sys.argv.index('--output') + 1]) / '_leaf'\n"
        "site.mkdir(parents=True)\n"
        "(site / 'site.json').write_text('{\"release\": \"' + 'a' * 40 + '\"}')\n"
        "install = site.parent.with_name(site.parent.name + '-install')\n"
        "(install / '.agents/plugins').mkdir(parents=True)\n"
        "(install / '.agents/plugins/marketplace.json').write_text('{\"name\": \"leaf\"}')\n"
        "print('built the site')\n"
    )
    codex = tmp_path / "codex"
    codex.write_text(
        f"#!{sys.executable}\n"
        "import json, os, sys\n"
        "from pathlib import Path\n"
        "home = Path(os.environ['CODEX_HOME'])\n"
        "assert (home / 'auth.json').read_text() == '{\"test\": \"login\"}'\n"
        "assert (home / 'config.toml').read_text() == 'model = \"test\"'\n"
        "record = home / 'plugin-install.jsonl'\n"
        "args = sys.argv[1:]\n"
        "if args[:3] == ['plugin', 'marketplace', 'add']:\n"
        "    assert args[-1] == '--json'\n"
        "    plugin = Path(args[3])\n"
        "    assert plugin.parent == home.parent\n"
        "    assert json.loads((plugin / '.agents/plugins/marketplace.json').read_text())['name'] == 'leaf'\n"
        "    assert not record.exists()\n"
        "    response = {}\n"
        "else:\n"
        "    assert args == ['plugin', 'add', 'leaf@leaf', '--json']\n"
        "    assert len(record.read_text().splitlines()) == 1\n"
        "    response = {'installedPath': str(home / 'plugins/cache/leaf/leaf/local')}\n"
        "    launcher = Path(response['installedPath']) / 'bin/leaf'\n"
        "    launcher.parent.mkdir(parents=True)\n"
        "    launcher.write_text('#!/bin/sh\\nexit 0\\n')\n"
        "    launcher.chmod(0o755)\n"
        "with record.open('a') as output:\n"
        "    output.write(json.dumps(args) + '\\n')\n"
        "print(json.dumps(response, indent=2))\n"
    )
    codex.chmod(0o755)
    serve_site = tmp_path / "serve_site.py"
    serve_site.write_text(
        "import json, os\n"
        "from pathlib import Path\n"
        "from http.server import BaseHTTPRequestHandler, HTTPServer\n"
        "assert len((Path(os.environ['CODEX_HOME']) / 'plugin-install.jsonl').read_text().splitlines()) == 2\n"
        "class Handler(BaseHTTPRequestHandler):\n"
        "    def do_GET(self):\n"
        "        self.send_response(200)\n"
        "        self.end_headers()\n"
        "        self.wfile.write(json.dumps(dict(pid=os.getpid(), home=os.environ['CODEX_HOME'], site=os.environ['LEAF_SITE_ROOT'])).encode())\n"
        "server = HTTPServer(('127.0.0.1', 0), Handler)\n"
        "print(json.dumps(dict(event='container_http_ready', port=server.server_port)), flush=True)\n"
        "server.serve_forever()\n"
    )
    monkeypatch.setattr(website, "ROOT", root)
    monkeypatch.setattr(website, "BUILD_SITE", [sys.executable, str(build_site)])
    monkeypatch.setattr(
        website, "serve_site", lambda install: [sys.executable, str(serve_site)]
    )
    monkeypatch.setenv("CODEX_HOME", str(host_home))
    monkeypatch.setenv("PATH", f"{tmp_path}{os.pathsep}{os.environ['PATH']}")
    with (
        pytest.raises(RuntimeError, match="journey failed"),
        website.local_adapter() as (origin, release),
        website.local_adapter() as (other_origin, other_release),
    ):
        assert release == "a" * 40
        assert other_release == release
        assert origin != other_origin
        body, _ = get(f"{origin}/health")
        running = json.loads(body)
        other_body, _ = get(f"{other_origin}/health")
        other = json.loads(other_body)
        assert other["pid"] != running["pid"]
        assert other["home"] != running["home"]
        assert other["site"] != running["site"]
        private_home = Path(running["home"])
        private_site = Path(running["site"])
        assert private_home != host_home
        assert (private_home / "auth.json").read_bytes() == (
            host_home / "auth.json"
        ).read_bytes()
        assert (private_home / "auth.json").stat().st_mode & 0o777 == 0o600
        # A refresh in one isolated child must reach the host and other children.
        (private_home / "auth.json").write_text('{"test": "refreshed"}')
        assert (host_home / "auth.json").read_text() == '{"test": "refreshed"}'
        assert (Path(other["home"]) / "auth.json").read_text() == (
            '{"test": "refreshed"}'
        )
        assert (private_home / "config.toml").read_text() == 'model = "test"'
        installed = [
            json.loads(line)
            for line in (private_home / "plugin-install.jsonl").read_text().splitlines()
        ]
        assert installed == [
            [
                "plugin",
                "marketplace",
                "add",
                str(private_home.parent / "leaf-plugin"),
                "--json",
            ],
            ["plugin", "add", "leaf@leaf", "--json"],
        ]
        assert private_site != root / ".tmp" / "site"
        assert (private_site / "_leaf" / "site.json").exists()
        raise RuntimeError("journey failed")
    assert not private_home.exists()
    assert not private_site.exists()
    assert not Path(other["home"]).exists()
    assert not Path(other["site"]).exists()
    assert (
        len(list((root / ".tmp" / "site-verify").glob("run-*/website-adapter.log")))
        == 2
    )
    assert (host_home / "auth.json").read_text() == '{"test": "refreshed"}'
    with pytest.raises(ProcessLookupError):
        os.kill(running["pid"], 0)


def test_the_direct_agent_handoff_runs_the_local_adapter_workflow():
    class Requests:
        def __init__(self):
            self.request = self
            self.posts = []

        def post(self, url, data, **options):
            self.posts.append((url, data))
            return _Read({"status": "started"})

    context = Requests()
    website.start_direct_agent(
        context,
        "http://127.0.0.1:8080/examples/triage-board/",
        {"id": "comment-id"},
    )

    assert context.posts == [
        (
            "http://127.0.0.1:8080/examples/triage-board/_leaf/agent/start",
            {"event": "comment-id"},
        ),
    ]


WRITE_THROUGH_DRIVER = """
import sys
from playwright.sync_api import sync_playwright
from leaf_dev import website

with sync_playwright():
    website.write_fully(2, b"x" * int(sys.argv[1]))
"""


def test_script_evidence_reaches_a_stderr_pipe_the_driver_made_non_blocking():
    # The Node driver leaves the inherited stderr pipe non-blocking, so a dump
    # larger than the pipe's buffer must wait for the reader rather than stop.
    size = 4 << 20
    run = subprocess.run(
        [sys.executable, "-c", WRITE_THROUGH_DRIVER, str(size)],
        stderr=subprocess.PIPE,
        check=False,
    )
    assert run.returncode == 0, run.stderr[-2000:].decode(errors="replace")
    assert run.stderr == b"x" * size
