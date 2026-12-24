"""Comment-panel ordering, narrowing, and thread-motion tests."""

import io
import re

import pytest
from browser.threads import (
    CHANGE_HEAD,
    CHANGE_PAGE,
    REPLY_CHANGE,
    capture_page,
    open_capture_area,
    open_panel_thread,
    paste_image,
    pressed_send_surface,
    seed_reply,
)
from in_page import render_threads
from interact_support import (
    append_carried_log_record,
    append_command,
)
from PIL import Image
from playwright.sync_api import expect
from render_cases_interaction import (
    THREAD_DIFF_PAGE,
    panel_comment,
)
from render_harness import (
    LONG_PAGE,
    consume_browser_errors,
    example_media,
    expect_design_mode,
    expect_panel_says,
    expect_preview_words,
    http_error_console,
    leaf_page,
    open_page,
    page_path,
    panel_field,
    resized,
    rgb_pixel,
    round_trip,
    sending,
    told,
    write,
)

from journeys import detached_threads
from leaf.log import event_log as events_model
from leaf.source.render_probes import rendered, wait_until_ready
from leaf_dev.browser import PANEL_THREAD, text_field
from leaf_dev.example_data import named_source

pytestmark = pytest.mark.shifts_unsurveyed


# The same page with the change taken out of it, for the arm that carries the change
# in a message instead: the two must differ in which document holds it and in nothing
# else.
BARE_PAGE = leaf_page("doc-change", CHANGE_HEAD)


CAPTURE_SAMPLE_PAGE = leaf_page(
    "Capture a live sample",
    """<h1>Capture a live sample</h1>
<lf-sample id="capture-sample" label="practice">
  <template id="capture-sample-page" data-sample>
    <h1>Practice</h1>
    <section id="child-paint" style="height:200px;background:rgb(200,40,40)"></section>
  </template>
</lf-sample>""",
)


# A window sample turned a quarter, its window's top corner red and its foot corner
# blue, both on its start side.
TURNED_SAMPLE_PAGE = leaf_page(
    "Capture a turned sample",
    """<h1>Capture a turned sample</h1>
<div id="turn"><lf-sample id="turned-sample" label="practice" window>
  <template id="turned-sample-page" data-sample>
    <div style="position: fixed; inset: 0 50% 50% 0; background: rgb(200, 40, 40)"></div>
    <div style="position: fixed; inset: 50% 50% 0 0; background: rgb(40, 40, 200)"></div>
  </template>
</lf-sample></div>""",
    head="<style>#turn { rotate: 90deg; margin-block: 150px; }</style>",
)


def test_a_diff_outlet_keeps_the_shared_attachment_controls(browser, serve):
    """An attachment keeps its face and keyboard routes inside a widget tree."""
    page = open_page(browser, serve(named_source("pr-walkthrough")))
    page.locator("#pr-exact-patch .lf-diff-file-comment").first.click()
    bar = page.locator(
        'lf-diff .lf-anchored-comment-box[data-lf-presentation="inline"]'
    )
    field = bar.locator("leaf-text")
    field_width = field.bounding_box()["width"]
    pixels = (example_media() / "051bee487bfb5d13.png").read_bytes()
    paste_image(field, pixels)
    image_open = bar.get_by_role("button", name="View image", exact=True)
    remove = bar.get_by_role("button", name="Remove image", exact=True)
    expect(image_open.locator("img")).to_be_visible()
    # The shelf takes a line under the words rather than the field's width, and its
    # removal stays inside the box.
    picture, words = image_open.bounding_box(), field.bounding_box()
    assert words["y"] + words["height"] <= picture["y"], (picture, words)
    box = bar.bounding_box()
    assert remove.bounding_box()["y"] >= box["y"]
    assert picture["y"] + picture["height"] <= box["y"] + box["height"]
    assert words["width"] == pytest.approx(field_width, abs=1)
    # The shelf's face, its picture alone with a small removal on its corner, reaches
    # the widget's tree too (response.css).
    expect(image_open).to_have_css("border-radius", "6px")
    expect(remove).to_have_css("border-radius", "3px")
    expect(image_open).to_have_css("cursor", "zoom-in")
    assert remove.evaluate("""button => {
      const box = button.getBoundingClientRect();
      const root = button.getRootNode();
      return [box.top + 1, box.bottom - 1].every(y =>
        button.contains(root.elementFromPoint(box.left + box.width / 2, y)));
    }"""), "the whole removal control must accept a press inside the scrolling shelf"
    field.press("Shift+Tab")
    expect(remove).to_be_focused()
    page.keyboard.press("Shift+Tab")
    expect(image_open).to_be_focused()
    expect(image_open).to_have_css("outline-style", "solid")
    page.keyboard.press("Enter")
    viewer = page.get_by_role("dialog", name="Image viewer")
    expect(viewer).to_be_visible()
    expect(viewer.locator("img")).to_have_attribute(
        "src", re.compile(r"/media/051bee487bfb5d13\.png$")
    )
    page.keyboard.press("Escape")
    expect(viewer).to_be_hidden()
    rendered(page)
    expect(image_open).to_be_focused()
    image_open.click()
    expect(viewer).to_be_visible()
    viewer.get_by_role("button", name="Close image viewer", exact=True).click()
    expect(viewer).to_be_hidden()
    rendered(page)
    expect(image_open).to_be_focused()
    page.keyboard.press("Tab")
    expect(remove).to_be_focused()
    page.keyboard.press("Enter")
    expect(bar.locator(".lf-compose-media")).to_be_hidden()
    expect(field).to_be_focused()
    field.press("Tab")
    options = bar.locator(".lf-response-options")
    expect(options).to_be_visible()
    expect(options.locator(":focus")).to_have_count(1)
    page.keyboard.press("Escape")
    expect(field).to_be_focused()
    rendered(page)
    action = bar.get_by_role("button", name="Other responses", exact=True)
    action.focus()
    expect(action).to_be_focused()
    page.keyboard.press("Escape")
    expect(bar).to_be_hidden()

    page.locator("#pr-exact-patch .lf-diff-file-comment").first.click()
    paste_image(field, pixels)
    with sending(page, "the image in a file comment"):
        field.press("ControlOrMeta+Enter")
    sent = page.locator("#pr-exact-patch .lf-message-media img")
    expect(sent).to_be_visible()
    sizing = sent.evaluate("""image => {
      const box = image.getBoundingClientRect();
      return {width: box.width, height: box.height, ratio:
        image.naturalWidth / image.naturalHeight, ceiling: Math.min(innerHeight * .6, 480)};
    }""")
    assert sizing["height"] <= sizing["ceiling"]
    assert sizing["width"] == pytest.approx(sizing["height"] * sizing["ratio"], abs=1)
    sent.click()
    expect(viewer).to_be_visible()
    page.keyboard.press("Escape")
    expect(viewer).to_be_hidden()


def test_a_phone_editor_inside_a_marked_widget_keeps_pointer_entry(browser, serve):
    """Inspecting an attachment and pressing its editor cannot activate the page mark."""
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(
        browser,
        serve(named_source("pr-walkthrough")),
        context=context,
    )
    comment = page.locator("#pr-exact-patch .lf-diff-file-comment").first
    comment.click()
    field = text_field(page, name=re.compile(r"^Comment on .+ · file$"))
    expect(field).to_be_focused()
    page.keyboard.type("Earlier file comment.")
    with sending(page, "the earlier file comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    first = events_model.read_events(serve.page_dir)[-1]

    comment.click()
    expect(field).to_be_focused()
    pixels = (example_media() / "051bee487bfb5d13.png").read_bytes()
    paste_image(field, pixels)
    page.get_by_role("button", name="View image", exact=True).click()
    viewer = page.get_by_role("dialog", name="Image viewer")
    expect(viewer).to_be_visible()
    page.keyboard.press("Escape")
    expect(viewer).to_be_hidden()
    field.click()
    expect(field).to_be_focused()
    words = "Phone final review: image and greeting checked."
    page.keyboard.type(words)
    expect(field).to_have_js_property("value", words)
    expect_design_mode(page, on=False)
    with sending(page, "the file comment after image inspection"):
        page.keyboard.press("ControlOrMeta+Enter")
    sent = events_model.read_events(serve.page_dir)[-1]
    assert sent["kind"] == "comment"
    assert sent["anchor"] == first["anchor"]
    assert sent["text"] == words + "\n\n![Attached image](/media/051bee487bfb5d13.png)"
    assert "about" not in sent


def test_a_pasted_image_survives_the_reply_draft_and_renders_from_the_message(
    browser, serve
):
    """Every thread text box shares one paste path, exercised through a reply.

    The binary body becomes page media before its Markdown reference enters the normal
    draft generation. Reload and Send then prove the existing durable-text path owns the
    rest of the loop, down to the exact pixels the rendered message reads back.
    """
    url = serve(LONG_PAGE)
    root = panel_comment(
        serve.page_dir,
        "Can you show me the rendering fault?",
        {"element": "how-store"},
        "agent",
    )
    page = open_page(browser, url)
    thread = open_panel_thread(page, root)
    # The thread's reply is the panel's field, which holds its draft's media too.
    field = page.locator(".lf-fp-field")
    reply = panel_field(page)
    pixels = (example_media() / "051bee487bfb5d13.png").read_bytes()

    paste_image(reply, pixels)

    image_markdown = "![Attached image](/media/051bee487bfb5d13.png)"
    expect(reply).to_have_js_property("value", "")
    draft_image = page.locator(".lf-fp-card .lf-compose-media-item img")
    expect(draft_image).to_be_visible()
    expect(draft_image).to_have_attribute(
        "src", re.compile(r"/media/051bee487bfb5d13\.png$")
    )
    remove = page.locator(".lf-fp-card .lf-compose-media-remove")
    expect(remove).to_have_css("border-radius", "3px")
    expect(field.get_by_role("button", name="Send", exact=True)).to_have_attribute(
        "aria-disabled", "false"
    )

    page.reload()
    wait_until_ready(page)
    thread = open_panel_thread(page, root)
    reply = panel_field(page)
    expect(reply).to_have_js_property("value", "")
    expect(page.locator(".lf-fp-card .lf-compose-media-item img")).to_be_visible()
    # Mirroring compares the complete draft rather than the text box's projection. A
    # local keystroke must therefore keep the caret where the user put it even while
    # hidden image Markdown rides beside the visible words.
    write(reply, "Fault here")
    reply.evaluate("box => box.setSelectionRange(6, 6)")
    reply.press_sequentially("is ")
    expect(reply).to_have_js_property("value", "Fault is here")

    with sending(page, "the reply containing the pasted image"):
        field.get_by_role("button", name="Send", exact=True).click()
    saved = events_model.read_events(serve.page_dir)[-1]
    assert (saved["kind"], saved["parent"], saved["text"]) == (
        "reply",
        root,
        f"Fault is here\n\n{image_markdown}",
    )
    image = thread.locator(".lf-msg[data-lf-author=user] .lf-msg-body img")
    expect(image).to_have_attribute("src", re.compile(r"/media/051bee487bfb5d13\.png$"))
    media_open = image.locator("xpath=..")
    expect(media_open).to_have_attribute(
        "data-lf-media-url", re.compile(r"/media/051bee487bfb5d13\.png$")
    )
    page.wait_for_function(
        "image => image.naturalWidth > 0", arg=image.element_handle()
    )
    url_before = page.url
    media_open.click()
    viewer = page.get_by_role("dialog", name="Image viewer")
    expect(viewer).to_be_visible()
    assert viewer.evaluate("dialog => dialog.matches(':modal')")
    expect(viewer.locator("img")).to_have_attribute(
        "src", re.compile(r"/media/051bee487bfb5d13\.png$")
    )
    assert page.url == url_before
    # The modal viewer holds the keyboard: a page command does not reach the page.
    page.keyboard.press("w")
    expect(viewer).to_be_visible()
    expect(page.locator("html")).not_to_have_attribute("data-lf-draw-mode", "")
    close = viewer.get_by_role("button", name="Close image viewer", exact=True)
    expect(close.locator('svg[data-lf-icon="cross"]')).to_have_count(1)
    close.click()
    expect(viewer).to_be_hidden()
    expect(media_open).to_be_focused()
    media_open.click()
    expect(viewer).to_be_visible()
    expect(viewer.locator("img")).to_have_attribute(
        "src", re.compile(r"/media/051bee487bfb5d13\.png$")
    )
    expect(viewer.locator("img")).to_have_attribute("alt", "Attached image")
    # Native close notification arrives after its gesture. An image opened before that
    # notification is a new opening, which keeps both its pixels and focus once the
    # notification of the closed one arrives.
    closed = media_open.evaluate(
        """trigger => new Promise(resolve => {
          const viewer = document.querySelector('#lf-media-viewer');
          viewer.addEventListener('close', () => resolve(true), {once: true});
          // The sensor sees one task ending where it began as an unchanged `open`
          // write; here the two native transitions deliberately exercise that race.
          window.lfUnwatched(() => {
            viewer.close();
            trigger.click();
          });
        })"""
    )
    assert closed
    expect(viewer).to_be_visible()
    expect(viewer.locator("img.pswp__img")).to_have_attribute(
        "src", re.compile(r"/media/051bee487bfb5d13\.png$")
    )
    expect(viewer.get_by_role("button", name="Close image viewer")).to_be_focused()
    page.keyboard.press("Escape")
    expect(viewer).to_be_hidden()
    expect(media_open).to_be_focused()
    assert (serve.page_dir / "media" / "051bee487bfb5d13.png").read_bytes() == pixels


def test_capture_area_draws_live_samples_and_survives_removed_links(browser, serve):
    """The parent cannot read a sample's opaque frame, so a capture without the child's
    own image showed a placeholder box where the user saw the practice page. An image
    SnapDOM cannot read attaches the capture anyway, with a notice: SnapDOM draws the
    whole element that holds the crop and cannot say whether the image fell inside
    it. A capture
    also leaves SnapDOM watching mutations, and a removed link's subtree once threw from
    that observer as an uncaught page error."""
    context = browser.new_context(
        viewport={"width": 1200, "height": 900}, device_scale_factor=2
    )
    page = open_page(browser, serve(CAPTURE_SAMPLE_PAGE), context=context)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    warnings = []
    page.on("console", lambda message: warnings.append(message.text))
    expect(page.locator("#capture-sample")).to_have_attribute(
        "data-lf-load-state", "ready"
    )
    # Another origin without CORS: visible to the reader, unreadable to SnapDOM.
    page.evaluate("""() => new Promise(resolve => {
        const image = document.createElement('img');
        image.id = 'unreadable';
        image.src = new URL('icon.svg', location.href).href
            .replace('127.0.0.1', 'localhost');
        image.onload = image.onerror = resolve;
        document.querySelector('#capture-sample').before(image);
    })""")
    frame = page.locator("#capture-sample iframe").bounding_box()
    # The area takes in the unreadable image above the sample, so the element the
    # capture draws holds it (`captureRoot`, host/page-image.js).
    unreadable = page.locator("#unreadable").bounding_box()
    surface = open_capture_area(page)
    left, top = int(unreadable["x"]) + 1, int(unreadable["y"]) + 1
    page.mouse.move(left, top)
    page.mouse.down()
    page.mouse.move(
        int(frame["x"] + frame["width"]) - 1, int(frame["y"]) + 260, steps=5
    )
    with page.expect_response(lambda response: response.url.endswith("/api/media")):
        page.mouse.up()
    expect(surface).to_be_hidden()
    picture = page.locator(".lf-compose-media-item img")
    expect(picture).to_have_attribute("src", re.compile("/media/"))
    media_url = picture.get_attribute("src")
    image = Image.open(
        io.BytesIO((serve.page_dir / page_path(media_url).lstrip("/")).read_bytes())
    ).convert("RGB")
    paint = page.locator("#capture-sample iframe").content_frame.locator("#child-paint")
    inside = paint.bounding_box()
    at = (round((inside["x"] + 20 - left) * 2), round((inside["y"] + 20 - top) * 2))
    assert rgb_pixel(image, at) == (200, 40, 40)
    assert not [text for text in warnings if "cross-origin iframe" in text]
    expect_panel_says(page, "An image near this area could not be drawn")
    consume_browser_errors(page, "localhost", "ERR_FAILED")

    page.evaluate("""() => new Promise(resolve => {
        const link = document.createElement('a');
        link.href = 'http://127.0.0.1:9/elsewhere';
        const label = link.appendChild(document.createElement('span'));
        document.querySelector('main').append(link);
        setTimeout(() => {
            label.setAttribute('data-moved', '');
            link.remove();
            setTimeout(resolve, 50);
        });
    })""")
    assert errors == []


def test_capture_area_draws_a_turned_sample_as_its_reader_sees_it(browser, serve):
    """A sample turned a quarter shows down what its window holds across, so an area
    over the top half of its frame takes in its window's start half: the foot corner on
    the left and the top corner on the right. The image draws that half, as the sample
    draws it (host/page-image.js)."""
    page = open_page(browser, serve(TURNED_SAMPLE_PAGE))
    expect(page.locator("#turned-sample")).to_have_attribute(
        "data-lf-load-state", "ready"
    )
    frame = page.locator("#turned-sample iframe").bounding_box()
    surface = open_capture_area(page)
    left, top = int(frame["x"]) + 1, int(frame["y"]) + 1
    page.mouse.move(left, top)
    page.mouse.down()
    page.mouse.move(
        int(frame["x"] + frame["width"]) - 1,
        int(frame["y"] + frame["height"] / 2),
        steps=5,
    )
    with page.expect_response(lambda response: response.url.endswith("/api/media")):
        page.mouse.up()
    expect(surface).to_be_hidden()
    picture = page.locator(".lf-compose-media-item img")
    expect(picture).to_have_attribute("src", re.compile("/media/"))
    media_url = picture.get_attribute("src")
    image = Image.open(
        io.BytesIO((serve.page_dir / page_path(media_url).lstrip("/")).read_bytes())
    ).convert("RGB")
    scale = page.evaluate("devicePixelRatio")
    down = round((frame["y"] + frame["height"] / 4 - top) * scale)

    def across(share):
        return round((frame["x"] + frame["width"] * share - left) * scale)

    assert rgb_pixel(image, (across(1 / 4), down)) == (40, 40, 200)
    assert rgb_pixel(image, (across(3 / 4), down)) == (200, 40, 40)


def test_a_rewrite_never_replaces_words_it_did_not_see(browser, serve):
    """Another tab holding a message's old words behind its news notice opened a rewrite
    on them, and its save silently took the place of the rewrite the first tab had made.
    A rewrite opened before the words changed is refused, its words kept; opened again,
    it shows the other's words on the message and is written over them."""
    url = serve(THREAD_DIFF_PAGE)
    mine = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "id": "rewritten",
            "author": "user",
            "revision": 1,
            "text": "Fit the north bracket.",
            "anchor": {"element": "cd-q"},
        },
    )
    context = browser.new_context()
    tabs = []
    for _ in range(2):
        tab = open_page(browser, url, context=context)
        resized(tab, 1200, 900)
        open_panel_thread(tab, mine["id"])
        tabs.append(tab)
    a, b = tabs
    in_a, in_b = (
        tab.locator(f'{PANEL_THREAD} .lf-msg[data-lf-message="{mine["id"]}"]')
        for tab in tabs
    )
    expect(in_a).to_be_visible()
    expect(in_b).to_be_visible()
    # B opens a rewrite before A's lands.
    in_b.locator(".lf-msg-text").dblclick()
    expect(in_b.locator(".lf-msg-editor leaf-text")).to_be_focused()
    a.bring_to_front()
    in_a.locator(".lf-msg-text").dblclick()
    a.keyboard.press("ControlOrMeta+a")
    a.keyboard.type("Saved in A.")
    # A's keys reach B through the draft the two rewrites share, and A's save clears it.
    # B acts once it has heard both, so no late draft write lands between its keys.
    in_b_words = in_b.locator(".lf-msg-editor leaf-text")
    expect(in_b_words).to_have_js_property("value", "Saved in A.")
    a.keyboard.press("Enter")
    round_trip(a)
    expect(in_b_words).to_have_js_property("value", "Fit the north bracket.")
    b.bring_to_front()
    in_b.locator(".lf-msg-editor leaf-text").focus()
    b.keyboard.press("ControlOrMeta+a")
    b.keyboard.type("Saved in B.")
    b.keyboard.press("Enter")
    round_trip(b)
    consume_browser_errors(b, http_error_console(400))
    # Refused, B's words wait as its rewrite.
    expect(in_b.locator(".lf-msg-editor")).to_have_count(0)
    expect(in_b.locator(".lf-msg-kept")).to_have_text("unsaved edit")
    told(b)
    edits = [e for e in events_model.read_events(serve.page_dir) if e["kind"] == "edit"]
    assert [e["text"] for e in edits] == ["Saved in A."]
    # Opened again, the rewrite shows A's words on the message and is written over them.
    in_b.locator(".lf-msg-text").dblclick()
    editor = in_b.locator(".lf-msg-editor leaf-text")
    expect(editor).to_have_js_property("value", "Saved in B.")
    expect_preview_words(
        in_b.locator(".lf-edited"),
        re.compile("Before, it said: “Fit the north bracket.”"),
    )
    b.keyboard.press("Enter")
    round_trip(b)
    edits = [e for e in events_model.read_events(serve.page_dir) if e["kind"] == "edit"]
    assert [(e["text"], e["base"]) for e in edits] == [
        ("Saved in A.", mine["id"]),
        ("Saved in B.", edits[0]["id"]),
    ]


import pytest
from browser.threads import (
    CHANGE_HEAD,
)
from render_harness import (
    leaf_page,
)


def test_capture_area_keeps_scrolled_shadow_pixels_and_its_comment_anchor(
    browser, serve
):
    page = capture_page(browser, serve)
    target = page.locator("#capture-target").bounding_box()
    left, top = int(target["x"]) + 10, int(target["y"]) + 10
    surface = open_capture_area(page)
    page.mouse.move(left, top)
    page.mouse.down()
    page.mouse.move(left + 360, top + 180, steps=5)
    with page.expect_response(lambda response: response.url.endswith("/api/media")):
        page.mouse.up()
    expect(surface).to_be_hidden()
    attachment = page.locator(".lf-compose-media-item img")
    expect(attachment).to_be_visible()
    expect(attachment).to_have_attribute("src", re.compile("/media/"))
    media_url = attachment.get_attribute("src")
    pixels = (serve.page_dir / page_path(media_url).lstrip("/")).read_bytes()
    image = Image.open(io.BytesIO(pixels)).convert("RGB")
    assert image.size == (720, 360)
    assert rgb_pixel(image, (40, 80)) == (30, 80, 240)
    assert rgb_pixel(image, (440, 280)) == (10, 150, 30)
    field = page.locator(".lf-anchored-comment-box leaf-text")
    expect(field).to_be_focused()
    write(field, "Inspect this captured diagram.")
    with sending(page, "the anchored screenshot comment"):
        field.press("ControlOrMeta+Enter")
    sent = events_model.read_events(serve.page_dir)[-1]
    assert sent["kind"] == "comment"
    assert sent["anchor"]["element"] == "capture-target"
    assert page_path(media_url) in sent["text"]
    assert "Inspect this captured diagram." in sent["text"]
    page.reload()
    wait_until_ready(page)
    thread = open_panel_thread(page, sent["id"])
    expect(thread.locator(".lf-message-media img")).to_have_attribute("src", media_url)
    assert (serve.page_dir / page_path(media_url).lstrip("/")).read_bytes() == pixels


def test_firefox_paints_the_author_and_words_in_the_same_send_flash(
    firefox_browser, serve
):
    """A natural send fades its sticky author and words together in actual frames.

    Pausing the animation or repeatedly reading styles invalidates Firefox's paint
    and conceals a stale inherited background. Native screencast frames observe its
    ordinary compositor path, including the receipt repaint, without those reads.
    """
    page, _box, send, _after, _reply = pressed_send_surface(
        firefox_browser, serve, "card"
    )
    page.emulate_media(reduced_motion="no-preference")
    # The screencast delivers frames at whatever rate the host spares, so the fade is
    # stretched to ten times its shipped length: a host ten times slower still captures
    # frames inside it. The cue reads its length from the token as it starts, and the
    # stretch changes only when each colour is drawn, not how Firefox paints it.
    page.evaluate(
        "() => document.documentElement.style.setProperty('--lf-motion-flash', '12s')"
    )
    page.evaluate(
        """() => {
          window.__sendFlash = new Promise((resolve, reject) => {
            const root = document.querySelector('.lf-margin-preview');
            const observer = new MutationObserver(() => {
              const message = [...root.querySelectorAll('.lf-msg')].find(node =>
                node.textContent.includes('Sent from the box.'));
              if (!message) return;
              observer.disconnect();
              const cue = message.getAnimations().find(animation =>
                animation.effect.getKeyframes().some(frame => frame['--lf-msg-arrival'])
              );
              if (!cue) {
                reject(new Error('the sent message has no arrival cue'));
                return;
              }
              cue.finished.then(() => {
                const head = message.querySelector('.lf-msg-head').getBoundingClientRect();
                const body = message.querySelector('.lf-msg-body').getBoundingClientRect();
                const x = head.left + head.width * 0.7;
                // The words' row is read at its middle, beside the short sentence,
                // clear of the message's foot while the card grows to hold it.
                const rows = {head: head.top + 3, body: (body.top + body.bottom) / 2};
                // The card's own edge on the same two rows, which says whether a frame
                // drew the card there at all.
                const edge = root.getBoundingClientRect().right - 1.5;
                // The message's own last row, which a frame of its growth leaves
                // short of where it stands, under the reply field or the card's paper.
                const foot = message.getBoundingClientRect().bottom - 2;
                resolve({head: [x, rows.head], body: [x, rows.body],
                  headEdge: [edge, rows.head], bodyEdge: [edge, rows.body],
                  foot: [x, foot]});
              }, reject);
            });
            observer.observe(root, {subtree: true, childList: true});
          });
        }"""
    )
    frames = []
    with page.screencast.start(
        on_frame=lambda frame: frames.append(frame),
        quality=100,
        size=page.viewport_size,
    ):
        send.click()
        points = page.evaluate("() => window.__sendFlash")
    captured = []
    for frame in frames:
        pixels = Image.open(io.BytesIO(frame["data"])).convert("RGB")
        captured.append(
            {
                name: rgb_pixel(
                    pixels, tuple(round(coordinate) for coordinate in point)
                )
                for name, point in points.items()
            }
        )

    def near(a, b):
        return max(abs(x - y) for x, y in zip(a, b, strict=True)) <= 6

    # Headless Firefox's capture without the classic bars now and then hands over a
    # frame with the page drawn across the card in a band (main's own panel chrome
    # shows it too), which can cover the author's row and leave the card's edge, and
    # the arrival's first frames show the card still growing, its reply field over the
    # words or the message's ground ending at their row. Such a frame says nothing
    # about the message's two grounds, so it is read only where the card's edge stands
    # the same on both rows, the author's row shows a ground the message takes (its
    # yellow, the card's paper, or a mix of the two), and the message's foot shows the
    # words' ground.
    readings = [
        colours
        for colours in captured
        if near(colours["headEdge"], colours["bodyEdge"])
        and near(colours["foot"], colours["body"])
        and colours["head"][0] > 245
        and colours["head"][1] <= 251
    ]
    assert readings, captured
    # The light card fades from yellow (#fff8c5) to paper. Require an actual
    # sequence of intermediate colours: a discrete jump, or the constant .5
    # pending opacity blending yellow with paper, must not pass as a fade. Two frames
    # that differ by more than JPEG rounding of one colour are the sequence.
    fading = [
        reading
        for reading in readings
        if reading["body"][0] > 245 and 205 < reading["body"][2] < 240
    ]
    assert fading, readings
    blues = {reading["body"][2] for reading in fading}
    assert max(blues) - min(blues) > 6, fading
    assert all(
        max(abs(a - b) for a, b in zip(reading["head"], reading["body"], strict=True))
        <= 3  # Native JPEG rounding of otherwise uniform ground.
        for reading in fading
    ), fading


def test_a_settlement_in_a_reply_leaves_its_own_anchor_on_the_page(browser, serve):
    """A decided change keeps whatever of itself is still showing, wherever it stands.

    `settledAway` asks whether a decision emptied an element: every child now a retired
    slot or the runtime's own apparatus, with no words of its own left. Asked about the
    page that test is right; asked about a change an agent sent in a reply it was asked
    the wrong way round, because the panel holding it is itself the runtime's apparatus
    and so every child of it answered yes. One accepted slot then emptied a change whose
    other half was on screen: the anchor a user had put on it stopped resolving, the
    outline came off, and the thread stood detached beside the words it was about.

    The same change on the page is the control, and the two must agree."""
    for where, markup, wid in (
        ("the page", CHANGE_PAGE, "tv-doc-sug"),
        ("a reply", BARE_PAGE, "tv-msg-sug"),
    ):
        url = serve(markup)
        d = serve.page_dir
        if wid.startswith("tv-msg"):
            seed_reply(d, REPLY_CHANGE, wid)
        else:
            append_carried_log_record(
                d,
                {
                    "kind": "comment",
                    "id": "tv-on-it",
                    "author": "user",
                    "revision": 1,
                    "text": "Why ninety?",
                    "anchor": {"element": wid},
                },
            )
        append_command(
            d,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": wid,
                "verb": "decide",
                "detail": {"outcome": "accept"},
                "answered": True,
            },
        )
        page = open_page(browser, url)
        resized(page, 1280, 900)
        if wid.startswith("tv-msg"):
            open_panel_thread(page, "tv-decisioned")
            rendered(page)
        change = page.locator(f"#{wid}")
        settled = change.evaluate(
            """el => ({state: el.dataset.lfState,
                       retired: el.querySelectorAll('[data-lf-retired]').length})"""
        )
        settled["away"] = render_threads.emptied_by_decision(change)
        # The panel shows one thread at a time, so opening the anchored thread there
        # to read its quote would take down the reply holding the change it is about.
        # In a reply, at rest, nothing the user sees says the anchor still resolves, so
        # the reading the anchor asks (`away`) is what is read.
        settled["detached"] = wid.startswith("tv-doc") and "tv-on-it" in (
            detached_threads(page, ["tv-on-it"])
        )
        assert settled["state"] == "accept" and settled["retired"] == 1, (
            f"{where}: the change did not settle, so nothing here is being read "
            f"({settled})"
        )
        assert not settled["detached"] and not settled["away"], (
            f"{where}: the accepted change took its own anchor off the page "
            f"({settled}) — its other half is still showing"
        )
