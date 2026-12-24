"""Tests scheduled by the measured cost of their boundary."""

from base64 import b64encode

import pytest
from browser.threads import open_panel_thread
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_navigation import source_revision
from render_harness import (
    comment_note,
    expect_comment_notes,
    held_frames,
    leaf_page,
    open_page,
    resized,
    scroll_settled,
    select_words,
    sending,
    told,
    write,
)

from leaf.log import event_log as events_model
from leaf.records import page_data as page_data_model
from leaf.source.render_probes import rendered, wait_until_ready
from leaf_dev.browser import devtools

pytestmark = pytest.mark.shifts_unsurveyed

ROWS = "#log .lf-text-document-run > *"
LONG_RULES = "\n\n".join(f"Paragraph {n} of the quoted rules." for n in range(1, 41))
SHOW_ALL_RULES = f"Show all {len(LONG_RULES.splitlines())} lines"

# Closed tabs' documents draw once the page has presented, one a task after a
# zero-delay timeout (lf-text-document.js, `drawLater`). Stretching those timeouts from
# presentation on holds each document's draw back long enough to act while the queue
# runs.
HOLD_QUEUE = """(() => {
  const timeout = window.setTimeout;
  window.setTimeout = (fn, ms, ...rest) => timeout(fn,
    !ms && window.holdQueue && String(fn).includes('[native code]') ? window.holdQueue : ms,
    ...rest);
  new MutationObserver(() => {
    if (document.body?.hasAttribute('data-lf-presented') && window.holdQueue === undefined)
      window.holdQueue = 2000;
  }).observe(document, {attributes: true, subtree: true,
                        attributeFilter: ['data-lf-presented']});
})()"""

ROW_CHANGES = """() => {
  const code = document.querySelector('#log code');
  if (!window.rowChanges) {
    window.rowRecords = [];
    new MutationObserver((records) => rowRecords.push(...records))
      .observe(code, {childList: true, characterData: true, subtree: true});
    window.rowChanges = () => {
      const changes = {edited: new Set(), added: 0, removed: 0, runs: new Set()};
      for (const record of rowRecords.splice(0)) {
        if (record.target.parentElement === code) {
          changes.added += record.addedNodes.length;
          changes.removed += record.removedNodes.length;
          changes.runs.add(record.target);
        } else if (record.target !== code) {
          const row = record.target.nodeType === Node.ELEMENT_NODE
            ? record.target : record.target.parentElement;
          if (row?.isConnected) changes.edited.add(row.textContent);
        }
      }
      return {...changes, edited: [...changes.edited], runs: changes.runs.size};
    };
  }
  return window.rowChanges();
}"""

ROW_COLOURS = """() => {
  const rows = [...document.querySelectorAll('#log .lf-text-document-run > *')].slice(250, 263);
  const found = rows.map(() => []);
  for (const [name, highlight] of CSS.highlights)
    for (const range of highlight) {
      const at = rows.indexOf(range.startContainer.parentElement);
      if (at >= 0) found[at].push([name, range.startOffset, range.endOffset]);
    }
  return found.map((row) => row.sort((a, b) => a[1] - b[1]));
}"""


def closed_documents(serve, count):
    """A page of `count` tabs, each a document bound to its own source of distinct
    lines; Doc 0's tab is open."""
    tabs = "".join(
        f'<lf-tab id="tab-{at}" label="Doc {at}"><lf-text-document id="doc-{at}" '
        f'source="text-{at}"></lf-text-document></lf-tab>'
        for at in range(count)
    )
    url = serve(
        leaf_page("Documents", f'<lf-tabs id="docs" list="side">{tabs}</lf-tabs>')
    )
    for at in range(count):
        lines = "".join(f"line {line} of document {at}\n" for line in range(40))
        page_data_model.cmd_data_set(serve.page_dir, f"text-{at}", lines)
    return url


def drawn_numbers(page, document):
    """The number each drawn row of the text document `document` shows, as
    [(line, text)], read off Chromium's layout tree, since script can't read the text a
    counter draws. A row the browser skips draws no number and is left out."""
    snapshot = devtools(page).send(
        "DOMSnapshot.captureSnapshot", {"computedStyles": []}
    )
    strings = snapshot["strings"]
    nodes = snapshot["documents"][0]["nodes"]
    layout = snapshot["documents"][0]["layout"]
    parents = nodes["parentIndex"]
    names = [strings[name] for name in nodes["nodeName"]]
    attributes = [
        {
            strings[key]: strings[value]
            for key, value in zip(pairs[::2], pairs[1::2], strict=True)
        }
        for pairs in nodes["attributes"]
    ]

    def within(node):
        while node >= 0:
            if attributes[node].get("id") == document:
                return True
            node = parents[node]
        return False

    runs = {
        node
        for node, held in enumerate(attributes)
        if "lf-text-document-run" in held.get("class", "").split() and within(node)
    }
    rows = [
        node
        for node, parent in enumerate(parents)
        if parent in runs and names[node] == "DIV"
    ]
    line = {node: at + 1 for at, node in enumerate(rows)}
    drawn = {
        node: strings[text]
        for node, text in zip(layout["nodeIndex"], layout["text"], strict=True)
        if text >= 0
    }
    return [
        (line[parents[node]], drawn[node])
        for node in drawn
        if names[node] == "::before" and parents[node] in line
    ]


def test_a_closed_tab_s_document_marks_its_data_while_later_ones_wait(browser, serve):
    """A closed tab's document draws its text with its data's provenance, whether its
    tab shows or not, so the marks a comment on its text anchors to stand while the
    documents after it still wait to draw."""
    url = closed_documents(serve, 4)
    page = open_page(browser, url, init_script=HOLD_QUEUE, upgraded=False)
    page.wait_for_function("() => document.body.hasAttribute('data-lf-presented')")
    waiting = page.locator("#doc-3 [data-lf-source]")
    expect(page.locator("#doc-1 figure")).to_have_attribute("data-lf-source", "text-1")
    expect(waiting).to_have_count(0)
    page.get_by_role("tab", name="Doc 2", exact=True).click()
    expect(page.locator("#doc-2 figure")).to_have_attribute("data-lf-source", "text-2")
    expect(waiting).to_have_count(0)
    expect(page.locator("#doc-3 figure")).to_have_attribute("data-lf-source", "text-3")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_long_text_document_draws_the_lines_in_view_and_keeps_the_rest_whole(
    request, serve, engine
):
    """A long text document draws only the runs of lines in view: styling every line on
    each change to the page took tens of seconds and gigabytes at a few megabytes of
    text. The lines out of view stay whole for the reader. The listing holds every
    line, its numbers stand in one column from the first run to the last, and a thread
    on a line far down jumps to the line drawn there. Each run is sized by the lines
    its rows fill: sized a line a row, Firefox drew the far line's run for a returning
    reader. A run drawn before the window narrows forgets the height it was drawn at:
    kept, it left a drag to the bottom short of the last line in both engines. Long
    tokens, which Firefox also breaks after a slash, fill more lines than the size
    says, and the run the travel lands in is drawn for the jump: left skipped,
    Firefox's jump stopped short and a second scroll followed. A second travel while
    the first still holds the run drawn jumps too: it glided."""
    # Long tokens stand in every run but the last, which the drag to the bottom draws:
    # Firefox draws more lines than the size says over them, and the drag would stop
    # short, a limit Leaf accepts.
    text = "".join(
        f"line {i} "
        + (
            b64encode(bytes((i * 31 + k * 101) % 256 for k in range(240))).decode()
            if i % 7 == 0 and i <= 7 * 128
            else "wrapping words " * 20
            if i % 3 == 0
            else "short"
        )
        + "\n"
        for i in range(1, 1001)
    )
    url = serve(
        leaf_page(
            "Long evidence",
            '<h1>Run log</h1><lf-text-document id="log" source="log-text">'
            "</lf-text-document>",
        )
    )
    page_data_model.cmd_data_set(serve.page_dir, "log-text", text)
    page = open_page(request.getfixturevalue(engine), url)
    assert page.locator("#log code").text_content() == text
    expect(page.locator("#log .lf-text-document-run")).to_have_count(8)
    first, far = page.locator(ROWS).nth(0), page.locator(ROWS).nth(879)
    # A run itself always has a box; the browser skips the lines inside it.
    drawn = "line => line.checkVisibility({contentVisibilityAuto: true})"
    assert first.evaluate(drawn)
    assert not far.evaluate(drawn)
    left = "line => line.getBoundingClientRect().left"
    first_left = first.evaluate(left)

    # The last run, drawn and then skipped, meets a narrower window.
    pre, last = page.locator("#log pre"), page.locator(ROWS).nth(999)
    width, height = page.viewport_size["width"], page.viewport_size["height"]
    bottom = "pre => { pre.scrollTop = pre.scrollHeight; }"
    for to, shown in ((bottom, "line"), ("pre => { pre.scrollTop = 0; }", "!line")):
        pre.evaluate(to)
        page.wait_for_function(
            f"line => {shown}.checkVisibility({{contentVisibilityAuto: true}})",
            arg=last.element_handle(),
        )
    resized(page, 560, height)
    rendered(page)
    pre.evaluate(bottom)
    rendered(page)
    below = last.evaluate(
        "line => line.getBoundingClientRect().bottom"
        " - line.closest('pre').getBoundingClientRect().bottom"
    )
    assert below <= 1
    resized(page, width, height)
    pre.evaluate("pre => { pre.scrollTop = 0; }")

    for line, words in ((840, "Where does this start?"), (880, "Why does it repeat?")):
        select_words(page, f"{ROWS} >> nth={line - 1}")
        write(page.locator(".lf-anchored-comment-box-draft leaf-text"), words)
        with sending(page, f"the comment on line {line}"):
            page.keyboard.press("ControlOrMeta+Enter")
        page.keyboard.press("Escape")
    assert far.evaluate(left) == pytest.approx(first_left, abs=0.5)
    # The open card keeps its passage's run drawn; a returning reader, whose new tab
    # opens at the top of the listing, finds it skipped.
    page = open_page(request.getfixturevalue(engine), url)
    far = page.locator(ROWS).nth(879)
    assert not far.evaluate(drawn)
    expect(comment_note(page, "#log pre")).to_have_text("2 comments")
    # Each travel jumps: a glide across the runs drew each one it passed, for seconds.
    # The second leaves while the first still holds the run drawn, as a held `t` does:
    # the frames that would release it are held.
    page.locator("#log pre").evaluate(
        "pre => { window.steps = 0; pre.addEventListener('scroll', () => steps++); }"
    )
    with held_frames(page):
        page.keyboard.press("t")
        page.wait_for_function("() => steps > 0")
        page.keyboard.press("t")
    expect(page.locator(".lf-page-thread")).to_be_focused()
    scroll_settled(page, "#log pre")
    assert page.evaluate("steps") == 2
    landed = far.evaluate("""line => {
      const box = line.closest('pre').getBoundingClientRect();
      const at = line.getBoundingClientRect();
      const hit = document.elementFromPoint(at.left + 30, at.top + 8);
      return {shown: at.top >= box.top && at.bottom <= box.bottom,
              hit: hit && [...line.closest('code').querySelectorAll('.lf-text-document-run > *')]
                .indexOf(hit.closest('.lf-text-document-run > *')) + 1,
              top: at.top - box.top};
    }""")
    assert landed == {"shown": True, "hit": 880, "top": landed["top"]}, landed


def test_a_comment_on_a_closed_tab_s_document_never_reads_as_earlier_data(
    browser, serve
):
    """A comment on the text of a document in a closed tab stands on the document
    while the document has yet to report its draw, and says nothing about earlier
    data: the comment is on the data the document will draw. Read as a revision
    mismatch, it would say "Earlier data" for the seconds before the document drew."""
    url = closed_documents(serve, 3)
    comment = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Is line 7 right?",
            "anchor": {
                "element": "doc-2",
                "datum": "document",
                "identity": "document",
                "source": "text-2",
                "source_revision": source_revision(serve.page_dir, "text-2"),
                "quote": "line 7 of document 2",
            },
        },
    )
    seen = """(() => {
      window.earlier = false;
      new MutationObserver(() => {
        for (const status of document.querySelectorAll('.lf-anchor-status'))
          if (status.textContent.includes('Earlier data')) window.earlier = true;
      }).observe(document, {childList: true, subtree: true, characterData: true});
    })()"""
    page = open_page(browser, url, init_script=HOLD_QUEUE + ";" + seen, upgraded=False)
    page.wait_for_function("() => document.body.hasAttribute('data-lf-presented')")
    expect_comment_notes(page, "#doc-2", 1)
    quote = open_panel_thread(page, comment["id"]).locator(".lf-thread-quote")
    expect(quote).to_be_visible()
    expect(page.locator("#doc-2 [data-lf-source]")).to_have_count(0)
    expect(quote).not_to_contain_text("Earlier data")
    expect(page.locator("#doc-2 figure")).to_have_attribute("data-lf-source", "text-2")
    assert not page.evaluate("window.earlier")


def test_travel_to_a_comment_past_a_document_s_bound_scrolls_to_it(browser, serve):
    """A comment on words past a document's bound stays reachable: opening its thread
    scrolls the document's box to the words, which the reader can scroll back from."""
    url = serve(
        leaf_page(
            "Long quote",
            '<h1>Long quote</h1><lf-text-document id="rules" label="RULES.md" '
            f'preview="markdown"><pre>\n{LONG_RULES}\n</pre></lf-text-document>'
            '<p id="after">After the rules.</p>',
        )
    )
    page = open_page(browser, url)
    document = page.locator("#rules")
    words = document.locator("p", has_text="Paragraph 38 of")
    words.scroll_into_view_if_needed()
    select_words(page, "#rules p:nth-of-type(38)")
    write(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "Does this one still hold?",
    )
    with sending(page, "the comment on a late paragraph"):
        page.keyboard.press("ControlOrMeta+Enter")
    told(page)
    root = next(
        e for e in events_model.read_events(serve.page_dir) if e["kind"] == "comment"
    )
    page.close()
    page = open_page(browser, url)
    document = page.locator("#rules")
    shown = document.locator("lf-tab:not([hidden])")
    assert shown.evaluate("tab => tab.scrollTop") == 0
    joined = "&" if "?" in page.url else "?"
    page.goto(f"{page.url}{joined}thread={root['id']}")
    wait_until_ready(page)
    scroll_settled(page)
    scroll_settled(page, "#rules lf-tab:not([hidden])")
    words = document.locator("p", has_text="Paragraph 38 of")
    assert words.evaluate(
        """p => {
          const r = p.getBoundingClientRect();
          const box = p.closest('lf-tab').getBoundingClientRect();
          return r.top >= Math.max(0, box.top) && r.bottom <= Math.min(innerHeight, box.bottom);
        }"""
    )
    assert shown.evaluate("tab => tab.scrollTop") > 0
    expect(document.get_by_role("button", name=SHOW_ALL_RULES)).to_be_visible()


def test_a_text_document_rewrite_changes_only_the_rows_of_the_lines_it_changes(
    browser, serve
):
    """A new text changes only the rows of the lines it changes: an edited line's row
    keeps its node and takes the edit as its text's least change, and a line added or
    removed adds or removes its own row where it stands, leaving every other row in its
    run. The runs after it count their numbers on from where they now start. Redrawn whole, a one-line rewrite
    of a long document would be slow, and lines added near the top would draw every
    later row anew. The numbers still count every row, read in Chromium off what it
    draws, a line added at the head of a run the browser skips included. A run that
    lines added inside it fill past twice its rows splits, and the text stays whole. A
    rewrite past the line walk's cap that moves and reindents every line gives each row
    the line at its place, drawing anew only the row of the line it adds."""
    lines = [f"line {at}" for at in range(1, 1001)]
    url = serve(
        leaf_page(
            "Rewrites",
            '<h1>Run log</h1><lf-text-document id="log" source="log-text">'
            "</lf-text-document>",
        )
    )
    page_data_model.cmd_data_set(serve.page_dir, "log-text", "\n".join(lines) + "\n")
    page = open_page(browser, url)
    expect(page.locator("#log .lf-text-document-run")).to_have_count(8)
    page.evaluate(ROW_CHANGES)
    edited = [*lines]
    edited[500] = "line 501, edited"
    # At the head of the third run, which the browser skips.
    added = [*edited[:256], "added line", *edited[256:]]
    removed = [*added[:300], *added[301:]]
    grown = [*removed[:600], *[f"grown {at}" for at in range(100)], *removed[600:]]
    for text, changes in (
        (
            edited,
            {"edited": ["line 501, edited\n"], "added": 0, "removed": 0, "runs": 0},
        ),
        (added, {"edited": [], "added": 1, "removed": 0, "runs": 1}),
        (removed, {"edited": [], "added": 0, "removed": 1, "runs": 1}),
        (grown, {"edited": [], "added": 100, "removed": 0, "runs": 1}),
    ):
        page_data_model.cmd_data_set(serve.page_dir, "log-text", "\n".join(text) + "\n")
        told(page)
        rendered(page)
        assert page.locator("#log code").text_content() == "\n".join(text) + "\n"
        assert page.evaluate(ROW_CHANGES) == changes
    # A run filled to twice its rows splits, and the text stays whole.
    runs = page.locator("#log .lf-text-document-run").count()
    split = [*grown[:600], *[f"split {at}" for at in range(200)], *grown[600:]]
    page_data_model.cmd_data_set(serve.page_dir, "log-text", "\n".join(split) + "\n")
    told(page)
    rendered(page)
    assert page.locator("#log code").text_content() == "\n".join(split) + "\n"
    assert page.locator("#log .lf-text-document-run").count() > runs
    # The added line and the last lines, past every change, are numbered as their
    # places.
    for shown in (257, len(split)):
        page.locator(ROWS).nth(shown - 1).evaluate(
            "row => row.scrollIntoView({block: 'center'})"
        )
        rendered(page)
        drawn = drawn_numbers(page, "log")
        assert shown in dict(drawn), drawn
        assert all(text == str(line) for line, text in drawn), drawn
    # Past the walk's cap: a line added at the top and every line indented.
    page.evaluate(ROW_CHANGES)
    indented = ["# added", *(f"    {line}" for line in split)]
    page_data_model.cmd_data_set(serve.page_dir, "log-text", "\n".join(indented) + "\n")
    told(page)
    rendered(page)
    assert page.locator("#log code").text_content() == "\n".join(indented) + "\n"
    changed = page.evaluate(ROW_CHANGES)
    assert (changed["added"], changed["removed"]) == (1, 0), changed
    # Past the cap again with every line in its place, so each run keeps its first
    # line and first row: the rows still count their places.
    reindented = [f"  {line}" for line in indented]
    page_data_model.cmd_data_set(
        serve.page_dir, "log-text", "\n".join(reindented) + "\n"
    )
    told(page)
    rendered(page)
    page.locator(ROWS).nth(1000).evaluate(
        "row => row.scrollIntoView({block: 'center'})"
    )
    rendered(page)
    drawn = drawn_numbers(page, "log")
    assert 1001 in dict(drawn), drawn
    assert all(text == str(line) for line, text in drawn), drawn


def test_a_split_run_colours_from_its_own_grammar_state(browser, serve):
    """A run a rewrite splits is coloured from the grammar state its new parts start in,
    as a fresh load colours it: a triple-quoted string opened above the split and closed
    below it keeps its rows a string after an edit below the split. Kept by its place,
    the state of the run that stood second before the rewrite would colour the second
    part, which starts inside the string, as code."""
    lines = [f"value_{at} = {at}" for at in range(600)]
    url = serve(
        leaf_page(
            "Split colour",
            '<lf-text-document id="log" source="log-text" class="language-python">'
            "</lf-text-document>",
        )
    )
    page_data_model.cmd_data_set(serve.page_dir, "log-text", "\n".join(lines) + "\n")
    page = open_page(browser, url)
    # 122 lines in the second run, which grows to 250 rows, with a string over lines
    # 250 to 260.
    block = [
        'doc = """opening'
        if at == 250
        else 'closing"""'
        if at == 260
        else f"inside the string {at}"
        if 250 < at < 260
        else f"item_{at} = {at}"
        for at in range(140, 262)
    ]
    grown = [*lines[:140], *block, *lines[140:]]
    page_data_model.cmd_data_set(serve.page_dir, "log-text", "\n".join(grown) + "\n")
    told(page)
    rendered(page)
    page.locator(ROWS).nth(258).evaluate("row => row.scrollIntoView({block: 'center'})")
    rendered(page)
    page.wait_for_function(f"() => ({ROW_COLOURS})()[8].length")
    # Ten lines added below the split point: the run splits at line 256, and the new
    # text's first change, at line 328, falls in its second part.
    split = [*grown[:328], *(f"added_{at} = {at}" for at in range(10)), *grown[328:]]
    page_data_model.cmd_data_set(serve.page_dir, "log-text", "\n".join(split) + "\n")
    told(page)
    rendered(page)
    fresh = open_page(browser, url)
    fresh.locator(ROWS).nth(258).evaluate(
        "row => row.scrollIntoView({block: 'center'})"
    )
    rendered(fresh)
    # Row 258 is a string's once its run is coloured from the state it starts in.
    fresh.wait_for_function(
        f"() => ({ROW_COLOURS})()[8].some(([name]) => name.includes('string'))"
    )
    expected = fresh.evaluate(ROW_COLOURS)
    page.wait_for_function(
        f"() => ({ROW_COLOURS})()[8].some(([name]) => name.includes('string'))"
    )
    assert page.evaluate(ROW_COLOURS) == expected
