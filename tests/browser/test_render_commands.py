"""Render, shot, and browser-gate command tests."""

import hashlib
import json
import os
import re
import subprocess
from contextlib import nullcontext

import pytest
from conftest import LEAF_COMMAND
from in_page import render_check, render_commands
from interact_support import append_carried_log_record, wait_for
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_cases_layout import (
    SHORT_CHIP_PAGE,
    SHOT_PAGE,
    SHOT_SRC,
    SHOTS,
    shown_frames,
    solid_png,
)
from render_cases_widgets import UNLINKED_MODULE
from render_harness import (
    INLINE_PAGE,
    LONG_PAGE,
    consume_browser_errors,
    holding,
    leaf_page,
    open_page,
    opened_tab,
    page_declarations,
    primed,
    refuse,
    resized,
    scroll_settled,
    select,
    stamp_page,
    told,
)

from browser.threads import open_panel_thread
from leaf.pages.render_check import browser as browser_model
from leaf.pages.render_check import command as render_command_model
from leaf.pages.validation.command import check_page
from leaf.source import render_probes as render_probes_model
from leaf_dev.browser import PANEL_THREAD, devtools
from leaf_dev.in_page import route_modules

pytestmark = pytest.mark.shifts_unsurveyed


def unnamed_browser():
    """This process's environment with every browser variable cleared, for a child
    whose subject is the launch a host that named none gets.

    Unnaming means clearing all of them, not leaf's alone: `named_executable` reads
    three, and empty is none in each. The GitHub runner image really does export
    CHROME_BIN, so a test that cleared one and inherited the rest would run the named
    arm twice and never reach the channel it meant to check."""
    return os.environ | dict.fromkeys(browser_model.VARIABLES, "")


def no_browser(report: dict) -> str:
    """Why no browser read the page, as the check's one `no-browser` finding says."""
    [why] = [
        f["values"]["error"] for f in report["findings"] if f["code"] == "no-browser"
    ]
    return why


# A shot loads its images off the document, where no load event reaches the page. A
# test waiting for one of those loads installs this to record, by URL, each image a
# script gave a `src`, once it has loaded.
IMAGE_LOADS = """(() => {
  window.lfImagesLoaded = [];
  const source = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    ...source,
    set(value) {
      this.addEventListener(
        'load', () => window.lfImagesLoaded.push(this.src), {once: true});
      source.set.call(this, value);
    },
  });
})()"""


def image_loaded(page, source):
    """Wait until an image a script gave `source` has loaded (`IMAGE_LOADS`)."""
    page.wait_for_function(
        "source => window.lfImagesLoaded.some(url => url.endsWith(source))",
        arg=source,
    )


def restate(page_dir, page, source, attributes, *, wait=True):
    """Restate a live shot's attributes via a revision, replacing the old element attrs."""
    updated = source
    for name, value in attributes.items():
        if value is None:
            updated = re.sub(rf'\s+{re.escape(name)}="[^"]*"', "", updated, count=1)
        elif re.search(rf'\b{re.escape(name)}="[^"]*"', updated):
            updated = re.sub(
                rf'\b{re.escape(name)}="[^"]*"', f'{name}="{value}"', updated, count=1
            )
        else:
            updated = updated.replace("<lf-shot ", f'<lf-shot {name}="{value}" ', 1)
    stamp_page(page_dir, updated, "restate shot")
    if wait:
        told(page)
    return updated


def test_a_driver_that_never_starts_is_reported_rather_than_raised(serve, tmp_path):
    """Driver startup failures become an unavailable render check, before a reader runs."""
    serve(LONG_PAGE)
    d = serve.page_dir
    silent = tmp_path / "not-a-node"
    silent.write_text("#!/bin/sh\nexit 1\n")
    silent.chmod(0o755)
    lacking = "node: error while loading shared libraries: libatomic.so.1"
    unlinked = tmp_path / "node-without-its-library"
    unlinked.write_text(f"#!/bin/sh\necho '{lacking}' >&2\nexit 127\n")
    unlinked.chmod(0o755)
    missing = tmp_path / "no-node-here"

    def answered(result, reason):
        assert result.returncode == 0, result.stdout + result.stderr
        report = json.loads(result.stdout)
        assert report["status"] == 0
        assert report["browser"]["asked"] == ["page code", "render check"]
        assert report["browser"]["ran"] == []
        [said] = [f["text"] for f in report["findings"] if f["code"] == "no-browser"]
        assert said.startswith("Playwright's driver did not start: ")
        assert f"{reason}. The browser checks did not run" in said

    def ran(node, *command):
        return subprocess.run(
            [*LEAF_COMMAND, *command],
            capture_output=True,
            text=True,
            check=False,
            env=os.environ | {"PLAYWRIGHT_NODEJS_PATH": str(node)},
        )

    ended = "Connection closed while reading from the driver"
    answered(ran(silent, "page", "check", str(d), "--render"), ended)
    answered(ran(unlinked, "page", "check", str(d), "--render"), lacking)
    gone = f"[Errno 2] No such file or directory: '{missing}'"
    answered(ran(missing, "page", "check", str(d), "--render"), gone)


UNLINKED = {
    "description": "A widget whose module imports a name the imported module lacks.",
    "attributes": {
        "type": "object",
        "properties": {},
        "required": ["id"],
        "additionalProperties": False,
    },
    "content": "empty",
    "example": '<lf-unlinked id="example"></lf-unlinked>',
}
# The same module, imported only once a reader outside the page first asks how ready
# it is (`render_check.readiness_asked`), so the page declares it cannot start after
# the gate has seen the runtime start. The page routes the in-page modules before it
# navigates (`primed(browser, route_modules)`).
LATE_MODULE = f"""
await {render_check.readiness_asked.on_load()};
await import('./lf-unlinked-import.js');
"""


@pytest.mark.parametrize("declared", ["at-import", "once-read"])
def test_a_render_check_names_the_import_a_package_module_fails_to_link(
    browser, serve, monkeypatch, declared
):
    """A package widget's module that imports a name the imported module doesn't
    export fails to link, so its widget fails in its seat while the rest of the page
    starts. `page check --render` fails on one finding, which quotes the browser's
    message naming the module and the name, and is the same whichever of the gate's
    waits reads the page's declaration, since either may."""
    widgets = (
        {"lf-unlinked.js": UNLINKED_MODULE}
        if declared == "at-import"
        else {
            "lf-unlinked.js": LATE_MODULE,
            "lf-unlinked-import.js": UNLINKED_MODULE,
        }
    )
    serve(
        leaf_page("Unlinked", '<lf-unlinked id="unlinked"></lf-unlinked>'),
        packages=(),
        layer_registry={"lf-unlinked": UNLINKED},
        layer_widgets=widgets,
    )
    gate = primed(browser.unwatched, route_modules)
    monkeypatch.setattr(
        render_command_model,
        "starting_browser",
        lambda engine: nullcontext(lambda read: (read(gate), "the suite's browser")),
    )
    # Screens open a context of their own, which this browser doesn't lend.
    report, _ = check_page(serve.page_dir, render=True, screens=False)
    assert report["status"] == 1, report
    [failure] = [f for f in report["findings"] if f["severity"] == "error"]
    assert "<lf-unlinked" in failure["text"], failure
    assert "/runtime/widget-api.js" in failure["text"], failure
    assert "notExported" in failure["text"], failure


@pytest.mark.parametrize("fails", [False, True])
def test_a_check_ends_its_browser_at_once_and_leaves_nothing_of_it(
    socket_dir, monkeypatch, fails
):
    """Chrome asked to close can take seconds to go, which every check waited out. The
    check kills the browser it launched instead, whether its reading finished or
    raised, and neither a process of that browser nor a file or folder of it outlasts
    the check."""
    # The Chrome a user has keeps files the suite's headless shell doesn't.
    for name in browser_model.VARIABLES:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("TMPDIR", str(socket_dir))
    killed = []
    kill = os.kill
    monkeypatch.setattr(
        browser_model.os,
        "kill",
        lambda pid, sent: (killed.append(pid), kill(pid, sent)),
    )

    def running():
        named = subprocess.run(
            ["ps", "-axww", "-o", "pid=,command="], capture_output=True, text=True
        ).stdout
        return [
            int(line.split(None, 1)[0])
            for line in named.splitlines()
            if str(socket_dir) in line
        ]

    def read(browser):
        browser.new_page().goto("about:blank")
        assert running() and list(socket_dir.glob("playwright*"))
        if fails:
            raise ValueError("the reading failed")
        return "read"

    if fails:
        with pytest.raises(ValueError, match="the reading failed"):
            render_command_model.run_in_browser(read)
    else:
        assert render_command_model.run_in_browser(read)[0] == "read"
    assert len(killed) == 1
    # Each helper goes once it finds its browser gone.
    wait_for(running, lambda left: not left, failure="a browser process stayed")
    assert list(socket_dir.iterdir()) == []


TOUCH_ONLY = UNLINKED | {
    "description": "A widget whose module throws on a device with touch input.",
    "example": '<lf-touch-only id="example"></lf-touch-only>',
}


@pytest.mark.parametrize("touch", [False, True])
def test_shot_controls_have_disjoint_targets_and_labels_stay_passive(
    browser, serve, touch
):
    """Controls and image taps work on touch; source labels stay passive."""
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=touch
    )
    page = open_page(
        browser,
        live_url(serve(SHOT_PAGE, media={SHOT_SRC[n]: d for n, d in SHOTS.items()})),
        context=context,
    )
    shot = page.locator("lf-shot")

    def assert_source_words():
        render_probes_model.rendered(page)
        reading = render_commands.source_words(shot)
        assert len(reading["visible"]) == 2
        assert reading["whole"] == " ".join(
            label["text"] for label in reading["visible"]
        )
        for label in reading["visible"]:
            assert label["said"] == label["text"]

    assert_source_words()
    expect(shot).to_have_attribute("data-lf-shot-mode", "slider")
    assert_source_words()
    toolbar = shot.locator(".lf-shot-toolbar")
    toolbar.scroll_into_view_if_needed()
    controls = toolbar.get_by_role("button").or_(toolbar.get_by_role("radio")).all()
    controls = [control for control in controls if control.is_visible()]
    boxes = [control.bounding_box() for control in controls]
    # Three views, Comment and Image options.
    assert len(boxes) == 5
    floor = 44 if touch else 24
    for index, box in enumerate(boxes):
        assert box["width"] >= floor - 0.5, box
        if touch:
            assert controls[index].evaluate(
                """(control, floor) => {
              const box = control.getBoundingClientRect();
              const x = box.left + box.width / 2;
              const y = box.top + box.height / 2;
              return [-1, 1].every(side => {
                const offset = side * (floor / 2 - 0.5);
                const hit = document.elementFromPoint(x, y + offset);
                return hit === control || control.contains(hit);
              });
            }""",
                floor,
            ), box
        else:
            assert box["height"] >= floor - 0.5, box
        for other in boxes[index + 1 :]:
            assert (
                box["x"] + box["width"] <= other["x"] + 0.5
                or other["x"] + other["width"] <= box["x"] + 0.5
                or box["y"] + box["height"] <= other["y"] + 0.5
                or other["y"] + other["height"] <= box["y"] + 0.5
            ), (box, other)
    # A narrower phone keeps one row of controls: a view that wrapped would stand inside
    # the targets of the views above it.
    resized(page, 360, 844)
    middles = [control.bounding_box() for control in controls]
    assert {round(box["y"] + box["height"] / 2) for box in middles} == {
        round(middles[0]["y"] + middles[0]["height"] / 2)
    }, middles
    resized(page, 390, 844)
    captions = toolbar.locator(".lf-shotcap")
    expect(captions).to_have_text(["Before", "After"])
    label_colors = captions.evaluate_all(
        "nodes => nodes.map(n => getComputedStyle(n).color)"
    )
    label_fills = captions.evaluate_all(
        "nodes => nodes.map(n => getComputedStyle(n).backgroundColor)"
    )
    assert all(fill != "rgba(0, 0, 0, 0)" for fill in label_fills)
    for caption in captions.all():
        caption.tap() if touch else caption.click()
        expect(shot.locator(".lf-shotcomparison")).to_have_attribute(
            "data-lf-position", "50"
        )
        expect(shot.get_by_role("radio", name="Slider", exact=True)).to_have_attribute(
            "aria-checked", "true"
        )
    # Source labels remain selectable words.
    box = captions.first.bounding_box()
    select(
        page,
        (box["x"] + 1, box["y"] + box["height"] / 2),
        (box["x"] + box["width"] - 1, box["y"] + box["height"] / 2),
    )
    assert "before" in page.evaluate("getSelection().toString()").lower()

    comparison = shot.locator(".lf-shotcomparison")
    for endpoint in ("100", "0"):
        point = {"x": 20, "y": 40}
        comparison.tap(position=point) if touch else comparison.click(position=point)
        expect(comparison).to_have_attribute("data-lf-position", endpoint)
        hidden = 1 if endpoint == "100" else 0
        expect(captions.nth(hidden)).to_have_css("background-color", "rgba(0, 0, 0, 0)")
        expect(captions.nth(1 - hidden)).to_have_css(
            "background-color", label_fills[1 - hidden]
        )
        expect(captions.nth(hidden)).not_to_have_css("color", label_colors[hidden])
        expect(captions.nth(1 - hidden)).to_have_css("color", label_colors[1 - hidden])
        expect(shot.get_by_role("radio", name="Slider", exact=True)).to_have_attribute(
            "aria-checked", "true"
        )
    handle = comparison.get_by_role("slider")
    handle.focus()
    for key, position in (("End", "100"), ("Home", "0"), ("ArrowRight", "1")):
        page.keyboard.press(key)
        expect(comparison).to_have_attribute("data-lf-position", position)
        for index in (0, 1):
            hidden = (index == 0 and position == "0") or (
                index == 1 and position == "100"
            )
            if hidden:
                expect(captions.nth(index)).not_to_have_css(
                    "color", label_colors[index]
                )
            else:
                expect(captions.nth(index)).to_have_css("color", label_colors[index])
    shot.get_by_role("radio", name="Pair", exact=True).click()
    for index in (0, 1):
        expect(captions.nth(index)).to_have_css("color", label_colors[index])
    # Controls and the image area's top stay put; Pair may shrink the content
    # below them instead of reserving unused space for the other views.
    # This fixture ends at the widget: a shorter document may clamp scrollY.
    # Compare document coordinates rather than requiring empty space below it.
    boxes = """node => {
      const box = element => {
        const r = element.getBoundingClientRect();
        return {x: r.x, y: r.y + scrollY, width: r.width, height: r.height};
      };
      return {
        controls: [...node.querySelectorAll(
          '.lf-shot-views [role="radio"], .lf-shot-tools > button'
        )].map(box), stageTop: box(node.querySelector('.lf-shotstage')).y};
    }"""
    for width in (390, 500, 1000):
        page.set_viewport_size({"width": width, "height": 844})
        shot.get_by_role("radio", name="Slider", exact=True).click()
        toolbar.scroll_into_view_if_needed()
        allocation = shot.evaluate(boxes)
        for view in ("Pair", "Pixels", "Slider"):
            shot.get_by_role("radio", name=view, exact=True).click()
            assert shot.evaluate(boxes) == allocation, view
            page.evaluate("() => new Promise(requestAnimationFrame)")
            assert shot.evaluate(boxes) == allocation, view
            assert_source_words()
            if view == "Pair":
                unused_height = shot.evaluate("""node => {
                  const stage = node.querySelector('.lf-shotstage');
                  const style = getComputedStyle(stage);
                  return stage.clientHeight - parseFloat(style.paddingTop)
                    - parseFloat(style.paddingBottom)
                    - node.querySelector('.lf-shotcanvas').getBoundingClientRect().height;
                }""")
                assert abs(unused_height) <= 1
    # Pair takes the arrangement that draws the 2:1 captures larger on screen.
    shot.get_by_role("radio", name="Pair", exact=True).click()
    for width, height, stacked in (
        (1000, 844, True),
        (1000, 360, False),
        (390, 844, True),
    ):
        page.set_viewport_size({"width": width, "height": height})
        before, after = [
            box.bounding_box() for box in shot.locator(".lf-shotframe").all()
        ]
        assert (before["y"] < after["y"]) == stacked, (before, after)
        assert (before["x"] < after["x"]) != stacked, (before, after)
        assert_source_words()
    # Slider's single frame fits the screen too, so the reader sees all of it while
    # sliding.
    page.set_viewport_size({"width": 1000, "height": 300})
    shot.get_by_role("radio", name="Slider", exact=True).click()
    toolbar.scroll_into_view_if_needed()
    shown = shot.evaluate("""node => {
      const top = node.querySelector('.lf-shot-toolbar').getBoundingClientRect().top;
      return node.querySelector('.lf-shotstage').getBoundingClientRect().bottom - top;
    }""")
    assert shown <= 300 + 1


@pytest.mark.parametrize("touch", [False, True])
def test_shot_inspects_either_original_without_flipping_or_moving(
    browser, serve, touch
):
    """Full-page evidence stays inspectable on a phone through the shared viewer.

    Pair images are links on mouse, keyboard and touch; closing the viewer returns
    to the image without shifting the comparison. Slider gestures remain separate.
    """
    shots = {
        "before": solid_png(1200, 600, (210, 220, 235)),
        "after": solid_png(1200, 600, (235, 215, 205)),
    }
    sources = {
        state: f"/media/{hashlib.sha256(data).hexdigest()[:16]}.png"
        for state, data in shots.items()
    }
    source = SHOT_PAGE
    for state in shots:
        source = source.replace(SHOT_SRC[state], sources[state])
    context = browser.new_context(
        viewport={"width": 390 if touch else 1200, "height": 900}, has_touch=touch
    )
    page = open_page(
        browser,
        live_url(serve(source, media={sources[n]: d for n, d in shots.items()})),
        context=context,
    )
    shot = page.locator("lf-shot")
    shot.scroll_into_view_if_needed()
    expect(shot).to_have_attribute("data-lf-shot-mode", "slider")
    comparison = shot.locator(".lf-shotcomparison")
    expect(comparison).to_have_attribute("data-lf-position", "50")
    viewer = page.get_by_role("dialog", name="Image viewer")
    comparison.get_by_role("slider").press("End")
    expect(comparison).to_have_attribute("data-lf-position", "100")
    comparison.get_by_role("slider").press("Home")
    expect(comparison).to_have_attribute("data-lf-position", "0")
    expect(viewer).not_to_be_visible()

    shot.get_by_role("radio", name="Pair", exact=True).click()
    links = shot.get_by_role("link")
    expect(links).to_have_count(2)
    before = shot.bounding_box()
    link_bounds = [link.bounding_box() for link in links.all()]
    if not touch:
        box = link_bounds[0]
        start = (box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        page.mouse.move(*start)
        page.mouse.down()
        page.mouse.move(start[0] + 40, start[1] + 20, steps=4)
        page.mouse.up()
        expect(viewer).not_to_be_visible()
    assert not page.evaluate(
        "performance.getEntriesByType('resource').some(e => e.name.includes('photoswipe'))"
    )
    for index, state in enumerate(("before", "after")):
        label = state.capitalize()
        link = shot.get_by_role(
            "link", name=f"Open {label} image — the navigation rail"
        )
        link.scroll_into_view_if_needed()
        box = link.bounding_box()
        before = shot.bounding_box()
        floor = 44 if touch else 24
        assert min(box["width"], box["height"]) >= floor
        link.hover()
        assert link.bounding_box() == box
        assert shot.bounding_box() == before
        if touch:
            link.tap()
        elif index == 0:
            link.click()
        else:
            # Escape restored the first image; Tab reaches the second image. Focus
            # arrives with the browser's reveal, which stops at the window's foot, and
            # the runtime lands the arrival clear of the panel in the next frame.
            page.keyboard.press("Tab")
            expect(link).to_be_focused()
            render_probes_model.rendered(page)
            before = shot.bounding_box()
            box = link.bounding_box()
            page.keyboard.press("Enter")
        expect(viewer).to_be_visible()
        expect(viewer.locator(".lf-media-viewer-original")).to_have_attribute(
            "href",
            re.compile(re.escape(sources[state]) + "$"),
        )
        expect(viewer.locator("img.pswp__img")).to_have_attribute(
            "alt", f"{label}: the navigation rail"
        )
        expect(viewer.locator(".lf-media-viewer-caption")).to_have_text(
            f"{label}: the navigation rail"
        )
        viewer.get_by_role("button", name="Zoom to actual size", exact=True).click()
        expect(viewer.locator("img.pswp__img")).to_have_css("width", "1200px")
        page.keyboard.press("Escape")
        expect(viewer).not_to_be_visible()
        expect(link).to_be_focused()
        expect(shot.get_by_role("radio", name="Pair", exact=True)).to_have_attribute(
            "aria-checked", "true"
        )
        assert shot.bounding_box() == before
        assert link.bounding_box() == box

    # A modified image link retains its ordinary browser destination.
    after = links.nth(1)
    original = opened_tab(
        page,
        after.evaluate("link => link.href"),
        lambda: after.click(modifiers=["ControlOrMeta"]),
    )
    assert original.url.endswith(sources["after"])
    original.close()
    expect(viewer).not_to_be_visible()
    # New words leave the chosen view and the focused control where they were.
    view = shot.get_by_role("radio", name="Pair", exact=True)
    view.focus()
    render_probes_model.rendered(page)
    focused = view.element_handle()
    place = view.bounding_box()
    restate(serve.page_dir, page, source, {"alt": "the updated rail"})
    expect(after).to_have_accessible_name("Open After image — the updated rail")
    expect(shot.locator(".lf-shotframe img").first).to_have_attribute(
        "alt", "Before: the updated rail"
    )
    expect(shot.locator(".lf-shotstage")).to_have_attribute(
        "aria-label", "Screenshot comparison — the updated rail"
    )
    expect(view).to_be_focused()
    assert view.evaluate("(node, focused) => node === focused", focused)
    expect(view).to_have_attribute("aria-checked", "true")
    assert view.bounding_box() == pytest.approx(place, abs=1)
    after.click()
    expect(viewer.locator("img.pswp__img")).to_have_attribute(
        "alt", "After: the updated rail"
    )
    expect(viewer.locator(".lf-media-viewer-caption")).to_have_text(
        "After: the updated rail"
    )
    page.keyboard.press("Escape")
    expect(viewer).not_to_be_visible()
    expect(after).to_be_focused()
    if touch:
        shot.get_by_role("button", name="Image options").tap()
        shot.get_by_role("button", name="100%", exact=True).tap()
        viewport = shot.locator(".lf-shotviewport").first
        viewport.scroll_into_view_if_needed()
        box = viewport.bounding_box()
        point = {"x": box["x"] + box["width"] * 0.75, "y": box["y"] + box["height"] / 2}
        finger = devtools(page)
        for kind, points in (
            ("touchStart", [point]),
            ("touchMove", [point | {"x": point["x"] - 100}]),
            ("touchEnd", []),
        ):
            finger.send(
                "Input.dispatchTouchEvent", {"type": kind, "touchPoints": points}
            )
        page.wait_for_function(
            "node => node.scrollLeft > 0", arg=viewport.element_handle()
        )
        scroll_settled(page)
        expect(viewer).not_to_be_visible()
        finger.detach()
    page.emulate_media(media="print")
    assert shown_frames(page) == ["before", "after"]


def test_a_shot_compares_pixels_inside_an_opaque_live_sample(browser, serve):
    """Sample media grants pixel reads so comparison outlines can settle."""
    after = solid_png(600, 300, (210, 220, 235), (200, 90, 100, 30, (20, 30, 40)))
    after_url = f"/media/{hashlib.sha256(after).hexdigest()[:16]}.png"
    source = leaf_page(
        "Compare captured pixels in practice",
        "<h1>Compare captured pixels in practice</h1>"
        '<lf-sample id="practice" label="Practice comparison" window>'
        '<template id="practice-source" data-sample>'
        "<h1>Inspect the changed region</h1>"
        f'<lf-shot id="sample-shot" alt="a changed run list" '
        f'before="{SHOT_SRC["before"]}" after="{after_url}"></lf-shot>'
        "</template></lf-sample>",
    )
    page = open_page(
        browser,
        serve(source, media={SHOT_SRC["before"]: SHOTS["before"], after_url: after}),
    )
    sample = page.locator("#practice")
    expect(sample.frame_locator("iframe").locator("body")).to_have_attribute(
        "data-lf-presented", "1"
    )
    expect(sample.locator(".lf-sample-status")).to_have_text("")
    child = sample.locator("iframe").element_handle().content_frame()
    assert child.evaluate("self.origin") == "null"
    shot = child.locator("#sample-shot")
    shot.get_by_role("button", name="Image options").click()
    shot.get_by_role("checkbox", name="Outline changes", exact=True).check()
    expect(shot.locator(".lf-shotdiff > span").first).to_be_visible()


def test_two_shots_each_open_their_own_options(browser, serve):
    """Each shot's Image options press opens that shot's options, and only those: the
    press names its popover by an id no other shot on the page gives its own."""
    source = SHOT_PAGE.replace(
        "</main>",
        f"""<lf-shot id="shot-second" alt="the second capture"
         before="{SHOT_SRC["before"]}" after="{SHOT_SRC["after"]}"></lf-shot>
</main>""",
    )
    page = open_page(
        browser, serve(source, media={SHOT_SRC[n]: d for n, d in SHOTS.items()})
    )
    for opened, other in (("#shot-nav", "#shot-second"), ("#shot-second", "#shot-nav")):
        shot = page.locator(opened)
        shot.get_by_role("button", name="Image options").click()
        expect(shot.get_by_role("group", name="Image options")).to_be_visible()
        expect(
            page.locator(other).get_by_role("group", name="Image options")
        ).to_be_hidden()
        page.keyboard.press("Escape")
        expect(shot.get_by_role("group", name="Image options")).to_be_hidden()


def test_a_tall_shot_drags_where_it_was_grabbed_without_moving_the_page(browser, serve):
    """Dragging a tall comparison stays under the pointer on a desk and phone."""
    before = solid_png(390, 700, (232, 226, 213))
    after = solid_png(390, 844, (214, 226, 235))
    url = serve(
        SHOT_PAGE,
        media={SHOT_SRC["before"]: before, SHOT_SRC["after"]: after},
    )
    page = open_page(browser, url)
    page.locator("lf-shot").get_by_role("radio", name="Slider", exact=True).click()
    comparison = page.locator("lf-shot .lf-shotcomparison")
    handle = comparison.get_by_role("slider")
    handle_face = comparison.locator(".lf-shot-divider-handle")
    expect(handle).to_have_accessible_name("Before and After — the navigation rail")

    for width in (1200, 390):
        resized(page, width, 900)
        handle.fill("50")
        page.evaluate(
            """() => { const r = document.querySelector('lf-shot .lf-shotframe')
                                  .getBoundingClientRect();
                       document.scrollingElement.scrollBy(0, r.top - 140); }"""
        )
        box = comparison.bounding_box()
        handle_box = handle_face.bounding_box()
        image_heights = comparison.locator("img").evaluate_all(
            "nodes => nodes.map(node => node.getBoundingClientRect().height)"
        )
        assert box is not None and handle_box is not None
        assert box["height"] >= max(image_heights) - 1
        divider = (
            handle_box["x"] + handle_box["width"] / 2,
            box["y"] + 80,
        )
        # Reading the image keeps the handle faint; aiming at it brings it up.
        page.mouse.move(box["x"] + 20, box["y"] + 40)
        expect(handle_face).to_have_css("opacity", "0.52")
        handle_face.hover()
        expect(handle_face).to_have_css("opacity", "1")
        scroll_before = page.evaluate("document.scrollingElement.scrollTop")
        page.mouse.move(*divider)
        page.mouse.down()
        page.mouse.move(divider[0] + 24, divider[1], steps=3)
        expect(handle_face).to_have_css("opacity", "1")
        page.mouse.up()
        scroll_settled(page)
        assert 50 < float(comparison.get_attribute("data-lf-position")) < 100
        expect(page.get_by_role("dialog", name="Image viewer")).not_to_be_visible()
        assert (
            abs(page.evaluate("document.scrollingElement.scrollTop") - scroll_before)
            <= 1
        )


def test_a_key_after_a_press_on_a_shot_divider_rings_it(browser, serve):
    """A press on the divider lands focus there unseen, and the key that follows it
    shows the ring, as a press on any control the platform focuses does."""
    page = open_page(
        browser, serve(SHOT_PAGE, media={SHOT_SRC[n]: d for n, d in SHOTS.items()})
    )
    page.locator("lf-shot").get_by_role("radio", name="Slider", exact=True).click()
    comparison = page.locator("lf-shot .lf-shotcomparison")
    handle = comparison.get_by_role("slider")
    handle_face = comparison.locator(".lf-shot-divider-handle")
    handle_face.scroll_into_view_if_needed()
    box = handle_face.bounding_box()
    assert box is not None
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.down()
    page.mouse.up()
    expect(handle).to_be_focused()
    assert not handle.evaluate("node => node.matches(':focus-visible')")
    expect(handle_face).to_have_css("outline-style", "none")
    page.keyboard.press("ArrowLeft")
    expect(handle).to_be_focused()
    assert handle.evaluate("node => node.matches(':focus-visible')")
    expect(handle_face).to_have_css("outline-style", "solid")


@pytest.mark.parametrize("holder", ["tabs", "pane"])
@pytest.mark.parametrize("view", ["Pair", "Slider"])
def test_a_tall_shot_scrolls_its_images_then_chains_to_its_container(
    browser, serve, holder, view
):
    """Captured pixels scroll under stable controls; an edge releases the outer page."""
    before = solid_png(390, 1200, (232, 226, 213))
    after = solid_png(390, 1200, (214, 226, 235))
    shot = f'<lf-shot id="scroll-shot" alt="a tall comparison" before="{SHOT_SRC["before"]}" after="{SHOT_SRC["after"]}"></lf-shot>'
    shot = f'<div style="block-size:500px;--lf-full-height:1">{shot}</div>'
    tail = '<p style="min-height:1200px">Reading after the comparison.</p>'
    markup = (
        f'<lf-tabs id="scroll-tabs"><lf-tab id="scroll-pair" label="Comparison">{shot}{tail}</lf-tab>'
        '<lf-tab id="scroll-other" label="Other"><p>Another view.</p></lf-tab></lf-tabs>'
        if holder == "tabs"
        else f'<lf-pane id="scroll-pane" label="Comparison"><header>Comparison</header><section>{shot}{tail}</section></lf-pane>'
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Scroll captures",
                markup,
                **({"layout": "workspace"} if holder == "pane" else {}),
            ),
            media={SHOT_SRC["before"]: before, SHOT_SRC["after"]: after},
        ),
    )
    shot = page.locator("#scroll-shot")
    shot.get_by_role("radio", name=view, exact=True).click()
    if view == "Pair":
        allocation = shot.locator(".lf-shotstage").bounding_box()
        fitted = [frame.bounding_box() for frame in shot.locator(".lf-shotframe").all()]
        assert len(fitted) == 2
        assert fitted[0]["y"] == pytest.approx(fitted[1]["y"], abs=1)
        for frame in fitted:
            assert frame["y"] >= allocation["y"] - 1
            assert (
                frame["y"] + frame["height"]
                <= allocation["y"] + allocation["height"] + 1
            )
    shot.get_by_role("button", name="Image options").click()
    shot.get_by_role("button", name="100%", exact=True).click()
    scroller = ".lf-shotviewport" if view == "Pair" else ".lf-shotstage"
    stage = shot.locator(scroller).first
    stage.scroll_into_view_if_needed()
    assert stage.evaluate("node => node.scrollHeight > node.clientHeight")
    rail = shot.locator(".lf-shot-toolbar")
    rail_before = rail.bounding_box()
    outer = (
        page.locator("#scroll-pane > section")
        if holder == "pane"
        else page.locator("html")
    )
    outer_before = outer.evaluate("node => node.scrollTop")
    stage.hover()
    page.mouse.wheel(0, 150)
    page.wait_for_function(
        "selector => document.querySelector(selector).scrollTop > 0",
        arg=f"#scroll-shot {scroller}",
    )
    scroll_settled(page)
    assert outer.evaluate("node => node.scrollTop") == pytest.approx(
        outer_before, abs=1
    )
    assert rail.bounding_box() == pytest.approx(rail_before, abs=1)
    if view == "Pair":
        expect(shot.locator(".lf-shotviewport").last).to_have_js_property(
            "scrollTop", stage.evaluate("node => node.scrollTop")
        )
    stage.evaluate("node => { node.scrollTop = node.scrollHeight; }")
    scroll_settled(page)
    stage.hover()
    page.mouse.wheel(0, 350)
    page.wait_for_function(
        "({holder, before}) => (holder === 'pane' ? document.querySelector('#scroll-pane > section') : document.scrollingElement).scrollTop > before",
        arg={"holder": holder, "before": outer_before},
    )
    scroll_settled(page)


def test_a_shot_keeps_its_reserved_frame_while_images_load(browser, serve):
    """Once drawn, a focused shot keeps its declared focus allocation through image
    decode, with the pair aligned. A focused pair shows neither image while one has
    loaded and the other is held, rather than half a comparison, and says so when the
    held one fails, its views still usable. A focused view control keeps focus as the
    held frame gives way to the error or to the images."""
    focused = {
        "held-focus": [
            solid_png(600, 300, (200, 214, 230)),
            solid_png(600, 300, (230, 210, 200)),
        ],
        "failed-focus": [
            solid_png(600, 300, (190, 204, 220)),
            solid_png(600, 300, (220, 200, 190)),
        ],
    }
    sources = {
        shot: [f"/media/{hashlib.sha256(data).hexdigest()[:16]}.png" for data in pair]
        for shot, pair in focused.items()
    }
    pairs = "".join(
        f'<lf-shot id="{shot}" alt="a focused pair" before="{before}" after="{after}"'
        ' density="2" focus="20 30 200 80">'
        "</lf-shot>"
        for shot, (before, after) in sources.items()
    )
    media = {}
    for shot, pair in focused.items():
        media |= dict(zip(sources[shot], pair, strict=True))
    url = serve(leaf_page("Held shots", f"<h1>Held shots</h1>{pairs}"), media=media)
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    page.add_init_script(IMAGE_LOADS)
    images = []
    page.route("**/media/*.png", lambda route: images.append(route))
    page.goto(url, wait_until="domcontentloaded")
    shots = page.locator("lf-shot")
    expect(shots.locator(".lf-shotframe img")).to_have_count(4)
    holding(page, images, 4, "every screenshot image response")

    def route_of(source):
        return next(route for route in images if route.request.url.endswith(source))

    peer, failing = sources["failed-focus"]
    route_of(peer).continue_()
    image_loaded(page, peer)
    render_probes_model.rendered(page, facts=("updatesSettled",))
    boxes = """shots => Object.fromEntries(shots.map(shot => [shot.id,
      [shot, ...shot.querySelectorAll('.lf-shotframe')].map(node => {
        const box = node.getBoundingClientRect();
        return [box.x + scrollX, box.y + scrollY, box.width, box.height];
      })]))"""
    held = shots.evaluate_all(boxes)
    # The 600 × 300 captures at 2×: each frame takes the focus's 80 px and its
    # edges, not the captures' 150, and the pair's frames stand side by side.
    for shot in focused:
        _, before, after = held[shot]
        assert before[3] == pytest.approx(82, abs=1), (shot, held)
        assert after[1:] == pytest.approx(before[1:], abs=1), (shot, held)
    assert shots.locator("img").evaluate_all(
        "images => images.every(image => image.naturalWidth === 0)"
    )
    expect(shots.locator(".lf-error")).to_have_count(0)

    failed = page.locator("#failed-focus")
    failed_view = failed.get_by_role("radio").first
    failed_view.focus()
    refuse(route_of(failing))
    refusal = failed.locator(".lf-error")
    expect(refusal).to_contain_text("a screenshot didn't load")
    consume_browser_errors(page, "a screenshot didn't load")
    expect(failed_view).to_be_focused()
    failed.get_by_role("radio", name="Pair", exact=True).click()
    expect(failed).to_have_attribute("data-lf-shot-mode", "pair")
    expect(refusal).to_contain_text("a screenshot didn't load")
    held_view = page.locator("#held-focus").get_by_role("radio").first
    held_view.focus()
    for route in images:
        if not route.request.url.endswith((peer, failing)):
            route.continue_()
    page.unroute("**/media/*.png")
    render_probes_model.wait_until_ready(page)
    expect(held_view).to_be_focused()
    expect(shots.locator(".lf-shotframe").first).to_be_visible()
    expect(page.locator("#held-focus .lf-shotframe img").first).to_have_js_property(
        "naturalWidth", 600
    )
    complete = shots.evaluate_all(boxes)
    for drawn, reserved in zip(complete["held-focus"], held["held-focus"], strict=True):
        assert drawn == pytest.approx(reserved, abs=1), ("held-focus", held, complete)


def test_a_shot_takes_a_view_pressed_as_the_page_shows_and_keeps_its_divider(
    browser, serve
):
    """Pixels, pressed the moment the page shows, is the view the next frame draws, and
    its mask arrives. Back on Slider the divider stands halfway, and Pixels and back keep
    it where the reader moved it."""
    source = leaf_page(
        "Press a view",
        f'<h1>Press a view</h1><lf-shot id="pressed-pair" alt="a pair" before="{SHOT_SRC["before"]}" after="{SHOT_SRC["after"]}"></lf-shot>',
    )
    url = live_url(
        serve(source, media={SHOT_SRC[n]: data for n, data in SHOTS.items()})
    )
    # The press lands the moment the page shows, ahead of any work the page starts only
    # once it shows; on a slow network a reader's press can land there too.
    page = open_page(
        browser,
        url,
        init_script="""new MutationObserver((records, observer) => {
          if (!document.body?.hasAttribute('data-lf-presented')) return;
          observer.disconnect();
          const shot = document.querySelector('lf-shot');
          shot.querySelector('.lf-shot-views [value="pixels"]').click();
          requestAnimationFrame(() => {
            window.lfNextFrame = {
              view: shot.dataset.lfShotMode,
              mask: shot.querySelector('.lf-shot-pixel-mask').style.getPropertyValue('--lf-shot-pixels'),
            };
          });
        }).observe(document, {subtree: true, attributeFilter: ['data-lf-presented']});""",
    )
    page.wait_for_function("window.lfNextFrame !== undefined")
    assert page.evaluate("window.lfNextFrame") == {"view": "pixels", "mask": ""}
    shot = page.locator("lf-shot")
    views = shot.locator(".lf-shot-views")
    expect(views.get_by_role("radio", name="Pixels", exact=True)).to_have_attribute(
        "aria-checked", "true"
    )
    expect(shot.locator(".lf-shotpixels")).to_be_visible()
    expect(shot.locator(".lf-shot-pixel-mask")).to_have_css(
        "--lf-shot-pixels", re.compile(r"^url\(")
    )
    views.get_by_role("radio", name="Slider", exact=True).click()
    comparison = shot.locator(".lf-shotcomparison")
    expect(comparison).to_have_attribute("data-lf-position", "50")
    handle = comparison.get_by_role("slider")
    handle.press("Home")
    handle.press("ArrowRight")
    position = comparison.get_attribute("data-lf-position")
    views.get_by_role("radio", name="Pixels", exact=True).click()
    views.get_by_role("radio", name="Slider", exact=True).click()
    expect(comparison).to_have_attribute("data-lf-position", position)


def test_a_shot_opens_in_the_view_its_author_names(browser, serve):
    """`view` names the view a pair opens in, with that view's radio chosen: Pixels draws
    its mask unpressed, and Pair, where the author names none, draws both captures whole
    and no divider."""
    pairs = "".join(
        f'<lf-shot id="opens-{view}" {f'view="{view}"' if view != "pair" else ""} alt="a pair" before="{SHOT_SRC["before"]}" after="{SHOT_SRC["after"]}"></lf-shot>'
        for view in ("pair", "pixels")
    )
    source = leaf_page("Opening views", f"<h1>Opening views</h1>{pairs}")
    url = live_url(
        serve(source, media={SHOT_SRC[n]: data for n, data in SHOTS.items()})
    )
    page = open_page(browser, url)
    for view, name in (("pair", "Pair"), ("pixels", "Pixels")):
        shot = page.locator(f"#opens-{view}")
        expect(shot).to_have_attribute("data-lf-shot-mode", view)
        expect(
            shot.locator(".lf-shot-views").get_by_role("radio", name=name, exact=True)
        ).to_have_attribute("aria-checked", "true")
    pair = page.locator("#opens-pair")
    expect(pair.locator(".lf-shotcomparison")).to_have_count(0)
    for frame in pair.locator(".lf-shotframe img").all():
        expect(frame).to_be_visible()
    expect(page.locator("#opens-pixels .lf-shot-pixel-mask")).to_have_css(
        "--lf-shot-pixels", re.compile(r"^url\(")
    )


def test_a_shot_in_a_reply_opens_again_in_the_view_the_reader_chose(browser, serve):
    """A thread view that closes and opens again draws the reply's shot anew, in the
    view the reader chose there, since the tab keeps it."""
    url = live_url(
        serve(
            leaf_page("Shot in a reply", "<h1>Shot in a reply</h1><p>Words.</p>"),
            media={SHOT_SRC[n]: data for n, data in SHOTS.items()},
        )
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "id": "c-shot",
            "author": "user",
            "revision": 1,
            "text": "What changed?",
        },
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": "c-shot",
            "revision": 1,
            "text": "This panel.\n\n"
            f'<lf-shot id="reply-shot" alt="a pair" before="{SHOT_SRC["before"]}" '
            f'after="{SHOT_SRC["after"]}"></lf-shot>',
        },
    )
    page = open_page(browser, url)
    shot = open_panel_thread(page, "c-shot").locator("lf-shot")
    views = shot.locator(".lf-shot-views")
    views.get_by_role("radio", name="Pair", exact=True).click()
    expect(shot).to_have_attribute("data-lf-shot-mode", "pair")
    page.get_by_role("button", name="Back to Threads").click()
    expect(page.locator(PANEL_THREAD)).to_have_count(0)
    shot = open_panel_thread(page, "c-shot").locator("lf-shot")
    expect(shot).to_have_attribute("data-lf-shot-mode", "pair")
    expect(
        shot.locator(".lf-shot-views").get_by_role("radio", name="Pair", exact=True)
    ).to_have_attribute("aria-checked", "true")


def test_a_shot_masks_the_pair_that_replaced_the_one_it_was_masking(browser, serve):
    """Pixels pressed before the first reading, with a capture replaced while its mask
    runs: the old mask ending draws nothing, and the new pair gets its own mask."""
    source = leaf_page(
        "Replace a capture",
        f'<h1>Replace a capture</h1><lf-shot id="replaced-pair" alt="a pair" before="{SHOT_SRC["before"]}" after="{SHOT_SRC["after"]}"></lf-shot>',
    )
    url = live_url(
        serve(source, media={SHOT_SRC[n]: data for n, data in SHOTS.items()})
    )
    # Each mask waits for its release, so the old one is still running as the capture
    # is replaced. The readings wait behind it, so the page never reads as ready here.
    page = open_page(
        browser,
        url,
        upgraded=False,
        init_script="""window.lfHeldMasks = [];
        const encode = OffscreenCanvas.prototype.convertToBlob;
        OffscreenCanvas.prototype.convertToBlob = function (...args) {
          return new Promise((resolve) =>
            window.lfHeldMasks.push(() => resolve(encode.apply(this, args))));
        };
        new MutationObserver((records, observer) => {
          if (!document.body?.hasAttribute('data-lf-presented')) return;
          observer.disconnect();
          document.querySelector('lf-shot .lf-shot-views [value="pixels"]').click();
        }).observe(document, {subtree: true, attributeFilter: ['data-lf-presented']});""",
    )
    shot = page.locator("lf-shot")
    mask = shot.locator(".lf-shot-pixel-mask")
    page.wait_for_function("window.lfHeldMasks.length === 1")
    restate(serve.page_dir, page, source, {"after": SHOT_SRC["before"]}, wait=False)
    expect(shot.locator(".lf-shotpixels img")).to_have_attribute(
        "src", re.compile(re.escape(SHOT_SRC["before"]))
    )
    page.evaluate("window.lfHeldMasks.shift()()")
    page.wait_for_function("window.lfHeldMasks.length === 1")
    expect(mask).not_to_have_attribute("style", re.compile("--lf-shot-pixels"))
    page.evaluate("window.lfHeldMasks.shift()()")
    expect(mask).to_have_css("--lf-shot-pixels", re.compile(r"^url\("))


def test_a_shot_shows_its_images_until_a_new_pair_loads_and_ignores_a_superseded_one(
    browser, serve
):
    """Replacing a live shot's captures keeps its images on screen until both new ones
    have loaded, and a pair replaced again before it loaded changes neither the images
    shown nor the shot's box when its load arrives late."""
    stale = [
        solid_png(1200, 400, (200, 214, 230)),
        solid_png(1200, 400, (230, 210, 200)),
    ]
    stale_src = [
        f"/media/{hashlib.sha256(data).hexdigest()[:16]}.png" for data in stale
    ]
    source = leaf_page(
        "Replace a pair",
        f'<h1>Replace a pair</h1><lf-shot id="replaced-pair" alt="a pair" before="{SHOT_SRC["before"]}" after="{SHOT_SRC["after"]}"></lf-shot>',
    )
    media = {SHOT_SRC[n]: data for n, data in SHOTS.items()}
    page = open_page(
        browser,
        live_url(serve(source, media=media | dict(zip(stale_src, stale, strict=True)))),
        init_script=IMAGE_LOADS,
    )
    shot = page.locator("#replaced-pair")

    def shown():
        """Each drawn image's source and decoded width."""
        return shot.locator(".lf-shotframe img").evaluate_all(
            "images => images.map(image => [image.getAttribute('src'), image.naturalWidth])"
        )

    first = shown()
    assert first[0][0].endswith(SHOT_SRC["before"]), first
    assert first[1][0].endswith(SHOT_SRC["after"]), first
    assert [width for _, width in first] == [600, 600], first
    held = []
    page.route(f"**{stale_src[1]}", lambda route: held.append(route))
    source = restate(
        serve.page_dir,
        page,
        source,
        {"before": stale_src[0], "after": stale_src[1]},
        wait=False,
    )
    holding(page, held, 1, "the new pair's after image")
    image_loaded(page, stale_src[0])
    render_probes_model.rendered(page, facts=("updatesSettled",))
    assert shown() == first
    # Replaced again, `after` first, so that no capture asks for the held image again.
    source = restate(
        serve.page_dir,
        page,
        source,
        {"after": SHOT_SRC["after"], "before": SHOT_SRC["before"]},
    )
    render_probes_model.rendered(page, facts=("updatesSettled",))
    box = shot.bounding_box()
    held.pop().continue_()
    image_loaded(page, stale_src[1])
    render_probes_model.rendered(page)
    assert shown() == first
    assert shot.bounding_box() == box


def test_a_shot_skips_outline_analysis_until_outlines_are_toggled_on(browser, serve):
    """A pair is read for outlines only once the reader turns on Outline changes, never
    on initial load or when viewing Pixels."""
    before = solid_png(600, 300, (210, 220, 235))
    after_a = solid_png(
        600, 300, (210, 220, 235), patch=(420, 200, 60, 40, (30, 30, 30))
    )
    after_b = solid_png(
        600, 300, (210, 220, 235), patch=(120, 80, 60, 40, (30, 30, 30))
    )
    sources = {
        data: f"/media/{hashlib.sha256(data).hexdigest()[:16]}.png"
        for data in (before, after_a, after_b)
    }
    source = leaf_page(
        "Lazy outlines",
        "<h1>Lazy outlines</h1>"
        f'<lf-shot id="lazy-a" alt="pair a" before="{sources[before]}" after="{sources[after_a]}"></lf-shot>'
        f'<lf-shot id="lazy-b" alt="pair b" before="{sources[before]}" after="{sources[after_b]}"></lf-shot>',
    )
    url = serve(source, media={path: data for data, path in sources.items()})
    page = open_page(browser, url)

    shot_a = page.locator("#lazy-a")
    shot_b = page.locator("#lazy-b")
    # Inspecting Pair and Pixels computes the pixel mask without outlines.
    shot_a.get_by_role("radio", name="Pair", exact=True).click()
    shot_a.get_by_role("radio", name="Pixels", exact=True).click()
    expect(shot_a.locator(".lf-shot-pixel-mask")).to_have_css(
        "--lf-shot-pixels", re.compile(r"^url\(")
    )
    shot_a.get_by_role("radio", name="Pair", exact=True).click()
    render_probes_model.rendered(page)
    expect(shot_a.locator(".lf-shotdiff")).to_have_count(0)
    expect(shot_b.locator(".lf-shotdiff")).to_have_count(0)
    assert shot_a.locator(".lf-shotstage").get_attribute("aria-description") is None
    assert shot_b.locator(".lf-shotstage").get_attribute("aria-description") is None

    # Toggling Outline changes on one shot outlines only that shot.
    shot_a.get_by_role("button", name="Image options").click()
    shot_a.get_by_role("checkbox", name="Outline changes", exact=True).check()
    expect(shot_a.locator(".lf-shotdiff > span").first).to_be_visible()
    expect(shot_a.locator(".lf-shotstage")).to_have_attribute(
        "aria-description", "1 changed area"
    )
    expect(shot_b.locator(".lf-shotdiff")).to_have_count(0)
    assert shot_b.locator(".lf-shotstage").get_attribute("aria-description") is None


def test_a_shot_opens_outlined_where_its_author_asks_until_the_reader_turns_it_off(
    browser, serve
):
    """`outlines` opens a pair with its changes outlined, and only that pair is read. Both
    pairs' pictures are on screen in a frame before the reading begins, however late one
    loads, nothing moves as the outlines arrive, and the reader's own choice stands over
    a reload."""
    before = solid_png(600, 300, (210, 220, 235))
    after = solid_png(600, 300, (210, 220, 235), patch=(420, 200, 60, 40, (30, 30, 30)))
    media = {
        f"/media/{hashlib.sha256(data).hexdigest()[:16]}.png": data
        for data in (before, after, solid_png(600, 300, (235, 215, 205)))
    }
    one, other, late = media
    context = browser.new_context(viewport={"width": 1200, "height": 900})
    context.route(f"**{late}", lambda route: None)
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Opens outlined",
                "<h1>Opens outlined</h1>"
                f'<lf-shot id="asked" alt="a" before="{one}" after="{other}" outlines></lf-shot>'
                f'<lf-shot id="plain" alt="b" before="{one}" after="{late}"></lf-shot>',
            ),
            media=media,
        ),
        init_script="""(() => {
          const seen = window.lfReadings = {drawn: null, reads: []};
          const boxes = () => [...document.querySelectorAll('lf-shot')].map(shot => {
            const {x, y, width, height} = shot.getBoundingClientRect();
            return [x + scrollX, y + scrollY, width, height];
          });
          const frame = () => {
            if (document.querySelectorAll('.lf-shotframe img[src]').length === 4)
              seen.drawn ??= {at: document.timeline.currentTime, boxes: boxes()};
            else requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
          const {prototype} = OffscreenCanvasRenderingContext2D;
          const read = prototype.getImageData;
          prototype.getImageData = function (...args) {
            seen.reads.push([document.timeline.currentTime, boxes()]);
            return read.apply(this, args);
          };
        })()""",
        context=context,
        wait_until="commit",
        upgraded=False,
    )
    asked, plain = page.locator("#asked"), page.locator("#plain")
    expect(asked.locator(".lf-shotframe img[src]")).to_have_count(2)
    page.evaluate(
        """async () => {
          for (let frame = 0; frame < 5; frame++)
            await new Promise(requestAnimationFrame);
        }"""
    )
    assert page.evaluate("window.lfReadings.reads") == []
    # Taking the hold away lets the request it held go on.
    context.unroute(f"**{late}")
    expect(asked.locator(".lf-shotdiff > span").first).to_be_visible()
    expect(plain.locator(".lf-shotdiff")).to_have_count(0)
    seen = page.evaluate("window.lfReadings")
    assert len(seen["reads"]) == 2, seen
    assert all(at > seen["drawn"]["at"] for at, _ in seen["reads"]), seen
    settled = [
        [box["x"], box["y"], box["width"], box["height"]]
        for box in (asked.bounding_box(), plain.bounding_box())
    ]
    for _, boxes in seen["reads"]:
        for drawn, final in zip(boxes, settled, strict=True):
            assert drawn == pytest.approx(final, abs=0.5), (seen, settled)

    asked.get_by_role("button", name="Image options").click()
    outlines = asked.get_by_role("checkbox", name="Outline changes", exact=True)
    expect(outlines).to_be_checked()
    outlines.uncheck()
    expect(asked.locator(".lf-shotdiff")).to_have_count(0)
    page.reload()
    render_probes_model.wait_until_ready(page)
    expect(asked.locator(".lf-shotframe img").first).to_be_visible()
    expect(asked.locator(".lf-shotdiff")).to_have_count(0)


def test_a_shot_opens_on_its_focus_and_preserves_choices_when_it_changes(
    browser, serve
):
    """The focus and density a pair's markup states give one CSS-pixel crop and scale
    to paired images, slider and pixel masks; restating them keeps the reader's
    choices, and a pair without a focus offers no Full frame."""
    before = solid_png(600, 300, (210, 220, 235))
    after = solid_png(600, 300, (210, 220, 235), patch=(120, 70, 40, 30, (30, 30, 30)))
    sources = {
        "before": f"/media/{hashlib.sha256(before).hexdigest()[:16]}.png",
        "after": f"/media/{hashlib.sha256(after).hexdigest()[:16]}.png",
    }
    source = leaf_page(
        "Inspect a focus",
        f'<h1>Inspect a focus</h1><lf-shot id="inspected-pair" alt="a focused change" before="{sources["before"]}" after="{sources["after"]}" density="2" focus="5 25 100 50"></lf-shot>',
    )
    page = open_page(
        browser,
        live_url(
            serve(source, media={sources["before"]: before, sources["after"]: after})
        ),
    )
    shot = page.locator("#inspected-pair")
    shot.get_by_role("button", name="Image options").click()
    full = shot.get_by_role("checkbox", name="Full frame", exact=True)
    expect(full).not_to_be_checked()
    page.keyboard.press("Escape")
    shot.get_by_role("button", name="Image options").click()
    shot.get_by_role("button", name="100%", exact=True).click()
    expect(
        shot.get_by_role("button", name="100%", exact=True, include_hidden=True)
    ).to_have_attribute("aria-pressed", "true")
    image = shot.locator(".lf-shotframe .lf-shotimage").first
    assert image.bounding_box()["width"] == pytest.approx(100, abs=1)
    assert image.bounding_box()["height"] == pytest.approx(50, abs=1)
    img = image.locator("img")
    assert img.bounding_box()["width"] == pytest.approx(300, abs=1)
    assert img.bounding_box()["x"] == pytest.approx(
        image.bounding_box()["x"] - 5, abs=1
    )
    assert img.bounding_box()["y"] == pytest.approx(
        image.bounding_box()["y"] - 25, abs=1
    )
    views = shot.locator(".lf-shot-views")
    for direction in ("ltr", "rtl"):
        shot.evaluate("(node, direction) => node.dir = direction", direction)
        for view in ("Slider", "Pixels", "Pair"):
            views.get_by_role("radio", name=view, exact=True).click()
            expect(
                shot.get_by_role("button", name="100%", exact=True, include_hidden=True)
            ).to_have_attribute("aria-pressed", "true")
            viewport = shot.locator(".lf-shotpixels") if view == "Pixels" else image
            assert viewport.evaluate(
                "node => [node.clientWidth, node.clientHeight]"
            ) == [
                100,
                50,
            ]
            # The capture starts at its window's edge, with no strip between them.
            source_box = viewport.locator(".lf-shotplane").bounding_box()
            assert source_box["x"] == pytest.approx(
                viewport.bounding_box()["x"] - 5, abs=0.5
            ), (direction, view)
            assert source_box["y"] == pytest.approx(
                viewport.bounding_box()["y"] - 25, abs=0.5
            ), (direction, view)
    shot.get_by_role("button", name="Image options").click()
    full.check()
    assert image.bounding_box()["width"] == pytest.approx(300, abs=1)
    assert image.bounding_box()["height"] == pytest.approx(150, abs=1)
    full.uncheck()
    full.focus()
    # The comparison reads whole images, so its reading stands under the new focus,
    # which draws before the next frame rather than after another comparison.
    source = restate(serve.page_dir, page, source, {"focus": "5 25 120 50"})
    expect(image).to_have_js_property("clientWidth", 120)
    expect(full).to_be_focused()
    expect(full).not_to_be_checked()
    expect(
        shot.get_by_role("button", name="100%", exact=True, include_hidden=True)
    ).to_have_attribute("aria-pressed", "true")
    restate(serve.page_dir, page, source, {"focus": None})
    expect(full).to_have_count(0)
    expect(image).to_have_js_property("clientWidth", 300)


def test_a_shot_narrower_than_its_box_keeps_its_labels_on_its_frames(
    scrollbar_browser, serve
):
    """A capture narrower than the shot's box stands centred in it, so the source labels
    stand on the frames' edges in each view rather than on the box's, hundreds of
    pixels from what they name, and the tools hold the axis as the frames change. A
    classic scrollbar, as on Linux and Windows, moves neither where the shot holds its
    height and scrolls a capture at 100%."""
    data = {
        "before": solid_png(600, 300, (210, 220, 235)),
        "after": solid_png(600, 300, (235, 215, 205)),
    }
    sources = {
        state: f"/media/{hashlib.sha256(value).hexdigest()[:16]}.png"
        for state, value in data.items()
    }
    source = leaf_page(
        "Narrow pair",
        f"""<h1>Narrow pair</h1><div id="room" data-width="available"><lf-shot id="narrow" alt="a narrow pair"
        before="{sources["before"]}" after="{sources["after"]}"></lf-shot></div>""",
    )
    page = open_page(
        scrollbar_browser,
        serve(source, media={sources[state]: value for state, value in data.items()}),
        init_script="""(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('.lf-shotstage::-webkit-scrollbar { width: 15px; height: 15px; }');
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        })()""",
    )
    resized(page, 1600, 900)
    shot = page.locator("#narrow")
    tools = shot.locator(".lf-shot-actions")
    captions = shot.locator(".lf-shot-toolbar .lf-shotcap")
    held = None
    # A Pair frame keeps room round its capture for the ring the capture wears; the
    # slider's frames fill it, and it stands in that room itself.
    for view, width in (("Slider", 600), ("Pair", 2 * 602 + 8), ("Slider", 600)):
        shot.get_by_role("radio", name=view, exact=True).click()
        frames = [
            frame.bounding_box()
            for frame in shot.locator(".lf-shotframe").all()
            if frame.is_visible()
        ]
        left = min(frame["x"] for frame in frames)
        right = max(frame["x"] + frame["width"] for frame in frames)
        assert right - left == pytest.approx(width, abs=1), (view, frames)
        before, after = [caption.bounding_box() for caption in captions.all()]
        assert before["x"] == pytest.approx(left, abs=1), (view, before, frames)
        assert after["x"] + after["width"] == pytest.approx(right, abs=1), (view, after)
        held = held or tools.bounding_box()
        assert tools.bounding_box() == held, view
    page.locator("#room").evaluate(
        "node => { node.style.blockSize = '260px'; node.style.setProperty('--lf-full-height', '1'); }"
    )
    shot.get_by_role("button", name="Image options").click()
    shot.get_by_role("button", name="100%", exact=True).click()
    stage = shot.locator(".lf-shotstage")
    assert stage.evaluate("node => node.scrollHeight > node.clientHeight")
    frame = shot.locator(".lf-shotframe").first.bounding_box()
    before, after = [caption.bounding_box() for caption in captions.all()]
    assert before["x"] == pytest.approx(frame["x"], abs=1), (before, frame)
    assert after["x"] + after["width"] == pytest.approx(
        frame["x"] + frame["width"], abs=1
    ), (after, frame)
    assert tools.bounding_box()["x"] == held["x"]


@pytest.mark.parametrize(
    ("viewport", "sizes", "density"),
    [
        pytest.param(
            (1200, 800), ((1280, 800), (390, 844)), "1", id="laptop-and-phone"
        ),
        pytest.param(
            (1200, 800), ((600, 300), (1200, 600)), "1", id="one-and-two-times"
        ),
        pytest.param((390, 844), ((1280, 800), (390, 844)), "1", id="on-a-phone"),
        pytest.param(
            (1200, 800), ((400, 200), (200, 400)), "2", id="small-at-two-times"
        ),
        # The first is capped by the size it was captured at, the second by the window.
        pytest.param((1440, 900), ((390, 844), (780, 1688)), "2", id="two-caps"),
    ],
)
def test_a_pair_at_two_widths_shows_each_capture_whole(
    browser, serve, viewport, sizes, density
):
    """Captures at two widths, such as a laptop beside a phone, share no coordinates to
    slide, flip or subtract. The pair shows both whole, side by side at their own
    proportions, inside the window and never past the size they were captured at, with
    neither the views that need shared coordinates nor their options. A `view`,
    `focus` and `outlines` kept from a pair at one width change nothing. A press opens
    the original."""
    data = {
        side: solid_png(*size, colour)
        for side, size, colour in zip(
            ("before", "after"), sizes, ((210, 220, 235), (235, 215, 205)), strict=True
        )
    }
    sources = {
        side: f"/media/{hashlib.sha256(value).hexdigest()[:16]}.png"
        for side, value in data.items()
    }
    source = leaf_page(
        "Two widths",
        f"""<h1>Two widths</h1><lf-shot id="widths" alt="two widths" density="{density}"
        before="{sources["before"]}" after="{sources["after"]}"
        before-label="Laptop" after-label="Phone"
        view="slider" focus="10 10 260 190" outlines></lf-shot>""",
    )
    page = open_page(
        browser,
        serve(source, media={sources[side]: value for side, value in data.items()}),
    )
    resized(page, *viewport)
    shot = page.locator("#widths")
    expect(shot.locator(".lf-error")).to_have_count(0)
    expect(shot.get_by_role("radio")).to_have_count(0)
    expect(shot.get_by_role("button", name="Image options")).to_have_count(0)
    # The rectangle that marks a focus in the full frame.
    assert shot.locator(".lf-shotplane").evaluate_all(
        "planes => planes.map(plane => getComputedStyle(plane, '::after').content)"
    ) == ["none", "none"]
    boxes = [image.bounding_box() for image in shot.locator(".lf-shotframe img").all()]
    # Each frame ends where its capture does, so no blank page seems to follow it, and
    # its name stands over it.
    frames = shot.locator(".lf-shotframe .lf-shotviewport").all()
    names = shot.locator(".lf-shotframe .lf-shotcap").all()
    for box, frame, name, label in zip(
        boxes, frames, names, ("Laptop", "Phone"), strict=True
    ):
        assert frame.bounding_box() == pytest.approx(box, abs=1.5)
        expect(name).to_have_text(label)
        assert name.bounding_box()["x"] == pytest.approx(box["x"], abs=3)
        assert name.bounding_box()["y"] < box["y"]
    # The header holds no empty row above the names.
    tools = shot.locator(".lf-shot-tools").bounding_box()
    assert names[0].bounding_box()["y"] - tools["y"] - tools["height"] < 40
    for box, (width, height) in zip(boxes, sizes, strict=True):
        assert box["width"] / box["height"] == pytest.approx(width / height, rel=0.02)
        assert box["width"] <= width / float(density) + 1
        assert box["height"] <= viewport[1]
        assert box["x"] >= 0 and box["x"] + box["width"] <= viewport[0]
    before, after = boxes
    assert before["x"] + before["width"] < after["x"]
    assert before["y"] == pytest.approx(after["y"], abs=1)
    shot.get_by_role("link", name="Open Phone image").click()
    expect(page.get_by_role("dialog")).to_be_visible()


def test_a_shot_fits_both_wide_captures_and_retains_actual_scale_across_views(
    browser, serve
):
    """Paired fitting uses the capture and available box; actual size never fits down."""
    data = {
        "before": solid_png(1200, 400, (210, 220, 235)),
        "after": solid_png(1200, 400, (235, 215, 205)),
    }
    sources = {
        state: f"/media/{hashlib.sha256(value).hexdigest()[:16]}.png"
        for state, value in data.items()
    }
    source = leaf_page(
        "Wide pair",
        f'<h1>Wide pair</h1><div style="block-size:500px;--lf-full-height:1"><lf-shot id="wide-pair" alt="a wide pair" before="{sources["before"]}" after="{sources["after"]}"></lf-shot></div>',
    )
    page = open_page(
        browser,
        serve(source, media={sources[state]: value for state, value in data.items()}),
    )
    resized(page, 695, 900)
    shot = page.locator("#wide-pair")
    shot.get_by_role("radio", name="Pair", exact=True).click()
    controls = [
        shot.get_by_role(
            "radio" if name in ("Pair", "Slider", "Pixels") else "button",
            name=name,
            exact=True,
        )
        for name in (
            "Pair",
            "Slider",
            "Pixels",
            "Image options",
        )
    ]
    control_boxes = [control.bounding_box() for control in controls]
    assert max(box["y"] for box in control_boxes) < min(
        box["y"] + box["height"] for box in control_boxes
    ), control_boxes
    stage = shot.locator(".lf-shotstage")
    assert stage.evaluate(
        "node => node.scrollHeight <= node.clientHeight + 1 && node.scrollWidth <= node.clientWidth + 1"
    )
    frames = shot.locator(".lf-shotframe")
    before, after = [frame.bounding_box() for frame in frames.all()]
    assert after["y"] >= before["y"] + before["height"]
    assert after["x"] == pytest.approx(before["x"], abs=1)
    stage_box = stage.bounding_box()
    assert before["y"] >= stage_box["y"] - 1
    assert after["y"] + after["height"] <= stage_box["y"] + stage_box["height"] + 1
    assert after["y"] + after["height"] <= 900
    drawn = frames.first.locator("img").bounding_box()["width"]
    assert drawn <= 650
    shot.get_by_role("button", name="Image options").click()
    fit = shot.get_by_role("button", name="Fit", exact=True)
    fit.hover()
    expect(fit).to_have_accessible_description(f"Fit · {round(100 * drawn / 1200)}%")
    shot.get_by_role("button", name="100%", exact=True).click()
    expect(
        shot.get_by_role("button", name="100%", exact=True, include_hidden=True)
    ).to_have_attribute("aria-pressed", "true")
    assert [control.bounding_box() for control in controls] == control_boxes
    headers = shot.locator(".lf-shot-frame-label").all()
    header_boxes = [header.bounding_box() for header in headers]
    panes = shot.locator(".lf-shotviewport")
    assert panes.first.bounding_box()["width"] == pytest.approx(
        stage.evaluate("""node => {
          const style = getComputedStyle(node);
          return node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        }""")
        - 2,
        abs=2,
    )
    panes.first.hover()
    page.mouse.wheel(180, 0)
    page.wait_for_function(
        "document.querySelector('#wide-pair .lf-shotviewport').scrollLeft > 0"
    )
    scroll_settled(page)
    expect(panes.last).to_have_js_property(
        "scrollLeft", panes.first.evaluate("node => node.scrollLeft")
    )
    assert [header.bounding_box() for header in headers] == header_boxes
    assert stage.evaluate("node => node.scrollTop === 0 && node.scrollLeft === 0")
    for view in ("Slider", "Pixels", "Pair"):
        shot.get_by_role("radio", name=view, exact=True).click()
        expect(shot).to_have_attribute(
            "data-lf-shot-mode",
            {"Slider": "slider", "Pixels": "pixels", "Pair": "pair"}[view],
        )
        expect(
            shot.get_by_role("button", name="100%", exact=True, include_hidden=True)
        ).to_have_attribute("aria-pressed", "true")
        assert [control.bounding_box() for control in controls] == control_boxes
        image = (
            shot.locator(".lf-shotpixels img")
            if view == "Pixels"
            else frames.first.locator("img")
        )
        assert image.bounding_box()["width"] == pytest.approx(1200, abs=1)
        scroller = shot.locator(
            ".lf-shotviewport" if view == "Pair" else ".lf-shotstage"
        ).first
        assert scroller.evaluate("node => node.scrollWidth > node.clientWidth")
    shot.get_by_role("button", name="Image options").click()
    shot.get_by_role("button", name="Fit", exact=True).click()
    for mode in ("Slider", "Pixels"):
        shot.get_by_role("radio", name=mode, exact=True).click()
        expect(shot).to_have_attribute(
            "data-lf-shot-mode", {"Slider": "slider", "Pixels": "pixels"}[mode]
        )
        assert [control.bounding_box() for control in controls] == control_boxes
        shot.get_by_role("radio", name="Pair", exact=True).click()
        rendered = [frame.bounding_box() for frame in frames.all()]
        stage_box = stage.bounding_box()
        for frame in rendered:
            assert frame["y"] >= stage_box["y"] - 1
            assert (
                frame["y"] + frame["height"] <= stage_box["y"] + stage_box["height"] + 1
            )
        assert stage.evaluate(
            "node => node.scrollHeight <= node.clientHeight + 1 && node.scrollWidth <= node.clientWidth + 1"
        )


def test_a_shot_displays_custom_labels_verbatim_across_views(browser, serve):
    """Custom before/after labels appear verbatim in stacked frames, toolbar, and ARIA."""
    data = {
        "before": solid_png(1200, 400, (210, 220, 235)),
        "after": solid_png(1200, 400, (235, 215, 205)),
    }
    sources = {
        state: f"/media/{hashlib.sha256(value).hexdigest()[:16]}.png"
        for state, value in data.items()
    }
    source = leaf_page(
        "Labeled pair",
        f'<h1>Labeled pair</h1><lf-shot id="labeled-pair" view="pair" '
        f'before-label="Current (1920×720)" after-label="Proposed: 50dvh + 1120px" '
        f'alt="card grid" before="{sources["before"]}" after="{sources["after"]}"></lf-shot>',
    )
    page = open_page(
        browser,
        serve(source, media={sources[state]: value for state, value in data.items()}),
    )
    resized(page, 1280, 800)
    labeled = page.locator("#labeled-pair")
    frame_caps = labeled.locator(".lf-shot-frame-label .lf-shotcap")
    toolbar_caps = labeled.locator(".lf-shot-toolbar .lf-shotcap")
    expect(frame_caps.nth(0)).to_be_visible()
    expect(frame_caps.nth(1)).to_be_visible()
    expect(frame_caps).to_have_text(["Current (1920×720)", "Proposed: 50dvh + 1120px"])
    expect(frame_caps.nth(1)).to_have_css("text-transform", "none")
    expect(toolbar_caps.nth(0)).to_be_hidden()
    expect(labeled.locator('[data-lf-shot-open="before"]')).to_have_attribute(
        "data-lf-media-caption", "Current (1920×720): card grid"
    )
    expect(labeled.locator('[data-lf-shot-open="after"]')).to_have_attribute(
        "data-lf-media-caption", "Proposed: 50dvh + 1120px: card grid"
    )
    labeled.get_by_role("radio", name="Slider", exact=True).click()
    expect(toolbar_caps.nth(0)).to_be_visible()
    expect(toolbar_caps.nth(1)).to_be_visible()
    expect(toolbar_caps).to_have_text(
        ["Current (1920×720)", "Proposed: 50dvh + 1120px"]
    )
    handle = labeled.get_by_role("slider")
    expect(handle).to_have_accessible_name(
        "Current (1920×720) and Proposed: 50dvh + 1120px — card grid"
    )
    expect(handle).to_have_attribute(
        "aria-valuetext", "Current (1920×720) 50%, Proposed: 50dvh + 1120px 50%"
    )


def test_a_shot_outlines_and_explains_its_pixel_difference(browser, serve):
    """Visible view controls work by keyboard; outlines remain an independent choice."""
    plain = solid_png(600, 300, (210, 220, 235))
    patched = solid_png(
        600, 300, (210, 220, 235), patch=(420, 200, 60, 40, (30, 30, 30))
    )
    tinted = solid_png(
        600, 300, (210, 220, 235), patch=(40, 40, 60, 40, (200, 210, 225))
    )
    sources = {
        data: f"/media/{hashlib.sha256(data).hexdigest()[:16]}.png"
        for data in (plain, patched, tinted)
    }
    source = leaf_page(
        "Inspect differences",
        "<h1>Inspect differences</h1>"
        + "".join(
            f'<lf-shot id="shot-{name}" alt="{name}" before="{sources[plain]}" after="{sources[data]}"></lf-shot>'
            for name, data in (("patch", patched), ("same", plain), ("tint", tinted))
        ),
    )
    page = open_page(
        browser, serve(source, media={source: data for data, source in sources.items()})
    )
    patch = page.locator("#shot-patch")
    views = patch.locator(".lf-shot-views")
    expect(views.get_by_role("radio")).to_have_text(["Slider", "Pair", "Pixels"])
    pair = views.get_by_role("radio", name="Pair", exact=True)
    slider = views.get_by_role("radio", name="Slider", exact=True)
    pixels = views.get_by_role("radio", name="Pixels", exact=True)
    expect(pair).to_have_attribute("aria-checked", "true")
    outlines = patch.locator(".lf-shot-outline")
    options_button = patch.get_by_role("button", name="Image options")
    options_button.click()
    outlines.check()
    page.keyboard.press("Escape")
    expect(patch.locator(".lf-shotdiff > span").first).to_be_visible()
    for mark in patch.locator(".lf-shotdiff > span").all():
        expect(mark).to_have_css("background-color", "rgba(0, 0, 0, 0)")
    readings = patch.locator(".lf-shotframe").evaluate_all("""frames => frames.map(frame => {
      const image = frame.querySelector('img').getBoundingClientRect();
      const scale = image.width / 600;
      return {state: frame.dataset.lfState, marks: [...frame.querySelectorAll('.lf-shotdiff > span')].map(mark => {
        const box = mark.getBoundingClientRect();
        return [(box.left - image.left) / scale, (box.top - image.top) / scale,
                (box.right - image.left) / scale, (box.bottom - image.top) / scale];
      })};
    })""")
    marks = {reading["state"]: reading["marks"] for reading in readings}
    assert marks["before"] == []
    [(left, top, right, bottom)] = marks["after"]
    assert left < 420 and right > 480 and top < 200 and bottom > 240
    assert right - left < 80 and bottom - top < 60
    expect(patch.locator(".lf-shotstage")).to_have_attribute(
        "aria-description", "1 changed area"
    )
    # The views are one radio group: Tab reaches the chosen view, and the arrows
    # choose the next.
    pair.click()
    page.keyboard.press("ArrowLeft")
    expect(slider).to_be_focused()
    expect(slider).to_have_attribute("aria-checked", "true")
    page.keyboard.press("ArrowRight")
    expect(pair).to_be_focused()
    page.keyboard.press("ArrowRight")
    expect(pixels).to_be_focused()
    expect(pixels).to_have_attribute("aria-checked", "true")
    expect(outlines).to_be_disabled()
    expect(outlines).to_be_checked()
    expect(patch.locator(".lf-shotpixels")).to_be_visible()
    colors = patch.locator(".lf-shotpixels .lf-shotplane > span").evaluate_all(
        "nodes => nodes.map(node => getComputedStyle(node).backgroundColor)"
    )
    assert len(colors) == 1
    options = patch.get_by_role("group", name="Image options", exact=True)
    expect(options).not_to_be_visible()
    options_button.click()
    expect(options.locator(".lf-shot-pixel-key")).to_have_text("Changed pixels")
    expect(options.locator(".lf-shot-key-swatch")).to_have_css(
        "background-color", colors[0]
    )
    expect(options.get_by_role("link")).to_have_count(0)
    page.keyboard.press("Escape")
    expect(options).not_to_be_visible()
    expect(patch.locator(".lf-shotdiff").last).to_be_hidden()
    # Reading or pointing at evidence cannot silently switch the versions Changes compares.
    patch.locator(".lf-shotpixels").click(position={"x": 10, "y": 10})
    expect(pixels).to_have_attribute("aria-checked", "true")
    expect(patch.locator(".lf-shotpixels")).to_be_visible()
    pair.click()
    expect(pair).to_have_attribute("aria-checked", "true")
    expect(outlines).to_be_enabled()
    expect(outlines).to_be_checked()
    expect(patch.locator(".lf-shotdiff > span").first).to_be_visible()
    options_button.click()
    outlines.uncheck()
    expect(patch.locator(".lf-shotdiff").last).to_be_hidden()
    page.keyboard.press("Escape")
    for shot_id, expected in (
        ("#shot-same", "identical"),
        ("#shot-tint", "only slight changes"),
    ):
        shot = page.locator(shot_id)
        shot.get_by_role("button", name="Image options").click()
        toggle = shot.locator(".lf-shot-outline")
        toggle.check()
        expect(shot.locator(".lf-shotstage")).to_have_attribute(
            "aria-description", expected
        )
        expect(toggle).to_be_enabled()
        expect(toggle).to_be_checked()
        expect(shot.locator(".lf-shotdiff > span")).to_have_count(0)
        page.keyboard.press("Escape")


def test_pixels_fade_a_shot_toward_its_own_paper(browser, serve):
    """A light capture on a dark page stays a pale sheet in Pixels, in the amber that
    reads on it, and a dark capture on a light page the reverse: fading either toward
    the page's own ground turned it a muddy grey."""
    light = solid_png(600, 300, (250, 248, 240))
    light_changed = solid_png(
        600, 300, (250, 248, 240), patch=(120, 70, 40, 30, (30, 30, 30))
    )
    dark = solid_png(600, 300, (24, 26, 30))
    dark_changed = solid_png(
        600, 300, (24, 26, 30), patch=(120, 70, 40, 30, (230, 230, 230))
    )
    media = {
        f"/media/{hashlib.sha256(data).hexdigest()[:16]}.png": data
        for data in (light, light_changed, dark, dark_changed)
    }
    name = {data: path for path, data in media.items()}
    source = leaf_page(
        "Pixels on paper",
        "<h1>Pixels on paper</h1>"
        f'<lf-shot id="pale" alt="a light capture" before="{name[light]}" after="{name[light_changed]}"></lf-shot>'
        f'<lf-shot id="deep" alt="a dark capture" before="{name[dark]}" after="{name[dark_changed]}"></lf-shot>',
    )
    for scheme, shot_id, paper, ink_scheme in (
        ("dark", "pale", "rgb(250, 248, 240)", "light"),
        ("light", "deep", "rgb(24, 26, 30)", "dark"),
    ):
        page = open_page(browser, serve(source, media=media), color_scheme=scheme)
        shot = page.locator(f"#{shot_id}")
        shot.locator(".lf-shot-views").get_by_role(
            "radio", name="Pixels", exact=True
        ).click()
        expect(shot.locator(".lf-shotpixels .lf-shotplane")).to_have_css(
            "background-color", paper
        )
        expect(shot.locator(".lf-shotpixels .lf-shotplane")).to_have_css(
            "color-scheme", ink_scheme
        )
        page.context.close()


# A page script planting words and controls under chrome once the carried options
# stand, as a page's script runs over what Leaf's root drew: a link and a hidden note
# on #c-bearer, a shown note, a chrome row and a button on #c-lax, and two offered
# controls, one below an unscrollable clip.
REACH_CASES = """<script>
          const control = document.getElementById('c-bearer');
          const link = document.createElement('a');
          link.id = 'native-link';
          link.className = 'lf-ui';
          link.href = '#h';
          link.textContent = 'Read context';
          const hidden = document.createElement('span');
          hidden.id = 'hidden-note';
          hidden.className = 'lf-ui';
          hidden.hidden = true;
          hidden.textContent = 'opens in a new tab';
          control.prepend(link, hidden);

          const option = document.getElementById('c-lax');
          const shown = document.createElement('span');
          shown.id = 'shown-note';
          shown.className = 'lf-ui';
          shown.textContent = 'opens in a new tab';
          const row = document.createElement('div');
          row.id = 'unreachable-row';
          row.className = 'lf-ui';
          row.innerHTML = '<strong>Session cookies</strong>';
          const button = document.createElement('button');
          button.id = 'unreachable-button';
          button.setAttribute('data-lf-said', '');
          button.textContent = 'Lax, host-only';
          option.prepend(shown, row, button);

          // A visible control and an otherwise identical one below an
          // unscrollable clip keep the control-reachability field non-vacuous.
          const holder = document.createElement('div');
          holder.id = 'clipped-holder';
          holder.className = 'lf-ui';
          holder.style.cssText = 'position:fixed;left:0;top:100px;width:120px;'
            + 'height:40px;overflow:hidden';
          for (const [id, words] of [['shown-offer', 'Reachable'], ['clipped-offer', 'Clipped']]) {
            const offer = document.createElement('button');
            offer.id = id;
            offer.className = 'lf-reach-control lf-ui';
            offer.setAttribute('data-lf-offer', '');
            offer.textContent = words;
            offer.style.cssText = 'display:block;height:20px;margin:0';
            if (id === 'clipped-offer') offer.style.marginTop = '40px';
            holder.append(offer);
          }
          document.body.append(holder);
</script>"""


FILM_DECLARATION = {
    tag: {
        "description": f"A <{tag}> page widget.",
        "attributes": {
            "properties": {},
            "required": ["id"],
        },
        "content": "empty",
    }
    for tag in ("lf-film", "lf-loader")
}
FILM_PAGE = LONG_PAGE.replace(
    "</main>", '<lf-film id="film"></lf-film><lf-loader id="loader"></lf-loader></main>'
)


def test_the_gate_passes_collapsed_words_that_overlap_when_visible(browser, serve):
    """Collapsing overlapping words removes them from the gate's screen reading."""
    url = serve(
        leaf_page(
            "collapsed words",
            '<h1>Collapsed words</h1><div id="collapsed" hidden="until-found">'
            '<p style="position:absolute;top:100px;left:100px;margin:0">First hidden line</p>'
            '<p style="position:absolute;top:100px;left:100px;margin:0">Second hidden line</p>'
            "</div>",
        )
    )
    page = open_page(browser, url)
    collapsed = page.locator("#collapsed")
    collapsed.evaluate("node => node.removeAttribute('hidden')")
    expect(collapsed.locator("p").first).to_be_visible()
    visible = render_probes_model.evaluate_probe(page, "coveredWords")
    assert any(
        {found["words"], found["covered"]}
        == {"First hidden line", "Second hidden line"}
        for found in visible
    ), (
        "the visible lines fell on nobody, so a gate that never looked would pass this too"
    )
    collapsed.evaluate("node => node.setAttribute('hidden', 'until-found')")
    expect(collapsed.locator("p").first).to_be_hidden()

    assert render_probes_model.evaluate_probe(page, "coveredWords") == []


def test_the_gate_passes_words_set_close_or_drawn_as_generated_content(browser, serve):
    """Display type set solid overlaps its neighbour's line box with no letter near
    another, and a faint numeral drawn as CSS generated content sits behind a label as
    the platform's form of decoration; neither is words drawn on words. Two labels a
    few pixels apart still are, and so is a faint word a page hides from assistive
    technology over a label, words over capitals a stylesheet raised from lowercase,
    and vertical lines laid along each other."""
    url = serve(
        leaf_page(
            "close words",
            '<h1>Close words</h1><div style="position:relative;height:400px">'
            '<p id="kpi" style="font:700 44px/1 sans-serif;margin:0">'
            '1,204<span style="display:block">requests</span></p>'
            '<span class="numeral" style="position:absolute;top:0;left:0;'
            'font-size:120px;opacity:.08"></span>'
            '<p id="stacked" style="font:700 80px/.8 Arial;margin:48px 0 0">HIGH<br>TYPE</p>'
            '<p id="warning" style="position:absolute;top:100px;left:400px;margin:0">'
            "Cannot proceed</p>"
            '<span aria-hidden="true" style="position:absolute;top:100px;left:400px;'
            'opacity:.08">Decoration</span>'
            '<p id="lower" style="position:absolute;top:150px;left:400px;margin:0">'
            "One label</p>"
            '<p id="upper" style="position:absolute;top:154px;left:400px;margin:0">'
            "Another label</p>"
            '<p style="position:absolute;top:300px;left:0;margin:0;'
            'font:80px/1 Arial;text-transform:uppercase">xxxxxx</p>'
            '<p style="position:absolute;top:297px;left:0;margin:0;font:20px Arial">'
            "Over the caps</p>"
            '<p style="position:absolute;top:0;left:700px;margin:0;'
            'font:40px Arial;writing-mode:vertical-rl">MMMMMM</p>'
            '<p style="position:absolute;top:140px;left:700px;margin:0;'
            'font:40px Arial;writing-mode:vertical-rl">WWWWWW</p>'
            '<p style="position:absolute;top:20px;left:900px;margin:0;'
            'font:80px/1 Arial;text-transform:lowercase">11111P</p>'
            '<p style="position:absolute;top:91px;left:1104px;margin:0;'
            'font:20px/1 Arial">Under the descender</p>'
            '<svg width="120" height="200" style="position:absolute;top:220px;left:900px">'
            '<text transform="translate(60 30) rotate(90)" font-size="40">lllll</text>'
            '<text transform="translate(60 65) rotate(90)" font-size="40">iiiii</text>'
            "</svg></div>",
            head="<style>.numeral::before { content: '7' }</style>",
        )
    )
    page = open_page(browser, url)
    found = render_probes_model.evaluate_probe(page, "coveredWords")

    assert (
        page.locator(".numeral").evaluate(
            "el => getComputedStyle(el, '::before').content"
        )
        == '"7"'
    )
    assert sorted(sorted([f["words"], f["covered"]]) for f in found) == [
        ["11111P", "Under the descender"],
        ["Another label", "One label"],
        ["Cannot proceed", "Decoration"],
        ["MMMMMM", "WWWWWW"],
        ["Over the caps", "xxxxxx"],
        ["iiiii", "lllll"],
    ], found


def test_reduced_motion_is_the_page_s_to_answer(browser, serve):
    """With the reader's preference for less motion, Leaf's stylesheets stop their own
    motion and leave the page's: a spinner the page never stops keeps turning, and the
    gate's reading names it, while one the page stops under the preference is quiet, as
    is one a scroll timeline drives, which moves only as the reader scrolls."""
    url = serve(
        leaf_page(
            "motion",
            "<style>@keyframes turn { to { rotate: 1turn } }"
            ".spinner { width: 20px; height: 20px; animation: turn 1s linear infinite }"
            "@media (prefers-reduced-motion: reduce) { #calm { animation: none } }"
            ".pan { width: 100px; overflow-x: auto; scroll-timeline: --pan x }"
            "#panned { width: 400px; height: 10px; animation: turn linear both;"
            " animation-timeline: --pan }"
            "</style><h1>Motion</h1>"
            '<div class="spinner" id="busy"></div><div class="spinner" id="calm"></div>'
            '<div class="pan"><div id="panned"></div></div>',
        )
    )
    page = open_page(browser, url)
    page.emulate_media(reduced_motion="reduce")
    expect(page.locator("#busy")).to_have_css("animation-iteration-count", "infinite")
    found = render_probes_model.evaluate_probe(page, "unreducedMotion")

    assert [f["at"] for f in found] == ["<div id=busy>"], found


def test_the_gate_passes_a_page_that_carries_a_comment(browser, serve):
    """A comment on a widget's option leaves a page the gate passes
    (`test_every_table_the_theme_sets_honestly_passes_the_gate` gates one): the mark
    and the note counting the comment are the runtime's, and none of it is words the
    widget wrote.

    The pass hunting words drawn on other words holds out a control the runtime hangs out
    of flow over the page (`floating` in words.js). A control planted over the option's
    words is held out by the normal reading and reported by the reading with that hold
    disabled, so the hold is what keeps such a control from failing the page."""
    url = serve(INLINE_PAGE, anchored=[("opt-b", "quietly puts one back")])
    page = open_page(browser, url)
    # Vacuous otherwise: the gate has to be looking at a page that carries the comment.
    expect(page.locator(".lf-mark-note")).to_have_count(1)
    page.evaluate(
        """() => {
          const text = document.querySelector('#opt-b strong').firstChild;
          const range = document.createRange();
          range.selectNodeContents(text);
          const word = range.getClientRects()[0];
          const float = Object.assign(document.createElement('span'), {
            className: 'lf-ui', textContent: 'planted float',
          });
          Object.assign(float.dataset, { lfGen: '1', lfOffer: 'button' });
          Object.assign(float.style, {
            position: 'absolute', whiteSpace: 'nowrap',
            left: `${word.left + scrollX}px`, top: `${word.top + scrollY}px`,
          });
          document.body.append(float);
        }"""
    )
    held = render_probes_model.evaluate_probe(page, "coveredWords")
    reported = render_probes_model.evaluate_probe(
        page, "coveredWords", {"holdFloating": False}
    )
    page.close()
    assert held == []
    assert any(
        "planted float" in (found["words"], found["covered"]) for found in reported
    ), "the planted control covers no words, so a gate that never looked would pass too"


def test_the_gate_measures_an_inline_widget_by_its_words(browser, serve):
    """A gloss is set among the words around it, so its box is the words in it and there is
    no width it was ever going to reach. Held to the floor written for a widget that lays
    out a region, a gloss saying `£9` reads as a collapse, and the gate refuses a page with
    nothing wrong with it — for a price, which is the shortest thing an author is likely to
    put in one. A suggestion swapping one short word is the same case in a second tag,
    there because the gate dispatches on the declaration: the day the wrapper took a box
    it stood in front of this floor, and only `inline` says whose floor is whose.

    The floor a gloss does keep is the height, since a line of words is a line tall under
    any layout. Both halves are asserted, because a floor deleted outright passes the
    first on its own."""
    url = serve(SHORT_CHIP_PAGE)
    page = open_page(browser, url)
    widths = page.locator("lf-gloss").evaluate_all(
        "els => els.map(el => Math.round(el.getBoundingClientRect().width))"
    )
    assert widths and max(widths) < 40, (
        f"these glosses are {widths}px, so they clear the floor and prove nothing"
    )
    sug_width = page.locator("#sug-flag").evaluate(
        "el => Math.round(el.getBoundingClientRect().width)"
    )
    assert sug_width < 40, (
        f"the suggestion is {sug_width}px, so it clears the floor and proves nothing"
    )

    assert (
        render_probes_model.evaluate_probe(page, "tinyBoxes", page_declarations(page))
        == []
    ), "the gate refuses glosses and a suggestion with nothing wrong with them"

    # Asked without the declaration, the same floor flags it — so what passes the page
    # is the declaration, not a floor gone missing.
    undeclared = json.loads(json.dumps(page_declarations(page)))
    del undeclared["lf-suggestion"]["inline"]
    assert [
        box
        for box in render_probes_model.evaluate_probe(page, "tinyBoxes", undeclared)
        if box["tag"] == "lf-suggestion"
    ], (
        "with `inline` stripped the gate stays quiet, so the floor is gone rather than declared"
    )

    # Flattened, the same glosses are a collapse and the gate says so — the reading the
    # declaration narrows rather than switches off.
    page.add_style_tag(
        content="lf-gloss { display: block; height: 2px; overflow: hidden; }"
    )
    flattened = render_probes_model.evaluate_probe(
        page, "tinyBoxes", page_declarations(page)
    )
    page.close()
    assert [box for box in flattened if box["tag"] == "lf-gloss"], (
        "a gloss with no height left reports nothing, so the floor is gone rather than declared"
    )


def test_a_shot_s_labels_read_whole_on_a_phone(browser, serve):
    """A phone has no hover to show a label cut short, so each view of a shot wraps its
    captures' names."""
    image = solid_png(600, 300, (210, 220, 235))
    after = solid_png(600, 300, (210, 235, 220))
    sources = {
        data: f"/media/{hashlib.sha256(data).hexdigest()[:16]}.png"
        for data in (image, after)
    }
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Labels",
                f"""<h1>Labels</h1><lf-shot id="labels" alt="checkout"
before="{sources[image]}" after="{sources[after]}"
before-label="Checkout as it shipped in the November release"
after-label="https://ci.example.com/builds/8f974a0d6d2b41c5a2f0/checkout.png"></lf-shot>""",
            ),
            media={source: data for data, source in sources.items()},
        ),
        context=browser.new_context(
            viewport={"width": 390, "height": 844}, has_touch=True
        ),
    )
    shot = page.locator("#labels")
    for view in ("Slider", "Pair"):
        shot.get_by_role("radio", name=view, exact=True).tap()
        labels = shot.locator(".lf-shotcap:visible")
        expect(labels).to_have_count(2)
        assert labels.evaluate_all(
            "names => names.map(name => name.scrollWidth > name.clientWidth)"
        ) == [False, False]
