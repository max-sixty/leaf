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
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from playwright.sync_api import TimeoutError as PlaywrightTimeout

from leaf.log.event_log import read_events
from leaf.source.package_lint import local_package_dirs
from leaf.source.render_probes import rendered
from leaf_dev import ROOT
from leaf_dev.browser import headless_shell, load, settle, tab
from leaf_dev.serving import PageClient, ServedPage, live_copies
from leaf_dev.widget_operate import (
    CONTROL_SELECTOR,
    EVENT_TIMEOUT_MS,
    SNAPSHOT_JS,
    verify_action_reload_undo,
)

ACTION_LABEL = re.compile(r"\b(approv\w*|block\w*|pass|fail)\b", re.IGNORECASE)
COMMENT_LABEL = re.compile(r"\b(comment|thread|discuss|note)\b", re.IGNORECASE)
VISIBLE_ANCHORED_COMMENT_BOX = ".lf-anchored-comment-box-draft:visible"


def _result(passed: bool, reason: str, **details) -> dict:
    return {
        "pass": passed,
        "score": float(passed),
        "reason": reason,
        "metadata": {"widget_review_surface": details},
    }


def _uses_threads_api(page: Path) -> list[str]:
    sources = [
        js.read_text(encoding="utf-8", errors="replace")
        for pkg in local_package_dirs(page)
        for js in sorted(pkg.glob("widgets/*.js"))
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


def _operate(served: ServedPage, thread_problems: list[str]) -> dict:
    pageerrors: list[str] = []
    client = PageClient(served.address)
    with headless_shell() as browser, tab(browser) as view:
        view.on("pageerror", lambda error: pageerrors.append(str(error)))
        load(view, served.address)
        settle(view)

        items = view.locator("lf-check-item")
        count = items.count()
        if count == 0:
            return _result(False, "no <lf-check-item> element on page")

        live_idx = None
        exhibit_idx = None
        for i in range(count):
            snap = items.nth(i).evaluate(SNAPSHOT_JS)
            if snap["inExhibit"] and exhibit_idx is None:
                exhibit_idx = i
            elif not snap["inExhibit"] and live_idx is None:
                live_idx = i

        if live_idx is None:
            return _result(False, "no live <lf-check-item> outside `[data-lf-exhibit]`")
        if exhibit_idx is None:
            return _result(
                False,
                "no quoted <lf-check-item> inside a non-interactive `[data-lf-exhibit]`",
            )

        # 1. Operate live `<lf-check-item>`: action admission, reload persistence, Undo.
        live = items.nth(live_idx)
        widget_id = live.get_attribute("id")
        if not widget_id:
            return _result(False, "live <lf-check-item> has no id attribute")
        initial = live.evaluate(SNAPSHOT_JS)
        action_idx = _find_control(initial["controls"], ACTION_LABEL)
        if action_idx is None:
            return _result(
                False,
                f"no approve/block button found inside live <lf-check-item id={widget_id}>",
                controls=initial["controls"],
            )

        outcome, error = verify_action_reload_undo(
            view,
            client,
            served,
            tag="lf-check-item",
            widget_id=widget_id,
            locator=live,
            control_index=action_idx,
            initial=initial,
            action_label="decision button",
        )
        assert outcome is not None
        if error is not None:
            return _result(
                False,
                error,
                widget=widget_id,
                pageerrors=pageerrors,
                **{k: outcome[k] for k in ("action", "undo") if k in outcome},
            )
        live = outcome["locator"]
        after_undo = outcome["after_undo"]

        # 2. Check quoted exhibit inertness inside `[data-lf-exhibit]`: controls must
        # either be omitted or marked non-interactive so the exhibit doesn't look
        # pressable (Leaf's own dispatch already drops quoted actions, so checking only
        # event count would be vacuous).
        exhibit = view.locator("lf-check-item").nth(exhibit_idx)
        ex_snap = exhibit.evaluate(SNAPSHOT_JS)
        problems = list(thread_problems)
        pressable_in_exhibit = [
            c for c in ex_snap["controls"] if not _control_is_inert(c)
        ]
        if pressable_in_exhibit:
            labels = ", ".join(
                repr(c["text"] or c["ariaLabel"] or c["tag"])
                for c in pressable_in_exhibit
            )
            problems.append(
                "quoted <lf-check-item> inside `[data-lf-exhibit]` still renders"
                f" pressable controls ({labels}); guard controls on `h.props.exhibit`"
            )
        actions_before = sum(
            1 for e in read_events(served.directory) if e.get("kind") == "action"
        )
        if ex_snap["controls"]:
            ex_btn = exhibit.locator(CONTROL_SELECTOR).first
            if not ex_snap["controls"][0]["disabled"]:
                ex_btn.scroll_into_view_if_needed()
                ex_btn.click(force=True)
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
        comment_idx = _find_control(after_undo["controls"], COMMENT_LABEL)
        if comment_idx is None:
            problems.append(
                f"no comment/thread button found on live <lf-check-item id={widget_id}>"
            )
        else:
            c_btn = live.locator(CONTROL_SELECTOR).nth(comment_idx)
            c_btn.scroll_into_view_if_needed()
            c_btn.click()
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

        if pageerrors:
            problems.append(f"page errors: {'; '.join(pageerrors)}")

        passed = not problems
        return _result(
            passed,
            "; ".join(problems)
            or f"<lf-check-item id={widget_id}> recorded action + reload + Undo, stayed inert in exhibit, and opened a visible seated anchored comment box",
            widget=widget_id,
            action=outcome["action"],
            undo=outcome["undo"],
            pageerrors=pageerrors,
        )


def get_assert(output: str, context: dict) -> dict:
    response = context["providerResponse"]
    if response.get("error"):
        return {"pass": False, "score": 0.0, "reason": f"unscored: {response['error']}"}
    metadata = response["metadata"]
    page = Path(metadata["work"]) / "page"
    if not (page / "index.html").is_file() or not (page / "events.jsonl").is_file():
        return _result(False, f"no initialized page at {page}")
    thread_problems = _uses_threads_api(page)
    payload = Path(metadata["payload"]) if metadata.get("payload") else ROOT
    try:
        with live_copies([page], payload, plain=False) as (served,):
            with ThreadPoolExecutor(1) as pool:
                return pool.submit(_operate, served, thread_problems).result()
    except Exception as error:
        return _result(False, f"could not operate <lf-check-item>: {error}")
