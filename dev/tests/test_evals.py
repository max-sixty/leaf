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

import psutil
import pytest
from click.testing import CliRunner

from leaf_dev import arms, serving, sessions
from leaf_dev.commands.eval import run as module
from leaf_dev.page_fixtures import leaf_subprocess
from leaf_dev.sandbox import (
    linux_sandbox,
    private_program,
    sandboxed_browser,
)
from leaf_dev.sessions import LiveSession

from ._support import append_event, leaf_page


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


def test_scenario_provider_dispatches_case_to_executor(tmp_path, monkeypatch):
    """Promptfoo reaches an eval's executor through `scenario_provider.call_api`."""
    from leaf_dev import reader_eval, scenario_provider

    login = tmp_path / "login"
    login.mkdir()
    (login / "auth.json").write_text("{}")
    monkeypatch.setenv("CODEX_HOME", str(login))
    config = module.prepare(
        module.select_cases(("dashboard/reader-clean",)),
        {"head": tmp_path / "head"},
        tmp_path / "scratch",
        ("codex",),
        ("leaf",),
        tmp_path / "samples",
    )
    (test_case,) = config["tests"]
    (provider,) = config["providers"]
    called: list[str] = []

    def stub_reader(case, payload, work, *, shots, condition="leaf"):
        called.append(case)
        return {"output": "ok", "metadata": {"checks": {"completed": True}}}

    monkeypatch.setattr(reader_eval, "execute_scenario", stub_reader)
    response = scenario_provider.call_api(
        "dashboard/reader-clean",
        {"config": provider["config"]},
        {"test": test_case},
    )
    assert response["output"] == "ok" and called == ["clean"]
    assert Path(response["metadata"]["work"]).parent == tmp_path / "samples"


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


# One stand-in case for each fork kind (`turn-end` and `line`): a decision asked as
# choices on the page, and a progress line Leaf posts.
REPLAYED = {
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
    assert any(judged in text for text in metadata["texts"].values())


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
    (run,) = (tmp_path / "runs").iterdir()
    stored = run.resolve()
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


def saved_run(run: Path) -> Path:
    """A retained run of one complete task: two saved samples in each of two
    columns, the last from an author that did not complete."""
    from leaf_dev.arrangement_eval import comparison_inputs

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

    def graded(name: str, variables: dict) -> tuple[Path, list[dict]]:
        """Run the named judgment's tests as Promptfoo would, and save the run."""
        config = module.saved_config(
            (run,), (), name, tmp_path / "out", tmp_path / f"{name}-scratch"
        )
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
    assert head in results[1]["gradingResult"]["componentResults"][0]["reason"]
    assert judged[0][0] == {
        f"{position}{suffix}"
        for position in "AB"
        for suffix in ("", "_before_decision")
    }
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

    judging, _ = graded("discovery", {"focus": "Investigate long decision premises"})
    pages, prompt = judged[-1]
    assert pages == {"page", "page_before_decision"}
    assert "Investigate long decision premises" in prompt
    section = eval_report.discovery_section(tmp_path / "report", (judging,))
    assert section.count("Desktop navigation.") == 3


def test_authoring_judge_grades_a_sample_on_its_saved_pages(tmp_path, monkeypatch):
    """Only the live judge is replaced: a case's quality assertion hands it the
    sample's saved pages under the names every judge reads, with the case's rubric
    and the author's answer, and returns its grade."""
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
    passed = regrade.authoring(
        sample["output"],
        {"providerResponse": sample, "config": assertion["config"]},
    )
    assert passed["pass"] and passed["metadata"]["authoring_grade"]["status"] == "pass"
    assert set(judged[0]) == {"page", "page_before_decision"}


def test_arrangement_retains_linked_pages_per_phase(tmp_path, monkeypatch, browser):
    from contextlib import ExitStack

    from playwright.sync_api import expect

    from leaf_dev import ROOT, eval_pages
    from leaf_dev.browser import load, settle, tab

    work = tmp_path / "originals"
    directory = tmp_path / "sample"
    directory.mkdir()
    (directory / "work-dir").write_text(str(work))
    run = eval_pages.Run("queue", ROOT, directory, tmp_path / "shots")
    main, handoff = run.authored_page, work / "handoff"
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
        (handoff / "index.html").write_text(
            "<!doctype html><html><head><title>Handoff</title></head><body><main>"
            '<h1 id="result">Handoff phase 1</h1>'
            f'<a href="{urls[main]}">Back to queue</a></main></body></html>'
        )
        eval_pages.snapshot_phase(run, 1)
    shutil.rmtree(work)
    originals = {p: p.read_bytes() for p in directory.rglob("*") if p.is_file()}
    saved = {"page": run.page(1), "payload": ROOT, "condition": "leaf"}
    with eval_pages.restored_page(saved) as (url, restored), tab(browser) as view:
        assert set(restored) == set(urls.values())
        load(view, url)
        expect(view.locator("#keep .lf-pick")).to_have_attribute("aria-checked", "true")
        expect(view.locator("#quoted")).to_contain_text(urls[handoff])
        expect(view.locator("#external")).to_have_attribute(
            "href", "https://example.com/"
        )
        with view.expect_popup() as popup:
            view.get_by_role("link", name="Open handoff").click()
        handoff_view = popup.value
        settle(handoff_view)
        expect(
            handoff_view.get_by_role("heading", name="Handoff phase 1")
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
                "page": run.page(1),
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


@pytest.mark.parametrize(
    ("notes", "delivered", "errors"),
    [
        ([{"type": "eval_received"}], True, False),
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


def test_control_legibility_captures_real_views_from_live_dom(tmp_path):
    """Control-legibility captures real rendered Leaf views and live accessibility-tree
    names."""
    experiment = Path(__file__).resolve().parents[2] / "evals" / "control-legibility"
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


def test_website_eval_scrubs_all_ambient_api_keys(tmp_path, monkeypatch):
    """`website_eval` shares `arms.scrub_api_keys` (including `GEMINI_API_KEY`) and
    returns graded turn metadata."""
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

    result = website_eval.execute_scenario("question", payload, work)
    assert result["metadata"]["model"] == "gpt-6-luna"
    assert result["metadata"]["checks"] == {"completed": True, "replied": False}
    assert len(captured_envs) == 2
    for env in captured_envs:
        assert not (
            {*arms.API_KEY_VARIABLES, "UV_PROJECT_ENVIRONMENT", "VIRTUAL_ENV"}
            & set(env)
        )


@pytest.fixture
def page_dir(tmp_path):
    """A stamped page no server holds."""
    page = tmp_path / "page"
    leaf_subprocess("page", "init", "--no-packages", str(page))
    (page / "index.html").write_text(leaf_page("Plan", '<h1 id="plan">Plan</h1>'))
    leaf_subprocess("page", "stamp", str(page), "--text", "stamped")
    return page


def test_arrangement_execute_scenario_reads_later_phase_reply_edit(
    page_dir, tmp_path, monkeypatch
):
    """A Leaf reply edited after phase 3 reaches the brief; HTML keeps phase 3's chat."""
    from leaf_dev import ROOT, arrangement_eval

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
        asked = append_event(
            source,
            {"kind": "comment", "author": "user", "revision": 1, "text": "Scope?"},
        )
        run.record("comment", {"event": asked["id"]})
        reply = append_event(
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
        append_event(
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


def test_delivery_eval_reads_edited_reply(page_dir, tmp_path, monkeypatch):
    """`delivery_eval` hands a comment to the session and reads its folded edited reply."""
    from contextlib import contextmanager

    from leaf_dev import ROOT, delivery_eval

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
            yield from ({}, {})

        def note(self, _record):
            pass

    def fake_post(_self, payload):
        comment = append_event(
            page,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": payload["text"],
            },
        )
        reply = append_event(
            page,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Agent",
                "parent": comment["id"],
                "responds": comment["id"],
                "text": "unedited",
            },
        )
        append_event(
            page,
            {
                "kind": "edit",
                "author": "agent",
                "agent": "Agent",
                "session": "test-session",
                "message": reply["id"],
                "text": "edited delivery answer",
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
        lambda _case: [{"name": "1", "text": "m0", "injection": "idle"}],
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
    assert delivered["metadata"]["checks"]["replied-1"]
