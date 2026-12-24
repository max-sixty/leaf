"""An external Playwright journey becomes commentable evidence in Leaf."""

import json
import re
from pathlib import Path

import pytest
from in_page import landing
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_navigation import source_revision
from render_harness import (
    hold_routes,
    holding,
    leaf_page,
    open_page,
    preview_text,
    resized,
    scroll_settled,
    tab_onto,
    told,
)

from leaf.pages import exporting as exporting_model
from leaf.records import page_data as page_data_model
from leaf.source.render_probes import evaluate_probe, rendered, wait_until_ready
from leaf_dev.example_data import named_source
from leaf_dev.page_fixtures import example_media
from leaf_dev.rings import current_location_ring, ring_faults, rings_drawn

GALLERY = "playwright-trace-gallery"
RULER = ".lf-axis-tick[data-lf-major]"
WORDS = ".lf-trace-label > span"


def recorded():
    data = named_source(GALLERY).with_suffix(".data.json").read_text()
    return json.loads(data)["release-journey"]


def part(record, kind, value):
    prefix = f"trace-{record['archive']['sha256']}-"
    return f"{prefix}{kind}-{value.removeprefix(prefix)}"


def stop_time(record, checkpoint):
    if checkpoint.get("imageId"):
        return next(
            image["timestamp"]
            for image in record["images"]
            if image["id"] == checkpoint["imageId"]
        )
    return checkpoint["timestamp"]


def said(record, time):
    return f"{(time - record['streams'][0]['monotonicTime']) / 1000:.3f} s"


def bookmark(label, target, key=None):
    paired = f' key="{key}"' if key else ""
    return (
        f'<lf-trace-bookmark label="{label}" target="{target}"{paired}>'
        "</lf-trace-bookmark>"
    )


def trace(name, *bookmarks, source="recording"):
    return (
        f'<lf-trace id="{name}" label="{name.title()}" source="{source}">'
        f"{''.join(bookmarks)}</lf-trace>"
    )


def trace_page(serve, body, *, head="", **sources):
    media = {
        image["url"]: (example_media() / Path(image["url"]).name).read_bytes()
        for record in sources.values()
        for image in record["images"]
    }
    url = serve(
        leaf_page("Recorded evidence", f"<h1>Recorded evidence</h1>{body}", head=head),
        packages=("playwright",),
        media=media,
    )
    for name, record in sources.items():
        page_data_model.cmd_data_set(serve.page_dir, name, record)
    return url


def compared(*traces):
    return f'<lf-trace-compare id="pair">{"".join(traces)}</lf-trace-compare>'


def press(widget, name):
    widget.get_by_role("button", name=name, exact=True).click()


def switch(page, name):
    page.get_by_role("radio", name=name, exact=True).click()


def timeline_of(widget):
    return widget.get_by_role("group", name="Recording timeline", exact=True)


def moment_row(widget, label):
    return widget.locator(".lf-trace-bookmarks").get_by_role(
        "button", name=re.compile(re.escape(label))
    )


def image_view(widget):
    return widget.locator(".lf-trace-picture").evaluate("""image => {
      const r = image.getBoundingClientRect();
      const c = image.closest('.lf-trace-image').getBoundingClientRect();
      return {x: r.x - c.x, y: r.y - c.y, width: r.width};
    }""")


def expect_fitted(widget):
    actual, expected, count = widget.evaluate("""widget => {
      const canvas = widget.querySelector('.lf-trace-image');
      const image = canvas.querySelector('.lf-trace-picture');
      const stage = canvas.getBoundingClientRect();
      const {clientWidth, clientHeight, clientLeft, clientTop} = canvas;
      const scale = Math.min(clientWidth / image.naturalWidth,
        clientHeight / image.naturalHeight);
      const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
      return [image.getBoundingClientRect().toJSON(), {width, height,
        x: stage.x + clientLeft + (clientWidth - width) / 2,
        y: stage.y + clientTop + (clientHeight - height) / 2,
      }, canvas.querySelectorAll('img').length];
    }""")
    assert count == 1
    assert {key: actual[key] for key in expected} == pytest.approx(expected, abs=1)


def navigate_to(widget, datum):
    timeline = timeline_of(widget)
    timeline.focus()
    timeline.press("Home")
    for _ in range(100):
        rendered(widget.page)
        if widget.locator(f'.lf-trace-phase[data-lf-datum="{datum}"]').count():
            return
        timeline.press("ArrowRight")
    raise AssertionError(f"Not reached: {datum}")


def test_trace_bookmarks_leave_the_image_allocation(browser, serve):
    record = recorded()
    action = next(action for action in record["actions"] if "after" in action["phases"])
    target = part(record, "phase", f"{action['id']}-after")
    marks = [bookmark(f"Result {index}", target) for index in range(5)]
    url = trace_page(
        serve,
        compared(trace("before", *marks), trace("after", *marks))
        + "<p>End of the comparison.</p>",
        recording=record,
    )
    context = browser.new_context(viewport={"width": 1280, "height": 900})
    user = open_page(browser, url, context=context)
    widget = user.locator("#before")
    image = widget.locator(".lf-trace-image-viewport").bounding_box()
    moments = widget.locator(".lf-trace-bookmarks").bounding_box()
    stage = widget.locator(".lf-trace-stage").bounding_box()
    assert moments["y"] >= stage["y"] + stage["height"], (moments, stage)
    assert image["height"] > user.viewport_size["height"] / 2, image
    widget.locator(".lf-trace-heading").hover()
    user.mouse.wheel(0, 250)
    user.wait_for_function("scrollY >= 200")
    rendered(user)

    def geometry():
        return user.evaluate("""() => {
          const box = document.querySelector(
            'lf-trace:not([hidden]) .lf-trace-image-viewport').getBoundingClientRect();
          return {scroll: scrollY, x: box.x, y: box.y, width: box.width, height: box.height};
        }""")

    before = geometry()
    for label in ("After", "Before", "After"):
        box = user.get_by_role("radio", name=label, exact=True).bounding_box()
        user.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        expect(user.locator(f"#{label.lower()}")).to_be_visible()
        rendered(user)
        assert geometry() == pytest.approx(before, abs=1)
    user.get_by_role("radio", name="After", exact=True).press("ArrowLeft")
    expect(widget).to_be_visible()
    rendered(user)
    assert geometry() == pytest.approx(before, abs=1)


@pytest.mark.parametrize(
    ("width", "height"), [(1280, 900), (390, 600)], ids=["wide", "phone"]
)
def test_a_moment_brings_the_timeline_back_with_the_picture(
    browser, serve, width, height
):
    """The user reads down the moments, past the player, and presses one. The picture
    comes back into view with the timeline that says where it stands. On a phone, the
    moment they pressed stays in view under it."""
    record = recorded()
    images = sorted(record["images"], key=lambda image: image["timestamp"])
    moments = [
        bookmark(f"Result {index}", part(record, "image", image["id"]))
        for index, image in enumerate((images * 3)[:30])
    ]
    page = open_page(
        browser, trace_page(serve, trace("one", *moments), recording=record)
    )
    resized(page, width, height)
    widget = page.locator("#one")
    pressed = widget.locator(".lf-trace-bookmark").last
    pressed.evaluate("row => row.scrollIntoView({block: 'start', behavior: 'instant'})")
    pressed.click()
    scroll_settled(page)
    expect(widget.locator(".lf-trace-image")).to_be_in_viewport(ratio=0.99)
    expect(timeline_of(widget)).to_be_in_viewport(ratio=0.99)
    if width < 480:
        expect(pressed).to_be_in_viewport(ratio=0.99)


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_trace_moments_change_the_picture_above_them_on_a_phone(engine, request, serve):
    record, tall = recorded(), recorded()
    for image in tall["images"]:
        image["width"], image["height"] = 390, 844
    first = record["pages"][0]
    record["pages"].append(first | {"id": first["id"] + "-2", "pageId": "page@second"})
    images = sorted(record["images"], key=lambda image: image["timestamp"])
    moments = [
        bookmark(f"Result {index}", part(record, "image", image["id"]))
        for index, image in enumerate((images * 2)[:20])
    ]
    body = trace("wide", *moments, source="wide") + trace(
        "tall", *moments, source="tall"
    )
    url = trace_page(serve, body, wide=record, tall=tall)
    context = request.getfixturevalue(engine).new_context(
        viewport={"width": 390, "height": 844}, has_touch=True
    )
    page = open_page(context.browser, url, context=context)
    for name in ("wide", "tall"):
        widget = page.locator(f"#{name}")
        picture = widget.locator(".lf-trace-picture")
        listed = widget.locator(".lf-trace-bookmark-list")
        canvas = widget.locator(".lf-trace-image")
        rows = widget.locator(".lf-trace-bookmark")
        widget.locator(".lf-trace-images").evaluate(
            "node => node.scrollIntoView({block: 'start', behavior: 'instant'})"
        )
        rendered(page)
        expect(canvas).to_be_in_viewport(ratio=0.99)
        expect(listed).to_be_in_viewport(ratio=0.99)
        place = [canvas.bounding_box(), listed.bounding_box()]
        assert picture.bounding_box()["height"] == pytest.approx(
            place[0]["height"], abs=3
        )
        shown = picture.get_attribute("data-lf-datum")
        for row in (2, 4, 0, 2):
            box = rows.nth(row).bounding_box()
            page.touchscreen.tap(
                box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
            )
            expect(rows.nth(row)).to_have_attribute("aria-current", "true")
            expect(picture).not_to_have_attribute("data-lf-datum", shown)
            rendered(page)
            shown = picture.get_attribute("data-lf-datum")
            assert [canvas.bounding_box(), listed.bounding_box()] == place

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
    record = recorded()
    page = open_page(browser, trace_page(serve, trace("journey"), recording=record))
    parts = page.locator("#journey [data-lf-projection]")

    def stamps(revision):
        stamped = parts.evaluate_all("""nodes => nodes.map(({dataset}) =>
          [dataset.lfDatum, dataset.lfIdentity, dataset.lfSourceRevision])""")
        assert all(key == same and at == revision for key, same, at in stamped), stamped
        return [key for key, _, _ in stamped]

    revision = source_revision(serve.page_dir, "recording")
    first = stamps(revision)
    assert first, "the recording drew no datum"
    record["actions"][0]["title"] += " (rerun)"
    page_data_model.cmd_data_set(serve.page_dir, "recording", record)
    told(page)
    rerun = source_revision(serve.page_dir, "recording")
    assert rerun != revision
    page.wait_for_function(
        "revision => [...document.querySelectorAll('#journey [data-lf-projection]')]"
        ".every(node => node.dataset.lfSourceRevision === revision)",
        arg=rerun,
    )
    assert stamps(rerun) == first


def test_trace_arrows_step_the_way_the_time_scale_runs_in_right_to_left_text(
    browser, serve
):
    record = recorded()
    setup = next(action for action in record["actions"] if not action["input"])
    setup["title"] = f"Setup.phase · {setup['title']}"
    reviewed = bookmark("Reviewed", part(record, "image", record["images"][-1]["id"]))
    body = f'<div dir="rtl">{trace("journey", reviewed)}</div>'
    user = open_page(browser, trace_page(serve, body, recording=record))
    widget = user.locator("#journey")
    call = widget.locator(f'.lf-trace-call-bar[data-lf-id="{setup["id"]}"]')
    expect(call).to_have_text(setup["method"])
    assert setup["title"] in preview_text(call).replace("\u00a0", " ")
    timeline = timeline_of(widget)
    position = widget.locator(".lf-trace-position")
    playhead = widget.locator(".lf-trace-playhead")
    scroller = widget.locator(".lf-trace-scroller").bounding_box()
    timeline.focus()
    timeline.press("End")
    last = position.text_content()
    timeline.press("Home")
    expect(position).not_to_have_text(last)
    first = position.text_content()
    start = playhead.bounding_box()["x"]
    assert start - scroller["x"] < scroller["width"] / 4
    timeline.press("ArrowRight")
    expect(position).not_to_have_text(first)
    assert playhead.bounding_box()["x"] > start
    timeline.press("ArrowLeft")
    expect(position).to_have_text(first)
    back, onward = (
        widget.get_by_role("button", name=f"{way} capture", exact=True).bounding_box()
        for way in ("Previous", "Next")
    )
    assert back["x"] < onward["x"]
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


def tree_place(page):
    return page.evaluate(f"async () => {{ {STILL} return tree.scrollTop; }}")


def landed_row(page):
    row, inner = page.evaluate(
        "async () => {"
        + STILL
        + """
      if (!tree.open) throw new Error('the saved elements are closed');
      const row = [...tree.querySelectorAll('.lf-trace-node')].at(-1);
      const {top, bottom} = row.getBoundingClientRect();
      const box = tree.getBoundingClientRect();
      return [[top, bottom], [box.top + tree.querySelector('summary').offsetHeight,
        box.top + tree.clientTop + tree.clientHeight]];
    }"""
    )
    band = landing.band(page)
    seen = max(band["top"], inner[0]) - 1 <= row[0]
    return row, seen and row[1] <= min(band["bottom"], inner[1]) + 1


def scrolled_closed_tree(browser, serve, motion):
    record = recorded()
    action = record["actions"][-1]
    node = action["phases"]["after"]["tree"]["nodes"][-1]
    phase = part(record, "phase", f"{action['id']}-after")
    body = trace(
        "journey",
        bookmark("Checkpoint", phase),
        bookmark("Saved element", f"{phase}-node-{node['path'].encode().hex()}"),
    ) + "".join(f"<p>Review note {n} on the recording above.</p>" for n in range(40))
    context = browser.new_context(
        viewport={"width": 1280, "height": 500}, reduced_motion=motion
    )
    url = trace_page(serve, body, recording=record)
    user = open_page(browser, url, context=context)
    widget = user.locator("#journey")
    moment_row(widget, "Checkpoint").click()
    expect(widget.locator(".lf-trace-phase")).to_have_text("After checkpoint")
    tree = widget.locator(".lf-trace-tree")
    summary = tree.locator("summary")
    summary.click()
    expect(tree).to_have_attribute("open", "")
    tree.hover()
    user.mouse.wheel(0, 40)
    user.wait_for_function("document.querySelector('#journey details').scrollTop > 0")
    rendered(user)
    place = tree_place(user)
    summary.click()
    expect(tree).not_to_have_attribute("open", "")
    rendered(user)
    return user, widget, place


def test_trace_tree_opened_by_the_browser_keeps_its_match(browser, serve):
    user, widget, _ = scrolled_closed_tree(browser, serve, "reduce")
    user.get_by_role("heading", name="Recorded evidence", level=1).click()
    rendered(user)
    assert widget.locator(".lf-trace-tree").evaluate(
        "tree => tree.getBoundingClientRect().top >= innerHeight"
    )
    revealed = widget.locator(".lf-trace-node").last.evaluate(
        "row => { row.closest('details').open = true;"
        " row.scrollIntoView({block: 'nearest'});"
        " const {top, bottom} = row.getBoundingClientRect(); return [top, bottom]; }"
    )
    row, _ = landed_row(user)
    assert row == pytest.approx(revealed, abs=1)


def test_saved_elements_open_again_for_the_tab_and_mark_their_rows(browser, serve):
    user = open_page(browser, serve(named_source(GALLERY)))
    tree = user.locator(".lf-trace-tree")
    rows = user.locator(".lf-trace-node[data-lf-datum]")
    expect(rows).to_have_count(0)
    tree.locator("summary").click()
    expect(tree).to_have_attribute("open", "")
    expect(rows.first).to_be_visible()
    user.reload()
    wait_until_ready(user)
    expect(tree).to_have_attribute("open", "")
    expect(rows.first).to_be_visible()


def test_trace_tree_opens_at_each_checkpoints_reading(browser, serve):
    user, widget, place = scrolled_closed_tree(browser, serve, "reduce")
    tree = widget.locator(".lf-trace-tree")
    summary = tree.locator("summary")
    phase = widget.locator(".lf-trace-phase")
    timeline = timeline_of(widget)
    timeline.focus()
    timeline.press("ArrowLeft")
    expect(tree.locator(".lf-trace-note")).to_contain_text("Action checkpoint")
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
    expect(phase).to_have_text("After checkpoint")
    summary.click()
    expect(tree).to_have_attribute("open", "")
    assert tree_place(user) == pytest.approx(place, abs=1)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_wide_player_stands_as_tall_while_its_code_loads(engine, request, serve):
    """A player and a comparison hold their room until their code draws them, so nothing
    under them moves as the page opens."""
    record = recorded()
    action = next(action for action in record["actions"] if "after" in action["phases"])
    target = part(record, "phase", f"{action['id']}-after")
    marks = [bookmark(f"Result {index}", target) for index in range(3)]
    url = trace_page(
        serve,
        compared(trace("before", *marks), trace("after", *marks)) + trace("alone"),
        recording=record,
    )
    page = request.getfixturevalue(engine).new_page(
        viewport={"width": 1280, "height": 900}
    )
    players = page.locator("lf-trace-compare, #alone")
    heights = "els => els.map((el) => el.getBoundingClientRect().height)"
    with hold_routes(page, "**/widgets/lf-trace*.js") as modules:
        page.goto(url, wait_until="commit")
        holding(page, modules, 2, "the players' code")
        expect(page.locator("lf-trace[inert][aria-busy]")).to_have_count(3)
        before = players.evaluate_all(heights)
    wait_until_ready(page)
    expect(page.locator("lf-trace[inert][aria-busy]")).to_have_count(0)
    assert players.evaluate_all(heights) == pytest.approx(before, abs=0.5)


def test_a_comparison_pairs_moments_and_shares_the_images_view(browser, serve):
    record = recorded()
    clicks = [action for action in record["actions"] if action["input"]]
    targets = [part(record, "phase", f"{action['id']}-after") for action in clicks]
    stream = record["streams"][0] | {"id": "paired-stream"}
    page = record["pages"][0] | {"id": "paired-page", "stream": stream["id"]}
    moved = {"stream": stream["id"], "pageId": page["id"]}
    late = recorded()
    late["streams"].append(stream)
    late["pages"].append(page)
    phases = late["actions"][-1]["phases"]
    late["actions"][-1] |= moved
    for phase in phases.values():
        phase["pageId"] = page["id"]
    for image in late["images"]:
        if image["id"] in {phase["imageId"] for phase in phases.values()}:
            image |= moved
    body = compared(
        trace("before", bookmark("Settled", targets[0], "settled"), source="early"),
        trace(
            "after",
            bookmark("Opening result", targets[0]),
            bookmark("Settled", targets[1], "settled"),
            source="late",
        ),
    )
    user = open_page(browser, trace_page(serve, body, early=record))
    before, after = user.locator("#before"), user.locator("#after")
    before.locator(".lf-trace-bookmark").click()
    press(before, "Image at 100%")
    before.locator(".lf-trace-image-viewport").press("ArrowLeft")
    inspected = image_view(before)
    switch(user, "After")
    page_data_model.cmd_data_set(serve.page_dir, "late", late)
    expect(after.locator(".lf-trace-phase")).to_have_attribute(
        "data-lf-datum", targets[1]
    )
    expect(moment_row(after, "Settled")).to_have_attribute("aria-current", "true")
    wait_until_ready(user)
    assert image_view(after) == pytest.approx(inspected, abs=1)
    for widget, action in ((before, clicks[0]), (after, clicks[1])):
        expect(widget.locator(".lf-trace-position")).to_have_text(
            said(record, stop_time(record, action["phases"]["after"]))
        )
    press(after, "Zoom image out")
    inspected = image_view(after)
    press(after, "First capture")
    switch(user, "Before")
    wait_until_ready(user)
    assert image_view(before) == pytest.approx(inspected, abs=1)
    expect(before.locator(".lf-trace-phase")).to_have_attribute(
        "data-lf-datum", targets[0]
    )
    press(before, "First capture")
    user.clock.install(time=0)
    user.clock.pause_at(1)
    press(before, "Play")
    play = before.locator(".lf-trace-play")
    expect(play).to_have_accessible_name("Pause")
    position = before.locator(".lf-trace-position").text_content()
    switch(user, "After")
    expect(play).to_have_attribute("aria-label", "Play")
    expect(before.locator(".lf-trace-position")).to_have_text(position)


def test_a_moment_paired_to_a_saved_element_opens_its_tree(browser, serve):
    record = recorded()
    click = next(action for action in record["actions"] if action["input"])
    node = click["phases"]["after"]["tree"]["nodes"][-1]["path"].encode().hex()
    target = part(record, "phase", f"{click['id']}-after") + f"-node-{node}"
    recordings = [
        trace(name, bookmark("Element", target, key="element"), source=name)
        for name in ("before", "after")
    ]
    url = trace_page(serve, compared(*recordings), before=record, after=record)
    user = open_page(browser, url)
    moment_row(user.locator("#before"), "Element").click()
    switch(user, "After")
    after = user.locator("#after")
    expect(after.locator(".lf-trace-tree")).to_have_attribute("open", "")
    expect(after.locator(f'[data-lf-datum="{target}"]')).to_be_visible()


def test_trace_initial_moment_uses_capture_order_and_skips_unavailable_targets(
    browser, serve
):
    record = recorded()
    record["streams"].insert(0, record["streams"][0] | {"id": "empty-stream"})
    for action in record["actions"]:
        for phase in action["phases"].values():
            phase["tree"] = None
    orphan = next(image for image in record["images"] if image["kind"] == "checkpoint")
    owner = next(one for one in record["actions"] if one["callId"] == orphan["callId"])
    owner["phases"][orphan["phase"]]["imageId"] = None
    frames = [image for image in record["images"] if image["kind"] == "frame"]
    earlier, later = sorted(frames, key=lambda image: image["timestamp"])[-2:]
    body = trace(
        "journey",
        bookmark("Missing capture", part(record, "image", "absent")),
        bookmark("Orphaned checkpoint", part(record, "image", orphan["id"])),
        bookmark("Later", part(record, "image", later["id"])),
        bookmark("Review begins", part(record, "image", earlier["id"])),
    )
    user = open_page(browser, trace_page(serve, body, recording=record))
    widget = user.locator("#journey")
    stream = widget.get_by_role("radio", name="Stream 2", exact=True)
    expect(stream).to_have_attribute("aria-checked", "true")
    expect(widget.locator(".lf-trace-picture")).to_have_attribute(
        "data-lf-datum", part(record, "image", earlier["id"])
    )
    for label in ("Missing capture", "Orphaned checkpoint"):
        expect(moment_row(widget, label)).to_be_disabled()
    expect(moment_row(widget, "Review begins")).to_have_attribute(
        "aria-current", "true"
    )
    expect(widget.locator(".lf-trace-tree .lf-trace-note")).to_have_text(
        "Nothing saved here."
    )
    switch(widget, "Stream 1")
    expect(widget.locator(".lf-trace-position")).to_have_text("No recorded points")
    expect(timeline_of(widget)).to_have_count(0)
    switch(widget, "Stream 2")
    expect(moment_row(widget, "Review begins")).to_have_attribute(
        "aria-current", "true"
    )
    timeline_of(widget).press("Home")
    expect(widget.locator(".lf-trace-action")).to_have_text(
        min(record["actions"], key=lambda action: action["startTime"])["title"]
    )
    expect(widget.locator(".lf-trace-phase")).to_have_text("Start")


HOLD_DECODE = """() => {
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


@pytest.mark.parametrize("hides", ["once-drawn", "while-decoding"])
def test_a_recording_the_page_hid_draws_when_shown(browser, serve, hides):
    url = trace_page(
        serve,
        '<input type="checkbox" id="show"><label for="show">Show recording</label>'
        f'<div id="tab">{trace("journey")}</div>',
        head="<style>#tab { display: none; } #show:checked ~ #tab { display: block; }"
        "</style>",
        recording=recorded(),
    )
    user = open_page(browser, url)
    widget = user.locator("#journey")
    picture = widget.locator(".lf-trace-picture")
    toggle = user.get_by_role("checkbox", name="Show recording", exact=True)
    expect(widget).to_be_hidden()
    expect(picture).to_have_count(0)
    if hides == "while-decoding":
        user.evaluate(HOLD_DECODE)
        toggle.check()
        user.wait_for_function("Boolean(window.finishDecode)")
        toggle.uncheck()
        expect(widget).to_be_hidden()
        user.evaluate("window.finishDecode()")
    else:
        toggle.check()
        wait_until_ready(user)
        expect(picture).to_be_visible()
        capture = picture.get_attribute("data-lf-datum")
        toggle.uncheck()
        wait_until_ready(user)
        resized(user, 390, 844)
    toggle.check()
    wait_until_ready(user)
    expect(picture).to_be_visible()
    if hides == "once-drawn":
        expect(picture).to_have_attribute("data-lf-datum", capture)
    expect_fitted(widget)
    assert user.evaluate("document.documentElement.scrollWidth <= innerWidth")


def test_a_recording_in_a_closed_disclosure_is_drawn_as_the_page_opens(browser, serve):
    """The user opens a page whose recordings are folded away. The page finishes loading,
    and the picture is there when they open the fold."""
    url = trace_page(
        serve,
        f"<details><summary>Recordings</summary>{compared(trace('a'), trace('b'))}</details>",
        recording=recorded(),
    )
    user = open_page(browser, url)
    user.get_by_text("Recordings", exact=True).click()
    expect(user.locator("#a .lf-trace-picture")).to_be_visible()
    expect_fitted(user.locator("#a"))


def test_a_decoding_picture_moves_nothing_under_it_on_a_phone(browser, serve):
    url = trace_page(
        serve,
        '<input type="checkbox" id="show"><label for="show">Show recording</label>'
        f'<div id="tab">{trace("journey")}</div><p id="after">Below</p>',
        head="<style>#tab { display: none; } #show:checked ~ #tab { display: block; }"
        "</style>",
        recording=recorded(),
    )
    context = browser.new_context(viewport={"width": 390, "height": 844})
    user = open_page(browser, url, context=context)
    user.evaluate(HOLD_DECODE)
    user.get_by_role("checkbox", name="Show recording", exact=True).check()
    user.wait_for_function("Boolean(window.finishDecode)")
    below = user.locator("#after")
    top = below.evaluate("node => node.getBoundingClientRect().top + scrollY")
    user.evaluate("window.finishDecode()")
    expect(user.locator("#journey .lf-trace-picture")).to_be_visible()
    wait_until_ready(user)
    assert below.evaluate("node => node.getBoundingClientRect().top + scrollY") == top


def test_the_input_an_image_shows_is_marked_on_it_and_on_the_timeline(browser, serve):
    user = open_page(browser, serve(named_source(GALLERY)))
    widget = user.locator("lf-trace")
    widget.locator(f".lf-trace-lane-input {WORDS}").filter(
        has_text="Click"
    ).first.click()
    expect(
        widget.locator(".lf-trace-lane-input .lf-trace-label > span[data-lf-current]")
    ).to_have_count(1)
    timeline_of(widget).focus()
    user.keyboard.press("Tab")
    user.keyboard.press("Shift+Tab")
    expect(timeline_of(widget)).to_be_focused()
    drawn = rings_drawn(user)
    assert drawn, "the timeline draws no focus mark"
    assert not (faults := ring_faults(drawn, "on the selected input")), faults
    point = widget.locator(".lf-trace-input-point")
    point.scroll_into_view_if_needed()
    point.evaluate("node => node.style.pointerEvents = 'auto'")
    hit = """node => {
      const r = node.getBoundingClientRect();
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      const {top} = node.closest('.lf-trace-image-viewport').getBoundingClientRect();
      return {seen: document.elementFromPoint(x, y) === node, out: r.bottom < top && y >= 0};
    }"""
    assert point.evaluate(hit) == {"seen": True, "out": False}
    actual = widget.get_by_role("button", name="Image at 100%", exact=True)
    fit = widget.get_by_role("button", name="Fit image", exact=True)
    expect(fit).to_have_attribute("aria-pressed", "true")
    actual.click()
    expect(actual).to_have_attribute("aria-pressed", "true")
    expect(widget.locator(".lf-trace-scale")).to_have_text("100%")
    canvas = widget.locator(".lf-trace-image-viewport")
    tab_onto(canvas)
    user.evaluate(
        "() => scrollBy(0, document.querySelector('lf-trace .lf-trace-image-viewport')"
        ".getBoundingClientRect().top - 160)"
    )
    for _ in range(20):
        canvas.press("ArrowUp")
        if point.evaluate(hit)["out"]:
            break
    assert point.evaluate(hit) == {"seen": False, "out": True}
    ring = current_location_ring(user)
    assert ring, "the canvas has no focus ring"
    assert not (faults := ring_faults([ring], "the panned trace canvas")), faults


def test_trace_comparison_shows_each_wrapped_recording_in_one_place(browser, serve):
    url = serve(named_source("playwright-paired-results"), packages=("playwright",))
    user = open_page(browser, url)
    pair = user.locator("lf-trace-compare")

    def shown():
        return pair.evaluate("""node => {
          const box = node.querySelector('figure[data-lf-view]:not([hidden])')
            .getBoundingClientRect();
          return [box.top, box.bottom - node.getBoundingClientRect().bottom];
        }""")

    top, foot = shown()
    switch(user, "After")
    expect(user.locator("#paired-after")).to_be_visible()
    wait_until_ready(user)
    assert [foot, *shown()] == pytest.approx([0, top, 0], abs=0.01)

    resized(user, 320, 520)
    user.locator("#paired-after .lf-trace-bookmark").click()
    wait_until_ready(user)
    controls = pair.locator(".lf-trace-compare-controls")
    before = user.get_by_role("radio", name="Before", exact=True)
    before.click()
    expect(user.locator("#paired-before")).to_be_visible()
    expect(before).to_be_focused()
    expect(controls).to_be_in_viewport()
    before.press("ArrowRight")
    expect(user.locator("#paired-after")).to_be_visible()
    expect(user.get_by_role("radio", name="After", exact=True)).to_be_focused()
    expect(controls).to_be_in_viewport()


def test_trace_render_check_restores_the_zoomed_time_window(browser, serve):
    context = browser.new_context(viewport={"width": 480, "height": 520})
    user = open_page(browser, serve(named_source(GALLERY)), context=context)
    widget = user.locator("lf-trace")
    for _ in range(3):
        press(widget, "Zoom in")
    rendered(user)

    def time_window():
        return widget.locator(RULER).evaluate_all(
            "nodes => nodes.map(node => [node.textContent, node.getBoundingClientRect().x])"
        )

    before = time_window()
    assert evaluate_probe(user, "clippedControls") == []
    assert time_window() == before
    width = widget.evaluate("""node => {
      const canvas = node.querySelector('.lf-trace-image');
      window.traceFits = [];
      window.traceSize = new ResizeObserver(() => {
        const image = node.querySelector('.lf-trace-picture');
        const scale = Math.min(canvas.clientWidth / image.naturalWidth,
          canvas.clientHeight / image.naturalHeight);
        traceFits.push([canvas.clientWidth, image.naturalWidth * scale,
          image.getBoundingClientRect().width]);
      });
      traceSize.observe(canvas);
      return canvas.clientWidth;
    }""")
    resized(user, 390, 520)
    fits = user.evaluate("() => { traceSize.disconnect(); return traceFits; }")
    assert any(canvas < width for canvas, _, _ in fits), fits
    assert all(abs(expected - actual) <= 2 for _, expected, actual in fits), fits


def test_a_comment_on_a_hidden_recording_s_capture_shows_that_recording_at_it(
    browser, serve
):
    record = recorded()
    image = next(image for image in record["images"] if image["kind"] == "checkpoint")
    key = part(record, "image", image["id"])
    url = trace_page(serve, compared(trace("before"), trace("after")), recording=record)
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
    switch(user, "After")
    timeline_of(after).press("End")
    expect(after.locator(f'img[data-lf-datum="{key}"]')).to_have_count(0)
    switch(user, "Before")
    expect(after).to_be_hidden()
    user.locator("h1").click()
    user.keyboard.press("t")
    expect(user.get_by_role("radio", name="After", exact=True)).to_have_attribute(
        "aria-checked", "true"
    )
    expect(after.locator(f'img[data-lf-datum="{key}"]')).to_be_visible()


def recording_names(page):
    return page.locator("lf-trace-compare lf-trace").evaluate_all(
        "traces => traces.map((trace) => getComputedStyle(trace, '::before').content)"
    )


def test_paper_and_an_exported_file_show_every_recording_by_name(
    browser, serve, tmp_path
):
    url = trace_page(
        serve,
        compared(
            '<lf-trace id="before" source="recording"></lf-trace>',
            '<figure><lf-trace id="after" label="After the fix" source="recording">'
            "</lf-trace><figcaption>With the fix.</figcaption></figure>",
        ),
    )
    live = open_page(browser, url)
    expect(live.get_by_role("radio")).to_have_text(["recording", "After the fix"])
    assert recording_names(live) == ["none", "none"]
    expect(live.locator("#after")).to_be_hidden()
    live.emulate_media(media="print")
    layout = live.locator("lf-trace").evaluate_all(
        "traces => traces.map(trace => getComputedStyle(trace).flexDirection)"
    )
    assert layout == ["column", "column"]
    expect(live.locator("#after")).to_be_visible()
    expect(live.locator(".lf-trace-compare-controls")).to_be_hidden()
    assert recording_names(live) == ['"recording"', '"After the fix"']

    out = tmp_path / "comparison.html"
    exporting_model.cmd_export(serve.page_dir, out, None)
    page = browser.new_context(java_script_enabled=False).new_page()
    page.goto(out.as_uri(), wait_until="load")
    for name in ("before", "after"):
        expect(page.locator(f"#{name}")).to_be_visible()
    assert recording_names(page) == ['"recording"', '"After the fix"']
    expect(page.locator(".lf-trace-compare-controls")).to_have_count(0)


def test_a_capture_replaces_the_last_without_a_blank_frame(browser, serve):
    record = recorded()
    frames = [image for image in record["images"] if image["kind"] == "frame"]
    target = part(record, "image", frames[-1]["id"])
    user = browser.new_page()
    held = []
    armed = False

    def gate(route):
        if armed and route.request.url.endswith(frames[-1]["url"]):
            held.append(route)
        else:
            route.continue_()

    user.route("**/media/**", gate)
    user.goto(serve(named_source(GALLERY)))
    wait_until_ready(user)
    widget = user.locator("lf-trace")
    picture = widget.locator(".lf-trace-picture")
    images = widget.locator(".lf-trace-images")
    position = widget.locator(".lf-trace-position")
    press(widget, "Image at 100%")
    widget.locator(".lf-trace-image-viewport").press("ArrowUp")
    before, view = picture.get_attribute("data-lf-datum"), image_view(widget)
    user.evaluate("""() => {
      window.shown = [];
      window.watching = true;
      const sample = () => {
        const host = document.querySelector('.lf-trace-images');
        shown.push([host.getBoundingClientRect().height,
          ...[...host.querySelectorAll('img')]
            .filter(i => i.complete && i.getBoundingClientRect().width > 0)
            .map(i => i.dataset.lfDatum)].join());
        if (watching) requestAnimationFrame(sample);
      };
      sample();
    }""")
    armed = True
    moment_row(widget, "Last filmstrip image").click()
    holding(user, held, 1, "the next captured image")
    expect(images).to_have_attribute("aria-busy", "true")
    there = said(record, frames[-1]["timestamp"])
    expect(position).to_have_text(there)
    details = widget.get_by_role("group", name="Selected point details")
    details.scroll_into_view_if_needed()
    details.hover()
    user.mouse.wheel(0, 100)
    details.press("End")
    press(widget, "Zoom in")
    expect(position).to_have_text(there)
    expect(picture).to_have_attribute("data-lf-datum", before)
    press(widget, "Previous capture")
    expect(images).not_to_have_attribute("aria-busy", "true")
    armed = False
    for route in held:
        route.continue_()
    rendered(user)
    expect(picture).not_to_have_attribute("data-lf-datum", target)
    moment_row(widget, "Last filmstrip image").click()
    expect(picture).to_have_attribute("data-lf-datum", target)
    rendered(user)
    after = image_view(widget)
    assert after == pytest.approx(view, abs=1)
    shown = user.evaluate("() => { watching = false; return shown; }")
    assert len(shown) >= 2
    assert all(frame.count(",") == 1 for frame in shown), shown
    assert len({frame.split(",")[0] for frame in shown}) == 1, shown
