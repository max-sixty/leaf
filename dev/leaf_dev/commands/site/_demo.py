"""Record the README's demo GIF and two session stills, and the site's card, by
driving the shipped runtime through one round.

The stills come off the same staged scene as the GIF, the one the README's alt text
describes, so a theme change regenerates them rather than leaving them stale.
"""

from __future__ import annotations

import io
import json
import os
import re
import subprocess
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

import click
from PIL import Image
from playwright.sync_api import Page

from leaf.agents import thread_titles
from leaf.agents.delivery import freeze_delivery, receive_held
from leaf.agents.inference import base as inference_base
from leaf.agents.thread import post_reply
from leaf.base.harness import detached_environment, session_harness
from leaf.base.sessions import session_record
from leaf.commands.hook_transport import read_plans
from leaf.commands.tasks import cmd_status
from leaf.log.observation_log import read_observations
from leaf.pages.hosting import claim_and_start, cmd_stop
from leaf.pages.render_check.scheme import rendered_revision
from leaf.pages.vendoring import cmd_init
from leaf.records.stamping import (
    authored_digest,
    authored_files,
    authored_roots,
    cmd_stamp,
)
from leaf.source.render_probes import wait_until_ready
from leaf_dev import LEAF_COMMAND, ROOT
from leaf_dev.browser import (
    Window,
    headless_shell,
    screenshot,
    settle,
    tab,
)
from leaf_dev.claude_code_module import claude_code_module
from leaf_dev.in_page import quotes
from leaf_dev.page_fixtures import source_packages
from leaf_dev.serving import PageClient

DEMO_SOURCE = ROOT / "examples" / "alert-review.html"
DEMO_ANCHOR = "never down long enough to act on"
DEMO_ORIGINAL_SENTENCE = "It was never down long enough to act on."
DEMO_REVISED_SENTENCE = (
    "It was never down long enough to act on — the longest blip lasted 25 seconds."
)
DEMO_QUESTION = "How long was the longest canary blip?"
DEMO_STATUS_LINE = "checking canary probe durations"
DEMO_REPLY = "At most 25 seconds — every blip recovered before a second probe failed."

# 1440 wide sets the queue, chart, and three options side by side; 820 tall shows
# the sidebar's last group heading whole. The thread card opens over the chart's last
# hours because a full-width workspace leaves it no side column.
WINDOW = Window((1440, 820))
# The 1.91:1 social card laid out at the README still's 1440 width and scaled to
# 1200×630 natively by Chromium.
CARD_WINDOW = Window((1440, 756))
CARD_SCALE = 1200 / 1440
# What one staged scene is photographed as: the README's light and dark stills,
# and the card.
STILLS = (
    ("session-light", WINDOW, "light", 1),
    ("session-dark", WINDOW, "dark", 1),
    ("session-card", CARD_WINDOW, "light", CARD_SCALE),
)


def revised_demo_source(original: str) -> str:
    # The source may wrap its lines inside the sentence.
    sentence = r"\s+".join(map(re.escape, DEMO_ORIGINAL_SENTENCE.split()))
    revised, found = re.subn(sentence, DEMO_REVISED_SENTENCE, original, count=1)
    if not found:
        raise RuntimeError(
            f"{DEMO_SOURCE.name} no longer contains {DEMO_ORIGINAL_SENTENCE!r}"
        )
    return revised


def select_text(page: Page, selector: str, text: str) -> None:
    selected = quotes.select_words(page, selector, text)
    if selected != text:
        raise RuntimeError(f"could not select {text!r} in {selector}")
    page.dispatch_event("body", "mouseup")


class DemoWaiter:
    """One background `leaf wait`, taking each delivery the way this harness's agent
    does: it reads a complete delivery, explicitly acknowledges it, and
    rearms the wait. The demo itself stands in for the reader."""

    def __init__(self, page_dir: Path) -> None:
        self.page_dir = page_dir
        self.process = subprocess.Popen(
            [*LEAF_COMMAND, "wait", str(page_dir)],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )

    def receive(self) -> list[dict]:
        """The user events of one delivery. A wait that ends without them says why
        in its `findings`, and stderr holds anything else it printed, so the failure
        carries both."""
        stdout, stderr = self.process.communicate(timeout=10)
        harness = session_harness()
        hooked = harness is not None and harness.hooks_carry()
        if not stdout.strip():
            payload = {}
        elif hooked:
            payload = freeze_delivery(
                [plan.batch for plan in read_plans(harness.session)[0] if plan.batch]
            )
            record = session_record(harness.session)
            assert record is not None
            receive_held(payload, harness.session, record)
        else:
            payload = json.loads(stdout)
        batches = payload.get("batches", [])
        if len(batches) != 1 or not batches[0]["events"]:
            raise RuntimeError(
                f"the demo waiter exited {self.process.returncode} without one batch "
                f"of user events\n{stdout}{stderr}".rstrip()
            )
        if not hooked:
            subprocess.run(
                [*LEAF_COMMAND, "delivery", "ack", payload["id"]],
                check=True,
                capture_output=True,
            )
        return batches[0]["events"]

    def rearm(self) -> None:
        """Start the next `leaf wait` once the batch is handled, so its `open`
        declaration does not race with `cmd_status` and clear the status line."""
        harness = session_harness()
        self.process = subprocess.Popen(
            [*LEAF_COMMAND, "wait", *([] if harness else [str(self.page_dir)])],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )

    def stop(self) -> None:
        if self.process.poll() is None:
            self.process.terminate()
            self.process.wait(timeout=5)


def wait_for_listening(page: Page, client: PageClient) -> dict:
    """Wait until the server reads the demo's agent as listening and the page has
    applied that reading, and return it."""
    deadline = time.monotonic() + 30
    while (state := client.state())["activity"]["presence"] != "here":
        if time.monotonic() > deadline:
            raise click.ClickException(
                f"the page never listened; its activity is {state['activity']!r}"
            )
        page.wait_for_timeout(100)
    wait_until_ready(page, state)
    return state


# The interaction rows a page server writes as its request for a thread's title ends.
TITLE_ENDS = ("thread_title_generated", "thread_title_failed", "thread_title_skipped")
# The title the demo's thread is given. The recording's session is its own, so no
# hooks module answers its model requests; the recorder stands in for one, as it
# stands in for the agent, and gives the scene the same title every run.
DEMO_TITLE = "Canary blip duration"


def wait_for_title(page_dir: Path) -> None:
    """Wait until the page server has written the demo's one thread's title
    (`thread_titles.name_admitted_thread`), or fail with what its request recorded. A
    request ends by its last retry for rate limits plus one request's time."""
    patience = thread_titles.RETRY_FOR + inference_base.TIMEOUT
    deadline = time.monotonic() + patience
    # The reader keeps its own gap rows under any type filter.
    while not (
        ended := [
            row
            for row in read_observations(page_dir, types=TITLE_ENDS)
            if row["type"] in TITLE_ENDS
        ]
    ):
        if time.monotonic() > deadline:
            raise click.ClickException(
                f"no request for the thread's title ended in {patience} s"
            )
        time.sleep(0.2)
    # A generated title the server didn't write leaves the thread untitled.
    if ended[0]["type"] != "thread_title_generated" or not ended[0]["written"]:
        raise click.ClickException(f"the demo's thread got no title: {ended[0]}")


def write_gif(frames: list[Image.Image], durations: list[int], output: Path) -> None:
    """Encode the captured frames, each held for its duration in ms, as a looping GIF."""
    first, *rest = (
        frame.quantize(colors=192, method=Image.Quantize.MEDIANCUT) for frame in frames
    )
    first.save(
        output,
        save_all=True,
        append_images=rest,
        duration=durations,
        loop=0,
        optimize=True,
        disposal=1,
    )


def record(
    page: Page,
    client: PageClient,
    waiter: DemoWaiter,
    page_dir: Path,
    original_html: str,
) -> tuple[list[Image.Image], list[int]]:
    frames: list[Image.Image] = []
    durations: list[int] = []

    def shot(duration: int) -> None:
        # Each frame shows the page once it has applied the server's current reading.
        wait_until_ready(page, client.state())
        frames.append(Image.open(io.BytesIO(screenshot(page))).convert("RGB"))
        durations.append(duration)

    # The page's own readiness, not the document's stamp: a gesture taken before the
    # log's replay finishes reads a half-written page.
    wait_for_listening(page, client)
    shot(1600)

    select_text(page, "#ar-canary-decision p", DEMO_ANCHOR)
    page.keyboard.press("c")
    field = page.locator(".lf-response-control")
    field.wait_for(state="visible")
    page.keyboard.insert_text(DEMO_QUESTION)
    page.wait_for_function(
        """() => document.querySelector('.lf-anchored-comment-box-draft') !== null
            && (CSS.highlights.get('lf-pending')?.size ?? 0) > 0"""
    )
    shot(2200)

    field.press("ControlOrMeta+Enter")
    marker = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').first
    marker.wait_for(state="visible")
    # The agent takes the comment and says what it is doing, and Leaf titles
    # its thread, before the frame.
    comment_id = next(
        event["id"] for event in waiter.receive() if event["kind"] == "comment"
    )
    cmd_status(page_dir, comment_id, "running", DEMO_STATUS_LINE)
    wait_for_title(page_dir)
    page.locator(".lf-margin-preview").get_by_text(DEMO_STATUS_LINE).wait_for(
        state="visible"
    )
    shot(1500)

    live_url = page.url
    post_reply(
        page_dir,
        {"responds": comment_id},
        DEMO_REPLY,
        validate_source=True,
    )
    # Swap the revision in with its stamp: an index.html written in place first
    # shows as "Draft after v1" until the stamp lands.
    candidate = page_dir.parent / "v2"
    candidate.mkdir()
    (candidate / "index.html").write_text(
        revised_demo_source(original_html), encoding="utf-8"
    )
    digest = authored_digest(authored_files(*authored_roots(page_dir)))
    cmd_stamp(
        page_dir,
        "Added the longest canary blip duration (25 seconds)",
        replace=(candidate, digest),
    )
    waiter.rearm()
    page.wait_for_function(
        "() => document.querySelector('meta[name=lf-revision][data-lf-runtime]')"
        "?.content === '2'"
    )
    if page.url != live_url:
        raise RuntimeError(f"the live page navigated from {live_url} to {page.url}")
    wait_until_ready(page)
    page.locator(
        ".lf-margin-preview .lf-page-thread .lf-msg[data-lf-author=agent]"
    ).get_by_text(DEMO_REPLY, exact=True).wait_for(state="visible")
    shot(2300)

    applied_before_pick = page.locator("body").get_attribute("data-lf-applied")
    page.locator("lf-option#ar-canary-consecutive").click()
    page.wait_for_function(
        "before => document.body.getAttribute('data-lf-applied') !== before",
        arg=applied_before_pick,
    )
    pick_id = next(
        event["id"] for event in waiter.receive() if event["kind"] == "action"
    )
    cmd_status(page_dir, pick_id, "done")
    waiter.rearm()
    # Picking the option closes the thread card; reopen it so the last frame
    # matches the stills.
    marker.click()
    page.locator(
        ".lf-margin-preview .lf-page-thread .lf-msg[data-lf-author=agent]"
    ).get_by_text(DEMO_REPLY, exact=True).wait_for(state="visible")
    shot(2400)
    return frames, durations


def shoot_stills(browser, url: str, into: Path) -> None:
    """The README's session stills and the site's card, off the scene `record`
    has just left, written into `into` beside the GIF.

    Each shot is a fresh context: viewport and color scheme are context settings,
    and the chart palette is read once at load. Clicking the comment marker directly
    opens the thread card beside the passage without unfolding the workspace's panel,
    folded to the Leaf icon at the bottom right over the footer."""
    client = PageClient(url)
    for name, window, scheme, scale in STILLS:
        with tab(browser, window, scheme, scale=scale) as page:
            page.goto(url)
            # Hold the server's state and authored revision before taking the still.
            state = wait_for_listening(page, client)
            revision = rendered_revision(url, state)
            page.wait_for_function(
                "revision => document.querySelector("
                "'meta[name=\"lf-revision\"][data-lf-runtime]'"
                ")?.content === String(revision)",
                arg=revision,
            )
            page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').first.click()
            page.wait_for_selector(
                ".lf-margin-preview .lf-page-thread .lf-msg[data-lf-author=agent]"
            )
            settle(page)
            (into / f"{name}.png").write_bytes(screenshot(page))


@contextmanager
def demo_session(scratch: Path):
    """Own the recorder's state and delivery loop, independently of its invoking agent."""
    previous = os.environ.copy()
    session = f"leaf-demo-{uuid4()}"
    recording_environment = detached_environment(None) | {
        "XDG_STATE_HOME": str(scratch / "state"),
        "CLAUDE_CODE_SESSION_ID": session,
        "CLAUDE_PID": str(os.getpid()),
        "LEAF_AGENT": "Claude",
    }
    os.environ.clear()
    os.environ.update(recording_environment)
    try:
        yield
    finally:
        os.environ.clear()
        os.environ.update(previous)


def capture_demo() -> dict[str, bytes]:
    """Record the demo GIF, README stills, and site card and return their bytes."""
    original_html = DEMO_SOURCE.read_text(encoding="utf-8")
    packages = tuple(source_packages(DEMO_SOURCE))
    with (
        tempfile.TemporaryDirectory(prefix="leaf-demo-") as scratch,
        demo_session(Path(scratch)),
        claude_code_module(
            os.environ["CLAUDE_CODE_SESSION_ID"], json.dumps({"title": DEMO_TITLE})
        ),
    ):
        recording = Path(scratch) / "demo"
        recording.mkdir()
        page_dir = Path(scratch) / "page"
        cmd_init(page_dir, packages)
        (page_dir / "index.html").write_text(original_html, encoding="utf-8")
        cmd_stamp(page_dir, "Weekly payments alert review")
        with claim_and_start(page_dir) as started:
            pass
        url = started.url
        waiter = DemoWaiter(page_dir)
        try:
            with (
                headless_shell() as browser,
                tab(browser, WINDOW) as page,
            ):
                page.goto(url)
                frames, durations = record(
                    page, PageClient(url), waiter, page_dir, original_html
                )
                write_gif(frames, durations, recording / "demo.gif")
                shoot_stills(browser, url, recording)
        finally:
            waiter.stop()
            cmd_stop(page_dir)
        return {path.name: path.read_bytes() for path in recording.iterdir()}
