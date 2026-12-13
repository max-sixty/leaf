"""Tests scheduled by the measured cost of their boundary."""

import pytest
from browser.threads import open_panel_thread
from click.testing import CliRunner
from interact_support import response_reference
from playwright.sync_api import expect
from render_cases_interaction import panel_comment
from render_harness import leaf_page, open_page

from leaf.commands import cli as cli_model

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_click_on_a_reply_s_draft_opens_it_in_the_panel(browser, serve):
    """A draft an agent sends in a reply opens at a click on its words in the panel's
    thread, as one on the page does. The message the reader draws it in is Leaf's own
    surface, marked as generated chrome, and a draft that took that mark for a press
    of its own would leave the click to it, so only its ✎ would open it."""
    url = serve(leaf_page("Reply draft", "<h1>Reply draft</h1>"))
    question = panel_comment(serve.page_dir, "Could you draft the note?")
    replied = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            "--done",
            response_reference(serve.page_dir, question),
            "--text",
            "Here it is:"
            + "\n\n"
            + ('<lf-draft id="reply-draft">\n<pre>The note to send.</pre></lf-draft>'),
        ],
    )
    assert replied.exit_code == 0, replied.output
    page = open_page(browser, url)
    draft = open_panel_thread(page, question).locator("lf-draft")
    draft.locator(".lf-draft-body").get_by_text("The note to send.").click(
        modifiers=["ControlOrMeta"]
    )
    expect(draft.locator("leaf-text")).to_be_focused()
