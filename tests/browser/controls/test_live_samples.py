"""Live samples a page or an agent's reply runs: full view and its Tab walk, and reading
keys passing from a sample to its page."""

import pytest
from playwright.sync_api import expect
from render_harness import (
    consume_browser_errors,
    leaf_page,
    open_page,
    scroll_settled,
    sending,
)

from browser.threads import open_capture_area
from leaf.log import event_log as events_model
from leaf.source.render_probes import rendered

pytestmark = pytest.mark.shifts_unsurveyed


# The focus ring's colour, as the page computes it.
RING_INK = """() => {
  const probe = document.body.appendChild(document.createElement("i"));
  probe.style.color = "var(--lf-ok)";
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}"""


REPLY_SAMPLE = """<lf-sample id="reply-practice" label="Practice in a reply">
  <template id="reply-practice-source" data-sample>
    <h1 id="reply-child-heading">Practice from a reply</h1>
    <lf-group id="reply-child-ask" label="Which approach?"><h2 id="reply-child-ask-h">Which approach?</h2>
      <lf-options id="reply-child-options">
        <lf-option id="reply-child-a">First approach</lf-option>
        <lf-option id="reply-child-b">Second approach</lf-option>
      </lf-options>
    </lf-group>
  </template>
</lf-sample>"""


def test_inline_sample_choices_use_parent_state_and_undo(browser, serve):
    """Interactive content is the page's; a quoted sibling still takes no input."""
    from render_harness import undo

    page = open_page(
        browser,
        serve(
            leaf_page(
                "Inline samples",
                """
      <h1>Delivery</h1>
      <lf-sample id="working" interactive label="Working choices">
        <lf-options id="delivery">
          <lf-option id="standard">Standard</lf-option>
          <lf-option id="express">Express</lf-option>
        </lf-options>
      </lf-sample>
      <lf-sample id="quoted" label="Quoted choices">
        <lf-options id="quoted-delivery">
          <lf-option id="quoted-standard">Standard</lf-option>
        </lf-options>
      </lf-sample>
    """,
            )
        ),
    )
    sample = page.locator("#working")
    # A working sample is noted "sample", a quoted one "quoted".
    note = "sample => getComputedStyle(sample, '::before').content"
    assert sample.evaluate(note) == '"sample"'
    assert page.locator("#quoted").evaluate(note) == '"quoted"'
    expect(sample.locator("iframe")).to_have_count(0)
    expect(page.locator("#quoted").get_by_role("checkbox")).to_have_count(0)
    choice = sample.locator("#express").get_by_role("checkbox")
    with sending(page, "inline choice"):
        choice.click()
    expect(choice).to_have_attribute("aria-checked", "true")
    assert any(
        event.get("kind") == "action" and event.get("widget") == "delivery"
        for event in events_model.read_events(serve.page_dir)
    )
    undo(page)
    expect(choice).to_have_attribute("aria-checked", "false")


def test_a_press_on_a_playground_control_takes_the_ring_off_its_sample(browser, serve):
    """A key in a sample rings its frame, as the keyboard rings any control it reached.
    A press on the playground's control round it, which leaves the user in the sample,
    takes the ring off, as a press rings no control, and the next key puts it back."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Ring playground",
                """
<h1>Ring playground</h1>
<lf-group id="ring-ask" label="Which ring?">
<h2 id="ring-ask-h">Which ring?</h2>
<lf-playground id="ring-playground" controls="top">
  <form>
    <fieldset id="ring"><legend>Ring</legend>
      <label><input type="radio" name="ring" value="thin" checked> Thin</label>
      <label><input type="radio" name="ring" value="thick"> Thick</label>
    </fieldset>
  <button>Use these settings</button></form>
  <lf-sample id="ring-sample" label="ring sample">
    <template id="ring-page" data-sample>
      <button id="child-button" type="button">The current location</button>
    </template>
  </lf-sample>
  <lf-playground-output>Use the <output for="ring"></output> ring.</lf-playground-output>
</lf-playground>
</lf-group>
""",
            )
        ),
    )
    frame = page.locator("#ring-sample iframe")
    child_button = page.frame_locator("#ring-sample iframe").locator("#child-button")
    child_button.focus()
    page.keyboard.press("Shift")
    expect(frame).to_have_css("outline-style", "solid")
    page.get_by_role("radio", name="Thick", exact=True).click()
    expect(child_button).to_be_focused()
    expect(frame).to_have_css("outline-style", "none")
    page.keyboard.press("Shift")
    expect(frame).to_have_css("outline-style", "solid")


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_a_mode_that_marks_the_page_takes_the_presses_on_a_live_sample(
    request, serve, engine, subtests
):
    """While a mode takes presses to mark the page, a press on a live sample marks the
    sample and answers nothing in it. The wheel still scrolls the page there, and the
    sample answers again once the mode ends."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "Live sample",
                f"""<h1>Using</h1>{REPLY_SAMPLE}{"<p>Words after the sample.</p>" * 60}""",
            )
        ),
    )
    child = page.frame_locator("lf-sample iframe")
    expect(child.locator("body")).to_have_attribute("data-lf-presented", "1")
    pick = child.locator("#reply-child-a")
    checkbox = pick.get_by_role("checkbox")
    box = page.locator(".lf-anchored-comment-box-draft")

    def over_pick():
        page.evaluate("scrollTo({top: 0, behavior: 'instant'})")
        rendered(page)
        at = pick.bounding_box()
        x, y = round(at["x"] + at["width"] / 2), round(at["y"] + at["height"] / 2)
        page.mouse.move(x, y)
        return x, y

    for name, enter in (
        ("draw", lambda: page.keyboard.press("w")),
        ("design", lambda: page.keyboard.press("l")),
        ("select", lambda: page.keyboard.press("s")),
        ("area", lambda: open_capture_area(page)),
    ):
        with subtests.test(mode=name):
            page.locator("body").focus()
            enter()
            over_pick()
            page.mouse.wheel(0, 200)
            page.wait_for_function("scrollY > 0")
            scroll_settled(page)
            x, y = over_pick()
            page.mouse.down()
            page.mouse.move(x + 40, y + 20, steps=4)
            page.mouse.up()
            expect(box).to_be_visible()
            expect(checkbox).to_have_attribute("aria-checked", "false")
            for _ in range(3):
                page.keyboard.press("Escape")
            expect(box).to_be_hidden()

    # Page search marks nothing by a press, so it leaves the sample its own.
    page.keyboard.press("/")
    expect(page.get_by_role("searchbox", name="Search page text")).to_be_focused()
    over_pick()
    page.mouse.down()
    page.mouse.up()
    expect(checkbox).to_have_attribute("aria-checked", "true")
    page.keyboard.press("Escape")
    # Neither report is about the presses: WebKit's is of the page picture's look inside
    # the sample's sandbox, and Firefox's of a box the page places as it scrolls.
    reported = {
        "webkit": "Sandbox access violation",
        "firefox": "scroll-linked positioning effect",
    }.get(page.context.browser.browser_type.name)
    if reported:
        consume_browser_errors(page, reported)
