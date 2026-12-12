"""The composer shows the actual page beneath a drawing, frozen beside the draft."""

import pytest
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_harness import holding, leaf_page, open_page, rendered, tab_onto

from browser.test_render_drawing import draw_over, trace

pytestmark = pytest.mark.shifts_unsurveyed

CONTEXT_PAGE = leaf_page(
    "drawing context",
    '<h1 id="title">Review the highlighted area</h1>'
    '<div id="subject">Words underneath the drawing</div>',
    head="<style>#subject { width: 320px; height: 160px; padding: 0; "
    "background: rgb(239, 82, 76); color: black; }</style>",
)


def test_releasing_a_drawing_and_its_preview_read_only_the_drawn_card(browser, serve):
    """Neither the release nor the preview's capture walks the rest of a long page."""
    lines = "\n".join(
        f"{number:02d} alpha bravo charlie delta echo" for number in range(40)
    )
    cards = "".join(
        f'<article class="card" id="card-{number}"><h3>Card {number}</h3>'
        f"<p>Card {number} summary</p><details open><summary>Transcript</summary>"
        f"<pre><code>{lines}</code></pre></details></article>"
        for number in range(40)
    )
    url = serve(leaf_page("long drawing", f"<section>{cards}</section>"))
    # Something waiting on the user that stands at no place on the page.
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "agent": "Agent",
            "session": "drawing-review",
            "revision": 1,
            "text": "Does the drawing cover the right card?",
            "obligation": True,
        },
    )
    # The optional user-view audit walks what the page draws. Hold its module until
    # both drawing measurements are over, so its timer cannot enter the counter.
    context = browser.new_context(viewport={"width": 1200, "height": 900})
    audits = []
    context.route("**/checks/view.js", lambda route: audits.append(route))
    page = open_page(browser, url, context=context)
    holding(page, audits, 1, "the optional user-view audit")
    assert (
        page.evaluate("""async () => {
      const {readApplication} = await window.__lfCheckApi();
      return readApplication().effective.queues.on_user
        .filter(item => item.kind === "message").length;
    }""")
        == 1
    )
    held = []
    page.route("**/vendor/snapdom.esm.js", lambda route: held.append(route))
    target = page.locator("#card-20 code")
    target.scroll_into_view_if_needed()
    box = target.bounding_box()
    x = box["x"] + box["width"] / 2
    page.mouse.move(x, box["y"] + box["height"] * 0.1)
    page.keyboard.press("w")
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    page.mouse.down()
    page.mouse.move(x, box["y"] + box["height"] * 0.5, steps=8)
    page.mouse.move(x, box["y"] + box["height"] * 0.9, steps=8)
    page.evaluate("""() => {
      const original = window.getComputedStyle;
      window.drawingStyleCards = new Set();
      window.getComputedStyle = function (element, pseudo) {
        const card = element.closest?.('article.card');
        if (card) window.drawingStyleCards.add(card.id);
        return original.call(this, element, pseudo);
      };
    }""")
    page.mouse.up()
    holding(page, held, 1, "the drawing context renderer")
    before_renderer = page.evaluate("[...window.drawingStyleCards]")
    rendered(page)
    held[0].continue_()
    expect(page.locator(".lf-composer-drawing canvas")).to_have_attribute(
        "data-lf-drawing-context", "ready"
    )
    assert "card-20" in before_renderer
    assert len(before_renderer) <= 2, before_renderer
    after_capture = page.evaluate("[...window.drawingStyleCards]")
    assert len(after_capture) <= 2, after_capture
    for route in audits:
        route.continue_()
    context.unroute("**/checks/view.js")


@pytest.mark.parametrize("scheme,touch", [("light", False), ("dark", True)])
def test_drawing_preview_contains_page_content_and_freezes_it(
    browser, serve, scheme, touch
):
    context = browser.new_context(
        color_scheme=scheme,
        has_touch=touch,
        viewport={"width": 390 if touch else 1280, "height": 900},
    )
    page = open_page(browser, serve(CONTEXT_PAGE), context=context, color_scheme=scheme)
    target = page.locator("#subject")
    if not touch:
        target.evaluate("el => el.style.width = '600px'")
    draw_over(page, target)
    preview = page.locator(".lf-composer-drawing canvas")
    expect(preview).to_have_attribute("data-lf-drawing-context", "ready")
    expect(page.locator(".lf-fab-input")).to_be_focused()
    pixels = preview.evaluate("""canvas => {
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let red = 0, ink = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] > 200 && pixels[i+1] < 120 && pixels[i+2] < 120) red++;
        if (pixels[i+1] > pixels[i] + 30 && pixels[i+1] > pixels[i+2]) ink++;
      }
      return {red, ink, picture: canvas.toDataURL()};
    }""")
    assert pixels["red"] > 1000, "the picture must show the page underneath the strokes"
    assert pixels["ink"] > 20, (
        "the picture must include the green draft ink over the page"
    )
    shelf = page.locator(".lf-fab-bar .lf-composer-media")
    assert shelf.evaluate("el => el.scrollWidth <= el.clientWidth"), (
        "both drawing controls must fit"
    )
    for label in ("Undo last stroke", "Remove drawing"):
        button = shelf.get_by_role("button", name=label)
        expect(button).to_be_visible()
        if touch:
            # Each control is a small mark on the drawing's corner whose press reaches
            # the finger's 44px floor beyond what it paints, up to the window's edge,
            # past which no finger presses.
            assert button.evaluate("""button => {
              const box = button.getBoundingClientRect();
              const x = box.x + box.width / 2, y = box.y + box.height / 2;
              const within = (at, end) => Math.min(Math.max(at, 0), end - 1);
              return [[-21, -21], [21, -21], [-21, 21], [21, 21]].every(
                ([dx, dy]) => document.elementFromPoint(
                  within(x + dx, innerWidth), within(y + dy, innerHeight)) === button);
            }"""), f"{label} must take a press across the finger's reach"
    target.evaluate("el => el.style.background = 'blue'")
    page.keyboard.type("A comment about this area")
    rendered(page)
    assert preview.evaluate("canvas => canvas.toDataURL()") == pixels["picture"]

    # Inspection reads the captured pixels, not the page's blue replacement. The
    # wide desktop stroke retains useful native pixels, even on a narrow window.
    if not touch:
        assert preview.evaluate("canvas => canvas.width") > 320
        page.set_viewport_size({"width": 390, "height": 900})
        # The page places the composer for the narrow window in the rendering updates
        # after the resize. Until then the button stands where the wide window put
        # it, outside this one, and a key pressed there lets go of it
        # (panel/page-keys/controller.js).
        rendered(page)
    inspect = page.get_by_role("button", name="Inspect drawing, 1 stroke")
    if touch:
        inspect.tap()
    else:
        inspect.focus()
        page.keyboard.press("Enter")
    viewer = page.get_by_role("dialog", name="Image preview")
    image = viewer.locator("img.pswp__img")
    expect(image).to_be_visible()
    assert (
        image.evaluate("""image => {
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      canvas.getContext('2d').drawImage(image, 0, 0);
      return canvas.toDataURL();
    }""")
        == pixels["picture"]
    ), "inspection must show the frozen page and ink"
    if not touch:
        page.keyboard.press("z")
        expect(viewer.get_by_role("button", name="Fit image")).to_be_visible()
        page.keyboard.press("z")
        expect(viewer.get_by_role("button", name="Zoom to actual size")).to_be_visible()
    page.keyboard.press("Escape")
    expect(viewer).not_to_be_visible()
    expect(inspect).to_be_focused()
    expect(page.locator(".lf-fab-input")).to_have_js_property(
        "value", "A comment about this area"
    )
    assert preview.evaluate("canvas => canvas.toDataURL()") == pixels["picture"]


def test_drawing_preview_reads_shadow_content_and_scrolled_area(browser, serve):
    page = open_page(browser, serve(CONTEXT_PAGE))
    target = page.locator("#subject")
    target.evaluate("""el => {
      el.style.background = 'transparent';
      const root = el.attachShadow({mode: 'open'});
      root.innerHTML = '<div style="height:160px; overflow:auto">'
        + '<div style="height:160px;background:blue">Hidden above</div>'
        + '<div style="height:160px;background:rgb(239,82,76)">Visible detail</div></div>';
      root.firstChild.scrollTop = 160;
    }""")
    draw_over(page, target)
    preview = page.locator(".lf-composer-drawing canvas")
    expect(preview).to_have_attribute("data-lf-drawing-context", "ready")
    colors = preview.evaluate("""canvas => {
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let red = 0, blue = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] > 200 && pixels[i+1] < 120 && pixels[i+2] < 120) red++;
        if (pixels[i] < 20 && pixels[i+1] < 20 && pixels[i+2] > 200) blue++;
      }
      return {red, blue};
    }""")
    assert colors["red"] > 1000
    assert colors["blue"] == 0, (
        "the preview must preserve the content viewport's scroll"
    )


def test_drawing_preview_keeps_fixed_content_after_root_scroll(browser, serve):
    page = open_page(browser, serve(CONTEXT_PAGE))
    page.locator("#subject").evaluate("""el => {
      document.body.style.height = '2000px';
      Object.assign(el.style, {position:'fixed', left:'50px', top:'100px'});
      // An unrelated rendering island must never participate in this capture.
      const other = document.createElement('canvas');
      other.toDataURL = () => { throw new Error('unrelated canvas captured'); };
      document.body.append(other);
      window.scrollTo(0, 500);
    }""")
    target = page.locator("#subject")
    draw_over(page, target)
    preview = page.locator(".lf-composer-drawing canvas")
    expect(preview).to_have_attribute("data-lf-drawing-context", "ready")
    red = preview.evaluate("""canvas => {
      const pixels = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
      let red = 0;
      for (let i=0; i<pixels.length; i+=4)
        if(pixels[i]>200 && pixels[i+1]<120 && pixels[i+2]<120) red++;
      return red;
    }""")
    assert red > 1000, (
        "root scrolling must not move fixed page content out of its picture"
    )


def test_drawing_preview_failure_keeps_ink_and_reports_missing_context(browser, serve):
    page = open_page(browser, serve(CONTEXT_PAGE))
    page.route(
        "**/vendor/snapdom.esm.js",
        lambda route: route.fulfill(
            status=200,
            content_type="text/javascript",
            body="export function snapdom() { throw new Error('capture refused'); }",
        ),
    )
    draw_over(page, page.locator("#subject"))
    preview = page.locator(".lf-composer-drawing canvas")
    expect(preview).to_have_attribute("data-lf-drawing-context", "unavailable")
    expect(page.get_by_text("Page preview unavailable", exact=True)).to_be_visible()
    inspect = page.get_by_role(
        "button", name="Inspect drawing, 1 stroke; page preview unavailable"
    )
    expect(inspect).to_be_visible()
    tab_onto(inspect)
    preview_card = page.locator(".lf-preview")
    expect(preview_card).to_be_visible()
    expect(preview_card).to_contain_text("Inspect drawing")
    expect(preview_card).to_contain_text("Capture refused")
    assert "Page preview unavailable" not in preview_card.inner_text()
    inspect.click()
    viewer = page.get_by_role("dialog", name="Image preview")
    expect(viewer.locator("img.pswp__img")).to_be_visible()
    expect(viewer.locator(".lf-media-viewer-caption")).to_have_text(
        "Drawing only; page preview unavailable."
    )
    page.keyboard.press("Escape")
    expect(inspect).to_be_focused()
    assert preview.evaluate("""canvas => {
      const pixels = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
      return pixels.some((value,index) => index%4===3 && value>0);
    }"""), "a failed context capture must leave the user's drawing visible"


def test_closing_a_drawing_preview_retires_its_pending_encoding(browser, serve):
    """A late canvas encode cannot paint into a reopened viewer or revoke its URL."""
    page = open_page(browser, serve(CONTEXT_PAGE))
    draw_over(page, page.locator("#subject"))
    preview = page.locator(".lf-composer-drawing canvas")
    expect(preview).to_have_attribute("data-lf-drawing-context", "ready")
    rendered(page)
    preview.evaluate(
        """canvas => {
          const encode = canvas.toBlob.bind(canvas);
          canvas.toBlob = callback => {
            delete canvas.toBlob;
            encode(blob => { window.finishOldEncoding = () => callback(blob); });
          };
          const create = URL.createObjectURL;
          window.createdPreviewUrls = [];
          URL.createObjectURL = blob => {
            const url = create(blob);
            window.createdPreviewUrls.push(url);
            return url;
          };
          const revoke = URL.revokeObjectURL;
          window.revokedPreviewUrls = [];
          URL.revokeObjectURL = url => {
            window.revokedPreviewUrls.push(url);
            revoke(url);
          };
        }"""
    )
    inspect = page.get_by_role("button", name="Inspect drawing, 1 stroke")
    dialog = page.locator("#lf-media-viewer")
    viewer = page.get_by_role("dialog", name="Image preview")
    close = viewer.get_by_role("button", name="Close image preview")
    image = viewer.locator("img.pswp__img")
    preparations_settled = (
        "document.querySelector('script[data-lf-entry]')"
        ".lfRenderingState().preparationsSettled"
    )

    inspect.click()
    expect(viewer.get_by_text("Preparing image…")).to_be_visible()
    page.wait_for_function("Boolean(window.finishOldEncoding)")
    assert not page.evaluate(preparations_settled)
    close.click()
    expect(dialog.locator(".lf-media-viewer-stage > *")).to_have_count(0)
    expect(inspect).to_be_focused()
    assert page.evaluate(preparations_settled), (
        "the closed drawing still holds rendering"
    )

    inspect.click()
    expect(image).to_be_visible()
    previous_url = image.get_attribute("src")
    assert previous_url.startswith("blob:")
    # Reopen in the same turn as the close, before the closed opening has ended.
    page.locator("[data-lf-media-canvas]").evaluate(
        """trigger => window.lfUnwatched(() => {
          document.querySelector('#lf-media-viewer [aria-label="Close image preview"]')
            .click();
          trigger.click();
        })"""
    )
    expect(image).to_be_visible()
    current_url = image.get_attribute("src")
    assert current_url.startswith("blob:") and current_url != previous_url
    page.evaluate("window.finishOldEncoding()")
    rendered(page)
    expect(image).to_have_attribute("src", current_url)
    expect(close).to_be_focused()
    assert page.evaluate("window.createdPreviewUrls") == [previous_url, current_url]
    assert page.evaluate("window.revokedPreviewUrls") == [previous_url]
    assert image.evaluate("async image => (await fetch(image.src)).ok")
    page.keyboard.press("Escape")
    expect(viewer).to_be_hidden()
    expect(inspect).to_be_focused()
    assert page.evaluate("window.revokedPreviewUrls") == [previous_url, current_url]


def test_drawing_preview_crops_fixed_svg_after_root_scroll(browser, serve):
    page = open_page(browser, serve(CONTEXT_PAGE))
    page.locator("#subject").evaluate("""el => {
      document.body.style.height = '2000px';
      el.innerHTML = '<svg width="320" height="160" style="position:fixed;left:50px;top:100px">'
        + '<rect width="320" height="160" fill="rgb(239,82,76)" /></svg>';
      window.scrollTo(0, 500);
    }""")
    draw_over(page, page.locator("#subject svg"))
    preview = page.locator(".lf-composer-drawing canvas")
    expect(preview).to_have_attribute("data-lf-drawing-context", "ready")
    pixel = preview.evaluate(
        "canvas => [...canvas.getContext('2d').getImageData(0,0,1,1).data]"
    )
    assert all(
        abs(actual - expected) <= 1
        for actual, expected in zip(pixel, [239, 82, 76, 255], strict=True)
    ), "fixed SVG content must retain its viewport origin inside the crop"


def test_drawing_preview_captures_one_frame_after_its_renderer_arrives(browser, serve):
    """A transform during the renderer download moves the page and preview ink together."""
    page = open_page(browser, serve(CONTEXT_PAGE))
    held = []
    page.route("**/vendor/snapdom.esm.js", lambda route: held.append(route))
    target = page.locator("#subject")
    draw_over(page, target, points=((0.25, 0.375), (0.5, 0.5), (0.75, 0.625)))
    holding(page, held, 1, "the drawing context renderer")
    preview = page.locator(".lf-composer-drawing canvas")
    assert preview.evaluate("canvas => [canvas.width, canvas.height]") == [208, 88]
    pending_picture = preview.evaluate("canvas => canvas.toDataURL()")
    page.get_by_role("button", name="Inspect drawing, 1 stroke").click()
    viewer = page.get_by_role("dialog", name="Image preview")
    image = viewer.locator("img.pswp__img")
    expect(image).to_be_visible()
    expect(viewer.locator(".lf-media-viewer-caption")).to_have_text(
        "Drawing only; page preview was not ready when opened."
    )

    target.evaluate(
        "el => { el.style.transformOrigin = '0 0'; el.style.transform = 'scale(.5)'; }"
    )
    held[0].continue_()
    expect(preview).to_have_attribute("data-lf-drawing-context", "ready")
    assert preview.evaluate("canvas => [canvas.width, canvas.height]") == [128, 68], (
        "the crop and ink must both use the subject's frame at capture"
    )
    red = preview.evaluate("""canvas => {
      const pixels = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
      let red = 0;
      for (let i=0; i<pixels.length; i+=4)
        if(pixels[i]>200 && pixels[i+1]<120 && pixels[i+2]<120) red++;
      return red;
    }""")
    assert red > 8000, "the transformed page must still fill the contextual crop"
    assert (
        image.evaluate("""image => {
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      canvas.getContext('2d').drawImage(image, 0, 0);
      return canvas.toDataURL();
    }""")
        == pending_picture
    ), "late page capture must not replace an open inspection"
    page.keyboard.press("Escape")
    page.get_by_role("button", name="Inspect drawing, 1 stroke").click()
    expect(viewer.locator(".lf-media-viewer-caption")).to_be_hidden()
    expect(image).to_be_visible()
    assert image.evaluate("image => [image.naturalWidth, image.naturalHeight]") == [
        128,
        68,
    ]


@pytest.mark.parametrize("backing", ["solid", "translucent", "gradient", "svg"])
def test_drawing_preview_preserves_the_painted_area(browser, serve, backing):
    page = open_page(browser, serve(CONTEXT_PAGE))
    target = page.locator("#subject")
    target.evaluate(
        """(el, backing) => {
      if (backing === 'solid') {
        el.style.background = 'transparent'; el.style.color = 'white';
        el.parentElement.style.background = 'rgb(20,40,60)';
      } else if (backing === 'translucent') {
        el.style.background = 'rgba(255,0,0,.5)';
        el.parentElement.style.background = 'white';
      } else if (backing === 'gradient') {
        el.style.background = 'transparent';
        el.parentElement.style.background = 'linear-gradient(to right, red, blue)';
      } else {
        el.innerHTML = '<svg id="painted-svg" width="320" height="160">'
          + '<rect width="320" height="160" fill="rgb(239,82,76)" /></svg>';
      }
    }""",
        backing,
    )
    if backing == "svg":
        target = page.locator("#painted-svg")
    draw_over(page, target)
    preview = page.locator(".lf-composer-drawing canvas")
    expect(preview).to_have_attribute("data-lf-drawing-context", "ready")
    # The lower context band is blank page paint. Keep clear of platform-dependent
    # glyph placement at the top and raster antialiasing at the crop boundary.
    pixels = preview.evaluate(
        "canvas => [...canvas.getContext('2d').getImageData(2,canvas.height-3,1,3).data]"
    )
    pixel = pixels[:4]
    if backing == "solid":
        assert pixel == [20, 40, 60, 255]
    elif backing == "translucent":
        assert pixel[0] == 255 and pixel[3] == 255
        assert abs(pixel[1] - 127) <= 1 and abs(pixel[2] - 127) <= 1
        assert pixels[-3] < 240 and pixels[-2] < 240, (
            "the antialiased edge must contain page paint, without a bare white fringe"
        )
    elif backing == "gradient":
        assert pixel[0] > 20 and pixel[2] > 20 and pixel[3] == 255
    else:
        assert all(
            abs(actual - expected) <= 1
            for actual, expected in zip(pixel, [239, 82, 76, 255], strict=True)
        )


@pytest.mark.parametrize("scheme", ["light", "dark"])
def test_drawing_preview_contains_theme_colored_svg_strokes_inside_a_sample(
    browser, serve, scheme
):
    source = leaf_page(
        "sample drawing context",
        '<h1 id="title">Practice</h1><lf-sample id="practice" window>'
        '<template id="practice-page" data-sample><h1>Field report</h1>'
        '<figure id="routes"><svg class="lf-drawing" viewBox="0 0 600 170">'
        '<path d="M30 80 Q150 0 285 80 T570 80" fill="none" '
        'stroke="var(--lf-accent)" stroke-width="8" />'
        '<path d="M30 140 L280 140 L570 80" fill="none" '
        'stroke="var(--lf-muted)" stroke-width="4" />'
        '<text x="320" y="155">Meadow route</text></svg>'
        "<figcaption>Two routes</figcaption></figure></template></lf-sample>",
    )
    page = open_page(browser, serve(source), color_scheme=scheme)
    sample = page.frame_locator("#practice iframe")
    svg = sample.locator("#routes svg")
    svg.scroll_into_view_if_needed()
    box = svg.bounding_box()
    points = [
        (box["x"] + box["width"] * x / 600, box["y"] + box["height"] * y / 170)
        for x, y in (
            (357, 90),
            (376, 82),
            (399, 83),
            (418, 98),
            (421, 119),
            (402, 132),
            (379, 130),
            (361, 116),
            (357, 90),
        )
    ]
    page.mouse.click(*points[0])
    page.keyboard.press("w")
    expect(sample.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    trace(page, points)
    preview = sample.locator(".lf-composer-drawing canvas")
    expect(preview).to_have_attribute("data-lf-drawing-context", "ready")
    # The colour as the browser paints it: a stepped token computes to `oklab()`, whose
    # numbers are no channels.
    color = (
        svg.locator("path")
        .nth(1)
        .evaluate(
            """el => {
              const context = document.createElement('canvas').getContext('2d');
              context.fillStyle = getComputedStyle(el).stroke;
              context.fillRect(0, 0, 1, 1);
              return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
            }"""
        )
    )
    matching = preview.evaluate(
        """(canvas, color) => {
          const pixels = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
          let matching = 0;
          for (let at=0; at<pixels.length; at+=4)
            if (color.every((channel,index) => Math.abs(channel-pixels[at+index])<=2)) matching++;
          return matching;
        }""",
        color,
    )
    assert matching > 40, (
        "the sample preview must contain the muted route beneath the accent-colored ink"
    )
