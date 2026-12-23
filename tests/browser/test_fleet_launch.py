"""Fleet's New session dialog: what the user writes there is the `launch` verb's draft
until they send it, a picture pasted under the prompt included, and a send records one
`launch` action carrying what they filled in, which asks for the agent's attention. The
request stands in the sidebar as a row from the send until the user resolves the thread
the agent answers it in."""

import base64
import re

from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_layout import solid_png
from render_harness import (
    allow_clipboard,
    holding,
    open_page,
    round_trip,
    sending,
    stored_drafts,
    write,
)

from browser.threads import dispatch_paste
from leaf.log import event_log as events_model
from leaf.records import page_data as page_data_model
from leaf.source.render_probes import rendered, wait_until_ready
from leaf_dev.browser import text_field

FLEET = (
    '<!doctype html><html lang="en"><head><meta charset="utf-8">'
    "<title>Fleet</title></head><body>"
    '<main class="layout-workspace"><lf-fleet id="fleet" answers="fleet-answers"></lf-fleet></main>'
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

    # Return in a field sends, as in a form, and closes the dialog. A refusal opens it
    # again on what it held.
    page.route(
        "**/api/event",
        lambda route: route.fulfill(
            json={"ok": False, "final": True, "error": "Refused for the test"}
        ),
    )
    with sending(page, "the refused launch"):
        repo.press("Enter")
    expect(dialog).to_be_visible()
    expect(prompt).to_have_js_property("value", PROMPT)
    expect(repo).to_have_value("~/work/repo")
    page.unroute("**/api/event")
    with sending(page, "the launch"):
        repo.press("Enter")
    expect(dialog).to_be_hidden()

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
    assert detail.pop("request") and detail.pop("asked")
    assert (detail, attention) == ({"repo": "~/work/repo", "harness": "codex"}, True)
    new.click()
    expect(prompt).to_have_js_property("value", "")
    expect(picture).to_have_count(0)
    expect(repo).to_have_value("")
    expect(harness).to_have_value("")
    page.keyboard.press("Escape")


def test_a_request_stands_in_the_list_until_its_answer_is_resolved(browser, serve):
    page = open_page(browser, serve(FLEET, packages=["ui", "fleet"], reading=False))
    dialog = page.get_by_role("dialog", name="New session")
    row = page.locator(".lf-fleet-row", has_text=PROMPT)

    def launched(prompt):
        page.get_by_role("button", name="New session").click()
        write(text_field(dialog, "Prompt", exact=True), prompt)
        with sending(page, "the launch"):
            page.keyboard.press("Enter")

    launched(PROMPT)
    page.get_by_role("searchbox", name="Filter pages").fill("no such page")
    launched("Reword the docs")
    # Each request is a row of its own, newest first, with nothing to open yet, and a
    # filter that would hide the new one is cleared.
    expect(page.locator(".lf-fleet-row")).to_have_text(
        [re.compile("^Reword the docs.*Requested"), re.compile(f"^{PROMPT}.*Requested")]
    )
    asked = page.get_by_role("button", name=re.compile(PROMPT))
    expect(asked).to_have_count(0)
    # A request row is a row of the list, so the list doesn't say it is empty.
    empty = page.locator(".lf-fleet-list-empty")
    expect(empty).to_have_count(0)

    # Undo takes a request back, and its row with it.
    with sending(page, "the undo"):
        page.keyboard.press("ControlOrMeta+z")
    expect(page.locator(".lf-fleet-row")).to_have_text(re.compile(f"^{PROMPT}"))

    # The agent's answer, a question here, puts its words on the row and, with the user's
    # pointer and focus out of the sidebar, the row in Needs attention, where it opens
    # the answer.
    page.mouse.move(900, 400)
    page.get_by_role("button", name="New session").blur()
    [request, *_] = [
        event["detail"]["request"]
        for event in events_model.read_events(serve.page_dir)
        if event.get("verb") == "launch"
    ]
    thread = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "title": "Bench flake",
            "text": "Is ~/work trusted?",
            "question": True,
        },
    )["id"]
    line = "Couldn’t start: ~/work isn’t trusted"
    page_data_model.cmd_data_set(
        serve.page_dir,
        "fleet-answers",
        {"answers": {request: {"thread": thread, "line": line, "failed": True}}},
    )
    attention = page.locator(".lf-fleet-band", has_text="Needs attention")
    expect(attention.locator(".lf-fleet-row")).to_have_text(
        re.compile(f"^{PROMPT}.*{re.escape(line)}")
    )
    asked.click()
    question = page.get_by_text("Is ~/work trusted?").filter(visible=True)
    expect(question.first).to_be_visible()

    # Resolving the answer puts the request away.
    with sending(page, "the resolve"):
        page.get_by_role("button", name="Resolve").filter(visible=True).first.click()
    expect(row).to_have_count(0)
    expect(empty).to_have_text("No other live pages")


def test_new_session_takes_back_a_send_waiting_for_its_picture(browser, serve):
    """The user sends the prompt while its picture uploads, then goes on filling the
    dialog in, or closes it: each takes the send back, so no session starts as the
    picture lands, and the words and the picture stay in the prompt."""
    page = open_page(browser, serve(FLEET, packages=["ui", "fleet"], reading=False))
    new = page.get_by_role("button", name="New session")
    dialog = page.get_by_role("dialog", name="New session")
    prompt = text_field(dialog, "Prompt", exact=True)
    send = dialog.locator(".lf-compose-submit")
    new.click()
    expect(prompt).to_be_focused()
    page.keyboard.type(PROMPT)
    held = []
    page.route("**/api/media", lambda route: held.append(route))
    dispatch_paste(prompt, solid_png(240, 120, (255, 128, 64)))
    holding(page, held, 1, "the pasted picture")
    page.keyboard.press("Enter")
    expect(send).to_have_attribute("aria-busy", "true")
    dialog.get_by_label("Repository").fill("leaf")
    expect(send).not_to_have_attribute("aria-busy", "true")
    prompt.click()
    page.keyboard.press("Enter")
    expect(send).to_have_attribute("aria-busy", "true")
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()
    with page.expect_response(lambda response: response.url.endswith("/api/media")):
        held.pop().continue_()
    rendered(page)
    round_trip(page)
    kinds = [event["kind"] for event in events_model.read_events(serve.page_dir)]
    assert "action" not in kinds
    new.click()
    expect(prompt).to_have_js_property("value", PROMPT)
    expect(dialog.locator(".lf-compose-media-item")).to_have_count(1)
