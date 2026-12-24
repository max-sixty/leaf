"""File editing stays quiet while saves, external changes and conflicts preserve work."""

import io
from datetime import UTC, datetime, timedelta

import pytest
from in_page import aims
from PIL import Image
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    NO_ANSWER_CONSOLE,
    consume_browser_errors,
    hold_routes,
    holding,
    http_error_console,
    leaf_page,
    open_page,
    panel_menu,
    primed,
    rendered,
    rgb_pixels,
    stamp_page,
    wait_until_ready,
)

from browser.test_render_check import aim_selectors
from leaf.source.file_bindings import bind_file
from leaf.source.render_probes import SERVED_TIMEOUT_MS
from leaf_dev.browser import devtools


def test_file_editor_page_navigation_preserves_the_caret_position(
    browser, serve, tmp_path
):
    """PageDown aligns the next page at the caret's retained viewport offset."""
    file = tmp_path / "notes.md"
    file.write_text("\n".join(f"Line {number}" for number in range(1, 301)) + "\n")
    url = serve(
        leaf_page(
            "Notes",
            '<h1>Notes</h1><lf-file-editor id="notes-file" source="notes"></lf-file-editor>',
        ),
        packages=["file-editor"],
    )
    bind_file(serve.page_dir, "notes", file)
    page = open_page(browser, live_url(url))
    editor = page.locator("lf-file-editor").get_by_role(
        "textbox", name="File contents", exact=True
    )
    editor.click()
    page.keyboard.press("ControlOrMeta+Home")
    for _ in range(10):
        page.keyboard.press("ArrowDown")
    rendered(page)

    def reading():
        return editor.evaluate("""editor => {
          const root = editor.getRootNode();
          const port = root.querySelector('.cm-scroller');
          const caret = root.querySelector('.cm-cursor-primary, .cm-cursor');
          return {scroll: port.scrollTop,
            offset: caret.getBoundingClientRect().top - port.getBoundingClientRect().top};
        }""")

    initial = reading()
    previous = initial["scroll"]
    for _ in range(3):
        page.keyboard.press("PageDown")
        rendered(page)
        current = reading()
        assert abs(current["offset"] - initial["offset"]) <= 1
        assert current["scroll"] > previous
        previous = current["scroll"]

    for _ in range(3):
        page.keyboard.press("PageUp")
        rendered(page)
        current = reading()
        assert abs(current["offset"] - initial["offset"]) <= 1
        assert current["scroll"] < previous
        previous = current["scroll"]


def test_a_markdown_preview_draws_the_files_html_and_the_pictures_beside_it(
    browser, serve, tmp_path
):
    """A file's preview, bound to its editor or to the file itself, draws the HTML the
    file writes: a fold folds and stays open as the reader types inside it, a centred
    picture beside the file loads at the height the file gives it, bare of the reading
    face's frame, a link to a file beside it opens that file in a new tab as text, a
    link to an anchor the file names lands there, a table keeps its alignment, a task
    list its checkbox, and an element its style, class and fields. What would run
    script or speak for Leaf goes: no script runs, a `javascript:` link leads nowhere,
    a Leaf widget and a `data-` attribute go, and the file's `id` names no element of
    the page."""
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets" / "logo.svg").write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100">'
        '<rect width="200" height="100" fill="teal"/></svg>'
    )
    (tmp_path / "docs").mkdir()
    (tmp_path / "docs" / "guide.md").write_text("# Guide\n")
    file = tmp_path / "README.md"
    file.write_text(
        '<!-- hidden note -->\n<a name="top"></a>\n'
        '<p align="center"><img src="assets/logo.svg" height="40" alt="Logo"></p>\n\n'
        "<details><summary>More</summary>\n\nInside the fold.\n\n</details>\n\n"
        '<script>window.ran = "script"</script>'
        '<img src="assets/logo.svg" onload="window.ran = `handler`" alt="Again">\n\n'
        '<a href="javascript:window.ran = `link`">Bad</a> '
        '<a href="https://example.com/" rel="opener">Out</a> '
        "[Guide](docs/guide.md) [Back to top](#top) [Follow](#stable)\n\n"
        '<h2 id="stable">New Title</h2>\n\n'
        '<div id="preview" class="note" style="color: teal" data-lf-said>'
        "Styled</div>\n\n"
        '<lf-options id="pick"><lf-option id="yes">Yes</lf-option></lf-options>\n\n'
        '<input type="text" value="typed">\n\n'
        "| Name | Size |\n| :-: | --: |\n| logo | 40 |\n\n"
        '<table><tr><td align="right">Sponsor</td></tr></table>\n\n'
        "- [x] Done\n"
    )
    url = serve(
        leaf_page(
            "Readme",
            '<p><a id="to-fold" href="#readme-file:readme:7">the fold</a></p>'
            '<lf-file-editor id="readme-file" source="readme"></lf-file-editor>'
            '<lf-text-document id="preview" for="readme-file" label="README.md" '
            'preview="markdown"></lf-text-document>'
            '<lf-text-document id="direct" source="readme" preview="markdown">'
            "</lf-text-document>",
        ),
        packages=["file-editor"],
    )
    bind_file(serve.page_dir, "readme", file)
    page = open_page(browser, live_url(url))
    direct = page.locator("#direct .lf-text-document-preview")
    expect(direct.get_by_role("img", name="Logo")).to_have_js_property(
        "naturalWidth", 200
    )
    preview = page.locator("#preview .lf-text-document-preview")
    logo = preview.get_by_role("img", name="Logo")
    expect(logo).to_have_js_property("complete", True)
    assert logo.evaluate(
        """image => {
          const box = image.getBoundingClientRect();
          const line = image.parentElement.getBoundingClientRect();
          const centred = Math.abs(box.x + box.width / 2 - (line.x + line.width / 2)) < 1;
          return [image.naturalWidth, box.height, getComputedStyle(image).boxShadow, centred];
        }"""
    ) == [200, 40, "none", True]
    expect(preview.get_by_role("img", name="Again")).to_have_js_property(
        "complete", True
    )
    expect(preview).not_to_contain_text("hidden note")
    out = preview.get_by_role("link", name="Out")
    expect(out).to_have_attribute("target", "_blank")
    guide = preview.get_by_role("link", name="Guide")
    expect(guide).to_have_attribute("target", "_blank")
    href = guide.evaluate("link => link.href")
    assert "/api/files/readme/beside?path=docs%2Fguide.md" in href
    opened = page.request.get(href)
    assert opened.ok and opened.text() == "# Guide\n"
    assert opened.headers["content-type"].startswith("text/plain")
    assert (
        preview.get_by_text("Bad").evaluate("link => link.hasAttribute('href')")
        is False
    )
    styled = preview.get_by_text("Styled")
    assert styled.evaluate(
        "div => [...div.attributes].map(({name, value}) => `${name}=${value}`)"
    ) == ["class=note", "style=color: teal", "data-lf-address=preview:preview"]
    expect(styled).to_have_css("color", "rgb(0, 128, 128)")
    expect(page.locator("#preview")).to_have_count(1)
    expect(preview.locator("lf-options, lf-option")).to_have_count(0)
    preview.get_by_role("link", name="Back to top").click()
    expect(page.locator('#preview [data-lf-address="preview:top"]')).to_have_count(1)
    assert (
        page.locator('#preview [data-lf-address="preview:top"]').evaluate(
            "element => element.localName"
        )
        == "a"
    )
    # A heading the file names by an `id` keeps that name: a link to it lands on the
    # heading, which wears one address.
    follow = preview.get_by_role("link", name="Follow")
    expect(follow).to_have_attribute("href", "#preview:preview:new-title")
    follow.click()
    expect(preview.get_by_role("heading", name="New Title")).to_be_focused()
    assert preview.locator("td").evaluate_all(
        "cells => cells.map((cell) => getComputedStyle(cell).textAlign.replace(/^-(webkit|moz)-/, ''))"
    ) == ["center", "right", "right"]
    fields = preview.locator("input")
    expect(fields).to_have_count(2)
    expect(fields.nth(0)).to_have_value("typed")
    expect(fields.nth(1)).to_be_disabled()
    expect(fields.nth(1)).to_be_checked()
    assert page.evaluate("window.ran") is None

    fold = preview.locator("details")
    fold.locator("summary").click()
    expect(fold).to_have_attribute("open", "")
    page.locator("#to-fold").click()
    page.keyboard.insert_text("Typed here. ")
    expect(fold).to_contain_text("Typed here. Inside the fold.")
    expect(fold).to_have_attribute("open", "")


def test_paper_keeps_the_files_words_and_drops_the_editors_controls(
    browser, serve, tmp_path
):
    """The editor's controls leave paper by the one print rule every offer meets; the
    file it shows is content, so its name and lines stay."""
    file = tmp_path / "notes.md"
    file.write_text("Words worth printing.\n")
    url = serve(
        leaf_page(
            "Printed files",
            '<h1>Printed files</h1><lf-file-editor id="notes-file" source="notes">'
            '</lf-file-editor><lf-file-editor id="missing-file" source="missing">'
            "</lf-file-editor>",
        ),
        packages=["file-editor"],
    )
    bind_file(serve.page_dir, "notes", file)
    page = open_page(browser, live_url(url))
    bound = page.locator("#notes-file")
    retry = page.locator("#missing-file").get_by_role("button", name="Retry")
    expect(bound.locator(".cm-line", has_text="Words worth printing.")).to_be_visible()
    expect(retry).to_be_visible()
    page.emulate_media(media="print")
    expect(retry).to_be_hidden()
    expect(bound.get_by_text("notes.md", exact=True)).to_be_visible()
    expect(bound.locator(".cm-line", has_text="Words worth printing.")).to_be_visible()


def test_file_editor_uses_package_typography_and_the_inherited_focus_ring(
    browser, serve, tmp_path
):
    """Provider defaults yield to package CSS and root inputs in a real bound editor,
    which reads a `.markdown` file as Markdown, as `$languages.paths` says."""
    file = tmp_path / "style.markdown"
    file.write_text("# A real file\n\nEditable words and `literal` evidence.\n")
    url = serve(
        leaf_page(
            "Editor theme",
            '<h1>Editor theme</h1><button id="change-theme">Change theme</button><lf-file-editor id="styled-file" source="style"></lf-file-editor>',
        ),
        packages=["file-editor"],
    )
    bind_file(serve.page_dir, "style", file)
    page = open_page(browser, live_url(url))
    widget = page.locator("lf-file-editor")
    editor = widget.get_by_role("textbox", name="File contents", exact=True)
    expect(editor).to_have_attribute("aria-readonly", "false")
    # A heading wears the token theme's colour for one, so the file reads as Markdown.
    heading = editor.locator(".cm-line", has_text="A real file").locator("span").first
    expect(heading).to_have_css(
        "color",
        page.evaluate("""() => {
          const probe = document.body.appendChild(document.createElement("span"));
          probe.style.color = "var(--lf-syn-name)";
          const color = getComputedStyle(probe).color;
          probe.remove();
          return color;
        }"""),
    )
    size = editor.evaluate("node => getComputedStyle(node).fontSize")
    root_size = page.locator("html").evaluate(
        "node => parseFloat(getComputedStyle(node).fontSize)"
    )
    assert abs(float(size.removesuffix("px")) - root_size * 0.84375) < 0.01

    page.evaluate("""() => document.querySelector('#change-theme').addEventListener('click', () => {
      const style = document.createElement('style');
      style.textContent = ':root { --lf-focus-ring: 7px dashed magenta; --lf-focus-ring-w: 7px; --lf-syn-string: rgb(0, 85, 102); } lf-file-editor { --lf-code-size: 30px; }';
      document.head.append(style);
    })""")
    page.get_by_role("button", name="Change theme", exact=True).click()
    expect(editor.get_by_text("`literal`", exact=True)).to_have_css(
        "color", "rgb(0, 85, 102)"
    )
    page.keyboard.press("Tab")
    editor.focus()
    assert editor.evaluate("node => node.matches(':focus-visible')")
    assert editor.evaluate("node => getComputedStyle(node).fontSize") == "30px"
    focus_paint = """node => {
      const style = getComputedStyle(node.closest('.cm-editor'), '::after');
      const content = getComputedStyle(node);
      const box = node.getBoundingClientRect();
      return {width: style.outlineWidth, style: style.outlineStyle,
        color: style.outlineColor, content: content.outlineStyle,
        visible: box.width > 0 && box.height > 0};
    }"""
    ring = editor.evaluate(focus_paint)
    assert ring == {
        "width": "7px",
        "style": "dashed",
        "color": "rgb(255, 0, 255)",
        "content": "none",
        "visible": True,
    }
    page.get_by_role("button", name="Change theme", exact=True).focus()
    editor.click()
    expect(editor).to_be_focused()
    assert editor.evaluate(focus_paint) == ring
    assert widget.evaluate("node => getComputedStyle(node).outlineStyle") == "none", (
        "editor focus drew a second ring on the widget"
    )
    # Computed outlines can be completely clipped by CodeMirror's scrollport.
    # Count the custom cue's actual painted pixels inside the editor frame.
    frame = widget.locator(".cm-editor")
    pixels = Image.open(io.BytesIO(frame.screenshot())).convert("RGB")
    width, height = pixels.size
    edges = (
        (0, 0, 7, height),
        (width - 7, 0, width, height),
        (0, 0, width, 7),
        (0, height - 7, width, height),
    )
    for edge in edges:
        assert (
            sum(
                red > 245 and green < 10 and blue > 245
                for red, green, blue in rgb_pixels(pixels.crop(edge))
            )
            > 100
        )
    page.keyboard.insert_text("Theme override works. ")
    expect(editor).to_contain_text("Theme override works.")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_file_editor_keeps_the_user_typing_through_a_move(
    engine, request, serve, tmp_path
):
    """A version that moves the editor leaves the user's caret where it was, so the
    next letters go on from the last."""
    file = tmp_path / "notes.md"
    file.write_text("First line.\nSecond line.\n")
    editing = '<lf-file-editor id="notes-file" source="notes"></lf-file-editor>'
    # Empty, so the editor changes place in the page and not on the screen.
    others = '<div id="one"></div><div id="two"></div><div id="three"></div>'
    url = serve(
        leaf_page("Notes", f"<h1>Notes</h1>{editing}{others}"),
        packages=["file-editor"],
    )
    bind_file(serve.page_dir, "notes", file)
    page = open_page(request.getfixturevalue(engine), live_url(url))
    editor = page.locator("lf-file-editor").get_by_role(
        "textbox", name="File contents", exact=True
    )
    expect(editor).to_have_attribute("aria-readonly", "false")
    editor.click()
    page.keyboard.press("ControlOrMeta+End")
    page.keyboard.type("Half")
    page.keyboard.press("ArrowLeft")
    page.keyboard.press("ArrowLeft")
    stamp_page(
        serve.page_dir, leaf_page("Notes", f"<h1>Notes</h1>{others}{editing}"), "moved"
    )
    expect(page.locator("#three + lf-file-editor")).to_have_count(1)
    rendered(page)
    expect(editor).to_be_focused()
    page.keyboard.type("XY")
    expect(editor).to_have_text("First line.Second line.HaXYlf")


def test_a_file_tree_opens_each_file_the_editor_holds(browser, serve, tmp_path):
    """A navigator naming the editor lists its files by their paths, a file two
    bindings name once, and opens the one picked; leaving a file saves it at once, an
    agent's write to other lines of it meanwhile joins that save, and returning finds
    the file as left."""
    for folder in ("deploy", "docs"):
        (tmp_path / folder).mkdir()
    values = tmp_path / "deploy" / "values.yaml"
    values.write_text("replicas: 3\n\nautoscaling:\n  minReplicas: 3\n")
    runbook = tmp_path / "docs" / "runbook.md"
    runbook.write_text("# Runbook\n")
    url = serve(
        leaf_page(
            "Deploy files",
            '<h1>Deploy files</h1><p><a id="to-line" href="#config:values:3">values</a></p>'
            '<lf-file-tree id="files" for="config"></lf-file-tree>'
            '<lf-file-editor id="config" source="values runbook notes">'
            "</lf-file-editor>",
        ),
        packages=["file-editor", "file-tree"],
    )
    bind_file(serve.page_dir, "values", values)
    bind_file(serve.page_dir, "runbook", runbook)
    bind_file(serve.page_dir, "notes", runbook)
    page = open_page(browser, live_url(url))
    tree = page.locator("lf-file-tree")
    widget = page.locator("lf-file-editor")
    editor = widget.get_by_role("textbox", name="File contents", exact=True)
    name = widget.locator(".lf-file-editor-name")
    expect(editor).to_contain_text("replicas: 3")
    expect(name).to_have_text("deploy/values.yaml")
    expect(tree.get_by_role("treeitem", name="values.yaml")).to_have_attribute(
        "aria-selected", "true"
    )
    expect(tree.get_by_role("treeitem", name="runbook.md")).to_have_count(1)

    held = []

    def hold(route):
        if route.request.method == "POST":
            held.append(route)
            page.evaluate("window.heldFileWrites = true")
        else:
            route.continue_()

    page.route("**/api/files/values", hold)
    editor.click()
    page.keyboard.press("ControlOrMeta+Home")
    page.keyboard.press("End")
    page.keyboard.press("Backspace")
    page.keyboard.insert_text("4")
    tree.get_by_role("treeitem", name="runbook.md").click()
    page.wait_for_function("window.heldFileWrites")
    values.write_text("replicas: 3\n\nautoscaling:\n  minReplicas: 4\n")
    page.unroute("**/api/files/values", hold)
    merged = "replicas: 4\n\nautoscaling:\n  minReplicas: 4\n"
    with page.expect_response(
        lambda response: (
            response.request.method == "POST"
            and response.status == 200
            and response.request.post_data_json["text"] == merged
        )
    ):
        held[0].continue_()
    assert values.read_text() == merged
    expect(name).to_have_text("docs/runbook.md")
    expect(editor).to_contain_text("# Runbook")
    expect(tree.get_by_role("treeitem", name="runbook.md")).to_have_attribute(
        "aria-selected", "true"
    )
    assert page.evaluate("location.hash") == "#config:runbook"

    tree.get_by_role("treeitem", name="values.yaml").click()
    expect(name).to_have_text("deploy/values.yaml")
    expect(editor).to_have_text("replicas: 4autoscaling:  minReplicas: 4")

    # A link naming a line of a file opens it there, ready to type.
    tree.get_by_role("treeitem", name="runbook.md").click()
    expect(name).to_have_text("docs/runbook.md")
    page.locator("#to-line").click()
    expect(name).to_have_text("deploy/values.yaml")
    expect(editor).to_be_focused()
    expect(editor.locator(".cm-activeLine")).to_have_text("autoscaling:")

    # A letter on a row searches the tree, its typeahead, though d pages the document
    # anywhere else.
    tree.get_by_role("treeitem", name="runbook.md").focus()
    page.keyboard.press("d")
    expect(tree.locator("input")).to_have_value("d")
    consume_browser_errors(page, http_error_console(409))


def test_a_short_file_tree_keeps_its_height_while_it_is_searched(
    browser, serve, tmp_path
):
    """A letter typed on a row of a tree that shows whole opens its search. The file it
    finds shows under the field, and nothing below the tree moves, even when no file
    matches."""
    names = ("alpha", "beta", "config", "guide")
    for name in names:
        (tmp_path / f"{name}.md").write_text(f"# {name}\n")
    url = serve(
        leaf_page(
            "Short tree",
            '<h1>Files</h1><lf-file-tree id="files" for="editor"></lf-file-tree>'
            f'<lf-file-editor id="editor" source="{" ".join(names)}"></lf-file-editor>',
        ),
        packages=["file-editor", "file-tree"],
    )
    for name in names:
        bind_file(serve.page_dir, name, tmp_path / f"{name}.md")
    page = open_page(browser, live_url(url))
    tree = page.locator("#files")
    row = tree.get_by_role("treeitem", name="alpha.md")
    expect(row).to_be_visible()
    stood = tree.bounding_box()
    row.focus()
    page.keyboard.press("c")
    field = tree.locator("input")
    expect(field).to_have_value("c")
    expect(row).to_have_count(0)
    found = tree.get_by_role("treeitem", name="config.md").bounding_box()
    assert found["y"] + found["height"] <= stood["y"] + stood["height"]
    assert tree.bounding_box() == stood
    page.keyboard.press("z")
    expect(tree.get_by_text("Nothing matches.")).to_be_visible()
    expect(field).to_be_in_viewport()
    assert tree.bounding_box() == stood


def test_design_mode_names_the_file_tree_row_a_press_comments_on(
    browser, serve, tmp_path
):
    """Over a row of a navigator drawn in its shadow tree, Design mode's hover names the
    row a press there comments on, not the widget the document's hit test stops at."""
    (tmp_path / "runbook.md").write_text("# Runbook\n")
    url = serve(
        leaf_page(
            "Design files",
            '<h1 id="t">Files</h1><lf-file-tree id="files" for="config"></lf-file-tree>'
            '<lf-file-editor id="config" source="runbook"></lf-file-editor>',
        ),
        packages=["file-editor", "file-tree"],
    )
    bind_file(serve.page_dir, "runbook", tmp_path / "runbook.md")
    page = open_page(browser, live_url(url))
    row = page.locator("lf-file-tree").get_by_role("treeitem", name="runbook.md")
    expect(row).to_have_count(1)
    page.keyboard.press("l")
    row.hover()
    expect(page.locator(".lf-inspect")).to_have_text(
        "runbook.md · lf-file-tree · files"
    )
    row.click()
    expect(page.locator("#lf-anchored-comment-box-quote")).to_have_text(
        "design · runbook.md · lf-file-tree · files"
    )


def test_words_typed_after_the_tab_returns_twice_reach_the_file(
    browser, serve, tmp_path
):
    """The reader, writing in a file, leaves the tab and returns twice, which reads the
    unchanged file each time, then types and clicks the heading: the words they typed
    stay in the editor, and the next save keeps them."""
    file = tmp_path / "notes.md"
    file.write_text("Notes.\n")
    url = serve(
        leaf_page(
            "Notes",
            '<h1>Notes</h1><lf-file-editor id="notes-file" source="notes"></lf-file-editor>',
        ),
        packages=["file-editor"],
    )
    bind_file(serve.page_dir, "notes", file)
    page = open_page(browser, live_url(url))
    page.evaluate("""() => {
      window.lfShown = "visible";
      Object.defineProperty(document, "visibilityState", {
        configurable: true, get: () => window.lfShown });
      Object.defineProperty(document, "hidden", {
        configurable: true, get: () => window.lfShown === "hidden" });
    }""")
    widget = page.locator("lf-file-editor")
    editor = widget.get_by_role("textbox", name="File contents", exact=True)
    # Retry, hidden while nothing failed, says the editor is busy while a request on
    # the file is out, and stops saying so once the editor has taken its answer in.
    retry = widget.locator(".lf-file-editor-retry")
    expect(editor).to_contain_text("Notes.")
    expect(retry).not_to_have_attribute("aria-disabled", "true")
    editor.click()
    for _ in range(2):
        page.evaluate("""() => { window.lfShown = "hidden";
          document.dispatchEvent(new Event("visibilitychange"));
          window.dispatchEvent(new Event("blur")); }""")
        with page.expect_response(
            lambda response: (
                "/api/files/notes" in response.url and response.request.method == "GET"
            )
        ):
            page.evaluate("""() => { window.lfShown = "visible";
              document.dispatchEvent(new Event("visibilitychange"));
              window.dispatchEvent(new Event("focus")); }""")
        expect(retry).not_to_have_attribute("aria-disabled", "true")
    page.keyboard.type("DRAFT")
    # The text says the keys that work in it while the reader is there, and stops as
    # they leave; the editor takes that change with whatever else its draw changed.
    shortcuts = editor.get_attribute("aria-keyshortcuts")
    assert shortcuts
    page.locator("h1").click()
    expect(editor).not_to_have_attribute("aria-keyshortcuts", shortcuts)
    # Read at once: a later read of the file can put the words back, until the reader's
    # next keystroke writes the loss to disk.
    assert "DRAFT" in editor.text_content()
    editor.click()
    page.keyboard.press("ControlOrMeta+End")
    with page.expect_response(
        lambda response: (
            "/api/files/notes" in response.url
            and response.request.method == "POST"
            and "!" in (response.request.post_data or "")
        )
    ):
        page.keyboard.type("!")
    assert "DRAFT" in file.read_text()


def test_a_file_reverted_on_disk_after_a_save_shows_its_earlier_words(
    browser, serve, tmp_path
):
    """The editor takes in a write from elsewhere, the reader types and saves, and the
    agent reverts the file to the version written elsewhere: the editor shows that
    version, rather than the reader's saved words over it."""
    file = tmp_path / "notes.md"
    file.write_text("Notes.\n")
    url = serve(
        leaf_page(
            "Notes",
            '<h1>Notes</h1><lf-file-editor id="notes-file" source="notes"></lf-file-editor>',
        ),
        packages=["file-editor"],
    )
    bind_file(serve.page_dir, "notes", file)
    page = open_page(browser, live_url(url))
    widget = page.locator("lf-file-editor")
    editor = widget.get_by_role("textbox", name="File contents", exact=True)
    expect(editor).to_contain_text("Notes.")
    file.write_text("Revised.\n")
    expect(editor).to_contain_text("Revised.")
    editor.click()
    page.keyboard.press("ControlOrMeta+End")
    with page.expect_response(
        lambda response: (
            "/api/files/notes" in response.url
            and response.request.method == "POST"
            and "Draft." in (response.request.post_data or "")
        )
    ):
        page.keyboard.type("Draft.")
    assert file.read_text() == "Revised.\nDraft."
    # Retry, hidden while nothing failed, says the editor is busy while a request on
    # the file is out, and stops once the editor has taken the save's answer in.
    expect(widget.locator(".lf-file-editor-retry")).not_to_have_attribute(
        "aria-disabled", "true"
    )
    file.write_text("Revised.\n")
    expect(editor).not_to_contain_text("Draft.")
    expect(editor).to_contain_text("Revised.")
    # The reader's saved words leave with the revert, which the typed-words watch says.
    consume_browser_errors(
        page, {"code": "words-left-screen", "words": "Revised.Draft."}
    )


def test_a_file_reads_in_the_colours_of_a_code_block_of_it(browser, serve, tmp_path):
    """The editor colours a file by the tokenizer and theme a code block of the same
    file is coloured by, so a YAML number, boolean, null, key, string and comment, and a
    Markdown heading, strong and emphasised words and a link's address, each wear in
    the editor the colour and face they wear in the block."""
    yaml = "# Worker\nreplicas: 3\nenabled: true\nceiling: null\nowner: 'oncall'\n"
    markdown = (
        "# Runbook\n\nWhen **every** slot is busy, *only* then, [see](notes.md).\n"
    )
    (tmp_path / "values.yaml").write_text(yaml)
    (tmp_path / "runbook.md").write_text(markdown)
    url = serve(
        leaf_page(
            "Colours",
            '<h1>Colours</h1><p><a id="to-runbook" href="#config:runbook">runbook</a></p>'
            '<lf-file-editor id="config" source="values runbook"></lf-file-editor>'
            f'<lf-code id="code-yaml"><pre><code class="language-yaml">{yaml}</code></pre></lf-code>'
            f'<lf-code id="code-markdown"><pre><code class="language-markdown">{markdown}</code></pre></lf-code>',
        ),
        packages=["file-editor"],
    )
    bind_file(serve.page_dir, "values", tmp_path / "values.yaml")
    bind_file(serve.page_dir, "runbook", tmp_path / "runbook.md")
    page = open_page(browser, live_url(url))
    editor = page.locator("lf-file-editor").get_by_role(
        "textbox", name="File contents", exact=True
    )
    # The face each word wears, in the editor and in the code widget of its language: a
    # word the theme leaves uncoloured is in each one's own ink.
    faces = """([words, lang]) => {
      const face = (root) => Object.fromEntries(words.map((word) => {
        const ink = getComputedStyle(root).color;
        const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let text = texts.nextNode(); text; text = texts.nextNode())
          if (text.data.trim() === word) {
            const style = getComputedStyle(text.parentElement);
            return [word, [style.color === ink ? "ink" : style.color, style.fontStyle,
              style.fontWeight, style.textDecorationLine]];
          }
        return [word, null];
      }));
      return [
        face(document.querySelector("lf-file-editor .cm-content")),
        face(document.querySelector(`#code-${lang} pre`)),
      ];
    }"""
    for words, lang, shown in (
        (["# Worker", "replicas", "3", "true", "null", "'oncall'"], "yaml", "ceiling"),
        (["# Runbook", "**every**", "*only*", "notes.md"], "markdown", "Runbook"),
    ):
        if lang == "markdown":
            page.locator("#to-runbook").click()
        expect(editor).to_contain_text(shown)
        page.wait_for_function(
            """() => document.querySelector("lf-file-editor .cm-content span[class]")"""
        )
        in_editor, in_block = page.evaluate(faces, [words, lang])
        assert all(in_block.values()), in_block
        assert in_editor == in_block, (in_editor, in_block)
    # The theme gives Markdown its faces: a heading and strong words bold, emphasis
    # italic and a link's address underlined.
    assert {word: face[1:] for word, face in in_block.items()} == {
        "# Runbook": ["normal", "700", "none"],
        "**every**": ["normal", "700", "none"],
        "*only*": ["italic", "400", "none"],
        "notes.md": ["normal", "400", "underline"],
    }


def test_file_editor_takes_in_an_outside_write_to_other_lines(browser, serve, tmp_path):
    """An agent's write to one part of the file while the reader's edit to another is
    still unsaved joins the draft, and both reach the file, as a line merge would."""
    file = tmp_path / "values.yaml"
    file.write_text("replicas: 3\n\nautoscaling:\n  minReplicas: 3\n")
    url = serve(
        leaf_page(
            "Values",
            '<h1>Values</h1><lf-file-editor id="values-file" source="values">'
            "</lf-file-editor>",
        ),
        packages=["file-editor"],
    )
    bind_file(serve.page_dir, "values", file)
    page = open_page(browser, live_url(url))
    widget = page.locator("lf-file-editor")
    editor = widget.get_by_role("textbox", name="File contents", exact=True)
    expect(editor).to_have_attribute("aria-readonly", "false")
    held = []

    def hold(route):
        if route.request.method == "POST":
            held.append(route)
            page.evaluate("window.heldFileWrites = true")
        else:
            route.continue_()

    page.route("**/api/files/values", hold)
    editor.click()
    page.keyboard.press("ControlOrMeta+Home")
    page.keyboard.press("End")
    page.keyboard.press("Backspace")
    page.keyboard.insert_text("4")
    page.wait_for_function("window.heldFileWrites")
    file.write_text("replicas: 3\n\nautoscaling:\n  minReplicas: 4\n")
    page.unroute("**/api/files/values", hold)
    merged = "replicas: 4\n\nautoscaling:\n  minReplicas: 4\n"
    with page.expect_response(
        lambda response: (
            response.request.method == "POST"
            and response.status == 200
            and response.request.post_data_json["text"] == merged
        )
    ):
        held[0].continue_()
    assert file.read_text() == merged
    expect(widget.locator(".lf-file-editor-status")).to_have_text(
        "Auto-saves", use_inner_text=True
    )
    # The agent's line is marked as written elsewhere, and the reader's is not.
    written = editor.locator(".cm-line.lf-written")
    expect(written).to_have_text(["  minReplicas: 4"])
    # A later write with nothing unsaved moves the mark to the line it changed, and
    # the reader's edit there takes it off. It lands whole, since a page that read the
    # file emptied for rewriting would then take every line as written elsewhere.
    later = tmp_path / "later.yaml"
    later.write_text("replicas: 4\n\nautoscaling:\n  minReplicas: 2\n")
    later.replace(file)
    expect(written).to_have_text(["  minReplicas: 2"])
    written.click()
    page.keyboard.press("End")
    page.keyboard.insert_text("0")
    expect(written).to_have_count(0)
    # The agent's line changed inside the region the reader was typing in; their own
    # words stayed where they typed them.
    page.evaluate("lfWordsJudged()")
    consume_browser_errors(
        page,
        http_error_console(409),
        {
            "code": "words-left-screen",
            "words": "replicas: 4autoscaling:  minReplicas: 3",
        },
    )


def test_a_reload_that_loses_a_saves_answer_keeps_the_typing_after_it(
    browser, serve, tmp_path
):
    """The reader types the file back to what it was while a save of their edit is in
    flight, and the tab reloads after the file took that save but before its answer
    came back. Leaving asks first, the reloaded editor holds the words the reader last
    typed rather than the save's, and writes them to the file."""
    file = tmp_path / "notes.md"
    file.write_text("Original.\n")
    url = serve(
        leaf_page(
            "Notes", '<lf-file-editor id="notes-file" source="notes"></lf-file-editor>'
        ),
        packages=["file-editor"],
    )
    bind_file(serve.page_dir, "notes", file)
    page = open_page(browser, live_url(url))
    widget = page.locator("lf-file-editor")
    editor = widget.get_by_role("textbox", name="File contents", exact=True)
    expect(editor).to_have_attribute("aria-readonly", "false")
    held = []

    def hold(route):
        if route.request.method == "POST":
            held.append(route)
        else:
            route.continue_()

    page.route("**/api/files/notes", hold)
    editor.click()
    page.keyboard.press("ControlOrMeta+End")
    page.keyboard.insert_text("Draft.")
    holding(page, held, 1, "the save of the draft")
    # The file takes the save; its answer never reaches the tab.
    held[0].fetch()
    assert file.read_text() == "Original.\nDraft."
    for _ in "Draft.":
        page.keyboard.press("Backspace")
    expect(editor).to_have_text("Original.")
    page.unroute("**/api/files/notes", hold)
    left = []

    def leaving(dialog):
        left.append(dialog.type)
        dialog.accept()

    page.on("dialog", leaving)
    with page.expect_response(
        lambda response: (
            response.request.method == "POST"
            and response.url.endswith("/api/files/notes")
            and response.status == 200
            and response.request.post_data_json["text"] == "Original.\n"
        )
    ):
        page.reload()
        wait_until_ready(page)
        expect(editor).to_have_text("Original.")
    assert file.read_text() == "Original.\n"
    assert left == ["beforeunload"]
    expect(widget.locator(".lf-file-editor-status")).to_have_text(
        "Auto-saves", use_inner_text=True
    )


def test_a_retry_answered_after_the_reader_left_retry_leaves_them_where_they_went(
    browser, serve, tmp_path
):
    """Retry puts the reader in the editor once the file reads, as the control they
    pressed goes; a reader who moved on before the answer came stays where they went."""
    file = tmp_path / "notes.md"
    url = serve(
        leaf_page(
            "Notes",
            '<h1 id="title" tabindex="-1">Notes</h1>'
            '<lf-file-editor id="notes-file" source="notes"></lf-file-editor>',
        ),
        packages=["file-editor"],
    )
    file.write_text("Notes.\n")
    bind_file(serve.page_dir, "notes", file)
    # The file is gone as the editor first reads it, and back before the retry.
    file.unlink()
    page = open_page(browser, live_url(url))
    widget = page.locator("lf-file-editor")
    retry = widget.get_by_role("button", name="Retry", exact=True)
    expect(retry).to_be_visible()
    # The file's return starts a read of its own, which can go before the press does.
    # Retry then stands busy, and that read's answer is the one that hides it.
    with hold_routes(page, "**/api/files/notes") as held:
        retry.focus()
        file.write_text("Notes.\n")
        page.keyboard.press("Enter")
        holding(page, held, 1, "the file's next read")
        # The reader moves on as a user does, by a press: the comment box resting
        # beside the focused place follows the focus, which only input may move.
        page.locator("#title").click()
    expect(widget.locator(".cm-line", has_text="Notes.")).to_be_visible()
    expect(page.locator("#title")).to_be_focused()
    consume_browser_errors(page, http_error_console(400))


def test_a_file_back_on_disk_returns_a_reader_on_retry_to_the_editor(
    browser, serve, tmp_path
):
    """The reader stands on Retry when the file comes back on disk. The read its return
    starts hides Retry, so they land in the editor, as after a Retry they pressed,
    rather than on the page's body."""
    file = tmp_path / "notes.md"
    url = serve(
        leaf_page(
            "Notes", '<lf-file-editor id="notes-file" source="notes"></lf-file-editor>'
        ),
        packages=["file-editor"],
    )
    file.write_text("Notes.\n")
    bind_file(serve.page_dir, "notes", file)
    file.unlink()
    page = open_page(browser, live_url(url))
    widget = page.locator("lf-file-editor")
    retry = widget.get_by_role("button", name="Retry", exact=True)
    expect(retry).to_be_visible()
    retry.focus()
    file.write_text("Notes.\n")
    expect(widget.locator(".cm-line", has_text="Notes.")).to_be_visible()
    expect(
        widget.get_by_role("textbox", name="File contents", exact=True)
    ).to_be_focused()
    consume_browser_errors(page, http_error_console(400))


def test_a_retry_while_saves_lose_their_answers_keeps_the_typing_after_them(
    browser, serve, tmp_path
):
    """Every save reaches the file and loses its answer, as when the host's store
    refuses each commit after the write. The reader types an edit and then types it
    away, adds a line, and retries; then retries again once answers come back. Each
    Retry settles the earlier save against the file before sending, so the edit the
    reader typed away never comes back, and the file holds what they last typed."""
    file = tmp_path / "notes.md"
    file.write_text("Notes.\n\nEnd.\n")
    url = serve(
        leaf_page(
            "Notes", '<lf-file-editor id="notes-file" source="notes"></lf-file-editor>'
        ),
        packages=["file-editor"],
    )
    bind_file(serve.page_dir, "notes", file)
    page = open_page(browser, live_url(url))
    widget = page.locator("lf-file-editor")
    editor = widget.get_by_role("textbox", name="File contents", exact=True)
    retry = widget.get_by_role("button", name="Retry", exact=True)
    expect(editor).to_have_attribute("aria-readonly", "false")
    landed = []

    def lose(route):
        if route.request.method != "POST":
            route.continue_()
            return
        route.fetch()
        landed.append(route)
        route.abort()

    page.route("**/api/files/notes", lose)
    editor.click()
    page.keyboard.press("ControlOrMeta+End")
    page.keyboard.insert_text("Draft.")
    expect(retry).to_be_visible()
    assert file.read_text() == "Notes.\n\nEnd.\nDraft."
    for _ in "Draft.":
        page.keyboard.press("Backspace")
    page.keyboard.press("ControlOrMeta+Home")
    page.keyboard.insert_text("Added.")
    page.keyboard.press("Enter")
    last = "Added.\nNotes.\n\nEnd.\n"
    retry.click()
    holding(page, landed, 2, "the save the retry sends")
    expect(retry).not_to_have_attribute("aria-disabled", "true")
    page.unroute("**/api/files/notes", lose)
    retry.click()
    expect(retry).to_be_hidden()
    expect(editor).to_have_text(last.replace("\n", ""))
    assert file.read_text() == last
    consume_browser_errors(page, NO_ANSWER_CONSOLE)


def test_file_editor_adopted_text_starts_undo_history_and_save_retries(
    browser, serve, tmp_path
):
    """Undo belongs to the adopted version; the save shortcut retries failed writes."""
    file = tmp_path / "notes.md"
    file.write_text("Baseline notes.\n")
    url = serve(
        leaf_page(
            "Notes", '<lf-file-editor id="notes-file" source="notes"></lf-file-editor>'
        ),
        packages=["file-editor"],
    )
    bind_file(serve.page_dir, "notes", file)
    page = open_page(browser, live_url(url))
    widget = page.locator("lf-file-editor")
    editor = widget.get_by_role("textbox", name="File contents", exact=True)
    expect(editor).to_have_attribute("aria-readonly", "false")
    # The editor says Save's keys while the user is in it, where they run.
    editor.focus()
    expect(editor).to_have_attribute("aria-keyshortcuts", "Meta+s Control+s")
    # In the editor `?` is a character, so the menu's Keyboard shortcuts opens the
    # reference from there, where Save works.
    panel_menu(page).locator('.lf-fp-item[data-lf-row="keyboard"]').click()
    expect(
        page.locator(".lf-command-reference [role=option]", has_text="Save")
    ).to_be_visible()
    page.keyboard.press("Escape")

    def receipt(text):
        return page.expect_response(
            lambda response: (
                response.request.method == "POST"
                and response.url.endswith("/api/files/notes")
                and response.status == 200
                and response.request.post_data_json["text"] == text
            )
        )

    def fail_write(route):
        route.abort() if route.request.method == "POST" else route.continue_()

    page.route("**/api/files/notes", fail_write)
    editor.click()
    page.keyboard.press("ControlOrMeta+End")
    page.keyboard.insert_text("Draft.")
    retry = widget.get_by_role("button", name="Retry", exact=True)
    expect(retry).to_be_visible()
    page.unroute("**/api/files/notes", fail_write)
    # The save's own write moves the file's run, so the page reads the file back, which
    # can be the save's follow-up. That read has to end before the next write: one that
    # brought in the new text would make the words watch take Ctrl+S, whose work it is,
    # as what put the saved words away.
    with (
        receipt("Baseline notes.\nDraft.") as saved,
        page.expect_response(
            lambda response: (
                response.request.method == "GET"
                and response.url.endswith("/api/files/notes")
                and saved.is_done()
            )
        ),
    ):
        page.keyboard.press("ControlOrMeta+s")
    expect(widget.locator(".lf-file-editor-retry")).not_to_have_attribute(
        "aria-disabled", "true"
    )
    expect(retry).to_be_hidden()

    # A clean refresh replaces earlier acknowledged editing history too. The watch
    # judges the saved words' going before the undo, a key it could take the same way.
    file.write_text("Latest file version.\n")
    expect(editor).to_contain_text("Latest file version.")
    page.evaluate("lfWordsJudged()")
    consume_browser_errors(
        page,
        NO_ANSWER_CONSOLE,
        {"code": "words-left-screen", "words": "Baseline notes.Draft."},
    )
    page.keyboard.press("ControlOrMeta+z")
    rendered(page)
    expect(editor).to_have_text("Latest file version.")
    assert file.read_text() == "Latest file version.\n"

    # Editing after adoption still has its ordinary undo and redo.
    page.keyboard.press("ControlOrMeta+End")
    page.keyboard.insert_text("New draft.")
    page.keyboard.press("ControlOrMeta+z")
    expect(editor).to_have_text("Latest file version.")
    with receipt("Latest file version.\nNew draft."):
        page.keyboard.press("ControlOrMeta+Shift+z")
        page.keyboard.press("ControlOrMeta+s")


@pytest.mark.parametrize("width", [320, 390])
def test_a_phone_shows_a_file_s_whole_path_in_every_status(
    browser, serve, tmp_path, width
):
    """Every character of the open file's path is in view, its own name on a row to
    itself, so files that differ only in a folder read differently. The heading keeps
    its height as a save fails and as the file changes on disk."""
    files = {
        "production": "services/receipts_worker/overlays/production/values.yaml",
        "staging": "services/receipts_worker/overlays/staging/values.yaml",
        "java": "src/main/java/com/acme/receipts/ReceiptsBacklogMonitor.java",
        "runbook": "runbook.md",
    }
    links = "".join(f'<a href="#config:{name}">{name}</a> ' for name in files)
    url = serve(
        leaf_page(
            "Deploy files",
            f'<p>{links}</p><lf-file-editor id="config" source="{" ".join(files)}">'
            "</lf-file-editor>",
        ),
        packages=["file-editor"],
    )
    for binding, path in files.items():
        file = tmp_path / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text("replicas: 3\n")
        bind_file(serve.page_dir, binding, file)
    context = browser.new_context(viewport={"width": width, "height": 844})
    page = open_page(browser, live_url(url), context=context)
    widget = page.locator("lf-file-editor")
    head = widget.locator(".lf-file-editor-head")

    def shown():
        return head.evaluate(
            """head => {
              const name = head.querySelector('.lf-file-editor-name');
              const at = new Range();
              const rows = (node) => {
                const tops = new Set();
                let text = '';
                const texts = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
                for (let t = texts.nextNode(); t; t = texts.nextNode())
                  for (let i = 0; i < t.data.length; i++) {
                    at.setStart(t, i);
                    at.setEnd(t, i + 1);
                    const { left, right, top, bottom } = at.getBoundingClientRect();
                    const hit = document.elementFromPoint(
                      (left + right) / 2, (top + bottom) / 2);
                    if (name.contains(hit)) text += t.data[i];
                    tops.add(Math.round(top));
                  }
                return { text, tops: [...tops] };
              };
              const own = rows(name.lastElementChild);
              const folders = name.children.length > 1
                ? rows(name.firstElementChild) : { text: '', tops: [] };
              return {
                path: folders.text + own.text,
                alone: own.tops.length === 1 && !folders.tops.includes(own.tops[0]),
              };
            }"""
        )

    for binding, path in files.items():
        page.get_by_role("link", name=binding).click()
        expect(widget.locator(".lf-file-editor-name")).to_have_text(path)
        assert shown() == {"path": path, "alone": True}

    page.get_by_role("link", name="production").click()
    expect(widget.locator(".lf-file-editor-name")).to_have_text(files["production"])
    resting = head.bounding_box()["height"]

    def fail_write(route):
        route.abort() if route.request.method == "POST" else route.continue_()

    page.route("**/api/files/production", fail_write)
    widget.get_by_role("textbox", name="File contents", exact=True).click()
    page.keyboard.insert_text("# draft")
    retry = widget.get_by_role("button", name="Retry", exact=True)
    expect(retry).to_be_visible()
    assert head.bounding_box()["height"] == resting
    assert shown()["path"] == files["production"]
    page.unroute("**/api/files/production", fail_write)
    (tmp_path / files["production"]).write_text("# from elsewhere\n")
    retry.click()
    expect(widget.locator(".lf-file-editor-conflict")).to_be_visible()
    assert head.bounding_box()["height"] == resting
    assert shown()["path"] == files["production"]
    consume_browser_errors(page, NO_ANSWER_CONSOLE, http_error_console(409))


def test_file_editor_long_filename_keeps_the_phone_editable(browser, serve, tmp_path):
    """The longest filename wraps and leaves ten lines of the editor in view, and the
    rows a long line wraps onto hang past its indent, so none reads as a line of its
    own."""
    file = tmp_path / ("research-notes-" * 16 + ".md")
    file.write_text(
        "Editable on a phone.\n    - "
        + "a long indented line that wraps onto rows of its own " * 2
        + "\n"
    )
    url = serve(
        leaf_page(
            "Notes", '<lf-file-editor id="notes-file" source="notes"></lf-file-editor>'
        ),
        packages=["file-editor"],
    )
    bind_file(serve.page_dir, "notes", file)
    page = open_page(
        primed(
            browser, lambda page: page.set_viewport_size({"width": 320, "height": 740})
        ),
        live_url(url),
    )
    widget = page.locator("lf-file-editor")
    editor = widget.get_by_role("textbox", name="File contents", exact=True)
    expect(editor).to_have_attribute("aria-readonly", "false")
    name = widget.locator(".lf-file-editor-name")
    expect(name).to_have_text(file.name)
    line = editor.locator(".cm-line").first.bounding_box()["height"]
    assert widget.locator(".lf-file-editor-edit").bounding_box()["height"] > 10 * line
    assert widget.locator(".lf-file-editor-head").bounding_box()["width"] < 320
    # Where each row of the long line starts its words.
    rows = editor.locator(".cm-line", has_text="a long indented line").evaluate(
        """(line) => {
          const starts = new Map();
          const at = document.createRange();
          const texts = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
          for (let text = texts.nextNode(); text; text = texts.nextNode())
            for (let i = 0; i < text.data.length; i++) {
              if (text.data[i] === " ") continue;
              at.setStart(text, i);
              at.setEnd(text, i + 1);
              const { top, left } = at.getBoundingClientRect();
              if (!starts.has(Math.round(top))) starts.set(Math.round(top), left);
            }
          return [...starts.values()];
        }"""
    )
    assert len(rows) > 2 and all(start > rows[0] for start in rows[1:]), rows
    editor.click()
    expect(editor).to_be_focused()


def test_a_file_editor_wraps_a_long_indented_line_inside_it(
    firefox_browser, serve, tmp_path
):
    """A long indented line wraps inside the editor once its colours arrive, in
    Firefox, which measures a hanging indent once for each row a line has wrapped into
    when the line's text changes (browser/browser-support.md, "A hanging indent in a
    box sized to its content in Firefox")."""
    file = tmp_path / "notes.py"
    file.write_text(
        "def describe():\n" + " " * 30 + 'value = "' + "a long line " * 12 + '"\n'
    )
    url = serve(
        leaf_page(
            "Notes",
            '<div style="inline-size: 26rem">'
            '<lf-file-editor id="notes" source="notes"></lf-file-editor></div>',
        ),
        packages=["file-editor"],
    )
    bind_file(serve.page_dir, "notes", file)
    page = open_page(firefox_browser, live_url(url))
    line = page.locator("#notes .cm-line", has_text="value =")
    # The string's colour, which changes the line's text after it first wrapped.
    expect(line.locator("span", has_text="a long line")).to_be_visible()
    box = line.evaluate(
        """(line) => {
          const content = line.closest('.cm-content').getBoundingClientRect();
          const scroller = line.closest('.cm-scroller').getBoundingClientRect();
          return {
            rows: Math.round(line.getBoundingClientRect().height
              / parseFloat(getComputedStyle(line).lineHeight)),
            content: Math.round(content.right),
            scroller: Math.round(scroller.right),
          };
        }"""
    )
    assert box["rows"] > 2 and box["content"] <= box["scroller"], box


def test_file_editor_status_controls_take_a_finger_on_a_phone(browser, serve, tmp_path):
    """Retry and the conflict menu are words in a one-line header, so their press is the
    header's whole height, and the header has to be tall enough for a finger: at 390px
    under touch both stood 32px tall. Each is pressed in its own state.

    iOS Safari zooms the page onto a field set under 16px as it takes focus, so the file
    is no smaller."""
    file = tmp_path / "notes.md"
    file.write_text("Original.\n")
    url = serve(
        leaf_page(
            "Notes", '<lf-file-editor id="notes-file" source="notes"></lf-file-editor>'
        ),
        packages=["file-editor"],
    )
    bind_file(serve.page_dir, "notes", file)

    # A finger from the start: the floor changes the header's height, and a page that
    # met the finger only when it was measured would shift as the finger arrived.
    def phone(page):
        page.set_viewport_size({"width": 390, "height": 844})
        devtools(page).send("Emulation.setTouchEmulationEnabled", {"enabled": True})

    page = open_page(primed(browser, phone), live_url(url))
    widget = page.locator("lf-file-editor")
    editor = widget.get_by_role("textbox", name="File contents", exact=True)
    expect(editor).to_have_attribute("aria-readonly", "false")
    size = editor.evaluate("(node) => parseFloat(getComputedStyle(node).fontSize)")
    assert size >= 16

    def short_aims(control):
        expect(widget.locator(control)).to_be_visible()
        return aims.floored_aims.all(
            widget, {"selectors": aim_selectors(), "deadline": SERVED_TIMEOUT_MS}
        )["short"]

    def fail_write(route):
        route.abort() if route.request.method == "POST" else route.continue_()

    page.route("**/api/files/notes", fail_write)
    editor.click()
    page.keyboard.insert_text("Draft.\n")
    assert short_aims(".lf-file-editor-retry") == []
    page.unroute("**/api/files/notes", fail_write)
    file.write_text("Changed on disk.\n")
    widget.get_by_role("button", name="Retry", exact=True).click()
    assert short_aims(".lf-file-editor-conflict") == []
    consume_browser_errors(
        page,
        NO_ANSWER_CONSOLE,
        http_error_console(409),
    )


def test_an_exported_file_editor_stays_unavailable_without_starting_a_read(
    browser, serve
):
    """A captured page cannot read files; its editor shows that refusal without a busy transition."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Captured file",
                '<h1>File</h1><lf-file-editor id="file" source="notes"></lf-file-editor>',
            ),
            packages=["file-editor"],
        ),
    )
    editor = page.locator("lf-file-editor")
    expect(editor.locator(".lf-file-editor-status")).to_contain_text("Unavailable")
    expect(
        editor.get_by_role("textbox", name="File contents", exact=True)
    ).to_have_attribute("aria-readonly", "true")
    expect(editor.get_by_role("button", name="Retry")).to_be_hidden()


def test_a_first_read_that_waits_a_second_says_the_file_is_loading(
    browser, serve, tmp_path
):
    """A file's first read can wait seconds, as a first visit's does on leaf.page while
    the visitor's container starts. Once it has waited a second, the empty editor says
    the file is loading, in the line it already shows; a read answered sooner, as a
    local page's is, shows no word."""
    files = {name: tmp_path / f"{name}.md" for name in ("notes", "plan", "todo")}
    for name, file in files.items():
        file.write_text(f"{name.title()}.\n")
    url = serve(
        leaf_page(
            "Notes",
            '<p><a href="#notes-file:plan">Plan</a> <a href="#notes-file:todo">To do</a></p>'
            '<lf-file-editor id="notes-file" source="notes plan todo"></lf-file-editor>',
        ),
        packages=["file-editor"],
    )
    for name, file in files.items():
        bind_file(serve.page_dir, name, file)
    page = open_page(browser, live_url(url))
    widget = page.locator("lf-file-editor")
    editor = widget.get_by_role("textbox", name="File contents", exact=True)
    placeholder = widget.locator(".cm-placeholder")
    expect(editor).to_have_text("Notes.")

    def editor_room():
        return widget.evaluate(
            """host => {
              const edit = host.querySelector('.lf-file-editor-edit');
              const box = edit.getBoundingClientRect();
              return [box.top - host.getBoundingClientRect().top, box.height];
            }"""
        )

    room = editor_room()
    widget.evaluate(
        """host => {
          window.placeholdersShown = [];
          new MutationObserver(() => {
            const shown = host.querySelector('.cm-placeholder');
            if (shown) window.placeholdersShown.push(shown.textContent);
          }).observe(host, {childList: true, subtree: true});
        }"""
    )
    # The page starts on the browser's own time. From here on only the test moves it, so
    # a read the server answers slowly still answers within the page's first second.
    page.clock.install()
    page.clock.pause_at(datetime.now(UTC) + timedelta(seconds=1))
    page.get_by_role("link", name="Plan").click()
    page.clock.run_for(100)
    expect(editor).to_have_text("Plan.")
    assert page.evaluate("window.placeholdersShown") == []

    held = []
    page.route("**/api/files/todo", lambda route: held.append(route))
    page.get_by_role("link", name="To do").click()
    page.clock.run_for(900)
    expect(placeholder).to_have_count(0)
    page.clock.run_for(200)
    expect(placeholder).to_have_text("Loading file…")
    assert editor_room() == room
    held[0].continue_()
    expect(editor).to_have_text("Todo.")
    expect(placeholder).to_have_count(0)
    assert editor_room() == room


def test_a_page_presents_without_a_file_whose_first_read_has_waited_a_second(
    browser, serve, tmp_path
):
    """The page waits for the file it opens with, but not past a second: on leaf.page a
    first visit's read waits for the visitor's container to start. The page then
    presents with the editor saying the file is loading, and the text lands when the
    read answers."""
    notes = tmp_path / "notes.md"
    notes.write_text("Notes.\n")
    url = serve(
        leaf_page(
            "Notes", '<lf-file-editor id="notes-file" source="notes"></lf-file-editor>'
        ),
        packages=["file-editor"],
    )
    bind_file(serve.page_dir, "notes", notes)
    held = []

    def hold_read(page):
        page.route("**/api/files/notes", lambda route: held.append(route))

    page = open_page(primed(browser, hold_read), live_url(url), upgraded=False)
    widget = page.locator("lf-file-editor")
    editor = widget.get_by_role("textbox", name="File contents", exact=True)
    placeholder = widget.locator(".cm-placeholder")
    expect(page.locator("body[data-lf-presented]")).to_have_count(1)
    expect(placeholder).to_have_text("Loading file…")
    expect(editor).to_have_attribute("aria-readonly", "true")
    numbers = widget.locator(".cm-lineNumbers")
    expect(numbers).to_have_count(0)
    held[0].continue_()
    expect(editor).to_have_text("Notes.")
    expect(numbers).to_be_visible()
    expect(placeholder).to_have_count(0)
    wait_until_ready(page)


def test_file_tree_and_editor_fill_ordinary_grid_and_flex_containers_without_workspace(
    browser, serve, tmp_path
):
    """In an ordinary CSS Grid or Flex container with a definite height, lf-file-tree
    and lf-file-editor grow and shrink to fill the cell and scroll internally without
    layout-workspace, lf-pane, or --lf-full-height; in document flow the tree ends at
    its last row and the editor keeps its bounded height."""
    lines = "\n".join(f"line_{i} = {i}" for i in range(120)) + "\n"
    for name in ("alpha", "beta"):
        (tmp_path / f"{name}.toml").write_text(f"# {name}\n{lines}")
    url = serve(
        leaf_page(
            "Grid and flex sizing",
            """<h1>Grid and flex sizing</h1>
            <div id="grid-tall" class="grid-box">
              <lf-file-tree id="tree-tall" for="ed-tall" label="Tall files"></lf-file-tree>
              <lf-file-editor id="ed-tall" source="alpha beta"></lf-file-editor>
            </div>
            <div id="grid-short" class="grid-box">
              <lf-file-tree id="tree-short" for="ed-short" label="Short files"></lf-file-tree>
              <lf-file-editor id="ed-short" source="alpha beta"></lf-file-editor>
            </div>
            <div id="flex-col" class="flex-box">
              <div class="bar">Header</div>
              <lf-file-tree id="tree-flex" for="ed-tall" label="Flex files"></lf-file-tree>
            </div>
            <lf-file-tree id="tree-flow" for="ed-tall" label="Flow files"></lf-file-tree>
            <lf-file-editor id="ed-flow" source="alpha beta"></lf-file-editor>""",
            head="""<style>
              .grid-box { display: grid; grid-template-columns: 14rem minmax(0, 1fr); gap: 8px; }
              #grid-tall { height: 560px; }
              #grid-short { height: 210px; }
              .grid-box > * { margin: 0; }
              .flex-box { display: flex; flex-direction: column; height: 480px; }
              .flex-box > .bar { height: 40px; flex: none; }
              #tree-flex { flex: 1; margin: 0; }
              #tree-flow { --lf-file-tree-height: 260px; }
              #ed-flow { --lf-file-editor-height: 260px; }
            </style>""",
        ),
        packages=["file-editor", "file-tree"],
    )
    for name in ("alpha", "beta"):
        bind_file(serve.page_dir, name, tmp_path / f"{name}.toml")
    page = open_page(browser, live_url(url))
    expect(
        page.locator("#ed-tall").get_by_role(
            "textbox", name="File contents", exact=True
        )
    ).to_contain_text("# alpha")
    expect(
        page.locator("#tree-tall").get_by_role("treeitem", name="alpha.toml")
    ).to_be_visible()

    measured = page.evaluate("""() => {
      const box = (id) => Math.round(document.getElementById(id).getBoundingClientRect().height);
      const scrolls = (id) => {
        const sc = document.querySelector(`#${id} .cm-scroller`);
        return sc.scrollHeight > sc.clientHeight;
      };
      return {
        fullHeightVar: getComputedStyle(document.getElementById("grid-tall"))
          .getPropertyValue("--lf-full-height").trim(),
        treeTall: box("tree-tall"),
        edTall: box("ed-tall"),
        edTallScrolls: scrolls("ed-tall"),
        treeShort: box("tree-short"),
        edShort: box("ed-short"),
        edShortScrolls: scrolls("ed-short"),
        treeFlex: box("tree-flex"),
        treeFlow: box("tree-flow"),
        treeRows: [
          ...document.querySelector("#tree-flow .lf-file-tree-rows").shadowRoot
            .querySelectorAll('[role="treeitem"]'),
        ].reduce((sum, row) => sum + row.getBoundingClientRect().height, 0),
        edFlow: box("ed-flow"),
        edFlowScrolls: scrolls("ed-flow"),
      };
    }""")
    assert measured["fullHeightVar"] == "", measured
    assert measured["treeTall"] == pytest.approx(560, abs=1), measured
    assert measured["edTall"] == pytest.approx(560, abs=1), measured
    assert measured["edTallScrolls"], measured
    assert measured["treeShort"] == pytest.approx(210, abs=1), measured
    assert measured["edShort"] == pytest.approx(210, abs=1), measured
    assert measured["edShortScrolls"], measured
    assert measured["treeFlex"] == pytest.approx(440, abs=1), measured
    assert measured["treeFlow"] == pytest.approx(measured["treeRows"], abs=1), measured
    assert measured["edFlow"] == pytest.approx(300, abs=1), measured
    assert measured["edFlowScrolls"], measured
