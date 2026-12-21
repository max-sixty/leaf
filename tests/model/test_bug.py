"""`leaf bug` drafts a public issue that finds an error in Leaf's code and gives away
nothing of the user's."""

import interact_support
import pytest

from leaf.commands import bug
from leaf.log.observation_log import (
    append_observations,
    client_records,
    fault_detail,
)
from leaf.serving.reader import observe_reader

SECRET = "acquisition-of-initech"
AGENT = "Mozilla/5.0 (X11; Linux x86_64; rv:148.0) Gecko/20100101 Firefox/148.0"


@pytest.fixture
def page(initialized_page, tmp_path):
    destination = tmp_path / SECRET
    initialized_page(destination, [])
    return destination


def browser_error(sequence, stack):
    return {
        "observed_at": "2099-01-01T00:00:00.000Z",
        "sequence": sequence,
        "monotonic_ms": sequence * 100,
        "visibility": "visible",
        "type": "error",
        "message": SECRET,
        "stack": stack,
    }


def leaf_fault():
    """An error Leaf's own code raises over the user's words."""
    try:
        bug.observation_time(SECRET)
    except ValueError as error:
        return error


def test_the_draft_names_where_leaf_failed_and_nothing_of_the_users(page):
    observe_reader(
        page,
        {
            "viewport": {"width": 800, "height": 600},
            "color_scheme": "light",
            "user_agent": AGENT,
        },
    )
    served = "http://macbook.tail.ts.net:6000/revisions/3abd338794128a83"
    append_observations(
        page,
        [
            {
                "source": "server",
                "type": "lifetime_check_failed",
                "error": "ValueError",
                "detail": fault_detail(leaf_fault()),
            },
            # Chrome and Firefox write a stack differently.
            *client_records(
                "tab",
                "/",
                [
                    browser_error(
                        1,
                        f"TypeError: {SECRET}\n"
                        f"    at raise ({served}/runtime/transport/errors.js:162:20)",
                    ),
                    browser_error(2, f"send@{served}/runtime/host/delivery.js:268:22"),
                    browser_error(3, f"Error: {SECRET}\n    at {served}/page/app.js:1"),
                ],
            ),
        ],
    )

    draft = interact_support.leaf("bug", page).output

    assert AGENT in draft
    assert "TypeError: runtime/transport/errors.js:162\n" in draft
    assert "error: runtime/host/delivery.js:268\n" in draft
    assert "ValueError: src/leaf/log/observation_log.py:" in draft
    assert "app.js" not in draft
    for private in (SECRET, str(page.parent), "macbook"):
        assert private not in draft


def test_a_command_that_crashes_records_where(page, monkeypatch):
    def crash(*_args, **_kwargs):
        raise leaf_fault()

    monkeypatch.setattr(bug, "read_reader", crash)
    assert isinstance(interact_support.leaf("bug", page).exception, ValueError)
    monkeypatch.undo()

    draft = interact_support.leaf("bug", page).output

    assert "ValueError: " in draft
    assert "src/leaf/commands/bug.py:" in draft
    assert SECRET not in draft


def test_a_leaf_that_never_made_a_page_still_drafts_a_report():
    draft = interact_support.leaf("bug").output
    assert "- Leaf " in draft
    assert "errors" not in draft
