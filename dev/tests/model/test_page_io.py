"""Parity and regression checks for `leaf_dev.page_io` against the Bun server."""

import gzip
import json
import os
import re
import subprocess
from pathlib import Path

import click
import pytest

from leaf_dev import ROOT
from leaf_dev.page_fixtures import admit_events, copy_page_logs
from leaf_dev.page_io import (
    IDENTITY_VARIABLES,
    OBSERVATIONS_ARCHIVE_DIR,
    append_observations,
    launcher,
    now_iso,
    read_events,
    read_observations,
    run_server_bridge,
    take_session_lane,
)

from .._support import append_event


def test_identity_variables_match_server_env():
    """Keep `page_io.IDENTITY_VARIABLES` aligned with `server/platform/env.ts`."""
    source = (ROOT / "server" / "platform" / "env.ts").read_text(encoding="utf-8")
    match = re.search(
        r"export const HARNESS_IDENTITY_ENV_VARS\s*=\s*\[(.*?)\]\s*as const;",
        source,
        re.DOTALL,
    )
    assert match is not None
    body = re.sub(r"//.*", "", match.group(1))
    server_vars = tuple(re.findall(r"""['"]([^'"]+)['"]""", body))
    assert IDENTITY_VARIABLES == server_vars


def test_copy_page_logs_keeps_rotated_diagnostics(tmp_path):
    """A journey or eval copies rotated `observations/` alongside live logs."""
    page = tmp_path / "page"
    page.mkdir()
    archive = page / OBSERVATIONS_ARCHIVE_DIR
    archive.mkdir()
    rotated_rows = [
        {
            "ts": now_iso(),
            "source": "cli",
            "type": "leaf_command",
            "command": f"c{n}",
            "pad": "x" * 180,
        }
        for n in range(2)
    ]
    (archive / "0001.jsonl.gz").write_bytes(
        gzip.compress(
            "".join(json.dumps(row) + "\n" for row in rotated_rows).encode("utf-8")
        )
    )
    append_observations(
        page,
        [
            {
                "source": "cli",
                "type": "leaf_command",
                "command": "c2",
                "pad": "x" * 180,
            }
        ],
    )
    append_event(
        page,
        {
            "kind": "comment",
            "id": "c0",
            "ts": "2026-10-14T12:00:00+00:00",
            "author": "user",
            "text": "Hi",
        },
    )
    evidence = tmp_path / "evidence"
    evidence.mkdir()

    copy_page_logs(page, evidence)

    commands = [row.get("command") for row in read_observations(evidence)]
    assert sorted(c for c in commands if c) == ["c0", "c1", "c2"]
    assert read_observations(evidence) == read_observations(page)


def _clean_leaf_env(state_root: Path, **extra: str) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if k not in IDENTITY_VARIABLES}
    env["XDG_STATE_HOME"] = str(state_root)
    env.update(extra)
    return env


def _run_leaf(
    *args: str, env: dict[str, str], input_text: str | None = None
) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(
        [str(launcher()), *args],
        input=input_text,
        capture_output=True,
        text=True,
        env=env,
        check=False,
    )
    assert result.returncode == 0, (
        f"leaf {' '.join(args)} failed: {result.stderr or result.stdout}"
    )
    return result


def _init_stamped_page(page: Path, env: dict[str, str]) -> None:
    _run_leaf("page", "init", "--no-packages", str(page), env=env)
    (page / "index.html").write_text(
        "<!doctype html><html><head><title>Check</title></head>"
        "<body><main><h1 id='h'>Check</h1><p id='p'>Body.</p></main></body></html>",
        encoding="utf-8",
    )
    _run_leaf("page", "stamp", str(page), "--text", "Draft", env=env)


def test_take_session_lane_supersedes_live_holder(tmp_path):
    """Taking a held session fork-lane supersedes immediately rather than blocking."""
    state_home = tmp_path / "state" / "leaf"
    with take_session_lane("lane-session", state_home=state_home):
        with take_session_lane("lane-session", state_home=state_home) as second:
            assert second.read_text(encoding="utf-8").strip().isdigit()


def test_media_refs_discovers_assets_from_unlinked_page_css(tmp_path):
    """`media-refs` shares `captureCandidateArtifact`'s walk, including unlinked `page/*.css`."""
    state_root = tmp_path / "state"
    env = _clean_leaf_env(state_root)
    page = tmp_path / "page"
    _run_leaf("page", "init", "--no-packages", str(page), env=env)
    (page / "page").mkdir(exist_ok=True)
    asset_name = "0123456789abcdef.png"
    (page / "page" / "extra.css").write_text(
        f".hero {{ background-image: url(../media/{asset_name}); }}\n",
        encoding="utf-8",
    )
    html = (
        "<!doctype html><html><head><title>Check</title></head>"
        "<body><main><h1 id='h'>Check</h1></main></body></html>"
    )
    (page / "index.html").write_text(html, encoding="utf-8")

    found = run_server_bridge(ROOT, "media-refs", str(page), input_data=[html], env=env)
    assert found == [asset_name]


def test_admit_stops_at_an_unstamped_revision_and_acknowledges_when_asked(tmp_path):
    """`admit_events` hands its flags to the bridge and names the log in a refusal."""
    env = _clean_leaf_env(tmp_path / "state")
    page = tmp_path / "page"
    _init_stamped_page(page, env)
    log = tmp_path / "seed.jsonl"
    seed = [
        {"kind": "comment", "author": "user", "revision": revision, "text": "Why?"}
        | {"id": f"c{revision}", "anchor": {"element": "p"}}
        for revision in (1, 2)
    ]
    assert admit_events(ROOT, page, seed, log=log, env=env, stamped=True) == 1
    assert [event["kind"] for event in read_events(page)][-1] == "comment"
    assert admit_events(ROOT, page, [], log=log, env=env, acknowledge=True) == 0
    assert read_events(page)[-1]["kind"] == "ack"
    stray = {"kind": "resolve", "author": "user", "id": "r", "thread": "absent"}
    with pytest.raises(click.ClickException, match=f'admitting {log}: .*event "r"'):
        admit_events(ROOT, page, [stray], log=log, env=env)


def test_read_events_skips_non_object_json_lines(tmp_path):
    """Non-object JSON lines in events.jsonl are skipped, matching the server reader."""
    (tmp_path / "events.jsonl").write_text(
        '42\n["not-an-object"]\n{"kind": "ack", "through": 1}\n',
        encoding="utf-8",
    )
    events = read_events(tmp_path)
    assert events == [{"kind": "ack", "through": 1, "seq": 3}]
