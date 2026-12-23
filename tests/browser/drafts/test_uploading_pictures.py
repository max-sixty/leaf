"""A picture the user pastes stands in its box from the paste, at the size it keeps, so
nothing around it moves again as its upload ends."""

import pytest
from playwright.sync_api import expect
from render_cases_layout import solid_png
from render_harness import holding, open_page

from browser.drafts.test_send_while_uploading import WORDS, comment_box, land
from browser.test_fleet_launch import FLEET
from browser.threads import paste_from_clipboard
from leaf.source.render_probes import rendered
from leaf_dev.browser import text_field


def new_session(browser, serve):
    """Fleet's New session form, and the field under its prompt."""
    page = open_page(browser, serve(FLEET, packages=["ui", "fleet"], reading=False))
    page.get_by_role("button", name="New session").click()
    dialog = page.get_by_role("dialog", name="New session")
    prompt = text_field(dialog, "Prompt", exact=True)
    return page, prompt, dialog.get_by_label("Repository")


def comment(browser, serve):
    page, field = comment_box(browser, serve)
    return page, field, field


# Each distinct place the pictures, and the box `below` under them, stand in from here
# on, frame by frame, with whether every picture has its pixels.
WATCH_FRAMES = """below => {
  const place = (node) => {
    const {x, y, width, height} = node.getBoundingClientRect();
    return [x, y, width, height];
  };
  window.frames_seen = [];
  const look = () => {
    const pictures = [...document.querySelectorAll('.lf-compose-media-item img')];
    const frame = JSON.stringify({
      below: place(below),
      pictures: pictures.map(place),
      drawn: pictures.every((picture) => picture.complete && picture.naturalWidth),
    });
    if (window.frames_seen.at(-1) !== frame) window.frames_seen.push(frame);
    requestAnimationFrame(look);
  };
  look();
}"""


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
@pytest.mark.parametrize("box", [new_session, comment])
def test_a_pasted_picture_stands_at_once_and_its_upload_moves_nothing(
    request, serve, box, engine
):
    """The user writes, pastes a picture and goes on while it uploads: the picture shows
    before the server has it, and its landing moves nothing and leaves the words and
    the caret alone."""
    page, field, below = box(request.getfixturevalue(engine), serve)
    expect(field).to_be_focused()
    page.keyboard.type(WORDS)
    held = []
    page.route("**/api/media", lambda route: held.append(route))
    paste_from_clipboard(page, solid_png(240, 120, (255, 128, 64)))
    holding(page, held, 1, "the pasted picture")
    picture = page.locator(".lf-compose-media-item img")
    expect(picture).to_have_js_property("naturalWidth", 240)
    below.focus()
    below.evaluate(WATCH_FRAMES)
    land(page, held)
    expect(page.get_by_role("button", name="Remove image")).to_be_attached()
    rendered(page)
    seen = page.evaluate("window.frames_seen")
    assert len(seen) == 1, seen
    expect(picture).to_have_count(1)
    page.keyboard.type("leaf")
    if below is field:
        expect(field).to_have_js_property("value", f"{WORDS}leaf")
    else:
        expect(field).to_have_js_property("value", WORDS)
        expect(below).to_have_value("leaf")
