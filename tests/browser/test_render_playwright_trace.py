"""An external Playwright journey becomes commentable evidence in Leaf."""

import json
import re
from pathlib import Path

import pytest
from in_page import landing, render_playwright_trace
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_navigation import source_revision
from render_harness import (
    holding,
    leaf_page,
    open_page,
    preview_text,
    resized,
    tab_onto,
    told,
)

from leaf.pages import exporting as exporting_model
from leaf.records import page_data as page_data_model
from leaf.source.render_probes import evaluate_probe, rendered, wait_until_ready
from leaf_dev.example_data import named_source
from leaf_dev.page_fixtures import example_media
from leaf_dev.rings import current_location_ring, ring_faults, rings_drawn

ROOT = Path(__file__).resolve().parents[2]


def trace_id(archive: str, kind: str, value: str) -> str:
    prefix = f"trace-{archive}-"
    return f"{prefix}{kind}-{value.removeprefix(prefix)}"


def test_trace_bookmarks_leave_the_image_allocation(browser, serve):
    """On a wide page saved moments follow the evidence; their number never consumes its
    viewport."""
    source = ROOT / "examples/developer/playwright-trace-gallery.data.json"
    record = json.loads(source.read_text())["release-journey"]
    action = next(action for action in record["actions"] if "after" in action["phases"])
    target = trace_id(record["archive"]["sha256"], "phase", f"{action['id']}-after")
    media = {
        image["url"]: (example_media() / Path(image["url"]).name).read_bytes()
        for image in record["images"]
    }
    viewers = "".join(
        f'<lf-trace id="{name}" label="{name.title()}" source="trace">'
        + "".join(
            f'<lf-trace-bookmark label="Result {index}" target="{target}"></lf-trace-bookmark>'
            for index in range(5)
        )
        + "</lf-trace>"
        for name in ("before", "after")
    )
    url = serve(
        leaf_page(
            "Review recorded evidence",
            "<h1>Compare the same journey</h1>"
            f'<lf-trace-compare id="comparison">{viewers}</lf-trace-compare>'
            "<p>End of the comparison.</p>",
        ),
        packages=("playwright",),
        media=media,
    )
    page_data_model.cmd_data_set(serve.page_dir, "trace", record)
    context = browser.new_context(viewport={"width": 1280, "height": 900})
    user = open_page(browser, url, context=context)
    widget = user.locator("#before")
    image = widget.locator(".lf-trace-image-viewport").bounding_box()
    controls = widget.locator(".lf-trace-controls").bounding_box()
    stage = widget.locator(".lf-trace-stage").bounding_box()
    assert controls["y"] >= stage["y"] + stage["height"], (controls, stage)
    assert image["height"] > user.viewport_size["height"] / 2, image

    # Ordinary scrolling puts the source chooser in its sticky position. Toggling
    # must preserve both the reader's page position and the evidence rectangle.
    widget.locator(".lf-trace-heading").hover()
    user.mouse.wheel(0, 250)
    user.wait_for_function("scrollY >= 200")
    rendered(user)

    def geometry():
        return user.evaluate("""() => {
          const trace = document.querySelector('lf-trace:not([hidden])');
          const box = trace.querySelector('.lf-trace-image-viewport').getBoundingClientRect();
          return {scroll: scrollY, x: box.x, y: box.y, width: box.width, height: box.height};
        }""")

    before = geometry()
    for label in ("After", "Before", "After"):
        radio = user.get_by_role("radio", name=label, exact=True)
        box = radio.bounding_box()
        # Click where the user sees the sticky chooser; locator.click first asks
        # Chromium to scroll its target into the scroll-padding region.
        user.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        expect(user.locator(f"#{label.lower()}")).to_be_visible()
        rendered(user)
        assert geometry() == pytest.approx(before, abs=1)
    user.get_by_role("radio", name="After", exact=True).press("ArrowLeft")
    expect(user.locator("#before")).to_be_visible()
    rendered(user)
    assert geometry() == pytest.approx(before, abs=1)


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_trace_moments_change_the_picture_above_them_on_a_phone(engine, request, serve):
    """A tap on a moment changes the picture over the list and moves nothing, however
    many moments there are and however tall the recording is."""
    source = ROOT / "examples/developer/playwright-trace-gallery.data.json"
    record = json.loads(source.read_text())["release-journey"]
    tall = json.loads(source.read_text())["release-journey"]
    for image in tall["images"]:
        image["width"], image["height"] = 390, 844
    # A second page with no image, moment or call: everything the scope changes shrinks.
    first = record["pages"][0]
    record["pages"].append(
        first | {"id": first["id"] + "-second", "pageId": "page@second"}
    )
    images = sorted(record["images"], key=lambda image: image["timestamp"])
    moments = "".join(
        f'<lf-trace-bookmark label="Result {index}" target="'
        f"{trace_id(record['archive']['sha256'], 'image', image['id'])}"
        '"></lf-trace-bookmark>'
        for index, image in enumerate((images * 2)[:20])
    )
    url = serve(
        leaf_page(
            "Review recorded evidence",
            "<h1>Compare the moments</h1>"
            f'<lf-trace id="wide" source="wide">{moments}</lf-trace>'
            f'<lf-trace id="tall" source="tall">{moments}</lf-trace>',
        ),
        packages=("playwright",),
        media={
            image["url"]: (example_media() / Path(image["url"]).name).read_bytes()
            for image in record["images"]
        },
    )
    page_data_model.cmd_data_set(serve.page_dir, "wide", record)
    page_data_model.cmd_data_set(serve.page_dir, "tall", tall)
    context = request.getfixturevalue(engine).new_context(
        viewport={"width": 390, "height": 844}, has_touch=True
    )
    page = open_page(context.browser, url, context=context)
    for name in ("wide", "tall"):
        widget = page.locator(f"#{name}")
        picture = widget.locator(".lf-trace-picture")
        listed = widget.locator(".lf-trace-bookmark-list")
        rows = widget.locator(".lf-trace-bookmark")
        widget.locator(".lf-trace-images").evaluate(
            "node => node.scrollIntoView({block: 'start', behavior: 'instant'})"
        )
        rendered(page)
        expect(widget.locator(".lf-trace-canvas")).to_be_in_viewport(ratio=0.99)
        expect(listed).to_be_in_viewport(ratio=0.99)
        canvas = widget.locator(".lf-trace-canvas").bounding_box()
        assert picture.bounding_box()["height"] == pytest.approx(
            canvas["height"], abs=3
        )
        place = [canvas, listed.bounding_box()]
        shown = picture.get_attribute("data-lf-datum")
        # The rows stand in time order, two to a capture, so every other one changes it.
        for row in (2, 4, 0, 2):
            box = rows.nth(row).bounding_box()
            page.touchscreen.tap(
                box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
            )
            expect(rows.nth(row)).to_have_attribute("aria-current", "true")
            expect(picture).not_to_have_attribute("data-lf-datum", shown)
            rendered(page)
            shown = picture.get_attribute("data-lf-datum")
            assert [
                widget.locator(".lf-trace-canvas").bounding_box(),
                listed.bounding_box(),
            ] == place

    chooser = page.locator("#wide").get_by_role("radiogroup", name="Recording scope")
    chooser.evaluate("node => scrollBy(0, node.getBoundingClientRect().top - 400)")
    rendered(page)
    stands = chooser.bounding_box()
    for name in ("Page 2", "All pages"):
        option = chooser.get_by_role("radio", name=name, exact=True)
        box = option.bounding_box()
        page.touchscreen.tap(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        expect(option).to_have_attribute("aria-checked", "true")
        rendered(page)
        assert chooser.bounding_box() == pytest.approx(stands, abs=1)


def test_trace_parts_carry_the_recording_and_place_they_were_drawn_from(browser, serve):
    """Each drawn part is a datum of the recording that supplied it, at its place in the
    archive, and a replacement recording restamps the same parts."""
    source = ROOT / "examples/developer/playwright-trace-gallery.data.json"
    record = json.loads(source.read_text())["release-journey"]
    media = {
        image["url"]: (example_media() / Path(image["url"]).name).read_bytes()
        for image in record["images"]
    }
    url = serve(
        leaf_page(
            "Recorded evidence",
            '<h1 id="title">The journey</h1>'
            '<lf-trace id="journey" label="Journey" source="trace"></lf-trace>',
        ),
        packages=("playwright",),
        media=media,
    )
    page_data_model.cmd_data_set(serve.page_dir, "trace", record)
    page = open_page(browser, url)
    parts = page.locator("#journey [data-lf-projection]")

    def stamps():
        return parts.evaluate_all("""nodes => nodes.map(node => ({
          key: node.dataset.lfDatum, identity: node.dataset.lfIdentity,
          revision: node.dataset.lfSourceRevision,
        }))""")

    first = stamps()
    assert first, "the recording drew no datum"
    revision = source_revision(serve.page_dir, "trace")
    assert all(
        part["identity"] == part["key"] and part["revision"] == revision
        for part in first
    ), first

    record["actions"][0]["title"] += " (rerun)"
    page_data_model.cmd_data_set(serve.page_dir, "trace", record)
    told(page)
    rerun = source_revision(serve.page_dir, "trace")
    assert rerun != revision
    page.wait_for_function(
        "revision => [...document.querySelectorAll('#journey [data-lf-projection]')]"
        ".every(node => node.dataset.lfSourceRevision === revision)",
        arg=rerun,
    )
    assert [{**part, "revision": rerun} for part in first] == stamps()


def stop_time(record, checkpoint):
    """A checkpoint's stop: its image's capture time, or else its DOM snapshot's."""
    if checkpoint.get("imageId"):
        return next(
            image["timestamp"]
            for image in record["images"]
            if image["id"] == checkpoint["imageId"]
        )
    return checkpoint["timestamp"]


def navigate_at(timeline, index):
    """Walk real keyboard routes to the ordered native checkpoint or frame."""
    timeline.focus()
    timeline.press("Home")
    for _ in range(index):
        timeline.press("ArrowRight")
    rendered(timeline.page)


def navigate_to_phase(timeline, identity):
    """Visit an exact native phase in the full image and checkpoint chronology."""
    timeline.focus()
    timeline.press("Home")
    widget = timeline.locator("xpath=ancestor::lf-trace")
    for _ in range(1000):
        if widget.locator(".lf-trace-phase").get_attribute("data-lf-datum") == identity:
            rendered(timeline.page)
            return
        expect(
            widget.get_by_role("button", name="Next capture", exact=True)
        ).to_be_enabled()
        timeline.press("ArrowRight")
    raise AssertionError(f"Native phase not reached: {identity}")


def press_scale(widget, name):
    """Press the choice `name` in `widget`'s open Image scale menu, where it stands.

    The menu hangs from its trigger by CSS anchor positioning, which Chromium moves for
    a scroll only at the page's next rendering update. Below image tools near the
    window's foot, the menu reaches into the root's foot padding (tokens.css,
    `--lf-foot-room`), so Playwright's click scrolls the choice into view and then
    presses where the menu stood before that update. On a slower runner the update comes
    first, the press lands on the page, and the menu closes, as any press outside it
    does. So the choice comes into view, and the page renders the menu there, before the
    press."""
    choice = widget.get_by_role("button", name=name, exact=True)
    choice.scroll_into_view_if_needed()
    rendered(widget.page)
    choice.click()


def test_trace_arrows_step_the_way_the_time_scale_runs_in_right_to_left_text(
    browser, serve
):
    """The time scale runs left to right in any text direction, and so do its arrows."""
    source = ROOT / "examples/developer/playwright-trace-gallery.data.json"
    record = json.loads(source.read_text())["release-journey"]
    setup = next(action for action in record["actions"] if not action["input"])
    setup["title"] = f"Setup.phase · {setup['title']}"
    media = {
        image["url"]: (example_media() / Path(image["url"]).name).read_bytes()
        for image in record["images"]
    }
    url = serve(
        leaf_page(
            "Right-to-left recording",
            '<h1>Recording</h1><div dir="rtl">'
            '<lf-trace id="journey" source="rtl-trace"><lf-trace-bookmark label="Reviewed" '
            'group="review-docs"></lf-trace-bookmark></lf-trace></div>',
        ),
        packages=("playwright",),
        media=media,
    )
    page_data_model.cmd_data_set(serve.page_dir, "rtl-trace", record)
    user = open_page(browser, url)
    widget = user.locator("#journey")
    call = widget.locator(f'.lf-trace-call-bar[data-lf-id="{setup["id"]}"]')
    expect(call.locator(".lf-trace-call-name")).to_have_text(setup["method"])
    assert setup["title"] in preview_text(call).replace("\u00a0", " ")
    timeline = widget.get_by_role("group", name="Recording timeline", exact=True)
    position = widget.locator(".lf-trace-position")
    playhead = widget.locator(".lf-trace-playhead")
    scroller = widget.locator(".lf-trace-scroller").bounding_box()
    timeline.focus()
    timeline.press("End")
    expect(position).not_to_have_text("No recorded points")
    last = position.text_content()
    timeline.press("Home")
    expect(position).not_to_have_text(last)
    first = position.text_content()
    # Recording zero stands at the scale's left edge, as in left-to-right text.
    start = playhead.bounding_box()["x"]
    assert start - scroller["x"] < scroller["width"] / 4
    timeline.press("ArrowRight")
    expect(position).not_to_have_text(first)
    # The step went the way its arrow points along the scale.
    assert playhead.bounding_box()["x"] > start
    timeline.press("ArrowLeft")
    expect(position).to_have_text(first)
    back = widget.locator(".lf-trace-previous").bounding_box()
    onward = widget.locator(".lf-trace-next").bounding_box()
    assert back["x"] < onward["x"], (back, onward)
    number, unit = widget.locator(".lf-trace-moment-time").evaluate(
        """time => {
          const words = document.createTreeWalker(time, NodeFilter.SHOW_TEXT).nextNode();
          return [0, words.length - 1].map((offset) => {
            const range = document.createRange();
            range.setStart(words, offset);
            range.setEnd(words, offset + 1);
            return range.getBoundingClientRect().left;
          });
        }"""
    )
    assert number < unit


STILL = """
  const tree = document.querySelector('#journey .lf-trace-tree');
  // Every scroller stands still for a while, so a late restore has had its turn.
  const where = () => [scrollY, tree.scrollTop].join();
  for (let still = 0, last = where(); still < 30; ) {
    await new Promise(requestAnimationFrame);
    const now = where();
    still = now === last ? still + 1 : 0;
    last = now;
  }
"""
STILL_TREE = f"async () => {{ {STILL} return tree.scrollTop; }}"
_LANDED_ROW = (
    "async () => {"
    + STILL
    + """
  const rows = tree.querySelectorAll('.lf-trace-node');
  const row = rows[rows.length - 1].getBoundingClientRect();
  const box = tree.getBoundingClientRect();
  return {open: tree.open, row: [row.top, row.bottom],
          inner: [box.top + tree.querySelector('summary').offsetHeight,
                  box.top + tree.clientTop + tree.clientHeight]};
}"""
)


def landed_row(page):
    """Where the trace tree's last row stands once every scroller has stood still, and
    the part of the tree the reader sees then: below its summary and inside the band the
    page lands targets in (`landing.band`), read after the stillness too."""
    tree = page.evaluate(_LANDED_ROW)
    band = landing.band(page)
    top, bottom = tree.pop("inner")
    return {
        **tree,
        "shown": [max(band["top"], top), min(band["bottom"], bottom)],
    }


def scrolled_closed_tree(browser, serve, motion):
    """A trace whose checkpoint's tree the reader scrolled, then closed.

    Opening the tree hands its reading region from the point inspector to the tree's
    own scroller, so the opening is a shift with a reading of the tree to restore.
    Returns the reader's page, the trace widget, and where the reader left the tree.
    """
    source = ROOT / "examples/developer/playwright-trace-gallery.data.json"
    record = json.loads(source.read_text())["release-journey"]
    archive = record["archive"]["sha256"]
    action = next(
        action
        for action in reversed(record["actions"])
        if len(action["phases"].get("after", {}).get("tree", {}).get("nodes", ())) > 5
    )
    node = action["phases"]["after"]["tree"]["nodes"][-1]
    phase = trace_id(archive, "phase", f"{action['id']}-after")
    members = (
        f'<lf-trace-bookmark label="Checkpoint" target="{phase}"></lf-trace-bookmark>'
        f'<lf-trace-bookmark label="Saved element" '
        f'target="{phase}-node-{node["path"].encode().hex()}"></lf-trace-bookmark>'
    )
    media = {
        image["url"]: (example_media() / Path(image["url"]).name).read_bytes()
        for image in record["images"]
    }
    after = "".join(
        f"<p>Review note {n} on the recording above.</p>" for n in range(40)
    )
    url = serve(
        leaf_page(
            "Saved element",
            "<h1>Saved element</h1>"
            f'<lf-trace id="journey" source="review-trace">{members}</lf-trace>{after}',
        ),
        packages=("playwright",),
        media=media,
    )
    page_data_model.cmd_data_set(serve.page_dir, "review-trace", record)
    context = browser.new_context(
        viewport={"width": 1280, "height": 500}, reduced_motion=motion
    )
    user = open_page(browser, url, context=context)
    widget = user.locator("#journey")
    moments = widget.locator(".lf-trace-bookmarks")
    moments.get_by_role("button", name=re.compile("Checkpoint")).click()
    expect(widget.locator(".lf-trace-phase")).to_contain_text("After checkpoint")
    tree = widget.locator(".lf-trace-tree")
    summary = tree.locator("summary")
    summary.click()
    expect(tree).to_have_attribute("open", "")
    tree.hover()
    user.mouse.wheel(0, 40)
    user.wait_for_function("document.querySelector('#journey details').scrollTop > 0")
    rendered(user)
    place = user.evaluate(STILL_TREE)
    summary.click()
    expect(tree).not_to_have_attribute("open", "")
    rendered(user)
    return user, widget, place


def assert_row_shown(landed):
    (top, bottom), (shown_top, shown_bottom) = landed["row"], landed["shown"]
    assert shown_top - 1 <= top and bottom <= shown_bottom + 1, landed


def test_trace_tree_opened_by_the_browser_keeps_its_match(browser, serve):
    """The browser's own opening of a closed tree onto a row keeps that row shown.

    Find-in-page opens a closed disclosure onto its match and scrolls the match into
    view itself, in one task and through no landing of Leaf's. That scroll is the
    reader's, and the shift the opening announces a frame later must not return the
    tree to where the reader left it. Headless Chrome has no find bar, and Leaf
    intercepts a fragment navigation to travel there itself, so the page makes the
    find's two moves: it opens the tree and scrolls the row into view natively. The
    browser's reveal stops at the window's foot rather than above the floating panel,
    as Leaf's landings do, so the row is shown where the browser put it.

    Those two moves are no input of the reader's, so the shift watch judges what they
    move as moving by itself, once the reader's last input has finished rendering. The
    closed tree stands below the window, as a find's match often does, so the opening
    moves nothing the reader sees and the find scrolls the page to the match.
    """
    user, widget, _ = scrolled_closed_tree(browser, serve, "reduce")
    # The reader goes back to the top of the page, which takes focus off the summary.
    user.get_by_role("heading", name="Saved element", level=1).click()
    rendered(user)
    assert widget.locator(".lf-trace-tree").evaluate(
        "tree => tree.getBoundingClientRect().top >= innerHeight"
    )
    revealed = widget.locator(".lf-trace-node").last.evaluate(
        "row => { row.closest('details').open = true;"
        " row.scrollIntoView({block: 'nearest'});"
        " const {top, bottom} = row.getBoundingClientRect(); return [top, bottom]; }"
    )
    landed = landed_row(user)
    user.context.close()
    assert landed["open"]
    assert landed["row"] == pytest.approx(revealed, abs=1), (landed, revealed)


def test_saved_elements_open_again_for_the_tab_and_mark_their_rows(browser, serve):
    """The saved elements the reader opened open again after a reload, and their rows
    are data once they show."""
    user = browser.new_context().new_page()
    user.goto(serve(named_source("playwright-trace-gallery")))
    wait_until_ready(user)
    widget = user.locator("lf-trace")
    tree = widget.locator(".lf-trace-tree")
    rows = widget.locator(".lf-trace-node[data-lf-datum]")
    expect(rows).to_have_count(0)
    tree.locator("summary").click()
    expect(tree).to_have_attribute("open", "")
    expect(rows.first).to_be_visible()
    user.reload()
    wait_until_ready(user)
    expect(tree).to_have_attribute("open", "")
    expect(rows.first).to_be_visible()
    user.context.close()


def test_trace_tree_opens_at_each_checkpoints_reading(browser, serve):
    """Opening the tree returns the reader to where they left this checkpoint's tree.

    One scroll box shows every checkpoint's tree, and keeps the offset of whichever it
    showed last; the reader's place is each checkpoint's own. Here they leave the After
    tree scrolled and the Action tree at its end, the tree closed between, and open it
    again on the After checkpoint.
    """
    user, widget, place = scrolled_closed_tree(browser, serve, "reduce")
    tree = widget.locator(".lf-trace-tree")
    summary = tree.locator("summary")
    phase = widget.locator(".lf-trace-phase")
    timeline = widget.get_by_role("group", name="Recording timeline", exact=True)
    timeline.focus()
    timeline.press("ArrowLeft")
    expect(widget.locator(".lf-trace-tree-clock")).to_contain_text("Action checkpoint")
    summary.click()
    expect(tree).to_have_attribute("open", "")
    tree.hover()
    user.mouse.wheel(0, 2000)
    user.wait_for_function(
        "(place) => document.querySelector('#journey details').scrollTop > place",
        arg=place,
    )
    rendered(user)
    summary.click()
    expect(tree).not_to_have_attribute("open", "")
    timeline.focus()
    timeline.press("ArrowRight")
    expect(phase).to_contain_text("After checkpoint")
    summary.click()
    expect(tree).to_have_attribute("open", "")
    opened = user.evaluate(STILL_TREE)
    user.context.close()
    assert opened == pytest.approx(place, abs=1)


def test_trace_comparison_pairs_authored_results_across_delayed_sources(browser, serve):
    """A late recording resolves its paired result before applying image inspection."""
    source = named_source("playwright-trace-gallery")
    record = json.loads(source.with_suffix(".data.json").read_text())["release-journey"]
    actions = [action for action in record["actions"] if "click" in action["title"]]
    targets = [
        trace_id(record["archive"]["sha256"], "phase", f"{action['id']}-after")
        for action in actions[:2]
    ]
    # The delayed recording would open on an earlier, unpaired bookmark. Its
    # paired result lives in another stream with an independent inspection view.
    stream = record["streams"][0] | {"id": "paired-stream"}
    page = record["pages"][0] | {"id": "paired-page", "stream": stream["id"]}
    paired = actions[1] | {
        "stream": stream["id"],
        "pageId": page["id"],
        "phases": {
            name: phase | {"pageId": page["id"]}
            for name, phase in actions[1]["phases"].items()
        },
    }
    paired_images = {phase["imageId"] for phase in paired["phases"].values()}
    delayed = record | {
        "streams": [*record["streams"], stream],
        "pages": [*record["pages"], page],
        "actions": [
            paired if action == actions[1] else action for action in record["actions"]
        ],
        "images": [
            image | {"stream": stream["id"], "pageId": page["id"]}
            if image["id"] in paired_images
            else image
            for image in record["images"]
        ],
    }
    opening = f'<lf-trace-bookmark label="Opening result" target="{targets[0]}"></lf-trace-bookmark>'
    media = {
        image["url"]: (example_media() / Path(image["url"]).name).read_bytes()
        for image in record["images"]
    }
    viewers = "".join(
        f'<lf-trace id="{name}" label="{name.title()}" source="{name}-trace">'
        + (opening if name == "after" else "")
        + f'<lf-trace-bookmark key="settled" label="{name.title()} result" target="{target}"></lf-trace-bookmark>'
        "</lf-trace>"
        for name, target in zip(("before", "after"), targets, strict=True)
    )
    url = serve(
        leaf_page(
            "Matched results",
            f'<h1>Matched results</h1><lf-trace-compare id="feeds">{viewers}</lf-trace-compare>',
        ),
        packages=("playwright",),
        media=media,
    )
    page_data_model.cmd_data_set(serve.page_dir, "before-trace", record)
    user = open_page(browser, url)
    before = user.locator("#before")
    before.locator(".lf-trace-bookmark").click()
    expect(before.locator(".lf-trace-phase")).to_have_attribute(
        "data-lf-datum", targets[0]
    )
    before.get_by_role("button", name=re.compile(r"^Image scale, ")).click()
    press_scale(before, "Actual size")
    viewport = before.locator(".lf-trace-image-viewport")
    viewport.focus()
    viewport.press("ArrowLeft")

    def image_view(widget):
        return widget.locator(".lf-trace-picture").evaluate("""image => {
          const r = image.getBoundingClientRect();
          const c = image.closest('.lf-trace-canvas').getBoundingClientRect();
          return {x: r.x - c.x, y: r.y - c.y, width: r.width};
        }""")

    inspected = image_view(before)
    # Both the semantic result and image inspection reach a peer selected before
    # it has any data or an archive-specific scope in which to save that view.
    user.get_by_role("radio", name="After", exact=True).click()
    after = user.locator("#after")
    page_data_model.cmd_data_set(serve.page_dir, "after-trace", delayed)
    expect(after.locator(".lf-trace-phase")).to_have_attribute(
        "data-lf-datum", targets[1]
    )
    expect(
        after.locator(".lf-trace-bookmark").filter(has_text="After result")
    ).to_have_attribute("aria-current", "true")
    wait_until_ready(user)
    assert image_view(after) == pytest.approx(inspected, abs=1)
    expect(after.locator(".lf-trace-position")).to_be_visible()
    origin = record["streams"][0]["monotonicTime"]
    expected_positions = [
        f"{(stop_time(record, action['phases']['after']) - origin) / 1000:.3f} s"
        for action in actions[:2]
    ]
    assert expected_positions[0] != expected_positions[1]
    # The inactive recording keeps its semantic point while its stage is hidden.
    assert [
        before.locator(".lf-trace-position").text_content(),
        after.locator(".lf-trace-position").inner_text(),
    ] == expected_positions
    after.get_by_role("button", name="First capture", exact=True).click()
    user.get_by_role("radio", name="Before", exact=True).click()
    wait_until_ready(user)
    expect(before.locator(".lf-trace-phase")).to_be_visible()
    expect(before.locator(".lf-trace-phase")).to_have_attribute(
        "data-lf-datum", targets[0]
    )


def test_trace_initial_moment_uses_capture_order_and_skips_unavailable_targets(
    browser, serve
):
    """Review opens the first stream with a resolvable Moment, at its earliest one."""
    source = ROOT / "examples/developer/playwright-trace-gallery.data.json"
    record = json.loads(source.read_text())["release-journey"]
    # An earlier recording stream has no authored Moments or saved captures.
    record["streams"].insert(0, record["streams"][0] | {"id": "empty-stream"})
    # Native archives can contain images and actions without any saved ARIA tree.
    for action in record["actions"]:
        for phase in action["phases"].values():
            phase["tree"] = None
    archive = record["archive"]["sha256"]
    # A captured checkpoint image whose phase no longer names it has no exact stop.
    orphan = next(image for image in record["images"] if image["kind"] == "checkpoint")
    orphan_action = next(
        action for action in record["actions"] if action["callId"] == orphan["callId"]
    )
    orphan_action["phases"][orphan["phase"]]["imageId"] = None
    frames = sorted(
        (image for image in record["images"] if image["kind"] == "frame"),
        key=lambda image: image["timestamp"],
    )
    earlier, later = frames[-2:]
    assert earlier["timestamp"] < later["timestamp"]
    earlier_target = trace_id(archive, "image", earlier["id"])
    members = (
        f'<lf-trace-bookmark label="Missing capture" target="trace-{archive}-image-absent"></lf-trace-bookmark>'
        f'<lf-trace-bookmark label="Orphaned checkpoint" target="{trace_id(archive, "image", orphan["id"])}"></lf-trace-bookmark>'
        f'<lf-trace-bookmark label="Later" target="{trace_id(archive, "image", later["id"])}"></lf-trace-bookmark>'
        f'<lf-trace-bookmark label="Review begins" target="{earlier_target}"></lf-trace-bookmark>'
    )
    media = {
        image["url"]: (example_media() / Path(image["url"]).name).read_bytes()
        for image in record["images"]
    }
    url = serve(
        leaf_page(
            "Review entry",
            f'<h1>Review entry</h1><lf-trace id="journey" source="review-trace">{members}</lf-trace>',
        ),
        packages=("playwright",),
        media=media,
    )
    page_data_model.cmd_data_set(serve.page_dir, "review-trace", record)
    user = open_page(browser, url)
    widget = user.locator("#journey")
    expect(widget.get_by_role("radio", name="Stream 2", exact=True)).to_have_attribute(
        "aria-checked", "true"
    )
    expect(widget.locator(".lf-trace-picture")).to_have_attribute(
        "data-lf-datum", earlier_target
    )
    moments = widget.locator(".lf-trace-bookmarks")
    expect(
        moments.get_by_role("button", name=re.compile("Missing capture"))
    ).to_be_disabled()
    expect(
        moments.get_by_role("button", name=re.compile("Review begins"))
    ).to_have_attribute("aria-current", "true")
    expect(
        moments.get_by_role("button", name=re.compile("Orphaned checkpoint"))
    ).to_be_disabled()
    expect(widget.locator(".lf-trace-tree-clock")).to_have_text(
        "No accessibility tree was saved at this point."
    )
    # A manual scope choice is retained instead of reopening the authored Moment.
    widget.get_by_role("radio", name="Stream 1", exact=True).click()
    expect(widget.get_by_role("radio", name="Stream 1", exact=True)).to_have_attribute(
        "aria-checked", "true"
    )
    expect(widget.locator(".lf-trace-position")).to_have_text("No recorded points")
    widget.get_by_role("radio", name="Stream 2", exact=True).click()
    expect(
        moments.get_by_role("button", name=re.compile("Review begins"))
    ).to_have_attribute("aria-current", "true")
    timeline = widget.get_by_role("group", name="Recording timeline", exact=True)
    timeline.focus()
    timeline.press("Home")
    first_call = min(record["actions"], key=lambda action: action["startTime"])
    expect(widget.locator(".lf-trace-action")).to_have_text(first_call["title"])
    expect(widget.locator(".lf-trace-phase")).to_contain_text("Start")


def test_a_page_without_images_leaves_no_capture_to_comment_on(browser, serve):
    """Choosing a page whose calls saved no image clears the image shown before, so no
    comment can land on another page's capture."""
    source = ROOT / "examples/developer/playwright-trace-gallery.data.json"
    record = json.loads(source.read_text())["release-journey"]
    stream = record["streams"][0]["id"]
    blank = f"{stream}-page-blank"
    record["pages"].append({"id": blank, "stream": stream, "pageId": "page@blank"})
    last = record["actions"][-1]
    record["actions"].append(
        last
        | {
            "id": f"{stream}-call-blank",
            "callId": "call@99",
            "pageId": blank,
            "title": "Frame.fill",
            "method": "fill",
            "startTime": 5800.0,
            "endTime": 5900.0,
            "phases": {
                phase: {"pageId": blank, "timestamp": at, "imageId": None, "tree": None}
                for phase, at in (("before", 5800.0), ("after", 5900.0))
            },
        }
    )
    media = {
        image["url"]: (example_media() / Path(image["url"]).name).read_bytes()
        for image in record["images"]
    }
    url = serve(
        leaf_page(
            "Two pages",
            '<h1>Two pages</h1><lf-trace id="journey" source="two-pages"></lf-trace>',
        ),
        packages=("playwright",),
        media=media,
    )
    page_data_model.cmd_data_set(serve.page_dir, "two-pages", record)
    user = open_page(browser, url)
    widget = user.locator("#journey")
    captures = widget.locator('[data-lf-datum*="-image-"]')
    widget.get_by_role("radio", name="Page 1", exact=True).click()
    expect(widget.locator(".lf-trace-picture")).to_have_attribute(
        "data-lf-datum", re.compile("-image-")
    )
    widget.get_by_role("radio", name="Page 2", exact=True).click()
    expect(widget.locator(".lf-trace-action")).to_have_text("Frame.fill")
    expect(captures).to_have_count(0)


@pytest.mark.parametrize(
    "streams",
    [
        pytest.param([], id="no-stream"),
        # A stream that captured nothing has no clock to start its times from.
        pytest.param(
            [
                {
                    "id": "s",
                    "origin": "library",
                    "playwrightVersion": None,
                    "wallTime": None,
                    "monotonicTime": None,
                }
            ],
            id="empty-stream",
        ),
    ],
)
def test_a_recording_with_nothing_captured_says_so(browser, serve, streams):
    """A recording that captured nothing, whose manifest holds no stream or a stream
    with no clock, draws its controls and says it has no recorded points, with no
    timeline to scrub, where it failed while reserving room for a time it doesn't
    have."""
    url = serve(
        leaf_page(
            "Nothing captured",
            '<h1>Nothing captured</h1><lf-trace id="empty" source="empty"></lf-trace>',
        ),
        packages=("playwright",),
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "empty",
        {
            "archive": {"sha256": "0" * 64, "format": 10},
            "viewerUrl": "https://example.com/trace",
            "streams": streams,
            "pages": [],
            "actions": [],
            "images": [],
        },
    )
    page = open_page(browser, url)
    widget = page.locator("#empty")
    expect(widget).to_have_attribute("data-lf-rendered", "")
    expect(widget.locator(".lf-trace-position")).to_have_text("No recorded points")
    expect(widget.locator(".lf-trace-timeline")).to_be_hidden()


def test_hidden_recording_prepares_when_shown_without_blocking_page(browser, serve):
    """A native visibility toggle must not leave unrelated reading behind redraw proof."""
    source = named_source("playwright-trace-gallery")
    record = json.loads(source.with_suffix(".data.json").read_text())["release-journey"]
    media = {
        image["url"]: (example_media() / Path(image["url"]).name).read_bytes()
        for image in record["images"]
    }
    url = serve(
        leaf_page(
            "A recording tab",
            '<h1>Review when ready</h1><input type="checkbox" id="show-recording">'
            '<label for="show-recording">Show recording</label>'
            '<div id="recording-tab"><lf-trace id="journey" source="hidden-trace"></lf-trace></div>',
            head="<style>#recording-tab { display: none; } "
            "#show-recording:checked ~ #recording-tab { display: block; }</style>",
        ),
        packages=("playwright",),
        media=media,
    )
    page_data_model.cmd_data_set(serve.page_dir, "hidden-trace", record)
    user = open_page(browser, url)
    widget = user.locator("#journey")
    expect(widget).to_be_hidden()
    expect(widget.locator(".lf-trace-picture")).to_have_count(0)
    toggle = user.get_by_role("checkbox", name="Show recording", exact=True)
    toggle.check()
    wait_until_ready(user)
    raster = widget.locator(".lf-trace-picture")
    expect(raster).to_be_visible()
    capture = raster.get_attribute("data-lf-datum")
    toggle.uncheck()
    wait_until_ready(user)
    resized(user, 390, 844)
    toggle.check()
    wait_until_ready(user)
    expect(raster).to_have_attribute("data-lf-datum", capture)
    canvas = widget.locator(".lf-trace-canvas").bounding_box()
    image = raster.bounding_box()
    assert (
        abs(canvas["width"] - image["width"]) <= 2
        or abs(canvas["height"] - image["height"]) <= 2
    )
    assert image["width"] <= canvas["width"] + 1
    assert image["height"] <= canvas["height"] + 1
    assert user.evaluate("document.documentElement.scrollWidth <= innerWidth")


def test_a_recording_hidden_while_its_capture_decodes_fits_it_when_shown(
    browser, serve
):
    """A capture that finishes decoding after its recording was hidden fits the
    canvas once the recording shows again, rather than standing at a zero-width
    scale from the hidden canvas."""
    source = named_source("playwright-trace-gallery")
    record = json.loads(source.with_suffix(".data.json").read_text())["release-journey"]
    media = {
        image["url"]: (example_media() / Path(image["url"]).name).read_bytes()
        for image in record["images"]
    }
    url = serve(
        leaf_page(
            "A recording tab",
            '<h1>Review when ready</h1><input type="checkbox" id="show-recording">'
            '<label for="show-recording">Show recording</label>'
            '<div id="recording-tab"><lf-trace id="journey" source="hidden-trace"></lf-trace></div>',
            head="<style>#recording-tab { display: none; } "
            "#show-recording:checked ~ #recording-tab { display: block; }</style>",
        ),
        packages=("playwright",),
        media=media,
    )
    page_data_model.cmd_data_set(serve.page_dir, "hidden-trace", record)
    user = open_page(browser, url)
    widget = user.locator("#journey")
    # The capture's loader waits to decode, so its commit lands after the hide.
    user.evaluate(
        """() => {
          const decode = HTMLImageElement.prototype.decode;
          HTMLImageElement.prototype.decode = function () {
            if (!this.src.includes('/media/')) return decode.call(this);
            const decoded = Promise.withResolvers();
            window.finishDecode = () => {
              HTMLImageElement.prototype.decode = decode;
              decode.call(this).then(decoded.resolve, decoded.reject);
            };
            return decoded.promise;
          };
        }"""
    )
    toggle = user.get_by_role("checkbox", name="Show recording", exact=True)
    toggle.check()
    user.wait_for_function("Boolean(window.finishDecode)")
    toggle.uncheck()
    expect(widget).to_be_hidden()
    user.evaluate("window.finishDecode()")
    toggle.check()
    wait_until_ready(user)
    raster = widget.locator(".lf-trace-picture")
    expect(raster).to_be_visible()
    canvas = widget.locator(".lf-trace-canvas").bounding_box()
    image = raster.bounding_box()
    assert image["width"] == pytest.approx(canvas["width"], abs=2) or image[
        "height"
    ] == pytest.approx(canvas["height"], abs=2)


def test_a_reveal_the_reader_moves_away_from_settles(browser, serve):
    """A reveal waiting for its capture's pixels settles once the reader moves the
    playhead elsewhere, so the travel waiting on it ends."""
    source = named_source("playwright-trace-gallery")
    record = json.loads(source.with_suffix(".data.json").read_text())["release-journey"]
    last = max(record["images"], key=lambda image: image["timestamp"])
    key = trace_id(record["archive"]["sha256"], "image", last["id"])
    user = browser.new_page()
    held = []
    armed = False

    def gate(route):
        if armed:
            held.append(route)
        else:
            route.continue_()

    user.route("**/media/**", gate)
    user.goto(serve(source))
    wait_until_ready(user)
    widget = user.locator("lf-trace")
    armed = True
    render_playwright_trace.reveal(widget, key)
    holding(user, held, 1, "the revealed capture's image")
    assert render_playwright_trace.reveal_is(user, "waiting")
    timeline = widget.get_by_role("group", name="Recording timeline", exact=True)
    timeline.focus()
    timeline.press("Home")
    render_playwright_trace.reveal_is.wait(user, "settled")
    armed = False
    for route in held:
        route.continue_()


def test_trace_metadata_inspection_preserves_pending_checkpoint(browser, serve):
    """Reading current action details never selects an older displayed image."""
    source = named_source("playwright-trace-gallery")
    user = browser.new_page()
    held = []
    armed = False

    def gate(route):
        if armed:
            held.append(route)
        else:
            route.continue_()

    user.route("**/media/**", gate)
    user.goto(serve(source))
    wait_until_ready(user)
    widget = user.locator("lf-trace")
    armed = True
    timeline = widget.get_by_role("group", name="Recording timeline", exact=True)
    timeline.focus()
    timeline.press("End")
    holding(user, held, 1, "next checkpoint image")
    phase = widget.locator(".lf-trace-phase")
    requested_phase = phase.inner_text()
    assert requested_phase
    summary = widget.locator(".lf-trace-tree summary")
    requested_tree = summary.inner_text()
    assert "unavailable" not in requested_tree
    position = widget.locator(".lf-trace-position")
    requested_position = position.inner_text()
    metadata = widget.get_by_role("group", name="Selected point details")
    metadata.scroll_into_view_if_needed()
    box = metadata.bounding_box()
    user.mouse.move(box["x"] + box["width"] / 2, box["y"] + 30)
    user.mouse.wheel(0, 100)
    metadata.focus()
    metadata.press("End")
    summary.click()
    expect(phase).to_have_text(requested_phase)
    expect(summary).to_have_text(requested_tree)
    expect(position).to_have_text(requested_position)
    armed = False
    for route in held:
        route.continue_()
    rendered(user)
    expect(phase).to_have_text(requested_phase)
    expect(position).to_have_text(requested_position)


def test_trace_playback_frames_stand_over_the_capture_they_replace(browser, serve):
    """Playback swaps frames in place on the single fitted capture without resizing or
    adding a second image, so the recorded pointer lands on the frame it marks."""
    context = browser.new_context(viewport={"width": 1440, "height": 828})
    user = context.new_page()
    user.goto(serve(named_source("playwright-trace-gallery")))
    wait_until_ready(user)
    widget = user.locator("lf-trace")
    widget.get_by_role("button", name="First capture", exact=True).click()
    rendered(user)
    # The fitted capture is narrower than its canvas: the window is short enough for
    # the stage's height, not its width, to bound the capture.
    initial = widget.evaluate("""widget => {
      const image = widget.querySelector('.lf-trace-picture');
      const box = image.getBoundingClientRect().toJSON();
      return {
        datum: image.getAttribute('data-lf-datum'),
        narrower: image.closest('.lf-trace-image').getBoundingClientRect().width - box.width > 20,
        box,
      };
    }""")
    assert initial["narrower"], initial
    widget.get_by_role("button", name="Play", exact=True).click()
    # Wait for playback to swap onto a subsequent height-constrained capture and
    # confirm it keeps the same single image element centered and fitted in place.
    shown, expected, count = user.wait_for_function(
        """datum => {
          const canvas = document.querySelector('lf-trace .lf-trace-canvas');
          const image = canvas?.querySelector('.lf-trace-picture');
          if (!image || image.getAttribute('data-lf-datum') === datum) return null;
          const stage = canvas.getBoundingClientRect();
          const scale = Math.min(
            canvas.clientWidth / image.naturalWidth,
            canvas.clientHeight / image.naturalHeight,
          );
          const width = image.naturalWidth * scale;
          const height = image.naturalHeight * scale;
          if (canvas.clientWidth - width <= 20) return null;
          return [
            image.getBoundingClientRect().toJSON(),
            {
              x: stage.x + canvas.clientLeft + (canvas.clientWidth - width) / 2,
              y: stage.y + canvas.clientTop + (canvas.clientHeight - height) / 2,
              width,
              height,
            },
            canvas.querySelectorAll('img').length,
          ];
        }""",
        arg=initial["datum"],
    ).json_value()
    assert count == 1
    assert all(abs(shown[key] - expected[key]) <= 1 for key in expected), (
        shown,
        expected,
    )


def test_trace_pointer_annotation_stays_inside_the_panned_image_viewport(
    browser, serve
):
    """Image inspection clips recorded pointer paint at the capture boundary."""
    user = open_page(browser, serve(named_source("playwright-trace-gallery")))
    widget = user.locator("lf-trace")
    widget.locator(".lf-trace-input-label").filter(has_text="Click").first.click()
    point = widget.locator(".lf-trace-input-point")
    expect(point).to_be_visible()
    # The intrinsic timeline can put this image below the fold. Bring the
    # recorded pointer into the document viewport before inspecting its clip.
    point.scroll_into_view_if_needed()
    # Make the decorative marker hit-testable to observe the browser's paint clip.
    # Its normal pointer-events:none deliberately lets input reach the capture.
    point.evaluate("node => node.style.pointerEvents = 'auto'")
    assert point.evaluate("""node => {
      const r = node.getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === node;
    }""")
    scale = widget.get_by_role("button", name=re.compile(r"^Image scale, "))
    expect(scale).to_have_text("Fit")
    scale.focus()
    scale.press("Enter")
    expect(widget.get_by_role("button", name="Fit image", exact=True)).to_be_focused()
    press_scale(widget, "Actual size")
    expect(scale).to_have_text("100%")
    expect(scale).to_be_focused()
    scale.press("Enter")
    expect(widget.get_by_role("button", name="Actual size", exact=True)).to_be_focused()
    widget.get_by_role("button", name="Actual size", exact=True).press("Escape")
    expect(scale).to_be_focused()
    canvas = widget.locator(".lf-trace-image-viewport")
    tab_onto(canvas)
    # Leave window above the capture, where the marker goes once panned out of it;
    # arriving on the canvas scrolls it to the window's top.
    user.evaluate(
        "() => scrollBy(0, document.querySelector('lf-trace .lf-trace-image-viewport')"
        ".getBoundingClientRect().top - 160)"
    )
    for _ in range(20):
        canvas.press("ArrowUp")
        if point.evaluate("""node => {
          const r = node.getBoundingClientRect();
          const host = node.closest('.lf-trace-image-viewport').getBoundingClientRect();
          return r.bottom < host.top;
        }"""):
            break
    assert point.evaluate("""node => {
      const r = node.getBoundingClientRect();
      const host = node.closest('.lf-trace-image-viewport').getBoundingClientRect();
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      return r.bottom < host.top && y >= 0 && y < innerHeight
        && document.elementFromPoint(x, y) !== node;
    }""")
    expect(canvas).to_be_focused()
    ring = current_location_ring(user)
    assert ring, "the canvas has no focus ring"
    assert not (faults := ring_faults([ring], "the panned trace canvas")), "\n".join(
        faults
    )


def test_the_selected_input_s_name_wears_its_whole_band(browser, serve):
    """The band around the selected input's name stands whole, read with the timeline
    holding keyboard focus, though the label holding the name clips a long one to an
    ellipsis."""
    user = open_page(browser, serve(named_source("playwright-trace-gallery")))
    widget = user.locator("lf-trace").first
    widget.locator(".lf-trace-input-label").filter(has_text="Click").first.click()
    expect(
        widget.locator(".lf-trace-input-label .lf-trace-word[data-lf-current]")
    ).to_be_visible()
    timeline = widget.get_by_role("group", name="Recording timeline", exact=True)
    timeline.focus()
    user.keyboard.press("Tab")
    user.keyboard.press("Shift+Tab")
    expect(timeline).to_be_focused()
    drawn = rings_drawn(user)
    assert drawn, "the timeline draws no focus mark"
    assert not (faults := ring_faults(drawn, "on the selected input")), "\n".join(
        faults
    )


def test_trace_comparison_shows_each_wrapped_recording_in_one_place(browser, serve):
    """The recording the chooser shows stands where the one it replaced stood, and the
    workspace ends at its foot. A hidden wrapper that kept its margins would move the
    recording down by them as After is chosen, and the sticky chooser would hang over a
    blank band below the workspace."""
    url = serve(
        named_source("playwright-paired-results"),
        packages=("playwright",),
    )
    user = open_page(browser, url)
    workspace = user.locator("lf-trace-compare")

    def shown():
        return workspace.evaluate("""node => {
            const view = node.querySelector('figure[data-lf-view]:not([hidden])');
            const box = view.getBoundingClientRect();
            return {top: box.top, foot: box.bottom, end: node.getBoundingClientRect().bottom};
        }""")

    before = shown()
    user.get_by_role("radio", name="After", exact=True).click()
    expect(user.locator("#paired-after")).to_be_visible()
    wait_until_ready(user)
    after = shown()
    assert after["top"] == before["top"], (before, after)
    # Firefox reads a box through float32, a hundred-thousandth of a pixel off.
    assert [before["end"], after["end"]] == pytest.approx(
        [before["foot"], after["foot"]], abs=0.01
    )

    # A source switch after inspecting a moment must keep the chooser reachable
    # when its controls wrap. Moving its focused native radio into the other view
    # before hiding the old one would scroll that chooser above a short phone.
    resized(user, 320, 520)
    user.locator("#paired-after .lf-trace-bookmark").click()
    wait_until_ready(user)
    before_radio = user.get_by_role("radio", name="Before", exact=True)
    before_radio.click()
    expect(user.locator("#paired-before")).to_be_visible()
    expect(before_radio).to_be_focused()
    expect(workspace.locator(".lf-trace-compare-controls")).to_be_in_viewport()
    before_radio.press("ArrowRight")
    expect(user.locator("#paired-after")).to_be_visible()
    expect(user.get_by_role("radio", name="After", exact=True)).to_be_focused()
    expect(workspace.locator(".lf-trace-compare-controls")).to_be_in_viewport()


def test_trace_render_check_restores_the_zoomed_time_window(browser, serve):
    """A zoomed timeline offers no clipped control, and reading it moves nothing."""
    context = browser.new_context(viewport={"width": 480, "height": 520})
    user = open_page(
        browser,
        serve(named_source("playwright-trace-gallery")),
        context=context,
    )
    widget = user.locator("lf-trace")
    for _ in range(3):
        widget.get_by_role("button", name="Zoom in", exact=True).click()
    rendered(user)
    ruler = widget.locator(".lf-axis-tick[data-lf-major]")

    def time_window():
        return ruler.evaluate_all("""nodes => nodes.map(node => ({
          text: node.textContent, x: node.getBoundingClientRect().x
        }))""")

    before = time_window()
    # Marks outside the zoomed window are drawing, not controls hidden by a clip.
    assert evaluate_probe(user, "clippedControls") == []
    assert time_window() == before
    # The capture fits its resized viewport before that update paints. A later
    # settled reading hides an old-width image clipped by the new viewport.
    original_width = widget.locator(".lf-trace-canvas").evaluate(
        "node => node.clientWidth"
    )
    widget.evaluate("""node => {
        window.traceFits = [];
        window.traceSize = new ResizeObserver(() => {
            const canvas = node.querySelector('.lf-trace-canvas');
            const image = node.querySelector('.lf-trace-picture');
            const box = image.getBoundingClientRect();
            const scale = Math.min(
                canvas.clientWidth / image.naturalWidth,
                canvas.clientHeight / image.naturalHeight,
            );
            traceFits.push({
                canvas: canvas.clientWidth,
                expected: image.naturalWidth * scale,
                actual: box.width,
            });
        });
        traceSize.observe(node.querySelector('.lf-trace-image-viewport'));
    }""")
    resized(user, 390, 520)
    fits = user.evaluate("""() => {
        traceSize.disconnect();
        return traceFits;
    }""")
    assert any(fit["canvas"] < original_width for fit in fits), fits
    assert fits and all(abs(fit["expected"] - fit["actual"]) <= 2 for fit in fits), fits


def test_a_comment_on_a_hidden_recording_s_capture_shows_that_recording_at_it(
    browser, serve
):
    """Going to a comment on a capture of the recording a comparison hides shows that
    recording, which can draw the capture only once it has a box to draw it in."""
    source = named_source("playwright-trace-gallery")
    record = json.loads(source.with_suffix(".data.json").read_text())["release-journey"]
    image = next(image for image in record["images"] if image["kind"] == "checkpoint")
    key = trace_id(record["archive"]["sha256"], "image", image["id"])
    viewers = "".join(
        f'<lf-trace id="{name}" label="{name.title()}" source="recording"></lf-trace>'
        for name in ("before", "after")
    )
    media = {
        each["url"]: (example_media() / Path(each["url"]).name).read_bytes()
        for each in record["images"]
    }
    url = serve(
        leaf_page(
            "Hidden capture",
            "<h1>Hidden capture</h1>"
            f'<lf-trace-compare id="pair">{viewers}</lf-trace-compare>',
        ),
        packages=("playwright",),
        media=media,
    )
    page_data_model.cmd_data_set(serve.page_dir, "recording", record)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "id": "capture-comment",
            "author": "user",
            "revision": 1,
            "text": "Why is this empty?",
            "anchor": {"element": "after", "part": key},
        },
    )
    user = open_page(browser, url)
    after = user.locator("#after")
    # The hidden recording was shown before, and stands on another capture.
    user.get_by_role("radio", name="After", exact=True).click()
    timeline = after.get_by_role("group", name="Recording timeline", exact=True)
    timeline.focus()
    timeline.press("End")
    expect(after.locator(f'img[data-lf-datum="{key}"]')).to_have_count(0)
    user.get_by_role("radio", name="Before", exact=True).click()
    expect(after).to_be_hidden()
    user.locator("h1").click()
    user.keyboard.press("t")
    expect(user.get_by_role("radio", name="After", exact=True)).to_have_attribute(
        "aria-checked", "true"
    )
    expect(after.locator(f'img[data-lf-datum="{key}"]')).to_be_visible()


def recording_names(page):
    """The name each recording of the page's comparison draws over itself."""
    return page.locator("lf-trace-compare lf-trace").evaluate_all(
        "traces => traces.map((trace) => getComputedStyle(trace, '::before').content)"
    )


def test_paper_prints_the_recording_a_comparison_hides_laid_out_as_on_screen(
    browser, serve
):
    """Paper has no control to show the other recording, so it prints both, each under its
    name, the hidden one in the column its own rules lay a recording out in rather than as
    a block."""
    viewers = "".join(
        f'<lf-trace id="{name}" label="{name.title()}" source="recording"></lf-trace>'
        for name in ("before", "after")
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Printed comparison",
                f'<h1>Printed comparison</h1><lf-trace-compare id="pair">{viewers}'
                "</lf-trace-compare>",
            ),
            packages=("playwright",),
        ),
    )
    expect(page.locator("#after")).to_be_hidden()
    page.emulate_media(media="print")
    layout = page.evaluate("""() => ['before', 'after'].map((id) => {
      const style = getComputedStyle(document.getElementById(id));
      return [style.display, style.flexDirection];
    })""")
    assert layout == [["flex", "column"], ["flex", "column"]], layout
    expect(page.locator(".lf-trace-compare-controls")).to_be_hidden()
    assert recording_names(page) == ['"Before"', '"After"']


def test_an_exported_comparison_names_each_recording_and_leaves_out_its_chooser(
    browser, serve, tmp_path
):
    """The default export has no script to switch recordings, so it shows them all, each
    under the name the live page's chooser says, a recording inside a figure and one named
    by its source alone included."""
    url = serve(
        leaf_page(
            "Exported comparison",
            '<h1>Exported comparison</h1><lf-trace-compare id="pair">'
            '<lf-trace id="before" source="recording"></lf-trace>'
            '<figure><lf-trace id="after" label="After the fix" source="recording"></lf-trace>'
            "<figcaption>With the fix.</figcaption></figure></lf-trace-compare>",
        ),
        packages=("playwright",),
    )
    live = open_page(browser, url)
    expect(live.get_by_role("radio")).to_have_text(["recording", "After the fix"])
    assert recording_names(live) == ["none", "none"]

    out = tmp_path / "comparison.html"
    exporting_model.cmd_export(serve.page_dir, out, None)
    page = browser.new_context(java_script_enabled=False).new_page()
    page.goto(out.as_uri(), wait_until="load")
    expect(page.locator("#before")).to_be_visible()
    expect(page.locator("#after")).to_be_visible()
    assert recording_names(page) == ['"recording"', '"After the fix"']
    expect(page.locator(".lf-trace-compare-controls")).to_have_count(0)


def test_trace_comparison_keeps_native_playback_and_shares_image_inspection(
    browser, serve
):
    """Source switches pause native clocks, while explicit results and image zoom pair."""
    source = named_source("playwright-trace-gallery")
    record = json.loads(source.with_suffix(".data.json").read_text())["release-journey"]
    actions = [action for action in record["actions"] if action["input"]]
    targets = [
        trace_id(record["archive"]["sha256"], "phase", f"{action['id']}-after")
        for action in actions
    ]
    bookmarks = "".join(
        f'<lf-trace-bookmark key="result-{index}" label="Result {index + 1}" target="{target}"></lf-trace-bookmark>'
        for index, target in enumerate(targets)
    )
    viewers = "".join(
        f'<lf-trace id="{name}" label="{name.title()}" source="recording">{bookmarks}</lf-trace>'
        for name in ("before", "after")
    )
    media = {
        image["url"]: (example_media() / Path(image["url"]).name).read_bytes()
        for image in record["images"]
    }
    url = serve(
        leaf_page(
            "Matched progress",
            f'<h1>Matched progress</h1><lf-trace-compare id="pair">{viewers}</lf-trace-compare>',
        ),
        packages=("playwright",),
        media=media,
    )
    page_data_model.cmd_data_set(serve.page_dir, "recording", record)
    user = open_page(browser, url)
    before = user.locator("#before")
    after = user.locator("#after")
    expect(before.get_by_role("button", name="Play", exact=True)).to_be_visible()
    expect(before.locator(".lf-trace-position")).to_be_visible()
    before.get_by_role("button", name="First capture", exact=True).click()
    # Freeze playback so it is still running when the user switches sources.
    user.clock.install(time=0)
    user.clock.pause_at(1)
    before.get_by_role("button", name="Play", exact=True).click()
    playback = before.locator(".lf-trace-play")
    expect(playback).to_have_attribute("data-lf-playing", "")
    position = before.locator(".lf-trace-position").text_content()
    user.get_by_role("radio", name="After", exact=True).click()
    expect(after.get_by_role("button", name="Play", exact=True)).to_be_visible()
    expect(playback).not_to_have_attribute("data-lf-playing", "")
    expect(before.locator(".lf-trace-position")).to_have_text(position)
    user.clock.resume()
    after.locator(".lf-trace-bookmark").last.click()
    for label in ("Before", "After"):
        user.get_by_role("radio", name=label, exact=True).click()
        expect(user.locator(f"#{label.lower()} .lf-trace-phase")).to_have_attribute(
            "data-lf-datum", targets[-1]
        )
    after.get_by_role("button", name=re.compile(r"^Image scale, ")).click()
    press_scale(after, "Actual size")
    viewport = after.locator(".lf-trace-image-viewport")
    viewport.focus()
    viewport.press("ArrowLeft")

    def image_view(widget):
        return widget.locator(".lf-trace-picture").evaluate("""image => {
          const r = image.getBoundingClientRect();
          const c = image.closest('.lf-trace-canvas').getBoundingClientRect();
          return {x: r.x - c.x, y: r.y - c.y, width: r.width};
        }""")

    inspected = image_view(after)
    user.get_by_role("radio", name="Before", exact=True).click()
    wait_until_ready(user)
    assert image_view(before) == pytest.approx(inspected, abs=1)


def test_a_capture_left_before_its_image_arrives_builds_no_second_viewer(
    browser, serve
):
    """The user moves a recording to a capture whose image hasn't arrived, switches to
    the other recording and back before it does, and zooms: one viewer shows the
    capture, and it zooms."""
    source = named_source("playwright-trace-gallery")
    record = json.loads(source.with_suffix(".data.json").read_text())["release-journey"]
    viewers = "".join(
        f'<lf-trace id="{name}" label="{name.title()}" source="recording"></lf-trace>'
        for name in ("before", "after")
    )
    media = {
        image["url"]: (example_media() / Path(image["url"]).name).read_bytes()
        for image in record["images"]
    }
    url = serve(
        leaf_page(
            "Matched progress",
            f'<h1>Matched progress</h1><lf-trace-compare id="pair">{viewers}</lf-trace-compare>',
        ),
        packages=("playwright",),
        media=media,
    )
    page_data_model.cmd_data_set(serve.page_dir, "recording", record)
    user = open_page(browser, url)
    before = user.locator("#before")
    expect(before.get_by_role("button", name="Play", exact=True)).to_be_visible()
    held = []
    user.route("**/media/**", lambda route: held.append(route))
    before.get_by_role("button", name="First capture", exact=True).click()
    holding(user, held, 1, "the first capture's image")
    user.get_by_role("radio", name="After", exact=True).click()
    user.get_by_role("radio", name="Before", exact=True).click()
    user.unroute("**/media/**")
    for route in held:
        route.continue_()
    wait_until_ready(user)
    expect(before.locator(".lf-trace-picture")).to_have_count(1)
    image = before.locator(".lf-trace-picture")
    fitted = image.evaluate("image => image.getBoundingClientRect().width")
    before.get_by_role("button", name=re.compile(r"^Image scale, ")).click()
    press_scale(before, "Actual size")
    expect(before.locator(".lf-trace-picture")).to_have_count(1)
    user.wait_for_function(
        "([image, fitted]) => image.getBoundingClientRect().width !== fitted",
        arg=[image.element_handle(), fitted],
    )


def test_trace_reveal_of_a_part_it_lacks_draws_playback_stopped(browser, serve):
    """Travel to a part the recording doesn't hold stops playback, and the Play
    control says so, so its next press starts playback rather than stopping it."""
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    user = context.new_page()
    user.goto(serve(named_source("playwright-trace-gallery")))
    wait_until_ready(user)
    widget = user.locator("lf-trace").first
    widget.get_by_role("button", name="First capture", exact=True).click()
    rendered(user)
    widget.get_by_role("button", name="Play", exact=True).click()
    play = widget.locator(".lf-trace-play")
    expect(play).to_have_attribute("data-lf-playing", "")
    render_playwright_trace.reveal_part(widget, "trace-0000-action-missing")
    expect(play).not_to_have_attribute("data-lf-playing", "")
    expect(play).to_have_attribute("aria-label", "Play")


def test_group_bookmarks_resolve_pair_and_optional_viewer_url_hides_link(
    browser, serve
):
    """`<lf-trace-bookmark group="...">` resolves to the group's last successful
    action's `after` phase, pairs across `<lf-trace-compare>` with `key` defaulting
    to `group`, honors explicit `target` overrides, and omitting `viewerUrl` hides
    the Playwright viewer link."""
    from copy import deepcopy

    source = named_source("playwright-trace-gallery")
    base = json.loads(source.with_suffix(".data.json").read_text())["release-journey"]
    before_record = deepcopy(base)
    before_record.pop("viewerUrl", None)
    before_record["actions"][1]["groups"] = ["enter-ask"]
    before_record["actions"][2]["groups"] = ["enter-ask"]

    after_record = deepcopy(base)
    after_record["actions"][1]["groups"] = ["enter-ask"]
    after_record["actions"][2]["groups"] = ["enter-ask"]
    after_record["actions"][3]["groups"] = ["enter-ask"]

    sha = base["archive"]["sha256"]
    before_target = trace_id(sha, "phase", f"{base['actions'][2]['id']}-after")
    after_target = trace_id(sha, "phase", f"{base['actions'][3]['id']}-after")
    explicit_target = trace_id(sha, "phase", f"{base['actions'][1]['id']}-before")

    bookmarks = (
        '<lf-trace-bookmark label="Ask" group="enter-ask"></lf-trace-bookmark>'
        f'<lf-trace-bookmark label="Override" group="enter-ask" target="{explicit_target}"></lf-trace-bookmark>'
    )
    media = {
        image["url"]: (example_media() / Path(image["url"]).name).read_bytes()
        for image in base["images"]
    }
    url = serve(
        leaf_page(
            "Group bookmarks",
            '<h1>Group bookmarks</h1><lf-trace-compare id="pair">'
            f'<lf-trace id="before" label="Before" source="before-rec">{bookmarks}</lf-trace>'
            f'<lf-trace id="after" label="After" source="after-rec">{bookmarks}</lf-trace>'
            "</lf-trace-compare>",
        ),
        packages=("playwright",),
        media=media,
    )
    page_data_model.cmd_data_set(serve.page_dir, "before-rec", before_record)
    page_data_model.cmd_data_set(serve.page_dir, "after-rec", after_record)
    user = open_page(browser, url)

    before = user.locator("#before")
    after = user.locator("#after")
    expect(before.locator(".lf-trace-viewer")).to_be_hidden()

    before.locator(".lf-trace-bookmark", has_text="Ask").click()
    expect(before.locator(".lf-trace-phase")).to_have_attribute(
        "data-lf-datum", before_target
    )

    # Switching to After pairs by default `key` (= `group`) to After's terminal action.
    user.get_by_role("radio", name="After", exact=True).click()
    expect(after.locator(".lf-trace-viewer")).to_be_visible()
    expect(after.locator(".lf-trace-phase")).to_have_attribute(
        "data-lf-datum", after_target
    )

    # Explicit `target` overrides `group`.
    after.locator(".lf-trace-bookmark", has_text="Override").click()
    expect(after.locator(".lf-trace-phase")).to_have_attribute(
        "data-lf-datum", explicit_target
    )
