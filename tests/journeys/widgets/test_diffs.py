"""Tests scheduled by the measured cost of their boundary."""

import pytest
from in_page import widget_trips
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_navigation import line_key
from render_harness import leaf_page, open_page, sending, tab_onto, told, write

from leaf.records import page_data as page_data_model
from leaf.source.render_probes import wait_until_ready

pytestmark = pytest.mark.shifts_unsurveyed


def test_hidden_lines_expand_persist_and_reveal_in_a_hydrated_diff(browser, serve):
    """A manifest file carrying its preimage (`before`) expands hidden lines in chunks
    or all at once, preserves keyboard focus across chunk-to-Show-all and separator
    removal, lets expanded lines hold comments across reload and in fresh tabs, keeps
    `]`/`[` on the original hunks, auto-expands for authored notes, threads, and
    a trip to a line in it (`WidgetReveal`), and falls back to partial rendering when a preimage cannot apply."""
    before = "".join(f"line_{n} = {n}\n" for n in range(1, 66))
    patch_app = (
        "diff --git a/app.py b/app.py\n"
        "--- a/app.py\n"
        "+++ b/app.py\n"
        "@@ -6,7 +6,7 @@\n"
        " line_6 = 6\n"
        " line_7 = 7\n"
        " line_8 = 8\n"
        "-line_9 = 9\n"
        "+line_9 = 900\n"
        " line_10 = 10\n"
        " line_11 = 11\n"
        " line_12 = 12\n"
        "@@ -54,7 +54,7 @@\n"
        " line_54 = 54\n"
        " line_55 = 55\n"
        " line_56 = 56\n"
        "-line_57 = 57\n"
        "+line_57 = 5700\n"
        " line_58 = 58\n"
        " line_59 = 59\n"
        " line_60 = 60\n"
    )
    # Simulates a patch whose preimage cannot apply cleanly (e.g. `git diff -w` or
    # textconv): the valid patch must still render its hunks without refusing the file.
    patch_whitespace = (
        "diff --git a/ws.py b/ws.py\n"
        "--- a/ws.py\n"
        "+++ b/ws.py\n"
        "@@ -1,2 +1,2 @@\n"
        " keep\n"
        "-old\n"
        "+new\n"
    )
    manifest = {
        "files": [
            {"path": "app.py", "patch": patch_app, "before": before},
            {
                "path": "ws.py",
                "patch": patch_whitespace,
                "before": "keep   \nold\n",
            },
        ]
    }
    url = serve(
        leaf_page(
            "Hidden lines",
            '<h1>Review</h1><lf-diff id="patch" source="review-patch">'
            '<lf-diff-note id="tail-note" file="app.py" side="new" at="64">'
            "Explains line 64 outside the initial hunks.</lf-diff-note>"
            "</lf-diff>",
        )
    )
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", manifest)
    page = open_page(browser, url)
    diff = page.locator("#patch")
    app_file = diff.locator('.lf-diff-file[data-lf-path="app.py"]')
    ws_file = diff.locator('.lf-diff-file[data-lf-path="ws.py"]')
    expect(ws_file.locator(".lf-error")).to_have_count(0)
    expect(ws_file.locator("[data-line]")).to_have_count(3)
    expect(ws_file.locator(".lf-diff-expand")).to_have_count(0)

    # Authored note on line 64 auto-expanded the trailing gap and reads under line 64.
    line_64 = app_file.locator(
        "[data-lf-datum-label='app.py · old line 64 · new line 64']"
    )
    expect(line_64).to_be_visible()
    placed_datum = page.locator("#tail-note").evaluate(
        "note => note.parentElement?.previousElementSibling?.querySelector('[data-lf-datum]')?.dataset.lfDatumLabel"
    )
    assert placed_datum == "app.py · old line 64 · new line 64"

    # Leading 5-line gap offers Show all alone; middle 41-line gap offers chunked actions.
    seps = app_file.locator("[data-separator]")
    expect(seps).to_have_count(2)
    expect(seps.nth(0).locator(".lf-diff-separator-count")).to_have_text(
        "5 unmodified lines"
    )
    expect(seps.nth(0).locator(".lf-diff-expand")).to_have_text(["Show all"])
    expect(seps.nth(1).locator(".lf-diff-separator-count")).to_have_text(
        "41 unmodified lines"
    )
    expect(seps.nth(1).locator(".lf-diff-expand")).to_have_text(
        ["Show 20 ↓", "Show 20 ↑", "Show all"]
    )

    # Keyboard-drive expansion via Tab: "Show 20 ↓" (Pierre's `up` = grow downward from
    # the upper hunk) leaves 21 lines, Tab onto "Show 20 ↑" (Pierre's `down` = grow
    # upward from the lower hunk) drops to 1 line and switches to "Show all" alone
    # (handing focus to "Show all" rather than dropping to body), and Enter on "Show all"
    # closes the separator and focuses line 33.
    expand_down = seps.nth(1).locator('[data-lf-expand="up"]')
    tab_onto(expand_down)
    page.keyboard.press("Enter")
    expect(
        app_file.locator("[data-lf-datum-label='app.py · old line 25 · new line 25']")
    ).to_be_visible()
    expect(seps.nth(1).locator(".lf-diff-separator-count")).to_have_text(
        "21 unmodified lines"
    )
    expand_up = seps.nth(1).locator('[data-lf-expand="down"]')
    tab_onto(expand_up)
    page.keyboard.press("Enter")
    expect(seps.nth(1).locator(".lf-diff-separator-count")).to_have_text(
        "1 unmodified line"
    )
    expect(seps.nth(1).locator(".lf-diff-expand")).to_have_text(["Show all"])
    expect(seps.nth(1).locator('[data-lf-expand="both"]')).to_be_focused()
    page.keyboard.press("Enter")
    expect(seps).to_have_count(1)
    expect(
        app_file.locator("[data-lf-datum-label='app.py · old line 33 · new line 33']")
    ).to_be_visible()
    expect(
        app_file.locator("[data-lf-datum-label='app.py · old line 33 · new line 33']")
    ).to_be_focused()

    # `]` steps only across original hunk heads (6 and 54), not expanded lines.
    tab_onto(app_file.locator("summary"))
    page.keyboard.press("]")
    expect(
        app_file.locator("[data-lf-datum-label='app.py · old line 6 · new line 6']")
    ).to_be_focused()
    page.keyboard.press("]")
    expect(
        app_file.locator("[data-lf-datum-label='app.py · old line 54 · new line 54']")
    ).to_be_focused()

    # Comment on an expanded line and verify reload restores expansion + inline thread.
    line_25 = app_file.locator(
        "[data-lf-datum-label='app.py · old line 25 · new line 25']"
    )
    line_25.hover()
    app_file.locator(
        "[aria-label='Comment on app.py · old and new line 25 25']"
    ).click()
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_visible()
    write(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "Note on expanded line 25",
    )
    with sending(page, "expanded line comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect(
        app_file.locator("[aria-label='Thread on app.py · old line 25 · new line 25']")
    ).to_contain_text("Note on expanded line 25")

    page.reload()
    wait_until_ready(page)
    expect(
        page.locator(
            "#patch [data-lf-datum-label='app.py · old line 25 · new line 25']"
        )
    ).to_be_visible()
    expect(
        page.locator(
            "#patch [aria-label='Thread on app.py · old line 25 · new line 25']"
        )
    ).to_contain_text("Note on expanded line 25")

    # Fresh tab (no saved expansion): the thread on line 25 auto-expands its gap and
    # seats inline, while the unthreaded leading gap stays collapsed until a trip to it.
    fresh = open_page(browser, url)
    expect(
        fresh.locator(
            "#patch [data-lf-datum-label='app.py · old line 25 · new line 25']"
        )
    ).to_be_visible()
    seat = fresh.locator(
        "#patch [aria-label='Thread on app.py · old line 25 · new line 25']"
    )
    expect(seat).to_contain_text("Note on expanded line 25")
    expect(
        fresh.locator("#patch [data-lf-datum-label='app.py · old line 2 · new line 2']")
    ).to_have_count(0)
    # Resolving that thread remotely while the user is typing in its reply box keeps the
    # auto-expanded line, its inline seat, and the focused reply editor intact.
    reply = seat.locator("leaf-text").first
    reply.click()
    write(reply, "Still typing on line 25")
    thread_id = seat.locator(".lf-page-thread").first.get_attribute("data-lf-thread")
    assert thread_id
    append_carried_log_record(
        serve.page_dir,
        {"kind": "resolve", "author": "agent", "agent": "Codex", "thread": thread_id},
    )
    told(fresh)
    expect(
        fresh.locator(
            "#patch [data-lf-datum-label='app.py · old line 25 · new line 25']"
        )
    ).to_be_visible()
    expect(seat).to_be_visible()
    expect(reply).to_be_focused()
    expect(reply).to_have_js_property("value", "Still typing on line 25")
    line = line_key("app.py", "new", "line_2 = 2")
    assert widget_trips.ask_drawing(fresh, "patch", line, [line])["drawn"] == [line]
    expect(
        fresh.locator("#patch [data-lf-datum-label='app.py · old line 2 · new line 2']")
    ).to_be_visible()
