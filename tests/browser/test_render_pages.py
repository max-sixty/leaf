"""File-authored anchors, drawings, width, and handover tests."""

import io
import json
import math
import re
import shutil
from types import SimpleNamespace

import pytest
from click.testing import CliRunner
from in_page import render_pages
from interact_support import (
    WIDGET_FIXTURES,
    append_carried_log_record,
    declare_on_page,
    element_declaration,
    record_claim,
)
from model_folds import CELLS
from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import expect
from render_cases_interaction import (
    SEAT,
    SEATED_QUESTION_LAYER,
    SEATED_QUESTION_WIDGETS,
    live_url,
    open_seat_box,
)
from render_cases_layout import MARK, SHOT_SRC, SHOTS
from render_cases_widgets import (
    BROKEN_DIAGRAM_PAGE,
    CHROME_ROOM,
    CUT_BOXES_PAGE,
    DIAGRAM_AND_RAIL_PAGE,
    DIAGRAM_ROOM,
    DRAWING_PLACEMENT,
    FRAMED_WIDE_PAGE,
    LONG_CHAIN_PAGE,
    PICTURE_PAGE,
    RAIL_BAND_PAGE,
    RAIL_BANDS,
    ROOM_GEOMETRY,
    SCROLLING_DIAGRAM_PAGE,
    TWIN_V1,
    TWIN_V2,
    TYPED_PARTS_PAGE,
    WIDE_AND_NARROW_PAGE,
    WIDE_DIAGRAM_PAGE,
)
from render_harness import (
    INLINE_PAGE,
    LONG_PAGE,
    REPLY_HOST_PAGE,
    TOKEN,
    clocked,
    consume_browser_errors,
    expect_open_threads,
    expect_preview_words,
    fetch_whole_state,
    held_frames,
    holding,
    http_error_console,
    leaf_page,
    margins_laid_out,
    nudge,
    open_page,
    open_threads,
    panel_field,
    panel_menu,
    panel_settled,
    panel_view,
    primed,
    refuse,
    resized,
    root_overflow,
    scroll_settled,
    sending,
    stamp_page,
    told,
    wait_for_revision,
    wide_width,
    write,
)

from browser.threads import open_panel_thread
from leaf.base import schema as schema_model
from leaf.commands import cli as cli_model
from leaf.log import event_log as events_model
from leaf.pages.render_check.scheme import console_finding
from leaf.source.render_probes import asked_again, rendered, wait_until_ready
from leaf.source.vocabulary import load_registry
from leaf_dev.example_data import named_source
from leaf_dev.rings import current_location_ring, rings_drawn

pytestmark = pytest.mark.shifts_unsurveyed


def test_sort_film_readout_and_narration(browser, serve):
    """Changing step numbers hold their space, and narration renders code and emphasis."""
    example = named_source("rust-sort")
    page = open_page(browser, serve(example))
    assert (
        "collapse(): merge if one is true"
        in page.locator("#sort-film svg[role='img']").text_content()
    )
    readings = page.evaluate(
        """async () => {
          const imports = JSON.parse(document.querySelector('script[type="importmap"]').textContent).imports;
          const source = new URL('../page/sort.js', new URL(imports['/runtime/'], location.href));
          const {makeInput, trace} = await import(source);
          const steps = trace(makeInput('random', 7)).steps;
          const film = document.querySelector('#sort-film');
          const scrub = film.querySelector('.sort-scrub');
          const moment = film.querySelector('.sort-moment');
          const tail = film.querySelector('.sort-moment-tail');
          const widths = [];
          for (const index of [0, 1, 8, 9, 98, 99, 198, 199]) {
            // Each position its own task, as each move of a user's scrub is.
            await new Promise(resolve => setTimeout(resolve));
            scrub.value = steps[index].start + steps[index].dur - 0.01;
            scrub.dispatchEvent(new Event('input', {bubbles: true}));
            widths.push([
              moment.getBoundingClientRect().width,
              tail.getBoundingClientRect().left - moment.getBoundingClientRect().left,
            ]);
          }
          const comparison = steps.find(({note}) => Array.isArray(note)
            && note.some(part => part.tag === 'strong' && part.text.includes('≤'))
            && note.some(part => part.tag === 'code' && part.text === 'buf'));
          const run = steps.find(step => step.kind === 'run');
          return {
            widths,
            comparisonTime: comparison.start + comparison.dur - 0.01,
            runTime: run.start + run.dur - 0.01,
          };
        }"""
    )
    assert all(
        max(values) - min(values) < 0.1
        for values in zip(*readings["widths"], strict=True)
    )
    note = page.locator("#sort-film .sort-note")
    scrub = page.locator("#sort-film .sort-scrub")
    scrub.evaluate(
        "(element, time) => { element.value = time; element.dispatchEvent(new Event('input', {bubbles: true})); }",
        readings["runTime"],
    )
    expect(note.locator("code")).to_have_text(re.compile(r"v\[\d+\.\.\d+\]"))
    expect(note).to_contain_text("A natural run")
    scrub.evaluate(
        "(element, time) => { element.value = time; element.dispatchEvent(new Event('input', {bubbles: true})); }",
        readings["comparisonTime"],
    )
    expect(note.locator("strong")).to_contain_text("≤")
    expect(note.locator("code")).to_have_text("buf")


def test_sort_source_lights_the_line_each_step_runs_and_holds_under_the_reader(
    browser, serve
):
    """The film's playhead output lights the slice.rs line a step runs in the one
    excerpt quoting it, and the source pane brings that line into view with room round
    it, without moving the page. Once the reader scrolls the pane, before the film has
    run a line there or after, a new line out of view leaves it where they put it,
    until they act on the film again; the last step lights nothing, and a line lit in
    an excerpt the page doesn't draw moves nothing. The first line a block is handed
    only marks, as an arrival moves nothing."""
    context = browser.new_context(
        reduced_motion="reduce", viewport={"width": 1440, "height": 900}
    )
    url = serve(named_source("rust-sort"))
    page = open_page(browser, url, context=context)
    # The end of the first step that runs insert_head's first test, of the first that
    # chooses a merge's direction, of the last step, and of the second.
    times = page.evaluate(
        """async () => {
          const imports = JSON.parse(document.querySelector('script[type="importmap"]').textContent).imports;
          const source = new URL('../page/sort.js', new URL(imports['/runtime/'], location.href));
          const {makeInput, trace} = await import(source);
          const steps = trace(makeInput('random', 7)).steps;
          const end = (step) => step.start + step.dur - 0.01;
          return {
            insert: end(steps.find(step => step.line === 'ih-test')),
            merge: end(steps.find(step => step.line === 'm-choose')),
            last: end(steps.at(-1)),
            second: end(steps[1]),
          };
        }"""
    )
    scrub = page.locator("#sort-film .sort-scrub")
    pane = page.locator("#sort-source")
    marked = pane.locator("[data-lf-at]")

    # A seek, as the playback clock sets it: no input the reader made.
    def seek(time):
        scrub.evaluate(
            "(element, time) => { element.value = time; element.dispatchEvent(new Event('input', {bubbles: true})); }",
            time,
        )

    # The reader's hand in the pane holds it before the film has run a line there too.
    # A key on the film is their hand on it, and starts the following.
    box = pane.bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.wheel(0, 200)
    page.wait_for_function("document.getElementById('sort-source').scrollTop > 0")
    scroll_settled(page, "#sort-source")
    read = pane.evaluate("element => element.scrollTop")
    seek(times["merge"])
    expect(page.locator("#code-merge [data-lf-at]")).to_have_attribute(
        "data-lf-line", "1414"
    )
    rendered(page)
    assert pane.evaluate("element => element.scrollTop") == read
    scrub.press("Shift")

    seek(times["insert"])
    expect(marked).to_have_count(1)
    expect(page.locator("#code-insert-head [data-lf-at]")).to_have_attribute(
        "data-lf-line", "1313"
    )
    expect(marked).to_be_in_viewport(ratio=1)
    scroll_settled(page, "#sort-source")
    # Brought in with room for the lines before it and after.
    room = marked.evaluate(
        """node => {
          const pane = document.getElementById('sort-source').getBoundingClientRect();
          const line = node.getBoundingClientRect();
          return {above: line.top - pane.top, below: pane.bottom - line.bottom, pane: pane.height};
        }"""
    )
    assert min(room["above"], room["below"]) >= room["pane"] / 4, room
    assert page.evaluate("document.scrollingElement.scrollTop") == 0

    box = pane.bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.wheel(0, -5000)
    page.wait_for_function("document.getElementById('sort-source').scrollTop === 0")
    seek(times["merge"])
    expect(page.locator("#code-merge [data-lf-at]")).to_have_attribute(
        "data-lf-line", "1414"
    )
    rendered(page)
    assert pane.evaluate("element => element.scrollTop") == 0
    expect(marked).not_to_be_in_viewport()

    scrub.press("ArrowRight")
    expect(page.locator("#code-merge [data-lf-at]")).to_have_attribute(
        "data-lf-line", "1416"
    )
    expect(marked).to_be_in_viewport(ratio=1)
    assert page.evaluate("document.scrollingElement.scrollTop") == 0

    seek(times["last"])
    expect(marked).to_have_count(0)

    # The pane follows to the film's first line, well above the last excerpt. That
    # excerpt then leaves the drawing, as a closed disclosure's contents do, and a line
    # lit in it leaves the pane where it stood.
    seek(0)
    expect(page.locator("#code-merge-sort [data-lf-at]")).to_have_attribute(
        "data-lf-line", "1550"
    )
    expect(marked).to_be_in_viewport(ratio=1)
    scroll_settled(page, "#sort-source")
    held = pane.evaluate(
        "element => { document.getElementById('code-merge').style.display = 'none'; return element.scrollTop; }"
    )
    seek(times["merge"])
    expect(page.locator("#code-merge [data-lf-at]")).to_have_attribute(
        "data-lf-line", "1414"
    )
    rendered(page)
    assert 0 < held == pane.evaluate("element => element.scrollTop")

    # An arrival moves nothing. On the page as it opens, with no hand yet in the pane,
    # a revision draws a block below the pane's view that follows the film, at a line
    # it quotes: it marks the line and leaves the pane where it stood, and follows from
    # the next.
    page = open_page(browser, live_url(url), context=context)
    scrub = page.locator("#sort-film .sort-scrub")
    pane = page.locator("#sort-source")
    expect(page.locator("#code-merge-sort [data-lf-at]")).to_have_attribute(
        "data-lf-line", "1550"
    )
    source = (serve.page_dir / "index.html").read_text()
    end_of_source = "            </section>\n          </div>\n        </lf-pane>"
    assert source.count(end_of_source) == 1
    block = "".join(f"line {number}\n" for number in range(1548, 1560))
    (serve.page_dir / "index.html").write_text(
        source.replace(
            end_of_source,
            "            </section>\n"
            f'<lf-code id="code-arrival" for="sort-film" lines="1548-1559"><pre>{block}</pre></lf-code>\n'
            "          </div>\n        </lf-pane>",
        )
    )
    told(page)
    arrival = page.locator("#code-arrival")
    expect(arrival.locator(".lf-code-line")).to_have_count(12)
    expect(arrival.locator("[data-lf-at]")).to_have_attribute("data-lf-line", "1550")
    rendered(page)
    assert pane.evaluate(
        """pane => ({
          below: pane.querySelector('#code-arrival [data-lf-at]').getBoundingClientRect().top >= pane.getBoundingClientRect().bottom,
          top: pane.scrollTop,
        })"""
    ) == {"below": True, "top": 0}
    # The film's next line is one the first excerpt quotes too; drawn, it would take
    # the pane there.
    page.locator("#code-merge-sort").evaluate(
        "block => { block.style.display = 'none'; }"
    )
    seek(times["second"])
    expect(arrival.locator("[data-lf-at]")).to_have_attribute("data-lf-line", "1555")
    expect(arrival.locator("[data-lf-at]")).to_be_in_viewport(ratio=1)
    assert pane.evaluate("element => element.scrollTop") > 0


def test_sort_source_stays_under_a_thread_the_reader_goes_to(browser, serve):
    """Going to a thread that stands on the source pane holds the pane while the film
    runs, so the thread and the reply being typed stay in view, until the reader acts
    on the film again."""
    context = browser.new_context(
        reduced_motion="reduce", viewport={"width": 1440, "height": 900}
    )
    note = {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "anchor": {"element": "sort-source-note"},
        "text": "Why six?",
    }
    page = open_page(
        browser, serve(named_source("rust-sort"), events=[note]), context=context
    )
    scrub = page.locator("#sort-film .sort-scrub")
    pane = page.locator("#sort-source")
    marked = pane.locator("[data-lf-at]")

    # A seek, as the playback clock sets it: no input the reader made.
    def seek(portion):
        line = marked.get_attribute("data-lf-line")
        scrub.evaluate(
            "(element, portion) => { element.value = element.max * portion; element.dispatchEvent(new Event('input', {bubbles: true})); }",
            portion,
        )
        expect(marked).not_to_have_attribute("data-lf-line", line)
        rendered(page)

    open_threads(page)
    page.locator(".lf-fp-thread").click()
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_in_viewport(ratio=1)
    scroll_settled(page, "#sort-source")
    held = pane.evaluate("element => element.scrollTop")
    seek(0.5)
    expect(marked).not_to_be_in_viewport()
    assert pane.evaluate("element => element.scrollTop") == held
    page.keyboard.type("Because")
    seek(0.7)
    expect(marked).not_to_be_in_viewport()
    expect(card).to_be_in_viewport(ratio=1)
    assert pane.evaluate("element => element.scrollTop") == held

    scrub.press("ArrowRight")
    seek(0.5)
    expect(marked).to_be_in_viewport(ratio=1)


def test_sort_film_fits_its_pane_where_the_panes_stand_side_by_side(browser, serve):
    """A workspace is a screen, so in a 900px-tall window at the narrowest width the
    page sets its panes side by side, the whole player shows in its pane, the last
    step's longer summary included (page-layout.md, "A workspace")."""
    example = named_source("rust-sort")
    context = browser.new_context(
        reduced_motion="reduce", viewport={"width": 720, "height": 900}
    )
    page = open_page(browser, serve(example), context=context)
    overruns = page.evaluate(
        """() => {
          const pane = document.querySelector('#sort-stage-pane');
          const film = pane.querySelector('#sort-film');
          const overrun = () =>
            film.querySelector('.sort-stats').getBoundingClientRect().bottom -
            pane.getBoundingClientRect().bottom;
          const atRest = overrun();
          const scrub = film.querySelector('.sort-scrub');
          scrub.value = scrub.max;
          scrub.dispatchEvent(new Event('input', {bubbles: true}));
          return [atRest, overrun()];
        }"""
    )
    assert all(overrun <= 0 for overrun in overruns), overruns


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_sort_film_holds_still_when_reading_source_and_on_the_final_summary(
    request, serve, engine
):
    """Jumping to the source pane on a phone stops the off-screen film from starting
    autoplay on its own, while staying on the film still autoplays even on a shorter
    phone screen; and the final step's longer summary keeps the source pane still."""
    eng = request.getfixturevalue(engine)
    url = serve(named_source("rust-sort"))

    phone_browser = clocked(
        SimpleNamespace(
            new_context=lambda **kw: eng.new_context(
                **{
                    **kw,
                    "viewport": {"width": 411, "height": 659},
                    "reduced_motion": "no-preference",
                }
            )
        ),
        native_frames=True,
    )
    page = open_page(phone_browser, url)
    page.locator('a.sort-source-link[href="#sort-source-pane"]').click()
    scroll_settled(page)
    page.clock.run_for(2500)
    rendered(page)
    expect(page.locator("#sort-film .sort-play")).to_have_text("Play")
    expect(page.locator("#sort-film .sort-moment-count")).to_have_text("1")

    # Control: staying on the film still autoplays on a shorter phone screen, and
    # scrubbing to the final step's longer summary does not shift the source pane.
    watching = open_page(phone_browser, url)
    watching.clock.run_for(2500)
    rendered(watching)
    expect(watching.locator("#sort-film .sort-play")).to_have_text("Pause")

    shift = watching.evaluate(
        """async () => {
          const scrub = document.querySelector('#sort-film .sort-scrub');
          const code = document.querySelector('#code-merge-sort');
          const stepTo = async (v) => {
            scrub.value = v;
            scrub.dispatchEvent(new Event('input', {bubbles: true}));
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            return Math.round(code.getBoundingClientRect().top);
          };
          const atStart = await stepTo(0);
          return (await stepTo(scrub.max)) - atStart;
        }"""
    )
    assert shift == 0, f"final step shifted source pane by {shift}px"


def test_ship_review_summary_is_addressable_and_baseline_aligned(browser, serve):
    example = named_source("ship-review")
    page = open_page(browser, serve(example))
    summary = page.locator("#off-facts")
    expect(summary).to_be_visible()
    assert (
        summary.evaluate("element => getComputedStyle(element).alignItems")
        == "baseline"
    )

    summary.scroll_into_view_if_needed()
    page.keyboard.press("s")
    expect(page.locator(".lf-select-mode-hint")).not_to_have_count(0)
    code = summary.evaluate(
        """element => {
          const box = element.getBoundingClientRect();
          const hints = [...document.querySelectorAll('.lf-select-mode-hint')].map(node => {
            const at = node.getBoundingClientRect();
            return {
              code: node.dataset.lfHintCode,
              distance: Math.hypot(
                at.left + at.width / 2 - box.left,
                at.top + at.height / 2 - box.top,
              ),
            };
          });
          hints.sort((a, b) => a.distance - b.distance);
          return hints[0]?.distance < 30 ? hints[0].code : null;
        }"""
    )
    assert code, "the summary had no select-mode hint"
    page.keyboard.type(code)
    expect(page.locator(".lf-live")).to_contain_text("Chosen list: Beta")


def test_facts_layout_belongs_to_definition_lists(serve, browser):
    """A page's prose and cards keep their flow when their class is named facts.

    Definition-list facts still pair their values and dock inside titled options.
    The option's special rail must not narrow an ordinary paragraph either."""
    source = leaf_page(
        "Facts and prose",
        """<h1>Queue review</h1>
<div class="prose-box"><p class="facts" id="prose-facts"><b>What we know.</b>
The queue recovered after reverting the timeout change.
<b>The owner confirmed that the shorter connection timeout caused the incident.</b></p></div>
<div class="facts prose-box" id="card-facts"><div>24 queued requests</div>
<div>The oldest request is waiting for review.</div></div>
<dl class="lf-facts" id="pairs"><dt>Owner</dt><dd>Imani</dd>
<dt>Budget</dt><dd>Four hours</dd></dl>
<lf-group id="routes-q" label="What happens to the queue?"><lf-options id="routes">
<lf-option id="route-one" label="Keep the queue"><strong>Keep the queue</strong> <dl class="lf-facts" id="option-facts"><dt>Owner</dt><dd>Imani</dd>
<dt>Budget</dt><dd>Four hours</dd></dl><p>Keep the current response budget.</p></lf-option>
<lf-option id="route-two" label="Review the queue"><strong>Review the queue</strong> <p class="facts" id="option-prose">Keep this explanation in the option's full reading
width while the owner checks the oldest requests.</p></lf-option>
</lf-options></lf-group>
<dl class="lf-facts authored-facts" id="authored-pairs"><dt>Owner</dt><dd>Imani</dd></dl>""",
        head="""<style>
.prose-box {inline-size:280px;overflow:hidden;}
p.facts, div.facts {font-size:12px;}
.authored-facts {display:block;}
</style>""",
    )
    page = open_page(browser, serve(source))
    paragraph = page.locator("#prose-facts")
    assert paragraph.evaluate("""p => {
      const range = document.createRange();
      range.selectNodeContents(p);
      const box = p.getBoundingClientRect();
      return [...range.getClientRects()].every(r =>
        r.left >= box.left - 1 && r.right <= box.right + 1);
    }"""), "the prose was laid out outside its card"
    title, note = page.locator("#card-facts > div").all()
    assert note.bounding_box()["y"] >= (
        title.bounding_box()["y"] + title.bounding_box()["height"]
    )
    terms = page.locator("#pairs dt").all()
    values = page.locator("#pairs dd").all()
    assert values[0].bounding_box()["x"] > terms[0].bounding_box()["x"]
    assert values[0].bounding_box()["x"] == pytest.approx(
        values[1].bounding_box()["x"], abs=1
    )
    docked = page.locator("#option-facts").bounding_box()
    assert docked["x"] > page.locator("#route-one strong").bounding_box()["x"]
    prose = page.locator("#option-prose").bounding_box()
    assert prose["width"] > page.locator("#route-two").bounding_box()["width"] * 0.75
    authored = page.locator("#authored-pairs")
    assert authored.locator("dd").bounding_box()["y"] >= (
        authored.locator("dt").bounding_box()["y"]
        + authored.locator("dt").bounding_box()["height"]
    )


def test_a_written_anchor_keeps_its_copy_when_the_page_grows_another(browser, serve):
    """A quote unique when it was written is not unique forever. The neighbours a written
    anchor stores are what hold it on the passage it was made about — without them the
    search takes the first copy, and a comment ends up on words nobody wrote it about."""
    url = serve(TWIN_V1)
    d = serve.page_dir
    result = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "create",
            str(d),
            "--title",
            "Version stamp",
            # Both copies stand in this section, so only the neighbours tell them apart.
            "--element",
            "twin",
            "--quote",
            "The version stamp never lands",
            "--text",
            "capped where?",
        ],
    )
    assert result.exit_code == 0, result.output
    anchor = json.loads(result.output)["anchor"]
    assert anchor["prefix"] and anchor["suffix"], (
        f"nothing stored to tell copies apart: {anchor}"
    )

    page = open_page(browser, live_url(url))
    page.wait_for_function("() => (CSS.highlights.get('lf-mark')?.size ?? 0) > 0")
    stamp_page(d, TWIN_V2, "a twin")
    wait_for_revision(page, 2)
    page.wait_for_function("() => (CSS.highlights.get('lf-mark')?.size ?? 0) > 0")
    where = page.evaluate(
        "() => [...CSS.highlights.get('lf-mark')][0].startContainer.parentElement.id"
    )
    assert where == "p-original", f"the new copy took the comment ({where})"


def stand_on_thread(page, thread_id):
    """Open the thread in the panel and go from it to its words on the page, where it
    stands selected."""
    open_panel_thread(page, thread_id)
    page.locator(".lf-fp-aux").get_by_role(
        "button", name="Show on page", exact=True
    ).click()
    panel_settled(page, open=False)


def test_a_written_comment_keeps_its_originating_agent(browser, serve, monkeypatch):
    """An agent's side of a thread is the user's side with the author flipped.
    Its label belongs to the message — the poster's own environment stamps it as
    the comment is written — so another host claiming the page later cannot
    rewrite who said it."""
    url = serve(TWIN_V1)
    d = serve.page_dir
    monkeypatch.setenv("LEAF_SESSION_ID", "codex")
    monkeypatch.setenv("LEAF_AGENT", "Codex")
    assert (
        CliRunner()
        .invoke(
            cli_model.cli,
            [
                "thread",
                "create",
                str(d),
                "--title",
                "Retry cap",
                "--quote",
                "Retries are capped at three",
                "--text",
                "is three right?",
            ],
        )
        .exit_code
        == 0
    )
    record_claim(d, id="claude")
    page = open_page(browser, url)
    page.wait_for_function("() => (CSS.highlights.get('lf-mark')?.size ?? 0) > 0")
    # Counted as open, like any other thread.
    expect_open_threads(page, 1)
    [root] = [e["id"] for e in events_model.read_events(d) if e["kind"] == "comment"]
    thread = open_panel_thread(page, root)
    expect(thread.locator(".lf-msg[data-lf-author=agent]")).to_have_count(1)
    expect(
        thread.locator(".lf-msg[data-lf-author=agent] > .lf-msg-head b")
    ).to_have_text("Codex")
    expect(thread.locator(".lf-thread-quote")).to_have_text(
        "Retries are capped at three"
    )

    write(panel_field(page), "three is the retry budget, not a guess")
    with sending(page, "the reply"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect(thread.locator(".lf-msg[data-lf-author=user]")).to_have_count(1)
    with sending(page, "the resolve"):
        page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)").click()

    kinds = [(e["kind"], e.get("author")) for e in events_model.read_events(d)]
    assert ("comment", "agent") in kinds
    assert ("reply", "user") in kinds and ("resolve", "user") in kinds


@pytest.mark.parametrize("draft", [False, True], ids=["empty", "draft"])
def test_a_failed_agent_root_restores_the_focused_first_message_box(
    browser, serve, draft
):
    """A rejected inline root gives the widget's seat and the focused comment box in it
    back."""
    url = serve(
        leaf_page(
            "Inline rollback",
            '<h1>Review</h1><lf-group id="proposal-q" label="Ship it?">'
            '<lf-verdict id="proposal" asks>Ship it?</lf-verdict></lf-group>',
        ),
        layer_registry=SEATED_QUESTION_LAYER,
        layer_widgets=SEATED_QUESTION_WIDGETS,
    )
    page = open_page(browser, live_url(url))
    seat, anchored_comment_box = open_seat_box(page, "#proposal")
    words = "keep this first message" if draft else ""
    write(anchored_comment_box, words)
    anchored_comment_box.evaluate(
        "(input, selection) => input.setSelectionRange(...selection)",
        [3, 12, "backward"] if draft else [0, 0, "none"],
    )
    # Read the arrangement back rather than pinning the literal that made it: Chromium
    # reports a collapsed selection as `forward` whichever direction set it, so the
    # restored reading is compared with the one the browser actually held.
    selection = anchored_comment_box.evaluate(
        "input => [input.selectionStart, input.selectionEnd, input.selectionDirection]"
    )
    expect(anchored_comment_box).to_be_focused()

    broken = []

    def fail_after_rendering_the_inline_root(route):
        if broken:
            refuse(route)
            return
        response, state = fetch_whole_state(route)
        view = state["browser"]["views"][str(state["active"]["revision"])]
        view["document"]["projection"]["entries"].append(None)
        broken.append(True)
        route.fulfill(status=response.status, json=state)

    page.route("**/api/state*", fail_after_rendering_the_inline_root)
    with page.expect_console_message(
        lambda message: "State presentation failed" in message.text
    ) as fault:
        root = append_carried_log_record(
            serve.page_dir,
            {
                "kind": "comment",
                "author": "agent",
                "agent": "Codex",
                "revision": 1,
                "anchor": {"element": "proposal"},
                "text": "candidate root",
            },
        )
    page.lf_errors.remove(console_finding(fault.value))

    inline = seat.locator(f':scope > .lf-page-thread[data-lf-thread="{root["id"]}"]')
    expect(inline).to_have_count(0)
    expect(anchored_comment_box).to_have_count(1)
    expect(anchored_comment_box).to_be_focused()
    expect(anchored_comment_box).to_have_js_property("value", words)
    assert (
        anchored_comment_box.evaluate(
            "input => [input.selectionStart, input.selectionEnd, input.selectionDirection]"
        )
        == selection
    )

    page.unroute("**/api/state*")
    nudge(serve.page_dir)
    told(page)
    expect(inline.locator(".lf-msg-body")).to_have_text("candidate root")
    # The box the user opened is theirs until they put it away, words in it or not.
    expect(anchored_comment_box).to_be_visible()
    expect(anchored_comment_box).to_have_js_property("value", words)


def test_a_failed_resolution_restores_a_focused_inline_reply(browser, serve):
    """Inline rollback restores the logical thread's direct reply box and selection."""
    url = serve(
        leaf_page(
            "Inline reply rollback",
            '<h1>Review</h1><lf-group id="proposal-q" label="Ship it?">'
            '<lf-verdict id="proposal" asks>Ship it?</lf-verdict></lf-group>',
        ),
        layer_registry=SEATED_QUESTION_LAYER,
        layer_widgets=SEATED_QUESTION_WIDGETS,
    )
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "proposal"},
            "text": "keep discussing this",
        },
    )
    page = open_page(browser, live_url(url))
    thread = page.locator(f'#proposal {SEAT} > [data-lf-thread="{root["id"]}"]')
    reply = thread.locator(
        ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text"
    )
    write(reply, "keep this inline reply")
    reply.evaluate("node => node.setSelectionRange(5, 16, 'backward')")
    expect(reply).to_be_focused()

    broken = []

    def fail_after_resolving_the_inline_thread(route):
        if broken:
            refuse(route)
            return
        response, state = fetch_whole_state(route)
        view = state["browser"]["views"][str(state["active"]["revision"])]
        view["document"]["projection"]["entries"].append(None)
        broken.append(True)
        route.fulfill(status=response.status, json=state)

    page.route("**/api/state*", fail_after_resolving_the_inline_thread)
    with page.expect_console_message(
        lambda message: "State presentation failed" in message.text
    ) as fault:
        append_carried_log_record(
            serve.page_dir,
            {"kind": "resolve", "author": "agent", "thread": root["id"]},
        )
    page.lf_errors.remove(console_finding(fault.value))

    expect(reply).to_have_js_property("value", "keep this inline reply")
    expect(reply).to_be_focused()
    assert reply.evaluate(
        "node => [node.selectionStart, node.selectionEnd, node.selectionDirection]"
    ) == [5, 16, "backward"]

    page.unroute("**/api/state*")
    nudge(serve.page_dir)
    told(page)
    expect(reply).to_be_visible()
    expect(reply).to_be_focused()
    expect(reply).to_have_js_property("value", "keep this inline reply")
    assert reply.evaluate(
        "node => [node.selectionStart, node.selectionEnd, node.selectionDirection]"
    ) == [5, 16, "backward"]
    # The remote resolution waits behind the thread's notice while the focused
    # draft is in view. The user can reveal it without losing their reply.
    notice = thread.locator(".lf-thread-news")
    expect(notice).to_have_text("1 new")
    expect_preview_words(notice, "Resolved")
    expect(thread).not_to_have_attribute("data-lf-resolved", "")
    notice.click()
    expect(thread.get_by_role("button", name="Reopen")).to_be_visible()
    expect(reply).to_have_js_property("value", "keep this inline reply")


def test_failed_resolve_candidate_restores_focused_reply(browser, serve):
    """A refused resolution restores the user's reply destination and selection."""
    url = serve(TWIN_V1)
    page_dir = serve.page_dir
    root = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "which host answers?",
        },
    )
    page = open_page(browser, live_url(url))
    view = open_panel_thread(page, root["id"])
    draft = panel_field(page)
    write(draft, "keep this unfinished reply")
    expect(draft).to_be_focused()
    draft.evaluate("node => node.setSelectionRange(5, 12, 'backward')")

    broken = []

    def fail_after_resolving_the_focused_thread(route):
        if broken:
            refuse(route)
            return
        response, state = fetch_whole_state(route)
        view = state["browser"]["views"][str(state["active"]["revision"])]
        view["document"]["projection"]["entries"].append(None)
        broken.append(True)
        route.fulfill(status=response.status, json=state)

    page.route("**/api/state*", fail_after_resolving_the_focused_thread)
    with page.expect_console_message(
        lambda message: "State presentation failed" in message.text
    ) as fault:
        append_carried_log_record(
            page_dir,
            {"kind": "resolve", "author": "agent", "thread": root["id"]},
        )

    page.lf_errors.remove(console_finding(fault.value))
    expect(draft).to_have_js_property("value", "keep this unfinished reply")
    expect(draft).to_be_focused()
    assert draft.evaluate(
        "node => [node.selectionStart, node.selectionEnd, node.selectionDirection]"
    ) == [5, 12, "backward"]

    page.unroute("**/api/state*")
    nudge(page_dir)
    told(page)
    # The view keeps the user's editing place and says the remote resolution in a
    # notice the user opens.
    news = page.locator(".lf-fp-head .lf-thread-news")
    expect(news).to_have_text("1 new")
    expect_preview_words(news, "Resolved")
    expect(draft).to_have_js_property("value", "keep this unfinished reply")
    news.click()
    expect(view).to_be_visible()
    # A thread the agent resolved names the agent before Reopen, as a card's does.
    expect(
        page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)")
    ).to_have_accessible_name(re.compile(r"Resolved by \w+ · Reopen$"))
    expect(draft).to_have_js_property("value", "keep this unfinished reply")


def test_a_failed_state_keeps_focus_in_the_open_versions_menu(browser, serve):
    """Rollback preserves an unchanged picker subtree and its focused row."""
    url = serve(TWIN_V1)
    d = serve.page_dir
    page = open_page(browser, live_url(url))
    stamp_page(d, TWIN_V2, "a twin")
    wait_for_revision(page, 2)
    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("Shift+V")
    versions = page.locator(panel_view("versions"))
    # The key lands on the version before the one shown.
    row = versions.locator(".lf-fp-version > .lf-fp-item").last
    expect(row).to_be_focused()

    broken = []

    def fail_after_rendering_versions(route):
        if broken:
            refuse(route)
            return
        response, state = fetch_whole_state(route)
        view = state["browser"]["views"][str(state["active"]["revision"])]
        view["document"]["projection"]["entries"].append(None)
        broken.append(True)
        route.fulfill(status=response.status, json=state)

    page.route("**/api/state*", fail_after_rendering_versions)
    with page.expect_console_message(
        lambda message: "State presentation failed" in message.text
    ) as fault:
        nudge(d)
    expect(versions).to_be_visible()
    expect(row).to_be_focused()
    page.lf_errors.remove(console_finding(fault.value))

    page.unroute("**/api/state*")
    nudge(d)
    told(page)


def test_a_widget_declaring_it_renders_a_picture_exposes_a_comment_target(
    browser, serve
):
    """A rendering has no text of the page's in it to select, so an explicit Comment
    gesture anchors on the whole element. Which widgets those are is theirs to declare
    (`visual`): the runtime names none of them, so a widget added to the vocabulary
    exposes the target on the strength of its entry. This rules out a consumer that
    knows one
    widget by name and silently misses the next."""
    url = serve(PICTURE_PAGE)
    registry = load_registry(serve.page_dir)
    assert registry["lf-diagram"]["visual"], "this test needs the shipped declaration"
    declare_on_page(
        serve.page_dir,
        # A widget core has never heard of.
        lambda registry: registry["lf-code"].update(
            {
                "visual": "whole",
            }
        ),
    )
    page = open_page(browser, url)

    # The inner svg belongs to the renderer and carries generated ids; the anchor
    # belongs to the widget that holds it, which is the element the page gave a name.
    page.locator("#flow svg").click(modifiers=["Alt"])
    page.locator(".lf-response-control").click()
    page.locator("#flow[data-lf-mark~=pending][data-lf-projected-mark]").wait_for()
    expect(page.locator("#flow")).to_have_attribute(
        "data-lf-mark", re.compile(r"\bpending\b")
    )
    page.keyboard.press("Escape")

    page.locator("#tree").click(modifiers=["Alt"])
    page.locator(".lf-response-control").click()
    page.locator("#tree[data-lf-mark~=pending][data-lf-projected-mark]").wait_for()
    tree = page.locator("#tree")
    expect(tree).to_have_attribute("data-lf-mark", re.compile(r"\bpending\b"))
    look = tree.evaluate(MARK)
    assert look and look["style"] == "solid" and look["width"] > 0, look
    page.keyboard.press("Escape")

    # And a paragraph is still text: the click reaches no picture and raises nothing.
    page.locator("#p").click()
    expect(
        page.locator(".lf-response-control"),
        "a click on prose was read as a click on a picture",
    ).not_to_be_visible()


# The ink a box draws its mark in (MARK), as the screenshot holds it: a mixed ink
# computes as color(srgb ...), and a canvas reads any colour as bytes.
_MARK_INK = """element => {
          const pen = document.createElement('canvas').getContext('2d');
          pen.fillStyle = getComputedStyle(element).outlineColor;
          pen.fillRect(0, 0, 1, 1);
          return [...pen.getImageData(0, 0, 1, 1).data.slice(0, 3)];
        }"""


def _outer_box(mark):
    """The outer edge of a box's mark (MARK) as a rectangle."""
    ring = mark["ring"]
    return {
        "x": ring["left"],
        "y": ring["top"],
        "width": ring["right"] - ring["left"],
        "height": ring["bottom"] - ring["top"],
    }


def _bracket_ink_changes(quiet, painted, target, clip, ink):
    """Count new ink along both bracket sides and each of their four end caps."""
    difference = ImageChops.difference(quiet, painted)
    left = target["x"] - clip["x"]
    top = target["y"] - clip["y"]
    right = left + target["width"]
    bottom = top + target["height"]
    boxes = {
        "left": (
            math.floor(left) - 1,
            math.floor(top) + 4,
            math.ceil(left) + 2,
            math.ceil(bottom) - 4,
        ),
        "right": (
            math.floor(right) - 2,
            math.floor(top) + 4,
            math.ceil(right) + 1,
            math.ceil(bottom) - 4,
        ),
    }
    for side, x1, x2 in [
        ("left", left + 4, left + 10),
        ("right", right - 10, right - 4),
    ]:
        for end, y in [("top", top), ("bottom", bottom)]:
            boxes[f"{end}-{side}"] = (
                math.floor(x1),
                math.floor(y) - 1,
                math.ceil(x2),
                math.ceil(y) + 2,
            )
    changed = {
        name: sum(
            delta != (0, 0, 0)
            and max(
                abs(channel - expected)
                for channel, expected in zip(pixel, ink, strict=True)
            )
            <= 40
            for pixel, delta in zip(
                painted.crop(edge).get_flattened_data(),
                difference.crop(edge).get_flattened_data(),
                strict=True,
            )
        )
        for name, edge in boxes.items()
    }
    missing = [
        name
        for name, count in changed.items()
        if count < max(difference.crop(boxes[name]).size) / 2
    ]
    return changed, missing


def test_a_screenshot_comment_contour_paints_above_its_edge_to_edge_frame(
    browser, serve
):
    """A declared visual's annotation contour is above its package-owned children.

    lf-shot is the causal case: its positioned frame reaches every side of a host with
    no border of its own. A source-element outline sits below that frame and disappears
    down both sides. Both projected brackets, including their end caps, remain above
    the frame.
    """
    example = named_source("release-notes")
    page = open_page(browser, serve(example))
    shot = page.locator("#rn-console-shot")
    shot.get_by_role("radio", name="Slider", exact=True).click()
    # Clear of the floating panel at the window's foot, which stands over the page.
    shot.evaluate("node => node.scrollIntoView({block: 'center'})")
    box = shot.bounding_box()
    clip = {
        "x": math.floor(box["x"]) - 8,
        "y": math.floor(box["y"]) - 8,
        "width": math.ceil(box["x"] + box["width"]) - math.floor(box["x"]) + 16,
        "height": math.ceil(box["y"] + box["height"]) - math.floor(box["y"]) + 16,
    }

    def screenshot():
        return Image.open(io.BytesIO(page.screenshot(clip=clip))).convert("RGB")

    quiet = screenshot()
    comparison = shot.locator(".lf-shotcomparison")
    comparison.click(modifiers=["Alt"], position={"x": box["width"] / 4, "y": 80})
    expect(comparison).to_have_attribute("data-lf-position", "50")
    expect(page.locator(".lf-response-control")).to_be_visible()
    expect(shot).to_have_attribute("data-lf-projected-mark", "")
    expect(shot).to_have_attribute("data-lf-mark", re.compile(r"\bpending\b"))
    ink = shot.evaluate(_MARK_INK)
    marked = screenshot()

    # The contour stands outside the frame, so its edges are the outline's outer box.
    outer = _outer_box(shot.evaluate(MARK))
    changed, _ = _bracket_ink_changes(quiet, marked, outer, clip, ink)
    assert all(changed[side] > 0 for side in changed), (
        f"the screenshot frame covered part of its annotation contour: {changed}"
    )


@pytest.mark.parametrize(
    "example, names, boxes",
    [
        (
            "live-progress",
            (">Build and test v2<", ">deployer<"),
            ("#lp-owners th[scope=row]",),
        ),
        (
            "orders-store",
            (">Orders store<", ">checkout-api<", ">Writes<"),
            ("#clients", "#note-s5"),
        ),
    ],
)
def test_an_example_with_long_names_fits_a_phone(
    browser, serve, tmp_path, example, names, boxes
):
    """Another author's release, service or agent can be named by a path or an address,
    which wraps in its place rather than widening the page or crossing its neighbour."""
    unbroken = (
        "https://example.com/a/9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd1"
    )
    authored = named_source(example)
    for path in (*authored.parent.glob(f"{example}.*"), authored.parent / "layer.json"):
        copy = shutil.copytree if path.is_dir() else shutil.copy
        copy(path, tmp_path / path.name)
    source = tmp_path / authored.name
    text = source.read_text()
    for name in names:
        assert name in text
        text = text.replace(name, f">{unbroken}<")
    source.write_text(text)
    context = browser.new_context(viewport={"width": 390, "height": 844})
    page = open_page(browser, serve(source), context=context)
    assert root_overflow(page) <= 0
    for box in boxes:
        held = page.locator(box).first
        expect(held).to_be_visible()
        assert held.evaluate("box => box.scrollWidth <= box.clientWidth"), box


def test_the_queue_page_works_from_the_number_in_its_box(browser, serve):
    page = open_page(browser, serve(named_source("queue")))
    work = page.get_by_role("spinbutton", name="Average work per request")
    for typed, shown in (("20000", "20.0 s"), ("0", "0.0 ms"), ("200", "200 ms")):
        work.fill(typed)
        expect(page.locator("#work-part")).to_have_text(shown)


def test_next_question_opens_the_folded_note_its_question_stands_in(browser, serve):
    page = open_page(browser, serve(named_source("orders-store")))
    note = page.locator("#note-s5")
    question = page.locator("#reports-route-q")
    button = page.get_by_role("button", name="The agent’s note on s5’s replica lag")
    button.click()
    expect(note).to_be_hidden()
    page.keyboard.press("q")
    expect(question).to_be_focused()
    expect(question).to_be_visible()
    expect(button).to_have_attribute("aria-expanded", "true")
    button.click()
    expect(note).to_be_hidden()


def test_a_focused_card_comment_never_paints_over_the_cards_contents(browser, serve):
    """The selected thread may strengthen its contour, but it stays hollow.

    The metric fills its host edge to edge, so a mark projected above the widget would
    also sit above every word the widget draws.
    Comparing the interior with the card's mark taken off makes the guarantee
    independent of the widget's DOM, colors, and stacking choices.
    """
    example = named_source("live-progress")
    url = serve(example)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "id": "blocked-card-comment",
            "author": "user",
            "revision": 1,
            "text": "Swap this with the next block.",
            "anchor": {"element": "lp-k-checks"},
        },
    )
    page = open_page(browser, url)
    # This compares overlay paint, independently of the thread entrance motion.
    page.emulate_media(reduced_motion="reduce")
    stand_on_thread(page, "blocked-card-comment")

    card = page.locator("#lp-k-checks")
    expect(card).to_have_attribute("data-lf-mark", re.compile(r"\bhere\b"))
    card.scroll_into_view_if_needed()
    # Include the floating thread's final placement and shadow in both captures.
    rendered(page)
    box = card.bounding_box()

    def screenshot():
        return Image.open(io.BytesIO(page.screenshot(clip=box))).convert("RGB")

    marked = screenshot()
    card.evaluate(
        "element => { element.style.setProperty('outline', 'none', 'important'); }"
    )
    bare = screenshot()
    inset = math.ceil(3 * page.evaluate("devicePixelRatio"))
    interior = (inset, inset, marked.width - inset, marked.height - inset)
    difference = ImageChops.difference(marked.crop(interior), bare.crop(interior))
    assert difference.getbbox() is None, (
        "the selected comment painted inside the metric card instead of only around it"
    )
    card.evaluate("element => { element.style.removeProperty('outline'); }")


def test_show_each_run_lists_only_the_runs_of_its_statement(browser, serve):
    """One client sends two kinds of query, and a row of "By statement" counts one."""
    page = open_page(browser, serve(named_source("orders-store")))
    log = page.locator("#log-table")
    log.get_by_role("button", name="By statement").click()
    log.get_by_role("button", name="Show every run of set order status").click()
    log.get_by_role("button", name="Show each run").click()
    names = log.locator(".lrow.q .qname")
    expect(names).to_have_text(["set order status"] * 15)
    log.get_by_role("combobox", name="Query").select_option("All queries")
    expect(names).to_have_count(100)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_orders_store_shards_keep_lag_sparklines_and_headers_under_zoom(
    request, serve, engine
):
    """At 150% phone zoom (274px wide), the shards table puts each sparkline on its
    own row so Replica lag never prints over Now and every sparkline stays readable."""
    eng = request.getfixturevalue(engine)
    page = open_page(
        eng,
        serve(named_source("orders-store")),
        context=eng.new_context(viewport={"width": 274, "height": 538}),
    )
    measured = page.evaluate(
        """() => {
          const grid = document.querySelector('#sgrid');
          const lag = grid.querySelector('.shead .c-lag').getBoundingClientRect();
          const now = grid.querySelector('.shead .c-now').getBoundingClientRect();
          const sparks = [...grid.querySelectorAll('.shard .spark')]
            .map(el => Math.round(el.getBoundingClientRect().width));
          const overlap =
            lag.left < now.right && now.left < lag.right &&
            lag.top < now.bottom && now.top < lag.bottom;
          return {
            overflow: grid.scrollWidth - grid.clientWidth,
            lagWidth: Math.round(lag.width),
            overlap,
            sparks,
          };
        }"""
    )
    assert measured["overflow"] <= 0, measured
    assert measured["lagWidth"] > 0 and not measured["overlap"], measured
    assert len(measured["sparks"]) == 8 and all(w >= 120 for w in measured["sparks"]), (
        measured
    )


def test_a_screenshot_margin_trace_paints_both_quiet_brackets(browser, serve):
    """A margin control traces a visual target above its edge-to-edge children."""
    example = named_source("release-notes")
    page = open_page(browser, serve(example))
    resized(page, 1200, 900)
    margins_laid_out(page)
    shot = page.locator("#rn-console-shot")
    shot.get_by_role("radio", name="Slider", exact=True).click()
    expect(shot.locator(".lf-shotcomparison")).to_be_visible()
    # Clear of the floating panel at the window's foot, which stands over the page.
    shot.evaluate("node => node.scrollIntoView({block: 'center'})")
    box = shot.bounding_box()
    # Room for the trace, which stands at the region's gap outside the target.
    room = 12
    clip = {
        "x": math.floor(box["x"]) - room,
        "y": math.floor(box["y"]) - room,
        "width": math.ceil(box["x"] + box["width"]) - math.floor(box["x"]) + 2 * room,
        "height": math.ceil(box["y"] + box["height"]) - math.floor(box["y"]) + 2 * room,
    }

    def screenshot():
        return Image.open(io.BytesIO(page.screenshot(clip=clip))).convert("RGB")

    quiet = screenshot()
    # Exercise the generic contribution trace with a real public registration;
    # the screenshot's own endpoint actions live in its native control rail.
    render_pages.offer_review(shot, "Review capture")
    margins_laid_out(page)
    toggle = page.get_by_role("button", name="Review capture", exact=True)
    toggle.hover()
    expect(shot).to_have_attribute("data-lf-traced", "")
    ink = shot.evaluate(_MARK_INK)
    traced = screenshot()

    outer = _outer_box(shot.evaluate(MARK))
    changed, missing = _bracket_ink_changes(quiet, traced, outer, clip, ink)
    assert not missing, (
        f"the screenshot frame covered the trace's {missing} edge: {changed} ink pixels"
    )
    shot.get_by_role("radio", name="Pair", exact=True).click()
    expect(shot.locator('.lf-shotframe[data-lf-state="after"]')).to_be_visible()


def test_diagrams_keep_fonts_and_svg_definitions_inside_the_page(browser, serve):
    """Renderer output cannot import a web font or reuse one SVG's definition ids.

    The renderer emits the same marker ids in every result unless it is given a prefix,
    and names its own faces. Leaf passes each rendering a prefix and the page's faces,
    so several diagrams remain independent and the page stays self-contained.
    """
    page = open_page(browser, serve(TYPED_PARTS_PAGE))
    readings = page.evaluate(
        r"""() => {
          const svgs = [...document.querySelectorAll('lf-diagram svg')];
          const ids = svgs.flatMap(svg => [...svg.querySelectorAll('[id]')]
            .map(el => el.id));
          const badReferences = svgs.flatMap((svg, diagram) =>
            [...svg.querySelectorAll('*')].flatMap(el =>
              [...el.attributes].flatMap(attr => {
                const refs = [...attr.value.matchAll(/(?:url\()?\(#([^\s)]+)\)?/g)];
                return refs
                  .filter(([, id]) => !svg.querySelector(`#${CSS.escape(id)}`))
                  .map(([, id]) => ({diagram, attribute: attr.name, id}));
              })));
          const probe = document.createElement('i');
          probe.style.cssText = 'font-family:var(--lf-sans);position:fixed;visibility:hidden';
          document.body.append(probe);
          const expectedFont = getComputedStyle(probe).fontFamily;
          probe.remove();
          return {
            count: svgs.length,
            ids,
            badReferences,
            styles: svgs.map(svg => svg.querySelector('style')?.textContent ?? ''),
            fonts: svgs.map(svg => svg.querySelector('text')).filter(Boolean)
              .map(text => getComputedStyle(text).fontFamily),
            expectedFont,
          };
        }"""
    )
    assert readings["count"] == 6, "the fixture covers every supported diagram type"
    assert len(readings["ids"]) == len(set(readings["ids"])), readings["ids"]
    assert readings["badReferences"] == []
    assert not any(
        "@import" in style or "fonts.googleapis.com" in style
        for style in readings["styles"]
    )
    assert len(readings["fonts"]) == readings["count"]
    # The renderer appends its own generic fallbacks after the face it is handed; the
    # page's face resolves first, so they are never reached.
    assert all(f.startswith(readings["expectedFont"]) for f in readings["fonts"]), (
        readings["fonts"]
    )


def test_a_diagram_label_cannot_inject_markup_into_the_rendered_svg(browser, serve):
    """Renderer text remains text when Leaf inserts the returned SVG markup."""
    hostile = leaf_page(
        "diagram text",
        """
<h1 id="title">Diagram text</h1>
<lf-diagram id="flow"><pre>
flowchart LR
  A["&lt;img src=x onerror=window.lfInjected=true&gt;"] --&gt; B
</pre></lf-diagram>
""",
    )
    page = open_page(browser, serve(hostile))

    expect(page.locator("#flow svg text").filter(has_text="<img")).to_have_count(1)
    expect(page.locator("#flow img, #flow script")).to_have_count(0)
    assert not page.evaluate("() => !!window.lfInjected")


def test_a_diagram_takes_the_room_and_follows_the_scheme_it_is_read_in(
    browser, serve, subtests
):
    """A drawing's width across windows and its paint across schemes, on one page."""
    page = open_page(browser, serve(WIDE_DIAGRAM_PAGE))

    with subtests.test("a diagram takes the room and is laid out again past it"):
        # A diagram keeps the geometry its renderer laid out, never scaled.
        #
        # Scaling a wide drawing to the column takes its labels below legibility. The
        # module states the viewBox width explicitly, so the drawn width is the width
        # the renderer laid out.
        #
        # Which is the authored layout wherever the window has the room. A drawing is
        # not a box that fills whatever it is given, so the one width the vocabulary
        # shares is no promise about it: held to that number, this 1147px flowchart was
        # cut off at 1080 on a window with 470px to spare. The board on the same page is
        # the half that says the declaration is doing this rather than the tag — it
        # declares `wide` with its `data-width` and lays its columns out into whatever
        # it is given, so it takes that shared number and stops there on the same window
        # that hands the diagram all of the room.
        #
        # Past the room the renderer lays the same flow out again for the room there is,
        # here top-down, so the whole of it shows in its box with nothing to scroll,
        # and a window widened back draws the authored layout again.
        # This width leaves the complete drawing room on both supported font platforms.
        resized(page, 1920, 900)
        rendered(page)
        wide = page.evaluate(DIAGRAM_ROOM)
        assert wide["natural"] > wide["wide"], (
            f"the fixture must lay out wider than the shared width ({wide['wide']:.0f}px), "
            "or the window having room says nothing"
        )
        assert wide["natural"] < wide["room"], (
            "and inside the room this window has, or nothing here is about being cut off"
        )
        assert round(wide["drawn"]) == round(wide["natural"]), (
            f"the drawing was scaled to fit: natural {wide['natural']:.0f}px, "
            f"drawn {wide['drawn']:.0f}px"
        )
        assert not wide["scrolls"], (
            f"a window with the room for the whole drawing still cut it off: "
            f"{wide['natural']:.0f}px of diagram in a {wide['box']:.0f}px box"
        )
        assert wide["board"] <= wide["wide"] + 1, (
            f"the board took the room too, so what grew was the tag and not what it "
            f"declares: board {wide['board']:.0f}px against {wide['wide']:.0f}px"
        )
        assert wide["board"] > wide["column"] + 1, (
            "and the board must still be growing, or its half of this proves nothing"
        )
        assert root_overflow(page) == 0, "the page itself must not scroll sideways"
        resized(page, 1000, 900)
        rendered(page)
        narrow = page.evaluate(DIAGRAM_ROOM)
        assert wide["natural"] > narrow["room"], (
            "the narrow half proves nothing unless the authored layout outgrows the room"
        )
        assert round(narrow["drawn"]) == round(narrow["natural"]), (
            "a drawing that no longer fits is laid out again, not scaled down"
        )
        assert narrow["drawn"] <= narrow["box"] and not narrow["scrolls"], (
            f"the flow laid out for the room still runs past it: "
            f"{narrow['drawn']:.0f}px of diagram in a {narrow['box']:.0f}px box"
        )
        assert root_overflow(page) == 0, "nor may the page scroll sideways for it"
        resized(page, 1920, 900)
        rendered(page)
        assert page.evaluate(DIAGRAM_ROOM)["natural"] == wide["natural"], (
            "widened back, the window shows the layout it showed at that width"
        )

    with subtests.test("a diagram follows the scheme it is read in"):
        # The SVG keeps Leaf's theme variables, so a scheme flip repaints it live.
        node = (
            page.locator('#flow g[data-id="S"]')
            .locator("rect, polygon, path, circle, ellipse")
            .first
        )
        expect(node).to_be_visible()
        fill = "el => getComputedStyle(el).fill"
        light = node.evaluate(fill)
        expected = page.evaluate(
            """() => {
              const probe = document.createElement('i');
              probe.style.cssText = 'color:color-mix(in srgb, var(--lf-accent) 10%, var(--lf-paper))';
              document.body.append(probe);
              const color = getComputedStyle(probe).color;
              probe.remove();
              return color;
            }"""
        )
        assert light == expected, (
            "the renderer must receive Leaf's accent-tinted surface"
        )
        page.emulate_media(color_scheme="dark")
        assert node.evaluate(fill) != light, (
            "a diagram's node surface must follow the page's scheme"
        )


def test_a_diagram_taken_out_while_its_renderer_loads_draws_when_put_back(
    browser, serve
):
    """A diagram measured, then taken out of the page while its renderer still loads,
    and put back into a box of the same width, draws there and lets the page settle,
    as a message body cached while its thread is shut is put back."""
    held = []
    page = primed(
        browser, lambda p: p.route("**/vendor/pele.esm.js", lambda r: held.append(r))
    ).new_page(viewport={"width": 1000, "height": 900})
    page.goto(serve(WIDE_DIAGRAM_PAGE))
    holding(page, held, 1, "the diagram renderer")
    # One rendering update delivers the box's first measurement.
    page.evaluate(
        "() => new Promise((r) => requestAnimationFrame(() => setTimeout(r)))"
    )
    page.evaluate("""() => {
        const el = document.getElementById('flow');
        window.lfParked = [el, el.parentNode, el.nextSibling];
        el.remove();
    }""")
    held.pop().continue_()
    page.evaluate("""() => import('/vendor/pele.esm.js')
        .then(() => new Promise((r) => setTimeout(r)))""")
    page.evaluate("""() => {
        const [el, parent, next] = window.lfParked;
        parent.insertBefore(el, next);
    }""")
    expect(page.locator("#flow svg")).to_have_count(1)
    wait_until_ready(page)
    rendered(page)


def test_a_marked_scrolling_visual_keeps_its_keyboard_focus_ring(browser, serve):
    """A focused visual draws one whole ring. Its drawing takes focus and the host,
    which holds the section's comment, shows it as the drawing's face, so the
    comment's trace there must not clip the ring to its sides. Entering its thread
    marks the host, one outline, rather than adding a second."""
    url = serve(SCROLLING_DIAGRAM_PAGE)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "id": "diagram-comment",
            "author": "user",
            "revision": 1,
            "text": "Keep the focus visible.",
            "anchor": {"element": "flow"},
        },
    )
    page = open_page(browser, url)
    resized(page, 760, 900)
    diagram = page.locator("#flow")
    drawing = diagram.locator(".lf-diagram-drawing")
    expect(drawing).to_have_attribute("data-lf-more-after", "")
    page.keyboard.press("Shift")
    drawing.focus()
    expect(drawing).to_be_focused()
    assert drawing.evaluate("element => element.matches(':focus-visible')")
    rendered(page)
    drawn = rings_drawn(page)
    assert [(ring["focused"], ring["cuts"], ring["covers"]) for ring in drawn] == [
        (True, [], [])
    ], drawn

    resized(page, 1200, 900)
    stand_on_thread(page, "diagram-comment")
    expect(diagram).to_have_attribute("data-lf-mark", re.compile(r"\bhere\b"))
    expect(page.locator("[data-lf-mark]")).to_have_count(1)
    expect(diagram).to_have_css("outline-style", "solid")


# A patch naming one file twice, with a line wider than the column.
_WIDE_LINE = "+" + "wide " * 60
_REFUSED_DIFF_PAGE = leaf_page(
    "refused diff",
    '<h1 id="t">Refused</h1>\n<lf-diff id="bad"><pre>\n'
    + (
        "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-x\n"
        + _WIDE_LINE
        + "\n"
    )
    * 2
    + "</pre></lf-diff>",
)


@pytest.mark.parametrize(
    ("source", "tag"),
    [(BROKEN_DIAGRAM_PAGE, "lf-diagram"), (_REFUSED_DIFF_PAGE, "lf-diff")],
    ids=["light", "shadow"],
)
def test_a_widget_that_failed_soft_claims_no_room(browser, serve, source, tag):
    """A wide widget's room is for the thing it draws, and a widget whose upgrade failed
    has not drawn it: what stands there is the message and the source it choked on, which
    is prose and belongs in the measure the page's prose is set to. Taking the room
    anyway put a parse error across the whole window with its message on one line. A
    shadow widget shows its failure in its stage, where page layout can't look."""
    page = open_page(browser, serve(source))
    # The page reports the renderer's refusal, which is what the fixture is for.
    consume_browser_errors(page, f'<{tag} id="bad"> failed: ')
    resized(page, 1600, 900)
    # A shadow widget keeps its authored `<pre>` as a light child no slot shows, so the
    # source the page shows is the one `<pre>` in view.
    expect(page.locator("#bad pre").filter(visible=True)).to_be_visible()
    at = page.evaluate("""() => {
        const kept = (pre) => {
          pre.style.whiteSpace = 'pre';
          const width = pre.scrollWidth;
          pre.style.removeProperty('white-space');
          return width;
        };
        const bad = document.getElementById('bad');
        const box = (bad.shadowRoot ?? bad).querySelector('.lf-error');
        const column = document.querySelector('main > h1').getBoundingClientRect();
        return { failed: !!box,
                 box: box ? box.getBoundingClientRect().width : 0,
                 widget: document.getElementById('bad').getBoundingClientRect().width,
                 // What the box would be floored at if nothing said otherwise: the
                 // source's longest line, the minimum width of a `pre` that keeps its
                 // lines, as a shadow stage's does; the page's own wraps them.
                 source: box ? kept((bad.shadowRoot ?? bad).querySelector('pre')) : 0,
                 column: column.width };
    }""")
    assert at["failed"], "the fixture must fail to render, or this proves nothing"
    assert at["source"] > at["column"], (
        f"the fixture's source must be wider than the {at['column']:.0f}px column at the "
        f"size it is set in, or the box has nothing to be floored at"
    )
    assert at["box"] <= at["column"] + 1, (
        f"the message stands {at['box']:.0f}px wide in a {at['column']:.0f}px column"
    )
    assert at["widget"] <= at["column"] + 1, (
        f"and the widget with it: {at['widget']:.0f}px, so the message hangs into the "
        "margin behind a scrollbar"
    )


def test_a_tab_set_whose_module_could_not_load_shows_every_panel(browser, serve):
    """A live page draws a view holder's first panel alone before its module upgrades it,
    and the strip the module builds is the only way to the rest. Where the module
    cannot load, no strip will come, so every panel stands under its label beside the
    widget's failure notice. Without the failure fallback the second panel stays
    hidden and the page keeps a word the user cannot reach."""
    url = serve(
        leaf_page(
            "tabs",
            '<h1 id="t">Tabs</h1>\n<lf-tabs id="views">'
            '<lf-tab id="one" label="One"><p id="first">First.</p></lf-tab>'
            '<lf-tab id="two" label="Two"><p id="second">Second.</p></lf-tab></lf-tabs>',
        )
    )
    page = browser.new_page()
    page.route("**/widgets/lf-tabs.js", lambda route: route.abort())
    page.goto(asked_again(url), wait_until="load")
    expect(page.locator("#views")).to_have_attribute("data-lf-failed", "")
    expect(page.locator("#views [role=alert]")).to_contain_text("<lf-tabs> failed")
    expect(page.locator("#views [role=tablist]")).to_have_count(0)
    expect(page.locator("#first")).to_be_visible()
    expect(page.locator("#second")).to_be_visible()
    labels = page.evaluate(
        """() => ({
            panel: getComputedStyle(document.getElementById('two'), '::before').content,
            strip: getComputedStyle(document.getElementById('views'), '::before').content,
        })"""
    )
    assert labels["panel"] == '"Two"', "the second panel stands without its name"
    assert labels["strip"] == "none", "the set keeps room for a strip that never comes"
    consume_browser_errors(page, "lf-tabs.js", "net::ERR_FAILED", "Failed to fetch")


def test_a_drawing_that_will_never_draw_claims_no_room(browser, serve):
    """The room is for the drawing. While the renderer loads, a live page gives the box
    that room from first paint so the drawing lands without moving anything; once the
    renderer cannot arrive, each diagram fails, and its source is the whole of what the
    user sees there. It is evidence, which reads at the column's width from the column's
    own edge. Held to the room, three sources came out centred at three indents, none of
    them the column's."""
    url = serve(DIAGRAM_AND_RAIL_PAGE)
    page = browser.new_page(viewport={"width": 1600, "height": 900})
    page.route("**/widgets/lf-diagram.js", lambda route: route.abort())
    page.goto(asked_again(url), wait_until="load")
    for id in ("small", "flow"):
        expect(page.locator(f"#{id}")).to_have_attribute("data-lf-failed", "")
    at = page.evaluate("""() => {
        const main = document.querySelector('main'), ms = getComputedStyle(main);
        const mb = main.getBoundingClientRect();
        const left = mb.left + parseFloat(ms.paddingLeft);
        const right = mb.right - parseFloat(ms.paddingRight);
        return { column: right - left, left,
                 sources: ['small', 'flow'].map((id) => {
                     const el = document.getElementById(id);
                     return { id, drawn: !!el.querySelector('svg'),
                              box: el.getBoundingClientRect().width,
                              at: el.querySelector('pre').getBoundingClientRect().left };
                 }) };
    }""")
    for source in at["sources"]:
        assert not source["drawn"], (
            f"#{source['id']} rendered anyway, so the blocked module proves nothing"
        )
        assert source["box"] <= at["column"] + 1, (
            f"#{source['id']}'s box took {source['box']:.0f}px of room for a drawing it "
            f"has not made, against a {at['column']:.0f}px column"
        )
        assert abs(source["at"] - at["left"]) <= 1, (
            f"#{source['id']}'s source starts at {source['at']:.0f}px and the column at "
            f"{at['left']:.0f}px: it is set as a drawing is placed rather than read"
        )
    # The blocked module is the state under test, and what the page says about it is
    # the refusal itself.
    consume_browser_errors(page, "lf-diagram.js", "net::ERR_FAILED", "Failed to fetch")


def test_a_drawing_stands_on_the_wide_band_axis_until_it_needs_the_free_margin(
    browser, serve
):
    """A drawing's box is the room, and a drawing is placed rather than the box: on the
    wide band's axis while it fits, out into both margins when it needs the room, and
    behind a reachable scrollbar when even the room is short. The rail claims nothing, so
    with a row standing in it both margins are still the drawings' to take: the wide one
    held to the column's right edge with the margin beside it empty is the fault.

    The narrow read is the other half. With the window closed in, the room genuinely
    runs short, the box scrolls, and the overflow must be laid out where the scroll can
    reach it: an overflow off the start edge is unreachable in any direction, and the
    drawing's first node is the one a user follows the graph from."""
    page = open_page(browser, serve(DIAGRAM_AND_RAIL_PAGE))
    # Check both a roomy page and one whose available width is shorter than the drawing.
    resized(page, 1920, 900)
    at = page.evaluate(DRAWING_PLACEMENT)

    assert at["place"] == "rail", (
        "the row is not in the rail, so nothing here shows a rail leaving the "
        "margin to the drawing"
    )
    assert at["small"]["width"] < at["col"]["right"] - at["col"]["left"], (
        "the small drawing must fit the column, or its placement says nothing"
    )
    assert abs(at["small"]["offAxis"]) <= 1, (
        f"a drawing that fits sits off the wide band's axis by "
        f"{at['small']['offAxis']:.0f}px"
    )

    assert at["flow"]["width"] > at["col"]["right"] - at["col"]["left"], (
        "the wide drawing must outgrow the column, or the margin is never asked for"
    )
    assert at["flow"]["box"]["left"] < at["col"]["left"] - 1, (
        "a drawing that needs the room must take the free margin: its box starts at "
        f"{at['flow']['box']['left']:.0f}px, the column at {at['col']['left']:.0f}px"
    )
    assert at["flow"]["box"]["right"] > at["col"]["right"] + 1, (
        f"a drawing no row is level with is held to the column's right edge: its box "
        f"ends at {at['flow']['box']['right']:.0f}px, the column at "
        f"{at['col']['right']:.0f}px — the rail claims none of the margin"
    )
    assert not at["flow"]["scrolls"], (
        "with both margins the room holds this drawing whole, so a scrollbar here is "
        "room withheld"
    )
    assert abs(at["flow"]["offAxis"]) <= 1, (
        f"a drawing the room holds sits {at['flow']['offAxis']:.0f}px off the wide "
        "band's axis"
    )

    resized(page, 1000, 900)
    at = page.evaluate(DRAWING_PLACEMENT)
    assert at["flow"]["scrolls"], (
        "this drawing outgrows the narrow page's room, so its box must scroll"
    )
    assert abs(at["flow"]["left"] - at["flow"]["box"]["left"]) <= 1, (
        f"the overflow was laid out off the box's start edge, where no scroll reaches "
        f"it: drawing from {at['flow']['left']:.0f}px, box from "
        f"{at['flow']['box']['left']:.0f}px"
    )
    assert root_overflow(page) == 0, "the page must not scroll sideways for either"


def test_authored_blocks_choose_wide_or_available_space(browser, serve):
    """One authored width contract applies to native and package blocks. A widget read
    as text keeps the prose measure when nested in a wider section rather than taking
    its containing block's allocation: there an option list starts at the section's
    edge and keeps the measure, as the section's text does, rather than centred in the
    room."""
    source = leaf_page(
        "Authored block widths",
        """
<h1 id="title">Authored block widths</h1>
<p id="prose">Standard prose.</p>
<section id="wide" data-width="wide">
  <table id="table" data-width="available"><thead><tr><th>Case</th><th>Result</th></tr></thead>
    <tbody><tr><td>Native table</td><td>Uses its authored allocation.</td></tr></tbody></table>
  <p id="nested-prose">Prose within wide evidence.</p>
  <lf-group id="case" label="Which case?">
    <lf-options id="options"><lf-option id="option">One</lf-option></lf-options>
  </lf-group>
</section>
""",
    )
    page = open_page(browser, live_url(serve(source)))
    resized(page, 1726, 900)
    at = page.evaluate("""() => {
      const result = {};
      for (const id of ['prose', 'wide', 'table', 'nested-prose', 'options']) {
        const el = document.getElementById(id), box = el.getBoundingClientRect();
        result[id] = {width: box.width, left: box.left,
          space: el.getAttribute('data-lf-space'), role: el.getAttribute('role')};
      }
      return result;
    }""")
    assert at["wide"]["space"] == "wide"
    assert at["table"]["space"] == "available"
    assert at["wide"]["width"] > at["prose"]["width"]
    assert at["table"]["width"] == pytest.approx(at["wide"]["width"], abs=1)
    assert at["options"]["space"] is None
    assert at["wide"]["left"] == pytest.approx(at["prose"]["left"], abs=1)
    for column in ("nested-prose", "options"):
        assert at[column]["width"] == pytest.approx(at["prose"]["width"], abs=1)
        assert at[column]["left"] == pytest.approx(at["wide"]["left"], abs=1)
    assert page.locator("#table").evaluate("el => el.tagName") == "TABLE"
    assert root_overflow(page) == 0

    next_source = source.replace(' data-width="wide"', "", 1)
    stamp_page(serve.page_dir, next_source, "remove an authored width")
    wait_for_revision(page, 2)
    expect(page.locator("#wide")).not_to_have_attribute("data-lf-space", "wide")

    resized(page, 540, 720)
    narrow = page.locator("#wide").evaluate(
        "el => ({box: el.getBoundingClientRect().width, viewport: innerWidth})"
    )
    assert narrow["box"] < narrow["viewport"]
    assert root_overflow(page) == 0


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_code_blocks_and_tables_take_their_content_width_up_to_wide(
    request, serve, engine
):
    """A code block's line breaks are its content, so a `pre` standing in the column or
    a flow takes the wide room, sized to its longest line (layouts.css): one whose
    lines fit keeps the column's width, a longer one grows from the prose's start edge
    to fit its line, and one whose line runs past wide stops there and wraps. So does a
    listing (`lf-code`), where a long note under an unindented line widens nothing, and
    which turned to scroll takes the room rather than less than its lines had. A table
    that states no width is as wide as its columns need in the same room: a short one
    keeps the column, and a long one stops at wide. Each flow reaches round its block
    (`declared-marks.ts`), so a comment's card beside the flow stands clear of it. A
    figure is part of the page's flow, so a block in one breaks out while its caption
    keeps the column; a block in a plain `div`, or in a flow a `div` holds, keeps its
    box, so a short captioned table there keeps the wrapper's width. The engine sizes
    the block to its content, so Firefox runs it too."""

    def line(chars: int) -> str:
        return ("value = compute(" + "x" * chars)[:chars]

    def row(cells: int) -> str:
        return "<tr>" + "".join(f"<td>measured-value-{i:02}</td>" for i in range(cells))

    source = leaf_page(
        "Code block and table widths",
        f"""
<h1 id="title">Code block and table widths</h1>
<p id="prose">Standard prose.</p>
<section id="blocks">
  <pre id="short"><code>{line(40)}</code></pre>
  <pre id="medium"><code>{line(100)}</code></pre>
  <pre id="long"><code>{line(140)}</code></pre>
  <figure id="figure"><pre id="figured"><code>{line(140)}</code></pre>
    <figcaption id="caption">A caption under the block.</figcaption></figure>
  <div><pre id="held"><code>{line(140)}</code></pre></div>
</section>
<section id="listings">
  <lf-code id="short-listing" lines="8,90"><pre>{line(40)}
{line(30)}</pre>
    <lf-note at="8">{"A note says more than its line does. " * 9}</lf-note>
    <lf-note at="50">{"A caption for the lines left out. " * 9}</lf-note></lf-code>
  <lf-code id="medium-listing"><pre>{line(95)}</pre></lf-code>
  <lf-code id="long-listing"><pre>{line(140)}</pre></lf-code>
</section>
<section id="tables">
  <table id="short-table">{row(2)}</table>
  <table id="long-table">{row(12)}</table>
</section>
<div id="wrapper"><section><table id="wrapped-table">
  <caption>Route distances, with the numeric columns aligned on the right</caption>
  {row(2)}</table></section></div>
""",
    )
    page = open_page(request.getfixturevalue(engine), serve(source))
    resized(page, 1440, 900)
    at = page.evaluate("""() => Object.fromEntries(
      ['prose', 'blocks', 'short', 'medium', 'long', 'figure', 'figured', 'caption', 'held',
       'listings', 'short-listing', 'medium-listing', 'long-listing',
       'tables', 'short-table', 'long-table', 'wrapper', 'wrapped-table']
        .map(id => {
          const {left, right, width, height} =
            document.getElementById(id).getBoundingClientRect();
          return [id, {left, right, width, height}];
        }))""")
    prose, wide = at["prose"]["width"], wide_width(page)
    for id in ("short", "short-listing", "short-table"):
        assert at[id]["width"] == pytest.approx(prose, abs=1), (id, at)
    for id in ("medium", "medium-listing"):
        assert prose + 50 < at[id]["width"] < wide - 25, (id, at)
    for id in ("long", "figured", "long-listing", "long-table"):
        assert at[id]["width"] == pytest.approx(wide, abs=1), (id, at)
    assert at["long"]["height"] > at["medium"]["height"], at
    for flow, block in (
        ("blocks", "long"),
        ("figure", "figured"),
        ("listings", "long-listing"),
        ("tables", "long-table"),
    ):
        assert at[flow]["right"] >= at[block]["right"] - 1, (flow, at)
    assert at["caption"]["width"] == pytest.approx(prose, abs=1), at
    assert at["held"]["width"] == pytest.approx(prose, abs=1), at
    assert at["wrapped-table"]["width"] == pytest.approx(at["wrapper"]["width"], abs=1)
    for id in (
        "short",
        "medium",
        "long",
        "figured",
        "held",
        "short-listing",
        "medium-listing",
        "long-listing",
        "short-table",
        "long-table",
    ):
        assert at[id]["left"] == pytest.approx(at["prose"]["left"], abs=1), (id, at)
    assert root_overflow(page) == 0

    page.locator("#long-listing .lf-code-source").click()
    page.keyboard.press("w")
    expect(page.locator("#long-listing .lf-code-line")).to_have_css(
        "white-space", "pre"
    )
    unwrapped = page.locator("#long-listing").bounding_box()
    assert unwrapped["width"] == pytest.approx(wide, abs=1), unwrapped


def test_a_boards_minimum_keeps_the_room_the_column_can_grant(browser, serve):
    """A widget's preferred minimum never claims more than the room the column grants.
    Native wide and available blocks read the same capacity; four, five and six board
    columns don't override it at any width. A board too narrow to share between columns
    stacks them inside that allocation, so neither it nor the page scrolls sideways.
    """
    boards = "".join(
        f'<lf-board id="board-{count}">'
        + "".join(
            f'<lf-column id="col-{count}-{i}" label="Column {i}"></lf-column>'
            for i in range(count)
        )
        + "</lf-board>"
        for count in (4, 5, 6)
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Boards in the column",
                '<h1>Boards in the column</h1><section id="boards"><h2>Boards</h2>'
                '<div id="wide" data-width="wide">Wide evidence.</div>'
                '<div id="room" data-width="available">Available evidence.</div>'
                + boards
                + "</section>",
            )
        ),
    )
    for width in (540, 840, 1040, 1440):
        resized(page, width, 900)
        at = page.evaluate("""() => Object.fromEntries(
          ['wide', 'room', 'board-4', 'board-5', 'board-6'].map(id => {
            const el = document.getElementById(id), b = el.getBoundingClientRect();
            return [id, {left: b.left, right: b.right, width: b.width,
                         scrolls: el.scrollWidth - el.clientWidth}];
          }))""")
        for name in ("wide", "board-4", "board-5", "board-6"):
            assert at[name]["left"] >= at["room"]["left"] - 1, (width, at)
            assert at[name]["right"] <= at["room"]["right"] + 1, (width, at)
        assert root_overflow(page) == 0, (width, at)
        if width == 540:
            assert at["board-4"]["scrolls"] == 0, at
            assert at["board-5"]["scrolls"] == 0, at
        elif width == 1440:
            assert at["wide"]["width"] == pytest.approx(wide_width(page), abs=1), at
            assert at["room"]["width"] > at["wide"]["width"], at


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
@pytest.mark.parametrize("direction", ["ltr", "rtl"])
def test_a_table_granted_room_grows_from_the_prose_start_edge(
    request, serve, engine, direction
):
    """A table given `data-width` keeps its columns' natural width, stays flush at the
    prose's start edge, and grows toward the end edge. A `wide` one stops at `--lf-wide`,
    and an `available` one grows uncapped into the full end margin without staggering off
    the prose spine. One that fits the column keeps its natural width at the prose's
    start edge. In a right-to-left page the same holds from the prose's right edge.

    A table written in the other direction from its holder stays flush at the holder's
    start edge too, since the browser keeps an over-wide box at its holder's start, not
    its own. Where the page arranges the box itself, as in a cell of its own two-track
    grid or as an item of that grid, the room beside it is the page's other track, so
    the table stays in its box and scrolls its columns there: its natural width would
    widen its track and crush the other, and as an item it would stand across both
    tracks. Chromium, Firefox and WebKit place them the same."""
    browser = request.getfixturevalue(engine)
    head = "".join(f"<th>Column {i}</th>" for i in range(12))
    row = "".join(f"<td>measured value {i}</td>" for i in range(12))
    grid = f"<thead><tr>{head}</tr></thead><tbody><tr>{row}</tr></tbody>"
    other = "rtl" if direction == "ltr" else "ltr"
    body = (
        "<h1>Tables</h1>"
        '<p id="prose">A paragraph at the measure, long enough to fill the column it '
        "stands in from one edge to the other.</p>"
        f'<table id="wide" data-width="available">{grid}</table>'
        f'<table id="edge" data-width="wide">{grid}</table>'
        '<div id="room" data-width="available">The room.</div>'
        '<table id="narrow" data-width="available"><tr><th>Plan</th><td>60</td></tr>'
        "</table>"
        f'<table id="turned" dir="{other}" data-width="available">{grid}</table>'
        '<div class="pair"><div id="beside"><p>Left cell.</p></div>'
        f'<div id="cell"><p>Right cell.</p><table id="celled" data-width="available">'
        f"{grid}</table></div></div>"
        '<div class="pair"><p>Left cell.</p>'
        f'<table id="itemed" data-width="available">{grid}</table></div>'
    )
    source = leaf_page(
        "Tables granted room",
        body,
        head="<style>.pair { display: grid; grid-template-columns: 1fr 1fr; "
        "gap: 16px; }</style>",
    ).replace('<html lang="en">', f'<html lang="en" dir="{direction}">', 1)
    page = open_page(browser, serve(source))
    resized(page, 1440, 900)
    margins_laid_out(page)
    at = page.evaluate("""() => {
      const edges = (el) => {
        const box = el.getBoundingClientRect();
        return {left: box.left, right: box.right};
      };
      const grid = (id) => edges(document.querySelector(`#${id}`));
      return {
        prose: edges(document.getElementById('prose')),
        room: edges(document.getElementById('room')),
        wide: grid('wide'),
        edge: grid('edge'),
        narrow: grid('narrow'),
        turned: grid('turned'),
        celled: edges(document.getElementById('celled')),
        itemed: edges(document.getElementById('itemed')),
        beside: edges(document.getElementById('beside')),
        cell: edges(document.getElementById('cell')),
      };
    }""")
    prose = at["prose"]
    start = "left" if direction == "ltr" else "right"
    end = "right" if direction == "ltr" else "left"
    width = lambda box: box["right"] - box["left"]
    wide = wide_width(page)
    free_end = (
        at["room"]["right"] - prose["right"]
        if direction == "ltr"
        else prose["left"] - at["room"]["left"]
    )
    # Narrow, wide, available, and opposite-direction tables all align to the prose start edge.
    for key in ("narrow", "edge", "wide", "turned"):
        assert at[key][start] == pytest.approx(prose[start], abs=1), (key, at)
    # `wide` stops at `--lf-wide`; `available` grows past `--lf-wide` to the end margin.
    assert width(at["edge"]) == pytest.approx(wide, abs=1), at
    assert width(at["wide"]) > wide + 50, at
    assert width(at["wide"]) == pytest.approx(width(prose) + free_end, abs=1), at
    assert at["wide"][end] == pytest.approx(at["room"][end], abs=1), at
    for edge in ("left", "right"):
        assert at["turned"][edge] == pytest.approx(at["wide"][edge], abs=1), at
        for kept in ("celled", "itemed"):
            assert at[kept][edge] == pytest.approx(at["cell"][edge], abs=1), (kept, at)
    assert width(at["beside"]) == pytest.approx(width(at["cell"]), abs=1), at
    assert root_overflow(page) == 0
    # A focus ring beside the tables leaves nothing to scroll sideways either
    # (test_a_breakout_grows_only_from_a_holder_that_spans_the_column).
    page.evaluate(
        """() => { const p = document.getElementById('prose');
          p.tabIndex = -1; p.focus({focusVisible: true}); }"""
    )
    assert root_overflow(page) == 0


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
@pytest.mark.parametrize("direction", ["ltr", "rtl"])
def test_a_scrolling_breakout_table_keeps_its_caption_in_its_scrollport(
    request, serve, subtests, direction, engine
):
    """A table granted room sizes its box to its columns, and its caption fills that box.
    On a phone, where the room is the column and an eight-column table scrolls, a long
    caption stays inside the scrollport at either end of the scroll: in the page's flow,
    and in a list item and a quotation, which hold it to their own width. Each holder's
    table scrolls alone, so one page holds all three."""
    browser = request.getfixturevalue(engine)
    cells = "".join(f"<td>measured value {i}</td>" for i in range(8))
    caption = "Services in the migration, by stage, with their owners and windows"

    def table(holder):
        return (
            f'<table id="{holder}" data-width="available"><caption>{caption}</caption>'
            f"<tr>{cells}</tr></table>"
        )

    body = (
        "<h1>Tables</h1><p>A paragraph at the measure.</p>"
        + table("flow")
        + f"<ol><li>An item holding the table.{table('list-item')}</li></ol>"
        + "<blockquote><p>A quotation holding the table.</p>"
        + f"{table('quotation')}</blockquote>"
    )
    source = leaf_page("Caption", body).replace(
        '<html lang="en">', f'<html lang="en" dir="{direction}">', 1
    )
    page = open_page(browser, serve(source))
    resized(page, 390, 844)
    reading = """t => {
      const box = t.getBoundingClientRect(), cap = t.querySelector('caption')
        .getBoundingClientRect();
      return {box: [box.left, box.right], caption: [cap.left, cap.right]};
    }"""
    for holder in ("flow", "list-item", "quotation"):
        with subtests.test(holder=holder):
            wide = page.locator(f"#{holder}")
            assert wide.evaluate("t => t.scrollWidth > t.clientWidth")
            for end in (0, -10_000 if direction == "rtl" else 10_000):
                wide.evaluate("(t, x) => { t.scrollLeft = x; }", end)
                rendered(page)
                at = wide.evaluate(reading)
                assert at["caption"][0] >= at["box"][0] - 1, (end, at)
                assert at["caption"][1] <= at["box"][1] + 1, (end, at)
    assert root_overflow(page) == 0


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_a_scrolling_table_keeps_a_minus_with_its_money_on_a_phone(
    request, serve, engine
):
    cells = ["-$2,345,678", "−£1,111,111", "+$1,234,567", "-€9,876,543"]
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "Money",
                '<h1>Money</h1><table id="money"><caption>'
                "Average takings a day in each quarter, before and since 12 October"
                '</caption><tbody><tr><th scope="row">Quarter</th>'
                + "".join(f'<td align="right">{cell}</td>' for cell in cells)
                + "</tr></tbody></table>",
            )
        ),
    )
    resized(page, 390, 844)
    expect(page.locator("#money")).to_have_attribute("data-lf-more-after", "")
    read = page.evaluate("""() => {
      const table = document.getElementById("money");
      const lines = (element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return [...range.getClientRects()];
      };
      return {
        lines: [...table.querySelectorAll("td")].map((cell) => lines(cell).length),
        spare: table.getBoundingClientRect().right -
          Math.max(...lines(table.caption).map(
            (line) => line.right)),
      };
    }""")
    assert read["lines"] == [1] * 4
    assert read["spare"] >= 24


def test_a_log_s_long_line_scrolls_inside_it_on_a_phone(browser, serve):
    """Preformatted text keeps its columns, so a line wider than a phone scrolls in its
    own block and leaves the page still."""
    page = open_page(
        browser,
        serve(named_source("payment-retry")),
        context=browser.new_context(viewport={"width": 390, "height": 844}),
    )
    page.locator("details:has(> #retry-test-new-code) > summary").click()
    log = page.locator("#retry-test-new-output")
    expect(log).to_be_visible()
    assert log.evaluate("log => log.scrollWidth > log.clientWidth")
    assert root_overflow(page) == 0


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_payment_retry_unpins_result_card_in_short_viewports(request, serve, engine):
    """In a landscape phone window, the result card scrolls with the page so the code
    listing stays tappable; upright, it stays sticky."""
    eng = request.getfixturevalue(engine)
    url = serve(named_source("payment-retry"))

    page = open_page(
        eng, url, context=eng.new_context(viewport={"width": 839, "height": 316})
    )
    page.locator("#retry-pr-28").scroll_into_view_if_needed()
    rendered(page)
    assert page.evaluate(
        """() => {
          const line = document.querySelector('#retry-pr-28');
          const r = line.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return hit !== null && line.contains(hit);
        }"""
    )

    # Control: an upright phone still keeps the compact result card pinned at the top.
    upright = open_page(
        eng, url, context=eng.new_context(viewport={"width": 411, "height": 806})
    )
    upright.locator("#retry-pr-28").scroll_into_view_if_needed()
    rendered(upright)
    assert (
        upright.locator(".retry-result").evaluate("el => getComputedStyle(el).position")
        == "sticky"
    )


def test_a_table_caption_reads_at_its_tables_size_and_colour(browser, serve):
    """A caption names what its table covers, such as which case a table among
    several shows, so it reads at least at the size and in the colour of the cells
    it names. Set as apparatus, at the chip size in the muted colour, it would be the
    faintest text around the table, and a reader could take three tables for one."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Captions",
                "<h1>Captions</h1><table><caption>Agents that set no working "
                "directory</caption><thead><tr><th>Agent</th><th>Result</th></tr>"
                "</thead><tbody><tr><td>Codex</td><td>Refused</td></tr></tbody>"
                "</table>",
            )
        ),
    )
    face = "el => { const s = getComputedStyle(el); return [s.fontSize, s.color]; }"
    caption_size, caption_colour = page.locator("caption").evaluate(face)
    cell_size, cell_colour = page.locator("td").first.evaluate(face)
    assert float(caption_size[:-2]) >= float(cell_size[:-2]), (caption_size, cell_size)
    assert caption_colour == cell_colour


@pytest.mark.parametrize("direction", ["ltr", "rtl"])
def test_a_scrolling_table_keeps_its_row_names_in_view(browser, serve, direction):
    """A table whose rows open with a `<th scope="row">` keeps that column at its start
    as the other columns scroll sideways, the heading over the names with it, and the
    names paint over the columns passing under them. An overnight dashboard's table
    scrolled its run names away, leaving values no reader could place."""
    cells = "".join(f"<td>measured value {i}</td>" for i in range(8))
    heads = "".join(f"<th>Measure {i}</th>" for i in range(8))
    rows = "".join(
        f'<tr><th scope="row" id="name-{n}">run {n}</th>{cells}</tr>' for n in range(3)
    )
    body = (
        "<h1>Runs</h1>"
        f'<table id="runs"><thead><tr><th id="corner">Run</th>{heads}</tr></thead>'
        f"<tbody>{rows}</tbody></table>"
    )
    source = leaf_page("Runs", body).replace(
        '<html lang="en">', f'<html lang="en" dir="{direction}">', 1
    )
    page = open_page(browser, serve(source))
    resized(page, 390, 844)
    table = page.locator("#runs")
    assert table.evaluate("t => t.scrollWidth > t.clientWidth")
    table.evaluate(
        "(t, x) => { t.scrollLeft = x; }", -10_000 if direction == "rtl" else 10_000
    )
    rendered(page)
    at = table.evaluate("""t => {
      const box = t.getBoundingClientRect();
      const start = getComputedStyle(t).direction === 'rtl' ? 'right' : 'left';
      return [...t.querySelectorAll('tr > :first-child')].map(c => {
        const r = c.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return {id: c.id, offset: Math.abs(r[start] - box[start]), on_top: c.contains(hit)};
      });
    }""")
    assert [cell["id"] for cell in at] == ["corner", "name-0", "name-1", "name-2"]
    for cell in at:
        assert cell["offset"] <= 0.5, at
        assert cell["on_top"], at

    # The fade past the names goes while focus is in the table, as the table's mask does,
    # for a control holding focus in its own shadow tree too. `:has()` can't see into
    # one, so the mask lifted and this fade stayed over the columns.
    fade = "name => getComputedStyle(name, '::after').content"
    assert page.locator("#name-0").evaluate(fade) != "none"
    # It clears away from the names, toward the columns: a right-to-left table's fade
    # had cleared toward them.
    toward = "to right" if direction == "ltr" else "to left"
    ground = "name => getComputedStyle(name, '::after').backgroundImage"
    assert (
        page.locator("#name-0").evaluate(ground).startswith(f"linear-gradient({toward}")
    )
    table.evaluate("""t => {
      const cell = t.querySelector('tbody td:last-child');
      const host = cell.appendChild(document.createElement('div'));
      host.attachShadow({mode: 'open'}).innerHTML = '<button>Open</button>';
      host.shadowRoot.firstChild.focus({preventScroll: true});
    }""")
    rendered(page)
    expect(table).to_have_attribute("data-lf-more-before", "")
    assert page.locator("#name-0").evaluate(fade) == "none"
    assert table.evaluate("t => getComputedStyle(t).maskImage") == "none"


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_a_control_at_the_end_of_a_scrolled_table_takes_a_press(request, serve, engine):
    """Focus entering a table takes away the fade past its row names. A heading that spans
    the table has columns under none of it, and its fade had widened the table, so the
    control pressed at the table's end slid from under the pointer."""
    cells = "".join(f"<td>measured value {i}</td>" for i in range(8))
    source = leaf_page(
        "Runs",
        f"""<h1>Runs</h1><table id="runs"><tbody>
<tr><th colspan="10" scope="rowgroup">Overnight</th></tr>
<tr><th scope="row">run 0</th>{cells}<td><input type="checkbox" aria-label="Keep"></td></tr>
</tbody></table>""",
    )
    page = open_page(request.getfixturevalue(engine), serve(source))
    resized(page, 390, 844)
    table = page.locator("#runs")
    # The fade shows once the table has scrolled, and the end is read with it there.
    for _ in range(2):
        table.evaluate("t => { t.scrollLeft = 10_000; }")
        expect(table).to_have_attribute("data-lf-more-before", "")
        rendered(page)
    keep = table.get_by_role("checkbox")
    before = keep.bounding_box()
    page.mouse.move(
        before["x"] + before["width"] / 2, before["y"] + before["height"] / 2
    )
    page.mouse.down()
    rendered(page)
    page.mouse.up()
    expect(keep).to_be_checked()
    assert keep.bounding_box() == before


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_sticky_bars_stay_above_lifted_content_and_below_earlier_sticky_controls(
    request, serve, subtests, engine
):
    """Sticky widget bars, flowing workspace headers, and pinned table row names keep
    their internal z-indexes beneath earlier sticky page controls while keeping lifted
    content inside their own scrolling regions underneath them."""
    source = leaf_page(
        "Sticky stacking order",
        """<h1>Sticky stacking order</h1>
<p class="gist">Summary for the detail dial.</p>
<details><summary>More detail</summary><p>Detail copy.</p></details>
<button id="outer-sticky" type="button">Outer</button>
<lf-dial id="page-dial">
<lf-timeline id="timeline" label="Deploy order">
  <lf-lane label="Build">
    <lf-event id="compile" at="0" end="2000" label="Start"></lf-event>
    <lf-event id="verify" at="5000" end="9500" label="Verify right edge"></lf-event>
  </lf-lane>
</lf-timeline>

<lf-group id="pg-ask" label="Narrow playground">
  <h2 id="pg-ask-h">Narrow playground</h2>
  <lf-playground id="pg-narrow" controls="top">
    <form>
      <fieldset id="narrow-mode"><legend>Mode</legend>
        <label><input type="radio" name="narrow-mode" value="a" checked> A</label>
        <label><input type="radio" name="narrow-mode" value="b"> B</label>
      </fieldset>
    <button>Use these settings</button></form>
    <div class="stage"><div id="pg-z3" class="lift-3">Authored z-index 3</div></div>
    <lf-playground-output>Narrow output</lf-playground-output>
  </lf-playground>
</lf-group>

<lf-motion id="study" duration="1000" label="Motion study">
  <div class="stage"><div id="motion-z3" class="lift-3">Motion z-index 3</div></div>
</lf-motion>

<lf-deck id="deck">
  <div id="card-1"><div id="deck-z5" class="lift-5">Deck z-index 5</div></div>
  <div id="card-2"><p>Second card</p></div>
</lf-deck>
</lf-dial>

<section class="layout-workspace" id="ws">
  <header id="ws-header"><h2>Flowing workspace</h2></header>
  <lf-pane id="ws-pane" label="Pane">
    <div class="tall-pane">Workspace body</div>
  </lf-pane>
</section>

<table id="row-table">
  <thead>
    <tr><th>Metric</th><th>Positioned column</th><th>Tail column</th></tr>
  </thead>
  <tbody>
    <tr>
      <th scope="row" id="tbl-row-head">Pinned row label</th>
      <td><span id="tbl-rel">Positioned cell scrolling under the row label</span></td>
      <td>Trailing column text keeping the table wider than the column</td>
    </tr>
    <tr>
      <th scope="row">Second row</th>
      <td>More text</td>
      <td>More text</td>
    </tr>
  </tbody>
</table>
<div style="height: 800px"></div>
""",
        layout=None,
        head="""<style>
#outer-sticky {
  position: sticky;
  top: var(--lf-top);
  z-index: 1;
  display: block;
  width: 80px;
  height: 28px;
}
.lift-3 { position: relative; z-index: 3; height: 900px; }
.lift-5 { position: relative; z-index: 5; height: 900px; }
.tall-pane { height: 700px; }
#row-table th, #row-table td { white-space: nowrap; min-width: 240px; }
#tbl-rel { position: relative; display: inline-block; }
</style>""",
    )
    browser = request.getfixturevalue(engine)
    context = browser.new_context(viewport={"width": 600, "height": 700})
    page = open_page(
        browser,
        serve(
            source,
            packages=("default", "detail", "playground", "motion", "deck", "timeline"),
        ),
        context=context,
    )

    # Scroll `scrollSel` to place `loserSel` behind `winnerSel`, then verify their boxes
    # overlap at the sampled point and `winnerSel` owns `elementFromPoint`.
    check_hit = """([winnerSel, loserSel, scrollSel, offset, clearLeftSel, clearRightSel]) => {
      window.scrollTo({ top: 0, behavior: 'instant' });
      const winner = document.querySelector(winnerSel);
      const loser = document.querySelector(loserSel);
      const anchor = document.querySelector(scrollSel);
      window.scrollTo({
        top: window.scrollY + anchor.getBoundingClientRect().top + offset,
        behavior: 'instant',
      });
      const w = winner.getBoundingClientRect();
      const l = loser.getBoundingClientRect();
      let left = Math.max(w.left, l.left);
      let right = Math.min(w.right, l.right);
      if (clearLeftSel) {
        left = Math.max(left, document.querySelector(clearLeftSel).getBoundingClientRect().right + 12);
      }
      if (clearRightSel) {
        right = Math.min(right, document.querySelector(clearRightSel).getBoundingClientRect().left - 12);
      }
      const top = Math.max(w.top, l.top);
      const bottom = Math.min(w.bottom, l.bottom);
      const x = (left + right) / 2;
      const y = (top + bottom) / 2;
      const hit = document.elementFromPoint(x, y);
      return {
        overlap: right - left > 4 && bottom - top > 4,
        owned: Boolean(hit && winner.contains(hit)),
        hit: hit?.id || hit?.className || hit?.tagName,
      };
    }"""

    with subtests.test(case="dial-over-timeline"):
        result = page.evaluate(
            check_hit,
            [
                "#page-dial .lf-dial-bar",
                "#timeline .lf-timeline-event:last-child .lf-timeline-label",
                "#timeline .lf-timeline-event:last-child .lf-timeline-label",
                -14,
                None,
                None,
            ],
        )
        assert result["overlap"] and result["owned"], result

    for case, header_sel, content_sel in (
        ("playground-pane-body", "#pg-narrow > form", "#pg-z3"),
        ("motion-preview", "#study [part~='controls']", "#motion-z3"),
        ("deck-view-member", "#deck .lf-deck-bar", "#deck-z5"),
    ):
        with subtests.test(case=f"{case}-inward"):
            inward = page.evaluate(
                check_hit,
                [
                    header_sel,
                    content_sel,
                    content_sel,
                    120,
                    "#outer-sticky",
                    "#page-dial .lf-dial-bar",
                ],
            )
            assert inward["overlap"] and inward["owned"], inward
        # In this narrow window the settings stand at its lower edge, away from the dial.
        if case == "playground-pane-body":
            continue
        with subtests.test(case=f"{case}-under-dial"):
            outward = page.evaluate(
                check_hit,
                ["#page-dial .lf-dial-bar", header_sel, content_sel, 120, None, None],
            )
            assert outward["overlap"] and outward["owned"], outward

    with subtests.test(case="flowing-workspace-header-under-outer-sticky"):
        result = page.evaluate(
            check_hit,
            ["#outer-sticky", "#ws-header", "#ws-header", 120, None, None],
        )
        assert result["overlap"] and result["owned"], result

    with subtests.test(case="row-names-above-positioned-cell-and-under-outer-sticky"):
        table_result = page.evaluate(
            """() => {
              window.scrollTo({ top: 0, behavior: 'instant' });
              const table = document.querySelector('#row-table');
              const head = document.querySelector('#tbl-row-head');
              const cell = document.querySelector('#tbl-rel');
              const outer = document.querySelector('#outer-sticky');
              window.scrollTo({
                top: window.scrollY + head.getBoundingClientRect().top - 220,
                behavior: 'instant',
              });
              table.scrollLeft +=
                cell.getBoundingClientRect().left - head.getBoundingClientRect().left - 16;
              const h1 = head.getBoundingClientRect();
              const c1 = cell.getBoundingClientRect();
              const inX = Math.max(h1.left, c1.left) + 8;
              const inY = (Math.max(h1.top, c1.top) + Math.min(h1.bottom, c1.bottom)) / 2;
              const inHit = document.elementFromPoint(inX, inY);
              window.scrollTo({
                top: window.scrollY + head.getBoundingClientRect().top - 4,
                behavior: 'instant',
              });
              const h2 = head.getBoundingClientRect();
              const o2 = outer.getBoundingClientRect();
              const outX = Math.max(o2.left, h2.left) + 8;
              const outY = Math.max(o2.top, h2.top) + 8;
              const outHit = document.elementFromPoint(outX, outY);
              return {
                inOverlap:
                  inX >= h1.left && inX <= h1.right && inX >= c1.left && inX <= c1.right &&
                  inY >= h1.top && inY <= h1.bottom && inY >= c1.top && inY <= c1.bottom,
                inOwned: Boolean(inHit && head.contains(inHit)),
                inHit: inHit?.id || inHit?.tagName,
                outOverlap:
                  outX >= o2.left && outX <= o2.right && outY >= o2.top && outY <= o2.bottom &&
                  outX >= h2.left && outX <= h2.right && outY >= h2.top && outY <= h2.bottom,
                outOwned: Boolean(outHit && outer.contains(outHit)),
                outHit: outHit?.id || outHit?.tagName,
              };
            }"""
        )
        assert table_result["inOverlap"] and table_result["inOwned"], table_result
        assert table_result["outOverlap"] and table_result["outOwned"], table_result


@pytest.mark.parametrize("direction", ["ltr", "rtl"])
def test_what_an_outer_column_draws_outside_itself_stays_whole(
    browser, serve, direction
):
    """A table clips to its own edges, since it scrolls its columns, so whatever a cell
    in its first or last column draws outside its box keeps its outer side only if the
    cell keeps room for it: a capture's frame, a shadow reaching 8px beside the image,
    alone, linked or in a figure, and the ring on a link the keyboard stands on, in
    either direction. A focused link in the first column would lose its ring's outer
    side."""
    src = SHOT_SRC["before"]
    capture = f'<img src="{src}" width="300" height="150" alt="A capture.">'
    body = (
        "<h1>Captures</h1><p>A paragraph at the measure.</p>"
        f'<table id="captures"><tr><td>{capture}</td>'
        f'<td><a href="{src}">{capture}</a></td>'
        f"<td><figure>{capture}<figcaption>After.</figcaption></figure></td></tr>"
        "</table>"
        '<table id="links"><tr><td><a id="first" href="#a">#3189</a></td>'
        '<td>A note on the change.</td><td><a id="last" href="#b">#3190</a></td></tr>'
        "</table>"
    )
    source = leaf_page("Captures", body).replace(
        '<html lang="en">', f'<html lang="en" dir="{direction}">', 1
    )
    page = open_page(browser, serve(source, media={src: SHOTS["before"]}))
    at = page.locator("#captures").evaluate("""t => {
      const box = t.getBoundingClientRect();
      return {table: [box.left, box.right], scrolls: t.scrollWidth > t.clientWidth,
        images: [...t.querySelectorAll('img')].map(i => {
          const r = i.getBoundingClientRect();
          return [r.left, r.right];
        })};
    }""")
    assert not at["scrolls"], at
    left = min(image[0] for image in at["images"])
    right = max(image[1] for image in at["images"])
    assert left - at["table"][0] >= 8 - 0.5, at
    assert at["table"][1] - right >= 8 - 0.5, at

    page.keyboard.press("Tab")  # keyboard modality, so focus draws its ring
    for link in ("#first", "#last"):
        page.locator(link).focus()
        ring = current_location_ring(page)
        assert ring, f"the link {link} the keyboard stands on wears no ring"
        assert ring["cuts"] == [], (link, ring["cuts"])


@pytest.mark.parametrize("direction", ["ltr", "rtl"])
def test_a_tables_rows_span_the_prose_and_its_outer_words_stand_in_alike(
    browser, serve, direction
):
    """A table as wide as the column, as a plain wrapper holds it, runs its row lines
    from where the prose starts to where it ends, and sets its first column's words, a
    short heading's included, as far inside the start as its last column's stop inside
    the end, in either direction. A right-to-left table that kept the left-to-right
    gutter on its first column's right would set its words from the left."""
    words = "Each column holds enough words to fill its share of the measure. "
    body = (
        f"<h1>Columns</h1><p id='prose'>{words * 4}</p>"
        '<div><table id="columns"><thead><tr><th scope="col">Name</th>'
        '<th scope="col">Note</th><th scope="col">More</th></tr></thead>'
        f"<tbody><tr><td>{words}</td><td>{words}</td><td>{words}</td></tr></tbody>"
        "</table></div>"
    )
    source = leaf_page("Columns", body).replace(
        '<html lang="en">', f'<html lang="en" dir="{direction}">', 1
    )
    page = open_page(browser, serve(source))
    at = page.evaluate("""() => {
      const rtl = getComputedStyle(document.getElementById('columns')).direction === 'rtl';
      const sign = rtl ? -1 : 1;
      const prose = document.getElementById('prose').getBoundingClientRect();
      const [from, to] = rtl ? [prose.right, prose.left] : [prose.left, prose.right];
      const ink = node => {
        const range = document.createRange();
        range.selectNodeContents(node);
        const r = range.getBoundingClientRect();
        return rtl ? r.right : r.left;
      };
      const content = cell => {
        const r = cell.getBoundingClientRect(), cs = getComputedStyle(cell);
        return rtl ? r.left + parseFloat(cs.paddingLeft) : r.right - parseFloat(cs.paddingRight);
      };
      return [...document.querySelectorAll('#columns tr')].map(row => {
        const first = row.firstElementChild.getBoundingClientRect();
        const last = row.lastElementChild.getBoundingClientRect();
        return {
          line: rtl ? [first.right - from, last.left - to] : [first.left - from, last.right - to],
          inset: [sign * (ink(row.firstElementChild) - from), sign * (to - content(row.lastElementChild))],
        };
      });
    }""")
    for row in at:
        assert row["line"] == [pytest.approx(0, abs=0.5)] * 2, at
        start, end = row["inset"]
        assert start > 0.5, at
        assert start == pytest.approx(end, abs=0.5), at


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_an_unbreakable_label_stays_in_its_header_tile_or_facts(request, serve, engine):
    url = "https://metrics.example.com/d/9f8b7c6d5e4a3b2c1d0e/payments-api_checkout_p95"
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "long labels",
                f"<header><h1>This week</h1><p>{url}</p></header>"
                '<div><div class="cells">'
                f'<dl id="long" class="lf-metric"><dt>{url}</dt><dd><strong>1</strong> '
                f"<small>{url}</small></dd></dl>"
                '<dl id="next" class="lf-metric"><dt>errors</dt><dd><strong>2</strong>'
                "</dd></dl></div>"
                f'<dl id="facts" class="lf-facts"><dt>{url}</dt><dd>Imani</dd></dl></div>',
                head=CELLS,
                layout="workspace",
            )
        ),
    )
    resized(page, 390, 844)
    read = page.evaluate("""() => {
      const box = (selector) => document.querySelector(selector).getBoundingClientRect();
      const words = document.createRange();
      words.selectNodeContents(document.getElementById("long"));
      return {
        wide: document.documentElement.scrollWidth,
        spare: box("#next").left - words.getBoundingClientRect().right,
        value: box("#facts dd").width / box("#facts").width,
      };
    }""")
    assert read["wide"] == 390
    assert read["spare"] >= 0
    assert read["value"] > 0.5


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_row_of_metrics_sets_every_figure_on_one_line(request, serve, engine):
    """A row of metric tiles reads as figures compared across it, so each figure stands
    on one line whichever labels wrap and whichever figures carry a change beside them.
    A label wrapping to a second line could set its own figure a line lower."""
    tile = (
        '<dl id="{}" class="lf-metric"><dt>{}</dt><dd><strong>{}</strong>{}</dd></dl>'
    )
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "metrics",
                '<h1>This week</h1><div class="cells">'
                + tile.format("short", "checks", "12", " <small>change: +3</small>")
                + tile.format(
                    "long",
                    "open failures across every regional cluster since the last release",
                    "2",
                    "",
                )
                + tile.format("plain", "duration", "4 min", "")
                + "</div>"
                '<div id="custom-metrics"><div class="metric" id="custom-metric">'
                '<div>Pages per month</div><div class="number">37</div>'
                "<small>Today’s configuration</small></div>"
                '<dl class="lf-metric" id="qualified-metric"><dt>Error rate</dt>'
                "<dd><strong>0.42%</strong></dd><small>Baseline 0.31%</small></dl></div>",
                head=CELLS
                + """<style>
#custom-metrics { display: grid; grid-template-columns: repeat(2, 1fr); }
#custom-metrics .metric { padding: 12px; background: var(--lf-card); }
#custom-metrics .number { font-size: 29px; }
</style>""",
            )
        ),
    )
    resized(page, 1440, 900)
    figures = page.evaluate(
        """() => ['short', 'long', 'plain'].map((id) => {
          const tile = document.getElementById(id);
          const label = document.createRange();
          label.selectNodeContents(tile.querySelector('dt'));
          return {
            lines: new Set([...label.getClientRects()].map((r) => Math.round(r.top))).size,
            figure: Math.round(tile.querySelector('strong').getBoundingClientRect().top),
          };
        })"""
    )
    assert figures[1]["lines"] > figures[0]["lines"], f"no label wraps: {figures}"
    assert len({f["figure"] for f in figures}) == 1, figures
    # Neither a page's div.metric card nor an extra qualification fits the
    # definition-list idiom's two-row subgrid.
    for selector in ("#custom-metric", "#qualified-metric"):
        custom = page.locator(f"{selector} > *").evaluate_all(
            "elements => elements.map(element => element.getBoundingClientRect().toJSON())"
        )
        assert custom[0]["bottom"] <= custom[1]["top"] + 1, custom
        assert custom[1]["bottom"] <= custom[2]["top"] + 1, custom


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_comparison_grid_aligns_matching_rows_across_columns(request, serve, engine):
    """`.lf-compare` keeps matching child bands level across columns when one side wraps,
    even with `align-items: start` on the grid or inside an enclosing frame, ignores
    non-rendered children such as `<template>` and `[hidden]` siblings without adding an
    empty trailing row, keeps `.lf-tag` pills and `<lf-sample>` frames at their own size,
    falls back cleanly at seven or more children, and stacks to one column when narrow."""
    body = """<h1>Comparison</h1>
<div id="pair" class="lf-compare">
  <section id="pair-a" class="pane">
    <header id="pair-a-h">Current</header>
    <div id="pair-a-b" style="height:40px">Short body</div>
  </section>
  <section id="pair-b" class="pane">
    <header id="pair-b-h">Candidate with a much longer metadata line that wraps across several rows inside a narrow pane</header>
    <div id="pair-b-b" style="height:120px">Tall body</div>
  </section>
  <section id="pair-hidden" hidden><div>1</div><div>2</div><div>3</div><div>4</div><div>5</div><div>6</div><div>7</div></section>
</div>
<fieldset id="choices" class="lf-compare">
  <legend>Timing</legend>
  <article id="ch-a" class="card">
    <label><input type="radio" name="t" value="a" checked> Crisp</label>
    <small class="lf-tag" id="ch-a-tag">220 ms</small>
    <template><p>ignored</p></template>
    <div id="ch-a-b" style="height:30px">A</div>
  </article>
  <article id="ch-b" class="card">
    <label><input type="radio" name="t" value="b"> Much longer candidate label wrapping onto another line here</label>
    <small class="lf-tag" id="ch-b-tag">300 ms</small>
    <template><p>ignored</p></template>
    <div id="ch-b-b" style="height:60px">B</div>
  </article>
</fieldset>
<div id="samples" class="lf-compare">
  <figure><figcaption>Short</figcaption><lf-sample id="smp-a" label="a"><div style="height:40px">A</div></lf-sample></figure>
  <figure><figcaption>Longer sample caption wrapping onto multiple lines here right now</figcaption><lf-sample id="smp-b" label="b"><div style="height:140px">B</div></lf-sample></figure>
</div>
<div id="seven" class="lf-compare">
  <div id="s7-a"><div>1</div><div>2</div><div>3</div><div>4</div><div>5</div><div id="s7-6">6</div><div id="s7-7">7</div></div>
  <div id="s7-b"><div>1</div><div>2</div></div>
</div>
<aside class="lf-callout">
  <div id="framed" class="lf-compare">
    <div><p id="fr-a">First</p><div>A</div></div>
    <div><p id="fr-b">Second</p><div>B</div></div>
  </div>
</aside>
<div id="auto" class="lf-compare" data-width="available">
  <div id="auto-a"><div>Short</div><div>A</div></div>
  <div id="auto-b"><div>Longer</div><div>B</div></div>
</div>"""
    head = """<style>
#pair, #choices, #samples, #seven, #framed {
  max-inline-size: 520px;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
#pair { align-items: start; }
.pane { border: 1px solid var(--lf-rule); }
.pane > header { padding: 6px; border-bottom: 1px solid var(--lf-rule); }
.card { row-gap: 8px; }
</style>"""
    driver = request.getfixturevalue(engine)
    page = open_page(driver, serve(leaf_page("compare", body, head=head)))
    resized(page, 1024, 900)
    rendered(page)
    geom = page.evaluate("""() => {
      const r = id => {
        const b = document.getElementById(id).getBoundingClientRect();
        return {l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height};
      };
      return {
        pairAH: r('pair-a-h'), pairBH: r('pair-b-h'),
        pairAB: r('pair-a-b'), pairBB: r('pair-b-b'),
        chAB: r('ch-a-b'), chBB: r('ch-b-b'),
        chATag: r('ch-a-tag'), chA: r('ch-a'), chB: r('ch-b'),
        choicesBorder: getComputedStyle(document.getElementById('choices')).borderTopWidth,
        smpA: r('smp-a'), smpB: r('smp-b'),
        s76: r('s7-6'), s77: r('s7-7'),
        frA: r('fr-a'), frB: r('fr-b'),
        autoA: r('auto-a'), autoB: r('auto-b'),
      };
    }""")
    assert geom["pairAH"]["b"] == pytest.approx(geom["pairBH"]["b"], abs=0.5), geom
    assert geom["pairAB"]["t"] == pytest.approx(geom["pairBB"]["t"], abs=0.5), geom
    assert geom["pairAH"]["h"] > 45, f"expected wrapped header: {geom['pairAH']}"
    assert geom["chAB"]["t"] == pytest.approx(geom["chBB"]["t"], abs=0.5), geom
    assert geom["chB"]["b"] == pytest.approx(geom["chBB"]["b"], abs=0.5), geom
    assert geom["chATag"]["w"] < geom["chA"]["w"] * 0.6, geom
    assert geom["choicesBorder"] == "0px", geom["choicesBorder"]
    assert geom["smpA"]["t"] == pytest.approx(geom["smpB"]["t"], abs=0.5), geom
    assert geom["smpA"]["h"] < geom["smpB"]["h"] - 40, geom
    assert geom["s76"]["h"] > 0, geom
    assert geom["s77"]["l"] == pytest.approx(geom["s76"]["l"], abs=0.5), geom
    assert geom["s77"]["t"] >= geom["s76"]["b"] - 0.5, geom
    assert geom["frA"]["t"] == pytest.approx(geom["frB"]["t"], abs=0.5), geom
    assert geom["autoB"]["l"] >= geom["autoA"]["r"], geom
    resized(page, 390, 844)
    rendered(page)
    narrow = page.evaluate("""() => {
      const r = id => document.getElementById(id).getBoundingClientRect().toJSON();
      return {a: r('auto-a'), b: r('auto-b')};
    }""")
    assert narrow["b"]["top"] >= narrow["a"]["bottom"], narrow


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_table_of_prose_wraps_inside_its_box_in_every_engine(request, serve, engine):
    """A table whose cells hold sentences wraps them inside the box it stands in, and
    scrolls nothing: in a question, in a panel, and in a figure granted the page's room.
    A long caption takes its width from the table's box: where it read the window's
    instead, in Firefox and WebKit, a question's two-column table laid its rows out
    1728px wide in a 720px column and cut its second column off."""
    sentence = (
        "When a new copy is installed, the update copies each commit and records it. "
    )
    row = f"<tr><td>{sentence * 2}</td><td>{sentence}</td></tr>"
    table = f'<table id="{{id}}"><caption>{sentence * 3}</caption>'
    table += "<thead><tr><th>Decides</th><th>Can do</th></tr></thead>"
    table += f"<tbody>{row * 2}</tbody></table>"
    body = (
        "<h1>Tables of prose</h1>"
        '<lf-group id="asked" label="Which copy should a session read?"><h2 id="asked-h">Which copy should a session read?</h2>'
        + table.format(id="in-ask")
        + '<lf-options id="asked-choice">'
        '<lf-option id="asked-reload" label="Reload"><strong>Reload</strong> Ask for a reload.</lf-option>'
        '<lf-option id="asked-leave" label="Leave"><strong>Leave</strong> Keep the old copy.</lf-option>'
        "</lf-options></lf-group>"
        '<section id="panel"><h2>Framed</h2>'
        + table.format(id="in-panel")
        + "</section>"
        '<figure data-width="available">' + table.format(id="in-figure") + "</figure>"
    )
    page = open_page(request.getfixturevalue(engine), serve(leaf_page("Prose", body)))
    resized(page, 1440, 900)
    at = page.evaluate("""() => Object.fromEntries(['in-ask', 'in-panel', 'in-figure']
      .map(id => { const t = document.getElementById(id), box = t.getBoundingClientRect();
        const end = t.querySelector('tbody tr').getBoundingClientRect().right;
        return [id, {scrolls: t.scrollWidth - t.clientWidth,
                     past: Math.round(end - box.right)}]; }))""")
    for held in at.values():
        assert held["scrolls"] <= 1 and held["past"] <= 1, at
    assert root_overflow(page) == 0


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_box_sized_to_its_content_gives_a_table_its_columns_width(
    request, serve, subtests, engine
):
    """A box that takes its width from what it holds, such as a flex item or a grid's
    `auto` track, gives a table its columns' width, as it would the browser's own
    table, so the table scrolls nothing. A table that was an inline-size container
    would ask such a box for no width: two tables side by side in a flex row and one in
    an auto track would stand no width at all, and a headed table beside a note would
    keep a column out of sight."""
    table = (
        '<table id="{}"><thead><tr><th>Region</th><th>Hosts</th></tr></thead>'
        "<tbody><tr><td>us-east-1</td><td>14</td></tr></tbody></table>"
    )
    note = "<p>The compute line is up a fifth since September.</p>"
    body = (
        "<h1>Tables in boxes sized to them</h1>"
        f'<div class="row">{table.format("flexed")}{table.format("flexed-too")}</div>'
        f'<div class="row"><div><h2>Budget</h2>{table.format("headed")}</div>{note}</div>'
        f'<div class="tracks">{table.format("tracked")}{note}</div>'
    )
    head = (
        "<style>.row { display: flex; gap: 16px; align-items: start; }"
        " .tracks { display: grid; grid-template-columns: auto 1fr; gap: 16px; }</style>"
    )
    browser = request.getfixturevalue(engine)
    page = open_page(browser, serve(leaf_page("Sized", body, head=head)))
    resized(page, 1440, 900)
    for name in ("flexed", "flexed-too", "headed", "tracked"):
        with subtests.test(table=name):
            at = page.locator(f"#{name}").evaluate(
                """t => ({width: t.getBoundingClientRect().width,
                          columns: t.querySelector('tr').getBoundingClientRect().width,
                          scrolls: t.scrollWidth - t.clientWidth})"""
            )
            assert at["scrolls"] <= 1 and at["width"] >= at["columns"] - 1, at


INDENTED_CELLS = "".join(f"<td>measured value {i}</td>" for i in range(8))


def _indented(name):
    """The breakouts one indented holder holds, each id prefixed with the holder's."""
    return (
        f'<div id="{name}-wide" data-width="wide">Wide.</div>'
        f'<div id="{name}-available" data-width="available">Available.</div>'
        f'<table id="{name}-table" data-width="available"><tr>{INDENTED_CELLS}</tr>'
        "</table>"
        f'<table id="{name}-narrow" data-width="available"><tr><th>Plan</th>'
        "<td>60</td></tr></table>"
    )


INDENTED_PAGE = leaf_page(
    "Indented holders",
    '<h1>Holders</h1><p id="prose">A paragraph at the measure, long enough to fill '
    "the column it stands in from one edge to the other.</p>"
    + _indented("control")
    + f'<ul><li>One<ol><li>Two<ul><li id="nested">Three{_indented("nested")}</li></ul>'
    "</li></ol></li></ul>"
    + f'<ol><li id="ordered">A step{_indented("ordered")}</li></ol>'
    + f'<ul class="plain"><li id="plain">An item{_indented("plain")}</li></ul>'
    + f'<div class="inset" id="inset">An indented block{_indented("inset")}</div>'
    # Boxes the page arranges itself: breakouts that are items in the second track of
    # its own grid, one that shares a flex row, and a table in an inline block.
    + '<div class="pair" id="gridded"><i class="gutter"></i>'
    '<p id="gridded-track">The second track.</p>'
    '<div id="gridded-wide" data-width="wide">Wide.</div>'
    '<div id="gridded-available" data-width="available">Available.</div></div>'
    '<div class="row"><p id="flexed-beside">Beside the block, in the same row.</p>'
    '<div id="flexed-wide" data-width="wide">Wide.</div></div>'
    '<div class="boxed" id="boxed"><p>An inline block holding a table.</p>'
    f'<table id="boxed-table" data-width="available"><tr>{INDENTED_CELLS}</tr></table>'
    "</div>"
    # A block the browser sets in an anonymous block of the column's flow: one wrapped
    # in a link and one in a span, as a chart a page links from is.
    '<a href="#prose"><div id="linked-wide" data-width="wide">Linked.</div></a>'
    '<span><div id="spanned-wide" data-width="wide">Spanned.</div></span>'
    # A block in the second of a holder's columns, beside the first's text.
    '<div class="cols" id="cols"><p>A paragraph long enough to fill the first column '
    "of two from its top to its foot, then carry on into the second, beside the block "
    "that stands there.</p>"
    '<div id="cols-wide" data-width="wide">In the second column.</div></div>',
    head="<style>ul.plain { padding: 0; list-style: none; }"
    " .inset { padding-left: 40px; }"
    " .pair { display: grid; grid-template-columns: 1fr 1fr; column-gap: 16px; }"
    " .pair > .gutter { grid-row: span 3; }"
    " .row { display: flex; gap: 16px; } .row > * { flex: 1; }"
    " .boxed { display: inline-block; }"
    " .cols { columns: 2; column-gap: 16px; }</style>",
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
@pytest.mark.parametrize("direction", ["ltr", "rtl"])
def test_a_breakout_grows_only_from_a_holder_that_spans_the_column(
    request, serve, direction, engine
):
    """An explicit flow shares the column's room; ordinary holders contain their exhibits.
    A focus ring beside a breakout leaves nothing to scroll sideways: Firefox can count
    a breakout moved by a relative offset at its place in flow once a ring restyles its
    holder, so closing a thread card, which rings the paragraph it leaves the user at,
    could leave the page wider than the window."""
    browser = request.getfixturevalue(engine)
    source = leaf_page(
        "Native exhibit tracks",
        '<h1>Evidence</h1><p id="prose">Reading measure.</p>'
        '<section><p id="beside">Beside the breakouts.</p>'
        '<div id="wide" data-width="wide">Wide</div>'
        '<div id="available" data-width="available">Available</div></section>'
        '<div id="holder" style="margin-inline-start:40px"><div id="nested" data-width="available">Contained</div></div>'
        '<div id="grid" style="display:grid;grid-template-columns:1fr 1fr;gap:16px">'
        '<p>Sibling</p><div id="cell" data-width="wide">In its track</div></div>',
        head=f"<style>main {{direction:{direction}}}</style>",
    )
    page = open_page(browser, serve(source))
    for width in (1440, 390):
        resized(page, width, 900)
        at = page.evaluate(
            """() => Object.fromEntries(['prose','wide','available','holder','nested','grid','cell'].map(id => [id,document.getElementById(id).getBoundingClientRect().toJSON()]))"""
        )
        assert at["available"]["width"] == pytest.approx(width - 48, abs=1)
        assert at["wide"]["width"] >= at["prose"]["width"]
        assert at["nested"]["left"] == pytest.approx(at["holder"]["left"], abs=1)
        assert at["nested"]["right"] == pytest.approx(at["holder"]["right"], abs=1)
        assert at["cell"]["width"] == pytest.approx(
            (at["grid"]["width"] - 16) / 2, abs=1
        )
        assert root_overflow(page) == 0
    resized(page, 1440, 900)
    page.evaluate(
        """() => { const p = document.getElementById('beside');
          p.tabIndex = -1; p.focus({focusVisible: true}); }"""
    )
    assert root_overflow(page) == 0


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_a_column_stated_in_font_units_gives_every_breakout_the_same_room(
    request, serve, engine
):
    """A page may state its column in any unit, and the Layout resolves it on the column
    (tokens.css, `--lf-col`), so every block that breaks out of the column reaches the
    same edges whatever its own font. Resolved in each block's font instead, `2em` of
    gutter and `50ch` of column put a block in a small monospace font at other edges
    than its neighbours."""
    browser = request.getfixturevalue(engine)
    body = (
        "<p>Reading measure.</p>"
        '<div id="plain" data-width="available">Plain</div>'
        '<div id="small" data-width="available" style="font: 10px monospace">Small</div>'
        '<div id="large" data-width="available" style="font-size: 24px">Large</div>'
    )
    source = leaf_page(
        "Font units",
        body,
        head="<style>:root { --lf-col: 50ch; --lf-col-pad: 2em; }</style>",
    )
    page = open_page(browser, serve(source))
    resized(page, 1600, 900)
    edges = page.evaluate(
        """() => Object.fromEntries(['plain', 'small', 'large'].map((id) => {
          const box = document.getElementById(id).getBoundingClientRect();
          return [id, [box.left, box.right]];
        }))"""
    )
    for block in ("small", "large"):
        assert edges[block] == pytest.approx(edges["plain"], abs=1), edges
    assert root_overflow(page) == 0


def test_a_breakout_a_revision_inserts_deeper_lands_before_it_paints(browser, serve):
    """A revision's replacement can put a breakout in a list deeper than the one it
    replaced. The breakout keeps to its list item from the first paint that shows it,
    without waiting for a frame's margin pass or the next resize: it is read in the
    microtask its insertion queues, before the rendering update that lays it out
    paints. Unread, it would grow out of the column as one in the page's flow does."""
    page = open_page(browser, serve(INDENTED_PAGE))
    resized(page, 1440, 900)
    margins_laid_out(page)
    before = page.evaluate(
        "() => document.getElementById('nested-narrow').getBoundingClientRect().left"
    )
    with held_frames(page):
        at = page.evaluate("""async () => {
          const edges = (id) => {
            const box = document.getElementById(id).getBoundingClientRect();
            return {left: box.left, right: box.right};
          };
          // The next rendering update, read in a ResizeObserver made after the
          // runtime's: after its frame callbacks, layout and the runtime's own
          // observers, and before it paints.
          const update = () => new Promise((resolve) => {
            const sentinel = document.createElement('div');
            sentinel.style.cssText = 'position: fixed; width: 1px; height: 1px';
            document.body.append(sentinel);
            const observer = new ResizeObserver(() => {
              observer.disconnect();
              sentinel.remove();
              resolve();
            });
            observer.observe(sentinel);
          });
          // Frame callbacks are held, so after one update and a task none the runtime
          // asked for before the change is left to run in the update that lays the
          // change out.
          await update();
          await new Promise((resolve) => setTimeout(resolve));
          // As a revision replaces a passage: the list holding the holder, anew, with
          // one more list inside.
          const list = document.getElementById('nested').closest('main > ul');
          const copy = list.cloneNode(true);
          copy.querySelector('#nested').insertAdjacentHTML('beforeend',
            '<ul><li id="late">Four'
            + '<div id="late-wide" data-lf-space="wide">Wide.</div>'
            + '<table id="late-narrow" data-lf-space="available"><tr><th>Plan</th>'
            + '<td>60</td></tr></table></li></ul>');
          list.replaceWith(copy);
          await update();
          const item = document.getElementById('late');
          const box = item.getBoundingClientRect(), style = getComputedStyle(item);
          return {
            moved: edges('late-narrow'),
            wide: edges('late-wide'),
            holder: {left: box.left + parseFloat(style.paddingLeft),
                     right: box.right - parseFloat(style.paddingRight)},
          };
        }""")
    assert at["moved"]["left"] > before + 20, ("the list was not deeper", at)
    for edge in ("left", "right"):
        assert at["wide"][edge] == pytest.approx(at["holder"][edge], abs=1), at


def test_a_sample_fills_the_room_its_authored_width_takes(browser, serve):
    """The breakout rule widens a block by negative margins, which an auto-width box
    fills and a box with a width of its own does not. A sample is a table box with a
    stated width, so `data-width="available"` would move it left by the margin and leave
    it at the column's width. Each wide sample is measured against a plain block given
    the same width, which is where the room ends. A sample with no width of its own is
    the control for the inherited surplus: in a list item inside a wide section it takes
    the item's width, not the item's width plus the section's surplus."""
    source = leaf_page(
        "Sample widths",
        """
<h1 id="title">Sample widths</h1>
<p id="prose">Standard prose.</p>
<div id="block-wide" data-width="wide">A wide block.</div>
<lf-sample id="sample-wide" data-width="wide"><p>A wide sample.</p></lf-sample>
<div id="block-available" data-width="available">An available block.</div>
<lf-sample id="sample-available" data-width="available"><p>An available sample.</p></lf-sample>
<lf-sample id="sample-plain"><p>A plain sample.</p></lf-sample>
<section data-width="wide"><ul><li id="item">
  <p>A list item inside wide evidence.</p>
  <lf-sample id="sample-nested"><p>A sample in that item.</p></lf-sample>
</li></ul></section>
""",
    )
    page = open_page(browser, serve(source))
    resized(page, 1440, 900)
    at = page.evaluate("""() => Object.fromEntries(
      [...document.querySelectorAll('main [id]')].map(el => {
        const box = el.getBoundingClientRect();
        return [el.id, {left: box.left, right: box.right, width: box.width}];
      }))""")
    assert (
        at["block-available"]["width"]
        > at["block-wide"]["width"]
        > (at["prose"]["width"] + 100)
    ), at
    for width in ("wide", "available"):
        sample, block = at[f"sample-{width}"], at[f"block-{width}"]
        for edge in ("left", "right"):
            assert sample[edge] == pytest.approx(block[edge], abs=1), (
                f'a data-width="{width}" sample\'s {edge} edge is at '
                f"{sample[edge]:.0f}px, the room's at {block[edge]:.0f}px"
            )
    assert at["sample-plain"]["width"] == pytest.approx(at["prose"]["width"], abs=1), at
    assert at["sample-nested"]["width"] == pytest.approx(at["item"]["width"], abs=1), at
    assert root_overflow(page) == 0


def test_a_widget_that_declares_width_takes_the_room_on_screen_and_not_on_paper(
    browser, serve, subtests
):
    """Who takes the room beside the column, on a screen and on a sheet, on one page."""
    page = open_page(browser, serve(WIDE_AND_NARROW_PAGE))

    with subtests.test("paper keeps the column"):
        # Paper has no window to take room from: a printed page is the column's width,
        # whatever the screen it was sent from was showing. The rule that grants the
        # room is therefore screen-only, and leaving it out of print is the whole of
        # what paper needs — the same bargain paper already has with every affordance a
        # copy keeps.
        #
        # Asked here rather than left to the print gate beside it, which reads what a
        # medium drops rather than how wide it sets what it keeps: a board printed at a
        # screen's width loses its right-hand columns off the edge of the sheet, and
        # every word of it is still in the document for that gate to find.
        on_screen = page.evaluate(
            "() => document.getElementById('sprint').getBoundingClientRect().width"
        )
        column = page.evaluate(
            "() => document.getElementById('prose').getBoundingClientRect().width"
        )
        assert on_screen > column + 1, (
            "the board must be wider than the column on screen, or print proves nothing"
        )
        page.emulate_media(media="print")
        printed = page.evaluate(
            "() => document.getElementById('sprint').getBoundingClientRect().width"
        )
        assert abs(printed - column) <= 1, (
            f"paper set the board to {printed:.0f}px, past a {column:.0f}px column: a sheet "
            "has no window to take the room from, so what runs past it is off the page"
        )
        page.emulate_media(media="screen")

    with subtests.test(
        "a widget that declares width takes the room and the column stays put"
    ):
        # A board's columns are as wide as what they hold, a diff's lines are as long as
        # its files', and prose is set to a measure, so a page carrying all three used
        # to be a cramped board or a page widened past its own measure for one exhibit.
        # `space` declares the capacity a widget needs, and the theme spends the
        # room the layout measured, so each exhibit grows and the prose does not move.
        # The board, a surface, takes all the room; the diff, slightly wider than the
        # column, starts at the prose's edge and stops at the shared cap.
        #
        # The code block is the half that says the declaration is doing this. It is a
        # widget too, and declares nothing, so it stays in the column: a rule that
        # reached every widget, or one naming lf-board, would pass every other assertion
        # here and fail this one.
        wide = page.evaluate(ROOM_GEOMETRY)
        board, patch, column = wide["board"], wide["widePatch"], wide["column"]
        # The room is the body's box; a breakout stops at the shell's 24px gutter.
        for edge, inset in (("left", 24), ("right", -24)):
            assert board[edge] == pytest.approx(wide["room"][edge] + inset, abs=1), (
                f"an available board fills the room: its {edge} edge is at "
                f"{board[edge]:.0f}px, the room's at {wide['room'][edge]:.0f}px"
            )
        assert patch["left"] == pytest.approx(column["left"], abs=1), (
            "a wide exhibit starts where the prose starts, or it reads as one that slipped: "
            f"diff at {patch['left']:.0f}, column at {column['left']:.0f}"
        )
        # Room to spare at this viewport, so a diff stopping short of it is the shared cap
        # binding rather than the window: one width for the vocabulary, not each widget's own.
        assert column["width"] < patch["width"] < wide["room"]["width"], (
            "the wide breakout must stop at one stated width, not fill whatever is there: "
            f"diff {patch['width']:.0f}px, room {wide['room']['width']:.0f}px"
        )
        assert abs(wide["diff"]["width"] - column["width"]) <= 1, (
            "a widget that declares nothing keeps the column: code block "
            f"{wide['diff']['width']:.0f}px against {column['width']:.0f}px"
        )
        assert abs(wide["prose"]["width"] - column["width"]) <= 1, (
            "prose keeps its measure whatever the exhibits beside it do"
        )
        assert root_overflow(page) == 0, "the page must not scroll sideways"
        # Under the column's own width there is no room to take, and the rule has to come out
        # as the layout the page already had: the same edge, not an inset approximation of it.
        resized(page, 700, 900)
        narrow = page.evaluate(ROOM_GEOMETRY)
        assert narrow["column"]["width"] < 720, (
            "the narrow half proves nothing unless the window is under the column"
        )
        for name in ("board", "widePatch"):
            assert abs(narrow[name]["left"] - narrow["column"]["left"]) <= 1, (
                f"the {name} on a narrow window must start where the prose starts: at "
                f"{narrow[name]['left']:.0f}, column at {narrow['column']['left']:.0f}"
            )
            assert abs(narrow[name]["width"] - narrow["column"]["width"]) <= 1, (
                f"and be the column exactly: {name} "
                f"{narrow[name]['width']:.0f}px, column {narrow['column']['width']:.0f}px"
            )
        assert root_overflow(page) == 0, "nor scroll sideways on a narrow window"


def test_the_document_holds_no_room_for_the_chrome_on_screen_or_paper(browser, serve):
    """The floating panel stands over the foot of the document, which keeps no room
    for it, so the document ends where its own content does, under a mouse, under a
    finger and on paper, which prints no chrome."""
    page = open_page(browser, serve(LONG_PAGE))
    for width in (1440, 390):
        resized(page, width, 844)
        room = page.evaluate(CHROME_ROOM)
        assert room["panel"] > 0, f"no panel stands over the page: {room}"
        assert room["head"] <= 1 and room["foot"] <= 1, (width, room)

    page.emulate_media(media="print")
    printed = page.evaluate(CHROME_ROOM)
    assert printed["head"] <= 1 and printed["foot"] <= 1, printed


def test_a_wide_widget_keeps_its_margins_and_its_comment_lands_on_it(browser, serve):
    """The rail claims nothing: its markers hang 22px off the column wherever the room
    beside it holds them, and a wide widget grows into that same room, so a widget grown
    toward the right margin reaches the rail's markers.

    Nothing Leaf draws moves the page's content, so a comment arriving on a board cannot
    narrow it: both boards grow both ways at every width. The change inside the near
    board belongs to the board, which reaches past the rail's inner edge, so its row
    stands on the board as a pin at the top-right of the change it decides, where it
    lands on what it is about. The change above the board keeps the rail. Either way
    the controls stay pressable: they stand over the page, not under it.

    A range of windows rather than one, because what stops the boards' growth changes
    with the window: the free room beside the column just past where the rail first
    stands, the wide measure beyond it. A single viewport reads only one of the two."""
    url = serve(RAIL_BAND_PAGE)
    page = open_page(browser, url)

    for width in (1000, 1200, 1400, 1600):
        resized(page, width, 900)
        margins_laid_out(page)
        at = page.evaluate(RAIL_BANDS)
        places = {r["for"]: r["place"] for r in at["rows"]}
        assert places == {"sug-copy": "rail", "sug-card": "pin"}, (width, at)
        for r in at["rows"]:
            assert r["pressable"], f"at {width}px a row is covered: {r}"
        card = next(r for r in at["rows"] if r["for"] == "sug-card")
        plan = at["plan"]
        assert plan["left"] < card["left"] and card["right"] <= plan["right"] + 1, (
            f"at {width}px the change's pin stands off its board: {at}"
        )
        for name in ("plan", "later"):
            b = at[name]
            assert b["left"] < at["column"]["left"] - 1, (width, name, at)
            assert b["right"] > at["column"]["right"] + 1, (
                f"at {width}px the {name} board is held to the column's right edge, so "
                f"a row in the margin took room from the page's content: {at}"
            )
            assert b["right"] <= at["pageRight"] + 1, (
                f"at {width}px the {name} board is past the page's box as well"
            )
        assert root_overflow(page) == 0, f"at {width}px the page scrolls sideways"


def test_a_box_that_shows_less_than_it_holds_says_so(browser, serve):
    """A drawing that genuinely could not fit scrolls, and on a platform drawing overlay
    scrollbars the scrollbar is no sign at rest: a flowchart in a tab panel can show
    only some of its nodes with nothing saying so. So the
    box marks each edge with content beyond it, which fades the drawing there. The line
    of code that fits is the control: a mark on a box holding nothing back would be a
    promise of more with nothing behind it."""
    url = serve(CUT_BOXES_PAGE)
    page = open_page(browser, url)
    resized(page, 900, 900)
    marks = page.evaluate("""() => {
        const read = (selector) => {
            const el = document.querySelector(selector);
            return { short: el.scrollWidth - el.clientWidth,
                     before: el.hasAttribute('data-lf-more-before'),
                     after: el.hasAttribute('data-lf-more-after'),
                     paints: getComputedStyle(el).maskImage !== 'none' };
        };
        return { flow: read('#flow .lf-diagram-drawing'), fits: read('#short') };
    }""")
    assert marks["flow"]["short"] > 1, (
        f"the graph fits its box here, so nothing is being cut: {marks}"
    )
    assert not marks["flow"]["before"] and marks["flow"]["after"], marks
    assert marks["flow"]["paints"], marks
    assert marks["fits"]["short"] == 0, (
        f"the control box scrolls too, so it controls nothing: {marks}"
    )
    assert not marks["fits"]["before"] and not marks["fits"]["after"], marks
    assert not marks["fits"]["paints"], marks

    flow = page.locator("#flow .lf-diagram-drawing")
    flow.evaluate("el => { el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2; }")
    expect(flow).to_have_attribute("data-lf-more-before", "")
    expect(flow).to_have_attribute("data-lf-more-after", "")
    flow.evaluate("el => { el.scrollLeft = el.scrollWidth; }")
    expect(flow).to_have_attribute("data-lf-more-before", "")
    expect(flow).not_to_have_attribute("data-lf-more-after", "")

    # The page turns right to left, which Leaf hears as a scroller's ancestor's style
    # changes (dom/reach.ts, `watchStyles`).
    page.evaluate("() => { document.documentElement.style.direction = 'rtl'; }")
    expect(flow).not_to_have_attribute("data-lf-more-before", "")
    expect(flow).to_have_attribute("data-lf-more-after", "")
    flow.evaluate("el => { el.scrollLeft = -(el.scrollWidth - el.clientWidth); }")
    expect(flow).to_have_attribute("data-lf-more-before", "")
    expect(flow).not_to_have_attribute("data-lf-more-after", "")


def test_a_scroller_reclassifies_when_an_ancestor_changes_its_style(browser, serve):
    source = leaf_page(
        "Inherited scrollport",
        '<div id="parent" style="--flow:auto">'
        '<div id="box" class="lf-scroll" '
        'style="width:200px;overflow-x:var(--flow);white-space:nowrap">'
        '<span style="display:inline-block;width:600px">Wide content</span>'
        "</div></div>",
    )
    page = open_page(browser, serve(source))
    box = page.locator("#box")
    expect(box).to_have_attribute("data-lf-scroll-direction", "ltr")
    expect(box).to_have_attribute("data-lf-more-after", "")
    page.evaluate("""() => {
      const parent = document.querySelector('#parent');
      parent.style.direction = 'rtl';
      parent.style.setProperty('--flow', 'hidden');
      document.querySelector('#box').firstElementChild.style.width = '650px';
    }""")
    rendered(page)
    expect(box).not_to_have_attribute("data-lf-scroll-direction", "ltr")
    expect(box).not_to_have_attribute("data-lf-more-after", "")


def test_a_drawing_wider_than_its_column_is_laid_out_for_it_or_fades_where_cut(
    browser, serve, subtests
):
    """A five-step plan drawn `flowchart LR` can show only part of its steps in the
    column, and a reader then takes the plan for fewer steps.

    So a drawing is laid out for the column it stands in: the chain turns top-down
    there and shows all five steps, at the size it was drawn, with nothing to scroll.
    On a phone, two branches side by side, whose labels the renderer's own narrowing
    keeps at their width, are drawn again with narrower labels, and fit too.

    What can't narrow that far, a row of six calls side by side, still scrolls, and a
    fade marking its cut edge all the way to the ground would make a node faded out
    look like the node's own end. So a drawing's fade stops short of
    the ground: the node cut at an edge fades toward the page's ground and still reaches
    the scrollport's side, which is what reads as cut. This reads the pixels rather
    than the rule, in a row through the cut node's fill above its label: at the very
    edge the fill is lighter than a little inside the box and still darker than the
    ground. Over blank canvas the edge is the ground itself, with no grey shadow. The
    fade follows the scroll: the end edge while the drawing runs on past
    it, the start edge once it is scrolled. The same five steps drawn top-down fit the
    column and fade nothing."""
    page = open_page(browser, serve(LONG_CHAIN_PAGE))
    resized(page, 950, 900)
    rendered(page)
    sizes = page.evaluate("""() => Object.fromEntries(
        ['chain', 'stack', 'calls'].map((id) => {
        const el = document.querySelector(`#${id} .lf-diagram-drawing`);
        const svg = el.querySelector('svg');
        return [id, { short: el.scrollWidth - el.clientWidth,
                      box: el.clientWidth,
                      drawn: svg.getBoundingClientRect().width,
                      laidOut: svg.viewBox.baseVal.width,
                      steps: el.querySelectorAll('g.pele-node').length,
                      mask: getComputedStyle(el).maskImage }];
    }))""")
    for box in sizes.values():
        assert abs(box["drawn"] - box["laidOut"]) < 1, (
            f"a drawing was scaled away from the size it was laid out at: {sizes}"
        )

    with subtests.test("a chain wider than its column is drawn whole"):
        assert sizes["chain"]["laidOut"] < sizes["chain"]["box"], (
            f"the chain was not laid out for its column: {sizes}"
        )
        assert sizes["chain"]["short"] == 0 and sizes["chain"]["steps"] == 5, sizes

    with subtests.test("a drawing still cut fades toward the ground and reaches it"):
        assert sizes["calls"]["short"] > 1, f"the calls fit, nothing is cut: {sizes}"
        assert sizes["stack"]["short"] == 0, f"the stack scrolls too: {sizes}"
        assert sizes["stack"]["mask"] == "none", sizes

        def edge(side):
            """Luminance at the calls' `side` edge, in a row through the fill of the
            node standing across it, beside the node's fill 60px inside the edge, past
            the fade's reach; and the same two places in the blank band above the
            nodes."""
            box = page.evaluate(
                """(side) => {
                const el = document.querySelector('#calls .lf-diagram-drawing');
                const r = el.getBoundingClientRect();
                const x = side === 'end' ? r.right - 1 : r.left + 1;
                const node = [...el.querySelectorAll('g.pele-node')]
                    .map((n) => n.getBoundingClientRect())
                    .find((n) => n.left < x && n.right > x);
                return node && { x: r.left, y: r.top, width: r.width,
                                 height: node.bottom - r.top,
                                 row: node.top + 10 - r.top };
                }""",
                side,
            )
            assert box, f"no node stands across the {side} edge, so nothing is cut"
            clip = {k: box[k] for k in ("x", "y", "width", "height")}
            shot = Image.open(io.BytesIO(page.screenshot(clip=clip))).convert("L")
            w, row = shot.size[0], round(box["row"])
            at, inside = (
                ((w - 3, w), (w - 63, w - 57)) if side == "end" else ((0, 3), (57, 63))
            )

            def mean(x, y0, y1):
                return ImageStat.Stat(shot.crop((x[0], y0, x[1], y1))).mean[0]

            return {
                "ground": mean(at, 0, 4),
                "ground_inside": mean(inside, 0, 4),
                "edge": mean(at, row, row + 4),
                "fill": mean(inside, row, row + 4),
            }

        # Each edge is read with a node centred across it, so the node's fill reaches
        # past the fade's 32px wherever the platform's fonts put the nodes.
        calls = page.locator("#calls .lf-diagram-drawing")
        calls.evaluate("""(el) => {
            const r = el.getBoundingClientRect();
            const [node] = [...el.querySelectorAll('g.pele-node')]
                .map((n) => n.getBoundingClientRect())
                .filter((n) => (n.left + n.right) / 2 > r.right)
                .sort((a, b) => a.left - b.left);
            el.scrollLeft += (node.left + node.right) / 2 - r.right;
        }""")
        expect(calls).to_have_attribute("data-lf-more-after", "")
        rendered(page)
        cut = edge("end")
        assert abs(cut["ground"] - cut["ground_inside"]) < 2, (
            f"the blank canvas at the edge is not the page's ground: {cut}"
        )
        assert cut["fill"] + 3 < cut["edge"] < cut["ground"] - 3, (
            f"the cut node does not fade toward the ground and still reach the edge: "
            f"{cut}"
        )
        calls.evaluate("""(el) => {
            const [node] = [...el.querySelectorAll('g.pele-node')]
                .map((n) => n.getBoundingClientRect())
                .sort((a, b) => a.left - b.left);
            el.scrollLeft += (node.left + node.right) / 2
                - el.getBoundingClientRect().left;
        }""")
        expect(calls).to_have_attribute("data-lf-more-before", "")
        rendered(page)
        scrolled = edge("start")
        assert scrolled["fill"] + 3 < scrolled["edge"] < scrolled["ground"] - 3, (
            scrolled
        )

    with subtests.test("on a phone, branches side by side are drawn compactly"):
        # Two branches with labels of a few words run past a phone's column side by
        # side, and the renderer's own narrowing keeps their labels' width; drawn
        # again with narrower labels, they fit, as the chain and the stack do.
        resized(page, 390, 844)
        rendered(page)
        phone = page.evaluate("""() => Object.fromEntries(
            ['branches', 'chain', 'stack'].map((id) => {
            const el = document.querySelector(`#${id} .lf-diagram-drawing`);
            const svg = el.querySelector('svg');
            return [id, { short: el.scrollWidth - el.clientWidth,
                          drawn: svg.getBoundingClientRect().width,
                          laidOut: svg.viewBox.baseVal.width }];
        }))""")
        for box in phone.values():
            assert box["short"] == 0, f"a drawing runs past a phone's column: {phone}"
            assert abs(box["drawn"] - box["laidOut"]) < 1, phone


def test_a_wide_widget_in_a_reply_takes_the_panels_room(browser, serve):
    """The room a wide widget spends is the document's, and a thread's message is the one
    place a widget of the page's vocabulary renders outside the document. The skill offers
    a diagram in a reply as the way to explain a fix in the margin, and a diagram is
    declared wide — so marked as one it would lay itself out to a wide page inside a
    420px panel, and the explanation would be the half of it the panel could show.

    The mark that would do that is the one deliberately left out of the message render
    (`space`, the half of `computeDeclaredMarks` the page keeps to itself). Nothing about a
    message says so, which is why this asks: the widget is in the panel, and the panel's
    width is
    what bounds it."""
    url = serve(REPLY_HOST_PAGE)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "id": "c-fix",
            "author": "user",
            "revision": 1,
            "text": "How does the fallback read?",
        },
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "id": "r-fix",
            "author": "agent",
            "parent": "c-fix",
            "revision": 1,
            "text": "Like this:\n\n"
            '<lf-diagram id="fallback-flow">\n<pre>\n'
            "graph LR\n  R[request] --> C{cookie}\n  C --> S[session]\n</pre></lf-diagram>",
        },
    )
    page = open_page(browser, url)
    view = open_panel_thread(page, "c-fix")
    expect(view.locator("#fallback-flow svg")).to_be_visible()

    fit = page.evaluate("""() => {
        const el = document.querySelector('.lf-floating-panel #fallback-flow');
        const holder = el.closest('.lf-msg-body');
        const a = el.getBoundingClientRect(), b = holder.getBoundingClientRect();
        return { widget: a.width, message: b.width, past: a.right - b.right,
                 marked: el.hasAttribute('data-lf-space') };
    }""")
    assert not fit["marked"], (
        "a widget in a thread was handed the page's room; the panel is not the page"
    )
    assert fit["past"] <= 1, (
        "the diagram stands past the message that holds it by "
        f"{fit['past']:.0f}px — widget {fit['widget']:.0f}px in a "
        f"{fit['message']:.0f}px panel"
    )


def test_a_message_carries_the_marks_a_page_would_except_its_room(browser, serve):
    """A message's markup renders in the panel and never passes through delivery, so the
    runtime paints its marks as it renders them, and paints what delivery would paint on
    the same markup on a page: a quoted sample is an exhibit, a gloss sets among words,
    and an occurrence's own `data-bound` holds its height. The room is the one mark left
    behind, even where an occurrence asks for it with `data-width`: it is the page's to
    give, and the panel's width bounds a message."""
    url = serve(REPLY_HOST_PAGE)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "id": "c-log",
            "author": "user",
            "revision": 1,
            "text": "What did the old copy say?",
        },
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "id": "r-log",
            "author": "agent",
            "parent": "c-log",
            "revision": 1,
            "text": "Here it is, with the log:\n\n"
            '<lf-sample id="rp-quoted" label="the old copy">\n'
            "<p>Sessions <lf-gloss>draft<span popover>Still under review.</span></lf-gloss> live in Redis.</p></lf-sample>\n\n"
            '<pre id="rp-log" data-bound="end">one\ntwo\nthree</pre>\n\n'
            '<section id="rp-room" data-width="wide"><p>Wide on a page.</p></section>\n\n'
            '<lf-options id="rp-choice"><lf-option id="rp-keep">Keep</lf-option></lf-options>',
        },
    )
    page = open_page(browser, url)
    view = open_panel_thread(page, "c-log")
    expect(view.locator("#rp-quoted")).to_be_visible()

    marks = page.evaluate("""() => Object.fromEntries(
        [['sample', '#rp-quoted'], ['gloss', '#rp-quoted lf-gloss'], ['log', '#rp-log'],
         ['room', '#rp-room'], ['choice', '#rp-choice']].map(([name, selector]) => {
            const el = document.querySelector('.lf-floating-panel ' + selector);
            return [name, Object.fromEntries(
                ['data-lf-exhibit', 'data-lf-inline', 'data-lf-bound', 'data-lf-space', 'data-lf-awaits']
                    .filter(attr => el.hasAttribute(attr))
                    .map(attr => [attr, el.getAttribute(attr)]))];
        }))""")
    assert marks == {
        "sample": {"data-lf-exhibit": ""},
        "gloss": {"data-lf-inline": ""},
        "log": {"data-lf-bound": "end"},
        "room": {},
        "choice": {"data-lf-awaits": ""},
    }, marks


def test_a_wide_widget_stays_inside_a_box_that_frames_it(browser, serve):
    """The room is the page's to give, and a widget inside a box that paints is not held
    by the page. A quoted board that took the window would stand outside the frame
    marking it as quoted — the exhibit escaping its own exhibit — while a diagram in an
    option card is worse for being invisible: a live option group clips to its own cells,
    so the widest part of the evidence an option argued on would be cut off at the card's
    edge rather than drawn past it, and nothing on the page would say a word.

    A plain section is the control. It paints nothing and is the column's own width, so a
    board inside one takes the room exactly as it would standing alone — which is what
    says this is about the box and not about being nested.

    Every other box here holds its widget by being no flow: only the column and the
    sections, articles and disclosures in its flow hand their room on (layouts.css), so
    a box that paints keeps what it holds whatever draws it. That reaches what no list
    of tags could name: the page's own div, a nested task's rail drawn by
    `.nested-frame > .nested-frame` only where it is nested, and a code note's box
    drawn where the code block docks an `lf-note` among its lines.

    The box a wide widget gets answers to the room and never to its content (contain:
    inline-size, layouts.css), so a diagram in an option grows neither the option nor
    the track it shares, and the option keeps its padding inside the width it states
    (box-sizing: border-box, packages/default/styles/options.css)."""
    source = FRAMED_WIDE_PAGE
    page = open_page(browser, serve(source))
    # Wide enough that the column and the rail leave the loose board room.
    resized(page, 1280, 900)
    boxes = page.evaluate("""() => {
        const box = (sel) => {
            const r = (typeof sel === 'string' ? document.querySelector(sel) : sel)
                .getBoundingClientRect();
            return { left: r.left, right: r.right, width: r.width };
        };
        const main = document.querySelector('main');
        const s = getComputedStyle(main), b = main.getBoundingClientRect();
        return { column: document.querySelector("main h1").getBoundingClientRect().width,
                 loose: box('#in-section'), sample: box('#quoted'),
                 quoted: box('#in-sample'), card: box('#opt-a'),
                 diagram: box('#in-card'),
                 boardCard: box('#ek1'), inBoardCard: box('#in-board-card'),
                 metric: box('#me1'), inMetric: box('#in-metric'),
                 task: box('#t-inner'), inTask: box('#in-task'),
                 note: box('lf-code .lf-code-source lf-note'), inNote: box('#in-note'),
                 rowGroup: box('#row-pick'), rowCell: box('#row-a'),
                 inRow: box('#in-row'), rowPick: box(document.querySelector('#row-a .lf-pick')),
                 ownBox: box('#own-box'), inOwnBox: box('#in-own-box') };
    }""")

    assert boxes["loose"]["width"] > boxes["column"] + 1, (
        "a transparent wrapper must not cost the exhibit its room: board "
        f"{boxes['loose']['width']:.0f}px in a {boxes['column']:.0f}px column"
    )
    assert boxes["quoted"]["left"] >= boxes["sample"]["left"] - 1, (
        "the quoted board escaped its frame on the left"
    )
    assert boxes["quoted"]["right"] <= boxes["sample"]["right"] + 1, (
        "the quoted board escaped its frame on the right: board out to "
        f"{boxes['quoted']['right']:.0f}, frame ends at {boxes['sample']['right']:.0f}"
    )
    assert boxes["diagram"]["left"] >= boxes["card"]["left"] - 1, (
        "the diagram crossed the card's left edge, where the group's clip cuts it off"
    )
    assert boxes["diagram"]["right"] <= boxes["card"]["right"] + 1, (
        "the diagram crossed the card's right edge, where the group's clip cuts it off: "
        f"diagram out to {boxes['diagram']['right']:.0f}, card ends at "
        f"{boxes['card']['right']:.0f}"
    )
    assert boxes["rowCell"]["right"] <= boxes["rowGroup"]["right"] + 1, (
        "the row grew past the group that clips it: row out to "
        f"{boxes['rowCell']['right']:.0f}, group ends at {boxes['rowGroup']['right']:.0f}"
    )
    assert boxes["inRow"]["left"] >= boxes["rowCell"]["left"] - 1, (
        "the diagram crossed the row's left edge"
    )
    assert boxes["inRow"]["right"] <= boxes["rowCell"]["right"] + 1, (
        "the diagram crossed the row's right edge, where the group's clip cuts it off: "
        f"diagram out to {boxes['inRow']['right']:.0f}, row ends at "
        f"{boxes['rowCell']['right']:.0f}"
    )
    assert boxes["rowPick"]["right"] <= boxes["rowGroup"]["right"] + 1, (
        "the pick's word-room runs past the group and the clip spends it: pick out to "
        f"{boxes['rowPick']['right']:.0f}, group ends at {boxes['rowGroup']['right']:.0f}"
    )
    # A board's own card is the same box asked from inside a scroller, which is where the
    # gate below is blind: this diagram can stand past its card and across the next
    # column of the board while every reading of the page calls it clean.
    assert boxes["inBoardCard"]["left"] >= boxes["boardCard"]["left"] - 1, (
        "the diagram crossed its card's left edge on the board"
    )
    assert boxes["inBoardCard"]["right"] <= boxes["boardCard"]["right"] + 1, (
        "the diagram crossed its card's right edge and is drawn over the next column: "
        f"diagram out to {boxes['inBoardCard']['right']:.0f}, card ends at "
        f"{boxes['boardCard']['right']:.0f}"
    )
    assert boxes["inMetric"]["left"] >= boxes["metric"]["left"] - 1, (
        "the diagram crossed the metric's left edge"
    )
    assert boxes["inMetric"]["right"] <= boxes["metric"]["right"] + 1, (
        "the diagram crossed the metric's right edge and is drawn over the metric "
        f"beside it: diagram out to {boxes['inMetric']['right']:.0f}, metric ends at "
        f"{boxes['metric']['right']:.0f}"
    )
    assert boxes["inTask"]["left"] >= boxes["task"]["left"] - 1, (
        "the diagram crossed the left edge of the task that holds it"
    )
    assert boxes["inTask"]["right"] <= boxes["task"]["right"] + 1, (
        "the diagram crossed the right edge of the task that holds it and is drawn past "
        "the rail marking it as nested: diagram out to "
        f"{boxes['inTask']['right']:.0f}, task ends at {boxes['task']['right']:.0f}"
    )
    assert boxes["inNote"]["left"] >= boxes["note"]["left"] - 1, (
        "the diagram crossed the left edge of the note that holds it"
    )
    assert boxes["inNote"]["right"] <= boxes["note"]["right"] + 1, (
        "the diagram crossed the right edge of the note that holds it and is drawn over "
        "the code block it annotates: diagram out to "
        f"{boxes['inNote']['right']:.0f}, note ends at {boxes['note']['right']:.0f}"
    )
    assert boxes["inOwnBox"]["left"] >= boxes["ownBox"]["left"] - 1, (
        "the diagram crossed the left edge of the box the page drew for it"
    )
    assert boxes["inOwnBox"]["right"] <= boxes["ownBox"]["right"] + 1, (
        "the diagram crossed the right edge of the box the page drew for it, so a "
        "project's own box does not hold the room in: diagram out to "
        f"{boxes['inOwnBox']['right']:.0f}, box ends at {boxes['ownBox']['right']:.0f}"
    )


def test_the_keys_scroll_a_checklist_inside_a_region_that_scrolls(browser, serve):
    """Where page CSS makes a checklist scroll inside a reading region, `j` and `d`
    pressed in the checklist move it and leave the region around it still."""
    checks = "".join(f"<li>Check {n}.</li>" for n in range(60))
    page = open_page(
        browser,
        serve(
            leaf_page(
                "a checklist inside a bounded log",
                '<h1>Cutover</h1><div id="log" data-bound="start">'
                f'<ul id="checks" style="height: 200px; overflow: auto">{checks}</ul>'
                + "<p>The log goes on.</p>" * 60
                + "</div>",
            )
        ),
    )
    page.locator("#checks li").first.click()
    for key in ("j", "d"):
        stood = page.locator("#checks").evaluate("node => node.scrollTop")
        page.keyboard.press(key)
        page.wait_for_function(
            "stood => document.getElementById('checks').scrollTop > stood", arg=stood
        )
        scroll_settled(page, "#checks")
    assert page.locator("#log").evaluate("node => node.scrollTop") == 0


def test_a_revision_that_reorders_a_comparison_keeps_the_recording_chosen(
    browser, serve
):
    """A revision that keeps the comparison drawn and puts its recordings in another
    order keeps the reader on the recording they chose."""
    source = named_source("playwright-paired-results").read_text()
    before, after = re.findall(r"<figure>.*?</figure>", source, flags=re.S)
    user = open_page(browser, live_url(serve(source, packages=("playwright",))))
    workspace = user.locator("lf-trace-compare")
    workspace.evaluate("node => { window.firstComparison = node; }")
    user.get_by_role("radio", name="After", exact=True).click()
    expect(user.locator("#paired-after")).to_be_visible()

    stamp_page(
        serve.page_dir,
        source.replace(before, "\0").replace(after, before).replace("\0", after),
        "put After first",
    )
    wait_for_revision(user, 2)
    assert user.evaluate("() => window.firstComparison.isConnected")
    expect(user.locator("#paired-after")).to_be_visible()
    expect(user.locator("#paired-before")).to_be_hidden()
    expect(user.get_by_role("radio", name="After", exact=True)).to_be_checked()


def test_each_view_of_a_views_page_is_laid_out_as_a_page_of_its_own(browser, serve):
    """A page of views spans its header across the top, stands a side list down the
    left, and lays each open view out inside its own Layout shell as a page of its own:
    a column view takes the column, contents map and breakouts a column page takes in a
    window as wide as the view, and a workspace view fills the room below the header to
    the window's foot without scrolling. On a phone the header, bar and view stack."""
    column_body = """
<h1>Migration plan</h1>
<lf-toc id="contents"></lf-toc>
<h2 id="move">Move</h2>
<p>Shift one cohort at a time while keeping the old readers available.</p>
<div id="room" data-width="available">Available evidence.</div>
<div style="height: 1200px"></div>
"""
    parts = leaf_page(
        "parts",
        f"""<header id="title"><h1>Release review</h1></header>
<lf-tabs id="parts" list="side">
<lf-tab id="plan" label="Plan"><div id="plan-box" class="layout-column">{column_body}</div></lf-tab>
<lf-tab id="queue" label="Queue"><div id="queue-box" class="layout-workspace">
<header><h1>Queue</h1></header><div id="regions"><p>Work one item at a time.</p></div>
</div></lf-tab>
<lf-tab id="note" label="Note"><div class="layout-column"><p>One line.</p></div></lf-tab>
</lf-tabs>""",
        layout=None,
    )
    reading = """() => {
      const box = document.getElementById('plan-box') ?? document.querySelector('main');
      const shell = box.parentElement;
      const origin = shell.getBoundingClientRect().left + shell.clientLeft;
      const rect = (node) => {
        const b = node.getBoundingClientRect();
        return [Math.round(b.left - origin), Math.round(b.right - origin)];
      };
      const measured = {
        width: Math.round(shell.clientWidth),
        box: rect(box),
      };
      for (const id of ['room', 'contents']) {
        const node = document.getElementById(id);
        const style = getComputedStyle(node);
        measured[id] = [rect(node), style.float, style.position];
      }
      return measured;
    }"""
    page = open_page(browser, serve(parts))
    resized(page, 1600, 900)
    page.get_by_role("tab", name="Plan").click()
    in_part = page.evaluate(reading)
    list_box = page.locator("#parts > [role=tablist]").bounding_box()
    header_box = page.locator("#title").bounding_box()
    view_box = page.locator("#plan").bounding_box()
    assert header_box["y"] + header_box["height"] <= list_box["y"] + 1, (
        header_box,
        list_box,
    )
    assert header_box["y"] + header_box["height"] <= view_box["y"] + 1, (
        header_box,
        view_box,
    )
    assert list_box["x"] + list_box["width"] <= 1600 - in_part["width"] + 1, list_box
    assert root_overflow(page) == 0

    alone = open_page(browser, serve(leaf_page("parts", column_body, layout="column")))
    resized(alone, in_part["width"], 900)
    assert {**alone.evaluate(reading), "width": in_part["width"]} == in_part
    alone.close()

    fits = """() => {
      const scroller = document.scrollingElement;
      return scroller.scrollHeight - scroller.clientHeight;
    }"""
    page.get_by_role("tab", name="Queue").click()
    assert render_pages.layout_box_id(page) == "queue-box"
    work = page.evaluate(
        """() => {
          const work = document.getElementById('queue-box').getBoundingClientRect();
          const main = document.querySelector('main').getBoundingClientRect();
          return {width: Math.round(work.width), top: Math.round(work.top),
                  bottom: Math.round(work.bottom),
                  mainBottom: Math.round(main.bottom), window: innerHeight};
        }"""
    )
    assert work["width"] == in_part["width"], work
    assert work["top"] == round(view_box["y"]), work
    assert work["bottom"] == work["mainBottom"] == work["window"], work
    assert page.evaluate(fits) == 0
    page.get_by_role("tab", name="Note").click()
    assert page.evaluate(fits) == 0

    resized(page, 390, 800)
    stacked = page.evaluate(
        """() => ['#title', '#parts > .lf-tabbar', '#note'].map(selector => {
          const box = document.querySelector(selector).getBoundingClientRect();
          return [Math.round(box.top), Math.round(box.bottom), Math.round(box.width)];
        })"""
    )
    (title, bar, view) = stacked
    assert title[1] <= bar[0] and bar[1] <= view[0], stacked
    assert view[2] == 390, stacked
    assert root_overflow(page) == 0


def test_the_handed_over_url_opens_the_latest_version(browser, serve):
    """The URL `server run` prints is the page root carrying the key, so every handover
    reads the latest version there while keeping the live address, and the key leaves
    the address bar on arrival. The user's arrival runs the page once and leaves one
    history entry at the page's own address. The cookie admits both the page's relative
    polling requests and a reload of that address. Follow the link from another
    site, as from a chat or an issue, since a browser counts a reload of a page another
    site opened as another site's request. That site can't send the tab to the page
    itself, since the server's address, which it can guess, opens the page only for a
    user who types it."""
    url = serve(
        leaf_page(
            "Handover",
            "<h1>Handover</h1>",
            head=(
                "<script>sessionStorage.runs = Number(sessionStorage.runs || 0) + 1"
                "</script>"
            ),
        )
    )
    own = url.rsplit("/versions/", 1)[0] + "/"
    handover = f"{own}?t={TOKEN}"

    page = browser.new_page()
    page.route(
        "https://elsewhere.test/",
        lambda route: route.fulfill(
            content_type="text/html",
            body=f'<!doctype html><a id="handover" href="{handover}">the page</a> '
            f'<a id="guess" href="{serve.servers[-1].origin}/">a guess</a>',
        ),
    )
    page.goto("https://elsewhere.test/")
    page.click("#handover")
    page.wait_for_url(own)
    wait_until_ready(page)
    assert page.evaluate("sessionStorage.runs") == "1"
    expect(page.locator(".lf-floating-panel")).to_be_visible()
    # The poll is the page's own fetch, relative and query-less: it answers only if the
    # cookie rode along.
    assert page.evaluate("() => fetch('/api/state').then(r => r.status)") == 200

    reloaded = page.reload()
    assert reloaded and reloaded.status == 200
    wait_until_ready(page)
    expect(page).to_have_url(own)
    expect(page.locator(".lf-floating-panel")).to_be_visible()
    page.go_back()
    expect(page).to_have_url("https://elsewhere.test/")

    page.click("#guess")
    expect(page.locator("body")).to_contain_text(schema_model.NO_KEY)
    consume_browser_errors(page, http_error_console(401))
    page.goto(f"{serve.servers[-1].origin}/")
    wait_until_ready(page)
    expect(page).to_have_url(own)


def test_a_page_refuses_a_browser_that_never_had_the_link(browser, serve):
    url = serve(INLINE_PAGE)

    page = browser.new_page()
    page.goto(url.rsplit("?", 1)[0], wait_until="load")

    assert schema_model.NO_KEY in page.locator("body").inner_text()
    # The refusal is the subject: a user without the key is answered 401.
    consume_browser_errors(page, http_error_console(401))


@pytest.mark.parametrize("local_region", [None, "bounded", "flow"])
def test_document_reading_survives_width_reflow(browser, serve, local_region):
    """The implicit document keeps its passage as the window's width rewraps it, just
    as panes do."""
    body = '<h1 id="title">Migration</h1><a href="#passage3">Read phase 3</a>'
    for number in range(1, 9):
        body += (
            f'<h2 id="heading{number}">Phase {number}</h2>'
            f'<p id="passage{number}">Phase {number} begins here. Advance one cohort at a time '
            "and keep earlier readers available. The qualification explains this phase.</p>"
            "<p>The next phase follows a separate approval. Read the supporting material before deciding.</p>"
        )
        if number == 4 and local_region:
            body += (
                '<lf-pane id="local-pane" label="Local reading">'
                + (
                    '<section id="local-region" style="height: 180px; overflow: auto">'
                    if local_region == "bounded"
                    else '<section id="local-region">'
                )
                + '<button id="local-control">Local control</button>'
                + (
                    "<p>Independent supporting material inside a local reading region.</p>"
                    * 12
                )
                + "</section></lf-pane>"
            )
    page = open_page(browser, serve(leaf_page("Reading through reflow", body)))
    if local_region:
        # The local box is the region the reading has to keep apart from the page's.
        assert render_pages.region_body(page.locator("#local-pane")) == "local-region"
    resized(page, 1440, 900)
    page.get_by_role("link", name="Read phase 3", exact=True).click()
    page.keyboard.press("Escape")
    page.mouse.wheel(0, 160)
    scroll_settled(page)
    if local_region == "bounded":
        page.get_by_role("button", name="Local control", exact=True).click()
        page.keyboard.press("Escape")
    before = render_pages.place(page)
    assert before["quote"]
    for width in (390, 1440):
        resized(page, width, 900)
        after = render_pages.place(page)
        assert after["quote"] == before["quote"]
        # Wrapping changes the line's height and its location within the passage.
        # Native anchoring keeps the reading, and a round trip restores its location.
        if width == 1440:
            assert after["top"] == pytest.approx(before["top"], abs=1)


@pytest.mark.parametrize("bad_write", ["restatement", "other-cycle", "priority-cycle"])
def test_the_write_gate_rejects_unchanged_authored_style_writes(
    browser, serve, bad_write
):
    source = leaf_page("Style gate", "<h1>Migration</h1>").replace(
        "<body", '<body style="--probe-stable: 1;"', 1
    )
    page = open_page(browser, serve(source))
    page.evaluate(
        """kind => {
      const body = document.body;
      if (kind === 'restatement') {
        body.setAttribute('style', body.getAttribute('style'));
        body.setAttribute('style', body.getAttribute('style'));
      } else if (kind === 'other-cycle') {
        body.style.setProperty('color', 'red');
        body.style.removeProperty('color');
      } else {
        body.style.setProperty('--probe-stable', '1', 'important');
        body.style.setProperty('--probe-stable', '1');
      }
    }""",
        bad_write,
    )
    failures = consume_browser_errors(page, {"code": "unchanged-write"})
    assert len(failures) == 1
    assert failures[0].values["what"] == "style", failures
    assert failures[0].values["node"][0].startswith("body"), failures


def test_a_control_the_page_writes_takes_leaf_type_and_yields_to_page_css(
    browser, serve
):
    """A bare button or field an author writes into the page reads in Leaf's type, as
    Leaf's own controls do; left to the browser it draws 13.33px Arial beside the
    page's own type. The default weighs nothing, so a page rule of element
    selectors alone still sets its type."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Authored controls",
                """<h1>Authored controls</h1>
<p><button id="bare" type="button">Bare</button>
<input id="bare-field" type="text" aria-label="Bare field">
</p>
<section><button id="dressed" type="button">Dressed</button></section>""",
                head="<style>section button { font: 20px Georgia; }</style>",
            )
        ),
    )
    face = (
        "el => { const s = getComputedStyle(el); return [s.fontFamily, s.fontSize]; }"
    )
    leaf = render_pages.leaf_press_type(page)
    assert page.locator("#bare").evaluate(face) == leaf
    assert page.locator("#bare-field").evaluate(face) == leaf
    assert page.locator("#dressed").evaluate(face) == ["Georgia", "20px"]


def test_a_control_a_widget_draws_in_its_shadow_tree_yields_to_the_widget_s_rules(
    browser, serve
):
    """In a declared shadow tree the default face reaches a bare control, and yields to
    the rules the widget adopts, those of a library it layers inside `lf-base`
    included. It outranked them there, which set lf-file-tree's rows, buttons Trees
    dresses in mono, in the sans."""
    declaration = element_declaration("lf-own-controls", upgrade=True)
    declaration["shadow"] = True
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Widget controls",
                """<h1>Widget controls</h1>
<lf-own-controls id="own"></lf-own-controls>""",
            ),
            layer_registry={"lf-own-controls": declaration},
            layer_widgets={
                "lf-own-controls.js": (
                    WIDGET_FIXTURES / "own-controls-stage.js"
                ).read_text()
            },
        ),
    )
    face = (
        "el => { const s = getComputedStyle(el); return [s.fontFamily, s.fontSize]; }"
    )
    leaf = render_pages.leaf_press_type(page)
    own = page.locator("#own")
    assert own.locator("button.bare").evaluate(face) == leaf
    assert own.locator("button.own").evaluate(face) == ["Georgia", "20px"]
    assert own.locator("button.library").evaluate(face) == ["Georgia", "18px"]


def test_a_reply_notice_survives_a_failed_state_and_keeps_its_agent(browser, serve):
    """A failed candidate owns neither the agent name nor the reply count.

    The first read reaches panel and version rendering before malformed projection data
    rejects it. That candidate does not announce the reply or leave a version behind;
    a complete retry announces the reply once, to the live region, with the agent
    recorded on the message.
    The rejected reply must also leave the visible thread until that retry.
    """
    url = serve(TWIN_V1)
    d = serve.page_dir
    root = append_carried_log_record(
        d,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "which host answers?",
        },
    )
    page = open_page(browser, live_url(url))
    expect_open_threads(page, 1)
    field = page.locator(".lf-fp-field leaf-text")
    stamp_page(d, TWIN_V2, "a twin")
    wait_for_revision(page, 2)
    expect(field).not_to_have_attribute("placeholder", re.compile("this one does"))

    open_panel_thread(page, root["id"])
    write(panel_field(page), "keep this unfinished reply")
    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)

    broken = []

    def fail_after_rendering_the_panel(route):
        if broken:
            refuse(route)
            return
        response, state = fetch_whole_state(route)
        state["agent"] = "Rejected agent"
        rejected_version = {
            **state["versions"][-1],
            "version": state["versions"][-1]["version"] + 100,
        }
        state["versions"].append(rejected_version)
        state["browser"].setdefault("version_notes", {})[
            str(rejected_version["version"])
        ] = "Rejected version"
        view = state["browser"]["views"][str(state["active"]["revision"])]
        view["document"]["projection"]["entries"].append(None)
        broken.append(True)
        route.fulfill(status=response.status, json=state)

    page.route("**/api/state*", fail_after_rendering_the_panel)
    with page.expect_console_message(
        lambda message: "State presentation failed" in message.text
    ) as fault:
        append_carried_log_record(
            d,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Codex",
                "parent": root["id"],
                "text": "this one does",
            },
        )
    assert render_pages.agent_name(page) == "Claude"
    page.lf_errors.remove(console_finding(fault.value))

    view = open_panel_thread(page, root["id"])
    expect(view.locator(".lf-msg[data-lf-author=agent] .lf-msg-body")).to_have_count(0)
    expect(view.locator(".lf-msg[data-lf-author=user] .lf-msg-body")).to_have_text(
        "which host answers?"
    )
    expect(panel_field(page)).to_have_js_property("value", "keep this unfinished reply")
    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)

    expect(panel_menu(page, "versions")).not_to_contain_text("Rejected version")
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    panel_settled(page, open=False)

    assert "this one does" not in (field.get_attribute("placeholder") or "")
    assert "this one does" not in page.locator(".lf-live").text_content()

    page.unroute("**/api/state*")
    nudge(d)
    told(page)
    expect(page.locator(".lf-live")).to_have_text("this one does")
    expect(field).not_to_have_attribute("placeholder", re.compile("this one does"))
    view = open_panel_thread(page, root["id"])
    expect(view.locator(".lf-msg[data-lf-author=agent] .lf-msg-body")).to_have_text(
        "this one does"
    )


import pytest
from render_harness import (
    leaf_page,
)
