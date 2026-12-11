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
    leaf_page,
    open_page,
    panel_control,
    panel_menu,
    panel_view,
    put_preview_away,
    resized,
    round_trip,
    sending,
    tab_onto,
)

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
    """A first render's retained Close invokes the command its Escape key names."""
    page = open_page(browser, serve(CONTROL_LABEL_PAGE))
    page.keyboard.press("?")
    reference = page.locator(".lf-command-reference")
    expect(reference).to_have_attribute("open", "")
    expect(reference).to_be_visible()
    # The catalog is captured before the native dialog opens and takes focus. Its
    # own instructions must still appear on that first opening.
    for command in ["next", "previous", "activate"]:
        expect(
            reference.locator(
                f'[data-lf-command="command.reference.command.{command}"].lf-command-reference-row'
            )
        ).to_have_count(1)
    expect(
        reference.locator(
            '[data-lf-command="command.reference.close"].lf-command-reference-row'
        )
    ).to_have_count(1)
    page.get_by_role("combobox", name="Search commands").fill("comment")
    page.get_by_role("button", name="Close the command reference").click()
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
    for command in [
        "test.projected-only",
        "response.reaction.choose",
        "response.move",
        "response.activate",
        "response.close",
    ]:
        expect(
            help_el.locator(
                f'.lf-command-reference-command[data-lf-command="{command}"]'
            )
        ).to_have_count(1)

    # The reference advertises the whole palette even while its controls are closed.
    expect(
        help_el.locator('[role=option][data-lf-command="response.reaction.choose"] kbd')
    ).to_have_text("1–6")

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
        '.lf-command-reference-command[data-lf-command="thread.resolution.resolve"]'
    )
    page.evaluate(
        """() => {
          window.__commandReferenceSearch = document.querySelector(
            '.lf-command-reference-search');
          window.__commandReferenceResults = document.querySelector(
            '.lf-command-reference-results');
          window.__resolutionCommandKeys = document.querySelector(
            '[data-lf-command="thread.resolution.resolve"] .lf-binding-sequence');
          window.__resolutionCommandFirstKey = window.__resolutionCommandKeys.querySelector(
            'kbd');
        }"""
    )

    search.fill("rresolve")
    search.evaluate("input => input.setSelectionRange(1, 1)")
    page.keyboard.type(" ")
    expect(search).to_have_value("r resolve")
    assert search.evaluate("input => input.selectionStart") == 2
    page.keyboard.press("ArrowDown")
    expect(search).to_be_focused()
    expect(result).to_have_attribute("data-lf-selected", "true")

    search.fill("r")
    expect(result).to_have_attribute("data-lf-selected", "true")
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
          window.__resolutionCommandKeys === document.querySelector(
            '[data-lf-command="thread.resolution.resolve"] .lf-binding-sequence') &&
          window.__resolutionCommandFirstKey === document.querySelector(
            '[data-lf-command="thread.resolution.resolve"] .lf-binding-sequence kbd')"""
    )

    search.fill("no command has these words")
    expect(reference.locator(".lf-rows-empty")).to_be_visible()
    assert search.evaluate("input => input.ariaActiveDescendantElement") is None
    search.fill("r resolve")
    expect(result).to_have_attribute("data-lf-selected", "false")
    assert page.evaluate(
        """() =>
          window.__resolutionCommandKeys === document.querySelector(
            '[data-lf-command="thread.resolution.resolve"] .lf-binding-sequence') &&
          window.__resolutionCommandFirstKey === document.querySelector(
            '[data-lf-command="thread.resolution.resolve"] .lf-binding-sequence kbd')"""
    )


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

    def read_options_section(page):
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
    assert ["option.reach", "Move to an option", ["⇥"]] in multi_catalog["rows"]
    assert "While answering" not in multi_catalog["headings"]
    assert "On a reaction" not in multi_catalog["headings"]

    # Keyless label rows across the reference keep their keycaps.
    reference = multi.locator(".lf-command-reference")
    for command, chip in [
        ("option.reach", "⇥"),
        ("aim.comment", re.compile(r"^(⌥|Alt) click$")),
        ("design.mode.comment", "click"),
        ("draw.mode.stroke", "drag"),
    ]:
        expect(
            reference.locator(f'[role=option][data-lf-command="{command}"] kbd')
        ).to_have_text(chip)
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
    On this page, keeps that order when toggling Quick shortcuts, and still dispatches
    the group's digit routes."""
    page = open_page(browser, serve_obligations(serve, comments=1))

    # Focused on an option group: `In the options` promotes to section #1 without splitting
    # into `While answering`, and toggling Quick shortcuts keeps it first while hiding 1–9
    # and preserving keyless gesture chips (`⇥`, `⌥ click`). The group opens with its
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

    quick = reference.get_by_role("checkbox", name="Quick keyboard shortcuts")
    quick.uncheck()
    headings_quick_off = page.evaluate(
        "() => [...document.querySelectorAll('.lf-command-reference h3')].map(h => h.textContent)"
    )
    assert headings_quick_off == headings, (headings, headings_quick_off)
    expect(choose.locator("kbd")).to_have_count(0)
    expect(
        reference.locator('[role=option][data-lf-command="option.reach"] kbd')
    ).to_have_text("⇥")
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
    """A widget registers its scope at upgrade, and the set the reference walks is
    insertion-ordered, so read in that order the sections would come out in whatever
    order the modules happened to finish in, which differs between two reads of the same
    build. A reference whose headings move between loads is one a user cannot learn the
    shape of, and any assertion on it flakes rather than fails.

    So the widgets' sections read in the order the page holds them. Asserted twice over:
    the same page loaded twice gives the same list, and that list is the document's own
    order rather than any order at all — a stable-but-wrong order would pass the first
    check alone."""
    url = serve(CONTROL_LABEL_PAGE)
    seen = []
    for _ in range(2):
        page = open_page(browser, url)
        page.keyboard.press("?")
        expect(page.locator(".lf-command-reference")).to_be_visible()
        seen.append(
            page.evaluate(
                "() => [...document.querySelectorAll('.lf-command-reference h3')].map(h => h.textContent)"
            )
        )
        page.close()

    assert seen[0] == seen[1], f"the reference reordered between loads: {seen}"
    assert "On a tab" in seen[0], seen[0]


def test_the_reference_lists_each_of_the_panel_s_keys_once(browser, serve):
    """Read once for the leaf's menu and once for the open view, the floating panel's
    section would list ↑ ↓ Home End twice under the same words. One walk over the open
    view's list, the menu's among them and Versions' Compare buttons too, lists each
    walk key once, beside the ← → that turn the panel's tabs and the ← → that cross a
    version row to its Compare."""
    page = open_page(browser, serve(LONG_PAGE))
    page.keyboard.press("?")
    expect(page.locator(".lf-command-reference")).to_be_visible()
    rows = page.evaluate(
        """() => {
          const listed = []; let inside = false;
          for (const row of document.querySelectorAll(
            '.lf-command-reference h3, .lf-command-reference [role=option]')) {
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
        ("panel.floating.rows.previous", "Previous row"),
        ("panel.floating.rows.next", "Next row"),
        ("panel.floating.rows.first", "First row"),
        ("panel.floating.rows.last", "Last row"),
        ("panel.floating.tabs", "Move through the tabs"),
        ("panel.floating.versions.column", "Switch between version and Compare"),
    ], rows
    assert [keys for _, keys, _ in rows] == ["↑", "↓", "home", "end", "← →", "← →"], (
        rows
    )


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
