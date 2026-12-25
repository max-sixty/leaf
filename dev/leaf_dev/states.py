"""The UI states `leaf-dev stills` compares and `leaf-dev probe --state` opens.

A state is one surface: a page, by the name `leaf-dev probe` also takes
(`named_source`), and the input that brings a fresh tab there (`State.drive`, none for
the page as it loads). `STATES` holds a state at rest for each page the corpus
composes, named after its file (`corpus.sources`), and the surfaces a user reaches by
acting. Where a change touches a surface no state reaches, add one state for it, never
one per size, scheme or pointer: `--viewport`, `--scheme` and `--touch` choose those
for every state a run opens, in stills and probe alike, and a surface laid out
differently on a phone is still one state. A state names its own window only where
its surface appears in no other, such as a card in a short window or the floating
panel's view of a thread on a phone; `--viewport` replaces it, and `--touch` or
`--no-touch` sets its pointer (`browser.chosen_window`).
A state may name a region whose before/after bounds frame stills' comparison,
retaining related controls without shrinking their details behind unrelated viewport
changes.

`leaf_dev.visits` brings each arm's tab to a state, in the engine the run chose. A
state that engine or window can't reach fails with the reason, as one with an input
does on the iOS simulator, whose Safari takes none, and one ending on a hover does
under a finger (`rest_past_dwell`).
"""

import json
import os
import re
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta

from playwright.sync_api import Locator, Page, expect

from leaf.source.render_probes import SERVED_TIMEOUT_MS, rendered, wait_until_ready
from leaf_dev.arms import environment, run_leaf
from leaf_dev.browser import (
    PANEL,
    WINDOWS,
    Window,
    go_to_threads,
    load,
    open_menu,
    panel_tab,
    panel_view,
    scroll_settled,
    settle,
    text_field,
    ticked,
    unfold_row,
)
from leaf_dev.corpus import sources as corpus_sources
from leaf_dev.in_page import raised_errors, state_drives, threads_in_panel
from leaf_dev.serving import PageClient, served_page

# A thread the user opens stands where the window has room for it: a margin card beside
# the column, or the floating panel's view of it on a phone or for a user who chose the
# panel for threads (`threads_in_panel.choose`), which focus enters as it opens. One
# surface laid out for its window (see the header), so a state that opens a thread
# waits for it in either, reads it inside either (`THREAD`) and frames either
# (`THREAD_REGION`).
OPEN_THREAD = (
    "() => document.querySelector('.lf-margin-preview:not([hidden])')"
    " || document.activeElement?.closest('.lf-fp-opened')"
)
THREAD = ":is(.lf-margin-preview, .lf-fp-opened)"
THREAD_REGION = ".lf-margin-preview:visible, .lf-fp-opened:visible"


def keyboard_modality(page: Page) -> None:
    """Press Tab, so focus placed next draws as the keyboard's, and wait until the Tab's
    step has ended. Focus arriving before then is the step's own, which opens the
    focused control's preview (dom/focus.js, `stepping`). The step ends in a timer the
    Tab's keydown queued, and a timer queued now runs after it."""
    page.keyboard.press("Tab")
    page.evaluate("() => new Promise((done) => setTimeout(done))")


def printed_exhibit(page: Page) -> None:
    """A breakout exhibit within the paper's prose track."""
    page.emulate_media(media="print")


def failed_widget(page: Page) -> None:
    """A failed full-width exhibit beside the document's prose."""
    state_drives.fail_exhibit(page)
    expect(page.locator("#failed-exhibit > .lf-error")).to_be_visible()


def failed_widget_draft(page: Page) -> None:
    """A widget whose module fails to load while it holds the user's unsent edit: a
    long paragraph and a short line, which its failure view shows beneath the failure."""
    state_drives.save_opening_edit(page)
    page.route("**/widgets/lf-draft.js*", lambda route: route.abort())
    page.reload()
    wait_until_ready(page, PageClient(served_page.get().address).state())
    failure = page.locator("#ed-opening .lf-error")
    expect(failure).to_be_visible()
    failure.evaluate(
        "box => box.scrollIntoView({block: 'center', behavior: 'instant'})"
    )
    scroll_settled(page)


def worktree_cases_open(page: Page) -> None:
    """The larger set of examples opened, its first workbench in view: a wide list of
    worktrees in a section inside a disclosure."""
    page.locator("#worktree-example-cases > summary").click()
    page.locator("#worktree-example-single-case").scroll_into_view_if_needed()


def worktree_summaries(page: Page) -> None:
    """Close the initially open worktree so the list's summary columns stand together.
    Press the widget's summary by its class, since the authored evidence in the row
    holds a summary of its own."""
    worktree = page.locator("#worktree-example-worktree-0")
    worktree.locator(".lf-worktree-summary").click()
    expect(worktree.locator(".lf-worktree-disclosure")).not_to_have_attribute("open")


def plan_erase(page: Page) -> None:
    """The erase step with the invoices it leaves out in view."""
    page.locator("#plan-erase > h3").evaluate(
        "element => element.scrollIntoView({block: 'start', behavior: 'instant'})"
    )
    scroll_settled(page)


def captured_source(page: Page) -> None:
    """The gallery's captured source file, with its numbered syntax presentation."""
    page.locator("#bg-gallery-tabs").get_by_role(
        "tab", name="Data & work", exact=True
    ).click()
    page.locator("#bg-source-captures").scroll_into_view_if_needed()


def long_source_selected(page: Page) -> None:
    """A long captured source scrolled to where its 128th line, which ends the first
    run of lines the listing draws, meets the next, each coloured as it shows, with a
    selection from the middle of one into the other."""
    page.locator("#pr-prepared-diff-evidence > summary").click()
    pre = page.locator("#pr-prepared-diff-source pre")
    pre.scroll_into_view_if_needed()
    pre.evaluate("pre => { pre.scrollTop = 2400; }")
    scroll_settled(page, "#pr-prepared-diff-source pre")
    start, end = pre.evaluate("""pre => {
      const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
      const at = (words) => {
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const index = node.data.indexOf(words);
          if (index < 0) continue;
          const range = document.createRange();
          range.setStart(node, index);
          range.setEnd(node, index + words.length);
          return range.getBoundingClientRect().toJSON();
        }
      };
      return [at('from_slice'), at('stream')];
    }""")
    page.mouse.move(start["left"] + 1, start["top"] + start["height"] / 2)
    page.mouse.down()
    page.mouse.move(end["left"] + 1, end["top"] + end["height"] / 2, steps=6)
    page.mouse.up()


def captured_source_by_keyboard(page: Page) -> None:
    """The captured source's scroller focused by keyboard, its ring over the lines."""
    captured_source(page)
    keyboard_modality(page)
    page.locator("#bg-source-live .lf-text-document-listing > pre").focus()


def captured_source_copy_by_keyboard(page: Page) -> None:
    """The captured source's Copy, one Tab past its scroller, wearing its own ring."""
    captured_source_by_keyboard(page)
    page.keyboard.press("Tab")


def native_code(page: Page) -> None:
    """Native fenced code using short language labels."""
    page.locator("#bg-gallery-tabs").get_by_role(
        "tab", name="Page & layout", exact=True
    ).click()
    page.locator("#bg-javascript-code").scroll_into_view_if_needed()


def annotated_code(page: Page) -> None:
    """Syntax colours inside authored marks, line wrappers and link targets."""
    native_code(page)
    page.locator("#bg-annotated-code").scroll_into_view_if_needed()


def native_code_copy_hover(page: Page) -> None:
    """A document code block under the pointer, which shows its Copy on its border."""
    native_code(page)
    page.locator("#bg-javascript-code").hover()


def recorded_video(page: Page) -> None:
    """The gallery's recording at rest under the browser's controls, beside the audio
    player."""
    page.locator("#bg-gallery-tabs").get_by_role(
        "tab", name="Page & layout", exact=True
    ).click()
    page.locator("#bg-recorded-media").scroll_into_view_if_needed()


def recorded_video_by_keyboard(page: Page) -> None:
    """The recording the keyboard stands on, where the browser's controls take its
    keys."""
    recorded_video(page)
    keyboard_modality(page)
    page.locator("#bg-recording").focus()


def markdown_preview_scrolled(page: Page) -> None:
    """A Markdown code example scrolled under the preview's focused viewport edge."""
    page.locator("#bg-gallery-tabs").get_by_role(
        "tab", name="Data & work", exact=True
    ).click()
    page.locator("#bg-document-previews").scroll_into_view_if_needed()
    viewer = page.locator("#bg-markdown-preview")
    viewer.scroll_into_view_if_needed()
    viewer.get_by_role("tab", name="Preview", exact=True).click()
    page.keyboard.press("Tab")
    panel = "#bg-markdown-preview--preview"
    expect(page.locator(panel)).to_be_focused()
    page.keyboard.press("PageDown")
    page.wait_for_function(
        "selector => document.querySelector(selector).scrollTop > 0", arg=panel
    )
    scroll_settled(page, panel)


def dynamic_request_preview(page: Page) -> None:
    """The generated request as rendered Markdown inside its padded preview."""
    page.locator(".source-details").first.locator("summary").click()
    page.locator("#leaf-request-document").scroll_into_view_if_needed()


def tab_by_keyboard(page: Page) -> None:
    """The selected tab's focus beside its persistent selection mark."""
    keyboard_modality(page)
    page.get_by_role("tab").first.focus()


def tab_by_pointer(page: Page) -> None:
    """The pointer's preview of an unselected tab beside the selected one."""
    page.get_by_role("tab").nth(1).hover()


def boxed_tab_by_keyboard(page: Page) -> None:
    """A boxed tab's compact focus and persistent selection fill."""
    page.locator('#bg-gallery-tabs [role="tab"]').get_by_text(
        "Page & layout", exact=True
    ).click()
    page.locator("#bg-tabs").scroll_into_view_if_needed()
    keyboard_modality(page)
    page.locator("#bg-tabs .lf-tab-btn").first.focus()


def queue_step_by_keyboard(page: Page) -> None:
    """A queue walked one step down by key: the next item open, its tab focused and in
    view, and the panel saying the step's place."""
    keyboard_modality(page)
    page.locator('#ar-queue [role="tab"][aria-selected="true"]').focus()
    page.keyboard.press("ArrowDown")
    expect(page.locator('#ar-queue [role="tab"]:focus')).to_have_attribute(
        "aria-selected", "true"
    )
    scroll_settled(page)


def side_tab_drawer(page: Page) -> None:
    """A thin-width side list's queue bar with its vertical grouped overlay drawer open."""
    toggle = page.locator("#ar-queue > .lf-tabbar .lf-tabbar-toggle")
    expect(toggle).to_be_visible()
    toggle.click()
    expect(page.locator("#ar-queue > .lf-tabstrip")).to_be_visible()
    scroll_settled(page)


def parts_thin_drawer(page: Page) -> None:
    """A thin-width side-views page's sticky bar with its vertical overlay drawer open."""
    toggle = page.locator("#parts-cases > .lf-tabbar .lf-tabbar-toggle")
    expect(toggle).to_be_visible()
    toggle.click()
    expect(page.locator("#parts-cases > .lf-tabstrip")).to_be_visible()
    scroll_settled(page)


def boxed_tab_pressed_while_pinned(page: Page) -> None:
    """A boxed set's tab pressed while its strip is pinned over a tall panel, which
    opens the new panel at its start."""
    page.evaluate(
        """() => scrollBy(0,
          document.getElementById('pr-impact-views').getBoundingClientRect().top + 240)"""
    )
    scroll_settled(page)
    page.locator("#pr-impact-views").get_by_role("tab", name="CallDiff").click()
    scroll_settled(page)


def boxed_tab_panel_by_keyboard(page: Page) -> None:
    """A boxed view holder's open panel focused by keyboard, ringed inside its border."""
    boxed_tab_by_keyboard(page)
    page.keyboard.press("Tab")
    expect(page.locator("#bg-tabs > lf-tab:not([hidden])")).to_be_focused()


def drawing_comment(page: Page) -> None:
    """A freehand comment beside the page area its strokes describe."""
    guide = page.locator("#bg-drawing-comments-guide")
    guide.scroll_into_view_if_needed()
    settle(page)
    box = guide.bounding_box()
    assert box is not None
    page.keyboard.press("w")
    page.mouse.move(box["x"] + 25, box["y"] + 15)
    page.mouse.down()
    page.mouse.move(box["x"] + 180, box["y"] + 32, steps=12)
    page.mouse.move(box["x"] + 80, box["y"] + 48, steps=12)
    page.mouse.up()
    page.locator(".lf-compose-drawing").wait_for(state="visible")
    settle(page)
    page.locator(
        '.lf-compose-drawing canvas[data-lf-drawing-context="ready"]'
    ).wait_for(state="visible")


def drawing_comment_hover(page: Page) -> None:
    """The drawing's corner marks a pointer over it reveals."""
    drawing_comment(page)
    page.locator(".lf-compose-drawing .lf-media-open").hover()


def drawing_comment_keyboard(page: Page) -> None:
    """The drawing's Undo last stroke holding keyboard focus."""
    drawing_comment(page)
    page.get_by_role("button", name="Undo last stroke").focus()


def paste_screenshot(page: Page, field: Locator) -> None:
    """Paste the feature gallery's screenshot into `field` and wait for its picture."""
    with page.expect_response(lambda response: response.url.endswith("/api/media")):
        # This exercises the paste handler and shelf; keep its payload local to the
        # tab so captures cannot overwrite or race the machine's clipboard. Firefox
        # drops a constructed ClipboardEvent's `clipboardData`, so the event carries
        # the transfer as an own property, which every engine reads.
        field.evaluate("""async field => {
          const response = await fetch('/media/051bee487bfb5d13.png');
          const image = await response.blob();
          const transfer = new DataTransfer();
          transfer.items.add(new File([image], 'pasted.png', {type: 'image/png'}));
          const paste = new Event('paste', {bubbles: true, cancelable: true});
          Object.defineProperty(paste, 'clipboardData', {value: transfer});
          field.dispatchEvent(paste);
        }""")
    expect(page.get_by_role("button", name="Remove image", exact=True)).to_be_visible()
    settle(page)


def drawing_photo_comment(page: Page) -> None:
    """Drawing and photo removal together in the same draft attachment shelf."""
    drawing_comment(page)
    field = page.locator(".lf-response-control")
    field.focus()
    paste_screenshot(page, field)


def page_comment_photo(page: Page) -> None:
    """The floating panel's field with a pasted screenshot hanging above the panel."""
    field = page.locator(".lf-fp-field leaf-text")
    field.click()
    page.keyboard.insert_text("Is this screenshot right?")
    paste_screenshot(page, field)


def thread_reply_photo(page: Page) -> None:
    """An open thread in the floating panel with a screenshot pasted into its reply,
    standing in the band the panel opens between the thread and the box."""
    floating_thread(page)
    field = page.locator(".lf-fp-field leaf-text")
    field.click()
    page.keyboard.insert_text("Here is what I see")
    paste_screenshot(page, field)


def page_comment_photo_hover(page: Page) -> None:
    """The panel's attached screenshot under a resting pointer, which shows its removal
    and the preview naming the press that views it."""
    page_comment_photo(page)
    page.locator(".lf-fp-field .lf-compose-media-open").hover()
    rest_past_dwell(page)


def panel_corner_hover(page: Page) -> None:
    """The pointer at the panel's bottom-left corner, which shows its fold."""
    box = page.locator(".lf-fp-card").bounding_box()
    assert box is not None
    page.mouse.move(box["x"] + 24, box["y"] + box["height"] - 8)
    settle(page)


def panel_open_corner_hover(page: Page) -> None:
    """The pointer at an open panel thread's bottom-left corner, which shows its fold."""
    floating_thread(page)
    panel_corner_hover(page)


def share_link(page: Page) -> None:
    """The page's link, focused by keyboard as read-only text in About this page,
    which the menu's Copy link opens when the clipboard refuses the copy."""
    page.evaluate(
        "() => { Clipboard.prototype.writeText ="
        " () => Promise.reject(new Error('refused')); }"
    )
    open_menu(page)
    page.locator('.lf-fp-item[data-lf-row="share"]').click()
    about = page.get_by_role("dialog", name="About this page", exact=True)
    expect(about).to_contain_text(re.compile(r"Source captured for r\d+"))
    link = about.get_by_label("Link", exact=True)
    page.keyboard.press("Shift")  # keyboard modality, so focus is drawn
    link.focus()
    expect(link).to_be_focused()


def diff_filter(page: Page) -> None:
    """A nonempty file filter with Clear and its match count inside one field, on the
    walkthrough's whole patch, since a diff of one file offers no filter."""
    field = page.locator("#pr-exact-patch").get_by_role(
        "searchbox", name="Filter diff files"
    )
    field.scroll_into_view_if_needed()
    page.keyboard.press("Tab")
    field.fill("no-match")
    expect(field).to_have_value("no-match")
    settle(page)


def diff_separator(page: Page) -> None:
    """A hunk separator's label between the source lines around it."""
    page.locator("#pr-key-hunk [data-separator]").first.scroll_into_view_if_needed()
    settle(page)


def diff_file_comment(page: Page) -> None:
    """A diff file's comment box, opened from the file's Comment once the walkthrough's
    longest file is open beneath its row at the window's top, which leaves the file's
    end, where its thread stands, below the window until the box's focus."""
    files = page.locator("#pr-exact-patch .lf-diff-file")
    longest = files.evaluate_all(
        """files => {
            const size = (file) => [...file.querySelector('.lf-diff-head').textContent
                .matchAll(/[+\u2212-](\\d+)/g)].reduce((sum, [, n]) => sum + +n, 0);
            return files.indexOf(files.reduce((a, b) => (size(b) > size(a) ? b : a)));
        }"""
    )
    file = files.nth(longest)
    file.locator(".lf-diff-head").click()
    file.locator(".lf-diff-line").first.wait_for()
    file.evaluate(
        "file => scrollTo(0, scrollY + file.getBoundingClientRect().top - 80)"
    )
    scroll_settled(page)
    file.locator(".lf-diff-file-comment").click()
    expect(
        page.locator(
            ".lf-anchored-comment-box .lf-anchored-comment-box-draft leaf-text"
        )
    ).to_be_focused()
    settle(page)


def playground_text(page: Page) -> None:
    """A playground's native text control with the shared field face and focus."""
    field = page.get_by_role("textbox", name="Notification title", exact=True)
    field.scroll_into_view_if_needed()
    page.keyboard.press("Tab")
    field.fill("Deployment ready")
    expect(field).to_have_value("Deployment ready")


def page_about(page: Page) -> None:
    """The page's identity and captured diagnostics in the menu's inspection dialog."""
    open_menu(page)
    page.locator('.lf-fp-item[data-lf-row="inspection"]').click()
    expect(page.locator(".lf-inspection-dialog")).to_contain_text(
        re.compile(r"Source captured for r\d+")
    )


def panel_leaf(page: Page) -> None:
    """The floating panel's Leaf icon, which opens Threads, with its keyboard focus
    paint."""
    keyboard_modality(page)
    page.locator(".lf-fp-leaf").focus()


def panel_status_hover(page: Page) -> None:
    """The expanded panel while the pointer rests over the Leaf icon, whose preview
    says what waits on the user."""
    page.locator(".lf-fp-leaf").hover()
    rest_past_dwell(page)


def panel_tab_hover(page: Page) -> None:
    """The tabbed view in Questions while the pointer rests over the Threads tab, whose
    preview names the list and the Go-to keys that open it."""
    go_to_threads(page)
    page.locator(".lf-fp-tab", has_text="Questions").click()
    page.locator(".lf-fp-tab", has_text="Threads").hover()
    rest_past_dwell(page)


def message_copy_hover(page: Page) -> None:
    """A message's Copy at its head's end, beside its Edit and Copy link, while the
    pointer rests over it, whose preview names it."""
    floating_thread(page)
    page.locator(f"{panel_view('thread')} .lf-msg-copy").first.hover()
    rest_past_dwell(page)


def panel_status_cut(page: Page) -> None:
    """The panel's field cutting the agent's long status short under a resting pointer,
    which reads the status whole (panel/field.ts, `face`). A runtime that
    reads nothing there shows the row as it stands."""
    client = PageClient(served_page.get().address)
    asked = client.post(
        {
            "kind": "comment",
            "attempt": "stills-status-cut",
            "text": "Can you tidy the README before the release?",
        }
    )
    as_agent(
        "task",
        "status",
        asked["id"],
        "running",
        "--text",
        "Editing the README for your 17 comments: cuts, headings, the checks and data"
        " line; checking what Claude Code's idle compaction and cache lifetime do",
    )
    wait_until_ready(page, client.state(), through="state")
    page.locator(".lf-fp-field leaf-text").hover()
    rest_past_dwell(page)


def panel_errors(page: Page) -> None:
    """Threads as the Leaf icon opens it, whose Menu tab wears the error dot for an
    error the user edited past in the field, so it waits unseen in the Errors list."""
    raised_errors.raise_passed(page, "Draft kept; can't be edited here")
    expect(page.locator(".lf-fp-error-dot[data-lf-shown]")).to_be_attached()
    page.locator(".lf-fp-leaf").click()
    page.locator(".lf-fp-controls").wait_for()


def without_news(page: Page) -> None:
    """Reload the page without its news stream. A route can't end a stream the page
    already holds, so one set after this reaches everything the page asks."""
    page.route("**/api/news*", lambda route: route.abort())
    page.reload()


def panel_status_terminal(page: Page) -> None:
    """The Leaf menu while the agent's turn waits on a dialog the user answers in the
    agent's own window, which leads the line the agent wrote before it."""
    asked = PageClient(served_page.get().address).post(
        {
            "kind": "comment",
            "attempt": "stills-status-terminal",
            "text": ASKED_README,
        }
    )
    as_agent("task", "status", asked["id"], "running", "--text", "Cutting the README")

    def waits(state: dict) -> None:
        state["activity"] |= {
            "presence": "here",
            "state": "running",
            "intervention": "terminal",
            "observed_kind": "terminal",
        }

    def held(route):
        response = route.fetch()
        state = response.json()
        if "activity" in state:  # an answer leaves out what the page already holds
            waits(state)
        route.fulfill(response=response, json=state)

    state = PageClient(served_page.get().address).state()
    waits(state)
    page.route("**/api/state*", held)
    without_news(page)
    wait_until_ready(page, state)
    more_menu(page)


def panel_unreachable(page: Page) -> None:
    """The panel's status once the server of a page its agent holds stops answering. An
    unheld page reports it in the calm tone (activity-words.js, `pageStatus`), so the
    page first reads its agent as here."""

    def held(route):
        response = route.fetch()
        state = response.json()
        if "activity" in state:  # an answer leaves out what the page already holds
            state["activity"]["presence"] = "here"
        route.fulfill(response=response, json=state)

    state = PageClient(served_page.get().address).state()
    state["activity"]["presence"] = "here"
    page.route("**/api/state*", held)
    without_news(page)
    wait_until_ready(page, state)
    page.route("**/api/**", lambda route: route.abort())
    expect(page.locator('.lf-fp-leaf[data-lf-tone="blocked"]')).to_be_visible()


def panel_unsent(page: Page) -> None:
    """A comment sent while the server doesn't answer, which waits in this tab."""
    panel_unreachable(page)
    page.locator(".lf-fp-field leaf-text").click()
    page.keyboard.insert_text("Could the second phase start in March?")
    page.keyboard.press("ControlOrMeta+Enter")
    expect(page.locator(f"{panel_view('thread')} .lf-msg-sending")).to_be_visible()
    settle(page)


def panel_refused(page: Page) -> None:
    """The panel's status once the server refuses this tab's key, which asks the user
    to open the page's link again."""
    without_news(page)
    wait_until_ready(page, PageClient(served_page.get().address).state())
    page.route(
        "**/api/**",
        lambda route: route.fulfill(status=401, json={"error": "Key refused"}),
    )
    expect(page.locator(".lf-fp-field leaf-text")).to_have_attribute(
        "placeholder", re.compile("This tab lost access")
    )


def panel_errors_list(page: Page) -> None:
    """The Errors list the menu's Errors row opens, each error with its presses."""
    panel_errors(page)
    open_menu(page)
    page.locator('.lf-fp-item[data-lf-row="errors"]').click()
    expect(page.locator(".lf-fp-error").first).to_be_visible()


def open_thread(page: Page, key: str) -> None:
    """The thread `key`, opened from Threads in the floating panel's view by a user who
    chose the panel for threads."""
    threads_in_panel.choose(page)
    go_to_threads(page)
    page.locator(f'.lf-fp-thread[data-lf-key="{key}"]').click()
    expect(page.locator(f"{panel_view('thread')} .lf-msg").first).to_be_visible()


def floating_thread(page: Page) -> None:
    """The floating panel with a thread opened from Threads by a user who chose the panel
    for threads: the thread's title over its view, and in its head the way back, Show on
    page, Expand, Resolve and Close."""
    threads_in_panel.choose(page)
    go_to_threads(page)
    page.locator('.lf-fp-thread[data-lf-key="7b3e0a41"]').click()
    expect(page.locator(panel_view("thread"))).to_be_visible()


def floating_thread_expanded(page: Page) -> None:
    """The floating panel with a thread widened from its head's Expand button, keeping an
    empty reply box one line tall."""
    floating_thread(page)
    page.locator(".lf-fp-head-expand").click()
    expect(page.locator(f"{PANEL}[data-lf-expanded]")).to_be_visible()


def detached_thread(page: Page) -> None:
    """A thread whose passage a revision took out, opened from Threads: its quote,
    saying it is not in the latest version, over its messages, and no way to the page."""
    go_to_threads(page)
    page.locator(".lf-fp-thread", has_text="Old release plan").click()
    expect(page.locator(f"{panel_view('thread')} .lf-thread-quote")).to_be_visible()


def thread_code_copy(page: Page) -> None:
    """A command in an agent's reply, with its source copy control revealed."""
    as_agent(
        "thread",
        "reply",
        "7b3e0a41",
        "--text",
        "Run this command:\n\n```sh\necho hello\n```\n\nThen continue.",
    )
    # A reply arriving in the open view waits behind its notice, so the tab reads it
    # before the thread opens.
    wait_until_ready(page, PageClient(served_page.get().address).state())
    floating_thread(page)
    page.locator(f"{panel_view('thread')} pre").hover()


def floating_thread_unread(page: Page) -> None:
    """The same thread holding a question too long for its view to show whole, which stays
    unread, so Next unread stands on the view's head line. The tab reads the reply
    before the thread opens: one arriving in the open view is news, and the head line
    counts it instead."""
    as_agent(
        "thread",
        "reply",
        "7b3e0a41",
        "--text",
        "The resend recovers every one of them. "
        + "The queue holds each edit until the server confirms it. " * 40,
        "--question",
    )
    wait_until_ready(page, PageClient(served_page.get().address).state())
    floating_thread(page)
    expect(
        page.locator(".lf-fp-head").get_by_role("button", name="Next unread")
    ).to_be_visible()


def panel_new_reply(page: Page) -> None:
    """The same thread after the user's own turn, with the agent's answer to it too long
    for the view, arrived below the fold behind New reply."""
    floating_thread(page)
    view = page.locator(panel_view("thread"))
    messages = view.locator(".lf-msg")
    sent = messages.count() + 1
    page.locator(".lf-fp-field leaf-text").click()
    page.keyboard.insert_text("And over the weekend?")
    page.keyboard.press("ControlOrMeta+Enter")
    expect(messages).to_have_count(sent)
    settle(page)
    answer_the_turn()
    expect(view.get_by_role("button", name="New reply")).to_be_visible()


def answer_the_turn() -> None:
    """The agent answers the user's turn, too long for any box, through the delivery
    that hands it over."""
    served = served_page.get()
    delivery = json.loads(served.leaf("wait", str(served.directory)).stdout)

    def refs(node):
        if isinstance(node, dict):
            if isinstance(node.get("answer"), dict) and "ref" in node["answer"]:
                yield node["answer"]["ref"]
            for value in node.values():
                yield from refs(value)
        elif isinstance(node, list):
            for value in node:
                yield from refs(value)

    served.leaf(
        "thread",
        "reply",
        next(refs(delivery)),
        "--done",
        "--text",
        "It would. " + "Someone stays on call through Sunday, and Monday too. " * 80,
    )


def tasks_plan(page: Page) -> None:
    """On the agent's tab, headed by the agent's plan: one step done with what its end
    said, one under way with its running line, one waiting on the user, one ahead."""
    served = served_page.get()

    def opened(*args: str) -> str:
        made = served.leaf(args[0], "create", str(served.directory), *args[1:])
        return json.loads(made.stdout.strip().splitlines()[-1])["id"]

    goal = opened("task", "page", "--title", "Ship the resend")
    under = ("--parent", goal)
    reproduce = opened("task", "page", "--title", "Reproduce the stall", *under)
    patch = opened("task", "page", "--title", "Patch the retry loop", *under)
    opened(
        *("thread", "--title", "Release window", "--question", *under),
        *("--text", "Can the resend ship on Friday?"),
    )
    opened(
        *("task", "page", "--title", "Write the release note", "--status", "later"),
        *under,
    )
    as_agent(
        "task",
        "status",
        reproduce,
        "done",
        "--text",
        "Reproduced in tests/test_resend.py",
    )
    as_agent(
        "task",
        "status",
        patch,
        "running",
        "--text",
        "Backing off the resend on a stalled socket",
    )
    wait_until_ready(page, PageClient(served.address).state())
    tasks(page)
    outline = page.locator('[data-lf-walk-key="group:plan"]')
    if outline.count():
        outline.click()
    expect(page.locator(".lf-fp-plan")).to_be_visible()


def reaction_palette(page: Page) -> None:
    """A reply's reactions in the floating panel's thread, the palette opened from the
    strip's trigger, none in force."""
    floating_thread(page)
    message = page.locator(f"{panel_view('thread')} .lf-msg:has(.lf-react-strip)")
    message.first.hover()
    message.first.locator(".lf-react-trigger").click()
    expect(message.first.locator(".lf-react-palette")).to_be_visible()


def reaction_pressed(page: Page) -> None:
    """The same reply once the user has added its first reaction, which the closed
    strip keeps in sight in the accent, under the pointer and away from it."""
    reaction_palette(page)
    strip = page.locator(f"{panel_view('thread')} .lf-react-strip").first
    strip.locator(".lf-react").first.click()
    expect(strip.locator('.lf-react[aria-pressed="true"]')).to_have_count(1)
    # A press beside the palette puts it away, as any popover is.
    page.locator(f"{panel_view('thread')} .lf-msg-body").first.click()
    expect(strip.locator(".lf-react-palette")).to_have_count(0)
    settle(page)


def reaction_resting(page: Page) -> None:
    """The reply's open reactions under a pointer resting on the first. A reaction is its
    emoji, which its face shows whole, so it has no tooltip."""
    reaction_palette(page)
    strip = page.locator(f"{panel_view('thread')} .lf-react-strip").first
    strip.locator(".lf-react").first.hover()
    rest_past_dwell(page)


def reaction_thread(page: Page) -> None:
    """The thread the agent's question about the user's reaction on a passage opens,
    from Threads: its first message is the reaction, drawn as its emoji. The thread
    goes by the user's attempt, as one their gesture opened does (`threadKey`)."""
    attempt = "stills-reaction-thread-cut"
    cut = PageClient(served_page.get().address).post(
        {
            "kind": "comment",
            "attempt": attempt,
            "emoji": "✂️",
            "anchor": {"element": "off-t-workaround", "quote": "After 20 seconds"},
        }
    )
    as_agent(
        "thread",
        "reply",
        cut["id"],
        "--text",
        "Cut only the timing, or the whole resend paragraph?",
    )
    wait_until_ready(page, PageClient(served_page.get().address).state())
    open_thread(page, attempt)
    settle(page)


def agent_emoji_answer(page: Page) -> None:
    """The agent's answer of one emoji to the user's thanks, heard through `leaf wait`
    and answered by its reference, which the thread draws as the agent's message."""
    served = served_page.get()
    thanks = PageClient(served.address).post(
        {
            "kind": "reply",
            "parent": "7b3e0a41",
            "attempt": "stills-agent-emoji-thanks",
            "text": "Thanks, that's clear.",
        }
    )
    waited = served.leaf("wait", str(served.directory), timeout=60)
    delivery = json.loads(
        next(line for line in waited.stdout.splitlines() if line.startswith("{"))
    )
    reference = next(
        event["answer"]["ref"]
        for batch in delivery["batches"]
        for event in batch["events"]
        if event["id"] == thanks["id"]
    )
    served.leaf("thread", "reply", reference, "--done", "--emoji", "👍")
    wait_until_ready(page, PageClient(served.address).state())
    floating_thread(page)
    settle(page)


MARGIN_SUGGESTION = '.lf-margin-cluster[data-lf-margin-for="rn-sug-dry"]'


def margin_reaction_choices(page: Page) -> None:
    """A suggestion's margin row with the reactions `e` raises from its Accept, each a
    margin entry."""
    row = page.locator(MARGIN_SUGGESTION)
    row.locator('[data-lf-margin-entry-key="accept"]').focus()
    page.keyboard.press("e")
    expect(
        row.locator('[data-lf-margin-entry-owner="responses"]:visible')
    ).to_have_count(6)
    settle(page)


def margin_reaction_mark(page: Page) -> None:
    """The same row once a reaction stands on its target, which opens a thread there
    like a comment's."""
    margin_reaction_choices(page)
    row = page.locator(MARGIN_SUGGESTION)
    row.locator('[data-lf-margin-entry-owner="responses"]:visible').first.click()
    expect(row.locator('.lf-margin-marker[data-lf-kinds~="comment"]')).to_have_count(1)
    page.mouse.move(0, 0)
    settle(page)


def floating_thread_retitled(page: Page) -> None:
    """The same thread once the agent renames it short, so its title is far narrower
    than the view it names."""
    as_agent("thread", "edit", "7b3e0a41", "--title", "Ship it?", voiced=True)
    wait_until_ready(
        page, PageClient(served_page.get().address).state(), through="state"
    )
    floating_thread(page)
    expect(page.locator(".lf-fp-head .lf-fp-title")).to_have_text("Ship it?")


def playground_choice(page: Page) -> None:
    """Keyboard focus on the choice's whole labelled hit target."""
    page.keyboard.press("Tab")
    radio = page.locator("lf-playground input[type=radio]").first
    radio.scroll_into_view_if_needed()
    radio.focus()


def motion_controls(page: Page) -> None:
    """Focus the motion's native speed field beside its playback controls."""
    select = page.locator(".lf-motion-speed select").first
    select.scroll_into_view_if_needed()
    select.focus()


def timeline_steps(page: Page) -> None:
    """A timeline's Previous and Next beside its position, above its lanes."""
    page.locator("#race .lf-timeline-controls").scroll_into_view_if_needed()


def timeline_step_list(page: Page) -> None:
    """The step list under a timeline that compares two runs, at its second step, so
    it shows the current row between two others."""
    page.locator("#race").get_by_role("button", name="Next").click(click_count=2)
    page.mouse.move(0, 0)
    page.locator("#race .lf-timeline-steps").scroll_into_view_if_needed()


def card_by_pointer(page: Page) -> None:
    """The first margin card, opened by a click on its marker."""
    open_card(page, page.locator(".lf-margin-marker").first)


def control_preview(page: Page) -> None:
    """The first margin card's Resolve under a resting pointer, whose tooltip names its
    word and the key that presses it."""
    card_by_pointer(page)
    page.locator(".lf-margin-preview .lf-resolve").hover()
    rest_past_dwell(page)
    settle(page)


def rest_past_dwell(page: Page) -> None:
    """Wait past the rest a pointer takes before what it is on opens its tooltip or card
    (runtime/lib/tooltip.js, the kit's 600 ms), and settle, so a state ending on a hover
    shows it in every capture.

    Under a finger (`--touch`, as a phone's window has) no pointer rests, so a state
    ending on a hover has no surface there and says so at once. Firefox, under
    Playwright's touch emulation, sends a hover no pointer event; Chromium sends a
    mouse's, which no phone has."""
    if page.evaluate("matchMedia('(pointer: coarse)').matches"):
        raise AssertionError(
            "a tooltip the pointer rests on: under a finger no pointer rests "
            "(--no-touch gives this window a mouse)"
        )
    page.wait_for_timeout(800)
    settle(page)


def word_lines(page: Page, words: str) -> list[dict]:
    """The boxes of the first `words` the page's text holds, one for each line they
    lie on, with the element their first word is in scrolled to the window's middle."""
    return state_drives.word_lines(page, words)


BACKUPS_PASSAGE = "Each backup keeps a copy for 35 days."


def thread_preview(page: Page) -> None:
    """The open thread's passage mark under a resting pointer, which previews who wrote
    its last message and when, that message's opening line and where the thread stands
    (records/thread/messages.js, `ThreadsSay`)."""
    line = word_lines(page, BACKUPS_PASSAGE)[0]
    page.mouse.move(line["left"] - 20, line["top"] - 20)
    page.mouse.move(line["left"] + 10, line["top"] + line["height"] / 2, steps=3)
    rest_past_dwell(page)


def passage_reaction(page: Page) -> None:
    """A passage the user reacted to, selected by pointer and answered with `e` and
    `1`, in the item below the backups thread's commented passage, so a reaction's thread
    and a comment's stand at rest side by side."""
    lines = word_lines(page, "asks each to delete it")
    first, last = lines[0], lines[-1]
    page.mouse.move(first["left"] + 1, first["top"] + first["height"] / 2)
    page.mouse.down()
    page.mouse.move(last["right"] - 1, last["top"] + last["height"] / 2, steps=8)
    page.mouse.up()
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()
    page.keyboard.press("e")
    page.keyboard.press("1")
    page.wait_for_function(
        """() => [...(CSS.highlights.get('lf-mark') ?? [])]
          .some((range) => range.toString().includes('asks each'))"""
    )
    page.keyboard.press("Escape")
    page.mouse.move(0, 0)
    word_lines(page, BACKUPS_PASSAGE)
    settle(page)


def age_preview(page: Page) -> None:
    """The first margin card's first age under a resting pointer, whose tooltip says the
    clock time behind it in the reader's zone (state/clock-words.js)."""
    card_by_pointer(page)
    age = page.locator(".lf-margin-preview .lf-msg-head time").first
    box = age.bounding_box()
    assert box, "the card shows no age"
    # The card may open with the age under the pointer, which reads nothing until the
    # pointer moves.
    page.mouse.move(box["x"] - 30, box["y"] + box["height"] + 30)
    age.hover()
    rest_past_dwell(page)


def link_preview(page: Page) -> None:
    """The gallery's link to its session table under a resting pointer, whose card shows
    the table's caption, its first rows and the thread about it
    (annotations/place-preview.js)."""
    page.locator("#bg-link-previews").evaluate(
        "el => el.scrollIntoView({block: 'start', behavior: 'instant'})"
    )
    scroll_settled(page)
    page.locator("#bg-link-table").hover()
    rest_past_dwell(page)


def open_card(page: Page, marker: Locator) -> float:
    """The thread `marker` opens, by a click on it, in its margin card or the floating
    panel's view of it on a phone (`OPEN_THREAD`), returning the page's scroll just
    before the click. The margin is fixed to the window and anchored to the page, so
    Playwright's scroll into view leaves a marker below the window where it is: the
    page scrolls it up instead."""
    marker.evaluate(
        "m => { const box = m.getBoundingClientRect();"
        " if (box.top < 0 || box.bottom > innerHeight)"
        " scrollBy(0, box.top - innerHeight / 3); }"
    )
    settle(page)
    before = page.evaluate("scrollY")
    marker.click()
    page.wait_for_function(OPEN_THREAD)
    return before


def summarize_plan_backups() -> None:
    """The plan's backups thread with a summary of its opening messages, and the agent's
    latest reply after it."""
    root = "9303f850cbdc9b9f79f1725011251d36"
    as_agent(
        "thread",
        "reply",
        root,
        "--text",
        "The restore test passes.",
    )
    as_agent(
        "thread",
        "summarize",
        "--from",
        root,
        "--through",
        "restored-backup-reply",
        "--text",
        "A restored backup would bring erased accounts back, so restore.sh "
        "deletes them again.",
        voiced=True,
    )


def summary_card(page: Page) -> None:
    """A margin card a summary of the thread's opening messages opens, under its
    actions, and the agent's latest reply after it."""
    summarize_plan_backups()
    wait_until_ready(
        page, PageClient(served_page.get().address).state(), through="state"
    )
    open_card(
        page, page.locator('[data-lf-margin-for="plan-backups"] .lf-margin-marker')
    )
    page.mouse.move(0, 0)


def summary_panel(page: Page) -> None:
    """The same thread opened from Threads in the floating panel by a user who chose the
    panel for threads, its summary over the agent's latest reply."""
    summarize_plan_backups()
    wait_until_ready(
        page, PageClient(served_page.get().address).state(), through="state"
    )
    threads_in_panel.choose(page)
    go_to_threads(page)
    page.locator(".lf-fp-thread", has_text="old backup").click()
    expect(
        page.locator(f"{panel_view('thread')} .lf-summary-checkpoint")
    ).to_be_visible()
    page.mouse.move(0, 0)


def summary_card_opened(page: Page) -> None:
    """The same card with its summary opened on the messages it folds."""
    summary_card(page)
    page.locator(".lf-margin-preview .lf-summary-expand").click()
    settle(page)
    page.mouse.move(0, 0)


def rewritten_quote_card(page: Page) -> None:
    """The plan's backups thread once a version rewrote the words its comment quoted, which
    leaves the thread on their item: its margin card quotes the words the bracket no
    longer marks, under its actions, marked as changed."""
    source = served_page.get().directory / "index.html"
    source.write_text(
        source.read_text(encoding="utf-8").replace(
            "Each backup keeps a copy for 35 days.",
            "Backups expire after 35 days.",
            1,
        ),
        encoding="utf-8",
    )
    as_agent("page", "stamp", "--text", "Reworded how long backups last")
    wait_until_ready(page, PageClient(served_page.get().address).state())
    open_card(
        page, page.locator('[data-lf-margin-for="plan-backups"] .lf-margin-marker')
    )
    page.mouse.move(0, 0)


def thread_by_marker(page: Page) -> None:
    """The plan's backups thread, opened by a press on its marker: a margin card on a
    window wider than 640px, the floating panel's view of it on a phone."""
    marker = page.locator('[data-lf-margin-for="plan-backups"] .lf-margin-marker')
    marker.evaluate("m => scrollBy(0, m.getBoundingClientRect().top - innerHeight / 3)")
    settle(page)
    marker.click()
    page.wait_for_function(f"() => document.activeElement?.closest('{THREAD}')")
    page.mouse.move(0, 0)


RESYNC_MARKER = '[data-lf-margin-for="off-t-resync"] .lf-margin-marker'


def long_reply(root: str) -> None:
    """An agent's reply in `root`'s thread, too long to read whole in a card, so it
    stands unread."""
    as_agent(
        "thread",
        "reply",
        root,
        "--text",
        "The resend recovers every one of them. "
        + "The queue holds each edit until the server confirms it. " * 40,
    )


def card_next_unread(page: Page) -> None:
    """A margin card opened on a reply too long for it to show whole, which stays
    unread, so Next unread stands on its head line."""
    long_reply("7b3e0a41")
    wait_until_ready(page, PageClient(served_page.get().address).state())
    open_card(page, page.locator(RESYNC_MARKER))
    settle(page)


def own_turn_in_card(page: Page) -> tuple[Locator, int]:
    """The card `card_next_unread` opens after the user's own turn in it: the card's
    messages, and how many."""
    card_next_unread(page)
    card = page.locator(".lf-margin-preview")
    messages = card.locator(".lf-msg")
    sent = messages.count() + 1
    text_field(card, name="Reply", exact=True).click()
    page.keyboard.insert_text("And over the weekend?")
    page.keyboard.press("ControlOrMeta+Enter")
    expect(messages).to_have_count(sent)
    settle(page)
    return messages, sent


def card_new_reply(page: Page) -> None:
    """A margin card after the user's own turn, read back up its transcript, with the
    agent's answer arrived past the transcript's foot behind New reply."""
    messages, sent = own_turn_in_card(page)
    page.locator(".lf-margin-preview .lf-thread-transcript").hover()
    page.mouse.wheel(0, -3000)
    page.wait_for_function(
        "() => document.querySelector('.lf-margin-preview .lf-thread-transcript')"
        ".scrollTop < 1000"
    )
    scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
    answer_the_turn()
    expect(messages).to_have_count(sent + 1)
    settle(page)


def card_cluster_resolved(page: Page) -> None:
    """The second of three threads at one passage resolved in its card, which moves on
    to the thread after it."""
    client = PageClient(served_page.get().address)
    for word in ("First", "Second", "Third"):
        client.post(
            {
                "kind": "comment",
                "attempt": f"stills-cluster-{word}",
                "text": f"{word}: worth a second look.",
                "anchor": {"element": "plan-current"},
            }
        )
    wait_until_ready(page, client.state(), through="state")
    open_card(
        page, page.locator('[data-lf-margin-for="plan-current"] .lf-margin-marker')
    )
    card = page.locator(".lf-margin-preview")
    card.get_by_role("button", name="Next thread").click()
    expect(card.locator(".lf-margin-preview-position")).to_have_text("2/3")
    # Whichever thread takes its place, the card stands on two.
    card.get_by_role("button", name="Resolve thread", exact=True).click()
    expect(card.locator(".lf-margin-preview-position")).to_have_text(
        re.compile(r"^\d/2$")
    )
    settle(page)


def card_next_unread_cluster(page: Page) -> None:
    """The same card with a second thread at its passage, so Next unread shares the head
    line with Previous and Next."""
    client = PageClient(served_page.get().address)
    client.post(
        {
            "kind": "comment",
            "attempt": "stills-resync-second",
            "text": "And does the resend keep their order?",
            "anchor": {
                "element": "off-t-resync",
                "quote": "One reconnect in about 40",
                "suffix": ". Nothing is lost — the ",
            },
        }
    )
    wait_until_ready(page, client.state(), through="state")
    card_next_unread(page)


def card_rewrite_at_foot(page: Page) -> None:
    """The user's own turn, last in a margin card that scrolls, opened for a rewrite by
    ↑ from the reply box, so its frame and ring stand in the room below the turns."""
    own_turn_in_card(page)
    card = page.locator(".lf-margin-preview")
    text_field(card, name="Reply", exact=True).click()
    page.keyboard.press("ArrowUp")
    expect(card.locator(".lf-msg-editor leaf-text")).to_be_focused()
    settle(page)


def card_answer_at_cap(page: Page) -> None:
    """A margin card at its cap, the user at its end after their own turn, with an answer
    too long to show arrived: their turn stays in sight above New reply."""
    messages, sent = own_turn_in_card(page)
    answer_the_turn()
    expect(messages).to_have_count(sent + 1)
    settle(page)


def card_by_keyboard(page: Page) -> None:
    """The first thread, opened by `t`, the keyboard's way to the next thread, so its
    thread holds a visible focus: in its margin card, or in the floating panel's view of
    it on a phone."""
    page.keyboard.press("t")
    page.wait_for_function(f"() => document.activeElement?.closest('{THREAD}')")


def card_more_room(page: Page) -> None:
    """An overflowing conversation uses extra room without needing a complete fit."""
    page.set_viewport_size({"width": 1440, "height": 480})
    settle(page)
    card_by_pointer(page)
    settle(page)
    page.set_viewport_size({"width": 1440, "height": 600})


def card_reply_empty(page: Page) -> None:
    """The first margin card's empty reply, ready for typing or dictation."""
    card_by_keyboard(page)
    page.keyboard.press("Enter")
    page.wait_for_function(
        "() => document.activeElement?.matches('.lf-margin-preview leaf-text')"
    )


def card_rewrite_empty(page: Page) -> None:
    """The user's message in the first margin card, opened for a rewrite by ↑ from its
    empty reply and emptied, so the editor says only its hint and keys."""
    card_reply_empty(page)
    page.keyboard.press("ArrowUp")
    page.wait_for_function(
        "() => document.activeElement?.closest('.lf-msg')"
        " && !document.activeElement.closest('.lf-thread-reply')"
    )
    page.keyboard.press("ControlOrMeta+a")
    page.keyboard.press("Delete")


def panel_reply_empty(page: Page) -> None:
    """The last open thread, opened from Threads in the floating panel by a user who
    chose the panel for threads, with the caret in its empty reply."""
    threads_in_panel.choose(page)
    go_to_threads(page)
    page.locator(".lf-fp-thread:not([data-lf-resolved])").last.click()
    expect(page.locator(panel_view("thread"))).to_be_visible()
    page.locator(".lf-fp-field leaf-text").click()
    expect(page.locator(".lf-fp-field leaf-text")).to_be_focused()


def panel_rewrite_grown(page: Page) -> None:
    """The user's own turn in the panel's thread view, opened for a rewrite by ↑ from the
    empty reply and grown by lines typed after its last word, past the view's foot."""
    panel_reply_empty(page)
    messages = page.locator(".lf-fp-view .lf-msg")
    sent = messages.count() + 1
    page.keyboard.insert_text(
        "Then we should never do things like that, and think hard about how to "
        "prevent it: we are building a good system."
    )
    page.keyboard.press("ControlOrMeta+Enter")
    expect(messages).to_have_count(sent)
    page.locator(".lf-fp-field leaf-text").click()
    page.keyboard.press("ArrowUp")
    expect(page.locator(".lf-msg-editor leaf-text")).to_be_focused()
    for line in range(6):
        page.keyboard.press("Shift+Enter")
        page.keyboard.type(f"Line {line} of the words added after the last one.")
    settle(page)


def panel_dictating(page: Page) -> None:
    """The floating panel's field while Dictate listens. Headless has no microphone, so
    the button takes the state a listening dictation renders on it. Firefox has no
    speech recognition, so its fields offer no Dictate (records/comment-field.js,
    `offersDictation`), and the state says so there at once."""
    if not page.evaluate(
        "() => Boolean(window.SpeechRecognition ?? window.webkitSpeechRecognition)"
    ):
        raise AssertionError(
            "Dictate: this engine has no speech recognition, so no field offers it"
        )
    page.locator(".lf-fp-field leaf-text").click()
    dictate = page.locator(".lf-fp-field .lf-compose-dictate")
    expect(dictate).to_be_visible()
    dictate.evaluate(
        """button => {
          button.setAttribute("aria-pressed", "true");
          button.dataset.lfDictation = "listening";
        }"""
    )
    settle(page)


def comment_on(section: str) -> None:
    """A comment the user left on `section`, posted as another of their tabs would."""
    PageClient(served_page.get().address).post(
        {
            "kind": "comment",
            "attempt": f"stills-proxy-{section}",
            "text": "Worth a second look.",
            "anchor": {"element": section},
        }
    )


def focus_proxy(page: Page, focus: str, *args: str) -> None:
    """Focus the proxy `focus` finds, with the keyboard's modality, as a screen reader
    moving to it focuses it: a proxy on the details shelf is no Tab stop
    (control-faces.js, `proxy`)."""
    page.keyboard.press("Tab")
    page.evaluate(f"([...args]) => ({focus})(...args)", list(args))
    page.wait_for_function(
        "() => document.activeElement?.closest('.lf-details-shelf, lf-gloss')"
    )
    settle(page)


# The comment note the element `id` names as its details, once it has one.
NOTE_OF = """id => {
  const notes = document.getElementById(id).ariaDetailsElements ?? [];
  const note = notes.find((node) => node.matches('.lf-mark-note'));
  if (!note) throw new Error(`#${id} names no comment note`);
  note.focus();
}"""
# The response proxy whose words include `label`, or the first of its group's, its
# drawing's own.
PROXY_OF = """(label, whole) => {
  const proxy = [...document.querySelectorAll('.lf-visual-action')].find((node) =>
    node.textContent.includes(label),
  );
  (whole ? proxy.parentElement.querySelector('.lf-visual-action') : proxy).focus();
}"""


def proxy_note_paragraph(page: Page) -> None:
    """A paragraph's comment note focused, which rings the paragraph."""
    comment_on("pr-approval-premise")
    page.wait_for_function(
        "() => document.getElementById('pr-approval-premise').ariaDetailsElements?.length"
    )
    focus_proxy(page, NOTE_OF, "pr-approval-premise")


def proxy_note_row(page: Page) -> None:
    """A table row's comment note focused, which rings the row."""
    comment_on("pr-focus-latency")
    page.wait_for_function(
        "() => document.getElementById('pr-focus-latency').ariaDetailsElements?.length"
    )
    focus_proxy(page, NOTE_OF, "pr-focus-latency")


def proxy_note_own_annotations(page: Page) -> None:
    """A paragraph's comment note focused on a page that presents its own annotations,
    where no annotation overlay is loaded, which still rings the paragraph."""
    comment_on("rollout-plan")
    page.wait_for_function(
        "() => document.getElementById('rollout-plan').ariaDetailsElements?.length"
    )
    focus_proxy(page, NOTE_OF, "rollout-plan")


def proxy_drawing(page: Page) -> None:
    """A diagram's own response proxy focused, which rings the diagram."""
    page.get_by_role("tab", name="Selecting a row").click()
    focus_proxy(page, PROXY_OF, "PreparedDiff", "whole")


def proxy_part(page: Page) -> None:
    """The response proxy of one of a diagram's declared parts focused, which rings the
    part in its own contour."""
    page.get_by_role("tab", name="Selecting a row").click()
    focus_proxy(page, PROXY_OF, "PreparedDiff")


def proxy_gloss(page: Page) -> None:
    """A gloss's proxy focused, which rings its phrase."""
    focus_proxy(
        page, "() => document.querySelector('#pr-focus-safety .lf-gloss-mark').focus()"
    )


def option_empty(page: Page) -> None:
    """The empty field under a question's options, focused."""
    field = page.locator(".lf-options-write leaf-text").first
    field.scroll_into_view_if_needed()
    field.click()
    expect(field).to_be_focused()


def card_reply(page: Page) -> None:
    """The first margin card with a reply being typed."""
    card_reply_empty(page)
    page.keyboard.insert_text("A reply being drafted, long enough to wrap onto a line")


def card_reply_photo(page: Page) -> None:
    """The first margin card with a screenshot pasted into its reply, standing over
    the field."""
    card_reply(page)
    paste_screenshot(
        page, page.locator(".lf-margin-preview .lf-thread-reply leaf-text")
    )


def clock_at(page: Page, now: datetime) -> None:
    """Move the page's clock, the server's word on it included, to `now`, and wait for
    the tick that redraws what follows it."""

    def aged_state(route):
        response = route.fetch()
        state = response.json()
        state["now"] = now.isoformat()
        route.fulfill(response=response, json=state)

    page.route("**/api/state*", aged_state)
    page.clock.set_fixed_time(now)
    ticked(page)
    settle(page)


def card_aging(page: Page) -> None:
    """An open card follows the clock while its reply is being drafted."""
    card_reply(page)
    timestamp = page.locator(".lf-margin-preview time").first.get_attribute("datetime")
    assert timestamp is not None
    for seconds in (30, 60):
        clock_at(page, datetime.fromisoformat(timestamp) + timedelta(seconds=seconds))


def card_reply_large(page: Page) -> None:
    """A pasted reply exhausting the room below the thread, with its caret at the end."""
    card_reply(page)
    page.keyboard.insert_text("\n" + "\n".join(f"Reply line {n}" for n in range(40)))


def card_reply_narrowed(page: Page) -> None:
    """The first margin card with a reply being typed, once the window narrows to a
    phone's: no card stands there, so the thread goes to the floating panel with the
    user in its reply, words and caret and all (features/thread-routes.js, passive
    moves)."""
    card_reply(page)
    page.set_viewport_size({"width": 390, "height": 844})
    settle(page)


def card_reply_hidden(page: Page) -> None:
    """The first margin card with a reply being typed, once a revision hides the
    passage it stands at: the card has nothing to stand beside, so the thread goes to
    the floating panel with the user in its reply, words and caret and all
    (features/thread-routes.js, passive moves)."""
    card_reply(page)
    source = served_page.get().directory / "index.html"
    source.write_text(
        source.read_text(encoding="utf-8").replace(
            '<li id="plan-stop">', '<li id="plan-stop" hidden>', 1
        ),
        encoding="utf-8",
    )
    as_agent("page", "stamp", "--text", "Hid the stop step")
    wait_until_ready(page, PageClient(served_page.get().address).state())
    settle(page)


def card_reply_hidden_resumed(page: Page) -> None:
    """The hidden passage's reply after the user stepped out of it, resumed with
    Resume writing (`g i`): in the floating panel, where the page draws the thread now,
    with its words and caret."""
    card_reply_hidden(page)
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.press("i")
    page.wait_for_function(
        "() => document.activeElement?.matches('.lf-page-thread leaf-text,"
        " .lf-fp-field leaf-text')"
    )
    settle(page)


def card_reply_resolved(page: Page) -> None:
    """The user resolves a thread while its unsent reply has words."""
    card_reply(page)
    page.locator(".lf-margin-preview").get_by_role(
        "button", name="Resolve thread", exact=True
    ).click()


def section_ring_by_keyboard(page: Page) -> None:
    """A section a link landed the user on, its thread resolved there with `r`, which
    leaves them on the section with its ring: where the ring stands against the
    section's heading, which no text in a still otherwise shows. A Resolve pressed in
    the thread's card lets the user go instead (margin-card.js)."""
    as_agent(
        "thread",
        "create",
        "--title",
        "Implementation order",
        "--element",
        "plan-implementation",
        "--text",
        "Is this order right?",
    )
    marker = page.locator(
        '[data-lf-margin-for="plan-implementation"] .lf-margin-marker'
    )
    marker.wait_for()
    keyboard_modality(page)
    page.evaluate("() => { location.hash = 'plan-implementation'; }")
    section = page.locator("#plan-implementation")
    expect(section).to_be_focused()
    # The thread's card accompanies the section the user arrived at, which is what
    # `r` resolves.
    expect(page.locator(".lf-margin-preview .lf-page-thread")).to_be_visible()
    page.keyboard.press("r")
    expect(marker).to_have_count(0)
    expect(section).to_be_focused()


def card_reply_resolved_elsewhere(page: Page) -> None:
    """An agent resolves the thread while the user keeps writing in its margin card."""
    card_reply(page)
    card = page.locator(".lf-margin-preview .lf-page-thread")
    root = card.get_attribute("data-lf-thread")
    assert root
    as_agent("thread", "resolve", root)
    expect(card.locator(".lf-reopen")).to_be_visible()


def as_agent(command: str, verb: str, *args: str, voiced: bool = False) -> None:
    """Run `leaf COMMAND VERB PAGE ARGS` as the agent on the page being served, with
    its arm's launcher. `voiced` runs it in an agent session, for a command whose
    event must carry the agent's name, as a summary or a thread's title does."""
    served = served_page.get()
    served.leaf(
        command,
        verb,
        str(served.directory),
        *args,
        session="stills-agent" if voiced else None,
    )


def held_news(page: Page, thread: Locator, *, drafting: bool = True) -> None:
    """News arriving in `thread`, while the user drafts a reply there or reads beside it:
    the agent's reply and the user's own message from another tab, which the thread
    holds behind its notice (held-news.js)."""
    if drafting:
        text_field(thread, name="Reply", exact=True).click()
        page.keyboard.insert_text("Drafting a reply while the news arrives")
    root = thread.get_attribute("data-lf-thread")
    assert root
    as_agent(
        "thread",
        "reply",
        root,
        "--text",
        "That one goes first.",
    )
    # The notice says one count of all it holds; its preview says each fact.
    notice = thread.locator(".lf-thread-news")
    expect(notice).to_have_text("1 new")
    PageClient(served_page.get().address).post(
        {
            "kind": "reply",
            "parent": root,
            "attempt": "stills-held-news-other-tab",
            "text": "Sent from my other tab.",
        }
    )
    expect(notice).to_have_text("2 new")


def card_held_news(page: Page) -> None:
    """A margin card holding a reply and a message from another tab while the user
    drafts a reply in it."""
    open_card(
        page, page.locator('[data-lf-margin-for="plan-backups"] .lf-margin-marker')
    )
    held_news(page, page.locator(".lf-margin-preview .lf-page-thread"))


def card_held_step(page: Page) -> None:
    """A margin card holding the agent's progress step while the user drafts a reply
    in it, which its notice doesn't say (held-news.js)."""
    open_card(
        page, page.locator('[data-lf-margin-for="plan-backups"] .lf-margin-marker')
    )
    thread = page.locator(".lf-margin-preview .lf-page-thread")
    text_field(thread, name="Reply", exact=True).click()
    page.keyboard.insert_text("Drafting a reply while the agent works")
    root = thread.get_attribute("data-lf-thread")
    assert root
    as_agent(
        "thread",
        "reply",
        root,
        "--ephemeral",
        "--text",
        "Checking the restore script.",
    )
    state = PageClient(served_page.get().address).state()
    wait_until_ready(page, state, through="state")


def card_own_task(page: Page) -> None:
    """A margin card whose agent reply opens a task with `--task`: its head's
    underlined Still to do, which opens the task's row in Tasks."""
    open_card(
        page, page.locator('[data-lf-margin-for="plan-backups"] .lf-margin-marker')
    )
    thread = page.locator(".lf-margin-preview .lf-page-thread")
    root = thread.get_attribute("data-lf-thread")
    assert root
    as_agent(
        "thread",
        "reply",
        root,
        "--task",
        "Rerun the stop check on staging",
        "--text",
        "I'll rerun the stop check on staging and post what it finds.",
    )
    expect(thread.locator(".lf-msg-leaves")).to_be_visible()


def card_after_interjection(page: Page) -> None:
    """An arriving answer grows a card after Send has fitted its reply against the window."""
    card_held_step(page)
    card = page.locator(".lf-margin-preview")
    text_field(card, name="Reply", exact=True).press("Enter")
    # Messages are picked by their words, which every arm's runtime draws alike.
    reply = card.locator(
        ".lf-msg", has_text="Drafting a reply while the agent works"
    ).last
    expect(reply).to_be_visible()
    expect(reply).not_to_have_attribute("aria-busy", "true")
    settle(page)
    served = served_page.get()
    delivery = json.loads(
        served.leaf(
            "wait", str(served.directory), timeout=SERVED_TIMEOUT_MS / 1000
        ).stdout
    )
    sent = reply.get_attribute("data-lf-event")
    reference = next(
        event["answer"]["ref"]
        for batch in delivery["batches"]
        for event in batch["events"]
        if event["id"] == sent
    )
    served.leaf("delivery", "ack", delivery["id"])
    served.leaf(
        "thread",
        "reply",
        reference,
        "--done",
        "--text",
        "The answer continues with the detail requested in the interjection. " * 5,
    )
    expect(
        card.locator(".lf-msg", has_text="The answer continues").last
    ).to_be_visible()


def seat_held_news(page: Page) -> None:
    """A seat's thread holding a reply and a message from another tab while the user
    reads beside it: the agent's question on a goal, which a reload draws in place. A
    thread the user drafts in draws its news at once (held-news.js)."""
    as_agent(
        "thread",
        "create",
        "--title",
        "First worker",
        "--element",
        "goal-parser",
        "--text",
        "Which worker first?",
    )
    load(page, served_page.get().address)
    thread = page.locator("#goal-parser .lf-page-thread")
    thread.scroll_into_view_if_needed()
    held_news(page, thread, drafting=False)


def seat_comment_box(page: Page) -> None:
    """A goal's row with its comment box open under the conversation it holds, the
    words of a second comment typed, long enough to wrap: the box stands in the row's
    own outlet, with the send that holds the goal beside it."""
    as_agent(
        "thread",
        "create",
        "--title",
        "First worker",
        "--element",
        "goal-parser",
        "--text",
        "Which worker first?",
    )
    load(page, served_page.get().address)
    goal = page.locator("#goal-parser")
    control = goal.locator(".atlas-task-comment")
    control.scroll_into_view_if_needed()
    control.click()
    box = goal.locator(".atlas-task-threads .lf-response-control")
    expect(box).to_be_focused()
    page.keyboard.insert_text(LONG_DRAFT)
    page.mouse.move(0, 0)


def option_picked(page: Page) -> None:
    """The panel's row just after the plan's shared-notebooks option is picked and admitted,
    which the live region alone announces."""
    option = page.locator("#plan-hand-over")
    option.scroll_into_view_if_needed()
    option.click()
    expect(page.locator(".lf-live")).to_contain_text("Chose “")


def option_answered(page: Page) -> None:
    """The panel's row once the server has read a pick that leaves more in Questions,
    where the field's end offers the next item Questions lists."""
    page.locator("#off-release-hold").click()
    expect(page.locator(".lf-fp-row .lf-fp-badge")).to_have_text("2")


def panel_resolved(page: Page) -> None:
    """The panel's row just after Resolve in its view of a thread moves the user on to
    the next one, the field saying which thread was resolved and, at its end, the press
    the moment offers."""
    floating_thread(page)
    page.locator(panel_view("thread")).focus()
    page.keyboard.press("r")
    expect(page.locator(".lf-fp-field leaf-text")).to_have_attribute(
        "data-lf-says", "notice"
    )


def panel_resolved_thread(page: Page) -> None:
    """A resolved thread open in the floating panel: untouched header and bottom bar,
    recessed transcript well preserving user/agent bands and hues, idiomatic settled
    tick, and Reopen R at the field's end at rest."""
    target = "7b3e0a41"
    as_agent("thread", "resolve", target)
    wait_until_ready(page, PageClient(served_page.get().address).state())
    threads_in_panel.choose(page)
    go_to_threads(page)
    row = page.locator(f'.lf-fp-thread[data-lf-key="{target}"]')
    if not row.is_visible():
        page.locator(".lf-fp-view .lf-rows-group button", has_text="Resolved").click()
    row.click()
    expect(page.locator(panel_view("thread"))).to_be_visible()
    expect(page.locator(".lf-fp-head .lf-reopen")).to_be_visible()
    page.locator(panel_view("thread")).focus()
    settle(page)


def panel_draft_kept(page: Page) -> None:
    """The panel's row while a comment the user put away waits unsent and no thread
    has news, so the row's end wears the dot for a kept draft."""
    field = page.locator(".lf-response-control")
    page.locator("#race-lede").click(modifiers=["Alt"])
    expect(field).to_be_focused()
    page.keyboard.type("Say which write wins before the timeline.")
    page.keyboard.press("Escape")
    page.evaluate("() => document.activeElement?.blur()")
    expect(
        page.locator(
            ".lf-fp-row [data-lf-drafts]:is(.lf-fp-news, .lf-fp-news-dot):visible"
        )
    ).to_be_visible()
    settle(page)


def walked_to_draft(page: Page) -> None:
    """`t` from a page holding only a comment the user put away: the walk opens the
    comment's box beside its paragraph, holding its words, with focus on the box."""
    panel_draft_kept(page)
    page.keyboard.press("t")
    settle(page)


def leaf_draft_kept(page: Page) -> None:
    """The panel folded to the Leaf icon while a comment the user put away waits unsent
    and no thread has news, so the Leaf icon wears the dot for a kept draft."""
    panel_draft_kept(page)
    page.locator("body").focus()
    page.keyboard.press(".")
    expect(page.locator(PANEL)).to_have_attribute("data-lf-rest", "mark")
    expect(
        page.locator(".lf-fp-news-dot[data-lf-drafts][data-lf-shown]")
    ).to_be_visible()
    settle(page)


def leaf_folded(page: Page) -> None:
    """The panel folded to the Leaf icon while something waits on the user and a thread
    has news, so the Leaf icon wears its count and its news dot."""
    page.locator("body").focus()
    page.keyboard.press(".")
    expect(page.locator(PANEL)).to_have_attribute("data-lf-rest", "mark")
    expect(page.locator(".lf-fp-badge[data-lf-shown]")).to_be_visible()
    expect(page.locator(".lf-fp-news-dot[data-lf-shown]")).to_be_visible()
    settle(page)


def panel_draw_mode(page: Page) -> None:
    """The panel's row in Draw mode, its mode chip naming the mode beside its way out."""
    page.keyboard.press("w")
    expect(page.locator(".lf-fp-mode")).to_have_text("Draw")


def panel_selection(page: Page) -> None:
    """The panel's row quoting words a script selected on the page, which a press on the
    field comments on."""
    page.locator("#plan-status").evaluate(
        """p => {
          const text = [...p.childNodes].find(
            (node) => node.nodeType === Node.TEXT_NODE && node.length > 30,
          );
          const range = document.createRange();
          range.setStart(text, 0);
          range.setEnd(text, Math.min(40, text.length));
          getSelection().removeAllRanges();
          getSelection().addRange(range);
        }"""
    )
    expect(page.locator(".lf-fp-field leaf-text")).to_have_attribute(
        "data-lf-says", "selection"
    )


def option_references(page: Page) -> None:
    """The patch decision, whose two options both name the stall block above them."""
    page.locator("#off-workaround-review").scroll_into_view_if_needed()


def option_reference_hovered(page: Page) -> None:
    """The patch decision with the pointer resting on its pick, whose § reference is
    muted ink on the picked ground."""
    option_references(page)
    page.locator("#off-workaround-approve").hover()


def option_row_by_keyboard(page: Page) -> None:
    """The patch decision with the keyboard on the row it leaves open, which wears the
    focus ring inside its edge, below the picked row's ring, with the group's digits
    showing."""
    option_references(page)
    keyboard_modality(page)
    page.locator("#off-workaround-revise .lf-pick").focus()
    expect(page.locator("#off-workaround-revise")).to_have_css("outline-style", "solid")


def settled_option_row_by_keyboard(page: Page) -> None:
    """An opened settled decision with the keyboard on the row it didn't pick, whose
    mark wears its own focus ring, above the picked row, with the group's digits
    showing."""
    settled = page.locator("#comparison-policy .lf-settled")
    settled.scroll_into_view_if_needed()
    box = settled.bounding_box()
    assert box is not None
    # The row ends a workspace that fills the window, so the floating panel's row
    # stands over its middle; the user presses its words, at its start.
    settled.click(position={"x": 8, "y": box["height"] / 2})
    keyboard_modality(page)
    page.locator("#comparison-policy-current .lf-pick").focus()
    expect(
        page.locator("#comparison-policy-current .lf-key-badge[data-lf-key-face]")
    ).to_have_count(1)


def go_to_questions(page: Page) -> None:
    """Open Questions by Go to Questions (`g` then `Q`), the route every runtime shares,
    as `go_to_threads` opens Threads."""
    page.evaluate("() => document.activeElement?.blur()")
    page.keyboard.press("g")
    page.keyboard.press("Shift+q")
    expect(page.locator(panel_view("work-list"))).to_be_visible()


def questions(page: Page) -> None:
    """Questions, opened from the floating panel."""
    go_to_questions(page)


def questions_question(page: Page) -> None:
    """Questions opened on the card of a question the agent asked in a thread with
    `--question`, its whole words over the card's Reply."""
    question = (
        "Can you review the change or name a reviewer, then merge it after checking "
        "the build?"
    )
    as_agent(
        "thread",
        "create",
        "--title",
        "The build",
        "--element",
        "plan-context",
        "--text",
        question,
        "--question",
    )
    page.reload()
    wait_until_ready(page, PageClient(served_page.get().address).state())
    questions(page)
    page.locator(".lf-fp-work-item", has_text=question).scroll_into_view_if_needed()


def questions_thread_choice(page: Page) -> None:
    """Questions opened on the card of a choice the agent asked in a thread, drawn
    nowhere else, the card focused so its options wear their digits."""
    as_agent(
        "thread",
        "create",
        "--title",
        "Pull request timing",
        "--element",
        "plan-context",
        "--text",
        "Open the pull request now, or hold it?\n\n"
        '<lf-options id="pr-timing">\n'
        '<lf-option id="pr-now" label="Open it now"><strong>Open it now</strong></lf-option>\n'
        '<lf-option id="pr-hold" label="Hold it"><strong>Hold it</strong></lf-option>\n'
        "</lf-options>",
    )
    page.reload()
    wait_until_ready(page, PageClient(served_page.get().address).state())
    questions(page)
    card = page.locator('.lf-fp-work-item[data-lf-question-id="widget:pr-timing"]')
    card.scroll_into_view_if_needed()
    card.focus()


def questions_choice(page: Page) -> None:
    """A described choice card in Questions, before answering."""
    questions(page)
    card = page.locator(
        '.lf-fp-work-item[data-lf-question-id="widget:decision-dedupe"]'
    )
    card.scroll_into_view_if_needed()


def questions_choice_answered(page: Page) -> None:
    """The result and Undo replacing a described choice on its retained card."""
    questions_choice(page)
    card = page.locator(
        '.lf-fp-work-item[data-lf-question-id="widget:decision-dedupe"]'
    )
    card.locator(".lf-fp-answer").first.click()
    expect(card.locator(".lf-fp-said")).to_contain_text("Answered:")


def questions_long_answer_held(page: Page) -> None:
    """A card's answer too long for a phone's line, held to one line beside its Undo."""
    questions(page)
    card = page.locator(
        '.lf-fp-work-item[data-lf-question-id="widget:cu-nextest-choice"]'
    )
    card.scroll_into_view_if_needed()
    card.locator(".lf-fp-answer", has_text="Ask Tomasz").click()
    expect(card.locator(".lf-fp-said")).to_contain_text("Answered:")


def tasks(page: Page) -> None:
    """The tabbed view turned to Tasks."""
    questions(page)
    panel_tab(page, "Tasks").click()
    expect(page.locator(panel_view("work-list"))).to_be_visible()


def tasks_running(page: Page) -> None:
    """The agent's tab with two items in hand, each under the line its running step
    wrote, one long enough to be cut short on a phone, and a task up next that has
    written none."""
    served = served_page.get()

    def task(title: str) -> str:
        made = served.leaf(
            "task", "create", str(served.directory), "page", "--title", title
        )
        return json.loads(made.stdout.strip().splitlines()[-1])["id"]

    client = watched()
    fixing = task("Fix the repeated option cards")
    task("Check the rollout")
    asked = client.post(
        {
            "kind": "comment",
            "attempt": "stills-tasks-running",
            "text": "Can you tidy the README before the release?",
        }
    )
    as_agent(
        "task",
        "status",
        fixing,
        "running",
        "--text",
        "Scoring the draft against main on the ask cases, three runs of each variant",
    )
    as_agent(
        "task",
        "status",
        asked["id"],
        "running",
        "--text",
        "Cutting the install section",
    )
    wait_until_ready(page, client.state())
    tasks(page)


# Wait leases a state holds for as long as this process runs, so its page reads held.
_watching: list = []

ASKED_README = "Can you tidy the README before the release?"


def watched() -> PageClient:
    """The served page, held by this process's wait lease. Only a page something holds
    reads a start as standing (`activity.canonical_activity`), and the served page has
    no session."""
    from leaf.base.leases import take_wait_lease, waiter_lease_path

    served = served_page.get()
    lease_path = waiter_lease_path(served.directory, None)
    assert lease_path is not None
    lease = take_wait_lease(lease_path)
    assert lease
    _watching.append(lease)
    return PageClient(served.address)


def on_it_aged(page: Page) -> None:
    """The page 40 minutes after the agent said it was on an item."""
    clock_at(page, datetime.now().astimezone() + timedelta(minutes=40))


def agent_on_a_comment(page: Page) -> None:
    """A comment the user posts on a watched page, which the agent starts and then
    restates, so its line is the agent's newest word."""
    client = watched()
    asked = client.post(
        {"kind": "comment", "attempt": "stills-on-it-comment-1", "text": ASKED_README}
    )
    for line in ("Reading the README", "Cutting the install section"):
        as_agent("task", "status", asked["id"], "running", "--text", line)
    wait_until_ready(page, client.state(), through="state")


def thread_on_it(page: Page) -> None:
    """A comment the agent is on, opened from Threads 40 minutes after it last said so:
    the agent's line under it says its newest word with its time, and the comment's On
    it, beside that, says no age of its own."""
    agent_on_a_comment(page)
    threads_in_panel.choose(page)
    go_to_threads(page)
    page.locator(".lf-fp-thread", has_text=ASKED_README).click()
    expect(page.locator(f"{panel_view('thread')} .lf-msg").first).to_be_visible()
    on_it_aged(page)


def thread_task_on_it(page: Page) -> None:
    """The agent's answer in a thread, which opened a task it has running and has since
    restated, 40 minutes on: the task's line under the answer says the agent's newest
    word, with its time."""
    client = watched()
    served = served_page.get()
    replied = served.leaf(
        "thread",
        "reply",
        str(served.directory),
        "7b3e0a41",
        "--text",
        "Rerunning the stall test before the release.",
        "--task",
        "Rerun the stall test",
        "--running",
        "Forcing 500 stalls on the patched build",
    )
    task = json.loads(replied.stdout.strip().splitlines()[-1])["id"]
    as_agent("task", "status", task, "running", "--text", "Comparing the stall counts")
    wait_until_ready(page, client.state(), through="state")
    open_thread(page, "7b3e0a41")
    on_it_aged(page)


def threads_on_it(page: Page) -> None:
    """Threads 40 minutes after the agent said it was on a comment: the thread's row
    says On it with that age, as a resolved row gives when it was resolved."""
    agent_on_a_comment(page)
    go_to_threads(page)
    on_it_aged(page)


def threads_scrolled(page: Page) -> None:
    """Threads scrolled in a short window, with Open's band stuck over its rows."""
    go_to_threads(page)
    page.locator(panel_view("threads")).evaluate("view => { view.scrollTop = 36; }")
    settle(page)


def threads_drafts(page: Page) -> None:
    """Threads while the user has left comments on two passages and a reply unsent:
    Drafts lists each by its words and what it is about, over the threads."""
    field = page.locator(".lf-response-control")
    page.locator("#off-lede").click(modifiers=["Alt"])
    expect(field).to_be_focused()
    page.keyboard.type("Lead with the decision, then the evidence.")
    page.locator("#off-facts").click(modifiers=["Alt"])
    expect(field).to_be_focused()
    page.keyboard.type("Cite the telemetry window here.")
    page.keyboard.press("Escape")
    page.locator('[data-lf-margin-for="off-t-resync"] .lf-margin-marker').click()
    reply = page.locator(".lf-margin-preview .lf-page-thread leaf-text")
    expect(reply).to_be_focused()
    page.keyboard.type("And the support macro, before Friday.")
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    go_to_threads(page)
    settle(page)


def threads_returning(page: Page) -> None:
    """Threads as the user reads it while the agent's reply reopens a resolved thread,
    whose open row would lead the list, and the agent starts a thread on the page."""
    returning = "7b3e0a41"
    as_agent("thread", "resolve", returning)
    # Threads opens on the resolve, which the list would otherwise hold as news.
    wait_until_ready(page, PageClient(served_page.get().address).state())
    go_to_threads(page)
    count = page.locator(".lf-fp-filters button", has_text="Threads").locator(
        ".lf-fp-count"
    )
    opened = int(count.inner_text())
    as_agent(
        "thread",
        "reply",
        returning,
        "--text",
        "The resend covers a cold start too.",
    )
    as_agent(
        "thread",
        "create",
        "--title",
        "Beta notes",
        "--text",
        "Should the beta notes mention the resend?",
    )
    expect(count).to_have_text(str(opened + 2))
    settle(page)


def call_tree(page: Page) -> None:
    """The CallDiff root and its unchanged landmarks beside added and removed calls."""
    page.get_by_role("tab", name="CallDiff", exact=True).click()
    widget = page.locator("#pr-call-diagram")
    widget.scroll_into_view_if_needed()
    widget.get_by_role("link").first.focus()


def diagram_flow(page: Page) -> None:
    """The unified-diff flow with its authored added and removed node colors."""
    page.locator("#pr-flow-diagram").scroll_into_view_if_needed()


def diagram_shape_comment(page: Page) -> None:
    """A comment on one named diagram box, rather than the whole drawing."""
    diagram_flow(page)
    page.locator('#pr-flow-diagram g[data-id="Unified"]').click(modifiers=["Alt"])
    expect(page.locator("#lf-anchored-comment-box-quote")).to_have_text(
        "§ diagram · + unified diff"
    )


def search_for(page: Page, words: str) -> None:
    """Search the page for `words`, which it holds, and wait for their count."""
    page.keyboard.press("Tab")
    page.keyboard.press("/")
    page.get_by_role("searchbox", name="Search page text").fill(words)
    expect(page.locator(".lf-page-search-status")).to_have_text(
        re.compile(r"[1-9]\d* of \d+")
    )


def page_search(page: Page) -> None:
    """A focused page query and its match count inside the search frame."""
    search_for(page, "notebooks")


def toc_map_search(page: Page) -> None:
    """Page search over a reading-column document with its gutter contents map showing
    matching sections and the active match's stretch."""
    search_for(page, "policy")


def tabs_side_search(page: Page) -> None:
    """Page search over a grouped side-list tab queue, marking matching and active
    tabs beside their Questions indicators."""
    search_for(page, "alert")
    page.wait_for_selector("[data-lf-tab-mark]")


def parts_search(page: Page) -> None:
    """Page search over a multi-part document, marking matching parts and nested tabs."""
    search_for(page, "check")
    page.wait_for_selector("[data-lf-tab-mark]")


def accepted_page_search(page: Page) -> None:
    """The current match remains named after Return accepts the query."""
    page_search(page)
    page.keyboard.press("Enter")
    expect(page.get_by_role("searchbox", name="Search page text")).not_to_be_visible()


def selected_passage_responses(page: Page) -> None:
    """Other responses beside a comment on a selected search match."""
    page_search(page)
    page.keyboard.press("Enter")
    expect(page.get_by_role("searchbox", name="Search page text")).not_to_be_visible()
    page.keyboard.press("c")
    page.keyboard.press("Tab")
    page.keyboard.press("e")
    expect(page.get_by_role("button", name="Suggest", exact=True)).to_be_visible()


def command_reference(page: Page) -> None:
    """The command reference, its sections at rest."""
    page.keyboard.press("Tab")
    page.keyboard.press("?")
    expect(page.locator(".lf-command-reference[open]")).to_be_visible()


def command_reference_search(page: Page) -> None:
    """Help's focused query above its filtered command results."""
    command_reference(page)
    page.get_by_role("combobox", name="Search commands").fill("comment")


def command_reference_scrolled(page: Page) -> None:
    """The command reference scrolled into a section, whose band stands stuck."""
    command_reference(page)
    page.locator(".lf-command-reference-results").evaluate(
        "list => { list.scrollTop = 420; }"
    )
    settle(page)


def page_map(page: Page) -> None:
    """The Page Map over a plan's threads, questions and controls: its title, its
    groups' headings and its rows' ends."""
    page.keyboard.press("Tab")
    page.keyboard.press("g")
    page.keyboard.press("Shift+P")
    expect(page.locator(".lf-page-map-dialog[open]")).to_be_visible()


def page_map_scrolled(page: Page) -> None:
    """The Page Map scrolled into a group, whose band stands stuck."""
    page_map(page)
    page.locator(".lf-page-map-list").evaluate("list => { list.scrollTop = 100; }")
    settle(page)


def retained_quote(page: Page) -> None:
    """A thread whose passage the page no longer holds, opened in its sample's
    floating panel, where its retained quotation reads once the panel draws one."""
    page.locator('#bg-gallery-tabs [role="tab"]').get_by_text(
        "Threads", exact=True
    ).click()
    sample = page.locator("#bg-retained-quote-sample")
    sample.scroll_into_view_if_needed()
    # Its page's body is inert until the page starts, and each attempt Playwright's
    # click retries on it scrolls with another alignment, so the press waits for it.
    expect(sample).to_have_attribute("data-lf-load-state", "ready")
    child = sample.frame_locator("iframe")
    go_to_threads(page, child)
    child.locator('.lf-fp-thread[data-lf-key="bg-retained-quote-thread"]').click()
    expect(child.locator(f"{panel_view('thread')} .lf-msg").first).to_be_visible()


def retained_quote_full(page: Page) -> None:
    """The same original words opened locally. The label opens them from the quote's
    first paint, before the view has finished arriving; the click waits until the reply
    has been read where it stood, as a reader's would, since opening the quote at once
    pushes the reply out of view unread and offers Next unread."""
    retained_quote(page)
    child = page.locator("#bg-retained-quote-sample").frame_locator("iframe")
    expect(child.locator(f"{panel_view('thread')} .lf-msg-new")).to_have_count(0)
    full = child.locator(".lf-quote-label").get_by_role("button")
    full.click()
    expect(full).to_have_attribute("aria-expanded", "true")


def progress_messages(page: Page) -> None:
    """The answer with the checks it ended gone, in the floating panel's view of the
    thread."""
    open_thread(page, "bg-progress-question")


def screenshot_comparison(page: Page) -> None:
    """Reach the comparison rail's standalone endpoint controls."""
    page.get_by_role("tab", name="Page & layout", exact=True).click()
    # Anchor the unchanged guide, so a taller rail does not recenter the entire capture.
    page.locator("#bg-shot-guide").scroll_into_view_if_needed()


def screenshot_pair(page: Page) -> None:
    """Show both images inside the comparison's shared allocation."""
    screenshot_comparison(page)
    shot = page.locator("#bg-shot")
    shot.locator(".lf-shot-views").get_by_text("Pair", exact=True).click()
    shot.locator(".lf-shot-toolbar").evaluate(
        "node => node.scrollIntoView({block: 'start'})"
    )


def screenshot_slider_before(page: Page) -> None:
    """One source fills the slider while change outlines locate its evidence."""
    screenshot_comparison(page)
    shot = page.locator("#bg-shot")
    shot.locator(".lf-shot-views").get_by_text("Slider", exact=True).click()
    divider = shot.get_by_role("slider")
    divider.focus()
    page.keyboard.press("End")
    shot.get_by_role("button", name="Image options").click()
    shot.get_by_role("checkbox", name="Outline changes", exact=True).check()
    shot.locator(".lf-shotdiff > span").first.wait_for()
    page.keyboard.press("Escape")
    shot.scroll_into_view_if_needed()


def screenshot_pixels(page: Page) -> None:
    """Pixel evidence occupies the image frame without a separate legend row."""
    screenshot_comparison(page)
    shot = page.locator("#bg-shot")
    shot.locator(".lf-shot-views").get_by_text("Pixels", exact=True).click()


def screenshot_views_keyboard(page: Page) -> None:
    """The comparison's chosen view holding keyboard focus."""
    screenshot_comparison(page)
    page.locator("#bg-shot .lf-shot-views").get_by_text("Pair", exact=True).evaluate(
        "node => node.focus({focusVisible: true})"
    )
    page.keyboard.press("Shift")  # keyboard modality, which Chromium's focus reads


def page_disclosure(page: Page) -> None:
    """A disclosure the page's author wrote, shut, under the browser's own marker."""
    page.locator("#incident-cause-key").scroll_into_view_if_needed()


def dial_depth(page: Page, word: str) -> Locator:
    """The detail dial's depth `word` names, a radio whose name also gives the minutes
    the depth takes to read, as "Skim 1 min"."""
    return page.locator("lf-dial").get_by_role("radio", name=word)


def dial_keyboard(page: Page) -> None:
    """The detail dial's chosen depth holding keyboard focus."""
    dial_depth(page, "Read").evaluate("node => node.focus({focusVisible: true})")
    page.keyboard.press("Shift")  # keyboard modality, which Chromium's focus reads


def screenshot_view_hover(page: Page) -> None:
    """An unchosen view under the pointer, beside the chosen one."""
    screenshot_comparison(page)
    page.locator("#bg-shot .lf-shot-views").get_by_text("Slider", exact=True).hover()


def dial_press(page: Page) -> None:
    """An unchosen depth held down under the pointer, before it is chosen, with the
    depths' pages hanging."""
    dial_depth(page, "Skim").hover()
    page.locator(".lf-dial-hang-panel[data-lf-open]").wait_for(state="attached")
    page.mouse.down()


def screenshot_options(page: Page) -> None:
    """Image options keep the pixel color key beside the scale choices."""
    screenshot_comparison(page)
    shot = page.locator("#bg-shot")
    shot.locator(".lf-shot-scale").click()
    # Opening a popover may reveal a taller Pair differently from Slider.
    shot.locator(".lf-shot-toolbar").evaluate(
        "node => node.scrollIntoView({block: 'start'})"
    )
    shot.scroll_into_view_if_needed()


def screenshot_startup(page: Page) -> None:
    """The section holding a shot, at the top of the window, before the shot's module
    draws it."""
    page.locator("#rn-console-section").evaluate(
        "node => node.scrollIntoView({block: 'start'})"
    )


def options_startup(page: Page) -> None:
    """A question's titled options at the top of the window before their module adds
    their Add cell, whose place a reserve holds at the group's foot."""
    page.locator("#rn-publication-decision").evaluate(
        "node => node.scrollIntoView({block: 'start'})"
    )


def image_in_page(page: Page) -> None:
    """An authored image in the reading flow, before its viewer opens."""
    page.get_by_role("tab", name="Threads", exact=True).click()
    page.locator("#bg-image-viewer").scroll_into_view_if_needed()


def thread_picture(page: Page) -> None:
    """The gallery's pasted screenshot, a white page, in its message in the panel."""
    open_thread(page, "2be2443f0bb6cc49fc86b52f340e6073")
    picture = page.locator(f"{panel_view('thread')} .lf-message-media img").first
    picture.evaluate("image => image.decode()")
    picture.scroll_into_view_if_needed()


def image_viewer(page: Page) -> None:
    """Inspect the gallery's pasted screenshot through the shared image viewer."""
    open_thread(page, "2be2443f0bb6cc49fc86b52f340e6073")
    page.locator(f"{panel_view('thread')} .lf-media-open").first.click()
    page.get_by_role("dialog", name="Image viewer").wait_for(state="visible")


def image_steps(page: Page) -> None:
    """A capture of the gallery's table open in the image viewer, whose head steps
    through the page's images."""
    page.get_by_role("tab", name="Page & layout", exact=True).click()
    page.locator("#bg-capture-docs-reviewed").click()
    page.locator("#lf-media-viewer img.pswp__img").wait_for(state="visible")


def panel_by_keyboard(page: Page) -> None:
    """Threads, opened by Go to Threads, with keyboard focus on its first row."""
    page.keyboard.press("g")
    page.keyboard.press("Shift+t")
    page.wait_for_function(
        "selector => document.activeElement?.matches(selector)",
        arg=f"{panel_view('threads')} .lf-fp-thread",
    )


def anchored_comment_box_resting(page: Page) -> None:
    """An empty anchored comment opened by selecting a passage, without focus."""
    coarse = page.evaluate("matchMedia('(pointer: coarse)').matches")
    if coarse:
        unfold_row(page)
    box = page.locator("#triage-lede").bounding_box()
    assert box is not None
    y = box["y"] + 10
    page.mouse.move(box["x"] + 2, y)
    page.mouse.down()
    page.mouse.move(box["x"] + 200, y, steps=8)
    page.mouse.up()
    # Under a finger a selection is offered in the floating panel's field, which quotes
    # it, rather than raising a field beside it. It arrives on a later frame, so the
    # pointer decides, not whether it is there yet.
    if coarse:
        page.locator('.lf-fp-field leaf-text[data-lf-says="selection"]').click()


def anchored_comment_box_empty(page: Page) -> None:
    """An empty comment on a passage selected by pointer, with its field focused."""
    anchored_comment_box_resting(page)
    page.locator(".lf-response-control").click()
    page.locator(".lf-anchored-comment-box-draft leaf-text").focus()


def anchored_comment_box(page: Page) -> None:
    """A comment being typed on a passage selected by pointer."""
    anchored_comment_box_empty(page)
    page.keyboard.insert_text("A comment being drafted on the selected words")


def page_comment_empty(page: Page) -> None:
    """The floating panel's empty field, focused by `c` for a page comment, and its
    trailing action."""
    page.keyboard.press("c")
    expect(page.locator(".lf-fp-field leaf-text")).to_be_focused()


def page_comment_resting(page: Page) -> None:
    """The panel field's resting frame and the status it says after tabbing out."""
    page_comment_empty(page)
    page.keyboard.press("Tab")
    page.keyboard.press("Tab")
    page.wait_for_function(
        "() => !document.querySelector('.lf-fp-field').matches(':focus-within')"
    )


def anchored_comment_box_caret_motion(page: Page) -> None:
    """A line-end caret in the last frame of the comment box's growth."""
    anchored_comment_box_empty(page)
    settle(page)
    page.evaluate("""() => {
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...args) {
        const motion = animate.apply(this, args);
        if (motion.timeline === document.timeline) {
          motion.pause();
          motion.currentTime = Number(motion.effect.getTiming().duration) - 0.01;
        }
        return motion;
      };
    }""")
    page.keyboard.insert_text(
        "it's not really a feed as much as a list? I see a feed as"
    )


def anchored_comment_box_space(page: Page) -> None:
    """A narrow comment ending in a space, beside Send."""
    anchored_comment_box(page)
    page.keyboard.press("ControlOrMeta+a")
    page.keyboard.insert_text("this is a nice feature; is it in leaf, or you")
    page.keyboard.press("Space")


# A draft of two paragraphs whose lines run past the anchored comment box's width, so every field
# shows how its words wrap beside the action in its corner, on the lines above the last
# as well as the last.
LONG_DRAFT = (
    "next phase: could we integrate the status ontology & workflow into our tasks "
    "concept? So when the agent is working on something, they're working on a task?"
    "\n\nwhat else do we need to move around for that to work?"
)


def anchored_comment_box_send_focused(page: Page) -> None:
    """The same comment with the keyboard on its Send. Firefox draws focus a script
    places after a Tab without the keyboard's ring, so the focus asks for it."""
    anchored_comment_box(page)
    keyboard_modality(page)
    send = page.locator(".lf-anchored-comment-box-draft .lf-compose-submit")
    send.evaluate("node => node.focus({focusVisible: true})")
    expect(
        page.locator(".lf-anchored-comment-box-draft .lf-compose-submit:focus-visible")
    ).to_have_count(1)


def anchored_comment_box_long(page: Page) -> None:
    """A comment of two wrapped paragraphs being typed on a selected passage."""
    anchored_comment_box(page)
    page.keyboard.press("ControlOrMeta+a")
    page.keyboard.insert_text(LONG_DRAFT)


def anchored_comment_box_error(page: Page) -> None:
    """A comment being typed on a selected passage, with an error about its box standing
    over its words."""
    anchored_comment_box_long(page)
    error_about(page, ".lf-anchored-comment-box")


def anchored_comment_box_scrolling(page: Page) -> None:
    """A floating draft that fills its available height and scrolls its words."""
    anchored_comment_box_empty(page)
    page.keyboard.insert_text((LONG_DRAFT + "\n\n") * 8)
    page.wait_for_function("""() => {
      const field = document.querySelector('.lf-response-control');
      return field.scrollHeight > field.clientHeight;
    }""")
    page.locator(".lf-response-control").hover()


def anchored_comment_box_sent(page: Page) -> None:
    """That comment just sent: its card shares the draft's text column and wrapping."""
    anchored_comment_box_long(page)
    if page.evaluate("matchMedia('(pointer: coarse)').matches"):
        page.locator(".lf-anchored-comment-box").get_by_role(
            "button", name="Comment", exact=True
        ).tap()
    else:
        page.keyboard.press("Enter")
    page.locator(".lf-margin-preview").wait_for()
    page.wait_for_function(
        "() => !document.querySelector('.lf-margin-preview [aria-busy=\"true\"]')"
    )
    page.mouse.move(0, 0)


def anchored_comment_box_sent_zoomed(page: Page) -> None:
    """A short sent comment at fractional zoom keeps its one line."""
    page.evaluate("document.documentElement.style.zoom = '1.1'")
    page.locator("#plan-lede").click(click_count=3)
    page.locator(".lf-response-control").click()
    page.keyboard.insert_text(
        "better; is there a way of shortening? or maybe we just remove it??"
    )
    page.keyboard.press("Enter")
    page.locator(".lf-margin-preview").wait_for()
    page.wait_for_function(
        "() => !document.querySelector('.lf-margin-preview [aria-busy=\"true\"]')"
    )
    page.mouse.move(0, 0)


def card_reply_long(page: Page) -> None:
    """The first margin card with a reply of two wrapped paragraphs being typed."""
    card_by_keyboard(page)
    page.keyboard.press("Enter")
    page.wait_for_function(
        "() => document.activeElement?.matches('.lf-margin-preview leaf-text')"
    )
    page.keyboard.insert_text(LONG_DRAFT)


def panel_reply_long(page: Page) -> None:
    """The last open thread, opened from Threads in the floating panel by a user who
    chose the panel for threads, with a reply of two wrapped paragraphs in the panel's
    field, its reply box."""
    threads_in_panel.choose(page)
    go_to_threads(page)
    page.locator(".lf-fp-thread:not([data-lf-resolved])").last.click()
    expect(page.locator(panel_view("thread"))).to_be_visible()
    page.locator(".lf-fp-field leaf-text").click()
    page.keyboard.insert_text(LONG_DRAFT)


def page_comment_long(page: Page) -> None:
    """The floating panel's field with a page comment of two wrapped paragraphs."""
    page.locator(".lf-fp-field leaf-text").click()
    page.keyboard.insert_text(LONG_DRAFT)


def page_comment_send_shown(page: Page) -> None:
    """The floating panel's field with a page comment whose last line runs under Send's
    corner, and the pointer resting on Send, which stands over the words."""
    field = page.locator(".lf-fp-field leaf-text")
    field.click()
    for word in LONG_DRAFT.split():
        page.keyboard.insert_text(f"{word} ")
        rendered(page)
        if field.evaluate("(node) => node.matches(':state(corner-taken)')"):
            break
    else:
        raise AssertionError("the draft never reached Send's corner")
    box = page.locator(".lf-fp-field .lf-compose-submit").bounding_box()
    assert box is not None
    x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    page.mouse.move(x, y)
    expect(page.locator(".lf-fp-field .lf-compose-field")).to_have_attribute(
        "data-lf-send-armed", ""
    )
    # Armed, Send takes the pointer, which the hover reaches at the hand's next move,
    # and the pointer resting there reads Send's tooltip.
    page.mouse.move(x + 1, y)
    rest_past_dwell(page)


def error_about(page: Page, box: str) -> None:
    """An error about the anchored comment box `box` names, standing over its words: an error about
    the draft its field writes."""
    raised_errors.raise_about(
        page.locator(f"{box} leaf-text"),
        "Draft kept; can't be edited here",
    )
    expect(page.locator(f"{box} .lf-compose-error")).to_be_visible()


def page_comment_error(page: Page) -> None:
    """The floating panel's field holding the caret, with an error about it standing
    over its words."""
    page_comment_long(page)
    error_about(page, ".lf-fp-field")


def card_reply_error(page: Page) -> None:
    """The first margin card's reply box holding the caret, with an error about it
    standing over its words."""
    card_reply_long(page)
    error_about(page, ".lf-margin-preview .lf-thread-reply")


def option_long(page: Page) -> None:
    """An answer in the user's own words, typed long enough to wrap beside its Send."""
    field = page.locator(".lf-options-write leaf-text").first
    field.scroll_into_view_if_needed()
    field.click()
    page.keyboard.insert_text(
        "Page the on-call owner only when the canary fails twice in a row, hold the "
        "rollout until they acknowledge, and send every single failed probe to the "
        "team channel instead, so the deploy trains stop paging anyone at all while "
        "a real outage still reaches a person within a couple of minutes"
    )


def option_own_words(page: Page) -> None:
    """A row of cards laid across, over an answer in the user's own words, long enough to
    wrap."""
    option_long(page)
    page.keyboard.press("Enter")
    expect(page.locator("#ar-canary-choice lf-option[data-lf-gen]")).to_have_count(1)
    settle(page)


def option_send_hover(page: Page) -> None:
    """The Send beside a one-line answer under a question's options, under a resting
    pointer whose preview names the press and its key."""
    cell = page.locator("#bg-choice .lf-options-write")
    cell.locator("leaf-text").click()
    page.keyboard.insert_text("Keep the current behavior")
    cell.locator(".lf-compose-submit").hover()
    rest_past_dwell(page)


def options_in_pane(page: Page) -> None:
    """An option list in a workspace pane, under the paragraphs it answers."""
    page.get_by_text("Checkout p99 latency", exact=True).click()
    page.locator("#ar-latency-decision > lf-options").scroll_into_view_if_needed()


def tally_after_an_answer(page: Page) -> None:
    """A queue's tally after Next question and one answer: the count down by one, the
    answered row's check above the open marks, and Next question's second question
    open."""
    next_question = page.locator("#ar-left .lf-tally-next")
    next_question.click()
    page.locator("#ar-canary-consecutive").click()
    expect(
        page.locator("#ar-left").get_by_text("8 left to answer", exact=True)
    ).to_be_visible()
    next_question.click()
    expect(page.locator("#ar-latency-decision")).to_be_focused()
    settle(page)


def card_grabbed(page: Page) -> None:
    """A board card grabbed by keyboard and carried one column left."""
    keyboard_modality(page)
    page.locator("#card-tz .lf-grip").focus()
    page.keyboard.press("Enter")
    page.keyboard.press("ArrowLeft")


def card_dragged(page: Page) -> None:
    """A board card dragged by its grip into the column left of it and held there: the
    column and a line mark where it would land, and its name follows the pointer."""
    grip = page.locator("#card-tz .lf-grip").bounding_box()
    blocking = page.locator("#col-blocking").bounding_box()
    assert grip and blocking
    page.mouse.move(grip["x"] + grip["width"] / 2, grip["y"] + grip["height"] / 2)
    page.mouse.down()
    page.mouse.move(
        blocking["x"] + blocking["width"] / 2,
        blocking["y"] + blocking["height"] - 8,
        steps=12,
    )
    expect(page.locator("#card-tz.lf-inhand")).to_be_visible()
    expect(page.locator("#col-blocking.lf-lands-in")).to_be_visible()


def activity_feed(page: Page) -> None:
    """A committed board move beside the published revision in the opened feed."""
    card_grabbed(page)
    page.keyboard.press("Enter")
    expect(page.locator("#col-blocking #card-tz")).to_be_visible()
    notice = page.locator("#triage-activity .lf-activity-news")
    expect(notice).to_contain_text("new")
    notice.click()
    expect(
        page.locator("#triage-activity .lf-activity-row").filter(has_text="moved")
    ).to_be_visible()
    page.locator("#triage-moves").scroll_into_view_if_needed()


def gloss_open(page: Page) -> None:
    """A gloss's card, pinned open by a press on its phrase."""
    page.get_by_role("tab", name="Page & layout", exact=True).click()
    gloss = page.locator("#bg-gloss")
    gloss.scroll_into_view_if_needed()
    gloss.click()
    expect(gloss.locator(".lf-gloss-popover")).to_be_visible()


def gallery_age(page: Page) -> None:
    """An age the page's markup writes, drawn in place of the time its author wrote."""
    page.get_by_role("tab", name="Page & layout", exact=True).click()
    page.locator("#bg-age").scroll_into_view_if_needed()


def brief_observed(page: Page) -> None:
    """The captured pull request's last line, the age a page's own widget draws of when
    its facts were observed."""
    page.locator("#pr-reviewed-request .pr-observed").scroll_into_view_if_needed()


def settled_option(page: Page) -> None:
    """A settled decision collapsed to its one line."""
    page.locator("#bg-outcome").scroll_into_view_if_needed()


def settled_option_hover(page: Page) -> None:
    """An expanded decision answers hover without lifting the card."""
    page.locator("#bg-outcome .lf-settled").click()
    page.locator("#bg-outcome-door").hover()
    settle(page)


def into_the_body(page: Page) -> None:
    """Two windows down the page, where what the page keeps in view, a contents map or a
    sticky aside, stands beside the body it scrolls past."""
    page.evaluate("() => scrollTo(0, 2 * innerHeight)")


def plan_caveat(page: Page) -> None:
    """The plan's note on invoices, visible between the prose of two steps."""
    page.locator("#plan-invoices").evaluate(
        "node => node.scrollIntoView({block: 'center'})"
    )


def code_note(page: Page) -> None:
    """The first code block with a note, the note in view."""
    page.locator("lf-code .lf-code-source lf-note").first.evaluate(
        "note => note.scrollIntoView({block: 'center'})"
    )


def frame_edges(page: Page) -> None:
    """The drawn row's parallel paragraphs, with their declared margins intact."""
    page.locator('#bg-gallery-tabs [role="tab"]').get_by_text(
        "Page & layout", exact=True
    ).click()
    settle(page)
    page.locator("#bg-frame-edges").evaluate(
        "el => el.scrollIntoView({block: 'start'})"
    )


def gallery_metrics(page: Page) -> None:
    """Headline values and charts, reached through the gallery's page tab."""
    page.get_by_role("tab", name="Page & layout", exact=True).click()
    page.locator("#bg-metrics-and-chart").scroll_into_view_if_needed()


def chart_preview(page: Page) -> None:
    """The gallery's line chart under a resting pointer by its second run: the ring on
    the baseline's point, its rule to the axis, and the preview above them saying the
    run, the series and the value (lf-chart.js). A runtime whose charts say no values
    shows the chart alone."""
    gallery_metrics(page)
    chart = page.locator("#bg-chart")
    chart.evaluate("el => el.scrollIntoView({block: 'center'})")
    run = chart.locator('[data-lf-plot="x-axis tick label"] text').get_by_text(
        "2", exact=True
    )
    value = chart.locator('[data-lf-plot="y-axis tick label"] text').get_by_text(
        "6", exact=True
    )
    x, y = run.bounding_box(), value.bounding_box()
    assert x is not None and y is not None
    at = (x["x"] + x["width"] / 2, y["y"] + y["height"] / 2)
    page.mouse.move(at[0] - 8, at[1])
    page.mouse.move(*at)
    rest_past_dwell(page)


def chart_point_aim(page: Page) -> None:
    """The point `chart_preview` reads under Alt: Leaf's aim on the mark round the
    chart's ring, which a click takes as the comment's point (lf-chart.js). A runtime
    whose charts take no comment on a point aims at the whole chart."""
    chart_preview(page)
    page.keyboard.down("Alt")
    settle(page)


def gallery_plans(page: Page) -> None:
    """Planned work beside observed history, using authored stable section identity."""
    page.get_by_role("tab", name="Page & layout", exact=True).click()
    page.locator("#bg-plans-and-history").scroll_into_view_if_needed()


def gallery_drawing(page: Page) -> None:
    """A drawing (`svg.lf-drawing`), with each of its text classes on its shapes."""
    page.get_by_role("tab", name="Page & layout", exact=True).click()
    page.locator("#bg-drawing-figure").scroll_into_view_if_needed()


def drawing_part_aim(page: Page) -> None:
    """Alt over a drawing's part drawn in a frame, which marks the frame alone and
    leaves the shapes inside it, its own part among them, as they are drawn."""
    gallery_drawing(page)
    frame = page.locator("#bg-drawing-after > .frame")
    # A bare stretch of the panel, clear of the shapes drawn on it.
    box = frame.bounding_box()
    assert box
    page.mouse.move(box["x"] + box["width"] * 0.55, box["y"] + box["height"] * 0.93)
    page.keyboard.down("Alt")
    expect(page.locator("#bg-drawing-figure [data-lf-aimed]")).to_have_count(1)
    settle(page)


def gallery_ask_figure(page: Page) -> None:
    """A question's group enclosing a chart, with its question at the window's top so
    the chart and every option either share the window or run past it."""
    page.get_by_role("tab", name="Page & layout", exact=True).click()
    settle(page)
    page.locator("#bg-across-ask").evaluate("el => el.scrollIntoView({block: 'start'})")


def theme_hierarchy(page: Page) -> None:
    """A neutral callout with open and closed support; exercise the closed row by key."""
    page.locator('#bg-gallery-tabs [role="tab"]').get_by_text(
        "Page & layout", exact=True
    ).click()
    settle(page)
    summary = page.locator("#bg-theme-support summary")
    for _ in range(12):
        page.keyboard.press("Tab")
        if summary.evaluate("el => el.matches(':focus')"):
            break
    else:
        raise AssertionError("Tab did not reach the supporting disclosure")
    page.keyboard.press("Enter")
    page.wait_for_function("() => document.querySelector('#bg-theme-support').open")
    page.keyboard.press("Enter")
    page.wait_for_function("() => !document.querySelector('#bg-theme-support').open")
    # The disclosure's closing queues a pass of the margin's layout, which writes the
    # scroll offset into each carrier's place. A pass that lands after the scroll below
    # writes the same places with the new offset, which the styles read as moved rows.
    settle(page)
    page.locator("#bg-theme-hierarchy").evaluate(
        "el => el.scrollIntoView({block: 'start'})"
    )


def wide_schedule(page: Page) -> None:
    """The gallery's explicitly allocated schedule, with its guide and caption."""
    page.locator('#bg-gallery-tabs [role="tab"]').get_by_text(
        "Page & layout", exact=True
    ).click()
    page.locator("#bg-margin-layer-figure").scroll_into_view_if_needed()
    settle(page)


def wide_passage(page: Page) -> None:
    """A selected passage in a wide block, with its comment field beside it."""
    page.locator('#bg-gallery-tabs [role="tab"]').get_by_text(
        "Threads", exact=True
    ).click()
    page.locator("#bg-wide-passage").evaluate(
        "el => el.scrollIntoView({block: 'center'})"
    )
    page.keyboard.press("/")
    page.keyboard.insert_text('"keep the active card"')
    page.keyboard.press("Enter")
    page.locator(".lf-response-control").wait_for(state="visible")


def multiline_passage(page: Page) -> None:
    """A passage beginning midline and ending on a line that starts further left."""
    page.locator('#bg-gallery-tabs [role="tab"]').get_by_text(
        "Threads", exact=True
    ).click()
    page.locator("#bg-wide-passage").evaluate(
        "el => el.scrollIntoView({block: 'center'})"
    )
    first, last = page.evaluate("""() => {
      const walker = document.createTreeWalker(
        document.querySelector('#bg-wide-passage code'), NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node; (node = walker.nextNode());) {
        if (node.data.includes('Keep')) range.setStart(node, node.data.indexOf('Keep'));
        if (node.data.includes('card')) range.setEnd(node, node.data.indexOf('card') + 4);
      }
      const fragments = [...range.getClientRects()].filter(r => r.width && r.height);
      return [fragments[0].toJSON(), fragments.at(-1).toJSON()];
    }""")
    page.mouse.move(first["left"] + 1, first["top"] + first["height"] / 2)
    page.mouse.down()
    page.mouse.move(last["right"] - 1, last["top"] + last["height"] / 2, steps=8)
    page.mouse.up()
    page.locator(".lf-response-control").wait_for(state="visible")


def code_copy_by_pointer(page: Page) -> None:
    """Code's corner control revealed by hovering its source."""
    code_note(page)
    page.locator("lf-code .lf-code-source").first.hover()


def code_copy_by_keyboard(page: Page) -> None:
    """Code's Copy, in the toolbar on its top border, focused from the keyboard."""
    code_note(page)
    # After `scrollIntoView`, Chromium's Tab continues from the view but Firefox's from
    # the top of the document, which scrolls the block away; Shift only marks the
    # keyboard as the latest input.
    page.keyboard.press("Shift")
    page.locator("lf-code").first.get_by_role("button", name="Copy code").focus()


def diff_author_notes(page: Page) -> None:
    """Author prose under old and new lines, beside horizontally scrolling source."""
    page.locator("#dfg-scroll").scroll_into_view_if_needed()


def diff_path_by_keyboard(page: Page) -> None:
    """A folded diff file's row under the keyboard."""
    path = "plugins/worktrunk/skills/worktrunk/reference/config.md"
    head = page.locator("#pr-exact-patch .lf-diff-head").filter(has_text=path)
    head.scroll_into_view_if_needed()
    head.focus()
    page.keyboard.press("Shift+Tab")
    page.keyboard.press("Tab")
    expect(head).to_be_focused()


def diff_source_by_pointer(page: Page) -> None:
    """A click stands on the gallery's scrolling source without a keyboard ring."""
    source = page.locator("#dfg-scroll code[data-code]")
    source.scroll_into_view_if_needed()
    source.click(position={"x": 150, "y": 10})
    expect(source).to_be_focused()
    page.mouse.move(0, 0)


def diff_source_by_keyboard(page: Page) -> None:
    """Tab returns to the source; its ring stays over shaded, scrolled rows."""
    diff_source_by_pointer(page)
    page.keyboard.press("Tab")
    page.keyboard.press("Shift+Tab")
    source = page.locator("#dfg-scroll code[data-code]")
    expect(source).to_be_focused()
    page.keyboard.press("ArrowRight")
    page.wait_for_function(
        "document.querySelector('#dfg-scroll code[data-code]').scrollLeft > 0"
    )


def diff_long_lines(page: Page) -> None:
    """The gallery's long-line patches at the top of the window: code that wraps, its
    later rows hanging past the line's indent, above code that scrolls."""
    page.locator("#dfg-wrap").evaluate("diff => diff.scrollIntoView({block: 'start'})")


def diff_file_reply(page: Page) -> None:
    """A reply to the first of two conversations under a collapsed diff file."""
    threads = page.frame_locator("#dfg-sample iframe").locator(
        "#dfg-patch .lf-page-thread"
    )
    expect(threads).to_have_count(2)
    field = text_field(threads.first, name="Reply", exact=True)
    field.click()
    page.keyboard.insert_text(
        "Keep the file conversations clear while this reply is drafted."
    )


def diff_moved_reply(page: Page) -> None:
    """The active reply after a widget moves its thread outlets outside its owner."""
    diff_file_reply(page)
    sample = page.frame_locator("#dfg-sample iframe")
    diff = sample.locator("#dfg-patch")
    state_drives.move_outlets(diff)
    expect(diff.locator(".lf-page-thread")).to_have_count(0)
    settle(page)


def diff_file_resolved_closed(page: Page) -> None:
    """Both conversations under a diff file resolved, their outlet as it folds them."""
    diff = page.frame_locator("#dfg-sample iframe").locator("#dfg-patch")
    resolve = diff.get_by_role("button", name="Resolve thread", exact=True)
    expect(resolve).to_have_count(2)
    for remaining in (1, 0):
        resolve.first.click()
        expect(resolve).to_have_count(remaining)
    page.mouse.move(0, 0)


def diff_file_resolved(page: Page) -> None:
    """Both conversations under a diff file resolved, and the outlet's one Resolved
    disclosure, which holds them, opened."""
    diff_file_resolved_closed(page)
    resolved = page.frame_locator("#dfg-sample iframe").locator(
        "#dfg-patch .lf-diff-thread-outlet details.lf-resolved-threads"
    )
    expect(resolved).to_have_count(1)
    resolved.locator(":scope > summary").click()
    expect(resolved).to_have_attribute("open", "")


def diff_line_threads(page: Page) -> None:
    """Two conversations under a diff's lines, one holding an answer long enough to
    wrap, standing as cards under their lines."""
    diff = page.locator("#dfg-lines")
    expect(diff.locator(".lf-page-thread")).to_have_count(2)
    diff.evaluate("diff => diff.scrollIntoView({block: 'start'})")
    page.mouse.move(0, 0)
    settle(page)


def diff_line_comment(page: Page) -> None:
    """A line's comment box opened from its number under the long conversation the line
    holds, a draft long enough to wrap typed in it: the box stands in the line's outlet
    under the card."""
    diff_line_threads(page)
    # Clear of the panel at the window's foot, which would keep the box from a seat
    # under it (annotations/composing/box-acts.js, `admits`).
    page.locator("#dfg-lines .lf-page-thread", has_text="nothing caps it").evaluate(
        "thread => scrollBy(0, thread.getBoundingClientRect().top - 120)"
    )
    scroll_settled(page)
    number = page.locator("#dfg-lines").get_by_role(
        "button", name="Comment on src/sync/retry.py · new line 16"
    )
    number.locator("..").hover()
    number.click()
    box = page.locator("#dfg-lines .lf-diff-thread-outlet .lf-response-control")
    expect(box).to_be_focused()
    page.keyboard.insert_text(LONG_DRAFT)
    page.mouse.move(0, 0)
    settle(page)


def diff_line_thread_walked(page: Page) -> None:
    """The long line conversation reached by Next thread (`t`), which rings its card
    and brackets its line."""
    diff_line_threads(page)
    page.locator("#dfg-lines-guide").click()
    # Park the pointer: the walk scrolls the card's first message head to end where the
    # click left it, and on that edge Chromium's hover and `elementFromPoint` round the
    # pointer into different boxes, which `settle` waits forever to see agree.
    page.mouse.move(0, 0)
    thread = page.locator("#dfg-lines .lf-page-thread", has_text="nothing caps it")
    for _ in range(3):
        page.keyboard.press("t")
        if thread.evaluate("t => t.matches(':focus-visible')"):
            break
    expect(page.locator("#dfg-lines .lf-page-thread:focus-visible")).to_have_count(1)
    settle(page)


def diff_line_anchored_comment_box(page: Page) -> None:
    """A line's thread control, number and shared anchored comment box in one reading."""
    diff = page.locator("#pr-exact-patch")
    head = diff.locator("summary").first
    head.scroll_into_view_if_needed()
    head.click()
    comment = diff.locator(".lf-diff-line-comment").first
    comment.locator("..").hover()
    comment.click()
    expect(diff.locator(".lf-response-control")).to_be_visible()


def code_source_by_touch(page: Page) -> None:
    """Code stood on by touch, its corner Copy shown by the tap."""
    code_note(page)
    page.locator("lf-code .lf-code-source").first.tap(position={"x": 60, "y": 20})


def pane_focused(page: Page) -> None:
    """A workspace pane's body focused by keyboard: a pane standing flush with the
    workspace's own scrollport, which clipped a ring drawn outside the body."""
    page.keyboard.press("Tab")
    page.locator("#sort-source").focus()


def over_note_cut_by_pane(page: Page) -> None:
    """The pointer over the source note, whose top the source pane has scrolled out of
    view."""
    page.locator("#sort-source").evaluate(
        """source => {
          const note = document.getElementById('sort-source-note');
          source.scrollTop += note.getBoundingClientRect().top
            - source.getBoundingClientRect().top + 24;
        }"""
    )
    box = page.locator("#sort-source").bounding_box()
    assert box is not None
    page.mouse.move(box["x"] + 120, box["y"] + 20)


def aim_cut_by_pane(page: Page) -> None:
    """The aim over a paragraph whose top a workspace pane has scrolled out of view:
    the pane cuts the aim where it cuts the paragraph."""
    over_note_cut_by_pane(page)
    page.keyboard.down("Alt")
    page.wait_for_function(
        "() => document.getElementById('sort-source-note')?.hasAttribute('data-lf-aimed')"
    )


def design_label_cut_by_pane(page: Page) -> None:
    """Design mode's name under the pointer, over a paragraph whose top a workspace pane
    has scrolled out of view: the name stands inside the corner of what shows, and the
    pane cuts it where it cuts the paragraph."""
    over_note_cut_by_pane(page)
    page.keyboard.press("l")
    expect(page.locator(".lf-inspect")).to_contain_text("sort-source-note")


def agent_at_work(page: Page) -> None:
    """The agent at work on the user's comment on the plan's result, so the work's bar
    stands beside that paragraph and the comment's marks stand on its words."""
    client = watched()
    asked = client.post(
        {
            "kind": "comment",
            "attempt": "stills-marks-at-work",
            "text": "Can this say which services?",
            "anchor": {
                "element": "plan-result",
                "quote": "the other services we use",
            },
        }
    )
    as_agent(
        "task",
        "status",
        asked["id"],
        "running",
        "--text",
        "Naming the services",
    )
    wait_until_ready(page, client.state(), through="state")
    page.locator(".lf-at-work-bar").wait_for()


def plan_marks(page: Page) -> None:
    """Leaf's marks on the page's blocks meeting one another: the agent's bar at work on
    a paragraph the user aims at with Alt, which holds their comment; the changes since
    the earlier version barred in the margin; and the keyboard on the changed status
    line's Change entry, which traces that line. The agent's bars stand in one lane
    clear of the user's marks (features/margin-bars.js). Comparing is a page mode, which
    puts Versions away as it starts and ends on Escape (dom/page-modes.js)."""
    agent_at_work(page)
    versions_menu(page)
    page.keyboard.press("v")
    page.locator(".lf-change-bar").first.wait_for()
    keyboard_modality(page)
    page.locator('[data-lf-margin-for="plan-status"] .lf-margin-marker').focus()
    page.locator("#plan-top").evaluate(
        "top => top.scrollIntoView({block: 'start', behavior: 'instant'})"
    )
    box = page.locator("#plan-result").bounding_box()
    assert box is not None
    page.mouse.move(box["x"] + 60, box["y"] + box["height"] - 10)
    page.keyboard.down("Alt")
    page.wait_for_function(
        "() => document.getElementById('plan-result')?.hasAttribute('data-lf-aimed')"
    )


def plan_marks_draft(page: Page) -> None:
    """The user's draft comment on a passage, washed in their ink, in the paragraph
    above the one the agent's bar stands at work beside."""
    agent_at_work(page)
    box = page.locator("#plan-current").bounding_box()
    assert box is not None
    page.mouse.move(box["x"] + 2, box["y"] + 10)
    page.mouse.down()
    page.mouse.move(box["x"] + 200, box["y"] + 10, steps=8)
    page.mouse.up()
    page.locator(".lf-response-control").click()
    page.keyboard.insert_text("Say what this rests on")


def breakout_captions_scrolled(page: Page) -> None:
    """Keep the captions visible after scrolling both tables to their far ends."""
    page.locator("table").evaluate_all("""tables => tables.forEach(table => {
      table.scrollLeft = table.dir === 'rtl' ? -table.scrollWidth : table.scrollWidth;
    })""")
    settle(page)


def table_scrolled_sideways(page: Page) -> None:
    """A table whose rows open with their names, scrolled to its far end on a phone.
    Firefox wraps the table's last column narrower, so the table fits a phone's window
    there, and once the scroll has settled the state says it has no far end."""
    page.locator("#security-deep-record > summary").click()
    table = page.locator("#security-vendor-table")
    table.evaluate(
        """table => {
          table.scrollIntoView({block: 'center'});
          table.scrollLeft = table.scrollWidth;
        }"""
    )
    scroll_settled(page, "#security-vendor-table", axis="x")
    if not table.evaluate("table => table.hasAttribute('data-lf-more-before')"):
        raise AssertionError(
            "the table fits this window, so it has no far end to scroll to"
        )


def element_thread(page: Page) -> None:
    """An element holding a thread, in view, with nothing indicating it."""
    page.locator("#off-t-vendor").evaluate("el => el.scrollIntoView({block: 'center'})")


def ship_tasks(page: Page) -> None:
    """The ship review's task list, each task's status beside its title."""
    page.locator("#off-readiness").evaluate(
        "el => el.scrollIntoView({block: 'center'})"
    )


def ship_answered(page: Page) -> None:
    """Questions once the user has pressed Done in the reconnect thread and picked the
    release: what still waits on them."""
    card_by_pointer(page)
    page.locator(".lf-margin-preview:not([hidden]) .lf-done").click()
    page.keyboard.press("Escape")
    page.locator("#off-release-ship").click()
    go_to_questions(page)


def card_message_by_keyboard(page: Page) -> None:
    """The agent's question in a margin card, reached by Next question (`q`), which
    focuses the message, so its card wears the ring."""
    for _ in range(4):
        page.keyboard.press("q")
        settle(page)
        if page.evaluate(
            "() => document.activeElement?.matches('.lf-margin-preview .lf-msg')"
        ):
            return
    raise AssertionError("Next question never reached a card's message")


def card_choice_by_keyboard(page: Page) -> None:
    """An option group the agent asked alone in a thread, reached by Next question
    (`q`), which rings the group's frame inside the thread's card, or inside the
    floating panel's view of it on a phone."""
    as_agent(
        "thread",
        "create",
        "--title",
        "Opening the pull request",
        "--element",
        "plan-context",
        "--text",
        "Shall I open the pull request?\n\n"
        '<lf-options id="pr-open">\n'
        '<lf-option id="pr-open-now" recommended>Open it as it stands</lf-option>\n'
        '<lf-option id="pr-open-hold">Hold it: I\'ll review the wording on the pull '
        "request first</lf-option>\n"
        "</lf-options>",
    )
    page.reload()
    wait_until_ready(page, PageClient(served_page.get().address).state())
    for _ in range(6):
        page.keyboard.press("q")
        settle(page)
        if page.evaluate(f"() => document.activeElement?.matches('{THREAD} #pr-open')"):
            return
    raise AssertionError("Next question never reached the thread's option group")


def card_ask_by_keyboard(page: Page) -> None:
    """The agent's ask in a thread, reached by Next question (`q`), which focuses the
    ask, so its focus ring stands round it inside the transcript of the thread's card,
    or of the floating panel's view of it on a phone."""
    page.keyboard.press("q")
    page.wait_for_function(
        f"() => document.activeElement?.matches('{THREAD} [data-lf-question]')"
    )
    settle(page)


def element_thread_open(page: Page) -> None:
    """The same element while the user is in its thread, opened from its margin card:
    the contour that says which element the thread is about, beside the heading's
    first letters."""
    open_card(
        page, page.locator('[data-lf-margin-for="off-t-vendor"] .lf-margin-marker')
    )


def option_thread_open(page: Page) -> None:
    """A thread on the chosen option of a question, opened from its margin
    card: the contour standing on the option."""
    as_agent(
        "thread",
        "create",
        "--title",
        "Shipping with the workaround",
        "--element",
        "off-workaround-approve",
        "--text",
        "Ship it with the workaround?",
    )
    load(page, served_page.get().address)
    open_card(
        page,
        page.locator('[data-lf-margin-for="off-workaround-approve"] .lf-margin-marker'),
    )


def more_menu(page: Page) -> None:
    """The Leaf menu, the tabbed view's first tab, opened: the agent's state at its head
    over the page's controls, the field its search and the tabs at its foot."""
    open_menu(page)
    page.locator(".lf-fp-menu").wait_for()


def menu_search(page: Page) -> None:
    """The Leaf menu with the caret in its search, as an arrow from another tab lands: it
    keeps every letter for its words, so no row shows a key."""
    more_menu(page)
    page.locator(".lf-fp-search").click()


def capture_menu(page: Page) -> None:
    """Capture area, chosen from the Leaf menu's Annotations, standing over the dimmed
    page with no area drawn until a drag draws one."""
    more_menu(page)
    page.locator('.lf-fp-item[data-lf-row="group:annotate"]').click()
    page.locator('.lf-fp-item[data-lf-row="command:capture.area.open"]').click()
    expect(page.get_by_role("region", name="Capture area", exact=True)).to_be_visible()


def capture_area(page: Page) -> None:
    """Draw a page area, held before the lift that would attach it, with the way out
    of Capture area in the panel's row."""
    page.locator("#plan-context").scroll_into_view_if_needed()
    capture_menu(page)
    page.mouse.move(100, 200)
    page.mouse.down()
    page.mouse.move(360, 350, steps=4)


def capture_small_drag(page: Page) -> None:
    """Hold a small selection over words, which must remain visible during the drag."""
    page.locator("#plan-current").scroll_into_view_if_needed()
    capture_menu(page)
    target = page.locator("#plan-current").bounding_box()
    assert target is not None
    left, top = round(target["x"]) + 45, round(target["y"]) + 8
    page.mouse.move(left, top)
    page.mouse.down()
    page.mouse.move(left + 88, top + 44, steps=8)


def versions_menu(page: Page) -> None:
    """Versions, opened from the Leaf menu: a row for each version, with its note,
    the agent's latest as long as a stamp's note runs on real pages (about 90
    characters), where the fixture's own say only Earlier draft."""
    source = served_page.get().directory / "index.html"
    source.write_text(
        source.read_text(encoding="utf-8").replace(
            "One question is", "One choice is", 1
        ),
        encoding="utf-8",
    )
    as_agent(
        "page",
        "stamp",
        "--text",
        "Moved the question about shared notebooks into its own section and put "
        "the backup list ahead of the other services in step three",
    )
    wait_until_ready(page, PageClient(served_page.get().address).state())
    more_menu(page)
    page.locator('.lf-fp-item[data-lf-row="versions"]').click()
    page.locator(".lf-fp-version").first.wait_for()


def versions_last_seen(page: Page) -> None:
    """Versions opened by its key on return to a page the agent stamped twice while
    the tab was hidden: the version the user last saw reads last seen, and the key
    lands on it, whose Compare `v` presses."""
    page.evaluate("""() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true, get: () => window.__lfVisibility ?? 'visible',
      });
      window.__lfVisibility = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
    }""")
    client = PageClient(served_page.get().address)
    while client.state().get("seen") is None:
        page.wait_for_timeout(50)
    source = served_page.get().directory / "index.html"
    for old, new, note in (
        ("One question is", "One choice is", "Called the question a choice"),
        ("One choice is", "Only one choice is", "Reworded the status line"),
    ):
        source.write_text(
            source.read_text(encoding="utf-8").replace(old, new, 1), encoding="utf-8"
        )
        as_agent("page", "stamp", "--text", note)
    page.evaluate("""() => {
      window.__lfVisibility = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
    }""")
    expect(page.locator(".lf-live")).to_contain_text("since v3")
    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("Shift+V")
    page.locator(".lf-fp-version").first.wait_for()


def question_marker_by_keyboard(page: Page) -> None:
    """A question's margin marker and the 1.5px warm-grey brackets it projects onto the page."""
    marker = page.locator('.lf-margin-entry[data-lf-kinds="question"]').first
    for _ in range(400):
        page.keyboard.press("Tab")
        if marker.evaluate("node => node === document.activeElement"):
            return
    raise AssertionError("Tab did not reach the question's margin marker")


def ask_by_keyboard(page: Page) -> None:
    """The next open question, a question's group, reached with `q`: its ring and its
    marker in view."""
    page.keyboard.press("q")
    page.locator("[data-lf-question]").first.wait_for()


def steps_in_view(page: Page) -> None:
    """A list of steps in body prose, each number beside its first line."""
    page.locator("#security-contract-list").scroll_into_view_if_needed()


def deep_record_open(page: Page) -> None:
    """The architecture record opened, its proposed-states diagram in view: a wide
    drawing in a section inside a disclosure."""
    page.locator("#security-deep-record > summary").click()
    page.locator("#security-states").scroll_into_view_if_needed()


def disclosures_in_view(page: Page) -> None:
    """Two closed disclosures written one after the other at the page's end."""
    page.locator("#security-source-disclosure").scroll_into_view_if_needed()


def security_flow(page: Page) -> None:
    """The case study's five-step flow diagram, every step in view."""
    page.locator("#security-before-flow").scroll_into_view_if_needed()


def go_to(page: Page) -> None:
    """The Go-to sequence armed from the keyboard."""
    page.keyboard.press("g")
    page.wait_for_function("() => document.body.hasAttribute('data-lf-go-to-active')")


def select_mode(page: Page) -> None:
    """Select mode armed from the keyboard, each target the window shows wearing its
    chip."""
    page.keyboard.press("s")
    page.wait_for_function(
        "() => [...document.querySelectorAll('.lf-select-mode-hints .lf-chip-seat')]"
        ".some((seat) => seat.checkVisibility())"
    )


def go_to_mid_page(page: Page) -> None:
    """The Go-to sequence armed a reading page down, where the page's jumps to its top
    and its bottom both stand, each wearing its key."""
    page.keyboard.press("d")
    scroll_settled(page)
    go_to(page)


def panel_go_to(page: Page) -> None:
    """The Go-to sequence armed over the floating panel's Threads view, whose tabs,
    rows and Close wear chips beside the page's."""
    go_to_threads(page)
    rendered(page)
    go_to(page)


def menu_go_to(page: Page) -> None:
    """The Go-to sequence armed over the Leaf menu, whose tabs and rows that a Go-to
    key opens wear that key, as Versions wears V and Questions Q."""
    go_to_threads(page)
    page.locator(".lf-fp-tab", has_text="Menu").click()
    rendered(page)
    go_to(page)


def card_go_to(page: Page) -> None:
    """The Go-to sequence armed from a thread card the pointer opened, whose head's
    presses and microphone wear chips, while each message's own controls, unseen until
    the pointer rests on it, wear none."""
    card_by_pointer(page)
    page.keyboard.press("Escape")
    go_to(page)


def contents_by_keyboard(page: Page) -> None:
    """The contents map revealed by focus on its first section link."""
    page.keyboard.press("Tab")
    page.locator("lf-toc li:not(.lf-toc-start) a").first.focus()


def contents_marks(page: Page) -> None:
    """Where each section's threads and questions stand along the contents: on the
    map where the column's margin has room for it, and in the outline the reader opened
    where it doesn't."""
    toggle = page.locator("lf-toc .lf-toc-toggle")
    if toggle.is_visible():
        toggle.click()
        expect(page.locator("lf-toc details")).to_have_attribute("open", "")
    settle(page)


def contents_marks_changes(page: Page) -> None:
    """The contents' marks with the changes view on, each changed section marked."""
    contents_marks(page)
    for key in ("g", "Shift+V", "v"):
        page.keyboard.press(key)
    expect(page.locator("[data-lf-ins-block]").first).to_be_attached()
    settle(page)


def topic_contents(page: Page) -> None:
    """The topic's inline index in the gallery's page-tabs sample."""
    page.locator("#bg-gallery-tabs").get_by_role(
        "tab", name="Page & layout", exact=True
    ).click()
    page.locator("#bg-view-holder").scroll_into_view_if_needed()
    sample = page.locator("#bg-topic-contents")
    sample.scroll_into_view_if_needed()
    page.evaluate("document.getElementById('bg-topic-contents').ready")


def wrapped_tabs(page: Page) -> None:
    """A boxed tab strip whose names take more than one row."""
    page.locator("#bg-gallery-tabs").get_by_role(
        "tab", name="Page & layout", exact=True
    ).click()
    page.locator("#bg-rollout-tabs [role=tablist]").first.scroll_into_view_if_needed()
    scroll_settled(page)


def widget_inline_hints(page: Page) -> None:
    """A standalone command scope with an active inline hint, outside a question."""
    page.locator("#bg-widget-shortcut-hints").scroll_into_view_if_needed()
    page.keyboard.press("Tab")
    page.locator("#bg-local-shortcuts").focus()


def hub_workers(page: Page) -> None:
    """The plan with the parser goal's workers shown, its worktree in view."""
    page.locator("#w-1 summary:has(.atlas-worker-state)").click()
    page.locator("#tree-w-1").scroll_into_view_if_needed()


def draft_edit(page: Page) -> None:
    """A passage opened in its shared editor, with Markdown source and a focused caret."""
    page.locator('#rn-cli [data-lf-draft-action="edit"]').click()
    page.keyboard.press("Tab")
    page.locator("#rn-cli .lf-draft-edit").focus()


def gallery_draft_edit(page: Page) -> None:
    """A draft of several blocks opened in its editor, each blank line of its source
    a row where its prose stood a line of space."""
    page.locator('#bg-draft [data-lf-draft-action="edit"]').click()
    page.keyboard.press("ControlOrMeta+End")
    expect(page.locator("#bg-draft .lf-draft-edit")).to_be_focused()


def draft_long_edit(page: Page) -> None:
    """Open a visible word after scrolling through a long Markdown draft."""
    page.locator('#rn-cli [data-lf-draft-action="edit"]').click()
    page.keyboard.press("ControlOrMeta+a")
    page.keyboard.insert_text(
        "\n".join(
            f"Line {i}: The **release note** remains `editable`." for i in range(60)
        )
    )
    page.keyboard.press("ControlOrMeta+Enter")
    expect(page.locator("#rn-cli .lf-draft-edit")).to_have_count(0)
    body = page.locator("#rn-cli .lf-draft-body")
    expect(body).to_contain_text("Line 59:")
    point = state_drives.char_middle(body, "Line 30:", 3)
    page.evaluate("y => window.scrollBy(0, y - 350)", point[1])
    scroll_settled(page)
    page.keyboard.down("ControlOrMeta")
    try:
        page.mouse.click(*state_drives.char_middle(body, "Line 30:", 3))
    finally:
        page.keyboard.up("ControlOrMeta")
    expect(page.locator("#rn-cli .lf-draft-edit")).to_be_focused()


def draft_typing(page: Page) -> None:
    """Words being typed into a question's draft, the pointer resting where the click
    opened it: the draft's frame alone rings it, and its toolbar is away."""
    page.locator('#ledger-cargo [data-lf-draft-action="edit"]').click()
    page.keyboard.press("End")
    page.keyboard.type(" Pasted.")
    settle(page)


def draft_hover(page: Page) -> None:
    """A draft under the pointer, which shows its toolbar of marks in its corner."""
    page.locator("#rn-cli .lf-draft-body").hover()
    expect(page.locator("#rn-cli .lf-draft-tools")).to_have_css("opacity", "1")


def draft_aim(page: Page) -> None:
    """A draft under the pointer while Alt is held: the aim's 1.5px violet open brackets
    round the draft, beside its toolbar of marks."""
    draft_hover(page)
    page.keyboard.down("Alt")
    expect(page.locator("#rn-cli[data-lf-aimed]")).to_have_count(1)
    settle(page)


def playground_controls(page: Page) -> None:
    """The playground's controls and instruction, with keyboard focus on its range."""
    page.keyboard.press("Tab")
    control = page.get_by_role("slider", name="Concurrent release events")
    control.focus()
    control.press("ArrowRight")
    page.locator("#notification-playground > form").scroll_into_view_if_needed()


def playground_explanation(page: Page) -> None:
    """The playground's Tone setting explained: Enter on its name, reached from the
    keyboard, pins the explanation's card."""
    page.keyboard.press("Tab")
    page.locator("#tone legend").get_by_role("button").focus()
    page.keyboard.press("Enter")
    expect(page.locator("#tone :popover-open")).to_be_visible()
    settle(page)


def playground_option_tip(page: Page) -> None:
    """A playground option's tip: the pointer at rest on an explained option shows what it
    means and costs, under it."""
    page.locator("#focus-model-brackets, #priority-high").first.hover()
    rest_past_dwell(page)


def playground_instruction(page: Page) -> None:
    """The playground's instruction opened under its preview."""
    page.get_by_text("Instruction to agent", exact=True).click()
    expect(page.locator("lf-playground-output")).to_be_visible()
    page.mouse.move(0, 0)


def playground_sent(page: Page) -> None:
    """A playground's form sent, its button and instruction in the look of a choice.

    The mouse presses the button where it stands: Playwright's own click first scrolls
    the form, by a distance that differs between two WebKit builds."""
    box = page.get_by_role("button", name="Build query").bounding_box()
    assert box is not None
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    expect(page.locator("lf-playground")).to_have_attribute(
        "data-lf-playground-chosen", re.compile(".")
    )


def taken_in(page: Page, shown: Locator) -> None:
    """A session that holds the page has taken in what the user sent, in the turn it is
    on. The pointer leaves the page, and `shown` stands in the middle of the window."""
    page.mouse.move(0, 0)
    served = served_page.get()
    agent = {"CLAUDE_CODE_SESSION_ID": "stills-agent", "CLAUDE_PID": str(os.getpid())}
    turn = {"session_id": "stills-agent", "hook_event_name": "UserPromptSubmit"}
    for command, said in (
        (("hook", "--harness", "claude-code"), json.dumps(turn)),
        (("page", "claim", "--alongside", str(served.directory)), None),
    ):
        run_leaf(
            served.arm,
            served.state,
            *command,
            env=environment(**agent),
            check=True,
            input_text=said,
        )
    held = PageClient(served.address).state()
    log = served.directory / "events.jsonl"
    events = [json.loads(line) for line in log.read_text().splitlines()]
    pickup = {
        "kind": "pickup",
        "id": "stills-pickup",
        "author": "page",
        "ts": events[-1]["ts"],
        "attention": False,
        "phase": "opened",
        "events": [
            event["id"]
            for event in events
            if event["kind"] == "action" and event["author"] == "user"
        ],
        "session": held["claim_session"],
        "turn": held["turn"],
    }
    with log.open("a") as out:
        out.write(json.dumps(pickup) + "\n")
    wait_until_ready(page, PageClient(served.address).state(), through="state")
    shown.evaluate("el => el.scrollIntoView({ block: 'center' })")
    settle(page)


def playground_delivered(page: Page) -> None:
    """A playground's sent form once the agent has it."""
    playground_sent(page)
    taken_in(page, page.get_by_role("button", name="Build query"))


def draft_delivered(page: Page) -> None:
    """A question's draft once the agent has the words saved in it."""
    page.locator("#ledger-cargo .lf-draft-body").hover()
    page.locator('#ledger-cargo [data-lf-draft-action="edit"]').click()
    page.keyboard.press("ControlOrMeta+End")
    page.keyboard.type(" Pasted.")
    page.keyboard.press("ControlOrMeta+s")
    expect(page.locator("#ledger-cargo .lf-draft-edit")).to_have_count(0)
    taken_in(page, page.locator("#ledger-cargo"))
    expect(
        page.locator("#ledger-cargo > .lf-draft-saved[data-lf-shown]")
    ).to_have_count(0)
    settle(page)


def table_delivered(page: Page) -> None:
    """A table's Done, pressed with rows left, once the agent has the answers."""
    page.locator("lf-table [data-lf-answer]").first.click()
    done = page.locator("lf-table").get_by_role("button", name="Done")
    done.click()
    expect(done).to_have_attribute("aria-pressed", "true")
    taken_in(page, done)


def suggestion_delivered(page: Page) -> None:
    """An accepted suggestion once the agent has it. Accepting leaves no pressed control
    to hold the ticks."""
    PageClient(served_page.get().address).post(
        {
            "kind": "action",
            "attempt": "stills-suggestion-accepted",
            "widget": "rn-sug-dry",
            "verb": "decide",
            "detail": {"outcome": "accept"},
            "answered": True,
        }
    )
    taken_in(page, page.locator("#rn-sug-dry"))


def options_delivered(page: Page) -> None:
    """A picked option once the agent has the answer."""
    page.locator("#bg-choice .lf-pick").first.click()
    taken_in(page, page.locator("#bg-choice"))


def playground_tall_stage(page: Page) -> None:
    """The last alert's last choice, pressed far down a stage taller than the window."""
    choice = page.locator("#alert-board label:has(> input[type=radio])").last
    choice.scroll_into_view_if_needed()
    choice.get_by_role("radio").click()
    page.mouse.move(0, 0)


def page_end(page: Page) -> None:
    """Scrolled to the page's end, where a rail beside a short window's stage stops."""
    page.evaluate("() => scrollTo(0, document.scrollingElement.scrollHeight)")


def code_reader_feedback(page: Page) -> None:
    """The built reader and the place where its author receives design feedback."""
    page.get_by_role("tab", name="Comment on the code").click()
    settle(page)
    page.locator("#code-reader-feedback").scroll_into_view_if_needed()


def margin_gallery(page: Page) -> None:
    """The margin gallery's live entry, Inspect projection, beside the words that say
    what to try, in a finger-sized column."""
    page.locator('#bg-gallery-tabs [role="tab"]').get_by_text(
        "Page & layout", exact=True
    ).click()
    settle(page)
    page.locator(
        "#bg-margin-controls-samples .margin-entry-gallery-projection"
    ).evaluate("projection => projection.scrollIntoView({block: 'start'})")


def trace_controls(page: Page) -> None:
    """The recording's moments and playback controls, with its checkpoint ready."""
    page.wait_for_function(
        "() => !!document.querySelector('#release-trace .lf-trace-action')?.textContent"
    )
    page.locator("#release-trace .lf-trace-bookmark-list").evaluate(
        "moments => moments.scrollIntoView({block: 'start'})"
    )


def trace_comparison(page: Page) -> None:
    """Recording choice, transport and saved moments in the shared workspace."""
    page.get_by_role("radio", name="Before the fix", exact=True).click()
    page.locator("#fix-before").get_by_role(
        "button", name="Screenshot attached", exact=False
    ).click()
    page.wait_for_function(
        "() => !!document.querySelector('#fix-before .lf-trace-action')?.textContent"
    )
    page.locator("#fix-compare").evaluate(
        "node => node.scrollIntoView({block: 'start'})"
    )


def film_inspector(page: Page) -> None:
    """Details beside the selected SVG commit in the merge film. The pointer leaves
    before the stage scrolls into place: one the scroll left over the stage would close
    the details at its next `pointermove`, which WebKit sends by itself after a
    scroll."""
    page.get_by_role("button", name="Inspect next element", exact=True).click()
    expect(page.locator("#merge-film .film-inspect")).to_be_visible()
    page.mouse.move(0, 0)
    page.locator("#merge-film .film-stage").evaluate(
        "node => node.scrollIntoView({block: 'center'})"
    )


def live_sample_embedded(page: Page) -> None:
    """The arrived practice page at its embedded content height."""
    page.get_by_role("tab", name="Page & layout", exact=True).click()
    sample = page.locator("#bg-live-sample")
    # As a reader scrolling toward it brings it, half a window below the window, where
    # its page starts and takes its height before they reach it.
    sample.evaluate(
        "sample => scrollBy(0, sample.getBoundingClientRect().top - 1.5 * innerHeight)"
    )
    expect(sample).to_have_attribute("data-lf-load-state", "ready")
    sample.scroll_into_view_if_needed()
    expect(
        sample.frame_locator("iframe").locator("#bg-live-sample-copy")
    ).to_be_visible()


def gallery_comparison(page: Page) -> None:
    """A section comparing alternatives: its guide, a row of tiles and a table."""
    page.locator("#bg-gallery-tabs").get_by_role(
        "tab", name="Page & layout", exact=True
    ).click()
    page.locator("#bg-neutral-comparison").scroll_into_view_if_needed()


def interactive_sample(page: Page) -> None:
    """An interactive sample, whose widgets use this page's state, under its note."""
    page.locator("#bg-inline-sample").scroll_into_view_if_needed()


def live_sample_full_view(page: Page) -> None:
    """The same practice frame promoted into its native full-view dialog."""
    live_sample_embedded(page)
    sample = page.locator("#bg-live-sample")
    sample.get_by_role("button", name="Full view", exact=True).click()
    expect(sample.get_by_role("dialog", name="practice release note")).to_be_visible()


def trace_image_by_keyboard(page: Page) -> None:
    """The recording's captured image focused by keyboard, its ring over the marks."""
    trace_controls(page)
    page.keyboard.press("Tab")
    page.locator("#release-trace .lf-trace-image-viewport").focus()


def trace_timeline_by_keyboard(page: Page) -> None:
    """The timeline focused, after tabbing away from it and back."""
    trace_controls(page)
    page.keyboard.press("Tab")
    trace = page.locator("#release-trace")
    trace.get_by_role("group", name="Recording timeline", exact=True).focus()
    page.keyboard.press("Tab")
    page.keyboard.press("Shift+Tab")
    page.wait_for_function(
        "() => document.activeElement?.matches('#release-trace .lf-trace-timeline')"
    )


def authored_timeline_step(page: Page) -> None:
    """A step reached by Tab, with the timeline's playhead on it."""
    page.locator("#race .lf-timeline-step").first.click()
    page.keyboard.press("Tab")
    page.keyboard.press("Space")


def deck_card_by_keyboard(page: Page) -> None:
    """The open card of a deck that fills a workspace, reached by Next question."""
    keyboard_modality(page)
    page.keyboard.press("q")
    settle(page)


def fleet_row(
    origin,
    key,
    title,
    agent,
    questions,
    unread,
    *,
    session=None,
    name=None,
    **activity,
) -> dict:
    """One row of a fixture listing of Fleet's other live pages, as a `pages` event of
    the news stream sends it, framed as a blank document (`serve_fleet_listing`). The
    page is its own session's unless `session` names one, which `name` names."""
    an_hour_ago = (datetime.now().astimezone() - timedelta(hours=1)).isoformat()
    return {
        "page_key": key,
        "url": f"{origin}/fleet-listing/{key}",
        "title": title,
        "claim_session": session or f"session-{key}",
        "session_name": name,
        "session_cwd": f"/Users/max/workspace/aviary.{session or key}",
        "agent": agent,
        "activity": {
            "presence": "here",
            "state": "idle",
            "reason": None,
            "intervention": None,
            "detail": "",
            "observed": "",
            "observed_kind": None,
            "counts": {"running": 0, "waiting": 0, "stalled": 0, "undelivered": 0},
            "ts": an_hour_ago,
            "next_transition_at": None,
            **activity,
        },
        "questions": [
            {
                "id": f"w:{n}",
                "kind": "widget",
                "title": None,
                "target": None,
                "thread": None,
            }
            for n in range(questions)
        ],
        "threads": {"open": unread, "unread": unread},
        "unread_threads": [
            {"id": f"t{n}", "title": None, "last_unread": f"m{n}"}
            for n in range(unread)
        ],
    }


def serve_fleet_listing(page: Page, pages: list[dict]) -> None:
    """Reloads Fleet reading `pages` as the machine's other live pages: the fixture
    answers each news stream that asks for the list with that list alone, as one
    `pages` event (`serving/news.py`). The stream ends there, and the page asks again
    a tick later and hears the same list, which changes nothing (host/live-pages.js)."""
    listing = json.dumps({"reading": "fixture", "pages": pages})

    def news(route):
        if "pages=1" not in route.request.url:
            route.continue_()
            return
        route.fulfill(
            body=f"event: pages\ndata: {listing}\n\n",
            content_type="text/event-stream",
        )

    page.route("**/api/news*", news)
    page.route(
        "**/fleet-listing/**",
        lambda route: route.fulfill(body="<!doctype html>", content_type="text/html"),
    )
    page.reload()
    wait_until_ready(page, PageClient(served_page.get().address).state())
    # A row for each page, and one more for each session holding several.
    held = [row["claim_session"] for row in pages]
    sessions = {session for session in held if held.count(session) > 1}
    rows = page.locator(".lf-fleet-row-shell:not(.lf-fleet-request)")
    expect(rows).to_have_count(len(pages) + len(sessions))


def fleet_row_marks(page: Page) -> None:
    """Fleet's rail listing three other live pages with unread threads, whose rows end
    in each mark of what waits on the user: a question in the terminal beside a Questions
    count, a Questions count alone, and nothing."""
    origin = page.evaluate("location.origin")
    pages = [
        fleet_row(
            origin,
            "baffles",
            "Fit the squirrel baffles",
            "Claude",
            2,
            1,
            state="running",
            intervention="terminal",
            observed_kind="terminal",
        ),
        fleet_row(origin, "importer", "Cut the importer over", "Claude", 2, 1),
        fleet_row(origin, "survey", "Feeder survey notes", "Codex", 0, 2, state="idle"),
    ]
    serve_fleet_listing(page, pages)


# What Fleet's agent answers a launch with: its message, the row's words, and whether
# the launch failed.
STARTED = (
    "Started a Claude Code session in `~/workspace/leaf` with your prompt.",
    "Started · Claude Code in leaf",
    False,
)
FAILED = (
    "Claude Code won't start in `~/work` until you trust the folder. Open it there "
    "once, and tell me when it's done.",
    "Couldn't start: folder untrusted",
    True,
)


def fleet_requests(page: Page) -> None:
    """What the user asked of Fleet's agent, at the head of Fleet's rail: a new session
    and the end of one it has yet to answer, a session it started, and a launch that
    failed and waits on the user, in Needs attention. The row of the page whose session
    is to end says so."""
    served = served_page.get()
    client = PageClient(served.address)
    now = datetime.now().astimezone()
    answers = {}
    for minutes, verb, detail, answer in (
        (9, "launch", {"prompt": "Find why the bench test flakes on CI"}, FAILED),
        (6, "launch", {"prompt": "Reword the docs"}, STARTED),
        (1, "end", {"page_key": "survey", "title": "Feeder survey notes"}, None),
        (0, "launch", {"prompt": "Port the importer to the new API"}, None),
    ):
        request = f"stills-request-{minutes}"
        asked = (now - timedelta(minutes=minutes)).isoformat()
        client.post(
            {
                "kind": "action",
                "widget": "fleet",
                "verb": verb,
                "detail": {"request": request, "asked": asked, **detail},
                "attempt": request,
            }
        )
        if answer is None:
            continue
        words, line, failed = answer
        question = ["--question"] if failed else []
        opened = served.leaf(
            "thread",
            "create",
            str(served.directory),
            *("--title", detail["prompt"], "--text", words, *question),
            session="stills-agent",
        )
        thread = json.loads(opened.stdout)["id"]
        answers[request] = {"thread": thread, "line": line, "failed": failed}
    value = json.dumps({"answers": answers})
    as_agent("data", "set", "fleet-answers", "--text", value)
    origin = page.evaluate("location.origin")
    importer = fleet_row(origin, "importer", "Cut the importer over", "Claude", 2, 1)
    survey = fleet_row(origin, "survey", "Feeder survey notes", "Codex", 0, 2)
    serve_fleet_listing(page, [importer, survey])


def fleet_row_popover(page: Page) -> None:
    """A Fleet row's `···` popover for a session holding one page, open on what waits
    on the user in its page and on the row's own actions: Park, End session and Open
    tab."""
    fleet_row_marks(page)
    title = "Cut the importer over"
    # The row shows its `···` to a pointer over it.
    row = page.locator(".lf-fleet-row-shell", has_text=title)
    row.hover()
    row.get_by_role("button", name=f"Details and actions for {title}").click()
    expect(
        page.get_by_role("dialog", name=f"Details and actions for {title}")
    ).to_be_visible()
    settle(page)


def fleet_row_tooltip(page: Page) -> None:
    """The tooltip of a page's row beneath its session's, as the pointer rests on it,
    with the rows above and below it. The row's `···` stands in place of its count,
    beside its unread dot."""
    fleet_agent_order(page)
    page.locator(".lf-fleet-row", has_text="Ship the importer release").hover()
    rest_past_dwell(page)


def fleet_composer_picture(page: Page) -> None:
    """Fleet's New session dialog with a screenshot pasted into its prompt, standing
    under the prompt and above the fields the agent may fill in."""
    new = page.get_by_role("button", name="New session")
    if not new.is_visible():
        # A phone folds the sidebar, and New with it, behind Fleet's title.
        page.get_by_role("button", name=re.compile(r"^Fleet \(\d+\)")).click()
    new.click()
    field = text_field(
        page.get_by_role("dialog", name="New session"), "Prompt", exact=True
    )
    field.click()
    page.keyboard.insert_text("Make the empty state look like this")
    paste_screenshot(page, field)


def fleet_agent_order(page: Page) -> None:
    """Fleet's rail ordered by its agent (`fleet.data.json`): a session idle until the
    user answers above one whose agent works on one of its two pages, each page with a
    question, and one with only unread threads, each group in the agent's rank, and each
    session in Needs attention with the agent's reason as its second line, the one with
    two pages over a one-line row for each; after them, one that asked since the order,
    with its question's title there; and below, one working with nothing waiting."""
    origin = page.evaluate("location.origin")
    working = {"state": "running"}
    importer = {"session": "importer", "name": "Importer release"}
    camera = fleet_row(origin, "camera", "Nest box camera", "Claude", 1, 0)
    camera["questions"][0]["title"] = "Which box should it watch first?"
    pages = [
        camera,
        fleet_row(
            origin, "release", "Ship the importer release", "Claude", 1, 1, **importer
        ),
        fleet_row(
            origin, "schema", "Schema review", "Claude", 1, 0, **importer, **working
        ),
        fleet_row(origin, "notes", "Feeder survey notes", "Claude", 0, 2, state="idle"),
        fleet_row(origin, "fitting", "Fit the squirrel baffles", "Claude", 2, 0),
        fleet_row(
            origin, "docs", "Docs sweep", "Codex", 0, 0, detail="Rewording", **working
        ),
    ]
    serve_fleet_listing(page, pages)


def fleet_session_menu(page: Page) -> None:
    """The `···` of a Fleet session holding two pages, open on what the session has
    changed (`fleet.data.json`), its Park and its End session, which says how many pages
    it takes."""
    fleet_agent_order(page)
    row = page.locator('lf-fleet [data-lf-row="session"]').first
    if not row.is_visible():
        # A phone folds the sidebar behind the shown page's title.
        page.locator(".lf-fleet-ribbon-trigger").click()
    row.hover()
    row.get_by_role("button", name="Details and actions for Importer release").click()
    expect(
        page.get_by_role("dialog", name="Details and actions for Importer release")
    ).to_be_visible()
    settle(page)


def fleet_sessions(page: Page) -> None:
    """Fleet's Sessions without a page, opened at the foot of the sidebar: the running
    sessions `fleet.data.json` lists that no row names as its page's session, each as a
    session's row with nothing beneath, and the first one asked for a page from its
    `···`."""
    fleet_agent_order(page)
    group = page.get_by_role("button", name=re.compile(r"^Sessions without a page"))
    if not group.is_visible():
        # A phone folds the sidebar behind the shown page's title.
        page.locator(".lf-fleet-ribbon-trigger").click()
    group.click()
    first = group.locator("xpath=..").locator(".lf-fleet-row-shell").first
    first.hover()
    first.get_by_role("button", name=re.compile(r"^Details and actions for")).click()
    page.get_by_role("button", name="Ask for a page").click()
    settle(page)


@dataclass(frozen=True)
class State:
    """The page `source` names, brought to this state by `drive` once it has loaded,
    or as it loads when there is none. A state that isn't `upgraded` holds its widgets'
    modules in flight, so its tab shows the page the runtime draws before its widgets
    upgrade."""

    name: str
    source: str
    drive: Callable[[Page], None] | None = None
    window: Window = WINDOWS["macbook"]
    region: str | None = None
    upgraded: bool = True


STATES = (
    State("deck-card-keyboard", "catch-up", deck_card_by_keyboard, region="#cu-deck"),
    State(
        "fleet-row-marks",
        "fleet",
        fleet_row_marks,
        region=".lf-fleet-band:has(.lf-fleet-band-head)",
    ),
    State("fleet-requests", "fleet", fleet_requests, region=".lf-fleet-list"),
    State(
        "fleet-row-popover",
        "fleet",
        fleet_row_popover,
        region=".lf-fleet-popover:visible",
    ),
    State("fleet-row-tooltip", "fleet", fleet_row_tooltip, region="lf-fleet"),
    State("fleet-agent-order", "fleet", fleet_agent_order, region=".lf-fleet-list"),
    State(
        "fleet-session-menu",
        "fleet",
        fleet_session_menu,
        region=".lf-fleet-popover:visible",
    ),
    State("fleet-sessions", "fleet", fleet_sessions, region=".lf-fleet-list"),
    State(
        "fleet-composer-picture",
        "fleet",
        fleet_composer_picture,
        region=".lf-fleet-composer",
    ),
    State(
        "dynamic-request-preview",
        "dynamic-widgets",
        dynamic_request_preview,
        region="#leaf-request-document",
    ),
    State("printed-exhibit", "lost-update", printed_exhibit, region="main"),
    State("failed-widget", "review-a-plan", failed_widget, window=Window((1600, 900))),
    State(
        "failed-widget-draft", "edit-a-draft", failed_widget_draft, region="#ed-opening"
    ),
    State("page-about", "review-a-plan", page_about, region=".lf-inspection-dialog"),
    State(
        "authored-timeline-keyboard",
        "lost-update",
        authored_timeline_step,
        region="#race",
    ),
    State(
        "gallery-comparison",
        "feature-gallery",
        gallery_comparison,
        region="#bg-neutral-comparison",
    ),
    State(
        "native-code",
        "feature-gallery",
        native_code,
        region="#bg-javascript-code",
    ),
    State(
        "annotated-code",
        "feature-gallery",
        annotated_code,
        region="#bg-annotated-code",
    ),
    State(
        "native-code-copy-hover",
        "feature-gallery",
        native_code_copy_hover,
        region="#bg-javascript-code",
    ),
    State(
        "markdown-preview-scrolled",
        "feature-gallery",
        markdown_preview_scrolled,
        region="#bg-markdown-preview",
    ),
    State(
        "long-source-selected",
        "pr-walkthrough",
        long_source_selected,
        region="#pr-prepared-diff-source",
    ),
    State(
        "captured-source",
        "feature-gallery",
        captured_source,
        region="#bg-source-captures",
    ),
    State(
        "captured-source-keyboard",
        "feature-gallery",
        captured_source_by_keyboard,
        region="#bg-source-live",
    ),
    State(
        "captured-source-copy-keyboard",
        "feature-gallery",
        captured_source_copy_by_keyboard,
        region="#bg-source-live",
    ),
    State(
        "recorded-video",
        "feature-gallery",
        recorded_video,
        region="#bg-recorded-media",
    ),
    State(
        "recorded-video-keyboard",
        "feature-gallery",
        recorded_video_by_keyboard,
        region="#bg-recorded-media",
    ),
    State(
        "panel-leaf",
        "feature-gallery",
        panel_leaf,
        region=".lf-fp-leaf",
    ),
    State("panel-status-hover", "review-a-plan", panel_status_hover),
    State("panel-tab-hover", "ship-review", panel_tab_hover),
    State("message-copy-hover", "ship-review", message_copy_hover),
    State("panel-status-cut", "review-a-plan", panel_status_cut),
    State("panel-status-terminal", "review-a-plan", panel_status_terminal),
    State("panel-errors", "review-a-plan", panel_errors, region=".lf-floating-panel"),
    State("panel-unreachable", "review-a-plan", panel_unreachable, region=PANEL),
    State("panel-unsent", "review-a-plan", panel_unsent, region=PANEL),
    State("panel-refused", "review-a-plan", panel_refused, region=PANEL),
    State(
        "panel-errors-list",
        "review-a-plan",
        panel_errors_list,
        region=".lf-floating-panel",
    ),
    State("floating-thread", "ship-review", floating_thread, region=".lf-fp-opened"),
    State("thread-on-it", "ship-review", thread_on_it, region=".lf-fp-opened"),
    State(
        "thread-task-on-it", "ship-review", thread_task_on_it, region=".lf-fp-opened"
    ),
    State("threads-on-it", "ship-review", threads_on_it, region=".lf-fp-opened"),
    State(
        "floating-thread-expanded",
        "ship-review",
        floating_thread_expanded,
        region=".lf-floating-panel",
    ),
    State(
        "detached-thread", "feature-gallery", detached_thread, region=".lf-fp-opened"
    ),
    State("thread-code-copy", "ship-review", thread_code_copy, region=".lf-fp-opened"),
    State(
        "floating-thread-unread",
        "ship-review",
        floating_thread_unread,
        region=".lf-fp-opened",
    ),
    State("ship-threads", "ship-review", go_to_threads, region=".lf-fp-opened"),
    State(
        "ship-threads-scrolled",
        "ship-review",
        threads_scrolled,
        region=".lf-fp-opened",
        window=Window((1440, 300)),
    ),
    State("plan-option-picked", "review-a-plan", option_picked, region=".lf-fp-row"),
    State("ship-option-answered", "ship-review", option_answered, region=".lf-fp-row"),
    State("panel-resolved", "ship-review", panel_resolved, region=".lf-fp-row"),
    State(
        "panel-resolved-thread",
        "ship-review",
        panel_resolved_thread,
        region=PANEL,
    ),
    State("panel-draft-kept", "lost-update", panel_draft_kept, region=".lf-fp-row"),
    State("leaf-draft-kept", "lost-update", leaf_draft_kept, region=".lf-fp-leaf"),
    State("leaf-folded", "review-a-plan", leaf_folded, region=PANEL),
    State("walked-to-draft", "lost-update", walked_to_draft),
    State("panel-draw-mode", "review-a-plan", panel_draw_mode, region=".lf-fp-row"),
    State("panel-selection", "review-a-plan", panel_selection, region=".lf-fp-row"),
    State(
        "plan-option-card-picked",
        "review-a-plan",
        option_picked,
        region="lf-options:has(#plan-hand-over)",
    ),
    State(
        "ship-option-references",
        "ship-review",
        option_references,
        region="#off-workaround-decision",
    ),
    State(
        "ship-option-reference-hovered",
        "ship-review",
        option_reference_hovered,
        region="#off-workaround-decision",
    ),
    State(
        "ship-option-row-keyboard",
        "ship-review",
        option_row_by_keyboard,
        region="#off-workaround-decision",
    ),
    State(
        "settled-option-row-keyboard",
        "current-proposed-comparison",
        settled_option_row_by_keyboard,
        region="#comparison-policy",
    ),
    State(
        "threads-returning", "ship-review", threads_returning, region=".lf-fp-opened"
    ),
    State("threads-drafts", "ship-review", threads_drafts, region=".lf-fp-opened"),
    State(
        "floating-thread-retitled",
        "ship-review",
        floating_thread_retitled,
        region=".lf-fp-opened",
    ),
    State("panel-new-reply", "ship-review", panel_new_reply, region=".lf-fp-opened"),
    State("tasks-plan", "ship-review", tasks_plan, region=PANEL),
    State(
        "playground-choice",
        "notification-playground",
        playground_choice,
        region="lf-playground label:has(> input:focus)",
    ),
    State(
        "film-inspector",
        "wt-merge",
        film_inspector,
        window=Window((900, 900)),
        region="#merge-film .film-stage",
    ),
    State(
        "live-sample-embedded",
        "feature-gallery",
        live_sample_embedded,
        region="#bg-live-sample",
    ),
    State(
        "live-sample-full-view",
        "feature-gallery",
        live_sample_full_view,
        region="#bg-live-sample .lf-sample-view",
    ),
    State(
        "interactive-sample",
        "feature-gallery",
        interactive_sample,
        region="#bg-inline-sample",
    ),
    State(
        "trace-comparison-header",
        "review-a-fix",
        trace_comparison,
        window=Window((900, 900)),
        region="#fix-before",
    ),
    State("drawing-photo-comment", "feature-gallery", drawing_photo_comment),
    State("page-comment-photo", "feature-gallery", page_comment_photo),
    State(
        "page-comment-photo-hover",
        "feature-gallery",
        page_comment_photo_hover,
    ),
    State("thread-reply-photo", "ship-review", thread_reply_photo),
    State(
        "panel-corner-hover",
        "review-a-plan",
        panel_corner_hover,
        region=".lf-floating-panel",
    ),
    State(
        "panel-open-corner-hover",
        "ship-review",
        panel_open_corner_hover,
        region=".lf-floating-panel",
    ),
    State(
        "share-link",
        "feature-gallery",
        share_link,
        region='.lf-inspection-dialog [aria-label="Page details"]',
    ),
    State(
        "diff-filter",
        "pr-walkthrough",
        diff_filter,
        region="#pr-exact-patch .lf-diff-tools",
    ),
    State(
        "diff-separator",
        "pr-walkthrough",
        diff_separator,
        region="#pr-key-hunk .lf-diff-rows",
    ),
    State("diff-file-comment", "pr-walkthrough", diff_file_comment),
    State(
        "playground-text",
        "notification-playground",
        playground_text,
        region="lf-playground :has(> input[placeholder])",
    ),
    State("drawing-comment", "feature-gallery", drawing_comment),
    State("drawing-comment-hover", "feature-gallery", drawing_comment_hover),
    State(
        "drawing-comment-keyboard",
        "feature-gallery",
        drawing_comment_keyboard,
    ),
    State("progress-messages", "feature-gallery", progress_messages),
    State(
        "screenshot-comparison",
        "feature-gallery",
        screenshot_comparison,
        region="#bg-shot",
    ),
    State(
        "screenshot-pair",
        "feature-gallery",
        screenshot_pair,
        region="#bg-shot",
    ),
    State(
        "screenshot-slider-before",
        "feature-gallery",
        screenshot_slider_before,
        region="#bg-shot",
    ),
    State(
        "screenshot-pixels",
        "feature-gallery",
        screenshot_pixels,
        region="#bg-shot",
    ),
    State(
        "screenshot-options",
        "feature-gallery",
        screenshot_options,
        region="#bg-shot",
    ),
    State(
        "screenshot-views-keyboard",
        "feature-gallery",
        screenshot_views_keyboard,
        region="#bg-shot .lf-shot-toolbar",
    ),
    State(
        "screenshot-view-hover",
        "feature-gallery",
        screenshot_view_hover,
        region="#bg-shot .lf-shot-toolbar",
    ),
    State(
        "screenshot-startup",
        "release-notes",
        screenshot_startup,
        upgraded=False,
        region="#rn-console-section",
    ),
    State(
        "options-startup",
        "release-notes",
        options_startup,
        upgraded=False,
        region="#rn-publication-decision",
    ),
    State(
        "page-disclosure",
        "incident-report",
        page_disclosure,
        region="#incident-cause-key",
    ),
    State("dial-keyboard", "incident-report", dial_keyboard, region="lf-dial"),
    State("dial-press", "incident-report", dial_press, region="lf-dial"),
    State(
        "image-in-page",
        "feature-gallery",
        image_in_page,
        region="#bg-image-viewer",
    ),
    State(
        "thread-picture",
        "feature-gallery",
        thread_picture,
        region=".lf-fp-opened",
    ),
    State("image-viewer", "feature-gallery", image_viewer),
    State("image-steps", "feature-gallery", image_steps),
    State("diff-long-lines", "diff-thread-gallery", diff_long_lines),
    State(
        "diff-author-notes",
        "diff-thread-gallery",
        diff_author_notes,
        region="#dfg-scroll",
    ),
    State(
        "worktree-startup",
        "worktree-diffs",
        upgraded=False,
        region="#worktree-example-workbench",
    ),
    State(
        "worktree-summaries",
        "worktree-diffs",
        worktree_summaries,
        region="#worktree-example-workbench",
    ),
    State(
        "worktree-cases-open",
        "worktree-diffs",
        worktree_cases_open,
        region="#worktree-example-single-case",
    ),
    State("diff-file-reply", "diff-thread-gallery", diff_file_reply),
    State("diff-moved-reply", "diff-thread-gallery", diff_moved_reply),
    State(
        "diff-file-resolved-closed",
        "diff-thread-gallery",
        diff_file_resolved_closed,
    ),
    State("diff-file-resolved", "diff-thread-gallery", diff_file_resolved),
    State(
        "diff-line-threads",
        "diff-thread-gallery",
        diff_line_threads,
        region="#dfg-lines",
    ),
    State(
        "diff-line-thread-walked",
        "diff-thread-gallery",
        diff_line_thread_walked,
        region="#dfg-lines",
    ),
    State(
        "diff-line-comment",
        "diff-thread-gallery",
        diff_line_comment,
        region="#dfg-lines .lf-diff-thread-outlet:has(.lf-anchored-comment-box)",
    ),
    State("code-reader-feedback", "code-comparison", code_reader_feedback),
    State("activity-feed", "triage-board", activity_feed, region="#triage-moves"),
    State(
        "gloss-open",
        "feature-gallery",
        gloss_open,
        region="#bg-gloss .lf-gloss-popover",
    ),
    State("gallery-age", "feature-gallery", gallery_age, region="#bg-age"),
    State(
        "walkthrough-observed",
        "pr-walkthrough",
        brief_observed,
        region="#pr-reviewed-request .pr-observed",
    ),
    State(
        "settled-option",
        "feature-gallery",
        settled_option,
        region="#bg-outcome",
    ),
    State(
        "settled-option-hover",
        "feature-gallery",
        settled_option_hover,
        region="#bg-outcome",
    ),
    State("trace-controls", "playwright-trace-gallery", trace_controls),
    State(
        "trace-pace",
        "playwright-trace-gallery",
        trace_controls,
        region=".lf-trace-pace",
    ),
    State(
        "motion-controls",
        "motion",
        motion_controls,
        region="#fold-motion .lf-motion-controls",
    ),
    State(
        "timeline-steps",
        "lost-update",
        timeline_steps,
        region="#race .lf-timeline-controls",
    ),
    State(
        "timeline-step-list",
        "lost-update",
        timeline_step_list,
        region="#race .lf-timeline-steps",
    ),
    State(
        "trace-timeline-keyboard",
        "playwright-trace-gallery",
        trace_timeline_by_keyboard,
    ),
    State(
        "trace-image-keyboard",
        "playwright-trace-gallery",
        trace_image_by_keyboard,
        region="#release-trace .lf-trace-image-viewport",
    ),
    State("retained-quote", "feature-gallery", retained_quote),
    State("retained-quote-full", "feature-gallery", retained_quote_full),
    State(
        "topic-contents",
        "feature-gallery",
        topic_contents,
        region="#bg-topic-contents",
    ),
    State("contents-map-keyboard", "contents-map", contents_by_keyboard),
    State(
        "contents-marks", "contents-map", contents_marks, region="#rotation-contents"
    ),
    State(
        "contents-marks-changes",
        "contents-map",
        contents_marks_changes,
        region="#rotation-contents",
    ),
    State("playground-controls", "notification-playground", playground_controls),
    State("playground-instruction", "notification-playground", playground_instruction),
    State("playground-explanation", "notification-playground", playground_explanation),
    State("playground-option-tip", "playground", playground_option_tip),
    State("playground-inline-end", "motion-playground", page_end),
    State("playground-sent", "release-query", playground_sent),
    State("playground-delivered", "release-query", playground_delivered),
    State("draft-delivered", "command-hub", draft_delivered),
    State("table-delivered", "table", table_delivered),
    State("suggestion-delivered", "release-notes", suggestion_delivered),
    State("options-delivered", "feature-gallery", options_delivered),
    State("playground-tall-stage", "alert-thresholds", playground_tall_stage),
    State(
        "playground-short-window", "release-query", page_end, window=Window((844, 390))
    ),
    State(
        "margin-gallery",
        "feature-gallery",
        margin_gallery,
        window=WINDOWS["phone"],
    ),
    State("release-draft", "release-notes", draft_edit),
    State(
        "gallery-draft-edit", "feature-gallery", gallery_draft_edit, region="#bg-draft"
    ),
    State("release-draft-long", "release-notes", draft_long_edit),
    State("release-draft-hover", "release-notes", draft_hover, region="#rn-cli"),
    State("release-draft-aim", "release-notes", draft_aim, region="#rn-cli"),
    State(
        "gallery-tabs-wrapped",
        "feature-gallery",
        wrapped_tabs,
        region="#bg-rollout-tabs",
    ),
    State("gallery-tab-focus", "feature-gallery", tab_by_keyboard),
    State("gallery-tab-hover", "feature-gallery", tab_by_pointer),
    State("gallery-boxed-tab-focus", "feature-gallery", boxed_tab_by_keyboard),
    State(
        "boxed-tab-panel-keyboard",
        "feature-gallery",
        boxed_tab_panel_by_keyboard,
        region="#bg-tabs",
    ),
    State("side-tab-focus", "alert-review", tab_by_keyboard),
    State("queue-step-keyboard", "alert-review", queue_step_by_keyboard),
    State(
        "side-tab-drawer",
        "alert-review",
        side_tab_drawer,
        window=Window((603, 800)),
    ),
    State(
        "alert-narrow-pane",
        "alert-review",
        window=Window((640, 900)),
    ),
    State(
        "parts-thin-drawer",
        "review-parts",
        parts_thin_drawer,
        window=Window((603, 800)),
    ),
    State("boxed-tab-pinned-press", "pr-walkthrough", boxed_tab_pressed_while_pinned),
    State("frame-edges", "feature-gallery", frame_edges),
    State("gallery-metrics", "feature-gallery", gallery_metrics),
    State("chart-preview", "feature-gallery", chart_preview, region="#bg-chart"),
    State("chart-point-aim", "feature-gallery", chart_point_aim, region="#bg-chart"),
    State("gallery-plans", "feature-gallery", gallery_plans),
    State(
        "gallery-drawing",
        "feature-gallery",
        gallery_drawing,
        region="#bg-drawing-figure",
    ),
    State(
        "drawing-part-aim",
        "feature-gallery",
        drawing_part_aim,
        region="#bg-drawing-figure",
    ),
    State("gallery-ask-figure", "feature-gallery", gallery_ask_figure),
    State("gallery-theme", "feature-gallery", theme_hierarchy),
    State("widget-inline-hints", "feature-gallery", widget_inline_hints),
    State("gallery-wide-passage", "feature-gallery", wide_passage),
    State(
        "gallery-wide-schedule",
        "feature-gallery",
        wide_schedule,
        window=Window((1726, 900)),
    ),
    State("gallery-multiline-passage", "feature-gallery", multiline_passage),
    State("plan-erase", "review-a-plan", plan_erase, region="#plan-erase"),
    State("plan-caveat", "review-a-plan", plan_caveat, region="#plan-invoices"),
    State("page-search", "review-a-plan", page_search, region=PANEL),
    State("toc-map-search", "security-boundary", toc_map_search),
    State("tabs-side-search", "alert-review", tabs_side_search),
    State("parts-search", "review-parts", parts_search),
    State(
        "accepted-page-search",
        "review-a-plan",
        accepted_page_search,
        region=PANEL,
    ),
    State("selected-passage-responses", "review-a-plan", selected_passage_responses),
    State("command-reference", "review-a-plan", command_reference),
    State("command-reference-search", "review-a-plan", command_reference_search),
    State("command-reference-scrolled", "review-a-plan", command_reference_scrolled),
    State("page-map", "review-a-plan", page_map, region=".lf-page-map-dialog"),
    State(
        "page-map-scrolled",
        "ship-review",
        page_map_scrolled,
        region=".lf-page-map-dialog",
        window=Window((1440, 360)),
    ),
    # Its threads on the user's turn, tinted and saying so at their ends.
    State("page-map-turn", "ship-review", page_map, region=".lf-page-map-dialog"),
    State("plan-card", "review-a-plan", card_by_pointer),
    State("control-preview", "review-a-plan", control_preview),
    State("thread-preview", "review-a-plan", thread_preview),
    State("passage-reaction", "review-a-plan", passage_reaction),
    State("age-preview", "review-a-plan", age_preview),
    State("link-preview", "feature-gallery", link_preview),
    State("reaction-palette", "ship-review", reaction_palette),
    State("reaction-pressed", "ship-review", reaction_pressed),
    State("reaction-resting", "ship-review", reaction_resting),
    State("reaction-thread", "ship-review", reaction_thread),
    State(
        "agent-emoji-answer", "ship-review", agent_emoji_answer, region=".lf-fp-opened"
    ),
    State(
        "margin-reaction-choices",
        "release-notes",
        margin_reaction_choices,
        region=MARGIN_SUGGESTION,
    ),
    State(
        "margin-reaction-mark",
        "release-notes",
        margin_reaction_mark,
        region=MARGIN_SUGGESTION,
    ),
    State("plan-card-keyboard", "review-a-plan", card_by_keyboard),
    State(
        "plan-card-cluster-resolved",
        "review-a-plan",
        card_cluster_resolved,
        region=".lf-margin-preview",
    ),
    State(
        "summary-card",
        "review-a-plan",
        summary_card,
        region=".lf-margin-preview",
    ),
    State(
        "summary-card-opened",
        "review-a-plan",
        summary_card_opened,
        region=".lf-margin-preview",
    ),
    State(
        "summary-panel",
        "review-a-plan",
        summary_panel,
        region=".lf-fp-opened",
    ),
    State(
        "rewritten-quote-card",
        "review-a-plan",
        rewritten_quote_card,
        region=".lf-margin-preview",
    ),
    State(
        "ship-card-next-unread",
        "ship-review",
        card_next_unread,
        region=".lf-margin-preview",
    ),
    State(
        "ship-card-next-unread-cluster",
        "ship-review",
        card_next_unread_cluster,
        region=".lf-margin-preview",
    ),
    State(
        "ship-card-answer-at-cap",
        "ship-review",
        card_answer_at_cap,
        region=".lf-margin-preview",
    ),
    State(
        "ship-card-new-reply",
        "ship-review",
        card_new_reply,
        region=".lf-margin-preview",
    ),
    State(
        "ship-card-rewrite-at-foot",
        "ship-review",
        card_rewrite_at_foot,
        region=".lf-margin-preview",
    ),
    # A window with room for the rail but none beside the ask, so the card stands over
    # its options and covers a choice's hint.
    State(
        "thread-choice-hints-card",
        "thread-choice-hints",
        card_by_keyboard,
        window=Window((1000, 838)),
        region=THREAD_REGION,
    ),
    State("plan-card-reply", "review-a-plan", card_reply),
    State(
        "plan-card-reply-photo",
        "review-a-plan",
        card_reply_photo,
        region=".lf-margin-preview .lf-thread-reply",
    ),
    State(
        "plan-card-after-interjection",
        "review-a-plan",
        card_after_interjection,
        region=".lf-margin-preview",
    ),
    State("plan-card-aging", "review-a-plan", card_aging, region=".lf-margin-preview"),
    State(
        "plan-card-task", "review-a-plan", card_own_task, region=".lf-margin-preview"
    ),
    # A window with no room beside the stop's words, so its card stands under them and
    # holds what would move the reply the user drafts (margin-card.js,
    # `endNewsMoves`); beside them, it shows the news at once.
    State(
        "plan-card-held-news",
        "review-a-plan",
        card_held_news,
        window=Window((1000, 900)),
        region=".lf-margin-preview",
    ),
    State(
        "plan-card-held-step",
        "review-a-plan",
        card_held_step,
        window=Window((1000, 900)),
        region=".lf-margin-preview",
    ),
    State(
        "hub-seat-held-news",
        "command-hub",
        seat_held_news,
        region="#goal-parser .lf-page-thread",
    ),
    State(
        "hub-seat-comment",
        "command-hub",
        seat_comment_box,
        region="#goal-parser .atlas-task-threads",
    ),
    State(
        "plan-card-reply-large",
        "review-a-plan",
        card_reply_large,
        window=Window((1440, 600)),
    ),
    State("plan-panel", "review-a-plan", go_to_threads),
    State("plan-panel-keyboard", "review-a-plan", panel_by_keyboard),
    State("plan-go-to", "review-a-plan", go_to, window=Window((1024, 768))),
    State("plan-go-to-mid-page", "review-a-plan", go_to_mid_page),
    State("plan-panel-go-to", "review-a-plan", panel_go_to),
    State("plan-menu-go-to", "review-a-plan", menu_go_to),
    State("plan-card-go-to", "review-a-plan", card_go_to),
    State("plan-select-mode", "review-a-plan", select_mode),
    State(
        "plan-thread-in-panel",
        "review-a-plan",
        thread_by_marker,
        window=WINDOWS["phone"],
    ),
    State("plan-more", "review-a-plan", more_menu),
    State("plan-menu-search", "review-a-plan", menu_search),
    State("plan-capture", "review-a-plan", capture_area),
    State(
        "plan-capture-drag",
        "review-a-plan",
        capture_small_drag,
        window=Window((390, 740)),
    ),
    State(
        "plan-versions-touch",
        "review-a-plan",
        versions_menu,
        window=WINDOWS["phone"],
    ),
    State(
        "plan-versions-seen",
        "review-a-plan",
        versions_last_seen,
        region=".lf-fp-opened",
    ),
    State("plan-card-reply-long", "review-a-plan", card_reply_long),
    State("plan-card-reply-error", "review-a-plan", card_reply_error),
    State("plan-panel-reply-long", "review-a-plan", panel_reply_long),
    State("plan-page-comment-long", "review-a-plan", page_comment_long),
    State(
        "plan-page-comment-send-shown",
        "review-a-plan",
        page_comment_send_shown,
        region=".lf-fp-row",
    ),
    State(
        "plan-page-comment-error",
        "review-a-plan",
        page_comment_error,
        region=".lf-fp-row",
    ),
    State(
        "plan-page-comment-empty",
        "review-a-plan",
        page_comment_empty,
        region=".lf-fp-row",
    ),
    State(
        "plan-page-comment-resting",
        "review-a-plan",
        page_comment_resting,
        region=".lf-fp-row",
    ),
    State(
        "plan-card-reply-empty",
        "review-a-plan",
        card_reply_empty,
        region=".lf-margin-preview .lf-thread-reply",
    ),
    State(
        "plan-card-rewrite-empty",
        "review-a-plan",
        card_rewrite_empty,
        region=".lf-margin-preview .lf-msg:has(:focus)",
    ),
    State(
        "plan-panel-reply-empty",
        "review-a-plan",
        panel_reply_empty,
        region=".lf-fp-row",
    ),
    State(
        "plan-panel-rewrite-grown",
        "review-a-plan",
        panel_rewrite_grown,
        window=Window((1280, 700)),
        region=".lf-fp-opened",
    ),
    State(
        "plan-panel-dictating", "review-a-plan", panel_dictating, region=".lf-fp-row"
    ),
    State(
        "plan-option-empty", "review-a-plan", option_empty, region=".lf-options-write"
    ),
    State(
        "proxy-note-own-annotations",
        "page-annotations",
        proxy_note_own_annotations,
    ),
    State("proxy-note-paragraph", "pr-walkthrough", proxy_note_paragraph),
    State("proxy-note-row", "pr-walkthrough", proxy_note_row),
    State("proxy-drawing", "pr-walkthrough", proxy_drawing),
    State("proxy-part", "pr-walkthrough", proxy_part),
    State("proxy-gloss", "pr-walkthrough", proxy_gloss),
    State("plan-card-reply-resolved", "review-a-plan", card_reply_resolved),
    State("plan-card-reply-narrowed", "review-a-plan", card_reply_narrowed),
    State("plan-card-reply-hidden", "review-a-plan", card_reply_hidden),
    State("plan-card-reply-hidden-resumed", "review-a-plan", card_reply_hidden_resumed),
    State("section-ring-keyboard", "review-a-plan", section_ring_by_keyboard),
    State("plan-marks", "review-a-plan", plan_marks),
    State("plan-marks-draft", "review-a-plan", plan_marks_draft),
    State(
        "plan-card-reply-resolved-elsewhere",
        "review-a-plan",
        card_reply_resolved_elsewhere,
        region=".lf-margin-preview",
    ),
    State("triage-anchored-comment-box", "triage-board", anchored_comment_box),
    State(
        "triage-anchored-comment-box-send-focused",
        "triage-board",
        anchored_comment_box_send_focused,
    ),
    State(
        "triage-anchored-comment-box-empty",
        "triage-board",
        anchored_comment_box_empty,
        region=".lf-anchored-comment-box-draft .lf-compose-field",
    ),
    State(
        "triage-anchored-comment-box-resting",
        "triage-board",
        anchored_comment_box_resting,
        region=".lf-anchored-comment-box",
    ),
    State(
        "triage-anchored-comment-box-error",
        "triage-board",
        anchored_comment_box_error,
        region=".lf-anchored-comment-box",
    ),
    State(
        "triage-anchored-comment-box-caret-motion",
        "triage-board",
        anchored_comment_box_caret_motion,
        region=".lf-anchored-comment-box",
    ),
    State(
        "triage-anchored-comment-box-space",
        "triage-board",
        anchored_comment_box_space,
        window=Window((362, 900)),
    ),
    State(
        "triage-anchored-comment-box-scrolling",
        "triage-board",
        anchored_comment_box_scrolling,
        region=".lf-anchored-comment-box",
    ),
    State(
        "triage-anchored-comment-box-long", "triage-board", anchored_comment_box_long
    ),
    State(
        "triage-anchored-comment-box-sent", "triage-board", anchored_comment_box_sent
    ),
    State(
        "plan-anchored-comment-box-sent-zoomed",
        "review-a-plan",
        anchored_comment_box_sent_zoomed,
        window=Window((1200, 900)),
    ),
    State("alert-queue-tally", "alert-review", tally_after_an_answer),
    State(
        "option-send-hover",
        "feature-gallery",
        option_send_hover,
        region="#bg-choice",
    ),
    State("alert-option-long", "alert-review", option_long),
    State(
        "alert-option-own-words",
        "alert-review",
        option_own_words,
        region="#ar-canary-choice",
    ),
    State("alert-options-in-pane", "alert-review", options_in_pane),
    State("ideas-ask", "ideas-to-implement", ask_by_keyboard),
    State(
        "pr-question-marker",
        "pr-walkthrough",
        question_marker_by_keyboard,
        region="#pr-approval-decision",
    ),
    State(
        "steps",
        "security-boundary",
        steps_in_view,
        region="#security-contract-list",
    ),
    State("stacked-disclosures", "security-boundary", disclosures_in_view),
    State(
        "deep-record-open",
        "security-boundary",
        deep_record_open,
        region="#security-states",
    ),
    State(
        "security-flow",
        "security-boundary",
        security_flow,
        region="#security-before-flow",
    ),
    State(
        "breakout-captions-scrolled",
        "breakout-table-caption",
        breakout_captions_scrolled,
        window=Window(WINDOWS["phone"].size),
    ),
    State(
        "table-scrolled-sideways",
        "security-boundary",
        table_scrolled_sideways,
        window=Window(WINDOWS["phone"].size),
        region="#security-vendor-table",
    ),
    State("triage-grabbed", "triage-board", card_grabbed),
    State("triage-dragged", "triage-board", card_dragged),
    State("walkthrough-body", "pr-walkthrough", into_the_body),
    State(
        "progress-body-short", "live-progress", into_the_body, window=Window((900, 600))
    ),
    State("walkthrough-calls", "pr-walkthrough", call_tree, region="#pr-call-diagram"),
    State("diagram-flow", "pr-walkthrough", diagram_flow, region="#pr-flow-diagram"),
    State("diagram-shape-comment", "pr-walkthrough", diagram_shape_comment),
    State("walkthrough-code", "pr-walkthrough", code_note),
    State("walkthrough-diff-comment", "pr-walkthrough", diff_line_anchored_comment_box),
    State("walkthrough-copy-hover", "pr-walkthrough", code_copy_by_pointer),
    State("walkthrough-copy-keyboard", "pr-walkthrough", code_copy_by_keyboard),
    State(
        "walkthrough-path-keyboard",
        "pr-walkthrough",
        diff_path_by_keyboard,
        window=Window(WINDOWS["phone"].size),
    ),
    State(
        "diff-source-pointer",
        "diff-thread-gallery",
        diff_source_by_pointer,
        window=Window((600, 900)),
        region="#dfg-scroll .lf-diff-file",
    ),
    State(
        "diff-source-keyboard",
        "diff-thread-gallery",
        diff_source_by_keyboard,
        window=Window((600, 900)),
        region="#dfg-scroll .lf-diff-file",
    ),
    State(
        "walkthrough-source-touch",
        "pr-walkthrough",
        code_source_by_touch,
        window=WINDOWS["phone"],
    ),
    State("ship-thread", "ship-review", element_thread),
    State(
        "plan-card-choice-keyboard",
        "review-a-plan",
        card_choice_by_keyboard,
        region=THREAD_REGION,
    ),
    State(
        "ship-card-ask-keyboard",
        "ship-review",
        card_ask_by_keyboard,
        region=THREAD_REGION,
    ),
    State(
        "ship-card-message-keyboard",
        "ship-review",
        card_message_by_keyboard,
        region=".lf-margin-preview",
    ),
    State("ship-tasks", "ship-review", ship_tasks, region="#off-readiness"),
    State("ship-answered", "ship-review", ship_answered, region=".lf-fp-opened"),
    State(
        "ship-thread-open", "ship-review", element_thread_open, region="#off-t-vendor"
    ),
    State(
        "ship-option-thread-open",
        "ship-review",
        option_thread_open,
        region="#off-workaround-review",
    ),
    State(
        "ship-card-more-room", "ship-review", card_more_room, window=Window((1440, 600))
    ),
    State(
        "ship-card-short-window",
        "ship-review",
        card_by_pointer,
        window=Window((1440, 480)),
    ),
    State("questions-question", "review-a-plan", questions_question),
    State("questions-thread-choice", "review-a-plan", questions_thread_choice),
    State("questions", "corpus", questions),
    State("tasks", "corpus", tasks),
    State("tasks-running", "review-a-plan", tasks_running),
    State("hub-questions", "command-hub", questions),
    State("hub-choice", "command-hub", questions_choice),
    State("hub-choice-answered", "command-hub", questions_choice_answered),
    State("hub-tasks", "command-hub", tasks),
    State(
        "questions-answer-held",
        "catch-up",
        questions_long_answer_held,
        window=WINDOWS["phone"],
    ),
    State("hub-workers", "command-hub", hub_workers),
    State("hub-draft-typing", "command-hub", draft_typing),
    State("sort-pane", "rust-sort", pane_focused),
    State("sort-aim-cut", "rust-sort", aim_cut_by_pane),
    State("sort-design-label-cut", "rust-sort", design_label_cut_by_pane),
    # Each page the corpus composes, as it loads, named after its file.
    *(State(source.stem, source.stem) for source in corpus_sources()),
)
