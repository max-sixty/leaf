"""Run the eval catalog through Promptfoo on Claude Code, Codex and Antigravity.

This command does only what Promptfoo cannot: it builds each Leaf arm (`head` from the
working tree, and with `--base` a `base` at the merge base or a ref, as
`choose_arms(payload=True)` copies them), and expands the catalog's and named case
files' task/context addresses into Promptfoo tests. Each child that authors a page gets
a home of its own, seeded with the harness's login (`sessions.py`, `eval_codex.py`).
Short authoring cases (`metadata.authoring: true`) use isolated tool-capable children and
grade the saved page; complete tasks (`metadata.executor`) run multi-turn workflows.
Promptfoo owns the rest: repetition, concurrency, assertions, the console table, and
the result database its viewer reads. Arguments after the cases go to `promptfoo eval`.

A provider is one column of the results: a harness on one arm (`claude-code/head`,
`codex/base`, or `claude-code/html` for the plain HTML control). A test is one case
address under one condition.

`--from RUN` grades a retained run's saved outputs again instead of authoring:
each test replays one saved result in that result's column, graded by its case's
assertions as its case now states them, and `--judge` names a judgment to make of
the saved samples instead (`regrade.py` owns the replay and the judgments). Its
results join Promptfoo's store and viewer like any other run's.

No path an author, fork or judge is handed names what the run measures. A checkout's
directory carries its branch's name, and a case's or arm's name describes the
behavior under test, so either would prime every arm toward it. A run therefore lives
in leaf-dev's state home (`eval/`), as Promptfoo keeps its record in its own home, and
each directory an agent sees inside it is named at random, as Promptfoo names its
per-step workspaces. `.tmp/eval/<run>` links to the run, and the next `eval run`
deletes a stored run whose link is gone, so a run lasts as long as its worktree.

A run could instead be built in a temporary directory and moved into `.tmp/eval`
afterwards. But its records name its files by absolute path, and agents read those
same paths in prompts and transcripts. Rewriting the paths to the new location would
misstate what the agents read, and keeping them would leave `--from` and the report
with paths that are gone. Nor does a link in front of a checkout path hide it, since
Leaf and Claude Code resolve paths.
"""

import fnmatch
import json
import shutil
import subprocess
import sys
import tempfile
from collections import defaultdict
from collections.abc import Callable, Iterable, Iterator
from copy import deepcopy
from functools import cache, partial
from importlib import import_module
from pathlib import Path

import click
import yaml
from click.core import ParameterSource

from leaf.base.harnesses.antigravity import AntigravityHarness
from leaf.base.harnesses.claude_code import ClaudeCodeHarness, claude_code_config
from leaf.base.harnesses.codex import CodexHarness
from leaf_dev import ROOT, state_home
from leaf_dev.antigravity_judge import antigravity_judge
from leaf_dev.arms import (
    HARNESSES,
    JUDGE_MODELS,
    MODELS,
    base_option,
    choose_arms,
    describe,
    environment,
    run_directory,
    scrub_api_keys,
)
from leaf_dev.browser import WINDOWS
from leaf_dev.eval_cases import DEFAULT_VIEWPORTS, definition
from leaf_dev.eval_records import run_samples
from leaf_dev.regrade import DEFINITION as REGRADE
from leaf_dev.regrade import REPLAY, judgment
from leaf_dev.screenshot_judge import screenshot_judge
from leaf_dev.sessions import WORKFLOW_LIMIT

PROMPTFOO = ROOT / "node_modules/.bin/promptfoo"
# Where people find this checkout's runs: each a link to the run in the state home.
RUNS = ROOT / ".tmp/eval"
SKILL_PREFIX = definition("eval")["skill_prefix"]
CASE_FILE = (".yaml", ".yml")


def context_case(source: dict, address: str) -> dict:
    """A named diagnostic overrides the primary, inheriting its metadata and vars."""
    primary = {key: value for key, value in source.items() if key != "variants"}
    if "/" not in address:
        return primary
    variant = source["variants"][address.split("/", 1)[1]]
    return {
        **primary,
        **variant,
        "metadata": {**primary.get("metadata", {}), **variant.get("metadata", {})},
        "vars": {**primary.get("vars", {}), **variant.get("vars", {})},
    }


def load_case(path: Path) -> dict[str, dict]:
    """Expand one case YAML under its task name: its primary case when the top
    level defines a prompt or scenario (or has no variants), plus each named
    variant."""
    source = yaml.safe_load(path.read_text())
    task = path.parent.name if path.stem == "case" else path.stem
    variants = source.get("variants") or {}
    has_primary = (
        not variants
        or bool((source.get("vars") or {}).get("prompt"))
        or bool((source.get("metadata") or {}).get("scenario"))
    )
    cases = {}
    for address in [
        *([task] if has_primary else []),
        *(f"{task}/{name}" for name in variants),
    ]:
        case = context_case(source, address)
        metadata = case.get("metadata", {})
        authoring = bool(metadata.get("authoring"))
        executor = bool(metadata.get("executor"))
        if authoring == executor:
            raise click.ClickException(
                f"eval case {address}: declare exactly one of metadata.authoring: true "
                "(a short authoring case) or metadata.executor (a complete task)"
            )
        if executor_name := metadata.get("executor"):
            case["assert"] = definition(executor_name.rsplit(".", 1)[1])["cases"][
                case["metadata"]["scenario"]
            ]["assert"]
        cases[address] = case
    return cases


def catalog() -> dict[str, dict]:
    """Expand named contexts, preserving each task's native Promptfoo test."""
    cases = {}
    for path in sorted((ROOT / "evals").glob("*/case.yaml")):
        cases.update(load_case(path))
    return cases


def case_patterns(args: tuple[str, ...]) -> tuple[dict[str, dict], tuple[str, ...]]:
    """The catalog plus each named case file's cases, and `args` with each file
    replaced by the addresses it defines."""
    definitions, patterns = catalog(), []
    for arg in args:
        if arg.endswith(CASE_FILE):
            cases = load_case(Path(arg))
            definitions |= cases
            patterns += cases
        else:
            patterns.append(arg)
    return definitions, tuple(patterns)


def select_cases(globs: tuple[str, ...]) -> dict[str, dict]:
    """Bare tasks select primary workflows; task/context selects a diagnostic;
    a `.yaml`/`.yml` path loads that file."""
    definitions, patterns = case_patterns(globs)
    if not patterns:
        return {
            case: definitions[case] for case in sorted(definitions) if "/" not in case
        }
    for pattern in patterns:
        if not fnmatch.filter(definitions, pattern):
            raise click.BadParameter(f"no case matches {pattern!r}", param_hint="CASE")
    return {
        case: definitions[case]
        for case in sorted(definitions)
        if any(fnmatch.fnmatch(case, p) for p in patterns)
    }


def workflow_provider(
    harness: str | None,
    condition: str,
    payload: Path,
    samples: Path,
    screenshots: Path,
    viewports: tuple[str, ...],
    model: str | None = None,
    user_harness: str = CodexHarness.name,
    *,
    judge_harness: str | None = None,
) -> dict:
    """The Python provider that hands one complete task to its declared executor."""
    config = {
        # `eval run` drops CLAUDE_CONFIG_DIR from Promptfoo's environment, so native
        # providers can't read the user's settings; executors need it to find
        # the login (`claude_child`).
        "claude_config_dir": str(claude_code_config()),
        "harness": harness,
        "model": None if harness is None else (model or MODELS[harness]),
        "user_harness": user_harness,
        "condition": condition,
        "payload": str(payload),
        "samples": str(samples),
        "screenshots": str(screenshots),
        "viewports": list(viewports),
        "pythonExecutable": sys.executable,
        "timeout": WORKFLOW_LIMIT * 1000,
        # A retry would replace a failed, side-effecting sample with a new one.
        "maxRetries": 0,
    }
    if judge_harness is not None:
        config["judge_harness"] = judge_harness
    return {
        "id": f"file://{ROOT / 'dev/leaf_dev/scenario_provider.py'}",
        "config": config,
    }


def _uses_author_harness(test: dict) -> bool:
    """Whether a case invokes an author on a requested harness (false for fixed
    controls and executors declaring `AUTHORLESS = True`)."""
    if test.get("providerOutput") is not None:
        return False
    executor = test.get("metadata", {}).get("executor")
    if not executor:
        return True
    return not getattr(import_module(executor), "AUTHORLESS", False)


def _agent_judge_harness(judge_harness: str | None) -> str:
    return judge_harness or CodexHarness.name


def _text_judge_harness(harnesses: set[str], judge_harness: str | None) -> str:
    return judge_harness or (
        CodexHarness.name
        if harnesses == {CodexHarness.name}
        else ClaudeCodeHarness.name
    )


def _default_judge_harness(
    harnesses: Iterable[str], explicit: str | None
) -> str | None:
    """Resolve the run-wide judge harness once (`antigravity` on Antigravity-only runs)."""
    if explicit is not None:
        return explicit
    return (
        AntigravityHarness.name if set(harnesses) == {AntigravityHarness.name} else None
    )


def _agent_judge(
    screenshots: Path,
    login: Path,
    *,
    judge_harness: str | None = None,
    judge_model: str | None = None,
) -> dict:
    effective = _agent_judge_harness(judge_harness)
    if effective == AntigravityHarness.name:
        return antigravity_judge(screenshots, model=judge_model, output_schema=VERDICT)
    if effective == ClaudeCodeHarness.name:
        return {
            "id": "anthropic:claude-agent-sdk",
            "config": {
                "model": judge_model or JUDGE_MODELS[ClaudeCodeHarness.name],
                "apiKeyRequired": False,
                "persist_session": False,
                "working_dir": str(screenshots),
                "output_format": {"type": "json_schema", "schema": VERDICT},
            },
        }
    provider = screenshot_judge(screenshots, login)
    if judge_model:
        provider["config"]["model"] = judge_model
    return provider


# Whether one of a sample's `checks` holds, and any reason it gives for failing.
CHECK = """
const { checks, reasons } = context.providerResponse.metadata ?? {};
const pass = checks?.[NAME] === true;
return { pass, score: Number(pass), reason: reasons?.[NAME] ?? `${NAME}: ${pass}` };
""".strip()


def grading(
    test: dict,
    condition: str,
    judge: Callable[[], dict],
    *,
    judge_harness: str | None = None,
    judge_model: str | None = None,
) -> dict:
    """A case's assertions and grading options under one condition, for a sample
    authored now or one saved earlier.

    `judge` returns the screenshot judge an agent rubric uses, made on first use.
    """
    metadata = test.get("metadata", {})
    executor = metadata.get("executor")
    if executor:
        checks = (
            []
            if "providerOutput" in test
            else import_module(executor).expected_checks(
                metadata["scenario"], condition=condition
            )
        )
    else:
        checks = ["completed", "page-valid"]
    assertions = [
        *(
            {
                "type": "javascript",
                "value": CHECK.replace("NAME", json.dumps(check)),
                "metric": check,
            }
            for check in checks
        ),
        # Semantic answer rubrics and rendered screenshot rubrics.
        *(
            {
                **rubric,
                **(
                    {"provider": judge()}
                    if rubric["type"].endswith("agent-rubric")
                    else {}
                ),
            }
            for rubric in deepcopy(test.get("assert", []))
        ),
    ]
    for assertion in assertions:
        value = assertion.get("value")
        if isinstance(value, str) and value.startswith("file://"):
            assertion["value"] = (
                f"file://{ROOT / 'evals' / value.removeprefix('file://')}"
            )
        if (judge_harness or judge_model) and assertion.get("type") == "python":
            existing = assertion.get("config")
            config = dict(existing) if isinstance(existing, dict) else {}
            if judge_harness:
                config["harness"] = judge_harness
            if judge_model:
                config["model"] = judge_model
            assertion["config"] = config
    return {"assert": assertions}


def prepare(
    cases: dict[str, dict],
    arms: dict[str, Path],
    scratch: Path,
    harnesses: tuple[str, ...],
    conditions: tuple[str, ...],
    samples: Path,
    viewports: tuple[str, ...] = DEFAULT_VIEWPORTS,
    model: str | None = None,
    judge_harness: str | None = None,
) -> dict:
    """One test per selected address and condition, run on each column it applies to."""
    providers: dict[str, dict] = {}
    tests = []
    excluded: dict[str, list[str]] = defaultdict(list)
    skipped: dict[tuple[tuple[str, ...], str], list[str]] = defaultdict(list)
    # Judged screenshots sit apart from the rest of the evidence, for the judge.
    screenshots = samples.with_name("screenshots")
    effective_judge = _default_judge_harness(harnesses, judge_harness)
    user_harness = (
        AntigravityHarness.name
        if set(harnesses) == {AntigravityHarness.name}
        else CodexHarness.name
    )
    judge = cache(
        lambda: _agent_judge(
            screenshots,
            scratch / "judge-login",
            judge_harness=effective_judge,
        )
    )
    planned = []
    for address, test in cases.items():
        metadata = test.get("metadata", {})
        allowed_conditions = metadata.get("conditions", ["leaf"])
        matching_conditions = [c for c in conditions if c in allowed_conditions]
        if not matching_conditions:
            excluded[f"conditions: {', '.join(allowed_conditions)}"].append(address)
            continue
        author_case = _uses_author_harness(test)
        matching_harnesses: list[str] = []
        if author_case:
            allowed_harnesses = metadata.get("harnesses", HARNESSES)
            matching_harnesses = [h for h in harnesses if h in allowed_harnesses]
            missing_harnesses = tuple(
                h for h in harnesses if h not in allowed_harnesses
            )
            if not matching_harnesses:
                excluded[f"harnesses: {', '.join(allowed_harnesses)}"].append(address)
                continue
            if missing_harnesses:
                skipped[
                    (missing_harnesses, f"harnesses: {', '.join(allowed_harnesses)}")
                ].append(address)
        planned.append(
            (address, test, author_case, matching_conditions, matching_harnesses)
        )
    selected_harnesses = {h for *_, hs in planned for h in hs}
    text_judge_target = _text_judge_harness(
        selected_harnesses or set(harnesses), effective_judge
    )
    agent_judge_target = _agent_judge_harness(effective_judge)
    for address, test, author_case, matching_conditions, matching_harnesses in planned:
        metadata = test.get("metadata", {})
        executor = metadata.get("executor")
        instructions = metadata.get("instructions")
        for condition in matching_conditions:
            labels = []
            if not author_case:
                uses_agent_rubric = any(
                    a["type"].endswith("agent-rubric") for a in test.get("assert", [])
                )
                target_judge = (
                    agent_judge_target if uses_agent_rubric else text_judge_target
                )
                label = f"judge/{target_judge}"
                if label not in providers:
                    configured = workflow_provider(
                        None,
                        condition,
                        arms["head"],
                        samples,
                        screenshots,
                        viewports,
                        user_harness=user_harness,
                        judge_harness=target_judge,
                    )
                    providers[label] = {**configured, "label": label}
                labels.append(label)
            else:
                columns = arms if condition == "leaf" else {condition: arms["head"]}
                for harness in matching_harnesses:
                    for arm, payload in columns.items():
                        label = f"{harness}/{arm}"
                        if label not in providers:
                            configured = workflow_provider(
                                harness,
                                condition,
                                payload,
                                samples,
                                screenshots,
                                viewports,
                                model,
                                user_harness=user_harness,
                            )
                            providers[label] = {**configured, "label": label}
                        labels.append(label)
            sample = {
                **deepcopy(test),
                **grading(test, condition, judge, judge_harness=effective_judge),
            }
            if executor:
                sample["vars"] = {"prompt": address}
            else:
                # A prompt may reuse another task's request, named under `evals/`.
                prompt = sample["vars"]["prompt"]
                if prompt.startswith("file://"):
                    prompt = (
                        ROOT / "evals" / prompt.removeprefix("file://")
                    ).read_text()
                sample["vars"] = {
                    **sample["vars"],
                    "prompt": (
                        "" if instructions or condition == "html" else SKILL_PREFIX
                    )
                    + prompt,
                }
            tests.append(
                {
                    **sample,
                    "providers": labels,
                    "metadata": {**metadata, "case": address, "condition": condition},
                }
            )
    exclusion_lines = [
        *(
            f"skipped on {', '.join(missing)} ({reason}): {', '.join(addresses)}"
            for (missing, reason), addresses in sorted(skipped.items())
        ),
        *(
            f"excluded ({reason}): {', '.join(addresses)}"
            for reason, addresses in sorted(excluded.items())
        ),
    ]
    if not tests:
        detail = "\n  ".join(exclusion_lines)
        raise click.BadParameter(
            f"selected cases have no requested harness/condition:\n  {detail}",
            param_hint="--harness/--condition",
        )
    if exclusion_lines:
        selected_cases = [address for address, *_ in planned]
        click.echo(f"selected ({len(selected_cases)}): {', '.join(selected_cases)}")
        for line in exclusion_lines:
            click.echo(line)
    return promptfoo_config(
        list(providers.values()),
        tests,
        scratch,
        selected_harnesses or set(harnesses),
        judge_harness=effective_judge,
    )


def promptfoo_config(
    providers: list[dict],
    tests: list[dict],
    scratch: Path,
    harnesses: set[str],
    *,
    judge_harness: str | None = None,
    judge_model: str | None = None,
) -> dict:
    """A Promptfoo config of these columns and tests, with the pinned text judge."""
    effective = _text_judge_harness(harnesses, judge_harness)
    if effective == AntigravityHarness.name:
        text_judge = antigravity_judge(None, model=judge_model, output_schema=VERDICT)
    elif effective == CodexHarness.name:
        text_judge = screenshot_judge(None, scratch / "text-judge-login")
        text_judge["config"]["output_schema"] = VERDICT
        if judge_model:
            text_judge["config"]["model"] = judge_model
    else:
        text_judge = {
            "id": "anthropic:claude-agent-sdk",
            "config": {
                "model": judge_model or JUDGE_MODELS[ClaudeCodeHarness.name],
                "apiKeyRequired": False,
                "persist_session": False,
                "output_format": {"type": "json_schema", "schema": VERDICT},
            },
        }
    return {
        "prompts": [{"raw": "{{prompt}}", "label": "task"}],
        "providers": providers,
        "tests": tests,
        "defaultTest": {
            "options": {
                "provider": text_judge,
            }
        },
    }


# The fields Promptfoo reads from a rubric judge's verdict.
VERDICT = {
    "type": "object",
    "properties": {
        "reason": {"type": "string"},
        "pass": {"type": "boolean"},
        "score": {"type": "number", "minimum": 0, "maximum": 1},
    },
    "required": ["reason", "pass", "score"],
    "additionalProperties": False,
}


def saved_config(
    runs: tuple[Path, ...],
    globs: tuple[str, ...],
    judge: str | None,
    out: Path,
    scratch: Path,
    model: str | None = None,
    judge_harness: str | None = None,
) -> dict:
    """Tests that grade RUNS' saved outputs again, each replaying the saved results it
    names: by its case's current assertions, or by the named judgment."""
    definitions, patterns = case_patterns(globs)
    selected: dict[str, dict[str, list[dict]]] = {}
    unjudged = 0
    selected_harnesses = set()
    matched = set()
    for subject, columns in run_samples(runs).items():
        for column, members in columns.items():
            for sample in members:
                case = sample["result"]["testCase"]["metadata"]["case"]
                hits = {p for p in patterns if fnmatch.fnmatch(case, p)}
                if patterns and not hits:
                    continue
                matched |= hits
                if judge and "comparison" not in sample["diagnostics"]:
                    unjudged += 1
                else:
                    if sample_harness := sample["execution_metadata"]["harness"]:
                        selected_harnesses.add(sample_harness)
                    selected.setdefault(subject, {}).setdefault(column, []).append(
                        sample
                    )
    for arg in globs:
        if arg not in matched and not arg.endswith(CASE_FILE):
            raise click.BadParameter(
                f"no saved output matches {arg!r}", param_hint="CASE"
            )
    if unjudged:
        click.echo(f"{unjudged} results saved no task for a judge")
    effective_judge = _default_judge_harness(selected_harnesses, judge_harness)
    evidence = out / "judgments"
    tests: list[dict] = []
    if judge == "pair":
        for subject, (first, x), (second, y), number in saved_pairs(selected):
            orders = (((first, x), (second, y)), ((second, y), (first, x)))
            for persona in REGRADE["personas"]:
                for order, members in enumerate(orders, 1):
                    tests.append(
                        {
                            "description": f"{subject} · pair {number} · {persona} · order {order}",
                            "vars": x["result"]["testCase"]["vars"],
                            "assert": [
                                judgment(
                                    "pair",
                                    evidence,
                                    harness=effective_judge,
                                    model=model,
                                    persona=persona,
                                )
                            ],
                            "providers": [f"{first} vs {second}"],
                            "metadata": {
                                "judgment": "pair",
                                "subject": subject,
                                "pair": number,
                                "persona": persona,
                                "order": order,
                                "saved": [saved(s, column) for column, s in members],
                            },
                        }
                    )
    else:
        # An agent rubric's judge may read only the screenshots of the sample's run.
        judges = cache(
            lambda shots: _agent_judge(
                shots,
                Path(tempfile.mkdtemp(dir=scratch)) / "login",
                judge_harness=effective_judge,
                judge_model=model,
            )
        )
        for subject, columns in selected.items():
            for column, members in columns.items():
                for sample in members:
                    test = sample["result"]["testCase"]
                    if judge is None:
                        case = test["metadata"]["case"]
                        if case not in definitions:
                            raise click.ClickException(
                                f"{case} isn't in the catalog; pass its case file or "
                                "select other cases to grade by their current "
                                "assertions"
                            )
                        metadata = test["metadata"]
                        graded = grading(
                            definitions[case],
                            metadata["condition"],
                            partial(judges, sample["shots"].parent),
                            judge_harness=effective_judge,
                            judge_model=model,
                        )
                    else:
                        metadata = {"judgment": judge, "subject": subject}
                        graded = {
                            "assert": [
                                judgment(
                                    judge,
                                    evidence,
                                    harness=effective_judge,
                                    model=model,
                                )
                            ]
                        }
                    tests.append(
                        {
                            "description": f"{test.get('description') or subject}"
                            f" · {sample['sample']}",
                            "vars": test["vars"],
                            **graded,
                            "providers": [column],
                            "metadata": {**metadata, "saved": [saved(sample, column)]},
                        }
                    )
    if not tests:
        raise click.ClickException("the saved runs hold nothing to grade")
    providers = [
        {"id": REPLAY, "label": label}
        for label in dict.fromkeys(test["providers"][0] for test in tests)
    ]
    return promptfoo_config(
        providers,
        tests,
        scratch,
        selected_harnesses,
        judge_harness=effective_judge,
        judge_model=model,
    )


def saved(sample: dict, column: str) -> dict:
    """What a test records of a saved result it replays."""
    return {
        "run": str(sample["runs"][0]),
        "result": sample["result_id"],
        "column": column,
        "sample": sample["sample"],
    }


def saved_pairs(
    selected: dict[str, dict[str, list[dict]]],
) -> Iterator[tuple[str, tuple[str, dict], tuple[str, dict], int]]:
    """Each task's Nth sample in one column beside its Nth in the other, in the order
    the runs and their results list them."""
    for subject, columns in sorted(selected.items()):
        if len(columns) != 2:
            click.echo(f"{subject}: {len(columns)} columns, not 2; not paired")
            continue
        (first, xs), (second, ys) = sorted(columns.items())
        if len(xs) != len(ys):
            click.echo(
                f"{subject}: {first} has {len(xs)} samples and {second} has "
                f"{len(ys)}; the extra ones are not paired"
            )
        for number, (x, y) in enumerate(zip(xs, ys, strict=False), 1):
            yield subject, (first, x), (second, y), number


def stored_run() -> Path:
    """A new run directory in the state home, linked from `RUNS` under the same name,
    once every stored run whose link is gone has been deleted. Each run's `.link`
    beside it points back at its link, so it resolves only while the link does."""
    store = state_home() / "eval"
    for owner in store.glob("*.link"):
        if not owner.exists():
            shutil.rmtree(store / owner.stem, ignore_errors=True)
            owner.unlink(missing_ok=True)
    out = run_directory(store)
    RUNS.mkdir(parents=True, exist_ok=True)
    (RUNS / out.name).symlink_to(out)
    # After the link it names, so a concurrent run never sees it broken.
    (store / f"{out.name}.link").symlink_to(RUNS / out.name)
    return out


def run_name(scope: str, globs: tuple[str, ...]) -> str:
    """The run's name in Promptfoo's viewer: branch, what it grades and the cases."""
    branch = subprocess.run(
        ["git", "-C", ROOT, "rev-parse", "--abbrev-ref", "HEAD"],
        capture_output=True,
        text=True,
        check=True,
    ).stdout.strip()
    return f"{branch} ({scope}): {' '.join(globs) or 'all tasks'}"


@click.command("run", context_settings={"ignore_unknown_options": True})
@click.argument("args", metavar="[CASE]... [PROMPTFOO_OPTION]...", nargs=-1)
@click.option(
    "--from",
    "runs",
    multiple=True,
    type=click.Path(exists=True, file_okay=False, resolve_path=True, path_type=Path),
    help="Grade this run's saved outputs again instead of authoring; repeat to add runs.",
)
@click.option(
    "--judge",
    type=click.Choice(["pair", "discovery"]),
    help="Judge the --from samples pairwise, or explore each for observations, "
    "instead of grading them by their cases' current assertions.",
)
@base_option()
@click.option(
    "--harness",
    type=click.Choice([*HARNESSES, "all"]),
    multiple=True,
    help="Harness to run; repeat for several, or 'all'.",
)
@click.option(
    "--judge-harness",
    type=click.Choice(HARNESSES),
    help="Harness for rubric and live judges (defaults to antigravity on antigravity runs).",
)
@click.option(
    "--model",
    help="Author model (or judge model with --from) in place of the default "
    "pin; all selected conditions use the same model.",
)
@click.option(
    "--condition",
    type=click.Choice(["leaf", "html", "both"]),
    default="leaf",
    show_default=True,
)
@click.option(
    "--viewport",
    "viewports",
    type=click.Choice(list(WINDOWS)),
    multiple=True,
    default=DEFAULT_VIEWPORTS,
    show_default=True,
    help="Window size for all authored-task comparisons in this run; repeat to check more.",
)
@click.pass_context
def eval(
    context: click.Context,
    args: tuple[str, ...],
    runs: tuple[Path, ...],
    judge: str | None,
    base: str | None,
    harness: tuple[str, ...],
    judge_harness: str | None,
    model: str | None,
    condition: str,
    viewports: tuple[str, ...],
):
    """Score CASE globs, task/context addresses, or case YAML file paths on the
    working tree, or grade a saved run's outputs again with --from.

    Options Promptfoo takes follow the cases, such as `--repeat 3` or `-j 4`.
    `pnpm run eval:view` opens the results.
    """
    split = next((i for i, arg in enumerate(args) if arg.startswith("-")), len(args))
    globs, promptfoo_args = args[:split], args[split:]
    if runs:
        # Every other option chooses what to author; --judge-harness overrides
        # the grader on --from, and --model overrides its model when a single
        # judge (--judge or --judge-harness) is named.
        allowed = {
            "runs",
            "judge",
            "judge_harness",
            *({"model"} if judge or judge_harness else ()),
        }
        authoring = [
            option.opts[0]
            for option in context.command.params
            if isinstance(option, click.Option)
            and option.name not in allowed
            and context.get_parameter_source(option.name) is not ParameterSource.DEFAULT
        ]
        if authoring:
            raise click.UsageError(
                f"{', '.join(authoring)} choose what to author; --from grades "
                "saved outputs"
            )
    elif judge is not None:
        raise click.UsageError(
            "--judge grades saved outputs; name their runs with --from"
        )
    elif not harness:
        raise click.UsageError("Missing option '--harness'.")
    else:
        cases = select_cases(globs)
        harnesses = HARNESSES if "all" in harness else tuple(dict.fromkeys(harness))
        conditions = ("leaf", "html") if condition == "both" else (condition,)
        # Only author Leaf cases compare base against head.
        if "leaf" not in conditions or not any(
            _uses_author_harness(case) for case in cases.values()
        ):
            base = None
    if not PROMPTFOO.is_file():
        raise click.ClickException(
            "Install development dependencies first: pnpm install --frozen-lockfile"
        )
    out = stored_run()
    click.echo(f"evidence: {RUNS / out.name}")
    with tempfile.TemporaryDirectory(prefix="leaf-eval-") as temporary:
        scratch = Path(temporary)
        if runs:
            config = saved_config(
                runs,
                globs,
                judge,
                out,
                scratch,
                model=model,
                judge_harness=judge_harness,
            )
            graded = f"{judge} judgment" if judge else "current assertions"
            config["description"] = run_name(
                f"{graded} of saved {' '.join(run.name for run in runs)}", globs
            ) + (f" [{model}]" if model else "")
        else:
            # Grading again with --from must serve the original runtime after this
            # invocation's private configuration directory is retired.
            arms = choose_arms(base, out, payload=True)
            config = prepare(
                cases,
                {name: arm.directory for name, arm in arms.items()},
                scratch,
                harnesses,
                conditions,
                out / "samples",
                viewports,
                model,
                judge_harness=judge_harness,
            )
            config["description"] = run_name(describe(arms), globs) + (
                f" [{model}]" if model else ""
            )
        config_file = out / "promptfooconfig.json"
        config_file.write_text(json.dumps(config, indent=2) + "\n")
        # Promptfoo resolves the agent SDK packages from the config's directory.
        (out / "node_modules").symlink_to(ROOT / "node_modules")
        click.echo(config["description"])
        env = scrub_api_keys(
            environment(
                PROMPTFOO_DISABLE_TELEMETRY="1",
                PROMPTFOO_DISABLE_UPDATE_CHECK="1",
                PROMPTFOO_ASSERTIONS_MAX_CONCURRENCY="1",
                PROMPTFOO_PYTHON=sys.executable,
            )
        )
        env.pop("CLAUDE_CONFIG_DIR", None)
        status = subprocess.run(
            [
                str(PROMPTFOO),
                "eval",
                "-c",
                str(config_file),
                "--no-cache",
                "--no-share",
                "--max-concurrency",
                "1",
                "-o",
                str(out / "results.json"),
                *promptfoo_args,
            ],
            cwd=ROOT / "evals",
            env=env,
            stdin=subprocess.DEVNULL,
            check=False,
        ).returncode
    click.echo("view: pnpm run eval:view")
    sys.exit(status)
