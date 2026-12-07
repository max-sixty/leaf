"""Shared browser operation helpers for deterministic widget eval graders.

Used by `widget_rating.py` and `widget_review_surface.py` so every stateful widget
grader exercises the full action -> log admission -> visible update -> reload
persistence -> `history.undo` -> undo admission -> visible revert cycle without
copying Playwright boilerplate.
"""

import json
from collections.abc import Callable

from playwright.sync_api import TimeoutError as PlaywrightTimeout

from leaf.log.event_log import read_events
from leaf.source.render_checks import rendered, wait_until_ready
from leaf_dev.browser import CHECK_API, settle
from leaf_dev.serving import PageClient, ServedPage

CONTROL_SELECTOR = "button, [role='button'], [role='radio'], input[type='radio']"
EVENT_TIMEOUT_MS = 8000

SNAPSHOT_JS = f"""(el) => {{
  const selector = {json.dumps(CONTROL_SELECTOR)};
  const roots = el.shadowRoot ? [el.shadowRoot, el] : [el];
  const seen = new Set();
  const controls = [];
  for (const root of roots) {{
    for (const node of root.querySelectorAll(selector)) {{
      if (seen.has(node)) continue;
      seen.add(node);
      const cs = getComputedStyle(node);
      controls.push({{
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
        pointerEvents: cs.pointerEvents,
        checked: Boolean(node.checked),
        dataSelected:
          node.getAttribute("data-selected") ??
          node.getAttribute("data-active") ??
          node.getAttribute("data-state"),
        className: typeof node.className === "string" ? node.className : "",
        style: node.getAttribute("style") || "",
      }});
    }}
  }}
  const text = roots.map((root) => (root.textContent || "").trim()).join(" ").trim();
  return {{
    controls,
    text,
    inExhibit: el.matches("[data-lf-exhibit] *"),
  }};
}}"""

INSTALL_UNDO_CHECK_JS = f"""async () => {{
  const {{ availableCommandRoutes, readAtom }} = await {CHECK_API};
  globalThis.__lfCanUndo = () => {{
    for (const [row] of availableCommandRoutes(readAtom)) {{
      if (row.id === "history.undo") return true;
    }}
    return false;
  }};
}}"""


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
    view,
    client: PageClient,
    served: ServedPage,
    *,
    tag: str,
    widget_id: str,
    locator,
    control_index: int,
    initial: dict,
    action_label: str = "control",
    verify_detail: Callable[[dict], str | None] | None = None,
) -> tuple[dict | None, str | None]:
    """Click `control_index` inside `locator`, then verify action admission, visible
    update, reload persistence, Undo admission (`undoes == action.id`), and revert.

    Returns `(details, None)` on success or `(partial_details, error_message)` on failure.
    """
    control = locator.locator(CONTROL_SELECTOR).nth(control_index)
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
    after_click = locator.evaluate(SNAPSHOT_JS)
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
    reloaded = view.locator(f"{tag}[id={json.dumps(widget_id)}]").first
    after_reload = reloaded.evaluate(SNAPSHOT_JS)
    if (
        after_reload[surface] != after_click[surface]
        or after_reload[surface] == initial[surface]
    ):
        return {"action": admitted, "surface": surface}, (
            f"recorded action on <{tag} id={widget_id}> did not survive reload"
        )

    view.evaluate("() => document.activeElement?.blur()")
    view.evaluate(INSTALL_UNDO_CHECK_JS)
    try:
        view.wait_for_function(
            "() => globalThis.__lfCanUndo()", timeout=EVENT_TIMEOUT_MS
        )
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
    after_undo = reloaded.evaluate(SNAPSHOT_JS)
    if (
        after_undo[surface] != initial[surface]
        or after_undo[surface] == after_click[surface]
    ):
        return {"action": admitted, "undo": admitted_undo, "surface": surface}, (
            f"<{tag} id={widget_id}> did not revert after Undo"
        )

    return {
        "action": admitted,
        "undo": admitted_undo,
        "surface": surface,
        "after_undo": after_undo,
        "locator": reloaded,
    }, None
