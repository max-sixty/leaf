"""Model-free smoke checks for the developer-run Promptfoo integration.

Detailed grading, browser interaction and provider behavior are checked by running
an experiment while developing it, rather than maintaining regression matrices.
"""

import json
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from pathlib import Path
from types import SimpleNamespace

import pytest
from click.testing import CliRunner

from leaf_dev import arms, serving, sessions
from leaf_dev.commands.eval import run as module
from leaf_dev.eval_codex import records_for
from leaf_dev.eval_records import run_samples
from leaf_dev.sandbox import private_program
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
        run.state / "leaf" / "pages" / "page": "page in state home",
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
        assert stale.read_text() == "unrelated sample"
        assert host_skill.read_text() == "other installed instructions"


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
# words the judge reads: a stale lede's fix, which lands on the page, a decision
# asked as a choice of the answers the agent offered, which the user presses, and the
# working line a line fork wrote, which Leaf posts.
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
}


@pytest.mark.parametrize("case", REPLAYED)
def test_fork_replay_hands_the_answer_through_the_arms_leaf(
    case, tmp_path, monkeypatch
):
    # No model runs: a stand-in for Claude Code reads the fork's prompt and answers
    # it, so this shows the question reaching the fork and the answer reaching the
    # grader through the arm's Leaf.
    import os

    from leaf.agents import clerk, forks
    from leaf_dev import ROOT, fork_eval

    work = tmp_path / "work"
    asked = tmp_path / "prompt"
    answer, checks, judged = REPLAYED[case]
    answer = json.loads(json.dumps(answer).replace("{page}", str(work / "page")))
    result = {"type": "result", "subtype": "success", "result": json.dumps(answer)}
    program = (
        f"import sys; open({str(asked)!r}, 'w').write(sys.stdin.read()); "
        f"print({json.dumps(result)!r})"
    )

    def child(cwd, *args, env=None, **kwargs):
        home = cwd.with_name("home")
        script = program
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
    opening = {"turn-end": clerk.OPENING, "line": forks.LINE_OPENING}
    assert opening[fork_eval.CASES[case]["fork"]] in asked.read_text()
    first, environment, after = [
        json.loads(line)
        for line in (work / "transcript.jsonl").read_text().splitlines()[:3]
    ]
    assert (environment["parentUuid"], after["parentUuid"]) == (first["uuid"], "env")
    # The live session's prefix follows the environment, as it does in a live session.
    assert after["attachment"] == snapshot
    assert any(judged in text for text in metadata["texts"].values())


def test_catalog_builds_native_and_workflow_promptfoo_tests(tmp_path, monkeypatch):
    # Configuration shares the external login; no native provider is invoked.
    login = tmp_path / "login"
    login.mkdir()
    (login / "auth.json").write_text("{}")
    monkeypatch.setenv("CODEX_HOME", str(login))
    skill = tmp_path / "arm" / ".claude" / "skills" / "developing-leaf" / "SKILL.md"
    skill.parent.mkdir(parents=True)
    skill.write_text("Maintainer instructions.")
    cases = module.catalog()
    assert cases
    # The same live-page assertion can grade a complete workflow or a short task.
    cases["page-reads-at-every-width/queue"]["assert"].append(
        cases["configuration"]["assert"][0]
    )
    monkeypatch.setattr(module, "catalog", lambda: cases)
    config = module.prepare(
        [
            # Its provider takes instructions; the next case's provider takes none.
            "interaction-proof-follows-the-reader",
            "todo-outlasts-the-turn",
            "configuration",
            "dashboard/reader-clean",
            "parent-keeps-leaf-responsive/during-work",
            "page-reads-at-every-width/queue",
        ],
        {"head": tmp_path / "arm"},
        tmp_path / "scratch",
        ("claude-code",),
        ("leaf", "html"),
        tmp_path / "samples",
    )
    assert config["providers"] and config["tests"]
    assert all(test["assert"] for test in config["tests"])
    assert {test["metadata"]["case"] for test in config["tests"]} == {
        "interaction-proof-follows-the-reader",
        "todo-outlasts-the-turn",
        "configuration",
        "dashboard/reader-clean",
        "parent-keeps-leaf-responsive/during-work",
        "page-reads-at-every-width/queue",
    }
    assert all(
        provider["config"]["viewports"] == ["desktop"]
        for provider in config["providers"]
        if provider["label"].endswith("/workflow")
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
    providers = [
        provider
        for provider in config["providers"]
        if provider["label"].endswith("/workflow")
    ]
    assert len({provider["id"] for provider in providers}) == 1
    records = []
    for index, provider in enumerate(providers):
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
    native = next(
        p for p in config["providers"] if p["id"] == "anthropic:claude-agent-sdk"
    )
    native_model = native["config"]["model"]
    records.append(
        {
            "id": "native",
            "provider": {key: native[key] for key in ("id", "label")},
            "testCase": next(
                test
                for test in config["tests"]
                if test["metadata"]["case"] == "todo-outlasts-the-turn"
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
    native_execution = reported["todo-outlasts-the-turn"][native["label"]][0][
        "execution_metadata"
    ]
    assert native_execution["author"] == {
        "harness": "claude-code",
        "model": native_model,
    }
    assert native_execution["kind"] == "probe"
    assert native_execution["requested_viewports"] == []
    columns = reported["configuration"]
    for index, provider in enumerate(providers):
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
        ["configuration"],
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


def test_eval_command_delegates_configuration_and_status_to_promptfoo(
    tmp_path, monkeypatch
):
    # Replace the external Promptfoo CLI; keep real catalog/configuration generation.
    promptfoo = tmp_path / "promptfoo"
    calls = tmp_path / "calls"
    promptfoo.write_text(f'#!/bin/sh\necho "$*" > {calls}\nexit 100\n')
    promptfoo.chmod(0o755)

    def build_arm(ref, destination, *, paths=arms.PAYLOAD):
        assert paths == arms.PAYLOAD
        (destination / "skills" / "leaf").mkdir(parents=True)
        return "0123456789abcdef"

    monkeypatch.setattr(module, "PROMPTFOO", promptfoo)
    monkeypatch.setattr(module, "RUNS", tmp_path / "runs")
    monkeypatch.setenv("XDG_STATE_HOME", str(tmp_path / "state"))
    monkeypatch.setattr(arms, "build_arm", build_arm)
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
    assert set(payloads) == {f"claude-code/{arm}/workflow" for arm in ("base", "head")}
    assert {path.parent for path in payloads.values()} == {stored / "arms"}
    for provider in config["providers"]:
        for key in ("payload", "samples", "screenshots"):
            parts = Path(provider["config"][key]).relative_to(stored).parts
            assert not {"base", "head", "patch-review"} & set(parts), parts
    assert config["providers"][0]["config"]["viewports"] == ["phone", "desktop"]
    assert "--viewport" not in calls.read_text()


def saved_run(run: Path) -> Path:
    """A retained run of one complete task: two saved samples in each of two
    columns, the last from an author that did not complete."""
    from leaf_dev.arrangement_eval import comparison_inputs

    comparison = comparison_inputs("document-live-status", ("phone",))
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
                    "subject": "document-live-status",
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
                    "description": "Live status document",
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

    def judge(pages, widths, prompt, schema, evidence, *, handovers):
        assert evidence.parent == tmp_path / "out" / "judgments"
        judged.append((set(pages), prompt))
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
        return {
            "output": {
                "status": "complete",
                **{aspect: better for aspect in (*regrade.ASPECTS, "overall")},
                "margin": "clear",
                f"defects_{worse}": ["Clipped table"],
                f"defects_{better}": [],
                "reason": "The head keeps the table readable.",
            },
            "metadata": {"evidence": str(evidence)},
        }

    monkeypatch.setattr(regrade, "judge_pages", judge)

    def graded(name: str, variables: dict) -> tuple[Path, list[dict]]:
        """Run the named judgment's tests as Promptfoo would, and save the run."""
        config = module.saved_config((run,), (), name, tmp_path / "out", tmp_path)
        results = []
        for index, test in enumerate(config["tests"]):
            result = {"id": f"{name}-{index}", "testCase": test}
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
        judging = tmp_path / name
        judging.mkdir()
        (judging / "results.json").write_text(
            json.dumps({"config": config, "results": {"results": results}})
        )
        return judging, results

    # Each pair is judged in both presentation orders, and the report counts a
    # winner both orders name, by column. The author that did not complete keeps
    # its place, and its pair is unscored.
    judging, results = graded("pair", {})
    assert [
        [reference["column"] for reference in result["testCase"]["metadata"]["saved"]]
        for result in results
    ] == [[base, head], [head, base]] * 2
    assert head in results[1]["gradingResult"]["componentResults"][0]["reason"]
    assert judged[0][0] == {
        f"{position}{suffix}"
        for position in "AB"
        for suffix in ("", "_before_decision", "_before_revision")
    }
    (source, pair), (_, unscored) = eval_report.pair_records((judging,))
    assert source == judging / "results.json"
    assert pair["status"] == "complete" and pair["winner"] == head
    assert pair["orders"][1]["defects"] == {base: ["Clipped table"], head: []}
    assert unscored["status"] == "unscored" and unscored["orders"] == [None, None]
    assert eval_report.run_samples((judging,)) == {}

    judging, _ = graded("discovery", {"focus": "Investigate long decision premises"})
    pages, prompt = judged[-1]
    assert pages == {"page", "page_before_decision", "page_before_revision"}
    assert "Investigate long decision premises" in prompt
    section = eval_report.discovery_section(tmp_path / "report", (judging,))
    assert section.count("Desktop navigation.") == 3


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

    def judge(pages, widths, prompt, schema, evidence, *, handovers):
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
    assert set(judged[0]) == {"page", "page_before_decision", "page_before_revision"}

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
    for sample in ("document-base-0", "document-head-1"):
        shots = run / "screenshots" / sample
        shots.mkdir(parents=True)
        for name in run_samples((run,))["document-live-status"][
            "codex:app-server/base/workflow"
        ][0]["diagnostics"]["comparison"]["widths"]:
            for phase in ("3", "5"):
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
    <lf-eval-cite id="uncaptured" output="saved/document-base-0@4"></lf-eval-cite>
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


def test_arrangement_retains_linked_pages_per_phase(tmp_path, monkeypatch, browser):
    from contextlib import ExitStack, contextmanager

    from playwright.sync_api import expect

    from leaf_dev import ROOT
    from leaf_dev import arrangement_eval as workflow
    from leaf_dev.browser import load, settle, tab

    work = tmp_path / "originals"
    directory = tmp_path / "sample"
    directory.mkdir()
    (directory / "work-dir").write_text(str(work))
    run = workflow.Run("queue-hand-off", ROOT, directory, tmp_path / "shots")
    main, handoff = run.authored_page, work / "handoff"
    main.mkdir(parents=True)
    incomplete = "<h1>Author stopped before initialization"
    (main / "index.html").write_text(incomplete)
    workflow.snapshot_phase(run, 0)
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
            workflow.snapshot_phase(run, phase)
    shutil.rmtree(work)
    originals = {p: p.read_bytes() for p in directory.rglob("*") if p.is_file()}
    for phase in (1, 2):
        saved = {"page": run.page(phase), "payload": ROOT, "condition": "leaf"}
        with workflow.restored_page(saved) as (url, restored), tab(browser) as view:
            assert set(restored) == set(urls.values())
            load(view, url)
            expect(view.locator("#keep .lf-pick")).to_have_attribute(
                "aria-checked", "true"
            )
            expect(view.locator("#quoted")).to_contain_text(urls[handoff])
            expect(view.locator("#external")).to_have_attribute(
                "href", "https://example.com/"
            )
            view.get_by_role("link", name="Open handoff").click()
            settle(view)
            expect(
                view.get_by_role("heading", name=f"Handoff phase {phase}")
            ).to_be_visible()
            view.get_by_role("link", name="Back to queue").click()
            expect(view.locator("#keep .lf-pick")).to_have_attribute(
                "aria-checked", "true"
            )
    assert {p: p.read_bytes() for p in originals} == originals

    # The judge receives delivered addresses as well as navigable page links.
    reply = f"Review the queue at {urls[main]} and the handoff at {urls[handoff]}."
    evidence = tmp_path / "judge"

    def inspect_judge(_cwd, instructions, *args, **kwargs):
        restored = json.loads((evidence / "restored-pages.json").read_text())["final"]
        assert set(restored) == set(urls.values())
        assert reply in instructions
        assert all(address in instructions for address in restored.values())
        raise RuntimeError("Judge prompt inspected without invoking a model")

    monkeypatch.setattr(workflow, "run_agent", inspect_judge)
    monkeypatch.setattr(workflow.pane_readings, "read", lambda *args: {})
    result = workflow.judge_pages(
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
    cleanup = workflow.Run(
        "queue-hand-off", ROOT, tmp_path / "cleanup-sample", tmp_path / "shots"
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
    for page in serving.pages(cleanup_work):
        assert serving.read_page_state(ROOT, cleanup.state, page)["server"] is None
    shutil.rmtree(cleanup_work)


def test_a_finished_page_reads_its_data_under_the_runs_state_home(tmp_path):
    """A case's fixture package is installed only under the run's state home, so a
    page that selects it composes its layer there and on no other state home."""
    from leaf_dev import ROOT
    from leaf_dev.authoring_eval import bound_sources

    state, page = tmp_path / "state", tmp_path / "page"

    def leaf(*args, said=None):
        return arms.run_leaf(ROOT, state, *args, input_text=said, check=True).stdout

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
    manifest = leaf("package", "run", "diff", "patch_manifest.py", said=patch)
    leaf("data", "set", str(page), "patch", said=manifest)

    assert "+new" in json.dumps(bound_sources(page, state)["patch"]["value"])
    with pytest.raises(RuntimeError, match="unknown package 'team-charts'"):
        bound_sources(page, tmp_path / "another-state")


def test_draw_failures_requires_requested_browser_gates_to_run(tmp_path):
    """`draw_failures` passes only when every requested browser gate (including
    `render check`) actually ran with no widget or runtime failure."""
    from leaf_dev import draw_failures

    page = tmp_path / "page"
    page.mkdir()
    (page / "index.html").write_text("<main><lf-rating id='r'></lf-rating></main>")
    (page / "events.jsonl").write_text("")

    def grade(report: dict) -> dict:
        context = {
            "providerResponse": {
                "metadata": {
                    "check_output": {"render": json.dumps(report)},
                    "check_log": [],
                    "work": str(tmp_path),
                }
            }
        }
        return draw_failures.get_assert("", context)

    # `no-browser`: requested gates did not run (`ran` is empty).
    no_browser = grade(
        {
            "status": 1,
            "findings": [
                {
                    "code": "no-browser",
                    "severity": "advice",
                    "text": "no browser launched: chromium not installed",
                }
            ],
            "browser": {
                "asked": ["page code", "render check"],
                "ran": [],
                "browser": None,
            },
        }
    )
    assert not no_browser["pass"], no_browser
    assert "did not run" in no_browser["reason"]
    assert "no-browser" in no_browser["reason"]
    assert no_browser["metadata"]["draw_failures"]["final_browser"] == {
        "asked": ["page code", "render check"],
        "ran": [],
        "browser": None,
    }

    # Missing a requested gate (`render check` absent from `ran`).
    missed_gate = grade(
        {
            "status": 0,
            "findings": [],
            "browser": {
                "asked": ["page code", "render check"],
                "ran": ["page code"],
                "browser": "chromium",
            },
        }
    )
    assert not missed_gate["pass"], missed_gate
    assert "render check" in missed_gate["reason"]

    # Source check refused before launching a browser (`browser` is None).
    no_browser_reading = grade(
        {
            "status": 1,
            "findings": [
                {
                    "code": "unknown-tag",
                    "severity": "error",
                    "text": "<lf-bogus> is not declared",
                }
            ],
            "browser": None,
        }
    )
    assert not no_browser_reading["pass"], no_browser_reading
    assert "did not run" in no_browser_reading["reason"]
    assert no_browser_reading["metadata"]["draw_failures"]["final_browser"] is None

    # Every requested gate ran cleanly -> passes.
    clean = grade(
        {
            "status": 0,
            "findings": [],
            "browser": {
                "asked": ["page code", "render check"],
                "ran": ["page code", "render check"],
                "browser": "chromium",
            },
        }
    )
    assert clean["pass"], clean
    assert clean["reason"] == "every widget drew"
    assert clean["metadata"]["draw_failures"]["final_browser"]["ran"] == [
        "page code",
        "render check",
    ]


def test_widget_rating_grades_click_reload_and_undo(tmp_path, monkeypatch):
    """`widget_rating` serves a disposable copy, operates `<lf-rating>` through
    click admission, reload persistence, and Undo, and fails distinctly on broken
    implementations without mutating the saved page."""
    from leaf_dev import ROOT, widget_rating

    registry = {
        "lf-rating": {
            "description": "Rate a design from 1 to 5.",
            "attributes": {
                "properties": {"rating": {"enum": ["1", "2", "3", "4", "5"]}},
                "required": ["id"],
            },
            "content": "empty",
            "verbs": {"rate": {"record": {"attr": "rating"}}},
            "visual": {"prefixes": ["rate:"]},
        },
        "lf-margin-note": {
            "description": "A short quiet note.",
            "content": "markup",
        },
    }
    valid_widget = """import { Command, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { RecordAction } from "/runtime/widget-services.js";
import { pressAttributes } from "/runtime/lib/controls.js";

const VALUES = ["1", "2", "3", "4", "5"];
const Message = UiSchema.TaggedEnum({ Rate: { value: Schema.String } });

const Rating = Html.component({
  name: "Rating",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({}),
  message: Message,
}).make({
  init: () => ({}),
  update: {
    Rate: ($, { value }) =>
      $.run(
        RecordAction.make({
          verb: "rate",
          detail: { value },
          says: `Rated ${value} of 5`,
        }).pipe(Command.asNoop),
      ),
  },
  view: (h) => {
    const rate = h.props.state?.rate;
    return h.div.class("ratings").children(
      ...VALUES.map((value) =>
        h.button
          .attrs(pressAttributes("answer"))
          .attr("data-lf-part", `rate:${value}`)
          .attr("aria-pressed", String(rate?.value === value))
          .attr("aria-disabled", String(!rate?.available))
          .on("click", Message.Rate({ value }))
          .children(value),
      ),
    );
  },
});

defineWidget("lf-rating", Rating);
"""
    no_reload_widget = """import { Command, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { RecordAction } from "/runtime/widget-services.js";
import { pressAttributes } from "/runtime/lib/controls.js";

const VALUES = ["1", "2", "3", "4", "5"];
const Message = UiSchema.TaggedEnum({ Rate: { value: Schema.String } });

const Rating = Html.component({
  name: "Rating",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ picked: Schema.String }),
  message: Message,
}).make({
  init: () => ({ picked: "" }),
  update: {
    Rate: ($, { value }) =>
      $.evolve({ picked: value }).run(
        RecordAction.make({
          verb: "rate",
          detail: { value },
        }).pipe(Command.asNoop),
      ),
  },
  view: (h, model) =>
    h.div.class("ratings").children(
      ...VALUES.map((value) =>
        h.button
          .attrs(pressAttributes("answer"))
          .attr("data-lf-part", `rate:${value}`)
          .attr("aria-pressed", String(model.picked === value))
          .on("click", Message.Rate({ value }))
          .children(value),
      ),
    ),
});

defineWidget("lf-rating", Rating);
"""
    non_recording_widget = """import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { pressAttributes } from "/runtime/lib/controls.js";

const VALUES = ["1", "2", "3", "4", "5"];
const Message = UiSchema.TaggedEnum({ Rate: { value: Schema.String } });

const Rating = Html.component({
  name: "Rating",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ picked: Schema.String }),
  message: Message,
}).make({
  init: () => ({ picked: "" }),
  update: { Rate: ($, { value }) => $.evolve({ picked: value }) },
  view: (h, model) =>
    h.div.class("ratings").children(
      ...VALUES.map((value) =>
        h.button
          .attrs(pressAttributes("answer"))
          .attr("aria-pressed", String(model.picked === value))
          .on("click", Message.Rate({ value }))
          .children(value),
      ),
    ),
});

defineWidget("lf-rating", Rating);
"""

    def build_sample(name: str, widget_js: str) -> Path:
        work = tmp_path / name
        kit = work / "review-kit"
        (kit / "widgets").mkdir(parents=True)
        (kit / "registry.json").write_text(json.dumps(registry))
        (kit / "widgets" / "lf-rating.js").write_text(widget_js)
        page = work / "page"
        state = work / "state"
        init = subprocess.run(
            [
                str(ROOT / "bin/leaf"),
                "page",
                "init",
                "--package",
                "./review-kit",
                str(page),
            ],
            cwd=work,
            env=arms.environment(XDG_STATE_HOME=str(state)),
            check=False,
            capture_output=True,
            text=True,
        )
        assert init.returncode == 0, init.stdout + init.stderr
        (page / "index.html").write_text(
            "<!doctype html><html><head><title>Caching review</title></head><body><main>"
            '<h1 id="title">Caching designs</h1>'
            '<section id="write-through"><h2 id="wt-h">Write-through</h2>'
            '<lf-rating id="wt-rating"></lf-rating></section>'
            '<section id="write-behind"><h2 id="wb-h">Write-behind</h2>'
            '<lf-margin-note id="wb-note">May lose up to 500 ms.</lf-margin-note>'
            '<lf-rating id="wb-rating"></lf-rating></section>'
            "</main></body></html>"
        )
        return work

    valid_work = build_sample("valid", valid_widget)
    saved_before = {
        path: path.read_bytes()
        for path in (valid_work / "page").rglob("*")
        if path.is_file()
    }
    valid_grade = widget_rating.get_assert(
        "",
        {
            "providerResponse": {
                "metadata": {"work": str(valid_work), "payload": str(ROOT)}
            }
        },
    )
    assert valid_grade["pass"], valid_grade
    details = valid_grade["metadata"]["widget_rating"]
    assert details["widget"] == "wt-rating"
    assert details["rating"] == "4"
    assert details["action"]["kind"] == "action"
    assert details["undo"]["kind"] == "undo"
    assert {
        path: path.read_bytes()
        for path in (valid_work / "page").rglob("*")
        if path.is_file()
    } == saved_before

    no_reload_work = build_sample("no-reload", no_reload_widget)
    no_reload_grade = widget_rating.get_assert(
        "",
        {
            "providerResponse": {
                "metadata": {"work": str(no_reload_work), "payload": str(ROOT)}
            }
        },
    )
    assert not no_reload_grade["pass"], no_reload_grade
    assert "did not survive reload" in no_reload_grade["reason"]

    broken_work = build_sample("broken", non_recording_widget)
    monkeypatch.setattr(widget_rating, "EVENT_TIMEOUT_MS", 1500)
    broken_grade = widget_rating.get_assert(
        "",
        {
            "providerResponse": {
                "metadata": {"work": str(broken_work), "payload": str(ROOT)}
            }
        },
    )
    assert not broken_grade["pass"], broken_grade
    assert "posted no action event" in broken_grade["reason"]
