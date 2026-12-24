"""Diagnostics keep one host clock, exact retry identity and visible loss evidence."""

import gzip
import json
import os
import signal
import subprocess
import sys
import time
from types import SimpleNamespace

import psutil
import pytest
from click.testing import CliRunner
from interact_support import record_claim, wait_for

from leaf.base.machine import SETTINGS_FILE, settings_path
from leaf.base.state import state_home
from leaf.commands.cli import cli
from leaf.log import observation_log
from leaf.log.observation_log import (
    DAY,
    OBSERVATIONS_ARCHIVE_DIR,
    OBSERVATIONS_FILE,
    admit_batch,
    append_observations,
    client_records,
    expire_observations,
    kept,
    observation_time,
    read_observations,
)
from leaf.source import page_inputs


def observation(sequence, type="keydown", **fields):
    return {
        "observed_at": "2099-01-01T00:00:00.000Z",
        "sequence": sequence,
        "monotonic_ms": sequence * 100,
        "visibility": "visible",
        "type": type,
        **fields,
    }


def test_reader_deduplicates_and_reports_loss_before_host_time_filtering(
    tmp_path, monkeypatch
):
    def stamp(second):
        monkeypatch.setattr(
            "leaf.log.observation_log.now_iso", lambda: f"2026-10-09T06:08:{second}Z"
        )

    stamp(42)
    original = client_records("tab", "/api/samples/child", [observation(1)])
    original = append_observations(tmp_path, original)
    stamp(45)
    append_observations(
        tmp_path, client_records("tab", "/api/samples/child", [observation(1)])
    )
    stamp(46)
    append_observations(
        tmp_path,
        client_records("tab", "/api/samples/child", [observation(5, "command")]),
    )
    stamp(47)
    append_observations(
        tmp_path,
        client_records("tab", "/api/samples/child", [observation(3)]),
    )
    append_observations(tmp_path, client_records("other", "/", [observation(1)]))
    append_observations(
        tmp_path,
        [{"source": "server", "type": "request", "ts": "2026-10-09T06:08:44Z"}],
    )
    records = read_observations(tmp_path, tab="tab")
    assert [(row["type"], row["sequence"]) for row in records] == [
        ("keydown", 1),
        ("interaction_gap", 4),
        ("command", 5),
        ("interaction_gap", 2),
        ("keydown", 3),
    ]
    assert records[0] == original[0]
    filtered = read_observations(
        tmp_path,
        tab="tab",
        since=observation_time("2026-10-08T23:08:43-07:00"),
        until=observation_time("2026-10-08T23:08:47-07:00"),
        types=("command",),
    )
    assert [(row["type"], row["sequence"]) for row in filtered] == [
        ("interaction_gap", 2),
        ("command", 5),
    ]
    assert filtered[0]["through"] == 4
    # Browser wall-clock skew has no effect on host-time selection.
    assert filtered[1]["observed_at"].startswith("2099")
    fast = read_observations(
        tmp_path,
        tab="tab",
        since=observation_time("2026-10-08T23:08:43-07:00"),
        until=observation_time("2026-10-08T23:08:47-07:00"),
        types=("command",),
        gaps=False,
    )
    assert [(row["type"], row["sequence"]) for row in fast] == [("command", 5)]
    fast_dedup = read_observations(
        tmp_path,
        tab="tab",
        types=("keydown",),
        gaps=False,
    )
    assert [(row["type"], row["sequence"]) for row in fast_dedup] == [
        ("keydown", 1),
        ("keydown", 3),
    ]


def test_cli_queries_canonical_records_without_changing_the_log(tmp_path, monkeypatch):
    # Process inspection may be refused by the test runner's sandbox; this test
    # exercises command recording against a known launch time.
    started = time.time()
    monkeypatch.setattr("leaf.log.observation_log.launched", lambda: started)
    monkeypatch.setattr(
        "leaf.log.observation_log.now_iso", lambda: "2026-10-09T06:08:42.551Z"
    )
    (tmp_path / "events.jsonl").write_text("")
    rows = client_records(
        "tab", "/", [observation(1, "command", id="text.leave", binding="Échap")]
    )
    rows = append_observations(
        tmp_path,
        [
            *rows,
            {
                "source": "developer",
                "type": "run_context",
                "purpose": "test",
                "run": "test-run",
            },
        ],
    )
    path = tmp_path / OBSERVATIONS_FILE
    before = path.read_bytes()
    result = CliRunner().invoke(
        cli,
        [
            "page",
            "observations",
            str(tmp_path),
            "--tab",
            "tab",
            "--type",
            "command",
        ],
    )
    assert result.exit_code == 0, result.output
    assert json.loads(result.stdout) == rows[0]
    # The query changes no record; it appends only its own `leaf_command` record.
    assert path.read_bytes().startswith(before)
    recorded = read_observations(tmp_path)
    commands = [row for row in recorded if row["type"] == "leaf_command"]
    assert len(commands) == 1
    command = commands[0]
    assert command["command"] == "page observations"
    assert command["durationMs"] >= 0
    assert command["stdoutBytes"] == len(result.stdout_bytes)
    all_rows = CliRunner().invoke(cli, ["page", "observations", str(tmp_path)])
    assert all_rows.exit_code == 0, all_rows.output
    assert [json.loads(line) for line in all_rows.stdout.splitlines()] == recorded
    invalid = CliRunner().invoke(
        cli, ["page", "observations", str(tmp_path), "--since", "2026-10-09T06:08:42"]
    )
    assert invalid.exit_code == 1
    refusal = json.loads(invalid.stderr)["error"]
    assert "timezone offset" in refusal
    commands = read_observations(tmp_path, types=("leaf_command",))
    assert [row["command"] for row in commands] == ["page observations"] * 3
    # A refused command's record says so, with the error the agent read.
    assert [row.get("refused") for row in commands] == [None, None, refusal]
    assert [row["exitCode"] for row in commands] == [0, 0, 1]
    assert commands[-1]["stdoutBytes"] == len(invalid.stdout_bytes) == 0


def test_required_transport_is_validated_once_and_torn_lines_are_skipped(tmp_path):
    valid = observation(
        1,
        "custom_observation",
        detail={"nested": [1, "two"]},
        target=[{}],
        nodes={"custom": 1},
    )
    tab = "0" * 32
    for changed in (
        {"observed_at": 42},
        {"observed_at": "2099-01-01T00:00:00Z"},
        {"sequence": True},
        {"monotonic_ms": "4"},
        {"monotonic_ms": -1},
        {"visibility": "unknown"},
        {"type": "Click"},
    ):
        with pytest.raises(ValueError):
            admit_batch({"tab": tab, "entries": [{**valid, **changed}]})
    for field in ("observed_at", "sequence", "monotonic_ms", "visibility", "type"):
        entry = {k: v for k, v in valid.items() if k != field}
        with pytest.raises(ValueError):
            admit_batch({"tab": tab, "entries": [entry]})
    for batch in (
        {"tab": "not-hex", "entries": [valid]},
        {"tab": tab, "entries": []},
        {"tab": tab, "entries": [valid] * 101},
        {"tab": tab, "entries": [valid], "page": "/"},
    ):
        with pytest.raises(ValueError):
            admit_batch(batch)
    admit_batch({"tab": tab, "entries": [valid]})
    [admitted] = append_observations(tmp_path, client_records("good", "/", [valid]))
    with (tmp_path / OBSERVATIONS_FILE).open("ab") as stream:
        stream.write(b'{"source": "client", "text": "\xc3\n')
    append_observations(tmp_path, [admitted])
    assert read_observations(tmp_path, tab="good") == [admitted]


def test_cli_records_the_result_a_page_command_printed(page_dir, monkeypatch):
    monkeypatch.setattr("leaf.log.observation_log.launched", time.time)
    runner = CliRunner()
    state = runner.invoke(cli, ["page", "state", str(page_dir)])
    assert state.exit_code == 0, state.output

    (page_dir / "index.html").write_text("<p>ページ</p>")
    check = runner.invoke(cli, ["page", "check", str(page_dir)])
    assert json.loads(check.stdout)["status"] == check.exit_code == 1
    help_ = runner.invoke(cli, ["page", "check", str(page_dir), "--help"])
    assert help_.exit_code == 0

    records = read_observations(page_dir, types=("leaf_command",))
    assert [(r["command"], r["exitCode"], r["stdoutBytes"]) for r in records[-2:]] == [
        ("page state", 0, len(state.stdout_bytes)),
        ("page check", 1, len(check.stdout_bytes)),
    ]
    assert "refused" not in records[-1]
    assert set(records[-1]["findingCodes"]) == {
        finding["code"] for finding in json.loads(check.stdout)["findings"]
    }


def test_a_command_never_lists_the_machines_processes(page_dir, monkeypatch):
    """Listing them slows as the machine fills, so a command that did would slow
    every other `leaf` command with it."""

    def listed(*_args, **_kwargs):
        raise AssertionError("a command listed the machine's processes")

    monkeypatch.setattr(psutil, "pids", listed)
    monkeypatch.setattr(psutil, "process_iter", listed)
    result = CliRunner().invoke(cli, ["page", "state", str(page_dir)])
    assert result.exit_code == 0, result.output
    [record] = read_observations(page_dir, types=("leaf_command",))
    assert record["command"] == "page state"


def test_a_record_keeps_only_what_the_batch_schema_lists():
    """A field nobody listed stays out, at any depth, and a listed one holds only as
    much of its value as its declared shape."""
    entry = observation(
        1,
        "keydown",
        target=['input#plan[name="secret"]', "lf-options#secret", {"tag": "div"}],
        nodes=[3, "secret", True],
        control="button#secret",
        textBox="secret",
        key="s",
        code="KeyS",
        modifiers=["Shift", "secret"],
        pointer={"x": 4, "y": 2.5, "type": "secret", "secret": 1},
        error={"message": "secret"},
        files=[{"name": "secret.txt", "size": 9}],
        value="secret",
        secret=1,
    )
    [record] = kept([entry])
    assert record == {
        **observation(1, "keydown"),
        "target": ["input", "lf-options"],
        "nodes": [3],
        "control": "button",
        "modifiers": ["Shift"],
        "pointer": {"x": 4, "y": 2.5},
    }
    [enter] = kept([observation(2, "keydown", key="Enter", repeat=False)])
    assert (enter["key"], enter["repeat"]) == ("Enter", False)


def aged(path, days):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(path.name)
    written = time.time() - days * DAY
    os.utime(path, (written, written))
    return path


@pytest.mark.parametrize(
    "stated, account, deletes",
    [
        (None, None, True),
        ("full_trace = false", 'host = "box"', True),
        ("full_trace = true", None, False),
        (None, "full_trace = true", False),
        ("full_trace = false", "full_trace = true", False),
        ("full_trace = [", None, False),
        ('full_trace = "true"', None, False),
        (None, "full_trace = [", False),
    ],
)
def test_old_traces_go_only_where_no_settings_keep_them(
    page_dir, tmp_path, monkeypatch, stated, account, deletes
):
    """The settings a process reads are its environment's, which a test or a preview
    changes, so those in the account's own home are asked as well. The pages reached
    are every page the state home knows, served again or not."""
    home = tmp_path / "account"
    monkeypatch.setattr(
        observation_log.pwd, "getpwuid", lambda _: SimpleNamespace(pw_dir=str(home))
    )
    for path, text in (
        (settings_path(), stated),
        (home / ".config" / SETTINGS_FILE, account),
    ):
        if text is not None:
            path.parent.mkdir(parents=True)
            path.write_text(text)
    record_claim(page_dir)
    unserved = state_home() / "pages" / "unserved"
    old = [
        aged(page / name, 15)
        for page in (page_dir, unserved)
        for name in (
            OBSERVATIONS_FILE,
            f"{OBSERVATIONS_ARCHIVE_DIR}/20260101T000000Z-aaaaaaaa.jsonl.gz",
            f"{OBSERVATIONS_ARCHIVE_DIR}/20260101T000000Z-bbbbbbbb.jsonl",
            f"{OBSERVATIONS_ARCHIVE_DIR}/.leaf-cccccccc.tmp",
        )
    ]
    # Beside a trace too young to go, files of the user's own, in a directory that
    # became a page or whose `observations/` they keep data in.
    archives = page_dir / OBSERVATIONS_ARCHIVE_DIR
    others = [
        aged(archives / "20260102T000000Z-dddddddd.jsonl.gz", 13),
        aged(archives / "station-7.csv", 400),
        aged(archives / "notes.jsonl", 400),
        aged(page_dir / "notes.jsonl", 400),
        aged(state_home() / OBSERVATIONS_FILE, 400),
    ]
    # A page whose `observations/` is a link to another directory.
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    others.append(aged(elsewhere / "20260101T000000Z-aaaaaaaa.jsonl", 400))
    linked = state_home() / "pages" / "linked"
    linked.mkdir()
    (linked / OBSERVATIONS_ARCHIVE_DIR).symlink_to(elsewhere)

    expire_observations()

    assert [path for path in old if path.exists()] == ([] if deletes else old)
    assert all(path.exists() for path in others)


@pytest.mark.parametrize("linked", ["file", "directory"])
def test_old_traces_stay_where_the_settings_link_leads_nowhere(
    page_dir, tmp_path, monkeypatch, linked
):
    """Settings kept on a volume that isn't mounted can still ask for a full trace."""
    monkeypatch.setattr(
        observation_log.pwd, "getpwuid", lambda _: SimpleNamespace(pw_dir=str(tmp_path))
    )
    record_claim(page_dir)
    trace = aged(page_dir / OBSERVATIONS_FILE, 15)
    link = settings_path() if linked == "file" else settings_path().parent
    link.parent.mkdir(parents=True, exist_ok=True)
    link.symlink_to(tmp_path / "unmounted")

    expire_observations()
    assert trace.exists()

    link.unlink()
    expire_observations()
    assert not trace.exists()


def test_a_file_systems_clock_on_another_day_loses_no_row(tmp_path, monkeypatch):
    tomorrow = time.time() + DAY
    monkeypatch.setattr(observation_log, "time", SimpleNamespace(time=lambda: tomorrow))
    for sequence in (1, 2):
        append_observations(
            tmp_path, client_records("tab", "/", [observation(sequence)])
        )
    assert [row["sequence"] for row in read_observations(tmp_path)] == [1, 2]


def test_a_new_day_starts_a_new_trace_file(tmp_path):
    """A page used every day keeps no file that mixes old rows with new, and an archive
    is as old as its newest row, so an old row goes while the page is still in use."""
    append_observations(tmp_path, client_records("tab", "/", [observation(1)]))
    trace = tmp_path / OBSERVATIONS_FILE
    written = time.time() - 3 * DAY
    os.utime(trace, (written, written))

    append_observations(tmp_path, client_records("tab", "/", [observation(2)]))

    [archive] = (tmp_path / OBSERVATIONS_ARCHIVE_DIR).iterdir()
    assert archive.stat().st_mtime == pytest.approx(written, abs=1)
    assert [json.loads(line)["sequence"] for line in trace.open()] == [2]
    assert [row["sequence"] for row in read_observations(tmp_path)] == [1, 2]


def test_a_starting_server_deletes_old_traces(page_dir, tmp_path, spawn):
    neighbour = aged(state_home() / "pages" / "unserved" / OBSERVATIONS_FILE, 15)
    serve = """
import pwd, sys
from pathlib import Path
from types import SimpleNamespace

pwd.getpwuid = lambda uid: SimpleNamespace(pw_dir=sys.argv[2])
from leaf.pages.hosting import run_page

run_page(Path(sys.argv[1]), None, True, port=None, claim=None)
"""
    server = spawn(
        [sys.executable, "-c", serve, str(page_dir), str(tmp_path)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        wait_for(
            neighbour.exists,
            lambda standing: not standing,
            failure="the server left its neighbour's old trace",
        )
    finally:
        server.send_signal(signal.SIGINT)
        server.communicate()


def test_observations_rotate_to_gzip_archives_and_read_seamlessly(
    page_dir, monkeypatch
):
    monkeypatch.setattr("leaf.log.observation_log.MAX_OBSERVATIONS_BYTES", 200)
    reading = page_inputs.page_reading(page_dir)

    stamps = [
        "2026-10-09T06:00:00Z",
        "2026-10-09T07:00:00Z",
        "2026-10-09T08:00:00Z",
    ]
    for seq, stamp in enumerate(stamps, start=1):
        monkeypatch.setattr("leaf.log.observation_log.now_iso", lambda s=stamp: s)
        append_observations(
            page_dir,
            client_records("tab", "/", [observation(seq, "click", pad="x" * 160)]),
        )

    # One small CLI row stays in live observations.jsonl without rotating.
    monkeypatch.setattr(
        "leaf.log.observation_log.now_iso", lambda: "2026-10-09T08:05:00Z"
    )
    append_observations(page_dir, [{"source": "cli", "type": "leaf_command", "ok": 1}])

    archive_dir = page_dir / OBSERVATIONS_ARCHIVE_DIR
    archives = sorted(archive_dir.glob("*.jsonl.gz"))
    assert len(archives) == 3
    assert list(archive_dir.glob("*.jsonl")) == []
    # Every archive is valid gzipped JSONL, and rotation leaves page inputs untouched.
    assert (
        json.loads(gzip.decompress(archives[0].read_bytes()).decode())["sequence"] == 1
    )
    assert page_inputs.page_reading(page_dir) == reading
    assert not page_inputs.page_input(page_dir, archives[0])
    assert archive_dir not in page_inputs.page_roots(page_dir)

    # Nothing is discarded: both gaps=True and gaps=False see all 3 rotated clicks
    # plus the live CLI record, with zero false interaction_gap rows.
    for gaps in (True, False):
        rows = read_observations(page_dir, gaps=gaps)
        assert [(row["type"], row.get("sequence")) for row in rows] == [
            ("click", 1),
            ("click", 2),
            ("click", 3),
            ("leaf_command", None),
        ]


def test_uncompressed_archive_and_mid_read_rotation_never_duplicate(
    tmp_path, monkeypatch
):
    archive_dir = tmp_path / OBSERVATIONS_ARCHIVE_DIR
    archive_dir.mkdir(mode=0o700)
    pending_row = {
        "ts": "2026-10-09T06:00:00Z",
        "source": "cli",
        "type": "leaf_command",
        "command": "pending-only",
    }
    stem = "20261009T060000Z-deadbeef.jsonl"
    (archive_dir / stem).write_text(json.dumps(pending_row) + "\n")
    assert [r["command"] for r in read_observations(tmp_path, gaps=False)] == [
        "pending-only"
    ]

    # Once the matching .jsonl.gz exists beside an unlinked .jsonl, only .gz is read.
    (archive_dir / (stem + ".gz")).write_bytes(
        gzip.compress((json.dumps(pending_row) + "\n").encode())
    )
    assert [r["command"] for r in read_observations(tmp_path, gaps=False)] == [
        "pending-only"
    ]

    # A rotation completing between the reader's archive listing and its live-file
    # read triggers a retry instead of duplicating or dropping the rotated chunk.
    monkeypatch.setattr("leaf.log.observation_log.MAX_OBSERVATIONS_BYTES", 200)
    append_observations(
        tmp_path, [{"source": "cli", "type": "leaf_command", "command": "live-1"}]
    )
    from leaf.log import observation_log as il

    real_names = il._archive_names
    triggered = False

    def rotate_after_first_list(directory):
        nonlocal triggered
        names = real_names(directory)
        if not triggered:
            triggered = True
            append_observations(
                tmp_path,
                [
                    {
                        "source": "cli",
                        "type": "leaf_command",
                        "command": "live-2",
                        "pad": "x" * 180,
                    }
                ],
            )
        return names

    monkeypatch.setattr(il, "_archive_names", rotate_after_first_list)
    commands = [r["command"] for r in read_observations(tmp_path, gaps=False)]
    assert commands == ["pending-only", "live-1", "live-2"]
