"""Promptfoo's live judges of eval samples, and the replay that grades saved samples again.

Every judge reads live copies of a sample's saved pages, each served by its original
runtime, under one set of names: the sample's label for its final revision, and the
label with `_before_decision` or `_before_revision` for the revisions before the
user's decision and last revision request, where the task has them. A judge of one
sample labels it `page`; a pair judge labels its samples `A` and `B`.

`authoring` is the quality assertion of a complete authoring case, on a sample
authored now or replayed. One judge grades the sample's pages against the case's
`rubric` as `pass`, `defect` or `insufficient_evidence`; a sample whose author did
not complete is `unscored` without being judged. The report reads the grade from
`metadata.authoring_grade`, and the judge's evidence stays under the sample's work
directory.

`leaf-dev eval run --from RUN` writes a Promptfoo config whose tests replay saved results
instead of running an author. `replay` is the provider of every column: it returns
the saved response a test names in `metadata.saved`, output, metadata and error, so
an assertion reading either grades the sample as it graded the original, and a
response that failed, such as an author that did not complete, fails again without
being graded. By default a test carries its case's current assertions. A named
judgment replaces them:

- `pair` judges two columns' samples of one task side by side under each reader
  persona in `evals/workflows/regrade.yaml` (`personas:`). Each pair and persona runs
  as two tests, one per presentation order, and a winner counts only where both
  completed orders name it (`eval report` reads each pair and persona together).
  Exploration the judge could not finish is insufficient evidence rather than a tie,
  and a pair with a failed response is unscored.
- `discovery` explores one sample's saved pages for observations, choosing its own
  window sizes and interactions; a `focus` variable (Promptfoo's `--var focus=...`)
  can direct it. It neither authors samples nor picks winners: a changed request
  needs fresh matched authoring runs.

Every judge's assertion keeps the judge's response, its structured output included,
as `metadata.judge`, and the judge's native evidence in a fresh directory, which for
a named judgment is under the grading run's `judgments/`. Saved task inputs stay
authoritative when the catalog changes; the judge's method comes from this checkout.
"""

import json
import tempfile
from collections.abc import Callable
from pathlib import Path

from leaf.base.harnesses.codex import CodexHarness
from leaf_dev.eval_cases import definition
from leaf_dev.eval_pages import judge_pages
from leaf_dev.eval_records import saved_result

REPLAY = f"file://{Path(__file__)}:replay"
DEFINITION = definition("regrade")


def replay(prompt: str, options: dict, context: dict) -> dict:
    """The saved response the test names, in place of a new author turn.

    A pair's two responses are keyed by their presentation positions, A and B, and
    fail together where either failed."""
    responses = [
        saved_result(reference).get("response") or {}
        for reference in context["test"]["metadata"]["saved"]
    ]
    errors = [r["error"] for r in responses if r.get("error")]
    if len(responses) == 1:
        replayed = {key: responses[0].get(key) for key in ("output", "metadata")}
    else:
        replayed = {
            key: {p: r.get(key) for p, r in zip("AB", responses, strict=True)}
            for key in ("output", "metadata")
        }
    return replayed | ({"error": "; ".join(errors)} if errors else {})


def judgment(
    name: str,
    evidence: Path,
    *,
    harness: str | None = None,
    model: str | None = None,
    persona: str | None = None,
) -> dict:
    """The assertion making the named judgment, with its evidence under EVIDENCE."""
    config = (
        {"evidence": str(evidence)}
        | ({"harness": harness} if harness else {})
        | ({"model": model} if model else {})
        | ({"persona": persona} if persona else {})
    )
    return {
        "type": "python",
        "value": f"file://{Path(__file__)}:{name}",
        "config": config,
        "metric": name,
    }


def saved_comparison(members: list[dict]) -> dict:
    """The saved task is the contract; unlike tasks are not comparable."""
    comparison = members[0]["diagnostics"]["comparison"]
    if any(sample["diagnostics"]["comparison"] != comparison for sample in members[1:]):
        raise ValueError("Compared samples have different saved task inputs.")
    return comparison


def comparison_pages(samples: dict[str, dict], comparison: dict) -> dict:
    """Original-runtime page roles from the captured task, shared by live judges."""
    return {
        label + suffix: {
            "page": Path(sample["diagnostics"]["phases"][version]["page"]),
            "payload": Path(sample["diagnostics"]["payload"]),
            "condition": sample["diagnostics"]["condition"],
            "author_reply": sample["diagnostics"]["phases"][version]["trace"]["reply"],
        }
        for label, sample in samples.items()
        for suffix, version in comparison["phases"].items()
    }


def comparison_handovers(samples: dict[str, dict], comparison: dict) -> dict:
    """Actual inputs by final page, retaining missing decision evidence as unknown."""
    if (
        comparison["decision_task"] is None
        or "_before_decision" not in comparison["phases"]
    ):
        return {}
    return {
        label: sample["diagnostics"].get("decision")
        for label, sample in samples.items()
    }


def authoring(output: str, context: dict) -> dict:
    """Grade the test's sample against its case's rubric."""
    sample = context["providerResponse"]["metadata"]
    if not sample["checks"]["completed"]:
        return authoring_grade(
            {
                "status": "unscored",
                "reason": "Native author did not complete; inspect retained native evidence.",
            }
        )
    diagnostics = sample["diagnostics"]
    comparison = diagnostics["comparison"]
    if not all(
        diagnostics["phases"][version].get("page")
        for version in comparison["phases"].values()
    ):
        return authoring_grade(
            {
                "status": "insufficient_evidence",
                "reason": "A required saved page is missing.",
            }
        )
    prompt = DEFINITION["authoring"]["prompt"].format(
        criterion=diagnostics.get("criterion") or "",
        rubric=context["config"]["rubric"],
        brief=comparison["brief"],
        decision_task=comparison["decision_task"] or "",
        output=output,
    )
    response = judge_pages(
        comparison_pages({"page": sample}, comparison),
        comparison["widths"],
        prompt,
        DEFINITION["authoring"]["output_schema"],
        evidence(Path(sample["work"]), "authoring"),
        handovers=comparison_handovers({"page": sample}, comparison),
        harness=context["config"].get("harness") or CodexHarness.name,
        model=context["config"].get("model"),
    )
    return authoring_grade(
        response.get("output") or {"status": "unscored", "reason": response["error"]},
        response,
    )


def authoring_grade(verdict: dict, response: dict | None = None) -> dict:
    """Promptfoo's assertion result for an authoring grade, which passes only on
    `pass`."""
    passed = verdict["status"] == "pass"
    return {
        "pass": passed,
        "score": float(passed),
        "reason": f"{verdict['status']}: {verdict['reason']}",
        "metadata": {"authoring_grade": verdict}
        | ({"judge": response} if response else {}),
        **(
            {"tokensUsed": response["tokenUsage"]}
            if response and "tokenUsage" in response
            else {}
        ),
    }


def pair(output, context: dict) -> dict:
    """Judge the test's two saved samples, A and B, side by side."""
    samples = context["providerResponse"]["metadata"]
    comparison = saved_comparison(list(samples.values()))
    columns = {
        position: reference["column"]
        for position, reference in zip(
            "AB", context["test"]["metadata"]["saved"], strict=True
        )
    }
    single_turn = (
        comparison.get("author_phases") == [1] and comparison["decision_task"] is None
    )
    rubric = DEFINITION["pair_single" if single_turn else "pair"]
    prompt = rubric["prompt"].format(
        persona=f"{DEFINITION['personas'][context['config']['persona']]}\n\n",
        brief=comparison["brief"] + "\n\n" + rubric["brief_intro"],
        decision_task=comparison["decision_task"]
        if comparison["decision_task"] is not None
        else "No browser decision task applies to these pages.",
        reachable=DEFINITION["reachable"],
    )
    return graded(
        judge_pages(
            comparison_pages(samples, comparison),
            comparison["widths"],
            prompt,
            rubric["output_schema"],
            evidence(Path(context["config"]["evidence"]), "pair"),
            handovers=comparison_handovers(samples, comparison),
            harness=context["config"].get("harness") or CodexHarness.name,
            model=context["config"].get("model"),
        ),
        lambda verdict: (
            f"{verdict['status']}: "
            f"{({'tie': 'tie'} | columns)[verdict['overall']]}, {verdict['margin']}. "
            f"{verdict['reason']}"
        ),
    )


def discovery(output, context: dict) -> dict:
    """Explore the test's saved sample for observations; its pass means only that the
    exploration finished."""
    sample = context["providerResponse"]["metadata"]
    comparison = saved_comparison([sample])
    prompt = DEFINITION["discovery"]["prompt"].format(
        comparison=json.dumps(comparison, indent=2),
        focus=context["vars"].get("focus") or DEFINITION["discovery"]["default_focus"],
    )
    return graded(
        judge_pages(
            comparison_pages({"page": sample}, comparison),
            comparison["widths"],
            prompt,
            DEFINITION["discovery"]["output_schema"],
            evidence(Path(context["config"]["evidence"]), "discovery"),
            handovers=comparison_handovers({"page": sample}, comparison),
            harness=context["config"].get("harness") or CodexHarness.name,
            model=context["config"].get("model"),
        ),
        lambda found: (
            f"{found['status']}: {len(found['observations'])} "
            f"observations. {found['explored']}"
        ),
    )


def evidence(root: Path, name: str) -> Path:
    """A fresh directory under ROOT for one judgment's native evidence. The judge is
    told to save its captures there, so its name leaves out the case, whose name
    describes what is measured; the test's metadata keeps the subject."""
    root.mkdir(parents=True, exist_ok=True)
    return Path(tempfile.mkdtemp(prefix=f"{name}-", dir=root))


def graded(response: dict, reason: Callable[[dict], str]) -> dict:
    """Promptfoo's assertion result for a judge's response, unscored where the
    judge returned no structured output."""
    judged = response.get("output")
    passed = judged is not None and judged["status"] == "complete"
    return {
        "pass": passed,
        "score": float(passed),
        "reason": f"unscored: {response['error']}"
        if judged is None
        else reason(judged),
        "metadata": {"judge": response},
        **({"tokensUsed": response["tokenUsage"]} if "tokenUsage" in response else {}),
    }
