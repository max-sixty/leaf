"""Fleet's New session dialog: what the user writes there is the `launch` verb's draft
until they send it, a picture pasted under the prompt included, and a send records one
`launch` action carrying what they filled in, which asks for the agent's attention."""

import base64
import re

from playwright.sync_api import expect
from render_cases_layout import solid_png
from render_harness import allow_clipboard, open_page, sending, stored_drafts, write

from leaf.log import event_log as events_model
from leaf.source.render_probes import wait_until_ready
from leaf_dev.browser import text_field

FLEET = (
    '<!doctype html><html lang="en"><head><meta charset="utf-8">'
    "<title>Fleet</title></head><body>"
    '<main class="layout-workspace"><lf-fleet id="fleet"></lf-fleet></main>'
    "</body></html>"
)
PROMPT = "Fix the flaky bench test"


def test_new_session_keeps_its_words_until_sent_and_records_one_launch(browser, serve):
    page = open_page(browser, serve(FLEET, packages=["ui", "fleet"], reading=False))
    allow_clipboard(page.context)
    new = page.get_by_role("button", name="New session")
    dialog = page.get_by_role("dialog", name="New session")
    prompt = text_field(dialog, "Prompt", exact=True)
    picture = dialog.locator(".lf-compose-media-open img")
    repo = dialog.get_by_label("Repository")
    harness = dialog.get_by_label("Harness")

    new.click()
    expect(dialog).to_be_visible()
    write(prompt, PROMPT)
    # A picture pasted as the user pastes one, from the clipboard, stands under the
    # prompt, which holds still.
    where = prompt.bounding_box()
    page.evaluate(
        """async encoded => {
      const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
      await navigator.clipboard.write([
        new ClipboardItem({"image/png": new Blob([bytes], {type: "image/png"})}),
      ]);
    }""",
        base64.b64encode(solid_png(240, 120, (255, 128, 64))).decode(),
    )
    with page.expect_response(lambda response: response.url.endswith("/api/media")):
        page.keyboard.press("ControlOrMeta+v")
    expect(picture).to_have_js_property("complete", True)
    assert prompt.bounding_box() == where
    assert picture.bounding_box()["y"] > where["y"] + where["height"]
    repo.fill("~/work/repo")
    harness.select_option("codex")
    prompt.focus()
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()

    # The words and picture are the draft's, so closing the dialog and reloading keep
    # them, and Resume writing opens the dialog on them, in the prompt.
    assert stored_drafts(page)
    page.reload()
    wait_until_ready(page)
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(dialog).to_be_visible()
    expect(prompt).to_be_focused()
    expect(prompt).to_have_js_property("value", PROMPT)
    expect(picture).to_be_visible()
    expect(repo).to_have_value("~/work/repo")
    expect(harness).to_have_value("codex")

    # Return in a field sends, as in a form.
    with sending(page, "the launch"):
        repo.press("Enter")

    [(detail, attention)] = [
        (event["detail"], event["attention"])
        for event in events_model.read_events(serve.page_dir)
        if event.get("verb") == "launch"
    ]
    image = re.fullmatch(
        rf"{PROMPT}\n\n!\[Attached image\]\((/media/[0-9a-f]+\.png)\)",
        detail.pop("prompt"),
    )
    assert image and (serve.page_dir / image[1].lstrip("/")).is_file()
    assert (detail, attention) == ({"repo": "~/work/repo", "harness": "codex"}, True)
    expect(prompt).to_have_js_property("value", "")
    expect(picture).to_have_count(0)
    expect(repo).to_have_value("")
    expect(harness).to_have_value("")
    expect(dialog.get_by_role("status")).to_have_text(
        "Asked for a new session. The answer arrives in Threads."
    )
