"""Everyday browser contracts for shared chrome."""

from contextlib import contextmanager

import pytest
from browser.threads import open_panel_thread
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import panel_comment
from render_harness import (
    LONG_PAGE,
    CutOff,
    hold_routes,
    leaf_page,
    nudge,
    open_page,
    open_threads,
    page_comment,
    panel_field,
    panel_settled,
    panel_view,
    resized,
    restyle_counts,
    round_trip,
    sending,
    told,
    write,
)

from leaf.log import event_log as events_model
from leaf.source.render_probes import rendered
from leaf_dev.browser import text_field
from leaf_dev.in_page import threads_in_panel

# The field's shadow root is closed, so the reading keeps each root as it is attached.
KEEP_ROOTS = """(() => {
  const attach = Element.prototype.attachShadow;
  const roots = (window.__lfRoots = new WeakMap());
  Element.prototype.attachShadow = function (init) {
    const root = attach.call(this, init);
    roots.set(this, root);
    return root;
  };
})()"""

# The words of the field's draft, row by row as the field draws them.
WORD_ROWS = """box => {
  const content = window.__lfRoots.get(box).querySelector('.cm-content');
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  const rows = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const word of node.data.matchAll(/\\S+/g)) {
      const range = document.createRange();
      range.setStart(node, word.index);
      range.setEnd(node, word.index + word[0].length);
      const top = range.getClientRects()[0].top;
      const row = rows.find((r) => Math.abs(r.top - top) < 4);
      if (row) row.words.push(word[0]);
      else rows.push({top, words: [word[0]]});
    }
  }
  return rows.map((r) => r.words.join(" "));
}"""

REPORTED_DRAFT = (
    "great, let's go with the more square form. I don't have a strong view of which"
    " one is better, and the other parts of this thread can wait until later"
)

KEYS = {
    "⏎": "Shift+Enter",
    "⌫": "Backspace",
    "←": "ArrowLeft",
    "⇥": "Tab",
    "⇤": "Shift+Tab",
    "↶": "ControlOrMeta+z",
}

CONTINUED = {
    "fence in a quote": ("> ```⏎x⏎```⏎after", "> ```\n> x\n> ```\n> after"),
    "fence in an item": ("- a⏎```⏎x⏎```⏎more", "- a\n- ```\n  x\n  ```\n  more"),
    "leaving a list": ("- a⏎⏎b", "- a\n\nb"),
    "leaving a quote": ("> a⏎⏎b", "> a\n\nb"),
    "leaving a nested quote": ("> > a⏎⏎b", "> > a\n>\n> b"),
    "outdenting a nested item": (
        "1. a⏎b⏎⇥c⏎⏎d",
        "1. a\n2. b\n   1. c\n3. d",
    ),
    "splitting an item": ("- one two←←←⏎", "- one \n- two"),
    "leaving a list, then its quote": ("> - a⏎⏎⏎x", "> - a\n\nx"),
    "continuing a task": ("- [ ] a⏎b", "- [ ] a\n- [ ] b"),
    "leaving a task list": ("- [ ] a⏎⏎b", "- [ ] a\n\nb"),
}

NESTING = {
    "taking it out again": ("- one⏎⇥two⇤", "- one\n- two"),
    "nesting in a quote": ("> - one⏎⇥two", "> - one\n>   - two"),
    "nesting a numbered item": ("1. one⏎⇥two", "1. one\n   1. two"),
    "the first item": ("- one⇥", "- one"),
    "undoing a nest": ("- one⏎⇥↶", "- one\n- "),
    "nesting a new item": ("- one⏎⇥two", "- one\n  - two"),
}

BANDED_PAGE = leaf_page(
    "Bands",
    "".join(
        f'<section id="band-{n}" style="min-height: 420px">'
        f"<h2>Location {n}</h2><p>Body {n}</p></section>"
        for n in range(1, 13)
    ),
)
BANDED_EVENTS = [
    {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "text": f"Band note {n}",
        "anchor": {"element": f"band-{n}"},
    }
    for n in range(1, 13)
]


def type_drafts(page, field, drafts):
    """Type each draft's keys into an emptied field; return the draft each leaves."""
    left = {}
    for name, (typed, _) in drafts.items():
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.press("Backspace")
        expect(field).to_have_js_property("value", "")
        for key in typed:
            if key in KEYS:
                page.keyboard.press(KEYS[key])
            else:
                page.keyboard.type(key)
        left[name] = field.evaluate("box => box.value")
    return left


def questions_page(sections: int) -> str:
    """`sections` sections of a column page's article, each with words to comment on
    and a question on the user, so its margin holds a row per section."""
    return leaf_page(
        "Questions",
        "<article>"
        + "".join(
            f'<section id="s{g}"><h2>Section {g}</h2>'
            f'<p id="p{g}">Some words about section {g}.</p>'
            f'<lf-group id="q{g}" label="Question {g}"><h3 id="q{g}-h">Question {g}</h3><lf-options id="o{g}">'
            f'<lf-option id="o{g}-1">One</lf-option>'
            f'<lf-option id="o{g}-2">Two</lf-option></lf-options></lf-group></section>'
            for g in range(1, sections + 1)
        )
        + "</article>",
    )


@contextmanager
def comment_ready(browser, serve, sections: int):
    """`questions_page(sections)` with a comment written on the first section's words,
    ready to send. What the page then draws is the same on every run: reduced motion
    keeps the card from easing in over as many frames as the host's speed allows, and
    the page's state reads are held, so a send draws from its own answer alone. On a busy
    host the news of a send can reach the page before that answer does, and the read the
    news starts draws the thread a second time."""
    page = open_page(browser, serve(questions_page(sections)))
    page.emulate_media(reduced_motion="reduce")
    page.evaluate("""() => {
      const words = document.getElementById('p1').firstChild;
      getSelection().setBaseAndExtent(words, 0, words, 10);
    }""")
    page.keyboard.press("c")
    page.locator(".lf-anchored-comment-box-draft leaf-text").focus()
    page.keyboard.insert_text("Why this section?")
    rendered(page)
    with hold_routes(page, "**/api/state*"):
        yield page


def send_comment(page):
    with sending(page, "the comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect(page.locator(".lf-margin-preview .lf-resolve")).to_be_visible()
    rendered(page)


def open_page_map(page):
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    return page.locator(".lf-page-map-list"), ".lf-page-map-action"


def open_threads_list(page):
    open_threads(page)
    return page.locator(panel_view("threads")), ".lf-fp-thread"


def open_reference(page):
    page.keyboard.press("?")
    return page.locator(".lf-command-reference-results"), ".lf-command-reference-row"


# Each scheme and each pointer once: the faces compared are the same scheme's, and a
# finger changes the layout the two places stand in rather than their colours.
@pytest.mark.parametrize(
    ("touch", "scheme"),
    [(False, "light"), (True, "dark")],
    ids=["desktop-light", "touch-dark"],
)
def test_a_conversation_keeps_its_face_and_sends_from_margin_and_panel(
    browser, serve, scheme, touch
):
    """One conversation has the same typography and reply field in both places.

    A short opening and a long Markdown answer exercise both message roles. Compare
    the rendered faces instead of pinning a font size: changing the shared theme is
    allowed, shrinking only the panel's face is not. Both reply routes append to the
    same conversation.

    The touch case is an iPad, where a field that takes focus stands elsewhere until the
    next frame (`holdPage`, dom/on-screen-keyboard.js), so a finger puts the user in it.
    """
    url = serve(LONG_PAGE)
    root = panel_comment(
        serve.page_dir, "Which detail should we keep?", {"element": "p0"}
    )
    answer = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": root,
            "text": "**Keep the evidence.** "
            + "Explain how the result was measured. " * 40,
        },
    )
    context = browser.new_context(has_touch=touch, is_mobile=touch, color_scheme=scheme)
    if touch:
        context.add_init_script(
            "Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' })"
        )
    page = open_page(browser, url, context=context)
    resized(page, 1440, 900)

    def enter(field, words):
        if touch:
            field.tap()
            expect(field).to_be_focused()
            rendered(page)
        write(field, words)

    page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').click()
    margin = page.locator(".lf-margin-preview .lf-page-thread")
    expect(text_field(margin, name="Reply", exact=True)).to_be_visible()

    def faces(thread):
        return thread.evaluate(
            """thread => {
              const styles = (node, properties) => {
                const style = getComputedStyle(node);
                return Object.fromEntries(properties.map(p => [p, style.getPropertyValue(p)]));
              };
              const type = ['font-family', 'font-size', 'font-weight', 'line-height', 'color'];
              const field = thread.querySelector(
                '.lf-thread-reply leaf-text, .lf-fp-field leaf-text');
              return {
                messages: [...thread.querySelectorAll('.lf-msg')].map(message => ({
                  body: styles(message.querySelector('.lf-msg-body'), type),
                  author: styles(message.querySelector(':scope > .lf-msg-head b'), type),
                })),
                metadata: styles(thread.querySelector('.lf-msg-meta'), type),
                field: styles(field, [...type, 'padding-top', 'padding-right', 'padding-bottom',
                  'padding-left', 'min-height']),
                surround: styles(field.closest('.lf-compose-field'),
                  ['border-radius', 'border-top-width', 'border-top-color', 'background-color']),
              };
            }"""
        )

    anchored = faces(margin)
    assert len(anchored["messages"]) == 2
    panel = open_panel_thread(page, root)
    # The panel's view draws the messages, and its reply stands in the panel's field.
    viewed = faces(page.locator(".lf-floating-panel"))
    assert viewed["messages"] == anchored["messages"], scheme
    assert viewed["metadata"] == anchored["metadata"], scheme
    expect(panel.locator(f'.lf-msg[data-lf-event="{answer["id"]}"]')).to_contain_text(
        "Keep the evidence."
    )
    enter(panel_field(page), "Sent from Threads.")
    with sending(page, "the panel follow-up"):
        page.locator(".lf-fp-field").get_by_role(
            "button", name="Send", exact=True
        ).click()
    expect(panel.locator(".lf-msg").last).to_contain_text("Sent from Threads.")

    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)
    # Reading the thread in the panel chose the panel for threads, so the tab opens
    # them beside their passages again before the marker opens the card.
    threads_in_panel.choose(page, False)
    page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').click()
    enter(text_field(margin, name="Reply", exact=True), "Sent beside the page.")
    with sending(page, "the anchored follow-up"):
        margin.get_by_role("button", name="Send", exact=True).click()
    expect(margin.locator(".lf-msg").last).to_contain_text("Sent beside the page.")
    sent = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "reply" and event["author"] == "user"
    ]
    assert [(event["parent"], event["text"]) for event in sent] == [
        (root, "Sent from Threads."),
        (root, "Sent beside the page."),
    ]


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_scrolling_draft_shows_the_caret_s_row_with_the_padding_beside_it(
    engine, request, serve
):
    """A line typed at the end of a draft that scrolls leaves nothing below it to scroll
    to, and the caret taken to the first line leaves nothing above. Revealing only the
    caret, as a native textarea does, left the field's padding out of view, and in
    Firefox the foot of the caret's row too."""
    page = open_page(request.getfixturevalue(engine), serve(LONG_PAGE))
    field = page_comment(page)
    hidden = """box => ({
      below: box.scrollHeight - box.clientHeight - box.scrollTop,
      above: box.scrollTop,
    })"""
    page.keyboard.type("line 0")
    for line in range(1, 40):
        page.keyboard.press("Shift+Enter")
        page.keyboard.type(f"line {line}")
        if field.evaluate("box => box.scrollHeight > box.clientHeight + 40"):
            break
    else:
        raise AssertionError("the draft never scrolled")
    for key in ("Shift+Enter", "w", "ControlOrMeta+Home"):
        page.keyboard.press(key)
        rendered(page)
        shown = field.evaluate(hidden)
        if key == "ControlOrMeta+Home":
            assert shown["above"] < 1, shown
        else:
            assert shown["below"] < 1, (key, shown)


def test_opening_a_line_under_the_last_moves_no_words(browser, serve):
    """Shift+Enter opens a line under a draft's last words, and once the first
    character typed there lands, every word above rests where it did: Send's room
    stands on every line, so no keystroke at the end changes where the lines above
    wrap."""
    url = serve(LONG_PAGE)
    panel_comment(serve.page_dir, "Keep the first paragraph.", {"element": "p0"})
    page = open_page(
        browser,
        url,
        init_script="""
          window.editorRoots = new Map();
          const attach = Element.prototype.attachShadow;
          Element.prototype.attachShadow = function(options) {
            const root = attach.call(this, options);
            if (this.localName === 'leaf-text') window.editorRoots.set(this, root);
            return root;
          };
        """,
    )
    root = next(
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    )
    open_panel_thread(page, root)
    field = panel_field(page)
    field.click()

    def reading():
        return field.evaluate(
            """host => {
              const rows = [];
              for (const line of window.editorRoots.get(host).querySelectorAll('.cm-line')) {
                const range = document.createRange();
                range.selectNodeContents(line);
                for (const r of range.getClientRects()) {
                  if (r.width < 0.5) continue;
                  const row = rows.find(o => Math.abs(o.top - r.top) < 4);
                  if (row) row.right = Math.max(row.right, r.right);
                  else rows.push({top: r.top, right: r.right});
                }
              }
              const box = host.getBoundingClientRect();
              return {top: box.top, height: box.height,
                      rows: rows.sort((a, b) => a.top - b.top)
                        .map((row) => ({top: row.top - box.top, right: row.right}))};
            }"""
        )

    page.keyboard.insert_text(
        "The first paragraph runs long enough to wrap once, and then runs on a while"
    )
    # A newly grown line carries the existing words with the panel edge; compare
    # the resulting places after that ride finishes.
    panel_settled(page)
    full = reading()
    page.keyboard.press("Shift+Enter")
    panel_settled(page)
    opened = reading()
    page.keyboard.type("S")
    panel_settled(page)
    typed = reading()
    assert typed["height"] == opened["height"], (opened, typed)
    assert typed["top"] == opened["top"], (opened, typed)
    assert typed["rows"][: len(full["rows"])] == opened["rows"][: len(full["rows"])], (
        opened,
        typed,
    )
    assert [row["right"] for row in opened["rows"]] == [
        row["right"] for row in full["rows"]
    ], (full, opened)


def test_shift_enter_and_tab_keep_a_draft_in_the_containers_the_message_will_hold(
    browser, serve, subtests
):
    """The keys that shape a draft's quotes and lists, typed into one field."""
    page = open_page(browser, serve(LONG_PAGE), init_script=KEEP_ROOTS)

    with subtests.test("Shift+Enter continues the containers the message will hold"):
        # Shift+Enter begins a line in each quote and list item the message will read
        # the caret's line in, a fence's code included, and on a line holding only their
        # markers leaves the innermost, an item in an item outdenting; a task's next
        # item is an open task. CodeMirror's own Markdown grammar decided it, which
        # stopped at a fence, so a fence's next line fell out of its quote or item and
        # its closing fence opened another; leaving a list took a third press, the
        # second only loosening it. A bare `> ` after a list read as inside the list's
        # last item, so leaving the quote did nothing.
        field = page_comment(page)
        left = type_drafts(page, field, CONTINUED)
        assert left == {name: draft for name, (_, draft) in CONTINUED.items()}

    with subtests.test("Tab nests a list item and Shift+Tab takes it out"):
        # Tab in a list item nests it under the item above, where the message will draw
        # it as a nested item, in the platform's nested bullet; Shift+Tab takes it out a
        # level, and one undo takes back one Tab. The first item, with no item to nest
        # under, stays and keeps the caret. Elsewhere Tab and Shift+Tab leave the field.
        field = page_comment(page)
        left = type_drafts(page, field, NESTING)
        assert left == {name: draft for name, (_, draft) in NESTING.items()}
        expect(field).to_be_focused()
        # The nested bullet stays when the writer erases the item's last word.
        bullets = """box => [...window.__lfRoots.get(box).querySelectorAll('.cm-line')]
          .map(line => [...line.closest('.lf-md-item').classList]
            .find(name => /^lf-md-(disc|circle|square)$/.test(name)))"""
        for erase in (0, len("two")):
            for _ in range(erase):
                page.keyboard.press("Backspace")
            rendered(page)
            assert field.evaluate(bullets) == ["lf-md-disc", "lf-md-circle"], erase
        expect(field).to_have_js_property("value", "- one\n  - ")
        # Outside a list or quote, Tab and Shift+Tab leave a comment field as before.
        for typed, key in (("plain", "Tab"), ("plain", "Shift+Tab")):
            field.focus()
            page.keyboard.press("ControlOrMeta+a")
            page.keyboard.type(typed)
            page.keyboard.press(key)
            expect(field).not_to_be_focused()
            expect(field).to_have_js_property("value", typed)
        # At depth 1 in a list, Shift+Tab un-bullets first and leaves focus on the next
        # press once the line is plain text, so an all-list comment still lets focus out.
        field.focus()
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.type("- one")
        page.keyboard.press("Shift+Tab")
        expect(field).to_be_focused()
        expect(field).to_have_js_property("value", "one")
        page.keyboard.press("Shift+Tab")
        expect(field).not_to_be_focused()
        expect(field).to_have_js_property("value", "one")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
@pytest.mark.parametrize("opens", [open_threads_list, open_page_map, open_reference])
def test_a_band_names_the_group_passing_under_it(request, serve, engine, opens):
    """A list that groups its rows keeps the group being read named: scrolled into a
    group, its band stands at the top of the list, across the list's whole surface, and
    a row the user walks up to stands clear below the band rather than under it."""
    page = open_page(
        request.getfixturevalue(engine), serve(BANDED_PAGE, events=BANDED_EVENTS)
    )
    resized(page, 1000, 480)
    scroller, rows = opens(page)
    expect(scroller).to_be_visible()
    scroller.evaluate("list => { list.scrollTop = 160; }")
    rendered(page)
    stuck = """list => {
      const box = list.getBoundingClientRect();
      const at = list.getRootNode().elementFromPoint(
        box.left + box.width / 2, box.top + 2);
      const band = at?.closest('.lf-rows-head');
      if (!band) return null;
      const {top, bottom, left, right} = band.getBoundingClientRect();
      return {name: band.textContent.trim(), top, bottom, left, right,
              list: {top: box.top, left: box.left,
                     right: box.left + list.clientWidth}};
    }"""
    band = scroller.evaluate(stuck)
    assert band, "no band stands at the top of the scrolled list"
    assert band["top"] == pytest.approx(band["list"]["top"], abs=1), band
    assert band["left"] == pytest.approx(band["list"]["left"], abs=1), band
    assert band["right"] == pytest.approx(band["list"]["right"], abs=1), band

    # Up the list by the keys, each row stands clear of the band over it.
    scroller.locator(rows).nth(11).focus()
    for _ in range(11):
        page.keyboard.press("ArrowUp")
        rendered(page)
        at = scroller.evaluate(
            """list => {
              const root = list.getRootNode();
              const row = root.activeElement;
              const {left, top, width} = row.getBoundingClientRect();
              const over = root.elementFromPoint(left + width / 2, top + 1);
              return [row.textContent, over?.closest('.lf-rows-head')?.textContent];
            }"""
        )
        assert at[1] is None, f"{at[0]} stands under the band {at[1]}"


@pytest.mark.shifts_unsurveyed  # The shift watch's cameras are restyles of their own.
def test_sending_a_comment_restyles_only_the_rows_it_changes(browser, serve):
    """Send removes the comment's row from the margin and inserts its thread's row. The
    rows are siblings, and once Chromium has evaluated an `:nth-child()` selector for a
    parent's children, it restyles all of them whenever one is inserted or removed
    (prose-face.css, the frame edges), so Send would restyle every row on the page. Counted
    in the browser's own restyled elements, a page of six times the sections restyles no
    more."""

    def restyled(sections):
        with comment_ready(browser, serve, sections) as page:
            return sum(restyle_counts(page, lambda: send_comment(page)))

    short, long = restyled(4), restyled(24)
    assert long - short < 10, {"4 sections": short, "24 sections": long}


@pytest.mark.shifts_unsurveyed  # The shift watch's cameras are restyles of their own.
def test_resolving_a_thread_restyles_what_focus_marks(browser, serve):
    """Resolve closes the thread's card and lets the user go beside its words, and Tab
    then brings focus back into the column, to the first section's question. Focus
    marks every ancestor of where it lands, the column's `main` and its article
    included. Restyling one of those ancestors must not restyle everything under it.
    Two rules make it do so, each restyling the whole page as focus returns: a rule
    keyed on `:focus-within` whose last compound names no type (prose-face.css, the sticky
    row names), and the column's room, a length less a percentage, registered as a
    `<length-percentage>` (layouts.css). Counted in the browser's own restyled
    elements, a page of six times the sections restyles no more."""

    def restyled(sections):
        with comment_ready(browser, serve, sections) as page:
            send_comment(page)

            def resolve_and_return():
                with sending(page, "the resolve"):
                    page.locator(".lf-margin-preview .lf-resolve").click()
                rendered(page)
                page.keyboard.press("Tab")
                rendered(page)

            counts = restyle_counts(page, resolve_and_return)
            expect(page.locator("#o1-1 .lf-pick")).to_be_focused()
            expect(page.locator("main:focus-within")).to_have_count(1)
            return counts

    # Each recalc's count, so a failure tells a recalc the larger page adds from
    # one that restyles more of it.
    short, long = restyled(4), restyled(24)
    assert sum(long) - sum(short) < 10, f"4 sections: {short}\n24 sections: {long}"


def test_agent_reply_arrivals_keep_open_panel_drafts_and_summarize_batches(
    browser, serve
):
    """Unread replies announce once each, whether they arrive while the page is open or
    were waiting when it opened, regardless of the panel's disclosure. The user keeps
    a draft open in a thread no reply lands in, so exposure acknowledges none of them."""
    url = serve(leaf_page("Reply arrivals", "<h1>Reply arrivals</h1>"))
    directory = serve.page_dir
    drafting, a, b = (
        append_carried_log_record(
            directory,
            {"kind": "comment", "author": "user", "revision": 1, "text": text},
        )
        for text in ("Draft here", "A", "B")
    )
    append_carried_log_record(
        directory,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": a["id"],
            "text": "Earlier",
        },
    )
    page = open_page(browser, url)
    live = page.locator(".lf-live")
    expect(live).to_have_text("Earlier")

    open_panel_thread(page, drafting["id"])
    draft = panel_field(page)
    write(draft, "Keep this draft")
    draft.focus()
    page.evaluate(
        """() => {
          window.__lfReplyAnnouncements = [];
          new MutationObserver(() => {
            const words = document.querySelector('.lf-live').textContent;
            if (words) window.__lfReplyAnnouncements.push(words);
          }).observe(document.querySelector('.lf-live'), {childList: true, subtree: true});
        }"""
    )
    append_carried_log_record(
        directory,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": b["id"],
            "text": "For B",
        },
    )
    told(page)
    expect(live).to_have_text("For B")
    expect(draft).to_be_focused()
    expect(draft).to_have_js_property("value", "Keep this draft")

    reads = CutOff().hold(page)
    append_carried_log_record(
        directory,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": a["id"],
            "text": "More for A",
        },
    )
    append_carried_log_record(
        directory,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": b["id"],
            "text": "More for B",
        },
    )
    reads.restore()
    told(page)
    expect(live).to_have_text("2 replies in 2 threads")
    expect(draft).to_be_focused()
    expect(draft).to_have_js_property("value", "Keep this draft")

    # A fresh server snapshot of unchanged content makes no fresh announcement;
    # a fresh document announces what the user has still not read. Moving the
    # freshness token ensures this actually admits another read.
    nudge(directory)
    told(page)
    round_trip(page)
    expect(live).to_have_text("2 replies in 2 threads")
    assert page.evaluate("() => window.__lfReplyAnnouncements") == [
        "For B",
        "2 replies in 2 threads",
    ]
    page.reload()
    expect(page.locator(".lf-live")).to_have_text("4 replies in 2 threads")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_the_pages_rules_for_its_body_leave_the_chrome_as_it_was(
    engine, request, serve
):
    """Leaf's chrome stands last in `body`, and the page's styles end at its root. A page
    that positions and moves its body, sets its type there and dresses the body's last
    child leaves a comment's marker where it stood beside its paragraph, and the panel's
    words at their place and in their face."""
    styled = LONG_PAGE.replace(
        "</head>",
        "<style>body { position: relative; top: 24px; left: 16px; text-align: center;"
        " text-indent: 3em; text-shadow: 1px 1px red; letter-spacing: 0.2em; }"
        " body > :last-child { border: 6px solid red; margin: 3rem; }</style></head>",
    )

    def chrome(source):
        url = serve(source)
        panel_comment(serve.page_dir, "Beside its paragraph.", {"element": "p2"})
        page = open_page(request.getfixturevalue(engine), url)
        marker = page.locator('[data-lf-margin-for="p2"] .lf-margin-marker')
        expect(marker).to_be_visible()
        return page.evaluate(
            """() => {
              const box = (at) => document.querySelector(at).getBoundingClientRect();
              const marker = box('[data-lf-margin-for="p2"] .lf-margin-marker');
              const paragraph = box('#p2');
              const placeholder = '.lf-floating-panel .lf-compose-placeholder-words';
              const { x, y, width } = box(placeholder);
              const { textAlign, textIndent, textShadow, letterSpacing } =
                getComputedStyle(document.querySelector(placeholder));
              return {
                marker: [marker.left - paragraph.left, marker.top - paragraph.top]
                  .map(Math.round),
                words: [x - paragraph.left, y, width].map(Math.round),
                face: [textAlign, textIndent, textShadow, letterSpacing],
              };
            }"""
        )

    assert chrome(styled) == chrome(LONG_PAGE)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_space_after_the_last_word_moves_no_word(engine, request, serve):
    """Where a draft's words wrap turns on the words alone, so a space typed after the
    last word leaves every word on its row, as in a textarea. With Send's room kept
    after the last word only, a word that fit only without the room would rise to the
    row above when a space followed it; under CodeMirror's `break-spaces`, a word
    ending at the row's edge would fall to the next row with the space."""
    page = open_page(
        request.getfixturevalue(engine), serve(LONG_PAGE), init_script=KEEP_ROOTS
    )
    field = page_comment(page)
    words = REPORTED_DRAFT.split()
    write(field, words[0])
    rendered(page)
    for end in range(2, len(words) + 1):
        draft = " ".join(words[:end])
        write(field, draft)
        rows = field.evaluate(WORD_ROWS)
        page.keyboard.press("Space")
        assert field.evaluate(WORD_ROWS) == rows, draft
