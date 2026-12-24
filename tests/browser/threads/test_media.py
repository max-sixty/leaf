"""Images and captures in threads: pasting and previewing images, image links in the
report, and the screenshot tool that attaches a region of the page."""

import io
import re
import shutil
from itertools import combinations

import pytest
from in_page import widget_preparation
from interact_support import wait_for
from PIL import Image
from playwright.sync_api import expect
from render_cases_interaction import live_url, panel_comment
from render_cases_layout import (
    SHOT_SRC,
    SHOTS,
    serious_axe_violations,
    solid_png,
)
from render_cases_navigation import go_to_address
from render_harness import (
    LONG_PAGE,
    command_reference_rows,
    example_media,
    leaf_page,
    open_page,
    page_comment,
    page_path,
    panel_field,
    resized,
    sending,
    stamp_page,
    stored_draft_text,
    told,
    write,
    write_draft_elsewhere,
)

from browser.test_render_drawing import NATIVE_FRAME_PAGE, draw_over
from browser.threads import (
    capture_page,
    open_capture_area,
    paste_image,
)
from leaf.log import event_log as events_model
from leaf.serving import media as media_model
from leaf.source.render_probes import rendered
from leaf_dev.browser import PANEL_THREAD
from leaf_dev.in_page import raised_errors

pytestmark = pytest.mark.shifts_unsurveyed


@pytest.mark.parametrize("editor", ["comment", "reply"])
def test_a_draft_s_image_closes_back_to_the_draft(browser, serve, editor):
    """Opening a draft's attached image and closing it, by Escape, the close control or
    a press outside, returns the user to the draft with its words and picture, in the
    panel's field whichever editor stands there: the page comment, or an open thread's
    reply, whose view the panel would put away on a press it read as outside it."""
    url = serve(LONG_PAGE)
    if editor == "comment":
        page = open_page(browser, url)
        box = page_comment(page)
    else:
        panel_comment(serve.page_dir, "Can you show me the fault?")
        page = open_page(browser, url)
        page.locator("body").focus()
        page.keyboard.press("t")
        expect(page.locator(PANEL_THREAD)).to_be_visible()
        box = panel_field(page)
    write(box, "See the fault")
    paste_image(box, (example_media() / "051bee487bfb5d13.png").read_bytes())
    thumbnail = page.get_by_role("button", name="View image", exact=True)
    viewer = page.get_by_role("dialog", name="Image viewer")

    for dismiss in (
        lambda: page.keyboard.press("Escape"),
        lambda: viewer.get_by_role("button", name="Close image viewer").click(),
        lambda: page.mouse.click(8, 400),
    ):
        thumbnail.click()
        expect(viewer).to_be_visible()
        dismiss()
        expect(viewer).to_be_hidden()
        expect(thumbnail).to_be_focused()
        expect(box).to_be_visible()
        expect(box).to_have_js_property("value", "See the fault")


def test_undo_takes_back_a_reply_s_picture_or_its_removal_and_keeps_its_words(
    browser, serve
):
    """A picture pasted into a reply, and a press that takes it off, are each a step of
    the box's history beside its words, so ⌘Z takes back the last of them: the picture
    goes and the caption stays, or the removed picture comes back with the words typed
    before it."""
    url = serve(LONG_PAGE)
    panel_comment(serve.page_dir, "Can you show me the fault?")
    page = open_page(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    expect(page.locator(PANEL_THREAD)).to_be_visible()
    box = panel_field(page)
    pictures = page.locator(".lf-fp-field .lf-compose-media img")
    write(box, "Explain this")
    paste_image(box, (example_media() / "051bee487bfb5d13.png").read_bytes())
    expect(pictures).to_have_count(1)
    box.focus()
    page.keyboard.press("ControlOrMeta+z")
    expect(pictures).to_have_count(0)
    expect(box).to_have_js_property("value", "Explain this")

    paste_image(box, (example_media() / "051bee487bfb5d13.png").read_bytes())
    expect(pictures).to_have_count(1)
    page.get_by_role("button", name="Remove image", exact=True).click()
    expect(pictures).to_have_count(0)
    box.focus()
    page.keyboard.press("ControlOrMeta+z")
    expect(pictures).to_have_count(1)
    expect(box).to_have_js_property("value", "Explain this")


def test_undo_of_a_reply_s_picture_keeps_one_another_tab_added(browser, serve):
    """⌘Z takes back the picture the user pasted into a reply and only that: a picture
    another tab added to the same draft meanwhile, its words left as they were, stays.
    A step that put the pictures back as they stood before the paste would take theirs
    too."""
    url = serve(LONG_PAGE)
    thread = panel_comment(serve.page_dir, "Can you show me the fault?")
    theirs = "006a318b091c6d1d.png"
    (serve.page_dir / "media").mkdir(exist_ok=True)
    shutil.copy(example_media() / theirs, serve.page_dir / "media" / theirs)
    page = open_page(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    expect(page.locator(PANEL_THREAD)).to_be_visible()
    box = panel_field(page)
    pictures = page.locator(".lf-fp-field .lf-compose-media img")
    write(box, "Explain this")
    paste_image(box, (example_media() / "051bee487bfb5d13.png").read_bytes())
    expect(pictures).to_have_count(1)
    draft = f"reply:{thread}"
    mine = wait_for(
        lambda: stored_draft_text(page, draft),
        lambda text: bool(text) and "051bee487bfb5d13" in text,
        failure="the server never took the reply's picture",
    )
    write_draft_elsewhere(
        page,
        draft,
        mine + "\n\n" + mine.split("\n\n")[-1].replace("051bee487bfb5d13.png", theirs),
    )
    expect(pictures).to_have_count(2)
    box.focus()
    page.keyboard.press("ControlOrMeta+z")
    expect(pictures).to_have_count(1)
    expect(pictures).to_have_attribute("src", re.compile(re.escape(theirs)))
    expect(box).to_have_js_property("value", "Explain this")


def test_original_image_link_has_a_standalone_target(browser, serve):
    # Under a finger the link takes the touch floor, the larger of the two.
    context = browser.new_context(
        viewport={"width": 320, "height": 720}, has_touch=True
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Image",
                '<h1>Image</h1><a id="image" href="/media/051bee487bfb5d13.png"><img src="/media/051bee487bfb5d13.png" alt="Image"></a>'
                '<a href="/media/051bee487bfb5d13.png"><img src="/media/051bee487bfb5d13.png" alt="Another"></a>',
            )
        ),
        context=context,
    )
    page.locator("#image").click()
    viewer = page.get_by_role("dialog", name="Image viewer")
    expect(viewer).to_be_visible()
    expect(viewer.locator(".lf-media-viewer-caption")).to_be_hidden()
    neighbours = viewer.locator(".lf-media-viewer-actions > *")
    boxes = [node.bounding_box() for node in neighbours.all()]
    # With Previous, Next, zoom, details and Close, the controls stay inside the
    # viewport without overlapping.
    expect(viewer.locator(".lf-media-viewer-steps")).to_be_visible()
    for one, other in combinations(boxes, 2):
        assert (
            one["x"] + one["width"] <= other["x"]
            or other["x"] + other["width"] <= one["x"]
            or one["y"] + one["height"] <= other["y"]
            or other["y"] + other["height"] <= one["y"]
        ), boxes
    assert all(box["x"] + box["width"] <= 320 for box in boxes), boxes
    details_btn = viewer.get_by_role("button", name="Image details")
    details_btn.tap()
    details = viewer.get_by_role("group", name="Image details")
    expect(details).to_be_visible()
    original = details.get_by_role("link", name="Open original")
    box = original.bounding_box()
    assert min(box["width"], box["height"]) >= 44 - 0.5, box
    original.focus()
    with page.expect_popup() as opened:
        original.press("Enter")
    popup = opened.value
    assert "/media/051bee487bfb5d13.png" in popup.url
    popup.close()
    # First Escape closes only the open details popover; second Escape closes the viewer.
    page.keyboard.press("Escape")
    expect(details).to_be_hidden()
    expect(viewer).to_be_visible()
    page.keyboard.press("Escape")
    expect(viewer).to_be_hidden()
    expect(page.locator("#image")).to_be_focused()


def test_left_and_right_step_through_the_images_the_page_opens(browser, serve):
    """Left and Right step the viewer through each image the page opens, in reading
    order and wrapping, past one a closed disclosure hides. A step holds the image on
    screen until the next has decoded; enlarged, the arrows pan; closing returns to
    the image shown last."""
    before, after = SHOT_SRC["before"], SHOT_SRC["after"]
    image = '<img src="{0}" width="120" height="60" alt="{1}">'
    context = browser.new_context(viewport={"width": 520, "height": 480})
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Images",
                f"""<h1>Images</h1>
                <lf-shot id="pair" before="{before}" after="{after}" alt="the rail"></lf-shot>
                <figure>{image.format(before, "Figure")}<figcaption>The figure</figcaption></figure>
                <table><thead><tr><td></td><th scope="col">Light</th><th scope="col">Dark</th></tr></thead>
                <tbody><tr><th scope="row">Before</th>
                <td><a href="{after}">{image.format(after, "Light")}</a></td>
                <td><a id="dark" href="{before}">{image.format(before, "Dark")}</a></td>
                </tr></tbody></table>
                <details><summary>Folded</summary>{image.format(after, "Folded")}</details>
                <p><img id="solo" src="{after}" width="120" height="60" alt="Solo"></p>""",
            ),
            media={SHOT_SRC[name]: data for name, data in SHOTS.items()},
        ),
        context=context,
    )
    viewer = page.get_by_role("dialog", name="Image viewer")
    shown = viewer.locator("img.pswp__img")
    place = viewer.locator(".lf-media-viewer-place")
    caption = viewer.locator(".lf-media-viewer-caption")
    page.locator("#pair a.lf-shot-open").first.click()
    expect(shown).to_have_attribute("alt", "Before: the rail")
    expect(place).to_have_text("1/6")
    # The next image's decode waits, and the image on screen stands with its words.
    page.evaluate(
        """() => {
          const decode = HTMLImageElement.prototype.decode;
          HTMLImageElement.prototype.decode = function () {
            if (!this.closest('.lf-media-viewer-probe')) return decode.call(this);
            const decoded = Promise.withResolvers();
            window.finishDecode = () => {
              HTMLImageElement.prototype.decode = decode;
              decode.call(this).then(decoded.resolve);
            };
            return decoded.promise;
          };
        }"""
    )
    page.keyboard.press("ArrowRight")
    page.wait_for_function("Boolean(window.finishDecode)")
    expect(shown).to_have_attribute("alt", "Before: the rail")
    expect(place).to_have_text("1/6")
    page.evaluate("window.finishDecode()")
    expect(shown).to_have_attribute("alt", "After: the rail")
    expect(place).to_have_text("2/6")
    for words, at in (
        ("The figure", "3/6"),
        ("Light · Before", "4/6"),
        ("Dark · Before", "5/6"),
    ):
        page.keyboard.press("ArrowRight")
        expect(caption).to_have_text(words)
        expect(place).to_have_text(at)
    page.keyboard.press("ArrowRight")
    expect(shown).to_have_attribute("alt", "Solo")
    expect(place).to_have_text("6/6")
    page.keyboard.press("ArrowRight")
    expect(place).to_have_text("1/6")
    viewer.get_by_role("button", name="Previous image").click()
    expect(shown).to_have_attribute("alt", "Solo")

    # Enlarged, the arrows pan the image; at its fit again, they step.
    zoom = viewer.locator(".lf-media-viewer-zoom")
    page.keyboard.press("z")
    expect(zoom).to_have_text("Fit")
    panned = viewer.locator(".pswp__zoom-wrap")
    rest = panned.evaluate("node => getComputedStyle(node).transform")
    page.keyboard.press("ArrowLeft")
    expect(panned).not_to_have_css("transform", rest)
    page.keyboard.press("z")
    expect(zoom).to_have_text("100%")
    page.keyboard.press("ArrowLeft")
    expect(caption).to_have_text("Dark · Before")

    # A step whose image hasn't shown yet leaves Escape to return to the one on screen.
    page.evaluate(
        """() => {
          const decode = HTMLImageElement.prototype.decode;
          HTMLImageElement.prototype.decode = function () {
            return this.closest('.lf-media-viewer-probe')
              ? new Promise(() => {})
              : decode.call(this);
          };
        }"""
    )
    page.keyboard.press("ArrowRight")
    expect(place).to_have_text("5/6")
    page.keyboard.press("Escape")
    expect(viewer).to_be_hidden()
    expect(page.locator("#dark")).to_be_focused()


def test_a_step_to_a_captioned_image_clamps_in_the_top_bar_with_details_popover(
    browser, serve
):
    """A long caption clamps to one line in the top bar so stepping from an uncaptioned
    image keeps the bar height steady, surfaces the full caption on hover and in the …
    popover, and hands over with no empty frame between."""
    plain, captioned = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1600">'
        f'<rect width="900" height="1600" fill="{fill}"/></svg>'.encode()
        for fill in ("teal", "olive")
    )
    names = [media_model.media_name(data, ".svg") for data in (plain, captioned)]
    long_caption = "What the second image shows, at length. " * 12
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Images",
                f"""<h1>Images</h1>
                <p><img id="plain" src="/media/{names[0]}" width="90" height="160" alt="Plain"></p>
                <figure><img src="/media/{names[1]}" width="90" height="160" alt="Captioned">
                <figcaption><strong>Second frame.</strong> {long_caption}</figcaption></figure>""",
            ),
            media={
                f"media/{name}": data
                for name, data in zip(names, (plain, captioned), strict=True)
            },
        ),
        context=browser.new_context(viewport={"width": 1280, "height": 800}),
    )
    viewer = page.get_by_role("dialog", name="Image viewer")
    shown = viewer.locator("img.pswp__img")
    page.locator("#plain").click()
    expect(shown).to_have_attribute("alt", "Plain")
    head_before = viewer.locator(".lf-media-viewer-head").bounding_box()
    page.evaluate(
        """() => {
          window.emptyFrames = 0;
          const frame = () => {
            if (!document.querySelector('.lf-media-viewer .pswp__img')) emptyFrames++;
            requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
        }"""
    )
    page.keyboard.press("ArrowRight")
    expect(shown).to_have_attribute("alt", "Captioned")
    rendered(page)
    head_after = viewer.locator(".lf-media-viewer-head").bounding_box()
    image = shown.bounding_box()
    close_box = viewer.get_by_role("button", name="Close image viewer").bounding_box()
    assert head_after["height"] == pytest.approx(head_before["height"], abs=1)
    assert head_after["width"] == pytest.approx(1280, abs=1)
    assert close_box["x"] + close_box["width"] <= 1280
    assert viewer.evaluate("el => el.scrollWidth === el.clientWidth")
    assert image["y"] >= head_after["y"] + head_after["height"]
    assert page.evaluate("window.emptyFrames") == 0
    # Structured title and muted detail sit inline, clamped with a hover tooltip and full
    # text inside the … details popover.
    caption = viewer.locator(".lf-media-viewer-caption")
    expect(viewer.locator(".lf-media-viewer-title")).to_have_text("Second frame.")
    caption.hover()
    expect(caption).to_have_attribute("title", f"Second frame. {long_caption.strip()}")
    details_btn = viewer.get_by_role("button", name="Image details")
    details_btn.click()
    details = viewer.get_by_role("group", name="Image details")
    expect(details).to_be_visible()
    details_caption = details.locator(".lf-media-viewer-details-caption")
    expect(details_caption).to_contain_text("Second frame.")
    expect(details_caption).to_contain_text(long_caption.strip())
    # Stepping back to the uncaptioned image drops the caption block from … and clears
    # the bar's hover title.
    page.keyboard.press("ArrowLeft")
    expect(shown).to_have_attribute("alt", "Plain")
    expect(details_caption).to_have_count(0)
    expect(caption).not_to_have_attribute("title", re.compile("."))
    page.keyboard.press("Escape")
    expect(details).to_be_hidden()
    page.keyboard.press("ArrowRight")
    expect(shown).to_have_attribute("alt", "Captioned")
    # At phone width, the long caption still fits the viewport and Next stays at the
    # same vertical position across captioned and uncaptioned images.
    resized(page, 390, 720)
    assert viewer.evaluate("el => el.scrollWidth === el.clientWidth")
    next_btn = viewer.get_by_role("button", name="Next image")
    next_captioned = next_btn.bounding_box()
    assert next_captioned["x"] + next_captioned["width"] <= 390
    next_btn.click()
    expect(shown).to_have_attribute("alt", "Plain")
    next_plain = next_btn.bounding_box()
    assert next_plain["y"] == pytest.approx(next_captioned["y"], abs=1)


def test_a_step_from_an_enlarged_image_to_one_that_cannot_show_still_steps(
    browser, serve
):
    """An image that can't be read has nothing to pan, so after a step onto it from an
    enlarged one the arrows step again."""
    broken = b"not an image"
    name = media_model.media_name(broken, ".png")
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Images",
                f"""<h1>Images</h1>
                <p><img id="drawn" src="{SHOT_SRC["before"]}" width="120" height="60" alt="Drawn"></p>
                <p><img src="/media/{name}" width="120" height="60" alt="Broken"></p>""",
            ),
            media={SHOT_SRC["before"]: SHOTS["before"], f"media/{name}": broken},
        ),
        context=browser.new_context(viewport={"width": 520, "height": 480}),
    )
    viewer = page.get_by_role("dialog", name="Image viewer")
    place = viewer.locator(".lf-media-viewer-place")
    zoom = viewer.locator(".lf-media-viewer-zoom")
    page.locator("#drawn").click()
    expect(viewer.locator("img.pswp__img")).to_be_visible()
    page.keyboard.press("z")
    expect(zoom).to_have_text("Fit")
    viewer.get_by_role("button", name="Next image").click()
    stage = viewer.locator(".lf-media-viewer-stage")
    expect(stage).to_contain_text("This image can't be shown")
    expect(stage.get_by_role("link", name="Open original")).to_have_attribute(
        "href", re.compile(re.escape(f"/media/{name}") + "$")
    )
    expect(place).to_have_text("2/2")
    expect(zoom).to_have_text("100%")
    expect(zoom).to_have_attribute("aria-disabled", "true")
    page.keyboard.press("ArrowLeft")
    expect(place).to_have_text("1/2")
    expect(viewer.locator("img.pswp__img")).to_have_attribute("alt", "Drawn")


def test_replacing_a_preview_retires_its_pending_decode(browser, serve):
    """A second image can finish while the image it replaced is still decoding."""
    links = "".join(
        f'<a id="{name}" href="{src}"><img src="{src}" width="180" height="90" alt="{name}"></a>'
        for name, src in SHOT_SRC.items()
    )
    page = open_page(
        browser,
        serve(
            leaf_page("Images", f"<h1>Images</h1>{links}"),
            media={SHOT_SRC[name]: data for name, data in SHOTS.items()},
        ),
    )
    page.evaluate(
        """src => {
          const decode = HTMLImageElement.prototype.decode;
          HTMLImageElement.prototype.decode = function () {
            const decoded = decode.call(this);
            if (!this.closest('.lf-media-viewer-probe') || !new URL(this.src).pathname.endsWith(src))
              return decoded;
            return decoded.then(() => {
              const pending = Promise.withResolvers();
              window.finishOldDecode = pending.resolve;
              return pending.promise;
            });
          };
        }""",
        SHOT_SRC["before"],
    )
    first = page.locator("#before")
    second = page.locator("#after")
    second_url = second.evaluate("link => link.href")
    viewer = page.get_by_role("dialog", name="Image viewer")
    image = viewer.locator("img.pswp__img")
    close = viewer.get_by_role("button", name="Close image viewer")

    first.click()
    page.wait_for_function("Boolean(window.finishOldDecode)")
    expect(image).to_have_count(0)
    assert not widget_preparation.preparations_settled(page)

    # Replace this opening through the second link while the same dialog is open.
    second.evaluate("link => link.click()")
    expect(image).to_have_attribute("src", second_url)
    rendered(page, facts=("updatesSettled",))
    assert widget_preparation.preparations_settled(page), (
        "the replaced decode still holds rendering"
    )
    page.evaluate("window.finishOldDecode()")
    rendered(page)
    expect(image).to_have_attribute("src", second_url)
    expect(image).to_be_visible()
    expect(close).to_be_focused()
    close.click()
    expect(second).to_be_focused()


def test_a_capture_in_a_table_is_named_by_its_heads(browser, serve):
    """Image viewer keeps a table of captures' labels, which name each axis once.

    Heads count where they stand: spanning heads name every capture under or beside
    them, outer first, a header row needs no <thead>, and a repeated one names once."""
    cell = '<td><a id="{0}" href="/media/051bee487bfb5d13.png"><img src="/media/051bee487bfb5d13.png" width="180" height="75" alt="Release output"></a></td>'
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Captures",
                "<h1>Captures</h1><table id=grid>"
                "<thead><tr><td></td><th scope=col>Light</th><th scope=col>Dark</th></tr></thead>"
                f"<tbody><tr><th scope=row>Before</th>{cell.format('light-before')}{cell.format('dark-before')}</tr>"
                f"<tr><th scope=row>After</th>{cell.format('light-after')}{cell.format('dark-after')}</tr></tbody>"
                "<tbody><tr><td></td><th>Light</th><th>Dark</th></tr>"
                f"<tr><th scope=row>Later</th>{cell.format('light-later')}{cell.format('dark-later')}</tr></tbody></table>"
                "<table id=spanned><tbody>"
                "<tr><td rowspan=2 colspan=2></td><th colspan=2>Light</th><th colspan=2>Dark</th></tr>"
                "<tr><th>Before</th><th>After</th><th>Before</th><th>After</th></tr>"
                "<tr><th scope=row rowspan=2>Phone</th><th scope=row>Portrait</th>"
                + "".join(cell.format(f"portrait-{n}") for n in range(4))
                + "</tr><tr><th scope=row>Landscape</th>"
                + "".join(cell.format(f"landscape-{n}") for n in range(4))
                + "</tr></tbody></table>",
            )
        ),
    )
    viewer = page.get_by_role("dialog", name="Image viewer")
    for link, caption in (
        ("dark-before", "Dark · Before"),
        ("light-after", "Light · After"),
        ("dark-later", "Dark · Later"),
        ("portrait-0", "Light · Before · Phone · Portrait"),
        ("landscape-3", "Dark · After · Phone · Landscape"),
    ):
        page.locator(f"#{link}").click()
        expect(viewer.locator(".lf-media-viewer-caption")).to_have_text(caption)
        page.keyboard.press("Escape")
        expect(viewer).to_be_hidden()


def test_details_callout_shows_metadata_and_dismisses_before_viewer(browser, serve):
    """The … details popover reports intrinsic resolution, live zoom scale, non-generic
    alt text, and format, omits resolution for viewBox-only SVGs, and dismisses on a
    backdrop click or Escape without closing the viewer."""
    photo = solid_png(960, 640, (32, 96, 160))
    photo_name = media_model.media_name(photo, ".png")
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Details",
                f"""<h1>Details</h1>
                <table>
                  <thead><tr><td></td><th scope="col">Prototype B</th></tr></thead>
                  <tbody><tr><th scope="row">Desktop 1728px</th>
                    <td><img id="tbl-img" src="/media/{photo_name}" width="240" height="160" alt="Prototype B side list"></td>
                  </tr></tbody>
                </table>
                <p><img id="svg-img" src="/media/{DIAGRAM}" width="200" height="100" alt="Release flow"></p>""",
            ),
            media={f"media/{photo_name}": photo, f"media/{DIAGRAM}": DIAGRAM_SVG},
        ),
        context=browser.new_context(viewport={"width": 640, "height": 480}),
    )
    viewer = page.get_by_role("dialog", name="Image viewer")
    page.locator("#tbl-img").click()
    expect(viewer.locator("img.pswp__img")).to_be_visible()
    expect(viewer.locator(".lf-media-viewer-title")).to_have_text("Prototype B")
    expect(viewer.locator(".lf-media-viewer-detail")).to_have_text("Desktop 1728px")

    details_btn = viewer.get_by_role("button", name="Image details")
    details_btn.click()
    details = viewer.get_by_role("group", name="Image details")
    expect(details).to_be_visible()
    expect(details_btn).to_have_attribute("aria-expanded", "true")
    expect(details.locator(".lf-media-viewer-details-caption")).to_contain_text(
        "Prototype B"
    )
    expect(details.locator(".lf-media-viewer-details-caption")).to_contain_text(
        "Desktop 1728px"
    )
    expect(details).to_contain_text("960 × 640 px")
    expect(details).to_contain_text("(Fit)")
    expect(details).to_contain_text("Prototype B side list")
    expect(details).to_contain_text("PNG")

    # Zooming updates the live scale row inside the open popover.
    page.keyboard.press("z")
    expect(details).to_contain_text("100% (Actual)")
    page.keyboard.press("z")
    expect(details).to_contain_text("(Fit)")

    violations, summary = serious_axe_violations(page)
    # Exclude only the pre-existing zoom button ("100%" / "Zoom to actual size").
    relevant = [
        v
        for v in violations
        if not (
            v["id"] == "label-content-name-mismatch"
            and all(
                'data-lf-command="image.zoom"' in n.get("html", "") for n in v["nodes"]
            )
        )
    ]
    assert relevant == [], summary

    # Clicking the PhotoSwipe backdrop closes only the open popover, not the viewer.
    page.mouse.click(8, 240)
    expect(details).to_be_hidden()
    expect(details_btn).to_have_attribute("aria-expanded", "false")
    expect(viewer).to_be_visible()

    # A viewBox-only SVG omits synthetic resolution while reporting Fit scale and SVG.
    page.keyboard.press("ArrowRight")
    expect(viewer.locator("img.pswp__img")).to_have_attribute("alt", "Release flow")
    details_btn.click()
    expect(details).to_be_visible()
    expect(details.locator(".lf-media-viewer-details-caption")).to_have_count(0)
    expect(details).not_to_contain_text("Resolution")
    expect(details).to_contain_text("Fit")
    expect(details).to_contain_text("Release flow")
    expect(details).to_contain_text("SVG")

    # Escape closes the popover first, then closes the viewer on the second press.
    page.keyboard.press("Escape")
    expect(details).to_be_hidden()
    expect(viewer).to_be_visible()
    page.keyboard.press("Escape")
    expect(viewer).to_be_hidden()


def test_a_capture_in_a_reply_s_table_is_named_by_its_column_head(browser, serve):
    """A table of captures an agent writes in Markdown names each capture by the head over
    its column, as the page's own tables do: a message's words are its writer's."""
    url = serve(
        leaf_page(
            "Captures",
            '<h1>Captures</h1><img src="/media/051bee487bfb5d13.png" alt="Release output">',
        )
    )
    image = (
        "[![Release output](/media/051bee487bfb5d13.png)](/media/051bee487bfb5d13.png)"
    )
    panel_comment(
        serve.page_dir,
        f"| | Light | Dark |\n|---|---|---|\n| Before | {image} | {image} |",
        author="agent",
    )
    page = open_page(browser, url)
    page.locator("body").focus()
    page.keyboard.press("t")
    thread = page.locator(PANEL_THREAD)
    expect(thread).to_be_visible()
    viewer = page.get_by_role("dialog", name="Image viewer")
    for index, caption in enumerate(("Light", "Dark")):
        thread.locator('a[href$="/media/051bee487bfb5d13.png"]').nth(index).click()
        expect(viewer.locator(".lf-media-viewer-caption")).to_have_text(caption)
        page.keyboard.press("Escape")
        expect(viewer).to_be_hidden()


# A diagram that states no size of its own, only a shape, as a diagram renderer writes one.
DIAGRAM_SVG = (
    b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200">'
    b'<rect width="400" height="200" fill="#cde"/></svg>'
)


DIAGRAM = media_model.media_name(DIAGRAM_SVG, ".svg")


def test_an_image_only_anchored_comment_box_names_and_lays_out_the_draft_it_keeps(
    browser, serve
):
    """The compact anchored comment box reads the complete draft hidden behind its text box.

    Several images make its shelf overflow, proving the anchored box gets the same
    horizontal thumbnail projection as the larger thread text boxes. The shelf hangs
    below the box, away from its passage, so attaching leaves the box and its words
    where they were.
    """
    # The narrow box, where the shelf of images overflows soonest.
    width = 390
    page = open_page(browser, serve(LONG_PAGE))
    resized(page, width, 844)
    page.locator("#p1").click(click_count=3)
    field = page.locator(".lf-response-control")
    expect(field).to_be_visible()
    field.click()
    rendered(page)
    bar = page.locator(".lf-anchored-comment-box")
    before = (bar.bounding_box(), field.bounding_box())
    pixels = (example_media() / "051bee487bfb5d13.png").read_bytes()

    # Enough of them to outrun the narrow box.
    pasted = 6
    kept = pasted - 1
    paste_image(field, pixels, count=pasted)

    expect(field).to_have_js_property("value", "")
    shelf = page.locator(".lf-anchored-comment-box .lf-compose-media")
    expect(shelf.locator("img")).to_have_count(pasted)
    rendered(page)
    assert (bar.bounding_box(), field.bounding_box()) == before
    field_box = before[1]
    for picture in shelf.locator(".lf-compose-media-open").all():
        assert picture.bounding_box()["y"] >= field_box["y"] + field_box["height"]
    assert field_box["x"] + field_box["width"] <= width
    layout = shelf.evaluate(
        """element => ({
          display: getComputedStyle(element).display,
          overflowX: getComputedStyle(element).overflowX,
          scrolls: element.scrollWidth > element.clientWidth,
        })"""
    )
    assert layout == {"display": "flex", "overflowX": "auto", "scrolls": True}
    shelf.get_by_role("button", name=f"Remove image, 2 of {pasted}").click()
    rendered(page)
    expect(shelf).to_be_visible()
    expect(shelf.locator(":scope > .lf-compose-media-item")).to_have_count(kept)
    expect(field).to_be_focused()
    expect(shelf.locator("img")).to_have_count(kept)
    assert shelf.locator(".lf-compose-media-remove").evaluate_all(
        "buttons => buttons.map(button => button.getAttribute('aria-label'))"
    ) == [f"Remove image, {n} of {kept}" for n in range(1, kept + 1)]
    assert shelf.locator(".lf-compose-media-open").evaluate_all(
        "buttons => buttons.map(button => button.getAttribute('aria-label'))"
    ) == [f"View image, {n} of {kept}" for n in range(1, kept + 1)]
    page.keyboard.press("Escape")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_hidden()
    page.locator("#p1").click(click_count=3)
    expect(field).to_be_visible()
    field.click()
    expect(shelf.locator("img")).to_have_count(kept)
    assert shelf.locator(".lf-compose-media-remove").evaluate_all(
        "buttons => buttons.map(button => button.getAttribute('aria-label'))"
    ) == [f"Remove image, {n} of {kept}" for n in range(1, kept + 1)]
    with sending(page, "the retained image draft"):
        page.keyboard.press("ControlOrMeta+Enter")
    comments = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    assert len(comments) == 1, comments
    sent = comments[0]
    image_markdown = "![Attached image](/media/051bee487bfb5d13.png)"
    assert sent["kind"] == "comment"
    assert (
        sent["text"].splitlines() == "\n\n".join([image_markdown] * kept).splitlines()
    )
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_hidden()


@pytest.mark.parametrize(
    ("placement", "picture"),
    [
        pytest.param(
            "bottom",
            lambda: (example_media() / "051bee487bfb5d13.png").read_bytes(),
            id="below-its-passage",
        ),
        pytest.param(
            "top",
            lambda: solid_png(240, 8, (64, 64, 64)),
            id="above-it-a-short-picture",
        ),
    ],
)
def test_a_tap_at_the_comment_field_s_edge_stays_the_field_s(
    browser, serve, placement, picture
):
    """Under a finger, the removal mark on a picture's top corner reaches the aim floor
    around it. Below its passage the comment box hangs its pictures under the field,
    with the marks facing it; above, a picture shorter than that reach lets it hang past
    the picture's foot. Either way a reach standing inside the field would let a tap at
    the field's edge remove the picture."""
    context = browser.new_context(
        viewport={"width": 900, "height": 900}, has_touch=True, is_mobile=True
    )
    page = open_page(browser, serve(LONG_PAGE), context=context)
    passage = page.locator("#p1")
    if placement == "top":
        # Too near the panel for the box to open below it.
        passage = page.locator("#p20")
        passage.evaluate("p => { p.scrollIntoView({block: 'end'}); scrollBy(0, 80) }")
    passage.click(click_count=3)
    # Under a finger the panel's field offers the selected words, and a press there
    # opens the comment box on them. The folded panel doesn't unfold over the words it
    # would cover, so there a press on the Leaf icon does.
    if placement == "top":
        page.locator(".lf-fp-leaf").tap()
    page.locator('.lf-fp-field leaf-text[data-lf-says="selection"]').click()
    field = page.locator(".lf-response-control")
    field.click()
    paste_image(field, picture())
    remove = page.get_by_role("button", name="Remove image", exact=True)
    expect(remove).to_be_visible()
    rendered(page)
    expect(page.locator(".lf-anchored-comment-box")).to_have_attribute(
        "data-lf-placement", re.compile(f"^{placement}")
    )
    box = page.locator(".lf-anchored-comment-box .lf-compose-field").bounding_box()
    mark = remove.bounding_box()
    x = mark["x"] + mark["width"] / 2
    y = box["y"] + box["height"] - 3 if placement == "bottom" else box["y"] + 3
    assert box["x"] < x < box["x"] + box["width"], (box, mark)
    page.touchscreen.tap(x, y)
    rendered(page)
    expect(
        page.locator(".lf-anchored-comment-box .lf-compose-media img")
    ).to_have_count(1)
    expect(field).to_be_focused()


@pytest.mark.parametrize("picture", ["drawn", "pasted"])
def test_a_box_held_at_the_window_s_top_hangs_its_pictures_inside_the_window(
    browser, serve, picture
):
    """A figure filling the window puts the comment box over it, held in at the
    window's top with no room over its field. The draft's pictures and the marks on
    their corners hang under the field there, inside the window, rather than past its
    top, whether a stroke's drawing opened the box or an image joined it already open.
    The window shows the figure without scrolling, so no scroll carries the box, which
    rides its figure, down from the window's edge."""
    page = open_page(browser, serve(NATIVE_FRAME_PAGE))
    resized(page, 1200, 1000)
    sketch = page.locator("#visuals svg").nth(1)
    if picture == "drawn":
        draw_over(page, sketch)
    else:
        sketch.click(modifiers=["Alt"], position={"x": 200, "y": 100})
        field = page.locator(".lf-response-control")
        field.click()
        paste_image(field, solid_png(240, 160, (64, 64, 64)))
    assert page.evaluate("scrollY") == 0
    bar = page.locator(".lf-anchored-comment-box")
    expect(bar).to_have_attribute("data-lf-placement", "top-start")
    shelf = bar.locator(".lf-compose-media")
    controls = shelf.get_by_role("button")
    expect(controls).to_have_count(3 if picture == "drawn" else 2)
    for control in controls.all():
        expect(control).to_be_in_viewport(ratio=1)
    field_box = bar.locator(".lf-compose-field").bounding_box()
    assert (
        shelf.locator(".lf-compose-media-open").bounding_box()["y"]
        >= field_box["y"] + field_box["height"]
    )
    shelf.get_by_role("button", name=re.compile("^Remove")).click()
    expect(shelf).to_be_hidden()


def test_capture_leaves_selected_content_visible_through_the_drag(browser, serve):
    page = capture_page(browser, serve)
    baseline = Image.open(io.BytesIO(page.screenshot())).convert("RGB")
    target = page.locator("#capture-copy").bounding_box()
    left, top = int(target["x"]) + 100, int(target["y"]) + 4
    surface = open_capture_area(page)
    page.mouse.move(left, top)
    page.mouse.down()
    # Judge the selected content while the pointer is held, including a small
    # rectangle and a reversal. A successful final attachment cannot prove this.
    for dx, dy in ((4, 4), (88, 44), (180, 90), (-88, -44)):
        page.mouse.move(left + dx, top + dy, steps=3)
        selected = surface.locator(".lf-region-selection").bounding_box()
        crop = tuple(
            round(value * 2)
            for value in (
                selected["x"],
                selected["y"],
                selected["x"] + selected["width"],
                selected["y"] + selected["height"],
            )
        )
        actual = Image.open(io.BytesIO(page.screenshot())).convert("RGB")
        assert actual.crop(crop).tobytes() == baseline.crop(crop).tobytes(), (
            f"Capture paint obscures the selected content during a {dx}×{dy} drag"
        )
    # Leave before lifting, which would attach the area.
    page.keyboard.press("Escape")
    page.mouse.up()
    expect(surface).to_be_hidden()
    expect(page.locator(".lf-compose-media-item")).to_have_count(0)


def test_the_keyboard_moves_resizes_and_attaches_the_area(browser, serve):
    """The first arrow draws the preset area, then arrows move it and Shift with an
    arrow resizes it, 10 pixels a press, and Enter attaches it, so capture needs no
    drag. Enter before any area attaches nothing."""
    page = capture_page(browser, serve)
    surface = open_capture_area(page)
    selection = surface.locator(".lf-region-selection")
    page.keyboard.press("Enter")
    expect(surface).to_be_visible()
    page.keyboard.press("ArrowLeft")
    expect(selection).to_be_visible()
    shown = selection.bounding_box()
    for key in ("ArrowRight", "ArrowDown", "Shift+ArrowRight", "Shift+ArrowUp"):
        page.keyboard.press(key)
    moved = selection.bounding_box()
    assert (moved["x"], moved["y"], moved["width"], moved["height"]) == (
        pytest.approx(shown["x"] + 10),
        pytest.approx(shown["y"] + 10),
        pytest.approx(shown["width"] + 10),
        pytest.approx(shown["height"] - 10),
    )
    with page.expect_response(lambda response: response.url.endswith("/api/media")):
        page.keyboard.press("Enter")
    expect(surface).to_be_hidden()
    attachment = page.locator(".lf-compose-media-item img")
    expect(attachment).to_have_attribute("src", re.compile("/media/"))
    source = page_path(attachment.get_attribute("src")).lstrip("/")
    image = Image.open(serve.page_dir / source)
    assert image.size == (round(moved["width"] * 2), round(moved["height"] * 2))


def test_a_capture_of_no_target_opens_its_comment_in_view_and_escape_puts_it_away(
    browser, serve
):
    """A capture whose area holds no target a comment can name opens a comment on the
    page with the picture, standing at the window's corner, and Escape puts it away."""
    page = open_page(
        browser, serve(leaf_page("Capture", "<p>Plain words that no target names.</p>"))
    )
    surface = open_capture_area(page)
    page.keyboard.press("ArrowLeft")
    with page.expect_response(lambda response: response.url.endswith("/api/media")):
        page.keyboard.press("Enter")
    expect(surface).to_be_hidden()
    field = page.locator(".lf-anchored-comment-box .lf-response-control")
    expect(field).to_be_focused()
    expect(field).to_be_in_viewport()
    expect(page.locator(".lf-compose-media-item img")).to_be_in_viewport()
    page.keyboard.press("Escape")
    expect(field).to_have_count(0)


# The renderer, failing its first drawing and drawing every later one.
RENDERER_FAILING_ONCE = """
import * as renderer from "./snapdom.esm.js?draws";
let failed = false;
export const snapdom = (...args) => {
  if (failed) return renderer.snapdom(...args);
  failed = true;
  throw new Error("the renderer failed");
};
"""


def test_a_capture_that_fails_to_draw_stands_for_another_drag(browser, serve):
    """A pointer has no Attach to press again after a capture fails, so capture stays
    open over the same area: the next drag attaches."""
    page = capture_page(browser, serve)
    page.route(
        lambda url: url.endswith("/snapdom.esm.js"),
        lambda route: route.fulfill(
            content_type="text/javascript", body=RENDERER_FAILING_ONCE
        ),
    )
    target = page.locator("#capture-target").bounding_box()
    left, top = int(target["x"]) + 10, int(target["y"]) + 10
    surface = open_capture_area(page)

    def drag():
        page.mouse.move(left, top)
        page.mouse.down()
        page.mouse.move(left + 200, top + 120, steps=4)
        page.mouse.up()

    drag()
    expect(surface.locator(".lf-region-status")).to_have_text(
        "Not captured — the renderer failed"
    )
    expect(surface).to_be_visible()
    expect(surface).not_to_have_attribute("aria-busy", "true")
    expect(page.locator(".lf-compose-media-item")).to_have_count(0)
    with page.expect_response(lambda response: response.url.endswith("/api/media")):
        drag()
    expect(surface).to_be_hidden()
    attachment = page.locator(".lf-compose-media-item img")
    expect(attachment).to_have_attribute("src", re.compile("/media/"))
    source = page_path(attachment.get_attribute("src")).lstrip("/")
    image = Image.open(serve.page_dir / source)
    assert image.size == (400, 240)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_capture_s_keys_claim_the_page_until_escape_puts_it_away(
    request, serve, engine
):
    """Capture area opens from the command reference too, and while it stands its keys
    are the page's only ones: an arrow draws the preset area and Shift with an arrow
    resizes it, a page letter does nothing, and Escape puts capture away, after which
    the page's keys answer again."""
    page = capture_page(request.getfixturevalue(engine), serve)
    page.keyboard.press("?")
    page.locator(
        '.lf-command-reference [role=option][data-lf-command="capture.area.open"]'
    ).click()
    surface = page.get_by_role("region", name="Capture area", exact=True)
    expect(surface).to_be_visible()
    area = surface.locator(".lf-region-selection")
    expect(area).to_be_hidden()
    page.keyboard.press("ArrowLeft")
    expect(area).to_be_visible()
    width = area.bounding_box()["width"]
    page.keyboard.press("Shift+ArrowRight")
    wait_for(
        lambda: area.bounding_box()["width"],
        lambda wider: wider > width,
        failure="Shift with an arrow resizes the area",
    )
    mode = page.locator("html")
    page.keyboard.press("w")
    expect(mode).not_to_have_attribute("data-lf-draw-mode", "")
    page.keyboard.press("Escape")
    expect(surface).to_be_hidden()
    page.keyboard.press("w")
    expect(mode).to_have_attribute("data-lf-draw-mode", "")


def test_capture_replaces_draw_mode_and_owns_page_input(browser, serve):
    source = leaf_page(
        "Capture while drawing",
        """<h1>Capture while drawing</h1>
<section id="capture-zone" style="margin-top:160px;height:300px;background:#eaf1ef">
  <label><input type="checkbox" aria-label="Enable annotation"> Enable annotation</label>
  <p>The capture gesture must not activate the checkbox or draw on this passage.</p>
</section>""",
    )
    page = open_page(browser, serve(source))
    control = page.get_by_role("checkbox", name="Enable annotation")
    # Establish that this real page control responds normally before Capture owns it.
    control.check()
    expect(control).to_be_checked()
    control.uncheck()
    page.keyboard.press("w")
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    before = events_model.read_events(serve.page_dir)

    for attach in (False, True):
        surface = open_capture_area(page)
        selection = surface.locator(".lf-region-selection")
        box = control.bounding_box()
        left, top = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        # A click draws no area: it attaches nothing and leaves capture standing.
        page.mouse.click(left, top)
        rendered(page)
        expect(surface).to_be_visible()
        expect(selection).to_be_hidden()
        expect(control).not_to_be_checked()
        expect(page.locator(".lf-drawing-mark")).to_have_count(0)
        expect(page.locator(".lf-response-control")).to_be_hidden()
        page.mouse.move(left, top)
        page.mouse.down()
        page.mouse.move(left + 180, top + 100, steps=5)
        selected = selection.bounding_box()
        assert selected["width"] == pytest.approx(180)
        assert selected["height"] == pytest.approx(100)
        if attach:
            with page.expect_response(
                lambda response: response.url.endswith("/api/media")
            ):
                page.mouse.up()
            expect(page.locator(".lf-compose-media-item img")).to_be_visible()
        else:
            # Leaving mid-drag attaches nothing, and the drag still owns its release.
            page.keyboard.press("Escape")
            page.mouse.up()
        rendered(page)
        expect(surface).to_be_hidden()
        expect(page.locator("html")).not_to_have_attribute("data-lf-draw-mode", "")
        expect(page.locator(".lf-drawing-mark")).to_have_count(0)
        expect(control).not_to_be_checked()
        assert events_model.read_events(serve.page_dir) == before
        if not attach:
            # Re-enter Draw mode for the attach pass.
            page.keyboard.press("w")
            expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")


def test_a_capture_attaches_to_the_box_an_error_stood_over(browser, serve):
    """Attaching an image is the user coming back to the comment box, as typing is, so
    an error that stood over the box never swallows a capture: Escape puts the words
    and the error away, and the drag's lift lands the capture in the box."""
    page = open_page(browser, serve(LONG_PAGE))
    target = page.locator("#p3")
    target.scroll_into_view_if_needed()
    target.click(click_count=3)
    page.keyboard.press("c")
    box = page.locator(".lf-response-control")
    write(box, "Words a refusal handed back.")
    raised_errors.raise_about(box, "Not taken — refused before append")
    cover = page.locator(".lf-anchored-comment-box .lf-compose-error")
    expect(cover).to_be_visible()
    page.keyboard.press("Escape")
    expect(box).to_be_hidden()

    surface = open_capture_area(page)
    area = target.bounding_box()
    page.mouse.move(area["x"] + 20, area["y"] + 5)
    page.mouse.down()
    page.mouse.move(area["x"] + 220, area["y"] + 60, steps=5)
    with page.expect_response(lambda response: response.url.endswith("/api/media")):
        page.mouse.up()
    expect(surface).to_be_hidden()
    expect(page.locator(".lf-compose-media-item img")).to_be_visible()
    expect(cover).to_be_hidden()


@pytest.mark.parametrize("change", ["resize", "revision"])
def test_capture_area_anchors_the_page_as_it_stands_at_confirmation(
    browser, serve, change
):
    """An open selector must keep following the current target inventory and geometry."""
    source = leaf_page(
        "Capture after the page changes",
        "<h1>Capture current content</h1>"
        '<section id="capture-first" class="capture-zone">First area</section>'
        '<section id="capture-second" class="capture-zone">Second area</section>',
        head="""<style>
          .capture-zone { position:fixed; top:240px; width:180px; height:120px;
            background:rgb(10,150,30); }
          #capture-first, #capture-revised { left:100px; }
          #capture-second { left:650px; }
          @media (max-width:1000px) {
            #capture-first { left:650px; }
            #capture-second { left:100px; }
          }
        </style>""",
    )
    context = browser.new_context(viewport={"width": 1200, "height": 900})
    page = open_page(browser, live_url(serve(source)), context=context)
    surface = open_capture_area(page)
    if change == "resize":
        resized(page, 900, 900)
        expected = "capture-second"
    else:
        stamp_page(
            serve.page_dir,
            source.replace('id="capture-first"', 'id="capture-revised"'),
            "Replace the first capture area",
        )
        told(page)
        expected = "capture-revised"
    expect(surface).to_be_visible()
    target = page.locator(f"#{expected}").bounding_box()
    page.mouse.move(target["x"] + 20, target["y"] + 20)
    page.mouse.down()
    page.mouse.move(target["x"] + 100, target["y"] + 80)
    with page.expect_response(lambda response: response.url.endswith("/api/media")):
        page.mouse.up()
    expect(surface).to_be_hidden()
    expect(page.locator(".lf-compose-media-item img")).to_be_visible()
    field = page.locator(".lf-anchored-comment-box leaf-text")
    expect(field).to_be_focused()
    with sending(page, "the capture of the current page target"):
        field.press("ControlOrMeta+Enter")
    comment = events_model.read_events(serve.page_dir)[-1]
    assert comment["kind"] == "comment"
    assert comment["anchor"]["element"] == expected


def test_capture_in_design_keeps_the_exact_repeated_control(browser, serve):
    """Capture materializes the chosen Design control's distinguishing passage."""
    rows = "".join(
        f'<p>{name} <button aria-label="Delete row">Remove</button></p>'
        for name in ("api", "web", "worker")
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Capture a control",
                '<h1>Rows</h1><section id="rows">' + rows + "</section>",
            )
        ),
    )
    page.keyboard.press("l")
    surface = open_capture_area(page, nested=True)
    target = (
        page.get_by_role("button", name="Delete row", exact=True).nth(1).bounding_box()
    )
    page.mouse.move(target["x"], target["y"])
    page.mouse.down()
    page.mouse.move(target["x"] + target["width"], target["y"] + target["height"])
    with page.expect_response(lambda response: response.url.endswith("/api/media")):
        page.mouse.up()
    expect(surface).to_be_hidden()
    field = page.locator(".lf-response-control")
    expect(page.locator(".lf-compose-media-item img")).to_be_visible()
    with sending(page, "the capture of the middle repeated control"):
        field.press("ControlOrMeta+Enter")
    comment = next(
        e
        for e in reversed(events_model.read_events(serve.page_dir))
        if e["kind"] == "comment"
    )
    anchor = comment["anchor"]
    assert anchor["element"] == "rows"
    assert anchor["name"] == "Delete row"
    assert anchor["quote"] == "Remove"
    assert "web" in anchor.get("prefix", "") + anchor.get("suffix", "")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_the_viewer_s_keys_stand_at_its_own_scope(request, serve, engine):
    """Enter on an image opens the viewer, whose own keys answer inside it: Right steps
    to the next image, which its button names as its key, a page letter reaches nothing
    behind the modal, and Escape closes it back on the image the user opened."""
    shot, after = SHOT_SRC["before"], SHOT_SRC["after"]
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "Viewer keys",
                f"""
                <h1>Viewer keys</h1>
                <p><img id="first" src="{shot}" width="120" height="60" alt="First"></p>
                <p><img id="second" src="{after}" width="120" height="60" alt="Second"></p>
                """,
            ),
            media={SHOT_SRC[name]: data for name, data in SHOTS.items()},
        ),
    )
    viewer = page.get_by_role("dialog", name="Image viewer")
    first = page.locator("#first")
    first.focus()
    page.keyboard.press("Enter")
    expect(viewer).to_be_visible()
    expect(viewer.locator(".lf-media-viewer-place")).to_have_text("1/2")
    expect(
        viewer.get_by_role("button", name="Next image", exact=True)
    ).to_have_attribute("aria-keyshortcuts", "ArrowRight")
    page.keyboard.press("ArrowRight")
    expect(viewer.locator(".lf-media-viewer-place")).to_have_text("2/2")
    page.keyboard.press("w")
    expect(page.locator("html")).not_to_have_attribute("data-lf-draw-mode", "")
    page.keyboard.press("Escape")
    expect(viewer).to_be_hidden()
    expect(page.locator("#second")).to_be_focused()


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_c_in_the_viewer_comments_on_the_image_on_screen(request, serve, engine):
    """`c` in the viewer closes it and does what `c` does on that image in the page: it
    opens the box beside the image stepped to, brought into view, or the reply of the
    thread the image stands in, even while the image is still being prepared. In a
    page's own modal, where the page has no `c`, the viewer has none. The box has the
    caret before the browser delivers another key, so every letter typed after `c` is
    the comment's."""
    shot, after = SHOT_SRC["before"], SHOT_SRC["after"]
    url = serve(
        leaf_page(
            "Viewer comments",
            f"""
            <h1>Viewer comments</h1>
            <p><img id="first" src="{shot}" width="120" height="60" alt="First"></p>
            <div style="height: 2000px"></div>
            <p><img id="second" src="{after}" width="120" height="60" alt="Second"></p>
            <p id="discussed"><img id="third" src="{shot}" width="120" height="60" alt="Third"></p>
            <dialog id="modal"><img id="fourth" src="{after}" width="120" height="60" alt="Fourth"></dialog>
            """,
        ),
        media={SHOT_SRC[name]: data for name, data in SHOTS.items()},
    )
    thread = panel_comment(serve.page_dir, "Too dark", {"element": "discussed"})
    page = open_page(request.getfixturevalue(engine), url)
    viewer = page.get_by_role("dialog", name="Image viewer")
    words = "only 1 of 2 looks right"
    # Where focus stands in the first task after `c`, ahead of any later key's.
    page.evaluate(
        """() => {
          const { port1, port2 } = new MessageChannel();
          port1.onmessage = () => {
            window.afterC = Boolean(document.activeElement?.matches('leaf-text'));
          };
          addEventListener('keydown', (event) => {
            if (event.key === 'c') port2.postMessage(null);
          }, true);
        }"""
    )

    def comments():
        page.keyboard.press("c")
        page.wait_for_function("window.afterC !== undefined")
        assert page.evaluate("window.afterC")
        page.keyboard.type(words)
        expect(viewer).to_be_hidden()
        expect(page.locator("leaf-text:focus")).to_have_js_property("value", words)

    page.locator("#first").focus()
    page.keyboard.press("Enter")
    page.keyboard.press("ArrowRight")
    expect(viewer.locator(".lf-media-viewer-place")).to_have_text("2/3")
    comments()
    assert stored_draft_text(page, 'comment:[["element","second"]]') == words

    page.keyboard.press("Escape")
    page.evaluate("document.querySelector('#modal').showModal()")
    page.locator("#fourth").click()
    expect(viewer).to_be_visible()
    page.keyboard.press("c")
    rendered(page)
    expect(viewer).to_be_visible()
    page.keyboard.press("Escape")
    expect(viewer).to_be_hidden()
    page.evaluate(
        """() => {
          document.querySelector('#modal').close();
          delete window.afterC;
          HTMLImageElement.prototype.decode = () => new Promise(() => {});
        }"""
    )
    page.locator("#third").focus()
    page.keyboard.press("Enter")
    expect(viewer).to_be_visible()
    expect(viewer.locator("img.pswp__img")).to_have_count(0)
    page.keyboard.press("?")
    expect(
        command_reference_rows(page, "Image viewer").filter(
            has_text="comment on the image"
        )
    ).to_be_visible()
    page.keyboard.press("Escape")
    comments()
    assert stored_draft_text(page, f"reply:{thread}") == words


def test_standalone_media_images_zoom_by_click_and_keyboard(browser, serve):
    """Standalone authored `/media/…` images open the media viewer on click, Enter, and
    Go-to with `cursor: zoom-in` and native `img` role, keeping figure/table captions and
    option clicks safe while leaving decorative, linked, button, and widget frames alone."""
    shot = SHOT_SRC["before"]
    after = SHOT_SRC["after"]
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Standalone zoom",
                f"""
                <h1>Standalone zoom</h1>
                <figure id="fig-hero">
                  <img id="hero" src="{shot}" width="180" height="90" alt="System layout">
                  <figcaption>System layout caption</figcaption>
                </figure>
                <table id="grid">
                  <thead><tr><td></td><th scope="col">Light</th></tr></thead>
                  <tbody><tr><th scope="row">After</th>
                    <td><img id="cell-img" src="{after}" width="120" height="60" alt="After render"></td>
                  </tr></tbody>
                </table>
                <lf-group id="pick-q" label="Pick a design">
                  <h2>Pick a design</h2>
                  <lf-options id="pick">
                    <lf-option id="opt-a" label="Option A">
                      <strong>Option A</strong>
                      <img id="opt-img" src="{shot}" width="120" height="60" alt="Option A capture">
                    </lf-option>
                    <lf-option id="opt-b" label="Option B"><strong>Option B</strong></lf-option>
                  </lf-options>
                </lf-group>
                <p>
                  <img id="deco" src="{shot}" width="60" height="30" alt="">
                  <img id="hidden" src="{shot}" width="60" height="30" alt="Ignored" aria-hidden="true">
                  <a id="other-link" href="#grid"><img id="in-other-link" src="{shot}" width="60" height="30" alt="Jump to grid"></a>
                  <button id="btn" type="button"><img id="in-btn" src="{shot}" width="60" height="30" alt="Action icon"></button>
                  <a id="self-link" href="{shot}"><img id="in-self-link" src="{shot}" width="60" height="30" alt="Legacy linked"></a>
                </p>
                <details id="det"><summary><img id="in-summary" src="{shot}" width="60" height="30" alt="Toggle details"></summary><p>Details body</p></details>
                <label><input id="chk" type="checkbox"><img id="in-label" src="{shot}" width="60" height="30" alt="Toggle box"></label>
                <lf-shot id="pair" view="slider" before="{shot}" after="{after}" alt="Before and after"></lf-shot>
                """,
            ),
            media={SHOT_SRC[name]: data for name, data in SHOTS.items()},
        ),
    )
    viewer = page.get_by_role("dialog", name="Image viewer")
    hero = page.get_by_role("img", name="System layout")
    expect(hero).to_have_attribute("id", "hero")
    expect(hero).to_have_attribute("tabindex", "0")
    expect(hero).to_have_css("cursor", "zoom-in")
    expect(page.locator("#opt-img")).to_have_css("cursor", "zoom-in")
    # Standalone zoomable images keep their screen-reader comment proxy button.
    expect(
        page.locator(".lf-visual-action", has_text="Respond to image · After render")
    ).to_have_count(1)

    # Non-standalone / decorative / widget-internal images do not receive zoom-in or tabindex.
    for excluded in (
        "#deco",
        "#hidden",
        "#in-other-link",
        "#in-btn",
        "#in-summary",
        "#in-label",
    ):
        expect(page.locator(excluded)).not_to_have_attribute("tabindex", "0")
        expect(page.locator(excluded)).not_to_have_css("cursor", "zoom-in")
    expect(page.locator("#pair img").first).not_to_have_css("cursor", "zoom-in")

    # Click opens viewer with <figcaption>, Escape returns focus to the <img>.
    hero.click()
    expect(viewer).to_be_visible()
    expect(viewer.locator(".lf-media-viewer-caption")).to_have_text(
        "System layout caption"
    )
    page.keyboard.press("Escape")
    expect(viewer).to_be_hidden()
    expect(hero).to_be_focused()

    # Keyboard Enter on focused standalone <img> opens viewer, Escape returns focus.
    hero.focus()
    page.keyboard.press("Enter")
    expect(viewer).to_be_visible()
    page.keyboard.press("Escape")
    expect(viewer).to_be_hidden()
    expect(hero).to_be_focused()

    # Go-to (`g`) reaches the standalone image as a Control and opens it.
    go_to_address(page, "Control", "hero")
    expect(viewer).to_be_visible()
    page.keyboard.press("Escape")
    expect(viewer).to_be_hidden()
    expect(hero).to_be_focused()

    # Table cell image keeps cellHeads caption.
    page.locator("#cell-img").click()
    expect(viewer).to_be_visible()
    expect(viewer.locator(".lf-media-viewer-caption")).to_have_text("Light · After")
    page.keyboard.press("Escape")
    expect(viewer).to_be_hidden()

    # Clicking a standalone image inside <lf-option> zooms without selecting the option.
    page.locator("#opt-img").click()
    expect(viewer).to_be_visible()
    page.keyboard.press("Escape")
    expect(viewer).to_be_hidden()
    expect(page.locator("#opt-a")).not_to_have_attribute("selected", "")

    # Decorative, button-wrapped, and non-self-linked images do not open the viewer;
    # images inside <summary> and <label> keep activating their native controls.
    for non_zoom in ("#deco", "#in-btn", "#in-other-link"):
        page.locator(non_zoom).click()
        expect(viewer).to_be_hidden()
    page.locator("#in-summary").click()
    expect(viewer).to_be_hidden()
    expect(page.locator("#det")).to_have_attribute("open", "")
    page.locator("#in-label").click()
    expect(viewer).to_be_hidden()
    expect(page.locator("#chk")).to_be_checked()

    # Legacy <a href="/media/…"> continues to open the viewer identically.
    page.locator("#self-link").click()
    expect(viewer).to_be_visible()
    page.keyboard.press("Escape")
    expect(viewer).to_be_hidden()
    expect(page.locator("#self-link")).to_be_focused()

    violations, summary = serious_axe_violations(page)
    assert violations == [], summary


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_going_back_under_the_viewer_lands_where_going_back_does(
    request, serve, engine
):
    """The viewer belongs to the place it opened on, as the command reference does:
    going back while it stands closes it as the step commits, and the step leaves the
    user where it does with no viewer open."""
    url = serve(
        leaf_page(
            "Image",
            f"""<h1>Image</h1>
      <figure id="diagram"><a href="/media/{DIAGRAM}">
        <img src="/media/{DIAGRAM}" alt="Release flow"></a></figure>""",
        ),
        media={f"media/{DIAGRAM}": DIAGRAM_SVG},
    )
    page = open_page(request.getfixturevalue(engine), url)
    viewer = page.get_by_role("dialog", name="Image viewer")
    link = page.locator("#diagram a")

    def back(viewing):
        page.evaluate("() => { location.hash = 'first'; location.hash = 'second'; }")
        page.wait_for_url(re.compile(r"#second$"))
        # From the link, since a click focuses no link in WebKit.
        link.focus()
        if viewing:
            page.keyboard.press("Enter")
            expect(viewer.locator("img.pswp__img")).to_be_visible()
        page.go_back()
        page.wait_for_url(re.compile(r"#first$"))
        expect(viewer).to_be_hidden()
        rendered(page)
        return page.evaluate(
            """() => [location.hash, scrollY, document.activeElement?.tagName ?? null,
                      document.activeElement?.className ?? null]"""
        )

    plain = back(False)
    assert back(True) == plain
