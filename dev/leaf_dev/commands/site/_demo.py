"""Record the README's demo GIF and the site's card, by driving the shipped runtime
through one comment on the plan example and the agent's answer to it."""

from __future__ import annotations

import io
import json
import os
import re
import subprocess
import tempfile
import time
from base64 import b64encode
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

import click
from PIL import Image
from playwright.sync_api import Browser, Page

from leaf.agents import thread_titles
from leaf.agents.delivery import receive_held, record_delivery
from leaf.agents.inference import base as inference_base
from leaf.agents.thread import post_reply
from leaf.base.harness import detached_environment, session_harness
from leaf.base.service import prepare_claim
from leaf.base.sessions import session_record
from leaf.commands.hook_transport import read_plans
from leaf.pages.hosting import start_page
from leaf.pages.render_check.scheme import rendered_revision
from leaf.records.stamping import (
    authored_digest,
    authored_files,
    authored_roots,
    cmd_stamp,
)
from leaf.source.render_probes import wait_until_ready
from leaf_dev import LEAF_COMMAND, ROOT
from leaf_dev.arms import run_leaf
from leaf_dev.browser import (
    Window,
    headless_shell,
    screenshot,
    settle,
    tab,
)
from leaf_dev.claude_code_module import claude_code_module
from leaf_dev.in_page import quotes
from leaf_dev.page_fixtures import package_selection_args, source_packages
from leaf_dev.page_io import read_observations
from leaf_dev.serving import PageClient

DEMO_SOURCE = ROOT / "examples" / "review-a-plan.html"
DEMO_STEP = "#plan-billing"
DEMO_SENTENCE = "This happens in the same request as the button."
DEMO_REPLACED = (
    f"{DEMO_SENTENCE} If they come back, they choose whether to subscribe again."
)
DEMO_REVISED = (
    "This happens when the 14 days are over. Anyone who comes back before then still "
    "has it."
)
DEMO_COMMENT = (
    "Cancel it when the 14 days are over instead, so coming back costs them nothing."
)
DEMO_REPLY = (
    "The plan now keeps the subscription active during the 14 days, so coming back "
    "costs nothing."
)
DEMO_WAIT = "20 seconds later"

# A phone draws GitHub's README 358 px wide, so the GIF's window is narrow enough that
# its words stay readable there, and just tall enough to hold the plan's first step, from
# its heading down, with the whole thread under it.
WINDOW = Window((456, 768))
CARD_WINDOW = Window((1200, 630))


def revised_demo_source(original: str) -> str:
    # The source may wrap its lines inside the passage.
    passage = r"\s+".join(map(re.escape, DEMO_REPLACED.split()))
    revised, found = re.subn(passage, DEMO_REVISED, original, count=1)
    if not found:
        raise RuntimeError(f"{DEMO_SOURCE.name} no longer contains {DEMO_REPLACED!r}")
    return revised


def select_text(page: Page, selector: str, text: str) -> None:
    selected = quotes.select_words(page, selector, text)
    if selected != text:
        raise RuntimeError(f"could not select {text!r} in {selector}")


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
            payload = record_delivery(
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
        """Start the next `leaf wait` once the batch is handled, so the page reads its
        agent as listening again."""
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
DEMO_TITLE = "When the subscription ends"


def wait_for_title(page_dir: Path) -> None:
    """Wait until the page server has written the demo's one thread's title
    (`thread_titles.name_admitted_thread`), or fail with what its request recorded. A
    request ends by its last retry for rate limits plus one request's time."""
    patience = thread_titles.RETRY_FOR + inference_base.TIMEOUT
    deadline = time.monotonic() + patience
    while not (ended := read_observations(page_dir, types=TITLE_ENDS)):
        if time.monotonic() > deadline:
            raise click.ClickException(
                f"no request for the thread's title ended in {patience} s"
            )
        time.sleep(0.2)
    # A generated title the server didn't write leaves the thread untitled.
    if ended[0]["type"] != "thread_title_generated" or not ended[0]["written"]:
        raise click.ClickException(f"the demo's thread got no title: {ended[0]}")


def gif(frames: list[tuple[bytes, int]]) -> bytes:
    """The stills, each held for its time, as a looping GIF. They share one palette, so
    what two of them draw alike is stored once."""
    stills = [Image.open(io.BytesIO(still)) for still, _ in frames]
    width, height = stills[0].size
    reel = Image.new("RGB", (width, height * len(stills)))
    for index, still in enumerate(stills):
        reel.paste(still, (0, height * index))
    reel = reel.quantize(colors=96, method=Image.Quantize.MAXCOVERAGE, kmeans=1)
    first, *rest = (
        reel.crop((0, top, width, top + height))
        for top in range(0, reel.height, height)
    )
    output = io.BytesIO()
    first.save(
        output,
        "GIF",
        save_all=True,
        append_images=rest,
        duration=[duration for _, duration in frames],
        loop=0,
        optimize=True,
        disposal=1,
    )
    return output.getvalue()


def time_card(browser: Browser, still: bytes, words: str) -> bytes:
    """`still` faded behind `words`, which say how long a wait the recording cuts."""
    with tab(browser, WINDOW, scale=2) as page:
        page.set_content(
            f"""<style>
              body {{ margin: 0; }}
              img {{ display: block; width: 100vw; opacity: 0.2; }}
              p {{ position: fixed; inset: 0; margin: auto; height: fit-content;
                   padding: 28px; background: white; text-align: center;
                   font: 600 28px system-ui; }}
            </style>
            <img src="data:image/png;base64,{b64encode(still).decode()}">
            <p>{words}</p>"""
        )
        return screenshot(page)


def record(
    browser: Browser,
    page: Page,
    client: PageClient,
    waiter: DemoWaiter,
    page_dir: Path,
) -> list[tuple[bytes, int]]:
    """Each still of the recording, with the milliseconds it is held."""
    frames: list[tuple[bytes, int]] = []

    def shot(duration: int) -> None:
        # Each frame shows the page once it has applied the server's current reading.
        wait_until_ready(page, client.state())
        frames.append((screenshot(page), duration))

    # The page's own readiness, not the document's stamp: a gesture taken before the
    # log's replay finishes reads a half-written page.
    wait_for_listening(page, client)
    page.locator("#plan-request").evaluate(
        "step => scrollBy(0, step.getBoundingClientRect().top - 8)"
    )
    select_text(page, DEMO_STEP, "This happens in the")
    shot(250)
    select_text(page, DEMO_STEP, "This happens in the same request")
    shot(200)
    select_text(page, DEMO_STEP, DEMO_SENTENCE)
    page.dispatch_event("body", "mouseup")
    shot(800)

    page.keyboard.press("c")
    field = page.locator(".lf-response-control")
    field.wait_for(state="visible")
    shot(400)
    page.keyboard.insert_text(DEMO_COMMENT)
    page.wait_for_function(
        """() => document.querySelector('.lf-anchored-comment-box-draft') !== null
            && (CSS.highlights.get('lf-pending')?.size ?? 0) > 0"""
    )
    shot(2900)

    field.press("ControlOrMeta+Enter")
    # The agent takes the comment and Leaf titles its thread before the frame.
    comment_id = next(
        event["id"] for event in waiter.receive() if event["kind"] == "comment"
    )
    wait_for_title(page_dir)
    page.get_by_text(DEMO_TITLE).first.wait_for(state="visible")
    shot(1000)
    frames.append((time_card(browser, frames[-1][0], DEMO_WAIT), 1100))

    live_url = page.url
    # Swap the revision in with its stamp: an index.html written in place first
    # shows as "Draft after v1" until the stamp lands.
    candidate = page_dir.parent / "v2"
    candidate.mkdir()
    (candidate / "index.html").write_text(
        revised_demo_source((page_dir / "index.html").read_text(encoding="utf-8")),
        encoding="utf-8",
    )
    digest = authored_digest(authored_files(*authored_roots(page_dir)))
    cmd_stamp(
        page_dir,
        "Keep the subscription until the 14 days are over",
        replace=(candidate, digest),
    )
    page.wait_for_function(
        "() => document.querySelector('meta[name=lf-revision][data-lf-runtime]')"
        "?.content === '2'"
    )
    if page.url != live_url:
        raise RuntimeError(f"the live page navigated from {live_url} to {page.url}")
    shot(1800)

    post_reply(
        page_dir,
        {"responds": comment_id},
        DEMO_REPLY,
        quote=DEMO_REVISED,
    )
    waiter.rearm()
    page.get_by_text(DEMO_REPLY, exact=True).first.wait_for(state="visible")
    shot(6300)
    return frames


def shoot_card(browser: Browser, url: str) -> bytes:
    """The site's card, off the scene `record` has just left, in a fresh tab at the
    card's own shape."""
    client = PageClient(url)
    with tab(browser, CARD_WINDOW) as page:
        page.goto(url)
        # Hold the server's state and authored revision before taking the still.
        state = wait_for_listening(page, client)
        page.wait_for_function(
            "revision => document.querySelector("
            "'meta[name=\"lf-revision\"][data-lf-runtime]'"
            ")?.content === String(revision)",
            arg=rendered_revision(url, state),
        )
        page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').first.click()
        page.wait_for_selector(
            ".lf-margin-preview .lf-page-thread .lf-msg[data-lf-author=agent]"
        )
        settle(page)
        return screenshot(page)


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
    """Record the demo GIF and the site's card and return their bytes."""
    packages = tuple(source_packages(DEMO_SOURCE))
    with (
        tempfile.TemporaryDirectory(prefix="leaf-demo-") as scratch,
        demo_session(Path(scratch)),
        claude_code_module(
            os.environ["CLAUDE_CODE_SESSION_ID"], json.dumps({"title": DEMO_TITLE})
        ),
    ):
        page_dir = Path(scratch) / "page"
        run_leaf(
            ROOT,
            None,
            "page",
            "init",
            *package_selection_args(packages),
            str(page_dir),
            env=dict(os.environ),
            check=True,
        )
        (page_dir / "index.html").write_text(
            DEMO_SOURCE.read_text(encoding="utf-8"), encoding="utf-8"
        )
        run_leaf(
            ROOT,
            None,
            "page",
            "stamp",
            str(page_dir),
            "--text",
            "Plan for account deletion",
            env=dict(os.environ),
            check=True,
        )
        harness = session_harness()
        assert harness is not None  # `demo_session` names one
        url = start_page(page_dir, claim=prepare_claim(harness, page_dir))
        waiter = DemoWaiter(page_dir)
        try:
            with (
                headless_shell() as browser,
                tab(browser, WINDOW, scale=2) as page,
            ):
                page.goto(url)
                frames = record(browser, page, PageClient(url), waiter, page_dir)
                return {
                    "demo.gif": gif(frames),
                    "session-card.png": shoot_card(browser, url),
                }
        finally:
            waiter.stop()
            run_leaf(
                ROOT,
                None,
                "server",
                "stop",
                str(page_dir),
                env=dict(os.environ),
                check=True,
            )
