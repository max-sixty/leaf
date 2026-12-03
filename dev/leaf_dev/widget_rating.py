"""Grade an authored `lf-rating` widget by operating it in a real browser.

A Promptfoo `python` assertion for `evals/widget-written-as-a-component/case.yaml`.
It serves a disposable copy of the saved page through `serving.live_copies` so the
archived eval evidence stays untouched and the temporary server closes on every exit,
opens the copy in headless Chromium, clicks one of the 1-5 rating buttons (in light
or open shadow DOM), verifies the action is admitted in `events.jsonl` with a rating
value and reflected in the widget, reloads to verify persistence, and triggers Undo
to verify the withdrawal is recorded and reflected.
"""

import json
import re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from playwright.sync_api import TimeoutError as PlaywrightTimeout

from leaf.log.event_log import read_events
from leaf.source.render_checks import rendered, wait_until_ready
from leaf_dev import ROOT
from leaf_dev.browser import CHECK_API, headless_shell, load, settle, tab
from leaf_dev.serving import PageClient, ServedPage, live_copies

CONTROL_SELECTOR = "button, [role='button'], [role='radio'], input[type='radio']"
DIGIT = re.compile(r"(?<!\d)([1-5])(?!\d)")
NON_RATING = re.compile(r"\b(clear|reset|undo|remove)\b", re.IGNORECASE)
EVENT_TIMEOUT_MS = 8000

_SNAPSHOT_JS = f"""(el) => {{
  const selector = {json.dumps(CONTROL_SELECTOR)};
  const roots = el.shadowRoot ? [el.shadowRoot, el] : [el];
  const seen = new Set();
  const controls = [];
  for (const root of roots) {{
    for (const node of root.querySelectorAll(selector)) {{
      if (seen.has(node)) continue;
      seen.add(node);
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
  return {{ controls, text }};
}}"""

_INSTALL_UNDO_CHECK_JS = f"""async () => {{
  const {{ availableCommandRoutes, readAtom }} = await {CHECK_API};
  globalThis.__lfCanUndo = () => {{
    for (const [row] of availableCommandRoutes(readAtom)) {{
      if (row.id === "history.undo") return true;
    }}
    return false;
  }};
}}"""


def _result(passed: bool, reason: str, **details) -> dict:
    return {
        "pass": passed,
        "score": float(passed),
        "reason": reason,
        "metadata": {"widget_rating": details},
    }


def _rating_digit(control: dict) -> str | None:
    for field in ("dataValue", "value", "text", "ariaLabel", "title", "part"):
        if match := DIGIT.search(control.get(field) or ""):
            return match.group(1)
    return None


def _is_active(control: dict) -> bool:
    return (
        control.get("ariaPressed") == "true"
        or control.get("ariaChecked") == "true"
        or bool(control.get("checked"))
        or control.get("ariaCurrent") in ("true", "page", "step")
        or control.get("dataSelected") in ("true", "selected", "active")
    )


def _choose_button(controls: list[dict]) -> tuple[int, str, bool] | str:
    """Pick an unselected rating button from `controls`, returning `(index, digit,
    explicit_digit)` or a failure message when fewer than five rating buttons exist."""
    by_digit: dict[str, int] = {}
    for index, control in enumerate(controls):
        if digit := _rating_digit(control):
            by_digit.setdefault(digit, index)
    if set(by_digit) == {"1", "2", "3", "4", "5"}:
        candidates = [(by_digit[d], d, True) for d in ("4", "2", "3", "5", "1")]
    else:
        unlabeled = [
            index
            for index, control in enumerate(controls)
            if not NON_RATING.search(
                f"{control.get('text', '')} {control.get('ariaLabel', '')}"
            )
        ]
        if len(unlabeled) < 5:
            return f"drew {len(unlabeled)} rating buttons, expected at least 5"
        candidates = [(unlabeled[pos - 1], str(pos), False) for pos in (4, 2, 3, 5, 1)]
    for index, digit, explicit in candidates:
        if not _is_active(controls[index]):
            return index, digit, explicit
    return candidates[0]


def _event_post(kind: str, widget_id: str | None = None):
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


def _detail_records_rating(detail: dict, target: str, explicit_digit: bool) -> bool:
    values = [str(value) for value in detail.values() if value is not None]
    if not values:
        return False
    if explicit_digit:
        return any(target in value for value in values)
    return any(DIGIT.search(value) for value in values)


def _operate(served: ServedPage) -> dict:
    pageerrors: list[str] = []
    client = PageClient(served.address)
    with headless_shell() as browser, tab(browser) as view:
        view.on("pageerror", lambda error: pageerrors.append(str(error)))
        load(view, served.address)

        ratings = view.locator("lf-rating")
        if ratings.count() == 0:
            return _result(False, "no <lf-rating> element on page")
        rating = ratings.first
        widget_id = rating.get_attribute("id")
        if not widget_id:
            return _result(False, "<lf-rating> has no id attribute")

        initial = rating.evaluate(_SNAPSHOT_JS)
        chosen = _choose_button(initial["controls"])
        if isinstance(chosen, str):
            return _result(
                False, f"<lf-rating id={widget_id}> {chosen}", widget=widget_id
            )
        target_index, target_rating, explicit_digit = chosen

        control = rating.locator(CONTROL_SELECTOR).nth(target_index)
        control.scroll_into_view_if_needed()
        rendered(view)
        try:
            with view.expect_response(
                _event_post("action", widget_id), timeout=EVENT_TIMEOUT_MS
            ) as reply:
                control.click()
        except PlaywrightTimeout:
            return _result(
                False,
                f"clicking rating {target_rating} on <lf-rating id={widget_id}>"
                " posted no action event",
                widget=widget_id,
                rating=target_rating,
                pageerrors=pageerrors,
            )

        response = reply.value
        if response.status != 200:
            return _result(
                False,
                f"server refused rating action on <lf-rating id={widget_id}>"
                f" (HTTP {response.status}): {response.text()[:200]}",
                widget=widget_id,
                rating=target_rating,
                pageerrors=pageerrors,
            )
        answer = response.json()
        action_event = answer["event"]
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
            return _result(
                False,
                f"action {action_event['id']} was not admitted for <lf-rating id={widget_id}>",
                widget=widget_id,
                rating=target_rating,
                action=action_event,
            )
        detail = admitted.get("detail") or {}
        if not _detail_records_rating(detail, target_rating, explicit_digit):
            return _result(
                False,
                f"admitted action detail {detail!r} did not record rating {target_rating}",
                widget=widget_id,
                rating=target_rating,
                action=admitted,
            )

        view.evaluate("() => document.activeElement?.blur()")
        rendered(view)
        after_click = rating.evaluate(_SNAPSHOT_JS)
        if after_click["controls"] != initial["controls"]:
            surface = "controls"
        elif after_click["text"] != initial["text"]:
            surface = "text"
        else:
            return _result(
                False,
                f"<lf-rating id={widget_id}> did not reflect rating {target_rating}"
                " after click",
                widget=widget_id,
                rating=target_rating,
                action=admitted,
            )

        view.reload()
        settle(view)
        rating = view.locator(f"lf-rating[id={json.dumps(widget_id)}]").first
        after_reload = rating.evaluate(_SNAPSHOT_JS)
        if (
            after_reload[surface] != after_click[surface]
            or after_reload[surface] == initial[surface]
        ):
            return _result(
                False,
                f"recorded rating {target_rating} on <lf-rating id={widget_id}>"
                " did not survive reload",
                widget=widget_id,
                rating=target_rating,
                action=admitted,
                surface=surface,
            )

        view.evaluate("() => document.activeElement?.blur()")
        view.evaluate(_INSTALL_UNDO_CHECK_JS)
        try:
            view.wait_for_function(
                "() => globalThis.__lfCanUndo()", timeout=EVENT_TIMEOUT_MS
            )
        except PlaywrightTimeout:
            return _result(
                False,
                f"history.undo was not available after rating <lf-rating id={widget_id}>",
                widget=widget_id,
                rating=target_rating,
                action=admitted,
            )
        try:
            with view.expect_response(
                _event_post("undo"), timeout=EVENT_TIMEOUT_MS
            ) as undo_reply:
                view.keyboard.press("ControlOrMeta+z")
        except PlaywrightTimeout:
            return _result(
                False,
                f"Undo posted no undo event for <lf-rating id={widget_id}>",
                widget=widget_id,
                rating=target_rating,
                action=admitted,
                pageerrors=pageerrors,
            )

        undo_response = undo_reply.value
        if undo_response.status != 200:
            return _result(
                False,
                f"server refused Undo for <lf-rating id={widget_id}>"
                f" (HTTP {undo_response.status}): {undo_response.text()[:200]}",
                widget=widget_id,
                rating=target_rating,
                action=admitted,
                pageerrors=pageerrors,
            )
        undo_answer = undo_response.json()
        undo_event = undo_answer["event"]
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
            return _result(
                False,
                f"Undo did not record withdrawal of action {action_event['id']}",
                widget=widget_id,
                rating=target_rating,
                action=admitted,
                undo=admitted_undo,
            )

        view.evaluate("() => document.activeElement?.blur()")
        rendered(view)
        after_undo = rating.evaluate(_SNAPSHOT_JS)
        if (
            after_undo[surface] != initial[surface]
            or after_undo[surface] == after_click[surface]
        ):
            return _result(
                False,
                f"<lf-rating id={widget_id}> did not revert after Undo",
                widget=widget_id,
                rating=target_rating,
                action=admitted,
                undo=admitted_undo,
                surface=surface,
            )

        if pageerrors:
            return _result(
                False,
                f"page errors while operating <lf-rating id={widget_id}>:"
                f" {'; '.join(pageerrors)}",
                widget=widget_id,
                rating=target_rating,
                action=admitted,
                undo=admitted_undo,
                pageerrors=pageerrors,
            )

        return _result(
            True,
            f"<lf-rating id={widget_id}> recorded rating {target_rating},"
            " survived reload, and reverted on Undo",
            widget=widget_id,
            rating=target_rating,
            action=admitted,
            undo=admitted_undo,
            surface=surface,
        )


def get_assert(output: str, context: dict) -> dict:
    response = context["providerResponse"]
    if response.get("error"):
        return {"pass": False, "score": 0.0, "reason": f"unscored: {response['error']}"}
    metadata = response["metadata"]
    page = Path(metadata["work"]) / "page"
    if not (page / "index.html").is_file() or not (page / "events.jsonl").is_file():
        return _result(False, f"no initialized page at {page}")
    payload = Path(metadata["payload"]) if metadata.get("payload") else ROOT
    try:
        with live_copies([page], payload, plain=False) as (served,):
            # Playwright's sync API refuses a thread that already runs an event loop
            # (such as a pytest worker holding its own browser fixture).
            with ThreadPoolExecutor(1) as pool:
                return pool.submit(_operate, served).result()
    except Exception as error:
        return _result(False, f"could not operate <lf-rating>: {error}")
