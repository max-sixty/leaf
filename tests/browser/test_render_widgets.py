"Board, suggestion, question, and widget composition tests."

import pytest
from interact_support import (
    wait_for,
)
from playwright.sync_api import expect
from render_cases_interaction import (
    NESTED_PROPOSAL_PAGE,
    live_url,
)
from render_cases_widgets import (
    BAD_CHARTS,
)
from render_harness import (
    BOARD_PAGE,
    consume_browser_errors,
    leaf_page,
    open_page,
    round_trip,
    told,
)

from leaf.log import event_log as events_model

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_moved_card_keeps_its_title_beside_its_grip(browser, serve):
    """A card the user moved says so to a screen reader with a word written before its
    title, and the title still stands where it stood, level with the grip, rather than
    dropping below the grip's room and pushing every card under it down."""
    page = open_page(browser, serve(BOARD_PAGE))
    title_top = """card => card.querySelector('strong').getBoundingClientRect().top
      - card.getBoundingClientRect().top"""
    card = page.locator("#card-heater")
    before = card.evaluate(title_top)
    card.locator(".lf-grip").focus()
    page.keyboard.press("Enter")
    page.keyboard.press("ArrowRight")
    page.keyboard.press("Enter")
    round_trip(page)
    expect(card.locator(".lf-quiet")).to_have_text("my change")
    assert card.evaluate(title_top) == before


CARD_FACE_PAGE = leaf_page(
    "card face",
    """
<h1 id="h">Sprint</h1>
<lf-board id="sprint">
  <lf-column id="col-todo" label="Todo">
    <lf-card id="card-heater" label="Heated perch"><strong>Heated perch</strong>
      <small class="lf-tag">M</small> Wiring the south feeder.
      <strong>Blocked:</strong> the outlet is outdoors.
      <details id="heater-why"><summary>Why the south feeder</summary>
        <p>It gets the morning sun.</p></details>
    </lf-card>
    <lf-card id="card-baffle" label="Squirrel baffle"><strong>Squirrel baffle</strong></lf-card>
  </lf-column>
  <lf-column id="col-done" label="Done"></lf-column>
</lf-board>
""",
)


def test_a_card_keeps_its_detail_open_through_a_revision_and_a_move(browser, serve):
    """A card's face is its leading title, its tags and a sentence, and its history waits
    in a closed `<details>` the user opens. A bold word later in its prose stays in its
    sentence rather than taking the title's line. Once open, the detail stays open while
    the agent rewrites the card and while the user moves it, as any control the user is
    working stays as they left it."""
    page = open_page(browser, live_url(serve(CARD_FACE_PAGE)))
    card = page.locator("#card-heater")
    bold = card.locator(":scope > strong").nth(1)
    assert bold.evaluate("el => getComputedStyle(el).display") == "inline"
    why = page.locator("#heater-why")
    why.locator("summary").click()
    expect(why).to_have_attribute("open", "")

    (serve.page_dir / "index.html").write_text(
        CARD_FACE_PAGE.replace("Wiring the south feeder.", "Wired the south feeder.")
    )
    told(page)
    expect(card).to_contain_text("Wired the south feeder.")
    expect(why).to_have_attribute("open", "")

    card.locator(".lf-grip").focus()
    page.keyboard.press("Enter")
    page.keyboard.press("ArrowRight")
    page.keyboard.press("Enter")
    round_trip(page)
    expect(page.locator("#col-done #card-heater")).to_have_count(1)
    expect(why).to_have_attribute("open", "")


def test_suggestion_emphasis_skips_generated_interface_between_changed_words(
    browser, serve
):
    """A changed span may cross a nested widget without painting its generated UI."""
    page = open_page(browser, serve(NESTED_PROPOSAL_PAGE))
    page.locator('[data-lf-margin-for="route-ask"] .lf-margin-marker').click()
    page.locator("#route .lf-pick").first.focus()
    badges = page.locator("#route lf-option .lf-key-badge")
    expect(
        page.locator("#route lf-option .lf-key-badge[data-lf-binding-badge]")
    ).to_have_count(2)
    expect(badges).to_have_text(["1", "2"])

    # The emphasis is painted with static ranges, read here as live ones.
    emphasis = """() => [...(CSS.highlights.get('lf-sug-ins') ?? [])].map(painted => {
      const range = document.createRange();
      range.setStart(painted.startContainer, painted.startOffset);
      range.setEnd(painted.endContainer, painted.endOffset);
      return range;
    })"""
    assert page.locator("#nested-change lf-new > p").evaluate(
        f"""node => ({emphasis})().some(range => range.intersectsNode(node.firstChild))"""
    ), "the proposal has to carry word-level insertion emphasis"
    assert badges.evaluate_all(
        f"""nodes => {{
          const ranges = ({emphasis})();
          return nodes.map(node =>
            ranges.some(range => range.intersectsNode(node.firstChild)));
        }}"""
    ) == [
        False,
        False,
    ], (
        "the authored change's emphasis crossed into the obligation's generated key hints"
    )


def test_a_body_the_module_cannot_draw_says_why_beside_its_source(browser, serve):
    """The body is the author's, and the author is the only party who can fix it, so a
    refusal says what is wrong and keeps the source readable: code that does not parse,
    in the parser's own words, a chart with no name for a user who cannot see it, a call
    to something Plot does not export, a drawing Plot already made, which is how Plot's
    own examples end, a height the page could not have laid out before the chart
    drew, and an option given per datum, such as an offset or an inset, where Plot takes
    one number for the whole mark. The author hears the same words as the page's
    `error` event, naming the chart, since the user seeing the box is not the author
    seeing it."""
    said = {
        "bad-syntax": "Unexpected token",
        "bad-label": "ariaLabel",
        "bad-mark": "Plot.barz is not a function",
        "bad-drawn": "rather than Plot.plot(...)",
        "bad-height": "as data-height on the element",
        "bad-offset": "marks[0] (text): dy is not a number",
        "bad-inset": "marks[0] (bar): insetTop is not a number",
    }
    # Each refusal is the chart's own, so every bad body stands on one page.
    source = leaf_page(
        "bad charts",
        '<h1 id="t">Bad</h1>\n'
        + "\n".join(
            f'<lf-chart id="{chart_id}"><pre>\n{body}\n</pre></lf-chart>'
            for chart_id, body in BAD_CHARTS.items()
        ),
    )
    page = open_page(browser, serve(source))
    reports = {chart_id: f'<lf-chart id="{chart_id}"> failed: ' for chart_id in said}
    for chart_id, words in said.items():
        expect(page.locator(f"#{chart_id} .lf-error")).to_contain_text(words)
        source = page.locator(f"#{chart_id} > pre")
        expect(source).to_have_text(BAD_CHARTS[chart_id])
        expect(source).to_be_visible()
    reported = wait_for(
        lambda: [
            event["text"]
            for event in events_model.read_events(serve.page_dir)
            if event["kind"] == "error"
        ],
        lambda texts: len(texts) >= len(said),
        failure="not every refused chart reached the log as an error",
    )
    consume_browser_errors(page, *reports.values())
    for chart_id, words in said.items():
        mine = [text for text in reported if text.startswith(reports[chart_id])]
        assert len(mine) == 1 and words in mine[0], (chart_id, reported)
    assert len(reported) == len(said), reported
