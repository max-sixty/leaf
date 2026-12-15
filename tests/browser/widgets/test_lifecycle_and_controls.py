"""What every widget shares: its fallback face before it renders, and the controls it
offers."""

import pytest
from playwright.sync_api import expect
from render_cases_interaction import CHIP_PAGE, live_url
from render_harness import (
    await_browser_errors,
    consume_browser_errors,
    hold_routes,
    holding,
    leaf_page,
    open_page,
    panel_field,
    reported_browser_errors,
    told,
)

from leaf.source.render_checks import wait_until_ready
from leaf_dev.rings import rings_drawn

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_source_widget_releases_its_fallback_face_when_it_renders(browser, serve):
    """A data package needs no rendered reset, in the document or a shadow stage."""
    source = {
        "description": "Source that a reader draws.",
        "attributes": {
            "properties": {},
            "required": ["id"],
        },
        "content": "data",
    }
    stage = {**source, "content": "markup", "shadow": True}
    url = serve(
        leaf_page(
            "Source states",
            '<h1>Source states</h1><p id="document-face">Document words.</p>'
            '<lf-source-view id="document"><pre>source data</pre></lf-source-view>'
            '<lf-source-stage id="stage"><p id="stage-face">Stage words.</p>'
            '<lf-source-view id="nested"><pre>source data</pre></lf-source-view>'
            "</lf-source-stage>"
            '<lf-code id="code"><pre><code class="language-python">print(1)</code></pre></lf-code>'
            '<lf-diagram id="diagram"><pre>flowchart LR\nA --> B</pre></lf-diagram>'
            '<lf-diff id="diff"><pre>diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n'
            "@@ -1 +1 @@\n-old\n+new\n</pre></lf-diff>",
        ),
        layer_registry={"lf-source-view": source, "lf-source-stage": stage},
        layer_widgets={
            "lf-source-view.js": """
import { Html, Schema } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps, drawRoot } from '/runtime/effect-widget.js';
const SourceView = Html.component({
  name: 'SourceView',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => drawRoot(h, (root) => root.children(h.span.children('Rendered evidence'))),
});
export default defineWidget('lf-source-view', SourceView);
""",
            "lf-source-stage.js": """
import { Component, Effect, Html, Mount, Schema } from '/vendor/effect-ui.js';
import { defineWidget, drawSource, widgetProps, drawRoot } from '/runtime/effect-widget.js';
import { shadowStage } from '/runtime/widget-api.js';
const StageMount = Mount.make('test/SourceStage', { args: {} }, (host) =>
  Effect.sync(() => {
    if (!host.shadowRoot) shadowStage(host, [...host.childNodes]);
    return Component.noop;
  }),
);
const SourceStage = Html.component({
  name: 'SourceStage',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.onMount(StageMount({})).children(drawSource(h, h.props.children ?? []))),
});
export default defineWidget('lf-source-stage', SourceStage);
""",
        },
    )
    face = """el => {
      const style = getComputedStyle(el);
      return {font: style.fontFamily, size: style.fontSize,
        line: style.lineHeight, color: style.color, overflow: style.overflowX};
    }"""
    page = browser.new_page()
    with hold_routes(page, "**/widgets/lf-{code,diagram,diff,source-view}.js") as held:
        page.goto(url, wait_until="commit")
        holding(page, held, 4, "the data widget modules")
        # The stage's own module isn't held: its drawing replaces the loading view's
        # `<tag>`, and the nested source with it, so the reads below wait for it.
        expect(page.locator("#stage")).to_have_attribute("data-lf-rendered", "")
        expect(page.locator("#document pre")).to_be_visible()
        fallback = page.locator("#document").evaluate(face)
        typography = ("font", "size", "line", "color")
        for widget_id in ("code", "diagram", "diff"):
            widget = page.locator(f"#{widget_id}")
            expect(widget).not_to_have_attribute("data-lf-rendered", "")
            expect(widget.locator("pre")).to_be_visible()
            assert widget.locator("pre").evaluate(
                "el => el.checkVisibility({opacityProperty: true, visibilityProperty: true})"
            ), widget_id
            actual = widget.evaluate(face)
            # Packages own layout: an inline diff clips its reserved first-paint
            # box. The shared source primitive supplies the readable type.
            assert {key: actual[key] for key in typography} == {
                key: fallback[key] for key in typography
            }, widget_id
        for widget_id, reference_id in (
            ("document", "document-face"),
            ("nested", "stage-face"),
        ):
            widget = page.locator(f"#{widget_id}")
            reference = page.locator(f"#{reference_id}").evaluate(face)
            before = widget.evaluate(face)
            assert before["font"] != reference["font"], before
            assert before["color"] != reference["color"], before
            assert before["overflow"] == "auto", before
    wait_until_ready(page)
    expect(page.locator("#diff")).to_have_attribute("data-lf-rendered", "")
    expect(page.locator("#diff")).to_have_css("font-family", fallback["font"])
    for widget_id in ("code", "diagram"):
        assert (
            page.locator(f"#{widget_id}").evaluate(face)["font"]
            == page.locator("#document-face").evaluate(face)["font"]
        )
    drawings = {}
    references = {}
    for widget_id, reference_id in (
        ("document", "document-face"),
        ("nested", "stage-face"),
    ):
        widget = page.locator(f"#{widget_id}")
        expect(widget).to_have_attribute("data-lf-rendered", "")
        drawings[widget_id] = widget.evaluate(face)
        references[widget_id] = page.locator(f"#{reference_id}").evaluate(face)
    assert drawings == references


def test_a_widget_whose_module_loads_takes_no_focus_or_typing(browser, serve):
    """A widget's authored words read while its module loads, but nothing in them takes
    the user's focus or typing, which the widget's first draw would take away: not the
    tab stop a page gives it, as a deck gives the card it shows, nor its loose words
    where the page around it is editable."""
    url = serve(
        leaf_page(
            "Loading widget",
            '<h1>Loading widget</h1><lf-slow-view id="card" tabindex="-1">'
            "<p>card words</p></lf-slow-view>"
            '<div contenteditable="true"><lf-slow-view id="loose">loose words'
            "</lf-slow-view></div>",
        ),
        layer_registry={
            "lf-slow-view": {
                "description": "A view whose module the test holds.",
                "attributes": {
                    "properties": {"tabindex": {"type": "string"}},
                    "required": ["id"],
                },
                "content": "markup",
            }
        },
        layer_widgets={
            "lf-slow-view.js": """
import { Html, Schema } from '/vendor/effect-ui.js';
import { defineWidget, drawSource, widgetProps, drawRoot } from '/runtime/effect-widget.js';
const SlowView = Html.component({
  name: 'SlowView',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => drawRoot(h, (root) => root.children(h.div.children(drawSource(h, h.props.children ?? [])))),
});
export default defineWidget('lf-slow-view', SlowView);
"""
        },
    )
    page = browser.new_page()
    card = page.locator("#card")
    loose = page.locator("#loose")
    # Where the words of `el` are drawn, read off their text: loose words stand in a
    # span with no box of its own.
    words_at = """el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const box = range.getClientRects()[0];
      return [box.left + 2, box.top + box.height / 2];
    }"""
    with hold_routes(page, "**/widgets/lf-slow-view.js") as held:
        page.goto(url, wait_until="commit")
        holding(page, held, 1, "the widget's module")
        expect(loose).to_contain_text("loose words")
        page.mouse.click(*card.evaluate(words_at))
        assert not card.evaluate("el => el.contains(document.activeElement)")
        page.mouse.click(*loose.evaluate(words_at))
        page.keyboard.type("typed")
        assert loose.text_content() == "loose words"
    wait_until_ready(page)
    expect(loose).to_have_attribute("data-lf-rendered", "")
    expect(card).to_have_attribute("data-lf-rendered", "")


# The words the field in each frame of `el` holds, null for a frame with no field.
FRAMED_WORDS = """el => [...el.querySelectorAll('iframe')].map(
  (frame) => frame.contentDocument?.querySelector('input')?.value ?? null)"""


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_a_loading_widget_s_frames_take_no_typing_its_draw_would_lose(
    request, engine, serve
):
    """A frame in a widget whose module loads takes none of the user's typing, which the
    widget's draw would lose with the frame's document: not by a field the frame focuses
    as it loads, which Chromium and WebKit let through an inert frame, nor in a modal
    dialog the page opens, which escapes the inert widget. Once the widget draws, each
    frame shows its document."""
    url = serve(
        leaf_page(
            "Loading frames",
            '<h1>Loading frames</h1><button id="open" commandfor="dialog"'
            ' command="show-modal">Open</button>'
            '<lf-slow-view id="slow"><p>Frames below.</p>'
            '<iframe id="focusing" srcdoc="<input autofocus aria-label=Focusing>">'
            "</iframe>"
            '<dialog id="dialog"><iframe id="dialogued"'
            ' srcdoc="<input aria-label=Dialogued>"></iframe></dialog>'
            "</lf-slow-view>",
        ),
        layer_registry={
            "lf-slow-view": {
                "description": "A view whose module the test holds.",
                "attributes": {"properties": {}, "required": ["id"]},
                "content": "markup",
            }
        },
        layer_widgets={
            "lf-slow-view.js": """
import { Html, Schema } from '/vendor/effect-ui.js';
import { defineWidget, drawSource, widgetProps, drawRoot } from '/runtime/effect-widget.js';
const SlowView = Html.component({
  name: 'SlowView',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => drawRoot(h, (root) => root.children(drawSource(h, h.props.children ?? []))),
});
export default defineWidget('lf-slow-view', SlowView);
"""
        },
    )
    page = request.getfixturevalue(engine).new_page()
    slow = page.locator("#slow")
    with hold_routes(page, "**/widgets/lf-slow-view.js") as held:
        page.goto(url, wait_until="commit")
        holding(page, held, 1, "the widget's module")
        expect(slow).to_have_attribute("inert", "")
        # Until the frame has loaded and focused any field it focuses as it loads.
        page.wait_for_function(
            """() => {
              const frame = document.querySelector('#focusing')?.contentDocument;
              const field = frame?.querySelector('input');
              return frame?.readyState === 'complete' && (!field || frame.hasFocus());
            }"""
        )
        page.keyboard.type("typed")
        page.locator("#open").click()
        expect(page.locator("#dialog")).to_have_js_property("open", True)
        box = page.locator("#dialogued").bounding_box()
        page.mouse.click(box["x"] + 20, box["y"] + 15)
        page.keyboard.type("typed")
        assert "typed" not in slow.evaluate(FRAMED_WORDS)
        page.evaluate("document.querySelector('#dialog').close()")
    wait_until_ready(page)
    expect(slow).to_have_attribute("data-lf-rendered", "")
    expect(page.frame_locator("#focusing").get_by_label("Focusing")).to_be_attached()
    expect(page.frame_locator("#dialogued").get_by_label("Dialogued")).to_be_attached()


def test_a_failed_widget_s_authored_words_stay_usable_and_take_no_typing(
    browser, serve
):
    """A failed widget shows its authored words, link, field and code block for as long
    as the failure lasts, readable and announced, and its link usable, but none of it
    takes typing: not its loose words or its alert where the page around it is editable,
    its field, a box or code block its author made editable, nor a frame, whose words its
    recovery would lose: not one inside a code block, nor by a field the frame focuses as
    it loads, which Chromium lets through an inert frame."""
    url = serve(
        leaf_page(
            "Failed widget",
            '<h1>Failed widget</h1><div contenteditable="true">'
            '<lf-broken-view id="broken">loose words'
            '<p>See the <a href="#evidence">evidence</a>.</p>'
            "<textarea>notes</textarea>"
            '<div class="box" contenteditable="true">box words</div>'
            '<pre class="editable" contenteditable="true">pre words</pre>'
            '<iframe srcdoc="<input value=framed>"></iframe>'
            '<iframe id="focusing" srcdoc="<input autofocus aria-label=Focusing>">'
            "</iframe>"
            '<pre>code <iframe srcdoc="<input aria-label=Coded>"></iframe></pre>'
            '</lf-broken-view></div><h2 id="evidence">Evidence</h2>',
        ),
        layer_registry={
            "lf-broken-view": {
                "description": "A view whose module throws as it draws.",
                "attributes": {"properties": {}, "required": ["id"]},
                "content": "markup",
            }
        },
        layer_widgets={
            "lf-broken-view.js": """
import { Html, Schema } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps } from '/runtime/effect-widget.js';
const BrokenView = Html.component({
  name: 'BrokenView',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: () => { throw new Error('cannot draw'); },
});
export default defineWidget('lf-broken-view', BrokenView);
"""
        },
    )
    page = open_page(browser, url)
    broken = page.locator("#broken")
    expect(broken).to_have_attribute("data-lf-failed", "")
    consume_browser_errors(page, "cannot draw")
    # What the browser gives a screen reader, which an inert subtree it ignores.
    exposed = {
        (node["role"]["value"], node.get("name", {}).get("value"))
        for node in page.context.new_cdp_session(page).send(
            "Accessibility.getFullAXTree"
        )["nodes"]
        if not node.get("ignored") and "role" in node
    }
    assert {
        ("link", "evidence"),
        ("StaticText", "See the "),
        ("StaticText", "pre words"),
    } <= exposed, exposed
    written = broken.inner_text()
    # Until the frame has loaded and focused any field it focuses as it loads.
    page.wait_for_function(
        """() => {
          const frame = document.querySelector('#focusing')?.contentDocument;
          const field = frame?.querySelector('input');
          return frame?.readyState === 'complete' && (!field || frame.hasFocus());
        }"""
    )
    page.keyboard.type("typed")
    # Where the words of `el` are drawn, read off their text.
    words_at = """el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const box = range.getClientRects()[0];
      return [box.left + 2, box.top + box.height / 2];
    }"""
    loose = broken.locator('[data-lf-authored="text"]')
    for target in (
        loose,
        broken.locator(".lf-error"),
        broken.locator(".box"),
        broken.locator("pre.editable"),
    ):
        page.mouse.click(*target.evaluate(words_at))
        page.keyboard.type("typed")
    # The field, and each frame where its field would stand, near their top left.
    textarea = broken.locator("textarea")
    for field in (textarea, *broken.locator("iframe").all()):
        box = field.bounding_box()
        page.mouse.click(box["x"] + 20, box["y"] + 15)
        page.keyboard.type("typed")
    assert broken.inner_text() == written
    expect(textarea).to_have_value("notes")
    assert "typed" not in broken.evaluate(FRAMED_WORDS)
    broken.get_by_role("link", name="evidence").click()
    assert page.evaluate("location.hash") == "#evidence"


def test_a_failed_widget_s_saved_draft_can_be_copied(browser, serve):
    """When a widget fails to load while holding an unsent draft, the failure card keeps
    the draft in its own card and copies those words when the user presses Copy draft."""
    saved = "First paragraph of unsent work.\n\nSecond paragraph to keep."
    url = serve(
        leaf_page(
            "Draft recovery",
            '<h1>Draft recovery</h1><lf-draft id="notes"><pre>Original note.</pre></lf-draft>',
        )
    )
    page = open_page(browser, live_url(url))
    page.context.grant_permissions(["clipboard-read", "clipboard-write"])
    page.evaluate(
        """async (words) => {
          const { draft } = await window.__lfWidgetApi();
          draft('notes', 'edit').save(words);
        }""",
        saved,
    )
    page.route("**/widgets/lf-draft.js*", lambda route: route.abort())
    page.reload()
    error = page.locator("#notes .lf-error")
    expect(error).to_be_visible()
    reported_browser_errors(page, "ERR_FAILED", '<lf-draft id="notes"> failed:')
    expect(error.locator(".lf-error-head")).to_have_text("<lf-draft> failed")
    expect(error.locator(".lf-error-draft-label")).to_have_text("Your draft")
    expect(error.locator("pre.lf-unsent")).to_have_text(saved)
    error.get_by_role("button", name="Copy draft", exact=True).click()
    expect(page.locator(".lf-live")).to_have_text("Draft copied")
    assert page.evaluate("() => navigator.clipboard.readText()") == saved


def test_words_typed_in_a_widget_outlast_its_failure_and_its_recovery(browser, serve):
    """Words typed in the fields and boxes an author put in a widget survive the widget
    failing and recovering, whatever drew their field: those in a field with an id stay in
    that field through both, and the others join the page's own draft, once."""
    source = leaf_page(
        "Trip",
        '<h1>Trip</h1><lf-trip-view id="trip" mode="whole">'
        '<p><label>City <input id="city" autocomplete="off"></label></p>'
        '<p><label>Stay <input autocomplete="off"></label></p>'
        '<pre>code <input aria-label="Code" autocomplete="off"></pre>'
        '<div class="declared"><template shadowrootmode="open">'
        '<input aria-label="Shade" autocomplete="off"></template></div>'
        '<div class="scripted"></div>'
        "</lf-trip-view>",
    )
    url = serve(
        source,
        layer_registry={
            "lf-trip-view": {
                "description": "A view that draws its children unless told to fail.",
                "attributes": {
                    "properties": {"mode": {"type": "string"}},
                    "required": ["id"],
                },
                "content": "markup",
            }
        },
        layer_widgets={
            "lf-trip-view.js": """
import { Html, Schema } from '/vendor/effect-ui.js';
import { defineWidget, drawSource, widgetProps, drawRoot } from '/runtime/effect-widget.js';
const TripView = Html.component({
  name: 'TripView',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    if (h.props.attrs.mode === 'broken') throw new Error('cannot draw the trip');
    return drawRoot(h, (root) => root.children(h.div.children(drawSource(h, h.props.children ?? []))));
  },
});
export default defineWidget('lf-trip-view', TripView);
"""
        },
    )
    page = open_page(browser, live_url(url))
    trip = page.locator("#trip")
    draft = panel_field(page)

    def turn(mode):
        (serve.page_dir / "index.html").write_text(
            source.replace('mode="whole"', f'mode="{mode}"')
        )
        told(page)

    def write_in(field, words):
        field.click()
        page.keyboard.type(words)
        page.evaluate("document.activeElement.blur()")

    write_in(page.get_by_label("City"), "Paris")
    write_in(page.get_by_label("Stay"), "two nights")
    turn("broken")
    expect(trip).to_have_attribute("data-lf-failed", "")
    expect(page.get_by_label("City")).to_have_value("Paris")
    expect(draft).to_have_js_property("value", "Stay: two nights")

    # What a failure view doesn't switch off: a field in a code block, one in a shadow
    # root, and a box a page script adds.
    trip.locator(".scripted").evaluate(
        "el => { const box = document.createElement('div');"
        " box.contentEditable = 'true'; box.ariaLabel = 'Notes'; box.style.height = '2em';"
        " el.append(box); }"
    )
    write_in(page.get_by_label("Code"), "print")
    write_in(page.get_by_label("Shade"), "awning")
    write_in(page.get_by_label("Notes"), "bring maps")
    turn("whole")
    expect(trip).to_have_attribute("data-lf-rendered", "")
    expect(page.get_by_label("City")).to_have_value("Paris")
    expect(page.get_by_label("City")).to_be_enabled()
    for label in ("Stay", "Code", "Shade"):
        expect(page.get_by_label(label)).to_have_value("")
    expect(draft).to_have_js_property(
        "value",
        "Stay: two nights\n\nCode: print\n\nShade: awning\n\nNotes: bring maps",
    )
    # The draft holds words after their field's label, where the words watch doesn't follow
    # them. It reports each field the recovery took, once the draw that took it is done.
    await_browser_errors(
        page,
        lambda found: (
            {"print", "awning", "bring maps"}
            <= {problem.values.get("words") for problem in found}
        ),
    )
    consume_browser_errors(page, "cannot draw the trip", {"code": "words-left-screen"})


def open_failed_note(browser, serve, authored):
    """A page whose `lf-note-view#view`, holding `authored`, has a failed input before
    it ever draws: the note it reads from `lf-note-source#source` can't be copied until
    the source's Mend button is pressed, and the view's module arrives only once that
    failure has shown, so the view draws with no note while the page says why once.
    Returns the page and the view."""
    url = serve(
        leaf_page(
            "Recovered input",
            '<h1>Recovered input</h1><lf-note-source id="source"></lf-note-source>'
            f'<lf-note-view id="view" for="source">{authored}</lf-note-view>',
        ),
        layer_registry={
            "lf-note-source": {
                "description": "A note the test makes readable.",
                "attributes": {"properties": {}, "required": ["id"]},
                "content": "empty",
                "outputs": {"note": {"contract": "text-document"}},
            },
            "lf-answer": {
                "description": "A question the user answers in a word or a press.",
                "attributes": {"properties": {}, "required": ["id"]},
                "content": "empty",
            },
            "lf-note-view": {
                "description": "A view of a note another widget holds.",
                "attributes": {
                    "properties": {"for": {"type": "string"}},
                    "required": ["id"],
                },
                "content": "markup",
                "inputs": {
                    "note": {
                        "reference": "for",
                        "property": "note",
                        "contract": "text-document",
                    }
                },
            },
        },
        layer_widgets={
            "lf-note-source.js": """
import { Html, Schema, UiSchema } from '/vendor/effect-ui.js';
import { WidgetOutput, defineWidget, widgetProps, drawRoot } from '/runtime/effect-widget.js';
const Msg = UiSchema.TaggedEnum({ Mended: {} });
const NoteSource = Html.component({
  name: 'NoteSource',
  props: Schema.Struct(widgetProps),
  model: Schema.Unknown,
  message: Msg,
  reads: {
    output: { provider: WidgetOutput, optional: true, report: (m) => ({ note: m }) },
  },
}).make({
  init: () => ({ unreadable: () => {} }),
  update: { Mended: () => 'mended' },
  view: (h) => drawRoot(h, (root) => root.children(h.button.class('mend').on('click', Msg.Mended()).children('Mend'))),
});
export default defineWidget('lf-note-source', NoteSource);
""",
            "lf-answer.js": """
import { Html, Schema, UiSchema } from '/vendor/effect-ui.js';
import { defineWidget, widgetProps, drawRoot } from '/runtime/effect-widget.js';
const Msg = UiSchema.TaggedEnum({ Answered: {} });
const Answer = Html.component({
  name: 'Answer',
  props: Schema.Struct(widgetProps),
  model: Schema.Boolean,
  message: Msg,
}).make({
  init: () => false,
  update: { Answered: () => true },
  view: (h, answered) =>
    drawRoot(h, (root) => root.children(h.div.children(
      h.input.class('words').attr('aria-label', 'Words'),
      h.button.on('click', Msg.Answered()).children('Answer'),
      answered ? h.output.children('answered') : null,
    ))),
});
export default defineWidget('lf-answer', Answer);
""",
            "lf-note-view.js": """
import { Html, Schema } from '/vendor/effect-ui.js';
import { defineWidget, drawSource, widgetProps, drawRoot } from '/runtime/effect-widget.js';
const NoteView = Html.component({
  name: 'NoteView',
  props: Schema.Struct({ ...widgetProps, note: Schema.optional(Schema.Unknown) }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) => root.children(h.div.children(
      h.output.children(String(h.props.note?.value ?? '')),
      drawSource(h, h.props.children ?? []),
    ))),
});
export default defineWidget('lf-note-view', NoteView);
""",
        },
    )
    page = browser.new_page()
    view = page.locator("#view")
    with hold_routes(page, "**/widgets/lf-note-view.js") as held:
        page.goto(url, wait_until="commit")
        holding(page, held, 1, "the widget's module")
        expect(view).to_have_attribute("data-lf-failed", "")
    wait_until_ready(page)
    expect(view.locator(".lf-error")).to_have_count(0)
    expect(view.locator("output")).to_have_text("")
    expect(
        page.locator(".lf-fp-field leaf-text[data-lf-says='error']")
    ).to_contain_text("cannot be copied")
    consume_browser_errors(page, "cannot be copied")
    return page, view


def test_a_widget_inside_a_widget_whose_input_failed_stays_live(browser, serve):
    """A widget its seat draws inside the authored words of a widget whose input failed
    is the user's to use for as long as the failure lasts: announced, answerable and
    taking their words, as it is anywhere else on the page."""
    page, view = open_failed_note(browser, serve, '<lf-answer id="nested"></lf-answer>')
    nested = view.locator("#nested")
    expect(nested).to_have_attribute("data-lf-rendered", "")
    expect(nested).not_to_have_attribute("inert", "")
    exposed = {
        (node["role"]["value"], node.get("name", {}).get("value"))
        for node in page.context.new_cdp_session(page).send(
            "Accessibility.getFullAXTree"
        )["nodes"]
        if not node.get("ignored") and "role" in node
    }
    assert ("button", "Answer") in exposed, exposed
    nested.get_by_role("button", name="Answer").click()
    expect(nested.locator("output")).to_have_text("answered")
    nested.get_by_label("Words").click()
    page.keyboard.type("typed")
    expect(nested.get_by_label("Words")).to_have_value("typed")


def test_a_widget_whose_input_fails_before_it_draws_draws_once_the_input_recovers(
    browser, serve
):
    """A widget whose module arrives after its input failed draws with no value, and
    once the input recovers it draws its value at once, without passing through the
    loading view that waits for code it already has."""
    page, view = open_failed_note(browser, serve, "<p>authored</p>")
    expect(view.locator("p")).to_have_text("authored")

    # Every write the page makes from here (tests/write_watch.js).
    page.evaluate("window.lfWrites = []")
    page.locator("#source .mend").click()
    expect(view).to_have_attribute("data-lf-rendered", "")
    expect(view.locator("output")).to_have_text("mended")
    expect(view.locator(".lf-error")).to_have_count(0)
    loading = page.evaluate(
        "lfWrites.filter((w) => w.attribute === 'inert' || w.attribute === 'aria-busy')"
    )
    assert loading == []


def test_a_control_a_widget_built_is_told_from_a_label_it_wrote(browser, serve):
    """One rule, read off the marker `offer` already writes, rather than each widget
    deciding for itself whether the user can press what it drew.

    The fault is that they cannot tell: a chip that opens a section and a badge that
    counts something can compute the same ground, the same ink, the same corner and the
    same size, so the only way to learn which is which is to press one. That is not a
    fact about chips — it is what happens when "this is pressable" has no owner, and
    every widget that draws a small filled shape has to remember to say it again.

    So the layer says it once, against `data-lf-offer`, and the value is what it reads:
    `offer` writes the tag, input type, or role for a thing to press and the empty string
    for the rest of the chrome it builds — a controls row, a history disclosure, an edit
    box. A badge
    the page wrote carries no marker at all and needs no exclusion, which is the half
    worth pinning: the rule stays off it because the marker means what it says, not
    because a list of static classes is kept beside the rule.

    Three registers, because a pointer, a hand and a keyboard arrive by different routes
    and only one of them is on screen at rest. The hand is the resting answer, and a
    control with nothing left to do gives it up along with the face it wore while it was
    live. The face is read as that change and not as the layer's own `.55`, for the
    reason the ring below is: a control is free to dress its own spent state and outrank
    the floor, and the composer's submit does — an empty Send trades an accent disc for a
    muted ring on paper at full opacity, so that a field with nothing in it reads as
    quiet rather than as broken. Pinning the number would pin whichever of the two
    happened to be on this page. The badges are
    read outside an option group on purpose: a card group makes the whole option the
    press, so a chip inside one inherits the hand from the control it is sitting in and
    would be answering this question about its parent. The wash is the aim, read as a
    change against the face the control wears at rest rather than against a constant: a
    control is free to wear a drop shadow of its own, and several here do, so an
    absolute reading would pin the theme's current furniture instead of the rule. An
    option's mark declines the layer's wash, and its cell's ground deepens instead
    (options.css), so the option is read as the cell and mark together. The
    ring is the keyboard's, and this is the half of it a shared rule has to get right by
    losing: a control with a ring of its own keeps it and keeps its name, so what is
    asserted here is that a named ring is drawn and not which rule drew it. Which box
    wears it is a separate question from which one holds the focus - a joined option group
    draws it on the row its picks give up, and getComputedStyle(activeElement) reports
    'no ring' for a control whose ring is perfectly fine. Where nothing else claims one,
    the shared rule is what draws it, and that case is asserted on a request press in
    projection/test_current_location.py, which is where the layer has a control no widget rings."""
    page = open_page(browser, serve(CHIP_PAGE))
    state = """() => lfUnwatched(() => {
      // Whatever a control spends on saying it is live: the layer's wash, its own ink
      // and ground, and the disc a compose submit paints in its ::before.
      const face = (el) => [getComputedStyle(el), getComputedStyle(el, '::before')]
        .map((cs) => [cs.opacity, cs.color, cs.backgroundColor, cs.borderTopColor,
                      cs.filter].join(' '))
        .join(' / ');
      // The same control with the fact of being spent lifted off it, and put straight
      // back: the comparison is against what this control would wear with something
      // left to do, not against a number. The lift is the test's own write, outside
      // what the page is held to (`lfUnwatched`).
      const armed = (el) => {
        const native = el.disabled;
        const declared = el.getAttribute('aria-disabled');
        if (native) el.disabled = false;
        if (declared !== null) el.removeAttribute('aria-disabled');
        const reading = face(el);
        if (native) el.disabled = true;
        if (declared !== null) el.setAttribute('aria-disabled', declared);
        return reading;
      };
      const kind = (el) => {
        const cs = getComputedStyle(el);
        const off = el.matches('[aria-disabled="true"], :disabled');
        return {cursor: cs.cursor, opacity: cs.opacity, off,
                face: face(el), armed: off ? armed(el) : null};
      };
      // The resting comment box stands in for the field it opens and wears that field's
      // face, its text cursor included (annotation-chrome.css). A press its owner hid,
      // such as the panel field's Dictate at rest, draws no face to tell apart.
      const presses = [...document.querySelectorAll('[data-lf-offer]')]
        .filter((el) => el.dataset.lfOffer !== '' && !el.matches('.lf-fab-rest')
                        && !el.hidden);
      const said = [document.querySelector('#intro > .lf-tag'),
                    document.querySelector('#owner-fact > .lf-tag')];
      return {
        presses: presses.map(kind), said: said.map(kind),
        saidMarked: said.map((el) => el.hasAttribute('data-lf-offer')),
      };
    })"""
    rest = page.evaluate(state)
    live = [p for p in rest["presses"] if not p["off"]]
    spent = [p for p in rest["presses"] if p["off"]]
    assert live and spent and len(rest["said"]) == 2, (
        f"the page is missing one of the three populations this compares: {rest}"
    )
    assert all(p["cursor"] == "pointer" for p in live), (
        f"a control a widget built does not take the hand: {live}"
    )
    assert all(
        p["cursor"] == "not-allowed" and p["face"] != p["armed"] for p in spent
    ), f"a control with nothing left to do still offers itself: {spent}"
    assert not any(s["cursor"] == "pointer" for s in rest["said"]), (
        "a label the page wrote takes the hand, so the user is invited to press words"
    )
    assert rest["saidMarked"] == [False, False], (
        "a static label carries the control marker, so the rule is being kept off it by "
        "an exclusion rather than by the marker meaning what it says"
    )
    # The aim: what the control under the pointer wears changes, its shadow or its
    # ground. Read on the option's cell as well as its mark, since the cell carries the
    # option's aim.
    face = """el => [el, el.closest('lf-option') ?? el]
      .map((box) => getComputedStyle(box))
      .map((cs) => cs.boxShadow + ' / ' + cs.backgroundColor)
      .join(' | ')"""
    mark = page.locator("#p-keep .lf-pick")
    before = mark.evaluate(face)
    mark.hover()
    washed = mark.evaluate(face)
    assert washed != before, (
        f"the control under the pointer says nothing about being pressed: "
        f"{before!r} -> {washed!r}"
    )
    tag = page.locator("#intro > .lf-tag")
    tag_rest = tag.evaluate(face)
    tag.hover()
    assert tag.evaluate(face) == tag_rest, (
        "a label the page wrote answers the pointer as though it were a control"
    )

    # A real Tab verifies the keyboard route as well as the shared focus treatment.
    mark.focus()
    page.keyboard.press("Shift+Tab")
    page.keyboard.press("Tab")
    drawn = rings_drawn(page)
    assert any(ring["here"] and ring["sample"] and ring["rule"] for ring in drawn), (
        f"no ring rule draws a focus ring at the current keyboard location: {drawn}"
    )


def test_diagram_unifies_edge_tone_node_vars_and_dispatches_node_click(browser, serve):
    """Setting `color` on `.pele-edge` / `.pele-edge-label` recolors path stroke,
    filled arrowhead fill, and label text fill together (leaving hollow class
    markers unfilled); `--lf-diagram-fill` / `--lf-diagram-stroke` style nodes;
    and clicking `.pele-node[data-id]` dispatches bubbling `lf-node-click`."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Diagram ergonomics",
                """<h1>Diagram ergonomics</h1>
<lf-diagram id="flow"><pre>flowchart LR
  alpha[Alpha] -->|send| beta[Beta]</pre></lf-diagram>
<lf-diagram id="styled"><pre>flowchart LR
  a[A] --> b[B]
  linkStyle 0 stroke:#008060</pre></lf-diagram>
<lf-diagram id="classes"><pre>classDiagram
  Animal &lt;|-- Dog</pre></lf-diagram>
<lf-diagram id="dark-group"><pre>flowchart LR
  subgraph G[Dark]
    x[X] --> y[Y]
  end
  style G fill:#111</pre></lf-diagram>""",
                head="""<style>
#flow .pele-edge, #flow .pele-edge-label { color: rgb(220, 38, 38); }
#flow .pele-node[data-id="alpha"] {
  --lf-diagram-fill: rgb(254, 240, 138);
  --lf-diagram-stroke: rgb(202, 138, 4);
}
#classes .pele-edge { color: rgb(220, 38, 38); }
</style>""",
            )
        ),
    )
    expect(page.locator("#flow[data-lf-rendered] svg")).to_be_visible()
    expect(page.locator("#styled[data-lf-rendered] svg")).to_be_visible()
    expect(page.locator("#classes[data-lf-rendered] svg")).to_be_visible()
    expect(page.locator("#dark-group[data-lf-rendered] svg")).to_be_visible()

    styles = page.evaluate("""() => {
      const flow = document.getElementById('flow');
      const edgePath = flow.querySelector('.pele-edge path:not(.pele-marker)');
      const edgeMarker = flow.querySelector('.pele-edge .pele-marker');
      const edgeLabel = flow.querySelector('.pele-edge-label text');
      const alphaShape = flow.querySelector('.pele-node[data-id="alpha"] rect');
      const styled = document.getElementById('styled');
      const linkPath = styled.querySelector('.pele-edge path:not(.pele-marker)');
      const linkMarker = styled.querySelector('.pele-edge .pele-marker');
      const clsMarker = document.querySelector('#classes .pele-edge .pele-marker');
      const dark = document.getElementById('dark-group');
      const darkPath = dark.querySelector('.pele-edge path:not(.pele-marker)');
      const darkMarker = dark.querySelector('.pele-edge .pele-marker');
      return {
        edgeStroke: getComputedStyle(edgePath).stroke,
        markerFill: getComputedStyle(edgeMarker).fill,
        labelFill: getComputedStyle(edgeLabel).fill,
        nodeFill: getComputedStyle(alphaShape).fill,
        nodeStroke: getComputedStyle(alphaShape).stroke,
        linkStroke: getComputedStyle(linkPath).stroke,
        linkMarkerFill: getComputedStyle(linkMarker).fill,
        hollowMarkerFill: getComputedStyle(clsMarker).fill,
        hollowMarkerStroke: getComputedStyle(clsMarker).stroke,
        darkStroke: getComputedStyle(darkPath).stroke,
        darkMarkerFill: getComputedStyle(darkMarker).fill,
      };
    }""")
    assert styles["edgeStroke"] == "rgb(220, 38, 38)", styles
    assert styles["markerFill"] == "rgb(220, 38, 38)", styles
    assert styles["labelFill"] == "rgb(220, 38, 38)", styles
    assert styles["nodeFill"] == "rgb(254, 240, 138)", styles
    assert styles["nodeStroke"] == "rgb(202, 138, 4)", styles
    assert styles["linkStroke"] == "rgb(0, 128, 96)", styles
    assert styles["linkMarkerFill"] == "rgb(0, 128, 96)", styles
    assert styles["hollowMarkerStroke"] == "rgb(220, 38, 38)", styles
    assert styles["hollowMarkerFill"] != "rgb(220, 38, 38)", styles
    assert styles["darkStroke"] == "rgb(255, 255, 255)", styles
    assert styles["darkMarkerFill"] == "rgb(255, 255, 255)", styles

    page.evaluate("""() => {
      window.clickedNodes = [];
      document.addEventListener('lf-node-click', event => {
        window.clickedNodes.push({
          id: event.detail.id,
          targetId: event.target.id,
        });
      });
    }""")
    page.locator('#flow .pele-node[data-id="beta"]').click()
    assert page.evaluate("window.clickedNodes") == [{"id": "beta", "targetId": "flow"}]
