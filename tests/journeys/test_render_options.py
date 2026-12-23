"""Options, samples, and decision presentation tests."""

import re

import pytest
from interact_support import (
    end_work_on,
    record_claim,
    working,
)
from playwright.sync_api import expect
from render_cases_interaction import (
    EXHIBIT_EXTENT,
    QUESTION_PAGE,
    QUESTION_WITH_CONTEXT_PAGE,
    SAMPLE_EXAMPLES,
    live_url,
)
from render_harness import (
    SAMPLE_PAGE,
    active_digit_bindings,
    available_commands,
    expect_key_faces,
    leaf_page,
    open_page,
    open_views_holding,
    resized,
    round_trip,
    sending,
    stamp_page,
    told,
    wait_for_revision,
    write,
)

from leaf.log import event_log as events_model
from leaf.source.render_probes import rendered, start_near_work, wait_until_ready
from leaf_dev.browser import PANEL_THREAD

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_selected_question_keeps_one_action_context_while_tab_reaches_its_field(
    browser, serve
):
    """The question owns its numbered actions wherever focus stands inside it.

    Tab traverses the real controls without replacing that action map. Another option is
    the next numbered route into its shared text box rather than an Enter alias on a mark.
    """
    url = serve(QUESTION_WITH_CONTEXT_PAGE)
    page = open_page(browser, url)

    page.keyboard.press("m")
    mark = page.locator("#storage-evict .lf-pick")
    # The question's own numbered actions are what the keys reach, under the one context the
    # question owns, with Escape's way out of the current location beside them as it is
    # anywhere the user is holding something.
    assert active_digit_bindings(page) == "1–3"
    assert "Escape" in available_commands(page)["navigation.release"]
    option_hints = page.locator("#storage-options lf-option .lf-key-badge")
    expect_key_faces(option_hints, "1", "2")
    expect(option_hints.first).to_be_visible()
    write_hint = page.locator("#storage-options .lf-another > .lf-key-badge")
    box = page.locator("#storage-options .lf-another leaf-text")
    expect_key_faces(write_hint, "3")
    expect(write_hint).to_be_visible()

    # Enter has no invented meaning on the question or an option mark. Tab enters the real
    # controls, while the same question-owned numbers and binding badges remain visible there.
    page.keyboard.press("Enter")
    expect(page.locator("#storage-decision")).to_be_focused()
    page.keyboard.press("3")
    expect(box).to_be_focused()
    expect(write_hint).to_be_hidden()
    page.close()

    page = open_page(browser, serve(QUESTION_WITH_CONTEXT_PAGE))
    page.keyboard.press("m")
    mark = page.locator("#storage-evict .lf-pick")
    box = page.locator("#storage-options .lf-another leaf-text")
    page.keyboard.press("Tab")
    expect(mark).to_be_focused()
    expect(mark).to_have_attribute("role", "checkbox")
    expect(mark).to_have_attribute("aria-checked", "false")
    expect_key_faces(
        page.locator("#storage-options lf-option .lf-key-badge[data-lf-key-face]"),
        "1",
        "2",
    )
    assert active_digit_bindings(page) == "1–3"
    assert "Escape" in available_commands(page)["navigation.release"]
    page.keyboard.press("Enter")
    expect(mark).to_be_focused()
    expect(box).not_to_be_focused()
    expect(page.locator("#storage-options lf-option[selected]")).to_have_count(0)

    # The controls remain in document order: the other mark, then the text box.
    # An option title is one line: Shift+Enter leaves it intact; Enter submits it.
    page.keyboard.press("Tab")
    expect(page.locator("#storage-stop .lf-pick")).to_be_focused()
    page.keyboard.press("Tab")
    expect(box).to_be_focused()
    write(box, "Keep both layers")
    expect(box).to_have_attribute("one-line", "")
    page.keyboard.press("Shift+Enter")
    expect(box).to_have_js_property("value", "Keep both layers")
    expect(box).to_have_attribute("aria-keyshortcuts", "Enter Meta+Enter Control+Enter")
    expect(page.locator("#storage-options lf-option[data-lf-added]")).to_have_count(0)
    page.keyboard.press("Enter")
    added = page.locator("#storage-options lf-option[data-lf-added]")
    expect(added).to_contain_text("Keep both layers")
    expect(added.locator(".lf-option-words")).to_have_css("white-space", "normal")
    expect(added.locator("br")).to_have_count(0)
    page.close()

    page = open_page(browser, serve(QUESTION_WITH_CONTEXT_PAGE))
    page.keyboard.press("m")
    page.keyboard.press("Tab")
    mark = page.locator("#storage-evict .lf-pick")
    expect(mark).to_be_focused()
    page.keyboard.press("2")
    expect(page.locator("#storage-stop")).to_have_attribute("selected", "")
    chosen = page.locator("#storage-stop .lf-pick")
    # The digit acts within the question without turning binding selection into focus
    # navigation; the user remains on the control they tabbed to.
    expect(mark).to_be_focused()
    expect(chosen).to_have_attribute("role", "checkbox")
    expect(chosen).to_have_attribute("aria-checked", "true")
    expect(page.locator("#storage-options .lf-another leaf-text")).not_to_be_focused()
    page.close()

    # Native focus scrolling reads the floating panel as part of the root scrollport's
    # unavailable foot. In a phone window the field otherwise lands underneath the panel:
    # geometrically in the viewport, but neither visible nor operable as the next stop.
    #
    # Short enough that the question's own foot is under the panel when the user arrives,
    # which is the only arrangement in which the claim can be read at all. With the whole
    # question on screen a Tab stop is already where the browser would put it, nothing
    # scrolls, and the reading goes green over the travel it is about; the assertion
    # before the presses says so rather than leaving it to the window's height to be
    # right. Chrome's focus scroll moves a stop only when it stands wholly outside the
    # padded band, so the window is one where the arrival leaves the field wholly under
    # the panel.
    page = open_page(browser, serve(QUESTION_WITH_CONTEXT_PAGE))
    resized(page, 390, 600)
    clearance = """() => document.querySelector('.lf-fp-card').getBoundingClientRect().top
      - document.querySelector('#storage-options .lf-another')
        .getBoundingClientRect().bottom"""
    page.keyboard.press("m")
    covered = page.evaluate(clearance)
    assert covered < 0, f"the arrival left the add field {covered}px clear of the panel"
    for _ in range(3):
        page.keyboard.press("Tab")
    box = page.locator("#storage-options .lf-another leaf-text")
    expect(box).to_be_focused()
    # The browser's own reveal can leave the field under the panel; Leaf lands a Tab's
    # arrival above it at the next render (readings/landing-scroll.js, `landArrival`),
    # so the reading waits for that render rather than racing it.
    rendered(page)
    landed = page.evaluate(clearance)
    assert landed >= 0, f"the panel covers the add field by {-landed}px"


def test_a_widget_without_a_thread_says_what_the_agent_is_doing(browser, serve):
    """A page widget is a first-class work subject even before anybody comments.

    A board card receives its page-edge margin entry without inventing a comment
    thread. Unrelated versions leave the board claim in force, while a claim made on v2
    does not leak backward into a pinned v1 tab.
    """
    work_page = QUESTION_PAGE.replace(
        '<h1 id="h">Three jobs</h1>',
        '<h1 id="h">Three jobs</h1>\n'
        # A board left at its own width is wider than the column, so its card's row
        # would be a pin, which a status-only row never is; one within the column
        # stands its row in the rail.
        '<lf-board id="work-board" style="max-width: 20rem">'
        '<lf-column id="work-now" label="In flight">\n'
        '  <lf-card id="card-migration" label="Run the migration"><strong>Run the migration</strong> '
        "Check the shard before cutover.</lf-card>\n"
        '</lf-column><lf-column id="work-next" label="Next"></lf-column>\n'
        '<lf-column id="work-done" label="Done"></lf-column></lf-board>',
    )
    url = serve(work_page)
    page = open_page(browser, live_url(url))
    d = serve.page_dir
    record_claim(d)

    def claim(subject, detail):
        working(d, detail, subject=subject)
        told(page)

    claim("card-migration", "checking the shard")

    card_button = page.locator(
        '[data-lf-margin-for="card-migration"] > .lf-margin-marker'
    )
    expect(card_button).to_have_attribute("data-lf-kinds", "activity")
    expect(card_button).to_be_visible()
    expect(card_button.locator(".lf-margin-entry-icon")).to_have_attribute(
        "data-lf-icon", "activity"
    )
    expect(card_button).to_have_attribute(
        "aria-label", re.compile("checking the shard")
    )
    card_button.click()
    expect(page.locator(".lf-live")).to_contain_text("checking the shard")
    expect(page.locator(".lf-page-thread")).to_have_count(0)
    expect(page.locator(PANEL_THREAD)).to_have_count(0)
    expect(page.locator("#card-migration .lf-msg-sending")).to_have_count(0)
    expect(card_button).to_have_class(re.compile(r"\blf-margin-entry\b"))
    card_button.evaluate("node => { node.dataset.identityProbe = 'kept' }")

    # An unrelated version leaves the card coordinate in force.
    stamp_page(d, work_page, "Elsewhere")
    wait_for_revision(page, 2)
    expect(card_button).to_have_attribute("data-identity-probe", "kept")

    # A task opened on v2 belongs to v2 and does not appear in a pinned v1 page.
    end_work_on(d, "card-migration")
    claim("card-migration", "checking the fallback")
    expect(card_button).to_have_attribute(
        "aria-label", re.compile("checking the fallback")
    )
    pinned = open_page(browser, url, pin=True)
    expect(
        pinned.locator('[data-lf-margin-for="card-migration"] > .lf-margin-marker')
    ).to_have_count(0)
    pinned.close()

    end_work_on(d, "card-migration")
    stamp_page(d, work_page, "Local work complete")
    wait_for_revision(page, 3)
    expect(page.locator(".lf-msg-sending")).to_have_count(0)


@pytest.mark.parametrize(
    "source",
    [SAMPLE_PAGE, *SAMPLE_EXAMPLES],
    ids=["fixture", *(p.stem for p in SAMPLE_EXAMPLES)],
)
def test_the_frame_stands_evenly_round_the_exhibit(source, browser, serve):
    """A quoted or interactive sample's frame keeps the same room above and below its
    exhibit as beside it, and the "quoted" note stands outside the frame. A table cell
    is a margin barrier, so an outermost block's margin that the frame doesn't trim
    shows as extra room. The theme trims only the sample's direct children, so every
    sample in the corpus is read, since a child that draws no box could hand its
    margins on."""
    page = open_page(browser, serve(source))
    start_near_work(page)
    samples = page.locator("lf-sample").evaluate_all(
        "elements => elements.map(sample => sample.id)"
    )
    assert samples, "this page declares no sample: the reading below asserts nothing"
    for spec in samples:
        sample = page.locator(f"#{spec}")
        open_views_holding(page, sample)
        assert sample.evaluate("el => el.checkVisibility()"), (
            f"{spec} remained hidden after opening its tabs"
        )
        # A live sample's frame is its page's own, with no exhibit of this page inside.
        if sample.locator(":scope > .lf-sample-view").count():
            continue
        exhibit = page.evaluate(EXHIBIT_EXTENT, spec)
        room = sample.evaluate(
            """(el, exhibit) => {
                const style = getComputedStyle(el), note = getComputedStyle(el, '::before');
                const box = el.getBoundingClientRect();
                const above = note.display === 'table-caption'
                  ? parseFloat(note.height) + parseFloat(note.marginBottom) : 0;
                return {
                  beside: parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft),
                  top: exhibit.top - box.top - above,
                  bottom: box.bottom - exhibit.bottom,
                };
            }""",
            exhibit,
        )
        assert abs(room["top"] - room["beside"]) <= 1, (spec, room)
        assert abs(room["bottom"] - room["beside"]) <= 1, (spec, room)


def test_a_settled_pick_reads_from_the_log_across_versions_export_and_undo(
    browser, serve, tmp_path
):
    """Settling a page pick via `leaf task status … done` without echoing `selected`
    into markup keeps the pick in `<lf-options settled>`, `/versions/vN.html`, and
    `--export`, and lets ⌘Z withdraw the pick cleanly."""
    from click.testing import CliRunner

    from leaf.commands import cli as cli_model

    source = leaf_page(
        "Rollout choice",
        '<lf-group id="rollout-q" label="How should it roll out?">'
        "<h2>How should it roll out?</h2>"
        '<lf-options id="rollout">'
        '<lf-option id="flag-first" label="Flag first">'
        "<strong>Flag first</strong> Ship behind a flag.</lf-option>"
        '<lf-option id="backfill-first" label="Backfill first">'
        "<strong>Backfill first</strong> Run the backfill first.</lf-option>"
        "</lf-options></lf-group>",
    )
    v1_url = serve(source)
    page = open_page(browser, live_url(v1_url))
    d = serve.page_dir

    # User picks an option; no `selected` is written back into markup.
    with sending(page, "the pick"):
        page.locator("#backfill-first").click()
    round_trip(page)
    [pick] = [
        event
        for event in events_model.read_events(d)
        if event["kind"] == "action" and event["widget"] == "rollout"
    ]

    # Agent marks the group `settled` without echoing `selected`, stamps v2, and
    # settles the pick explicitly with `leaf task status … done`.
    settled_source = source.replace(
        '<lf-options id="rollout">', '<lf-options id="rollout" settled>'
    )
    stamp_page(d, settled_source, "Applied backfill-first")
    wait_for_revision(page, 2)
    done = CliRunner().invoke(
        cli_model.cli, ["task", "status", str(d), pick["id"], "done"]
    )
    assert done.exit_code == 0, done.output
    told(page)

    # Settled row reads the pick from the log, not from markup.
    settled_row = page.locator("#rollout .lf-settled")
    expect(settled_row).to_contain_text("Settled: Backfill first")

    # `/versions/v2.html` and `--export --runtime` also render the pick from the log.
    pinned = open_page(
        browser, v1_url.replace("/versions/v1.html", "/versions/v2.html")
    )
    expect(pinned.locator("#rollout .lf-settled")).to_contain_text(
        "Settled: Backfill first"
    )
    pinned.close()

    exported = tmp_path / "rollout-choice.html"
    res = CliRunner().invoke(
        cli_model.cli, ["page", "export", str(d), "--runtime", "-o", str(exported)]
    )
    assert res.exit_code == 0, res.output
    offline = browser.new_page()
    offline.goto(exported.as_uri(), wait_until="load")
    wait_until_ready(offline, fixed_server=True)
    expect(offline.locator("#rollout .lf-settled")).to_contain_text(
        "Settled: Backfill first"
    )
    offline.close()

    # ⌘Z Undo on the settled pick withdraws it cleanly from the log and UI.
    page.keyboard.press("ControlOrMeta+z")
    round_trip(page)
    assert any(
        event["kind"] == "undo" and event["undoes"] == pick["id"]
        for event in events_model.read_events(d)
    )
    expect(settled_row).to_have_text("Settled")
    settled_row.click()
    expect(page.locator("#rollout lf-option[selected]")).to_have_count(0)
