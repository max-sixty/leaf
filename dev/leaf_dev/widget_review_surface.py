"""Grade an authored `lf-check-item` widget by operating live and exhibited copies.

A Promptfoo `python` assertion for `evals/widget-review-surface-package/case.yaml`.
Verifies on a disposable live copy in headless Chromium that:
1. Clicking an approve/block button on a live `<lf-check-item>` admits an `"action"`
   event in `events.jsonl`, updates visible state, survives reload, and reverts via
   `ControlOrMeta+z` Undo (`undoes == action.id`).
2. A quoted `<lf-check-item>` inside `[data-lf-exhibit]` renders no pressable controls
   (controls omitted, disabled, `aria-disabled="true"`, `inert`, or `pointer-events:
   none`) and clicking it neither records an action nor opens a visible anchored comment box.
3. The package module imports `/runtime/threads.js` (`ThreadCards` and `ComposeThread`),
   no anchored comment box is visible on arrival, and clicking the live item's comment control opens
   a visible Leaf anchored comment box.
4. No uncaught page errors occur.
"""

import re
from pathlib import Path

from playwright.sync_api import Page
from playwright.sync_api import TimeoutError as PlaywrightTimeout

from leaf.source.render_probes import rendered
from leaf_dev.browser import settle
from leaf_dev.page_io import local_package_roots, read_events
from leaf_dev.serving import ServedPage
from leaf_dev.widget_operate import (
    EVENT_TIMEOUT_MS,
    Verdict,
    controls,
    grade_widget,
    snapshot,
    verify_action_reload_undo,
)

ACTION_LABEL = re.compile(r"\b(approv\w*|block\w*|pass|fail)\b", re.IGNORECASE)
COMMENT_LABEL = re.compile(r"\b(comment|thread|discuss|note)\b", re.IGNORECASE)
VISIBLE_ANCHORED_COMMENT_BOX = ".lf-anchored-comment-box-draft:visible"


def _uses_threads_api(page: Path) -> list[str]:
    sources = [
        path.read_text(encoding="utf-8", errors="replace")
        for package_root in local_package_roots(page)
        if (widgets := package_root / "widgets").is_dir()
        for path in sorted(widgets.rglob("*.js"))
    ]
    combined = "\n".join(sources)
    missing = []
    if "/runtime/threads.js" not in combined:
        missing.append("package module does not import `/runtime/threads.js`")
    if "ThreadCards" not in combined:
        missing.append("package module does not draw `ThreadCards`")
    if "ComposeThread" not in combined:
        missing.append("package module does not issue `ComposeThread`")
    return missing


def _find_control(controls: list[dict], pattern: re.Pattern[str]) -> int | None:
    for i, c in enumerate(controls):
        label = f"{c['text']} {c['ariaLabel']}"
        if pattern.search(label):
            return i
    return None


def _control_is_inert(control: dict) -> bool:
    return (
        bool(control.get("disabled"))
        or control.get("ariaDisabled") == "true"
        or bool(control.get("inert"))
        or control.get("pointerEvents") == "none"
    )


def _operate(view: Page, served: ServedPage) -> Verdict:
    live = view.locator("lf-check-item:not([data-lf-exhibit] *)").first
    exhibit = view.locator("[data-lf-exhibit] lf-check-item").first
    if not live.count():
        return False, "no live <lf-check-item> outside `[data-lf-exhibit]`", {}
    if not exhibit.count():
        return (
            False,
            "no quoted <lf-check-item> inside a non-interactive `[data-lf-exhibit]`",
            {},
        )

    # 1. Operate the live item.
    widget_id = live.get_attribute("id")
    if not widget_id:
        return False, "live <lf-check-item> has no id attribute", {}
    initial = snapshot(live)
    action_idx = _find_control(initial["controls"], ACTION_LABEL)
    if action_idx is None:
        return (
            False,
            f"no approve/block button found inside live <lf-check-item id={widget_id}>",
            {"controls": initial["controls"]},
        )

    outcome, error = verify_action_reload_undo(
        served,
        tag="lf-check-item",
        widget_id=widget_id,
        locator=live,
        control_index=action_idx,
        initial=initial,
        action_label="decision button",
    )
    details = {"widget": widget_id, **outcome}
    if error:
        return False, error, details

    # 2. Check quoted exhibit inertness inside `[data-lf-exhibit]`: controls must
    # either be omitted or marked non-interactive so the exhibit doesn't look
    # pressable (Leaf's own dispatch already drops quoted actions, so checking only
    # event count would be vacuous).
    ex_snap = snapshot(exhibit)
    problems = _uses_threads_api(served.directory)
    pressable_in_exhibit = [c for c in ex_snap["controls"] if not _control_is_inert(c)]
    if pressable_in_exhibit:
        labels = ", ".join(
            repr(c["text"] or c["ariaLabel"] or c["tag"]) for c in pressable_in_exhibit
        )
        problems.append(
            "quoted <lf-check-item> inside `[data-lf-exhibit]` still renders"
            f" pressable controls ({labels}); guard controls on `h.props.exhibit`"
        )
    actions_before = sum(
        1 for e in read_events(served.directory) if e.get("kind") == "action"
    )
    if ex_snap["controls"] and not ex_snap["controls"][0]["disabled"]:
        controls(exhibit).first.click(force=True)
        rendered(view)
        settle(view)
    actions_after = sum(
        1 for e in read_events(served.directory) if e.get("kind") == "action"
    )
    if actions_after > actions_before:
        problems.append(
            "clicking quoted <lf-check-item> inside `[data-lf-exhibit]` recorded an action event"
        )

    # 3. Verify clicking the live item's comment control opens a VISIBLE anchored comment box
    # (checking DOM presence alone would pass against idle hidden anchored comment box nodes).
    if view.locator(VISIBLE_ANCHORED_COMMENT_BOX).count() > 0:
        problems.append(
            "anchored comment box was already visible before clicking comment control"
        )
    comment_idx = _find_control(snapshot(live)["controls"], COMMENT_LABEL)
    if comment_idx is None:
        problems.append(
            f"no comment/thread button found on live <lf-check-item id={widget_id}>"
        )
    else:
        controls(live).nth(comment_idx).click()
        rendered(view)
        settle(view)
        try:
            view.locator(VISIBLE_ANCHORED_COMMENT_BOX).first.wait_for(
                state="visible", timeout=EVENT_TIMEOUT_MS
            )
        except PlaywrightTimeout:
            problems.append(
                "clicking the thread/comment button did not open a visible Leaf anchored comment box"
            )

    return (
        not problems,
        "; ".join(problems)
        or f"<lf-check-item id={widget_id}> recorded action + reload + Undo, stayed inert in exhibit, and opened a visible seated anchored comment box",
        details,
    )


def get_assert(output: str, context: dict) -> dict:
    return grade_widget(context, "widget_review_surface", _operate)
