"""An entry's record across a reload and a return from another document: the user
comes back where they left the entry, as Back within the page brings them."""

import re
import sys

import pytest
from in_page import checkpoint
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import (
    QUESTION_PAGE,
    executable_revision,
    live_url,
    panel_comment,
)
from render_harness import (
    HELD_WIDGET,
    HELD_WIDGET_MODULE,
    LONG_PAGE,
    hold_routes,
    holding,
    leaf_page,
    let_window_focus_go,
    margin_control,
    open_latest,
    open_page,
    open_threads,
    panel_field,
    panel_menu,
    panel_view,
    said,
    scroll_settled,
    select_words,
    stamp_page,
    stored_drafts,
    suggestion_owner,
    take_browser_errors,
    told,
    wait_for_revision,
    write,
)

from browser.test_render_drawing import draw_over
from browser.threads import open_panel_thread
from leaf.source.render_probes import rendered, wait_until_ready
from leaf_dev.browser import (
    PANEL_THREAD,
    on_tab,
)
from leaf_dev.example_data import named_source
from leaf_dev.in_page import threads_in_panel

pytestmark = pytest.mark.shifts_unsurveyed

ENGINES = ["browser", "firefox_browser"]

# Whether focus stands on nothing, or on something the window shows.
FOCUS_SEEN = """() => {
  let at = document.activeElement;
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  if (!at || at === document.body) return true;
  const box = at.getBoundingClientRect();
  return box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth;
}"""

# The caret of the field focus stands in, as [start, end].
CARET = """() => {
  let at = document.activeElement;
  while (at?.shadowRoot?.activeElement && at.selectionStart === undefined)
    at = at.shadowRoot.activeElement;
  return at && at.selectionStart !== undefined ? [at.selectionStart, at.selectionEnd] : null;
}"""


def reload(page):
    page.wait_for_function("navigation.transition === null")
    page.reload()
    wait_until_ready(page)


LINES = "".join(f"<p>Line {n}. Its own words, {n}.</p>" for n in range(80))
TABS_PAGE = leaf_page(
    "Tabs that fill the window",
    '<header><h1>Title</h1></header><lf-tabs id="views">'
    '<lf-tab id="first" label="First"><p>A short view.</p></lf-tab>'
    f'<lf-tab id="second" label="Second">{LINES}</lf-tab></lf-tabs>',
    layout="workspace",
)
PANE_PAGE = leaf_page(
    "A pane whose control has no name",
    '<header><h1>Title</h1></header><lf-pane id="reading" label="Reading">'
    f"<header><button>Refresh</button></header><div>{LINES}</div></lf-pane>",
    layout="workspace",
)
# How far the box around the lines is scrolled, what holds focus, and whether it is
# shown there.
READING = """() => {
  let box = [...document.querySelectorAll('p')].find(p => p.textContent.startsWith('Line 0.'));
  while (box && box.scrollHeight <= box.clientHeight + 1) box = box.parentElement;
  const at = document.activeElement;
  return [Math.round(box?.scrollTop ?? 0), at === document.body ? null : at.textContent,
          at.matches(':focus-visible')];
}"""


def read_down(page):
    """Scroll the lines with the wheel, and answer what `READING` says once they rest."""
    line = page.locator("p", has_text="Line 3.").first
    line.hover()
    page.mouse.wheel(0, 600)
    page.wait_for_function(f"() => ({READING})()[0] === 600")
    rendered(page)
    return page.evaluate(READING)


def long_card(serve, extra=""):
    """A passage thread with replies long enough to scroll its card, one reply holding a
    link to the last paragraph, and `extra` words in the fourth."""
    root = panel_comment(
        serve.page_dir, "Why here?", {"element": "p1", "quote": "Paragraph 1."}
    )
    for n in range(7):
        text = f"Reply {n}. " + "More of the explanation. " * 30
        if n == 3:
            text += extra or "See [the last paragraph](#p59)."
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Claude",
                "parent": root,
                "revision": 1,
                "text": text,
            },
        )
    return root


def test_a_reload_keeps_a_thread_in_the_reader_it_showed(serve, browser):
    """A thread about a passage the user opened in the floating panel, from Threads, is
    there again after a reload, rather than in a card beside a passage the window
    doesn't show, though threads open beside their passages by then: the entry's record
    holds the view the user stood in, which the choice of where threads open doesn't
    say (records/thread/address.js). Focus stands only on what the window shows."""
    url = serve(LONG_PAGE)
    root = panel_comment(
        serve.page_dir, "Why here?", {"element": "p40", "quote": "Paragraph 40."}
    )
    page = open_page(browser, url)
    threads_in_panel.choose(page)
    open_threads(page)
    page.locator(".lf-fp-thread").first.click()
    view = page.locator(f'{PANEL_THREAD}[data-lf-thread="{root}"]')
    expect(view).to_be_visible()
    threads_in_panel.choose(page, False)
    reload(page)
    expect(view).to_be_visible()
    expect(page.locator(".lf-margin-preview")).to_be_hidden()
    assert page.evaluate(FOCUS_SEEN)


def test_a_reload_keeps_where_a_card_was_read_to(serve, browser):
    """A card read partway reopens after a reload at the reply the user had read it to,
    not at its first unread reply or its end."""
    url = serve(LONG_PAGE)
    root = long_card(serve)
    page = open_page(browser, url)
    page.keyboard.press("t")
    card = page.locator(f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]')
    expect(card).to_be_focused()
    transcript = card.locator(".lf-thread-transcript")
    card.get_by_role("link", name="the last paragraph").scroll_into_view_if_needed()
    scroll_settled(page)
    read_to = transcript.evaluate("box => box.scrollTop")
    reload(page)
    expect(card).to_be_visible()
    scroll_settled(page)
    assert abs(transcript.evaluate("box => box.scrollTop") - read_to) <= 2


@pytest.mark.parametrize("engine", ENGINES)
@pytest.mark.parametrize("where", ["reply", "rewrite", "comment"])
def test_a_reload_keeps_the_caret_in_words_being_written(request, serve, engine, where):
    """Words being written, a reply in a card, a rewrite of the user's own message or a
    new comment, come back after a reload with the caret where the user left it inside
    them, not at their end."""
    url = serve(LONG_PAGE)
    root = panel_comment(
        serve.page_dir, "Why here?", {"element": "p1", "quote": "Paragraph 1."}
    )
    page = open_page(request.getfixturevalue(engine), url)
    if where in {"reply", "rewrite"}:
        page.keyboard.press("t")
        card = page.locator(
            f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]'
        )
        expect(card).to_be_focused()
        if where == "reply":
            page.keyboard.press("c")
        else:
            card.locator(f'.lf-msg[data-lf-message="{root}"] .lf-msg-text').dblclick()
            page.wait_for_function(f"() => ({CARET})() !== null")
            page.keyboard.press("ControlOrMeta+a")
            page.keyboard.press("Delete")
    else:
        select_words(page, "#p3")
        page.keyboard.press("c")
    page.wait_for_function(f"() => ({CARET})() !== null")
    page.keyboard.type("Take it from the infrastructure reserve")
    for _ in range(8):
        page.keyboard.press("ArrowLeft")
    page.wait_for_function(f"() => ({CARET})()?.[0] === 31")
    reload(page)
    page.wait_for_function(f"() => JSON.stringify(({CARET})()) === '[31,31]'")


def test_a_reload_keeps_the_list_the_panel_showed(serve, browser):
    """Threads, open in the floating panel, is open again after a reload."""
    url = serve(LONG_PAGE)
    for n in (1, 2):
        panel_comment(
            serve.page_dir,
            f"Question {n}?",
            {"element": f"p{n}", "quote": f"Paragraph {n}."},
        )
    page = open_page(browser, url)
    open_threads(page)
    expect(page.locator(panel_view("threads"))).to_be_visible()
    reload(page)
    expect(page.locator(panel_view("threads"))).to_be_visible()


@pytest.mark.parametrize("where", ["On Claude", "Versions", "Threads read down"])
def test_a_reload_keeps_where_the_user_stood_in_the_panel(serve, browser, where):
    """Whatever the floating panel shows comes back after a reload as the user left it,
    as the entry's record has it (records/history.js): the agent's On list rather than On Me, a
    list the menu opens, as Versions, and how far down a list the user had read."""
    url = serve(LONG_PAGE)
    if where == "Versions":
        stamp_page(
            serve.page_dir, LONG_PAGE.replace("Paragraph 0.", "Paragraph zero."), "two"
        )
    if where == "Threads read down":
        for n in range(1, 31):
            panel_comment(
                serve.page_dir,
                f"Question {n}?",
                {"element": f"p{n}", "quote": f"Paragraph {n}."},
            )
    page = open_page(browser, url)
    title = page.locator(".lf-fp-title")
    if where == "On Claude":
        on_tab(page, "On Claude").click()
        expect(title).to_have_text("On Claude")
        view = page.locator(panel_view("on-list"))
    elif where == "Versions":
        view = panel_menu(page, "versions")
        expect(title).to_have_text("Versions")
    else:
        open_threads(page)
        view = page.locator(panel_view("threads"))
        expect(view.locator(".lf-fp-thread")).to_have_count(30)
        view.evaluate("view => view.scrollBy({top: 300, behavior: 'instant'})")
        scroll_settled(page)
    read_to = view.evaluate("view => view.scrollTop")
    assert where != "Threads read down" or read_to > 100

    reload(page)
    expect(title).to_have_text(where.split(" read")[0])
    scroll_settled(page)
    assert abs(view.evaluate("view => view.scrollTop") - read_to) <= 2


@pytest.mark.parametrize("control", ["version", "Compare"])
def test_a_reload_keeps_the_user_on_the_versions_row_they_were_on(
    serve, browser, control
):
    """In Versions the user stands on a row as in any list, the press that shows a
    version or the Compare beside it, and a reload returns them to it rather than to
    the version Versions opens at: each row is named by the version it is (the entry's
    record, records/history.js)."""
    url = live_url(serve(LONG_PAGE))
    for mark in ["two", "three"]:
        stamp_page(
            serve.page_dir,
            LONG_PAGE.replace("Paragraph 0.", f"Paragraph {mark}."),
            mark,
        )
    page = open_page(browser, url)
    view = panel_menu(page, "versions")
    expect(page.locator(".lf-fp-title")).to_have_text("Versions")
    expect(view.locator(".lf-fp-version")).to_have_count(3)
    # An earlier version than the one Versions opens at, which the latest, shown,
    # offers to compare with.
    other = view.locator(
        ".lf-fp-version:not([data-lf-current]):not([data-lf-at])"
    ).first
    row = other.locator(
        ":scope > .lf-fp-item" if control == "version" else ":scope > .lf-fp-compare"
    )
    row.focus()
    expect(row).to_be_focused()
    reload(page)
    expect(page.locator(".lf-fp-title")).to_have_text("Versions")
    expect(row).to_be_focused()


def test_back_returns_a_list_read_from_its_top_to_its_top(serve, browser):
    """Back to an entry where the user stood at the top of the panel's Threads returns
    the list to its top, though they read it down on the entry they left: the top is a
    place the list was read to like any other."""
    url = serve(LONG_PAGE)
    for n in range(1, 31):
        panel_comment(
            serve.page_dir,
            f"Question {n}?",
            {"element": f"p{n}", "quote": f"Paragraph {n}."},
        )
    page = open_page(browser, url)
    open_threads(page)
    view = page.locator(panel_view("threads"))
    expect(view.locator(".lf-fp-thread")).to_have_count(30)
    assert view.evaluate("view => view.scrollTop") == 0
    page.wait_for_function("navigation.transition === null")
    page.evaluate("location.hash = '#p20'")
    page.wait_for_function("navigation.transition === null")
    expect(view).to_be_visible()
    view.evaluate("view => view.scrollBy({top: 300, behavior: 'instant'})")
    scroll_settled(page)
    assert view.evaluate("view => view.scrollTop") > 100
    page.go_back()
    expect(view).to_be_visible()
    # The list returns once the panel has presented it, after the step itself ends.
    expect(view).to_have_js_property("scrollTop", 0)


def test_a_reload_leaves_a_kept_draft_shut(serve, browser):
    """A new comment the user put away with Escape stays put away after a reload that
    finds them elsewhere: focus doesn't go into it, so the next key is a command, not a
    word added to the draft."""
    url = serve(LONG_PAGE)
    panel_comment(
        serve.page_dir, "Why here?", {"element": "p40", "quote": "Paragraph 40."}
    )
    page = open_page(browser, url)
    select_words(page, "#p3")
    page.keyboard.press("c")
    page.wait_for_function(f"() => ({CARET})() !== null")
    page.keyboard.type("Is this the overnight scan")
    page.keyboard.press("Escape")
    page.wait_for_function(f"() => ({CARET})() === null")
    page.evaluate("document.activeElement?.blur?.()")
    page.evaluate(
        "scrollTo({top: document.getElementById('p20').offsetTop, behavior: 'instant'})"
    )
    scroll_settled(page)
    reload(page)
    expect(page.locator(".lf-response-control")).to_be_hidden()
    assert page.evaluate(CARET) is None
    assert page.evaluate(FOCUS_SEEN)
    page.keyboard.press("t")
    expect(page.locator(".lf-margin-preview .lf-page-thread")).to_be_focused()


def test_a_fresh_visit_leaves_a_kept_draft_shut(browser, serve):
    """A new comment the user put away half written stays put away as they open the page
    in another tab: the page stands at its top with focus nowhere in it, so `t` walks to
    the first thread and adds nothing to the comment, which the walk then comes to."""
    context = browser.new_context()
    url = serve(LONG_PAGE)
    panel_comment(
        serve.page_dir, "Why here?", {"element": "p1", "quote": "Paragraph 1."}
    )
    first = open_page(None, url, context=context)
    select_words(first, "#p40")
    first.keyboard.press("c")
    first.wait_for_function(f"() => ({CARET})() !== null")
    first.keyboard.type("Is this the overnight scan")
    first.keyboard.press("Escape")
    first.wait_for_function(f"() => ({CARET})() === null")
    stored_drafts(first)

    page = open_page(None, url, context=context)
    assert page.evaluate(CARET) is None
    assert page.evaluate("scrollY") == 0
    page.keyboard.press("t")
    expect(page.locator(".lf-margin-preview .lf-page-thread")).to_be_focused()
    page.keyboard.press("t")
    expect(page.locator(".lf-response-control")).to_have_js_property(
        "value", "Is this the overnight scan"
    )


def test_a_reload_keeps_focus_on_a_control_in_a_comment_box(serve, browser):
    """Focus on a control in a new comment's box, as its drawing's Undo, comes back to
    that control after a reload, with the box and its drawing open again."""
    page = open_page(browser, serve(LONG_PAGE))
    draw_over(page, page.locator("#p3"))
    undo = page.get_by_role("button", name="Undo last stroke")
    undo.focus()
    expect(undo).to_be_focused()
    reload(page)
    expect(undo).to_be_focused()


def test_a_reload_keeps_focus_on_the_send_beside_an_answer_being_written(
    serve, browser
):
    """Focus on the press that sends the answer the user is writing under a question's
    options comes back to that press after a reload, so Enter sends it, as it does for a
    control in a comment's box: the field is a draft's box like any other
    (records/draft-editors.js, `draftFocus`)."""
    page = open_page(browser, serve(QUESTION_PAGE))
    cell = page.locator("#jobs .lf-options-write")
    field = cell.locator("leaf-text")
    write(field, "An answer of mine.")
    page.keyboard.press("Tab")
    send = cell.get_by_role("button")
    expect(send).to_be_focused()
    reload(page)
    expect(field).to_have_js_property("value", "An answer of mine.")
    expect(send).to_be_focused()


@pytest.mark.parametrize("engine", ENGINES)
def test_a_tab_discarded_while_hidden_comes_back_where_it_was_left(
    request, serve, engine
):
    """A tab the browser discards while hidden, as a phone or a desktop's memory saver
    does, unloads without `beforeunload`; the record written as it was hidden brings
    the user's selection back when it loads again."""
    page = open_page(request.getfixturevalue(engine), serve(LONG_PAGE))
    page.evaluate("""() => {
      const text = document.getElementById('p20').firstChild;
      getSelection().setBaseAndExtent(text, 0, text, 'Paragraph 20.'.length);
    }""")
    page.evaluate("""() => {
      Object.defineProperty(document, 'visibilityState', {value: 'hidden', configurable: true});
      document.dispatchEvent(new Event('visibilitychange'));
      // The discard, which runs no unload handler.
      addEventListener('beforeunload', (event) => event.stopImmediatePropagation(), {capture: true});
    }""")
    reload(page)
    page.wait_for_function("() => getSelection().toString() === 'Paragraph 20.'")


@pytest.mark.parametrize("control", ["Close", "Resolve", "Show on page"])
def test_a_reload_keeps_focus_on_a_control_of_a_thread_view(serve, browser, control):
    """Focus on one of the controls on the head of a thread's view in the floating
    panel comes back to that control after a reload, not to the view as a whole."""
    url = serve(LONG_PAGE)
    root = panel_comment(
        serve.page_dir, "Why here?", {"element": "p40", "quote": "Paragraph 40."}
    )
    page = open_page(browser, url)
    # The row's travel to the thread's passage has landed before the reload, which
    # would otherwise cut the glide short.
    open_panel_thread(page, root)
    button = page.locator(".lf-fp-head").get_by_role(
        "button", name=re.compile(f"^{control}")
    )
    button.focus()
    expect(button).to_be_focused()
    reload(page)
    expect(button).to_be_focused()


# A page whose prose a revision can add room above, with a field to type in partway
# down and words to select, served live so its revisions reach it.
FILLER = "".join(f"<p>Filler paragraph {n}.</p>" for n in range(30))
ARRIVAL_PAGE = leaf_page(
    "Arrivals",
    f"""<h1>Arrivals</h1><section id="above">{FILLER}</section>
<p id="lead">The note below holds what the user types.</p>
<label>Note <input id="note"></label>
<section id="below">{FILLER}</section>""",
)


def held_back(source):
    """`source` holding render_harness's `HELD_WIDGET`, so a test that holds the
    widget's module (`HELD_WIDGET_MODULE`) keeps the page arriving: drawn, its arrival
    installed, and not yet presented or landed."""
    return source.replace("</main>", HELD_WIDGET + "</main>", 1)


def hold_the_next_documents_widget(page):
    """Hold the module of a `held_back` page's widget from the moment the page's address
    next changes, as a revision's reload marks it, so the document that reload brings
    waits to present; returns the held requests."""
    held, gate = [], {"hold": False}
    page.on("framenavigated", lambda frame: gate.update(hold=True))
    page.route(
        HELD_WIDGET_MODULE,
        lambda route: held.append(route) if gate["hold"] else route.continue_(),
    )
    return held


def release(page, held):
    page.unroute(HELD_WIDGET_MODULE)
    for route in held:
        route.continue_()
    held.clear()


def revise(page, serve, source, mark):
    """Stamp `source` as a revision whose inline module is new, so the page reloads
    into it, and press Open latest where the page holds the revision back."""
    birth = page.evaluate("performance.timeOrigin")
    stamp_page(serve.page_dir, executable_revision(source, mark), f"Revise: {mark}")
    told(page)
    if page.evaluate("performance.timeOrigin") == birth:
        open_latest(page)


@pytest.mark.parametrize("engine", ENGINES)
def test_a_revision_keeps_a_field_being_typed_in_where_it_stood(request, serve, engine):
    """A field the user types in stands where it stood in the window after a revision
    that reloads the page and adds room above it, with its words and selection: the
    field taking focus back early, so typing goes on, doesn't stop the return to the
    user's place."""
    page = open_page(request.getfixturevalue(engine), live_url(serve(ARRIVAL_PAGE)))
    note = page.locator("#note")
    note.evaluate("el => el.scrollIntoView({block: 'center', behavior: 'instant'})")
    scroll_settled(page)
    note.fill("kept words")
    note.evaluate("el => el.setSelectionRange(2, 6)")
    top = note.evaluate("el => el.getBoundingClientRect().top")
    revise(
        page,
        serve,
        ARRIVAL_PAGE.replace(
            '<section id="above">',
            '<section id="above"><div style="height: 400px"></div>',
        ),
        "room above",
    )
    wait_for_revision(page, 2)
    scroll_settled(page)
    expect(note).to_be_focused()
    assert note.evaluate("el => [el.value, el.selectionStart, el.selectionEnd]") == [
        "kept words",
        2,
        6,
    ]
    assert abs(note.evaluate("el => el.getBoundingClientRect().top") - top) <= 2


def test_a_reload_keeps_the_line_read_by_its_words_where_the_window_narrowed(
    serve, browser
):
    """A reload returns the reader to the line they read by the words on it, not by how
    far down the page they were: a window narrowed while the reload loads wraps every
    paragraph above onto more lines, and the paragraph that led the window leads it
    again."""
    page = open_page(browser, serve(held_back(LONG_PAGE)))
    lead = page.locator("#p30")
    lead.evaluate("el => el.scrollIntoView({block: 'start', behavior: 'instant'})")
    scroll_settled(page)
    top = lead.evaluate("el => el.getBoundingClientRect().top")
    held = []
    page.route(HELD_WIDGET_MODULE, lambda route: held.append(route))
    try:
        page.wait_for_function("navigation.transition === null")
        page.reload(wait_until="commit")
        holding(page, held, 1, "the reload's widget module")
        # Firefox's driver ends a resize on the window's `resize` event, which a
        # document still loading can leave unfired; the load doesn't wait on the module.
        page.wait_for_load_state("load")
        size = page.viewport_size
        page.set_viewport_size({"width": size["width"] // 2, "height": size["height"]})
        release(page, held)
        wait_until_ready(page)
        scroll_settled(page)
    finally:
        release(page, held)
    # A raw offset would land hundreds of pixels away once the paragraphs above wrap
    # onto twice the lines; the words come back within a line of where they stood.
    assert abs(lead.evaluate("el => el.getBoundingClientRect().top") - top) <= 40


@pytest.mark.parametrize("engine", [*ENGINES, "webkit_browser"])
def test_a_reload_keeps_the_place_while_a_comparison_below_takes_its_size(
    request, serve, engine
):
    """The release notes hold a before and after picture, whose panes take their size
    once the page has put the reader back where they were."""
    page = open_page(
        request.getfixturevalue(engine), serve(named_source("release-notes"))
    )
    page.evaluate("scrollTo({top: 300, behavior: 'instant'})")
    scroll_settled(page)
    page.wait_for_function("navigation.transition === null")
    page.reload()
    wait_until_ready(page)
    page.wait_for_function(
        "[...document.querySelectorAll('lf-shot img')].every((img) => img.complete)"
    )
    rendered(page)
    scroll_settled(page)
    assert page.evaluate("scrollY") == pytest.approx(300, abs=2)


@pytest.mark.parametrize("engine", [*ENGINES, "webkit_browser"])
def test_a_reload_keeps_the_place_part_way_down_a_live_sample(request, serve, engine):
    """The window's top edge cuts the sample, so the first line under it names the
    place, and stands where it did only while the sample keeps its height."""
    page = open_page(request.getfixturevalue(engine), serve(SAMPLED_PAGE))
    sample = page.locator("#practice")
    expect(sample).to_have_attribute("data-lf-load-state", "ready")
    sample.evaluate("el => scrollTo({top: el.offsetTop + 200, behavior: 'instant'})")
    scroll_settled(page)
    page.wait_for_function("navigation.transition === null")
    top = sample.evaluate("el => el.getBoundingClientRect().top")
    page.reload()
    wait_until_ready(page)
    expect(sample).to_have_attribute("data-lf-load-state", "ready")
    rendered(page)
    scroll_settled(page)
    assert sample.evaluate("el => el.getBoundingClientRect().top") == pytest.approx(
        top, abs=2
    )


# A page whose margin holds a suggestion's Accept and threads' markers, far enough down
# that the window reads from them: a control stands before and after them in the page,
# so Tab tells where the page's reading place leaves the user.
SUGGESTED = """<lf-suggestion id="sug-refill">
    <lf-old>Refill every feeder each morning.</lf-old>
    <lf-new>Refill a feeder when its camera shows it half-empty.</lf-new>
  </lf-suggestion>"""
FILLER_ABOVE = "".join(f"<p>Earlier note {n}.</p>" for n in range(30))
SAMPLED_PAGE = leaf_page(
    "A live sample",
    "<h1>A live sample</h1>"
    + "".join(f"<p>Opening note {n}.</p>" for n in range(30))
    + """<lf-sample id="practice" label="Practice" window>
  <template id="practice-source" data-sample><h1>Practice page</h1></template>
</lf-sample>"""
    + "".join(f"<p>Closing note {n}.</p>" for n in range(60)),
)
MARGIN_PAGE = leaf_page(
    "Margin controls",
    f"""<h1 id="h">Feeder notes</h1><button id="top-stop">Top</button>{FILLER_ABOVE}
<p id="lead">The camera survey found two dead zones. {SUGGESTED}</p>
<p id="fence">The north fence holds the feeders, and the south fence the baths.</p>
<button id="next-stop">Next</button>{FILLER}""",
)


def margin_page(serve, browser, *anchors):
    """MARGIN_PAGE, live, with a user's thread on each anchor, read from `#lead` at the
    window's top."""
    url = live_url(serve(MARGIN_PAGE))
    for anchor in anchors:
        panel_comment(serve.page_dir, "Why here?", anchor)
    page = open_page(browser, url)
    page.locator("#lead").evaluate(
        "el => el.scrollIntoView({block: 'start', behavior: 'instant'})"
    )
    scroll_settled(page)
    return page


@pytest.mark.parametrize("engine", ENGINES)
@pytest.mark.parametrize("control", ["accept", "marker"])
def test_a_revision_that_reloads_keeps_the_user_on_a_margin_control(
    request, serve, engine, control
):
    """A user on a control the margin draws for a page element stands on it again after
    a revision that reloads the page: a suggestion's Accept, or the marker of the second
    of two threads on passages of one paragraph, which stand in rows of their own."""
    page = margin_page(
        serve,
        request.getfixturevalue(engine),
        {"element": "fence", "quote": "north fence"},
        {"element": "fence", "quote": "south fence"},
    )
    markers = page.locator('[data-lf-margin-for="fence"] .lf-margin-marker')
    if control == "accept":
        on = margin_control(page, suggestion_owner("sug-refill"), "accept")
        on.focus()
    else:
        expect(markers).to_have_count(2)
        markers.first.focus()
        page.keyboard.press("ArrowDown")
        on = markers.nth(1)
    expect(on).to_be_focused()
    revise(page, serve, MARGIN_PAGE, "margin control")
    wait_for_revision(page, 2)
    expect(on).to_be_focused()


@pytest.mark.parametrize("gone", ["target", "folded"])
def test_a_reload_lands_a_user_whose_margin_control_it_no_longer_shows_at_the_reading_place(
    serve, browser, gone
):
    """Where a revision that reloads the page leaves the margin no control to stand the
    user on again, because it removed the control's target or because the control is a
    thread's option behind More, which a reload folds, the user lands where any focus the
    page no longer draws lands: on nothing, with Tab going on from the place they read."""
    page = margin_page(serve, browser, {"element": "sug-refill"})
    row = page.locator('.lf-margin-cluster[data-lf-margin-for="sug-refill"]')
    if gone == "target":
        on = margin_control(page, suggestion_owner("sug-refill"), "accept")
    else:
        row.locator(".lf-margin-more").click()
        on = row.locator('.lf-margin-options [data-lf-margin-entry-key^="reading:"]')
    on.focus()
    expect(on).to_be_focused()
    revise(
        page,
        serve,
        MARGIN_PAGE.replace(SUGGESTED, "") if gone == "target" else MARGIN_PAGE,
        f"margin control {gone}",
    )
    wait_for_revision(page, 2)
    scroll_settled(page)
    assert page.evaluate("document.activeElement === document.body")
    page.keyboard.press("Tab")
    expect(page.locator("#next-stop")).to_be_focused()


@pytest.mark.parametrize("engine", ENGINES)
def test_a_reload_keeps_focus_and_the_caret_in_a_field_the_author_named(
    request, serve, engine
):
    """Focus in a field the author gave an `id` comes back after a reload with the words
    typed there and the words selected in it, so typing goes on where it stopped."""
    page = open_page(request.getfixturevalue(engine), serve(ARRIVAL_PAGE))
    note = page.locator("#note")
    note.fill("kept words")
    note.evaluate("el => el.setSelectionRange(2, 6)")
    expect(note).to_be_focused()
    reload(page)
    expect(note).to_be_focused()
    assert note.evaluate("el => [el.value, el.selectionStart, el.selectionEnd]") == [
        "kept words",
        2,
        6,
    ]


def test_a_reload_keeps_words_selected_in_a_thread_message(serve, browser):
    """Words selected in a message of the open thread's card are selected again after a
    reload, in that message, as words selected on the page are."""
    url = serve(LONG_PAGE)
    root = panel_comment(
        serve.page_dir, "Why here at all?", {"element": "p1", "quote": "Paragraph 1."}
    )
    page = open_page(browser, url)
    page.keyboard.press("t")
    card = page.locator(f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]')
    expect(card).to_be_focused()
    card.locator(f'.lf-msg[data-lf-message="{root}"] .lf-msg-text').evaluate(
        """box => {
          const words = document.createTreeWalker(box, NodeFilter.SHOW_TEXT).nextNode();
          const at = words.data.indexOf('here at');
          getSelection().setBaseAndExtent(words, at, words, at + 'here at'.length);
        }"""
    )
    reload(page)
    expect(card).to_be_visible()
    page.wait_for_function(
        """(root) => {
          const selection = getSelection();
          const turn = selection.anchorNode?.parentElement?.closest('[data-lf-message]');
          return selection.toString() === 'here at'
            && turn?.getAttribute('data-lf-message') === root;
        }""",
        arg=root,
    )


@pytest.mark.parametrize("engine", [*ENGINES, "webkit_browser"])
def test_a_key_pressed_before_a_reload_draws_leaves_the_reader_their_place(
    request, serve, engine
):
    """A key pressed while a reload's page is still blank, before Leaf draws it, acts
    on nothing there, so the reload still returns the reader to the line they read and
    the words they had selected."""
    page = open_page(request.getfixturevalue(engine), serve(LONG_PAGE))
    page.evaluate("""() => {
      const words = document.getElementById('p30');
      words.scrollIntoView({block: 'start'});
      getSelection().setBaseAndExtent(words.firstChild, 0, words.firstChild, 13);
    }""")
    page.wait_for_function("scrollY > 0")
    scroll_settled(page)
    there = page.evaluate("scrollY")
    page.wait_for_function("navigation.transition === null")
    module = []
    page.route("**/leaf.js", lambda route: module.append(route))
    born = page.evaluate("performance.timeOrigin")
    try:
        page.reload(wait_until="commit")
        holding(page, module, 1, "the reloaded document's entry module")
        page.wait_for_function(
            "(born) => performance.timeOrigin !== born"
            " && document.readyState !== 'loading'",
            arg=born,
        )
        page.keyboard.press("Shift")
    finally:
        page.unroute("**/leaf.js")
        for route in module:
            route.continue_()
    wait_until_ready(page)
    scroll_settled(page)
    assert page.evaluate("getSelection().toString()") == "Paragraph 30."
    assert abs(page.evaluate("scrollY") - there) <= 2
    # WebKit says each request the reload cut off from the departing document failed
    # "due to access control checks".
    cut = re.compile(
        r"Fetch API cannot load \S+/api/\S+ due to access control checks\."
    )
    departure = take_browser_errors(page)
    assert all(cut.fullmatch(said(error) or "") for error in departure), departure


@pytest.mark.parametrize("engine", [*ENGINES, "webkit_browser"])
def test_a_reload_yields_to_the_user_s_input_and_not_to_a_page_script_s(
    request, serve, engine
):
    """A page whose script sends `input` as it starts, as a form filling itself in
    does, comes back from a reload where the reader left it. A key they press while
    the page is still arriving keeps the place it took them to."""
    source = LONG_PAGE.replace(
        "</body>",
        """<textarea id="box"></textarea>
<script>
window.sent = 0;
(function send() {
  document.getElementById("box").dispatchEvent(new Event("input", { bubbles: true }));
  window.sent++;
  if (!document.querySelector("[data-lf-presented]")) requestAnimationFrame(send);
})();
</script>
<script src="page/held.js"></script>
</body>""",
    )
    page = open_page(
        request.getfixturevalue(engine), serve(source, page_files={"held.js": ""})
    )
    page.evaluate("document.getElementById('p20').scrollIntoView({block: 'start'})")
    scroll_settled(page)
    there = page.evaluate("scrollY")
    assert there > 0
    at_end = "scrollY + innerHeight >= document.documentElement.scrollHeight - 4"
    for pressed in (False, True):
        with hold_routes(page, "**/held.js") as held:
            with page.expect_navigation(wait_until="commit"):
                page.evaluate("setTimeout(() => location.reload())")
            holding(page, held, 1, "the reloaded page's second script")
            # The arrival is installed before the page's scripts run (page-startup.js);
            # wait for another input the script sends.
            page.wait_for_function("""() => {
              window.sentBefore ??= window.sent;
              return window.sent > window.sentBefore;
            }""")
            if pressed:
                page.keyboard.press("End")
                page.wait_for_function(at_end)
        wait_until_ready(page)
        scroll_settled(page)
        if pressed:
            assert page.evaluate(at_end)
        else:
            assert abs(page.evaluate("scrollY") - there) <= 2


def test_a_step_after_the_user_left_a_pending_return_keeps_their_newer_place(
    browser, serve
):
    """A reload brings an entry back while the page is still on its way, and the user
    moves on there before it lands, then steps Back and Forward: Forward returns them
    where they had moved to, not where the reload would have put them."""
    page = open_page(browser, live_url(serve(held_back(LONG_PAGE))))
    page.evaluate("document.getElementById('p20').scrollIntoView({block: 'start'})")
    page.wait_for_function("navigation.transition === null")
    page.evaluate("location.hash = '#p20'")
    page.wait_for_url(re.compile("#p20$"))
    page.wait_for_function("navigation.transition === null")
    held = hold_the_next_documents_widget(page)
    try:
        with page.expect_navigation(wait_until="commit"):
            page.evaluate("setTimeout(() => location.reload())")
        holding(page, held, 1, "the reloaded document's widget module")
        # The panel mounts in the task that installs the arrival (leaf.js).
        page.wait_for_function("document.querySelector('.lf-floating-panel') !== null")
        page.keyboard.press("End")
        page.wait_for_function(
            "scrollY + innerHeight >= document.body.scrollHeight - 4"
        )
        page.go_back(wait_until="commit")
        page.wait_for_function("location.hash === ''")
        release(page, held)
        wait_until_ready(page)
        page.go_forward(wait_until="commit")
        page.wait_for_function("location.hash === '#p20'")
        wait_until_ready(page)
        scroll_settled(page)
        assert page.evaluate(
            "scrollY + innerHeight >= document.body.scrollHeight - 4"
        ), page.evaluate("[scrollY, innerHeight, document.body.scrollHeight]")
    finally:
        release(page, held)


def new_url_thread(page):
    return page.evaluate("new URL(location.href).searchParams.get('thread')")


def test_hiding_the_page_while_it_arrives_keeps_what_the_arrival_owes(serve, browser):
    """A page hidden while its reload is still arriving writes the record it is
    returning the user to, not a reading of the page it hasn't put back yet, so a
    discard then loses nothing: the words the user had selected come back."""
    page = open_page(browser, serve(held_back(LONG_PAGE)))
    page.evaluate("""() => {
      const text = document.getElementById('p20').firstChild;
      getSelection().setBaseAndExtent(text, 0, text, 'Paragraph 20.'.length);
    }""")
    held = []
    page.route(HELD_WIDGET_MODULE, lambda route: held.append(route))
    try:
        page.wait_for_function("navigation.transition === null")
        page.reload(wait_until="commit")
        holding(page, held, 1, "the reload's widget module")
        # The panel mounts in the task that installs the arrival (leaf.js).
        page.wait_for_function("document.querySelector('.lf-floating-panel') !== null")
        page.evaluate("""() => {
          Object.defineProperty(document, 'visibilityState', {value: 'hidden', configurable: true});
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
        assert checkpoint.selected_words(page)
    finally:
        release(page, held)


@pytest.mark.parametrize("engine", ENGINES)
def test_a_page_shown_again_leaves_no_checkpoint_from_its_hiding(
    request, serve, engine
):
    """A page hidden and shown again, as when the user switches tabs and back, hasn't
    left its entry, so what its hiding kept doesn't come back: after the user reads on,
    clears the words they had typed, steps to a thread and leaves the document, a jump
    back to the entry from another document returns them to where they left it, with
    none of the cleared words in the page's draft."""
    source = LONG_PAGE.replace(
        '<h1 id="t">Long</h1>',
        '<h1 id="t">Long</h1><p><label>Name <input autocomplete="off"></label></p>',
    )
    url = serve(source)
    thread = panel_comment(
        serve.page_dir, "Why here?", {"element": "p40", "quote": "Paragraph 40."}
    )
    page = open_page(request.getfixturevalue(engine), url)
    name = page.get_by_label("Name")
    name.fill("Ada")
    page.evaluate("document.getElementById('p10').scrollIntoView()")
    scroll_settled(page)
    for state in ("hidden", "visible"):
        page.evaluate(
            """(state) => {
              Object.defineProperty(document, 'visibilityState',
                {value: state, configurable: true});
              document.dispatchEvent(new Event('visibilitychange'));
            }""",
            state,
        )
    name.fill("")
    page.evaluate("document.activeElement.blur()")
    page.evaluate("document.getElementById('p25').scrollIntoView()")
    scroll_settled(page)
    at = page.evaluate("scrollY")
    page.keyboard.press("t")
    expect(page.locator(".lf-margin-preview .lf-page-thread")).to_have_attribute(
        "data-lf-thread", thread
    )
    page.wait_for_function("navigation.transition === null")
    page.goto(url + "elsewhere")
    with page.expect_navigation():
        page.evaluate("history.go(-2)")
    wait_until_ready(page)
    scroll_settled(page)
    assert abs(page.evaluate("scrollY") - at) <= 2
    expect(panel_field(page)).to_have_js_property("value", "")


@pytest.mark.parametrize("how", ["push", "replace"])
def test_a_visit_whose_address_moves_while_it_starts_opens_no_stale_thread(
    serve, browser, how
):
    """A visit to a thread's address whose page moves to another address before it
    presents doesn't then open the first thread, or name it in the address again."""
    url = serve(held_back(LONG_PAGE))
    first = panel_comment(
        serve.page_dir, "Why here?", {"element": "p10", "quote": "Paragraph 10."}
    )
    second = panel_comment(
        serve.page_dir, "And here?", {"element": "p40", "quote": "Paragraph 40."}
    )
    page = browser.new_page()
    held = []
    page.route(HELD_WIDGET_MODULE, lambda route: held.append(route))
    try:
        joined = "&" if "?" in url else "?"
        page.goto(f"{url}{joined}thread={first}", wait_until="commit")
        holding(page, held, 1, "the visit's widget module")
        # The panel mounts in the task that installs the arrival (leaf.js).
        page.wait_for_function("document.querySelector('.lf-floating-panel') !== null")
        page.evaluate(f"history.{how}State(null, '', '?thread={second}')")
        release(page, held)
        wait_until_ready(page)
        scroll_settled(page)
        assert new_url_thread(page) == second
        expect(
            page.locator(f'.lf-page-thread[data-lf-thread="{first}"]')
        ).to_have_count(0)
        expect(page.locator(f'{PANEL_THREAD}[data-lf-thread="{first}"]')).to_have_count(
            0
        )
    finally:
        release(page, held)


@pytest.mark.parametrize("engine", [*ENGINES, "webkit_browser"])
@pytest.mark.parametrize("asked", ["user", "version"])
def test_a_reload_keeps_a_tab_panels_place_and_the_tab_the_user_was_on(
    request, serve, engine, asked
):
    """A tab's panel that scrolls in place of the document comes back where the user read
    it to, whether they reload or a version changes the page's script. Focus comes back
    to their tab, showing a ring only where the keyboard had put them there."""
    source = executable_revision(TABS_PAGE, "one")
    page = open_page(request.getfixturevalue(engine), live_url(serve(source)))

    def renew(mark):
        if asked == "user":
            reload(page)
        else:
            stamped = stamp_page(
                serve.page_dir, executable_revision(TABS_PAGE, mark), mark
            )
            wait_for_revision(page, stamped["revision"])
            wait_until_ready(page)
        rendered(page)

    page.get_by_role("tab", name="Second").click()
    assert read_down(page) == [600, "Second", False]
    renew("two")
    assert page.evaluate(READING) == [600, "Second", False]

    page.keyboard.press("ArrowLeft")
    expect(page.get_by_role("tab", name="First")).to_be_focused()
    page.keyboard.press("ArrowRight")
    expect(page.get_by_role("tab", name="Second")).to_be_focused()
    page.wait_for_function(f"() => ({READING})()[0] === 0")
    assert read_down(page) == [600, "Second", True]
    renew("three")
    assert page.evaluate(READING) == [600, "Second", True]


@pytest.mark.parametrize("engine", [*ENGINES, "webkit_browser"])
def test_a_reload_keeps_a_panes_place_and_rings_no_box_around_a_control(
    request, serve, engine
):
    """A pane comes back where the user read it to. A control nothing names takes focus
    again on the user's own reload, unringed as the press left it. A version may have put
    another control in its place, so there the user stands at nothing rather than on the
    pane around it. Safari on a Mac gives a pressed button no focus to take again."""
    held = (
        None if engine == "webkit_browser" and sys.platform == "darwin" else "Refresh"
    )
    source = executable_revision(PANE_PAGE, "one")
    page = open_page(request.getfixturevalue(engine), live_url(serve(source)))
    page.get_by_role("button", name="Refresh").click()
    assert read_down(page) == [600, held, False]
    reload(page)
    rendered(page)
    assert page.evaluate(READING) == [600, held, False]
    stamp_page(serve.page_dir, executable_revision(PANE_PAGE, "two"), "Revise")
    wait_for_revision(page, 2)
    wait_until_ready(page)
    rendered(page)
    assert page.evaluate(READING) == [600, None, False]


@pytest.mark.parametrize("engine", [*ENGINES, "webkit_browser"])
def test_a_reload_keeps_the_place_in_a_block_whose_tab_is_shut(request, serve, engine):
    """A bounded block read down in one tab stands where the user left it when they come
    back to that tab, though a version reloaded the page while they were on another."""
    source = leaf_page(
        "A bounded block in each tab",
        '<h1>Logs</h1><lf-tabs id="views">'
        + "".join(
            f'<lf-tab id="view-{name}" label="{name}">'
            f'<div id="{name}" data-bound="start">{LINES}</div></lf-tab>'
            for name in ("build", "deploy")
        )
        + "</lf-tabs>",
    )
    url = live_url(serve(executable_revision(source, "one")))
    page = open_page(request.getfixturevalue(engine), url)
    build = page.locator("#build")
    build.hover()
    page.mouse.wheel(0, 400)
    page.wait_for_function("() => document.getElementById('build').scrollTop === 400")
    page.get_by_role("tab", name="deploy").click()
    expect(build).to_be_hidden()
    stamp_page(serve.page_dir, executable_revision(source, "two"), "Revise")
    wait_for_revision(page, 2)
    wait_until_ready(page)
    page.get_by_role("tab", name="build").click()
    page.wait_for_function("() => document.getElementById('build').scrollTop === 400")


@pytest.mark.parametrize("ringed", [True, False])
def test_a_version_arriving_while_the_window_is_away_keeps_the_ring_as_it_was(
    window_focus_browser, serve, ringed
):
    """The user is often talking to the agent in another window as its version reloads
    the page, when no engine says whether the focus they left showed."""
    context = window_focus_browser.new_context()
    url = live_url(serve(executable_revision(TABS_PAGE, "one")))
    page = open_page(window_focus_browser, url, context=context)
    page.get_by_role("tab", name="Second").click()
    if ringed:
        page.keyboard.press("ArrowLeft")
        page.keyboard.press("ArrowRight")
    second = page.get_by_role("tab", name="Second")
    expect(second).to_be_focused()
    rendered(page)
    assert second.evaluate("tab => tab.matches(':focus-visible')") is ringed
    let_window_focus_go(page)
    context.new_page().bring_to_front()
    page.wait_for_function("() => !document.hasFocus()")
    stamp_page(serve.page_dir, executable_revision(TABS_PAGE, "two"), "Revise")
    wait_for_revision(page, 2)
    wait_until_ready(page)
    page.bring_to_front()
    expect(second).to_be_focused()
    assert second.evaluate("tab => tab.matches(':focus-visible')") is ringed
