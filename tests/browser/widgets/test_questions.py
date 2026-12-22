"""Questions: how options lay out and answers clear, the keyboard walk and its arrival, the
digit bindings and badges a question projects, and the ring around a decision."""

import hashlib
import re

import pytest
from in_page import landing
from interact_support import WIDGET_FIXTURES, append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import (
    CURRENT_QUESTION,
    KEYBOARD_HINT_REGISTRY,
    QUESTION_IN_A_CARD_PAGE,
    QUESTION_WITH_CONTEXT_PAGE,
    QUESTIONS_IN_ORDER,
    QUESTIONS_PAGE,
    SEATED_QUESTION_LAYER,
    SEATED_QUESTION_WIDGETS,
    SUGGESTION_IN_CONTEXT_PAGE,
    answered_comment,
    live_url,
    serve_questions,
)
from render_cases_layout import SHOT_SRC, SHOTS, solid_png
from render_cases_navigation import BINDING_BADGE_PAGE, actions
from render_harness import (
    active_digit_bindings,
    available_commands,
    expect_comment_notes,
    expect_questions_answered,
    holding,
    leaf_page,
    open_page,
    panel_control,
    resized,
    round_trip,
    scroll_settled,
    stamp_page,
    undo,
    wait_for_revision,
    write,
)

from browser.widgets import (
    expect_accept_all,
    observe_live_region,
)
from leaf.source.render_probes import rendered
from leaf_dev.browser import text_field
from leaf_dev.example_data import named_source

pytestmark = pytest.mark.shifts_unsurveyed


ACROSS_QUESTION = """
  <lf-group id="{id}" label="How long should logs be kept?">
    <hgroup><p>Retention</p><h3 id="{id}-h">How long should logs be kept?</h3></hgroup>
    <figure><table id="{id}-figure">
      <thead><tr><th>Store</th><th align="right">Daily GB</th></tr></thead>
      <tbody><tr><td>Hot</td><td align="right">40</td></tr>
        <tr><td>Warm</td><td align="right">120</td></tr></tbody>
    </table></figure>
    <lf-options id="{id}-choice"{across}{width}>
      <lf-option id="{id}-7" label="7 days"><strong>7 days</strong> The cheapest.
        <lf-options id="{id}-nested">
          <lf-option id="{id}-hot" label="Hot only"><strong>Hot only</strong> Drop warm at once.</lf-option>
          <lf-option id="{id}-both" label="Both tiers"><strong>Both tiers</strong> Keep warm a week.</lf-option>
        </lf-options>
      </lf-option>
      <lf-option id="{id}-30" label="30 days"><strong>30 days</strong> Covers every incident review.</lf-option>
      <lf-option id="{id}-90" label="90 days"><strong>90 days</strong> Covers a quarter's audit.</lf-option>
    </lf-options>
    <p>Whichever you pick, the hot tier keeps a day.</p>
  </lf-group>
"""


ACROSS_QUESTION_PAGE = leaf_page(
    "options laid across",
    "<h1>Retention</h1>"
    + ACROSS_QUESTION.format(id="across", width="", across=" across")
    + ACROSS_QUESTION.format(id="down", width="", across=""),
)


ACROSS_WIDE_OPTIONS_PAGE = leaf_page(
    "options laid across the wide measure",
    "<h1>Retention</h1>"
    + ACROSS_QUESTION.format(id="wide", width=' data-width="wide"', across=" across"),
)


PICTURED_QUESTION = """
  <lf-group id="{id}" label="Should each item say where it sits in the plan?">
    <h3 id="{id}-h">Should each item say where it sits in the plan?</h3>
    <lf-options id="{id}-choice"{width}>
      <lf-option id="{id}-yes" label="Show the goal and step"><strong>Show the goal and step</strong> A line over each item.
        <p><a href="#{id}-yes-picture"><svg id="{id}-yes-picture" class="lf-drawing"
          viewBox="0 0 480 240" width="480" height="240" role="img"
          aria-label="Items under their step">
          <rect width="480" height="240" fill="none" stroke="currentColor" /></svg></a></p>
      </lf-option>
      <lf-option id="{id}-no" label="Leave the list as it is"><strong>Leave the list as it is</strong> Items as today.
        <p><a href="#{id}-no-picture"><svg id="{id}-no-picture" class="lf-drawing"
          viewBox="0 0 480 240" width="480" height="240" role="img" aria-label="Items as today">
          <rect width="480" height="240" fill="none" stroke="currentColor" /></svg></a></p>
      </lf-option>
    </lf-options>
  </lf-group>
"""


CAPTURED_OPTION = """
      <lf-option id="captured-{side}" label="{title}">        <strong>{title}</strong> <a href="{src}"><img id="captured-{side}-picture" src="{src}" alt="{title}"></a>
      </lf-option>"""


ROWED_OPTION = """
      <lf-option id="rowed-{side}">{title}
        <svg id="rowed-{side}-picture" class="lf-drawing" viewBox="0 0 300 60" width="300"
          height="60" role="img" aria-label="{title}">
          <rect width="300" height="60" fill="none" stroke="currentColor" /></svg>
      </lf-option>"""


PICTURED_QUESTION_PAGE = leaf_page(
    "options holding their pictures",
    "<h1>Plan context</h1>"
    + PICTURED_QUESTION.format(id="pictured", width="")
    + PICTURED_QUESTION.format(id="widened", width=' data-width="wide"')
    + PICTURED_QUESTION.format(id="across", width=' data-width="wide" across')
    + '<lf-group id="captured" label="Which panel?"><h3 id="captured-h">Which panel?</h3><lf-options id="captured-choice">'
    + CAPTURED_OPTION.format(side="yes", title="Both lines", src=SHOT_SRC["before"])
    + CAPTURED_OPTION.format(side="no", title="One line", src=SHOT_SRC["after"])
    + "</lf-options></lf-group>"
    + '<lf-group id="rowed" label="Which route?"><h3 id="rowed-h">Which route?</h3><lf-options id="rowed-choice">'
    + ROWED_OPTION.format(side="yes", title="Along the fence")
    + ROWED_OPTION.format(side="no", title="Under the lawn")
    + "</lf-options></lf-group>"
    + '<lf-group id="worded" label="Which order?"><h3 id="worded-h">Which order?</h3><lf-options id="worded-choice">'
    + '<lf-option id="worded-yes" label="By owner"><strong>By owner</strong> Grouped.</lf-option>'
    + '<lf-option id="worded-no" label="By age"><strong>By age</strong> As today.</lf-option>'
    + "</lf-options></lf-group>",
)


def test_every_option_stands_apart_as_a_framed_card(browser, serve):
    """A live group draws its options as framed cards a gap apart, whatever they hold:
    a drawing, a capture, a titled case or bare words. So every question looks alike,
    and an author's `label` changes what Leaf calls an option, not how it looks.

    The cards read down unless the author asks for `across`, so each picture stands at
    the size its author gave it, in the reading column or a group given `data-width`;
    laid across, the cards keep the same gap between them."""
    media = {SHOT_SRC[name]: data for name, data in SHOTS.items()}
    page = open_page(browser, serve(PICTURED_QUESTION_PAGE, media=media))
    resized(page, 1440, 900)
    page.wait_for_function("[...document.images].every((i) => i.complete)")
    at = page.evaluate(
        """() => Object.fromEntries(
          ['pictured', 'widened', 'across', 'captured', 'rowed', 'worded'].map((id) => {
            const el = (s) => document.getElementById(`${id}-${s}`);
            const edge = (node) => parseFloat(getComputedStyle(node).borderTopWidth);
            const [yes, no] = ['yes', 'no'].map((s) => el(s).getBoundingClientRect());
            const group = el('choice');
            return [id, {
              tops: [yes, no].map((r) => Math.round(r.top)),
              lefts: [yes, no].map((r) => Math.round(r.left)),
              gap: Math.round(
                no.top >= yes.bottom ? no.top - yes.bottom : no.left - yes.right),
              spacing: parseFloat(getComputedStyle(group).rowGap),
              edges: {group: edge(group), options: ['yes', 'no'].map((s) => edge(el(s)))},
              pictures: ['yes', 'no'].map((s) =>
                Math.round(el(`${s}-picture`)?.getBoundingClientRect().width ?? 0)),
            }];
          }))"""
    )
    for id in ("pictured", "widened", "across", "captured", "rowed", "worded"):
        assert at[id]["edges"] == {"group": 0, "options": [1, 1]}, (id, at)
        assert at[id]["gap"] == at[id]["spacing"] > 0, (id, at)
    for id in ("pictured", "widened", "captured", "rowed", "worded"):
        assert at[id]["tops"][0] < at[id]["tops"][1], (id, at)
        assert at[id]["lefts"][0] == at[id]["lefts"][1], (id, at)
    assert at["across"]["tops"][0] == at["across"]["tops"][1], at
    for id in ("pictured", "widened"):
        assert at[id]["pictures"] == [480, 480], at
    assert at["captured"]["pictures"] == [600, 600], at
    # A pick looks the same whatever the option holds.
    for id in ("pictured", "rowed"):
        page.locator(f"#{id}-yes").click(position={"x": 60, "y": 12})
        expect(page.locator(f"#{id}-yes")).to_have_attribute("selected", "")
    page.mouse.move(0, 0)
    face = """el => { const s = getComputedStyle(el);
                      return [s.backgroundColor, s.boxShadow]; }"""
    picked = page.locator("#pictured-yes").evaluate(face)
    assert picked == page.locator("#rowed-yes").evaluate(face), picked
    assert picked != page.locator("#pictured-no").evaluate(face), picked


ACROSS_GEOMETRY = """(id) => {
  const box = (suffix) => document.getElementById(`${id}-${suffix}`).getBoundingClientRect();
  const cards = ['7', '30', '90'].map(box);
  return {
    figureBottom: box('figure').bottom,
    tops: cards.map((c) => Math.round(c.top)),
    lefts: cards.map((c) => Math.round(c.left)),
    widths: cards.map((c) => Math.round(c.width)),
    nested: ['hot', 'both'].map((s) => Math.round(box(s).top)),
    list: Math.round(box('choice').width),
    question: Math.round(document.getElementById(id).getBoundingClientRect().width),
  };
}"""


def test_options_marked_across_lay_across(browser, serve):
    """A group the author marks `across` sets its titled options side by side in columns
    of one width, under the figure before it, so the question, its figure and every
    option share a window. Where the row can't hold them all, they stack one to a row
    rather than leaving a card alone on a second. Where the heading sits, in an hgroup
    after an eyebrow, and a paragraph after the list change nothing. The arrangement
    belongs to the group marked: a group nested in one of its options keeps its options
    one to a row, and the same question, figure and all, keeps its cards reading down
    without `across`."""
    page = open_page(browser, serve(ACROSS_QUESTION_PAGE))
    resized(page, 1440, 900)
    wide = page.evaluate(ACROSS_GEOMETRY, "across")
    assert len(set(wide["tops"])) == 1, wide
    assert wide["tops"][0] >= wide["figureBottom"], wide
    assert wide["lefts"] == sorted(set(wide["lefts"])), wide
    assert wide["nested"][0] < wide["nested"][1], wide
    down = page.evaluate(ACROSS_GEOMETRY, "down")
    assert down["tops"] == sorted(set(down["tops"])), down
    assert len(set(down["lefts"])) == 1, down
    # Two of the three would fit across at this width.
    resized(page, 700, 900)
    middle = page.evaluate(ACROSS_GEOMETRY, "across")
    assert middle["tops"] == sorted(set(middle["tops"])), middle
    assert len(set(middle["lefts"])) == 1, middle


def test_compact_options_marked_across_lay_in_one_row_and_stack_when_narrow(
    browser, serve
):
    """Options that are names alone (no `label` attribute) with `across` sit side by side
    in one row where each gets its least width, and stack when narrower."""
    source = leaf_page(
        "compact options across",
        '<lf-group id="compact" label="Disposition">'
        '<h2 id="compact-h">Disposition</h2>'
        '<lf-options id="compact-choice" across closed>'
        '<lf-option id="c-refund">Refund</lf-option>'
        '<lf-option id="c-fix" recommended>Fix</lf-option>'
        '<lf-option id="c-escalate">Escalate to engineering</lf-option>'
        '<lf-option id="c-close">Close</lf-option>'
        "</lf-options></lf-group>",
    )
    page = open_page(browser, serve(source))
    read_boxes = """() => {
      const boxes = [...document.querySelectorAll('#compact-choice lf-option')]
        .map((el) => el.getBoundingClientRect());
      return {
        tops: boxes.map((box) => Math.round(box.top)),
        lefts: boxes.map((box) => Math.round(box.left)),
      };
    }"""
    resized(page, 1280, 800)
    wide = page.evaluate(read_boxes)
    assert len(set(wide["tops"])) == 1, wide
    assert wide["lefts"] == sorted(set(wide["lefts"])), wide
    # The option itself answers the pointer, so its mark declines the generic offer shadow.
    mark = page.locator("#c-fix .lf-pick")
    mark.hover()
    assert mark.evaluate("el => getComputedStyle(el).boxShadow") == "none"
    resized(page, 520, 800)
    narrow = page.evaluate(read_boxes)
    assert narrow["tops"] == sorted(set(narrow["tops"])), narrow
    assert len(set(narrow["lefts"])) == 1, narrow


def chipped_question(id, cards):
    """A question framing a drawing, its titled cards laid across; each card is
    (chips, title, attributes), its chips written before its title."""
    options = "".join(
        f'<lf-option id="{id}-{n}" label="{title}"{attributes}>'
        + "".join(f'<small class="lf-tag">{chip}</small>' for chip in chips)
        + f"<strong>{title}</strong><p>Its consequence.</p></lf-option>"
        for n, (chips, title, attributes) in enumerate(cards)
    )
    return (
        f'<lf-group id="{id}" label="Which fix first?"><h3 id="{id}-h">Which fix first?</h3>'
        '<svg class="lf-drawing" viewBox="0 0 480 60" role="img" aria-label="Loss by fix">'
        '<rect width="480" height="60" fill="none" stroke="currentColor" /></svg>'
        f'<lf-options id="{id}-choice" across>{options}</lf-options></lf-group>'
    )


CHIPPED_CARDS_PAGE = leaf_page(
    "cards laid across opening with chips",
    "<h1>Heat loss</h1>"
    + chipped_question(
        "some",
        [
            ([], "Seal the hatch", " recommended"),
            ([], "Glaze the bay", ""),
            (["risky"], "Insulate the floor", " selected"),
        ],
    )
    + chipped_question(
        "all",
        [
            (
                ["£180", "one afternoon", "needs the installer"],
                "Seal the hatch",
                " recommended",
            ),
            (["£1,180"], "Glaze the bay", ""),
            (["risky"], "Insulate the floor", ""),
        ],
    ),
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_cards_laid_across_align_their_titles_whatever_chips_open_them(
    request, serve, engine
):
    """Cards side by side read as one comparison, so each title stands on one line
    across the row whether its card opens with chips, with chips that wrap, or with none,
    and whether it is recommended or picked."""
    page = open_page(request.getfixturevalue(engine), serve(CHIPPED_CARDS_PAGE))
    resized(page, 1440, 900)
    at = page.evaluate(
        """(rows) => Object.fromEntries(rows.map((id) => {
          const cards = [...document.querySelectorAll(`#${id}-choice lf-option`)];
          const top = (card, part) =>
            Math.round(card.querySelector(part).getBoundingClientRect().top);
          return [id, {
            cards: cards.map((card) => Math.round(card.getBoundingClientRect().top)),
            titles: cards.map((card) => top(card, 'strong')),
          }];
        }))""",
        ["some", "all"],
    )
    for id, row in at.items():
        assert len(set(row["cards"])) == 1, f"{id}: the cards share a row: {row}"
        assert len(set(row["titles"])) == 1, f"{id}: titles misaligned: {row}"


def test_options_laid_across_fill_the_wide_measure_they_ask_for(browser, serve):
    """The column bounds a line of text, and no card's line is wider than its column, so
    options laid across and granted the wide measure lay their cards under all of it,
    inside the question's ring, rather than at the column beside an empty strip. Room
    for more columns than it has options holds no empty column beside them: the three
    cards share the whole row."""
    page = open_page(browser, serve(ACROSS_WIDE_OPTIONS_PAGE))
    resized(page, 1726, 900)
    at = page.evaluate(ACROSS_GEOMETRY, "wide")
    assert at["list"] > 720, at
    assert at["question"] >= at["list"], at
    assert len(set(at["tops"])) == 1, at
    # The cards stand apart, so the row runs from the first card's start to the last
    # card's end, gaps included.
    span = at["lefts"][-1] + at["widths"][-1] - at["lefts"][0]
    assert abs(span - at["list"]) <= 2, at


def test_pictures_in_options_laid_across_fit_the_window(browser, serve):
    """Pictures in options laid across cap at 60dvh while the cards share a row so a
    wide-and-short window keeps the row comparable without scrolling, keeping aspect
    ratio for bare images and author `width: 100%` rules alike. At Full HD the cap does
    not shrink normal portrait cards, narrow stacked rows drop the cap, and nested
    non-across options stay untouched."""
    portrait = solid_png(920, 1010, (210, 220, 235))
    portrait_src = f"/media/{hashlib.sha256(portrait).hexdigest()[:16]}.png"
    head = (
        "<style>"
        "#across-author figure { margin: 0; }"
        "#across-author figure img { display: block; width: 100%; height: auto; }"
        "</style>"
    )
    bare_cards = "".join(
        f'<lf-option id="bare-{i}" label="Route {i}">'
        f"<strong>Route {i}</strong><p>Summary {i}.</p>"
        f'<figure><img id="bare-img-{i}" src="{portrait_src}" alt="Route {i}"></figure>'
        "</lf-option>"
        for i in (1, 2, 3)
    )
    author_cards = "".join(
        f'<lf-option id="auth-{i}" label="Auth {i}">'
        f"<strong>Auth {i}</strong><p>Summary {i}.</p>"
        f'<figure><img id="auth-img-{i}" src="{portrait_src}" alt="Auth {i}"></figure>'
        "</lf-option>"
        for i in (1, 2, 3)
    )
    nested_cards = (
        f'<lf-option id="outer-1" label="Outer 1"><strong>Outer 1</strong>'
        f'<lf-options id="nested-down">'
        f'<lf-option id="nested-opt" label="Inner"><strong>Inner</strong>'
        f'<img id="nested-img" src="{portrait_src}" alt="Inner"></lf-option>'
        f"</lf-options></lf-option>"
        f'<lf-option id="outer-2" label="Outer 2"><strong>Outer 2</strong></lf-option>'
    )
    source = leaf_page(
        "pictured options laid across",
        "<h1>Route choice</h1>"
        f'<lf-group id="g-bare" label="Bare"><lf-options id="across-bare" across data-width="available">{bare_cards}</lf-options></lf-group>'
        f'<lf-group id="g-auth" label="Author"><lf-options id="across-author" across data-width="available">{author_cards}</lf-options></lf-group>'
        f'<lf-group id="g-nested" label="Nested"><lf-options id="across-nested" across data-width="available">{nested_cards}</lf-options></lf-group>',
        head=head,
    )
    page = open_page(browser, serve(source, media={portrait_src: portrait}))
    read = """() => {
      const box = (el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return {
          w: Math.round(r.width),
          h: Math.round(r.height),
          maxBlock: cs.maxBlockSize,
          objectFit: cs.objectFit,
        };
      };
      return {
        bare: box(document.getElementById('bare-img-1')),
        bareCardH: Math.round(document.getElementById('bare-1').getBoundingClientRect().height),
        bareTops: [1, 2, 3].map((i) => Math.round(document.getElementById(`bare-${i}`).getBoundingClientRect().top)),
        auth: box(document.getElementById('auth-img-3')),
        authCardH: Math.round(document.getElementById('auth-3').getBoundingClientRect().height),
        nested: box(document.getElementById('nested-img')),
      };
    }"""

    # Wide-and-short (1920x720, 60dvh = 432px): across cards cap at 432px with aspect
    # ratio preserved so each card fits inside the 720px window.
    resized(page, 1920, 720)
    page.wait_for_function(
        "[...document.images].every((i) => i.complete && i.naturalWidth > 0)"
    )
    wide_short = page.evaluate(read)
    assert len(set(wide_short["bareTops"])) == 1, wide_short
    assert wide_short["bare"]["h"] == 432, wide_short
    assert abs(wide_short["bare"]["w"] - round(432 * 920 / 1010)) <= 1, wide_short
    assert wide_short["bare"]["objectFit"] == "contain", wide_short
    assert wide_short["bareCardH"] <= 720, wide_short
    assert wide_short["auth"]["h"] == 432, wide_short
    assert wide_short["auth"]["objectFit"] == "contain", wide_short
    assert wide_short["authCardH"] <= 720, wide_short
    assert wide_short["nested"]["maxBlock"] == "none", wide_short

    # Full HD (1920x1080, 60dvh = 648px): portrait cards naturally fit under 60dvh so
    # width and height are not shrunk.
    resized(page, 1920, 1080)
    fhd = page.evaluate(read)
    assert len(set(fhd["bareTops"])) == 1, fhd
    assert 432 < fhd["bare"]["h"] < 648, fhd
    assert fhd["bare"]["w"] == fhd["auth"]["w"], fhd
    assert fhd["bare"]["h"] == fhd["auth"]["h"], fhd

    # A window too narrow for two cards side by side: the cap lifts.
    resized(page, 440, 720)
    narrow = page.evaluate(read)
    assert len(set(narrow["bareTops"])) == 3, narrow
    assert narrow["bare"]["maxBlock"] == "none", narrow
    assert narrow["auth"]["maxBlock"] == "none", narrow


def test_ideas_shortlist_survives_revision_and_can_reopen(browser, serve):
    """Ordinary choices retain the implementation set and a reversible Done."""
    example = named_source("ideas-to-implement")
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True
    )
    page = open_page(browser, live_url(serve(example)), context=context)
    choices = page.locator("#ideas-shortlist")

    first = page.locator("#idea-shared-filters .lf-pick")
    first.focus()
    page.keyboard.press("1")
    round_trip(page)
    expect(page.locator("#idea-shared-filters")).to_have_attribute("selected", "")
    choices.get_by_text("Export the filtered table", exact=True).tap()
    round_trip(page)
    expect(page.locator("#idea-csv-export")).to_have_attribute("selected", "")

    done = choices.get_by_role(
        "button", name="Done: these picks are complete", exact=True
    )
    done.tap()
    round_trip(page)
    expect_questions_answered(page, "1/1")

    revised = example.read_text().replace(
        "a new API endpoint", "a permission-checked API endpoint"
    )
    wait_for_revision(
        page, stamp_page(serve.page_dir, revised, "Clarify export scope")["revision"]
    )
    expect(page.locator("#idea-shared-filters")).to_have_attribute("selected", "")
    expect(page.locator("#idea-csv-export")).to_have_attribute("selected", "")

    choices.get_by_role(
        "button", name="Undo Done: reopen these options", exact=True
    ).tap()
    round_trip(page)
    expect_questions_answered(page, "0/1")
    choices.get_by_text("Export the filtered table", exact=True).tap()
    round_trip(page)
    expect(page.locator("#idea-csv-export")).not_to_have_attribute("selected", "")
    undo(page)
    round_trip(page)
    expect(page.locator("#idea-csv-export")).to_have_attribute("selected", "")
    done.tap()
    round_trip(page)
    expect_questions_answered(page, "1/1")


def test_clearing_an_answer_reopens_its_question(browser, serve):
    """An answer verb with an empty recorded value leaves its question unanswered."""
    html = leaf_page(
        "question after a cleared pick",
        """
<lf-group id="release-decision" label="Ship this release?"><h1 id="release-decision-h">Ship this release?</h1>
  <lf-options id="release-options">
    <lf-option id="release-ship">Ship it</lf-option>
    <lf-option id="release-hold">Hold it</lf-option>
  </lf-options>
</lf-group>
""",
    )
    page = open_page(browser, serve(html))
    pick = page.locator("#release-ship .lf-pick")

    pick.click()
    round_trip(page)
    expect_questions_answered(page, "1/1")

    held = []
    page.route("**/api/event", lambda route: held.append(route))
    pick.click()
    holding(page, held, 1, "the cleared selection")
    # The pick clears under the user at once; whether that leaves the question unanswered
    # is the log's reading.
    expect(page.locator("#release-ship")).not_to_have_attribute("selected", "")

    held[0].continue_()
    page.unroute("**/api/event")
    round_trip(page)
    expect_questions_answered(page, "0/1")


def test_a_page_says_once_that_one_press_answers_and_says_when_each_answer_is_sent(
    browser, serve
):
    """A press is the whole answer, which circles alone don't say. The page's first
    question says it, and each question says its answer was sent, or a changed one, only
    once the log holds it. No option moves as the words change. A question its Done ends,
    or a settled one, says neither."""

    def question(id, attrs=""):
        return f"""
<lf-group id="{id}-q"><h2>Ship {id}?</h2>
  <lf-options id="{id}"{attrs}>
    <lf-option id="{id}-ship" label="Ship it"><strong>Ship it</strong> Today.</lf-option>
    <lf-option id="{id}-hold" label="Hold it"><strong>Hold it</strong> A week.</lf-option>
  </lf-options>
</lf-group>
"""

    page = open_page(
        browser,
        serve(
            leaf_page(
                "one press",
                "<h1>Releases</h1>"
                + question("past", " settled")
                + question("many", " multiple")
                + question("one")
                + question("two"),
            )
        ),
    )
    resized(page, 390, 844)
    offer = "One press sends your answer. You can change it."
    expect(page.locator("#one > [part~=says]")).to_have_text(offer)
    expect(page.locator("#past > [part~=says], #many > [part~=says]")).to_have_count(0)

    held = []
    for id, unanswered in (("one", offer), ("two", "")):
        says = page.locator(f"#{id} > [part~=says]")
        ship, hold = page.locator(f"#{id}-ship"), page.locator(f"#{id}-hold")
        expect(says).to_have_text(unanswered)
        stood = ship.evaluate("option => option.offsetTop")
        for option in (ship, hold):
            held.clear()
            page.route("**/api/event", lambda route: held.append(route))
            option.locator(".lf-pick").click()
            holding(page, held, 1, "the pick")
            expect(says).to_have_text("Sending…")

            held[0].continue_()
            page.unroute("**/api/event")
            round_trip(page)
            expect(says).to_have_text("Sent. Press another to change it.")
            assert ship.evaluate("option => option.offsetTop") == stood
        hold.locator(".lf-pick").click()
        round_trip(page)
        expect(says).to_have_text(unanswered)


def test_one_press_on_a_kept_pick_answers_the_question_asked_again(browser, serve):
    """A version that restates a single choice keeps the user's pick and asks again.
    The user answers by pressing the option they see picked, once: while the question
    is asked, a press on the pick confirms it rather than taking it back."""
    question = """
<lf-group id="release-decision" label="{ask}"><h1 id="release-decision-h">{ask}</h1>
  <lf-options id="release-options"{restated}>
    <lf-option id="release-ship">Ship it</lf-option>
    <lf-option id="release-hold">Hold it</lf-option>
  </lf-options>
</lf-group>
"""
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "a pick kept and asked again",
                    question.format(ask="Ship this release?", restated=""),
                )
            )
        ),
    )
    hold = page.locator("#release-hold")
    hold.locator(".lf-pick").click()
    round_trip(page)
    expect_questions_answered(page, "1/1")

    asked_again = stamp_page(
        serve.page_dir,
        leaf_page(
            "a pick kept and asked again",
            question.format(ask="Ship this release on Friday?", restated=" restated"),
        ),
        "Asks again: the release moved to Friday",
    )
    wait_for_revision(page, asked_again["revision"])
    expect_questions_answered(page, "0/1")
    expect(hold).to_have_attribute("selected", "")

    hold.locator(".lf-pick").click()
    round_trip(page)
    expect_questions_answered(page, "1/1")
    expect(hold).to_have_attribute("selected", "")


def test_a_question_a_live_revision_puts_first_is_the_one_that_says_one_press_answers(
    browser, serve
):
    def source(*asks):
        return leaf_page(
            "a question put first",
            "<h1>Releases</h1>"
            + "".join(
                f'<lf-group id="{id}-q" label="Ship {id}?"><lf-options id="{id}">'
                f'<lf-option id="{id}-yes">Yes</lf-option>'
                f'<lf-option id="{id}-no">No</lf-option></lf-options></lf-group>'
                for id in asks
            ),
        )

    page = open_page(browser, live_url(serve(source("old"))))
    offer = "One press sends your answer. You can change it."
    expect(page.locator("#old > [part~=says]")).to_have_text(offer)
    revised = stamp_page(serve.page_dir, source("new", "old"), "Asks a question first")
    wait_for_revision(page, revised["revision"])
    expect(page.locator("#new > [part~=says]")).to_have_text(offer)
    expect(page.locator("#old > [part~=says]")).to_have_text("")


def test_the_question_reading_counts_completed_questions_against_the_active_total(
    browser, serve
):
    """Two semantic readings, collected from declarations rather than from any tag.

    A count that queried `lf-suggestion:not([data-lf-state])` would be perfect for
    suggestions, and silently nothing for every other thing a page waits on. What
    makes an instance a question is the entry's own attribute condition, and the entry
    explicitly names which state verbs answer it — so this page's five active questions are
    one the user's logged pick answers, a live question, a change nobody has decided, and
    two explicit questions nested in tasks.

    The rest of the page is every way of not being one, and each is a way of getting
    it wrong: a group the author has settled, one that takes no picks at all, an
    exhibited decision inside a lf-sample, and a milestone at `blocked`, which is the same
    word on a widget whose entry does not declare it."""
    page = open_page(browser, serve_questions(serve))
    expect_questions_answered(page, "1/5")
    # The blanket answer counts the same list, narrowed to the one kind that declares
    # a verb for it, so the two numbers cannot describe different sets.
    expect_accept_all(page, 1)

    # Answering advances the numerator without erasing the denominator. A pick is state
    # the page itself carries, so the count follows the click; the suggestion's outcome
    # is in the log alone, so that one follows the round trip.
    page.locator("#lq-token").click()
    expect_questions_answered(page, "2/5")
    page.locator(
        "[data-lf-margin-for='sug-refill'] [data-lf-margin-entry-key=accept]"
    ).click()
    expect_questions_answered(page, "3/5")
    expect_accept_all(page, 0)

    # And clearing the pick asks again: an empty answer is no answer, which only a
    # reading of what the page carries can say.
    page.locator("#lq-token").click()
    expect_questions_answered(page, "2/5")


def test_a_key_walks_the_page_s_open_questions(browser, serve, subtests):
    """t/T step the open threads; m/M step the things the page is waiting on the user
    for. The category letter stays under one finger: lowercase advances and Shift goes
    back. Both walks repeat when held because walking often takes several presses.
    Both come round from either end to the other, so a press past the last question carries
    on from the first.

    The landing is marked on the question and stands the user on it, which is the same
    element the scroll has just brought to the top of the window — a walk that landed
    the control instead would put them on whatever the decision's context and evidence
    had pushed off the bottom of the screen. Its contributed actions are directly
    addressable there; the controls themselves remain the next Tab stops."""
    page = open_page(browser, serve_questions(serve))
    expect_questions_answered(page, "1/5")

    with subtests.test("the question stood on survives the window losing focus"):
        # Another app taking key focus for a moment, such as macOS verifying a newly
        # installed binary, blurs the question the user is located on but leaves it the
        # document's focused area, and the browser puts them back on it when the window
        # returns. The tab stop the walk lent the question is held through that blur.
        # Taking it back would make the question unfocusable while focused, the browser
        # would drop the user to the body, and the window would return without preserving
        # their current location.
        #
        # Headless Playwright cannot take system focus from its window, so the test
        # delivers the platform's blur at the question while it stays the focused area,
        # which is what the window losing focus does.
        first = page.locator(f"#{QUESTIONS_IN_ORDER[0]}")
        page.keyboard.press("m")
        expect(first).to_be_focused()
        first.evaluate("ask => ask.dispatchEvent(new FocusEvent('blur'))")
        expect(first).to_be_focused()
        expect(first).to_have_attribute("tabindex", "-1")

        # Moving off within the page still gives the stop back.
        page.keyboard.press("m")
        expect(page.locator(f"#{QUESTIONS_IN_ORDER[1]}")).to_be_focused()
        expect(first).not_to_have_attribute("tabindex", re.compile(".*"))

    with subtests.test("a landing with no focus event still gives its stop back"):
        # Focus placed while the page lacks system focus, as while the user is in
        # another app, moves the active element with no `focus` event. Playwright's
        # focus emulation always fires one, so the test drops the landing's.
        landed = page.locator(f"#{QUESTIONS_IN_ORDER[2]}")
        page.evaluate(
            "addEventListener('focus', (e) => e.stopImmediatePropagation(),"
            " {capture: true, once: true})"
        )
        page.keyboard.press("m")
        expect(landed).to_be_focused()
        expect(landed).to_have_attribute("tabindex", "-1")
        page.keyboard.press("m")
        expect(page.locator(f"#{QUESTIONS_IN_ORDER[3]}")).to_be_focused()
        expect(landed).not_to_have_attribute("tabindex", re.compile(".*"))

    # Off the walk and back at the page's start, so it starts from its first stop.
    page.locator("#h").click()
    page.evaluate("scrollTo({top: 0, behavior: 'instant'})")
    scroll_settled(page)
    expect(page.locator(CURRENT_QUESTION)).to_have_count(0)

    walked = []
    for expected in [*QUESTIONS_IN_ORDER, QUESTIONS_IN_ORDER[0]]:
        page.keyboard.press("m")
        # The ring is painted from the focus, in the frame after the press, so waiting
        # for it on the question this press stepped to is both the wait and the assertion —
        # a bare count would pass on the ring an earlier press left in place.
        expect(page.locator(f"#{expected}[data-lf-question]")).to_have_count(1)
        # And exactly one decision wears it, the user located in one place at a time.
        expect(page.locator(CURRENT_QUESTION)).to_have_count(1)
        # Walking changes the ring and not the durable progress count.
        expect_questions_answered(page, "1/5")
        walked.append(page.evaluate("document.activeElement.id"))
    assert walked == [
        *QUESTIONS_IN_ORDER,
        QUESTIONS_IN_ORDER[0],
    ], f"the walk landed on something else: {walked}"

    # And back from the first, round past its edge to the last. The step off a suggestion is
    # measured from the suggestion rather than from the ✓ Accept holding the focus —
    # that row is hoisted out into the page margin as a sibling of the block it decides,
    # so a walk reading it where it hangs would step back onto the change the user is
    # located on.
    for expected in reversed(QUESTIONS_IN_ORDER):
        page.keyboard.press("Shift+m")
        expect(page.locator(f"#{expected}[data-lf-question]")).to_have_count(1)
        expect(page.locator(CURRENT_QUESTION)).to_have_count(1)
        expect_questions_answered(page, "1/5")

    # Every request has an answering control, so the walk never has to leave a borrowed
    # tab stop on a question it has left. A generated custom element may be the public
    # role-bearing control itself, so a dash in its tag doesn't mean authored widget
    # paint. Question ids are the exact ownership boundary this assertion is about; the
    # current question alone may retain the stop that focus is using.
    expect(page.locator(CURRENT_QUESTION)).to_have_count(1)
    assert (
        page.evaluate(
            "ids => ids.filter(id => {"
            "  const ask = document.getElementById(id);"
            "  return ask.hasAttribute('tabindex') && !ask.hasAttribute('data-lf-question');"
            "})",
            QUESTIONS_IN_ORDER,
        )
        == []
    ), "a lent tab stop was left on a decision the user has walked off"

    # The overlay and the dispatcher offer it because there is something to reach.
    page.keyboard.press("?")
    expect(page.locator(".lf-command-reference")).to_contain_text("Next On Me")
    page.keyboard.press("Escape")
    assert "m" in available_commands(page).get("navigation.on-list.next", [])

    # Leaving the question takes the place off the count the way it takes the ring off the
    # page: a click into the prose is the user located nowhere in the list.
    page.locator("#h").click()
    expect(page.locator(CURRENT_QUESTION)).to_have_count(0)
    expect_questions_answered(page, "1/5")

    # An answered decision leaves the walk: deciding the change on its own control is where
    # the user now stands, and the next press reaches what followed it rather than the
    # change they have just settled. The control the user answered from keeps the
    # focus. It leaves the open walk while the completed/total count advances.
    page.locator(
        "[data-lf-margin-for='sug-refill'] [data-lf-margin-entry-key=accept]"
    ).click()
    expect_questions_answered(page, "2/5")
    page.keyboard.press("m")
    expect(page.locator("#t-baffles-decision[data-lf-question]")).to_have_count(1)
    expect(page.locator("#t-baffles-decision")).to_be_focused()
    expect_questions_answered(page, "2/5")


def test_a_question_arrival_starts_with_the_context_that_frames_it(browser, serve):
    """The decision is the question's whole reading region, not only its answer control.

    Were an options group both the state owner and the navigation target, then when the
    heading, premise, and evidence stood immediately above it, `m` would centre the
    options and make the user scroll backward before they could answer. The group the
    author names round the question encodes that broader unit while the nested
    `awaits` widget still owns the action: the walk rings the region, aligns its
    opening at the window's head, and stands the user on it.

    On it, and not on the control that answers it. The scroll puts the region's opening
    at the top of the window and the answering control is as far down as the context
    and evidence are long, so a walk landing on the control would tell the user to look
    at one thing while located on another they could not see, and their next Space
    would work it. The picks are the next Tab stops instead, which is what a
    stop at `tabindex: -1` on the region buys: it keeps its place in document order and
    everything inside the decision comes after it.
    """
    page = open_page(browser, serve(QUESTION_WITH_CONTEXT_PAGE))
    # Short enough that even the pick in the card's compact header falls under the
    # panel's band at the window's foot once the decision's opening is at its head,
    # which is the shape the fault has: the walk cannot both show the question and
    # stand the user on its answer.
    resized(page, 900, 230)

    # The options really do begin below context, and enough page follows the region for
    # aligning its start to be possible. Without either condition, centring the inner
    # widget could happen to look like the requested arrival.
    before = page.evaluate(
        """() => {
          const ask = document.getElementById('storage-decision').getBoundingClientRect();
          const options = document.getElementById('storage-options').getBoundingClientRect();
          return {context: options.top - ask.top,
                  room: document.scrollingElement.scrollHeight - document.scrollingElement.clientHeight};
        }"""
    )
    assert before["context"] > 100, (
        "the fixture has no meaningful context above the options"
    )
    assert before["room"] > 500, "the page has no room to put the decision at its start"

    page.keyboard.press("m")
    expect(page.locator("#storage-decision")).to_be_focused()
    expect(page.locator("#storage-decision")).to_have_attribute("data-lf-question", "1")
    expect(page.locator("#storage-options")).not_to_have_attribute(
        "data-lf-question", "1"
    )
    scroll_settled(page)
    # Where the user was left is on the screen the walk has just arranged, and the pick
    # the walk could stand them on instead is the measurement that says the two cannot
    # both be.
    position = page.evaluate(
        """() => ({
          top: document.activeElement.getBoundingClientRect().top,
          pick: document.querySelector('#storage-options lf-option .lf-pick')
            .getBoundingClientRect().top,
        })"""
    )
    # The room the page lands things in ends above the panel's band.
    position["height"] = landing.band(page)["bottom"]
    assert position["pick"] > position["height"], (
        f"the first pick is on screen at this size, so focusing it would have been no "
        f"worse than focusing the question and nothing below is evidence: {position}"
    )
    assert 0 <= position["top"] < position["height"], (
        f"the walk left the user located off the screen it had just scrolled: "
        f"{position}"
    )
    landed = page.evaluate(
        """() => {
          const ask = document.getElementById('storage-decision').getBoundingClientRect();
          const options = document.getElementById('storage-options').getBoundingClientRect();
          const clear = parseFloat(getComputedStyle(document.scrollingElement).scrollPaddingTop)
            + parseFloat(getComputedStyle(document.getElementById('storage-decision'))
              .scrollMarginTop);
          return {question: ask.top, options: options.top, clear};
        }"""
    )
    assert abs(landed["question"] - landed["clear"]) <= 2, (
        f"the question starts at {landed['question']:.1f}px instead of the landing band's top and its "
        f"ring's room at {landed['clear']:.1f}px"
    )
    assert landed["options"] > landed["question"] + 100, (
        "the arrival did not leave the question's context above its options"
    )

    # Tab remains the complementary route into the widget's controls. Read after the
    # landing above, because a Tab onto a control below the fold scrolls to it and would
    # take the arrival's own geometry with it. The question's digits still answer it from
    # the pick, which says them beside its own keys.
    page.keyboard.press("Tab")
    expect(page.locator("#storage-options .lf-pick").first).to_be_focused()
    picks = page.locator("#storage-options .lf-pick")
    expect(picks.nth(0)).to_have_attribute(
        "aria-keyshortcuts", "ArrowUp ArrowDown Home End Space 1"
    )
    # The other pick says only the digit that picks it from here: its own keys work on
    # it alone.
    expect(picks.nth(1)).to_have_attribute("aria-keyshortcuts", "2")

    # And nothing of the borrowed stop is left behind: PAGE_PAINT_ATTRIBUTES is the whole
    # of what the runtime may leave on an author's element, and `tabindex` is not in it.
    page.keyboard.press("Escape")
    expect(page.locator("#storage-decision")).not_to_have_attribute("tabindex", "-1")


def test_the_question_itself_binds_each_contributed_action(browser, serve):
    """m lands semantic focus on the question; digits work its exact action list there.

    The list is contributed by the decision widget rather than inferred from generated
    descendants: options own controls inside the question, while a suggestion's margin entries are
    hoisted into the shared margin. Each widget declares the aliases forwarded by
    the keyboard layer; a digit activates the original command without first moving
    focus into the widget.
    """
    page = open_page(browser, serve_questions(serve))
    resized(page, 900, 900)

    page.keyboard.press("m")
    expect(page.locator("#live-question-decision")).to_be_focused()
    assert active_digit_bindings(page) == "1–3"
    expect(
        page.locator("#live-question lf-option .lf-key-badge:not(:empty)")
    ).to_have_text(["1", "2"])

    page.keyboard.press("2")
    expect(page.locator("#lq-token")).to_have_attribute("selected", "")
    round_trip(page)
    expect_questions_answered(page, "2/5")

    page.keyboard.press("m")
    expect(page.locator("#sug-refill")).to_be_focused()
    assert active_digit_bindings(page) == "1–2"
    expect(
        page.locator(
            "[data-lf-margin-for='sug-refill'] [data-lf-margin-entry-key=accept]"
        )
    ).to_have_attribute("aria-keyshortcuts", "1")
    expect(
        page.locator(
            "[data-lf-margin-for='sug-refill'] [data-lf-margin-entry-key=reject]"
        )
    ).to_have_attribute("aria-keyshortcuts", "2")
    page.keyboard.press("2")
    round_trip(page)
    expect(page.locator("#sug-refill")).to_have_attribute("data-lf-state", "reject")


# A widget that asks a question with three answers, by 1, 2 and 3 wherever the user is
# in it, and has a command of its own by 3 on its Inspect button.
DIGIT_PROBE = (WIDGET_FIXTURES / "digit-answer-probe.js").read_text()


def test_a_widget_digit_shadows_only_the_matching_question_alias(browser, serve):
    """A digit a widget gives a command of its own, where the user is on the element it
    stands on, takes that digit from the question's answer and no other digit."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "a local digit",
                '<h1>Digits</h1><lf-group id="question" label="Which answer?">'
                '<h2 id="question-h">Which answer?</h2>'
                '<lf-keyboard-probe id="probe" asks></lf-keyboard-probe></lf-group>',
            ),
            layer_registry=KEYBOARD_HINT_REGISTRY,
            layer_widgets={"lf-keyboard-probe.js": DIGIT_PROBE},
        ),
    )
    inspect = page.get_by_role("button", name="Inspect")
    ran = page.locator("#probe output")
    page.keyboard.press("m")
    expect(page.locator("#question")).to_be_focused()
    page.keyboard.press("3")
    expect(ran).to_have_text("answer 3")
    page.keyboard.press("Tab")
    expect(inspect).to_be_focused()
    commands = available_commands(page)
    assert commands.get("probe.local-three") == ["3"], commands
    assert "probe.answer-3" not in commands, commands
    page.keyboard.press("3")
    page.keyboard.press("1")
    expect(ran).to_have_text("answer 3, local three, answer 1")


def test_question_action_binding_badges_use_the_available_card_action_seats(
    browser, serve
):
    """The draft route stands in the options' digit column, whether or not Add is live.

    The options share one digit column at their start edges, and the route into the field
    stands in it. Once content reveals Add and focus leaves the field, both actions are
    available, the route where it was and Add at the field's end, whose seat the field
    reserves before the face appears.
    """
    page = open_page(browser, serve_questions(serve))
    resized(page, 900, 900)

    page.keyboard.press("m")
    # Each option's digit in its own view, and the add field's in the group's.
    selector = "#live-question :is(lf-option, .lf-another) > .lf-key-badge:not(:empty)"
    item = page.locator(selector)
    expect(item).to_have_count(3)
    # In the order they stand down the group.
    centers = """nodes => nodes.map(node => {
          const box = node.getBoundingClientRect();
          return {x: box.left + box.width / 2, y: box.top + box.height / 2 + scrollY,
                  right: box.right, text: node.textContent};
        }).sort((a, b) => a.y - b.y)"""
    question_centers = item.evaluate_all(centers)
    assert [point["text"] for point in question_centers] == ["1", "2", "3"]
    addition = page.locator("#live-question .lf-another")
    submit = addition.locator(".lf-compose-submit")
    empty_submit = submit.evaluate(
        """el => { const box = el.getBoundingClientRect();
                    return box.left + box.width / 2; }"""
    )
    assert question_centers[-1]["x"] == pytest.approx(question_centers[0]["x"], abs=0.5)

    page.keyboard.press("Tab")
    focused = page.locator(selector)
    expect(focused).to_have_count(3)
    focused_centers = focused.evaluate_all(centers)
    assert [point["text"] for point in focused_centers] == ["1", "2", "3"]
    assert len(question_centers) == len(focused_centers) == 3
    assert len({round(point["x"], 1) for point in question_centers[:-1]}) == 1
    for question_point, focused_point in zip(
        question_centers, focused_centers, strict=True
    ):
        assert question_point["x"] == pytest.approx(focused_point["x"], abs=0.5)
        assert question_point["y"] == pytest.approx(focused_point["y"], abs=0.5)

    # Add must be ready before the next frame and the next keyboard gesture.
    # Lit may commit in a microtask after the input event has finished bubbling.
    page.evaluate("""() => {
      window.__addEmptyBeforeFrame = new Promise(resolve => {
        document.addEventListener('input', () => requestAnimationFrame(() => {
          resolve(document.querySelector('#live-question .lf-compose-submit')
            .hasAttribute('data-lf-empty'));
        }), {once: true});
      });
    }""")
    write(text_field(addition, name="Another option"), "A fourth option")
    page.keyboard.press("Tab")
    expect(submit).to_be_focused()
    assert page.evaluate("window.__addEmptyBeforeFrame") is False
    binding_badge = addition.locator("> .lf-key-badge:not(:empty)")
    expect(binding_badge).to_be_visible()
    expect(submit).to_be_visible()
    badge_box = binding_badge.bounding_box()
    submit_box = submit.bounding_box()
    assert badge_box is not None
    assert submit_box is not None
    # Add shows in the seat it had, and the digit stays in the options' column.
    assert submit_box["x"] > question_centers[0]["right"]
    assert submit_box["x"] + submit_box["width"] / 2 == pytest.approx(
        empty_submit, abs=0.5
    )
    assert badge_box["x"] + badge_box["width"] / 2 == pytest.approx(
        question_centers[0]["x"], abs=0.5
    )
    expect(
        page.locator(".lf-command-binding-badges .lf-command-binding-badge")
    ).to_have_count(0)


def test_question_binding_badges_do_not_cover_their_key_line(browser, serve):
    """A question's digit that reaches the floating panel's row stands beneath it, so the
    row's words and controls stay whole over the page."""
    page = open_page(browser, serve(BINDING_BADGE_PAGE))
    # Narrow enough that the panel's row, which stands centred at the window's foot,
    # spans the leading edge the digits stand at.
    resized(page, 480, 520)

    # Step to the question whose digits and the panel's row both occupy the leading edge.
    #
    # The walk arrives and then travels, in that order and in one task, so the arrival is
    # the fact each stillness reading is taken behind. Stillness on its own answers the
    # same for a page that has finished travelling and one whose asynchronous reveal has
    # not started it, and the second answer is the one that loses this test: the geometry
    # below is measured where the walk began, the scroll it computes is issued there, and
    # the travel then lands on top of it with the digit back above the bar.
    page.keyboard.press("m")
    expect(page.locator("#cards-decision")).to_be_focused()
    scroll_settled(page)
    page.keyboard.press("m")
    expect(page.locator("#rows-decision")).to_be_focused()
    scroll_settled(page)
    digits = page.locator("#rows lf-option .lf-key-badge:not(:empty)")
    expect(digits).to_have_text(["1", "2"])
    # Put the second row's digit one pixel into the panel row's band. Calculate the
    # scroll from their current boxes rather than pinning the fixture to today's spacing.
    page.evaluate(
        """() => {
          const last = [...document.querySelectorAll('#rows lf-option .lf-key-badge')]
            .filter((digit) => digit.textContent).at(-1).getBoundingClientRect();
          const line = document.querySelector('.lf-fp-row').getBoundingClientRect();
          scrollTo(0, scrollY + last.top - line.top - 1);
        }"""
    )
    scroll_settled(page)
    # What is drawn at a point the digit and the row share. A digit takes no pointer, so
    # it is made to take one for the probe, or the hit test would pass through it.
    reading = digits.last.evaluate(
        """digit => {
          const box = digit.getBoundingClientRect();
          const line = document.querySelector('.lf-fp-row').getBoundingClientRect();
          const left = Math.max(box.left, line.left), right = Math.min(box.right, line.right);
          const top = Math.max(box.top, line.top), bottom = Math.min(box.bottom, line.bottom);
          if (left >= right || top >= bottom) return {shared: false};
          digit.style.pointerEvents = 'auto';
          const drawn = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
          digit.style.pointerEvents = '';
          return {shared: true, digit: drawn === digit,
                  panel: Boolean(drawn?.closest('.lf-floating-panel'))};
        }"""
    )
    assert reading == {"shared": True, "digit": False, "panel": True}, reading


def walked_to(page, key, target):
    """Press `key`, then wait for the walk to put focus on `target` and its glide to end."""
    page.keyboard.press(key)
    expect(page.locator(target)).to_be_focused()
    rendered(page)


def test_an_arrival_on_a_change_takes_in_the_words_that_explain_it_and_stops_there(
    browser, serve, subtests
):
    """A change to a phrase declares no group, so the block holding it is its region.

    A question's group is its arrival: its name, the context, then the control. A
    suggestion stands mid-sentence, named by its own words, so no group holds it
    (`inline`). Arriving on the change alone would put its own top edge at the
    window's head and take the sentence with it, leaving the user on the change with
    nothing on screen saying what they would be accepting. Leaf reads no heading for
    it: the section's heading stays above the window.
    """
    page = open_page(browser, serve(SUGGESTION_IN_CONTEXT_PAGE))
    resized(page, 900, 500)

    # The change is below the fold and the page can scroll, or standing still would look
    # like the arrival this asks for.
    assert page.evaluate(
        """() => {
          const box = document.getElementById('sc-sug').getBoundingClientRect();
          const se = document.scrollingElement;
          return box.top > se.clientHeight && se.scrollHeight - se.clientHeight > 500;
        }"""
    ), "the fixture already shows the change on the first screen"

    walked_to(page, "m", "#sc-sug")

    landed = page.evaluate(
        """() => {
          const at = (id) => document.getElementById(id).getBoundingClientRect();
          return {
            heading: at('sc-api-heading').top,
            sentence: at('sc-api-why').top,
            change: at('sc-sug').top,
            foot: at('sc-sug').bottom,
            view: document.scrollingElement.clientHeight,
            clear: parseFloat(getComputedStyle(document.scrollingElement).scrollPaddingTop),
          };
        }"""
    )
    assert abs(landed["sentence"] - landed["clear"]) <= 2, (
        f"the arrival put the sentence holding this change at {landed['sentence']:.1f}px "
        f"rather than at the landing band's top at {landed['clear']:.1f}px"
    )
    assert landed["heading"] < landed["clear"] <= landed["change"], (
        "the arrival reached past the block holding the change to the heading over it"
    )
    assert landed["foot"] <= landed["view"], "the change itself ran off the screen"

    with subtests.test("a question already in front of the user is not travelled to"):
        # The press moves the ring and the focus and leaves the page where it stands.
        # Rebuilding a view the user is already looking at is motion that says nothing,
        # and it costs them whatever adjustment they had made within it. The gate reads
        # what the page shows of the question rather than what its own box claims.
        #
        # The walk above is the control: it did travel, from a page that opens above
        # the change, so a second press standing still is this gate rather than a walk
        # that never moves the page at all.
        arrived = page.evaluate("() => document.scrollingElement.scrollTop")
        assert arrived > 0, "the walk did not travel to the question at all"

        # A little above that arrival: the region's start is still in the window and
        # the change's foot is still on screen, so this is the same view with the user's
        # own adjustment in it.
        page.evaluate("() => document.scrollingElement.scrollBy(0, -40)")
        scroll_settled(page)
        held = page.evaluate("() => document.scrollingElement.scrollTop")
        assert held == arrived - 40, "the page did not take the user's own adjustment"

        # The press's own announcement is the edge this absence stands behind.
        # `goToQuestion` travels before it announces, so a live region that has spoken
        # again is a press whose travel has already been decided and begun. Waiting on
        # the scroll alone cannot say that: frames held still before the travel lands read
        # the same as a page that never moved, and only the announcement puts the read
        # behind the decision.
        observe_live_region(page)
        page.keyboard.press("m")  # one question, so the walk stays on it
        page.wait_for_function(
            "() => window.__lfLiveRegionChanges.some("
            "words => words.includes('waiting on me'))"
        )
        expect(page.locator(".lf-live")).to_have_text(re.compile(r"waiting on me"))
        expect(page.locator("#sc-sug")).to_be_focused()
        scroll_settled(page)
        assert page.evaluate("() => document.scrollingElement.scrollTop") == held, (
            "the walk travelled to a question the user could already see"
        )

    with subtests.test("the region an arrival takes in fits above the floating panel"):
        # The region is measured against the landing band. The floating panel's row
        # stands over the window's foot, so a region measured against the whole window
        # would put the sentence at the top of the screen and the change it is chosen
        # for under the row. The window is sized so the sentence fits in the window but not
        # above the panel's band: the arrival lands on the change alone, and the change
        # stays where the user can read it.
        def measure():
            """The region's span and foot, the window's height, and the room the
            landing band leaves above and below it."""
            at = page.evaluate(
                """() => {
                  const at = (id) => document.getElementById(id).getBoundingClientRect();
                  const style = getComputedStyle(document.scrollingElement);
                  return {
                    span: at('sc-sug').bottom - at('sc-api-why').top,
                    foot: at('sc-sug').bottom,
                    view: document.scrollingElement.clientHeight,
                    top: parseFloat(style.scrollPaddingTop),
                  };
                }"""
            )
            return at | {"bottom": at["view"] - landing.band(page)["bottom"]}

        before = measure()
        assert before["bottom"] > 0, "the fixture has no panel band to land clear of"
        # The region misses the room above the band by a few pixels; the change alone
        # fits.
        resized(page, 900, round(before["span"] + before["top"] + before["bottom"] - 8))
        # Off the change and back to the page's start, so the walk travels again.
        page.locator("#sc-h").click()
        page.evaluate("scrollTo({top: 0, behavior: 'instant'})")
        scroll_settled(page)

        walked_to(page, "m", "#sc-sug")

        landed = measure()
        assert landed["span"] == pytest.approx(before["span"], abs=1), (
            "the resize reflowed the region, so the window no longer falls between the "
            "two readings of the room"
        )
        assert landed["foot"] <= landed["view"] - landed["bottom"] + 0.5, (
            f"the arrival put the change's foot at {landed['foot']:.1f}px, under the "
            f"foot band that starts at {landed['view'] - landed['bottom']:.1f}px"
        )


def test_a_question_inside_a_card_is_brought_into_that_card(browser, serve):
    """The arrival places its group out on the page; the answer may be in a box of its own.

    The placement moves whichever scroller the group belongs to, and for a group on the
    page that is never the card's. So the answer's own box comes into view first, which
    is the one pass that moves a nested scroller. Handing the placement the group alone
    would leave the answer unscrolled in its card, with the ring on a question whose
    control the user can't see, and the walk's next press would repeat the same
    non-arrival.
    """
    page = open_page(browser, serve(QUESTION_IN_A_CARD_PAGE))
    resized(page, 900, 500)

    # The card hides the answer to begin with, or the reveal has nothing to do.
    assert page.evaluate(
        """() => {
          const card = document.getElementById('ac-card');
          const box = document.getElementById('ac-pick').getBoundingClientRect();
          return card.scrollHeight > card.clientHeight &&
                 box.top > card.getBoundingClientRect().bottom;
        }"""
    ), "the fixture's card shows the answer already"

    page.keyboard.press("m")
    expect(page.locator("#ac-section")).to_be_focused()
    scroll_settled(page)

    seen = page.evaluate(
        """() => {
          const box = document.getElementById('ac-pick').getBoundingClientRect();
          const card = document.getElementById('ac-card').getBoundingClientRect();
          const view = document.scrollingElement.clientHeight;
          return {
            insideCard: box.top >= card.top - 0.5 && box.bottom <= card.bottom + 0.5,
            onScreen: box.top >= 0 && box.bottom <= view,
          };
        }"""
    )
    assert seen["insideCard"], (
        "the answer is still outside its card's own band, so the card was never scrolled"
    )
    assert seen["onScreen"], "the answer is in its card's band but off the window"


def test_the_question_walk_starts_from_where_the_user_is(browser, serve):
    """The walk measures from the user, the way Space page travel measures from the scroll position
    and t/T from the focused thread. A walk that kept an id of its own would start every
    walk the user had not made with this key at the top of the page: scroll halfway
    down and press `m` and you would be taken back past everything you had read, and so
    would anyone who had just selected a paragraph to comment on.

    Reading a question is being at it without being on it, so the walk arrives
    there. The panel's On Me tab is no place: pressing it opens On Me and leaves the
    focus in the panel, which holds the user's place on the page, so the walk after it
    steps on from the question they stood on rather than restarting. A selected
    passage enters its comment field immediately; while that field stands, letters
    are text rather than page-navigation keys."""
    page = open_page(browser, serve_questions(serve))

    # A window short enough that reading down the page leaves the top of it behind,
    # which is the whole of what the user has to do to be somewhere.
    resized(page, 900, 400)

    # Scrolled to the change with nothing selected and nothing focused: the change
    # itself, not the question above it nor the decision after it.
    page.locator("#refill-was").evaluate("el => el.scrollIntoView({block: 'start'})")
    page.keyboard.press("m")
    expect(page.locator("#sug-refill")).to_have_attribute("data-lf-question", "1")
    scroll_settled(page)

    # The tab's press opens On Me and takes the focus into the panel, which holds the
    # suggestion as the user's place, so the walk steps on rather than restarting.
    panel_control(page, "on-list").click()
    page.keyboard.press("m")
    expect(page.locator("#t-baffles-decision")).to_have_attribute(
        "data-lf-question", "1"
    )


def test_the_ring_is_one_box_around_the_whole_change(browser, serve):
    """A suggestion is one decision, so it wears one ring, whatever its slots are made of.

    A wrapper that generated no box — the same "take the form your content takes" with
    the box left out — would measure (0,0) at the document's origin, as an element with
    none does, which is not a degenerate answer but a wrong one. Everything that asked
    the wrapper where it was would believe it, so the travel would centre the top of the
    document and a page whose open decisions were all suggestions would answer `m` by
    appearing to do nothing at all.

    Hanging the ring on the pieces instead covers that and says the wrong thing about
    the change: two outlines meeting down the middle of a sentence, or stacked across
    two block slots, read as two boxes touching rather than as the one decision the user is
    located in. So what is asserted here is that the user is taken to the change, and
    that the wrapper alone wears the mark, in one box reaching round both slots."""
    page = open_page(browser, serve_questions(serve))

    # Short enough that reaching the change is travel rather than a press with the
    # change already on screen.
    resized(page, 900, 400)

    # Where the change stands, which is where its contents paint — the wrapper's own
    # rect answers this question wrongly, which is the whole subject here. Whole in the
    # window rather than merely overlapping it: the bug leaves the change a little below
    # the fold, so "some part of it showing" is a bar the wrong answer can clear.
    fully_shown = """() => { const r = document.createRange();
      r.selectNodeContents(document.getElementById('sug-refill'));
      const box = r.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= innerHeight; }"""

    page.keyboard.press("m")
    expect(page.locator("#live-question-decision")).to_have_attribute(
        "data-lf-question", "1"
    )
    # Where the user now stands, which is what the next press is measured against. The
    # bug takes them to the document's origin, so a scroll that ends *below* where they
    # started is the whole of what says they were carried to the change instead.
    #
    # Said that way rather than as "the change was off screen before the press": that
    # would be true by only a few dozen pixels, a fact about how tall the blocks above the
    # change happen to be, so one more line above it would stop the precondition holding,
    # with nothing wrong anywhere.
    scroll_settled(page)
    was = page.evaluate("() => document.scrollingElement.scrollTop")
    assert was > 0, "the user must have somewhere to have come from"

    page.keyboard.press("m")
    expect(page.locator("#sug-refill")).to_have_attribute("data-lf-question", "1")

    # The condition everything below rests on, stated rather than assumed: put
    # display: contents back on the wrapper and it measures (0,0), the mark paints
    # nothing, and the count further down passes on an element no user can see.
    box = page.evaluate(
        "() => { const r = document.getElementById('sug-refill').getBoundingClientRect();"
        " return [r.width, r.height]; }"
    )
    assert box[0] > 40 and box[1] > 10, f"the wrapper drew no box to ring: {box}"

    # The travel lands once its destination is drawn, so the fact to wait on is that it
    # has landed. Both assertions are then about the landing: measured from the
    # wrapper's own rect the change sits at the document's origin, so the user is
    # carried to the top of the page — up from where they stood, with the change still
    # below the fold.
    scroll_settled(page)
    assert page.evaluate("() => document.scrollingElement.scrollTop") > was, (
        "the walk went up rather than down, which is where the document's origin is"
    )
    assert page.evaluate(fully_shown), "the walk left the change out of the window"

    # What wears the mark: the wrapper, which carries the id every reader of the mark
    # questions after. Not the slots, and not the empty span the widget prepends to itself to
    # anchor its controls from — a 2px mark of its own beside the change is not the
    # promise.
    marks = page.evaluate("""() => [...document.querySelectorAll('main [data-lf-question]')].map(e => {
      return { what: e.id || e.tagName, fragments: e.getClientRects().length,
               ring: getComputedStyle(e).outlineStyle === 'solid' };
    })""")
    assert [m["what"] for m in marks] == ["sug-refill"]
    assert marks[0]["ring"]
    # One fragment, so the outline closes round the change once. An inline box broken
    # around block children has three and draws no visible edge on any of them, which is
    # what a wrapper that only says `inline` gets for a change made of paragraphs.
    assert marks[0]["fragments"] == 1, marks

    # And the box reaches round both slots, which a ring on the pieces could not promise:
    # the user is located in the change, not in half of it.
    assert page.evaluate("""() => {
      const w = document.getElementById('sug-refill').getBoundingClientRect();
      return ['refill-was', 'refill-now'].every(id => {
        const r = document.getElementById(id).getBoundingClientRect();
        return r.top >= w.top - 1 && r.bottom <= w.bottom + 1
            && r.left >= w.left - 1 && r.right <= w.right + 1; });
    }"""), "the wrapper's box does not reach round both slots"


def test_the_walk_travels_to_a_question_a_page_left_boxless(browser, serve):
    """`display: contents` is one line of CSS, and a page or a project layer can put it
    on anything. Nothing in the shipped vocabulary carries it now, so this case only
    reaches the runtime from outside — which is where the reading has to hold, because
    an element generating no box measures (0,0) at the document's origin and every
    consumer that believes it travels to the top of the page.

    The travel reads where the content paints (shownBox), and the ring hangs on the
    boxes the decision shows through (shownParts) — the same answer an element-anchored
    comment's outline gives, so the walk's mark and the thread's cannot disagree about
    where a boxless decision is. The outermost mark still names the decision, one place for the
    user to be located."""
    # Keep the boxless element's slots in one prose cell. As direct children of
    # main they become separate grid items, so the fixture no longer describes
    # one decision below the preceding question.
    styled = (
        QUESTIONS_PAGE.replace(
            '<lf-suggestion id="sug-refill">', '<div><lf-suggestion id="sug-refill">'
        )
        .replace("</lf-suggestion>", "</lf-suggestion></div>", 1)
        .replace(
            "</head>", "<style>#sug-refill { display: contents; }</style>\n</head>"
        )
    )
    page = open_page(browser, serve(styled))
    resized(page, 900, 400)

    # Asked of what the change paints, since the wrapper itself no longer says: this is
    # the reading the runtime has to take for the travel to land anywhere real: whole in
    # the window, not merely overlapping it.
    fully_shown = """() => { const r = document.createRange();
      r.selectNodeContents(document.getElementById('sug-refill'));
      const box = r.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= innerHeight; }"""

    page.keyboard.press("m")
    expect(page.locator("#live-question-decision")).to_have_attribute(
        "data-lf-question", "1"
    )
    scroll_settled(page)
    was = page.evaluate("() => document.scrollingElement.scrollTop")
    assert was > 0, "the user must have somewhere to have come from"

    page.keyboard.press("m")
    expect(page.locator("#sug-refill")).to_have_attribute("data-lf-question", "1")
    assert page.evaluate(
        "() => { const r = document.getElementById('sug-refill').getBoundingClientRect();"
        " return [r.width, r.height]; }"
    ) == [0, 0], "the page's own style no longer takes the wrapper's box away"
    scroll_settled(page)
    assert page.evaluate("() => document.scrollingElement.scrollTop") > was, (
        "the walk went up rather than down, which is where the document's origin is"
    )
    assert page.evaluate(fully_shown), "the walk left the change out of the window"

    # The decision and the boxes it shows through wear the mark, the decision outermost — one
    # place to stand, painted where the user can see it.
    marks = page.evaluate("""() => [...document.querySelectorAll('main [data-lf-question]')]
      .map(e => e.id || e.tagName)""")
    assert marks == [
        "sug-refill",
        "LF-OLD",
        "LF-NEW",
    ], f"the mark went somewhere else than the decision and its shown boxes: {marks}"
    expect(page.locator(CURRENT_QUESTION)).to_have_count(1)
    # The decision draws no box, so each box it shows through draws the focus ring
    # while the boxless wrapper holds visible focus (`element-marks.css`).
    rings = page.evaluate("""() => ['lf-old', 'lf-new'].map(tag => {
      const slot = document.querySelector(`#sug-refill ${tag}`);
      return slot.hasAttribute('data-lf-question')
        && getComputedStyle(slot).outlineStyle === 'solid'; })""")
    assert rings == [True, True], f"a slot of the decision wears no ring: {rings}"


def test_a_commented_question_does_not_wear_its_ring_on_the_runtime_s_own_note(
    browser, serve
):
    """The boxes a decision shows through are the page's, never the runtime's.

    The paint pass writes one hidden line per block holding a comment, saying how many
    it holds, and for an element anchor that line lands inside the element the anchor
    names. It is clipped to a pixel, so it has a box — and a wrapper that draws none of
    its own then has two children with area, its slot and the runtime's word about the
    page. Area alone keeps the wrong ones out only by luck: the family's control line
    happens to be zero-wide, and this one is not.

    The order hides it. The note is written after the marks are placed,
    so the first paint of a page sees no note and the ring is right; it moves onto the
    pixel on the next pass — which the On Me walk always is, the user having pressed a
    key. So the fault needs a comment on the page *and* a repaint, and shows as a 1px
    ring beside the change instead of on it.

    The shipped wrapper draws a box of its own, so the page supplies the boxless
    one here — the line of CSS any page can write is what keeps this reachable."""
    url = serve(
        QUESTIONS_PAGE.replace(
            "</head>", "<style>#sug-refill { display: contents; }</style>\n</head>"
        )
    )
    answered_comment(
        serve.page_dir,
        "Does this hold when the camera is offline?",
        {"element": "sug-refill"},
    )
    page = open_page(browser, url)
    # The note is what this test is about, so its presence is stated rather than assumed:
    # without it every assertion below holds for the wrong reason.
    expect_comment_notes(page, "#sug-refill", 1)

    page.keyboard.press("m")
    page.keyboard.press("m")
    expect(page.locator("#sug-refill")).to_have_attribute("data-lf-question", "1")

    # By tag rather than by class: the slots are wearing the comment's own outline too,
    # this decision being the one that carries the comment, and a class would read that back
    # instead of naming the element.
    marks = page.evaluate("""() => [...document.querySelectorAll('[data-lf-question]')]
      .map(e => e.id || e.tagName)""")
    assert marks == [
        "sug-refill",
        "LF-OLD",
        "LF-NEW",
    ], f"the ring reached past the page's own boxes: {marks}"


def test_a_seat_thread_leaves_the_pick_it_is_about_live(browser, serve):
    """The user's own remark must not lock the control it is a remark about.

    A thread standing in the widget's seat takes the decision off the user's
    list — On Me stops counting it — but answers nothing, so the press that would
    answer it is still live. This is the browser half of the split, and the half the
    user meets first: the POST door only sees a hand-posted event, while here
    the controller reading paints the control and its dispatcher guards the press, and
    the module has already painted the answer by the time either runs. Reading the
    user's list at this door therefore does not refuse the press so much as swallow
    it — the widget flips, nothing is logged, no notice fires, and the next poll puts it
    back with nothing anywhere saying why.

    The subject is the project widget SEATED_QUESTION_ENTRY declares, whose seat is where a
    user most often starts such a thread; any thread anchored on a question splits it the
    same way, and the reading under test never asks which widget it is."""
    url = serve(
        leaf_page(
            "seated eligibility",
            '<h1 id="heading">Choose</h1><lf-group id="pick-decision" label="Cap the retries?">'
            '<h2 id="pick-decision-h">Cap the retries?</h2>'
            '<lf-verdict id="pick" asks>Three attempts, then stop.</lf-verdict>'
            "</lf-group>",
        ),
        layer_registry=SEATED_QUESTION_LAYER,
        layer_widgets=SEATED_QUESTION_WIDGETS,
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "pick"},
            "text": "neither — cap the retries instead",
        },
    )
    page = open_page(browser, url)
    # Off the user's list, which is the whole reason the two readings differ here.
    expect_questions_answered(page, "0/1")

    page.get_by_role("button", name="Accept").click()
    round_trip(page)

    expect(page.get_by_role("button", name="Accepted")).to_have_count(1)
    # The log is what holds this, and the control above cannot: the module paints the
    # answer before either guard runs, so with the wrong reading at this door the press
    # reads exactly as it does here and the log stays empty.
    assert [event["verb"] for event in actions(serve.page_dir)] == ["settle"]


QUESTION_PAGE = leaf_page(
    "question keys",
    """<h1 id="title">Release</h1>
<lf-group id="ship-ask" label="Ship when?">
<lf-options id="ship">
  <lf-option id="ship-friday" label="Friday" recommended>Friday</lf-option>
  <lf-option id="ship-wait" label="Wait a week">Wait a week</lf-option>
</lf-options>
</lf-group>
<p id="after">After the question.</p>""",
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_question_s_digits_answer_it_from_anywhere_in_its_widget(
    request, serve, engine
):
    """A question's answers are its widget's keys wherever the user is in the widget:
    each option wears its digit while the user is there, and a digit picks its option
    from another option's mark. Away from the widget the digits show nothing and run
    nothing, so a digit typed elsewhere is the page's."""
    page = open_page(request.getfixturevalue(engine), serve(QUESTION_PAGE))
    badges = page.locator("#ship lf-option > .lf-key-badge")
    expect(page.locator("#ship")).to_have_attribute(
        "data-lf-key-scope", "question:widget:ship"
    )
    page.locator("#after").click()
    page.keyboard.press("2")
    expect(badges).to_have_text(["", ""])
    expect(page.locator("#ship-wait")).not_to_have_attribute("selected", "")

    page.locator("#ship-friday .lf-pick").focus()
    expect(badges).to_have_text(["1", "2"])
    page.keyboard.press("2")
    round_trip(page)
    expect(page.locator("#ship-wait")).to_have_attribute("selected", "")
    expect(page.locator("#ship-friday .lf-pick")).to_be_focused()
