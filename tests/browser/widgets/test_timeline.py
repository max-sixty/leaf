"""An authored timeline steps through its events by every route, lays its labels out
clear of one another at any width with each label's stroke at its event's moment, and
prints whole. The step is tab-local view state."""

from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    clocked,
    dwelt,
    leaf_page,
    open_page,
    root_overflow,
    select,
    tab_onto,
    told,
)

from leaf.source.render_probes import rendered, wait_until_ready

RACE = """<h1>Race</h1>
<lf-timeline id="race" label="The race">
  <lf-lane label="Job A">
    <lf-event id="a-read" at="0" label="Reads balance: 100"></lf-event>
    <lf-event id="a-work" at="200" end="4200" label="Adds 50"></lf-event>
    <lf-event id="a-write" at="4200" label="Writes 150"></lf-event>
  </lf-lane>
  <lf-lane label="Job B">
    <lf-event id="b-read" at="1000" label="Reads balance: 100"></lf-event>
    <lf-event id="b-work" at="1200" end="5200" label="Subtracts 30 from the stale 100"></lf-event>
    <lf-event id="b-write" at="5200" label="Writes 70"></lf-event>
  </lf-lane>
  <lf-lane label="Balance">
    <lf-event id="balance-start" at="0" label="100"></lf-event>
    <lf-event id="balance-a" at="4200" label="150"></lf-event>
    <lf-event id="balance-b" at="5200" label="70: A's deposit is lost"></lf-event>
  </lf-lane>
</lf-timeline>"""

# Two labels too long to read either way from their mark in a phone's column, and
# whole in a desktop's.
HANDOVER = """<h1>Handover</h1>
<lf-timeline id="handover" label="A handover">
  <lf-lane label="Leaf">
    <lf-event id="hold" at="0" end="12600" label="Holds your question back"></lf-event>
    <lf-event id="post" at="12600" label="Posts the fork's answer"></lf-event>
    <lf-event id="carry" at="25000" label="Hook hands over the exchange"></lf-event>
  </lf-lane>
  <lf-lane label="Session">
    <lf-event id="command" at="0" end="25000"
      label="Runs the command your question waits behind, start to finish"></lf-event>
    <lf-event id="reply" at="45900" label="Reply posted"></lf-event>
  </lf-lane>
</lf-timeline>"""

# Each lane's labels, and the chart's track, in viewport pixels. A label's stroke is
# whichever inline border it draws; its event's moment is an instant mark's centre
# or a span mark's start.
LABEL_BOXES = """(timeline) => {
  const host = document.querySelector(timeline);
  const track = host.querySelector('.lf-timeline-ruler').getBoundingClientRect();
  const lanes = [...host.querySelectorAll('.lf-timeline-line')].map((lane) =>
    [...lane.querySelectorAll('.lf-timeline-event')].map((event) => {
      const label = event.querySelector('.lf-timeline-label');
      const words = label.querySelector('.lf-timeline-words');
      const length = label.querySelector('bdi');
      const mark = event.querySelector('.lf-timeline-mark');
      const box = label.getBoundingClientRect();
      const markBox = mark.getBoundingClientRect();
      const style = getComputedStyle(label);
      return {
        id: event.dataset.lfEvent,
        left: box.left,
        right: box.right,
        top: box.top,
        stroke: parseFloat(style.borderLeftWidth) ? box.left : parseFloat(style.borderRightWidth) ? box.right : null,
        moment: mark.dataset.lfKind === 'instant' ? (markBox.left + markBox.right) / 2 : markBox.left,
        // The label at full length, with its padding and stroke. Only its words are cut.
        whole: box.width + words.scrollWidth - words.clientWidth,
        clipped: words.scrollWidth > words.clientWidth,
        length: length && length.getBoundingClientRect().right,
      };
    }),
  );
  return { left: track.left, right: track.right, lanes };
}"""


NEXT_FRAME = "() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))"


def assert_labels_clear(page, timeline="#race"):
    """Every label stands inside the track and clear of the others in its row, its
    stroke at its event's moment, and whole unless neither side of its mark has room
    for all its words. Returns each label's reading by event id."""
    reading = page.evaluate(LABEL_BOXES, timeline)
    for lane in reading["lanes"]:
        for label in lane:
            assert label["stroke"] is not None, label
            assert abs(label["stroke"] - label["moment"]) < 1, label
            room = max(
                label["moment"] - reading["left"], reading["right"] - label["moment"]
            )
            assert not label["clipped"] or label["whole"] > room, (label, room)
            assert reading["left"] - 0.5 <= label["left"], (label, reading["left"])
            assert label["right"] <= reading["right"] + 0.5, (label, reading["right"])
        for index, one in enumerate(lane):
            for other in lane[index + 1 :]:
                if abs(one["top"] - other["top"]) < 1:
                    assert (
                        one["right"] <= other["left"] or other["right"] <= one["left"]
                    ), (
                        one,
                        other,
                    )
    return {label["id"]: label for lane in reading["lanes"] for label in lane}


def test_timeline_steps_by_every_route_and_keeps_the_step(browser, serve):
    page = open_page(browser, serve(leaf_page("Race", RACE), packages=("timeline",)))
    position = page.locator("#race .lf-timeline-position")
    rows = page.locator("#race .lf-timeline-step")
    # It opens whole, with no step taken.
    expect(position).to_have_text("6 steps")
    expect(page.locator("#race .lf-timeline-playhead")).to_have_count(0)
    # Events that start together share a step, and a span's end is no step.
    expect(rows).to_have_count(6)

    # The position's words change width with each step, so they follow both buttons
    # and never move the one being pressed.
    next_button = page.get_by_role("button", name="Next")
    before = next_button.bounding_box()
    next_button.click()
    expect(position).to_have_text("Step 1 of 6 · 0 s")
    assert next_button.bounding_box() == before
    page.keyboard.press("ArrowLeft")
    expect(position).to_have_text("6 steps")
    expect(page.locator(".lf-live")).to_have_text("Whole timeline. 6 steps")
    page.keyboard.press("ArrowRight")
    page.keyboard.press("ArrowRight")
    expect(position).to_have_text("Step 2 of 6 · 0.2 s")
    page.keyboard.press("ArrowRight")
    expect(position).to_have_text("Step 3 of 6 · 1 s")
    # A key's step is said aloud, which Leaf does for the timeline (`Announce`).
    expect(page.locator(".lf-live")).to_have_text(
        "Step 3 of 6. Job B: Reads balance: 100"
    )
    page.keyboard.press("End")
    expect(position).to_have_text("Step 6 of 6 · 5.2 s")
    expect(page.get_by_role("button", name="Next")).to_have_attribute(
        "aria-disabled", "true"
    )

    # Taking a passage from another step keeps the playhead where it was.
    words = rows.nth(1).locator(".lf-timeline-step-event").first
    box = words.bounding_box()
    y = box["y"] + box["height"] / 2
    select(page, (box["x"] + 1, y), (box["x"] + box["width"] - 1, y))
    assert "Adds 50" in page.evaluate("getSelection().toString()")
    expect(position).to_have_text("Step 6 of 6 · 5.2 s")
    rows.nth(1).evaluate(
        "row => { window.pressed = 0; row.addEventListener('click', () => pressed++); }"
    )
    page.keyboard.press("Enter")
    expect(position).to_have_text("Step 2 of 6 · 0.2 s")
    # The row is a span pressed as a button is, and nothing of Leaf's presses it again.
    assert page.evaluate("pressed") == 1
    # Tab reaches the next row; Space takes the playhead there.
    page.keyboard.press("Tab")
    page.keyboard.press("Space")
    expect(position).to_have_text("Step 3 of 6 · 1 s")

    # A row of the step list, and a press on a mark, go to that event's step, and a
    # mark press keeps the timeline's arrow keys live without painting a focus ring.
    rows.nth(3).click()
    expect(position).to_have_text("Step 4 of 6 · 1.2 s")
    page.locator('[data-lf-event="a-write"] .lf-timeline-mark').click()
    expect(position).to_have_text("Step 5 of 6 · 4.2 s")
    timeline = page.locator("#race")
    expect(timeline).to_be_focused()
    assert not timeline.evaluate("node => node.matches(':focus-visible')")
    page.keyboard.press("ArrowRight")
    expect(position).to_have_text("Step 6 of 6 · 5.2 s")
    page.keyboard.press("ArrowLeft")
    expect(position).to_have_text("Step 5 of 6 · 4.2 s")

    # From a row, the arrows carry focus along the list with the step.
    rows.nth(1).click()
    page.keyboard.press("ArrowRight")
    expect(rows.nth(2)).to_be_focused()
    expect(rows.nth(2)).to_have_attribute("aria-current", "step")

    page.reload()
    wait_until_ready(page)
    expect(position).to_have_text("Step 3 of 6 · 1 s")


def test_the_arrows_carry_focus_down_a_step_list_longer_than_the_window(browser, serve):
    """Each row the arrows reach comes into view, clear of the comment bar, so the next
    key still steps the timeline."""
    page = open_page(browser, serve(leaf_page("Race", RACE), packages=("timeline",)))
    page.set_viewport_size({"width": 1200, "height": 320})
    rendered(page)
    rows = page.locator("#race .lf-timeline-step")
    rows.first.click()
    for step in range(1, 6):
        page.keyboard.press("ArrowRight")
        expect(rows.nth(step)).to_have_attribute("aria-current", "step")
        expect(rows.nth(step)).to_be_focused()
    page.keyboard.press("Home")
    expect(rows.first).to_be_focused()


def test_leaving_a_comment_on_an_event_keeps_the_timeline_at_its_step(browser, serve):
    """A comment box opened on an event another step shows, and put away again,
    hands the reader back to the event and leaves the playhead where it was."""
    page = open_page(
        browser,
        serve(leaf_page("Race", RACE), packages=("timeline",)),
    )
    position = page.locator("#race .lf-timeline-position")
    page.locator("#race .lf-timeline-step").first.focus()
    page.keyboard.press("End")
    expect(position).to_have_text("Step 6 of 6 · 5.2 s")
    label = page.locator('[data-lf-event="a-read"] .lf-timeline-label')
    page.keyboard.down("Alt")
    label.click()
    page.keyboard.up("Alt")
    anchored_comment_box = page.locator(".lf-anchored-comment-box-draft")
    expect(anchored_comment_box).to_be_visible()
    expect(page.locator("#lf-anchored-comment-box-quote")).to_contain_text(
        "Job A: Reads balance"
    )
    expect(position).to_have_text("Step 6 of 6 · 5.2 s")
    page.keyboard.press("Escape")
    expect(anchored_comment_box).to_be_hidden()
    expect(page.locator('[data-lf-event="a-read"]')).to_be_focused()
    expect(position).to_have_text("Step 6 of 6 · 5.2 s")


def test_timeline_labels_stay_clear_at_any_width_and_on_paper(browser, serve):
    page = open_page(browser, serve(leaf_page("Race", RACE), packages=("timeline",)))
    assert_labels_clear(page)
    # The ruler picks round intervals, and events with room share a label row.
    expect(page.locator("#race .lf-axis-tick[data-lf-major]")).to_have_text(
        ["0 s", "1 s", "2 s", "3 s", "4 s", "5 s"]
    )
    lanes = page.evaluate(LABEL_BOXES, "#race")["lanes"]
    assert any(len({label["top"] for label in lane}) < len(lane) for lane in lanes)
    chart = page.locator("#race .lf-timeline-chart")
    before = chart.bounding_box()
    page.get_by_role("button", name="Next").click()
    assert chart.bounding_box() == before
    assert_labels_clear(page)

    # A narrower window lays the labels out again on the next render pass.
    page.set_viewport_size({"width": 390, "height": 900})
    rendered(page)
    assert_labels_clear(page)

    page.set_viewport_size({"width": 1280, "height": 900})
    page.emulate_media(media="print")
    # Paper drops controls, but keeps the chart, laid out again at its width, and the
    # step list as text.
    expect(page.locator("#race .lf-timeline-chart")).to_be_visible()
    expect(page.locator("#race .lf-timeline-step").first).to_be_visible()
    expect(page.get_by_role("button", name="Next")).to_be_hidden()
    page.set_viewport_size({"width": 700, "height": 900})
    rendered(page)
    assert_labels_clear(page)


def test_time_runs_left_to_right_on_a_right_to_left_page(browser, serve):
    source = leaf_page("Race", RACE.replace("<lf-timeline", '<lf-timeline dir="rtl"'))
    page = open_page(browser, serve(source, packages=("timeline",)))
    labels = assert_labels_clear(page)
    assert labels["a-read"]["moment"] < labels["a-write"]["moment"], labels
    back = page.get_by_role("button", name="Previous").bounding_box()
    onward = page.get_by_role("button", name="Next").bounding_box()
    assert back["x"] < onward["x"], (back, onward)


def test_a_label_with_no_room_beside_its_mark_keeps_its_stroke_there(browser, serve):
    """A label too long to read either way from its mark cuts its words short and keeps
    its length, its stroke still at its event's moment, rather than move clear of the
    mark and leave its stroke at a time the event isn't."""
    page = open_page(
        browser, serve(leaf_page("Handover", HANDOVER), packages=("timeline",))
    )
    crowded = ("carry", "command")
    labels = assert_labels_clear(page, "#handover")
    assert not any(labels[event]["clipped"] for event in crowded), labels
    # One reads on from its mark, the other back from it, as each has more room.
    page.set_viewport_size({"width": 390, "height": 900})
    rendered(page)
    labels = assert_labels_clear(page, "#handover")
    assert all(labels[event]["clipped"] for event in crowded), labels
    assert labels["command"]["length"] <= labels["command"]["right"], labels


RUNS = """<h1>Race</h1>
<lf-timeline id="race" label="The race before and after the fix">
  <lf-run label="Before the fix">
    <lf-lane label="Job A">
      <lf-event id="before-a-work" at="0" end="4200" label="Adds 50"></lf-event>
      <lf-event id="before-a-write" at="4200" label="Writes 150"></lf-event>
    </lf-lane>
    <lf-lane label="Job B">
      <lf-event id="before-b-write" at="5200" label="Writes 70"></lf-event>
    </lf-lane>
  </lf-run>
  <lf-run label="After the fix">
    <lf-lane label="Job A">
      <lf-event id="after-a-work" at="0" end="4200" label="Adds 50"></lf-event>
      <lf-event id="after-a-write" at="4200" label="Writes 150, unlocks"></lf-event>
    </lf-lane>
    <lf-lane label="Job B">
      <lf-event id="after-b-write" at="8500" label="Writes 120, unlocks"></lf-event>
    </lf-lane>
  </lf-run>
</lf-timeline>"""


def test_a_tall_timeline_s_gridlines_reach_its_last_lane(browser, serve):
    """Each major time's line runs from the ruler's foot to the chart's, however many
    lanes the chart holds, as its playhead does."""
    lanes = "".join(
        f'<lf-lane label="Worker {n}"><lf-event id="w{n}" at="{n * 100}" '
        f'end="{n * 100 + 2000}" label="Job {n}"></lf-event></lf-lane>'
        for n in range(60)
    )
    source = leaf_page(
        "Tall",
        f'<h1>Tall</h1><lf-timeline id="tall" label="Workers">{lanes}</lf-timeline>',
    )
    page = open_page(browser, serve(source, packages=("timeline",)))
    page.get_by_role("button", name="Next").click()
    reading = page.evaluate(
        """() => {
          const tall = document.querySelector('#tall');
          const box = (node) => node.getBoundingClientRect();
          return {
            chart: box(tall.querySelector('.lf-timeline-chart')),
            ruler: box(tall.querySelector('.lf-timeline-ruler')),
            playhead: box(tall.querySelector('.lf-timeline-playhead-line')),
            lines: [...tall.querySelectorAll('.lf-axis-gridline')].map(box),
          };
        }"""
    )
    assert reading["chart"]["height"] > 2000, reading["chart"]
    assert reading["lines"], reading
    for line in reading["lines"]:
        assert abs(line["top"] - reading["ruler"]["bottom"]) < 0.5, (line, reading)
        assert abs(line["bottom"] - reading["chart"]["bottom"]) < 0.5, (line, reading)
    assert abs(reading["playhead"]["bottom"] - reading["chart"]["bottom"]) < 0.5


def test_compared_runs_line_up_on_one_axis_under_one_playhead(browser, serve):
    page = open_page(browser, serve(leaf_page("Race", RUNS), packages=("timeline",)))
    next_button = page.locator("#race").get_by_role("button", name="Next")
    next_button.click()
    reading = page.evaluate(
        """() => {
          const race = document.querySelector('#race');
          const box = (selector) => race.querySelector(selector).getBoundingClientRect();
          const mark = (id) => box(`[data-lf-event="${id}"] .lf-timeline-mark`);
          const lanes = [...race.querySelectorAll('.lf-timeline-lane')].map((lane) =>
            lane.getBoundingClientRect());
          const runs = [...race.querySelectorAll('.lf-timeline-run')].map((run) =>
            run.getBoundingClientRect());
          return {
            before: mark('before-a-write'), after: mark('after-a-write'),
            beforeEnd: mark('before-b-write'), afterEnd: mark('after-b-write'),
            playhead: box('.lf-timeline-playhead-line'), lanes, runs,
          };
        }"""
    )
    # The same moment stands at the same x in every run, and the longer run reaches
    # further along the one axis.
    assert abs(reading["before"]["x"] - reading["after"]["x"]) < 0.5, reading
    assert reading["afterEnd"]["x"] > reading["beforeEnd"]["x"] + 50, reading
    # One playhead crosses every run's lanes.
    lanes = reading["lanes"]
    assert reading["playhead"]["top"] <= lanes[0]["top"], reading
    assert reading["playhead"]["bottom"] >= lanes[-1]["bottom"] - 0.5, reading
    # Each run's name stands between the run before it and its own lanes.
    before_run, after_run = reading["runs"]
    assert before_run["bottom"] <= lanes[0]["top"] + 0.5, reading
    assert lanes[1]["bottom"] <= after_run["top"] + 0.5, reading
    assert after_run["bottom"] <= lanes[2]["top"] + 0.5, reading
    assert_labels_clear(page)

    # The step list names each run once, over a column that holds the run's events,
    # and a step's events in both runs share its row.
    columns = page.evaluate(
        """() => {
          const steps = document.querySelector('#race .lf-timeline-steps');
          const x = (el) => Math.round(el.getBoundingClientRect().left);
          return {
            heads: Object.fromEntries([...steps.querySelectorAll('.lf-timeline-steps-run')]
              .map((head) => [head.textContent, x(head)])),
            cells: [...steps.querySelectorAll('.lf-timeline-step-cell')].map((cell) =>
              [cell.querySelector(':scope > .lf-quiet:first-child')?.textContent, x(cell),
               Math.round(cell.getBoundingClientRect().top)]),
          };
        }"""
    )
    heads = columns["heads"]
    assert list(heads) == ["Before the fix", "After the fix"], columns
    assert heads["Before the fix"] < heads["After the fix"], columns
    for run, left, _ in columns["cells"]:
        assert left == heads[run], columns
    first, second = columns["cells"][:2]
    assert (first[0], second[0], first[2]) == (
        "Before the fix",
        "After the fix",
        second[2],
    )

    next_button.click()
    page.keyboard.press("ArrowRight")
    expect(page.locator(".lf-live")).to_have_text(
        "Step 3 of 4. Before the fix · Job B: Writes 70"
    )


def test_a_compared_step_row_previews_nothing(browser, serve):
    """A step row's quiet words name each cell's run, which the head above its column
    shows, so neither a resting pointer nor Tab previews the row."""
    page = open_page(
        clocked(browser), serve(leaf_page("Race", RUNS), packages=("timeline",))
    )
    preview = page.locator(".lf-preview")
    row = page.locator("#race .lf-timeline-step").first
    row.hover()
    dwelt(page)
    expect(preview).to_have_count(0)
    tab_onto(row)
    dwelt(page)
    expect(preview).to_have_count(0)


SHORT_RUNS = (
    RUNS.replace('label="Before the fix"', 'label="Before the fix" abbr="Before"')
    .replace('label="After the fix"', 'label="After the fix" abbr="After"')
    .replace('label="Job A"', 'label="Job A" abbr="A"')
    .replace('label="Job B"', 'label="Job B" abbr="B"')
)


def test_a_legend_says_what_each_short_form_stands_for(browser, serve):
    """The step list's short forms of lanes and runs each stand beside their label in a
    legend under the list, which every reader sees, the keyboard's included."""
    page = open_page(
        browser, serve(leaf_page("Race", SHORT_RUNS), packages=("timeline",))
    )
    legend = page.locator("#race .lf-timeline-forms")
    expect(legend).to_be_visible()
    expect(legend.locator("dt")).to_have_text(["Before", "After", "A", "B"])
    expect(legend.locator("dd")).to_have_text(
        ["Before the fix", "After the fix", "Job A", "Job B"]
    )
    # A listener hears each step's lane, and the run a cell stands in, by its label.
    lanes = page.locator("#race .lf-timeline-step-lane > .lf-quiet:first-child")
    expect(lanes.first).to_be_attached()
    assert set(lanes.all_text_contents()) == {"Job A", "Job B"}
    cells = page.locator("#race .lf-timeline-step-cell > .lf-quiet:first-child")
    expect(cells.first).to_be_attached()
    assert set(cells.all_text_contents()) == {"Before the fix", "After the fix"}


def test_timeline_revision_keeps_position_and_updates_labels_steps_and_routes(
    browser, serve
):
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Race",
                    "<details open><summary>Sequence</summary>" + RACE + "</details>",
                ),
                packages=("timeline",),
            )
        ),
    )
    page.get_by_role("button", name="Next", exact=True).click()
    page.keyboard.press("ArrowRight")
    source = serve.page_dir / "index.html"
    before = page.locator("#race .lf-timeline-next").bounding_box()
    source.write_text(source.read_text().replace('label="Adds 50"', 'label="Adds 75"'))
    told(page)
    expect(
        page.locator('#race [data-lf-event="a-work"] .lf-timeline-label')
    ).to_have_text("Adds 75 · 4 s")
    assert page.locator("#race .lf-timeline-next").bounding_box() == before
    page.get_by_text("Sequence", exact=True).click()
    source.write_text(
        source.read_text()
        .replace(
            '<lf-event id="a-write"',
            '<lf-event id="a-check" at="300" label="Checks the amount"></lf-event><lf-event id="a-write"',
        )
        # A step added before the reader's keeps them at their moment.
        .replace(
            '<lf-event id="b-read"',
            '<lf-event id="b-wake" at="100" label="Wakes"></lf-event><lf-event id="b-read"',
        )
        .replace(
            "</main>",
            '<lf-timeline id="arriving" label="Arriving timeline"><lf-lane label="Arrival"><lf-event id="arriving-event" at="0" label="Arrives in revision"></lf-event></lf-lane></lf-timeline></main>',
        )
    )
    told(page)
    page.get_by_text("Sequence", exact=True).click()
    race = page.locator("#race")
    expect(race.locator(".lf-timeline-step")).to_have_count(8)
    expect(race.locator(".lf-timeline-position")).to_have_text("Step 3 of 8 · 0.2 s")
    expect(race.locator('[data-lf-event="a-work"] .lf-timeline-label')).to_have_text(
        "Adds 75 · 4 s"
    )
    added = race.locator(".lf-timeline-step").filter(has_text="Checks the amount")
    added.focus()
    added.press("Enter")
    expect(race.locator(".lf-timeline-position")).to_have_text("Step 4 of 8 · 0.3 s")
    added.press("End")
    expect(race.locator(".lf-timeline-position")).to_have_text("Step 8 of 8 · 5.2 s")
    expect(page.locator("#arriving .lf-timeline-position")).to_have_text("1 step")
    # A revision that takes the reader's step away shows the whole picture.
    page.get_by_text("Sequence", exact=True).click()
    source.write_text(source.read_text().replace('at="5200"', 'at="5400"'))
    told(page)
    page.get_by_text("Sequence", exact=True).click()
    expect(race.locator(".lf-timeline-position")).to_have_text("8 steps")


def test_a_timeline_s_unavailable_arrow_reaches_no_command_around_it(browser, serve):
    """Next at the last step is unavailable, and its arrow stays the timeline's: a deck
    around it keeps its card."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Deck with a timeline",
                """<h1>Deck with a timeline</h1>
<lf-deck id="deck">
  <section id="card-one">
    <h2>First card</h2>
    <lf-timeline id="tl" label="Two steps">
      <lf-lane label="Build">
        <lf-event id="e1" at="0" label="Compile"></lf-event>
        <lf-event id="e2" at="1000" label="Ship"></lf-event>
      </lf-lane>
    </lf-timeline>
  </section>
  <section id="card-two"><h2>Second card</h2><p>The deck moved on.</p></section>
</lf-deck>""",
            ),
            packages=("timeline", "deck"),
        ),
    )
    rows = page.locator("#tl .lf-timeline-step")
    rows.last.click()
    expect(rows.last).to_have_attribute("aria-current", "step")
    expect(page.locator("#tl .lf-timeline-next")).to_have_attribute(
        "aria-disabled", "true"
    )
    page.keyboard.press("ArrowRight")
    expect(rows.last).to_be_focused()
    page.evaluate(NEXT_FRAME)
    assert page.evaluate(
        """() => [...document.querySelectorAll('#deck > section')]
          .filter((card) => card.matches('[data-lf-view]:not([hidden])')).map((card) => card.id)"""
    ) == ["card-one"]


def test_narrowing_a_timeline_to_stack_labels_raises_no_resize_loop(browser, serve):
    """Narrowing a timeline's container so colliding labels stack into an extra row
    grows the timeline without triggering a `ResizeObserver loop` error on the page."""
    source = leaf_page(
        "Resize loop",
        """<h1>Resize loop</h1>
<button id="toggle" type="button">Toggle width</button>
<div id="holder">
  <lf-timeline id="narrowing" label="Deployment steps">
    <lf-lane label="Pipeline">
      <lf-event id="ev-build" at="0" label="Build container image"></lf-event>
      <lf-event id="ev-stage" at="2200" label="Deploy canary to staging"></lf-event>
      <lf-event id="ev-prod" at="4500" label="Promote release to prod"></lf-event>
    </lf-lane>
  </lf-timeline>
</div>
<div style="height: 1000px">Keeps document.body taller than the viewport so timeline growth changes body height.</div>
<script>
document.getElementById('toggle').addEventListener('click', () => {
  document.getElementById('holder').classList.toggle('narrow');
});
</script>""",
        head="<style>#holder { width: 1100px; } #holder.narrow { width: 400px; }</style>",
    )
    page = open_page(browser, serve(source, packages=("timeline",)))
    read_rows = """() => [...document.querySelectorAll('#narrowing .lf-timeline-line')]
      .map((line) => Number(line.style.getPropertyValue('--lf-timeline-rows')))"""

    wide_rows = page.evaluate(read_rows)
    assert wide_rows == [1], wide_rows
    assert_labels_clear(page, "#narrowing")

    page.locator("#toggle").click()
    rendered(page)
    narrow_rows = page.evaluate(read_rows)
    assert sum(narrow_rows) > sum(wide_rows), (wide_rows, narrow_rows)
    assert_labels_clear(page, "#narrowing")

    page.locator("#toggle").click()
    rendered(page)
    assert page.evaluate(read_rows) == wide_rows
    assert_labels_clear(page, "#narrowing")


def test_a_timeline_reads_on_a_phone_whatever_its_names_runs_and_dates(
    browser, serve, subtests
):
    unbroken = (
        "https://example.com/a/9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd1"
    )
    lanes = "".join(
        f'<lf-lane label="{label}"><lf-event id="{{0}}{n}" at="0" end="4000" '
        'label="Starts"></lf-event></lf-lane>'
        for n, label in enumerate(("Reconcile partly refunded orders " * 4, unbroken))
    )
    runs = "".join(
        f'<lf-run label="Run {n}"><lf-lane label="Job"><lf-event id="run-{n}" '
        f'at="{n * 90_000_000 + 0.5 * n + 100}" label="Finishes"></lf-event></lf-lane></lf-run>'
        for n in range(12)
    )
    body = f"""<h1>Runs</h1>
<lf-timeline id="lanes" label="Lanes">{lanes.format("lane")}</lf-timeline>
<lf-timeline id="named" label="Named"><lf-run label="{unbroken}">{lanes.format("named")}
</lf-run></lf-timeline>
<lf-timeline id="many" label="Many" start="2026-11-24T14:03:11">{runs}</lf-timeline>
<lf-timeline id="night" label="The night" start="2026-11-24T18:05:00">
  <lf-lane label="On call">
    <lf-event id="page" at="0" label="Paged"></lf-event>
    <lf-event id="fix" at="22000500.25" label="Fixed"></lf-event>
  </lf-lane>
</lf-timeline>"""
    context = browser.new_context(viewport={"width": 360, "height": 740})
    page = open_page(
        browser, serve(leaf_page("Runs", body), packages=("timeline",)), context=context
    )
    assert root_overflow(page) <= 0

    for timeline in ("#lanes", "#named"):
        with subtests.test("a long name leaves the chart its room", timeline=timeline):
            assert_labels_clear(page, timeline)
            ruler = page.locator(f"{timeline} .lf-timeline-ruler").bounding_box()
            assert ruler["width"] > 360 / 3, ruler

    with subtests.test("compared runs keep their words whole and their times in view"):
        lines = page.locator("#many .lf-timeline-step-event").evaluate_all(
            """events => events.map((event) =>
              event.clientHeight / parseFloat(getComputedStyle(event).lineHeight))"""
        )
        assert len(lines) == 12
        # The lane's name and then the event, each on a line of its own at most.
        assert max(lines) < 2.5, lines
        rows = page.locator("#many .lf-timeline-step")
        rows.first.click()
        for key, row in (
            ("End", rows.last),
            ("ArrowLeft", rows.nth(10)),
            ("ArrowLeft", rows.nth(9)),
            ("Home", rows.first),
        ):
            page.keyboard.press(key)
            expect(row).to_be_focused()
            rendered(page)
            time = row.locator(".lf-timeline-step-time").bounding_box()
            words = row.locator(".lf-timeline-step-cell").bounding_box()
            assert 0 <= time["x"], time
            assert time["x"] + time["width"] <= words["x"], (key, time, words)
            assert words["x"] + words["width"] <= 360, (key, words)

    with subtests.test("a step onto a later day leaves the chart where it stood"):
        night = page.locator("#night")
        onward = night.get_by_role("button", name="Next")
        onward.scroll_into_view_if_needed()
        chart = night.locator(".lf-timeline-chart")
        before = chart.bounding_box()
        onward.click(click_count=2)
        expect(night.locator(".lf-timeline-position")).to_contain_text("2026-11-25")
        assert chart.bounding_box() == before
