"""The demo agent's answer to a press on a page's own control: where its words go, and
that the press ends only with them on the page."""

import re

import pytest
from click.testing import CliRunner
from interact_support import PLUGIN_ROOT, owed_answers

from leaf_website import saved_choice
from leaf_website.saved_choice import main, with_answer
from process.website_server import page_with_a_request, press_row
from process.website_server.test_turn_answers import _page_pick

PAGE = """<main>
<lf-playground id="scale"><form><fieldset><button type="button">Soft</button></fieldset>
<footer><button>Save</button><button type="reset">Reset</button></footer></form></lf-playground>
<lf-options id="when"><lf-option id="now">Now</lf-option><lf-option id="later">Later</lf-option></lf-options>
<lf-deck id="cards"><section><lf-options id="card"><lf-option id="keep">Keep</lf-option></lf-options></section></lf-deck>
</main>"""


@pytest.mark.parametrize(
    "widget, detail, around",
    [
        ("scale", {"values": {}}, ("Reset</button>", "</footer>")),
        ("when", {"value": ["now"]}, ("Now", "</lf-option>")),
        ("when", {"value": [], "words": ["On Monday"]}, ("</lf-options>", "<lf-deck")),
        ("card", {"value": ["keep"]}, ("</lf-options>", "<lf-deck")),
    ],
    ids=["a form", "an option", "their own words", "a card in a deck"],
)
def test_an_answer_goes_where_the_visitor_pressed(widget, detail, around):
    """And the next one to the same control takes its place, wherever that puts it."""
    page = with_answer(
        PAGE, {"id": "p1", "widget": widget, "detail": detail}, "You chose this."
    )
    before, _, rest = re.split(r"<(p|dialog)\b[^>]*demo-choice.*?</\1>", page)
    assert before.rstrip().endswith(around[0])
    assert rest.lstrip().startswith(around[1])

    press = {"id": "p2", "widget": widget, "detail": {"value": ["later"]}}
    again = with_answer(page, press, "You chose it.")
    assert again.count("demo-choice") == 1
    assert "You chose it" in again


def test_controls_side_by_side_keep_their_own_answers():
    page = PAGE
    for widget in ("when", "card"):
        press = {"id": "p1", "widget": widget, "detail": {"value": []}}
        page = with_answer(page, press, "You chose this.")
    assert page.count("You chose this") == 2


def test_answering_a_press_writes_the_words_and_ends_it(page_dir, monkeypatch):
    monkeypatch.chdir(page_dir)
    monkeypatch.setenv("PATH", str(PLUGIN_ROOT / "bin"), prepend=":")
    pick = _page_pick(page_dir)
    assert [owed["input"] for owed in owed_answers(page_dir)] == [pick["id"]]

    def answer(control):
        return CliRunner().invoke(main, [control, "to go < first", "backfill it."])

    # An id that names no press, such as the delivery's own, changes nothing.
    source = (page_dir / "index.html").read_text()
    refused = answer(pick["id"])
    assert (refused.exit_code, "choice" in refused.output) == (1, True)
    assert (page_dir / "index.html").read_text() == source

    assert answer("choice").exit_code == 0
    assert (
        "You chose to go &lt; first. In your own project, the agent would backfill it. "
        "This is a demo" in (page_dir / "index.html").read_text()
    )
    assert owed_answers(page_dir) == []


def test_a_press_that_only_asks_for_the_agent_is_answered_after_its_control(
    page_dir, monkeypatch
):
    """It opens no task, so there is none to end, and its answer stays in view, since its
    control may fill the window, until the visitor closes it. Each press's answer is a
    box of its own, so closing one leaves the next open."""
    monkeypatch.chdir(page_dir)
    monkeypatch.setattr(
        saved_choice.subprocess, "run", lambda args: pytest.fail(f"ran {args}")
    )
    page_with_a_request(page_dir)

    def answer(chose, control="row"):
        return CliRunner().invoke(main, [control, chose, "file it"])

    press_row(page_dir, "edit")
    refused = answer("to archive it")
    assert (refused.exit_code, "none" in refused.output) == (1, True)

    for chose in ("to archive it", "to archive it again"):
        press = press_row(page_dir)
        assert answer(chose).exit_code == 0
        source = (page_dir / "index.html").read_text()
        assert source.count("You chose") == 1
        assert (
            f'</lf-archive>\n<dialog open id="answer-{press["id"]}" '
            'class="demo-choice demo-choice-after" data-control="row" '
            f'data-press="{press["id"]}"><p>You chose {chose}. In your own project, '
            "the agent would file it." in source
        )
        assert (
            f'<button command="close" commandfor="answer-{press["id"]}">Close</button>'
            "</dialog>" in source
        )

    refused = answer("this", "choice")
    assert (refused.exit_code, "row" in refused.output) == (1, True)
