"""Tests scheduled by the measured cost of their boundary."""

import pytest
from browser.threads import open_panel_thread
from interact_support import WIDGET_FIXTURES
from playwright.sync_api import expect
from render_cases_navigation import source_revision
from render_harness import (
    expect_comment_notes,
    leaf_page,
    open_page,
    panel_settled,
    sending,
    write,
)

from leaf.log import event_log as events_model
from leaf.records import page_data as page_data_model

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_comment_on_an_identified_datum_follows_the_subject_across_replacements(
    browser, serve
):
    """The emitter's subject survives even when its rendering key changes."""
    authored = leaf_page(
        "keyed data projection",
        '<h1 id="title">Deployments</h1><lf-feed id="deployments" source="deployments"></lf-feed>',
    )
    feed = {
        "description": "A live deployment feed.",
        "attributes": {
            "properties": {
                "source": {"type": "string"},
            },
            "required": ["id", "source"],
        },
        "content": "empty",
        "inputs": {
            "rows": {
                "contract": "deployment-rows",
                "source": "source",
                "property": "value",
            }
        },
        "example": '<lf-feed id="example-feed" source="deployments"></lf-feed>',
    }
    contract = {
        "description": "Deployment records with durable ids.",
        "schema": {
            "type": "object",
            "properties": {
                "rows": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "id": {"type": "string"},
                            "label": {"type": "string"},
                            "updated": {"type": "integer"},
                        },
                        "required": ["id", "label", "updated"],
                        "additionalProperties": False,
                    },
                },
            },
            "required": ["rows"],
            "additionalProperties": False,
        },
    }
    url = serve(
        authored,
        layer_registry={
            "lf-feed": feed,
            "$data": {"contracts": {"deployment-rows": contract}},
        },
        layer_widgets={
            "lf-feed.js": (WIDGET_FIXTURES / "keyed-record-feed.js").read_text()
        },
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "deployments",
        {
            "rows": [
                {"id": "a", "label": "Alpha", "updated": 1},
                {"id": "b", "label": "Beta", "updated": 1},
            ]
        },
    )
    page = open_page(browser, url)
    page.locator('[data-lf-datum="a-1"]').click(click_count=3)
    page.locator(".lf-response-control").click()
    write(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "Check this deployment.",
    )
    with sending(page, "the keyed record comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    comment = next(
        e for e in events_model.read_events(serve.page_dir) if e["kind"] == "comment"
    )
    assert comment["anchor"]["datum"] == "a-1"
    assert comment["anchor"]["source"] == "deployments"
    assert comment["anchor"]["identity"] == "a"
    seen = comment["anchor"]["source_revision"]

    page.locator('[data-lf-datum="a-1"]').click(modifiers=["Alt"])
    page.keyboard.press("Tab")
    reaction = page.locator('.lf-anchored-comment-box .lf-react[data-lf-emoji="👍"]')
    expect(reaction).to_be_visible()
    with sending(page, "the record reaction"):
        reaction.click()
    marked = next(
        e for e in events_model.read_events(serve.page_dir) if e.get("emoji") == "👍"
    )
    assert marked["emoji"] == "👍"
    assert marked["anchor"]["identity"] == "a"
    assert "quote" not in marked["anchor"]

    page.locator('[data-lf-datum="a-1"]').click(click_count=3)
    draft = page.locator(".lf-response-control")
    write(draft, "Keep this draft with the row.")
    expect(draft).to_be_focused()

    page_data_model.cmd_data_set(
        serve.page_dir,
        "deployments",
        {
            "rows": [
                {"id": "b", "label": "Alpha", "updated": 1},
                {"id": "a", "label": "Alpha", "updated": 2},
            ]
        },
    )
    current = source_revision(serve.page_dir, "deployments")
    assert current != seen
    row = page.locator('[data-lf-datum="a-2"]')
    expect(row).to_have_attribute("data-lf-source-revision", current)
    expect(row).to_contain_text("Alpha 2")
    # The row's threads stand on it where it moved, as its comment notes say, and none
    # on the row that took its old place.
    expect_comment_notes(page, '[data-lf-datum="a-2"]', 1)
    expect(draft).to_have_js_property("value", "Keep this draft with the row.")
    expect(draft).to_be_focused()
    expect_comment_notes(page, '[data-lf-datum="b-1"]', 0)

    with sending(page, "the kept draft"):
        draft.press("ControlOrMeta+Enter")
    # The first comment's head says its row changed since the user commented.
    expect(
        open_panel_thread(page, comment["id"]).locator(".lf-anchor-status")
    ).to_have_text("Changed")
    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)
    drafted = next(
        e
        for e in events_model.read_events(serve.page_dir)
        if e.get("text") == "Keep this draft with the row."
    )
    assert drafted["anchor"]["source_revision"] == seen
    assert drafted["anchor"]["identity"] == "a"

    row.click(modifiers=["Alt"])
    page.keyboard.press("Tab")
    expect(reaction).to_have_attribute("aria-pressed", "true")
    with sending(page, "the record reaction withdrawal"):
        reaction.click()
    withdrawn = next(
        e for e in events_model.read_events(serve.page_dir) if e["kind"] == "undo"
    )
    assert withdrawn["undoes"] == marked["id"]

    # A put-away draft follows the subject too: after selecting another passage opens
    # its empty box and a replacement re-mints the row's anchor, aiming at the row again
    # brings its stored words back.
    row.click(modifiers=["Alt"])
    expect(draft).to_be_focused()
    write(draft, "Hold this hidden draft.")
    page.keyboard.press("Escape")
    page.locator("#title").click(click_count=3)
    expect(draft).to_be_visible()
    expect(draft).to_have_js_property("value", "")
    # The title's box stands under it at the full measure, over the rows, so Escape
    # puts it away before the row is aimed at again.
    page.keyboard.press("Escape")
    expect(draft).to_be_hidden()
    page_data_model.cmd_data_set(
        serve.page_dir,
        "deployments",
        {
            "rows": [
                {"id": "b", "label": "Beta", "updated": 1},
                {"id": "a", "label": "Alpha", "updated": 2},
            ]
        },
    )
    replaced = source_revision(serve.page_dir, "deployments")
    assert replaced != current
    expect(row).to_have_attribute("data-lf-source-revision", replaced)
    row.click(modifiers=["Alt"])
    expect(draft).to_be_focused()
    expect(draft).to_have_js_property("value", "Hold this hidden draft.")
