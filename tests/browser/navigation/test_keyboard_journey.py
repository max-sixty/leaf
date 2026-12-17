"""One keyboard journey from end to end: a reply box in a thread open in the panel, the
thread itself, and the command reference opened from it."""

import re

import pytest
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    INLINE_PAGE,
    back_gesture,
    command_reference_rows,
    consume_browser_errors,
    issue,
    leaf_page,
    open_page,
    panel_field,
    panel_settled,
    sending,
    wait_for_check_api,
    with_deck_keys,
    write,
)

from browser.threads import open_panel_thread
from leaf.log import event_log as events_model
from leaf.source.file_bindings import bind_file
from leaf.source.render_probes import rendered

pytestmark = pytest.mark.shifts_unsurveyed

ENGINES = pytest.mark.parametrize(
    "engine", ["browser", "firefox_browser", "webkit_browser"]
)
REFERENCE = ".lf-command-reference"


def journey(
    request, serve, engine, answer="The replica is the cost.", source=INLINE_PAGE
):
    """A page with two threads on its passages, the first open in the panel with the
    user on it, and an answer in it."""
    url = serve(source, anchored=[("p", "bold text"), ("p2", "neighbouring block")])
    roots = [
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": roots[0],
            "revision": 1,
            "text": answer,
        },
    )
    page = open_page(request.getfixturevalue(engine), url)
    view = open_panel_thread(page, roots[0])
    view.focus()
    expect(view).to_be_focused()
    return page, view, roots


def ran(page):
    """Record each command the page says it ran from here on."""
    page.evaluate(
        """() => {
          window.ran = [];
          document.addEventListener('lf-command-invoked', ({detail}) =>
            window.ran.push([detail.id, detail.binding ?? null]));
        }"""
    )


def commands(page):
    return page.evaluate("() => window.ran.splice(0)")


def settlements(serve):
    return [
        (event["kind"], event.get("parent") or event.get("thread"))
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] in ("resolve", "reopen")
    ]


@ENGINES
def test_a_reply_leaves_for_its_thread_whose_keys_then_run(request, serve, engine):
    """Typing in the reply keeps every letter, Escape keeps the words and puts the user
    on the thread with the panel still open, and there Enter, the thread's own letters
    and the page's letters nothing nearer takes each run their command."""
    page, view, _ = journey(request, serve, engine)
    field = panel_field(page)
    resolve = page.locator(".lf-fp-head .lf-resolve")
    ran(page)
    # Resolve names its own presses and the key that resolves the thread from here.
    expect(resolve).to_have_attribute("aria-keyshortcuts", "Enter Space r")

    page.keyboard.press("Enter")
    expect(field).to_be_focused()
    assert commands(page) == [["thread.primary", "Enter"]]
    expect(resolve).to_have_attribute("aria-keyshortcuts", "Enter Space")
    page.keyboard.type("r is for rollback, g?")
    expect(field).to_have_js_property("value", "r is for rollback, g?")
    assert commands(page) == []
    page.keyboard.press("Escape")
    expect(view).to_be_focused()
    expect(resolve).to_have_attribute("aria-keyshortcuts", "Enter Space r")
    expect(field).to_have_js_property("value", "r is for rollback, g?")
    panel_settled(page, view="thread")
    assert commands(page) == [["text.leave", "Escape"]]

    # The page's, through the thread: `t` walks to the next thread and back.
    page.keyboard.press("t")
    expect(view).to_have_count(0)
    page.keyboard.press("Shift+t")
    expect(view).to_be_focused()
    assert commands(page) == [
        ["thread.next", "t"],
        ["thread.previous", "Shift+t"],
    ]

    # The panel's own step, once nothing nearer has one.
    with sending(page, "the resolve"):
        page.keyboard.press("r")
    assert commands(page)[0] == ["thread.resolution.resolve", "r"]
    assert [kind for kind, _ in settlements(serve)] == ["resolve"]


@ENGINES
def test_the_panel_takes_the_escape_the_thread_leaves(request, serve, engine):
    """On the thread, Escape is the panel's: it puts the view away and leaves the user on
    the page."""
    page, _, _ = journey(request, serve, engine)
    ran(page)
    page.keyboard.press("Escape")
    panel_settled(page, open=False)
    assert commands(page) == [["panel.view.close", "Escape"]]


@ENGINES
def test_the_reference_lists_the_thread_first_and_resolves_it(request, serve, engine):
    """`?` on a thread lists the thread's commands first, and Resolve chosen there
    settles that thread."""
    page, _, roots = journey(request, serve, engine)
    page.keyboard.press("?")
    reference = page.locator(REFERENCE)
    expect(reference).to_be_visible()
    expect(reference.locator("h3").first).to_have_text("In a thread")
    thread = command_reference_rows(page, "In a thread")
    listed = thread.locator("[data-lf-command]").evaluate_all(
        "rows => rows.map(row => row.dataset.lfCommand)"
    )
    assert listed[:2] == ["thread.primary", "thread.resolution.resolve"]
    assert {"thread.move", "message.copy", "message.link"} <= set(listed)
    with sending(page, "the resolve"):
        thread.locator('[data-lf-command="thread.resolution.resolve"]').click()
    expect(reference).to_have_count(0)
    assert settlements(serve) == [("resolve", roots[0])]


@ENGINES
def test_a_pick_runs_nothing_on_a_thread_that_changed_under_it(request, serve, engine):
    """Resolve listed for a thread runs only there and only while it is offered. Settled
    while the reference stands over it, the thread no longer offers Resolve, so the pick
    runs nothing and the reference says so. Taken back in another tab, the thread leaves
    the panel and the reference opened on it ends, so nothing is left to pick."""
    page, _, roots = journey(request, serve, engine)
    reference = page.locator(REFERENCE)
    resolve = reference.locator('[data-lf-command="thread.resolution.resolve"]')

    page.keyboard.press("?")
    expect(reference).to_be_visible()
    issue(
        page,
        "ThreadAction",
        {"action": {"kind": "resolve", "thread": roots[0], "resolved": True}},
    )
    expect(page.locator(".lf-fp-head .lf-reopen")).to_have_count(1)
    ran(page)
    resolve.click()
    expect(reference).to_contain_text("That command is no longer available")
    expect(resolve).to_have_count(0)
    assert commands(page) == []
    page.keyboard.press("Escape")
    expect(reference).to_have_count(0)

    page.keyboard.press("t")
    gone = page.locator(f'.lf-fp-view[data-lf-thread="{roots[1]}"]')
    expect(gone).to_be_focused()
    page.keyboard.press("?")
    expect(resolve).to_be_visible()
    append_carried_log_record(
        serve.page_dir, {"kind": "undo", "author": "user", "undoes": roots[1]}
    )
    expect(gone).to_have_count(0)
    expect(reference).to_have_count(0)
    assert settlements(serve) == [("resolve", roots[0])]


def where(page):
    """What stands in front of the user, from the outside in, and where they are."""
    return page.evaluate(
        """() => {
          const field = document.querySelector('.lf-fp-field leaf-text');
          const on = document.activeElement;
          return {
            panel: document.querySelector('.lf-floating-panel').dataset.lfOpen ?? null,
            reference: Boolean(document.querySelector('.lf-command-reference')?.open),
            hint: document.querySelectorAll('.lf-command-reference .lf-preview:popover-open').length > 0,
            on: on?.closest('.lf-command-reference') ? 'reference'
              : on?.closest('.lf-fp-field') ? 'reply'
              : on?.matches('.lf-fp-view') ? 'thread'
              : on === document.body ? 'page' : on?.className,
            words: field?.value ?? null,
          };
        }"""
    )


@ENGINES
@pytest.mark.parametrize("by", ["Escape", "a close request"])
def test_escape_and_a_close_request_take_the_same_steps(request, serve, engine, by):
    """From a preview standing over the reference, opened from a thread holding a draft,
    each press takes one step and the platform's close request takes the same one:
    preview, reference, then the thread's view."""
    page, view, _ = journey(request, serve, engine)
    page.keyboard.press("Enter")
    write(panel_field(page), "Half a thought")

    def step():
        if by == "Escape":
            page.keyboard.press("Escape")
        else:
            back_gesture(page)

    step()
    expect(view).to_be_focused()
    assert where(page) == {
        "panel": "thread",
        "reference": False,
        "hint": False,
        "on": "thread",
        "words": "Half a thought",
    }
    page.keyboard.press("?")
    expect(page.locator(REFERENCE)).to_be_visible()
    page.get_by_role("button", name="Close the command reference").hover()
    page.wait_for_function(
        "() => document.querySelectorAll('.lf-command-reference .lf-preview:popover-open').length"
    )
    seen = [where(page)]
    for _ in range(3):
        step()
        page.wait_for_function(
            """(was) => {
              const shown = document.querySelectorAll('.lf-command-reference .lf-preview:popover-open').length > 0;
              const open = Boolean(document.querySelector('.lf-command-reference')?.open);
              const panel = document.querySelector('.lf-floating-panel').dataset.lfOpen ?? null;
              return shown !== was.hint || open !== was.reference || panel !== was.panel;
            }""",
            arg=seen[-1],
        )
        seen.append(where(page))
    standing = [(each["hint"], each["reference"], each["panel"]) for each in seen]
    assert standing == [
        (True, True, "thread"),
        (False, True, "thread"),
        (False, False, "thread"),
        (False, False, None),
    ]
    assert seen[2]["on"] == "thread"
    assert seen[2]["words"] == "Half a thought"


@ENGINES
def test_a_press_draws_its_result_in_its_own_task(request, serve, engine):
    """What a key does stands in the document before the next task and so before the next
    frame, for a command of the thread, one of the panel's and one only the page's DOM
    offers."""
    page, view, _ = journey(request, serve, engine)
    page.evaluate(
        """() => {
          window.taskEnds = [];
          const channel = new MessageChannel();
          let read = () => null;
          channel.port1.onmessage = () => window.taskEnds.push(read());
          window.readAtTaskEnd = (reading) => { read = reading; };
          window.addEventListener('keydown', () => channel.port2.postMessage(null),
            {capture: true});
        }"""
    )

    def after(key, reading):
        page.evaluate(
            f"() => {{ window.taskEnds = []; window.readAtTaskEnd({reading}); }}"
        )
        page.keyboard.press(key)
        page.wait_for_function("() => window.taskEnds.length")
        return page.evaluate("() => window.taskEnds[0]")

    assert after(
        "Enter", "() => document.activeElement.closest('.lf-fp-field') !== null"
    )
    assert after("Escape", "() => document.activeElement.matches('.lf-fp-view')"), (
        "Escape left the field"
    )
    assert after(
        "?", "() => Boolean(document.querySelector('.lf-command-reference')?.open)"
    )
    assert after(
        "Escape", "() => !document.querySelector('.lf-command-reference')?.open"
    )
    expect(view).to_be_focused()
    assert after(
        "r",
        "() => document.querySelector('.lf-fp-view')?.dataset.lfThread !== "
        f"{view.get_attribute('data-lf-thread')!r}",
    )


@ENGINES
def test_held_repeated_unavailable_and_page_handled_keys(request, serve, engine):
    """A held key runs a command that runs once no second time and keeps the browser's
    own answer from its repeats; a key whose command is unavailable is left to the
    browser and reaches no outer command; and a key a page's listener on the focused
    element already answered runs nothing of Leaf's."""
    page, view, _ = journey(request, serve, engine)
    ran(page)
    send = """([key, repeat, shiftKey = false]) => !document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown',
        {key, repeat, shiftKey, bubbles: true, composed: true, cancelable: true}))"""

    # `.` folds the panel once; its repeats are Leaf's and do nothing.
    assert page.evaluate(send, [".", True]) is True
    assert commands(page) == []
    # `t` walks on each repeat.
    first = view.get_attribute("data-lf-thread")
    assert page.evaluate(send, ["t", True]) is True
    expect(page.locator(".lf-fp-view")).not_to_have_attribute("data-lf-thread", first)
    assert commands(page) == [["thread.next", "t"]]
    page.keyboard.press("Shift+t")
    expect(view).to_be_focused()
    commands(page)

    # Reopen's key on an open thread: no command answers it, and the browser keeps it.
    assert page.evaluate(send, ["r", False, True]) is False
    assert commands(page) == []

    # A key the thread's own element heard first and prevented.
    page.evaluate(
        """() => document.activeElement.addEventListener('keydown', (event) => {
          if (event.key === 'r') event.preventDefault();
        }, {once: true})"""
    )
    page.keyboard.press("r")
    assert commands(page) == []
    assert settlements(serve) == []


TABS = 40


def tab_strips(count):
    return leaf_page(
        "Many tab strips",
        "<h1>Many tab strips</h1>"
        + "".join(
            f'<lf-tabs id="tabs-{n}">'
            + "".join(
                f'<lf-tab id="s{n}-{part}" label="Part {part}"><p id="p{n}-{part}">'
                f"Strip {n}, part {part}.</p></lf-tab>"
                for part in range(3)
            )
            + "</lf-tabs>"
            for n in range(count)
        ),
    )


MANY_TABS = tab_strips(TABS)


POPUP = """() => {
  window.popup = true;
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !window.popup) return;
    event.preventDefault();
    window.popup = false;
  });
}"""


@ENGINES
@pytest.mark.parametrize("watchers", [True, False], ids=["watchers", "no watchers"])
def test_a_widget_s_keys_run_beside_the_page_s_where_the_user_is_in_it(
    request, serve, engine, watchers
):
    """On a tab, the strip's arrows step its tabs, the page's letters run, and Escape
    lets go of the tab, unless a popup of the page's hears it first. A browser with close
    watchers gives the popup Escape whenever its listener on the window was added; one
    without them, as Safari before 27.3, only where it was added before Leaf's, which
    comes as the user reaches the tab."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(MANY_TABS),
        init_script=None if watchers else "delete window.CloseWatcher",
    )
    if not watchers:
        page.evaluate(POPUP)
    ran(page)
    strip = page.locator("#tabs-0")
    tabs = strip.get_by_role("tab")
    tabs.first.click()
    page.keyboard.press("ArrowRight")
    expect(tabs.nth(1)).to_be_focused()
    expect(strip.locator("#p0-1")).to_be_visible()
    page.keyboard.press("t")
    assert commands(page) == [["tab.next", "ArrowRight"], ["thread.next", "t"]]
    # The strip names the keys that run there, and another names none.
    expect(strip.get_by_role("tablist")).to_have_attribute(
        "aria-keyshortcuts", "ArrowLeft ArrowRight Home End"
    )
    expect(page.locator("#tabs-1").get_by_role("tablist")).not_to_have_attribute(
        "aria-keyshortcuts", re.compile(".")
    )

    if watchers:
        page.evaluate(POPUP)
    page.keyboard.press("Escape")
    expect(tabs.nth(1)).to_be_focused()
    assert page.evaluate("() => window.popup") is False
    page.keyboard.press("Escape")
    expect(tabs.nth(1)).not_to_be_focused()
    # A close request names no key: it may come from Escape or the back gesture.
    assert commands(page) == [["navigation.page", None]]


@ENGINES
def test_a_widget_in_the_thread_s_message_answers_there(request, serve, engine):
    """In a widget an answer holds, the widget's keys come first, then the thread's, then
    the page's, though the message is drawn by a root of its own."""
    page, view, _ = journey(
        request,
        serve,
        engine,
        answer='<lf-tabs id="said">\n<lf-tab id="said-a" label="Cost">A replica.</lf-tab>'
        '\n<lf-tab id="said-b" label="Gain">Revocation.</lf-tab>\n</lf-tabs>',
    )
    ran(page)
    tabs = view.get_by_role("tab")
    tabs.first.click()
    page.keyboard.press("ArrowRight")
    expect(tabs.nth(1)).to_be_focused()
    assert commands(page) == [["tab.next", "ArrowRight"]]
    page.keyboard.press("?")
    sections = page.locator(f"{REFERENCE} h3")
    expect(sections.first).to_have_text("On a tab")
    assert sections.all_text_contents()[:3] == [
        "On a tab",
        "In a thread",
        "On this page",
    ]
    page.keyboard.press("Escape")
    expect(tabs.nth(1)).to_be_focused()
    with sending(page, "the resolve"):
        page.keyboard.press("r")
    assert [kind for kind, _ in settlements(serve)] == ["resolve"]


@ENGINES
def test_p_on_the_panel_s_thread_shows_it_on_the_page(request, serve, engine):
    """`p` presses the Show on page the panel draws on its thread's head, from the
    panel's own reading of that head, and the thread then shows on the page."""
    page, _, _ = journey(request, serve, engine)
    ran(page)
    page.keyboard.press("p")
    assert commands(page) == [["thread.move", "p"]]
    expect(page.locator(".lf-margin-preview")).to_be_visible()


@ENGINES
def test_a_question_s_digits_answer_it_from_its_thread(request, serve, engine):
    """A question an answer asks takes its digits wherever the user is in its thread,
    the thread itself included, since they stand at the question there."""
    page, view, _ = journey(
        request,
        serve,
        engine,
        answer='<lf-group id="ask" label="Use this answer?">\n'
        '<h3 id="ask-h">Use this answer?</h3><lf-options id="choice">'
        '<lf-option id="now">Now</lf-option><lf-option id="later">Later</lf-option>'
        "</lf-options></lf-group>",
    )
    ran(page)
    page.keyboard.press("2")
    expect(view.locator("#later")).to_have_attribute("selected", "")
    assert [binding for _, binding in commands(page)] == ["2"]


def test_a_focus_move_redraws_the_scopes_it_enters_and_leaves(browser, serve):
    """Moving between two of a page's forty tab strips reports the strip entered and
    redraws the two strips, and does no more work than the same move on a page of eight:
    no other strip reports or draws, and neither does the page's root."""

    def moved(count):
        page = open_page(browser, serve(tab_strips(count)))
        page.locator("#tabs-3").get_by_role("tab").first.click()
        session = page.context.new_cdp_session(page)
        session.send("Profiler.enable")
        session.send(
            "Profiler.startPreciseCoverage", {"callCount": True, "detailed": True}
        )
        session.send("Profiler.takePreciseCoverage")
        page.evaluate(
            """() => document.querySelector('#tabs-7 [role=tab]')
              .focus({preventScroll: true})"""
        )
        counted = {}
        for script in session.send("Profiler.takePreciseCoverage")["result"]:
            module = script["url"].split("/")[-1].split("?")[0]
            for function in script["functions"]:
                if function["ranges"][0]["count"]:
                    name = f"{module}:{function['functionName']}"
                    counted[name] = (
                        counted.get(name, 0) + function["ranges"][0]["count"]
                    )
        page.close()
        return counted

    few, many = moved(8), moved(TABS)
    # Each change to what reports asks every reporter standing for its report again,
    # the chrome's own among them, and the strips entered and left draw again, for the
    # tab focused and for the keys it now names.
    for name in ["key-scopes.js:report", "key-scopes.js:view", "lf-tabs.js:strip"]:
        assert many[name] == few[name], (name, few[name], many[name])
    assert many["lf-tabs.js:strip"] <= 4
    assert "document-root.js:view" not in many


def lists(page, prefix):
    """Whether `?` would list a command whose id starts with `prefix` from where the user
    is now."""
    return wait_for_check_api(
        page,
        """(api, prefix) => api.keyReading(api.readAtom).reading.commands
          .some(({at}) => at.command.startsWith(prefix))""",
        prefix,
    )


def test_a_file_tree_s_keys_stand_while_the_user_is_on_a_row(browser, serve, tmp_path):
    """On a row of a file tree, `?` lists the press a row answers and the tree's arrows;
    in its search, where a letter typed on a row takes the user, it lists neither."""
    (tmp_path / "values.yaml").write_text("replicas: 3\n")
    url = serve(
        leaf_page(
            "Files",
            '<h1>Files</h1><lf-file-tree id="files" for="config"></lf-file-tree>'
            '<lf-file-editor id="config" binding="values"></lf-file-editor>',
        ),
        packages=["file-editor", "file-tree"],
    )
    bind_file(serve.page_dir, "values", tmp_path / "values.yaml")
    page = open_page(browser, live_url(url))
    tree = page.locator("lf-file-tree")
    tree.get_by_role("treeitem", name="values.yaml").focus()
    lists(page, "files.open")
    lists(page, "files.walk")
    # The browser and Trees answer them, so `?` lists them for their keys alone.
    assert page.evaluate(
        """async () => {
          const {keyReading, readAtom} = await window.__lfCheckApi();
          return keyReading(readAtom).reading.commands
            .filter(({at}) => at.command.startsWith('files.'))
            .map(({runs}) => runs);
        }"""
    ) == [False, False]
    page.keyboard.press("v")
    expect(tree.locator("input")).to_be_focused()
    wait_for_check_api(
        page,
        """(api) => !api.keyReading(api.readAtom).reading.commands
          .some(({at}) => at.command.startsWith('files.'))""",
    )


@ENGINES
def test_a_key_in_leaf_s_chrome_is_leaf_s_before_a_page_listener(
    request, serve, engine
):
    """A page's listener on `body` hears a key aimed at the page's own content before
    Leaf does, and one it prevents runs nothing of Leaf's. The chrome stands inside
    `body` too, but a key pressed in it is Leaf's first: Leaf's command for it runs, and
    no listener of the page's hears a key Leaf ran there, neither the one on `body` nor a
    slide deck's on the document, which would act on the key whether or not Leaf had."""
    page, view, _ = journey(request, serve, engine, source=with_deck_keys(INLINE_PAGE))
    ran(page)
    page.evaluate(
        """() => {
          window.deckHeard = [];
          window.bodyHeard = [];
          document.body.addEventListener('keydown', (event) => {
            window.bodyHeard.push(event.key);
            event.preventDefault();
          });
        }"""
    )
    first = view.get_attribute("data-lf-thread")
    page.keyboard.press("t")
    expect(page.locator(".lf-fp-view")).not_to_have_attribute("data-lf-thread", first)
    assert commands(page) == [["thread.next", "t"]]
    assert page.evaluate("() => [window.bodyHeard, window.deckHeard]") == [[], []]

    page.evaluate("() => document.activeElement.blur()")
    page.keyboard.press("t")
    rendered(page)
    assert page.evaluate("() => [window.bodyHeard, window.deckHeard]") == [["t"], ["t"]]
    assert commands(page) == []


ESCAPE_PAGE = leaf_page(
    "Escape's order",
    """<h1 id="top">Escape's order</h1>
<p id="p">A paragraph to select, with <strong>a few words</strong> in it.</p>
<p><button id="control" type="button">A control of the page's</button>
<input id="find" type="search" aria-label="Find on this page"></p>""",
)

# What stands, from the outside in, and where the user is.
STANDING = """() => ({
  panel: document.querySelector('.lf-floating-panel').dataset.lfOpen ?? null,
  draw: document.documentElement.hasAttribute('data-lf-draw-mode'),
  selected: !getSelection().isCollapsed,
  on: document.activeElement === document.body
    ? 'page' : document.activeElement?.id || document.activeElement?.className,
  words: document.getElementById('find').value,
})"""


def escape_page(request, serve, engine):
    page = open_page(request.getfixturevalue(engine), serve(ESCAPE_PAGE))
    ran(page)
    return page


def threads_open(page):
    """Open Threads through its door, as `g T` does, and wait for it to stand."""
    page.keyboard.press("g")
    page.keyboard.press("Shift+t")
    panel_settled(page, view="threads")


def escape(page, was):
    """Press Escape and return what stands once it has changed from `was`."""
    page.keyboard.press("Escape")
    page.wait_for_function(
        f"(was) => JSON.stringify(({STANDING})()) !== JSON.stringify(was)", arg=was
    )
    return page.evaluate(STANDING)


@ENGINES
def test_escape_closes_the_panel_before_letting_go_of_a_page_control(
    request, serve, engine
):
    """A page control held with the panel open: Escape puts the panel's view away and
    leaves the user on the control, and the next Escape lets go of it."""
    page = escape_page(request, serve, engine)
    threads_open(page)
    page.locator("#control").focus()
    was = page.evaluate(STANDING)
    assert (was["panel"], was["on"]) == ("threads", "control")
    was = escape(page, was)
    assert (was["panel"], was["on"]) == (None, "control")
    was = escape(page, was)
    assert (was["panel"], was["on"]) == (None, "page")
    assert [command for command, _ in commands(page)] == [
        "navigation.go-to.open",
        "navigation.panel.threads",
        "panel.view.close",
        "navigation.release",
    ]


@ENGINES
def test_escape_in_a_page_search_box_takes_one_step_a_press(request, serve, engine):
    """A page search box holding words: where the browser clears the box on Escape, the
    first Escape is the browser's, leaving the user in it, and the next lets go of the
    box. WebKit leaves the words, so there the first lets go, words and all."""
    page = escape_page(request, serve, engine)
    box = page.locator("#find")
    box.focus()
    page.keyboard.type("words")
    was = page.evaluate(STANDING)
    assert (was["on"], was["words"]) == ("find", "words")
    was = escape(page, was)
    if engine == "webkit_browser":
        assert (was["on"], was["words"]) == ("page", "words")
    else:
        assert (was["on"], was["words"]) == ("find", "")
        # Chromium clears the box with an `input` and no `beforeinput`, which the words
        # watch reads as words gone under no edit; Firefox says the key replaced them.
        if engine == "browser":
            consume_browser_errors(
                page, {"code": "words-left-screen", "words": "words"}
            )
        was = escape(page, was)
        assert (was["on"], was["words"]) == ("page", "")
    assert commands(page) == [["navigation.release", None]]


@ENGINES
def test_escape_clears_a_selection_before_the_panel_beside_it(request, serve, engine):
    """A selection standing with the panel open, the user on the page: Escape takes the
    selection off first, as the nearer of the two, then puts the panel's view away."""
    page = escape_page(request, serve, engine)
    threads_open(page)
    # Words selected on the page as a keyboard user's caret selects them, with the user
    # on the page and Threads still open, which a press on the page would put away. A
    # caret's selection is heard before the next key; one a script writes is heard only
    # at the `selectionchange` a task later (native-selection.ts), so wait for it.
    page.evaluate(
        """async () => {
          document.activeElement?.blur();
          const heard = new Promise((resolve) =>
            document.addEventListener('selectionchange', resolve, {once: true}));
          getSelection().selectAllChildren(document.getElementById('p'));
          await heard;
        }"""
    )
    was = page.evaluate(STANDING)
    assert (was["panel"], was["selected"]) == ("threads", True)
    was = escape(page, was)
    assert (was["panel"], was["selected"]) == ("threads", False)
    was = escape(page, was)
    assert (was["panel"], was["selected"]) == (None, False)


@ENGINES
def test_escape_closes_the_panel_before_draw_mode(request, serve, engine):
    """Draw mode with the panel open: Escape puts the panel's view away first, then
    leaves Draw mode."""
    page = escape_page(request, serve, engine)
    page.keyboard.press("w")
    page.wait_for_function(
        "() => document.documentElement.hasAttribute('data-lf-draw-mode')"
    )
    page.locator(".lf-fp-leaf").click()
    panel_settled(page, view="menu")
    was = page.evaluate(STANDING)
    assert was["draw"] and was["panel"] == "menu"
    was = escape(page, was)
    assert was["draw"] and was["panel"] is None
    was = escape(page, was)
    assert not was["draw"] and was["panel"] is None


@ENGINES
def test_a_page_popup_closes_before_leaf_lets_go_of_its_control(request, serve, engine):
    """A popup of the page's on a control, which hears Escape on the window and keeps
    focus on the control: the first Escape closes the popup alone, and the next lets go
    of the control."""
    page = escape_page(request, serve, engine)
    page.locator("#control").focus()
    page.evaluate(POPUP)
    page.keyboard.press("Escape")
    page.wait_for_function("() => window.popup === false")
    assert page.evaluate(STANDING)["on"] == "control"
    assert commands(page) == []
    was = escape(page, page.evaluate(STANDING))
    assert was["on"] == "page"
    assert commands(page) == [["navigation.release", None]]
