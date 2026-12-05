"""File editing stays quiet while saves, external changes and conflicts preserve work."""

import os
import re

from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    consume_browser_errors,
    expect_preview_words,
    holding,
    http_error_console,
    leaf_page,
    open_page,
    primed,
    rendered,
    resized,
    scroll_settled,
)

from leaf.source.file_bindings import bind_file


def test_file_editor_saves_quietly_and_preserves_inflight_edits(
    browser, serve, tmp_path
):
    file = tmp_path / "notes.md"
    file.write_text("# Notes\n\nOriginal.\n")
    url = serve(
        leaf_page(
            "Notes",
            '<h1>Notes</h1><p>Changes save automatically.</p><lf-file-editor id="notes-file" binding="notes"></lf-file-editor>',
        ),
        packages=["file-editor"],
    )
    bind_file(serve.page_dir, "notes", file)

    # The clock runs the editor's save timers. Playwright's clock also takes
    # requestAnimationFrame onto its own timers, which moves CodeMirror's measuring
    # frame off the browser's: a starved host then paints the lines' estimated
    # heights and corrects them after the watch has closed the keystroke's rendering,
    # a move no user's browser makes. So frames stay the browser's.
    def prepare(page):
        page.clock.install()
        page.add_init_script(
            """for (const name of ["requestAnimationFrame", "cancelAnimationFrame"])
              window[name] = window.__pwClock.builtins[name].bind(window);"""
        )

    page = open_page(primed(browser, prepare), live_url(url))
    widget = page.locator("lf-file-editor")
    editor = widget.get_by_role("textbox", name="File contents", exact=True)
    status = widget.locator(".lf-file-editor-status")
    conflict = widget.get_by_role("button", name="Changed on disk", exact=True)
    expect(editor).to_have_attribute("aria-readonly", "false")
    expect(widget.get_by_role("button")).to_have_count(0)

    def choose(name, role="menuitem"):
        widget.locator("[aria-haspopup=menu]").click()
        widget.get_by_role(role, name=name, exact=True).click()

    def replace(text):
        editor.click()
        editor.press("ControlOrMeta+a")
        page.keyboard.insert_text(text)

    def file_write(request):
        return request.method == "POST" and request.url.endswith("/api/files/notes")

    def receipt(text):
        return page.expect_response(
            lambda response: (
                file_write(response.request)
                and response.status == 200
                and response.request.post_data_json["text"] == text
            )
        )

    def caret_visible():
        page.wait_for_function(
            """() => {
              const root = document.querySelector('lf-file-editor');
              const caret = root.querySelector('.lf-file-editor-edit .cm-cursor');
              if (!caret) return false;
              const cursor = caret.getBoundingClientRect();
              const port = root.querySelector('.lf-file-editor-edit .cm-scroller').getBoundingClientRect();
              return cursor.top >= port.top && cursor.bottom <= port.bottom;
            }"""
        )

    # The editor's room, measured from the widget's top: a failure and a conflict
    # each say so in the header's status, and neither moves the editor until the
    # reader opens the comparison.
    def editor_room():
        return widget.evaluate(
            """host => {
              const edit = host.querySelector('.lf-file-editor-edit');
              const box = edit.getBoundingClientRect();
              return [box.top - host.getBoundingClientRect().top, box.height];
            }"""
        )

    resting_room = editor_room()

    # Observe the actual visible status through an ordinary fast save.
    status.evaluate(
        "node => { window.fileStatusWords = []; new MutationObserver(() => window.fileStatusWords.push(node.innerText)).observe(node, {childList:true, subtree:true, characterData:true, attributes:true}); }"
    )
    with receipt("# First edit\n"):
        replace("# First edit\n")
    assert file.read_text() == "# First edit\n"
    expect(status).to_have_text("Auto-saves", use_inner_text=True)
    assert page.evaluate("window.fileStatusWords.every(text => text === 'Auto-saves')")

    # Hold one real request; its old receipt must not erase later typing or clear
    # slow-save feedback while the following snapshot is still pending.
    held = []

    def hold_writes(route):
        if route.request.method == "POST":
            held.append(route)
            page.evaluate("count => window.heldFileWrites = count", len(held))
        else:
            route.continue_()

    page.route("**/api/files/notes", hold_writes)
    with page.expect_request(file_write):
        replace("# Pending\n")
        page.clock.run_for(600)
    page.wait_for_function("window.heldFileWrites === 1")
    expect(status).to_have_text("Auto-saves", use_inner_text=True)
    page.clock.run_for(1100)
    expect(status).to_have_text("Saving changes…", use_inner_text=True)
    page.keyboard.insert_text("More typing.\n")
    with page.expect_request(
        lambda request: (
            file_write(request)
            and request.post_data_json["text"] == "# Pending\nMore typing.\n"
        )
    ):
        held[0].continue_()
        page.clock.run_for(100)
    page.wait_for_function("window.heldFileWrites === 2")
    expect(editor).to_be_focused()
    expect(status).to_have_text("Saving changes…", use_inner_text=True)
    with receipt("# Pending\nMore typing.\n"):
        held[1].continue_()
    expect(status).to_have_text("Auto-saves", use_inner_text=True)
    assert file.read_text() == "# Pending\nMore typing.\n"
    page.unroute("**/api/files/notes", hold_writes)
    page.clock.resume()

    # An external clean update follows without replacing the editing owner. The
    # page's news names the write; nothing reads the file on a timer.
    file.write_text("# External\n")
    expect(editor).to_contain_text("External")
    # These words were acknowledged on disk. This explicit external replacement
    # should update the clean editor; it is not an unsaved composition being lost.
    page.evaluate("lfWordsJudged()")
    consume_browser_errors(
        page,
        {"code": "words-left-screen", "words": "# PendingMore typing."},
    )

    # A failed write keeps the buffer editable, and Retry saves the newest text.
    def fail_write(route):
        route.abort() if route.request.method == "POST" else route.continue_()

    page.route("**/api/files/notes", fail_write)
    failed_draft = "\n" * 40 + "# Draft\n"
    replace(failed_draft)
    page.clock.run_for(600)
    retry = widget.get_by_role("button", name="Retry", exact=True)
    expect(retry).to_be_visible()
    expect(status).to_have_text("Not saved", use_inner_text=True)
    expect_preview_words(status, "The page's server did not answer.")
    expect(retry).to_have_accessible_description("The page's server did not answer.")
    assert editor_room() == resting_room
    expect(editor).to_have_attribute("aria-readonly", "false")
    caret_visible()
    page.keyboard.insert_text("Retained.\n")
    failed_draft += "Retained.\n"
    page.unroute("**/api/files/notes", fail_write)

    # A proxy's page names only a status, and the editor still says a sentence.
    def bad_gateway(route):
        if route.request.method == "POST":
            route.fulfill(status=502, content_type="text/html", body="<h1>Bad</h1>")
        else:
            route.continue_()

    page.route("**/api/files/notes", bad_gateway)
    retry.click()
    expect_preview_words(status, "The page's server answered HTTP 502.")
    page.unroute("**/api/files/notes", bad_gateway)
    held.clear()
    page.evaluate("window.heldFileWrites = 0")
    page.route("**/api/files/notes", hold_writes)
    with page.expect_request(file_write):
        retry.click()
    page.wait_for_function("window.heldFileWrites === 1")
    # A retry can become a conflict while the reader resumes typing. The status
    # says so in place, leaving the editor and its active caret where they were.
    editor.focus()
    file.write_text("# Changed during retry\n")
    held[0].continue_()
    page.clock.run_for(100)
    expect(conflict).to_be_visible()
    expect(status).to_have_text("Changed on disk", use_inner_text=True)
    assert editor_room() == resting_room
    expect(editor).to_be_focused()
    caret_visible()
    page.unroute("**/api/files/notes", hold_writes)

    # Keep the compared disk version stable until the reader chooses. A background
    # read must not occupy the save path and silently swallow that choice, even when
    # the page stamps the file anew.
    held_reads = []

    def hold_reads(route):
        if route.request.method == "POST":
            route.continue_()
        else:
            held_reads.append(route)

    page.route("**/api/files/notes", hold_reads)
    with page.expect_response(lambda response: response.url.endswith("/api/state")):
        os.utime(file)
    assert not held_reads
    with receipt(failed_draft):
        choose("Save draft")
    expect(status).to_have_text("Auto-saves", use_inner_text=True)
    expect(editor).to_be_focused()
    assert file.read_text() == failed_draft
    page.unroute("**/api/files/notes", hold_reads)
    # The save moved the stamp too; the read that follows it is answered now.
    for route in held_reads:
        route.continue_()
    consume_browser_errors(
        page,
        "Failed to load resource: net::ERR_FAILED",
        http_error_console(502),
        http_error_console(409),
    )

    # Two versions remain available after a stale save. Explicit replacement
    # checks the displayed disk revision again instead of force-writing.
    held.clear()
    draft = "# My version\n" + "".join(f"Draft line {i}.\n" for i in range(40))
    page.evaluate("window.heldFileWrites = 0")
    page.route("**/api/files/notes", hold_writes)
    with page.expect_request(file_write):
        replace(draft)
        page.clock.run_for(600)
    page.wait_for_function("window.heldFileWrites === 1")
    caret_visible()
    file.write_text("# Other version\n")
    held[0].continue_()
    page.clock.run_for(100)
    expect(conflict).to_be_visible()
    expect(editor).to_be_focused()
    caret_visible()
    page.keyboard.insert_text("Still typing.\n")
    draft += "Still typing.\n"
    expect(editor).to_contain_text("Still typing.")
    assert file.read_text() == "# Other version\n"
    page.unroute("**/api/files/notes", hold_writes)

    # The conflict's choices are a menu the keyboard walks, and Escape puts it away
    # onto the control that opened it.
    conflict.focus()
    page.keyboard.press("Enter")
    menu = widget.get_by_role("menu", name="The file changed on disk")
    expect(menu).to_be_visible()
    expect(widget.get_by_role("menuitemcheckbox", name="Compare")).to_be_focused()
    page.keyboard.press("ArrowDown")
    expect(widget.get_by_role("menuitem", name="Save draft")).to_be_focused()
    # The page's letters wait while the reader stands in the menu, as in any ARIA menu.
    page.keyboard.press("c")
    expect(menu).to_be_visible()
    expect(widget.get_by_role("menuitem", name="Save draft")).to_be_focused()
    page.keyboard.press("Escape")
    expect(menu).to_be_hidden()
    expect(conflict).to_be_focused()
    # Tab puts it away too, moving on from the control that opened it.
    page.keyboard.press("Enter")
    expect(widget.get_by_role("menuitemcheckbox", name="Compare")).to_be_focused()
    page.keyboard.press("Tab")
    expect(menu).to_be_hidden()
    expect(conflict).not_to_be_focused()
    assert widget.evaluate(
        "host => host.querySelector('.lf-file-editor-edit :focus') != null"
    )

    # Compare opens both versions below the editor, on the reader's press alone.
    comparison = widget.get_by_role("textbox", name="Compare versions", exact=True)
    expect(comparison).to_have_count(0)
    conflict.focus()
    page.keyboard.press("Enter")
    expect(widget.get_by_role("menuitemcheckbox", name="Compare")).to_be_focused()
    page.keyboard.press("Enter")
    expect(comparison).to_have_attribute("aria-readonly", "true")
    expect(widget.locator(".cm-deletedText")).to_contain_text("Other")
    expect(comparison).to_contain_text("version")
    expect(conflict).to_be_focused()
    expect(widget.locator("[role=menuitemcheckbox]")).to_have_attribute(
        "aria-checked", "true"
    )
    # The two share the editing room, each scrolling inside its own half.
    halves = widget.evaluate(
        """host => ['.lf-file-editor-edit', '.lf-file-editor-comparison'].map(
             name => host.querySelector(name).getBoundingClientRect().height)"""
    )
    assert min(halves) > 100, halves

    # A failed Save draft keeps the conflict's control and every choice, the open
    # comparison included: the control says the draft is not saved and carries the
    # failure as its description, and Save draft again is the retry.
    page.route("**/api/files/notes", fail_write)
    choose("Save draft")
    not_saved = widget.get_by_role("button", name="Not saved", exact=True)
    expect(not_saved).to_have_accessible_description(
        "The page's server did not answer."
    )
    expect(status).to_have_text("Not saved", use_inner_text=True)
    assert editor_room()[0] == resting_room[0]
    expect(retry).to_be_hidden()
    expect(comparison).to_be_visible()
    page.unroute("**/api/files/notes", fail_write)
    editor.focus()
    page.keyboard.insert_text("Recovered.\n")
    draft += "Recovered.\n"
    with receipt(draft):
        choose("Save draft")
    expect(widget.get_by_role("button")).to_have_count(0)
    expect(comparison).to_have_count(0)
    assert editor_room() == resting_room
    expect(status).to_have_text("Auto-saves", use_inner_text=True)
    expect(editor).to_be_focused()
    assert file.read_text() == draft

    # When a focused Retry becomes a conflict, the disappearing button returns typing
    # to the retained editor rather than the document body. A save with no answer may
    # have reached the file, so Retry reads it first, and that read finds the file
    # moved. A file that moves again while the reader weighs the conflict is read once
    # they take the file version, rather than leaving the editor on the compared one.
    page.route("**/api/files/notes", fail_write)
    replace("# Mine\n")
    page.clock.run_for(600)
    expect(retry).to_be_visible()
    page.unroute("**/api/files/notes", fail_write)
    held_reads.clear()
    page.route("**/api/files/notes", hold_reads)
    retry.click()
    holding(page, held_reads, 1, "the retry read")
    expect(retry).to_be_focused()
    file.write_text("# Compared\n")
    held_reads[0].continue_()
    page.clock.run_for(100)
    expect(retry).to_be_hidden()
    expect(conflict).to_be_visible()
    expect(editor).to_be_focused()
    caret_visible()
    assert file.read_text() == "# Compared\n"
    page.unroute("**/api/files/notes", hold_reads)
    for route in held_reads[1:]:
        route.continue_()
    with page.expect_response(lambda response: response.url.endswith("/api/state")):
        file.write_text("# Newest\n")
    choose("Use file version")
    expect(editor).to_contain_text("Newest")
    page.keyboard.press("ControlOrMeta+z")
    rendered(page)
    expect(editor).to_have_text("# Newest")
    assert file.read_text() == "# Newest\n"
    consume_browser_errors(
        page,
        http_error_console(409),
        "Failed to load resource: net::ERR_FAILED",
    )


def test_picking_a_file_under_an_open_panel_brings_it_clear(browser, serve, tmp_path):
    """With the floating panel opened over an editor in a pane at the window's foot by
    a draft of several lines, opening a file from the tree scrolls the page until the
    editor clears the panel, as a destination it covers is brought clear of it."""
    for name in ("values", "alerts"):
        (tmp_path / f"{name}.yaml").write_text(f"# {name}.yaml\n")
    url = serve(
        leaf_page(
            "Deploy files",
            """<header><h1>Deploy files</h1></header>
            <div id="regions">
              <lf-pane id="files-pane" label="Files">
                <lf-file-tree id="files" for="config"></lf-file-tree></lf-pane>
              <lf-pane id="notes-pane" label="Notes"><div><p>Notes</p></div></lf-pane>
              <lf-pane id="editor-pane" label="File">
                <lf-file-editor id="config" binding="values alerts"></lf-file-editor>
              </lf-pane>
            </div>""",
            head="""<style>
#regions { display: grid; grid-template-columns: 16rem 1fr; grid-template-rows: 1fr 20rem; }
#files-pane { grid-row: 1 / span 2; }
</style>""",
            layout="workspace",
        ),
        packages=["file-editor", "file-tree"],
    )
    for name in ("values", "alerts"):
        bind_file(serve.page_dir, name, tmp_path / f"{name}.yaml")
    page = open_page(browser, live_url(url))
    resized(page, 1200, 900)
    editor = page.locator("lf-file-editor")
    expect(
        editor.get_by_role("textbox", name="File contents", exact=True)
    ).to_contain_text("values.yaml")
    page.evaluate(
        """() => document.body.append(
          Object.assign(document.createElement("div"), {style: "height: 600px"}))"""
    )
    page.locator("body").focus()
    page.keyboard.press("c")
    for line in range(8):
        page.keyboard.type(f"line {line}")
        page.keyboard.press("Shift+Enter")
    page.wait_for_function(
        "innerHeight - document.querySelector('.lf-floating-panel .lf-fp-card')"
        ".getBoundingClientRect().top > 200"
    )
    page.locator("lf-file-tree").get_by_role("treeitem", name="alerts.yaml").click()
    expect(editor.locator(".lf-file-editor-name")).to_have_text("alerts.yaml")
    # The editor shows the file before the landing starts the page's scroll, which
    # names the file in the address as it starts (features/anchor-travel.js, `arrive`).
    expect(page).to_have_url(re.compile("#config:alerts$"))
    scroll_settled(page)
    # The open panel's card starts where it covers the page.
    panel_top, editor_end = editor.evaluate("""host => {
      const card = document.querySelector(".lf-floating-panel .lf-fp-card");
      return [card.getBoundingClientRect().top, host.getBoundingClientRect().bottom];
    }""")
    assert editor_end <= panel_top, (editor_end, panel_top)
