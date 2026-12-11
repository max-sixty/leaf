"""The command reference opened with `?`: its search, the commands it runs, and its
keyboard layer."""

import re

import pytest
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import serve_obligations
from render_cases_navigation import CONTROL_LABEL_PAGE, NOTED_PAGE
from render_harness import (
    LONG_PAGE,
    command_reference_rows,
    consume_browser_errors,
    leaf_page,
    open_page,
    open_threads,
    panel_control,
    panel_menu,
    panel_view,
    put_preview_away,
    resized,
    round_trip,
    sending,
    tab_onto,
)

from browser.threads import open_panel_thread
from browser.threads.test_media import DIAGRAM, DIAGRAM_SVG
from leaf.log import event_log as events_model
from leaf.source.render_checks import rendered
from leaf_dev.browser import PANEL_THREAD

pytestmark = pytest.mark.shifts_unsurveyed


def test_only_controls_and_boxes_with_something_out_of_sight_take_a_tab_stop(
    browser, serve
):
    """Anything a mouse can scroll a keyboard has to reach, and the reference is a list
    long enough to scroll — but its rows carry no control, so without a stop of its own
    nothing would put the user in it and they could read the first screenful of the key
    reference and no more.

    The sweep that fixes that asks the box whether it may scroll, and the theme says
    every table may (`table { display: block; overflow-x: auto }`). So a sweep taking
    that answer would tag every table in the reference, none of which overflows: leaving
    the reference by Tab would go from its native controls through a stop for each, each
    wearing the browser's own ring rather than the layer's. A rule saying a box *could*
    scroll is not the same fact as a box that *has* something out of sight, and only the
    second is somewhere a user needs to be able to stand.

    Asserted as the whole set rather than a count, because a count can be right while
    the members are wrong: every stop in the overlay has to be a control the reference
    offers or a box that really scrolls."""
    page = open_page(browser, serve(CONTROL_LABEL_PAGE))
    page.keyboard.press("?")
    expect(page.locator(".lf-command-reference")).to_be_visible()

    stops = page.evaluate(
        """() => [...document.querySelector('.lf-command-reference').querySelectorAll('*')]
                 .filter(e => e.tabIndex >= 0)
                 .map(e => ({
                    tag: e.tagName,
                    scrolls: e.scrollWidth > e.clientWidth
                          || e.scrollHeight > e.clientHeight,
                 }))"""
    )
    assert stops, "the reference offers no tab stop at all, not even its search box"
    controls = {"BUTTON", "INPUT"}
    dead = [s for s in stops if s["tag"] not in controls and not s["scrolls"]]
    assert dead == [], f"tab stops on boxes with nothing out of sight: {dead}"
    # The preference checkbox and the command search field each keep one stop.
    assert [s["tag"] for s in stops if s["tag"] in controls] == [
        "BUTTON",
        "INPUT",
        "INPUT",
        "BUTTON",
    ]

    # And the box that does have something out of sight is one of those stops, which is
    # the whole point of the sweep. Its reachability is what is asserted here and not the
    # scroll itself: the headless shell does not move a focused div for an arrow or a
    # PageDown where Chrome does, so a motion assertion would be measuring the harness.
    # What this can say is that the box overflows and that a user can be put on it.
    results = page.locator(".lf-command-reference-results")
    assert page.evaluate(
        "() => { const r = document.querySelector('.lf-command-reference-results');"
        "        return r.scrollHeight > r.clientHeight; }"
    ), (
        "this reference fits its box, so it proves nothing about reaching one that does not"
    )
    results.focus()
    expect(results).to_be_focused()
    page.keyboard.press("Escape")


def test_an_option_that_runs_from_nowhere_still_says_its_keys_and_why(browser, serve):
    """A row the reference lists but can't run from where the user is, such as the
    browser's caret browsing or its Back, is a disabled option that still says its
    title, its keys and its description to a screen reader, as every runnable command
    does: the row's words are its name. Back is listed in the platform's spelling,
    since a walk or Go-to leaves the entry it returns to."""
    page = open_page(browser, serve(CONTROL_LABEL_PAGE))
    page.keyboard.press("?")
    for command, name in [
        ("browser.caret", r"^Caret browsing F7.*Select text with the keyboard caret"),
        (
            "browser.history.back",
            r"^Back (Command\+\[|Alt\+ArrowLeft) Return to the place the last walk",
        ),
    ]:
        option = page.locator(
            f'.lf-command-reference [role=option][data-lf-command="{command}"]'
        )
        expect(option).to_have_attribute("aria-disabled", "true")
        expect(option).to_have_accessible_name(re.compile(name))


def test_a_first_keyboard_opening_wires_the_references_close_control(browser, serve):
    """A first opening's Close closes it, and names the Escape that does the same. The
    catalog is read where `?` was pressed, before the dialog takes focus, so it lists
    the page's commands and none of the reference's own keys, which work only inside
    it."""
    page = open_page(browser, serve(CONTROL_LABEL_PAGE))
    page.keyboard.press("?")
    reference = page.locator(".lf-command-reference")
    expect(reference).to_have_attribute("open", "")
    expect(reference).to_be_visible()
    expect(
        reference.locator('[data-lf-command="command.reference.close"]')
    ).to_have_count(0)
    close = page.get_by_role("button", name="Close the command reference")
    expect(close).to_have_attribute("aria-keyshortcuts", "Escape")
    page.get_by_role("combobox", name="Search commands").fill("comment")
    close.click()
    expect(reference).to_be_hidden()


def test_the_reference_keeps_its_complete_keyboard_layer(browser, serve):
    """The reference has a visible close control and keeps Tab off the page behind it.

    It claims the keyboard while open, so Tab falling through to the page behind it
    would make the visible scope and the focus scope disagree. As a native modal it
    leaves Tab to the browser, which walks the reference and its own interface, while
    Escape closes and restores the opener."""
    page = open_page(browser, serve(CONTROL_LABEL_PAGE))
    page.evaluate(
        """async () => {
          const {presentContributionEntry} = await window.__lfWidgetApi();
          const control = document.createElement('button');
          control.id = 'projected-only-command';
          document.querySelector('main').append(control);
          const scope = {title: 'On a projected-only control', rows: [{
            id: 'test.projected-only',
            keys: ['Mod+Alt+0'],
            title: 'Exercise the generated command scope',
            line: 'exercise projected command',
            run: () => {},
          }]};
          presentContributionEntry(control, {
            key: 'projected-only',
            icon: 'question',
            label: 'Projected command',
            scope,
          });
        }"""
    )
    panel_control(page, "keyboard").click()
    # The leaf's menu goes away as its row opens the reference, so the leaf is the door
    # the reference returns to.
    opener = page.locator(".lf-fp-leaf")
    help_el = page.locator(".lf-command-reference")
    close = page.get_by_role("button", name="Close the command reference")
    expect(close).to_be_visible()
    expect(close.locator('svg[data-lf-icon="cross"]')).to_have_count(1)
    search = page.get_by_role("combobox", name="Search commands")
    expect(search).to_be_focused()
    # The editor's native focus is inside the shared control's shadow tree. Closing
    # directly from it must return to the same Help door as closing from a result.
    page.keyboard.press("Escape")
    expect(help_el).to_be_hidden()
    expect(opener).to_be_focused()
    panel_control(page, "keyboard").click()
    expect(search).to_be_focused()
    # Opened from the page, it lists no command of a control the user isn't on, nor the
    # palette of reactions that isn't open.
    for command in [
        "test.projected-only",
        "response.reaction.choose",
        "response.close",
    ]:
        expect(help_el.locator(f'[data-lf-command="{command}"]')).to_have_count(0)

    # Tab is the browser's in the modal: it walks the reference and out to the browser's
    # own interface on its way round, never onto the page beneath.
    seen = set()
    for _ in range(6):
        page.keyboard.press("Tab")
        active = page.evaluate(
            """() => {
              const e = document.activeElement;
              return {inside: e === document.body
                        || document.querySelector('.lf-command-reference').contains(e),
                      name: e.getAttribute('aria-label') || e.className || e.tagName};
            }"""
        )
        assert active["inside"], f"Tab left the command reference for {active['name']}"
        seen.add(active["name"])
    assert "Close the command reference" in seen, seen

    page.keyboard.press("Shift+Tab")
    assert page.evaluate(
        "() => document.activeElement === document.body"
        "   || document.querySelector('.lf-command-reference').contains(document.activeElement)"
    )
    page.keyboard.press("Escape")
    expect(help_el).to_be_hidden()
    expect(opener).to_be_focused()

    # The native modal makes the page behind it inert. Its reachable light-dismiss gesture
    # is the backdrop, which closes the reference and returns to the door rather than
    # pretending a page control can be pressed through the modal layer.
    panel_control(page, "keyboard").click()
    page.mouse.click(2, 2)
    expect(help_el).to_be_hidden()
    expect(opener).to_be_focused()

    # A keyboard opening from an ordinary page control owes that control back too,
    # including when light dismissal closes the focused native search editor.
    page.keyboard.press("Escape")
    page_control = page.locator("#projected-only-command")
    page_control.click()
    page.keyboard.press("?")
    expect(search).to_be_focused()
    # Opened on the control, it lists the control's command.
    expect(
        help_el.locator(
            '.lf-command-reference-command[data-lf-command="test.projected-only"]'
        )
    ).to_have_count(1)
    page.mouse.click(2, 2)
    expect(help_el).to_be_hidden()
    expect(page_control).to_be_focused()


# On Me stands for the panel's views: its mark is the row's control.
@pytest.mark.parametrize(
    ("command", "suffix", "surface"),
    [
        ("navigation.panel.queue", "M", panel_view("queue")),
        ("navigation.page-map", "P", ".lf-page-map-dialog"),
        ("version.open", "V", panel_view("versions")),
    ],
)
def test_the_reference_enters_named_go_to_destinations(
    browser, serve, command, suffix, surface
):
    """A named destination is one capability whether a keyboard sequence or the
    command reference reaches it; native controls keep their own activation."""
    page = open_page(browser, serve_obligations(serve, comments=2))
    destination = page.locator(surface)
    if suffix == "M":
        panel_control(page, "queue").click()
        expect(destination).to_be_visible()
        page.keyboard.press("g")
        page.keyboard.press(f"Shift+{suffix.lower()}")
        expect(destination).to_be_hidden()
        panel_control(page, "queue").press("Enter")
        expect(destination).to_be_visible()
        page.wait_for_function(
            "selector => document.querySelector(selector).contains(document.activeElement)",
            arg=surface,
        )
        page.keyboard.press("g")
        page.keyboard.press(f"Shift+{suffix.lower()}")
        expect(destination).to_be_hidden()
    page.keyboard.press("g")
    page.keyboard.press(f"Shift+{suffix.lower()}")
    expect(destination).to_be_visible()
    page.wait_for_function(
        "selector => document.querySelector(selector).contains(document.activeElement)",
        arg=surface,
    )
    if suffix == "M":
        page.keyboard.press("g")
        page.keyboard.press(f"Shift+{suffix.lower()}")
    else:
        page.keyboard.press("Escape")
    expect(destination).to_be_hidden()
    if suffix == "V":
        # Leaving Versions returns to Menu's search, which takes `?` as typing.
        expect(page.locator(".lf-fp-search")).to_be_focused()
        page.keyboard.press("Escape")

    page.keyboard.press("?")
    reference = page.locator(".lf-command-reference")
    expect(reference).to_be_visible()
    page.get_by_role("combobox", name="Search commands").fill(command)
    row = reference.locator(f'[role=option][data-lf-command="{command}"]')
    expect(row.locator(".lf-binding-sequence > kbd")).to_have_text(["g", suffix])
    row.click()
    expect(reference).to_be_hidden()
    expect(destination).to_be_visible()
    page.wait_for_function(
        "selector => document.querySelector(selector).contains(document.activeElement)",
        arg=surface,
    )


def test_a_command_reference_versions_press_enters_the_menu_from_the_leaf(
    browser, serve
):
    """A command chosen in the reference enters its destination from the panel leaf."""
    page = open_page(browser, serve_obligations(serve, comments=2))
    leaf = page.locator(".lf-fp-leaf")
    panel_menu(page)
    page.keyboard.press("Escape")
    expect(leaf).to_be_focused()
    page.keyboard.press("?")
    reference = page.locator(".lf-command-reference")
    page.get_by_role("combobox", name="Search commands").fill("version.open")
    reference.locator('[role=option][data-lf-command="version.open"]').click()
    versions = page.locator(panel_view("versions"))
    expect(versions).to_be_visible()
    expect(versions).to_be_focused()


def test_the_reference_keeps_its_top_and_search_still_when_filtering(
    browser, serve, subtests
):
    """Results shrink below the search field, including an empty result set."""
    page = open_page(browser, serve(NOTED_PAGE))
    reference = page.locator(".lf-command-reference")
    search = page.get_by_role("combobox", name="Search commands")
    for viewport in [(1280, 800), (390, 800), (800, 320)]:
        with subtests.test(viewport=viewport):
            resized(page, *viewport)
            page.keyboard.press("?")
            expect(search).to_be_focused()
            initial_dialog = reference.bounding_box()
            search_field = reference.locator(".lf-command-reference-search")
            initial_search = search_field.bounding_box()
            commands = reference.locator(".lf-command-reference-command:visible")
            initial_count = commands.count()

            for query in ("page.search.open", "no command has these words", ""):
                if query:
                    search.fill(query)
                else:
                    search_field.get_by_role("button", name="Clear entry").click()
                    expect(search).to_have_value("")
                    expect(commands).to_have_count(initial_count)
                if query == "page.search.open":
                    expect(
                        reference.locator(".lf-command-reference-command:visible")
                    ).to_have_count(1)
                if query == "no command has these words":
                    expect(reference.locator(".lf-rows-empty")).to_be_visible()
                    # At the shortest viewport both states can meet the same height limit.
                    assert (
                        reference.bounding_box()["height"] <= initial_dialog["height"]
                    )
                    if viewport[1] > 320:
                        assert (
                            reference.bounding_box()["height"]
                            < initial_dialog["height"]
                        )
                expect(search).to_be_focused()
                dialog = reference.bounding_box()
                field = search_field.bounding_box()
                assert dialog["y"] == pytest.approx(initial_dialog["y"], abs=0.5)
                for axis in ("x", "y", "width", "height"):
                    assert field[axis] == pytest.approx(initial_search[axis], abs=0.5)
                assert dialog["y"] + dialog["height"] <= viewport[1] - 16
            page.keyboard.press("Escape")
            expect(reference).to_be_hidden()


def test_the_reference_keeps_local_search_state_on_one_surface(browser, serve):
    """Filtering and selection update one stable search surface.

    The input owns its native value and caret while the projected result model owns the
    selected command. Filtering a selection out clears it rather than retaining a hidden
    command, and filtering it back does not silently revive it.
    """
    page = open_page(browser, serve(NOTED_PAGE, comments=2))
    page.keyboard.press("?")
    reference = page.locator(".lf-command-reference")
    search = page.get_by_role("combobox", name="Search commands")
    result = reference.locator(
        '.lf-command-reference-command[data-lf-command="thread.next"]'
    )
    page.evaluate(
        """() => {
          window.__commandReferenceSearch = document.querySelector(
            '.lf-command-reference-search');
          window.__commandReferenceResults = document.querySelector(
            '.lf-command-reference-results');
        }"""
    )

    search.fill("tnext")
    search.evaluate("input => input.setSelectionRange(1, 1)")
    page.keyboard.type(" ")
    expect(search).to_have_value("t next")
    assert search.evaluate("input => input.selectionStart") == 2
    # A command the words go on showing keeps its row as they narrow.
    page.evaluate(
        """() => {
          window.__nextCommandKeys = document.querySelector(
            '[data-lf-command="thread.next"] .lf-binding-sequence');
          window.__nextCommandFirstKey = window.__nextCommandKeys.querySelector(
            'kbd');
        }"""
    )
    page.keyboard.press("ArrowDown")
    expect(search).to_be_focused()
    expect(result).to_have_attribute("aria-selected", "true")

    search.fill("t")
    expect(result).to_have_attribute("aria-selected", "true")
    expect(result).to_have_attribute("tabindex", "0")
    row = result
    expect(row).to_have_attribute("aria-selected", "true")
    assert search.evaluate(
        "(input, row) => input.ariaActiveDescendantElement === row",
        row.element_handle(),
    )
    assert page.evaluate(
        """() =>
          window.__commandReferenceSearch === document.querySelector(
            '.lf-command-reference-search') &&
          window.__commandReferenceResults === document.querySelector(
            '.lf-command-reference-results') &&
          window.__nextCommandKeys === document.querySelector(
            '[data-lf-command="thread.next"] .lf-binding-sequence') &&
          window.__nextCommandFirstKey === document.querySelector(
            '[data-lf-command="thread.next"] .lf-binding-sequence kbd')"""
    )

    search.fill("no command has these words")
    expect(reference.locator(".lf-rows-empty")).to_be_visible()
    assert search.evaluate("input => input.ariaActiveDescendantElement") is None
    search.fill("t next")
    expect(result).to_have_attribute("aria-selected", "false")


def test_the_reference_revalidates_a_captured_command_before_running_it(browser, serve):
    """An opening-time catalog cannot execute a command whose live route changed.

    Search stays deterministic while the dialog stands. Activation closes the dialog,
    resolves the stable id against the live register, and reopens a fresh catalog with an
    explanation when that captured id is no longer available.
    """
    page = open_page(browser, serve(NOTED_PAGE))
    page.evaluate(
        """async () => {
          const { setContributedCommands } = await window.__lfCheckApi();
          const control = document.createElement('button');
          control.id = 'changing-command-scope';
          control.textContent = 'Changing command scope';
          control.dataset.phase = 'first';
          document.querySelector('main').append(control);
          setContributedCommands(control, { title: 'Changing commands', rows: [
            {
              id: 'test.changing.first',
              keys: ['F8'],
              title: 'Run the first changing command',
              line: 'first changing command',
              when: () => control.dataset.phase === 'first',
              run: () => { control.dataset.ran = 'first'; },
            },
            {
              id: 'test.changing.second',
              keys: ['F8'],
              title: 'Run the second changing command',
              line: 'second changing command',
              when: () => control.dataset.phase === 'second',
              run: () => { control.dataset.ran = 'second'; },
            },
          ] });
          control.focus();
        }"""
    )
    page.keyboard.press("?")
    reference = page.locator(".lf-command-reference")
    first = reference.locator(
        '.lf-command-reference-command[data-lf-command="test.changing.first"]'
    )
    second = reference.locator(
        '.lf-command-reference-command[data-lf-command="test.changing.second"]'
    )
    expect(first).to_be_visible()
    expect(second).to_have_count(0)

    page.locator("#changing-command-scope").evaluate(
        "control => { control.dataset.phase = 'second'; }"
    )
    first.click()
    expect(reference).to_be_visible()
    expect(reference.locator(".lf-command-reference-meta")).to_have_text(
        "That command is no longer available"
    )
    expect(first).to_have_count(0)
    expect(second).to_be_visible()
    expect(page.locator("#changing-command-scope")).not_to_have_attribute(
        "data-ran", re.compile(r".+")
    )


def test_options_appear_as_one_capability_row_across_multiple_groups(browser, serve):
    """Any number of option groups on a page collapse to one 1–9 capability row in `?`,
    with no accrued per-option rows, while On Me still lists options 10+ and runs
    Another option through its command route."""
    single_html = leaf_page(
        "single option group",
        """<h1 id="title">Single</h1>
<lf-group id="g1" label="First choice"><h2 id="g1-h">First choice</h2>
<lf-options id="opts-1">
  <lf-option id="o1-a" label="Alpha"><strong>Alpha</strong></lf-option>
  <lf-option id="o1-b" label="Beta"><strong>Beta</strong></lf-option>
</lf-options></lf-group>""",
    )
    many_options = "\n".join(
        f'  <lf-option id="m-{i}" label="Option {i}"><strong>Option {i}</strong></lf-option>'
        for i in range(1, 11)
    )
    multi_html = leaf_page(
        "multiple option groups",
        f"""<h1 id="title">Multiple</h1>
<lf-group id="g1" label="First choice"><h2 id="g1-h">First choice</h2>
<lf-options id="opts-1">
  <lf-option id="o1-a" label="Alpha"><strong>Alpha</strong></lf-option>
  <lf-option id="o1-b" label="Beta"><strong>Beta</strong></lf-option>
</lf-options></lf-group>
<lf-group id="g2" label="Multi choice"><h2 id="g2-h">Multi choice</h2>
<lf-options id="opts-2" multiple>
  <lf-option id="o2-a" label="One"><strong>One</strong></lf-option>
  <lf-option id="o2-b" label="Two"><strong>Two</strong></lf-option>
</lf-options></lf-group>
<lf-group id="g3" label="Settled choice"><h2 id="g3-h">Settled choice</h2>
<lf-options id="opts-3" settled>
  <lf-option id="o3-a" label="Kept" selected><strong>Kept</strong></lf-option>
  <lf-option id="o3-b" label="Dropped"><strong>Dropped</strong></lf-option>
</lf-options></lf-group>
<lf-group id="g4" label="Ten choices"><h2 id="g4-h">Ten choices</h2>
<lf-options id="opts-4">
{many_options}
</lf-options></lf-group>""",
    )

    # Read where the user stands on the page's first open option group.
    def read_options_section(page):
        page.keyboard.press("m")
        page.keyboard.press("?")
        expect(page.locator(".lf-command-reference")).to_be_visible()
        return page.evaluate(
            """() => {
              const headings = [...document.querySelectorAll('.lf-command-reference h3')]
                .map(h => h.textContent);
              const rows = [];
              let inside = false;
              for (const node of document.querySelectorAll(
                '.lf-command-reference h3, .lf-command-reference [role=option]'
              )) {
                if (node.matches('h3')) { inside = node.textContent === 'In the options'; continue; }
                if (!inside || !node.dataset.lfCommand) continue;
                rows.push([
                  node.dataset.lfCommand,
                  node.querySelector('.lf-command-reference-title-words').textContent,
                  [...node.querySelectorAll('kbd')].map(k => k.textContent.trim()),
                ]);
              }
              return { headings, rows };
            }"""
        )

    single = open_page(browser, serve(single_html))
    single_catalog = read_options_section(single)
    single.close()

    multi = open_page(browser, serve(multi_html))
    multi_catalog = read_options_section(multi)

    assert multi_catalog["rows"] == single_catalog["rows"], (
        single_catalog["rows"],
        multi_catalog["rows"],
    )
    assert multi_catalog["rows"][0] == ["option.choose", "Choose an option", ["1–9"]]
    assert not any(
        cmd.startswith("option.choose-") or cmd in {"option.write", "option.done"}
        for cmd, _, _ in multi_catalog["rows"]
    ), multi_catalog["rows"]
    assert "While answering" not in multi_catalog["headings"]
    assert "On a reaction" not in multi_catalog["headings"]

    # A keyless label row keeps its keycap.
    reference = multi.locator(".lf-command-reference")
    expect(
        reference.locator('[role=option][data-lf-command="aim.comment"] kbd')
    ).to_have_text(re.compile(r"^(⌥|Alt) click$"))
    expect(
        reference.locator('[role=option][data-lf-command="option.choose"]')
    ).to_have_attribute("aria-disabled", "true")
    multi.keyboard.press("Escape")

    # On Me still exposes option 10+ and Another option (both keyless in a 10-option
    # group) and runs Another option through its command route rather than a dead click.
    panel_control(multi, "queue").click()
    card = multi.locator(
        f'{panel_view("queue")} .lf-fp-on-item[data-lf-key="widget:opts-4"]'
    )
    ten = card.get_by_role("button", name="Option 10", exact=True)
    expect(ten).to_be_visible()
    another = card.get_by_role("button", name="Another option", exact=True)
    expect(another).to_be_visible()
    another.click()
    expect(multi.locator("#opts-4 .lf-another leaf-text")).to_be_focused()
    ten.click()
    expect(multi.locator("#m-10")).to_have_attribute("selected", "")
    round_trip(multi)


def test_opening_the_reference_inside_a_scope_promotes_it_above_on_this_page(
    browser, serve
):
    """Opening `?` inside an option group or thread puts its active scope first above
    On this page, keeps the order of the rest when toggling Quick shortcuts, and still
    dispatches the group's digit routes."""
    page = open_page(browser, serve_obligations(serve, comments=1))

    # Focused on an option group: `In the options` promotes to section #1 without splitting
    # into `While answering`, and toggling Quick shortcuts off takes its 1–9 away while
    # keeping the keyless gesture chip `⌥ click`. The group opens with its
    # heading, so it is that heading's address and `On a section heading` is active too.
    page.keyboard.press("m")
    page.keyboard.press("?")
    reference = page.locator(".lf-command-reference")
    expect(reference).to_be_visible()
    headings = page.evaluate(
        "() => [...document.querySelectorAll('.lf-command-reference h3')].map(h => h.textContent)"
    )
    assert headings[:3] == [
        "In the options",
        "On a section heading",
        "Current location",
    ], headings
    assert headings.index("Current location") < headings.index("On this page"), headings
    assert "While answering" not in headings
    choose = reference.locator('[role=option][data-lf-command="option.choose"]')
    expect(choose).to_have_attribute("aria-disabled", "true")
    expect(choose.locator("kbd")).to_have_text("1–9")

    # With quick shortcuts off the digits do nothing, so the row that names them goes,
    # and its section with it; the gesture chip stays.
    quick = reference.get_by_role("checkbox", name="Quick keyboard shortcuts")
    quick.uncheck()
    headings_quick_off = page.evaluate(
        "() => [...document.querySelectorAll('.lf-command-reference h3')].map(h => h.textContent)"
    )
    assert headings_quick_off == headings[1:], (headings, headings_quick_off)
    expect(choose).to_have_count(0)
    expect(
        reference.locator('[role=option][data-lf-command="aim.comment"] kbd')
    ).to_have_text(re.compile(r"^(⌥|Alt) click$"))
    quick.check()
    headings_quick_on = page.evaluate(
        "() => [...document.querySelectorAll('.lf-command-reference h3')].map(h => h.textContent)"
    )
    assert headings_quick_on == headings, (headings, headings_quick_on)
    expect(choose.locator("kbd")).to_have_text("1–9")
    page.keyboard.press("Escape")

    # Pressing the group's digit after closing still picks the exact option.
    page.keyboard.press("2")
    expect(page.locator("#lq-token")).to_have_attribute("selected", "")
    expect(page.locator("#lq-keep")).not_to_have_attribute("selected", "")
    round_trip(page)

    # Focused on a thread: `In a thread` promotes ahead of `Current location` and `On this page`.
    page.keyboard.press("t")
    page.keyboard.press("?")
    expect(reference).to_be_visible()
    thread_headings = page.evaluate(
        "() => [...document.querySelectorAll('.lf-command-reference h3')].map(h => h.textContent)"
    )
    assert thread_headings[0] == "In a thread", thread_headings
    assert thread_headings.index("In a thread") < thread_headings.index(
        "On this page"
    ), thread_headings


def test_the_reference_reads_the_same_way_twice(browser, serve):
    """A widget registers its scope at upgrade, in whatever order the modules happen to
    finish in. A reference whose headings moved between loads is one a user could not
    learn the shape of, and any assertion on it would flake rather than fail. So its
    sections read in the order the user stands in them, innermost first: opened on a
    tab, the tab's section leads, and the same page loaded twice lists the same
    headings."""
    url = serve(CONTROL_LABEL_PAGE)
    seen = []
    for _ in range(2):
        page = open_page(browser, url)
        page.get_by_role("tab", name="Winter feeders").focus()
        page.keyboard.press("?")
        expect(page.locator(".lf-command-reference")).to_be_visible()
        seen.append(
            page.evaluate(
                "() => [...document.querySelectorAll('.lf-command-reference h3')].map(h => h.textContent)"
            )
        )
        page.close()

    assert seen[0] == seen[1], f"the reference reordered between loads: {seen}"
    assert seen[0][0] == "On a tab", seen[0]


def test_the_reference_lists_each_of_the_panel_s_keys_once(browser, serve):
    """Read once for the leaf's menu and once for the open view, the floating panel's
    section would list ↑ ↓ Home End twice under the same words. Opened on a row of the
    open view's list, one walk over that list lists each walk key once, beside the ← →
    that turn the panel's tabs."""
    page = open_page(browser, serve(NOTED_PAGE, comments=2))
    open_threads(page)
    row = page.locator(f"{panel_view('threads')} .lf-fp-thread").first
    row.focus()
    expect(row).to_be_focused()
    page.keyboard.press("?")
    expect(page.locator(".lf-command-reference")).to_be_visible()
    rows = page.evaluate(
        """() => {
          const listed = []; let inside = false;
          for (const row of document.querySelectorAll(
            '.lf-command-reference h3, .lf-command-reference [role=option]')) {
            if (row.closest('[hidden]')) continue;
            if (row.matches('h3')) { inside = row.textContent === 'In the floating panel'; continue; }
            if (!inside || !row.dataset.lfCommand) continue;
            listed.push([
              row.dataset.lfCommand,
              [...row.querySelectorAll('kbd')].map(key => key.textContent.trim()).join(' '),
              row.querySelector('.lf-command-reference-title-words').textContent,
            ]);
          }
          return listed;
        }"""
    )
    assert [(command, title) for command, _, title in rows] == [
        ("panel.floating.threads.find", "Find a thread"),
        ("panel.floating.rows.previous", "Previous row"),
        ("panel.floating.rows.next", "Next row"),
        ("panel.floating.rows.first", "First row"),
        ("panel.floating.rows.last", "Last row"),
        ("panel.floating.tabs", "Move through the tabs"),
    ], rows
    assert [keys for _, keys, _ in rows] == ["/", "↑", "↓", "home", "end", "← →"], rows


def test_the_reference_keeps_its_count_line_whole_above_the_results(browser, serve):
    """The reference is a column in a window-capped box, and only its results give up
    height to fit. Were its count line a shrinkable item too, it would be squeezed below
    a whole line with the results starting on its last pixel, so a row scrolled up to
    the results' edge would run into the words above it. The line keeps a whole line,
    and the results start a step below it."""
    page = open_page(browser, serve(LONG_PAGE))
    page.keyboard.press("?")
    expect(page.locator(".lf-command-reference")).to_be_visible()
    reading = page.evaluate(
        """() => {
          const box = (selector) => document.querySelector(selector)
            .getBoundingClientRect();
          const meta = document.querySelector('.lf-command-reference-meta');
          const results = document.querySelector('.lf-command-reference-results');
          return {
            line: parseFloat(getComputedStyle(meta).lineHeight),
            meta: box('.lf-command-reference-meta').toJSON(),
            results: results.getBoundingClientRect().toJSON(),
            scrolls: results.scrollHeight > results.clientHeight,
          };
        }"""
    )
    assert reading["scrolls"], "the results fit, so nothing had to give up height"
    assert reading["meta"]["height"] >= reading["line"] - 0.5, reading
    assert reading["results"]["top"] - reading["meta"]["bottom"] >= 4, reading

    # Walking keeps the search field focused, so only the results' own scroll
    # region can make the selected command visible. The document stays put.
    search = page.get_by_role("combobox", name="Search commands")
    expect(search).to_be_focused()
    buttons = page.locator(".lf-command-reference-command")
    count = buttons.count()
    assert count > 10, "the command walk must extend beyond the visible results"
    last_command = buttons.last.evaluate("button => button.dataset.lfCommand")
    before = page.evaluate("scrollY")
    search.press("ArrowUp")
    rendered(page)
    selected = page.locator('.lf-command-reference [role=option][aria-selected="true"]')
    expect(selected).to_have_attribute("data-lf-command", last_command)
    expect(search).to_be_focused()
    bounds = selected.evaluate("""row => {
      const results = row.closest('.lf-command-reference-results');
      const selected = row.getBoundingClientRect();
      const band = results.getBoundingClientRect();
      return {top:selected.top, bottom:selected.bottom, low:band.top,
        high:band.bottom, offset:results.scrollTop};
    }""")
    assert bounds["offset"] > 0, bounds
    assert bounds["top"] >= bounds["low"] - 1, bounds
    assert bounds["bottom"] <= bounds["high"] + 1, bounds
    assert page.evaluate("scrollY") == before


def test_escape_puts_a_preview_away_before_the_reference_and_returns_to_its_door(
    browser, serve
):
    """Inside the reference a preview stands over it like anywhere else, so Escape's
    first step puts the preview away and leaves the reference open. The next Escape
    closes the reference and hands the user back to the control they pressed `?` on."""
    page = open_page(browser, serve(CONTROL_LABEL_PAGE))
    door = page.get_by_role("button", name=re.compile(".")).first
    door.focus()
    page.keyboard.press("?")
    reference = page.locator(".lf-command-reference")
    expect(reference).to_be_visible()
    close = page.get_by_role("button", name="Close the command reference")
    tab_onto(close)
    put_preview_away(page)
    expect(reference).to_be_visible()
    expect(close).to_be_focused()
    page.keyboard.press("Escape")
    expect(reference).to_be_hidden()
    expect(door).to_be_focused()


def test_question_mark_on_a_command_puts_the_user_back_in_the_search(browser, serve):
    """`?` is the one key that reaches through the reference: pressed on one of its
    commands it puts the user back in its search, keeping what they typed there."""
    page = open_page(browser, serve(NOTED_PAGE))
    page.keyboard.press("?")
    search = page.get_by_role("combobox", name="Search commands")
    expect(search).to_be_focused()
    search.fill("page")
    first = page.locator(".lf-command-reference-command:visible").first
    first.focus()
    page.keyboard.press("?")
    expect(search).to_be_focused()
    expect(search).to_have_value("page")
    page.keyboard.press("Escape")
    expect(page.locator(".lf-command-reference")).to_be_hidden()


def test_the_reference_lists_only_what_works_where_it_opened(browser, serve):
    """`?` lists the commands that work where it was pressed. From the page a thread's
    commands work nowhere, so it omits them; pressed inside a thread it lists them
    first, and pressing one there runs it on that thread."""
    url = serve(NOTED_PAGE)
    thread_id = append_carried_log_record(
        serve.page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "A thought."},
    )["id"]
    page = open_page(browser, url)
    reference = page.locator(".lf-command-reference")
    resolve = reference.locator(
        '.lf-command-reference-command[data-lf-command="thread.resolution.resolve"]'
    )

    page.keyboard.press("?")
    expect(reference).to_be_visible()
    headings = reference.locator("h3:not([hidden])")
    expect(headings.filter(has_text="On this page")).to_have_count(1)
    expect(headings.filter(has_text="In a thread")).to_have_count(0)
    expect(resolve).to_have_count(0)
    page.keyboard.press("Escape")
    expect(reference).to_be_hidden()

    page.keyboard.press("t")
    thread = page.locator(f'{PANEL_THREAD}[data-lf-thread="{thread_id}"]')
    expect(thread).to_be_focused()
    page.keyboard.press("?")
    expect(reference).to_be_visible()
    expect(headings.first).to_have_text("In a thread")
    expect(
        command_reference_rows(page, "In a thread").get_by_text("Resolve", exact=True)
    ).to_have_count(1)
    with sending(page, "the resolve"):
        resolve.click()
    expect(reference).to_be_hidden()
    assert events_model.read_events(serve.page_dir)[-1]["kind"] == "resolve"


# Two scopes, one inside the other: the inner control takes `x` and `z` from the outer
# scope's rows, and declares nothing live under the title they share, while the outer
# scope's `F8` still works. `window.ran` records what each press ran.
NESTED_SCOPES = """async () => {
  const { setContributedCommands } = await window.__lfCheckApi();
  const outer = document.createElement('div');
  outer.id = 'outer';
  const inner = document.createElement('button');
  inner.id = 'inner';
  inner.textContent = 'Inner';
  outer.append(inner);
  document.querySelector('main').append(outer);
  window.ran = [];
  const ran = (what) => () => { window.ran.push(what); };
  setContributedCommands(outer, { title: 'In the outer box', rows: [
    { id: 'test.outer', keys: ['x', 'y'], title: 'Run outer', run: ran('outer') },
    { id: 'test.outer.note', keys: ['z'], title: 'Outer note' },
    { id: 'test.shared', keys: ['F8'], title: 'Run shared', run: ran('shared') },
  ] });
  setContributedCommands(inner, { title: 'In the outer box', rows: [
    { id: 'test.inner', keys: ['x', 'z'], title: 'Run inner', run: ran('inner') },
    { id: 'test.shared', keys: ['F9'], title: 'Run shared', when: () => false,
      run: ran('dead shared') },
  ] });
  inner.focus();
}"""


def _listed(page):
    """Each command the reference shows, with the keys it shows, in order."""
    return page.evaluate(
        """() => [...document.querySelectorAll(
            '.lf-command-reference [role=option][data-lf-command]')]
          .filter((row) => !row.closest('[hidden]'))
          .map((row) => [row.dataset.lfCommand,
            [...row.querySelectorAll('kbd')].map((key) => key.textContent).join(' ')])"""
    )


def test_the_reference_lists_each_key_where_its_press_lands(browser, serve):
    """Each key the reference shows beside a command is one whose press runs that
    command where `?` was pressed: `x` and `z` run the inner control's command, so the
    outer command shows only `y` and the outer note none, and an inner declaration of
    the same command that is dead leaves the outer one's `F8`. A section's heading
    stands where its first listed row does."""
    page = open_page(browser, serve(NOTED_PAGE))
    page.evaluate(NESTED_SCOPES)
    for key in ("x", "y", "z", "F8"):
        page.keyboard.press(key)
    assert page.evaluate("() => window.ran") == ["inner", "outer", "inner", "shared"]

    page.keyboard.press("?")
    expect(page.locator(".lf-command-reference")).to_be_visible()
    listed = dict(_listed(page))
    assert listed["test.inner"] == "x z", listed
    assert listed["test.outer"] == "y", listed
    assert listed["test.shared"] == "F8", listed
    assert "test.outer.note" not in listed, listed
    headings = page.evaluate(
        "() => [...document.querySelectorAll('.lf-command-reference h3:not([hidden])')]"
        ".map((h) => h.textContent)"
    )
    assert headings[0] == "In the outer box", headings
    page.get_by_role("option", name=re.compile(r"^Run shared\b")).click()
    assert page.evaluate("() => window.ran") == [
        "inner",
        "outer",
        "inner",
        "shared",
        "shared",
    ]


def test_a_picked_command_runs_only_on_the_target_it_was_listed_for(browser, serve):
    """A command picked from the reference runs where `?` was pressed. Where that place
    has gone, as a control removed while the reference stood, the command doesn't run
    on whatever shares its id where focus lands instead: the reference opens again and
    says so."""
    page = open_page(browser, serve(NOTED_PAGE))
    page.evaluate(
        """async () => {
      const { setContributedCommands } = await window.__lfCheckApi();
      const outer = document.createElement('div');
      outer.tabIndex = -1;
      const words = document.createElement('p');
      words.textContent = 'Words beside the control, where a landing can stand.';
      const inner = document.createElement('button');
      inner.id = 'inner-act';
      inner.textContent = 'Inner';
      outer.append(words, inner);
      document.querySelector('main').prepend(outer);
      window.ran = [];
      setContributedCommands(outer, { title: 'In the box', rows: [
        { id: 'test.act', keys: ['F7'], title: 'Run outer act',
          run: () => window.ran.push('outer') },
      ] });
      setContributedCommands(inner, { title: 'On the control', rows: [
        { id: 'test.act', keys: ['F7'], title: 'Run inner act',
          run: () => window.ran.push('inner') },
      ] });
      inner.focus();
    }"""
    )
    page.keyboard.press("F7")
    assert page.evaluate("() => window.ran") == ["inner"]
    reference = page.locator(".lf-command-reference")
    meta = reference.locator(".lf-command-reference-meta")

    # The control keeps its place but stops declaring the command: the box's command
    # of the same id would answer F7 there now, and the pick doesn't run it.
    page.keyboard.press("?")
    expect(reference).to_be_visible()
    page.evaluate(
        """async () => {
          const { setContributedCommands } = await window.__lfCheckApi();
          setContributedCommands(document.getElementById('inner-act'), null);
        }"""
    )
    page.get_by_role("option", name=re.compile(r"^Run inner act\b")).click()
    expect(meta).to_have_text("That command is no longer available")
    assert page.evaluate("() => window.ran") == ["inner"]
    page.keyboard.press("Escape")
    expect(reference).to_be_hidden()

    # The control goes while the reference stands.
    page.evaluate(
        """async () => {
          const { setContributedCommands } = await window.__lfCheckApi();
          const inner = document.getElementById('inner-act');
          setContributedCommands(inner, { title: 'On the control', rows: [
            { id: 'test.act', keys: ['F7'], title: 'Run inner act',
              run: () => window.ran.push('inner') },
          ] });
          inner.focus();
        }"""
    )
    page.keyboard.press("?")
    expect(reference).to_be_visible()
    page.evaluate("() => document.getElementById('inner-act').remove()")
    page.get_by_role("option", name=re.compile(r"^Run inner act\b")).click()
    expect(meta).to_have_text("That command is no longer available")
    assert page.evaluate("() => window.ran") == ["inner"]


def test_both_menu_routes_open_the_reference_where_the_user_was(browser, serve):
    """The menu's Keyboard shortcuts row and its search for a command both open the
    reference from where the user stood before stepping into the panel, so both find
    the command of the control the user was on."""
    page = open_page(browser, serve(NOTED_PAGE))
    page.evaluate(NESTED_SCOPES)
    reference = page.locator(".lf-command-reference")
    panel_menu(page).locator('.lf-fp-item[data-lf-row="keyboard"]').click()
    expect(reference.locator('[data-lf-command="test.inner"]')).to_have_count(1)
    page.keyboard.press("Escape")
    expect(reference).to_be_hidden()

    page.locator("#inner").focus()
    panel_menu(page)
    page.keyboard.type("Run inner")
    page.locator('[data-lf-walk-key="find-commands"]').click()
    search = page.get_by_role("combobox", name="Search commands")
    expect(search).to_have_value("Run inner")
    expect(reference.locator('[data-lf-command="test.inner"]')).to_have_count(1)


def test_question_mark_in_the_reference_follows_typing_and_the_preference(
    browser, serve
):
    """`?` in the reference's search is a character the user types. On a command, it
    puts the user back in the search while quick keyboard shortcuts are on, and does
    nothing while they are off."""
    page = open_page(browser, serve(NOTED_PAGE))
    page.keyboard.press("?")
    search = page.get_by_role("combobox", name="Search commands")
    expect(search).to_be_focused()
    search.fill("test")
    page.keyboard.press("?")
    expect(search).to_have_value("test?")

    quick = page.get_by_role("checkbox", name="Quick keyboard shortcuts")
    quick.uncheck()
    search.fill("")
    row = page.locator(".lf-command-reference-command").first
    row.focus()
    page.keyboard.press("?")
    expect(row).to_be_focused()
    quick.focus()
    page.keyboard.press("?")
    expect(quick).to_be_focused()
    quick.check()
    row.focus()
    page.keyboard.press("?")
    expect(search).to_be_focused()


def test_the_reference_announces_only_the_command_it_shows_chosen(browser, serve):
    """The line under the search says the chosen command while the results show it
    chosen, and goes back to the count once they don't."""
    page = open_page(browser, serve(NOTED_PAGE))
    page.keyboard.press("?")
    search = page.get_by_role("combobox", name="Search commands")
    meta = page.locator(".lf-command-reference-meta")
    search.fill("t next")
    page.keyboard.press("ArrowDown")
    expect(meta).to_have_text(re.compile(r"^Next thread or draft · t · ⏎ activate$"))
    page.get_by_role("checkbox", name="Quick keyboard shortcuts").uncheck()
    expect(
        page.locator('.lf-command-reference [role=option][aria-selected="true"]')
    ).to_have_count(0)
    expect(meta).to_have_text(re.compile(r" commands · ↑↓ choose · ⏎ activate$"))


def test_a_pick_runs_on_the_place_it_was_listed_for_whatever_object_declares_it(
    browser, serve
):
    """A pick runs the command where the reference found it: one declaration attached
    to the control and to the page's body runs nothing once the control has gone, though
    the body's still stands, and a control that declares its command afresh while the
    reference stands runs it, as its key would."""
    page = open_page(browser, serve(NOTED_PAGE))
    page.evaluate(
        """async () => {
          const { setContributedCommands } = await window.__lfCheckApi();
          const inner = document.createElement('button');
          inner.id = 'inner-shared';
          inner.textContent = 'Inner';
          document.querySelector('main').prepend(inner);
          window.ran = [];
          const declaration = { title: 'Shared', rows: [
            { id: 'test.shared-act', keys: ['F8'], title: 'Act here',
              run: () => window.ran.push(document.activeElement.id || 'BODY') },
          ] };
          setContributedCommands(document.body, declaration);
          setContributedCommands(inner, declaration);
          inner.focus();
        }"""
    )
    reference = page.locator(".lf-command-reference")
    meta = reference.locator(".lf-command-reference-meta")
    page.keyboard.press("?")
    expect(reference).to_be_visible()
    page.evaluate("() => document.getElementById('inner-shared').remove()")
    page.get_by_role("option", name=re.compile(r"^Act here\b")).click()
    expect(meta).to_have_text("That command is no longer available")
    assert page.evaluate("() => window.ran") == []
    page.keyboard.press("Escape")
    expect(reference).to_be_hidden()

    page.evaluate(
        """async () => {
          const { setContributedCommands } = await window.__lfCheckApi();
          const button = document.createElement('button');
          button.id = 'republished';
          button.textContent = 'Republished';
          document.querySelector('main').prepend(button);
          window.declare = () => setContributedCommands(button, { title: 'Again', rows: [
            { id: 'test.again', keys: ['F7'], title: 'Act again',
              run: () => window.ran.push('again') },
          ] });
          window.declare();
          button.focus();
        }"""
    )
    page.keyboard.press("?")
    expect(reference).to_be_visible()
    page.evaluate("() => window.declare()")
    page.get_by_role("option", name=re.compile(r"^Act again\b")).click()
    expect(reference).to_be_hidden()
    assert page.evaluate("() => window.ran") == ["again"]


def test_holding_enter_on_the_menu_row_opens_the_reference_and_runs_nothing(
    browser, serve
):
    """Enter held on the menu's Keyboard shortcuts row opens the reference once; the
    press repeating in its search runs no command."""
    page = open_page(browser, serve(NOTED_PAGE))
    row = panel_menu(page).locator('.lf-fp-item[data-lf-row="keyboard"]')
    row.focus()
    page.keyboard.down("Enter")
    reference = page.locator(".lf-command-reference")
    search = page.get_by_role("combobox", name="Search commands")
    expect(search).to_be_focused()
    page.keyboard.down("Enter")
    page.keyboard.down("Enter")
    page.keyboard.up("Enter")
    expect(reference).to_be_visible()
    expect(search).to_be_focused()


def test_a_keycap_shows_only_the_keys_that_work_where_it_opened(browser, serve):
    """A row whose keys a nearer scope takes in part shows the keys left to it, not its
    label for all of them; a row shows no key whose own command stands unavailable;
    and from a field, a command reached through Go-to shows no `g`, which the field
    types."""
    html = leaf_page(
        "keycaps",
        """<h1 id="title">Keycaps</h1>
<p>Words to read.</p>
<label>Note <input id="note" type="text" /></label>""",
    )
    page = open_page(browser, serve(html))
    page.evaluate(
        """async () => {
          const { setContributedCommands } = await window.__lfCheckApi();
          const outer = document.createElement('div');
          outer.id = 'arrows-outer';
          const inner = document.createElement('button');
          inner.id = 'arrows-inner';
          inner.textContent = 'Inner';
          outer.append(inner);
          document.querySelector('main').append(outer);
          window.ran = [];
          setContributedCommands(outer, { title: 'Outer box', rows: [
            { id: 'test.arrows', keys: ['ArrowLeft', 'ArrowRight'], label: '← →',
              title: 'Move along' },
            { id: 'test.routes', keys: ['F7', 'F8'], title: 'Routes',
              runFromCommandReference: false, routes: [
                { id: 'test.routes.f7', binding: 'F7', title: 'Seven',
                  run: () => window.ran.push('F7') },
                { id: 'test.routes.f8', binding: 'F8', title: 'Eight',
                  when: () => false, run: () => window.ran.push('F8') },
              ] },
          ] });
          setContributedCommands(inner, { title: 'Inner control', rows: [
            { id: 'test.left', keys: ['ArrowLeft'], title: 'Inner left',
              run: () => window.ran.push('left') },
          ] });
          inner.focus();
        }"""
    )
    page.keyboard.press("F7")
    assert page.evaluate("() => window.ran") == ["F7"]
    page.keyboard.press("?")
    reference = page.locator(".lf-command-reference")
    expect(reference).to_be_visible()

    def keys(command):
        return reference.locator(
            f'[role=option][data-lf-command="{command}"] kbd'
        ).all_text_contents()

    expect(reference.locator('[data-lf-command="test.arrows"]')).to_have_count(1)
    assert keys("test.arrows") == ["→"], keys("test.arrows")
    assert keys("test.routes") == ["F7"], keys("test.routes")
    page.keyboard.press("Escape")
    expect(reference).to_be_hidden()

    page.locator("#note").focus()
    panel_menu(page).locator('.lf-fp-item[data-lf-row="keyboard"]').click()
    expect(reference).to_be_visible()
    for command in ("navigation.page-map", "navigation.panel.threads"):
        assert "g" not in keys(command), (command, keys(command))


def test_opening_reads_each_command_a_bounded_number_of_times(browser, serve):
    """Opening the reference asks each command for its keys and whether it is available
    a number of times that doesn't grow with how many commands, each with a key of its
    own, stand beside it."""
    page = open_page(browser, serve(NOTED_PAGE))
    reference = page.locator(".lf-command-reference")

    def asked(n):
        page.evaluate(
            """async (n) => {
              const { setContributedCommands } = await window.__lfCheckApi();
              const box = document.createElement('button');
              box.className = 'counted';
              box.textContent = 'Counted';
              document.querySelector('main').prepend(box);
              window.asked = 0;
              const letters = [...'abcdefghijklmnopqrstuvwxyz'];
              const keys = [
                ...['Alt', 'Mod+Alt', 'Alt+Shift', 'Mod+Alt+Shift'].flatMap((mods) =>
                  letters.map((letter) => `${mods}+${letter}`)),
                ...[...'0123456789'].flatMap((digit) => [`Alt+${digit}`, `Mod+Alt+${digit}`]),
              ];
              setContributedCommands(box, { title: 'Counted', rows: Array.from(
                { length: n }, (_, k) => ({
                  id: `test.counted${n}.c${k}`, title: `Counted ${k}`,
                  keys: () => { window.asked += 1; return [keys[k]]; },
                  when: () => { window.asked += 1; return true; },
                  run: () => {},
                })) });
              box.focus();
              window.asked = 0;
            }""",
            n,
        )
        # The press and the reading it starts run in one task, before any frame paints
        # the page's keys, which read the commands too.
        count = page.evaluate(
            """async () => {
              const { referenceOpening } = await import(
                '/runtime/panel/page-keys/command-reference.js');
              const { readAtom } = await import('/runtime/base/state-atom.js');
              window.asked = 0;
              document.activeElement.dispatchEvent(new KeyboardEvent('keydown',
                { key: '?', bubbles: true, cancelable: true }));
              while (!readAtom(referenceOpening)?.captured) await Promise.resolve();
              return window.asked;
            }"""
        )
        expect(reference).to_be_visible()
        page.keyboard.press("Escape")
        expect(reference).to_be_hidden()
        page.evaluate(
            """async () => {
              const { setContributedCommands } = await window.__lfCheckApi();
              for (const box of document.querySelectorAll('.counted')) {
                setContributedCommands(box, null);
                box.remove();
              }
            }"""
        )
        return count

    few, many = asked(8), asked(64)
    assert few > 0
    assert many <= 8 * few + 8, (few, many)


def test_a_label_shows_only_where_every_key_it_names_works(browser, serve):
    """A row whose label names keys the quick shortcuts preference turns off shows the
    keys left to it, there and on opening again."""
    page = open_page(browser, serve(NOTED_PAGE))
    page.evaluate(
        """async () => {
          const { setContributedCommands } = await window.__lfCheckApi();
          const button = document.createElement('button');
          button.id = 'labelled';
          button.textContent = 'Labelled';
          document.querySelector('main').prepend(button);
          window.ran = [];
          setContributedCommands(button, { title: 'Labelled', rows: [
            { id: 'test.labelled', keys: ['z', 'F9'], label: 'z / F9',
              title: 'Labelled act', run: () => window.ran.push('labelled') },
          ] });
          button.focus();
        }"""
    )
    reference = page.locator(".lf-command-reference")
    keys = reference.locator('[role=option][data-lf-command="test.labelled"] kbd')
    page.keyboard.press("?")
    expect(keys).to_have_text(["z / F9"])
    page.get_by_role("checkbox", name="Quick keyboard shortcuts").uncheck()
    expect(keys).to_have_text(["F9"])
    page.keyboard.press("Escape")
    expect(reference).to_be_hidden()
    page.locator("#labelled").focus()
    panel_menu(page).locator('.lf-fp-item[data-lf-row="keyboard"]').click()
    expect(reference).to_be_visible()
    expect(keys).to_have_text(["F9"])


def test_a_door_s_keys_show_wherever_they_work_touch_or_not(browser, serve):
    """A command reached through Go-to shows the presses that reach it wherever they
    work, on a device with a touch screen and a keyboard as on one without."""
    context = browser.new_context(
        viewport={"width": 1280, "height": 800}, has_touch=True
    )
    page = open_page(browser, serve(NOTED_PAGE), context=context)
    assert page.evaluate("() => matchMedia('(pointer: coarse)').matches")
    page.keyboard.press("?")
    reference = page.locator(".lf-command-reference")
    expect(reference).to_be_visible()
    threads = reference.locator(
        '[role=option][data-lf-command="navigation.panel.threads"] kbd'
    )
    expect(threads).to_have_text(["g", "T"])


def test_a_key_leaf_leaves_to_the_browser_is_listed_where_it_works(browser, serve):
    """In a dialog the page opened, Escape is the browser's, which closes it; a row
    that names that press is listed beside the commands that work there."""
    page = open_page(browser, serve(NOTED_PAGE))
    page.evaluate(
        """async () => {
          const { setContributedCommands } = await window.__lfCheckApi();
          const dialog = document.createElement('dialog');
          dialog.id = 'external';
          const button = document.createElement('button');
          button.textContent = 'Inside';
          dialog.append(button);
          document.querySelector('main').append(dialog);
          setContributedCommands(dialog, { title: 'In the external dialog', rows: [
            { id: 'test.dismiss', keys: ['Escape'], title: 'Dismiss external dialog' },
          ] });
          dialog.showModal();
          button.focus();
        }"""
    )
    page.keyboard.press("?")
    reference = page.locator(".lf-command-reference")
    expect(reference).to_be_visible()
    expect(
        reference.locator('[role=option][data-lf-command="test.dismiss"] kbd')
    ).to_have_count(1)
    page.keyboard.press("Escape")
    expect(reference).to_be_hidden()
    page.keyboard.press("Escape")
    expect(page.locator("#external")).not_to_have_attribute("open", "")


# A page's own handling of a step back: none; an update of the entry once the step has
# committed, while Leaf still lands it; or a handler that fails after the commit.
PAGE_HANDLERS = {
    "plain": None,
    "page-updates-entry": """() => navigation.addEventListener('currententrychange',
        (event) => {
          if (event.navigationType === 'traverse')
            queueMicrotask(() => navigation.updateCurrentEntry(
              { state: navigation.currentEntry.getState() }));
        })""",
    "page-handler-fails": """() => navigation.addEventListener('navigate', (event) => {
          if (event.navigationType === 'traverse' && event.canIntercept)
            event.intercept({ handler: () => Promise.reject(new Error('page')) });
        })""",
}


@pytest.mark.parametrize("handler", list(PAGE_HANDLERS))
@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_going_back_under_the_reference_lands_where_going_back_does(
    request, serve, engine, handler
):
    """Going back in the browser's history while the reference stands moves the user
    to the place they came from, so the reference closes as the step commits, and the
    step shows the earlier thread at its address and puts focus where it does with no
    reference open, whatever the page's own handler does with the step. No pick then
    runs a command meant for the place they left."""
    url = serve(NOTED_PAGE)
    first, second = (
        append_carried_log_record(
            serve.page_dir,
            {"kind": "comment", "author": "user", "revision": 1, "text": text},
        )["id"]
        for text in ("The first thought.", "The second thought.")
    )
    page = open_page(request.getfixturevalue(engine), url)
    if PAGE_HANDLERS[handler]:
        page.evaluate(PAGE_HANDLERS[handler])
    open_panel_thread(page, first)
    reference = page.locator(".lf-command-reference")
    shown = page.locator(PANEL_THREAD)

    def back_from_the_second(reference_open):
        # From the first thread's view, `t` moves on to the second.
        rendered(page)
        page.locator(f'{PANEL_THREAD}[data-lf-thread="{first}"]').focus()
        page.keyboard.press("t")
        expect(shown).to_have_attribute("data-lf-thread", second)
        rendered(page)
        expect(shown).to_be_focused()
        if reference_open:
            page.keyboard.press("?")
            expect(reference).to_be_visible()
        page.go_back()
        expect(shown).to_have_attribute("data-lf-thread", first)
        expect(reference).to_be_hidden()
        rendered(page)
        return page.evaluate(
            """() => {
              const at = document.activeElement;
              return [location.search,
                [...document.querySelectorAll('.lf-fp-view')]
                  .filter((view) => view.checkVisibility())
                  .map((view) => [view.dataset.lfRoute, view.dataset.lfThread ?? null]),
                at?.tagName ?? null, at?.className ?? null,
                at?.closest('.lf-fp-view')?.dataset.lfThread ?? null];
            }"""
        )

    plain = back_from_the_second(False)
    under = back_from_the_second(True)
    assert under == plain, (under, plain)
    assert [event["kind"] for event in events_model.read_events(serve.page_dir)].count(
        "resolve"
    ) == 0


def test_a_row_shows_no_key_whose_press_runs_another_declaration(browser, serve):
    """A row shows a key only where its press runs that row's own declaration. A control
    that declares its own press, inside a box that binds F8 to a different press of the
    same control, lists the command the reference runs, the control's, with no F8: F8
    runs the box's."""
    page = open_page(browser, serve(NOTED_PAGE))
    page.evaluate(
        """async () => {
          const { setContributedCommands } = await window.__lfCheckApi();
          const box = document.createElement('div');
          const button = document.createElement('button');
          button.id = 'pressed';
          button.textContent = 'Pressed';
          window.ran = [];
          box.append(button);
          document.querySelector('main').prepend(box);
          setContributedCommands(box, { title: 'Outer box', rows: [
            { id: 'test.press', keys: ['F8'], title: 'Press it', control: button,
              run: () => window.ran.push('outer') },
          ] });
          setContributedCommands(button, { title: 'On the control', rows: [
            { id: 'test.press', title: 'Press it', control: button,
              run: () => window.ran.push('inner') },
          ] });
          button.focus();
        }"""
    )
    page.keyboard.press("F8")
    assert page.evaluate("() => window.ran") == ["outer"]
    page.keyboard.press("?")
    reference = page.locator(".lf-command-reference")
    row = reference.locator('[role=option][data-lf-command="test.press"]')
    expect(row).to_have_count(1)
    expect(row.locator("kbd")).to_have_count(0)
    row.click()
    expect(reference).to_be_hidden()
    assert page.evaluate("() => window.ran") == ["outer", "inner"]


def test_a_navigation_the_page_cancels_keeps_the_reference_and_its_words(
    browser, serve
):
    """A step back the page cancels leaves the user where they were, so the reference
    stays open with the words typed into its search."""
    page = open_page(browser, serve(NOTED_PAGE))
    page.evaluate("() => { location.hash = 'first'; location.hash = 'second'; }")
    page.wait_for_url(re.compile(r"#second$"))
    page.evaluate(
        """() => {
          window.cancelled = 0;
          navigation.addEventListener('navigate', (event) => {
            if (event.navigationType === 'traverse' && event.cancelable) {
              window.cancelled += 1;
              event.preventDefault();
            }
          });
        }"""
    )
    page.keyboard.press("?")
    search = page.get_by_role("combobox", name="Search commands")
    expect(search).to_be_focused()
    page.keyboard.type("thread")
    page.evaluate("() => history.back()")
    page.wait_for_function("() => window.cancelled > 0")
    expect(page.locator(".lf-command-reference")).to_be_visible()
    expect(search).to_have_value("thread")
    assert page.evaluate("() => location.hash") == "#second"


def test_a_page_s_push_under_the_reference_ends_it_and_runs_nothing(browser, serve):
    """A page's script pushing a fragment entry while the reference stands moves the
    user to another place: the reference closes as the push commits, and an Enter
    meant for the command it showed runs nothing. The words typed into its search,
    which the user didn't put away, are where the next `?` starts."""
    page = open_page(browser, serve(NOTED_PAGE))
    page.evaluate(
        """async () => {
          const { setContributedCommands } = await window.__lfCheckApi();
          const button = document.createElement('button');
          button.id = 'pushed';
          button.textContent = 'Pushed';
          document.querySelector('main').prepend(button);
          window.ran = [];
          setContributedCommands(button, { title: 'Pushed', rows: [
            { id: 'test.pushed', keys: ['F7'], title: 'Pushed act',
              run: () => window.ran.push('pushed') },
          ] });
          button.focus();
        }"""
    )
    reference = page.locator(".lf-command-reference")
    page.keyboard.press("?")
    search = page.get_by_role("combobox", name="Search commands")
    expect(search).to_be_focused()
    page.keyboard.type("Pushed act")
    expect(reference.locator('[data-lf-command="test.pushed"]')).to_have_count(1)
    page.evaluate("() => { location.hash = 'after'; }")
    expect(reference).to_be_hidden()
    # The words leave the screen with the reference, kept for its next opening.
    consume_browser_errors(page, {"code": "words-left-screen", "words": "Pushed act"})
    page.keyboard.press("Enter")
    rendered(page)
    assert page.evaluate("() => window.ran") == []
    page.locator("#pushed").focus()
    page.keyboard.press("?")
    expect(search).to_have_value("Pushed act")


@pytest.mark.parametrize("dialog", ["Page Map", "About this page"])
@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_going_back_leaves_page_map_and_about_standing(request, serve, engine, dialog):
    """A step back with Page Map or About open goes through and leaves the dialog as it
    stands."""
    page = open_page(request.getfixturevalue(engine), serve(NOTED_PAGE))
    page.evaluate("() => { location.hash = 'first'; location.hash = 'second'; }")
    page.wait_for_url(re.compile(r"#second$"))
    if dialog == "Page Map":
        page.keyboard.press("g")
        page.keyboard.press("Shift+p")
    else:
        panel_control(page, "inspection").click()
    shown = page.get_by_role("dialog", name=dialog, exact=True)
    expect(shown).to_be_visible()
    page.evaluate(
        """() => {
          window.stepped = false;
          navigation.addEventListener('navigatesuccess', () => (window.stepped = true),
            { once: true });
        }"""
    )
    page.go_back()
    page.wait_for_url(re.compile(r"#first$"))
    page.wait_for_function("() => window.stepped")
    expect(shown).to_be_visible()


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_going_back_with_the_image_viewer_open_goes_through(request, serve, engine):
    """A step back with the image viewer open goes through, as it does with no viewer
    open."""
    url = serve(
        leaf_page(
            "Image",
            f"""<h1>Image</h1>
      <figure id="diagram"><a href="/media/{DIAGRAM}">
        <img src="/media/{DIAGRAM}" alt="Release flow"></a></figure>""",
        ),
        media={f"media/{DIAGRAM}": DIAGRAM_SVG},
    )
    page = open_page(request.getfixturevalue(engine), url)
    page.evaluate("() => { location.hash = 'first'; location.hash = 'second'; }")
    page.wait_for_url(re.compile(r"#second$"))
    page.locator("#diagram a").click()
    viewer = page.get_by_role("dialog", name="Image preview")
    expect(viewer).to_be_visible()
    page.evaluate(
        """() => {
          window.stepped = false;
          navigation.addEventListener('navigatesuccess', () => (window.stepped = true),
            { once: true });
        }"""
    )
    page.go_back()
    page.wait_for_url(re.compile(r"#first$"))
    page.wait_for_function("() => window.stepped")


# A command that records the address it runs at, on a control the user stands on.
RECORDING_CONTROL = """async () => {
  const { setContributedCommands } = await window.__lfCheckApi();
  const button = document.createElement('button');
  button.id = 'recording';
  button.textContent = 'Recording';
  document.querySelector('main').prepend(button);
  window.records = [];
  setContributedCommands(button, { title: 'Recording', rows: [
    { id: 'test.record', keys: ['F7'], title: 'Record this place',
      run: () => window.records.push(location.hash) },
  ] });
  button.focus();
}"""


def test_a_move_as_the_reference_opens_ends_it(browser, serve):
    """A page that moves the user as the reference takes focus, as a `focusin` handler
    pushing a fragment does, moves them away from the place the reference read: it
    ends, and no pick runs at the new place."""
    page = open_page(browser, serve(NOTED_PAGE))
    page.evaluate("() => { location.hash = 'from-focusin'; }")
    page.wait_for_url(re.compile(r"#from-focusin$"))
    page.evaluate(RECORDING_CONTROL)
    page.evaluate(
        """() => document.addEventListener('focusin', (event) => {
          if (!window.pushed && event.target.matches?.('.lf-search-input')) {
            window.pushed = true;
            location.hash = 'to-focusin';
          }
        }, true)"""
    )
    page.keyboard.press("?")
    page.wait_for_function("() => window.pushed")
    page.wait_for_url(re.compile(r"#to-focusin$"))
    expect(page.locator(".lf-command-reference")).to_be_hidden()
    page.keyboard.press("Enter")
    rendered(page)
    assert page.evaluate("() => window.records") == []


def test_words_a_move_interrupts_come_back_whole_with_their_selection(browser, serve):
    """The words in the reference's search as a move ends it, the last one typed
    included, come back on the next opening with the selection they had."""
    page = open_page(browser, serve(NOTED_PAGE))
    page.evaluate(RECORDING_CONTROL)
    search = page.get_by_role("combobox", name="Search commands")
    reference = page.locator(".lf-command-reference")

    # The page moves on the very keystroke that completes the word.
    page.evaluate(
        """() => document.addEventListener('input', (event) => {
          if (event.target.value === 'page' && !window.pushed) {
            window.pushed = true;
            location.hash = 'typed';
          }
        }, true)"""
    )
    page.keyboard.press("?")
    expect(search).to_be_focused()
    page.keyboard.type("page")
    expect(reference).to_be_hidden()
    consume_browser_errors(page, {"code": "words-left-screen", "words": "page"})
    page.locator("#recording").focus()
    page.keyboard.press("?")
    expect(search).to_have_value("page")

    # A selection drawn backwards comes back as it was.
    search.fill("page map")
    search.evaluate("input => input.setSelectionRange(1, 4, 'backward')")
    page.evaluate("() => { location.hash = 'selected'; }")
    expect(reference).to_be_hidden()
    consume_browser_errors(page, {"code": "words-left-screen", "words": "page map"})
    page.locator("#recording").focus()
    page.keyboard.press("?")
    expect(search).to_have_value("page map")
    assert search.evaluate(
        "input => [input.selectionStart, input.selectionEnd, input.selectionDirection]"
    ) == [1, 4, "backward"]
