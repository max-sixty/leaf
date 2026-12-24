"""An external Playwright journey becomes commentable evidence in Leaf."""

import importlib.util
import json
import re
import time
from pathlib import Path

import pytest
from browser.threads import open_panel_thread
from in_page import commands_ran, landing
from playwright.sync_api import expect
from render_harness import (
    PREVIEW,
    held_frames,
    holding,
    leaf_page,
    open_page,
    resized,
    scroll_settled,
    sending,
    told,
)

from leaf.log import event_log as events_model
from leaf.pages import exporting as exporting_model
from leaf.records import page_data as page_data_model
from leaf.source.render_probes import SERVED_TIMEOUT_MS, rendered, wait_until_ready
from leaf_dev.browser import devtools
from leaf_dev.example_data import named_source
from leaf_dev.page_fixtures import example_media

ROOT = Path(__file__).resolve().parents[2]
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


def imported(browser, serve, tmp_path, act, *, pngs=True, **viewport):
    context = browser.new_context(viewport=viewport)
    context.tracing.start(
        screenshots=True, snapshots=True, screen_snapshots=pngs, aria_snapshots=True
    )
    act(context.new_page())
    archive = tmp_path / "trace.zip"
    context.tracing.stop(path=archive)
    context.close()
    script = ROOT / "packages/playwright/scripts/import_trace.py"
    spec = importlib.util.spec_from_file_location("trace_import", script)
    assert spec and spec.loader
    importer = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(importer)
    return importer.import_trace(
        archive,
        page=serve.page_dir,
        launcher=ROOT / "bin/leaf",
        viewer_url="https://trace.example/release/",
    )


def empty_player(serve):
    return serve(
        leaf_page("Journey", f"<h1>Journey</h1>{trace('journey')}"),
        packages=("playwright",),
    )


def finger(page, *path):
    cdp = devtools(page)

    def touch(kind, *points):
        cdp.send(
            "Input.dispatchTouchEvent",
            {"type": kind, "touchPoints": [{"x": x, "y": y} for x, y in points]},
        )

    touch("touchStart", path[0])
    for point in path[1:]:
        touch("touchMove", point)
    touch("touchEnd")
    cdp.detach()


def centre(locator):
    box = locator.bounding_box()
    return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2


def play_to_its_end(widget):
    page = widget.page
    play = widget.get_by_role("button", name="Play", exact=True)
    with held_frames(page) as step:
        play.click()
        expect(widget.get_by_role("button", name="Pause", exact=True)).to_be_visible()
        deadline = time.monotonic() + SERVED_TIMEOUT_MS / 1000
        while not play.is_visible():
            assert time.monotonic() < deadline, "playback never reached its end"
            step(10)
    rendered(page)


def hold_clock(page):
    page.clock.install(time=0)
    page.clock.pause_at(1)


def time_window(widget):
    return widget.locator(RULER).evaluate_all(
        "nodes => nodes.map(node => [node.textContent, node.getBoundingClientRect().x])"
    )


def visible_times(widget):
    return widget.locator(RULER).evaluate_all("""nodes => nodes.filter(node => {
      const {left} = node.getBoundingClientRect();
      const rail = node.closest('.lf-trace-scroller').getBoundingClientRect();
      return left >= rail.left && left < rail.right;
    }).map(node => Number.parseFloat(node.textContent))""")


def test_trace_comments_restore_an_exact_image_and_duplicate_named_element(
    browser, serve, tmp_path
):

    def journey(capture):
        sections = "".join(
            f"<section><h2>{name}</h2><button "
            "onclick=\"this.nextElementSibling.textContent='Done'\">Review</button>"
            "<output>Pending</output></section>"
            for name in ("Docs", "API")
        )
        capture.set_content(f"<h1>Release</h1>{sections}")
        capture.set_viewport_size({"width": 390, "height": 520})
        for index in range(2):
            capture.get_by_role("button", name="Review").nth(index).click()
        capture.context.new_page().set_content("<h1>Another recorded page</h1>")

    url = empty_player(serve)
    directory = serve.page_dir
    record = imported(browser, serve, tmp_path, journey, width=390, height=293)
    page_data_model.cmd_data_set(directory, "recording", record)
    user = open_page(browser, url)
    resized(user, 1440, 900)
    widget = user.locator("#journey")
    picture = widget.locator(".lf-trace-picture")
    position = widget.locator(".lf-trace-position")
    phase = widget.locator(".lf-trace-phase")
    expect(widget.get_by_role("link", name="Open in Playwright")).to_have_attribute(
        "href", record["viewerUrl"]
    )
    assert picture.bounding_box()["width"] <= 390
    scopes = widget.get_by_role("radiogroup", name="Recording scope")
    expect(scopes.get_by_role("radio")).to_have_text(["All pages", "Page 1", "Page 2"])
    timeline = timeline_of(widget)
    timeline.press("Home")
    expect(widget.locator(".lf-trace-action")).to_have_text(
        min(record["actions"], key=lambda action: action["startTime"])["title"]
    )
    expect(widget.locator(".lf-trace-caption")).to_contain_text(
        "First capture after this point"
    )
    whole = scopes.get_by_role("radio", name="All pages", exact=True)
    whole.focus()
    whole.press("ArrowRight")
    page_one = scopes.get_by_role("radio", name="Page 1", exact=True)
    expect(page_one).to_be_focused()
    expect(page_one).to_have_attribute("aria-checked", "true")

    first_page = record["pages"][0]["id"]
    points = sorted(
        [
            (stop_time(record, saved), part(record, "phase", f"{action['id']}-{name}"))
            for action in record["actions"]
            for name, saved in action["phases"].items()
            if saved["pageId"] == first_page
        ]
        + [
            (image["timestamp"], part(record, "image", image["id"]))
            for image in record["images"]
            if image["kind"] == "frame" and image["pageId"] == first_page
        ]
    )
    timeline.press("Home")
    viewport = widget.locator(".lf-trace-image-viewport")
    boxes = []
    for index, (at, datum) in enumerate(points):
        if index:
            timeline.press("ArrowRight")
        expect(position).to_have_text(said(record, at))
        expect(widget.locator(f'[data-lf-datum="{datum}"]')).to_be_visible()
        rendered(user)
        boxes.append(viewport.bounding_box())
        if picture.count():
            expect_fitted(widget)
    assert all(box == pytest.approx(boxes[0], abs=1) for box in boxes), boxes

    action = next(one for one in record["actions"] if one["pageId"] == first_page)
    after = part(record, "phase", f"{action['id']}-after")
    navigate_to(widget, after)
    elapsed = position.inner_text()
    for ask in ("click", "Enter", "Space", "ArrowRight"):
        onward = widget.get_by_role("button", name="Next capture", exact=True)
        (
            onward.click()
            if ask == "click"
            else (timeline if ask == "ArrowRight" else onward).press(ask)
        )
        expect(position).to_have_text(
            said(record, points[[datum for _, datum in points].index(after) + 1][0])
        )
        press(widget, "Previous capture")
        expect(position).to_have_text(elapsed)
    widget.locator(".lf-trace-tree summary").click()
    rendered(user)
    node = widget.locator(".lf-trace-node").filter(has_text="button · Review").nth(1)
    element = node.get_attribute("data-lf-datum")
    node.click(modifiers=["Alt"])
    editor = user.locator(".lf-response-control")
    expect(editor).to_be_visible()
    user.keyboard.insert_text("The API review button needs explanation.")
    press(widget, "Next capture")
    user.keyboard.press("Escape")
    user.keyboard.press("g")
    user.keyboard.press("i")
    with sending(user, "a comment on the saved API control"):
        user.keyboard.press("Enter")
    comments = [
        event
        for event in events_model.read_events(directory)
        if event["kind"] == "comment"
    ]
    assert comments[0]["anchor"]["part"] == element
    user.keyboard.press("Escape")
    switch(widget, "Page 2")
    user.keyboard.press("t")
    expect(page_one).to_have_attribute("aria-checked", "true")
    expect(widget.locator(f'[data-lf-datum="{element}"]')).to_be_visible()
    expect(phase).to_have_text("After checkpoint")
    expect(position).to_have_text(elapsed)
    user.keyboard.press("Escape")

    frame = next(datum for _, datum in points if "-image-" in datum)
    timeline.press("Home")
    for _ in range([datum for _, datum in points].index(frame)):
        timeline.press("ArrowRight")
    expect(picture).to_have_attribute("data-lf-datum", frame)
    picture.click(modifiers=["Alt"])
    expect(editor).to_be_visible()
    user.keyboard.insert_text("This exact captured frame.")
    with sending(user, "a comment on the original frame"):
        user.keyboard.press("Enter")
    user.keyboard.press("Escape")
    timeline.press("End")
    expect(picture).not_to_have_attribute("data-lf-datum", frame)
    user.keyboard.press("t")
    expect(widget.locator(f'[data-lf-datum="{element}"]')).to_be_visible()
    user.keyboard.press("t")
    expect(picture).to_have_attribute("data-lf-datum", frame)
    user.keyboard.press("Shift+t")
    expect(user.locator(".lf-margin-preview")).to_contain_text("needs explanation")
    expect(widget.locator(f'[data-lf-datum="{element}"]')).to_be_visible()
    expect(phase).to_have_text("After checkpoint")
    user.keyboard.press("t")
    expect(picture).to_have_attribute("data-lf-datum", frame)

    unknown = [stream | {"monotonicTime": None} for stream in record["streams"]]
    page_data_model.cmd_data_set(directory, "recording", record | {"streams": unknown})
    told(user)
    expect(
        widget.get_by_text("Times start at the first captured event")
    ).to_be_visible()
    expect(picture).to_have_attribute("data-lf-datum", frame)
    user.keyboard.press("Escape")

    picture.scroll_into_view_if_needed()
    box = picture.bounding_box()
    user.mouse.move(box["x"] + box["width"] * 0.3, box["y"] + box["height"] * 0.3)
    user.keyboard.press("w")
    expect(user.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    user.mouse.down()
    user.mouse.move(
        box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.5, steps=8
    )
    user.mouse.up()
    expect(user.locator(".lf-drawing-pending")).to_have_count(1)
    for width, height in ((1440, 900), (390, 844)):
        resized(user, width, height)
        rendered(user)
        shares = user.evaluate("""() => {
          const mark = document.querySelector('.lf-drawing-pending').getBoundingClientRect();
          const image = document.querySelector('.lf-trace-picture').getBoundingClientRect();
          return [(mark.x - image.x) / image.width, (mark.y - image.y) / image.height,
            mark.width / image.width, mark.height / image.height];
        }""")
        assert shares == pytest.approx([0.3, 0.3, 0.2, 0.2], abs=0.01)
    user.keyboard.insert_text("Keep this mark on this exact image.")
    with sending(user, "an image drawing comment"):
        user.keyboard.press("ControlOrMeta+Enter")
    drawing = events_model.read_events(directory)[-1]
    assert drawing["kind"] == "comment" and drawing["drawing"]
    assert drawing["anchor"]["part"] == frame
    posted = user.locator(f'.lf-drawing-posted[data-lf-thread="{drawing["id"]}"]')
    expect(posted).to_have_count(1)
    user.keyboard.press("Escape")
    timeline.press("End")
    expect(posted).to_have_count(0)
    open_panel_thread(user, drawing["id"])
    user.get_by_role("button", name="Show on page", exact=True).click()
    expect(picture).to_have_attribute("data-lf-datum", frame)
    expect(posted).to_have_count(1)
    user.keyboard.press("Escape")
    assert user.evaluate("document.documentElement.scrollWidth <= innerWidth")
    next_box = widget.get_by_role(
        "button", name="Next capture", exact=True
    ).bounding_box()
    assert next_box["height"] == pytest.approx(44, abs=0.5)
    user.close()

    page_data_model.cmd_data_set(directory, "recording", record)
    exported = tmp_path / "recording.html"
    exporting_model.cmd_export(directory, exported, None, runtime=True)
    offline = browser.new_page()
    offline.goto(exported.as_uri(), wait_until="load")
    wait_until_ready(offline)
    expect(offline.locator(".lf-trace-picture")).to_have_js_property(
        "naturalWidth", 390
    )

    broken = browser.new_page()
    broken.route(
        "**/media/**",
        lambda route: route.fulfill(
            status=200, content_type="image/png", body="invalid captured pixels"
        ),
    )
    broken.goto(url)
    wait_until_ready(broken)
    expect(broken.get_by_text("Image couldn’t load")).to_be_visible()
    expect(broken.locator(".lf-trace-picture")).to_have_count(0)
    press(broken.locator("#journey"), "Previous capture")
    rendered(broken)


def test_trace_opens_on_evidence_and_keeps_stops_that_hold_none(
    browser, serve, tmp_path
):

    def journey(capture):
        capture.goto("data:text/html,<h1>Recorded completion</h1><button>Go</button>")

    url = empty_player(serve)
    record = imported(
        browser, serve, tmp_path, journey, pngs=False, width=390, height=520
    )
    navigation = next(one for one in record["actions"] if "goto" in one["title"])
    before, after = (navigation["phases"][name] for name in ("before", "after"))
    assert not before["imageId"] and not before["tree"]["nodes"]
    assert after["tree"]["nodes"]

    pages = []

    def opened(**changes):
        for page in pages:
            page.close()
        page_data_model.cmd_data_set(serve.page_dir, "recording", record | changes)
        pages[:] = [open_page(browser, url)]
        return pages[0].locator("#journey")

    widget = opened()
    position = widget.locator(".lf-trace-position")
    phase = widget.locator(".lf-trace-phase")
    nodes = widget.locator(".lf-trace-node")
    expect(widget.get_by_role("radiogroup")).to_have_count(0)
    expect(position).to_have_text(said(record, stop_time(record, after)))
    expect(phase).to_have_text("After checkpoint")
    widget.locator(".lf-trace-tree summary").click()
    expect(nodes.filter(has_text="Recorded completion")).to_be_visible()
    height = widget.locator(".lf-trace-images").bounding_box()["height"]
    navigate_to(widget, part(record, "phase", f"{navigation['id']}-before"))
    expect(position).to_have_text(said(record, stop_time(record, before)))
    expect(nodes).to_have_count(0)
    rendered(widget.page)
    assert widget.locator(".lf-trace-images").bounding_box()["height"] == pytest.approx(
        height, abs=1
    )

    frames = sorted(
        (image for image in record["images"] if image["kind"] == "frame"),
        key=lambda image: image["timestamp"],
    )
    assert frames, "the import holds no filmstrip image"
    widget = opened(actions=[], images=frames)
    expect(widget.locator(".lf-trace-caption")).to_contain_text("Captured frame")
    expect(widget.locator(".lf-trace-picture")).to_have_attribute(
        "data-lf-datum", part(record, "image", frames[0]["id"])
    )

    call = min(record["actions"], key=lambda action: action["startTime"])
    second = record["streams"][0] | {"id": "second", "monotonicTime": 100000}
    late = {"id": "second-call", "stream": "second", "startTime": 100015}
    widget = opened(
        streams=[record["streams"][0], second],
        pages=[],
        actions=[call, call | late | {"endTime": 100030}],
        images=[],
    )
    position = widget.locator(".lf-trace-position")
    expect(widget.get_by_role("radio")).to_have_text(["Stream 1", "Stream 2"])
    expect(widget.locator(".lf-trace-phase")).to_have_text("Start")
    expect(widget.get_by_text("No image yet")).to_be_visible()
    press(widget, "Next capture")
    expect(widget.locator(".lf-trace-phase")).to_have_text("Completion")
    first = said(record, call["endTime"])
    expect(position).to_have_text(first)
    switch(widget, "Stream 2")
    expect(position).to_have_text("0.015 s")
    press(widget, "Next capture")
    expect(position).to_have_text("0.030 s")
    switch(widget, "Stream 1")
    expect(position).to_have_text(first)


def test_trace_moments_jump_to_exact_evidence_in_page_flow(browser, serve):
    record = recorded()
    clicks = [action for action in record["actions"] if action["input"]]
    url = serve(named_source(GALLERY))
    user = open_page(browser, url)
    widget = user.locator("lf-trace")

    def expect_after(root, action):
        expect(root.locator(".lf-trace-action")).to_have_text(action["title"])
        expect(root.locator(".lf-trace-phase")).to_have_text("After checkpoint")
        expect(root.locator(".lf-trace-position")).to_have_text(
            said(record, stop_time(record, action["phases"]["after"]))
        )
        scroll_settled(root.page)
        viewport = root.locator(".lf-trace-image-viewport")
        expect(viewport).to_be_in_viewport(ratio=0.75)
        assert viewport.bounding_box()["height"] >= 180

    scroll = user.evaluate("scrollY")
    widget.locator(f".lf-trace-lane-moments {WORDS}").first.click()
    expect_after(widget, clicks[0])
    assert user.evaluate("scrollY") == scroll
    moment_row(widget, "API reviewed").focus()
    user.keyboard.press("Enter")
    expect_after(widget, clicks[1])
    moment_row(widget, "Last filmstrip image").click()
    frame = [image for image in record["images"] if image["kind"] == "frame"][-1]
    expect(widget.locator(".lf-trace-picture")).to_have_attribute(
        "data-lf-datum", part(record, "image", frame["id"])
    )
    expect(widget.locator(".lf-trace-position")).to_have_text(
        said(record, frame["timestamp"])
    )
    with user.expect_popup() as opened:
        widget.get_by_role("link", name="Open full-size image").click()
    opened.value.wait_for_load_state("load")
    expect(opened.value.locator("img")).to_have_js_property(
        "naturalWidth", frame["width"]
    )

    context = browser.new_context(
        viewport={"width": 390, "height": 720}, has_touch=True
    )
    phone = open_page(browser, url, context=context)
    commands_ran.record(phone)
    moment_row(phone.locator("lf-trace"), "API reviewed").tap()
    expect_after(phone.locator("lf-trace"), clicks[1])
    assert commands_ran.said(phone) == [["trace.moment-2", None]]
    phone.set_viewport_size({"width": 480, "height": 520})
    moment_row(phone.locator("lf-trace"), "Documentation reviewed").tap()
    expect_after(phone.locator("lf-trace"), clicks[0])
    assert phone.evaluate("document.documentElement.scrollWidth <= innerWidth")


@pytest.mark.parametrize("touch", [False, True], ids=["mouse", "finger"])
def test_trace_playback_stops_for_what_the_user_does_on_the_recording(
    browser, serve, touch
):
    context = browser.new_context(
        viewport={"width": 390 if touch else 1440, "height": 900},
        has_touch=touch,
        is_mobile=touch,
    )
    user = open_page(browser, serve(named_source(GALLERY)), context=context)
    widget = user.locator("lf-trace")
    timeline = timeline_of(widget)
    position = widget.locator(".lf-trace-position")
    pixels = widget.locator(".lf-trace-image-viewport")
    play = widget.get_by_role("button", name="Play", exact=True)
    pause = widget.get_by_role("button", name="Pause", exact=True)
    act = (lambda target: target.tap()) if touch else (lambda target: target.click())
    timeline.press("End")
    end = position.inner_text()
    timeline.press("Home")
    beginning = position.inner_text()
    hold_clock(user)
    act(play)
    expect(pause).to_be_visible()
    user.clock.run_for(900)
    expect(position).not_to_have_text(beginning)
    act(pause)
    expect(play).to_be_visible()
    held = position.inner_text()
    user.clock.run_for(3000)
    expect(position).to_have_text(held)

    act(play)
    if not touch:
        for key in ("a", "Escape", "PageDown", "Tab"):
            pause.press(key)
            expect(pause).to_have_count(1)
        shown = widget.locator(".lf-trace-picture").get_attribute("data-lf-datum")
        pixels.focus()
        for _ in range(40):
            user.clock.run_for(50)
            user.wait_for_timeout(20)
        expect(widget.locator(".lf-trace-picture")).not_to_have_attribute(
            "data-lf-datum", shown
        )
        expect(pixels).to_be_focused()
        user.evaluate("scrollTo(0, 0)")
        pixels.press("Space")
        user.wait_for_function("scrollY > 0")
        timeline.press("Home")
        act(play)
    pixels.scroll_into_view_if_needed()
    x, y = centre(pixels)
    before = user.evaluate("scrollY")
    if touch:
        finger(
            user, (x, y), (x + 3, y - 1), *((x, y - up) for up in range(40, 361, 40))
        )
    else:
        user.mouse.move(x, y)
        user.mouse.wheel(0, 450)
    user.wait_for_function("before => scrollY > before", arg=before)
    expect(pause).to_have_count(1)
    if touch:
        timeline.evaluate("""node => scrollTo({
          top: scrollY + node.getBoundingClientRect().top - 150, behavior: 'instant' })""")
        rail = widget.locator(".lf-trace-scroller").bounding_box()
        x, y = rail["x"] + rail["width"] - 30, rail["y"] + 20
        before = user.evaluate("scrollY")
        assert before > 0
        finger(user, (x, y), (x + 9, y), *((x, y + by) for by in range(40, 301, 40)))
        user.wait_for_function("before => scrollY < before", arg=before)
        expect(pause).to_have_count(1)
    pixels.scroll_into_view_if_needed()
    act(pixels)
    expect(play).to_be_visible()

    if not touch:
        details = widget.get_by_role("group", name="Selected point details")
        details.scroll_into_view_if_needed()
        for read in (
            lambda: (details.hover(), user.mouse.wheel(0, 100)),
            lambda: details.press("End"),
        ):
            timeline.press("Home")
            play.click()
            expect(pause).to_be_visible()
            read()
            expect(play).to_be_visible()

    timeline.press("Home")
    act(play)
    user.clock.run_for(900)
    act(widget.get_by_role("button", name="Next capture", exact=True))
    expect(play).to_be_visible()
    user.clock.resume()
    timeline.press("Home")
    timeline.scroll_into_view_if_needed()
    x, y = centre(widget.locator(".lf-trace-playhead-handle"))
    rail = widget.locator(".lf-trace-scroller").bounding_box()
    path = [(x + (rail["width"] * 0.6) * step / 10, y) for step in range(11)]
    if touch:
        finger(user, *path)
    else:
        user.mouse.move(*path[0])
        user.mouse.down()
        user.mouse.move(*path[-1], steps=10)
        user.mouse.up()
    expect(position).not_to_have_text(beginning)
    expect(play).to_be_visible()
    play.click()
    expect(position).to_have_text(end)
    expect(play).to_be_visible()

    timeline.press("Home")
    user.clock.pause_at(user.evaluate("Date.now() / 1000") + 1)
    act(play)
    user.clock.run_for(900)
    pause.press("w")
    expect(pause).to_be_visible()
    pixels.scroll_into_view_if_needed()
    if touch:
        finger(user, centre(pixels))
    else:
        user.mouse.move(*centre(pixels))
        user.mouse.down()
        user.mouse.up()
    expect(play).to_be_visible()
    user.clock.resume()


@pytest.mark.parametrize("width", [1440, 390])
def test_trace_inspection_survives_playback_gaps_and_scope_changes(
    browser, serve, width
):
    record = recorded()
    first_page = record["pages"][0]
    record["pages"].append(first_page | {"id": "second-page", "pageId": "page@second"})
    loaded = next(action for action in record["actions"] if action["phases"])
    loaded["phases"]["before"]["imageId"] = None
    url = trace_page(serve, trace("journey"), recording=record)
    context = browser.new_context(viewport={"width": width, "height": 900})
    user = open_page(browser, url, context=context)
    widget = user.locator("#journey")
    timeline = timeline_of(widget)
    timeline.press("End")
    for _ in range(3):
        press(widget, "Zoom image in")
        press(widget, "Zoom in")
    viewport = widget.locator(".lf-trace-image-viewport")
    viewport.press("ArrowLeft")
    viewport.press("ArrowUp")
    rendered(user)
    user.evaluate("""() => {
      window.watching = true;
      window.samples = [];
      const w = document.querySelector('#journey');
      const at = (node, box) => node.getBoundingClientRect().top - box.top;
      window.view = () => {
        const canvas = w.querySelector('.lf-trace-image');
        const image = w.querySelector('.lf-trace-picture').getBoundingClientRect();
        const box = canvas.getBoundingClientRect();
        return [image.width, image.x - box.x, image.y - box.y]
          .map(length => length / canvas.clientWidth);
      };
      const span = () => {
        const track = w.querySelector('.lf-trace-track').clientWidth;
        return track / w.querySelector('.lf-trace-scroller').clientWidth;
      };
      window.sample = () => {
        const details = w.querySelector('.lf-trace-metadata');
        const box = details.getBoundingClientRect();
        const phase = details.querySelector('.lf-trace-phase');
        samples.push({view: view(), span: span(), height: box.height,
          tree: at(details.querySelector('.lf-trace-tree'), box) + details.scrollTop,
          phase: phase && [phase.dataset.lfDatum, at(phase, box) + details.scrollTop]});
        if (watching) requestAnimationFrame(sample);
      };
    }""")
    before = user.evaluate("view()")
    assert before[0] > 1.4
    user.evaluate("sample()")
    play_to_its_end(widget)
    samples = user.evaluate("() => { watching = false; return samples; }")
    for sample in samples:
        assert sample["view"] == pytest.approx(before, abs=0.003)
        for key in ("span", "height", "tree"):
            assert sample[key] == pytest.approx(samples[0][key], abs=1), key
    phases = dict(sample["phase"] for sample in samples if sample["phase"])
    assert len(phases) > 1
    assert max(phases.values()) - min(phases.values()) <= 1, phases

    rail = widget.locator(".lf-trace-scroller").bounding_box()
    user.mouse.move(rail["x"] + rail["width"] * 0.6, rail["y"] + 12)
    user.mouse.wheel(-150, 0)
    rendered(user)
    panned = time_window(widget)
    switch(widget, "Page 2")
    switch(widget, "All pages")
    rendered(user)
    assert user.evaluate("view()") == pytest.approx(before, abs=0.003)
    assert time_window(widget) == [
        [text, pytest.approx(x, abs=1)] for text, x in panned
    ]
    timeline.press("Home")
    rendered(user)
    line = widget.locator(".lf-trace-playhead").bounding_box()
    assert rail["x"] <= line["x"] <= rail["x"] + rail["width"]
    timeline.press("End")
    for size in ((width, 650), (500 if width == 390 else 1000, 900)):
        resized(user, *size)
        assert user.evaluate("view()") == pytest.approx(before, abs=0.003)
    press(widget, "Fit image")
    rendered(user)
    expect_fitted(widget)


def test_trace_zoom_and_pan_stay_within_the_fitted_recording(browser, serve):
    user = open_page(browser, serve(named_source(GALLERY)))
    widget = user.locator("lf-trace")
    rail = widget.locator(".lf-trace-scroller")
    position = widget.locator(".lf-trace-position")
    zoom_out = widget.get_by_role("button", name="Zoom out", exact=True)
    whole = widget.get_by_role("button", name="Whole recording", exact=True)

    def wheel(x, y, control=False):
        rail.scroll_into_view_if_needed()
        user.mouse.move(*centre(rail))
        if control:
            user.keyboard.down("Control")
        user.mouse.wheel(x, y)
        if control:
            user.keyboard.up("Control")
        rendered(user)

    for width in (1440, 390):
        resized(user, width, 900)
        rendered(user)
        expect(whole).to_be_disabled()
        overview = visible_times(widget)
        assert len(overview) > 1 and min(overview) == 0
        press(widget, "Zoom in")
        rendered(user)
        detail = visible_times(widget)
        assert max(detail) - min(detail) < max(overview) - min(overview)
        selection = position.inner_text()
        panned = set()
        for across in (200, -150):
            wheel(across, 0)
            panned.add(tuple(visible_times(widget)))
        assert len(panned) == 2, "sideways wheel input pans the window"
        expect(position).to_have_text(selection)
        kept = visible_times(widget)
        resized(user, width - 40, 900)
        resized(user, width, 900)
        assert visible_times(widget) == kept
        zoom_out.click()
        rendered(user)
        expect(zoom_out).to_be_disabled()
        assert visible_times(widget) == overview
        for _ in range(8):
            press(widget, "Zoom in")
            rendered(user)
        close = widget.locator(RULER).all_text_contents()
        assert len(close) == len(set(close)), "close labels say different times"
        press(widget, "Whole recording")
        rendered(user)
        wheel(0, -500, control=True)
        assert visible_times(widget) != overview
        wheel(0, 10000, control=True)
        assert visible_times(widget) == overview


def test_trace_dense_moments_keep_the_axis_usable_and_page_scoped(browser, serve):
    record = recorded()
    record["pages"].append(
        record["pages"][0] | {"id": "second-page", "pageId": "page@second"}
    )
    stops = [
        (part(record, "phase", f"{action['id']}-{name}"), stop_time(record, phase))
        for action in record["actions"]
        for name, phase in action["phases"].items()
    ]
    frame = [image for image in record["images"] if image["kind"] == "frame"][-1]
    frame_target = part(record, "image", frame["id"])
    chosen = [stops[index % len(stops)] for index in range(19)]
    chosen.append((frame_target, frame["timestamp"]))
    label = "Review condition {}: inspect the documentation and API evidence at length"
    setup = next(action for action in record["actions"] if not action["phases"])
    body = trace(
        "journey",
        *(
            bookmark(label.format(chr(65 + index)), target)
            for index, (target, _) in enumerate(chosen)
        ),
        bookmark("Setup complete", part(record, "phase", f"{setup['id']}-end")),
    )
    url = trace_page(serve, body, recording=record)
    user = open_page(browser, url)
    resized(user, 1440, 900)
    widget = user.locator("#journey")
    rows = widget.locator(".lf-trace-bookmark")
    numbers = rows.locator(".lf-trace-moment-number")

    def marks():
        rendered(user)
        reading = widget.evaluate("""node => {
          const lane = node.querySelector('.lf-trace-track > .lf-trace-lane-moments').getBoundingClientRect();
          const track = node.querySelector('.lf-trace-track').getBoundingClientRect();
          const all = [...node.querySelectorAll(
            '.lf-trace-moment-pin, .lf-trace-bar, .lf-trace-capture')];
          return {height: node.querySelector('.lf-trace-timeline').clientHeight,
            // A mark's left edge is its time, 12 px in from the track's ends.
            off: Math.max(...all.map(mark => {
              const at = Number(mark.style.getPropertyValue('--lf-axis-at'));
              return Math.abs(track.left + 20 + at * (track.width - 40)
                - mark.getBoundingClientRect().left);
            })),
            inside: all.filter(mark => mark.matches('.lf-trace-moment-pin')).every(mark => {
              const {top, bottom} = mark.getBoundingClientRect();
              return top >= lane.top && bottom <= lane.bottom;
            })};
        }""")
        assert reading["inside"] and reading["off"] <= 1.5, reading
        assert user.evaluate("document.documentElement.scrollWidth <= innerWidth")
        return reading["height"]

    expect(numbers).to_have_text([str(number) for number in range(1, 22)])
    top = widget.locator(".lf-trace-stage").evaluate(
        "node => node.getBoundingClientRect().top + scrollY"
    )
    switch(widget, "Page 1")
    height = marks()
    expect(numbers).to_have_text([str(number) for number in range(2, 22)])
    expect(rows.locator(".lf-trace-moment-time")).to_have_text(
        [said(record, at) for at in sorted(at for _, at in chosen)]
    )
    moment_row(widget, label.format("T")).click()
    expect(widget.locator(".lf-trace-picture")).to_have_attribute(
        "data-lf-datum", frame_target
    )
    press(widget, "Zoom in")
    press(widget, "Zoom in")
    assert marks() == height
    before = widget.locator(".lf-trace-position").inner_text()
    switch(widget, "All pages")
    moment_row(widget, "Setup complete").click()
    expect(widget.locator(".lf-trace-phase")).to_have_text("Completion")
    expect(widget.locator(".lf-trace-caption")).to_contain_text(
        "First capture after this point"
    )
    switch(widget, "Page 1")
    expect(widget.locator(".lf-trace-position")).to_have_text(before)
    assert widget.locator(".lf-trace-stage").evaluate(
        "node => node.getBoundingClientRect().top + scrollY"
    ) == pytest.approx(top, abs=0.01)
    timeline = timeline_of(widget)
    for width in (390, 320):
        timeline.press("ArrowLeft")
        resized(user, width, 844)
        expect(timeline).to_be_focused()
        marks()


def test_trace_moments_and_playhead_stay_on_the_scale_at_its_ends(browser, serve):
    record = recorded()
    setup = min(record["actions"], key=lambda action: action["startTime"])
    start = setup["startTime"]
    calls = [
        setup,
        setup | {"id": "near", "startTime": start + 1, "endTime": start + 2},
        setup | {"id": "last", "startTime": setup["endTime"], "endTime": None},
    ]
    record |= {
        "streams": [stream | {"monotonicTime": start} for stream in record["streams"]],
        "pages": [],
        "actions": calls,
        "images": [],
    }
    marks = [
        bookmark(f"Boundary {index}", part(record, "phase", f"{call['id']}-start"))
        for index, call in enumerate(calls)
    ]
    body = (
        trace("journey", *marks)
        + '<lf-sample id="quoted" label="Recording example">'
        + trace("example", *marks)
        + "</lf-sample>"
    )
    user = open_page(browser, trace_page(serve, body, recording=record))
    widget = user.locator("#journey")
    expect(widget.locator(RULER).first).to_have_text("0 s")
    for width in (1440, 390):
        resized(user, width, 900)
        for index, call in enumerate(calls):
            moment_row(widget, f"Boundary {index}").click()
            expect(widget.locator(".lf-trace-position")).to_have_text(
                said(record, call["startTime"])
            )
            rendered(user)
            boxes = widget.evaluate("""node => {
              const box = (selector) => [...node.querySelectorAll(selector)]
                .map(one => one.getBoundingClientRect().toJSON());
              const handle = node.querySelector('.lf-trace-playhead-handle');
              const mark = getComputedStyle(handle, '::after');
              return {rail: box('.lf-trace-scroller')[0], line: box('.lf-trace-playhead')[0],
                handle: box('.lf-trace-playhead-handle')[0],
                on: [...box('.lf-trace-moment-pin'), ...box('.lf-trace-playhead')],
                mark: handle.getBoundingClientRect().top + parseFloat(mark.top),
                words: [...node.querySelectorAll('.lf-axis-tick[data-lf-major]')].map(one => {
                  const words = document.createRange();
                  words.selectNodeContents(one);
                  return words.getBoundingClientRect().bottom;
                })};
            }""")
            rail = boxes["rail"]
            assert all(
                rail["left"] <= box["left"] and box["right"] <= rail["right"] + 0.5
                for box in boxes["on"]
            ), boxes
            assert boxes["handle"]["x"] + boxes["handle"]["width"] / 2 == pytest.approx(
                boxes["line"]["x"] + 1, abs=0.5
            )
            assert max(boxes["words"]) <= boxes["mark"] + 0.5, boxes
    quoted = user.locator("#example")
    expect(timeline_of(quoted)).to_have_js_property("tabIndex", -1)
    position = quoted.locator(".lf-trace-position").inner_text()
    quoted.locator(f".lf-trace-lane-moments {WORDS}").last.click()
    expect(quoted.locator(".lf-trace-position")).to_have_text(position)
    expect(quoted.locator(".lf-trace-bookmark:enabled")).to_have_count(0)


def test_the_image_says_which_input_it_shows_and_where_it_landed(browser, serve):
    record = recorded()
    first, second = (action for action in record["actions"] if action["input"])
    user = open_page(browser, serve(named_source(GALLERY)))
    widget = user.locator("lf-trace")
    badge = widget.locator(".lf-trace-input-badge")
    point = widget.locator(".lf-trace-input-point")

    def lands(action):
        spot, image = widget.evaluate("""widget => ['.lf-trace-input-point',
          '.lf-trace-picture'].map(one =>
            widget.querySelector(one).getBoundingClientRect().toJSON())""")
        scale = image["width"] / action["input"]["viewport"]["width"]
        for axis, size in (("x", "width"), ("y", "height")):
            assert spot[axis] + spot[size] / 2 == pytest.approx(
                image[axis] + action["input"]["point"][axis] * scale, abs=1
            )

    navigate_to(widget, part(record, "phase", f"{first['id']}-action"))
    expect(badge).to_have_text("next: Click")
    lands(first)
    navigate_to(widget, part(record, "phase", f"{first['id']}-after"))
    expect(badge).to_have_text("after Click")

    sent = first["phases"]["action"]["timestamp"]
    ruler = widget.locator(".lf-trace-ruler").bounding_box()
    left, right = (
        widget.locator(
            f'.lf-trace-input-bar[data-lf-id="{action["id"]}"]'
        ).bounding_box()["x"]
        for action in (first, second)
    )
    scale = (right - left) / (second["startTime"] - first["startTime"])
    for at, words in (
        ((first["startTime"] + sent) / 2, None),
        (
            (stop_time(record, first["phases"]["after"]) + second["startTime"]) / 2,
            "after",
        ),
    ):
        user.mouse.click(left + (at - first["startTime"]) * scale, ruler["y"] + 8)
        rendered(user)
        stands = float(widget.locator(".lf-trace-position").inner_text()[:-2]) * 1000
        assert stands == pytest.approx(
            at - record["streams"][0]["monotonicTime"], abs=4
        )
        if words:
            expect(badge).to_have_text(f"{words} Click")
            expect(point).to_be_visible()
        else:
            expect(badge).to_have_count(0)
            expect(point).to_have_count(0)

    hold_clock(user)
    press(widget, "Play")
    user.clock.run_for(100)
    expect(badge).to_have_text("Click")
    press(widget, "Pause")
    user.clock.resume()
    moment_row(widget, "Last filmstrip image").click()
    rendered(user)
    frame = [image for image in record["images"] if image["kind"] == "frame"][-1]
    viewport = second["input"]["viewport"]
    assert (
        frame["height"] / frame["width"] < viewport["height"] / viewport["width"] - 0.05
    )
    lands(second)


def test_the_saved_elements_stay_through_a_frame_and_open_only_when_asked(
    browser, serve
):
    user = open_page(browser, serve(named_source(GALLERY)))
    widget = user.locator("lf-trace")
    details = widget.locator(".lf-trace-tree")
    summary = details.locator("summary")
    summary.focus()
    user.keyboard.press("Enter")
    expect(details).to_have_attribute("open", "")
    moment_row(widget, "Last filmstrip image").click()
    expect(widget.locator(".lf-trace-phase")).to_have_count(0)
    assert widget.locator(".lf-trace-node").count() > 0
    details.hover()
    user.mouse.wheel(0, 400)
    user.wait_for_function("document.querySelector('lf-trace details').scrollTop > 0")
    rendered(user)
    press(widget, "First capture")
    rendered(user)
    expect(details).to_have_attribute("open", "")
    summary.click()
    rendered(user)
    expect(details).not_to_have_attribute("open", "")
    expect(widget.locator(".lf-trace-caption")).to_contain_text(
        "First capture after this point"
    )


def test_trace_results_can_be_read_and_compared_on_a_phone(browser, serve):
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True
    )
    page = open_page(browser, serve(named_source("review-a-fix")), context=context)
    for recording, label in [("before", "Before the fix"), ("after", "After the fix")]:
        page.get_by_role("radio", name=label, exact=True).tap()
        image = page.locator(f"#fix-{recording} .lf-trace-image-viewport")
        if recording == "after":
            expect(image).to_be_in_viewport(ratio=1)
        moment = page.locator(f"#fix-{recording} .lf-trace-bookmark").last
        moment.scroll_into_view_if_needed()
        assert moment.evaluate("""row => {
          const box = row.getBoundingClientRect();
          const words = document.createRange();
          words.selectNodeContents(row.querySelector('.lf-row-main'));
          return [...words.getClientRects()].every(r => r.left >= box.left &&
            r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom);
        }""")
        moment.tap()
        expect(image).to_be_in_viewport(ratio=1)
        expect(page.locator(".lf-trace-compare-controls")).to_be_in_viewport(ratio=1)
    page.get_by_role("radio", name="After the fix", exact=True).press("Tab")
    start = page.locator("#fix-after").get_by_role(
        "button", name="First capture", exact=True
    )
    expect(start).to_be_focused()
    scroll_settled(page)
    chooser = page.locator(".lf-trace-compare-controls").bounding_box()
    assert start.bounding_box()["y"] >= chooser["y"] + chooser["height"]


@pytest.mark.parametrize("motion", ["no-preference", "reduce"])
def test_trace_moment_lands_its_saved_element_over_the_trees_reading(
    browser, serve, motion
):
    user, widget, _ = scrolled_closed_tree(browser, serve, motion)
    moment_row(widget, "Saved element").click()
    row, seen = landed_row(user)
    assert seen, row
    user.set_viewport_size({"width": 1280, "height": 900})
    rendered(user)
    widget.locator(".lf-trace-tree").evaluate(
        "tree => { tree.scrollTop = 0;"
        " scrollBy(0, tree.getBoundingClientRect().top - 120); }"
    )
    rendered(user)
    moment_row(widget, "Saved element").evaluate("button => button.click()")
    row, seen = landed_row(user)
    assert seen, row


def test_trace_overview_shows_every_row_and_preserves_page_scrolling(browser, serve):
    url = serve(named_source(GALLERY))
    for width, height in ((1440, 600), (480, 520)):
        context = browser.new_context(viewport={"width": width, "height": height})
        user = open_page(browser, url, context=context)
        widget = user.locator("lf-trace")
        timeline = timeline_of(widget)
        timeline.evaluate("node => node.scrollIntoView({block: 'start'})")
        rendered(user)
        hidden, marks = widget.evaluate("""widget => {
          const marks = [...widget.querySelectorAll('.lf-trace-track [data-lf-pick]:not(.lf-trace-label > span)')];
          const rail = widget.querySelector('.lf-trace-scroller');
          const c = rail.getBoundingClientRect();
          return [marks.filter(mark => {
            const r = mark.getBoundingClientRect();
            const hit = document.elementFromPoint(r.x + Math.min(r.width / 2, 3),
              r.y + r.height / 2)?.closest('[data-lf-pick]');
            return !(r.top >= c.top && r.bottom <= c.bottom && r.left >= c.left
              && r.right <= c.right + 0.5 && hit?.dataset.lfPick === mark.dataset.lfPick);
          }).map(mark => mark.className), marks.length];
        }""")
        assert marks and hidden == []
        assert widget.locator(".lf-trace-scroller").evaluate(
            "node => node.scrollHeight <= node.clientHeight"
            " && node.scrollWidth <= node.clientWidth"
        )
        before = user.evaluate("scrollY")
        timeline.hover()
        user.mouse.wheel(0, 300)
        user.wait_for_function("before => scrollY >= before + 250", arg=before)
        rendered(user)
        window = time_window(widget)
        for _ in range(4):
            timeline.press("ArrowRight")
            rendered(user)
            assert time_window(widget) == window


def test_trace_comparison_prepaint_shows_only_its_opening_recording(browser, serve):
    url = serve(named_source("playwright-paired-results"), packages=("playwright",))
    user = browser.new_page()
    held = []
    user.route("**/widgets/lf-trace-compare.js", lambda route: held.append(route))
    user.goto(url, wait_until="commit")
    pair = user.locator("lf-trace-compare")
    holding(user, held, 1, "comparison module")
    figures = pair.locator(":scope > figure")
    expect(figures).to_have_count(2)
    expect(figures.first).to_be_visible()
    expect(figures.last).to_be_hidden()
    expect(user.locator("#paired-before")).to_be_visible()
    user.unroute("**/widgets/lf-trace-compare.js")
    for route in held:
        route.continue_()
    wait_until_ready(user)
    expect(pair.locator(".lf-trace-compare-controls")).to_be_visible()
    expect(figures.last).to_be_hidden()
    switch(user, "After")
    caption = user.locator("figure:has(#paired-after) figcaption")
    expect(caption).to_be_visible()
    expect(user.locator("#paired-before")).to_be_hidden()
    wait_until_ready(user)
    user.reload()
    wait_until_ready(user)
    expect(caption).to_be_visible()
    expect(user.locator("#paired-before")).to_be_hidden()
    switch(user, "Before")
    expect(caption).to_be_hidden()


def test_trace_images_stand_at_their_own_capture_times(browser, serve):
    record = recorded()
    calls = [action for action in record["actions"] if not action["input"]]
    calls[0]["endTime"] = calls[1]["startTime"] + 100
    url = trace_page(serve, trace("journey"), recording=record)
    user = open_page(browser, url)
    widget = user.locator("#journey")
    rows = "nodes => nodes.map(node => Math.round(node.getBoundingClientRect().top))"
    bars = widget.locator(".lf-trace-call-bar")
    first = bars.evaluate_all(rows)
    assert len(set(first)) == 2, first
    images = sorted(image["timestamp"] for image in record["images"])
    origin = record["streams"][0]["monotonicTime"]
    ruler = widget.locator(".lf-trace-ruler").bounding_box()
    said_so = 0
    for fraction in (0.65, 0.72, 0.8, 0.87, 0.95):
        user.mouse.click(ruler["x"] + ruler["width"] * fraction, ruler["y"] + 8)
        rendered(user)
        at = float(widget.locator(".lf-trace-position").inner_text()[:-2])
        latest = max(
            image for image in images if (image - origin) / 1000 <= at + 0.0005
        )
        words = widget.locator(".lf-trace-selection").inner_text()
        said_so += words == f"Image from {said(record, latest)}"
        assert words in ("", f"Image from {said(record, latest)}"), (at, words)
    assert said_so, "no press stood between two captures"
    assert bars.evaluate_all(rows) == first


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_timeline_marks_say_their_words_beside_them_inside_the_window(
    request, serve, engine
):
    browser = request.getfixturevalue(engine)
    url = trace_page(serve, trace("journey"), recording=recorded())
    page = open_page(browser, url)
    widget = page.locator("#journey")
    timeline = timeline_of(widget)
    tooltip = page.locator(PREVIEW)
    for width, zoom in ((1400, False), (320, False), (320, True)):
        resized(page, width, 900)
        timeline.scroll_into_view_if_needed()
        if zoom:
            press(widget, "Zoom in")
            rendered(page)
        marks = timeline.locator(".lf-trace-bar")
        shown = marks.evaluate_all("""nodes => nodes.map((node, index) => {
          const box = node.getBoundingClientRect();
          const rail = node.closest('.lf-trace-scroller').getBoundingClientRect();
          return [box.left, index, box.left >= rail.left && box.right <= rail.right];
        }).filter(([, , whole]) => whole).sort((a, b) => a[0] - b[0]).map(([, at]) => at)""")
        assert shown
        for index in (shown[0], shown[-1]):
            marks.nth(index).hover()
            expect(tooltip).to_be_visible()
            rendered(page)
            tip, box = tooltip.bounding_box(), marks.nth(index).bounding_box()
            assert tip["x"] >= 0 and tip["x"] + tip["width"] <= width
            assert (
                tip["y"] >= box["y"] + box["height"]
                or tip["y"] + tip["height"] <= box["y"]
            ), (tip, box)
            expect(tooltip).to_have_css("pointer-events", "none")
            expect(tooltip).to_contain_text(" s")
            away = (
                box["x"] + box["width"] + 12
                if width == 1400 and index == shown[-1]
                else 0
            )
            # In one step, since a mark passed on the way would show its own words.
            page.mouse.move(away, box["y"] + 2)
            expect(tooltip).to_be_hidden()


def test_trace_pointer_drag_pans_and_touch_pinch_zooms_without_jump(browser, serve):
    url = serve(named_source(GALLERY))
    user = open_page(browser, url)
    widget = user.locator("lf-trace")
    widget.locator(f".lf-trace-lane-input {WORDS}").filter(
        has_text="Click"
    ).first.click()
    picture = widget.locator(".lf-trace-picture")
    point = widget.locator(".lf-trace-input-point")
    picture.scroll_into_view_if_needed()
    rendered(user)
    before, mark = image_view(widget), point.bounding_box()
    x, y = centre(picture)
    user.mouse.move(x, y)
    user.mouse.down()
    user.mouse.move(x + 60, y + 40, steps=6)
    user.mouse.up()
    rendered(user)
    after, moved = image_view(widget), point.bounding_box()
    assert after == pytest.approx(
        {"x": before["x"] + 60, "y": before["y"] + 40, "width": before["width"]}, abs=2
    )
    assert [moved["x"], moved["y"]] == pytest.approx(
        [mark["x"] + 60, mark["y"] + 40], abs=2
    )

    edge = widget.locator(".lf-trace-image").bounding_box()
    user.mouse.move(edge["x"] + 1, y)
    user.mouse.down()
    user.mouse.move(edge["x"] - 1, y)
    user.mouse.up()
    user.mouse.move(edge["x"] + 60, y, steps=4)
    rendered(user)
    assert image_view(widget) == after

    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    phone = open_page(browser, url, context=context)
    picture = phone.locator(".lf-trace-picture")
    picture.scroll_into_view_if_needed()
    rendered(phone)
    first = picture.bounding_box()
    x = first["x"] + first["width"] * 0.4
    y = first["y"] + first["height"] * 0.5
    cdp = devtools(phone)

    def touch(kind, *points):
        cdp.send(
            "Input.dispatchTouchEvent",
            {
                "type": kind,
                "touchPoints": [{"x": x, "y": y, "id": id} for id, x, y in points],
            },
        )

    for half in (40, 50, 60, 70, 80):
        kind = "touchStart" if half == 40 else "touchMove"
        touch(kind, (1, x - half, y), (2, x + half, y))
    rendered(phone)
    pinched = picture.bounding_box()
    assert pinched["width"] == pytest.approx(first["width"] * 2, rel=0.05)
    assert pinched["x"] + 0.4 * pinched["width"] == pytest.approx(x, abs=3)
    assert pinched["y"] + 0.5 * pinched["height"] == pytest.approx(y, abs=3)
    touch("touchEnd", (2, x + 80, y))
    for step in range(1, 4):
        touch("touchMove", (1, x - 80 + step * 8, y + step * 6))
    touch("touchEnd")
    rendered(phone)
    panned = picture.bounding_box()
    assert [panned[key] for key in ("x", "y", "width")] == pytest.approx(
        [pinched["x"] + 24, pinched["y"] + 18, pinched["width"]], abs=3
    )
