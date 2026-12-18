"""The surfaces that name keys, the command reference and ARIA, and the passing words
the panel says: every key a surface names is one that works, every key the runtime
binds is named somewhere, news keeps its order, and a page at rest repaints nothing."""

import re
from urllib.parse import urlsplit

import pytest
from in_page import keyboard
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import live_url, serve_questions
from render_cases_navigation import NOTED_PAGE
from render_harness import (
    expect_open_threads,
    expect_panel_says,
    open_page,
    page_comment,
    panel_field,
    stamp_page,
    told,
    wait_for_revision,
)

from browser.navigation import expect_walk_position
from browser.threads import open_panel_thread
from leaf.source.render_probes import rendered, wait_until_ready
from leaf_dev.browser import PANEL_THREAD

pytestmark = pytest.mark.shifts_unsurveyed


def test_overlapping_identical_live_announcements_are_fresh_changes(browser, serve):
    """Even overlapping identical words give the polite region two arrivals."""
    page = open_page(browser, serve(NOTED_PAGE))
    page.locator(".lf-fp-leaf").focus()
    page.evaluate(
        """async () => {
          window.__lfLiveNode = document.querySelector('.lf-live');
          window.__lfLiveFocus = document.activeElement;
          window.__lfRepeatedAnnouncements = [];
          new MutationObserver(() => {
            const words = document.querySelector('.lf-live').textContent;
            if (words) window.__lfRepeatedAnnouncements.push(words);
          }).observe(document.querySelector('.lf-live'), {
            childList: true,
            subtree: true,
          });
          const announce = (words) =>
            window.dispatchEvent(new CustomEvent('lf-announce', {detail: words}));
          announce('Same update');
          announce('Same update');
        }"""
    )
    page.wait_for_function(
        "() => window.__lfRepeatedAnnouncements.filter("
        "words => words === 'Same update').length === 2"
    )
    assert page.evaluate(
        """() => document.querySelector('.lf-live') === window.__lfLiveNode
          && document.activeElement === window.__lfLiveFocus"""
    )


def test_registered_shortcuts_are_exposed_to_assistive_technology(browser, serve):
    """A control names to assistive technology the keys that run it from where the user
    is, as `?` shows them, and a control the user isn't on names none."""
    page = open_page(browser, serve_questions(serve))

    expect(page_comment(page)).to_have_attribute(
        "aria-keyshortcuts",
        "Enter Meta+Enter Control+Enter Meta+Shift+s Control+Shift+s",
    )
    page.keyboard.press("Escape")
    # A box names the keys it answers while the user is in it, where they run.
    another = page.locator("#live-question .lf-another leaf-text")
    expect(another).not_to_have_attribute("aria-keyshortcuts", re.compile(""))
    another.focus()
    expect(another).to_have_attribute(
        "aria-keyshortcuts", "Enter Meta+Enter Control+Enter"
    )
    page.keyboard.press("Escape")
    expect(another).not_to_be_focused()

    # On an option's mark, its walk, its press and the digit that picks it. In the
    # command reference the user is on none of them, so the mark names none.
    mark = page.locator("#live-question .lf-pick").first
    mark.focus()
    expect(mark).to_have_attribute(
        "aria-keyshortcuts", "ArrowUp ArrowDown Home End Space 1"
    )

    page.keyboard.press("?")
    expect(mark).not_to_have_attribute("aria-keyshortcuts", re.compile(""))
    expect(
        page.locator(
            ".lf-command-reference [role=option]",
            has_text="Next On Me",
        ).locator("kbd")
    ).to_have_text("m")
    expect(
        page.locator(
            ".lf-command-reference [role=option]",
            has_text="Previous On Me",
        ).locator("kbd")
    ).to_have_text("M")
    expect(
        page.get_by_role("button", name="Close the command reference")
    ).to_have_attribute("aria-keyshortcuts", "Escape")
    page.keyboard.press("Escape")


def test_a_key_the_runtime_binds_is_a_key_some_surface_names(browser, serve):
    """A key Leaf binds is named where the keyboard's words are shown, the command
    reference, with the words of its row; a row that presses nothing, as F7 is the
    browser's caret browsing, is listed for its key alone. A row the browser answers too
    runs and leaves the browser its own answer, as the versions menu's Tab closes it
    before the browser moves focus past its door. A binding written in a spelling the
    keyboard would read as another key is refused where it is reported
    (key-reading.ts, `checkedScope`)."""
    page = open_page(browser, serve(NOTED_PAGE))
    page.keyboard.press("?")
    expect(page.locator(".lf-command-reference")).to_contain_text("Page down")
    expect(page.locator(".lf-command-reference")).to_contain_text("Page up")
    expect(page.locator(".lf-command-reference")).to_contain_text("Caret browsing")
    page.keyboard.press("Escape")

    keyboard.lend_to_window(page)
    page.evaluate(
        """() => {
          const owner = document.createElement('div');
          owner.id = 'native-companion';
          owner.tabIndex = -1;
          // In view, where a key acts at the control it is pressed on.
          owner.style.cssText = 'position:fixed;top:0;left:0;width:20px;height:20px';
          document.body.append(owner);
          window.native = {ran: 0, prevented: null};
          window.__lfKeys(owner, { title: 'A native companion', rows: [
            { command: 'test.native-companion', keys: ['F2'],
              title: 'Run before the browser', native: true,
              run: () => { window.native.ran += 1; } },
          ] });
          owner.focus();
        }"""
    )
    page.locator("#native-companion").evaluate(
        """owner => {
          const event = new KeyboardEvent(
            'keydown', {key: 'F2', bubbles: true, cancelable: true}
          );
          owner.dispatchEvent(event);
          window.native.prevented = event.defaultPrevented;
        }"""
    )
    page.wait_for_function("() => window.native.ran > 0")
    assert page.evaluate("() => window.native") == {"ran": 1, "prevented": False}


def test_a_coarse_pointer_keeps_useful_status_without_keyboard_hints(browser, serve):
    """A phone names no keys but keeps passing words and the walk's position, and the
    page's room stays whole: question hints still find what the page shows.

    A text field's placeholder is the same advert as a key's chip: the page's box said
    "Comment on the page c" and a thread's box "Reply c" to a phone. Whether a surface
    advertises keys is one reading (`advertisesKeys`), asked for the key that enters a box
    as well as the one that sends it."""
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True
    )
    page = open_page(browser, serve_questions(serve, comments=2), context=context)
    assert page.evaluate("() => matchMedia('(pointer: coarse)').matches"), (
        "the touch fixture never reached Leaf's coarse-pointer rules"
    )
    # Rich placeholders retain an empty badge; only a painted key advertises a press.
    badge = page.locator(".lf-fp-field .lf-key-badge:visible")
    expect(badge).to_have_count(0)

    page.evaluate(
        """async () => {
              (await window.__lfCheckApi()).notice('Saved');
              dispatchEvent(new Event('resize'));
            }"""
    )
    # The notice's words stay, and the field's end keeps its clickable external control
    # without a key badge; a mode's duplicate Close [esc] hint still stays hidden.
    expect(panel_field(page)).to_have_attribute("placeholder", "Saved · Next On Me")
    press = page.locator(".lf-fp-field .lf-compose-press")
    expect(press.locator(".lf-compose-press-word")).to_have_text("Next On Me")
    expect(press.locator("kbd")).to_have_count(0)
    expect(badge).to_have_count(0)

    # Tapping a text input on a phone clears the field-end control until focus leaves it.
    add_option = page.locator("#live-question leaf-text")
    add_option.tap()
    expect(add_option).to_be_focused()
    expect(press).to_have_count(0)
    page.locator("h1").tap()
    expect(press.locator(".lf-compose-press-word")).to_have_text("Next On Me")
    expect(press.locator("kbd")).to_have_count(0)

    # And the page is still whole underneath. Everything that asks how far down the
    # page reaches asks it of the chrome's box, and one with no box answers 0 — the top
    # of the window — which reads as "all of it is covered". Question hints and the search's
    # own highlight are drawn for boxes above that answer, so a tablet got `s` naming
    # nothing and `/` painting no match, with the page itself intact and nothing on
    # screen saying why.
    page.keyboard.press("s")
    expect(page.locator(".lf-select-mode-hint").first).to_be_visible()
    expect(press).to_have_count(0)
    page.keyboard.press("Escape")

    page.keyboard.press("m")
    expect_walk_position(page, "1 of 4 waiting on me")

    expect(page_comment(page)).not_to_have_attribute("placeholder", re.compile(r" c$"))
    expect(badge).to_have_count(0)
    thread = page.evaluate(
        """async () => {
          const {readThreads} = await window.__lfThreadsApi();
          const {readAtom} = await window.__lfWidgetApi();
          return readThreads(readAtom).threads[0].id;
        }"""
    )
    open_panel_thread(page, thread)
    reply = panel_field(page)
    expect(reply).to_have_attribute("name", "reply")
    expect(reply).not_to_have_attribute("placeholder", re.compile(r" c$"))
    reply.focus()
    expect(reply).not_to_have_attribute("placeholder", re.compile(r" c$"))
    expect(badge).to_have_count(0)


def test_blurring_the_page_removes_live_key_hints_and_restores_them_on_focus(
    browser, serve
):
    """When focus leaves a Leaf document (such as clicking into another pane beside an
    embedded page), live key hints disappear because those keys no longer reach the page,
    without shifting layout or reshuffling menu groups, and return when focus comes back."""
    leaf_url = serve_questions(serve, anchored=[("refill-now", "camera says so")])
    origin = f"{urlsplit(leaf_url).scheme}://{urlsplit(leaf_url).netloc}"
    page = browser.new_page(viewport={"width": 1600, "height": 900})
    page.route(
        f"{origin}/__two_pane__",
        lambda route: route.fulfill(
            content_type="text/html",
            body=f"""<!doctype html>
<html>
<head>
<style>
  html {{ margin: 0; height: 100%; }}
  body {{ margin: 0; height: 100%; width: 100%; display: flex; }}
  #left {{ width: 280px; flex: none; padding: 16px; }}
  #right {{ flex: 1; min-width: 0; border: 0; height: 100%; }}
</style>
</head>
<body>
  <div id="left"><input id="chat" placeholder="Chat" autofocus></div>
  <iframe id="right" src="{leaf_url}"></iframe>
</body>
</html>""",
        ),
    )
    page.goto(f"{origin}/__two_pane__")
    chat = page.locator("#chat")
    frame = page.frame_locator("#right")
    leaf = page.locator("#right").element_handle().content_frame()
    wait_until_ready(leaf)

    # Focus starts outside the embedded Leaf document: no live key hints show, while the
    # external Next On Me pointer control stays clickable without its key badge.
    chat.click()
    leaf.wait_for_function("() => !document.hasFocus()")
    expect(
        frame.locator(".lf-fp-field .lf-compose-press .lf-compose-press-word")
    ).to_have_text("Next On Me")
    expect(frame.locator(".lf-fp-field .lf-key-badge:visible")).to_have_count(0)

    # Focusing the Leaf document restores `Next On Me [m]`, card `Reply… [c]`, and option digits.
    frame.locator("h1").click()
    leaf.wait_for_function("() => document.hasFocus()")
    expect(frame.locator(".lf-fp-field .lf-compose-press kbd")).to_have_text("m")

    page.keyboard.press("t")
    card = frame.locator(".lf-margin-preview").first
    expect(card).to_be_visible()
    expect(card.locator(".lf-compose-placeholder > .lf-key-badge")).to_have_text("c")
    before = leaf.evaluate(
        """() => {
          const panel = document.querySelector('.lf-fp-row').getBoundingClientRect();
          const card = document.querySelector('.lf-margin-preview').getBoundingClientRect();
          const reply = document.querySelector('.lf-margin-preview leaf-text').getBoundingClientRect();
          return [panel.top, panel.height, card.top, card.height, reply.top, reply.height];
        }"""
    )

    # Blurring into the left pane removes key badges (`[m]` and card `[c]`) with zero
    # shift while keeping the clickable Next On Me button visible, and dims the resting
    # floating panel's leaf (full again when open).
    chat.click()
    leaf.wait_for_function("() => !document.hasFocus()")
    panel = frame.locator(".lf-floating-panel")
    mark = panel.locator(".lf-fp-leaf > svg")
    expect(panel).to_have_attribute("data-lf-unfocused", "")
    expect(mark).to_have_css("opacity", "0.7")
    expect(
        frame.locator(".lf-fp-field .lf-compose-press .lf-compose-press-word")
    ).to_have_text("Next On Me")
    expect(frame.locator(".lf-fp-field .lf-compose-press kbd")).to_have_count(0)
    expect(card.locator(".lf-key-badge:visible")).to_have_count(0)
    expect(card.locator("leaf-text")).to_have_attribute("placeholder", "Reply…")
    after = leaf.evaluate(
        """() => {
          const panel = document.querySelector('.lf-fp-row').getBoundingClientRect();
          const card = document.querySelector('.lf-margin-preview').getBoundingClientRect();
          const reply = document.querySelector('.lf-margin-preview leaf-text').getBoundingClientRect();
          return [panel.top, panel.height, card.top, card.height, reply.top, reply.height];
        }"""
    )
    assert after == before, f"blur shifted geometry: {before} -> {after}"

    # Caret inside a reply box clears the field-end press; clicking into the sibling pane
    # moves focus out of the reply box and leaves Next On Me clickable without its key cap.
    card.locator("leaf-text").click()
    expect(panel).not_to_have_attribute("data-lf-unfocused", "")
    expect(mark).to_have_css("opacity", "1")
    expect(card.locator(".lf-compose-placeholder > .lf-key-badge")).to_be_visible()
    expect(frame.locator(".lf-fp-field .lf-compose-press")).to_have_count(0)
    chat.click()
    leaf.wait_for_function("() => !document.hasFocus()")
    expect(card.locator(".lf-key-badge:visible")).to_have_count(0)
    expect(
        frame.locator(".lf-fp-field .lf-compose-press .lf-compose-press-word")
    ).to_have_text("Next On Me")
    expect(frame.locator(".lf-fp-field .lf-compose-press kbd")).to_have_count(0)

    # An option's digit hides on blur and returns on focus.
    frame.locator("h1").click()
    page.keyboard.press("m")
    option_badges = frame.locator(
        "#live-question lf-option .lf-key-badge[data-lf-key-for]:visible"
    )
    expect(option_badges.first).to_be_visible()
    chat.click()
    leaf.wait_for_function("() => !document.hasFocus()")
    expect(option_badges).to_have_count(0)
    frame.locator("#live-question .lf-pick").first.click()
    leaf.wait_for_function("() => document.hasFocus()")
    expect(option_badges.first).to_be_visible()

    # Armed Go-to disarms on blur.
    frame.locator("h1").click()
    page.keyboard.press("g")
    expect(frame.locator(".lf-go-to-hints .lf-key-hint").first).to_be_visible()
    chat.click()
    leaf.wait_for_function("() => !document.hasFocus()")
    expect(frame.locator(".lf-go-to-hints .lf-key-hint")).to_have_count(0)

    # Select mode (`s`) stays open across blur while hiding its hint chips and `Close [esc]`,
    # and restores both when focus returns.
    frame.locator("h1").click()
    page.keyboard.press("s")
    expect(frame.locator(".lf-select-mode-hint").first).to_be_visible()
    expect(frame.locator(".lf-fp-field .lf-compose-press kbd")).to_have_text("esc")
    chat.click()
    leaf.wait_for_function("() => !document.hasFocus()")
    expect(frame.locator(".lf-select-mode-hint")).to_have_count(0)
    expect(frame.locator(".lf-fp-field .lf-compose-press")).to_have_count(0)
    frame.locator(".lf-fp-mode").click()
    leaf.wait_for_function("() => document.hasFocus()")
    expect(frame.locator(".lf-select-mode-hint").first).to_be_visible()
    expect(frame.locator(".lf-fp-field .lf-compose-press kbd")).to_have_text("esc")
    page.keyboard.press("Escape")
    expect(frame.locator(".lf-select-mode-hint")).to_have_count(0)

    # Open panel thread reply box keeps its "Reply…" prompt on blur without `[c]`,
    # and restores `[c]` when focus returns.
    thread_id = leaf.evaluate(
        """async () => {
          const {readThreads} = await window.__lfThreadsApi();
          const {readAtom} = await window.__lfWidgetApi();
          return readThreads(readAtom).threads[0].id;
        }"""
    )
    open_panel_thread(leaf, thread_id)
    page.keyboard.press("Escape")
    panel_reply = frame.locator('.lf-fp-field leaf-text[name="reply"]')
    expect(panel_reply).to_have_attribute("placeholder", re.compile(r"Reply… c$"))
    chat.click()
    leaf.wait_for_function("() => !document.hasFocus()")
    expect(panel_reply).to_have_attribute("placeholder", "Reply…")
    expect(frame.locator(".lf-fp-field .lf-key-badge:visible")).to_have_count(0)
    frame.locator(PANEL_THREAD).click()
    leaf.wait_for_function("() => document.hasFocus()")
    expect(panel_reply).to_have_attribute("placeholder", re.compile(r"Reply… c$"))
    page.keyboard.press("Escape")

    # Hovering a control while blurred shows its preview without key chips.
    chat.click()
    leaf.wait_for_function("() => !document.hasFocus()")
    leaf_btn = frame.locator(".lf-fp-leaf")
    leaf_btn.hover()
    preview = frame.locator(".lf-preview:popover-open")
    expect(preview).to_be_visible()
    expect(preview.locator("kbd.lf-key-badge")).to_have_count(0)

    # Menu shortcuts hide on blur without reshuffling rows between groups.
    leaf_btn.click()
    frame.locator(".lf-fp-tab").first.click()
    menu = frame.locator(".lf-fp-view")
    expect(menu.locator("kbd.lf-key-badge").first).to_be_visible()
    focused_rows = menu.locator("[data-lf-row]").evaluate_all(
        "rows => rows.map(row => row.getAttribute('data-lf-row'))"
    )
    chat.click()
    leaf.wait_for_function("() => !document.hasFocus()")
    expect(panel).to_have_attribute("data-lf-unfocused", "")
    expect(mark).to_have_css("opacity", "1")
    expect(menu.locator("kbd.lf-key-badge")).to_have_count(0)
    blurred_rows = menu.locator("[data-lf-row]").evaluate_all(
        "rows => rows.map(row => row.getAttribute('data-lf-row'))"
    )
    assert blurred_rows == focused_rows


def test_a_page_at_rest_repaints_the_panel_only_when_the_state_moves(browser, serve):
    """A repaint that schedules the next one is a loop no surface reports.

    Were the banner's More to write `aria-expanded` inside the shared repaint, which the
    runtime watches over the whole document, the paint would deliver its own write back
    to itself and ask for another frame, and the page would go on repainting for as long
    as it was open — every browser test on every page paying for it. The panel stands
    in the same repaint and writes the same kind of state.

    Nothing on screen says so, which is why the reading is the page's own frames at
    rest. A panel that keeps repainting while neither the user nor the application
    moves is repainting for a reason the page has not got."""
    page = open_page(browser, serve(NOTED_PAGE, comments=2))
    page.evaluate(
        """() => {
          const probe = { frames: 0, paints: 0 };
          window.__lfProbe = probe;
          new MutationObserver(() => { probe.paints += 1; }).observe(
            document.querySelector(".lf-floating-panel"),
            { attributes: true, childList: true, subtree: true },
          );
          const tick = () => { probe.frames += 1; requestAnimationFrame(tick); };
          requestAnimationFrame(tick);
        }"""
    )
    # The window is the page's own frames rather than a duration: a loop of this shape
    # repaints once per frame whatever the machine's speed, so counting frames is what
    # makes the contrast the same size on a loaded runner as on a desk.
    page.wait_for_function("() => window.__lfProbe.frames >= 90")
    probe = page.evaluate("() => window.__lfProbe")

    assert probe["paints"] <= 1, (
        "the panel repainted without the state moving over "
        f"{probe['frames']} frames: {probe}"
    )


# What the keyboard's reading says runs where the user is (check-api.js, `keyReading`),
# read before `?` opens, since the reference is a scope that claims every key once
# open: `runs`, the commands a key runs; `runs_any`, those and the commands `?` would
# run with no key, a command whose printed key the user turned off included.
KEYS_HERE = """async () => {
    const {keyReading, readAtom} = await window.__lfCheckApi();
    const reading = keyReading(readAtom)?.reading;
    const runs = new Set((reading?.bindings ?? []).map(({to}) => to.command));
    const runsAny = new Set([...runs, ...(reading?.commands ?? [])
        .filter(({runs}) => runs).map(({at}) => at.command)]);
    return {runs: [...runs], runs_any: [...runsAny]};
}"""


def shown_commands(page):
    """What the keyboard's reading says runs, and the command ids the command reference
    names, read in that order and through the reference's `?` route."""
    register = page.evaluate(KEYS_HERE)
    help_el = page.locator(".lf-command-reference")
    page.keyboard.press("?")
    expect(help_el).to_be_visible()
    reference = help_el.locator("[role=option][data-lf-command]").evaluate_all(
        "rows => rows.map(r => r.dataset.lfCommand)"
    )
    runnable = help_el.locator("button[data-lf-command]").evaluate_all(
        "buttons => buttons.map(b => b.dataset.lfCommand)"
    )
    page.keyboard.press("Escape")
    expect(help_el).to_be_hidden()
    return (
        {key: set(ids) for key, ids in register.items()},
        set(reference),
        set(runnable),
    )


def test_a_key_on_screen_is_a_key_that_works(browser, serve):
    """Every command the command reference offers to run is one a press runs where it
    opened, and it names a scope's commands only where the user stands in it, in the
    states that change what runs: the thread walk with no threads, where it says so,
    and over resolved ones; a thread's own commands only once the user stands in one;
    and the versions open from the page."""
    url = serve(NOTED_PAGE)
    d = serve.page_dir
    page = open_page(browser, live_url(url))

    def surfaces_name_what_runs():
        register, reference, runnable = shown_commands(page)
        assert runnable <= register["runs_any"], (
            f"the command reference offers {runnable - register['runs_any']} "
            "as runnable, which would not run"
        )
        return register, reference

    # No threads and one version: the thread walk still runs, as every page walk does
    # (dom/keyboard/AGENTS.md, "Page grammar"), and the page has no thread scope and no link.
    register, reference = surfaces_name_what_runs()
    assert {"thread.next", "thread.previous"} <= register["runs"]
    assert not {"thread.primary", "link.follow"} & reference
    # The press says there is nothing to walk and opens no thread.
    page.keyboard.press("t")
    expect_panel_says(page, "No open threads")
    page.keyboard.press("Shift+t")
    rendered(page)
    expect(page.locator(PANEL_THREAD)).to_have_count(0)

    # Threads arrive, giving the walk somewhere to go and the page a thread scope.
    for text in ["A thread.", "Another."]:
        append_carried_log_record(
            d, {"kind": "comment", "author": "user", "revision": 1, "text": text}
        )
    told(page)
    expect_open_threads(page, 2)
    register, reference = surfaces_name_what_runs()
    assert {"thread.next", "thread.previous"} <= register["runs"]
    # A thread's own commands wait until the user stands in one.
    assert "thread.resolution.resolve" not in reference

    # The walk's key, pressed, stands the user on a thread open in the panel, where the
    # thread's own commands run.
    page.keyboard.press("t")
    expect(page.locator(PANEL_THREAD)).to_be_focused()
    register, reference = surfaces_name_what_runs()
    assert "thread.resolution.resolve" in register["runs"]
    assert "thread.resolution.resolve" in reference
    assert "thread.resolution.reopen" not in register["runs"]

    # A second version gives the versions somewhere to go. Their walk is the Versions
    # list's own, declared while it stands in the menu, so no surface names it here.
    stamp_page(d, NOTED_PAGE, "two")
    wait_for_revision(page, 2)
    register, reference = surfaces_name_what_runs()
    # It is reached through Go-to (`g V`), so `?` runs it where no key of its own does.
    assert "version.open" in register["runs_any"]
    assert "panel.floating.versions.pick" not in reference

    # With every thread resolved and a resolved one open, the reference still names
    # only what runs.
    threads = page.evaluate(
        """async () => {
          const {readThreads} = await window.__lfThreadsApi();
          const {readAtom} = await window.__lfWidgetApi();
          return readThreads(readAtom).threads.map(t => t.id);
        }"""
    )
    for n, thread in enumerate(threads, start=1):
        open_panel_thread(page, thread)
        page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)").click()
        expect_open_threads(page, 2 - n)
    open_panel_thread(page, threads[0]).focus()
    register, reference = surfaces_name_what_runs()
    assert "thread.resolution.reopen" in register["runs"]
    assert "thread.resolution.reopen" in reference
    assert "thread.resolution.resolve" not in reference
