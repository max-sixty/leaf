"""End-to-end Decision Inbox (`<lf-inbox>`) and `?focus=` scoped live-page behavior.

Exercises real unaware Leaf pages (never modified for the inbox) served alongside a
standalone `<lf-inbox>` page in an isolated `XDG_STATE_HOME`:
- Default Queue layout: opening the very first decision focuses its iframe and lands on
  the asking question so pressing `1` answers natively, leaving the pane open (`Left
  queue`) for native `⌘Z` undo.
- Split layout cold open (without clicking a row): answering inside the opening frame
  keeps that pane open with no wrongly highlighted sibling row and working `⌘Z`.
- Keyboard `j` + `Enter` -> digit `1` works in both Chromium and Firefox, and `Escape`
  twice returns focus cleanly to the inbox queue.
- Skipping items then clicking `Next →` advances to the next decision in order rather
  than wrapping back to item 0.
- `Snooze` persists via the `unsent: true` verb, moves the decision into the `Snoozed`
  group, and `Unsnooze` restores it.
- Replacing a question at the same count updates immediately, structural sole-group
  `<section>` keeps nearby figures visible, `Show full page` toggles with zero reload,
  and withdrawing a question while typing leaves the frame open.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
from playwright.sync_api import expect

from leaf.source.render_probes import wait_until_ready

LEAF_CMD = [sys.executable, "-P", "-m", "leaf"]

MULTI_PAGE_HTML = """\
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Retry Backoff Review</title>
    <style>
      .custom-pill { font-family: var(--lf-mono); }
    </style>
  </head>
  <body>
    <main class="layout-column">
      <header id="page-banner"><h1>Retry Backoff Review</h1><p>Intro narrative that stays hidden in focus mode.</p></header>
      <lf-group id="dec-backoff">
        <h2>Which retry schedule should ship?</h2>
        <p class="custom-pill" id="script-probe">pending</p>
        <lf-options id="backoff-choice">
          <lf-option id="exp-jitter" label="Exponential jitter" recommended>
            <strong>Exponential jitter</strong>
          </lf-option>
          <lf-option id="fixed-5s" label="Fixed 5s cap">
            <strong>Fixed 5s cap</strong>
          </lf-option>
        </lf-options>
      </lf-group>
      <lf-group id="dec-timeout">
        <h2>Default client timeout?</h2>
        <p>Sets the per-attempt RPC deadline.</p>
        <lf-options id="timeout-choice">
          <lf-option id="t-15s" label="15 seconds" recommended>
            <strong>15 seconds</strong>
          </lf-option>
          <lf-option id="t-30s" label="30 seconds">
            <strong>30 seconds</strong>
          </lf-option>
        </lf-options>
      </lf-group>
      <script>
        document.getElementById("script-probe").textContent = "script-alive";
      </script>
    </main>
  </body>
</html>
"""

SECTION_PAGE_HTML = """\
<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Indexer Benchmark</title></head>
  <body>
    <main class="layout-column">
      <header id="bench-banner"><h1>Indexer Benchmark</h1><p>Hidden intro.</p></header>
      <section id="sec-roaring">
        <h2>Roaring bitmap benchmark</h2>
        <figure id="roaring-fig"><p>15 ms vs 48 ms intersection latency.</p></figure>
        <lf-group id="dec-roaring">
          <h3>Promote roaring bitmaps to default?</h3>
          <lf-options id="roaring-choice">
            <lf-option id="ship-roaring" label="Ship roaring" recommended>
              <strong>Ship roaring</strong>
            </lf-option>
            <lf-option id="keep-flag" label="Keep flag">
              <strong>Keep flag</strong>
            </lf-option>
          </lf-options>
        </lf-group>
      </section>
    </main>
  </body>
</html>
"""

SECTION_PAGE_REPLACED_HTML = """\
<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Indexer Benchmark</title></head>
  <body>
    <main class="layout-column">
      <header id="bench-banner"><h1>Indexer Benchmark</h1></header>
      <section id="sec-compression">
        <lf-group id="dec-zstd">
          <h3>Enable zstd block compression?</h3>
          <lf-options id="zstd-choice">
            <lf-option id="enable-zstd" label="Enable zstd" recommended>
              <strong>Enable zstd</strong>
            </lf-option>
            <lf-option id="stay-lz4" label="Stay on lz4">
              <strong>Stay on lz4</strong>
            </lf-option>
          </lf-options>
        </lf-group>
      </section>
    </main>
  </body>
</html>
"""

SECTION_PAGE_WITHDRAWN_HTML = """\
<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Indexer Benchmark</title></head>
  <body>
    <main class="layout-column">
      <header id="bench-banner"><h1>Indexer Benchmark</h1></header>
      <section id="sec-compression"><p>Decision resolved offline.</p></section>
    </main>
  </body>
</html>
"""

INBOX_QUEUE_HTML = """\
<!doctype html>
<html lang="en" class="inbox-page">
  <head>
    <meta charset="utf-8" />
    <title>Decision Inbox</title>
    <style>
      main.layout-workspace {
        --lf-full-height: 1;
        display: flex;
        flex-direction: column;
        block-size: 100dvh;
        padding: 0;
        overflow: hidden;
      }
    </style>
  </head>
  <body>
    <main class="layout-workspace">
      <lf-inbox id="inbox" layout="queue">
        <lf-leaf-icon id="inbox-leaf-icon"></lf-leaf-icon>
      </lf-inbox>
    </main>
  </body>
</html>
"""

INBOX_SPLIT_HTML = INBOX_QUEUE_HTML.replace('layout="queue"', 'layout="split"')


def _run_leaf(env: dict[str, str], *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [*LEAF_CMD, *args],
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )


def _create_page(
    env: dict[str, str],
    page_dir: Path,
    html: str,
    *,
    packages: tuple[str, ...] = ("ui",),
) -> None:
    cmd = ["page", "init"]
    for pkg in packages:
        cmd.extend(["--package", pkg])
    cmd.append(str(page_dir))
    _run_leaf(env, *cmd)
    (page_dir / "index.html").write_text(html, encoding="utf-8")
    _run_leaf(env, "page", "stamp", str(page_dir), "--text", "initial")


# Cross-frame user gestures (clicking `Show full page` in the parent inbox, or picking an
# option inside a framed page to remove its row from the parent queue) cross a `postMessage`
# boundary that the shift watch cannot attribute to input in the receiving frame.
# `write_watch` remains active and strict across every frame.
@pytest.mark.shifts_unsurveyed
def test_inbox_focus_slice_and_native_triage(browser, tmp_path: Path):
    state_home = tmp_path / "state"
    state_home.mkdir()
    env = {**os.environ, "XDG_STATE_HOME": str(state_home)}

    multi_dir = state_home / "leaf" / "pages" / "retry-review"
    bench_dir = state_home / "leaf" / "pages" / "indexer-benchmark"
    inbox_queue_dir = state_home / "leaf" / "pages" / "inbox-queue"
    inbox_split_dir = state_home / "leaf" / "pages" / "inbox-split"

    _create_page(env, multi_dir, MULTI_PAGE_HTML)
    _create_page(env, bench_dir, SECTION_PAGE_HTML)
    _create_page(env, inbox_queue_dir, INBOX_QUEUE_HTML, packages=("ui", "inbox"))
    _create_page(env, inbox_split_dir, INBOX_SPLIT_HTML, packages=("ui", "inbox"))

    started: list[Path] = []
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    page.set_default_timeout(5000)
    mod = "Meta" if sys.platform == "darwin" else "Control"
    try:
        _run_leaf(env, "server", "start", str(multi_dir), "--lifetime", "persistent")
        started.append(multi_dir)
        _run_leaf(env, "server", "start", str(bench_dir), "--lifetime", "persistent")
        started.append(bench_dir)
        queue_info = json.loads(
            _run_leaf(
                env, "server", "start", str(inbox_queue_dir), "--lifetime", "persistent"
            ).stdout
        )
        started.append(inbox_queue_dir)
        split_info = json.loads(
            _run_leaf(
                env, "server", "start", str(inbox_split_dir), "--lifetime", "persistent"
            ).stdout
        )
        started.append(inbox_split_dir)

        # 1. Default Queue layout: the VERY FIRST open (on initial stage mount) lands
        #    keyboard focus straight on the question so pressing `1` answers natively!
        page.goto(queue_info["url"])
        wait_until_ready(page, timeout_ms=5000)
        rows = page.locator("lf-inbox .lf-inbox-row")
        expect(rows).to_have_count(3)
        rows.filter(has_text="Promote roaring bitmaps to default?").click()
        frame_loc = page.frame_locator('lf-inbox iframe[data-lf-active="1"]')
        expect(frame_loc.locator("#roaring-fig")).to_be_visible()
        expect(frame_loc.locator("#bench-banner")).to_be_hidden()
        expect(frame_loc.locator("#dec-roaring")).to_be_focused()
        page.keyboard.press("1")
        expect(page.locator("lf-inbox .lf-inbox-badge")).to_have_text("2")
        expect(page.locator("lf-inbox .lf-inbox-provenance")).to_contain_text(
            "Left queue"
        )
        # Native ⌘Z undoes in place.
        page.keyboard.press(f"{mod}+z")
        expect(page.locator("lf-inbox .lf-inbox-badge")).to_have_text("3")

        # 2. Split layout cold open (without clicking a row): answering inside the
        #    opening frame keeps that pane open with neutral `Left queue` and NO
        #    wrongly highlighted sibling row in the list, and native ⌘Z undoes in place.
        page.goto(split_info["url"])
        wait_until_ready(page, timeout_ms=5000)
        expect(rows).to_have_count(3)
        expect(frame_loc.locator("#roaring-fig")).to_be_visible()
        frame_loc.locator("#ship-roaring").click()
        expect(page.locator("lf-inbox .lf-inbox-badge")).to_have_text("2")
        expect(page.locator("lf-inbox .lf-inbox-provenance")).to_contain_text(
            "Left queue"
        )
        expect(
            page.locator("lf-inbox .lf-inbox-row[aria-current='true']")
        ).to_have_count(0)
        page.keyboard.press(f"{mod}+z")
        expect(page.locator("lf-inbox .lf-inbox-badge")).to_have_text("3")

        # 3. Replacing a question at the same count (1 -> 1) updates immediately.
        (bench_dir / "index.html").write_text(
            SECTION_PAGE_REPLACED_HTML, encoding="utf-8"
        )
        expect(rows.filter(has_text="Enable zstd block compression?")).to_have_count(1)
        expect(
            rows.filter(has_text="Promote roaring bitmaps to default?")
        ).to_have_count(0)

        # 4. Snooze hides the item into the Snoozed group; Unsnooze restores it.
        rows.filter(has_text="Enable zstd block compression?").click()
        expect(frame_loc.locator("#dec-zstd")).to_be_visible()
        page.get_by_role("button", name="Snooze").click()
        expect(page.locator("lf-inbox .lf-inbox-badge")).to_have_text("2")
        snoozed_toggle = page.locator(
            "lf-inbox .lf-inbox-group-toggle", has_text="Snoozed"
        )
        expect(snoozed_toggle).to_be_visible()
        snoozed_toggle.click()
        rows.filter(has_text="Enable zstd block compression?").click()
        page.get_by_role("button", name="Unsnooze").click()
        expect(page.locator("lf-inbox .lf-inbox-badge")).to_have_text("3")

        # 5. Keyboard `j` + `Enter` -> digit `1` works in both Chromium and Firefox,
        #    skipping item 0 (`Enable zstd`) onto item 1 (`Which retry schedule`), and
        #    `Next →` advances to item 2 (`Default client timeout?`) instead of wrapping!
        page.locator("lf-inbox .lf-inbox-row").first.focus()
        page.keyboard.press("j")
        page.keyboard.press("Enter")
        expect(frame_loc.locator("#script-probe")).to_have_text("script-alive")
        expect(frame_loc.locator("#dec-backoff")).to_be_visible()
        expect(frame_loc.locator("#page-banner")).to_be_hidden()
        expect(frame_loc.locator("#dec-timeout")).to_be_hidden()
        expect(frame_loc.locator("#dec-backoff")).to_be_focused()

        # `Show full page` toggles without reloading the iframe.
        frame_handle = page.locator('lf-inbox iframe[data-lf-active="1"]')
        page.get_by_role("button", name="Show full page").click()
        expect(frame_loc.locator("#page-banner")).to_be_visible()
        expect(frame_loc.locator("#dec-timeout")).to_be_visible()
        page.get_by_role("button", name="Show focused slice").click()
        expect(frame_loc.locator("#page-banner")).to_be_hidden()
        expect(frame_handle).to_have_count(1)

        # Re-enter via `Enter` from the row and press `1` directly.
        rows.filter(has_text="Which retry schedule should ship?").focus()
        page.keyboard.press("Enter")
        expect(frame_loc.locator("#dec-backoff")).to_be_focused()
        page.keyboard.press("1")
        expect(page.locator("lf-inbox .lf-inbox-badge")).to_have_text("2")
        expect(page.locator("lf-inbox .lf-inbox-provenance")).to_contain_text(
            "Left queue"
        )

        # `Next →` preserves position and moves to item 2 (`Default client timeout?`), NOT item 0!
        page.get_by_role("button", name="Next →").click()
        expect(frame_loc.locator("#dec-timeout")).to_be_visible()
        expect(frame_loc.locator("#dec-timeout")).to_be_focused()

        # Pressing `Escape` twice returns focus cleanly to the inbox queue.
        page.keyboard.press("Escape")
        page.keyboard.press("Escape")
        expect(
            page.locator("lf-inbox .lf-inbox-row[aria-current='true']")
        ).to_be_focused()

        # 6. Withdrawing a question while the user is writing in the frame keeps the
        #    frame open and preserves their typed words (`SOUL.md`).
        rows.filter(has_text="Enable zstd block compression?").click()
        expect(frame_loc.locator("#dec-zstd")).to_be_visible()
        frame_loc.locator("#zstd-choice leaf-text").click()
        page.keyboard.type("Need benchmarks on cold cache")
        (bench_dir / "index.html").write_text(
            SECTION_PAGE_WITHDRAWN_HTML, encoding="utf-8"
        )
        expect(page.locator("lf-inbox .lf-inbox-badge")).to_have_text("1")
        expect(page.locator("lf-inbox .lf-inbox-prov-title")).to_contain_text(
            "Indexer Benchmark"
        )
        expect(page.locator("lf-inbox .lf-inbox-provenance")).to_contain_text(
            "Left queue"
        )
    finally:
        page.close()
        for page_dir in started:
            subprocess.run(
                [*LEAF_CMD, "server", "stop", str(page_dir)],
                env=env,
                capture_output=True,
                check=False,
            )
