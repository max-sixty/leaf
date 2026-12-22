"""Run widget graders on disposable live copies of the saved eval page."""

import json
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from playwright.sync_api import Locator, Page
from playwright.sync_api import TimeoutError as PlaywrightTimeout

from leaf.base.event_reader import read_events
from leaf.source.render_probes import rendered, wait_until_ready
from leaf_dev import ROOT
from leaf_dev.browser import headless_shell, load, settle, tab
from leaf_dev.in_page import key_routes
from leaf_dev.serving import PageClient, ServedPage, live_copies

EVENT_TIMEOUT_MS = 8000
Verdict = tuple[bool, str, dict]


def grade_widget(
    context: dict, name: str, operate: Callable[[Page, ServedPage], Verdict]
) -> dict:
    metadata = context["providerResponse"]["metadata"]
    page = Path(metadata["work"]) / "page"
    payload = Path(metadata["payload"]) if metadata.get("payload") else ROOT

    def run(served: ServedPage) -> Verdict:
        errors: list[str] = []
        with headless_shell() as browser, tab(browser) as view:
            view.on("pageerror", lambda error: errors.append(str(error)))
            load(view, served.address)
            passed, reason, details = operate(view, served)
        if errors:
            problem = f"page errors: {'; '.join(errors)}"
            return (
                False,
                problem if passed else f"{reason}; {problem}",
                {**details, "pageerrors": errors},
            )
        return passed, reason, details

    if not (page / "index.html").is_file() or not (page / "events.jsonl").is_file():
        passed, reason, details = False, f"no initialized page at {page}", {}
    else:
        try:
            # Playwright's sync API needs a thread without a running event loop.
            with (
                live_copies([page], payload, plain=False) as (served,),
                ThreadPoolExecutor(1) as pool,
            ):
                passed, reason, details = pool.submit(run, served).result()
        except Exception as error:
            passed, reason, details = False, f"could not run {name}: {error}", {}
    return {
        "pass": passed,
        "score": float(passed),
        "reason": reason,
        "metadata": {name: details},
    }


def controls(widget: Locator) -> Locator:
    return widget.locator(
        "button, [role='button'], [role='radio'], input[type='radio']"
    )


def snapshot(widget: Locator) -> dict:
    # The index chosen here must address the same button in controls(widget).nth().
    return {
        "text": widget.evaluate("""el => [el.shadowRoot, el]
            .map(root => root?.textContent?.trim() || "").join(" ").trim()"""),
        "controls": controls(widget).evaluate_all("""nodes => nodes.map(node => ({
        tag: node.tagName.toLowerCase(),
        text: (node.textContent || "").trim(),
        ariaLabel: node.getAttribute("aria-label") || "",
        title: node.getAttribute("title") || "",
        value: node.getAttribute("value") || "",
        dataValue:
          node.getAttribute("data-value") || node.getAttribute("data-rating") || "",
        part: node.getAttribute("data-lf-part") || "",
        ariaPressed: node.getAttribute("aria-pressed"),
        ariaChecked: node.getAttribute("aria-checked"),
        ariaCurrent: node.getAttribute("aria-current"),
        ariaDisabled: node.getAttribute("aria-disabled"),
        disabled: Boolean(node.disabled),
        inert: Boolean(node.closest("[inert]")),
        pointerEvents: getComputedStyle(node).pointerEvents,
        checked: Boolean(node.checked),
        dataSelected:
          node.getAttribute("data-selected") ??
          node.getAttribute("data-active") ??
          node.getAttribute("data-state"),
        className: typeof node.className === "string" ? node.className : "",
        style: node.getAttribute("style") || "",
      }))"""),
    }


def event_post(kind: str, widget_id: str | None = None):
    def matches(response) -> bool:
        if response.request.method != "POST" or "/api/event" not in response.url:
            return False
        try:
            body = json.loads(response.request.post_data or "")
        except ValueError:
            return False
        if body.get("kind") != kind:
            return False
        return widget_id is None or body.get("widget") == widget_id

    return matches


def verify_action_reload_undo(
    served: ServedPage,
    *,
    tag: str,
    widget_id: str,
    locator: Locator,
    control_index: int,
    initial: dict,
    action_label: str,
    verify_detail: Callable[[dict], str | None] | None = None,
) -> tuple[dict, str | None]:
    """Click `control_index` inside `locator`, then verify action admission, visible
    update, reload persistence, Undo admission (`undoes == action.id`), and revert.

    Returns `(details, None)` on success or `(partial_details, error_message)` on failure.
    """
    view = locator.page
    client = PageClient(served.address)
    control = controls(locator).nth(control_index)
    control.scroll_into_view_if_needed()
    rendered(view)
    try:
        with view.expect_response(
            event_post("action", widget_id), timeout=EVENT_TIMEOUT_MS
        ) as reply:
            control.click()
    except PlaywrightTimeout:
        return {}, (
            f"clicking {action_label} on <{tag} id={widget_id}> posted no action event"
        )

    response = reply.value
    if response.status != 200:
        return {}, (
            f"server refused action on <{tag} id={widget_id}>"
            f" (HTTP {response.status}): {response.text()[:200]}"
        )
    action_event = response.json()["event"]
    wait_until_ready(view, client.state())
    settle(view)

    admitted = next(
        (
            event
            for event in read_events(served.directory)
            if event.get("id") == action_event["id"]
        ),
        None,
    )
    if (
        admitted is None
        or admitted.get("kind") != "action"
        or admitted.get("widget") != widget_id
    ):
        return {"action": action_event}, (
            f"action {action_event['id']} was not admitted for <{tag} id={widget_id}>"
        )
    if verify_detail is not None:
        if detail_error := verify_detail(admitted.get("detail") or {}):
            return {"action": admitted}, detail_error

    view.evaluate("() => document.activeElement?.blur()")
    rendered(view)
    after_click = snapshot(locator)
    if after_click["controls"] != initial["controls"]:
        surface = "controls"
    elif after_click["text"] != initial["text"]:
        surface = "text"
    else:
        return {"action": admitted}, (
            f"<{tag} id={widget_id}> did not reflect {action_label} after click"
        )

    view.reload()
    settle(view)
    after_reload = snapshot(locator)
    if after_reload[surface] != after_click[surface]:
        return {"action": admitted, "surface": surface}, (
            f"recorded action on <{tag} id={widget_id}> did not survive reload"
        )

    view.evaluate("() => document.activeElement?.blur()")
    try:
        key_routes.undo_offered.wait(view, timeout=EVENT_TIMEOUT_MS)
    except PlaywrightTimeout:
        return {"action": admitted}, (
            f"history.undo was not available after acting on <{tag} id={widget_id}>"
        )
    try:
        with view.expect_response(
            event_post("undo"), timeout=EVENT_TIMEOUT_MS
        ) as undo_reply:
            view.keyboard.press("ControlOrMeta+z")
    except PlaywrightTimeout:
        return {
            "action": admitted
        }, f"Undo posted no undo event for <{tag} id={widget_id}>"

    undo_response = undo_reply.value
    if undo_response.status != 200:
        return {"action": admitted}, (
            f"server refused Undo for <{tag} id={widget_id}>"
            f" (HTTP {undo_response.status}): {undo_response.text()[:200]}"
        )
    undo_event = undo_response.json()["event"]
    wait_until_ready(view, client.state())
    settle(view)

    admitted_undo = next(
        (
            event
            for event in read_events(served.directory)
            if event.get("id") == undo_event["id"]
        ),
        None,
    )
    if (
        admitted_undo is None
        or admitted_undo.get("kind") != "undo"
        or admitted_undo.get("undoes") != action_event["id"]
    ):
        return {"action": admitted, "undo": admitted_undo}, (
            f"Undo did not record withdrawal of action {action_event['id']}"
        )

    view.evaluate("() => document.activeElement?.blur()")
    rendered(view)
    after_undo = snapshot(locator)
    if after_undo[surface] != initial[surface]:
        return {"action": admitted, "undo": admitted_undo, "surface": surface}, (
            f"<{tag} id={widget_id}> did not revert after Undo"
        )

    return {"action": admitted, "undo": admitted_undo, "surface": surface}, None
