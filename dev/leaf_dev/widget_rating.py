"""Grade an authored `lf-rating` widget by operating it in a real browser.

A Promptfoo `python` assertion for `evals/widget-written-as-a-component/case.yaml`.
It serves a disposable copy of the saved page through `serving.live_copies` so the
archived eval evidence stays untouched and the temporary server closes on every exit,
opens the copy in headless Chromium, clicks one of the 1-5 rating buttons (in light
or open shadow DOM), verifies the action is admitted in `events.jsonl` with a rating
value and reflected in the widget, reloads to verify persistence, and triggers Undo
to verify the withdrawal is recorded and reflected.
"""

import re

from playwright.sync_api import Page

from leaf_dev.serving import ServedPage
from leaf_dev.widget_operate import (
    Verdict,
    grade_widget,
    snapshot,
    verify_action_reload_undo,
)

DIGIT = re.compile(r"(?<!\d)([1-5])(?!\d)")
NON_RATING = re.compile(r"\b(clear|reset|undo|remove)\b", re.IGNORECASE)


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


def _detail_records_rating(detail: dict, target: str, explicit_digit: bool) -> bool:
    values = [str(value) for value in detail.values() if value is not None]
    if not values:
        return False
    if explicit_digit:
        return any(target in value for value in values)
    return any(DIGIT.search(value) for value in values)


def _operate(view: Page, served: ServedPage) -> Verdict:
    ratings = view.locator("lf-rating")
    if ratings.count() == 0:
        return False, "no <lf-rating> element on page", {}
    rating = ratings.first
    widget_id = rating.get_attribute("id")
    if not widget_id:
        return False, "<lf-rating> has no id attribute", {}

    initial = snapshot(rating)
    chosen = _choose_button(initial["controls"])
    if isinstance(chosen, str):
        return False, f"<lf-rating id={widget_id}> {chosen}", {"widget": widget_id}
    target_index, target_rating, explicit_digit = chosen

    outcome, error = verify_action_reload_undo(
        served,
        tag="lf-rating",
        widget_id=widget_id,
        locator=rating,
        control_index=target_index,
        initial=initial,
        action_label=f"rating {target_rating}",
        verify_detail=lambda detail: (
            None
            if _detail_records_rating(detail, target_rating, explicit_digit)
            else f"admitted action detail {detail!r} did not record rating {target_rating}"
        ),
    )
    details = {"widget": widget_id, "rating": target_rating, **outcome}
    if error:
        return False, error, details
    return (
        True,
        f"<lf-rating id={widget_id}> recorded rating {target_rating},"
        " survived reload, and reverted on Undo",
        details,
    )


def get_assert(output: str, context: dict) -> dict:
    return grade_widget(context, "widget_rating", _operate)
