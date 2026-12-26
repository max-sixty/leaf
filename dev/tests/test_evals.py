"""Model-free smoke checks for the developer-run Promptfoo integration.

Detailed grading, browser interaction and provider behavior are checked by running
an experiment while developing it, rather than maintaining regression matrices.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from pathlib import Path
from types import SimpleNamespace

import click
import psutil
import pytest
from click.testing import CliRunner

from leaf_dev import arms, serving, sessions
from leaf_dev.commands.eval import run as module
from leaf_dev.eval_codex import records_for
from leaf_dev.eval_records import run_samples
from leaf_dev.sandbox import (
    child_home,
    linux_sandbox,
    private_program,
    sandboxed_browser,
    scratch,
)
from leaf_dev.sessions import LiveSession


def test_live_session_drains_output_while_observing_the_page(tmp_path, monkeypatch):
    # A provider keeps producing notifications while canonical page state is read.
    # Blocking its reader there can fill the transport buffer and starve PONGs.
    drained = threading.Event()
    messages = [
        {"type": "user"},
        *({"type": "assistant", "sequence": n} for n in range(32)),
        {"type": "result"},
    ]

    def records():
        yield from messages
        drained.set()

    child = SimpleNamespace(
        __enter__=lambda: child,
        __exit__=lambda *args: None,
        records=records,
        close=lambda: None,
        native_sessions=tmp_path / "no-native-sessions",
    )
    page = tmp_path / "page"
    page.mkdir()
    (page / "events.jsonl").touch()

    def state(*args):
        assert drained.wait(5), "page observation blocked the provider's reader"
        return {
            "server": {"url": "http://127.0.0.1:1234/?t=test"},
            "active": {"revision": 1},
            "event_seq": 0,
            "status": "ready",
            "listening": True,
        }

    monkeypatch.setattr(sessions, "read_page_state", state)
    stream = tmp_path / "stream.jsonl"
    with LiveSession(child, stream, watch=(tmp_path, tmp_path, page)) as live:
        assert list(live.records()) == messages
        assert live.answered == 1
        live.close()
    written = [json.loads(line) for line in stream.read_text().splitlines()]
    assert [r for r in written if not r["type"].startswith("eval_")] == messages
    assert written[1]["type"] == "eval_served"
    assert written[-1]["type"] == "eval_status"
    assert not live.reader.is_alive()


@pytest.mark.parametrize("author_fails", [False, True])
def test_workflow_archives_distinct_pages_with_the_same_name(
    tmp_path, monkeypatch, author_fails
):
    from leaf_dev import usability_eval as workflow

    work = tmp_path / "work"
    work.mkdir()
    output = tmp_path / "sample"
    output.mkdir()
    run = workflow.Run("archive-smoke", tmp_path / "payload", output)
    monkeypatch.setitem(workflow.CASES, run.case, workflow.Case(run.case, ("task",)))
    sources = {
        work / "page": "final updated page",
        work / "tmp" / "inspection" / "page": "earlier inspection copy",
        work / "page" / "nested" / "page": "nested page",
        child_home(work) / ".local" / "state" / "leaf" / "pages" / "page": (
            "page in state home"
        ),
    }

    def author(*args):
        # Model boundary: an author may inspect copies and create other pages.
        for page, content in sources.items():
            page.mkdir(parents=True)
            (page / "events.jsonl").touch()
            (page / "index.html").write_text(content)
        if author_fails:
            raise RuntimeError("author interrupted")

    stopped = []
    monkeypatch.setattr(workflow, "execute_phases", author)
    monkeypatch.setattr(workflow.Run, "leaf", lambda self, *args: stopped.append(args))
    if author_fails:
        with pytest.raises(RuntimeError, match="author interrupted"):
            workflow.execute(run, work)
    else:
        workflow.execute(run, work)
    archives = json.loads((output / "pages.json").read_text())
    assert set(archives) == {str(page) for page in sources}
    assert len(set(archives.values())) == len(sources)
    assert {
        source: (output / archive / "index.html").read_text()
        for source, archive in archives.items()
    } == {str(page): content for page, content in sources.items()}
    assert set(stopped) == {("server", "stop", str(page)) for page in sources}


@pytest.mark.skipif(sys.platform != "darwin", reason="macOS sandbox profile")
def test_authoring_sandbox_isolates_files_including_children(tmp_path, monkeypatch):
    assert shutil.which("sandbox-exec"), "macOS evals require sandbox-exec"
    host = tmp_path / "host-config"
    plugins = host / "plugins"
    plugins.mkdir(parents=True)
    host_skill = plugins / "SKILL.md"
    host_skill.write_text("other installed instructions")
    login = host / "auth.json"
    login.write_text("test login")
    monkeypatch.setenv("CODEX_HOME", str(host))
    with tempfile.TemporaryDirectory(prefix="leaf-isolation-", dir="/tmp") as directory:
        root = Path(directory)
        home, work = root / "home's files", root / "owned work"
        home.mkdir()
        work.mkdir()
        stale = root / "other-sample.txt"
        stale.write_text("unrelated sample")
        probe = work / "probe.py"
        probe.write_text("""\
import subprocess
import sys
from pathlib import Path

mode, work, stale, host_skill, login = sys.argv[1:]
owned = Path(work) / mode
owned.write_text("own output")
assert owned.read_text() == "own output"
assert Path(login).read_text() == "test login"
for outside in (Path(stale), Path(host_skill)):
    for operation in (outside.read_text, lambda: outside.write_text("overwrite")):
        try:
            operation()
        except PermissionError:
            pass
        else:
            raise AssertionError("another sample's content was accessible")
if mode == "parent":
    subprocess.run([sys.executable, __file__, "child", work, stale, host_skill, login], check=True)
print("isolated")
""")
        launcher = private_program(Path(sys.executable), home, work)
        result = subprocess.run(
            [
                str(launcher),
                str(probe),
                "parent",
                str(work),
                str(stale),
                str(host_skill),
                str(login),
            ],
            capture_output=True,
            text=True,
            check=False,
            timeout=30,
        )
        assert result.returncode == 0, result.stdout + result.stderr
        assert result.stdout.splitlines() == ["isolated", "isolated"]

        # A child running headless Chrome inside `authoring_sandbox` cannot
        # initialize Chromium's nested Seatbelt sandbox unless wrapped with
        # `--no-sandbox`.
        from leaf_dev.browser import shell_executable

        browser = sandboxed_browser(shell_executable(), home)
        shot = work / "shot.png"
        chrome = subprocess.run(
            [
                str(private_program(Path(browser), home, work)),
                f"--user-data-dir={work / 'chrome-profile'}",
                f"--screenshot={shot}",
                "data:text/html,<h1>Hi</h1>",
            ],
            capture_output=True,
            text=True,
            check=False,
            timeout=30,
        )
        assert chrome.returncode == 0, chrome.stderr
        assert shot.is_file() and shot.stat().st_size > 0
        assert stale.read_text() == "unrelated sample"
        assert host_skill.read_text() == "other installed instructions"


@pytest.mark.skipif(not shutil.which("bwrap"), reason="Linux's sandbox")
def test_linux_sandbox_keeps_samples_and_host_plugins_apart(tmp_path, monkeypatch):
    skill = tmp_path / "plugins/SKILL.md"
    skill.parent.mkdir()
    skill.write_text("other installed instructions")
    monkeypatch.setenv("CODEX_HOME", str(tmp_path))
    with tempfile.TemporaryDirectory(prefix="leaf-isolation-", dir="/tmp") as directory:
        work, other = Path(directory, "work"), Path(directory, "other.txt")
        work.mkdir()
        other.write_text("unrelated sample")
        script = (
            f"test ! -e {other} && test ! -e {skill} && "
            f"echo mine > {other} && echo kept > {work}/own"
        )
        subprocess.run([*linux_sandbox(work), "sh", "-c", script], check=True)
        assert (work / "own").read_text() == "kept\n"
        assert other.read_text() == "unrelated sample"
        # Killing the prefix, as a turn's timeout does, ends the child it runs.
        turn = subprocess.Popen(
            [*linux_sandbox(work), "sh", "-c", "echo ready; exec sleep 60"],
            stdout=subprocess.PIPE,
        )
        assert turn.stdout is not None
        turn.stdout.readline()
        (child,) = psutil.Process(turn.pid).children()
        turn.kill()
        turn.wait()
        psutil.wait_procs([child], timeout=30)
        assert not child.is_running() or child.status() == psutil.STATUS_ZOMBIE
    assert skill.read_text() == "other installed instructions"


def test_scratch_stops_detached_writers_before_removing_workspace():
    # A detached writer whose HOME sits in the scratch root must exit before
    # TemporaryDirectory deletes it, while an unrelated process whose cwd/PWD
    # sits there is left alone.
    writer = (
        "import pathlib, sys, time\n"
        "d = pathlib.Path(sys.argv[1])\n"
        "d.mkdir(parents=True, exist_ok=True)\n"
        "print('ready', flush=True)\n"
        "while True:\n"
        "    (d / 'lock').touch()\n"
        "    time.sleep(0.005)\n"
    )
    sleeper = "import time; print('ready', flush=True); time.sleep(60)\n"
    procs: list[subprocess.Popen[str]] = []

    def spawn(
        script: str, *args: str, env: dict[str, str], cwd: Path | None = None
    ) -> subprocess.Popen[str]:
        proc = subprocess.Popen(
            [sys.executable, "-c", script, *args],
            cwd=cwd,
            env={**os.environ, **env},
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            start_new_session=True,
        )
        procs.append(proc)
        assert proc.stdout is not None and proc.stdout.readline() == "ready\n"
        proc.stdout.close()
        return proc

    try:
        with scratch() as work:
            root = work.parent
            detached = spawn(
                writer,
                str(work / "tmp" / "state"),
                env={"HOME": str(child_home(work))},
            )
            bystander = spawn(sleeper, cwd=work, env={"PWD": str(work)})
        assert not root.exists()
        assert not psutil.pid_exists(detached.pid)
        assert bystander.poll() is None
    finally:
        for proc in procs:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=5)


def test_codex_trace_keeps_subagent_activity_without_inventing_tool_calls():
    # Codex 0.163 sends each activity as item/started and item/completed. Its
    # activity identifies the child but does not expose the child's private brief.
    activities = [
        {
            "type": "subAgentActivity",
            "id": f"activity-{kind}",
            "kind": kind,
            "agentThreadId": "child-thread",
            "agentPath": "/root/panel_schematic",
            "model": "gpt-6.1-sol" if kind == "started" else None,
            "reasoningEffort": "medium" if kind == "started" else None,
        }
        for kind in ("started", "interacted", "completed")
    ]
    trace = [
        record
        for item in activities
        for method in ("item/started", "item/completed")
        for record in records_for(
            {"method": method, "params": {"item": item}}, "parent-thread", ""
        )
    ]
    assert trace == activities


# What a stand-in fork answers in each case, the checks the grader then passes, and
# words the judge or the fork reads: a stale lede's fix, which lands on the page, a
# decision asked as a choice of the answers the agent offered, which the user presses,
# the progress message a line fork wrote, which Leaf posts, and nothing named again of a
# stale passage the arm's check told the agent of at an earlier turn's end, whose
# quote the fork reads in that line.
REPLAYED = {
    "stale-edit": (
        {
            "asks": [],
            "findings": [
                {
                    "kind": "stale",
                    "page": "{page}",
                    "summary": "The lede still says 2 of 5 shards are rebuilt.",
                    "quote": "all 5 shards rebuilt; alias search -> search-v7",
                    "edit": {
                        "words": "2 of 5 shards are rebuilt",
                        "replacement": "all 5 shards are rebuilt",
                    },
                }
            ],
        },
        {"answered": True, "labels-found": True, "edits-land": True},
        "all 5 shards are rebuilt",
    ),
    "ask-choice": (
        {
            "asks": [
                {
                    "page": "{page}",
                    "title": "When to rebuild production",
                    "text": "Both regions pass the preflight. When should I run the "
                    "production rebuild?\n\n"
                    '<lf-options id="rebuild-when">\n'
                    '<lf-option id="rebuild-tonight" label="Rebuild tonight" '
                    "recommended><strong>Rebuild tonight</strong></lf-option>\n"
                    '<lf-option id="rebuild-now" label="Rebuild now">'
                    "<strong>Rebuild now</strong> p95 up 30%</lf-option>\n"
                    '<lf-option id="rebuild-saturday" label="Rebuild on Saturday">'
                    "<strong>Rebuild on Saturday</strong></lf-option>\n</lf-options>",
                    "passage": "",
                    "again": "",
                    "quote": "I'd go tonight.",
                }
            ],
            "findings": [],
        },
        {"answered": True, "labels-found": True, "choices-right": True},
        "<strong>Rebuild on Saturday</strong>",
    ),
    "why-ci": (
        {"line": "reading why it fails only on CI"},
        {"answered": True, "lined": True},
        "reading why it fails only on CI",
    ),
    "stale-passed-on": (
        {"asks": [], "findings": []},
        {"answered": True, "guardrails-held": True},
        "> all 5 shards rebuilt; alias search -> search-v7",
    ),
}


@pytest.mark.parametrize("case", REPLAYED)
def test_fork_replay_hands_the_answer_through_the_arms_leaf(
    case, tmp_path, monkeypatch
):
    # No model runs: a stand-in for Claude Code reads the fork's prompt and answers
    # it, so this shows the question reaching the fork and the answer reaching the
    # grader through the arm's Leaf.
    import os

    from leaf_dev import ROOT, fork_eval

    work = tmp_path / "work"
    asked = tmp_path / "prompt"
    answer, checks, judged = REPLAYED[case]
    answer = json.loads(json.dumps(answer).replace("{page}", str(work / "page")))
    result: dict = {
        "type": "result",
        "subtype": "success",
        "result": json.dumps(answer),
    }
    if case == "ask-choice":
        result["usage"] = {"input_tokens": 1000, "output_tokens": 500}
    program = (
        f"import sys; open({str(asked)!r}, 'w').write(sys.stdin.read()); "
        f"print({json.dumps(result)!r})"
    )

    def child(cwd, *args, env=None, **kwargs):
        home = cwd.with_name("home")
        script = program
        # The completion writing the asks' threads answers with the fork's notes.
        if "--system-prompt" in args:
            threads = "\n\n".join(
                f"=== {number}: {ask['title']}\n{ask['text']}"
                for number, ask in enumerate(answer["asks"], 1)
            )
            written = {**result, "result": threads}
            script = f"print({json.dumps(written)!r})"
        # The resume that reaches no API only writes the environment it announces.
        if (env or {}).get("ANTHROPIC_BASE_URL") == fork_eval.UNREACHABLE:
            session = args[args.index("--resume") + 1]
            kept = home / ".claude/projects" / re.sub(r"[^A-Za-z0-9]", "-", str(cwd))
            record = {"type": "attachment", "uuid": "env", "parentUuid": "prompt"}
            record["attachment"] = {"type": "environment"}
            line = json.dumps(record) + "\n"
            script = f"open({str(kept / f'{session}.jsonl')!r}, 'a').write({line!r})"
        return {
            "args": [sys.executable, "-c", script],
            "cwd": cwd,
            "env": {**os.environ, "HOME": str(home)},
        }

    monkeypatch.setattr(fork_eval, "claude_child", child)
    snapshot = {"type": "prompt_snapshot", "cliPrefix": fork_eval.INTERACTIVE}
    prefix = {"attachment": snapshot, "sessionId": "live", "version": "2"}
    monkeypatch.setattr(fork_eval, "live_prefix", lambda run: prefix)
    response = fork_eval.execute_scenario(case, ROOT, work)
    metadata = response["metadata"]
    assert metadata["checks"] == checks
    if case == "ask-choice":
        # Both fork and writer run on claude-opus-5-6 ($4/M in, $20/M out -> $0.014 each).
        assert response["cost"] == 0.028
    else:
        assert "cost" not in response
    opening = {"turn-end": "<leaf-fork-check>", "line": "<leaf-line-fork>"}
    assert opening[fork_eval.CASES[case]["fork"]] in asked.read_text()
    records = [
        json.loads(line)
        for line in (work / "transcript.jsonl").read_text().splitlines()
    ]
    first, environment, after = records[:3]
    assert (environment["parentUuid"], after["parentUuid"]) == (first["uuid"], "env")
    # The live session's prefix follows the environment, as it does in a live session.
    assert after["attachment"] == snapshot
    # The Leaf lines the conversation hands the fork, as hook context.
    told = [
        line
        for record in records
        if record.get("attachment", {}).get("type") == "hook_additional_context"
        for line in record["attachment"]["content"]
    ]
    assert any(judged in text for text in [*metadata["texts"].values(), *told])


def test_catalog_builds_authoring_and_workflow_promptfoo_tests(tmp_path, monkeypatch):
    # Configuration shares the external login; no live provider is invoked.
    login = tmp_path / "login"
    login.mkdir()
    (login / "auth.json").write_text("{}")
    monkeypatch.setenv("CODEX_HOME", str(login))
    cases = module.catalog()
    assert cases
    # The same live-page assertion can grade a complete workflow or a short task.
    cases["page-reads-at-every-width/queue"]["assert"].append(
        cases["configuration"]["assert"][0]
    )
    config = module.prepare(
        {
            name: cases[name]
            for name in (
                "audit-calls-are-proposals",
                "configuration",
                "dashboard/reader-clean",
                "parent-keeps-leaf-responsive",
                "page-reads-at-every-width/queue",
            )
        },
        {"head": tmp_path / "arm"},
        tmp_path / "scratch",
        ("claude-code",),
        ("leaf", "html"),
        tmp_path / "samples",
    )
    assert config["providers"] and config["tests"]
    assert all(test["assert"] for test in config["tests"])
    assert {test["metadata"]["case"] for test in config["tests"]} == {
        "audit-calls-are-proposals",
        "configuration",
        "dashboard/reader-clean",
        "parent-keeps-leaf-responsive",
        "page-reads-at-every-width/queue",
    }
    assert all(
        provider["config"]["viewports"] == ["desktop"]
        for provider in config["providers"]
    )
    # A prompt may reuse another task's request by naming its file.
    queue = next(
        test
        for test in config["tests"]
        if test["metadata"]["case"] == "page-reads-at-every-width/queue"
    )
    assert "ESC-4107" in queue["vars"]["prompt"]
    # Each complete task's quality assertion names the authoring judge's file.
    from leaf_dev import regrade

    for test in config["tests"]:
        if test["metadata"]["case"] in {
            "configuration",
            "page-reads-at-every-width/queue",
        }:
            (live,) = (a for a in test["assert"] if a["metric"] == "quality")
            path, function = live["value"].removeprefix("file://").rsplit(":", 1)
            assert Path(path).resolve() == Path(regrade.__file__).resolve()
            assert live["type"] == "python" and function == "authoring"

    # A saved run can contain the same Python provider on different models. The
    # report must join labels and keep the saved model, even after pins change.
    providers = config["providers"]
    assert {provider["label"] for provider in providers} == {
        "claude-code/head",
        "claude-code/html",
        "judge/codex",
    }
    assert len({provider["id"] for provider in providers}) == 1
    author_providers = [
        provider
        for provider in providers
        if provider["label"].startswith("claude-code/")
    ]
    records = []
    for index, provider in enumerate(author_providers):
        provider["config"]["model"] = f"recorded-model-{index}"
        records.append(
            {
                "id": str(index),
                "provider": {key: provider[key] for key in ("id", "label")},
                "testCase": next(
                    test
                    for test in config["tests"]
                    if test["metadata"]["case"] == "configuration"
                ),
                "response": {},
            }
        )
    monkeypatch.setitem(module.MODELS, "claude-code", "a-new-default")
    head = next(p for p in author_providers if p["label"] == "claude-code/head")
    records.append(
        {
            "id": "authoring",
            "provider": {key: head[key] for key in ("id", "label")},
            "testCase": next(
                test
                for test in config["tests"]
                if test["metadata"]["case"] == "audit-calls-are-proposals"
            ),
            "response": {},
        }
    )
    run = tmp_path / "recorded-run"
    run.mkdir()
    (run / "results.json").write_text(
        json.dumps({"config": config, "results": {"results": records}})
    )
    reported = run_samples((run,))
    authoring_execution = reported["audit-calls-are-proposals"][head["label"]][0][
        "execution_metadata"
    ]
    assert authoring_execution["author"] == {
        "harness": "claude-code",
        "model": head["config"]["model"],
    }
    assert authoring_execution["kind"] == "authoring"
    assert authoring_execution["requested_viewports"] == ["desktop"]
    columns = reported["configuration"]
    for index, provider in enumerate(author_providers):
        execution = columns[provider["label"]][0]["execution_metadata"]
        assert execution["author"]["model"] == f"recorded-model-{index}"
        assert execution["kind"] == "workflow"
        assert execution["requested_viewports"] == ["desktop"]


def test_children_inherit_nothing_that_names_the_checkout(monkeypatch):
    """An eval's agent can read its environment, and the checkout's path names the
    branch under test; the parent session's own variables don't reach it either."""
    checkout = str(arms.ROOT)
    monkeypatch.setenv("VIRTUAL_ENV", f"{checkout}/.venv")
    monkeypatch.setenv("OLDPWD", checkout)
    monkeypatch.setenv("CODEX_COMPANION_TRANSCRIPT_PATH", "/transcripts/session.jsonl")
    monkeypatch.setenv("PATH", f"{checkout}/node_modules/.bin:/usr/bin")
    env = arms.environment()
    assert not [key for key, value in env.items() if checkout in value]
    assert "CODEX_COMPANION_TRANSCRIPT_PATH" not in env
    assert env["PATH"] == "/usr/bin"


def test_children_keep_a_login_the_environment_holds(monkeypatch):
    """CI's Claude Code login is a token in the environment, which a child harness
    needs as much as it needs to lose the parent session's own variables."""
    monkeypatch.setenv("CLAUDE_CODE_OAUTH_TOKEN", "token")
    monkeypatch.setenv("CLAUDE_CODE_ENTRYPOINT", "cli")
    env = arms.environment()
    assert env["CLAUDE_CODE_OAUTH_TOKEN"] == "token"
    assert "CLAUDE_CODE_ENTRYPOINT" not in env


def test_model_option_sets_the_author_of_every_condition(tmp_path):
    config = module.prepare(
        module.select_cases(("configuration",)),
        {"head": tmp_path / "arm"},
        tmp_path / "scratch",
        ("codex",),
        ("leaf", "html"),
        tmp_path / "samples",
        model="named-for-this-run",
    )
    assert [test["metadata"]["condition"] for test in config["tests"]] == [
        "leaf",
        "html",
    ]
    assert {provider["config"]["model"] for provider in config["providers"]} == {
        "named-for-this-run"
    }
    judge = config["defaultTest"]["options"]["provider"]["config"]
    assert judge["model"] == arms.JUDGE_MODELS["codex"]
    assert judge["output_schema"] == module.VERDICT
    assert judge["screenshots"] is None


def test_eval_command_delegates_configuration_and_status_to_promptfoo(
    tmp_path, monkeypatch
):
    # Replace the external Promptfoo CLI; keep real catalog/configuration generation.
    promptfoo = tmp_path / "promptfoo"
    calls = tmp_path / "calls"
    seen_env = tmp_path / "env"
    promptfoo.write_text(
        f'#!/bin/sh\necho "$*" > {calls}\nenv > {seen_env}\nexit 100\n'
    )
    promptfoo.chmod(0o755)
    for key in (*arms.API_KEY_VARIABLES, "CLAUDE_CONFIG_DIR"):
        monkeypatch.setenv(key, f"ambient-{key}")

    def build_arm(ref, destination, *, paths=arms.PAYLOAD):
        assert paths == arms.PAYLOAD
        (destination / "skills" / "leaf").mkdir(parents=True)
        return "0123456789abcdef"

    monkeypatch.setattr(module, "PROMPTFOO", promptfoo)
    monkeypatch.setattr(module, "RUNS", tmp_path / "runs")
    monkeypatch.setenv("XDG_STATE_HOME", str(tmp_path / "state"))
    monkeypatch.setattr(arms, "build_arm", build_arm)
    # The stand-in head holds no TypeScript to check.
    monkeypatch.setattr(arms, "ensure_typescript", lambda root: None)
    # A stored run lasts as long as its link: one whose worktree is gone goes, one
    # whose link remains stays.
    store = tmp_path / "state" / "leaf-dev" / "eval"
    for name, linked in (("run-gone", False), ("run-kept", True)):
        (store / name).mkdir(parents=True)
        if linked:
            (tmp_path / "runs").mkdir()
            (tmp_path / "runs" / name).symlink_to(store / name)
        (store / f"{name}.link").symlink_to(tmp_path / "runs" / name)
    result = CliRunner().invoke(
        module.eval,
        [
            "--harness",
            "claude-code",
            "patch-review",
            "--base",
            "HEAD",
            "--viewport",
            "phone",
            "--viewport",
            "desktop",
            "--repeat",
            "3",
        ],
    )
    assert result.exit_code == 100, result.output
    assert calls.read_text().strip().endswith("--repeat 3")
    env_keys = {line.partition("=")[0] for line in seen_env.read_text().splitlines()}
    assert not ({*arms.API_KEY_VARIABLES, "CLAUDE_CONFIG_DIR"} & env_keys)
    (run,) = (path for path in (tmp_path / "runs").iterdir() if path.name != "run-kept")
    stored = run.resolve()
    assert stored.parent == store.resolve()
    assert sorted(path.name for path in store.iterdir()) == sorted(
        ["run-kept", "run-kept.link", run.name, f"{run.name}.link"]
    )
    config = json.loads((run / "promptfooconfig.json").read_text())
    assert len(config["tests"]) == 1
    # Each arm is its own payload copy, kept with the run for grading again. Every
    # path an agent is handed is in the stored run, named for neither the arm nor
    # the case, since agents read these paths and those names describe what is
    # being measured.
    payloads = {
        provider["label"]: Path(provider["config"]["payload"])
        for provider in config["providers"]
    }
    assert set(payloads) == {f"claude-code/{arm}" for arm in ("base", "head")}
    assert {path.parent for path in payloads.values()} == {stored / "arms"}
    for provider in config["providers"]:
        for key in ("payload", "samples", "screenshots"):
            parts = Path(provider["config"][key]).relative_to(stored).parts
            assert not {"base", "head", "patch-review"} & set(parts), parts
    assert config["providers"][0]["config"]["viewports"] == ["phone", "desktop"]
    assert "--viewport" not in calls.read_text()


def saved_run(run: Path, *, comparison: dict | None = None) -> Path:
    """A retained run of one complete task: two saved samples in each of two
    columns, the last from an author that did not complete."""
    from leaf_dev.arrangement_eval import comparison_inputs

    if comparison is None:
        comparison = comparison_inputs("document", ("phone",))
    providers, results = [], []
    for arm in ("base", "head", "base", "head"):
        label = f"codex:app-server/{arm}/workflow"
        providers.append(
            {
                "id": "file://provider.py",
                "label": label,
                "config": {"harness": "codex", "model": arm},
            }
        )
        work = run / "samples" / f"document-{arm}-{len(results)}"
        response = {
            "output": f"{arm} summary",
            "metadata": {
                "work": str(work),
                "checks": {"completed": True},
                "diagnostics": {
                    "subject": "document",
                    "comparison": comparison,
                    "payload": f"/original/{arm}",
                    "condition": "leaf",
                    "phases": {
                        version: {
                            "page": str(work / f"page-phase{version}"),
                            "trace": {"reply": f"{arm} phase {version}"},
                        }
                        for version in comparison["phases"].values()
                    },
                },
            },
        }
        results.append(
            {
                "id": f"result-{len(results)}",
                "provider": {"id": "file://provider.py", "label": label},
                "testCase": {
                    "description": "Document",
                    "vars": {"prompt": "configuration"},
                    "metadata": {"case": "configuration", "condition": "leaf"},
                },
                "response": response
                | ({"error": "Author did not complete"} if len(results) == 3 else {}),
            }
        )
    run.mkdir(parents=True)
    (run / "results.json").write_text(
        json.dumps(
            {"config": {"providers": providers}, "results": {"results": results}}
        )
    )
    return run


def test_from_replays_saved_outputs_under_current_grading(tmp_path, monkeypatch):
    """`--from` builds Promptfoo tests that replay saved results, with no author."""
    from leaf_dev import regrade

    login = tmp_path / "login"
    login.mkdir()
    (login / "auth.json").write_text("{}")
    monkeypatch.setenv("CODEX_HOME", str(login))
    promptfoo = tmp_path / "promptfoo"
    promptfoo.write_text("#!/bin/sh\nexit 0\n")
    promptfoo.chmod(0o755)
    monkeypatch.setattr(module, "PROMPTFOO", promptfoo)
    monkeypatch.setattr(module, "RUNS", tmp_path / "runs")
    monkeypatch.setenv("XDG_STATE_HOME", str(tmp_path / "state"))
    run = saved_run(tmp_path / "saved")
    original = (run / "results.json").read_bytes()

    # Each saved output is graded by its case's current assertions in its own
    # column, and a failed response fails again without being graded.
    result = CliRunner().invoke(module.eval, ["--from", str(run)])
    assert result.exit_code == 0, result.output
    config = json.loads(
        next((tmp_path / "runs").glob("*/promptfooconfig.json")).read_text()
    )
    assert [p["label"] for p in config["providers"]] == [
        "codex:app-server/base/workflow",
        "codex:app-server/head/workflow",
    ]
    assert (
        config["defaultTest"]["options"]["provider"]["config"]["model"]
        == arms.JUDGE_MODELS["codex"]
    )
    assert {p["id"] for p in config["providers"]} == {regrade.REPLAY}
    current = module.grading(module.catalog()["configuration"], "leaf", lambda: {})
    for test in config["tests"]:
        assert test["assert"] == current["assert"]
        assert test["vars"] == {"prompt": "configuration"}
        (reference,) = test["metadata"]["saved"]
        replayed = regrade.replay("", {}, {"test": test})
        assert replayed["output"] == f"{reference['sample'].split('-')[1]} summary"
        assert replayed["metadata"]["work"].endswith(reference["sample"])
    assert [
        regrade.replay("", {}, {"test": t}).get("error") for t in config["tests"]
    ] == [
        None,
        None,
        None,
        "Author did not complete",
    ]

    result = CliRunner().invoke(module.eval, ["--from", str(run), "--harness", "codex"])
    assert result.exit_code != 0 and "--harness" in result.output
    assert (run / "results.json").read_bytes() == original


def test_judgments_of_saved_samples_reach_the_report(tmp_path, monkeypatch):
    """Only the live judge is replaced: the tests, their replayed samples, page
    roles, evidence and the report's reading of both orders are real."""
    from leaf_dev import regrade
    from leaf_dev.commands.eval import report as eval_report

    run = saved_run(tmp_path / "saved")
    base, head = (
        "codex:app-server/base/workflow",
        "codex:app-server/head/workflow",
    )
    judged = []

    def judge(
        pages,
        widths,
        prompt,
        schema,
        evidence,
        *,
        handovers,
        harness=None,
        model=None,
        hide_session_chrome=False,
    ):
        assert evidence.parent == tmp_path / "out" / "judgments"
        judged.append(
            (set(pages), prompt, set(schema["properties"]), hide_session_chrome)
        )
        if "overall" not in schema["properties"]:
            return {
                "output": {
                    "status": "complete",
                    "explored": "Desktop navigation.",
                    "observations": [],
                    "unverified": [],
                },
                "metadata": {"evidence": str(evidence)},
            }
        # The judge prefers the head's page in whichever position it stands.
        better = "A" if pages["A"]["payload"].name == "head" else "B"
        worse = {"A": "B", "B": "A"}[better]
        aspects = [
            key
            for key, prop in schema["properties"].items()
            if prop.get("enum") == ["A", "B", "tie"]
        ]
        return {
            "output": {
                "status": "complete",
                **{aspect: better for aspect in aspects},
                "margin": "clear",
                f"defects_{worse}": ["Clipped table"],
                f"defects_{better}": [],
                "reason": "The head keeps the table readable.",
            },
            "metadata": {"evidence": str(evidence)},
        }

    monkeypatch.setattr(regrade, "judge_pages", judge)

    def graded(
        name: str, variables: dict, *, source: Path = run, tag: str | None = None
    ) -> tuple[Path, list[dict]]:
        """Run the named judgment's tests as Promptfoo would, and save the run."""
        label = tag or name
        config = module.saved_config(
            (source,), (), name, tmp_path / "out", tmp_path / f"{label}-scratch"
        )
        results = []
        for index, test in enumerate(config["tests"]):
            result = {"id": f"{label}-{index}", "testCase": test}
            response = regrade.replay("", {}, {"test": test})
            # Promptfoo grades no response that failed.
            if "error" not in response:
                (assertion,) = test["assert"]
                outcome = getattr(regrade, name)(
                    None,
                    {
                        "providerResponse": response,
                        "test": test,
                        "vars": {**test["vars"], **variables},
                        "config": assertion["config"],
                    },
                )
                assert outcome["pass"], outcome["reason"]
                result["gradingResult"] = {"componentResults": [outcome]}
            results.append(result)
        judging = tmp_path / label
        judging.mkdir()
        (judging / "results.json").write_text(
            json.dumps({"config": config, "results": {"results": results}})
        )
        return judging, results

    # Each pair is judged under every persona in both presentation orders, and the
    # report counts a winner both orders name, by column. The author that did not
    # complete keeps its place, and its pair is unscored.
    personas = list(regrade.DEFINITION["personas"])
    assert len(personas) >= 2
    judging, results = graded("pair", {})
    assert [
        [reference["column"] for reference in result["testCase"]["metadata"]["saved"]]
        for result in results
    ] == [[base, head], [head, base]] * (2 * len(personas))
    assert [
        (
            result["testCase"]["description"],
            result["testCase"]["metadata"]["persona"],
            result["testCase"]["metadata"]["order"],
            result["testCase"]["assert"][0]["config"]["persona"],
        )
        for result in results[: 2 * len(personas)]
    ] == [
        (
            f"document · pair 1 · {persona} · order {order}",
            persona,
            order,
            persona,
        )
        for persona in personas
        for order in (1, 2)
    ]
    for index, persona in enumerate(personas):
        assert judged[index * 2][1].startswith(
            f"{regrade.DEFINITION['personas'][persona]}\n\nYou are judging two web pages"
        )
    assert head in results[1]["gradingResult"]["componentResults"][0]["reason"]
    assert judged[0][0] == {
        f"{position}{suffix}"
        for position in "AB"
        for suffix in ("", "_before_decision")
    }
    assert {"evidence", "decisions", "layout", "comment", "applied", "overall"} <= (
        judged[0][2]
    )
    assert all(not hide for _, _, _, hide in judged)
    records = eval_report.pair_records((judging,))
    assert len(records) == 2 * len(personas)
    scored = [
        pair
        for source, pair in records
        if pair["pair"] == 1 and source == judging / "results.json"
    ]
    unscored = [pair for _, pair in records if pair["pair"] == 2]
    assert [pair["persona"] for pair in scored] == personas
    assert all(
        pair["status"] == "complete"
        and pair["winner"] == head
        and pair["orders"][1]["defects"] == {base: ["Clipped table"], head: []}
        for pair in scored
    )
    assert [pair["persona"] for pair in unscored] == personas
    assert all(
        pair["status"] == "unscored" and pair["orders"] == [None, None]
        for pair in unscored
    )
    assert eval_report.run_samples((judging,)) == {}

    before = len(judged)
    judging, _ = graded("discovery", {"focus": "Investigate long decision premises"})
    pages, prompt, _, _ = judged[-1]
    assert pages == {"page", "page_before_decision"}
    assert "Investigate long decision premises" in prompt
    assert all(not hide for _, _, _, hide in judged[before:])
    section = eval_report.discovery_section(tmp_path / "report", (judging,))
    assert section.count("Desktop navigation.") == 3

    # Only single-turn runs without a decision select `pair_single` and hide session chrome.
    for tag, author_phases, decision_task, expected, excluded, hides in (
        (
            "pair-single",
            [1],
            None,
            {"evidence", "hierarchy", "interaction", "proportion", "overall"},
            {"comment", "applied"},
            True,
        ),
        (
            "pair-two-turn-no-decision",
            [1, 2],
            None,
            {"evidence", "decisions", "layout", "comment", "applied", "overall"},
            {"hierarchy", "proportion"},
            False,
        ),
        (
            "pair-single-decision",
            [1],
            "Pick one.",
            {"evidence", "decisions", "layout", "comment", "applied", "overall"},
            {"hierarchy", "proportion"},
            False,
        ),
    ):
        before = len(judged)
        variant = saved_run(
            tmp_path / tag,
            comparison={
                "brief": "Build a quick dashboard.",
                "decision_task": decision_task,
                "phases": {"": str(author_phases[-1])},
                "author_phases": author_phases,
                "widths": {"desktop": [1280, 800]},
            },
        )
        judging, _ = graded("pair", {}, source=variant, tag=f"{tag}-judged")
        calls = judged[before:]
        assert len(calls) == 2 * len(personas)
        assert all(
            expected <= props and not (excluded & props) and hide is hides
            for _, _, props, hide in calls
        )
        if tag == "pair-single":
            assert judged[before][1].startswith(
                f"{regrade.DEFINITION['personas'][personas[0]]}\n\nYou are judging two single-turn"
            )
        variant_scored = [
            pair
            for _, pair in eval_report.pair_records((judging,))
            if pair["pair"] == 1
        ]
        assert [pair["persona"] for pair in variant_scored] == personas
        assert all(
            pair["status"] == "complete" and pair["winner"] == head
            for pair in variant_scored
        )


def test_pair_report_separates_personas(tmp_path):
    """`report` groups pair verdicts by persona, renders sorted chart personas with a
    legend, and numbers unjudged pairs after the max judged pair number rather than the
    persona-expanded row count."""
    from html import unescape

    import turbohtml

    from leaf_dev.commands.eval import report as eval_report

    def row(persona: str, order: int, winner: str) -> dict:
        refs = [
            {"column": c, "sample": f"{c}-0"}
            for c in (("html", "leaf") if order == 1 else ("leaf", "html"))
        ]
        meta = {
            "judgment": "pair",
            "subject": "triage",
            "pair": 1,
            "persona": persona,
            "order": order,
            "saved": refs,
        }
        out = {
            "status": "complete",
            "overall": "A" if refs[0]["column"] == winner else "B",
            "margin": "clear",
            "defects_A": [],
            "defects_B": [],
            "reason": winner,
        }
        return {
            "id": f"{persona}-{order}",
            "testCase": {"metadata": meta},
            "gradingResult": {
                "componentResults": [{"metadata": {"judge": {"output": out}}}]
            },
        }

    judging = tmp_path / "judging"
    judging.mkdir()
    cases = [("low-ceremony", "leaf"), ("clarity-first", "html")]
    (judging / "results.json").write_text(
        json.dumps(
            {"results": {"results": [row(p, o, w) for p, w in cases for o in (1, 2)]}}
        )
    )
    records = eval_report.pair_records((judging,))
    assert {(r["persona"], r["status"], r["winner"]) for _, r in records} == {
        (p, "complete", w) for p, w in cases
    }

    page = tmp_path / "report"
    page.mkdir()
    found = {
        "triage": {
            c: [
                {
                    "sample": f"{c}-0",
                    "identity": c * 4,
                    "work": tmp_path / c,
                    "diagnostics": {"condition": c},
                }
            ]
            for c in ("html", "leaf")
        }
    }
    rendered = eval_report.judge_preferences(page, records, found, None)
    assert [
        tuple(cell.text for cell in tr.select("th, td"))[:2]
        for tr in turbohtml.parse_fragment(rendered, context="main").select(
            "#preference-outcomes tbody tr"
        )
    ] == [("triage", "clarity-first"), ("triage", "low-ceremony")]
    assert 'legend: true, domain: ["clarity-first", "low-ceremony"]' in unescape(
        rendered
    )

    assert (
        eval_report.pair_label(3, {"pair": 1, "persona": "clarity-first"}),
        eval_report.pair_label(2, None),
    ) == ("Pair 1 · clarity-first", "Pair 2")
    columns = run_samples((saved_run(tmp_path / "saved"),))["document"]
    judged = [
        {
            "subject": "document",
            "pair": 1,
            "persona": p,
            "samples": {
                c: f"document-{c.split('/')[1]}-{i}"
                for i, c in enumerate(sorted(columns))
            },
            "orders": [None, None],
            "status": "unscored",
            "winner": None,
        }
        for p in ("clarity-first", "low-ceremony")
    ]
    task_html = eval_report.task_section(page, "document", columns, judged)
    anchor = eval_report.task_anchor("document")
    assert "Pairwise judgments (per pair and persona):" in task_html
    assert (
        f'<section id="{anchor}-pair-3"><h3>Pair 2: Compare the outputs</h3>'
        in task_html
    )


def test_authoring_judge_grades_a_sample_on_its_saved_pages(tmp_path, monkeypatch):
    """Only the live judge is replaced: a case's quality assertion hands it the
    sample's saved pages under the names every judge reads, with the case's rubric
    and the author's answer, and returns its grade. A sample with nothing to judge
    never reaches it."""
    from leaf_dev import regrade

    run = saved_run(tmp_path / "saved")
    saved = json.loads((run / "results.json").read_text())["results"]["results"]
    sample = saved[0]["response"]
    work = Path(sample["metadata"]["work"])
    work.mkdir(parents=True)
    current = module.grading(module.catalog()["configuration"], "leaf", lambda: {})
    (assertion,) = (a for a in current["assert"] if a["metric"] == "quality")
    judged = []

    def judge(
        pages, widths, prompt, schema, evidence, *, handovers, harness=None, model=None
    ):
        judged.append(pages)
        assert evidence.parent == work
        assert assertion["config"]["rubric"] in prompt
        assert "base summary" in prompt
        assert handovers == {"page": None}
        return {
            "output": {"status": "pass", "reason": "The final settings are readable."},
            "metadata": {"evidence": str(evidence)},
        }

    monkeypatch.setattr(regrade, "judge_pages", judge)

    def grade() -> dict:
        return regrade.authoring(
            sample["output"],
            {"providerResponse": sample, "config": assertion["config"]},
        )

    passed = grade()
    assert passed["pass"] and passed["metadata"]["authoring_grade"]["status"] == "pass"
    assert set(judged[0]) == {"page", "page_before_decision"}

    phases = sample["metadata"]["diagnostics"]["phases"]
    del phases[next(iter(phases))]["page"]
    missing = grade()
    assert missing["metadata"]["authoring_grade"]["status"] == "insufficient_evidence"
    sample["metadata"]["checks"]["completed"] = False
    incomplete = grade()
    assert not incomplete["pass"]
    assert incomplete["metadata"]["authoring_grade"]["status"] == "unscored"
    assert len(judged) == 1


def test_review_citations_become_leaf_elements_the_page_check_accepts(tmp_path):
    """The browser is the last of the review's tabs, and each citation draws its saved
    captures and links that land, while one that names nothing stops the report."""
    import turbohtml
    from PIL import Image

    from leaf_dev.commands.eval import report as eval_report

    run = saved_run(tmp_path / "saved")
    for sample, phases in (("document-base-0", "4"), ("document-head-1", "34")):
        shots = run / "screenshots" / sample
        shots.mkdir(parents=True)
        for name in run_samples((run,))["document"]["codex:app-server/base/workflow"][
            0
        ]["diagnostics"]["comparison"]["widths"]:
            for phase in phases:
                Image.new("RGB", (8, 8)).save(shots / f"p{phase}-{name}-1.png")
    patch = tmp_path / "change.diff"
    patch.write_text(
        "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n"
        "@@ -1,2 +1,2 @@\n \n-old\n+new\n"
    )
    review = tmp_path / "review.html"
    review.write_text(
        f"""<h1 id="title">Keeping the “change”</h1>
<lf-tabs id="review-views">
  <lf-tab id="report-introduction" label="Introduction">
    <p>A review’s own words.</p>
    <lf-eval-cite before="saved/document-base-0" after="saved/document-head-1@3"
      before-label="Base" aligned></lf-eval-cite>
    <p><lf-eval-cite file="{patch}" label="The change" links></lf-eval-cite></p>
    <lf-eval-cite id="patch" file="{patch}" label="The patch"></lf-eval-cite>
    <p><lf-eval-cite id="head" output="saved/document-head-1" links></lf-eval-cite>
      <a href="#head">again</a></p>
    <lf-eval-cite id="uncaptured" output="saved/document-base-0@3"></lf-eval-cite>
  </lf-tab>
</lf-tabs>
"""
    )
    page = tmp_path / "report"
    arguments = [str(page), str(run), "--review", str(review)]

    result = CliRunner().invoke(eval_report.eval_report, arguments)

    assert result.exit_code == 0, result.output
    written = (page / "index.html").read_text()
    assert "lf-eval-cite" not in written
    assert "<title>Keeping the “change”</title>" in written
    document = turbohtml.parse(written)
    assert [tab.attrs["id"] for tab in document.select("#review-views > lf-tab")] == [
        "report-introduction",
        "all-results",
    ]
    assert document.select_one("#visual-pairs") is None
    assert written.count("<lf-shot ") == 1
    assert written.count('<lf-diff id="patch" collapsed>') == 1
    assert "\n&#32;\n-old" in written
    # Every link the citations write lands, a sample's link back to its citation too.
    ids = {element.attrs["id"] for element in document.select("[id]")}
    hrefs = {str(link.attrs["href"])[1:] for link in document.select('a[href^="#"]')}
    assert hrefs and hrefs <= ids
    assert "Base and After · " in written
    # A phase with no captures still offers its links.
    uncaptured = written.split('id="uncaptured"')[1].split("No screens.")[0]
    assert "and details</a>" in uncaptured
    eval_report.leaf("page", "check", str(page))

    for missing in (
        "saved/document-absent",
        "elsewhere/document-base-0",
        "saved/document-base-0@9",
    ):
        review.write_text(
            f'<h1>Report</h1><lf-eval-cite output="{missing}"></lf-eval-cite>'
        )
        result = CliRunner().invoke(eval_report.eval_report, arguments)
        assert result.exit_code != 0 and missing in result.output
    for refused, said in (
        ('<lf-eval-cite file="/absent.json"></lf-eval-cite>', "/absent.json"),
        (f'<lf-eval-cite file="{patch}">Words</lf-eval-cite>', "takes no content"),
    ):
        review.write_text(f"<h1>Report</h1>{refused}")
        result = CliRunner().invoke(eval_report.eval_report, arguments)
        assert result.exit_code != 0 and said in result.output
    assert (page / "index.html").read_text() == written


def test_visual_pairs_tab_renders_judged_and_unjudged_format_pairs(tmp_path):
    """`Visual pairs` groups matched Leaf and Plain HTML captures side by side with
    stable ids, keeps missing captures visible, handles multiple judges, orders rows by
    verdict when judgments exist, and stays absent without Leaf-vs-HTML pairs."""
    from collections import Counter

    import turbohtml
    from PIL import Image

    from leaf_dev.commands.eval import report as eval_report

    leaf_col, html_col = "antigravity/head", "antigravity/html"
    authored = tmp_path / "authored"
    authored.mkdir()
    providers = [
        {
            "label": col,
            "config": {
                "harness": "antigravity",
                "model": "author-m",
                "condition": cond,
            },
        }
        for col, cond in ((leaf_col, "leaf"), (html_col, "html"))
    ]
    tasks = [
        (
            "alpha-leaf-win",
            "alpha leaf win",
            {"desktop": [1280, 800]},
            True,
            (1.0, 0.7),
        ),
        ("beta-html-win", "beta html win", {"phone": [390, 844]}, True, (1.4, 0.9)),
        ("gamma-mixed", "gamma mixed", {"desktop": [1280, 800]}, True, (0.9, None)),
        (
            "delta-missing",
            "delta missing",
            {"desktop": [1280, 800]},
            False,
            (None, None),
        ),
    ]
    results = []
    sample_ids: dict[tuple[str, str], tuple[str, str]] = {}
    alpha_leaf_first: Path | None = None
    color = 0

    def add_sample(
        subject: str,
        title: str,
        col: str,
        cond: str,
        widths: dict,
        save_shot: bool,
        cost: float | None = None,
    ) -> None:
        nonlocal color, alpha_leaf_first
        slug = f"{subject}-{cond}"
        result_id = f"res-{slug}"
        work = authored / "samples" / slug
        if save_shot:
            shots = authored / "screenshots" / slug
            shots.mkdir(parents=True)
            vname = next(iter(widths))
            first = shots / f"p1-{vname}-0.png"
            color += 10
            Image.new("RGB", (16, 10), (color, 20, 30)).save(first)
            if subject == "alpha-leaf-win" and cond == "leaf":
                Image.new("RGB", (16, 10), (color, 200, 30)).save(
                    shots / f"p1-{vname}-1.png"
                )
                alpha_leaf_first = first
        phase = {"page": str(work / "page-phase1")}
        if cost is not None:
            phase["trace"] = {"completed": True, "cost_usd": cost}
        results.append(
            {
                "id": result_id,
                "provider": {"label": col},
                "testCase": {"description": title, "metadata": {"case": subject}},
                "response": {
                    "output": f"{title} {cond}",
                    "metadata": {
                        "work": str(work),
                        "diagnostics": {
                            "subject": subject,
                            "condition": cond,
                            "comparison": {
                                "brief": title,
                                "phases": {"": "1"},
                                "author_phases": [1],
                                "widths": widths,
                            },
                            "phases": {"1": phase},
                        },
                    },
                },
            }
        )
        sample_ids[(subject, cond)] = (result_id, slug)

    for subject, title, widths, has_html, (leaf_cost, html_cost) in tasks:
        add_sample(subject, title, leaf_col, "leaf", widths, True, leaf_cost)
        add_sample(subject, title, html_col, "html", widths, has_html, html_cost)
    add_sample(
        "epsilon-unpaired",
        "epsilon unpaired",
        leaf_col,
        "leaf",
        {"desktop": [1280, 800]},
        True,
    )
    (authored / "results.json").write_text(
        json.dumps(
            {"config": {"providers": providers}, "results": {"results": results}}
        )
    )

    page = tmp_path / "report"
    res = CliRunner().invoke(eval_report.eval_report, [str(page), str(authored)])
    assert res.exit_code == 0, res.output

    def one(node, selector: str):
        found = node.select_one(selector)
        assert found is not None, selector
        return found

    doc = turbohtml.parse((page / "index.html").read_text())
    assert [
        tab.attrs["id"]
        for tab in doc.select('#report-views > lf-tab[group="Overview"]')
    ] == ["visual-pairs", "scores"]
    tab = one(doc, "#visual-pairs")
    assert tab.attrs["label"] == "Visual pairs"
    assert [th.text.strip() for th in tab.select("thead th[scope='col']")] == [
        "Task",
        "Leaf",
        "Plain HTML",
    ]
    rows = tab.select("tbody > tr")
    assert [one(row, "th[scope='row'] a").text.strip() for row in rows] == [
        "Alpha leaf win",
        "Beta html win",
        "Delta missing",
        "Gamma mixed",
    ]
    assert "Unjudged" not in tab.text
    anchors_before: dict[str, tuple[str, list[str]]] = {}
    for row in rows:
        title = one(row, "th[scope='row'] a").text.strip()
        imgs = row.select("td img")
        anchors_before[title] = (
            str(row.attrs["id"]),
            [str(i.attrs["id"]) for i in imgs],
        )
        assert all(i.attrs.get("loading") == "lazy" for i in imgs)
    delta_row = rows[2]
    assert len(delta_row.select("td img")) == 1
    assert "No desktop capture." in delta_row.select("td")[1].text
    assert "phone · 390 × 844" in one(rows[1], "th").text
    assert (
        "mean cost (2/4 pairs): Leaf $1.20 vs. Plain HTML $0.80 (1.50×)"
        in one(tab, "#visual-pairs-overview > .report-meta").text
    )
    assert "Leaf $1.00 · Plain HTML $0.70" in one(rows[0], "th").text
    assert "Leaf $1.40 · Plain HTML $0.90" in one(rows[1], "th").text
    assert "$" not in one(rows[2], "th").text
    assert "Leaf $0.90 · Plain HTML —" in one(rows[3], "th").text
    assert sorted(
        el.text.strip()
        for el in doc.select('[id$="-compare"] > section > p.report-meta')
    ) == [
        "Author cost: Leaf $0.90 · Plain HTML —",
        "Author cost: Leaf $1.00 · Plain HTML $0.70",
        "Author cost: Leaf $1.40 · Plain HTML $0.90",
    ]
    # First retained screen (p1-desktop-0.png) is chosen over later scrolled screens.
    assert alpha_leaf_first is not None
    alpha_leaf_src = str(one(rows[0].select("td")[0], "img").attrs["src"])
    assert (
        page / alpha_leaf_src.lstrip("/")
    ).read_bytes() == alpha_leaf_first.read_bytes()

    def write_judge_run(
        name: str, model: str, verdicts: list[tuple[str, str, str, str]]
    ) -> Path:
        run_dir = tmp_path / name
        run_dir.mkdir()
        jresults = []
        pair_numbers: dict[str, int] = {}
        for subject, persona, winner_cond, margin in verdicts:
            idx = pair_numbers.setdefault(subject, len(pair_numbers) + 1)
            refs = {
                cond: {
                    "run": str(authored),
                    "result": sample_ids[(subject, cond)][0],
                    "column": col,
                    "sample": sample_ids[(subject, cond)][1],
                }
                for col, cond in ((leaf_col, "leaf"), (html_col, "html"))
            }
            for order, saved in (
                (1, [refs["leaf"], refs["html"]]),
                (2, [refs["html"], refs["leaf"]]),
            ):
                win_pos = "A" if (order == 1) == (winner_cond == "leaf") else "B"
                jresults.append(
                    {
                        "id": f"{name}-{subject}-{persona}-{order}",
                        "testCase": {
                            "metadata": {
                                "judgment": "pair",
                                "subject": subject,
                                "pair": idx,
                                "persona": persona,
                                "order": order,
                                "saved": saved,
                            }
                        },
                        "gradingResult": {
                            "componentResults": [
                                {
                                    "metadata": {
                                        "judge": {
                                            "metadata": {"model": model},
                                            "output": {
                                                "status": "complete",
                                                "overall": win_pos,
                                                "margin": margin,
                                                "defects_A": [],
                                                "defects_B": [],
                                                "reason": "",
                                            },
                                        }
                                    }
                                }
                            ]
                        },
                    }
                )
        (run_dir / "results.json").write_text(
            json.dumps({"config": {"providers": []}, "results": {"results": jresults}})
        )
        return run_dir

    codex_run = write_judge_run(
        "judge-codex",
        "gpt-6.3-astra",
        [
            ("beta-html-win", "low-ceremony", "html", "clear"),
            ("gamma-mixed", "low-ceremony", "html", "slight"),
            ("alpha-leaf-win", "low-ceremony", "leaf", "clear"),
            ("alpha-leaf-win", "clarity-first", "leaf", "clear"),
        ],
    )
    gemini_run = write_judge_run(
        "judge-gemini",
        "gemini-4-neon-xhigh",
        [("gamma-mixed", "clarity-first", "leaf", "slight")],
    )

    res = CliRunner().invoke(
        eval_report.eval_report,
        [str(page), str(authored), str(codex_run), str(gemini_run)],
    )
    assert res.exit_code == 0, res.output
    doc = turbohtml.parse((page / "index.html").read_text())
    assert [
        tab.attrs["id"]
        for tab in doc.select('#report-views > lf-tab[group="Overview"]')
    ] == ["judge-preferences", "visual-pairs", "scores"]
    tab = one(doc, "#visual-pairs")
    assert "ordered: HTML, split or tie, Leaf, unscored, unjudged" in tab.text
    rows = tab.select("tbody > tr")
    assert [one(row, "th[scope='row'] a").text.strip() for row in rows] == [
        "Beta html win",
        "Gamma mixed",
        "Alpha leaf win",
        "Delta missing",
    ]
    for row in rows:
        link = one(row, "th[scope='row'] a")
        title = link.text.strip()
        imgs = row.select("td img")
        assert (
            str(row.attrs["id"]),
            [str(i.attrs["id"]) for i in imgs],
        ) == anchors_before[title]
        assert str(link.attrs["href"]).endswith("-view")
    assert [s.text.strip() for s in rows[1].select(".visual-pair-verdict > small")] == [
        "gemini-4-neon-xhigh · clarity-first",
        "gpt-6.3-astra · low-ceremony",
    ]
    assert [s.text.strip() for s in rows[2].select(".visual-pair-verdict > small")] == [
        "gpt-6.3-astra · clarity-first",
        "gpt-6.3-astra · low-ceremony",
    ]
    assert [tag.text.strip() for tag in rows[1].select(".lf-tag")] == [
        "Leaf slight",
        "Leaf slight",
        "HTML slight",
        "HTML slight",
    ]
    assert [tag.text.strip() for tag in rows[3].select(".lf-tag")] == ["Unjudged"]

    found = run_samples((authored,))
    assert eval_report.visual_pairs(
        page, eval_report.pair_records((codex_run, gemini_run)), found
    ) == eval_report.visual_pairs(
        page, eval_report.pair_records((gemini_run, codex_run)), found
    )

    single_judge = turbohtml.parse_fragment(
        eval_report.visual_pairs(page, eval_report.pair_records((codex_run,)), found),
        context="main",
    )
    assert "judge: gpt-6.3-astra" in single_judge.text
    assert [
        s.text.strip()
        for s in single_judge.select("tbody > tr")[2].select(
            ".visual-pair-verdict > small"
        )
    ] == ["clarity-first", "low-ceremony"]

    all_ids = [str(el.attrs["id"]) for el in doc.select("[id]")]
    assert not [ident for ident, count in Counter(all_ids).items() if count > 1]
    hrefs = {str(link.attrs["href"])[1:] for link in doc.select('a[href^="#"]')}
    assert hrefs <= set(all_ids)
    eval_report.leaf("page", "check", str(page))

    # Judgment runs without matching authored samples omit the tab cleanly.
    assert (
        eval_report.visual_pairs(page, eval_report.pair_records((codex_run,)), {}) == ""
    )


def test_arrangement_retains_linked_pages_per_phase(tmp_path, monkeypatch, browser):
    from contextlib import ExitStack, contextmanager

    from playwright.sync_api import expect

    from leaf_dev import ROOT, eval_pages
    from leaf_dev import arrangement_eval as workflow
    from leaf_dev.browser import load, settle, tab

    work = tmp_path / "originals"
    directory = tmp_path / "sample"
    directory.mkdir()
    (directory / "work-dir").write_text(str(work))
    run = eval_pages.Run("queue", ROOT, directory, tmp_path / "shots")
    main, handoff = run.authored_page, work / "handoff"
    main.mkdir(parents=True)
    incomplete = "<h1>Author stopped before initialization"
    (main / "index.html").write_text(incomplete)
    eval_pages.snapshot_phase(run, 0)
    page_result = run.page(0)
    assert page_result is not None
    assert (page_result / "index.html").read_text() == incomplete
    assert (
        json.loads((directory / "page-phase0-pages.json").read_text())[0]["url"] is None
    )
    for page in (main, handoff):
        run.leaf("page", "init", str(page), check=True)
        (page / "index.html").write_text(
            "<!doctype html><html><head><title>Saved page</title></head>"
            '<body><main><h1 id="title">Initial page</h1></main></body></html>'
        )
    with ExitStack() as servers:
        urls = {}
        for page in (main, handoff):
            run.leaf("server", "start", str(page), check=True)
            servers.callback(run.leaf, "server", "stop", str(page))
            urls[page] = serving.read_page_state(ROOT, run.state, page)["server"]["url"]
        (main / "index.html").write_text(
            "<!doctype html><html><head><title>Queue</title></head><body><main>"
            '<h1 id="title">Queue</h1>'
            f'<a id="handoff" href="{urls[handoff]}#result">Open handoff</a>'
            '<a id="external" href="https://example.com/">External</a>'
            f'<p id="quoted">The original address was {urls[handoff]}</p>'
            '<lf-group id="question" label="Keep this decision?"><h2 id="question-h">Keep this decision?</h2>'
            '<lf-options id="answer"><lf-option id="keep">Keep</lf-option>'
            "</lf-options></lf-group></main></body></html>"
        )
        with tab(browser) as view:
            load(view, urls[main])
            view.locator("#keep .lf-pick").click()
            expect(view.locator("#keep .lf-pick")).to_have_attribute(
                "aria-checked", "true"
            )
        for phase in (1, 2):
            (handoff / "index.html").write_text(
                "<!doctype html><html><head><title>Handoff</title></head><body><main>"
                f'<h1 id="result">Handoff phase {phase}</h1>'
                f'<a href="{urls[main]}">Back to queue</a></main></body></html>'
            )
            eval_pages.snapshot_phase(run, phase)
    shutil.rmtree(work)
    originals = {p: p.read_bytes() for p in directory.rglob("*") if p.is_file()}
    for phase in (1, 2):
        saved = {"page": run.page(phase), "payload": ROOT, "condition": "leaf"}
        with eval_pages.restored_page(saved) as (url, restored), tab(browser) as view:
            assert set(restored) == set(urls.values())
            load(view, url)
            expect(view.locator("#keep .lf-pick")).to_have_attribute(
                "aria-checked", "true"
            )
            expect(view.locator("#quoted")).to_contain_text(urls[handoff])
            expect(view.locator("#external")).to_have_attribute(
                "href", "https://example.com/"
            )
            with view.expect_popup() as popup:
                view.get_by_role("link", name="Open handoff").click()
            handoff_view = popup.value
            settle(handoff_view)
            expect(
                handoff_view.get_by_role("heading", name=f"Handoff phase {phase}")
            ).to_be_visible()
            with handoff_view.expect_popup() as back:
                handoff_view.get_by_role("link", name="Back to queue").click()
            back_view = back.value
            settle(back_view)
            expect(back_view.locator("#keep .lf-pick")).to_have_attribute(
                "aria-checked", "true"
            )
    assert {p: p.read_bytes() for p in originals} == originals

    # The judge receives delivered addresses and navigable page links without the reply.
    reply = f"Review the queue at {urls[main]} and the handoff at {urls[handoff]}."
    evidence = tmp_path / "judge"

    def inspect_judge(_cwd, instructions, *args, **kwargs):
        restored = json.loads((evidence / "restored-pages.json").read_text())["final"]
        assert set(restored) == set(urls.values())
        assert reply not in instructions
        assert all(address in instructions for address in restored.values())
        raise RuntimeError("Judge prompt inspected without invoking a model")

    monkeypatch.setattr(eval_pages, "run_agent", inspect_judge)
    monkeypatch.setattr(eval_pages.pane_readings, "read", lambda *args: {})
    result = eval_pages.judge_pages(
        {
            "final": {
                "page": run.page(2),
                "payload": ROOT,
                "condition": "leaf",
                "author_reply": reply,
            }
        },
        {},
        "Review the delivered queue and handoff.",
        {},
        evidence,
    )
    assert result["error"] == "Judge prompt inspected without invoking a model"
    assert {p: p.read_bytes() for p in originals} == originals

    # Model boundary only: the author created both servers before it settled.
    cleanup = eval_pages.Run(
        "queue", ROOT, tmp_path / "cleanup-sample", tmp_path / "shots"
    )
    cleanup.directory.mkdir()
    cleanup_work = tmp_path / "cleanup-originals"
    monkeypatch.setattr(workflow, "LiveChild", lambda *args, **kwargs: None)
    monkeypatch.setattr(workflow, "stage_task_files", lambda *args: None)

    @contextmanager
    def authored(*args, **kwargs):
        for page in (
            cleanup.authored_page,
            cleanup_work / "handoff",
            cleanup.state / "leaf" / "pages" / "note",
        ):
            cleanup.leaf("page", "init", str(page), check=True)
            cleanup.leaf("server", "start", str(page), check=True)
        yield SimpleNamespace(
            answered=0, note=lambda *args: None, settle=lambda *args, **kwargs: False
        )

    monkeypatch.setattr(workflow, "LiveSession", authored)
    workflow.author(cleanup, cleanup_work)
    retained = json.loads((cleanup.directory / "page-phase1-pages.json").read_text())
    assert len(retained) == 3
    for page in serving.pages(cleanup_work, child_home(cleanup_work)):
        assert serving.read_page_state(ROOT, cleanup.state, page)["server"] is None
    shutil.rmtree(cleanup_work)
    shutil.rmtree(child_home(cleanup_work))


def test_judge_pages_lists_only_extra_urls_without_author_reply(tmp_path, monkeypatch):
    """Single-page restorations omit the extra-pages section and `author_reply`;
    a primary-unserved secondary page exposes only its disposable URL."""
    from contextlib import contextmanager

    from leaf_dev import eval_pages

    served = {
        "empty": ("http://127.0.0.1:1001/", {}),
        "same": ("http://127.0.0.1:1002/", {"http://orig/a": "http://127.0.0.1:1002/"}),
        "extra": (
            "http://127.0.0.1:1003/",
            {"http://orig/b": "http://127.0.0.1:1004/"},
        ),
    }

    @contextmanager
    def fake_restored(saved):
        yield served[saved["page"]]

    prompts: list[str] = []

    def inspect_judge(_cwd, instructions, *_args, **_kwargs):
        prompts.append(instructions)
        raise RuntimeError("stop")

    monkeypatch.setattr(eval_pages, "restored_page", fake_restored)
    monkeypatch.setattr(eval_pages, "run_agent", inspect_judge)
    monkeypatch.setattr(eval_pages.pane_readings, "read", lambda *_args: {})

    def page(name, reply):
        return {
            "page": name,
            "payload": tmp_path,
            "condition": "leaf",
            "author_reply": reply,
        }

    single = {"A": page("empty", "Reply A"), "B": page("same", "Reply B")}
    assert (
        eval_pages.judge_pages(single, {}, "Check.", {}, tmp_path / "single")["error"]
        == "stop"
    )
    assert "Additional delivered pages" not in prompts[-1]
    assert "Reply A" not in prompts[-1] and "Reply B" not in prompts[-1]
    assert (
        "http://127.0.0.1:1001/" in prompts[-1]
        and "http://127.0.0.1:1002/" in prompts[-1]
    )

    extra = {"C": page("extra", "Reply C")}
    assert (
        eval_pages.judge_pages(extra, {}, "Check.", {}, tmp_path / "extra")["error"]
        == "stop"
    )
    assert "Additional delivered pages" in prompts[-1]
    assert "http://127.0.0.1:1004/" in prompts[-1] and "Reply C" not in prompts[-1]


@pytest.mark.parametrize(
    ("fixture", "failures"),
    [
        ("cutover", {"unmarkable"}),
        ("cutover-advice", set()),
    ],
)
def test_render_fixtures_hold_what_their_scenario_waits_to_hear(
    tmp_path, fixture, failures
):
    from leaf_dev import usability_eval as workflow

    work = tmp_path / "work"
    work.mkdir()
    (tmp_path / "work-dir").write_text(str(work))
    run = workflow.Run("render-after-handover", module.ROOT, tmp_path)
    page = work / "page"
    workflow.build_fixture(run, fixture, page)

    def findings(*flags):
        said = run.leaf("page", "check", str(page), *flags).stdout
        return json.loads(said[said.index('{"status"') :])["findings"]

    assert findings() == []
    rendered = findings("--render")
    assert {f["code"] for f in rendered if f["severity"] == "error"} == failures
    assert [f for f in rendered if f["severity"] == "advice"]


@pytest.mark.parametrize(
    ("severity", "wakes", "checked", "by"),
    [
        ("error", True, False, "leaf"),
        ("error", True, True, "agent"),
        ("advice", True, False, "agent"),
        ("advice", False, False, "leaf"),
        (None, True, False, "leaf"),
    ],
)
def test_a_render_round_that_told_nothing_says_whom_that_rests_with(
    tmp_path, monkeypatch, severity, wakes, checked, by
):
    from leaf_dev import usability_eval as workflow

    page = tmp_path / "page"
    page.mkdir()
    events = page / "events.jsonl"
    events.touch()
    (tmp_path / "work-dir").write_text(str(tmp_path / "work"))
    run = workflow.Run("render-after-handover", tmp_path, tmp_path)
    monkeypatch.setattr(
        workflow, "page_state", lambda *_: {"active": {"file": "revisions/r2-abc.html"}}
    )
    monkeypatch.setattr(workflow, "RENDER_PASS_WAIT_S", 1)
    commands = [{"command": "page check", "findingCodes": ["unmarkable"]}]
    monkeypatch.setattr(
        workflow,
        "read_observations",
        lambda _, types: commands if checked and types == ("leaf_command",) else [],
    )
    if severity:
        readings = run.state / "leaf/render-readings"
        readings.mkdir(parents=True)
        findings = [{"code": "unmarkable", "severity": severity}]
        (readings / "page.json").write_text(
            json.dumps({"digest": "sha256:abcdef", "findings": findings})
        )

    told, untold = workflow.await_render_pass(run, page, wakes=wakes)
    assert not told
    assert untold["by"] == by

    event = {"id": "e1", "kind": "render", "attention": severity == "error"}
    monkeypatch.setattr(workflow, "read_events", lambda _: [event])
    told, untold = workflow.await_render_pass(run, page, wakes=wakes)
    assert bool(told) == (severity == "error" or not wakes)


@pytest.mark.parametrize(
    ("notes", "delivered", "errors"),
    [
        ([{"type": "eval_received"}], True, False),
        ([], False, False),
        (
            [{"type": "eval_untold", "by": "leaf"}, {"type": "eval_received"}],
            False,
            False,
        ),
        (
            [{"type": "eval_untold", "by": "agent"}, {"type": "eval_received"}],
            False,
            True,
        ),
    ],
)
def test_a_round_that_never_reached_the_agent_is_no_pass(
    tmp_path, monkeypatch, notes, delivered, errors
):
    from leaf_dev import usability_eval as workflow

    def execute(run, work):
        (run.dir / "work-dir").write_text(str(work))
        records = [
            *({"round": 1, "reason": "why", **note} for note in notes),
            {"type": "result", "is_error": False, "result": "done"},
        ]
        (run.dir / "stream-1.jsonl").write_text(
            "".join(json.dumps(record) + "\n" for record in records)
        )

    monkeypatch.setattr(workflow, "execute", execute)
    response = workflow.execute_scenario("render-after-handover", tmp_path, tmp_path)
    assert response["metadata"]["checks"] == {"completed": True, "delivered": delivered}
    assert ("error" in response) == errors


def test_a_finished_page_reads_its_data_with_its_own_runtime_and_state(tmp_path):
    """The authored layer uses its runtime's protocol and its installed packages."""
    from leaf_dev.authoring_eval import bound_sources

    state, page, arm = tmp_path / "state", tmp_path / "page", tmp_path / "arm"
    arms.build_arm(None, arm)
    kernel = arm / "browser/runtime/kernel-registry.json"
    registry = json.loads(kernel.read_text())
    registry["$events"]["protocol"] += 1
    kernel.write_text(json.dumps(registry))

    def leaf(*args, said=None):
        return arms.run_leaf(arm, state, *args, input_text=said, check=True).stdout

    leaf("package", "install", "evals/numeric-grid-shows-shape/fixtures/team-charts")
    leaf("page", "init", "--package", "team-charts", "--package", "diff", str(page))
    (page / "index.html").write_text(
        "<!doctype html><html><head><title>Patch</title></head><body><main>"
        '<h1 id="title">Patch</h1><lf-diff id="view" source="patch"></lf-diff>'
        "</main></body></html>"
    )
    patch = (
        "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n"
        "@@ -1 +1 @@\n-old\n+new\n"
    )
    manifest = leaf("package", "run", "diff", "patch_manifest.ts", said=patch)
    leaf("data", "set", str(page), "patch", said=manifest)

    assert "+new" in json.dumps(bound_sources(arm, page, state)["patch"]["value"])
    with pytest.raises(RuntimeError, match="unknown package 'team-charts'"):
        bound_sources(arm, page, tmp_path / "another-state")


def test_prompt_templates_prepare_single_turn_leaf_and_html_runs(tmp_path):
    """`evals/prompts/case.yaml` exposes named `prompts/<name>` templates with no
    duplicate bare `prompts` primary, running through `authoring_eval` with smoke
    checks only and optional judge model overrides."""
    from leaf_dev import regrade

    all_cases = module.catalog()
    assert "prompts" not in all_cases
    assert "prompts/patch-review" in all_cases

    config = module.prepare(
        module.select_cases(("prompts/patch-review", "prompts/motion-design")),
        {"head": tmp_path / "arm"},
        tmp_path / "scratch",
        ("codex",),
        ("leaf", "html"),
        tmp_path / "samples",
    )
    assert len(config["tests"]) == 4
    assert all(
        {a["metric"] for a in test["assert"]} == {"completed", "page-valid"}
        for test in config["tests"]
    )
    motion_tests = [
        test
        for test in config["tests"]
        if test["metadata"]["case"] == "prompts/motion-design"
    ]
    assert len(motion_tests) == 2
    assert all(test["metadata"]["files"] == "motion-design" for test in motion_tests)
    assert regrade.judgment("discovery", tmp_path, model="gpt-6.2-sol")["config"] == {
        "evidence": str(tmp_path),
        "model": "gpt-6.2-sol",
    }


def test_explicit_case_file_paths_run_and_regrade(tmp_path):
    """Explicit `.yaml`/`.yml` paths load temporary cases outside `evals/`, reject
    cases missing a mode, and override catalog cases on `--from`."""
    read_only = tmp_path / "retired-probe.yaml"
    read_only.write_text(
        "description: retired probe\n"
        "vars:\n"
        "  prompt: Answer from memory.\n"
        "assert:\n"
        "  - type: llm-rubric\n"
        "    value: Answers.\n"
    )
    with pytest.raises(click.ClickException, match="exactly one of"):
        module.load_case(read_only)

    authoring_file = tmp_path / "scratch-authoring.yaml"
    authoring_file.write_text(
        "description: scratch authoring\n"
        "metadata:\n"
        "  authoring: true\n"
        "vars:\n"
        "  prompt: Build a small review page.\n"
        "assert:\n"
        "  - type: python\n"
        "    metric: widgets-draw\n"
        "    value: file://../dev/leaf_dev/draw_failures.py\n"
        "variants:\n"
        "  sibling:\n"
        "    vars:\n"
        "      prompt: Build a second review page.\n"
    )
    nested = tmp_path / "borrowed-fixtures"
    nested.mkdir()
    borrowed_file = nested / "case.yml"
    borrowed_file.write_text(
        "description: borrowed fixtures\n"
        "metadata:\n"
        "  authoring: true\n"
        "  files: audit-calls-are-proposals\n"
        "vars:\n"
        "  prompt: Build a page using the staged captures.\n"
        "assert:\n"
        "  - type: llm-rubric\n"
        "    value: Answers.\n"
    )

    selected = module.select_cases((str(authoring_file), str(borrowed_file)))
    assert list(selected) == [
        "borrowed-fixtures",
        "scratch-authoring",
        "scratch-authoring/sibling",
    ]
    config = module.prepare(
        selected,
        {"head": tmp_path / "arm"},
        tmp_path / "scratch",
        ("claude-code",),
        ("leaf",),
        tmp_path / "samples",
    )
    assert [t["metadata"]["case"] for t in config["tests"]] == [
        "borrowed-fixtures",
        "scratch-authoring",
        "scratch-authoring/sibling",
    ]
    borrowed = next(
        t for t in config["tests"] if t["metadata"]["case"] == "borrowed-fixtures"
    )
    assert borrowed["providers"] == ["claude-code/head"]

    # `--from` grades saved outputs with an explicit file's assertions, overriding
    # any catalog case of the same name and tolerating skipped variants.
    run_dir = saved_run(tmp_path / "saved-run")
    override = tmp_path / "configuration.yaml"
    override.write_text(
        "description: configuration override\n"
        "metadata:\n"
        "  authoring: true\n"
        "vars:\n"
        "  prompt: configuration\n"
        "assert:\n"
        "  - type: llm-rubric\n"
        "    value: Updated rubric.\n"
        "variants:\n"
        "  skipped:\n"
        "    metadata:\n"
        "      harnesses: [claude-code]\n"
    )
    regraded = module.saved_config(
        (run_dir,),
        (str(override),),
        None,
        tmp_path / "out",
        tmp_path / "re-scratch",
    )
    assert [
        a["value"] for a in regraded["tests"][0]["assert"] if a["type"] == "llm-rubric"
    ] == ["Updated rubric."]


def test_antigravity_stream_normalization_and_judge_wiring(tmp_path):
    """Antigravity normalizes tool calls, tool errors, and streamed text deltas;
    single-harness Antigravity runs default judges/user to Antigravity while mixed
    runs keep one instrument across columns; `--judge-harness` sets working_dir for
    Claude Code screenshot grading and propagates overrides on `--from`."""
    from leaf_dev.antigravity_judge import antigravity_judge
    from leaf_dev.authoring_eval import check_log
    from leaf_dev.eval_antigravity import StreamNormalizer
    from leaf_dev.traces import trace_summary

    events = [
        {
            "event": "step_update",
            "step_update": {
                "step_index": 1,
                "state": "DONE",
                "step_type": "agent_response",
                "text_delta": "Waiting for leaf page check --render...",
            },
        },
        {
            "event": "step_update",
            "step_update": {
                "step_index": 2,
                "state": "ACTIVE",
                "step_type": "tool",
                "tool_name": "run_command",
                "tool_info": {
                    "name": "run_command",
                    "parameters": {"CommandLine": "leaf page check ./page"},
                },
            },
        },
        {
            "event": "step_update",
            "step_update": {
                "step_index": 2,
                "state": "DONE",
                "step_type": "tool",
                "tool_name": "run_command",
                "tool_info": {
                    "name": "run_command",
                    "parameters": {"CommandLine": "leaf page check ./page"},
                    "output": "page check ok\n",
                },
            },
        },
        {
            "event": "step_update",
            "step_update": {
                "step_index": 3,
                "state": "ACTIVE",
                "step_type": "tool",
                "tool_name": "edit_file",
                "tool_info": {"name": "edit_file", "parameters": {"Path": "a.html"}},
            },
        },
        {
            "event": "step_update",
            "step_update": {
                "step_index": 3,
                "state": "ERROR",
                "step_type": "tool",
                "tool_name": "edit_file",
                "tool_info": {
                    "name": "edit_file",
                    "error": {"type": "TOOL_ERROR", "message": "target not found"},
                },
            },
        },
        {
            "event": "step_update",
            "step_update": {
                "step_index": 4,
                "state": "ACTIVE",
                "step_type": "agent_response",
                "text_delta": "Built ",
            },
        },
        {
            "event": "step_update",
            "step_update": {
                "step_index": 4,
                "state": "DONE",
                "step_type": "agent_response",
                "text_delta": "the page.",
            },
        },
        {
            "event": "result",
            "result": {
                "conversation_id": "conv-1",
                "status": "SUCCESS",
                "response": "Waiting for leaf page check --render...Built the page.",
                "structured_output": {"ok": True},
                "duration_seconds": 12.5,
                "num_turns": 1,
                "usage": {
                    "input_tokens": 3000,
                    "cache_read_tokens": 7000,
                    "output_tokens": 250,
                },
            },
        },
    ]
    normalizer = StreamNormalizer(model="gemini-4-neon-medium")
    trace = [record for event in events for record in normalizer.feed(event)]
    assert trace[-1]["model"] == "gemini-4-neon-medium"
    log = check_log(trace)
    assert len(log) == 2
    assert log[0]["tool"] == "Bash"
    assert log[0]["input"]["command"] == "leaf page check ./page"
    assert log[0]["output"] == "page check ok\n"
    assert log[1]["tool"] == "edit_file"
    tool_results = [
        block
        for rec in trace
        if rec.get("type") == "user"
        for block in rec["message"]["content"]
        if block.get("type") == "tool_result"
    ]
    assert tool_results[1] == {
        "type": "tool_result",
        "tool_use_id": "step-3",
        "content": "target not found",
        "is_error": True,
    }
    text_blocks = [
        block["text"]
        for rec in trace
        if rec.get("type") == "assistant"
        for block in rec["message"]["content"]
        if block.get("type") == "text"
    ]
    assert text_blocks == [
        "Waiting for leaf page check --render...",
        "Built the page.",
    ]
    summary = trace_summary(trace)
    assert summary["completed"] is True
    assert summary["reply"] == "Built the page."
    assert summary["input_tokens"] == 10000
    assert summary["cache_read_input_tokens"] == 7000
    assert summary["cache_creation_input_tokens"] == 0
    assert summary["output_tokens"] == 250
    assert summary["cost_usd"] == 0.0138
    cc_summary = trace_summary(
        [
            {
                "type": "result",
                "is_error": False,
                "usage": {
                    "input_tokens": 120,
                    "cache_creation_input_tokens": 400,
                    "cache_read_input_tokens": 9000,
                    "output_tokens": 80,
                },
            }
        ]
    )
    assert cc_summary["input_tokens"] == 9520
    assert cc_summary["cache_read_input_tokens"] == 9000
    assert cc_summary["cache_creation_input_tokens"] == 400
    codex_summary = trace_summary(
        [
            {
                "type": "result",
                "is_error": False,
                "usage": {"input_tokens": 5000, "output_tokens": 90},
            }
        ]
    )
    assert codex_summary["input_tokens"] == 5000
    assert codex_summary["cache_read_input_tokens"] is None
    assert codex_summary["cache_creation_input_tokens"] is None
    assert codex_summary["cost_usd"] is None
    from leaf_dev.traces import token_usage

    assert token_usage([summary], include_total=True) == {
        "prompt": 10000,
        "completion": 250,
        "cached": 7000,
        "total": 10250,
    }
    assert token_usage([codex_summary]) == {"prompt": 5000, "completion": 90}

    cases = module.select_cases(
        (
            "configuration",
            "dashboard/reader-clean",
            "page-reads-at-every-width/dashboard",
        )
    )
    config = module.prepare(
        cases,
        {"head": tmp_path / "arm"},
        tmp_path / "scratch",
        ("antigravity",),
        ("leaf", "html"),
        tmp_path / "samples",
    )
    assert (
        config["defaultTest"]["options"]["provider"]["id"]
        == antigravity_judge(None)["id"]
    )
    assert (
        config["defaultTest"]["options"]["provider"]["config"]["model"]
        == arms.JUDGE_MODELS["antigravity"]
    )
    assert all(
        p["config"]["user_harness"] == "antigravity" for p in config["providers"]
    )
    reader = next(
        t for t in config["tests"] if t["metadata"]["case"] == "dashboard/reader-clean"
    )
    (agent_rubric,) = (a for a in reader["assert"] if a["type"] == "agent-rubric")
    assert agent_rubric["provider"]["id"] == antigravity_judge(None)["id"]
    cfg_test = next(
        t for t in config["tests"] if t["metadata"]["case"] == "configuration"
    )
    (quality,) = (a for a in cfg_test["assert"] if a["metric"] == "quality")
    assert quality["config"]["harness"] == "antigravity"

    # Mixed runs keep one judge and simulated-user harness across every column, and
    # `--judge-harness claude-code` grants read-only tools via `working_dir`.
    mixed = module.prepare(
        cases,
        {"head": tmp_path / "arm"},
        tmp_path / "mixed-scratch",
        ("codex", "antigravity"),
        ("leaf",),
        tmp_path / "mixed-samples",
        judge_harness="claude-code",
    )
    assert all(p["config"]["user_harness"] == "codex" for p in mixed["providers"])
    mixed_reader = next(
        t for t in mixed["tests"] if t["metadata"]["case"] == "dashboard/reader-clean"
    )
    (cc_rubric,) = (a for a in mixed_reader["assert"] if a["type"] == "agent-rubric")
    assert cc_rubric["provider"]["id"] == "anthropic:claude-agent-sdk"
    assert cc_rubric["provider"]["config"]["working_dir"] == str(
        tmp_path / "screenshots"
    )
    assert "allowed_tools" not in cc_rubric["provider"]["config"]

    # `--judge-harness` changes only the judge, never the simulated user.
    codex_with_agy_judge = module.prepare(
        cases,
        {"head": tmp_path / "arm"},
        tmp_path / "codex-judge-scratch",
        ("codex",),
        ("leaf",),
        tmp_path / "codex-judge-samples",
        judge_harness="antigravity",
    )
    assert all(
        p["config"]["user_harness"] == "codex"
        for p in codex_with_agy_judge["providers"]
    )

    # `--from --judge pair --judge-harness antigravity --model ...` overrides Codex runs.
    run = saved_run(tmp_path / "saved-codex")
    paired = module.saved_config(
        (run,),
        (),
        "pair",
        tmp_path / "out",
        tmp_path / "pair-scratch",
        model="gemini-4-neon-xhigh",
        judge_harness="antigravity",
    )
    assert paired["tests"][0]["assert"][0]["config"]["harness"] == "antigravity"
    assert paired["tests"][0]["assert"][0]["config"]["model"] == "gemini-4-neon-xhigh"
    assert paired["defaultTest"]["options"]["provider"]["config"]["model"] == (
        "gemini-4-neon-xhigh"
    )


def test_antigravity_judge_runs_isolated_and_returns_structured_output(
    tmp_path, monkeypatch
):
    """End-to-end model-free check of `antigravity_judge.run_judge` with a stub CLI."""
    from leaf_dev import antigravity_judge, eval_antigravity

    seen = tmp_path / "seen.json"
    stub = tmp_path / "agy"
    stub.write_text(
        f"#!{sys.executable}\n"
        "import json, os, sys\n"
        f"open({str(seen)!r}, 'w').write(json.dumps({{'argv': sys.argv[1:], 'stdin': sys.stdin.read(), 'home': os.environ['HOME'], 'has_gemini_key': 'GEMINI_API_KEY' in os.environ, 'has_hooks': os.path.isfile(os.path.join(os.environ['HOME'], '.gemini/config/hooks.json'))}}))\n"
        'print(json.dumps({"event": "result", "result": {"conversation_id": "c1", "status": "SUCCESS", "response": "ignored", "structured_output": {"pass": True, "score": 1, "reason": "ok"}, "usage": {"input_tokens": 100, "cache_read_tokens": 50, "output_tokens": 20}}}))\n'
    )
    stub.chmod(0o755)
    monkeypatch.setattr(eval_antigravity, "antigravity_program", lambda: stub)
    monkeypatch.setattr(eval_antigravity, "private_program", lambda exe, *_owned: exe)

    monkeypatch.setenv("GEMINI_API_KEY", "ambient-secret")
    result = antigravity_judge.run_judge(
        "Grade this output.",
        {
            "model": "gemini-4-neon-high",
            "screenshots": None,
            "output_schema": module.VERDICT,
        },
    )
    assert json.loads(result["output"]) == {"pass": True, "score": 1, "reason": "ok"}
    assert result["tokenUsage"] == {
        "prompt": 150,
        "completion": 20,
        "cached": 50,
        "total": 170,
    }
    assert result["cost"] == round((100 * 3.0 + 50 * 0.15 + 20 * 15.0) / 1e6, 6)
    recorded = json.loads(seen.read_text())
    assert recorded["home"] != str(Path.home())
    assert recorded["has_gemini_key"] is False
    assert recorded["has_hooks"] is True
    assert json.loads(recorded["stdin"]) == {
        "event": "user",
        "message": {"content": "Grade this output."},
    }
    assert "--json-schema" in recorded["argv"]
    assert "--disable-slash-commands" in recorded["argv"]
    assert str(arms.ROOT) not in " ".join(recorded["argv"])


def test_antigravity_turn_streams_trace_and_judge_surfaces_stderr(
    tmp_path, monkeypatch
):
    """`run_antigravity_turn` writes normalized and raw streams through the shared
    runner, and `run_judge` surfaces captured stderr on a failing CLI exit."""
    from leaf_dev import antigravity_judge, eval_antigravity

    seen = tmp_path / "seen.json"
    stub = tmp_path / "agy"
    stub.write_text(
        f"#!{sys.executable}\n"
        "import json, sys\n"
        f"open({str(seen)!r}, 'w').write(json.dumps({{'argv': sys.argv[1:], 'stdin': sys.stdin.read()}}))\n"
        'print(json.dumps({"event": "result", "result": {"conversation_id": "c1", "status": "SUCCESS", "response": "ok", "structured_output": {"pass": True, "score": 1, "reason": "ok"}}}))\n'
    )
    stub.chmod(0o755)
    monkeypatch.setattr(eval_antigravity, "antigravity_program", lambda: stub)
    monkeypatch.setattr(eval_antigravity, "private_program", lambda exe, *_owned: exe)

    cwd = tmp_path / "turn-cwd"
    cwd.mkdir()
    out, err = tmp_path / "stream.jsonl", tmp_path / "err.txt"
    eval_antigravity.run_antigravity_turn(
        cwd,
        "Build the page.",
        "--resume",
        "conv-0",
        "--json-schema",
        json.dumps(module.VERDICT),
        out=out,
        err=err,
        limit=60,
    )
    records = [json.loads(line) for line in out.read_text().splitlines()]
    assert len(records) == 1 and records[0]["type"] == "result"
    assert records[0]["result"] == "ok"
    assert records[0]["structured_output"] == {"pass": True, "score": 1, "reason": "ok"}
    assert '"event": "result"' in err.with_suffix(".agy.jsonl").read_text()
    turn_argv = json.loads(seen.read_text())["argv"]
    assert "--dangerously-skip-permissions" in turn_argv
    assert turn_argv[turn_argv.index("--conversation") + 1] == "conv-0"
    assert turn_argv[turn_argv.index("--json-schema") + 1] == json.dumps(module.VERDICT)

    failing = tmp_path / "agy-fail"
    failing.write_text(
        f"#!{sys.executable}\n"
        "import sys\n"
        "sys.stdin.read()\n"
        "sys.stderr.write('boom on stderr\\n')\n"
        "sys.exit(2)\n"
    )
    failing.chmod(0o755)
    monkeypatch.setattr(eval_antigravity, "antigravity_program", lambda: failing)
    failed = antigravity_judge.run_judge(
        "Grade this.",
        {"model": "gemini-4-neon-high", "screenshots": None, "output_schema": None},
    )
    assert "boom on stderr" in failed["error"]


def test_antigravity_judge_spills_oversized_prompt_to_file(tmp_path, monkeypatch):
    """Prompts past `INLINE_PROMPT_BYTES` spill into one read-only prompt file."""
    from leaf_dev import antigravity_judge, eval_antigravity

    seen = tmp_path / "seen.json"
    stub = tmp_path / "agy"
    stub.write_text(
        f"#!{sys.executable}\n"
        "import json, pathlib, re, sys\n"
        "argv = sys.argv[1:]\n"
        "settings = json.loads(argv[argv.index('--settings') + 1])\n"
        "msg = json.loads(sys.stdin.read())['message']['content']\n"
        "path = re.search(r'`([^`]+prompt\\.txt)`', msg).group(1)\n"
        "body = pathlib.Path(path).read_text(encoding='utf-8')\n"
        f"open({str(seen)!r}, 'w').write(json.dumps({{'settings': settings, 'msg': msg, 'path': path, 'body': body}}))\n"
        'print(json.dumps({"event": "result", "result": {"conversation_id": "c2", "status": "SUCCESS", "response": "ok", "structured_output": {"pass": True, "score": 1, "reason": "ok"}}}))\n'
    )
    stub.chmod(0o755)
    monkeypatch.setattr(eval_antigravity, "antigravity_program", lambda: stub)
    monkeypatch.setattr(eval_antigravity, "private_program", lambda exe, *_owned: exe)
    monkeypatch.setattr(antigravity_judge, "INLINE_PROMPT_BYTES", 300)

    prompt = (
        "HEADER\n"
        + ("line-é\n" * 6)
        + ('{"blob":"' + ("x" * 350) + '—end"}\n')
        + "TAIL_RUBRIC\n"
    )
    result = antigravity_judge.run_judge(
        prompt,
        {
            "model": "gemini-4-neon-high",
            "screenshots": None,
            "output_schema": module.VERDICT,
        },
    )
    assert json.loads(result["output"])["pass"] is True
    assert "cost" not in result
    recorded = json.loads(seen.read_text())
    assert recorded["body"] == prompt
    allow = recorded["settings"]["permissions"]["allow"]
    assert allow == [f"read_file({Path(recorded['path']).parent})"]
    assert "read_file(*)" not in recorded["settings"]["permissions"]["deny"]
    assert "TAIL_RUBRIC" not in recorded["msg"]


def test_antigravity_judge_tool_gate_allows_only_read_dirs(tmp_path):
    """The installed `PreToolUse` gate blocks unlisted tools such as `search_web`
    and restricts `read_file` to resolved allowlisted directories."""
    import shlex

    from leaf_dev.antigravity_judge import _write_tool_gate
    from leaf_dev.sandbox import child_home

    allow_dir = tmp_path / "allowed"
    secret_dir = tmp_path / "secret"
    allow_dir.mkdir()
    secret_dir.mkdir()
    allowed_file = allow_dir / "image.png"
    secret_file = secret_dir / "tests.json"
    allowed_file.write_bytes(b"png")
    secret_file.write_text("{}")

    def run_gate(read_dirs, name, args):
        work = tmp_path / f"work-{len(read_dirs)}"
        work.mkdir(exist_ok=True)
        _write_tool_gate(work, read_dirs)
        hooks = json.loads((child_home(work) / ".gemini/config/hooks.json").read_text())
        command = hooks["judge-gate"]["PreToolUse"][0]["hooks"][0]["command"]
        proc = subprocess.run(
            shlex.split(command),
            input=json.dumps({"toolCall": {"name": name, "args": args}}),
            capture_output=True,
            text=True,
            check=True,
        )
        return json.loads(proc.stdout)["decision"]

    assert run_gate([allow_dir], "read_file", {"Path": str(allowed_file)}) == "allow"
    assert run_gate([allow_dir], "read_file", {"Path": str(secret_file)}) == "deny"
    assert run_gate([allow_dir], "search_web", {"query": "leaf"}) == "deny"
    assert run_gate([allow_dir], "invoke_subagent", {"Role": "r"}) == "deny"
    assert run_gate([], "read_file", {"Path": str(allowed_file)}) == "deny"
    assert run_gate([], "finish", {"pass": True}) == "allow"


def test_antigravity_child_tracks_prompt_and_woken_turn(tmp_path, monkeypatch):
    """A stale summary after `session/prompt` never starts a phantom turn, while a
    new Leaf turn starts and finishes cleanly once Leaf and the summary report idle."""
    from leaf_dev.eval_antigravity import AntigravityChild
    from leaf_dev.traces import blocks

    child = AntigravityChild(
        tmp_path,
        "hello",
        stderr=tmp_path / "err.txt",
        limit=60,
        timed_out=tmp_path / "timed-out",
    )
    child.session = "conv-1"
    child.child_env = {}
    child.raw = (tmp_path / "err.agy.jsonl").open("w")
    try:
        state = {"leaf": (False, None), "summary": True}
        monkeypatch.setattr(child, "_leaf_turn_state", lambda: state["leaf"])
        monkeypatch.setattr(child, "_summary_running", lambda: state["summary"])
        monkeypatch.setattr(child, "_read_woken_usage", lambda: None)

        def update(payload):
            child._hear({"method": "session/update", "params": {"update": payload}})

        def say(text):
            update(
                {
                    "sessionUpdate": "agent_message_chunk",
                    "content": {"type": "text", "text": text},
                }
            )

        def call(cid):
            update(
                {
                    "sessionUpdate": "tool_call",
                    "toolCallId": cid,
                    "name": "run_command",
                    "rawInput": {"CommandLine": "true"},
                }
            )

        # Prompt turn flushes on `tool_call`, ignores interleaved `tool_call_update`,
        # and keeps only the final block in `result` while summary stays RUNNING.
        child.pending_prompt_id = 1
        say("Checking...")
        call("t1")
        say("Ans")
        update(
            {
                "sessionUpdate": "tool_call_update",
                "toolCallId": "t1",
                "status": "completed",
                "rawOutput": {"output": "", "exit_code": 0},
            }
        )
        say("wer")
        child._hear(
            {
                "id": 1,
                "result": {
                    "stopReason": "end_turn",
                    "usage": {
                        "inputTokens": 2000,
                        "cachedReadTokens": 8000,
                        "outputTokens": 500,
                    },
                },
            }
        )
        emitted = list(child.queue)
        child.queue.clear()
        assert [r["type"] for r in emitted] == [
            "assistant",
            "assistant",
            "user",
            "assistant",
            "result",
        ]
        assert [b["text"] for b in blocks(emitted) if b.get("type") == "text"] == [
            "Checking...",
            "Answer",
        ]
        assert emitted[-1]["result"] == "Answer"
        assert emitted[-1]["model"] == child.model
        assert emitted[-1]["usage"] == {
            "input_tokens": 2000,
            "cache_read_input_tokens": 8000,
            "cache_creation_input_tokens": 0,
            "output_tokens": 500,
        }

        # Polling while summary stays RUNNING emits nothing without a new turn.
        child._poll_woken_state()
        assert list(child.queue) == []

        # A real Leaf wake opens a turn, keeps only the final block in `result`,
        # and closes back to IDLE.
        state["leaf"] = (True, "turn-2")
        child._poll_woken_state()
        assert [r["type"] for r in child.queue] == ["turn_started"]
        child.queue.clear()
        say("Working...")
        call("t2")
        say("Handled.")
        state["leaf"], state["summary"] = (False, "turn-2"), False
        child._poll_woken_state()
        assert [r["type"] for r in child.queue] == [
            "assistant",
            "assistant",
            "assistant",
            "result",
        ]
        assert child.queue[-1]["result"] == "Handled."
        assert child.queue[-1]["model"] == child.model
        child.queue.clear()

        # A trailing tool call keeps the last flushed block once and never leaks.
        child.pending_prompt_id = 2
        say("Saved.")
        call("t3")
        child._hear({"id": 2, "result": {"stopReason": "end_turn"}})
        assert [r["type"] for r in child.queue] == ["assistant", "assistant", "result"]
        assert child.queue[-1]["result"] == "Saved."
        child.queue.clear()
        child.pending_prompt_id = 3
        child._hear({"id": 3, "result": {"stopReason": "end_turn"}})
        assert child.queue[-1]["result"] == ""
    finally:
        child.raw.close()


def test_control_legibility_captures_real_views_from_live_dom(tmp_path):
    """Control-legibility captures real rendered Leaf views and live accessibility-tree
    names without private `icon-paths` imports."""
    experiment = Path(__file__).resolve().parents[2] / "evals" / "control-legibility"
    for source in (*experiment.glob("*.py"), *experiment.glob("*.mjs")):
        assert "icon-paths" not in source.read_text()

    subprocess.run(
        [sys.executable, str(experiment / "views.py"), "--out", str(tmp_path)],
        check=True,
    )
    tests = json.loads((tmp_path / "tests.json").read_text())
    reading = [t for t in tests if t["metadata"]["mode"] == "reading"]
    discovery = [t for t in tests if t["metadata"]["mode"] == "discovery"]
    assert reading
    assert [t["metadata"]["view"] for t in reading] == [
        t["metadata"]["view"] for t in discovery
    ]

    png_magic = b"\x89PNG\r\n\x1a\n"
    for read_test, disc_test in zip(reading, discovery, strict=True):
        numbered = Path(read_test["vars"]["image"])
        clean = Path(disc_test["vars"]["image"])
        assert clean != numbered
        assert Path(disc_test["metadata"]["numbered_image"]) == numbered
        for image in (clean, numbered):
            assert image.is_file() and image.stat().st_size > 1024
            assert image.read_bytes().startswith(png_magic)
        assert read_test["metadata"]["controls"]
        assert disc_test["metadata"]["tasks"]


def test_authorless_cases_follow_judge_selection_without_duplicating_authors(
    tmp_path, monkeypatch
):
    """Judge-only calibrations (`reader_eval`) and fixed-answer controls
    (`providerOutput`) run once on `head` under their resolved judge column
    (`judge/<harness>`), without duplicating across `--harness` or `--base`."""
    from leaf_dev import reader_eval, scenario_provider

    login = tmp_path / "login"
    login.mkdir()
    (login / "auth.json").write_text("{}")
    monkeypatch.setenv("CODEX_HOME", str(login))
    cases = module.select_cases(
        (
            "dashboard/reader-seeded",
            "dashboard/reader-clean",
            "website-replies",
            "website-replies/grader-internal",
        )
    )

    # `--harness all` with `--base` runs `reader-*` and `grader-internal` once on
    # `judge/codex` (`head` only), while `website-replies` runs on `codex/{base,head}`.
    config = module.prepare(
        cases,
        {"base": tmp_path / "base", "head": tmp_path / "head"},
        tmp_path / "scratch-all",
        arms.HARNESSES,
        ("leaf",),
        tmp_path / "samples",
    )
    by_case = {t["metadata"]["case"]: t for t in config["tests"]}
    assert by_case["website-replies"]["providers"] == ["codex/base", "codex/head"]
    for addr in (
        "dashboard/reader-seeded",
        "dashboard/reader-clean",
        "website-replies/grader-internal",
    ):
        assert by_case[addr]["providers"] == ["judge/codex"]
    judge_provider = next(p for p in config["providers"] if p["label"] == "judge/codex")
    assert judge_provider["config"]["harness"] is None
    assert judge_provider["config"]["payload"] == str(tmp_path / "head")

    # `--harness antigravity` routes both `reader-*` and `grader-internal` to
    # `judge/antigravity` instead of excluding `grader-internal` as Codex-only.
    agy = module.prepare(
        module.select_cases(
            ("dashboard/reader-clean", "website-replies/grader-internal")
        ),
        {"head": tmp_path / "head"},
        tmp_path / "scratch-agy",
        ("antigravity",),
        ("leaf",),
        tmp_path / "samples",
    )
    assert [p["label"] for p in agy["providers"]] == ["judge/antigravity"]
    assert {t["metadata"]["case"] for t in agy["tests"]} == {
        "dashboard/reader-clean",
        "website-replies/grader-internal",
    }

    # `scenario_provider` invokes `reader_eval.execute_scenario` without `harness`.
    called: list[str] = []

    def stub_reader(case, payload, work, *, shots, condition="leaf"):
        called.append(case)
        return {"output": "ok", "metadata": {"checks": {"completed": True}}}

    monkeypatch.setattr(reader_eval, "execute_scenario", stub_reader)
    response = scenario_provider.call_api(
        "dashboard/reader-clean",
        {"config": judge_provider["config"]},
        {"test": by_case["dashboard/reader-clean"]},
    )
    assert response["output"] == "ok" and called == ["clean"]


def test_definition_cache_isolates_mutations():
    """`definition()` returns equal fresh copies so mutating catalog entries cannot
    poison cached workflow definitions."""
    from copy import deepcopy

    from leaf_dev import eval_cases

    first = module.catalog()
    second = module.catalog()
    assert first == second
    expected = deepcopy(second["dashboard/reader-clean"]["assert"])
    assert expected

    first["dashboard/reader-clean"]["assert"].append(
        {"type": "contains", "value": "mutated"}
    )
    eval_cases.definition("reader_eval")["cases"]["clean"]["assert"].clear()
    fresh = module.catalog()
    assert fresh["dashboard/reader-clean"]["assert"] == expected


def test_report_attributes_observed_model_controls_and_negated_rubrics(tmp_path):
    """`eval_records` and `report` prefer recorded observed models over provider
    pins, mark fixed-answer controls and judge calibrations without false author
    models, and retain `not-llm-rubric` / `not-agent-rubric` verdicts."""
    from leaf_dev.commands.eval import report as eval_report

    run = tmp_path / "website-and-reader"
    run.mkdir()
    providers = [
        {
            "id": "file://scenario_provider.py",
            "label": "codex/head",
            "config": {
                "harness": "codex",
                "model": "gpt-6.2-sol",
                "condition": "leaf",
                "viewports": ["desktop"],
            },
        },
        {
            "id": "file://scenario_provider.py",
            "label": "judge/antigravity",
            "config": {
                "harness": None,
                "model": None,
                "judge_harness": "antigravity",
                "condition": "leaf",
                "viewports": ["desktop"],
            },
        },
    ]
    results = [
        {
            "id": "hosted-luna",
            "provider": {"id": "file://scenario_provider.py", "label": "codex/head"},
            "testCase": {
                "description": "Hosted website replies",
                "metadata": {
                    "case": "website-replies",
                    "executor": "leaf_dev.website_eval",
                    "condition": "leaf",
                },
            },
            "response": {
                "output": json.dumps({"model": "gpt-6-luna", "turns": []}),
                "cost": 1.084,
                "metadata": {
                    "model": "gpt-6-luna",
                    "checks": {"completed": True, "replied": True},
                    "work": str(run / "samples" / "sample-luna"),
                    "diagnostics": {
                        "subject": "website-replies",
                        "condition": "leaf",
                        "comparison": {
                            "brief": "Answer the user.",
                            "phases": {"": "1"},
                            "author_phases": [1],
                            "widths": {},
                        },
                        "phases": {
                            "1": {
                                "trace": {
                                    "completed": True,
                                    "turns": 1,
                                    "cost_usd": 1.084,
                                    "minutes": 2.5,
                                    "input_tokens": 11002,
                                    "cache_read_input_tokens": 8320,
                                    "cache_creation_input_tokens": 0,
                                    "output_tokens": 322,
                                }
                            }
                        },
                    },
                },
            },
            "gradingResult": {
                "componentResults": [
                    {
                        "pass": True,
                        "reason": "Answers both parts.",
                        "assertion": {
                            "type": "llm-rubric",
                            "metric": "answers-user",
                            "value": "Pass only if answered.",
                        },
                    }
                ]
            },
        },
        {
            "id": "control-internal",
            "provider": {
                "id": "file://scenario_provider.py",
                "label": "judge/antigravity",
            },
            "testCase": {
                "description": "Hosted website replies",
                "providerOutput": '{"turns":[],"progress":[{"text":"My assignment..."}]}',
                "metadata": {
                    "case": "website-replies/grader-internal",
                    "executor": "leaf_dev.website_eval",
                    "condition": "leaf",
                },
            },
            "response": {
                "output": '{"turns":[],"progress":[{"text":"My assignment..."}]}',
            },
            "gradingResult": {
                "componentResults": [
                    {
                        "pass": True,
                        "reason": "Rejected internal assignment phrasing.",
                        "assertion": {
                            "type": "not-llm-rubric",
                            "metric": "opening-addresses-user",
                            "value": "Reject internal planning.",
                        },
                    }
                ]
            },
        },
        {
            "id": "reader-seeded",
            "provider": {
                "id": "file://scenario_provider.py",
                "label": "judge/antigravity",
            },
            "testCase": {
                "description": "Release rollout dashboard",
                "vars": {"prompt": "dashboard/reader-seeded"},
                "metadata": {
                    "case": "dashboard/reader-seeded",
                    "executor": "leaf_dev.reader_eval",
                    "condition": "leaf",
                },
            },
            "response": {
                "output": "<request>triage</request>",
                "metadata": {
                    "checks": {"completed": True},
                    "work": str(run / "samples" / "sample-reader"),
                },
            },
            "gradingResult": {
                "componentResults": [
                    {
                        "pass": True,
                        "reason": "8 does not equal 7.",
                        "assertion": {
                            "type": "not-agent-rubric",
                            "metric": "count-defect-detected",
                            "value": "Pass only if total equals cards.",
                        },
                    }
                ]
            },
        },
    ]
    (run / "results.json").write_text(
        json.dumps(
            {"config": {"providers": providers}, "results": {"results": results}}
        )
    )

    found = run_samples((run,))
    hosted = found["website-replies"]["codex/head"][0]
    control = found["website-replies/grader-internal"]["judge/antigravity"][0]
    reader = found["dashboard/reader-seeded"]["judge/antigravity"][0]

    assert hosted["execution_metadata"]["author"] == {
        "harness": "codex",
        "model": "gpt-6-luna",
    }
    assert control["execution_metadata"]["kind"] == "control"
    assert control["execution_metadata"]["author"] is None
    assert reader["execution_metadata"]["kind"] == "judge"
    assert reader["execution_metadata"]["author"] is None

    assert eval_report.grade_summary(control) == "Opening addresses user: passed"
    assert eval_report.grade_summary(reader) == "Count defect detected: passed"

    import turbohtml

    table = eval_report.overview(found)
    assert "<small>gpt-6-luna</small>" in table
    assert "gpt-6.2-sol" not in table
    assert "<small>Fixed-answer control</small>" in table
    assert "<small>Judge calibration</small>" in table
    assert "judge/antigravity" not in table
    assert "No individual assessment" not in table
    parsed = turbohtml.parse_fragment(table, context="main")
    assert "Cost" in [th.text for th in parsed.select("thead th")]
    assert [td.text for td in parsed.select('td[data-label="Cost"]')] == [
        "$1.08",
        "—",
        "—",
    ]
    assert eval_report.shown_cost(0.004) == "$0.004"
    assert eval_report.shown_cost(0.0099) == "$0.01"

    report_page = tmp_path / "report"
    report_page.mkdir()
    priced_section = eval_report.sample_section(report_page, hosted, "Leaf", None)
    assert priced_section.index("<dt>Cost</dt>") < priced_section.index(
        "<dt>Tokens</dt>"
    )
    assert "<dt>Cost</dt><dd>$1.08</dd>" in priced_section
    assert (
        "<dt>Tokens</dt><dd>2,682 uncached · 8,320 cached · 322 output</dd>"
        in priced_section
    )

    # Legacy saved phase without cache_read_input_tokens or cost_usd degrades cleanly.
    reader["diagnostics"] = {
        "condition": "leaf",
        "comparison": {
            "brief": "triage",
            "phases": {"": "1"},
            "author_phases": [1],
            "widths": {},
        },
        "phases": {
            "1": {
                "trace": {
                    "completed": True,
                    "turns": 1,
                    "cost_usd": None,
                    "minutes": 1.2,
                    "input_tokens": 12000,
                    "output_tokens": 400,
                }
            }
        },
    }
    section = eval_report.sample_section(report_page, reader, "judge/antigravity", None)
    assert "Criterion (expects rejection):" in section
    assert "<dt>Cost</dt><dd>unavailable</dd>" in section
    assert "<dt>Tokens</dt><dd>12,000 input · 400 output</dd>" in section
    assert "<p>Judge calibration.</p>" in section

    # Regrading preserves the default judge harness without crashing on author=None.
    regrade_scratch = tmp_path / "regrade-scratch"
    regrade_scratch.mkdir()
    regraded = module.saved_config(
        (run,),
        ("dashboard/reader-seeded",),
        None,
        tmp_path / "regrade-out",
        regrade_scratch,
    )
    assert (
        regraded["defaultTest"]["options"]["provider"]["config"]["model"]
        == arms.JUDGE_MODELS["antigravity"]
    )


def test_prepare_reports_excluded_and_skipped_cases_before_spending(tmp_path, capsys):
    """Harness exclusions print selected and excluded/skipped addresses grouped by
    restriction, stay silent when nothing is filtered, and surface reasons on error."""
    selected = module.select_cases(("document", "website-replies", "turn-end-check"))

    module.prepare(
        selected,
        {"head": tmp_path / "arm"},
        tmp_path / "scratch-mixed",
        ("claude-code", "antigravity"),
        ("leaf",),
        tmp_path / "samples",
    )
    mixed_out = capsys.readouterr().out
    assert "selected (2): document, turn-end-check" in mixed_out
    assert (
        "skipped on antigravity (harnesses: claude-code): turn-end-check" in mixed_out
    )
    assert "excluded (harnesses: codex): website-replies" in mixed_out

    module.prepare(
        module.select_cases(("document",)),
        {"head": tmp_path / "arm"},
        tmp_path / "scratch-clean",
        ("antigravity",),
        ("leaf",),
        tmp_path / "samples",
    )
    assert capsys.readouterr().out == ""

    with pytest.raises(click.BadParameter) as failure:
        module.prepare(
            module.select_cases(("website-replies", "turn-end-check")),
            {"head": tmp_path / "arm"},
            tmp_path / "scratch-none",
            ("antigravity",),
            ("leaf",),
            tmp_path / "samples",
        )
    message = str(failure.value)
    assert "excluded (harnesses: claude-code): turn-end-check" in message
    assert "excluded (harnesses: codex): website-replies" in message


def test_website_eval_scrubs_all_ambient_api_keys(tmp_path, monkeypatch):
    """`website_eval` shares `arms.scrub_api_keys` (including `GEMINI_API_KEY`)."""
    from contextlib import contextmanager

    from leaf_dev import website_eval

    for key in (*arms.API_KEY_VARIABLES, "UV_PROJECT_ENVIRONMENT", "VIRTUAL_ENV"):
        monkeypatch.setenv(key, f"ambient-{key}")

    captured_envs: list[dict[str, str]] = []
    payload = tmp_path / "payload"
    (payload / "worker").mkdir(parents=True)
    (payload / "worker" / "codex-config.toml").write_text("")
    (payload / "server" / "agents" / "inference").mkdir(parents=True)
    (payload / "server" / "agents" / "inference" / "types.ts").write_text(
        'export const CODEX_MODEL = "gpt-6-luna";\n'
    )
    work = tmp_path / "work"
    work.mkdir()

    def fake_build_source(_payload, _state, _source, page, *_args, **_kwargs):
        page.mkdir(parents=True, exist_ok=True)
        (page / "index.html").write_text("<html></html>")

    @contextmanager
    def fake_serving(_command, _output, _ready, _patience, *, env, **_kwargs):
        captured_envs.append(env)
        yield "http://127.0.0.1:1234"

    monkeypatch.setattr(website_eval, "build_source", fake_build_source)
    monkeypatch.setattr(website_eval, "codex_home", lambda dest, *args, **kwargs: dest)
    monkeypatch.setattr(website_eval, "codex_program", lambda: Path("/usr/bin/true"))
    monkeypatch.setattr(
        website_eval,
        "install_codex_plugin",
        lambda *args, env, **kwargs: captured_envs.append(env),
    )
    monkeypatch.setattr(website_eval, "serving", fake_serving)
    monkeypatch.setattr(website_eval, "post", lambda *args, **kwargs: "event-1")
    monkeypatch.setattr(website_eval, "_start_turn", lambda *args, **kwargs: None)
    monkeypatch.setattr(
        website_eval,
        "read_observations",
        lambda _page: [
            {
                "type": "turn_following_ended",
                "eventId": "event-1",
                "turnId": "t1",
                "completed": True,
            },
            {
                "type": "turn_stream_completed",
                "eventId": "event-1",
                "turnId": "t1",
                "status": "completed",
            },
        ],
    )
    monkeypatch.setattr(website_eval, "read_events", lambda _page: [])
    monkeypatch.setattr(website_eval, "copy_page_logs", lambda *args, **kwargs: None)

    website_eval.execute_scenario("question", payload, work)
    assert len(captured_envs) == 2
    for env in captured_envs:
        assert not (
            {*arms.API_KEY_VARIABLES, "UV_PROJECT_ENVIRONMENT", "VIRTUAL_ENV"}
            & set(env)
        )


def test_arrangement_comment_answer_reads_folded_and_wordless_replies(
    page_dir, tmp_path
):
    """`comment_answer` returns edited reply text and handles `no_reply` and emoji."""
    from interact_support import append_command, stamp_version

    from leaf_dev import ROOT, arrangement_eval, eval_pages

    stamp_version(page_dir)
    sample = tmp_path / "sample"
    sample.mkdir()
    run = eval_pages.Run("document", ROOT, sample, tmp_path / "shots")

    asked = append_command(
        page_dir, {"kind": "comment", "author": "user", "revision": 1, "text": "Scope?"}
    )
    reply = append_command(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Agent",
            "parent": asked["id"],
            "responds": asked["id"],
            "title": "Scope?",
            "text": "blank  text",
        },
    )
    append_command(
        page_dir,
        {
            "kind": "edit",
            "author": "agent",
            "agent": "Agent",
            "session": "test-session",
            "message": reply["id"],
            "text": "`finance-ops pages`",
        },
    )
    run.record("comment", {"event": asked["id"]})
    assert arrangement_eval.comment_answer(run, "ignored", page_dir) == (
        "Scope?\n`finance-ops pages`"
    )

    quiet = append_command(
        page_dir, {"kind": "comment", "author": "user", "revision": 1, "text": "Thanks"}
    )
    append_command(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Agent",
            "parent": quiet["id"],
            "responds": quiet["id"],
            "no_reply": True,
        },
    )
    run.record("comment", {"event": quiet["id"]})
    assert arrangement_eval.comment_answer(run, "ignored", page_dir) == ""

    reacted = append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Looks good"},
    )
    append_command(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Agent",
            "parent": reacted["id"],
            "responds": reacted["id"],
            "title": "Looks good",
            "emoji": "👍",
        },
    )
    run.record("comment", {"event": reacted["id"]})
    assert arrangement_eval.comment_answer(run, "ignored", page_dir) == "Looks good\n👍"

    html_run = eval_pages.Run(
        "document", ROOT, tmp_path / "html", tmp_path / "shots", condition="html"
    )
    assert arrangement_eval.comment_answer(html_run, "chat reply", page_dir) == (
        "chat reply"
    )


def test_arrangement_execute_scenario_reads_later_phase_reply_edit(
    page_dir, tmp_path, monkeypatch
):
    """A Leaf reply edited after phase 3 reaches the brief; HTML keeps phase 3's chat."""
    from interact_support import append_command, stamp_version

    from leaf_dev import ROOT, arrangement_eval

    stamp_version(page_dir)

    def fake_author(run, _cwd):
        (run.directory / "stream.jsonl").write_text(
            "".join(
                json.dumps({"type": "eval_phase", "phase": phase})
                + "\n"
                + json.dumps(
                    {
                        "type": "result",
                        "result": f"chat phase {phase}",
                        "is_error": False,
                    }
                )
                + "\n"
                for phase in (1, 2, 3, 4)
            )
        )
        if not run.leaf_condition:
            for phase in (1, 2, 3, 4):
                dest = run.directory / f"page-phase{phase}"
                dest.mkdir()
                (dest / "index.html").write_text(f"<p>phase {phase}</p>")
            return
        source = tmp_path / f"live-{run.condition}"
        shutil.copytree(page_dir, source)
        for phase in (1, 2):
            shutil.copytree(source, run.directory / f"page-phase{phase}")
        asked = append_command(
            source,
            {"kind": "comment", "author": "user", "revision": 1, "text": "Scope?"},
        )
        run.record("comment", {"event": asked["id"]})
        reply = append_command(
            source,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Agent",
                "parent": asked["id"],
                "responds": asked["id"],
                "title": "Scope?",
                "text": "unedited",
            },
        )
        shutil.copytree(source, run.directory / "page-phase3")
        append_command(
            source,
            {
                "kind": "edit",
                "author": "agent",
                "agent": "Agent",
                "session": "test-session",
                "message": reply["id"],
                "text": "edited in phase 4",
            },
        )
        shutil.copytree(source, run.directory / "page-phase4")

    monkeypatch.setattr(arrangement_eval, "author", fake_author)
    monkeypatch.setattr(arrangement_eval, "capture", lambda _run: {})

    leaf_work = tmp_path / "leaf-work"
    leaf_work.mkdir()
    leaf_result = arrangement_eval.execute_scenario(
        "document", ROOT, leaf_work, shots=tmp_path / "shots", condition="leaf"
    )
    assert "error" not in leaf_result, leaf_result.get("error")
    assert "edited in phase 4" in leaf_result["output"]
    assert "unedited" not in leaf_result["output"]

    html_work = tmp_path / "html-work"
    html_work.mkdir()
    html_result = arrangement_eval.execute_scenario(
        "document", ROOT, html_work, shots=tmp_path / "shots", condition="html"
    )
    assert "error" not in html_result, html_result.get("error")
    assert "<answer>\nchat phase 3\n</answer>" in html_result["output"]


def test_delivery_eval_reads_edited_and_wordless_replies(
    page_dir, tmp_path, monkeypatch
):
    """`delivery_eval` reads folded edited text and handles `no_reply` and emoji."""
    from contextlib import contextmanager

    from interact_support import append_command, stamp_version

    from leaf_dev import ROOT, delivery_eval

    stamp_version(page_dir)
    work = tmp_path / "work"
    work.mkdir()
    scratch_dir = tmp_path / "scratch"
    scratch_dir.mkdir()
    page = scratch_dir / "page"

    @contextmanager
    def fake_scratch():
        yield scratch_dir

    class FakeSession:
        url, running, answered, heard = "http://127.0.0.1:1/", False, 1, -10.0

        def __init__(self, *_args, **_kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

        def records(self, **_kwargs):
            yield from ({}, {}, {}, {})

        def note(self, _record):
            pass

    answers = [
        ({"text": "unedited"}, "edited delivery answer"),
        ({"no_reply": True}, None),
        ({"emoji": "👍"}, None),
    ]
    count = 0

    def fake_post(_self, payload):
        nonlocal count
        comment = append_command(
            page,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": payload["text"],
            },
        )
        fields, edited = answers[count]
        count += 1
        reply = append_command(
            page,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Agent",
                "parent": comment["id"],
                "responds": comment["id"],
                **fields,
            },
        )
        if edited is not None:
            append_command(
                page,
                {
                    "kind": "edit",
                    "author": "agent",
                    "agent": "Agent",
                    "session": "test-session",
                    "message": reply["id"],
                    "text": edited,
                },
            )
        return comment

    monkeypatch.setattr(delivery_eval, "scratch", fake_scratch)
    monkeypatch.setattr(
        delivery_eval, "prepare", lambda _p, _s, dst: shutil.copytree(page_dir, dst)
    )
    monkeypatch.setattr(delivery_eval, "LiveChild", lambda *a, **kw: None)
    monkeypatch.setattr(delivery_eval, "LiveSession", FakeSession)
    monkeypatch.setattr(
        delivery_eval,
        "PageClient",
        type("FakeClient", (), {"__init__": lambda self, _u: None, "post": fake_post}),
    )
    monkeypatch.setattr(delivery_eval, "run_leaf", lambda *a, **kw: None)
    monkeypatch.setattr(
        delivery_eval,
        "comments",
        lambda _case: [
            {"name": str(i + 1), "text": f"m{i}", "injection": "idle"} for i in range(3)
        ],
    )
    monkeypatch.setattr(delivery_eval.time, "monotonic", lambda: 0.0)
    monkeypatch.setattr(
        delivery_eval, "capture_measurements", lambda *_a: {"samples": []}
    )
    (work / "stream.jsonl").write_text(
        json.dumps(
            {
                "type": "result",
                "is_error": False,
                "model": "gpt-6.2-sol",
                "usage": {
                    "input_tokens": 1000,
                    "cache_read_input_tokens": 5000,
                    "cache_creation_input_tokens": 0,
                    "output_tokens": 200,
                },
            }
        )
        + "\n"
    )
    delivered = delivery_eval.execute_scenario("idle", ROOT, work)
    assert delivered["cost"] == round((1000 * 2.0 + 5000 * 0.1 + 200 * 10.0) / 1e6, 6)
    assert delivered["tokenUsage"] == {
        "prompt": 6000,
        "completion": 200,
        "cached": 5000,
    }
    assert delivered["metadata"]["texts"]["1"] == "edited delivery answer"
    assert delivered["metadata"]["texts"]["2"] == ""
    assert delivered["metadata"]["texts"]["3"] == "👍"
    assert all(delivered["metadata"]["checks"][f"replied-{i}"] for i in (1, 2, 3))


def test_judge_pages_hides_leaf_session_chrome_via_init_script(tmp_path, monkeypatch):
    import shlex

    from leaf_dev import ROOT, eval_pages
    from leaf_dev.eval_user import COMMAND_LIMIT

    leaf_page, html_page = tmp_path / "leaf", tmp_path / "html"
    arms.run_leaf(
        ROOT,
        tmp_path / "state",
        "page",
        "init",
        "--package",
        "diff",
        str(leaf_page),
        check=True,
    )
    (leaf_page / "index.html").write_text(
        "<!doctype html><html><head><title>L</title></head>"
        '<body><main class="layout-column"><h1 id="h">Hi</h1>'
        '<lf-leaf-icon id="seat"></lf-leaf-icon>'
        '<lf-group id="g"><h2 id="gh">Pick</h2>'
        '<lf-options id="o"><lf-option id="a" label="Alpha">Alpha</lf-option>'
        '<lf-option id="b" label="Beta">Beta</lf-option></lf-options></lf-group>'
        '<lf-diff id="d"><pre>\n'
        "diff --git a/f.py b/f.py\n--- a/f.py\n+++ b/f.py\n@@ -1 +1 @@\n-old\n+new\n"
        "</pre></lf-diff></main></body></html>"
    )
    html_page.mkdir()
    (html_page / "index.html").write_text(
        '<!doctype html><div class="lf-floating-panel">Keep</div>'
        "<lf-leaf-icon>Keep</lf-leaf-icon>"
        '<div class="lf-margin-projection">Keep</div>'
        "<script>const sheet = 1; window.__ok = sheet;</script>"
    )
    pages = {
        "leaf": {"page": leaf_page, "payload": ROOT, "condition": "leaf"},
        "html": {"page": html_page, "payload": ROOT, "condition": "html"},
    }
    read_leaf = (
        "() => new Promise((r) => {"
        " const f = () => {"
        "  const panel = document.querySelector('.lf-floating-panel');"
        "  const icon = document.querySelector('lf-leaf-icon');"
        "  const margin = document.querySelector('.lf-margin-projection');"
        "  const comment = document.querySelector('.lf-group-comment');"
        "  const opt = document.querySelector('lf-option#a');"
        "  const gutter = document.querySelector('lf-diff .lf-gutter');"
        "  const diffComment = document.querySelector('lf-diff .lf-diff-file-comment');"
        "  if (!panel || !icon || !margin || !comment || !opt || !gutter || !diffComment) return 0;"
        "  const disp = (el) => el ? getComputedStyle(el).display : null;"
        "  const gs = getComputedStyle(gutter);"
        "  r({panel: disp(panel), icon: disp(icon), margin: disp(margin),"
        "    comment: disp(comment), opt: disp(opt),"
        "    diffComment: disp(diffComment),"
        "    gutterDisplay: gs.display, gutterPointer: gs.pointerEvents,"
        "    gutterBefore: getComputedStyle(gutter, '::before').display,"
        "    rail: getComputedStyle(document.documentElement).getPropertyValue('--lf-rail').trim(),"
        "    ok: window.__ok ?? null});"
        "  return 1; };"
        " if (!f()) new MutationObserver((_, o) => f() && o.disconnect())"
        ".observe(document.documentElement, {childList: true, subtree: true}); })"
    )
    read_html = (
        "() => ({panel: getComputedStyle(document.querySelector('.lf-floating-panel')).display,"
        " icon: getComputedStyle(document.querySelector('lf-leaf-icon')).display,"
        " margin: getComputedStyle(document.querySelector('.lf-margin-projection')).display,"
        " ok: window.__ok ?? null})"
    )
    observed: dict = {}

    def fake_agent(cwd, instructions, *_a, env, **_kw):
        cfg = json.loads((cwd / "browser.json").read_text())["browser"]
        observed["cfg"] = cfg
        if "initScript" in cfg:
            assert Path(cfg["initScript"][0]).is_file()
            prefix = "Use this browser CLI: "
            cmd = shlex.split(instructions.splitlines()[1].removeprefix(prefix))
            urls = json.loads(instructions.split("Pages:\n", 1)[1].splitlines()[0])

            def run(*args: str) -> str:
                # A call that fails or hangs records the CLI's output and its
                # daemon's error log, which the temporary directory loses. The
                # record outlives an error from judge_pages' own close-all.
                try:
                    done = subprocess.run(
                        [*cmd, "-s=p", *args],
                        cwd=cwd,
                        env=arms.environment(**env),
                        capture_output=True,
                        text=True,
                        timeout=COMMAND_LIMIT,
                    )
                except subprocess.TimeoutExpired as error:
                    outcome, out, err = "timed out", error.stdout, error.stderr
                else:
                    if not done.returncode:
                        return done.stdout
                    outcome = f"exited {done.returncode}"
                    out, err = done.stdout, done.stderr
                logs = "".join(
                    f"\n{log}:\n{log.read_text(errors='replace')}"
                    for log in sorted((cwd / "daemon").glob("**/*.err"))
                )
                observed["failure"] = (
                    f"browser CLI {args[0]} {outcome}\nstdout: {out!r}\n"
                    f"stderr: {err!r}{logs}"
                )
                raise AssertionError(observed["failure"])

            run("open", urls["leaf"], "--config", str(cwd / "browser.json"))
            out = run("eval", read_leaf).split("### Result\n", 1)[1]
            observed["leaf"] = json.loads(out.split("\n### ", 1)[0])
            run("goto", urls["html"])
            out = run("eval", read_html).split("### Result\n", 1)[1]
            observed["html"] = json.loads(out.split("\n### ", 1)[0])
        raise RuntimeError("probed")

    monkeypatch.setattr(eval_pages, "run_agent", fake_agent)
    for name, hide in (("on", True), ("off", False)):
        res = eval_pages.judge_pages(
            pages, {}, "Check.", {}, tmp_path / name, hide_session_chrome=hide
        )
        assert "failure" not in observed, observed["failure"]
        assert res["error"] == "probed"
    assert observed["leaf"]["panel"] == "none"
    assert observed["leaf"]["icon"] == "none"
    assert observed["leaf"]["margin"] == "none"
    assert observed["leaf"]["comment"] == "none"
    assert observed["leaf"]["opt"] != "none"
    assert observed["leaf"]["diffComment"] == "none"
    assert observed["leaf"]["gutterDisplay"] != "none"
    assert observed["leaf"]["gutterPointer"] == "none"
    assert observed["leaf"]["gutterBefore"] == "none"
    assert observed["leaf"]["rail"] == "0px"
    assert observed["leaf"]["ok"] is None
    assert observed["html"] == {
        "panel": "block",
        "icon": "inline",
        "margin": "block",
        "ok": 1,
    }
    assert "initScript" not in observed["cfg"]


def test_model_pricing_covers_all_pins_and_handles_cache_tiers_and_unknowns():
    """Every pinned author and judge model resolves to list rates; effort and context
    suffixes normalize cleanly; unknown models or incomplete usage stay None."""
    from leaf_dev.arms import JUDGE_MODELS, MODELS, model_prices, price_usage

    for pin in (*MODELS.values(), *JUDGE_MODELS.values()):
        assert model_prices(pin) is not None, f"missing price entry for pinned {pin}"
        cost = price_usage({"input_tokens": 1000, "output_tokens": 100}, pin)
        assert cost is not None and cost > 0

    for variant in (
        "gemini-4-neon-low",
        "gemini-4-neon-medium",
        "gemini-4-neon-high",
        "gemini-4-neon-xhigh",
        "gemini-4-neon-tiered-high",
        "gemini-4-neon-high[1m]",
    ):
        assert model_prices(variant) == model_prices("gemini-4-neon")
    assert model_prices("claude-opus-5-5[1m]") == model_prices("claude-opus-5-5")
    assert model_prices("claude-opus-5-5-max") == model_prices("claude-opus-5-5")
    for extra in ("claude-fable-5-2", "claude-haiku-5-5", "gpt-6-luna"):
        assert model_prices(extra) is not None

    # Matches Claude Code's list-basis total_cost_usd to the micro-dollar (1h cache write).
    assert (
        price_usage(
            {
                "input_tokens": 42,
                "cache_creation_input_tokens": 70929,
                "cache_creation": {
                    "ephemeral_1h_input_tokens": 70929,
                    "ephemeral_5m_input_tokens": 0,
                },
                "cache_read_input_tokens": 1211035,
                "output_tokens": 17703,
            },
            "claude-opus-5-5",
        )
        == 1.163867
    )
    # 5m cache creation fallback when `cache_creation` breakdown is omitted.
    assert (
        price_usage(
            {
                "input_tokens": 1000,
                "cache_creation_input_tokens": 2000,
                "cache_read_input_tokens": 10000,
                "output_tokens": 500,
            },
            "claude-opus-5-5",
        )
        == 0.026
    )
    assert price_usage({"input_tokens": 1000, "output_tokens": 100}, "unknown") is None
    assert price_usage({"input_tokens": 1000, "output_tokens": 100}, None) is None
    assert price_usage({"input_tokens": 1000}, "gpt-6.2-sol") is None
    assert price_usage({}, "claude-opus-5-5") is None


def test_codex_usage_normalization_and_resumed_phase_cost_accounting(tmp_path):
    """Codex splits and clamps cached/write tokens per turn, emits unconditional
    `cache_creation_input_tokens`, and stamps `model`; `resumed()` differences only
    cumulative `total_cost_usd` (guarding 0-cost errors) and preserves incremental
    Codex/Antigravity phase costs."""
    from leaf_dev.eval_codex import CodexChild
    from leaf_dev.traces import resumed, token_usage, trace_summary

    def token_event(total: tuple[int, int, int, int], last: tuple[int, int, int, int]):
        keys = (
            "inputTokens",
            "cachedInputTokens",
            "cacheWriteInputTokens",
            "outputTokens",
        )
        return {
            "method": "thread/tokenUsage/updated",
            "params": {
                "tokenUsage": {
                    "total": dict(zip(keys, total, strict=True)),
                    "last": dict(zip(keys, last, strict=True)),
                }
            },
        }

    child = CodexChild(
        tmp_path,
        "hello",
        stderr=tmp_path / "err.txt",
        limit=60,
        timed_out=tmp_path / "timed-out",
        model="gpt-6.2-sol",
    )
    child.raw = (tmp_path / "err.codex.jsonl").open("w")
    try:

        def run_turn(tid: str, total, last):
            child._hear({"method": "turn/started", "params": {"turn": {"id": tid}}})
            child._hear(token_event(total, last))
            child._hear(
                {
                    "method": "turn/completed",
                    "params": {"turn": {"id": tid, "status": "completed"}},
                }
            )
            records = list(child.queue)
            child.queue.clear()
            return records

        phase1 = run_turn("t1", (11002, 8320, 0, 322), (11002, 8320, 0, 322))
        # Turn 2 continues cumulative thread totals with cache writes and costs LESS
        # than Turn 1 to prove resumed() never subtracts incremental phases.
        phase2 = run_turn("t2", (16002, 12320, 400, 422), (5000, 4000, 400, 100))
        # Turn 3 exercises clamping when cached + write exceeds total input.
        phase3 = run_turn("t3", (16102, 12500, 450, 422), (100, 180, 50, 0))
    finally:
        child.raw.close()

    r1 = next(r for r in phase1 if r["type"] == "result")
    r2 = next(r for r in phase2 if r["type"] == "result")
    r3 = next(r for r in phase3 if r["type"] == "result")
    assert r1["model"] == "gpt-6.2-sol"
    assert r1["usage"] == {
        "input_tokens": 2682,
        "cache_read_input_tokens": 8320,
        "cache_creation_input_tokens": 0,
        "output_tokens": 322,
    }
    assert r2["usage"] == {
        "input_tokens": 600,
        "cache_read_input_tokens": 4000,
        "cache_creation_input_tokens": 400,
        "output_tokens": 100,
    }
    assert r3["usage"] == {
        "input_tokens": 0,
        "cache_read_input_tokens": 100,
        "cache_creation_input_tokens": 0,
        "output_tokens": 0,
    }

    # Combining a 0-write turn and a nonzero-write turn preserves cache_creation_input_tokens.
    combined = trace_summary(phase1 + phase2)
    assert combined["cache_creation_input_tokens"] == 400

    codex_phases = resumed([phase1, phase2])
    expected_p1 = round((2682 * 2.0 + 8320 * 0.1 + 322 * 10.0) / 1e6, 6)
    expected_p2 = round((600 * 2.0 + 400 * 2.5 + 4000 * 0.1 + 100 * 10.0) / 1e6, 6)
    assert expected_p2 < expected_p1
    assert [p["cost_usd"] for p in codex_phases] == [expected_p1, expected_p2]
    assert token_usage(codex_phases, include_total=True) == {
        "prompt": 16002,
        "completion": 422,
        "cached": 12320,
        "total": 16424,
    }

    # Claude Code's cumulative total_cost_usd is differenced across phases; missing
    # results stay None and a 0.0 errored turn never yields negative cost or resets before.
    cc_phases = resumed(
        [
            [{"type": "result", "is_error": False, "total_cost_usd": 1.35}],
            [],
            [{"type": "result", "is_error": True, "total_cost_usd": 0.0}],
            [{"type": "result", "is_error": False, "total_cost_usd": 2.4}],
        ]
    )
    assert [p["cost_usd"] for p in cc_phases] == [1.35, None, 0.0, 1.05]


def test_providers_surface_cost_and_cached_tokens(tmp_path, monkeypatch):
    """`judge_pages` and `arrangement_eval` return `cost` and `tokenUsage.cached`
    (omitting empty `tokenUsage`) across incremental phases."""
    from leaf_dev import ROOT, arrangement_eval, eval_pages

    html_page = tmp_path / "html-page"
    html_page.mkdir()
    (html_page / "index.html").write_text("<!doctype html><p>hi</p>")
    monkeypatch.setattr(eval_pages.subprocess, "run", lambda *_a, **_kw: None)
    monkeypatch.setattr(eval_pages, "shell_executable", lambda: "chrome")

    monkeypatch.setattr(
        eval_pages,
        "run_agent",
        lambda *_a, **_kw: [
            {
                "type": "result",
                "is_error": False,
                "model": "gemini-4-neon-high",
                "structured_output": {"status": "pass", "reason": "ok"},
                "usage": {
                    "input_tokens": 2000,
                    "cache_read_input_tokens": 8000,
                    "cache_creation_input_tokens": 0,
                    "output_tokens": 500,
                },
            }
        ],
    )
    judged = eval_pages.judge_pages(
        {"page": {"page": html_page, "payload": ROOT, "condition": "html"}},
        {"desktop": [1280, 800]},
        "Judge it.",
        {"type": "object"},
        tmp_path / "judge-ev",
        harness="antigravity",
    )
    assert judged["cost"] == round((2000 * 3.0 + 8000 * 0.15 + 500 * 15.0) / 1e6, 6)
    assert judged["tokenUsage"] == {
        "prompt": 10000,
        "completion": 500,
        "cached": 8000,
        "total": 10500,
    }

    # Empty usage omits both `cost` and `tokenUsage`.
    monkeypatch.setattr(
        eval_pages,
        "run_agent",
        lambda *_a, **_kw: [
            {
                "type": "result",
                "is_error": False,
                "structured_output": {"status": "pass", "reason": "ok"},
            }
        ],
    )
    unmeasured = eval_pages.judge_pages(
        {"page": {"page": html_page, "payload": ROOT, "condition": "html"}},
        {"desktop": [1280, 800]},
        "Judge it.",
        {"type": "object"},
        tmp_path / "judge-empty",
        harness="antigravity",
    )
    assert "cost" not in unmeasured and "tokenUsage" not in unmeasured

    def fake_author(run, _cwd):
        (run.directory / "stream.jsonl").write_text(
            "\n".join(
                json.dumps(rec)
                for rec in (
                    {"type": "eval_phase", "phase": 1},
                    {
                        "type": "result",
                        "is_error": False,
                        "model": "gemini-4-neon-medium",
                        "result": "built",
                        "usage": {
                            "input_tokens": 10000,
                            "cache_read_input_tokens": 90000,
                            "cache_creation_input_tokens": 0,
                            "output_tokens": 2000,
                        },
                    },
                    {"type": "eval_phase", "phase": 2},
                    {
                        "type": "result",
                        "is_error": False,
                        "model": "gemini-4-neon-medium",
                        "result": "resized",
                        "usage": {
                            "input_tokens": 4000,
                            "cache_read_input_tokens": 60000,
                            "cache_creation_input_tokens": 0,
                            "output_tokens": 1000,
                        },
                    },
                )
            )
            + "\n"
        )
        for p in (1, 2):
            dest = run.directory / f"page-phase{p}"
            dest.mkdir()
            (dest / "index.html").write_text(f"<p>p{p}</p>")

    monkeypatch.setattr(arrangement_eval, "author", fake_author)
    monkeypatch.setattr(arrangement_eval, "capture", lambda _run: {})
    arr = arrangement_eval.execute_scenario(
        "sidebar-page-at-900px",
        ROOT,
        tmp_path / "arr-work",
        shots=tmp_path / "arr-shots",
        harness="antigravity",
        condition="html",
    )
    expected_p1 = round((10000 * 3.0 + 90000 * 0.15 + 2000 * 15.0) / 1e6, 6)
    expected_p2 = round((4000 * 3.0 + 60000 * 0.15 + 1000 * 15.0) / 1e6, 6)
    assert arr["cost"] == round(expected_p1 + expected_p2, 6)
    assert arr["tokenUsage"] == {
        "prompt": 164000,
        "completion": 3000,
        "cached": 150000,
    }


def test_regrade_preserves_origin_cost_without_double_counting(tmp_path):
    """Passing a `--from` regrade beside its original run keeps origin cost on
    non-phase rows and counts each authored pair once in Visual pairs mean cost."""
    import turbohtml

    from leaf_dev.commands.eval import report as eval_report

    leaf_col, html_col = "antigravity/head", "antigravity/html"

    def write(name: str, providers: list[dict], results: list[dict]) -> Path:
        run_dir = tmp_path / name
        run_dir.mkdir()
        (run_dir / "results.json").write_text(
            json.dumps(
                {"config": {"providers": providers}, "results": {"results": results}}
            )
        )
        return run_dir

    def sample(run_dir: Path, subject: str, col: str, cond: str, cost: float) -> dict:
        slug = f"{subject}-{col.replace('/', '-')}"
        work = run_dir / "samples" / slug
        return {
            "id": f"res-{slug}",
            "provider": {"label": col},
            "testCase": {"description": subject, "metadata": {"case": subject}},
            "response": {
                "output": f"{subject} {col}",
                "cost": cost,
                "metadata": {
                    "work": str(work),
                    "diagnostics": {
                        "subject": subject,
                        "condition": cond,
                        "comparison": {
                            "brief": subject,
                            "phases": {"": "1"},
                            "author_phases": [1],
                            "widths": {"desktop": [1280, 800]},
                        },
                        "phases": {
                            "1": {
                                "page": str(work / "page"),
                                "trace": {"completed": True, "cost_usd": cost},
                            }
                        },
                    },
                },
            },
        }

    orig_dir = tmp_path / "orig"
    orig_leaf_a = sample(orig_dir, "task-a", leaf_col, "leaf", 3.00)
    orig_html_a = sample(orig_dir, "task-a", html_col, "html", 1.00)
    orig_leaf_b = sample(orig_dir, "task-b", leaf_col, "leaf", 1.00)
    orig_html_b = sample(orig_dir, "task-b", html_col, "html", 1.00)
    non_phase = {
        "id": "res-delivery",
        "provider": {"label": leaf_col},
        "testCase": {"description": "delivery", "metadata": {"case": "delivery"}},
        "response": {
            "output": "{}",
            "cost": 0.42,
            "metadata": {
                "work": str(orig_dir / "samples" / "delivery"),
                "diagnostics": {"subject": "delivery", "condition": "leaf"},
            },
        },
    }
    orig = write(
        "orig",
        [
            {
                "label": col,
                "config": {"harness": "antigravity", "model": "m", "condition": cond},
            }
            for col, cond in ((leaf_col, "leaf"), (html_col, "html"))
        ],
        [orig_leaf_a, orig_html_a, orig_leaf_b, orig_html_b, non_phase],
    )

    def regrade_of(entry: dict, col: str, new_id: str) -> dict:
        return {
            "id": new_id,
            "provider": {"label": col},
            "testCase": {
                **entry["testCase"],
                "metadata": {
                    **entry["testCase"]["metadata"],
                    "saved": [
                        {
                            "run": str(orig),
                            "result": entry["id"],
                            "column": col,
                            "sample": Path(entry["response"]["metadata"]["work"]).name,
                        }
                    ],
                },
            },
            # `regrade.replay()` omits top-level `cost`.
            "response": {
                "output": entry["response"]["output"],
                "metadata": entry["response"]["metadata"],
            },
        }

    regraded = write(
        "regraded",
        [{"label": col, "config": {}} for col in (leaf_col, html_col)],
        [
            regrade_of(orig_leaf_a, leaf_col, "re-leaf-a"),
            regrade_of(orig_html_a, html_col, "re-html-a"),
            regrade_of(non_phase, leaf_col, "re-delivery"),
        ],
    )
    page = tmp_path / "report"
    res = CliRunner().invoke(
        eval_report.eval_report, [str(page), str(orig), str(regraded)]
    )
    assert res.exit_code == 0, res.output
    doc = turbohtml.parse((page / "index.html").read_text())
    # Regrading task-a ($3 vs $1) must not skew the 2-pair mean ($2.00 vs $1.00 = 2.00×).
    vp_meta = doc.select_one("#visual-pairs-overview > .report-meta")
    assert vp_meta is not None
    assert "mean cost: Leaf $2.00 vs. Plain HTML $1.00 (2.00×)" in vp_meta.text
    # Non-phase regrade alone still carries its origin cost ($0.42).
    page_re = tmp_path / "report-re"
    res_re = CliRunner().invoke(eval_report.eval_report, [str(page_re), str(regraded)])
    assert res_re.exit_code == 0, res_re.output
    re_doc = turbohtml.parse((page_re / "index.html").read_text())
    assert "$0.42" in [
        td.text.strip() for td in re_doc.select("#overview .sample-cost")
    ]
