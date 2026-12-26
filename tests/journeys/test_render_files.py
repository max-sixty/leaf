"""File editing stays quiet while saves, external changes and conflicts preserve work."""

import os
import re

import pytest
from browser.threads import paste
from leaf_support import run_leaf
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    NO_ANSWER_CONSOLE,
    clocked,
    consume_browser_errors,
    hold_routes,
    holding,
    http_error_console,
    leaf_page,
    let_window_focus_go,
    one_frame,
    open_page,
    rendered,
    resized,
    scroll_settled,
    told,
    wait_until_ready,
    word_point,
)


def test_file_editor_saves_quietly_and_preserves_inflight_edits(
    browser, serve, tmp_path
):
    file = tmp_path / "notes.md"
    file.write_text("# Notes\n\nOriginal.\n")
    url = serve(
        leaf_page(
            "Notes",
            '<h1>Notes</h1><p>Changes save automatically.</p><lf-file-editor id="notes-file" source="notes"></lf-file-editor>',
        ),
        packages=["file-editor"],
    )
    run_leaf("file", "bind", serve.page_dir, "notes", file)
    # The clock runs the editor's save timers; CodeMirror measures its lines in the
    # browser's own frames, as it does for a user.
    page = open_page(clocked(browser, native_frames=True), live_url(url))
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
        # Firefox composes insert_text's literal newlines. They disappear from
        # textContent when CodeMirror draws the lines as separate blocks. Paste
        # into an empty field and keep autosave from seeing the empty edit.
        page.clock.pause_at(page.evaluate("Date.now() / 1000") + 1)
        page.keyboard.press("Delete")
        paste(page, text)
        page.clock.run_for(600)
        page.clock.resume()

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
    page.wait_for_function("window.heldFileWrites === 1")
    expect(status).to_have_text("Auto-saves", use_inner_text=True)
    page.clock.run_for(1100)
    expect(status).to_have_text("Saving changes…", use_inner_text=True)
    page.keyboard.type("More typing.\n")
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
    retry = widget.get_by_role("button", name="Retry", exact=True)
    expect(retry).to_be_visible()
    expect(status).to_have_text("Not saved", use_inner_text=True)
    expect(status).to_have_attribute("title", "The page's server did not answer.")
    expect(retry).to_have_accessible_description("The page's server did not answer.")
    assert editor_room() == resting_room
    expect(editor).to_have_attribute("aria-readonly", "false")
    caret_visible()
    page.keyboard.type("Retained.\n")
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
    expect(status).to_have_attribute("title", "The page's server answered HTTP 502.")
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
    expect(conflict).to_have_text("Changed on disk", use_inner_text=True)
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
        NO_ANSWER_CONSOLE,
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
    page.wait_for_function("window.heldFileWrites === 1")
    caret_visible()
    file.write_text("# Other version\n")
    held[0].continue_()
    page.clock.run_for(100)
    expect(conflict).to_be_visible()
    expect(editor).to_be_focused()
    caret_visible()
    page.keyboard.type("Still typing.\n")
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
    expect(not_saved).to_have_text("Not saved", use_inner_text=True)
    assert editor_room()[0] == resting_room[0]
    expect(retry).to_be_hidden()
    expect(comparison).to_be_visible()
    page.unroute("**/api/files/notes", fail_write)
    editor.focus()
    page.keyboard.type("Recovered.\n")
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
        NO_ANSWER_CONSOLE,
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
                <lf-file-editor id="config" source="values alerts"></lf-file-editor>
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
        run_leaf("file", "bind", serve.page_dir, name, tmp_path / f"{name}.yaml")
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


def test_a_markdown_preview_follows_the_editor_and_a_line_link_centres_its_line(
    browser, serve, tmp_path
):
    """A rendered copy bound to the editor with `for` follows what the reader types once
    the typing rests, and its passages name the file, so a comment on one says which
    file it is about. Its code is coloured and its formulas typeset while the editor
    colours the same file beside it, and the file's link to one of its headings lands
    there. A link naming a line far down the file, followed or loaded, brings that line
    to the middle of the editor rather than its foot."""
    file = tmp_path / "README.md"
    file.write_text(
        "# Notes\n\nCost: $`c(x) = h\\,x`$ a request, [as at the end](#the-end), "
        "beside [the regions](#regions).\n\n"
        '```json\n{"floor": 300000}\n```\n\n'
        + "\n\n".join(f"Paragraph {number}." for number in range(1, 201))
        + "\n\n## The end\n\n> ## Notes\n\n## Source\n"
    )
    url = serve(
        leaf_page(
            "Notes",
            '<main class="layout-workspace"><header><h1>Notes</h1>'
            '<p><a id="to-line" href="#notes-file:notes:307">paragraph 150</a></p>'
            '</header><div id="regions" style="display: grid; '
            'grid-template-columns: 1fr 1fr">'
            '<lf-pane id="source" label="Source">'
            '<lf-file-editor id="notes-file" source="notes"></lf-file-editor></lf-pane>'
            '<lf-pane id="rendered" label="Rendered"><lf-text-document id="preview" '
            'for="notes-file" label="README.md" preview="markdown"></lf-text-document>'
            "</lf-pane></div></main>",
        ),
        packages=["file-editor"],
    )
    run_leaf("file", "bind", serve.page_dir, "notes", file)
    page = open_page(browser, live_url(url))
    widget = page.locator("lf-file-editor")
    editor = widget.get_by_role("textbox", name="File contents", exact=True)
    preview = page.locator("#preview .lf-text-document-preview")
    expect(preview.get_by_role("heading", name="Notes", level=1)).to_be_visible()

    expect(preview).to_have_attribute("data-lf-identity", "preview:notes")
    expect(preview.locator("code.language-math[data-lf-formula]")).to_have_count(1)
    expect(preview.locator("code.language-json")).to_have_attribute(
        "data-lf-syntax", "json"
    )
    assert preview.locator("code.language-json").evaluate(
        """code => [...CSS.highlights].some(
          ([name, h]) => name.startsWith('lf-syntax-')
            && [...h].some(r => code.contains(r.startContainer)))"""
    )
    preview.get_by_role("link", name="as at the end").click()
    expect(preview.get_by_role("heading", name="The end")).to_be_in_viewport()
    # A fragment naming no heading of the file names the page's own place.
    expect(preview.get_by_role("link", name="the regions")).to_have_attribute(
        "href", "#regions"
    )
    # A heading's address is GitHub's, counted past one an earlier heading took, and
    # never a reading's own key.
    assert page.locator("#preview").evaluate(
        """element => ["preview:notes-1", "preview:source"].map((key) =>
          element.querySelector(`[data-lf-address="${key}"]`)?.localName)"""
    ) == ["h2", "h2"]
    centred = """() => {
      const root = document.querySelector('lf-file-editor');
      const line = root.querySelector('.cm-activeLine').getBoundingClientRect();
      const port = root.querySelector('.cm-scroller').getBoundingClientRect();
      const middle = (line.top + line.bottom) / 2 - port.top;
      return Math.abs(middle - port.height / 2) < port.height / 6;
    }"""

    page.locator("#to-line").click()
    expect(editor).to_be_focused()
    expect(editor.locator(".cm-activeLine")).to_have_text("Paragraph 150.")
    page.wait_for_function(centred)

    with page.expect_response(
        lambda response: (
            response.request.method == "POST"
            and response.url.endswith("/api/files/notes")
            and "Typed here. Paragraph 150." in response.request.post_data_json["text"]
        )
    ):
        page.keyboard.insert_text("Typed here. ")
    expect(preview).to_contain_text("Typed here. Paragraph 150.")
    assert "Typed here. Paragraph 150." in file.read_text()

    loaded = open_page(browser, live_url(url) + "#notes-file:notes:307")
    loaded_editor = loaded.locator("lf-file-editor").get_by_role(
        "textbox", name="File contents", exact=True
    )
    expect(loaded_editor.locator(".cm-activeLine")).to_have_text(
        "Typed here. Paragraph 150."
    )
    loaded.wait_for_function(centred)


def test_a_preview_bound_to_a_file_follows_each_write_with_or_without_an_editor(
    browser, serve, tmp_path
):
    """A Markdown preview bound by `source` to a file the page binds shows each save
    of the editor beside it and, on a page with no editor, each write to the file from
    elsewhere, as an agent's. What it draws names the file's source and revision, which
    a comment on its words records. An editor open before the page bound its file,
    holding nothing of its own, reads the file once the page binds it, as the preview
    shows it."""
    file = tmp_path / "README.md"
    file.write_text("# Notes\n\nFirst words.\n")
    preview_markup = (
        '<lf-text-document id="preview" source="notes" preview="markdown">'
        "</lf-text-document>"
    )
    edited = serve(
        leaf_page(
            "Notes",
            '<h1>Notes</h1><lf-file-editor id="notes-file" source="notes">'
            f"</lf-file-editor>{preview_markup}",
        ),
        packages=["file-editor"],
    )
    edited_dir = serve.page_dir
    alone = serve(leaf_page("Notes", f"<h1>Notes</h1>{preview_markup}"))
    run_leaf("file", "bind", serve.page_dir, "notes", file)

    page = open_page(browser, live_url(edited))
    editor = page.locator("lf-file-editor").get_by_role(
        "textbox", name="File contents", exact=True
    )
    expect(editor).to_contain_text(
        "No file is bound as 'notes'. Run `leaf file bind` to choose one."
    )
    run_leaf("file", "bind", edited_dir, "notes", file)
    told(page)
    preview = page.locator("#preview .lf-text-document-preview")
    expect(preview).to_contain_text("First words.")
    expect(preview).to_have_attribute("data-lf-source", "notes")
    expect(editor).to_contain_text("First words.")
    editor.click()
    page.keyboard.press("ControlOrMeta+End")
    page.keyboard.insert_text("Typed in the editor.")
    expect(preview).to_contain_text("Typed in the editor.")

    reader = open_page(browser, live_url(alone))
    shown = reader.locator("#preview .lf-text-document-preview")
    expect(shown).to_contain_text("Typed in the editor.")
    revision = shown.get_attribute("data-lf-source-revision")
    file.write_text(file.read_text() + "\n\nAdded elsewhere.\n")
    told(reader)
    expect(shown).to_contain_text("Added elsewhere.")
    expect(shown).not_to_have_attribute("data-lf-source-revision", revision or "")


def test_sample_file_editor_resize_keeps_classic_scrollbars_inside_its_document(
    scrollbar_browser, serve
):
    """A desktop horizontal scrollbar must not invoke a cross-frame mobile reveal."""
    page = open_page(
        scrollbar_browser,
        serve(
            leaf_page(
                "File editor containment",
                """
<h1>Containing page</h1><button id="owner">Containing owner</button>
<div style="height:1400px"></div>
<lf-sample id="practice" label="File practice" window>
  <template id="practice-source" data-sample>
    <style>
      html { overflow-x:scroll !important; }
      ::-webkit-scrollbar { width:16px; height:16px; background:#ddd; }
      ::-webkit-scrollbar-thumb { background:#888; }
    </style>
    <script type="module">
      let height = 220;
      // Capturing, since the key that lets go of the editor scrolled away stops there.
      document.addEventListener('keydown', event => {
        if (event.key !== 'F2') return;
        event.preventDefault();
        document.querySelector('#file').style.setProperty(
          '--lf-file-editor-height', `${height}px`);
        height -= 40;
      }, true);
    </script>
    <h1>File practice</h1><div style="width:3000px;height:4px"></div>
    <lf-file-editor id="file" source="notes"></lf-file-editor>
    <div style="height:3000px"></div>
  </template>
</lf-sample>
<div style="height:1400px"></div>
""",
            ),
            packages=["file-editor"],
        ),
    )
    sample = page.locator("#practice")
    expect(sample).to_have_attribute("data-lf-load-state", "ready")
    frame = sample.locator("iframe")
    child = frame.element_handle().content_frame()
    editor = child.get_by_role("textbox", name="File contents", exact=True)
    expect(editor).to_have_attribute("aria-readonly", "true")
    # The status says why it can't save when pointed at.
    expect(child.locator(".lf-file-editor-status")).to_have_attribute(
        "title", "No file is bound as 'notes'. Run `leaf file bind` to choose one."
    )
    expect(child.locator(".cm-placeholder")).to_have_text(
        "No file is bound as 'notes'. Run `leaf file bind` to choose one."
    )
    editor.click()
    expect(editor).to_be_focused()
    assert child.evaluate("innerHeight - visualViewport.height") > 1

    # Scroll the active editor away, then resize it while its child document is
    # outside the parent's viewport. CodeMirror defers this layout until visible.
    child.evaluate("scrollTo(0, 2000)")
    page.evaluate("scrollTo(0, 0)")
    scroll_settled(page)
    page.keyboard.press("F2")
    assert (
        child.evaluate(
            "document.querySelector('#file').style"
            ".getPropertyValue('--lf-file-editor-height')"
        )
        == "220px"
    )
    top = frame.evaluate("frame => frame.getBoundingClientRect().top + scrollY")
    before = round(top - page.viewport_size["height"] + 100)
    page.evaluate("y => scrollTo(0, y)", before)
    scroll_settled(page)
    rendered(child)
    # Visibility delivers the deferred observer and its editor measurement.
    one_frame(child)
    rendered(child)
    assert page.evaluate("scrollY") == before

    page.keyboard.press("F2")
    rendered(child)
    one_frame(child)
    rendered(child)
    assert page.evaluate("scrollY") == before


def test_a_double_click_on_the_rendered_copy_types_at_its_line_in_the_editor(
    browser, serve, tmp_path
):
    """A double-click on a word in the rendered copy of the editor's file puts the
    editor's caret at the start of the word's line, whichever block holds it, the file's
    own HTML and the Markdown a fold of it wraps included, and leaves no word selected
    in the copy. A double-click on a link in the copy only follows the link, though the
    link scrolls other words under the second press, and one on a copy that names no
    editor selects its word as the browser does."""
    file = tmp_path / "README.md"
    file.write_text(
        '<p align="center" title="Gizmo">\n  <!-- Gizmo\'s logo -->\n'
        "  <style>.Gizmo { color: red }</style>\n  <strong>Gizmo</strong>\n  <br>\n"
        "  A tool that <em>does</em> things.\n</p>\n\n"
        "[To the end](#the-end)\n\nA paragraph's first line\nwraps onto a second line."
        "\n\n<details>\n<summary>From source</summary>\n\nRun the build.\n\n</details>"
        "\n\n- one\n- two\n\n```sh\nsh run.sh\n```\n\n"
        "| a | b |\n| --- | --- |\n| x | gamma |\n\n"
        + "\n\n".join(f"Paragraph {number}." for number in range(1, 41))
        + "\n\n## The end\n"
    )
    url = serve(
        leaf_page(
            "Notes",
            '<h1>Notes</h1><div style="display: grid; '
            'grid-template-columns: repeat(3, minmax(0, 1fr))">'
            '<lf-file-editor id="notes-file" source="notes"></lf-file-editor>'
            '<lf-text-document id="preview" for="notes-file" preview="markdown">'
            '</lf-text-document><lf-text-document id="written" label="NOTE.md" '
            'preview="markdown"><pre>One written word.</pre></lf-text-document></div>',
        ),
        packages=["file-editor"],
    )
    run_leaf("file", "bind", serve.page_dir, "notes", file)
    page = open_page(browser, live_url(url))
    editor = page.locator("lf-file-editor").get_by_role(
        "textbox", name="File contents", exact=True
    )
    preview = page.locator("#preview .lf-text-document-preview")
    expect(preview.get_by_role("cell", name="gamma")).to_be_visible()

    def double_click(locator, word):
        locator.get_by_text(word).first.scroll_into_view_if_needed()
        point = word_point(locator, word)
        page.mouse.dblclick(point["x"], point["y"])

    double_click(page.locator("#written .lf-text-document-preview"), "written")
    assert page.evaluate("() => getSelection().toString()") == "written"

    preview.locator("details > summary").click()
    expect(preview.get_by_text("Run the build.")).to_be_visible()
    # The first double-click lands on selected words, and a fenced command's first word
    # is also the fence's language.
    preview.locator("p", has_text="wraps").evaluate(
        "p => getSelection().selectAllChildren(p)"
    )
    for word, line in [
        ("wraps", "wraps onto a second line."),
        ("Gizmo", "<strong>Gizmo</strong>"),
        ("tool", "A tool that <em>does</em> things."),
        ("build", "Run the build."),
        ("two", "- two"),
        ("sh", "sh run.sh"),
        ("gamma", "| x | gamma |"),
    ]:
        double_click(preview, word)
        expect(editor).to_be_focused()
        expect(editor.locator(".cm-activeLine")).to_have_text(line)
        assert page.evaluate("() => getSelection().toString()") == "", word
    # The caret stands at the line's start: selecting to its end takes the whole line.
    page.keyboard.press("Shift+End")
    assert page.evaluate("() => getSelection().toString()") == "| x | gamma |"

    # The link's scroll lands before the double-click's second press.
    preview.get_by_text("To the end").scroll_into_view_if_needed()
    point = word_point(preview, "To the end")
    page.mouse.click(point["x"], point["y"])
    expect(preview.get_by_role("heading", name="The end")).to_be_in_viewport()
    page.mouse.down(click_count=2)
    page.mouse.up(click_count=2)
    expect(page).to_have_url(re.compile("#preview:preview:the-end$"))
    expect(editor).not_to_be_focused()


def test_a_retry_answered_while_the_window_is_away_returns_the_reader_to_the_editor(
    window_focus_browser, serve, tmp_path
):
    """The reader presses Retry and leaves the window before the file answers. The
    window losing focus leaves them on Retry, so they come back in the editor, as one
    who stayed does."""
    file = tmp_path / "notes.md"
    file.write_text("Notes.\n")
    url = serve(
        leaf_page(
            "Notes", '<lf-file-editor id="notes-file" source="notes"></lf-file-editor>'
        ),
        packages=["file-editor"],
    )
    run_leaf("file", "bind", serve.page_dir, "notes", file)
    # The file is gone as the editor first reads it, and back before the retry.
    file.unlink()
    context = window_focus_browser.new_context()
    user = context.new_page()
    user.goto(live_url(url))
    wait_until_ready(user)
    let_window_focus_go(user)
    widget = user.locator("lf-file-editor")
    retry = widget.get_by_role("button", name="Retry", exact=True)
    expect(retry).to_be_visible()
    # The file's return starts a read of its own, which can go before the press does.
    # Retry then stands busy, and that read's answer is the one that hides it.
    with hold_routes(user, "**/api/files/notes") as held:
        retry.focus()
        file.write_text("Notes.\n")
        user.keyboard.press("Enter")
        holding(user, held, 1, "the file's next read")
        away = context.new_page()
        away.bring_to_front()
        user.wait_for_function("() => !document.hasFocus()", polling=50)
    expect(widget.locator(".cm-line", has_text="Notes.")).to_be_visible()
    user.bring_to_front()
    expect(
        widget.get_by_role("textbox", name="File contents", exact=True)
    ).to_be_focused()
    consume_browser_errors(user, http_error_console(400))


@pytest.mark.parametrize("typed", ["back", "on"])
def test_a_retry_after_a_save_with_no_answer_keeps_the_typing_after_it(
    browser, serve, tmp_path, typed
):
    """A save gets no answer, and the reader types it away: back to the file as read,
    while the save never reached the file, or on past it, after the file took it.
    Retry settles that lost save against the file before anything is written, so the
    editor and then the file hold what the reader last typed, the status clears, and
    leaving no longer asks."""
    file = tmp_path / "notes.md"
    file.write_text("Notes.\n\nEnd.\n")
    url = serve(
        leaf_page(
            "Notes", '<lf-file-editor id="notes-file" source="notes"></lf-file-editor>'
        ),
        packages=["file-editor"],
    )
    run_leaf("file", "bind", serve.page_dir, "notes", file)
    page = open_page(browser, live_url(url))
    widget = page.locator("lf-file-editor")
    editor = widget.get_by_role("textbox", name="File contents", exact=True)
    retry = widget.get_by_role("button", name="Retry", exact=True)
    expect(editor).to_have_attribute("aria-readonly", "false")

    def lose(route):
        if route.request.method != "POST":
            route.continue_()
            return
        if typed == "on":
            route.fetch()
        route.abort()

    page.route("**/api/files/notes", lose)
    editor.click()
    page.keyboard.press("ControlOrMeta+End")
    page.keyboard.insert_text("Draft.")
    expect(retry).to_be_visible()
    # What the editor keeps of the file's unsettled work in this tab: its `drafts`
    # entry in the tab's storage under the page's scope, which Leaf keeps via `Kept` as
    # it changes.
    kept = (
        "(() => { const el = document.querySelector('lf-file-editor');"
        " return sessionStorage.getItem(document.documentElement.dataset.lfPageScope"
        " + JSON.stringify([el.id, 'kept', 'drafts', 'notes'])); })()"
    )
    assert page.evaluate(kept) is not None
    for _ in "Draft.":
        page.keyboard.press("Backspace")
    last = "Notes.\n\nEnd.\n"
    if typed == "on":
        assert file.read_text() == "Notes.\n\nEnd.\nDraft."
        # A line far enough from the lost save's that a line merge would take it in.
        page.keyboard.press("ControlOrMeta+Home")
        page.keyboard.insert_text("Added.")
        page.keyboard.press("Enter")
        last = "Added.\n" + last
    shown = last.replace("\n", "")
    expect(editor).to_have_text(shown)
    page.unroute("**/api/files/notes", lose)
    if typed == "on":
        with page.expect_response(
            lambda response: (
                response.request.method == "POST"
                and response.url.endswith("/api/files/notes")
                and response.status == 200
            )
        ) as saved:
            retry.click()
        assert saved.value.request.post_data_json["text"] == last
    else:
        retry.click()
    expect(retry).to_be_hidden()
    expect(widget.locator(".lf-file-editor-status")).to_have_text(
        "Auto-saves", use_inner_text=True
    )
    expect(editor).to_be_focused()
    # The answer reaches the driver before the editor takes it, and until then the
    # save is still in flight, which leaving rightly asks about. The editor clears its
    # record of the file's unsettled work in this tab once it has taken the answer.
    page.wait_for_function(f"() => ({kept}) === null")
    left = []
    page.on("dialog", lambda dialog: (left.append(dialog.type), dialog.accept()))
    page.reload()
    wait_until_ready(page)
    assert left == []
    expect(editor).to_have_text(shown)
    assert file.read_text() == last
    consume_browser_errors(
        page,
        NO_ANSWER_CONSOLE,
        *([http_error_console(409)] if typed == "on" else []),
    )
