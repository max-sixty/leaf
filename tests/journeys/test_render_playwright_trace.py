"""An external Playwright journey becomes commentable evidence in Leaf."""

import importlib.util
import json
import re
import time
from functools import partial
from html import escape
from itertools import pairwise
from pathlib import Path
from urllib.parse import urljoin

import pytest
from browser.test_render_playwright_trace import (
    ROOT,
    navigate_at,
    navigate_to_phase,
    stop_time,
    trace_id,
)
from browser.threads import open_panel_thread
from in_page import commands_ran, landing
from playwright.sync_api import expect
from render_harness import (
    held_frames,
    holding,
    leaf_page,
    open_page,
    resized,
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


def said_by_marks(scope):
    """Write what each timeline mark under `scope` says when pointed at (`data-lf-tip`)
    into its `data-test-tip`, its name and each line of detail on a line of its own, so a
    locator can find a mark by its words."""
    scope.evaluate(
        """(scope) => {
          for (const mark of scope.querySelectorAll('[data-lf-tip]')) {
            const said = JSON.parse(mark.dataset.lfTip).join('\\n');
            if (mark.dataset.testTip !== said) mark.dataset.testTip = said;
          }
        }"""
    )


def expect_after_checkpoint(root, seconds):
    """The playhead stands on an After checkpoint: the point's details name it and the
    toolbar says its time, each once (lf-trace.js, labels at rest)."""
    expect(root.locator(".lf-trace-phase")).to_have_text("After checkpoint")
    expect(root.locator(".lf-trace-position")).to_have_text(f"{seconds:.3f} s")


def expect_moment(root, number, label=None):
    """The playhead stands on a saved moment, which its row in Moments says by being
    the current one (lf-trace.js, labels at rest)."""
    name = f"Moment {number} · " + (f"{re.escape(label)} · " if label else "")
    expect(
        root.locator('.lf-trace-bookmark[aria-current="true"]')
    ).to_have_accessible_name(re.compile(f"^{name}"))


def played_through(widget, press):
    """Play the recording from `press`, a press on Play, to its end on held frames
    (`held_frames`), then wait for the page to render.

    Playback keeps time by `performance.now()`. On a host that draws few frames,
    real-time playback steps over the gaps between captures, and can end before
    Playwright sees it start. Held, each frame moves the clock one frame's length on,
    however long the host takes to draw it, so playback stands on the same points on
    every host."""
    page = widget.page
    play = widget.get_by_role("button", name="Play", exact=True)
    with held_frames(page) as step:
        press()
        expect(widget.get_by_role("button", name="Pause", exact=True)).to_be_visible()
        deadline = time.monotonic() + SERVED_TIMEOUT_MS / 1000
        while not play.is_visible():
            assert time.monotonic() < deadline, "playback never reached its end"
            step(10)
    rendered(page)


def test_trace_comments_restore_an_exact_image_and_duplicate_named_element(
    browser, serve, tmp_path
):
    """Capture and review are independent; a draft keeps its original evidence."""
    url = serve(
        leaf_page(
            "Release journey",
            '<h1>Release review</h1><lf-trace id="journey" source="release-trace"></lf-trace>',
        ),
        packages=("playwright",),
    )
    directory = serve.page_dir
    # A native recording can change viewport size. Exercise that captured extent
    # explicitly instead of assuming every checkpoint and frame has the same shape.
    context = browser.new_context(viewport={"width": 390, "height": 293})
    context.tracing.start(
        screenshots=True, snapshots=True, screen_snapshots=True, aria_snapshots=True
    )
    capture = context.new_page()
    capture.set_content(
        "<h1>Release</h1><section><h2>Docs</h2>"
        "<button onclick=\"this.nextElementSibling.textContent='Done'\">Review</button>"
        "<output>Pending</output></section><section><h2>API</h2>"
        "<button onclick=\"this.nextElementSibling.textContent='Done'\">Review</button>"
        "<output>Pending</output></section>"
    )
    capture.set_viewport_size({"width": 390, "height": 520})
    capture.get_by_role("button", name="Review").nth(0).click()
    capture.get_by_role("button", name="Review").nth(1).click()
    second_capture = context.new_page()
    second_capture.set_content("<h1>Another recorded page</h1>")
    archive = tmp_path / "trace.zip"
    context.tracing.stop(path=archive)
    context.close()

    script = ROOT / "packages/playwright/scripts/import_trace.py"
    spec = importlib.util.spec_from_file_location("trace_import", script)
    assert spec is not None
    importer = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(importer)
    record = importer.import_trace(
        archive,
        page=directory,
        launcher=ROOT / "bin/leaf",
        viewer_url="https://trace.example/release/",
    )
    page_data_model.cmd_data_set(directory, "release-trace", record)
    user = open_page(browser, url)
    resized(user, 1440, 900)
    widget = user.locator("#journey")
    expect(widget.get_by_role("link", name="Open in Playwright")).to_have_attribute(
        "href", record["viewerUrl"]
    )
    # A portrait recording retains its native extent on desktop rather than
    # enlarging one heading beyond the evidence viewport.
    raster = widget.locator(".lf-trace-picture")
    expect(raster).to_have_attribute("width", "390")
    assert raster.bounding_box()["width"] <= 390
    # A recording overview contains context calls and both browser pages.
    # Only actual pages are filters; context calls never become a fake page.
    sources = widget.get_by_role("radiogroup", name="Recording scope")
    expect(sources).to_be_visible()
    overview = widget.get_by_role("radio", name="All pages", exact=True)
    page_source = widget.get_by_role("radio", name="Page 1", exact=True)
    second_page_source = widget.get_by_role("radio", name="Page 2", exact=True)
    expect(overview).to_have_attribute("aria-checked", "true")
    expect(widget.get_by_role("radio")).to_have_count(3)
    timeline = widget.locator(".lf-trace-timeline")
    timeline.focus()
    timeline.press("Home")
    context_call = min(record["actions"], key=lambda action: action["startTime"])
    assert context_call["pageId"] is None
    expect(widget.locator(".lf-trace-action")).to_have_text(context_call["title"])
    expect(widget.locator(".lf-trace-caption")).to_contain_text(
        "First capture after this point"
    )
    overview.focus()
    overview.press("ArrowRight")
    expect(page_source).to_be_focused()
    expect(page_source).to_have_attribute("aria-checked", "true")
    page_source.press("ArrowRight")
    expect(second_page_source).to_be_focused()
    expect(second_page_source).to_have_attribute("aria-checked", "true")
    expect(
        widget.locator(".lf-trace-node").filter(has_text="Another recorded page")
    ).to_have_count(1)
    page_source.click()
    expect(page_source).to_have_attribute("aria-checked", "true")
    expect(raster).to_have_attribute("width", "390")
    # The index keeps native driver times, while the review shows the elapsed
    # stream clock used by Playwright's viewer for this same captured checkpoint.
    first_page = record["pages"][0]
    action = next(
        action for action in record["actions"] if action["pageId"] == first_page["id"]
    )
    checkpoints = sorted(
        [
            (stop_time(record, checkpoint), candidate, name)
            for candidate in record["actions"]
            for name, checkpoint in candidate["phases"].items()
            if checkpoint["pageId"] == first_page["id"]
        ],
        key=lambda point: point[0],
    )
    timeline = widget.locator(".lf-trace-timeline")
    expect(
        widget.get_by_role("group", name="Recording timeline", exact=True)
    ).to_be_visible()

    # Navigation walks the native checkpoints rather than calls whose phase
    # has to be selected separately. Choose After for the saved-element comment.
    after_index = next(
        index
        for index, (_, candidate, name) in enumerate(checkpoints)
        if candidate["id"] == action["id"] and name == "after"
    )
    navigate_to_phase(
        timeline,
        trace_id(record["archive"]["sha256"], "phase", f"{action['id']}-after"),
    )
    # Each activation advances exactly once in the complete capture chronology.
    next_button = widget.get_by_role("button", name="Next capture", exact=True)
    previous_button = widget.get_by_role("button", name="Previous capture", exact=True)
    selected_time = widget.locator(".lf-trace-position").inner_text()
    next_button.click()
    following_time = widget.locator(".lf-trace-position").inner_text()
    previous_button.click()
    for activation in ("click", "Enter", "Space", "ArrowRight"):
        if activation == "click":
            next_button.click()
        elif activation == "ArrowRight":
            timeline.focus()
            user.keyboard.press(activation)
        else:
            next_button.focus()
            user.keyboard.press(activation)
        expect(widget.locator(".lf-trace-position")).to_have_text(following_time)
        previous_button.click()
        expect(widget.locator(".lf-trace-position")).to_have_text(selected_time)
    # Each source retains its own checkpoint in the composed viewer.
    second_page_source.click()
    expect(second_page_source).to_have_attribute("aria-checked", "true")
    page_source.click()
    expect(widget.locator(".lf-trace-position")).to_have_text(
        f"{((checkpoints[after_index][0]) - record['streams'][0]['monotonicTime']) / 1000:.3f} s"
    )
    phase = action["phases"]["after"]
    image = next(image for image in record["images"] if image["id"] == phase["imageId"])
    stream = next(
        stream for stream in record["streams"] if stream["id"] == action["stream"]
    )
    # This real capture supplies the context's start clock, before any API call
    # or image. It is the viewer's origin; do not derive expected output from
    # the widget's display helper.
    origin = stream["monotonicTime"]
    assert origin is not None
    # The checkpoint stands at its image's capture time, which only the toolbar says;
    # the image's caption and the point's details don't repeat it.
    elapsed = f"{(image['timestamp'] - origin) / 1000:.3f} s"
    assert stop_time(record, phase) == image["timestamp"]
    expect(widget.locator(".lf-trace-position")).to_have_text(elapsed)
    expect(widget.locator(".lf-trace-caption")).not_to_contain_text(elapsed)
    expect(widget.locator(".lf-trace-phase")).to_have_text("After checkpoint")
    # The basis every reader assumes goes unsaid; only a departure from it is.
    expect(widget.locator(".lf-trace-clock")).to_be_hidden()
    widget.locator(".lf-trace-tree summary").click()
    rendered(user)
    nodes = widget.locator(".lf-trace-node").filter(has_text="button · Review")
    expect(nodes).to_have_count(2)
    second = nodes.nth(1)
    target = second.get_attribute("data-lf-datum")
    second.click(modifiers=["Alt"])
    editor = user.locator(".lf-response-control")
    expect(editor).to_be_visible()
    user.keyboard.insert_text("The API review button needs explanation.")
    widget.get_by_role("button", name="Next capture", exact=True).click()
    user.keyboard.press("Escape")
    user.keyboard.press("g")
    user.keyboard.press("i")
    with sending(user, "a comment on the saved API control"):
        user.keyboard.press("Enter")
    comment = next(
        e for e in events_model.read_events(directory) if e["kind"] == "comment"
    )
    assert comment["anchor"]["part"] == target
    user.keyboard.press("Escape")
    second_page_source.click()
    user.keyboard.press("t")
    expect(page_source).to_have_attribute("aria-checked", "true")
    expect(widget.locator(f'[data-lf-datum="{target}"]')).to_be_visible()
    expect(widget.locator(".lf-trace-phase")).to_have_text("After checkpoint")
    expect(widget.locator(".lf-trace-position")).to_have_text(elapsed)
    user.keyboard.press("Escape")

    points = [
        (time, "phase", candidate["id"], name) for time, candidate, name in checkpoints
    ]
    frames = [
        frame
        for frame in record["images"]
        if frame["kind"] == "frame" and frame["pageId"] == first_page["id"]
    ]
    assert frames, (
        "The native trace must supply intermediate images for this regression"
    )
    points.extend((frame["timestamp"], "image", frame["id"], None) for frame in frames)
    points.sort(key=lambda point: point[0])

    timeline_control = widget.get_by_role(
        "group", name="Recording timeline", exact=True
    )
    timeline_control.focus()
    expect(timeline_control).to_be_focused()
    user.keyboard.press("Home")
    # Native range arrows walk both types of evidence in one chronology; each
    # commentable coordinate must be the exact recorded checkpoint or image.
    archive_id = record["archive"]["sha256"]
    navigate_at(timeline, 0)
    viewport_rect = None
    for index, (timestamp, kind, identity, name) in enumerate(points):
        if index:
            user.keyboard.press("ArrowRight")
        expect(widget.locator(".lf-trace-position")).to_have_text(
            f"{((timestamp) - record['streams'][0]['monotonicTime']) / 1000:.3f} s"
        )
        coordinate = trace_id(archive_id, kind, identity)
        if kind == "phase":
            coordinate += f"-{name}"
        expect(widget.locator(f'[data-lf-datum="{coordinate}"]')).to_be_visible()
        # The timeline replaces evidence, not the viewport it is read in.
        # Checkpoint metadata and its absence on a frame must not carry the image.
        rendered(user)
        viewport = widget.locator(".lf-trace-image-viewport")
        rect = viewport.bounding_box()
        rect["y"] -= widget.locator(".lf-trace-body").bounding_box()["y"]
        if viewport_rect is None:
            viewport_rect = rect
        assert all(abs(rect[key] - viewport_rect[key]) <= 1 for key in rect), (
            index,
            kind,
            rect,
            viewport_rect,
        )
        raster = widget.locator(".lf-trace-picture")
        if raster.count():
            # Each original fits and centers inside the retained canvas. Native
            # startup/resize captures may have different proportions and pixel sizes.
            assert raster.evaluate("""image => {
                const canvas = image.closest('.lf-trace-canvas');
                const frame = canvas.getBoundingClientRect();
                const actual = image.getBoundingClientRect();
                const width = image.naturalWidth;
                const height = image.naturalHeight;
                const scale = Math.min(canvas.clientWidth / width, canvas.clientHeight / height);
                const expected = {
                    width: width * scale, height: height * scale,
                    x: frame.x + canvas.clientLeft + (canvas.clientWidth - width * scale) / 2,
                    y: frame.y + canvas.clientTop + (canvas.clientHeight - height * scale) / 2,
                };
                return Object.entries(expected).every(([key, value]) => Math.abs(actual[key] - value) <= 1);
            }"""), (index, kind, raster.bounding_box())
    frame_index = next(
        index for index, point in enumerate(points) if point[1] == "image"
    )
    navigate_at(timeline, frame_index)
    image = widget.locator(".lf-trace-picture")
    captured = image.get_attribute("data-lf-datum")
    image.click(modifiers=["Alt"])
    expect(editor).to_be_visible()
    user.keyboard.insert_text("This exact captured frame.")
    with sending(user, "a comment on the original frame"):
        user.keyboard.press("Enter")
    user.keyboard.press("Escape")
    timeline_control = widget.get_by_role(
        "group", name="Recording timeline", exact=True
    )
    timeline_control.focus()
    expect(timeline_control).to_be_focused()
    user.keyboard.press("End")
    expect(widget.locator(f'[data-lf-datum="{captured}"]')).to_have_count(0)
    # Focusing the timeline while on the frame accompanied the first thread (whose
    # node is off-screen on the trace); stepping on from it restores the frame's thread.
    user.keyboard.press("t")
    expect(widget.locator(f'[data-lf-datum="{target}"]')).to_be_visible()
    user.keyboard.press("t")
    expect(widget.locator(f'[data-lf-datum="{captured}"]')).to_be_visible()
    # Following the frame restores its original capture; a node comment returns
    # to the checkpoint that owns its saved tree.
    user.keyboard.press("Escape")
    body = widget.locator(".lf-trace-body")
    # The pointer goes where the body already shows, as a user's does: `hover` would
    # first scroll the body by Chromium's reveal rule, a scroll no user makes.
    shown = body.bounding_box()
    window = user.viewport_size["height"]
    user.mouse.move(
        shown["x"] + shown["width"] / 2,
        (max(shown["y"], 0) + min(shown["y"] + shown["height"], window)) / 2,
    )
    user.mouse.wheel(0, 80)
    rendered(user)
    assert body.evaluate("node => node.scrollHeight <= node.clientHeight + 1")
    expect(body).to_have_js_property("scrollTop", 0)
    # Wheeling leaves the remembered walk position. The walk enters the trace's
    # first thread; each step to the other thread restores the evidence it was
    # written on. Each commented part has its own margin entry, so the walk
    # crosses entries rather than stepping inside one card.
    card = user.locator(".lf-margin-preview")
    user.keyboard.press("t")
    expect(card).to_contain_text("The API review button needs explanation.")
    expect(widget.locator(f'[data-lf-datum="{target}"]')).to_be_visible()
    user.keyboard.press("t")
    expect(card).to_contain_text("This exact captured frame.")
    expect(widget.locator(f'[data-lf-datum="{captured}"]')).to_be_visible()
    user.keyboard.press("Shift+t")
    expect(card).to_contain_text("The API review button needs explanation.")
    expect(widget.locator(f'[data-lf-datum="{target}"]')).to_be_visible()
    expect(widget.locator(".lf-trace-phase")).to_have_text("After checkpoint")
    user.keyboard.press("t")
    expect(card).to_contain_text("This exact captured frame.")
    expect(widget.locator(f'[data-lf-datum="{captured}"]')).to_be_visible()

    # A replacement of the index for the same recording preserves local navigation.
    page_data_model.cmd_data_set(
        directory,
        "release-trace",
        record | {"viewerUrl": "https://trace.example/updated/"},
    )
    told(user)
    expect(widget.locator(f'[data-lf-datum="{captured}"]')).to_be_visible()
    # A trace stream without its context start exposes that its clock begins
    # at the first saved event, rather than claiming the recording's start.
    page_data_model.cmd_data_set(
        directory,
        "release-trace",
        record
        | {
            "streams": [
                stream | {"monotonicTime": None} for stream in record["streams"]
            ]
        },
    )
    told(user)
    expect(widget.locator(".lf-trace-clock")).to_be_visible()
    expect(widget.locator(".lf-trace-clock")).to_have_text(
        "Times are elapsed from the first captured event"
    )
    expect(widget.locator(f'[data-lf-datum="{captured}"]')).to_be_visible()
    user.keyboard.press("Escape")
    # Ink belongs to the image pixels, not its full-width figure and caption.
    raster.scroll_into_view_if_needed()
    box = raster.bounding_box()
    user.mouse.move(box["x"] + box["width"] * 0.3, box["y"] + box["height"] * 0.3)
    user.keyboard.press("w")
    expect(user.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    user.mouse.down()
    user.mouse.move(
        box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.5, steps=8
    )
    user.mouse.up()
    expect(user.locator(".lf-drawing-pending")).to_have_count(1)

    def ink_shares():
        rendered(user)
        return user.evaluate(
            """() => {
              const mark = document.querySelector('.lf-drawing-pending').getBoundingClientRect();
              const image = document.querySelector('.lf-trace-picture').getBoundingClientRect();
              return [(mark.x-image.x)/image.width, (mark.y-image.y)/image.height,
                      mark.width/image.width, mark.height/image.height];
            }"""
        )

    wide_ink = ink_shares()
    assert wide_ink == pytest.approx([0.3, 0.3, 0.2, 0.2], abs=0.01)
    resized(user, 390, 844)
    assert ink_shares() == pytest.approx(wide_ink, abs=0.01)
    user.keyboard.insert_text("Keep this mark on this exact image.")
    with sending(user, "an image drawing comment"):
        user.keyboard.press("ControlOrMeta+Enter")
    drawing = events_model.read_events(directory)[-1]
    assert drawing["kind"] == "comment" and drawing["drawing"]
    assert drawing["anchor"]["part"] == captured
    posted = user.locator(f'.lf-drawing-posted[data-lf-thread="{drawing["id"]}"]')
    expect(posted).to_have_count(1)
    user.keyboard.press("Escape")
    other_index = next(
        index
        for index, point in enumerate(points)
        if point[1] == "image"
        and trace_id(record["archive"]["sha256"], "image", point[2]) != captured
    )
    navigate_at(timeline, other_index)
    expect(widget.locator(".lf-trace-picture")).not_to_have_attribute(
        "data-lf-datum", captured
    )
    expect(posted).to_have_count(0)
    # Select the drawing explicitly: hidden image parts do not give their
    # threads a fixed position relative to the timeline in the page's walk.
    open_panel_thread(user, drawing["id"])
    user.get_by_role("button", name="Show on page", exact=True).click()
    expect(widget.locator(f'[data-lf-datum="{captured}"]')).to_be_visible()
    expect(posted).to_have_count(1)
    user.keyboard.press("Escape")
    assert user.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert (
        raster.bounding_box()["width"]
        <= widget.locator(".lf-trace-body").bounding_box()["width"]
    )
    assert (
        widget.get_by_role("button", name="Next capture", exact=True).bounding_box()[
            "height"
        ]
        >= 44
    )

    # Native PNG checkpoints are usable without a filmstrip. Conversely a page
    # with only captured frames starts with its actual evidence on screen.
    pngs = [image for image in record["images"] if image["kind"] == "checkpoint"]
    assert pngs
    user.close()

    page_data_model.cmd_data_set(directory, "release-trace", record | {"images": pngs})
    user = open_page(browser, url)
    widget = user.locator("#journey")
    timeline = widget.locator(".lf-trace-timeline")
    raster = widget.locator(".lf-trace-picture")

    timeline_control = widget.get_by_role(
        "group", name="Recording timeline", exact=True
    )
    timeline_control.focus()
    expect(timeline_control).to_be_focused()
    user.keyboard.press("End")
    expect(widget.locator(".lf-trace-phase")).to_contain_text("After")
    expect(raster).to_have_js_property("naturalWidth", 390)

    user.close()
    page_data_model.cmd_data_set(
        directory, "release-trace", record | {"actions": [], "images": frames}
    )
    user = open_page(browser, url)
    widget = user.locator("#journey")
    timeline = widget.locator(".lf-trace-timeline")
    raster = widget.locator(".lf-trace-picture")

    expect(widget.locator(".lf-trace-caption")).to_contain_text("Captured frame")
    first_frame = min(frames, key=lambda frame: frame["timestamp"])
    expect(raster).to_have_attribute(
        "data-lf-datum", trace_id(archive_id, "image", first_frame["id"])
    )
    expect(raster).to_have_js_property("naturalWidth", first_frame["width"])
    expect(raster).to_have_js_property("naturalHeight", first_frame["height"])

    # A frame captured after the last included call is still a useful arrival.
    # Show it as its own timeline point instead of borrowing future pixels for
    # either of that call's earlier Start/Completion stops.
    early_call = action | {"phases": {}}
    late_frame = max(frames, key=lambda frame: frame["timestamp"])
    assert late_frame["timestamp"] > early_call["endTime"]
    user.close()
    page_data_model.cmd_data_set(
        directory,
        "release-trace",
        record | {"actions": [early_call], "images": [late_frame]},
    )
    user = open_page(browser, url)
    widget = user.locator("#journey")
    timeline = widget.locator(".lf-trace-timeline")
    expect(widget.locator(".lf-trace-position")).to_have_text(
        f"{((late_frame['timestamp']) - record['streams'][0]['monotonicTime']) / 1000:.3f} s"
    )
    expect(widget.locator(".lf-trace-caption")).to_contain_text("Captured frame")
    widget.get_by_role("button", name="Previous capture", exact=True).click()
    expect(widget.locator(".lf-trace-position")).to_have_text(
        f"{((early_call['endTime']) - record['streams'][0]['monotonicTime']) / 1000:.3f} s"
    )
    expect(widget.locator(".lf-trace-phase")).to_contain_text("Completion")
    expect(widget.locator(".lf-trace-caption")).to_contain_text(
        "First capture after this point"
    )

    # Calls without snapshots get their real start/completion stops, without
    # fabricating checkpoint captures or borrowing a future frame.
    fallback_actions = [action | {"phases": {}} for action in record["actions"]]
    user.close()
    page_data_model.cmd_data_set(
        directory,
        "release-trace",
        record | {"actions": fallback_actions, "images": []},
    )
    user = open_page(browser, url)
    widget = user.locator("#journey")
    timeline = widget.locator(".lf-trace-timeline")
    selected_calls = [
        action for action in fallback_actions if action["pageId"] == first_page["id"]
    ]
    stop_count = sum(1 if action["endTime"] is None else 2 for action in selected_calls)
    assert stop_count > 1

    timeline_control = widget.get_by_role(
        "group", name="Recording timeline", exact=True
    )
    timeline_control.focus()
    expect(timeline_control).to_be_focused()
    user.keyboard.press("Home")
    expect(widget.locator(".lf-trace-phase")).to_contain_text("Start")
    user.keyboard.press("End")
    expect(widget.locator(".lf-trace-phase")).to_contain_text("Completion")
    expect(widget.locator(".lf-trace-missing-image")).to_be_visible()

    user.close()
    page_data_model.cmd_data_set(directory, "release-trace", record)
    exported = tmp_path / "recording.html"
    exporting_model.cmd_export(directory, exported, None, runtime=True)
    offline = browser.new_page()
    offline.goto(exported.as_uri(), wait_until="load")
    wait_until_ready(offline)
    expect(offline.locator(".lf-trace-picture")).to_have_js_property(
        "naturalWidth", 390
    )

    # A terminal capture failure must leave the review and comments usable.
    # Corrupt actual image responses, rather than manufacturing Viewer state.
    broken = browser.new_page()
    broken.route(
        "**/media/**",
        lambda route: route.fulfill(
            status=200, content_type="image/png", body="invalid captured pixels"
        ),
    )
    broken.goto(url)
    wait_until_ready(broken)
    broken_widget = broken.locator("#journey")
    expect(broken_widget.locator(".lf-trace-image-status")).to_be_visible()
    expect(broken_widget.locator(".lf-trace-image-status")).to_have_text(
        "Captured image could not load."
    )
    expect(broken_widget.locator(".lf-trace-picture")).to_have_count(0)
    # The image tools' own status slot says so too.
    expect(broken_widget.locator(".lf-trace-tools-status")).to_be_visible()
    expect(broken_widget.locator(".lf-trace-tools-status")).to_have_text(
        "Image unavailable"
    )
    broken_widget.get_by_role("button", name="Next capture", exact=True).click()
    rendered(broken)


def test_trace_initial_selection_opens_evidence_and_keeps_earlier_empty_stops(
    browser, serve, tmp_path
):
    """A navigation's empty Before remains reachable, but is not the review's arrival."""
    url = serve(
        leaf_page(
            "Navigation review",
            '<h1>Navigation review</h1><lf-trace id="journey" source="navigation-trace"></lf-trace>',
        ),
        packages=("playwright",),
    )
    directory = serve.page_dir
    context = browser.new_context(viewport={"width": 390, "height": 520})
    context.tracing.start(screenshots=True, snapshots=True, aria_snapshots=True)
    capture = context.new_page()
    capture.goto("data:text/html,<h1>Recorded completion</h1><button>Review</button>")
    archive = tmp_path / "navigation.zip"
    context.tracing.stop(path=archive)
    context.close()

    script = ROOT / "packages/playwright/scripts/import_trace.py"
    spec = importlib.util.spec_from_file_location("trace_import", script)
    assert spec is not None
    importer = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(importer)
    record = importer.import_trace(
        archive,
        page=directory,
        launcher=ROOT / "bin/leaf",
        viewer_url="https://trace.example/navigation/",
    )
    action = next(action for action in record["actions"] if "goto" in action["title"])
    before = action["phases"]["before"]
    after = action["phases"]["after"]
    assert not before["imageId"] and not before["tree"]["nodes"]
    assert after["tree"]["nodes"], (
        "Navigation completion must supply real review evidence"
    )
    page_data_model.cmd_data_set(directory, "navigation-trace", record)
    user = open_page(browser, url)
    widget = user.locator("#journey")
    expect(widget.get_by_role("radiogroup", name="Recording scope")).to_be_hidden()
    expect(widget.locator(".lf-trace-position")).to_have_text(
        f"{((after['timestamp']) - record['streams'][0]['monotonicTime']) / 1000:.3f} s"
    )
    expect(widget.locator(".lf-trace-phase")).to_contain_text("After")
    widget.locator(".lf-trace-tree summary").click()
    rendered(user)
    expect(
        widget.locator(".lf-trace-node").filter(has_text="Recorded completion")
    ).to_be_visible()
    navigate_to_phase(
        widget.locator(".lf-trace-timeline"),
        trace_id(record["archive"]["sha256"], "phase", f"{action['id']}-before"),
    )
    expect(widget.locator(".lf-trace-position")).to_have_text(
        f"{((before['timestamp']) - record['streams'][0]['monotonicTime']) / 1000:.3f} s"
    )
    expect(widget.locator(".lf-trace-phase")).to_contain_text("Before")
    earlier_frames = [
        image
        for image in record["images"]
        if image["pageId"] == before["pageId"]
        and image["stream"] == action["stream"]
        and image["timestamp"] <= before["timestamp"]
    ]
    if earlier_frames:
        latest = max(earlier_frames, key=lambda image: image["timestamp"])
        expect(widget.locator(".lf-trace-picture")).to_have_attribute(
            "data-lf-datum",
            trace_id(record["archive"]["sha256"], "image", latest["id"]),
        )
    else:
        expect(widget.locator(".lf-trace-caption")).to_contain_text(
            "First capture after this point"
        )
    expect(widget.locator(".lf-trace-nodes li")).to_have_count(0)
    before_height = widget.locator(".lf-trace-images").bounding_box()["height"]
    navigate_to_phase(
        widget.locator(".lf-trace-timeline"),
        trace_id(record["archive"]["sha256"], "phase", f"{action['id']}-after"),
    )
    expect(widget.locator(".lf-trace-position")).to_have_text(
        f"{((after['timestamp']) - record['streams'][0]['monotonicTime']) / 1000:.3f} s"
    )
    expect(
        widget.locator(".lf-trace-node").filter(has_text="Recorded completion")
    ).to_be_visible()
    rendered(user)
    assert (
        abs(widget.locator(".lf-trace-images").bounding_box()["height"] - before_height)
        <= 1
    )

    # Context operations remain reachable before the page has pixels.
    timeline = widget.get_by_role("group", name="Recording timeline", exact=True)
    timeline.focus()
    timeline.press("Home")
    first_call = min(record["actions"], key=lambda candidate: candidate["startTime"])
    assert first_call["pageId"] is None
    expect(widget.locator(".lf-trace-action")).to_have_text(first_call["title"])
    expect(widget.locator(".lf-trace-phase")).to_contain_text("Start")
    expect(widget.locator(".lf-trace-caption")).to_contain_text(
        "First capture after this point"
    )
    # A trace with no browser page still exposes its real driver-call stops.
    user.close()
    page_data_model.cmd_data_set(
        directory,
        "navigation-trace",
        record | {"pages": [], "actions": [first_call], "images": []},
    )
    user = open_page(browser, url)
    widget = user.locator("#journey")
    expect(widget.get_by_role("radiogroup", name="Recording scope")).to_be_hidden()
    expect(widget.locator(".lf-trace-action")).to_have_text(first_call["title"])
    expect(widget.locator(".lf-trace-phase")).to_contain_text("Start")
    widget.get_by_role("button", name="Next capture", exact=True).click()
    expect(widget.locator(".lf-trace-phase")).to_have_text("Completion")
    expect(widget.locator(".lf-trace-position")).to_have_text(
        f"{(first_call['endTime'] - record['streams'][0]['monotonicTime']) / 1000:.3f} s"
    )
    expect(widget.locator(".lf-trace-missing-image")).to_be_visible()

    # Separate native streams own separate clocks and retained selections.
    # Their times must never be merged into one enormous recording range.
    second_stream = record["streams"][0] | {
        "id": "second-stream",
        "monotonicTime": 100000,
    }
    second_call = first_call | {
        "id": "second-call",
        "stream": second_stream["id"],
        "startTime": 100015,
        "endTime": 100030,
    }
    user.close()
    page_data_model.cmd_data_set(
        directory,
        "navigation-trace",
        record
        | {
            "streams": [record["streams"][0], second_stream],
            "pages": [],
            "actions": [first_call, second_call],
            "images": [],
        },
    )
    user = open_page(browser, url)
    widget = user.locator("#journey")
    expect(widget.get_by_role("radiogroup", name="Recording scope")).to_be_visible()
    expect(widget.get_by_role("radio")).to_have_count(2)
    first_scope = widget.get_by_role("radio", name="Stream 1", exact=True)
    second_scope = widget.get_by_role("radio", name="Stream 2", exact=True)
    expect(first_scope).to_have_attribute("aria-checked", "true")
    widget.get_by_role("button", name="Next capture", exact=True).click()
    first_position = widget.locator(".lf-trace-position").inner_text()
    first_scope.focus()
    first_scope.press("ArrowRight")
    expect(second_scope).to_be_focused()
    expect(widget.locator(".lf-trace-position")).to_have_text("0.015 s")
    # The arrow's rendering ends before the next press: Playwright scrolls Next into
    # view first, and a scroll inside the arrow's rendering is charged to the arrow.
    rendered(user)
    widget.get_by_role("button", name="Next capture", exact=True).click()
    expect(widget.locator(".lf-trace-position")).to_have_text("0.030 s")
    first_scope.click()
    expect(widget.locator(".lf-trace-position")).to_have_text(first_position)
    second_scope.click()
    expect(widget.locator(".lf-trace-position")).to_have_text("0.030 s")


def test_trace_bookmarks_jump_to_exact_evidence_in_page_flow(browser, serve):
    """Authored destinations reach phases and filmstrip frames by mouse, key and touch."""
    source = named_source("playwright-trace-gallery")
    record = json.loads(source.with_suffix(".data.json").read_text())["release-journey"]
    url = serve(source)
    user = open_page(browser, url)
    widget = user.locator("lf-trace")

    def assert_stage_visible(recording):
        stage = recording.locator(".lf-trace-stage")
        # The result label changes immediately; the destination arrives after its
        # image commits. Wait for that navigation's promised visible geometry.
        bounds = landing.band(recording.page)

        def stage_boxes():
            # Smooth page travel can advance between separate browser calls.
            # Read every containment relationship in one synchronous layout.
            return recording.evaluate("""node => Object.fromEntries([
              ['stage', '.lf-trace-stage'],
              ['toolbar', '.lf-trace-toolbar'],
              ['timeline', '.lf-trace-timeline'],
              ['pixels', '.lf-trace-image-viewport'],
              ['tools', '.lf-trace-image-tools'],
              ['metadata', '.lf-trace-metadata'],
            ].map(([name, selector]) => [
              name, node.querySelector(selector).getBoundingClientRect().toJSON()
            ]))""")

        boxes = stage_boxes()
        if boxes["stage"]["height"] > bounds["bottom"] - bounds["top"]:
            # Intrinsic collision rows can exceed a short viewport. A result
            # landing must still show its capture, and the page reaches its tools.
            pixels = recording.locator(".lf-trace-image-viewport")
            expect(pixels).to_be_in_viewport(ratio=0.75)
            boxes = stage_boxes()
            assert boxes["pixels"]["height"] >= 180
            assert boxes["tools"]["bottom"] <= boxes["stage"]["bottom"] + 1
            assert boxes["metadata"]["top"] >= boxes["tools"]["bottom"]
            tools = recording.locator(".lf-trace-image-tools")
            tools.scroll_into_view_if_needed()
            expect(tools).to_be_in_viewport(ratio=1)
            return
        recording.page.wait_for_function(
            """([node, band]) => {
              const box=node.getBoundingClientRect();
              return box.top >= band.top - 1 && box.bottom <= band.bottom + 1;
            }""",
            arg=[stage.element_handle(), bounds],
        )
        boxes = stage_boxes()
        for part in ("toolbar", "timeline", "pixels", "tools"):
            assert boxes[part]["top"] >= bounds["top"] - 1
            assert boxes[part]["bottom"] <= bounds["bottom"] + 1

    actions = [action for action in record["actions"] if "click" in action["title"]]
    origin = record["streams"][0]["monotonicTime"]
    expect(widget.locator(".lf-trace-action")).to_have_text(actions[0]["title"])
    expect_after_checkpoint(
        widget, (stop_time(record, actions[0]["phases"]["after"]) - origin) / 1000
    )
    for index, label in enumerate(("Documentation reviewed", "API reviewed")):
        action = actions[index]
        elapsed = (stop_time(record, action["phases"]["after"]) - origin) / 1000
        if index:
            button = widget.locator(".lf-trace-bookmarks").get_by_role(
                "button", name=re.compile(re.escape(label))
            )
            button.focus()
            user.keyboard.press("Enter")
        else:
            # The numbered flag on the timeline reaches the same result, and,
            # standing beside the evidence, moves nothing on the page.
            scroll = user.evaluate("scrollY")
            said_by_marks(widget)
            widget.locator(f'.lf-trace-word[data-test-tip*="{label}"]').click()
            expect_after_checkpoint(widget, elapsed)
            assert user.evaluate("scrollY") == scroll
            continue
        expect_after_checkpoint(widget, elapsed)
        expect(widget.locator(".lf-trace-action")).to_have_text(action["title"])
        coordinate = trace_id(
            record["archive"]["sha256"], "phase", f"{action['id']}-after"
        )
        expect(widget.locator(f'[data-lf-datum="{coordinate}"]')).to_be_visible()
        expect(widget.locator(".lf-trace-image-viewport")).to_be_in_viewport(ratio=0.75)
        # A selected result must retain the controls needed to inspect it, not
        # merely put some pixels on screen while its timeline is above the fold.
        assert_stage_visible(widget)
    frame = [image for image in record["images"] if image["kind"] == "frame"][-1]
    widget.locator(".lf-trace-bookmarks").get_by_role(
        "button", name="Last filmstrip image"
    ).click()
    expect(widget.locator(".lf-trace-picture")).to_have_attribute(
        "data-lf-datum", trace_id(record["archive"]["sha256"], "image", frame["id"])
    )
    # The native-resolution view opens the exact selected capture, preserving
    # the timeline cursor and its comment coordinate in the review page.
    raster = widget.locator(".lf-trace-picture")
    native_url = urljoin(user.url, raster.get_attribute("src"))
    full_size = widget.get_by_role("link", name="Open full-size image")
    expect(full_size).to_have_attribute("href", raster.get_attribute("src"))
    with user.expect_popup() as opened:
        full_size.click()
    native_image = opened.value
    native_image.wait_for_load_state("load")
    assert native_image.url == native_url
    expect(native_image.locator("img")).to_have_js_property(
        "naturalWidth", frame["width"]
    )
    expect(native_image.locator("img")).to_have_js_property(
        "naturalHeight", frame["height"]
    )
    expect(raster).to_have_attribute(
        "data-lf-datum", trace_id(record["archive"]["sha256"], "image", frame["id"])
    )
    expect(widget.locator(".lf-trace-position")).to_have_text(
        f"{((frame['timestamp']) - record['streams'][0]['monotonicTime']) / 1000:.3f} s"
    )
    native_image.close()
    body = widget.locator(".lf-trace-body")
    assert body.evaluate("node => node.scrollHeight <= node.clientHeight + 1")
    context = browser.new_context(
        viewport={"width": 390, "height": 720}, has_touch=True
    )
    phone = open_page(browser, url, context=context)
    commands_ran.record(phone)
    phone.locator(".lf-trace-bookmarks").get_by_role(
        "button", name="API reviewed"
    ).tap()
    api_elapsed = (stop_time(record, actions[-1]["phases"]["after"]) - origin) / 1000
    expect_after_checkpoint(phone, api_elapsed)
    assert commands_ran.said(phone) == [["trace.moment-2", None]]
    assert_stage_visible(phone.locator("lf-trace"))
    assert phone.evaluate("document.documentElement.scrollWidth <= innerWidth")
    phone.set_viewport_size({"width": 480, "height": 520})
    phone.locator(".lf-trace-bookmarks").get_by_role(
        "button", name="Documentation reviewed"
    ).tap()
    # A short window keeps a usable capture and lets the document scroll,
    # rather than crushing the image to force every control into one screen.
    expect_after_checkpoint(
        phone, (stop_time(record, actions[0]["phases"]["after"]) - origin) / 1000
    )
    # The reader scrolls the tools up the window. Playwright's own reveal stops with
    # them at the window's foot, under the floating panel, and scrolling by whole
    # pixels leaves a third of a pixel of them past it.
    tools = phone.locator(".lf-trace-image-tools")
    tools.evaluate("tools => tools.scrollIntoView({block: 'center'})")
    expect(tools).to_be_in_viewport(ratio=1)
    stage_box = phone.locator(".lf-trace-stage").bounding_box()
    metadata_box = phone.locator(".lf-trace-metadata").bounding_box()
    assert stage_box["y"] + stage_box["height"] <= metadata_box["y"]
    assert phone.locator(".lf-trace-image-viewport").bounding_box()["height"] >= 180
    assert phone.evaluate("document.documentElement.scrollWidth <= innerWidth")


def test_trace_transport_scrubs_plays_and_freezes_review_evidence(browser, serve):
    """Mouse and touch transport browse captures; a review gesture freezes its pixels."""
    source = named_source("playwright-trace-gallery")
    record = json.loads(source.with_suffix(".data.json").read_text())["release-journey"]
    checkpoints = [
        phase["timestamp"]
        for action in record["actions"]
        for phase in action["phases"].values()
        if phase["pageId"] == record["pages"][0]["id"]
    ]
    duration = max(checkpoints) - min(
        action["startTime"] for action in record["actions"]
    )
    url = serve(source)
    for touch in (False, True):
        context = browser.new_context(
            viewport={"width": 390 if touch else 1440, "height": 900},
            has_touch=touch,
            is_mobile=touch,
        )
        user = context.new_page()
        user.goto(url)
        wait_until_ready(user)
        widget = user.locator("lf-trace")
        timeline = widget.get_by_role("group", name="Recording timeline", exact=True)
        position = widget.locator(".lf-trace-position")
        play = widget.get_by_role("button", name="Play", exact=True)
        pause = widget.get_by_role("button", name="Pause", exact=True)
        rendered(user)
        # Navigation stays adjacent to the pixels it changes at either width.
        rail_box = timeline.bounding_box()
        capture_box = widget.locator(".lf-trace-images").bounding_box()
        assert 0 <= capture_box["y"] - (rail_box["y"] + rail_box["height"]) <= 16
        timeline.focus()
        timeline.press("End")
        end = position.inner_text()
        timeline.press("Home")
        beginning = position.inner_text()
        rendered(user)
        user.evaluate("""() => {
          window.startFrames = [];
          window.watchStart = true;
          const sample = () => {
            const w = document.querySelector('lf-trace');
            const host = w.querySelector('.lf-trace-images').getBoundingClientRect();
            const tools = w.querySelector('.lf-trace-image-tools').getBoundingClientRect();
            startFrames.push({height: host.height, tools: tools.top + scrollY});
            if (watchStart) lfWatchPlatform.frame(sample);
          };
          sample();
        }""")
        # Hold product time while native input is delivered. A slow runner cannot
        # turn the Pause the test aims at into Replay before the press arrives.
        user.clock.install(time=0)
        user.clock.pause_at(1)
        play.tap() if touch else play.click()
        expect(pause).to_be_visible()
        user.clock.run_for(round(duration * 0.75))
        expect(position).not_to_have_text(beginning)
        expect(widget.locator(".lf-trace-picture")).to_be_visible()
        pause.tap() if touch else pause.click()
        expect(play).to_be_visible()
        user.clock.resume()
        rendered(user)
        paused = position.inner_text()
        frames = user.evaluate("() => {watchStart = false; return startFrames}")
        assert len(frames) >= 2
        for key in ("height", "tools"):
            values = [frame[key] for frame in frames]
            assert max(values) - min(values) <= 1, frames
        expect(position).to_have_text(paused)
        play.tap() if touch else play.click()
        expect(play).to_be_visible()
        expect(position).to_have_text(end)
        user.clock.pause_at(user.evaluate("Date.now() / 1000") + 1)
        play.tap() if touch else play.click()
        expect(pause).to_be_visible()
        user.clock.run_for(round(duration * 0.75))
        widget.get_by_role("button", name="Next capture", exact=True).click()
        expect(play).to_be_visible()
        user.clock.resume()

        # The playhead handle scrubs under any pointer; the overview is already whole.
        timeline.press("Home")
        expect(position).to_have_text(beginning)
        expect(
            widget.get_by_role("button", name="Whole recording", exact=True)
        ).to_be_disabled()
        timeline.scroll_into_view_if_needed()
        handle = widget.locator(".lf-trace-playhead-handle").bounding_box()
        rail = widget.locator(".lf-trace-scroller").bounding_box()
        before_scrub = position.inner_text()
        start = {
            "x": handle["x"] + handle["width"] / 2,
            "y": handle["y"] + handle["height"] / 2,
        }
        finish = {"x": rail["x"] + rail["width"] * 0.75, "y": start["y"]}
        if touch:
            cdp = devtools(user)
            cdp.send(
                "Input.dispatchTouchEvent",
                {"type": "touchStart", "touchPoints": [start]},
            )
            for index in range(1, 11):
                point = {
                    "x": start["x"] + (finish["x"] - start["x"]) * index / 10,
                    "y": start["y"],
                }
                cdp.send(
                    "Input.dispatchTouchEvent",
                    {"type": "touchMove", "touchPoints": [point]},
                )
            cdp.send(
                "Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []}
            )
            cdp.detach()
        else:
            user.mouse.move(**start)
            user.mouse.down()
            user.mouse.move(**finish, steps=10)
            user.mouse.up()
        expect(position).not_to_have_text(before_scrub)
        rendered(user)
        expect(play).to_be_visible()

        # Wheel engagement with the point inspector freezes its contents while
        # leaving the browser responsible for scrolling its saved-element tree.
        if not touch:
            user.clock.pause_at(user.evaluate("Date.now() / 1000") + 1)
            play.click()
            expect(pause).to_be_visible()
            metadata = widget.get_by_role("group", name="Selected point details")
            metadata.scroll_into_view_if_needed()
            box = metadata.bounding_box()
            user.mouse.move(box["x"] + box["width"] / 2, box["y"] + 30)
            user.mouse.wheel(0, 100)
            expect(play).to_be_visible()
            user.clock.resume()
            rendered(user)
            frozen = position.inner_text()
            rendered(user)
            expect(position).to_have_text(frozen)

            # Native keyboard reading belongs to the bounded point inspector.
            widget.locator(".lf-trace-tree summary").click()
            rendered(user)
            user.clock.pause_at(user.evaluate("Date.now() / 1000") + 1)
            play.click()
            metadata.focus()
            metadata.press("End")
            expect(play).to_be_visible()
            user.clock.resume()

        # Starting a drawing with the ordinary W route freezes the captured image
        # before ink samples arrive; comments keep that immutable image identity.
        timeline.focus()
        timeline.press("Home")
        user.clock.pause_at(user.evaluate("Date.now() / 1000") + 1)
        play.tap() if touch else play.click()
        expect(pause).to_be_visible()
        user.clock.run_for(round(duration * 0.75))
        pause.press("w")
        expect(pause).to_be_visible()
        pixels = widget.locator(".lf-trace-image-viewport")
        pixels.scroll_into_view_if_needed()
        box = pixels.bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        if touch:
            cdp = devtools(user)
            cdp.send(
                "Input.dispatchTouchEvent",
                {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]},
            )
        else:
            user.mouse.move(x, y)
            user.mouse.down()
        expect(play).to_be_visible()
        if touch:
            cdp.send(
                "Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []}
            )
            cdp.detach()
        else:
            user.mouse.up()
        user.clock.resume()
        rendered(user)
        frozen = position.inner_text()
        rendered(user)
        expect(position).to_have_text(frozen)
        user.keyboard.press("Escape")


def test_trace_page_scrolling_preserves_playback(browser, serve):
    """Wheel and touch page navigation never freeze or rewind the recording."""
    source = named_source("playwright-trace-gallery")
    record = json.loads(source.with_suffix(".data.json").read_text())["release-journey"]
    duration = max(image["timestamp"] for image in record["images"]) - min(
        action["startTime"] for action in record["actions"]
    )
    url = serve(source)
    for touch in (False, True):
        context = browser.new_context(
            viewport={"width": 390 if touch else 1440, "height": 900},
            has_touch=touch,
            is_mobile=touch,
        )
        user = context.new_page()
        user.goto(url)
        wait_until_ready(user)
        widget = user.locator("lf-trace")
        timeline = widget.get_by_role("group", name="Recording timeline", exact=True)
        timeline.focus()
        timeline.press("Home")
        position = widget.locator(".lf-trace-position")
        beginning = position.inner_text()
        user.clock.install(time=0)
        user.clock.pause_at(1)
        widget.get_by_role(
            "button", name="Play", exact=True
        ).tap() if touch else widget.get_by_role(
            "button", name="Play", exact=True
        ).click()
        pause = widget.get_by_role("button", name="Pause", exact=True)
        expect(pause).to_be_visible()
        if not touch:
            for key in ("a", "Escape"):
                pause.press(key)
                expect(pause).to_have_count(1)
            before_key = user.evaluate("scrollY")
            pause.press("PageDown")
            user.wait_for_function("before => scrollY > before", arg=before_key)
            expect(pause).to_have_count(1)
            pause.press("Tab")
            expect(
                widget.get_by_role("button", name="Previous capture", exact=True)
            ).to_be_focused()
            expect(pause).to_have_count(1)
        user.clock.run_for(round(duration * 0.75))
        if not touch:
            viewport = widget.locator(".lf-trace-image-viewport")
            picture = widget.locator(".lf-trace-picture")
            viewport.focus()
            picture.evaluate(
                "node => window.focusedCapture = node.getAttribute('data-lf-datum')"
            )
            # Playback advances to subsequent captures while the viewport the user is
            # focused on stands through the swap.
            deadline = time.monotonic() + SERVED_TIMEOUT_MS / 1000
            while time.monotonic() < deadline:
                user.clock.run_for(round(duration * 0.05))
                user.wait_for_timeout(50)
                if picture.evaluate(
                    "node => node.getAttribute('data-lf-datum') !== window.focusedCapture"
                ):
                    break
            assert picture.evaluate(
                "node => node.getAttribute('data-lf-datum') !== window.focusedCapture"
            )
            expect(viewport).to_be_focused()
            # Space needs room below, wherever focusing the viewport left the page:
            # Chromium's focus scroll centers it, and Firefox's leaves the page at the
            # foot PageDown brought it to.
            user.evaluate("scrollTo(0, 0)")
            before_space = user.evaluate("scrollY")
            viewport.press("Space")
            user.wait_for_function("before => scrollY > before", arg=before_space)
            expect(pause).to_have_count(1)
        # Reading further down the page is not an inspection of the recording.
        # Cross its top edge with ordinary wheel/touch input over the pixels.
        pixels = widget.locator(".lf-trace-image-viewport")
        pixels.scroll_into_view_if_needed()
        box = pixels.bounding_box()
        x = box["x"] + box["width"] / 2
        y = min(800, box["y"] + 80)
        assert pixels.evaluate(
            "(node, point) => node.contains(document.elementFromPoint(...point))",
            [x, y],
        )
        user.evaluate("window.playingWidget = document.querySelector('lf-trace')")
        before_scroll = user.evaluate("scrollY")
        if touch:
            cdp = devtools(user)
            cdp.send(
                "Input.dispatchTouchEvent",
                {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]},
            )
            # Browser gesture recognition may see horizontal jitter first.
            cdp.send(
                "Input.dispatchTouchEvent",
                {"type": "touchMove", "touchPoints": [{"x": x + 3, "y": y - 1}]},
            )
            for distance in range(40, 361, 40):
                cdp.send(
                    "Input.dispatchTouchEvent",
                    {
                        "type": "touchMove",
                        "touchPoints": [{"x": x, "y": y - distance}],
                    },
                )
            cdp.send(
                "Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []}
            )
            cdp.detach()
        else:
            user.mouse.move(x, y)
            user.mouse.wheel(0, 450)
        user.wait_for_function("before => scrollY > before", arg=before_scroll)
        assert widget.bounding_box()["y"] < 0
        assert widget.evaluate("node => node === window.playingWidget")
        expect(pause).to_have_count(1)
        user.clock.run_for(round(duration * 0.05))
        expect(pause).to_have_count(1)
        expect(position).not_to_have_text(beginning)
        if touch:
            # A swipe starting on the timeline still belongs to the page unless
            # the user takes its explicit scrub handle or selects a moment.
            timeline.scroll_into_view_if_needed()
            # The upward page swipe needs room to move. A fully fitted compact
            # rail can already be visible at scrollY=0 after the preceding seek.
            timeline.evaluate("""node => scrollTo({
                top: scrollY + node.getBoundingClientRect().top - 150,
                behavior: 'instant'
            })""")
            assert user.evaluate("scrollY") > 0
            rail = widget.locator(".lf-trace-scroller").bounding_box()
            x, y = rail["x"] + rail["width"] - 30, rail["y"] + 20
            before_scroll = user.evaluate("scrollY")
            cdp = devtools(user)
            cdp.send(
                "Input.dispatchTouchEvent",
                {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]},
            )
            cdp.send(
                "Input.dispatchTouchEvent",
                {"type": "touchMove", "touchPoints": [{"x": x + 12, "y": y - 1}]},
            )
            for distance in range(40, 301, 40):
                cdp.send(
                    "Input.dispatchTouchEvent",
                    {"type": "touchMove", "touchPoints": [{"x": x, "y": y + distance}]},
                )
            cdp.send(
                "Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []}
            )
            cdp.detach()
            user.wait_for_function("before => scrollY < before", arg=before_scroll)
            expect(pause).to_have_count(1)
        # A tap inspects the current pixels; an explicit Pause stops transport.
        pixels.tap() if touch else pause.click()
        expect(widget.get_by_role("button", name="Play", exact=True)).to_be_visible()
        frozen = position.inner_text()
        user.clock.run_for(round(duration))
        expect(position).to_have_text(frozen)


def test_trace_inspection_survives_playback_gaps_and_scope_changes(browser, serve):
    """Playback, empty points and renderer replacement retain the user's inspection."""
    source = named_source("playwright-trace-gallery")
    record = json.loads(source.with_suffix(".data.json").read_text())["release-journey"]
    # A second recorded tab has no captured calls yet. It still distinguishes
    # the overview from the first page for the inspection restoration journey.
    first_page = record["pages"][0]
    record["pages"].append(
        first_page | {"id": first_page["id"] + "-second", "pageId": "page@second"}
    )
    # Native traces can have a saved tree before any screenshot. Keep this real
    # recording's clocks and media, but leave that checkpoint without its PNG.
    first = next(action for action in record["actions"] if action["phases"])
    first["phases"]["before"]["imageId"] = None
    url = serve(source)
    page_data_model.cmd_data_set(serve.page_dir, "release-journey", record)
    for touch in (False, True):
        context = browser.new_context(
            viewport={"width": 390 if touch else 1440, "height": 900},
            has_touch=touch,
            is_mobile=touch,
        )
        user = open_page(browser, url, context=context)
        widget = user.locator("lf-trace")
        # Exercise classic scrollbars' real inner-width loss on macOS too,
        # in both the bounded point inspector and its expanded saved tree.
        user.add_style_tag(
            content=".lf-trace-metadata::-webkit-scrollbar, "
            ".lf-trace-tree::-webkit-scrollbar {width: 15px; height: 15px}"
        )
        timeline = widget.get_by_role("group", name="Recording timeline", exact=True)
        timeline.focus()
        timeline.press("End")
        rendered(user)
        for _ in range(3):
            widget.get_by_role("button", name="Zoom image in", exact=True).click()
        canvas = widget.locator(".lf-trace-canvas")
        viewport = widget.locator(".lf-trace-image-viewport")
        viewport.focus()
        viewport.press("ArrowLeft")
        viewport.press("ArrowUp")
        for _ in range(3):
            widget.get_by_role("button", name="Zoom in", exact=True).click()
        rendered(user)
        user.evaluate("""() => {
          window.inspectionFrames = [];
          window.inspectionWindows = [];
          window.inspectionDisclosures = [];
          window.inspectionTargets = [];
          window.inspectionReadouts = [];
          window.inspectionGapTargets = [];
          window.watchInspection = true;
          window.inspectionWindow = () => {
            const w = document.querySelector('lf-trace');
            const rail = w.querySelector('.lf-trace-scroller').getBoundingClientRect();
            const ticks = [...w.querySelectorAll('.lf-axis-tick[data-lf-major]')]
              .map(e => ({time: parseFloat(e.textContent), x: e.getBoundingClientRect().x}))
              .sort((a, b) => a.x - b.x);
            const unit = (ticks[1].time - ticks[0].time) / (ticks[1].x - ticks[0].x);
            return {start: ticks[0].time + (rail.x - ticks[0].x) * unit,
              span: rail.width * unit};
          };
          window.inspectionView = () => {
            const w = document.querySelector('lf-trace');
            const canvas = w.querySelector('.lf-trace-canvas');
            const image = canvas?.querySelector('.lf-trace-picture');
            if (!image) return null;
            const r = image.getBoundingClientRect(), c = canvas.getBoundingClientRect();
            return {width: r.width / canvas.clientWidth,
              x: (r.x - c.x - canvas.clientLeft) / canvas.clientWidth,
              y: (r.y - c.y - canvas.clientTop) / canvas.clientWidth};
          };
          const sample = () => {
            inspectionFrames.push(inspectionView());
            inspectionWindows.push(inspectionWindow());
            const summary = document.querySelector('lf-trace .lf-trace-tree summary');
            const inspector = summary.closest('.lf-trace-metadata');
            inspectionDisclosures.push({
              visible: summary.checkVisibility(),
              top: summary.getBoundingClientRect().top - inspector.getBoundingClientRect().top
                + inspector.scrollTop,
            });
            const action = inspector.querySelector('.lf-trace-action');
            const phase = inspector.querySelector('.lf-trace-phase');
            inspectionReadouts.push(inspector.querySelector('.lf-trace-readout')
              .getBoundingClientRect().height);
            if (action.checkVisibility({visibilityProperty: true})
              && phase.checkVisibility({visibilityProperty: true})) {
              const top = node => node.getBoundingClientRect().top
                - inspector.getBoundingClientRect().top + inspector.scrollTop;
              inspectionTargets.push({
                actionTop: top(action), phaseTop: top(phase),
                actionViewTop: top(action) - inspector.scrollTop,
                phaseViewTop: top(phase) - inspector.scrollTop,
                treeHeight: inspector.querySelector('.lf-trace-tree')
                  .getBoundingClientRect().height,
                treeNodes: inspector.querySelectorAll('.lf-trace-node').length,
                action: action.getAttribute('data-lf-datum'),
                phase: phase.getAttribute('data-lf-datum'),
                title: action.textContent,
                runtimeOwned: !!action.closest('[data-lf-runtime]')
                  || !!phase.closest('[data-lf-runtime]'),
              });
            } else {
              inspectionGapTargets.push([
                action.getAttribute('data-lf-datum'),
                phase.getAttribute('data-lf-datum'),
              ]);
            }
            if (watchInspection) requestAnimationFrame(sample);
          };
          window.sampleInspection = sample;
          sample();
        }""")
        before = user.evaluate("inspectionView()")
        before_window = user.evaluate("inspectionWindow()")
        assert before["width"] > 1.4
        user.evaluate("""() => {
          window.inspectionStyleWrites = 0;
          const image = document.querySelector('.lf-trace-picture');
          new MutationObserver(records => {inspectionStyleWrites += records.length})
            .observe(image, {attributes: true, attributeFilter: ['style']});
        }""")
        user.evaluate("window.dispatchEvent(new Event('resize'))")
        rendered(user)
        assert user.evaluate("inspectionView()") == pytest.approx(before, abs=0.003)
        assert user.evaluate("inspectionStyleWrites") == 0
        user.evaluate(
            "() => {inspectionFrames.length = 0; inspectionWindows.length = 0}"
        )
        play = widget.get_by_role("button", name="Play", exact=True)
        played_through(widget, play.tap if touch else play.click)
        samples = user.evaluate(
            "() => {watchInspection = false; return inspectionFrames}"
        )
        assert samples and all(sample is not None for sample in samples), (
            "Earlier points preview the first capture without losing the inspection view"
        )
        assert all(
            sample == pytest.approx(before, abs=0.003) for sample in samples if sample
        )
        assert user.evaluate("inspectionView()") == pytest.approx(before, abs=0.003)
        # Playback keeps the reader's zoom; the window pages forward with the
        # playhead rather than letting it run off screen.
        assert all(
            window["span"] == pytest.approx(before_window["span"], abs=0.005)
            for window in user.evaluate("inspectionWindows")
        )
        disclosures = user.evaluate("inspectionDisclosures")
        assert all(sample["visible"] for sample in disclosures)
        assert all(
            sample["top"] == pytest.approx(disclosures[0]["top"], abs=1)
            for sample in disclosures
        ), "Saved elements must keep its place through frame and checkpoint stops"
        targets = user.evaluate("inspectionTargets")
        assert len({sample["phase"] for sample in targets}) > 1
        assert all(
            (sample["actionTop"], sample["phaseTop"])
            == pytest.approx((targets[0]["actionTop"], targets[0]["phaseTop"]), abs=1)
            for sample in targets
        ), "Timeline changes must not move commentable action/phase targets"
        readouts = user.evaluate("inspectionReadouts")
        assert all(
            height == pytest.approx(readouts[0], abs=1) for height in readouts
        ), "Point counters must keep their extent through frames and checkpoints"
        gaps = user.evaluate("inspectionGapTargets")
        assert gaps and all(targets == [None, None] for targets in gaps), (
            "Filmstrip gaps must not expose retained action/phase semantic targets"
        )
        archive = record["archive"]["sha256"]
        actions = {
            trace_id(archive, "action", action["id"]): action
            for action in record["actions"]
        }
        assert all(
            sample["action"] in actions
            and sample["title"] == actions[sample["action"]]["title"]
            and sample["phase"].startswith(
                f"{trace_id(archive, 'phase', actions[sample['action']]['id'])}-"
            )
            and not sample["runtimeOwned"]
            for sample in targets
        ), (
            "Imported evidence must retain its archive target rather than runtime ownership"
        )

        # An expanded tree owns its scrolling. Replacing the zero-node Before
        # tree with the populated After tree must not carry the same action's
        # comment target down the outer inspector.
        tree = widget.locator(".lf-trace-tree")
        summary = tree.locator("summary")
        summary.click()
        rendered(user)
        # A page down in the tree, made by script: on a starved host Chromium dropped
        # the scroll a PageDown on the summary asked for, with no scroll on any box.
        tree.evaluate(
            "node => node.scrollBy({top: node.clientHeight, behavior: 'instant'})"
        )
        assert tree.evaluate("node => node.scrollTop") > 0
        rendered(user)
        widget.locator(".lf-trace-phase").scroll_into_view_if_needed()
        rendered(user)
        tree_place = tree.evaluate("node => node.scrollTop")
        tree_phase = widget.locator(".lf-trace-phase").get_attribute("data-lf-datum")
        user.evaluate("""() => {
          inspectionTargets = [];
          watchInspection = false;
          sampleInspection();
        }""")
        # Playback can pass a short checkpoint between two frames. Visit both
        # saved trees explicitly so their layout comparison always runs.
        navigate_at(timeline, 0)
        for phase in ("before", "after"):
            target = trace_id(archive, "phase", f"{first['id']}-{phase}")
            # The overview also contains browser setup calls. Walk the native
            # points until this saved tree, rather than assuming page-only indices.
            while (
                widget.locator(".lf-trace-phase").get_attribute("data-lf-datum")
                != target
            ):
                expect(
                    widget.get_by_role("button", name="Next capture", exact=True)
                ).to_be_enabled()
                timeline.press("ArrowRight")
                rendered(user)
            expect(widget.locator(".lf-trace-phase")).to_have_attribute(
                "data-lf-datum", target
            )
            expect(tree.locator(".lf-trace-node")).to_have_count(
                len(first["phases"][phase]["tree"]["nodes"])
            )
            user.evaluate("sampleInspection()")
        timeline.press("End")
        rendered(user)
        user.evaluate("() => {watchInspection = true; sampleInspection()}")
        # Keep the inspected viewport while pressing the visible Play
        # control; locator activation can scroll before it delivers input.
        box = play.bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        assert play.evaluate(
            "(node, point) => node.contains(document.elementFromPoint(...point))",
            [x, y],
        )
        played_through(
            widget, partial(user.touchscreen.tap if touch else user.mouse.click, x, y)
        )
        expanded = user.evaluate(
            "() => {watchInspection = false; return inspectionTargets}"
        )
        expect(widget.locator(".lf-trace-phase")).to_have_attribute(
            "data-lf-datum", tree_phase
        )
        assert tree.evaluate("node => node.scrollTop") == pytest.approx(
            tree_place, abs=1
        ), "Returning to the same saved tree must restore its inspected scroll position"
        assert all(
            (sample["actionViewTop"], sample["phaseViewTop"], sample["treeHeight"])
            == pytest.approx(
                (
                    expanded[0]["actionViewTop"],
                    expanded[0]["phaseViewTop"],
                    expanded[0]["treeHeight"],
                ),
                abs=1,
            )
            for sample in expanded
        ), (
            "Expanded saved trees must not move adjacent commentable targets: "
            f"{sorted({(s['actionViewTop'], s['phaseViewTop'], s['treeHeight']) for s in expanded})}"
        )
        assert any(
            len(
                {
                    sample["treeNodes"]
                    for sample in expanded
                    if sample["action"] == action
                }
            )
            > 1
            for action in {sample["action"] for sample in expanded}
        ), (
            "Expanded inspection must replace differently sized trees for the same action"
        )
        summary.click()
        rendered(user)

        # Rendering empty time, returning from the overview and resizing the page
        # cannot redefine the inspection. Fit is an explicit user action.
        timeline.focus()
        timeline.press("Home")
        expect(widget.locator(".lf-trace-caption")).to_contain_text(
            "First capture after this point"
        )
        timeline.press("End")
        rendered(user)
        assert user.evaluate("inspectionView()") == pytest.approx(before, abs=0.003)
        # A panned window also survives metadata redraws and scope replacement.
        rail = widget.locator(".lf-trace-scroller").bounding_box()
        user.mouse.move(rail["x"] + rail["width"] * 0.6, rail["y"] + 12)
        user.mouse.wheel(-150, 0)
        rendered(user)
        panned = user.evaluate("inspectionWindow()")
        widget.locator(".lf-trace-tree summary").click()
        rendered(user)
        assert user.evaluate("inspectionWindow()") == pytest.approx(panned, abs=0.005)
        ticks = widget.locator(".lf-axis-tick[data-lf-major]").all_text_contents()
        widget.get_by_role("radio", name="Page 1", exact=True).click()
        widget.get_by_role("radio", name="All pages", exact=True).click()
        rendered(user)
        assert user.evaluate("inspectionView()") == pytest.approx(before, abs=0.003)
        assert (
            widget.locator(".lf-axis-tick[data-lf-major]").all_text_contents() == ticks
        )
        assert user.evaluate("inspectionWindow()") == pytest.approx(panned, abs=0.005)
        timeline.focus()
        timeline.press("Home")
        rendered(user)
        handle = widget.locator(".lf-trace-playhead").bounding_box()
        rail = widget.locator(".lf-trace-scroller").bounding_box()
        assert rail["x"] <= handle["x"] <= rail["x"] + rail["width"]
        timeline.press("End")
        rendered(user)
        resized(user, 390 if touch else 1440, 650)
        assert user.evaluate("inspectionView()") == pytest.approx(before, abs=0.003)
        resized(user, 500 if touch else 1000, 900)
        assert user.evaluate("inspectionView()") == pytest.approx(before, abs=0.003)
        widget.get_by_role("button", name=re.compile(r"^Image scale, ")).click()
        widget.get_by_role("button", name="Fit image", exact=True).click()
        rendered(user)
        fitted = user.evaluate("inspectionView()")
        # Fit shows the complete capture at the largest contained size. A
        # short stage can constrain height before the image fills its width.
        fit = canvas.evaluate("""canvas => {
          const image = canvas.querySelector('.lf-trace-picture');
          const r = image.getBoundingClientRect(), c = canvas.getBoundingClientRect();
          return {width: r.width / canvas.clientWidth,
            height: r.height / canvas.clientHeight,
            aspect: r.width / r.height,
            naturalAspect: image.naturalWidth / image.naturalHeight,
            centerX: r.x + r.width / 2 - c.x - canvas.clientLeft - canvas.clientWidth / 2,
            centerY: r.y + r.height / 2 - c.y - canvas.clientTop - canvas.clientHeight / 2};
        }""")
        assert 0 < fit["width"] <= 1.01
        assert 0 < fit["height"] <= 1.01
        assert max(fit["width"], fit["height"]) == pytest.approx(1, abs=0.01)
        assert fit["aspect"] == pytest.approx(fit["naturalAspect"], rel=0.001)
        assert fit["centerX"] == pytest.approx(0, abs=1)
        assert fit["centerY"] == pytest.approx(0, abs=1)
        timeline.focus()
        timeline.press("Home")
        timeline.press("End")
        rendered(user)
        assert user.evaluate("inspectionView()") == pytest.approx(fitted, abs=0.003)


def test_dragging_the_overview_moves_the_zoomed_window_to_the_pointer(browser, serve):
    """A drag across the overview of the whole recording centres the zoomed window
    where the pointer stands, and moves it along as the pointer moves; it never selects
    a capture."""
    url = serve(named_source("playwright-trace-gallery"))
    context = browser.new_context(viewport={"width": 1200, "height": 900})
    user = open_page(browser, url, context=context)
    widget = user.locator("lf-trace")
    rail = widget.locator(".lf-trace-scroller")
    overview = widget.locator(".lf-trace-overview")
    widget.get_by_role("button", name="Zoom in", exact=True).click()
    widget.get_by_role("button", name="Zoom in", exact=True).click()
    rendered(user)
    selection = widget.locator(".lf-trace-position").inner_text()

    def centre():
        return rail.evaluate(
            "el => (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth"
        )

    overview.scroll_into_view_if_needed()
    box = overview.bounding_box()
    y = box["y"] + box["height"] / 2
    user.mouse.move(box["x"] + box["width"] * 0.25, y)
    user.mouse.down()
    rendered(user)
    assert centre() == pytest.approx(0.25, abs=0.03)
    user.mouse.move(box["x"] + box["width"] * 0.6, y, steps=6)
    rendered(user)
    assert centre() == pytest.approx(0.6, abs=0.03)
    user.mouse.up()
    rendered(user)
    assert centre() == pytest.approx(0.6, abs=0.03)
    expect(widget.locator(".lf-trace-position")).to_have_text(selection)


def test_trace_zoom_and_pan_stay_within_the_fitted_recording(browser, serve):
    """Zoom and native panning change only the visible window, never the capture."""
    url = serve(named_source("playwright-trace-gallery"))
    context = browser.new_context(viewport={"width": 480, "height": 900})
    user = open_page(browser, url, context=context)
    widget = user.locator("lf-trace")
    rail = widget.locator(".lf-trace-scroller")

    def moment_positions():
        return widget.locator(".lf-trace-moment-pin").evaluate_all(
            "nodes => nodes.map(node => node.getBoundingClientRect().left)"
        )

    resized(user, 1120, 900)
    first_overview = moment_positions()
    assert len(first_overview) >= 2
    resized(user, 1200, 900)
    resized(user, 1120, 900)
    assert moment_positions() == pytest.approx(first_overview, abs=0.5)

    def visible_ticks():
        return widget.locator(".lf-axis-tick[data-lf-major]").evaluate_all(
            """nodes => nodes.filter(node => {
                const box = node.getBoundingClientRect();
                const rail = node.closest('.lf-trace-scroller').getBoundingClientRect();
                return box.left >= rail.left && box.left < rail.right;
            }).map(node => Number.parseFloat(node.textContent))"""
        )

    for width in (1440, 390):
        resized(user, width, 900)
        zoom_in = widget.get_by_role("button", name="Zoom in", exact=True)
        zoom_out = widget.get_by_role("button", name="Zoom out", exact=True)
        whole = widget.get_by_role("button", name="Whole recording", exact=True)
        if whole.is_enabled():
            whole.click()
        rendered(user)
        expect(zoom_out).to_be_disabled()
        overview = visible_ticks()
        overview_labels = widget.locator(
            ".lf-axis-tick[data-lf-major]"
        ).all_text_contents()
        assert len(overview) > 1
        assert min(overview) == 0, "The whole recording starts at zero"
        overview_span = max(overview) - min(overview)
        zoom_in.click()
        rendered(user)
        detail = visible_ticks()
        assert max(detail) - min(detail) < overview_span

        # Horizontal wheel input pans the window; it never selects a capture.
        selection = widget.locator(".lf-trace-position").inner_text()
        rail.scroll_into_view_if_needed()
        box = rail.bounding_box()
        x = box["x"] + box["width"] / 2
        y = box["y"] + box["height"] / 2
        panned = False
        for direction in (1, -1):
            before_pan = visible_ticks()
            user.mouse.move(x, y)
            user.mouse.wheel(direction * box["width"] / 3, 0)
            rendered(user)
            panned |= visible_ticks() != before_pan
            expect(widget.locator(".lf-trace-position")).to_have_text(selection)
        assert panned, "Horizontal wheel input must pan the zoomed window"
        panned_ticks = visible_ticks()
        resized(user, 1120 if width == 1440 else 480, 900)
        resized(user, width, 900)
        assert visible_ticks() == panned_ticks

        for _ in range(16):
            if zoom_out.is_enabled():
                zoom_out.click()
            rendered(user)
        assert visible_ticks() == overview

        for _ in range(8):
            zoom_in.click()
            rendered(user)
        close_labels = widget.locator(
            ".lf-axis-tick[data-lf-major]"
        ).all_text_contents()
        assert len(close_labels) == len(set(close_labels)), (
            "Close zoom must distinguish millisecond ticks"
        )
        whole.click()
        rendered(user)

        # Pinch (Ctrl+wheel) zooms about the pointer; an oversized reverse
        # gesture stops at the whole recording.
        box = rail.bounding_box()
        x = box["x"] + box["width"] / 2
        y = box["y"] + box["height"] / 2
        user.mouse.move(x, y)
        user.keyboard.down("Control")
        user.mouse.wheel(0, -500)
        user.keyboard.up("Control")
        rendered(user)
        assert visible_ticks() != overview
        user.mouse.move(x, y)
        user.keyboard.down("Control")
        user.mouse.wheel(0, 10000)
        user.keyboard.up("Control")
        rendered(user)
        expect(widget.locator(".lf-axis-tick[data-lf-major]")).to_have_text(
            overview_labels
        )
        assert visible_ticks() == overview

        # Close moments share a flag at the overview; zoom separates them.
        pins = widget.locator(".lf-trace-moment-pin")
        said_by_marks(widget)
        tips = "\n".join(
            pins.evaluate_all("nodes => nodes.map(node => node.dataset.testTip)")
        )
        # Each moment is said once across the flags, on a line of its own: a flag's
        # own under its label, a shared flag's after each label it holds.
        assert re.findall(r"Moment (\d+) · ", tips) == ["1", "2", "3"]
        # The flag of the third moment alone, which its number names.
        third = pins.filter(has_text=re.compile(r"^\s*3\s*$"))
        for _ in range(8):
            if third.count():
                break
            zoom_in.click()
            rendered(user)
        third.click()
        expect_moment(widget, 3)


def test_trace_dense_moments_keep_the_axis_usable_and_page_scoped(browser, serve):
    """Dense moments stay on their exact times in one row of the page flow."""
    source = named_source("playwright-trace-gallery")
    record = json.loads(source.with_suffix(".data.json").read_text())["release-journey"]
    first_page = record["pages"][0]
    record["pages"].append(
        first_page | {"id": first_page["id"] + "-second", "pageId": "page@second"}
    )
    archive = record["archive"]["sha256"]
    page = record["pages"][0]
    checkpoints = [
        (trace_id(archive, "phase", f"{action['id']}-{name}"), stop_time(record, phase))
        for action in record["actions"]
        for name, phase in action["phases"].items()
        if phase["pageId"] == page["id"]
    ]
    frames = [
        image
        for image in record["images"]
        if image["kind"] == "frame" and image["pageId"] == page["id"]
    ]
    assert checkpoints and frames
    last_frame = max(frames, key=lambda image: image["timestamp"])
    frame_target = trace_id(archive, "image", last_frame["id"])
    labels = [
        f"Review condition {chr(65 + index)}: inspect the documentation and API evidence with a long explanatory label"
        for index in range(20)
    ]
    # Several separately authored moments share one exact native point.
    targets = [checkpoints[index % len(checkpoints)][0] for index in range(19)]
    targets.append(frame_target)
    api = next(
        action
        for action in record["actions"]
        if action["pageId"] is None and not action["phases"]
    )
    api_target = trace_id(archive, "phase", f"{api['id']}-end")
    members = "".join(
        f'<lf-trace-bookmark label="{escape(label, quote=True)}" target="{target}"></lf-trace-bookmark>'
        for label, target in zip(labels, targets, strict=True)
    )
    members += f'<lf-trace-bookmark label="Recording setup complete" target="{api_target}"></lf-trace-bookmark>'
    media = {
        image["url"]: (example_media() / Path(image["url"]).name).read_bytes()
        for image in record["images"]
    }
    url = serve(
        leaf_page(
            "Dense trace review",
            f'<h1>Dense trace review</h1><lf-trace id="journey" source="dense-trace">{members}</lf-trace>',
        ),
        packages=("playwright",),
        media=media,
    )
    page_data_model.cmd_data_set(serve.page_dir, "dense-trace", record)
    user = open_page(browser, url)
    resized(user, 1440, 900)
    widget = user.locator("#journey")
    widget.get_by_role("radio", name="Page 1", exact=True).click()
    # The list's numbered rows count the scope's moments; its heading doesn't.
    moments = widget.locator(".lf-trace-bookmark:visible")
    expect(widget.locator(".lf-trace-bookmarks .lf-rows-head")).to_have_text("Moments")
    expect(moments).to_have_count(20)
    timeline = widget.get_by_role("group", name="Recording timeline", exact=True)
    pins = widget.locator(".lf-trace-moment-pin")

    def visible_marks():
        rendered(user)
        reading = widget.evaluate("""node => {
          const timeline = node.querySelector('.lf-trace-timeline').getBoundingClientRect();
          const track = node.querySelector('.lf-trace-track').getBoundingClientRect();
          const edge = 12, span = track.width - 2 * edge;
          const marks = [...node.querySelectorAll(
            '.lf-trace-moment-pin, .lf-trace-input-label, .lf-trace-bar')];
          return {
            inside: marks.every(mark => {
              const r = mark.getBoundingClientRect();
              return r.top >= timeline.top && r.bottom <= timeline.bottom;
            }),
            // Each mark's staff stands on its own recorded time: the left edge,
            // or the right edge of a label pointing back from the scale's end.
            offsets: marks.map(mark => {
              const r = mark.getBoundingClientRect();
              const at = track.left + edge + Number(mark.style.getPropertyValue('--lf-axis-at')) * span;
              return Math.abs((mark.hasAttribute('data-lf-flip') ? r.right : r.left) - at);
            }),
            flags: [...node.querySelectorAll('.lf-trace-moment-pin')].map(pin => {
              const r = pin.getBoundingClientRect();
              return {left: r.left, right: r.right, top: r.top};
            }),
            height: timeline.height,
          };
        }""")
        # The timeline grows with its rows; page scrolling, not an inner
        # viewport, reaches them.
        assert reading["inside"]
        assert max(reading["offsets"]) <= 1, reading["offsets"]
        flags = reading["flags"]
        assert flags, "Dense authored moments must remain present on the time axis"
        assert len({flag["top"] for flag in flags}) == 1, "Moments share one row"
        assert all(
            left["right"] <= right["left"] + 1 for left, right in pairwise(flags)
        ), flags
        assert user.evaluate("document.documentElement.scrollWidth <= innerWidth")
        return reading

    first = visible_marks()
    # A shared flag lists every moment it stands for, in time order.
    said_by_marks(widget)
    tips = "\n".join(
        pins.evaluate_all("nodes => nodes.map(node => node.dataset.testTip)")
    )
    assert re.findall(r" · Moment (\d+) · ", tips) == [
        str(number) for number in range(2, 22)
    ], tips
    pins.first.click()
    expect(widget.locator(".lf-trace-bookmark:visible")).to_have_count(20)
    expect(
        widget.locator(".lf-trace-bookmark:visible .lf-trace-moment-number")
    ).to_have_text([str(number) for number in range(2, 22)])
    native_times = dict(checkpoints) | {frame_target: last_frame["timestamp"]}
    authored_times = [native_times[target] for target in targets]
    assert authored_times != sorted(authored_times), (
        "The fixture must challenge authored ordering"
    )
    origin = record["streams"][0]["monotonicTime"]
    expect(
        widget.locator(".lf-trace-bookmark:visible .lf-trace-moment-time")
    ).to_have_text(
        [f"{(timestamp - origin) / 1000:.3f} s" for timestamp in sorted(authored_times)]
    )
    widget.locator(".lf-trace-bookmarks").get_by_role("button", name=labels[-1]).click()
    expect(widget.locator(".lf-trace-picture")).to_have_attribute(
        "data-lf-datum", frame_target
    )
    # Zooming separates shared flags without changing the timeline's height.
    widget.get_by_role("button", name="Zoom in", exact=True).click()
    widget.get_by_role("button", name="Zoom in", exact=True).click()
    assert visible_marks()["height"] == first["height"]
    widget.get_by_role("button", name="Whole recording", exact=True).click()
    # Page selection is the scope of both the axis pins and their labels.
    expect(widget.get_by_role("radiogroup", name="Recording scope")).to_be_visible()
    before_scope = widget.locator(".lf-trace-position").inner_text()
    before_origin = widget.locator(".lf-trace-body").evaluate(
        "e => e.getBoundingClientRect().top + scrollY"
    )
    widget.get_by_role("radio", name="All pages", exact=True).click()
    expect(moments).to_have_count(21)
    expect(
        widget.locator(".lf-trace-bookmark:visible .lf-trace-moment-number")
    ).to_have_text([str(number) for number in range(1, 22)])
    # An exact target already included in the overview does not narrow it.
    widget.locator(".lf-trace-bookmarks").get_by_role("button", name=labels[-1]).click()
    expect(widget.get_by_role("radio", name="All pages", exact=True)).to_have_attribute(
        "aria-checked", "true"
    )
    expect(widget.locator(f'[data-lf-datum="{frame_target}"]')).to_be_visible()

    widget.locator(".lf-trace-bookmarks").get_by_role(
        "button", name="Recording setup complete"
    ).click()
    expect(widget.locator(f'[data-lf-datum="{api_target}"]')).to_be_visible()
    expect(widget.get_by_role("radio", name="All pages", exact=True)).to_have_attribute(
        "aria-checked", "true"
    )
    expect(
        widget.get_by_role("button", name="Zoom image in", exact=True)
    ).to_be_enabled()
    expect(widget.locator(".lf-trace-caption")).to_contain_text(
        "First capture after this point"
    )
    widget.get_by_role("radio", name="Page 1", exact=True).click()
    expect(widget.locator(".lf-trace-position")).to_have_text(before_scope)
    # Firefox reads a box through float32, a hundred-thousandth of a pixel off.
    assert widget.locator(".lf-trace-body").evaluate(
        "e => e.getBoundingClientRect().top + scrollY"
    ) == pytest.approx(before_origin, abs=0.01)
    expect(moments).to_have_count(20)
    resized(user, 390, 844)
    visible_marks()
    # Keyboard stepping keeps its place on the timeline through a resize.
    timeline.focus()
    timeline.press("ArrowRight")
    resized(user, 320, 844)
    expect(timeline).to_be_focused()
    visible_marks()
    body = widget.locator(".lf-trace-body")
    assert body.evaluate("node => node.scrollHeight <= node.clientHeight + 1")
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True
    )
    phone = open_page(browser, url, context=context)
    chooser = phone.get_by_role("radiogroup", name="Recording scope")
    chooser.scroll_into_view_if_needed()
    rendered(phone)
    stands = chooser.bounding_box()
    # Page 2 has no image, moment or call, so everything the chooser changes shrinks.
    for name in ("Page 2", "Page 1"):
        phone.get_by_role("radio", name=name, exact=True).tap()
        rendered(phone)
        assert chooser.bounding_box() == stands
    phone.locator(".lf-trace-bookmarks").get_by_role("button", name=labels[-1]).tap()
    expect(phone.locator(".lf-trace-picture")).to_have_attribute(
        "data-lf-datum", frame_target
    )
    # A number in a shared flag selects its own moment.
    phone.locator(".lf-trace-moment-pin .lf-trace-word").first.tap()
    first_target = min(targets, key=native_times.__getitem__)
    expect(phone.locator(f'[data-lf-datum="{first_target}"]')).to_be_visible()
    expect_moment(phone, 2, labels[targets.index(first_target)])
    expect(phone.locator(".lf-trace-bookmark-list")).to_be_visible()
    assert phone.evaluate("document.documentElement.scrollWidth <= innerWidth")


def test_trace_numbered_moments_share_a_recording_zero_without_a_zero_stop(
    browser, serve
):
    """Equal-time and zero-boundary moments stay on their times and reachable."""
    source = named_source("playwright-trace-gallery")
    native = json.loads(source.with_suffix(".data.json").read_text())["release-journey"]
    archive = native["archive"]["sha256"]
    page = native["pages"][0]
    actions = [action for action in native["actions"] if action["pageId"] == page["id"]]
    first = min(actions, key=lambda action: action["startTime"])
    origin = first["startTime"] - 15
    # A call without snapshots still supplies its actual Start. Declare a clock
    # beginning 15 ms before it; do not create a synthetic event at recording zero.
    record = native | {
        "streams": [stream | {"monotonicTime": origin} for stream in native["streams"]],
        "actions": [
            action | {"phases": {}} if action["id"] == first["id"] else action
            for action in actions
        ],
    }
    clicks = [action for action in actions if "click" in action["title"]]
    docs = trace_id(archive, "phase", f"{clicks[0]['id']}-after")
    api = trace_id(archive, "phase", f"{clicks[1]['id']}-after")
    labels = ["Inspect documentation", "Recheck that checkpoint", "Inspect the API"]
    members = "".join(
        f'<lf-trace-bookmark label="{label}" target="{target}"></lf-trace-bookmark>'
        for label, target in zip(labels, (docs, docs, api), strict=True)
    )
    media = {
        image["url"]: (example_media() / Path(image["url"]).name).read_bytes()
        for image in record["images"]
    }
    url = serve(
        leaf_page(
            "Numbered trace moments",
            f'<h1>Numbered trace moments</h1><lf-trace id="journey" source="numbered-trace">{members}</lf-trace>'
            f'<lf-sample id="quoted-recording" label="Recording example"><lf-trace id="quoted-journey" source="numbered-trace">{members}</lf-trace></lf-sample>',
        ),
        packages=("playwright",),
        media=media,
    )
    page_data_model.cmd_data_set(serve.page_dir, "numbered-trace", record)
    user = open_page(browser, url)
    resized(user, 1440, 900)
    widget = user.locator("#journey")
    timeline = widget.locator(".lf-trace-timeline")
    # Zero stands at the start of the time scale, inside a margin that keeps
    # its mark and the playhead clear of the edge; it is not a captured stop.
    zero = widget.locator(".lf-axis-tick[data-lf-major]").filter(
        has_text=re.compile(r"^0 s$")
    )
    expect(zero).to_have_count(1)
    zero_box = zero.bounding_box()
    axis_box = widget.locator(".lf-trace-scroller").bounding_box()
    assert axis_box["x"] <= zero_box["x"] < axis_box["x"] + axis_box["width"]
    assert zero_box["x"] - axis_box["x"] >= 10
    timeline_control = widget.get_by_role(
        "group", name="Recording timeline", exact=True
    )
    timeline_control.focus()
    expect(timeline_control).to_be_focused()
    user.keyboard.press("Home")
    expect(widget.locator(".lf-trace-position")).to_have_text(
        f"{((first['startTime']) - record['streams'][0]['monotonicTime']) / 1000:.3f} s"
    )
    expect(widget.locator(".lf-trace-phase")).to_have_text("Start")
    coordinate = trace_id(archive, "phase", f"{first['id']}-start")
    expect(widget.locator(f'[data-lf-datum="{coordinate}"]')).to_be_visible()
    navigate_at(timeline, 0)
    expect(widget.locator(f'[data-lf-datum="{coordinate}"]')).to_be_visible()
    # Moments at one time share a flag listing both; a later one has its own.
    pins = widget.locator(".lf-trace-moment-pin")
    expect(pins).to_have_text(["1 2", "3"])
    shared, solo = pins.nth(0), pins.nth(1)
    docs_time = (stop_time(record, clicks[0]["phases"]["after"]) - origin) / 1000
    api_time = (stop_time(record, clicks[1]["phases"]["after"]) - origin) / 1000
    # What a flag says to a pointer is its tooltip.
    tip = user.locator(".lf-preview")
    for color_scheme in ("light", "dark"):
        user.emulate_media(color_scheme=color_scheme)
        shared.hover()
        expect(tip).to_be_visible()
        # The flag names its count and each moment's words on a line of its own.
        expect(tip.locator(".lf-preview-word")).to_be_visible()
        expect(tip.locator(".lf-preview-word, .lf-preview-detail")).to_have_text(
            [
                "2 moments",
                f"{labels[0]} · Moment 1 · {docs_time:.3f} s",
                f"{labels[1]} · Moment 2 · {docs_time:.3f} s",
            ]
        )
        # Its face is what is drawn, ink on its ground.
        reading = tip.locator(".lf-preview-face").evaluate(
            """node => {
              const canvas = document.createElement('canvas');
              canvas.width = canvas.height = 1;
              const context = canvas.getContext('2d', {willReadFrequently: true});
              const luminance = color => {
                context.clearRect(0, 0, 1, 1);
                context.fillStyle = color;
                context.fillRect(0, 0, 1, 1);
                return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)]
                  .map(channel => channel / 255)
                  .map(channel => channel <= .04045
                    ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
                  .reduce((sum, channel, index) =>
                    sum + channel * [.2126, .7152, .0722][index], 0);
              };
              const style = getComputedStyle(node);
              const [light, dark] = [luminance(style.color), luminance(style.backgroundColor)]
                .sort((a, b) => b - a);
              return {contrast: (light + .05) / (dark + .05)};
            }"""
        )
        assert reading["contrast"] >= 4.5, (color_scheme, reading)
        # The tooltip never covers the flag it describes, standing beside its lane or
        # above or below it.
        tip_box, pin_box = tip.bounding_box(), shared.bounding_box()
        assert (
            tip_box["y"] + tip_box["height"] <= pin_box["y"] + 1
            or tip_box["y"] >= pin_box["y"] + pin_box["height"] - 1
            or tip_box["x"] + tip_box["width"] <= pin_box["x"] + 1
            or tip_box["x"] >= pin_box["x"] + pin_box["width"] - 1
        ), (tip_box, pin_box)
    user.emulate_media(color_scheme="light")
    user.mouse.move(0, 0)
    expect(tip).to_be_hidden()
    rows = widget.locator(".lf-trace-bookmarks")
    # A shared flag selects its first moment; the list reaches the others.
    shared.click()
    expect(widget.locator(f'[data-lf-datum="{docs}"]')).to_be_visible()
    expect_moment(widget, 1, labels[0])
    expect(rows.locator(".lf-trace-moment-number")).to_have_text(["1", "2", "3"])
    solo.hover()
    expect(tip).to_have_text(f"{labels[2]}Moment 3 · {api_time:.3f} s")
    solo.click()
    expect(widget.locator(f'[data-lf-datum="{api}"]')).to_be_visible()
    expect(solo).to_have_attribute("data-lf-current", "")
    for index, (label, target) in enumerate(
        zip(labels, (docs, docs, api), strict=True)
    ):
        row = rows.get_by_role("button", name=re.compile(re.escape(label)))
        expect(row.locator(".lf-trace-moment-number")).to_have_text(str(index + 1))
        row.click()
        expect(widget.locator(f'[data-lf-datum="{target}"]')).to_be_visible()
        expect_moment(widget, index + 1, label)
    quoted = user.locator("#quoted-journey")
    expect(quoted.locator(".lf-trace-moment-pin")).to_have_text(["1 2", "3"])
    expect(quoted.locator(".lf-trace-timeline")).to_have_js_property("tabIndex", -1)
    quoted_position = quoted.locator(".lf-trace-position").inner_text()
    quoted.locator(".lf-trace-moment-pin").last.click()
    expect(quoted.locator(".lf-trace-position")).to_have_text(quoted_position)
    expect(quoted.locator(".lf-trace-bookmark .lf-trace-moment-number")).to_have_text(
        ["1", "2", "3"]
    )
    for index in range(3):
        expect(quoted.locator(".lf-trace-bookmark").nth(index)).to_be_disabled()

    # A real recording may begin with a bookmarked call at zero, followed by
    # another in the first millisecond. Neither its number nor the playhead may
    # leave the time scale, including after a narrow resize.
    user.close()
    setup = min(native["actions"], key=lambda action: action["startTime"])
    start = setup["startTime"]
    nearby = setup | {
        "id": setup["id"] + "-nearby",
        "startTime": start + 1,
        "endTime": start + 2,
    }
    middle = setup | {
        "id": setup["id"] + "-middle",
        "startTime": (start + setup["endTime"]) / 2,
        "endTime": None,
    }
    boundary_record = native | {
        "streams": [stream | {"monotonicTime": start} for stream in native["streams"]],
        "pages": [],
        "actions": [setup, nearby, middle],
        "images": [],
    }
    boundary_targets = [
        trace_id(archive, "phase", f"{action['id']}-start")
        for action in (setup, nearby, middle)
    ]
    boundary_members = "".join(
        f'<lf-trace-bookmark label="Boundary {index}" target="{target}"></lf-trace-bookmark>'
        for index, target in enumerate(boundary_targets)
    )
    boundary_url = serve(
        leaf_page(
            "Recording boundary",
            f'<h1>Recording boundary</h1><lf-trace id="boundary" source="boundary-trace">{boundary_members}</lf-trace>',
        ),
        packages=("playwright",),
    )
    page_data_model.cmd_data_set(serve.page_dir, "boundary-trace", boundary_record)
    user = open_page(browser, boundary_url)
    widget = user.locator("#boundary")
    for width in (1440, 390, 1440):
        resized(user, width, 900)
        rendered(user)
        rail_box = widget.locator(".lf-trace-scroller").bounding_box()
        boxes = widget.locator(".lf-trace-moment-pin").evaluate_all(
            "nodes => nodes.map(node => node.getBoundingClientRect().toJSON())"
        )
        assert boxes
        for box in boxes:
            assert box["x"] >= rail_box["x"]
            assert box["x"] + box["width"] <= rail_box["x"] + rail_box["width"] + 0.5
        for index, target in enumerate(boundary_targets):
            widget.locator(".lf-trace-bookmarks").get_by_role(
                "button", name=re.compile(f"Boundary {index}")
            ).click()
            expect(widget.locator(f'[data-lf-datum="{target}"]')).to_be_visible()
            rendered(user)
            handle = widget.locator(".lf-trace-playhead-handle").bounding_box()
            line = widget.locator(".lf-trace-playhead").bounding_box()
            # Handle and line share the one time coordinate, including at zero.
            assert handle["x"] + handle["width"] / 2 == pytest.approx(
                line["x"] + line["width"] / 2, abs=0.5
            )
            assert line["x"] >= rail_box["x"]
            mark = widget.locator(".lf-trace-playhead-handle").evaluate(
                "node => { const r = node.getBoundingClientRect();"
                " const after = getComputedStyle(node, '::after');"
                " return {top: r.top + parseFloat(after.top), height: parseFloat(after.height)}; }"
            )
            labels_clear = widget.evaluate(
                """(node, mark) => [...node.querySelectorAll('.lf-axis-tick[data-lf-major]')]
                  .every(label => {
                    const text = document.createRange();
                    text.selectNodeContents(label);
                    const box = text.getBoundingClientRect();
                    return box.bottom <= mark.top + 0.5;
                  })""",
                mark,
            )
            assert labels_clear, (
                "The playhead's mark must leave the time labels readable"
            )


def test_trace_frames_retain_saved_elements_and_disclosure_stays_closable(
    browser, serve
):
    """A filmstrip capture changes pixels without clearing the last saved tree."""
    source = named_source("playwright-trace-gallery")
    record = json.loads(source.with_suffix(".data.json").read_text())["release-journey"]
    user = open_page(browser, serve(source))
    widget = user.locator("lf-trace")
    timeline = widget.locator(".lf-trace-timeline")
    action = next(
        action
        for action in record["actions"]
        if action["phases"].get("after", {}).get("tree", {}).get("nodes")
    )
    inputs = [action for action in record["actions"] if action["input"]]
    expect(widget.locator(".lf-trace-input-bar")).to_have_count(len(inputs))
    pointer = next(
        action
        for action in inputs
        if action["input"]["point"] and action["input"]["viewport"]
    )
    navigate_to_phase(
        timeline,
        trace_id(record["archive"]["sha256"], "phase", f"{pointer['id']}-after"),
    )
    # The After checkpoint names the input it follows rather than suggesting a
    # click is happening; the Input checkpoint precedes its dispatch.
    assert (
        stop_time(record, pointer["phases"]["after"])
        > pointer["phases"]["action"]["timestamp"]
    )
    expect(widget.locator(".lf-trace-input-badge")).to_have_text("after Click")
    after = stop_time(record, pointer["phases"]["after"])
    following = min(
        (action for action in inputs if action["startTime"] > after),
        key=lambda action: action["startTime"],
    )
    sent = pointer["phases"]["action"]["timestamp"]
    widget.get_by_role("button", name="Zoom in", exact=True).click()
    widget.get_by_role("button", name="Zoom in", exact=True).click()
    # Both presses fall on the first call or just past it. Scrolling to the next
    # call can put the first press behind the column of lane names.
    bar = widget.locator(f'.lf-trace-input-bar[data-lf-id="{pointer["id"]}"]')
    bar.scroll_into_view_if_needed()
    rendered(user)
    first, last = (
        widget.locator(
            f'.lf-trace-input-bar[data-lf-id="{action["id"]}"]'
        ).bounding_box()
        for action in (pointer, following)
    )
    scale = (last["x"] - first["x"]) / (following["startTime"] - pointer["startTime"])
    ruler = widget.locator(".lf-trace-ruler").bounding_box()
    origin = record["streams"][0]["monotonicTime"]

    def stand_at(time):
        user.mouse.click(
            first["x"] + (time - pointer["startTime"]) * scale, ruler["y"] + 8
        )
        rendered(user)
        at = float(widget.locator(".lf-trace-position").inner_text().removesuffix(" s"))
        return at * 1000 + origin

    # Inside the call, before it sends the click, the click is still to come: the
    # image marks nothing, though the Input lane's bar says one is under way.
    assert pointer["startTime"] < stand_at((pointer["startTime"] + sent) / 2) < sent
    expect(widget.locator(".lf-trace-input-badge")).to_be_hidden()
    expect(widget.locator(".lf-trace-input-point")).to_be_hidden()
    # Past the call, the sent click stays marked a moment, so playback at recorded
    # pace shows where it landed.
    gap = (max(after, pointer["endTime"]) + following["startTime"]) / 2
    assert gap < sent + 500
    assert max(after, pointer["endTime"]) < stand_at(gap) < following["startTime"]
    expect(widget.locator(".lf-trace-input-badge")).to_have_text("after Click")
    expect(widget.locator(".lf-trace-input-point")).to_be_visible()
    navigate_to_phase(
        timeline,
        trace_id(record["archive"]["sha256"], "phase", f"{pointer['id']}-action"),
    )
    expect(widget.locator(".lf-trace-input-badge")).to_have_text("next: Click")
    expect(widget.locator(".lf-trace-input-point")).to_be_visible()

    def lands_on_its_point(input_action):
        """The recorded pointer's mark stands at its point in the shown capture,
        which scales the viewport by its width whatever its own height."""
        # One read of both: a landing may still be scrolling the page.
        point_box, image_box = widget.evaluate("""widget => [
          widget.querySelector('.lf-trace-input-point'),
          widget.querySelector('.lf-trace-picture'),
        ].map(node => node.getBoundingClientRect().toJSON())""")
        scale = image_box["width"] / input_action["input"]["viewport"]["width"]
        for axis, size in (("x", "width"), ("y", "height")):
            assert point_box[axis] + point_box[size] / 2 == pytest.approx(
                image_box[axis] + input_action["input"]["point"][axis] * scale, abs=1
            ), (axis, point_box, image_box)

    lands_on_its_point(pointer)
    # Playing, the badge names the input alone: whether the shown image is next to,
    # during or after the call changes faster than it can be read.
    widget.evaluate("""widget => {
      const badge = widget.querySelector('.lf-trace-input-badge');
      window.badgeTexts = [];
      window.badgeWatch = new MutationObserver(() => {
        if (!badge.hidden && widget.querySelector('[data-lf-playing]'))
          window.badgeTexts.push(badge.textContent);
      });
      window.badgeWatch.observe(badge, {
        attributes: true, childList: true, characterData: true, subtree: true,
      });
    }""")
    # Hold playback time while the driver reads the short recording and presses Pause.
    # A slow driver must not let the film finish before that press is dispatched.
    user.clock.install()
    user.clock.pause_at(user.evaluate("Date.now()") / 1000 + 1)
    widget.get_by_role("button", name="Play", exact=True).click()
    user.clock.run_for(300)
    expect(widget.locator(".lf-trace-input-badge")).to_have_text("Click")
    widget.get_by_role("button", name="Pause", exact=True).click()
    user.clock.resume()
    texts = user.evaluate(
        "() => { window.badgeWatch.disconnect(); return window.badgeTexts }"
    )
    assert texts and set(texts) == {"Click"}, texts
    expect(widget.locator(".lf-trace-input-badge")).to_have_text(
        re.compile(r"^((during|after) Click)?$")
    )
    # A screencast frame crops the viewport's foot: its height is not the
    # viewport's scaled by its width.
    last_frame = max(
        (image for image in record["images"] if image["kind"] == "frame"),
        key=lambda image: image["timestamp"],
    )
    viewport = pointer["input"]["viewport"]
    assert last_frame["height"] / last_frame["width"] < (
        viewport["height"] / viewport["width"] - 0.05
    )
    widget.locator(".lf-trace-bookmarks").get_by_role(
        "button", name="Last filmstrip image"
    ).click()
    rendered(user)
    expect(widget.locator(".lf-trace-input-point")).to_be_visible()
    lands_on_its_point(
        max(
            (
                action
                for action in inputs
                if action["input"]["point"]
                and action["phases"]["action"]["timestamp"] <= last_frame["timestamp"]
            ),
            key=lambda action: action["phases"]["action"]["timestamp"],
        )
    )
    phase_id = trace_id(record["archive"]["sha256"], "phase", f"{action['id']}-after")
    navigate_to_phase(timeline, phase_id)
    summary = widget.locator(".lf-trace-tree summary")
    details = widget.locator(".lf-trace-tree")
    summary.click()
    expect(details).to_have_attribute("open", "")
    count = widget.locator(".lf-trace-node").count()
    assert count > 0
    # Step to a filmstrip frame after this captured tree. Its identity remains
    # the checkpoint that produced it, and the disclosure label never changes.
    timeline.focus()
    images = widget.locator(".lf-trace-images")
    for _ in range(100):
        timeline.press("ArrowRight")
        # The caption names a frame once its Viewer commits, and the next press
        # cancels a Viewer still decoding: read each stop's committed capture.
        rendered(user)
        expect(images).not_to_have_attribute("aria-busy", "true")
        rendered(user)
        if "Captured frame" in widget.locator(".lf-trace-caption").inner_text():
            break
    else:
        raise AssertionError("No captured frame after the populated checkpoint")
    expect(summary).to_have_text("Saved elements")
    assert widget.locator(".lf-trace-node").count() > 0
    summary.click()
    expect(details).not_to_have_attribute("open", "")
    summary.focus()
    user.keyboard.press("Enter")
    expect(details).to_have_attribute("open", "")
    user.keyboard.press("Enter")
    expect(details).not_to_have_attribute("open", "")
    # A stored reading from a scrolled tree must not reopen its disclosure when
    # the user returns to an empty early checkpoint and deliberately closes it.
    timeline.focus()
    timeline.press("End")
    summary.click()
    details.hover()
    user.mouse.wheel(0, 400)
    user.wait_for_function("document.querySelector('lf-trace details').scrollTop > 0")
    rendered(user)
    widget.get_by_role("button", name="First capture", exact=True).click()
    rendered(user)
    summary.click()
    rendered(user)
    expect(details).not_to_have_attribute("open", "")
    expect(widget.locator(".lf-trace-caption")).to_contain_text(
        "First capture after this point"
    )


def test_trace_play_press_belongs_to_its_pointer_click(browser, serve):
    """A held Pause keeps its meaning; a canceled press leaves keyboard Play free."""
    source = named_source("playwright-trace-gallery")
    user = browser.new_page()
    user.goto(serve(source))
    wait_until_ready(user)
    widget = user.locator("lf-trace")
    play = widget.get_by_role("button", name="Play", exact=True)
    pause = widget.get_by_role("button", name="Pause", exact=True)
    # Hold the recording clock first: on the wall clock, playback can end before
    # a loaded runner's next click reaches Pause.
    user.clock.install(time=0)
    user.clock.pause_at(1)
    play.click()
    pause.click()
    for canceled in (True, False):
        widget.get_by_role("button", name="First capture", exact=True).click()
        play.click()
        expect(pause).to_be_visible()
        box = pause.bounding_box()
        user.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        user.mouse.down()
        if canceled:
            user.mouse.move(box["x"] + box["width"] + 60, box["y"] + 100)
            user.mouse.up()
        # Playback may wait for an image to decode. Let its clock continue after
        # that asynchronous work instead of advancing a fixed span while paused.
        user.clock.resume()
        expect(play).to_be_visible()
        user.clock.pause_at(user.evaluate("() => Date.now() / 1000") + 1)
        if not canceled:
            user.mouse.up()
            expect(play).to_be_visible()
        play.focus()
        play.press("Enter")
        expect(pause).to_be_visible()
        pause.click()


from browser.test_render_playwright_trace import (
    assert_row_shown,
    landed_row,
    scrolled_closed_tree,
)
from render_harness import (
    PREVIEW,
    scroll_settled,
)


def test_trace_results_can_be_read_and_compared_on_a_phone(browser, serve):
    """Result names stay readable and switching recordings keeps their evidence in view."""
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
        measured = moment.evaluate("""row => {
          const label = row.querySelector('.lf-trace-moment-label');
          const box = row.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(label);
          return {horizontal: label.scrollWidth - label.clientWidth,
            words: [...range.getClientRects()].every(r =>
              r.left >= box.left && r.right <= box.right &&
              r.top >= box.top && r.bottom <= box.bottom)};
        }""")
        assert measured["horizontal"] <= 1, measured
        assert measured["words"], measured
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
    """A Moment naming a saved element shows its row in the tree and the page.

    The reader scrolled this checkpoint's tree and closed it, so opening the tree
    has a reading to restore. The Moment's landing is newer and stands. Its
    checkpoint is already shown, so no image decode delays the landing past the
    restore; that delay is what let this pass on some runs. Smooth motion is cut
    short by any later scroll write, so both motions run. A row inside the window
    but below the tree's own box is not shown either.
    """
    user, widget, _ = scrolled_closed_tree(browser, serve, motion)
    saved = widget.locator(".lf-trace-bookmarks").get_by_role(
        "button", name=re.compile("Saved element")
    )
    saved.click()
    landed = landed_row(user)
    assert landed["open"]
    assert_row_shown(landed)

    # The open tree back at its start, its top near the window's: the row is
    # inside the window, below what the tree shows.
    user.set_viewport_size({"width": 1280, "height": 900})
    rendered(user)
    widget.locator(".lf-trace-tree").evaluate(
        "tree => { tree.scrollTop = 0;"
        " scrollBy(0, tree.getBoundingClientRect().top - 120); }"
    )
    rendered(user)
    saved.evaluate("button => button.click()")
    landed = landed_row(user)
    user.context.close()
    assert_row_shown(landed)


def test_trace_replaces_captures_without_blank_pixels_or_layout_displacement(
    browser, serve
):
    """Delayed native media keeps the old pixels and exact identity until an atomic swap."""
    source = named_source("playwright-trace-gallery")
    record = json.loads(source.with_suffix(".data.json").read_text())["release-journey"]
    last = [image for image in record["images"] if image["kind"] == "frame"][-1]
    url = serve(source)
    user = browser.new_page()
    held = []
    armed = False

    def gate(route):
        if armed and route.request.url.endswith(last["url"]):
            held.append(route)
        else:
            route.continue_()

    user.route("**/media/**", gate)
    user.goto(url)
    wait_until_ready(user)
    widget = user.locator("lf-trace")
    raster = widget.locator(".lf-trace-picture")
    scale = widget.get_by_role("button", name=re.compile(r"^Image scale, "))
    expect(scale).to_have_text("Fit")
    scale.focus()
    scale.press("Enter")
    expect(widget.get_by_role("button", name="Fit image", exact=True)).to_be_focused()
    widget.get_by_role("button", name="Actual size", exact=True).click()
    expect(scale).to_have_text("100%")
    expect(scale).to_be_focused()
    scale.press("Enter")
    expect(widget.get_by_role("button", name="Actual size", exact=True)).to_be_focused()
    widget.get_by_role("button", name="Actual size", exact=True).press("Escape")
    expect(scale).to_be_focused()
    viewport = widget.locator(".lf-trace-image-viewport")
    viewport.focus()
    viewport.press("ArrowLeft")
    viewport.press("ArrowUp")

    def image_view():
        return raster.evaluate("""image => {
          const r = image.getBoundingClientRect();
          const c = image.closest('.lf-trace-canvas').getBoundingClientRect();
          return {x: r.x - c.x, y: r.y - c.y, width: r.width};
        }""")

    before_view = image_view()
    before_id = raster.get_attribute("data-lf-datum")
    raster.click(modifiers=["Alt"])
    expect(user.locator(".lf-response-control")).to_be_visible()
    user.keyboard.insert_text("Keep this original captured image.")
    with sending(user, "a comment on the original captured image"):
        user.keyboard.press("Enter")
    user.keyboard.press("Escape")
    target = trace_id(record["archive"]["sha256"], "image", last["id"])
    assert before_id != target
    before_caption = widget.locator(".lf-trace-caption").inner_text()
    before_height = widget.locator(".lf-trace-images").bounding_box()["height"]
    user.evaluate("""() => {
      window.captureFrames = [];
      window.watchCapture = true;
      const sample = () => {
        const w = document.querySelector('lf-trace');
        const host = w.querySelector('.lf-trace-images');
        const images = [...host.querySelectorAll('.lf-trace-picture')].filter(i => {
          const style = getComputedStyle(i);
          return style.visibility === 'visible' && i.complete && i.getBoundingClientRect().width > 0;
        });
        window.captureFrames.push({visible: images.length, height: host.getBoundingClientRect().height,
          ids: images.map(i => i.getAttribute('data-lf-datum'))});
        if (window.watchCapture) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    }""")
    armed = True
    widget.locator(".lf-trace-bookmarks").get_by_role(
        "button", name="Last filmstrip image"
    ).click()
    holding(user, held, 1, "next captured image")
    # Zooming and panning time must not restore the old image's position while
    # media prepares.
    position = widget.locator(".lf-trace-position")
    requested_position = position.inner_text()
    widget.get_by_role("button", name="Zoom in", exact=True).click()
    rail = widget.locator(".lf-trace-scroller")
    rail.scroll_into_view_if_needed()
    box = rail.bounding_box()
    user.mouse.move(box["x"] + box["width"] * 0.6, box["y"] + box["height"] / 2)
    user.mouse.wheel(-120, 0)
    expect(position).to_have_text(requested_position)
    expect(raster).to_have_attribute("data-lf-datum", before_id)
    expect(widget.locator(".lf-trace-caption")).to_have_text(before_caption)
    assert widget.locator(".lf-trace-images").bounding_box()["height"] == before_height
    user.evaluate(
        "() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))"
    )
    expect(widget.locator(".lf-trace-images")).to_have_attribute("aria-busy", "true")
    # Following a comment while its pixels remain visible must cancel the
    # pending replacement too; current inventory alone cannot settle navigation.
    user.keyboard.press("t")
    expect(widget.locator(".lf-trace-images")).not_to_have_attribute(
        "aria-busy", "true"
    )
    armed = False
    for route in held:
        route.continue_()
    rendered(user)
    expect(raster).to_have_attribute("data-lf-datum", before_id)
    user.keyboard.press("Escape")
    widget.locator(".lf-trace-bookmarks").get_by_role(
        "button", name="Last filmstrip image"
    ).click()
    expect(raster).to_have_attribute("data-lf-datum", target)
    rendered(user)
    after_view = image_view()
    assert all(abs(after_view[key] - value) <= 1 for key, value in before_view.items())
    frames = user.evaluate(
        "() => {window.watchCapture = false; return window.captureFrames}"
    )
    assert len(frames) >= 2
    assert all(
        frame["visible"] == 1 and frame["ids"][0] in (before_id, target)
        for frame in frames
    ), frames
    assert (
        max(frame["height"] for frame in frames)
        - min(frame["height"] for frame in frames)
        <= 1
    ), frames
    expect(widget.locator(".lf-trace-picture")).to_have_count(1)


def test_trace_overview_shows_every_row_and_preserves_page_scrolling(browser, serve):
    """The initial overview exposes every mark and lane without inner scrolling."""
    url = serve(named_source("playwright-trace-gallery"))
    for width, height in ((1440, 600), (480, 520)):
        context = browser.new_context(
            viewport={"width": width, "height": height}, color_scheme="dark"
        )
        user = context.new_page()
        user.goto(url)
        wait_until_ready(user)
        widget = user.locator("lf-trace")
        stage = widget.locator(".lf-trace-stage")
        tools = widget.locator(".lf-trace-image-tools")
        metadata = widget.locator(".lf-trace-metadata")
        assert (
            widget.locator(".lf-trace-image-viewport").bounding_box()["height"] >= 180
        )
        assert tools.bounding_box()["y"] + tools.bounding_box()["height"] <= (
            stage.bounding_box()["y"] + stage.bounding_box()["height"] + 1
        )
        assert metadata.bounding_box()["y"] >= (
            tools.bounding_box()["y"] + tools.bounding_box()["height"]
        )
        timeline = widget.get_by_role("group", name="Recording timeline", exact=True)
        timeline.scroll_into_view_if_needed()
        # The panel's floating field stands over the window's foot, and the root's
        # scroll padding leaves that band to it, so a timeline the browser counts as
        # in view can still end under the field. Scroll on until it ends above.
        timeline.evaluate("""node => scrollBy(0, Math.max(0,
          node.getBoundingClientRect().bottom
          - document.querySelector('.lf-fp-field').getBoundingClientRect().top))""")
        marks = widget.locator(
            ".lf-trace-moment-pin, .lf-trace-input-label, .lf-trace-bar"
        )
        assert marks.count() > 0
        # Every mark fits inside the timeline and is directly pointable; the
        # timeline scrolls only sideways, and only when zoomed.
        hidden = marks.evaluate_all("""marks => marks.flatMap(mark => {
          const r = mark.getBoundingClientRect();
          const c = mark.closest('.lf-trace-scroller').getBoundingClientRect();
          const hit = document.elementFromPoint(r.x + Math.min(r.width / 2, 3),
            r.y + r.height / 2);
          return r.top >= c.top && r.bottom <= c.bottom
            && r.left >= c.left && r.right <= c.right + 0.5
            && (hit === mark || mark.contains(hit)) ? [] : [{
              label: mark.textContent.trim() || mark.className,
              bounds: r.toJSON(), coveredBy: hit?.className,
            }];
        })""")
        assert hidden == [], hidden
        assert widget.locator(".lf-trace-scroller").evaluate(
            "node => node.scrollHeight <= node.clientHeight && node.scrollWidth <= node.clientWidth"
        )
        before_scroll = user.evaluate("scrollY")
        timeline.hover()
        user.mouse.wheel(0, 300)
        user.wait_for_function("before => scrollY >= before + 250", arg=before_scroll)
        rendered(user)
        widget.get_by_role("button", name=re.compile(r"^Image scale, ")).click()
        actual = widget.get_by_role("button", name="Actual size", exact=True)
        assert actual.evaluate("""button => {
          const r = button.getBoundingClientRect();
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return hit === button || button.contains(hit);
        }""")
        box = actual.bounding_box()
        user.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        # Keyboard stepping moves the playhead, not the whole-recording window.
        timeline.focus()
        ruler_reading = "nodes => nodes.map(node => [node.textContent, node.getBoundingClientRect().x])"
        ruler = widget.locator(".lf-axis-tick[data-lf-major]")
        time_window = ruler.evaluate_all(ruler_reading)
        position = widget.locator(".lf-trace-position")
        for _ in range(4):
            before = position.inner_text()
            user.keyboard.press("ArrowRight")
            expect(position).not_to_have_text(before)
            rendered(user)
            assert ruler.evaluate_all(ruler_reading) == time_window
        # The ruler's labels and the caption are one kind of small fact, set in
        # one font and ink.
        small_type = """node => {
          const style = getComputedStyle(node);
          return [style.fontSize, style.fontFamily, style.color];
        }"""
        assert ruler.first.evaluate(small_type) == widget.locator(
            ".lf-trace-caption"
        ).evaluate(small_type)


def test_trace_comparison_prepaint_shows_only_its_opening_recording(browser, serve):
    """Holding the chooser module cannot expose a second recording before it draws.
    A recording in a wrapper, here a <figure> with its caption and no id, shows and
    hides with it, before the module draws, after, and across a reload, which tells
    the two anonymous wrappers apart by the recording inside."""
    source = named_source("playwright-paired-results")
    url = serve(source, packages=("playwright",))
    user = browser.new_page()
    held = []
    user.route("**/widgets/lf-trace-compare.js", lambda route: held.append(route))
    user.goto(url, wait_until="commit")
    workspace = user.locator("lf-trace-compare")
    holding(user, held, 1, "comparison module")
    expect(workspace.locator(":scope > figure")).to_have_count(2)
    expect(workspace.locator(":scope > figure").first).to_be_visible()
    expect(workspace.locator(":scope > figure").last).to_be_hidden()
    # The hidden view draws no box at all, so its caption takes no room either.
    drawn = workspace.evaluate("""node => [...node.querySelectorAll(':scope > [data-lf-view]')]
        .map(child => child.getBoundingClientRect().height > 0)""")
    assert drawn == [True, False]
    # The room held while the module loads is the chooser it draws, so the shown
    # recording stays where it first painted.
    opening = user.locator("#paired-before")
    top = "node => node.getBoundingClientRect().top + scrollY"
    before = opening.evaluate(top)
    user.unroute("**/widgets/lf-trace-compare.js")
    for route in held:
        route.continue_()
    wait_until_ready(user)
    expect(workspace.locator(".lf-trace-compare-controls")).to_be_visible()
    assert opening.evaluate(top) == pytest.approx(before, abs=0.5)
    user.locator('lf-trace-compare [role="radio"]').filter(has_text="After").click()
    wrapper = user.locator("figure:has(#paired-after)")
    expect(wrapper.locator("figcaption")).to_be_visible()
    expect(user.locator("#paired-after")).to_be_visible()
    expect(user.locator("#paired-before")).to_be_hidden()
    wait_until_ready(user)
    # Neither wrapper has an id; a reload reopens the chosen one by its recording.
    user.reload()
    wait_until_ready(user)
    expect(wrapper.locator("figcaption")).to_be_visible()
    expect(user.locator("#paired-before")).to_be_hidden()
    user.locator('lf-trace-compare [role="radio"]').filter(has_text="Before").click()
    expect(wrapper).to_be_hidden()


def test_trace_images_stand_at_their_own_capture_times(browser, serve):
    """The image on screen is never captured after the playhead, and calls that
    overlap keep their own rows through every redraw."""
    source = named_source("playwright-trace-gallery")
    record = json.loads(source.with_suffix(".data.json").read_text())["release-journey"]
    # Make the context's first call overlap the next one.
    calls = sorted(
        (action for action in record["actions"] if not action["input"]),
        key=lambda action: action["startTime"],
    )
    calls[0]["endTime"] = calls[1]["startTime"] + 100
    media = {
        image["url"]: (example_media() / Path(image["url"]).name).read_bytes()
        for image in record["images"]
    }
    url = serve(
        leaf_page(
            "Capture times",
            '<h1>Capture times</h1><lf-trace id="journey" source="timed-trace"></lf-trace>',
        ),
        packages=("playwright",),
        media=media,
    )
    page_data_model.cmd_data_set(serve.page_dir, "timed-trace", record)
    user = open_page(browser, url)
    resized(user, 1280, 900)
    widget = user.locator("#journey")
    timeline = widget.get_by_role("group", name="Recording timeline", exact=True)
    position = widget.locator(".lf-trace-position")
    selection = widget.locator(".lf-trace-selection")
    rows = "nodes => nodes.map(node => Math.round(node.getBoundingClientRect().top))"
    bars = widget.locator(".lf-trace-call-bar")
    first_rows = bars.evaluate_all(rows)
    assert len(set(first_rows)) == 2, first_rows
    # Step through every stop: a stop shows the image captured at its time or the
    # latest one before it, never a later one.
    timeline.focus()
    timeline.press("Home")
    for _ in range(40):
        rendered(user)
        shown = re.match(r"Image from ([0-9.]+) s", selection.inner_text())
        at = float(position.inner_text().removesuffix(" s"))
        preview = (
            "First capture after this point"
            in widget.locator(".lf-trace-caption").inner_text()
        )
        if shown and not preview:
            assert float(shown[1]) <= at, (shown[1], at)
        before = position.inner_text()
        timeline.press("ArrowRight")
        if position.inner_text() == before:
            break
    assert bars.evaluate_all(rows) == first_rows, "Rows hold through redraws"
    # Scrubbing anywhere shows the latest image at or before the pointer.
    ruler = widget.locator(".lf-trace-ruler").bounding_box()
    for fraction in (0.2, 0.45, 0.6, 0.75, 0.9):
        user.mouse.click(ruler["x"] + ruler["width"] * fraction, ruler["y"] + 8)
        rendered(user)
        shown = re.match(r"Image from ([0-9.]+) s", selection.inner_text())
        at = float(position.inner_text().removesuffix(" s"))
        preview = (
            "First capture after this point"
            in widget.locator(".lf-trace-caption").inner_text()
        )
        if shown and not preview:
            assert float(shown[1]) <= at + 0.0005, (fraction, shown[1], at)


@pytest.mark.parametrize(
    ("engine", "width"),
    [
        ("browser", 1400),
        ("firefox_browser", 1400),
        ("browser", 320),
        ("firefox_browser", 320),
    ],
)
def test_timeline_marks_say_their_words_beside_them_inside_the_window(
    request, serve, engine, width
):
    """A timeline's marks each say their whole words when pointed at, in a tooltip
    inside the window that never covers its own mark, at a desktop width and a phone's,
    and after zoom changes which marks stand at the timeline's edges. It stands by the
    lane the mark is in and takes no pointer, so the marks it stands over stay in reach."""
    browser = request.getfixturevalue(engine)
    record = json.loads(
        (ROOT / "examples/developer/playwright-trace-gallery.data.json").read_text()
    )["release-journey"]
    media = {
        image["url"]: (example_media() / Path(image["url"]).name).read_bytes()
        for image in record["images"]
    }
    url = serve(
        leaf_page(
            "Timeline labels",
            '<h1>Inspect recorded input</h1><lf-trace id="journey" source="trace"></lf-trace>',
        ),
        packages=("playwright",),
        media=media,
    )
    page_data_model.cmd_data_set(serve.page_dir, "trace", record)
    context = browser.new_context(viewport={"width": width, "height": 900})
    page = open_page(browser, url, context=context)
    widget = page.locator("#journey")
    timeline = widget.get_by_role("group", name="Recording timeline", exact=True)
    timeline.scroll_into_view_if_needed()
    for zoom in (False, True):
        if zoom:
            widget.get_by_role("button", name="Zoom in", exact=True).click()
            rendered(page)
        marks = timeline.locator("[data-lf-tip]")
        visible = marks.evaluate_all("""nodes => nodes.map((node, index) => {
            const box = node.getBoundingClientRect();
            const band = node.closest('.lf-trace-scroller').getBoundingClientRect();
            return {index, left:box.left, shown:box.width > 0
              && box.left >= band.left && box.right <= band.right};
          }).filter(item => item.shown).sort((a,b) => a.left-b.left)
            .map(item => item.index)""")
        assert visible
        for index in (visible[0], visible[-1]):
            mark = marks.nth(index)
            mark.hover()
            tooltip = page.locator(PREVIEW)
            expect(tooltip).to_be_visible()
            rendered(page)
            tip = tooltip.bounding_box()
            assert tip["x"] >= 0
            assert tip["x"] + tip["width"] <= page.viewport_size["width"]
            # It stands clear of the mark it is about, and takes no pointer from another.
            box = mark.bounding_box()
            assert tip["y"] >= box["y"] + box["height"] or (
                tip["y"] + tip["height"] <= box["y"]
            ), (tip, box)
            expect(tooltip).to_have_css("pointer-events", "none")
            assert tooltip.text_content().strip()
            page.mouse.move(0, 0)
            expect(tooltip).to_be_hidden()
        page.get_by_role("heading", name="Inspect recorded input").hover()
        expect(page.locator(PREVIEW)).to_be_hidden()


def test_trace_pointer_drag_pans_and_touch_pinch_zooms_without_jump(browser, serve):
    """Mouse drag pans the capture and its anchored pointer mark; two-finger touch
    pinch zooms around the pinch midpoint and keeps panning smoothly when one finger
    lifts."""
    url = serve(named_source("playwright-trace-gallery"))
    user = open_page(browser, url)
    widget = user.locator("lf-trace")
    widget.locator(".lf-trace-input-label").filter(has_text="Click").first.click()
    picture = widget.locator(".lf-trace-picture")
    point = widget.locator(".lf-trace-input-point")
    expect(point).to_be_visible()
    picture.scroll_into_view_if_needed()
    rendered(user)

    def rects():
        return widget.evaluate("""w => ({
          img: w.querySelector('.lf-trace-picture').getBoundingClientRect().toJSON(),
          dot: w.querySelector('.lf-trace-input-point').getBoundingClientRect().toJSON(),
        })""")

    before = rects()
    cx = before["img"]["x"] + before["img"]["width"] / 2
    cy = before["img"]["y"] + before["img"]["height"] / 2
    user.mouse.move(cx, cy)
    user.mouse.down()
    user.mouse.move(cx + 60, cy + 40, steps=6)
    user.mouse.up()
    rendered(user)
    after = rects()
    assert after["img"]["x"] - before["img"]["x"] == pytest.approx(60, abs=2)
    assert after["img"]["y"] - before["img"]["y"] == pytest.approx(40, abs=2)
    assert after["dot"]["x"] - before["dot"]["x"] == pytest.approx(60, abs=2)
    assert after["dot"]["y"] - before["dot"]["y"] == pytest.approx(40, abs=2)
    assert after["img"]["width"] == pytest.approx(before["img"]["width"], abs=1)

    # Touch: two-finger pinch zooms around the midpoint, and lifting one finger
    # continues as a smooth pan without jumping.
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    phone = open_page(browser, url, context=context)
    pwidget = phone.locator("lf-trace")
    ppicture = pwidget.locator(".lf-trace-picture")
    ppicture.scroll_into_view_if_needed()
    rendered(phone)
    initial = ppicture.bounding_box()
    mx = initial["x"] + initial["width"] * 0.4
    my = initial["y"] + initial["height"] * 0.5
    # Fractional coordinate inside the image under the pinch midpoint before zooming.
    rel_x = (mx - initial["x"]) / initial["width"]
    rel_y = (my - initial["y"]) / initial["height"]
    cdp = devtools(phone)
    cdp.send(
        "Input.dispatchTouchEvent",
        {
            "type": "touchStart",
            "touchPoints": [
                {"x": mx - 40, "y": my, "id": 1},
                {"x": mx + 40, "y": my, "id": 2},
            ],
        },
    )
    for step in range(1, 5):
        half = 40 + step * 10
        cdp.send(
            "Input.dispatchTouchEvent",
            {
                "type": "touchMove",
                "touchPoints": [
                    {"x": mx - half, "y": my, "id": 1},
                    {"x": mx + half, "y": my, "id": 2},
                ],
            },
        )
    rendered(phone)
    pinched = ppicture.bounding_box()
    assert pinched["width"] == pytest.approx(initial["width"] * 2, rel=0.05)
    # The point under the midpoint stayed pinned at (mx, my).
    assert pinched["x"] + rel_x * pinched["width"] == pytest.approx(mx, abs=3)
    assert pinched["y"] + rel_y * pinched["height"] == pytest.approx(my, abs=3)
    # Lift finger 2 (CDP touchEnd names the lifted point), then move finger 1 by
    # (+24, +18): pans smoothly without jumping.
    cdp.send(
        "Input.dispatchTouchEvent",
        {
            "type": "touchEnd",
            "touchPoints": [{"x": mx + 80, "y": my, "id": 2}],
        },
    )
    for step in range(1, 4):
        cdp.send(
            "Input.dispatchTouchEvent",
            {
                "type": "touchMove",
                "touchPoints": [
                    {"x": mx - 80 + step * 8, "y": my + step * 6, "id": 1},
                ],
            },
        )
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    cdp.detach()
    rendered(phone)
    panned = ppicture.bounding_box()
    assert panned["width"] == pytest.approx(pinched["width"], abs=1)
    assert panned["x"] - pinched["x"] == pytest.approx(24, abs=3)
    assert panned["y"] - pinched["y"] == pytest.approx(18, abs=3)
