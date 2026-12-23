"""Live samples a page or an agent's reply runs: full view and its Tab walk, and reading
keys passing from a sample to its page."""

import pytest
from playwright.sync_api import expect
from render_harness import (
    leaf_page,
    open_page,
    sending,
)

from leaf.log import event_log as events_model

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
