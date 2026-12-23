"""Diff controls share canonical fields and preserve the compact source reader."""

import re
from html import escape
from itertools import pairwise

import pytest
from in_page import render_diff_controls, widget_preparation
from interact_support import wait_for
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    consume_browser_errors,
    holding,
    leaf_page,
    open_page,
    press_visible,
    resized,
    scroll_settled,
    sending,
    told,
)

from leaf.log import event_log as events_model
from leaf.records import page_data as page_data_model
from leaf.source.render_probes import one_frame, rendered, wait_until_ready
from leaf_dev.example_data import patch_manifest


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_worktree_summaries_share_columns_without_cramping_their_evidence(
    request, serve, engine, subtests
):
    """A list aligns unlike counts and statuses, whether or not a row has a status
    word; its narrow rows still wrap, and opening a worktree gives its evidence the
    whole row rather than one column."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "Worktree columns",
                '<h1>Worktree columns</h1><lf-worktree-diffs id="trees">'
                '<lf-worktree id="short" label="Small change" path="/work/short" '
                'status="changed" files="1" additions="1" deletions="1">'
                '<div id="evidence"><p>Evidence can use the complete worktree width.</p></div>'
                '</lf-worktree><lf-worktree id="long" label="A longer change" '
                'path="/work/long" status="changed" files="123" additions="12345" '
                'deletions="1234" binary-files="2"><p>More evidence.</p></lf-worktree>'
                '<lf-worktree id="unknown" label="Missing checkout" path="/work/missing" '
                'status="unavailable"><p>No snapshot.</p></lf-worktree>'
                '<lf-worktree id="clean" label="Clean checkout" path="/work/clean" '
                'status="clean" files="0" additions="0" deletions="0">'
                "<p>Nothing changed.</p></lf-worktree>"
                "</lf-worktree-diffs>",
            ),
            packages=("diff",),
        ),
    )
    for width in (1280, 720, 640, 390):
        with subtests.test(width=width):
            resized(page, width, 900)
            reading = page.locator("#trees").evaluate("""node => {
              const box = n => n && n.getBoundingClientRect().toJSON();
              return {width: node.clientWidth, viewport: innerWidth,
                rows: [...node.querySelectorAll('lf-worktree')]
                  .map(host => host.querySelector('.lf-worktree-summary'))
                  .map(summary => ({
                  box: box(summary), label: box(summary.querySelector('.lf-worktree-identity')),
                  line: parseFloat(getComputedStyle(summary).lineHeight),
                  status: box(summary.querySelector('.lf-worktree-status')),
                  stats: [...summary.querySelector('.lf-worktree-stats').children]
                    .map(n => ({...box(n), content: n.scrollWidth}))
                }))};
            }""")
            rows = reading["rows"]
            assert len(rows) == 4
            # A changed row's counts say it changed; only Clean and Unavailable
            # carry a status word.
            assert [row["status"] is not None for row in rows] == [
                False,
                False,
                True,
                True,
            ]
            for row in rows:
                assert 0 <= row["box"]["left"] < row["box"]["right"] <= width
                if row["status"]:
                    assert row["label"]["right"] <= row["status"]["left"]
                assert all(
                    stat["right"] <= row["box"]["right"] for stat in row["stats"]
                )
                assert all(
                    stat["content"] <= stat["width"] + 1 for stat in row["stats"]
                ), [(stat["width"], stat["content"]) for stat in row["stats"]]
                assert all(
                    before["right"] < after["left"]
                    for before, after in pairwise(row["stats"])
                )
            if reading["width"] > 608:
                if width == 1280:
                    assert all(row["label"]["height"] <= row["line"] for row in rows)
                assert rows[2]["status"]["left"] == pytest.approx(
                    rows[3]["status"]["left"], abs=0.5
                )
                assert rows[0]["stats"][0]["left"] > rows[2]["status"]["right"]
                assert [stat["left"] for stat in rows[0]["stats"]] == pytest.approx(
                    [stat["left"] for stat in rows[1]["stats"][:3]], abs=0.5
                )
            else:
                assert rows[0]["stats"][0]["top"] >= rows[0]["label"]["bottom"]
            summary = page.locator("#short .lf-worktree-summary")
            summary.click()
            try:
                expect(page.locator("#evidence")).to_be_visible()
                evidence = page.locator("#evidence").bounding_box()
                assert (
                    evidence["width"]
                    > page.locator("#short").bounding_box()["width"] * 0.8
                )
            finally:
                summary.click()


def test_page_search_reads_a_worktrees_label_and_branch_apart(serve, browser):
    """A worktree's summary draws its label and its branch on two rows, and page search
    finds them with a space between them."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Worktree identity",
                '<h1>Worktree identity</h1><lf-worktree-diffs id="trees">'
                '<lf-worktree id="drafts" label="retain-drafts" '
                'branch="codex/retain-drafts" path="/workspace/leaf.retain-drafts" '
                'status="changed" files="2" additions="2" deletions="2">'
                "<p>Keep reply drafts keyed by thread.</p></lf-worktree>"
                "</lf-worktree-diffs>",
            ),
            packages=("diff",),
        ),
    )
    expect(page.locator("#drafts .lf-worktree-ref")).to_have_text("codex/retain-drafts")
    page.keyboard.press("/")
    page.get_by_role("searchbox", name="Search page text").fill(
        "retain-drafts codex/retain-drafts"
    )
    expect(page.locator(".lf-page-search-status")).to_have_text("1 of 1")


def test_a_visible_datum_takes_over_pending_thread_motion(browser, serve):
    """Readable geometry before the travel lands is no promise of a final landing."""
    patch = (
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
        "@@ -1 +1 @@\n-old\n+new\n"
    )
    url = serve(
        leaf_page(
            "Datum arrival",
            '<h1>Review</h1><lf-file-tree id="files" for="patch"></lf-file-tree>'
            f'<lf-diff id="patch"><pre>{escape(patch)}</pre></lf-diff>'
            '<p style="min-height:2000px">Context</p><p id="far">Far thread.</p>',
        ),
        anchored=[("far", "Far thread.")],
    )
    page = open_page(browser, url)
    datum = page.locator('lf-diff [data-lf-datum=\'["app.py","new",1]\']')
    expect(datum).to_be_in_viewport()
    page.locator("h1").click()
    render_diff_controls.go_to_datum_before_landing(page, '["app.py","new",1]')
    page.keyboard.press("t")
    arrival = render_diff_controls.datum_arrival.wait(page)
    assert arrival.json_value() == "arrived"
    scroll_settled(page)
    expect(datum).to_be_focused()
    box = datum.bounding_box()
    assert 0 <= box["y"] < box["y"] + box["height"] <= page.viewport_size["height"]


def test_reloading_a_picked_file_reopens_it_in_a_one_file_view(browser, serve):
    """Picking a file writes its key into the URL and keeps it in the tab across reloads.

    After another in-page link replaces `location.hash`, a reload still reopens the
    picked file and selects it in `<lf-file-tree>`. Navigating explicitly to a different
    file's `#patch:...` fragment overrides the kept file, even though every unselected
    file's node already stands in the DOM (`hidden="until-found"`)."""
    extra_lines = "".join(f"+line {i}\n" for i in range(40))
    patch = "".join(
        f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n"
        f"@@ -1 +1,41 @@\n-old\n+{path} new\n{extra_lines}"
        for path in ("app.py", "lib.py")
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Pick a file",
                '<header id="mast">Review <a href="#decision">Decision</a></header>'
                "<h1>Pick a file</h1>"
                '<lf-file-tree id="files" for="patch"></lf-file-tree>'
                '<p style="min-height:100vh">Review context</p>'
                f'<lf-diff id="patch" view="file"><pre>{escape(patch)}</pre></lf-diff>'
                '<p id="decision" style="min-height:100vh">Decision</p>',
                head="<style>#mast { position: fixed; top: 0; height: 64px; "
                "background: white; z-index: 5; } [id] { scroll-margin-top: 72px; } "
                "#patch { display: block; max-height: 240px; overflow-y: auto; }</style>",
            )
        ),
    )
    lines = page.locator("#patch [data-line]")
    first = lines.filter(has_text="app.py new")
    picked = lines.filter(has_text="lib.py new")
    expect(first).to_be_visible()
    expect(picked).to_be_hidden()
    files = page.locator("#files")
    first_item = files.get_by_role("treeitem", name=re.compile(r"^app\.py,"))
    item = files.get_by_role("treeitem", name=re.compile(r"^lib\.py,"))
    item.click()
    expect(picked).to_be_visible()
    page.wait_for_url(re.compile(r"#patch:"))
    scroll_settled(page)
    header = page.locator("#patch .lf-diff-file:not([hidden]) summary").first
    mast = page.locator("#mast").bounding_box()
    assert header.bounding_box()["y"] >= mast["y"] + mast["height"]

    # The viewer itself scrolls. Choosing the same file from the tree again
    # reaches its opening even after reading farther down in that file.
    pane = page.locator("#patch")
    pane.evaluate("el => { el.scrollTop = 400; }")
    assert picked.bounding_box()["y"] < pane.bounding_box()["y"]
    item.click()
    expect(picked).to_be_in_viewport()
    scroll_settled(page)
    assert (
        picked.bounding_box()["y"]
        >= header.bounding_box()["y"] + header.bounding_box()["height"]
    )

    # Clicking another in-page section link replaces `location.hash`; reloading still
    # reopens the kept active file and keeps its `<lf-file-tree>` selection.
    page.get_by_role("link", name="Decision").click()
    page.wait_for_function("() => location.hash === '#decision'")
    scroll_settled(page)
    page.reload()
    wait_until_ready(page)
    expect(picked).to_be_visible()
    expect(first).to_be_hidden()
    expect(item).to_have_attribute("aria-selected", "true")
    expect(first_item).not_to_have_attribute("aria-selected", "true")

    # An explicit URL fragment for another file still overrides the tab's kept active
    # file on reload, opening a file that booted `hidden="until-found"`.
    # Redirect the reload itself. replaceState starts a same-document trip to
    # the other file, so the outgoing page can pick it before the reload.
    document = page.url.split("#")[0]
    page.route(
        document,
        lambda route: route.fulfill(
            status=302, headers={"Location": document + '#patch:["app.py","file"]'}
        ),
        times=1,
    )
    page.reload()
    wait_until_ready(page)
    expect(first).to_be_visible()
    expect(picked).to_be_hidden()
    expect(first_item).to_have_attribute("aria-selected", "true")
    expect(item).not_to_have_attribute("aria-selected", "true")


@pytest.mark.parametrize("bound", [False, True], ids=["inline", "bound"])
def test_a_patch_that_failed_stays_failed_when_its_diff_returns(browser, serve, bound):
    """A refusal stands while its patch is unchanged: a diff that leaves the page and
    returns, as document reconciliation moves it, shows the same refusal, and the author
    is told of it once. Both inline and bound patches use the widget's render
    lifecycle."""
    one = "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-x\n+y\n"
    diff = (
        '<lf-diff id="d-bad" source="bad-patch"></lf-diff>'
        if bound
        else f'<lf-diff id="d-bad"><pre>\n{one}{one}</pre></lf-diff>'
    )
    url = serve(leaf_page("bad diff", f'<h1 id="t">Bad</h1>\n{diff}'))
    if bound:
        page_data_model.cmd_data_set(serve.page_dir, "bad-patch", one + one)
    page = open_page(browser, url)
    expect(page.locator("#d-bad .lf-error")).to_contain_text("repeats file path")
    returned = page.evaluate("""async () => {
        const diff = document.getElementById('d-bad');
        const parent = diff.parentNode;
        const next = diff.nextSibling;
        diff.remove();
        await new Promise((resolve) => setTimeout(resolve));
        parent.insertBefore(diff, next);
        for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
        return diff.querySelector('.lf-error')?.textContent ?? null;
    }""")
    assert returned and "repeats file path" in returned, returned
    reported = wait_for(
        lambda: [
            event["text"]
            for event in events_model.read_events(serve.page_dir)
            if event["kind"] == "error"
        ],
        lambda texts: len(texts) >= 1,
        failure="the refusal never reached the log as an error",
    )
    consume_browser_errors(page, '<lf-diff id="d-bad"> failed: ')
    assert len(reported) == 1, reported
    if bound:
        page_data_model.cmd_data_set(serve.page_dir, "bad-patch", one)
        expect(page.locator("#d-bad [data-line]").last).to_contain_text("y")
        expect(page.locator("#d-bad .lf-error")).to_have_count(0)


@pytest.mark.parametrize("bound", [False, True], ids=["inline", "bound"])
def test_a_patch_draws_again_on_a_return_that_cut_its_drawing_short(
    browser, serve, bound
):
    """A departure cuts short the drawing under way, and the return draws the patch."""
    patch = "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-old\n+new\n"
    diff = (
        '<lf-diff id="patch" source="patch-data"></lf-diff>'
        if bound
        else f'<lf-diff id="patch"><pre>{patch}</pre></lf-diff>'
    )
    url = serve(leaf_page("Returning diff", diff))
    if bound:
        page_data_model.cmd_data_set(serve.page_dir, "patch-data", patch)
    page = browser.new_page()
    held = []
    page.route("**/vendor/pierre-diffs.esm.js", lambda route: held.append(route))
    page.goto(url)
    holding(page, held, 1, "the diff renderer")
    page.evaluate("""async () => {
        const diff = document.getElementById('patch');
        const parent = diff.parentNode;
        const next = diff.nextSibling;
        diff.remove();
        // Cross the departure task boundary; preparation stays held by the route.
        await new Promise((resolve) => setTimeout(resolve));
        parent.insertBefore(diff, next);
        // Let the return mount before the renderer's response arrives.
        await new Promise((resolve) => setTimeout(resolve));
    }""")
    held[0].continue_()
    wait_until_ready(page)
    expect(page.locator("#patch [data-line]").last).to_contain_text("new")


def test_phone_diff_headers_keep_distinguishing_parent_folder_readable(browser, serve):
    """Repeated basenames remain identifiable before tapping their source rows. The
    first file's lines land after the tap's frame, its preparation held; the others'
    come at once."""
    names = ("dispatch", "improving-instructions", "todos")
    patch = "".join(
        f"diff --git a/.claude/skills/{name}/CLAUDE.md b/.claude/skills/{name}/CLAUDE.md\n"
        f"--- a/.claude/skills/{name}/CLAUDE.md\n+++ b/.claude/skills/{name}/CLAUDE.md\n"
        "@@ -1 +1 @@\n-old = True\n+new = True\n"
        for name in names
    )
    url = serve(
        leaf_page(
            "Identify sources",
            "<h1>Identify sources</h1>"
            '<lf-diff id="patch" source="patch-data" collapsed></lf-diff>',
        )
    )
    page_data_model.cmd_data_set(serve.page_dir, "patch-data", patch)
    context = browser.new_context(
        viewport={"width": 360, "height": 800}, has_touch=True, is_mobile=True
    )
    page = open_page(browser, url, context=context)
    page.evaluate("document.fonts.ready")
    # Hold the first file's drawing after the native disclosure opens: its renderer,
    # which no file has loaded yet. This orders insertion after the tap's
    # settled frame without a delay.
    held = []
    page.route("**/vendor/pierre-diffs.esm.js", lambda route: held.append(route))
    headers = page.locator("#patch .lf-diff-head")
    expect(headers).to_have_count(3)
    for head, name in zip(headers.all(), names, strict=True):
        reading = head.evaluate("""head => {
          const folders = head.querySelector('.lf-diff-dir');
          const parent = [...folders.querySelectorAll('wbr')].at(-1).previousSibling;
          const base = head.querySelector('.lf-diff-base');
          const end = new Range();
          end.setStart(parent, Math.max(0, parent.length - 6));
          end.setEnd(parent, parent.length);
          const ink = end.getBoundingClientRect();
          const box = folders.getBoundingClientRect();
          return {text: parent.data, left: ink.left, start: box.left,
            base: base.textContent, baseCut: base.scrollWidth > base.clientWidth};
        }""")
        assert reading["text"] == name + "/"
        assert reading["left"] >= reading["start"] - 0.5, reading
        assert reading["base"] == "CLAUDE.md" and not reading["baseCut"], reading
        head.tap()
        file = head.locator("..")
        expect(file).to_have_attribute("open", "")
        if name == "dispatch":
            holding(page, held, 1, "the renderer")
            one_frame(page)
            held[0].continue_()
        expect(file.locator("[data-line]").last).to_contain_text("new = True")
        head.tap()
        expect(file).not_to_have_attribute("open", "")


def test_opening_diff_keeps_rendering_pending_until_lazy_source_arrives(browser, serve):
    """A disclosure's registered source preparation is part of its gesture's render."""
    patch = """diff --git a/README.md b/README.md
--- a/README.md
+++ b/README.md
@@ -1 +1 @@
-old
+new
diff --git a/other.md b/other.md
--- a/other.md
+++ b/other.md
@@ -1 +1 @@
-old
+new
"""
    url = serve(
        leaf_page(
            "Lazy source",
            '<lf-diff id="patch" source="patch-data" collapsed></lf-diff>',
        )
    )
    page_data_model.cmd_data_set(serve.page_dir, "patch-data", patch)
    page = open_page(browser, url)
    held = []
    page.route("**/vendor/pierre-diffs.esm.js", lambda route: held.append(route))
    head = page.locator(".lf-diff-head").first
    head.click()
    holding(page, held, 1, "the lazy renderer")
    try:
        one_frame(page)
        assert not widget_preparation.preparations_settled(page), (
            "registered source preparation must keep rendering pending"
        )
    finally:
        held[0].continue_()
    rendered(page)
    expect(head.locator("..").locator("[data-line]").last).to_contain_text("new")


def test_one_press_folds_every_shown_file_and_the_page_shows_between_them(
    browser, serve
):
    """The filter's quiet press opens every file the filter shows while any is closed,
    and closes them once all are open, asking Leaf for one pass over the page's threads
    rather than one for each file. The diff keeps the page's paper and ink between
    its files after the first file brings the renderer's sheets, whose `:host` is one
    file's box where here it is the whole diff."""
    patch = "".join(
        f"diff --git a/src/f{index}.py b/src/f{index}.py\n"
        f"--- a/src/f{index}.py\n+++ b/src/f{index}.py\n@@ -1 +1 @@\n-old\n+new\n"
        for index in range(3)
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Fold all",
                f'<h1>Fold all</h1><lf-diff id="patch" collapsed><pre>{escape(patch)}'
                "</pre></lf-diff>",
            )
        ),
    )
    diff = page.locator("#patch")
    folds = diff.locator("details.lf-diff-fold")
    editor = diff.locator(".lf-diff-search input")
    press = diff.locator(".lf-diff-fold-all")
    paints = """node => {
      const style = getComputedStyle(node);
      return [style.backgroundColor, style.color];
    }"""
    page_paint = diff.evaluate(paints)
    assert page_paint[0] == "rgba(0, 0, 0, 0)"
    folds.first.locator("summary").click()
    rendered(page)
    assert diff.evaluate(paints) == page_paint

    expect(press).to_have_accessible_name("Expand all files")
    render_diff_controls.count_layouts(diff)
    press.click()
    for index in range(3):
        expect(folds.nth(index)).to_have_attribute("open", "")
    rendered(page)
    # One press says the layout changed once, however many files it opens.
    assert render_diff_controls.layouts_said(page) == 1
    expect(folds.locator("[data-line]")).to_have_count(6)
    expect(press).to_have_accessible_name("Collapse all files")

    # Only what the filter shows, and the field's Tab order reaches the press.
    editor.fill("f1")
    expect(press).to_have_accessible_name("Collapse the files shown")
    editor.press("Tab")
    expect(press).to_be_focused()
    page.keyboard.press("Enter")
    expect(folds.nth(1)).not_to_have_attribute("open", "")
    expect(press).to_have_accessible_name("Expand the files shown")
    # A filter that shows nothing to open idles the press in its room, so the count
    # beside it does not move.
    count = diff.locator(".lf-diff-progress")
    place = count.bounding_box()
    editor.fill("none")
    expect(count).to_have_text("0 of 3")
    expect(press).to_have_attribute("inert", "")
    assert count.bounding_box() == place
    expect(diff.get_by_text("Nothing matches.")).to_be_visible()
    editor.fill("")
    expect(diff.get_by_text("Nothing matches.")).to_have_count(0)
    expect(press).not_to_have_attribute("inert", "")
    expect(folds.nth(0)).to_have_attribute("open", "")
    expect(folds.nth(2)).to_have_attribute("open", "")
    expect(press).to_have_accessible_name("Expand all files")


def test_diff_filter_steps_and_opens_the_first_matching_file(browser, serve):
    """ArrowDown in the diff filter lands on the first matching file header without
    toggling a collapsed file; Enter opens a collapsed first match and lands on its
    first hunk without collapsing an already-open file (or lands on a metadata-only
    header when no textual files match)."""
    patch = (
        "".join(
            f"diff --git a/src/f{index}.py b/src/f{index}.py\n"
            f"--- a/src/f{index}.py\n+++ b/src/f{index}.py\n@@ -1 +1 @@\n-old\n+new\n"
            for index in range(3)
        )
        + "diff --git a/src/logo.bin b/src/logo.bin\n"
        + "new file mode 100644\nBinary files /dev/null and b/src/logo.bin differ\n"
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Filter keyboard",
                f'<h1>Filter keyboard</h1><lf-diff id="patch" collapsed>'
                f"<pre>{escape(patch)}</pre></lf-diff>",
            )
        ),
    )
    diff = page.locator("#patch")
    folds = diff.locator("details.lf-diff-fold")
    summaries = folds.locator("summary")
    metadata = diff.locator(".lf-diff-metadata")
    editor = diff.locator(".lf-diff-search input")

    summaries.nth(0).focus()
    page.keyboard.press("/")
    expect(editor).to_be_focused()

    # Typing `/` inside the filter writes the character instead of re-invoking `/`.
    page.keyboard.type("src/f1")
    expect(editor).to_have_value("src/f1")
    page.keyboard.press("ArrowDown")
    expect(summaries.nth(1)).to_be_focused()
    expect(folds.nth(1)).not_to_have_attribute("open", "")

    page.keyboard.press("/")
    expect(editor).to_be_focused()
    expect(editor).to_have_value("src/f1")
    page.keyboard.press("Enter")
    expect(folds.nth(1)).to_have_attribute("open", "")
    expect(folds.nth(1).locator("[data-line]")).to_have_count(2)
    expect(folds.nth(1).locator("[data-lf-hunk-head]").first).to_be_focused()

    # Pressing Enter on an already-open match lands on its first hunk without closing it.
    page.keyboard.press("/")
    expect(editor).to_be_focused()
    page.keyboard.press("Enter")
    expect(folds.nth(1)).to_have_attribute("open", "")
    expect(folds.nth(1).locator("[data-lf-hunk-head]").first).to_be_focused()

    # Enter on a metadata-only (binary) match lands on its metadata header.
    page.keyboard.press("/")
    editor.fill("logo.bin")
    page.keyboard.press("Enter")
    expect(metadata).to_be_focused()

    # With no matching files, neither ArrowDown nor Enter leaves the filter.
    page.keyboard.press("/")
    editor.fill("none")
    rendered(page)
    page.keyboard.press("ArrowDown")
    expect(editor).to_be_focused()
    page.keyboard.press("Enter")
    expect(editor).to_be_focused()

    page.keyboard.press("Escape")
    expect(editor).to_have_value("")
    expect(editor).to_be_focused()
    page.keyboard.press("Escape")
    expect(diff).to_be_focused()


PATH_PARTS = """head => {
  const path = head.querySelector('.lf-diff-path');
  const room = path.getBoundingClientRect();
  return [...path.querySelectorAll('.lf-diff-dir, .lf-diff-base')].map(part => {
    const words = new Range();
    words.selectNodeContents(part);
    const own = part.getBoundingClientRect();
    return {text: part.textContent, shown: getComputedStyle(part).opacity !== '0',
      whole: [...words.getClientRects()].every(ink =>
        ink.left >= Math.max(own.left, room.left) - 0.5
        && ink.right <= Math.min(own.right, room.right) + 0.5)};
  });
}"""


def test_a_phone_tells_files_apart_by_the_ends_of_their_names(browser, serve):
    """A name too long for its file's row is cut from its start, so files whose names
    begin alike read differently, closed and open, on one line."""
    folder = "src/commands/picker/snapshots"
    paths = [
        f"{folder}/wt__commands__picker__items__tests__{case}.snap"
        for case in ("branch_diff", "unified_diff")
    ]
    patch = "".join(
        f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n"
        "@@ -1 +1 @@\n-old\n+new\n"
        for path in paths
    )
    url = serve(
        leaf_page(
            "Long names",
            f'<lf-diff id="patch" collapsed><pre>{escape(patch)}</pre></lf-diff>',
        )
    )
    context = browser.new_context(viewport={"width": 390, "height": 844})
    page = open_page(browser, url, context=context)
    page.evaluate("document.fonts.ready")
    heads = page.locator("#patch .lf-diff-head")
    expect(heads).to_have_count(len(paths))
    heads.first.click()
    expect(page.locator("#patch details").first).to_have_attribute("open", "")
    for head in heads.all():
        shown = head.locator(".lf-diff-base").evaluate(
            """base => {
              const words = new Range();
              words.selectNodeContents(base);
              const [ink, box] = [words, base].map(at => at.getBoundingClientRect());
              return {cut: ink.width > box.width, end: ink.right <= box.right + 1};
            }"""
        )
        assert shown == {"cut": True, "end": True}


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_phone_shows_the_part_of_a_path_that_differs(request, serve, engine):
    """Files of one name in folders that differ above their parent read differently on a
    phone, and so do a rename's two names, whichever end or folder tells them apart."""
    pairs = [
        ("lib/local_connection_adapter.py", "lib/remote_connection_adapter.py"),
        ("lib/check_connection_adapter_1.py", "lib/check_connection_adapter_2.py"),
        ("lib/load_connection_adapter.py", "lib/local_connection_adapter.py"),
        ("lib/local/connection_session.py", "lib/remote/connection_session.py"),
        (
            "lib/local/connection_adapter_test.py",
            "lib/remote/connection_adapter_test.py",
        ),
    ]
    alike = [
        f"web/components/admin/{folder}/panels/index.ts"
        for folder in ("dashboard", "reporting")
    ]
    patch = "".join(
        f"diff --git a/{before} b/{after}\n"
        + (
            f"similarity index 50%\nrename from {before}\nrename to {after}\n"
            if before != after
            else ""
        )
        + f"--- a/{before}\n+++ b/{after}\n@@ -1 +1 @@\n-old\n+new\n"
        for before, after in [*pairs, *zip(alike, alike, strict=True)]
    )
    url = serve(
        leaf_page(
            "Alike names",
            f'<lf-diff id="patch" collapsed><pre>{escape(patch)}</pre></lf-diff>',
        )
    )
    context = request.getfixturevalue(engine).new_context(
        viewport={"width": 390, "height": 844}
    )
    page = open_page(context.browser, url, context=context)
    page.evaluate("document.fonts.ready")
    paths = page.locator("#patch .lf-diff-path")
    expect(paths).to_have_count(len(pairs) + len(alike))
    # The letters each side of a path shows whole, less one at a cut for its ellipsis.
    shown = """(path, side) => {
      const parts = [...path.querySelectorAll('.lf-diff-dir, .lf-diff-base')].filter(
        part => !side || part.closest(side));
      return parts.map(part => {
        const box = part.getBoundingClientRect();
        const texts = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
        const all = [];
        while (texts.nextNode())
          for (let at = 0; at < texts.currentNode.length; at += 1) {
            const ink = new Range();
            ink.setStart(texts.currentNode, at);
            ink.setEnd(texts.currentNode, at + 1);
            const {left, right} = ink.getBoundingClientRect();
            all.push([ink.toString(), left >= box.left - 0.5 && right <= box.right + 0.5]);
          }
        return all.filter(([, whole], at) =>
          whole && all[at - 1]?.[1] !== false && all[at + 1]?.[1] !== false)
          .map(([letter]) => letter).join('');
      }).join('|');
    }"""
    for at, pair in enumerate(pairs):
        before, after = (
            paths.nth(at).evaluate(shown, side)
            for side in (".lf-diff-source-path", ".lf-diff-destination-path")
        )
        assert before != after, (pair, before)
        assert before.replace("|", "") != pair[0], "a path that fits proves nothing"
    one, other = (paths.nth(len(pairs) + at).evaluate(shown) for at in (0, 1))
    assert one != other, one
    assert one.endswith("|index.ts") and other.endswith("|index.ts"), (one, other)


def test_printed_diff_rows_hold_their_whole_paths(browser, serve):
    """Paper gives no title, focus or press back to a cut path, so a printed file row
    wraps to show every folder and the whole name; the screen row still cuts them."""
    paths = (
        "plugins/worktrunk/skills/worktrunk/references/configuration/hooks/README.md",
        "src/picker/snapshots/wt__commands__picker__items__tests__unified_diff.snap",
    )
    patch = "".join(
        f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n"
        "@@ -1 +1 @@\n-old\n+new\n"
        for path in paths
    )
    url = serve(
        leaf_page(
            "Printed paths",
            f'<lf-diff id="patch"><pre>{escape(patch)}</pre></lf-diff>',
        )
    )
    # A5's printable width under the print dialog's default margins.
    context = browser.new_context(viewport={"width": 483, "height": 800})
    page = open_page(browser, url, context=context)
    page.evaluate("document.fonts.ready")
    heads = page.locator("#patch .lf-diff-head")
    expect(heads).to_have_count(len(paths))
    screen = [head.evaluate(PATH_PARTS) for head in heads.all()]
    assert all(
        not all(part["shown"] and part["whole"] for part in parts) for parts in screen
    ), f"each path must be cut on screen, or print proves nothing: {screen}"
    page.emulate_media(media="print")
    one_frame(page)
    for head, path in zip(heads.all(), paths, strict=True):
        parts = head.evaluate(PATH_PARTS)
        assert "".join(part["text"] for part in parts) == path
        assert all(part["shown"] and part["whole"] for part in parts), (path, parts)


def test_closed_manifest_rows_judge_their_evidence_before_showing_metadata(
    browser, serve
):
    """Closed rows derive copy, mode and counts from checked Git evidence."""
    patch = """diff --git a/original.py b/copied.py
similarity index 75%
copy from original.py
copy to copied.py
old mode 100644
new mode 100755
--- a/original.py
+++ b/copied.py
@@ -1 +1 @@
-old = True
+new = True
"""
    corruptions = {
        "copy": patch.replace("copy from original.py", "copy from wrong.py"),
        "move": patch.replace("copy from original.py\n", ""),
        "mode": patch.replace("old mode 100644\n", ""),
        "hunk": patch.replace("@@ -1 +1 @@", "@@ -2 +2 @@").replace(
            "+new = True", "+new = True\n+lost"
        ),
    }
    ids = ["valid", *corruptions]
    url = serve(
        leaf_page(
            "Closed evidence",
            "<h1>Closed evidence</h1>"
            + "".join(
                f'<lf-diff id="{name.lower()}" source="source-{name.lower()}" collapsed></lf-diff>'
                for name in ids
            ),
        )
    )
    for name in ids:
        manifest = patch_manifest(patch)
        if name != "valid":
            manifest["files"][0]["patch"] = corruptions[name]
        page_data_model.cmd_data_set(serve.page_dir, f"source-{name.lower()}", manifest)
    page = open_page(browser, url)
    rendered(page)
    for name in corruptions:
        host = page.locator(f"#{name.lower()}")
        expect(host.locator(".lf-error")).to_contain_text("cannot be shown")
        expect(host.locator(".lf-diff-stat")).to_have_count(0)
        expect(host.locator(".lf-diff-evidence")).to_have_count(0)
        expect(host.locator(".lf-diff-source-path")).to_have_count(0)
    consume_browser_errors(
        page, *(f'<lf-diff id="{name.lower()}"> failed: ' for name in corruptions)
    )
    good = page.locator("#valid")
    expect(good.locator("summary")).to_contain_text("copied")
    expect(good.locator("summary")).to_contain_text("+1")
    expect(good.locator("details")).not_to_have_attribute("open", "")
    expect(good.locator("[data-line]")).to_have_count(0)
    assert not any(
        "pierre-diffs.esm.js" in resource["name"]
        for resource in page.evaluate(
            "performance.getEntriesByType('resource').map(({name}) => ({name}))"
        )
    ), "checking closed evidence must not load the textual renderer"
    good.locator("summary").click()
    expect(good.locator("[data-line]").last).to_contain_text("new = True")


def test_resolved_file_threads_share_the_file_disclosure_edge(browser, serve):
    """A resolved file conversation keeps its disclosure on the file's edge.

    The two disclosures use the same marker and inline inset at any width;
    expanded history puts Reopen beside the first message, like Resolve.
    """
    patch = "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-old\n+new\n"
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Resolved file conversations",
                f'<h1>Review app.py</h1><lf-diff id="patch" collapsed><pre>{escape(patch)}</pre></lf-diff>',
            )
        ),
    )
    diff = page.locator("#patch")
    diff.locator(".lf-diff-file-comment").click()
    field = diff.locator("leaf-text")
    field.press("A")
    with sending(page, "the file comment"):
        field.press("ControlOrMeta+Enter")
    thread = diff.locator(".lf-page-thread")
    thread.get_by_role("button", name="Resolve thread", exact=True).focus()
    with sending(page, "the resolution"):
        page.keyboard.press("Enter")
    summary = diff.locator(".lf-resolved-summary")
    expect(summary).to_have_text("Resolved · A")
    for width in (1440, 390):
        resized(page, width, 900)
        rendered(page)
        geometry = summary.evaluate("""summary => {
          const file = summary.closest('.lf-diff-file').querySelector(':scope > details > summary');
          const marker = node => {
            const box = node.getBoundingClientRect(), style = getComputedStyle(node);
            const arrow = getComputedStyle(node, '::before');
            return {left: box.left + parseFloat(style.paddingLeft),
              size: arrow.fontSize, content: arrow.content};
          };
          return {file: marker(file), resolved: marker(summary)};
        }""")
        assert geometry["file"]["left"] == pytest.approx(
            geometry["resolved"]["left"], abs=0.5
        ), geometry
        assert geometry["file"]["size"] == geometry["resolved"]["size"], geometry
        assert geometry["file"]["content"] == geometry["resolved"]["content"], geometry
    # Paper has nothing to turn, so neither row draws its marker there.
    page.emulate_media(media="print")
    printed = summary.evaluate("""summary => [
      summary.closest('.lf-diff-file').querySelector(':scope > details > summary'),
      summary,
    ].map(node => {
      const arrow = getComputedStyle(node, '::before');
      return arrow.display === 'none' || arrow.visibility === 'hidden';
    })""")
    assert printed == [True, True], printed
    page.emulate_media(media="screen")
    summary.click()
    expect(thread).to_be_visible()
    reopen = thread.get_by_role("button", name="Reopen", exact=True)
    expect(reopen).to_be_visible()
    centers = reopen.evaluate("""button => {
      const head = button.closest('.lf-page-thread').querySelector('.lf-msg-head').getBoundingClientRect();
      const action = button.getBoundingClientRect();
      return [head.top + head.height / 2, action.top + action.height / 2];
    }""")
    assert centers[0] == pytest.approx(centers[1], abs=0.5), centers
    with sending(page, "the reopening"):
        reopen.click()
    expect(summary).to_have_count(0)
    expect(
        thread.get_by_role("button", name="Resolve thread", exact=True)
    ).to_be_visible()


def test_a_file_conversation_ends_the_list_past_files_the_filter_hides(browser, serve):
    """The shown files are one bordered list, which a file's conversation box breaks.

    The next file the filter shows starts a new run 8px below that box, with its own
    corners, even when the files between are hidden; without a filter the hidden file
    starts it and the one after joins on.
    """
    patch = "".join(
        f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n@@ -1 +1 @@\n-old\n+new\n"
        for path in ("app/models.py", "app/views.py", "docs/guide.md")
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "File conversations in a filtered list",
                f'<h1>Review the change</h1><lf-diff id="patch" collapsed><pre>{escape(patch)}</pre></lf-diff>',
            )
        ),
    )
    diff = page.locator("#patch")
    diff.locator(".lf-diff-file-comment").first.click()
    field = diff.locator("leaf-text")
    field.press("A")
    with sending(page, "the file comment"):
        field.press("ControlOrMeta+Enter")
    expect(diff.locator(".lf-page-thread")).to_be_visible()
    read = """diff => {
      const box = node => node.getBoundingClientRect();
      const files = [...diff.querySelectorAll('.lf-diff-file')];
      const head = file => file.querySelector(':scope > details');
      const outlet = box(files[0].querySelector('.lf-diff-file-thread-outlet'));
      return files.map(file => ({
        shown: !file.hidden,
        top: box(head(file)).top, bottom: box(head(file)).bottom, outlet: outlet.bottom,
        corner: getComputedStyle(head(file)).borderTopLeftRadius,
      }));
    }"""
    corner = diff.evaluate("d => getComputedStyle(d).getPropertyValue('--lf-r').trim()")
    models, views, guide = diff.evaluate(read)
    assert views["top"] - views["outlet"] == pytest.approx(8, abs=0.5), views
    assert views["corner"] == corner, views
    assert guide["top"] == pytest.approx(views["bottom"] - 1, abs=0.5), guide
    assert guide["corner"] == "0px", guide

    diff.get_by_label("Filter diff files").fill("d")
    rendered(page)
    models, views, guide = diff.evaluate(read)
    assert (models["shown"], views["shown"], guide["shown"]) == (True, False, True)
    assert guide["top"] - guide["outlet"] == pytest.approx(8, abs=0.5), guide
    assert guide["corner"] == corner, guide


def test_a_line_reply_wraps_without_resize_observer_feedback(browser, serve):
    """An answer can wrap when Pierre sizes its sticky line conversation.

    The width write changes the observed code's height. It belongs in a frame,
    outside ResizeObserver delivery, and must leave the answer readable while the
    code scrolls. The browser fixture also refuses ResizeObserver window errors.
    """
    from interact_support import append_command

    from browser.threads import append_agent_reply

    patch = """diff --git a/uploader.py b/uploader.py
--- a/uploader.py
+++ b/uploader.py
@@ -1,4 +1,16 @@
-def upload(client, job, payload):
-    response = client.post("/objects", json=payload, timeout=10)
-    response.raise_for_status()
-    return response.json()["object_id"]
+import time
+
+def upload(client, job, payload, max_attempts=3):
+    key = f"upload:{job.tenant_id}:{job.id}"
+    for attempt in range(max_attempts):
+        try:
+            response = client.post(
+                "/objects", json=payload,
+                headers={"Idempotency-Key": key}, timeout=10,
+            )
+            response.raise_for_status()
+            return response.json()["object_id"]
+        except TimeoutError:
+            if attempt + 1 == max_attempts:
+                raise
+            time.sleep(0.5 * 2**attempt)
"""
    url = serve(
        leaf_page(
            "Live patch review",
            f'<h1>Review</h1><details id="review" open><summary>Patch review</summary>'
            f'<lf-diff id="patch"><pre>{escape(patch)}</pre></lf-diff></details>',
            head="<style>main { width: 492px; max-width: calc(100% - 48px); padding: 0; }</style>",
        )
    )
    comment = append_command(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Tenant-scoped key computed once before the loop looks right.",
            "anchor": {"element": "patch", "datum": '["uploader.py","new",4]'},
        },
    )
    reply = (
        "I’m recording the tenant-scoped key and two-attempt default as your final "
        "review decision. The selected code will lead the page, with the unrun "
        "tests and Thursday rollout conditions still clear."
    )
    append_agent_reply(serve.page_dir, comment["id"], reply)
    context = browser.new_context(viewport={"width": 540, "height": 720})
    page = open_page(browser, url, context=context)
    diff = page.locator("#patch")
    outlet = diff.locator(".lf-diff-thread-outlet")
    expect(outlet).to_contain_text(reply)
    code = diff.get_by_role("region", name="uploader.py", exact=True)
    before = outlet.bounding_box()
    # Scrolled by a wheel rather than a key: Chromium drops a key's smooth scroll when
    # the frame that starts it runs longer than the scroll's animation, as a loaded
    # machine's can, and the compositor times a wheel's scroll itself.
    box = code.bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + 12)
    page.mouse.wheel(40, 0)
    page.wait_for_function("""() => document.getElementById('patch')
      .querySelector('code[data-code]').scrollLeft > 0""")
    rendered(page)
    after = outlet.bounding_box()
    assert abs(after["width"] - before["width"]) <= 1
    assert after["x"] >= code.bounding_box()["x"] - 1
    code_box = code.bounding_box()
    assert after["x"] + after["width"] <= code_box["x"] + code_box["width"] + 1
    # Retire a file with active geometry observations, then reopen its same source.
    summary = diff.locator("summary").first
    summary.focus()
    page.keyboard.press("Enter")
    expect(code).not_to_be_visible()
    page.keyboard.press("Enter")
    expect(outlet).to_contain_text(reply)
    resized(page, 390, 844)
    expect(outlet).to_be_visible()
    resized(page, 900, 600)
    expect(outlet).to_be_visible()
    rendered(page)

    # A retained diff can receive a reply while its native disclosure is closed.
    page.locator("#review > summary").click()
    expect(code).not_to_be_visible()
    hidden_reply = "The review is ready."
    append_agent_reply(serve.page_dir, comment["id"], hidden_reply)
    expect(outlet).to_contain_text(hidden_reply)
    rendered(page)
    page.locator("#review > summary").click()
    expect(outlet).to_be_visible()
    rendered(page)
    assert outlet.bounding_box()["width"] <= code.bounding_box()["width"]


# A tree too short for its files, which is where it offers its search.
SCROLLING_TREE = "<style>#files { --lf-file-tree-height: 120px; }</style>"


def test_file_tree_reads_standalone_data_without_a_diff_package(browser, serve):
    """The optional tree consumes a path list on its own and retains its mounted
    navigation when an unrelated data value changes."""
    others = [{"path": f"vendor_{n:02}.py"} for n in range(20)]
    url = serve(
        leaf_page(
            "Explore project files",
            "<h1>Project files</h1>"
            '<a href="#project-files">Back to files</a>'
            '<lf-file-tree id="project-files" source="project"></lf-file-tree>',
            head="<style>#project-files { --lf-file-tree-height:240px; }</style>",
        ),
        packages=("file-tree",),
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "project",
        {
            "files": [
                {"path": "README.md"},
                {"path": "src/main.py", "status": "added", "additions": 2},
                *others,
            ],
        },
    )
    page = open_page(browser, url)
    tree = page.locator("#project-files")
    added = tree.get_by_role("treeitem", name=re.compile(r"main\.py"))
    expect(added).to_have_accessible_name("main.py, new +2")
    # Firefox reads a box through float32, a hundred-thousandth of a pixel off.
    assert tree.bounding_box()["height"] == pytest.approx(240, abs=0.01), (
        "flow keeps the authored height"
    )
    row = tree.get_by_role("treeitem", name=re.compile(r"README\.md"))
    expect(row).to_be_visible()
    row.click()
    expect(row).to_have_attribute("aria-selected", "true")
    page_data_model.cmd_data_set(
        serve.page_dir,
        "project",
        {
            "files": [
                {"path": "README.md", "status": "modified"},
                {"path": "src/main.py", "status": "added", "additions": 5},
                *others,
            ],
        },
    )
    expect(added).to_have_accessible_name("main.py, new +5")
    expect(row).to_have_attribute("aria-selected", "true")
    search = tree.get_by_role("textbox")
    page.get_by_role("link", name="Back to files").click()
    expect(search).to_be_focused()
    search.fill("main")
    expect(tree.get_by_role("treeitem", name=re.compile(r"README\.md"))).to_have_count(
        0
    )
    search.fill("no-such-file")
    expect(tree.get_by_role("treeitem")).to_have_count(0)
    expect(tree).to_contain_text("No matching files.")
    search.fill("")
    expect(row).to_be_visible()
    search.fill("main")
    search.press("Escape")
    expect(search).to_have_value("")


def test_file_tree_search_enter_opens_matched_file(browser, serve):
    """Enter in an open file-tree search opens the focused file match while keeping
    the query and focus; ArrowDown + Enter steps to the next match; zero-match and
    directory Enter leave the current file alone; and Escape closes search without
    leaving the opened file."""
    patch = "".join(
        f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n"
        f"@@ -1 +1 @@\n-old\n+{path} new\n"
        for path in ("docs/beta.py", "src/alpha.py", "tests/alpha.py")
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Search files",
                "<h1>Search files</h1>"
                '<lf-file-tree id="files" for="patch"></lf-file-tree>'
                f'<lf-diff id="patch" view="file"><pre>{escape(patch)}</pre></lf-diff>',
                head=SCROLLING_TREE,
            )
        ),
    )
    lines = page.locator("#patch [data-line]")
    src_alpha = lines.filter(has_text="src/alpha.py new")
    tests_alpha = lines.filter(has_text="tests/alpha.py new")
    expect(lines.filter(has_text="docs/beta.py new")).to_be_visible()

    tree = page.locator("#files")
    search = tree.get_by_role("textbox")

    # Typing a filter and pressing Enter opens the first match, keeping query and focus.
    search.fill("alpha")
    search.press("Enter")
    expect(src_alpha).to_be_visible()
    expect(search).to_have_value("alpha")
    expect(search).to_be_focused()

    # ArrowDown + Enter opens the next match (page.keyboard does not re-focus search).
    page.keyboard.press("ArrowDown")
    page.keyboard.press("Enter")
    expect(tests_alpha).to_be_visible()

    # Zero-match Enter after focusing a different file leaves the opened file shown,
    # and Enter on a matched directory selects it without switching the diff.
    search.fill("src")
    expect(search).to_have_attribute(
        "aria-activedescendant", re.compile(r"src%2Falpha\.py$")
    )
    search.fill("no-such-file")
    expect(tree.get_by_role("treeitem")).to_have_count(0)
    page.keyboard.press("Enter")
    search.fill("src")
    page.keyboard.press("ArrowDown")
    expect(search).to_have_attribute("aria-activedescendant", re.compile(r"src%2F$"))
    page.keyboard.press("Enter")
    expect(tree.locator('[data-item-path="src/"]')).to_have_attribute(
        "aria-selected", "true"
    )

    # Escape closes search while keeping the opened file shown.
    page.keyboard.press("Escape")
    expect(search).to_have_value("")
    rendered(page)
    expect(tests_alpha).to_be_visible()


def test_tab_from_a_file_trees_search_goes_to_the_file_it_found(browser, serve):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Find a file",
                '<h1>Find a file</h1><lf-file-tree id="files" source="project">'
                "</lf-file-tree>",
                head=SCROLLING_TREE,
            ),
            packages=("file-tree",),
        ),
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "project",
        {"files": [{"path": f"src/{name}.py"} for name in ("alpha", "beta", "gamma")]},
    )
    rows = page.locator("#files").get_by_role("treeitem")
    expect(rows).to_have_count(4)
    page.locator("#files").get_by_role("textbox").fill("gamma")
    expect(rows).to_have_count(2)
    page.keyboard.press("Tab")
    expect(rows).to_have_count(4)
    expect(rows.filter(has_text="gamma.py")).to_be_focused()
    consume_browser_errors(page, {"code": "words-left-screen", "words": "gamma"})


def test_a_tap_after_opening_a_found_file_lands_where_the_finger_aimed(
    webkit_browser, serve
):
    """Leaving the file tree's search by a tap elsewhere acts on what was tapped, with
    the page still."""
    files = [f"src/{name}.py" for name in ("alpha", "beta", "gamma")]
    patch = "".join(
        f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n"
        "@@ -1,30 +1,30 @@\n"
        + "".join(f" kept {line}\n" for line in range(1, 30))
        + f"-old\n+{path} new\n"
        for path in files
    )
    context = webkit_browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(
        webkit_browser,
        serve(
            leaf_page(
                "Find a file",
                "<h1>Find a file</h1>"
                '<lf-file-tree id="files" for="patch"></lf-file-tree>'
                f'<lf-diff id="patch"><pre>{escape(patch)}</pre></lf-diff>',
                head="<style>#files { --lf-file-tree-height: 150px; }</style>",
            )
        ),
        context=context,
    )
    search = page.locator("#files").get_by_role("textbox")
    rows = page.locator("#files").get_by_role("treeitem")
    expect(rows).to_have_count(4)
    search.tap()
    page.keyboard.type("gamma")
    expect(rows).to_have_count(2)
    rows.filter(has_text="gamma.py").tap()
    line = page.get_by_role(
        "button", name="Comment on src/gamma.py · old and new line 2 2"
    )
    expect(line).to_be_in_viewport()
    scroll_settled(page)
    stood = page.evaluate("scrollY")
    press_visible(page, line, touch=True)
    expect(page.locator(".lf-response-control")).to_be_focused()
    assert page.evaluate("scrollY") == stood


def test_a_file_tree_names_its_row_keys_only_on_its_own_rows(browser, serve):
    """A tree names Enter, Space and the arrows, on its tree element and in the key
    reference, only while focus stands on one of its own rows: not after focus moves
    to another tree's row, nor on a tree the page draws itself."""
    url = serve(
        leaf_page(
            "Two file lists",
            "<h1>Two file lists</h1>"
            '<lf-file-tree id="first" source="project" label="First"></lf-file-tree>'
            '<lf-file-tree id="second" source="project" label="Second">'
            "</lf-file-tree>"
            '<div role="tree" aria-label="Outline">'
            '<div role="treeitem" tabindex="0">Overview</div></div>',
        ),
        packages=("file-tree",),
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "project",
        {"files": [{"path": "README.md"}, {"path": "src/main.py"}]},
    )
    page = open_page(browser, url)
    first, second = page.locator("#first"), page.locator("#second")
    first.get_by_role("treeitem", name=re.compile(r"README\.md")).click()
    expect(first.get_by_role("tree")).to_have_attribute(
        "aria-keyshortcuts", re.compile("Enter")
    )
    second.get_by_role("treeitem", name=re.compile(r"README\.md")).click()
    expect(second.get_by_role("tree")).to_have_attribute(
        "aria-keyshortcuts", re.compile("Enter")
    )
    expect(first.get_by_role("tree")).not_to_have_attribute(
        "aria-keyshortcuts", re.compile("Enter")
    )
    page.get_by_role("treeitem", name="Overview").focus()
    page.keyboard.press("?")
    expect(page.get_by_role("option").first).to_be_visible()
    expect(page.get_by_role("option", name="Open file or toggle folder")).to_have_count(
        0
    )


def test_a_file_tree_reads_whole_beside_a_small_patch(browser, serve):
    """In a narrow column every changed file's name and the lines it adds and removes
    are in view, a new, deleted or renamed file says so, and the tree ends at its last
    file."""

    def patch(path, head, lines):
        return f"diff --git a/{path} b/{path}\n{head}{lines}"

    def edit(path):
        return f"--- a/{path}\n+++ b/{path}\n"

    long = "docs/releases/artifact-uploader.md"
    kept = "src/artifacts/uploader.py"
    gone = "src/artifacts/legacy.py"
    text = (
        patch(
            long,
            f"new file mode 100644\n--- /dev/null\n+++ b/{long}\n",
            "@@ -0,0 +1,2 @@\n+one\n+two\n",
        )
        + patch(
            gone,
            f"deleted file mode 100644\n--- a/{gone}\n+++ /dev/null\n",
            "@@ -1 +0,0 @@\n-old\n",
        )
        + patch(kept, edit(kept), "@@ -1 +1,2 @@\n-old\n+new\n+newer\n")
        + "diff --git a/tests/old.py b/tests/new.py\nsimilarity index 100%\n"
        "rename from tests/old.py\nrename to tests/new.py\n"
        "diff --git a/tests/run.sh b/tests/run.sh\nold mode 100644\nnew mode 100755\n"
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Narrow tree",
                '<div style="width:188px"><lf-file-tree id="files" for="patch">'
                f'</lf-file-tree></div><lf-diff id="patch"><pre>{text}</pre></lf-diff>',
            ),
            packages=("diff", "file-tree"),
        ),
    )
    tree = page.locator("#files")
    row = tree.locator('[role="treeitem"][data-item-type="file"]')
    expect(row.locator('[data-item-section="content"] > :first-child')).to_have_text(
        ["artifact-uploader.md", "legacy.py", "uploader.py", "new.py", "run.sh"]
    )
    shown = row.evaluate_all(
        """rows => rows.map(row => {
          const said = [...row.querySelectorAll(
            '[data-item-section="decoration"] > span > span')].map(el => el.innerText);
          const box = row.getBoundingClientRect();
          const words = new Range();
          words.selectNodeContents(row.querySelector('[data-item-section="content"]'));
          return [said.join(' '), [...words.getClientRects()].every(ink =>
            ink.top >= box.top - 1 && ink.bottom <= box.bottom + 1
            && ink.right <= box.right + 1)];
        })"""
    )
    assert shown == [
        ["new +2", True],
        ["deleted −1", True],
        ["+2 −1", True],
        ["renamed", True],
        ["changed", True],
    ]
    last = row.last.bounding_box()
    box = tree.bounding_box()
    assert box["y"] + box["height"] == pytest.approx(last["y"] + last["height"], abs=1)


def test_a_file_tree_offers_search_only_where_its_list_scrolls(browser, serve):
    """A list that fits its room, or nearly does, shows whole with no search field, and a
    route to the tree lands on its first row. A longer list shows the field, which stays as a search narrows it. News
    that makes a list long moves none of its rows. A tree with no files is one line."""

    def listing(count):
        return {"files": [{"path": f"src/file_{n:02}.py"} for n in range(count)]}

    url = serve(
        leaf_page(
            "Search in a tree",
            '<p><a id="go" href="#short">Files</a></p>'
            '<lf-file-tree id="long" source="long" label="Long"></lf-file-tree>'
            '<lf-file-tree id="empty" source="empty"></lf-file-tree>'
            '<lf-file-tree id="near" source="near" label="Near"></lf-file-tree>'
            '<lf-file-tree id="short" source="short" label="Short"></lf-file-tree>',
            head="<style>#near { --lf-file-tree-height: 110px; }</style>",
        ),
        packages=("file-tree",),
    )
    page_data_model.cmd_data_set(serve.page_dir, "empty", listing(0))
    page_data_model.cmd_data_set(serve.page_dir, "near", listing(3))
    page_data_model.cmd_data_set(serve.page_dir, "short", listing(3))
    page_data_model.cmd_data_set(serve.page_dir, "long", listing(40))
    page = open_page(browser, live_url(url))
    short, long = page.locator("#short"), page.locator("#long")
    expect(short.get_by_role("treeitem", name="file_02.py")).to_be_visible()
    expect(short.get_by_role("textbox", name="Search Short")).to_be_hidden()
    near = page.locator("#near")
    expect(near.get_by_role("textbox", name="Search Near")).to_be_hidden()
    assert near.bounding_box()["height"] == short.bounding_box()["height"]
    empty = page.locator("#empty")
    said = empty.get_by_text("No files.").bounding_box()
    assert empty.bounding_box()["height"] == pytest.approx(said["height"], abs=1)
    page.locator("#go").click()
    expect(short.get_by_role("treeitem").first).to_be_focused()
    # A letter typed on a row opens the search, and Escape puts it away.
    page.keyboard.press("2")
    field = short.get_by_role("textbox", name="Search Short")
    expect(field).to_be_focused()
    expect(short.get_by_role("treeitem", name="file_01.py")).to_have_count(0)
    page.keyboard.press("Escape")
    expect(field).to_be_hidden()

    search = long.get_by_role("textbox", name="Search Long")
    expect(search).to_be_visible()
    search.fill("file_07")
    expect(long.get_by_role("treeitem", name="file_07.py")).to_be_visible()
    expect(long.get_by_role("treeitem", name="file_08.py")).to_have_count(0)
    expect(search).to_be_visible()

    row = short.get_by_role("treeitem", name="file_02.py")
    before = row.bounding_box()
    page_data_model.cmd_data_set(serve.page_dir, "short", listing(40))
    told(page)
    expect(short.get_by_role("treeitem", name="file_09.py")).to_be_visible()
    after = row.bounding_box()
    assert (after["x"], after["y"]) == (before["x"], before["y"])


def test_file_tree_keeps_the_folders_the_reader_closed_when_its_paths_change(
    browser, serve
):
    """A folder the reader closed stays closed when the file list gains a path, and
    a folder the update adds opens as every folder does at first."""
    url = serve(
        leaf_page(
            "Explore project files",
            '<lf-file-tree id="project-files" source="project"></lf-file-tree>',
        ),
        packages=("file-tree",),
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "project",
        {"files": [{"path": "src/main.py"}, {"path": "tests/test_main.py"}]},
    )
    page = open_page(browser, url)
    tree = page.locator("#project-files")
    src = tree.get_by_role("treeitem", name="src", exact=True)
    expect(src).to_have_attribute("aria-expanded", "true")
    src.click()
    expect(src).to_have_attribute("aria-expanded", "false")
    page_data_model.cmd_data_set(
        serve.page_dir,
        "project",
        {
            "files": [
                {"path": "docs/guide.md"},
                {"path": "src/main.py"},
                {"path": "src/util.py"},
                {"path": "tests/test_main.py"},
            ]
        },
    )
    docs = tree.get_by_role("treeitem", name="docs", exact=True)
    expect(docs).to_have_attribute("aria-expanded", "true")
    expect(src).to_have_attribute("aria-expanded", "false")
    expect(tree.get_by_role("treeitem", name="tests", exact=True)).to_have_attribute(
        "aria-expanded", "true"
    )


def test_file_tree_keeps_the_folders_the_reader_closed_across_a_return_and_a_reload(
    browser, serve
):
    """The tab keeps the folders the reader closed, so a tree that leaves the page and
    comes back in a later task, as a reply's does when its thread view closes and opens
    again, and the tree a reload draws, close them again."""
    url = serve(
        leaf_page(
            "Explore project files",
            '<lf-file-tree id="project-files" source="project"></lf-file-tree>',
        ),
        packages=("file-tree",),
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "project",
        {"files": [{"path": "src/main.py"}, {"path": "tests/test_main.py"}]},
    )
    page = open_page(browser, url)
    tree = page.locator("#project-files")
    src = tree.get_by_role("treeitem", name="src", exact=True)
    tests = tree.get_by_role("treeitem", name="tests", exact=True)
    expect(src).to_have_attribute("aria-expanded", "true")
    src.click()
    expect(src).to_have_attribute("aria-expanded", "false")
    page.evaluate("""async () => {
        const tree = document.getElementById('project-files');
        const parent = tree.parentNode;
        const next = tree.nextSibling;
        tree.remove();
        // A separate task makes this a departure and return, not an in-page move.
        await new Promise((resolve) => setTimeout(resolve));
        parent.insertBefore(tree, next);
    }""")
    expect(src).to_have_attribute("aria-expanded", "false")
    expect(tests).to_have_attribute("aria-expanded", "true")
    page.reload()
    wait_until_ready(page)
    expect(src).to_have_attribute("aria-expanded", "false")
    expect(tests).to_have_attribute("aria-expanded", "true")


@pytest.mark.shifts_unsurveyed  # The test explicitly scrubs native CSS transitions.
@pytest.mark.parametrize("kind", ["call", "file"])
@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_evidence_close_folds_room_but_retires_controls_immediately(
    request, serve, kind, engine
):
    """Closed evidence retires controls at once; every reopening reaches full size."""
    from render_cases_navigation import call_diff, call_node

    tag = "lf-call-diff" if kind == "call" else "lf-diff"
    attributes = 'for="patch"' if kind == "call" else ""
    extra = (
        '<lf-diff id="patch" source="patch-data" collapsed></lf-diff>'
        if kind == "call"
        else ""
    )
    url = serve(
        leaf_page(
            "Fold evidence",
            f'<h1>Review</h1><div style="height:1100px"></div><{tag} id="evidence" source="change" {attributes}></{tag}>'
            '<button id="after">Continue review</button>' + extra,
        ),
        packages=("diff",),
    )
    content = (
        call_diff(
            call_node("root", children=[call_node(f"step {i}") for i in range(12)])
        )
        if kind == "call"
        else patch_manifest(
            "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1,12 +1,12 @@\n"
            + "".join(f"-old{i}\n+new{i}\n" for i in range(12))
        )
    )
    page_data_model.cmd_data_set(serve.page_dir, "change", content)
    if kind == "call":
        page_data_model.cmd_data_set(
            serve.page_dir,
            "patch-data",
            patch_manifest(
                "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-old\n+new\n"
            ),
        )
    page = open_page(request.getfixturevalue(engine), url)
    page.emulate_media(reduced_motion="no-preference")
    details = page.locator("#evidence details").first
    summary = details.locator("summary")
    expect(summary).to_be_visible()
    # Interactive evidence can be supplied by another package. Keep a positive
    # focus control before proving that the closing boundary retires it.
    details.evaluate("""d => {
      const b = document.createElement('button');
      b.textContent = 'Inspect evidence';
      d.append(b);
      d.style.setProperty('--lf-motion-fold', '1000000s');
      d.classList.add('held-evidence');
      const style = document.createElement('style');
      style.textContent = '.held-evidence:not([open])::details-content {transition-delay:-500000s}';
      const root = d.getRootNode();
      (root.head || root).append(style);
    }""")
    inside = details.locator("button", has_text="Inspect evidence")
    inside.focus()
    expect(inside).to_be_focused()

    def height():
        return details.evaluate("d=>d.getBoundingClientRect().height")

    # The evidence stands at the foot of the window.
    page.locator("#after").evaluate("b => b.scrollIntoView({block: 'end'})")
    scroll_settled(page)
    full = height()
    animated = page.evaluate("""() =>
      CSS.supports('block-size', 'calc-size(auto, size)') &&
      CSS.supports('interactivity', 'inert')""")
    summary.click()
    expect(details).not_to_have_attribute("open")
    # Native details transitions live in the UA shadow tree, outside getAnimations.
    # Stretch their real CSS timeline around its halfway point to inspect a stable
    # intermediate frame without intercepting or rebuilding the animation.
    page.evaluate("() => new Promise(requestAnimationFrame)")
    middle = height()
    assert middle < full
    # A painted closing body is already outside focus and Tab access.
    inside.evaluate("b => b.focus()")
    expect(inside).not_to_be_focused()
    page.keyboard.press("Tab")
    expect(page.locator("#after")).to_be_focused()
    # Reopening a partially folded body snaps to its ordinary complete geometry.
    summary.click()
    assert details.evaluate("d=>d.open")
    assert height() == pytest.approx(full, abs=1)
    summary.press("Enter")
    assert not details.evaluate("d=>d.open")
    closed = height()
    assert closed < full
    if animated:
        assert middle > closed + 1
    assert (
        details.evaluate(
            "d => getComputedStyle(d, '::details-content').contentVisibility"
        )
        == "hidden"
    )
    summary.press("Enter")
    assert height() == pytest.approx(full, abs=1)
    page.emulate_media(reduced_motion="reduce")
    assert (
        details.evaluate(
            "d => getComputedStyle(d, '::details-content').transitionProperty"
        )
        == "none"
    )
    summary.click()
    assert not details.evaluate("d=>d.open")
    assert height() < full
    assert (
        details.evaluate(
            "d => getComputedStyle(d, '::details-content').contentVisibility"
        )
        == "hidden"
    )
    details.evaluate("d => d.open = true")
    assert height() == pytest.approx(full, abs=1)

    # Pre-presentation suppression (base.css) reaches `::details-content`, so closing
    # a fold before `data-lf-presented` settles without transitioning.
    page.emulate_media(reduced_motion="no-preference")
    pre = details.evaluate("""d => lfUnwatched(() => {
      document.body.removeAttribute('data-lf-presented');
      const transition = getComputedStyle(d, '::details-content').transitionProperty;
      d.open = false;
      const closed = d.getBoundingClientRect().height;
      const cv = getComputedStyle(d, '::details-content').contentVisibility;
      d.open = true;
      document.body.setAttribute('data-lf-presented', '');
      return {
        transition,
        closed,
        cv,
      };
    })""")
    assert pre["transition"] == "none", pre
    assert pre["closed"] < full and pre["cv"] == "hidden", pre


def test_a_second_toggle_before_the_next_frame_holds(browser, serve):
    """A fold pressed again before the frame after its first press's `toggle` ends
    where the second press left it; no draw or restore writes `open` over it."""
    from render_cases_navigation import call_diff, call_node

    url = serve(
        leaf_page(
            "Fold twice",
            '<lf-call-diff id="evidence" source="change" for="patch"></lf-call-diff>'
            '<lf-diff id="patch" source="patch-data" collapsed></lf-diff>',
        ),
        packages=("diff",),
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "change",
        call_diff(call_node("root", children=[call_node("step")])),
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "patch-data",
        patch_manifest(
            "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-old\n+new\n"
        ),
    )
    page = open_page(browser, url)
    details = page.locator("#evidence details").first
    expect(details.locator("summary")).to_be_visible()
    first = details.evaluate("d => d.open")
    # The second press runs in a frame callback queued before the first `toggle`
    # reaches the widget. That is the frame in which Effect UI would restore a
    # controlled `open` after the first `toggle`, and the press runs just before that
    # restore, which would undo it. The frame this listener queues on the second
    # `toggle` runs after any such restore.
    details.evaluate("""d => {
      const summary = d.querySelector(':scope > summary');
      let heard = false;
      d.addEventListener('toggle', () => { heard = true }, {once: true});
      const again = () => {
        if (!heard) return requestAnimationFrame(again);
        d.addEventListener('toggle', event => requestAnimationFrame(() => {
          window.secondToggle = event.newState;
        }), {once: true});
        summary.click();
      };
      summary.addEventListener('click', () => requestAnimationFrame(again), {once: true});
    }""")
    details.locator("summary").click()
    page.wait_for_function("() => window.secondToggle !== undefined")
    # The second `toggle` reports the press's own change rather than one a write of
    # `open` merged away.
    assert page.evaluate("window.secondToggle") == ("open" if first else "closed")
    # The widget's draws since have run too, and `open` stays.
    rendered(page)
    assert details.evaluate("d => d.open") == first


def test_a_fold_redrawn_before_its_toggle_holds(browser, serve):
    """A fold the widget redraws before its press's `toggle` arrives stays where the
    press left it; the redraw doesn't write `open` over it."""
    from render_cases_navigation import call_diff, call_node

    url = serve(
        leaf_page(
            "Fold then follow",
            '<lf-call-diff id="evidence" source="change" for="patch"></lf-call-diff>'
            '<lf-diff id="patch" source="patch-data"></lf-diff>',
        ),
        packages=("diff",),
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "change",
        call_diff(call_node("root", "app.py", 1, children=[call_node("step")])),
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "patch-data",
        patch_manifest(
            "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-old\n+new\n"
        ),
    )
    page = open_page(browser, url)
    details = page.locator("#evidence details").first
    expect(details).to_have_attribute("open", "")
    location = page.locator("#evidence .lf-call-root-location .lf-call-location")
    expect(location).to_be_visible()
    # The browser queues `toggle` as a task, so a press on the root's location in the
    # same task as the fold sends the widget a message, and the redraw it brings, before
    # the widget hears of the fold. A trusted key stands for the input that made both
    # presses, so the fold closes inside a gesture (shift_watch.js, which hears keys on
    # the document first); the page's own listeners after it never hear the key.
    details.evaluate(
        """(d, location) => {
      d.addEventListener('toggle', event => { window.foldToggle = event.newState },
        {once: true});
      document.addEventListener('keydown', event => {
        event.stopImmediatePropagation();
        event.preventDefault();
        d.querySelector(':scope > summary').click();
        location.click();
      }, {capture: true, once: true});
    }""",
        location.element_handle(),
    )
    page.keyboard.press("F9")
    page.wait_for_function("() => window.foldToggle !== undefined")
    # The `toggle` reports the fold rather than one the redraw merged away.
    assert page.evaluate("window.foldToggle") == "closed"
    rendered(page)
    assert details.evaluate("d => d.open") is False


def test_worktree_derives_omitted_counts_from_child_diff_and_honors_overrides(
    browser, serve
):
    """`<lf-worktree>` derives omitted count attributes from descendant `<lf-diff>`
    summaries, defaults clean omitted counts to 0, ignores counts on unavailable,
    and lets explicit count attributes override."""
    patch = (
        "diff --git a/a.py b/a.py\n"
        "--- a/a.py\n"
        "+++ b/a.py\n"
        "@@ -1,2 +1,3 @@\n"
        " keep\n"
        "-old\n"
        "+new1\n"
        "+new2\n"
        "diff --git a/logo.png b/logo.png\n"
        "new file mode 100644\n"
        "Binary files /dev/null and b/logo.png differ\n"
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Derived worktree counts",
                "<h1>Derived worktree counts</h1>"
                '<lf-worktree-diffs id="trees">'
                '<lf-worktree id="derived" label="Derived" path="/work/derived" status="changed">'
                f'<lf-diff id="derived-diff"><pre>{escape(patch)}</pre></lf-diff>'
                "</lf-worktree>"
                '<lf-worktree id="override" label="Override" path="/work/override" '
                'status="changed" files="9">'
                f'<lf-diff id="override-diff"><pre>{escape(patch)}</pre></lf-diff>'
                "</lf-worktree>"
                '<lf-worktree id="clean" label="Clean" path="/work/clean" status="clean">'
                "<p>Nothing changed.</p></lf-worktree>"
                '<lf-worktree id="missing" label="Missing" path="/work/missing" '
                'status="unavailable" files="5" additions="3">'
                "<p>Unavailable.</p></lf-worktree>"
                "</lf-worktree-diffs>",
            ),
            packages=("diff",),
        ),
    )
    expect(page.locator("#derived .lf-worktree-stats")).to_contain_text("2 files")
    expect(page.locator("#derived .lf-worktree-stats")).to_contain_text("+2")
    expect(page.locator("#derived .lf-worktree-stats")).to_contain_text("\u22121")
    expect(page.locator("#derived .lf-worktree-stats")).to_contain_text("1 binary")

    expect(page.locator("#override .lf-worktree-stats")).to_contain_text("9 files")
    expect(page.locator("#override .lf-worktree-stats")).to_contain_text("+2")
    expect(page.locator("#override .lf-worktree-stats")).to_contain_text("\u22121")

    expect(page.locator("#clean .lf-worktree-stats")).to_contain_text("0 files")
    expect(page.locator("#missing .lf-worktree-stats")).to_have_text("")

    overview = page.locator("#trees .lf-worktree-overview")
    expect(overview).to_contain_text("11 files")
    expect(overview).to_contain_text("+4")
    expect(overview).to_contain_text("\u22122")
    expect(overview).to_contain_text("2 binary")
