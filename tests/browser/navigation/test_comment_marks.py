"""Comment marks painted on the page, the cues that tie them to their thread cards, and
the notes that tell a screen reader of them."""

import io
import math
import re
import struct
from collections import Counter

import pytest
from interact_support import append_carried_log_record
from PIL import Image, ImageChops, ImageCms
from playwright.sync_api import expect
from render_cases_interaction import HOLD_MOTION, live_url
from render_cases_layout import MARK, page_at_rest, token_colour
from render_cases_navigation import (
    COMMENTED_LIST_PAGE,
    DIFF_PAGE,
    NOTED_PAGE,
    anchored_comment_box_quote,
    current_location_mark,
    mark_point,
    painted,
    pending_text,
    wait_current_location,
    wait_for_pending_mark,
)
from render_harness import (
    INLINE_PAGE,
    PANEL,
    accessible_details,
    comment_note,
    expect_comment_notes,
    leaf_page,
    open_page,
    post_event,
    select,
    selection_field,
    sending,
    stamp_page,
    told,
    write,
)

from browser.navigation import (
    color_cue_markup,
)
from browser.threads import thread_row
from leaf.log import event_log as events_model
from leaf.source.render_probes import rendered
from leaf_dev.example_data import named_source

pytestmark = pytest.mark.shifts_unsurveyed


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_color_cues_fade_to_the_live_surface(request, serve, engine):
    """Transient paint fades smoothly and returns to current hover or theme fill."""
    page = open_page(request.getfixturevalue(engine), serve(color_cue_markup()))
    page.emulate_media(reduced_motion="no-preference")
    page.evaluate("() => {" + HOLD_MOTION + "}")
    page.keyboard.press("m")
    expect(page.locator("#ask-first")).to_be_focused()
    page.keyboard.press("m")
    expect(page.locator("#ask-second")).to_be_focused()
    cue_target = page.locator('#views [aria-controls="second"] .lf-tab-name')
    colours = cue_target.evaluate(
        """async node => {
          const cue = node.getAnimations()[0];
          if (!cue) throw new Error('the gesture has no color cue');
          cue.pause();
          const duration = cue.effect.getComputedTiming().endTime;
          const colours = [];
          for (const fraction of [0, .25, .5, .75, .99]) {
            cue.currentTime = duration * fraction;
            await new Promise(requestAnimationFrame);
            colours.push(getComputedStyle(node).backgroundColor);
          }
          return colours;
        }"""
    )
    assert len(set(colours)) >= 4, colours
    page.emulate_media(color_scheme="dark")
    # Compared as painted: an engine can write the same colour in two forms, as
    # Firefox writes the cue's transparent end `color(srgb 0 0 0 / 0)` and the
    # transparent rest `rgba(0, 0, 0, 0)`.
    fills = cue_target.evaluate(
        """async node => {
          const context = document.createElement('canvas')
            .getContext('2d', {willReadFrequently: true});
          const painted = () => {
            context.clearRect(0, 0, 1, 1);
            context.fillStyle = getComputedStyle(node).backgroundColor;
            context.fillRect(0, 0, 1, 1);
            return [...context.getImageData(0, 0, 1, 1).data];
          };
          const cue = node.getAnimations()[0];
          cue.effect.updateTiming({fill: 'forwards'});
          cue.currentTime = cue.effect.getComputedTiming().endTime;
          await new Promise(requestAnimationFrame);
          const end = painted();
          cue.cancel();
          await new Promise(requestAnimationFrame);
          return {end, rest: painted()};
        }"""
    )
    assert fills["end"] == fills["rest"], fills


# A comment on the words of one line of the diff, whose syntax colours are elements of
# the widget's shadow tree.
DIFF_LINE_COMMENT = {
    "kind": "comment",
    "author": "user",
    "revision": 1,
    "text": "Why the address?",
    "anchor": {
        "element": "patch",
        "datum": '["gateway/limits.py","old",39]',
        "quote": "return request.remote_addr",
    },
}


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_highlight_paint_reaches_nested_syntax_in_the_widgets_theme(
    request, serve, engine
):
    """A comment's marks paint the syntax-coloured words of a shadow widget with the
    palette set on its host: the elements holding the words, in the widget's shadow
    tree, are the ones the marks' rules name, and they read the host's tokens."""
    page = open_page(
        request.getfixturevalue(engine), serve(DIFF_PAGE, events=[DIFF_LINE_COMMENT])
    )
    page.wait_for_function("() => (CSS.highlights.get('lf-mark')?.size ?? 0) > 0")
    widget = page.locator("#patch")
    row = widget.locator("[data-line]").filter(has_text="return request.remote_addr")
    expect(row).to_have_count(1)
    row.scroll_into_view_if_needed()
    widget.evaluate("""host => {
      host.style.setProperty('--lf-mark', 'light-dark(rgb(250, 160, 180), rgb(90, 50, 120))');
    }""")
    backgrounds = []
    for scheme in ("light", "dark"):
        page.emulate_media(color_scheme=scheme)
        paint = row.evaluate("""row => {
          const names = ['lf-mark', 'lf-mark-hover', 'lf-mark-here', 'lf-pending'];
          // The syntax-coloured element holding the comment's last word.
          const words = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
          let word = words.nextNode();
          while (!word.data.includes('remote_addr')) word = words.nextNode();
          const token = word.parentElement;
          const read = (node, name) => {
            const style = getComputedStyle(node, `::highlight(${name})`);
            return {background: style.backgroundColor, color: style.color};
          };
          // The theme's inks as a colour of the token's own would compute them there.
          const ink = (property) => {
            const probe = row.appendChild(document.createElement('span'));
            probe.style.color = `var(${property})`;
            const colour = getComputedStyle(probe).color;
            probe.remove();
            return colour;
          };
          return {
            inks: {comment: ink('--lf-mark-ink-text')},
            ...Object.fromEntries(names.map(name => [name, read(token, name)])),
          };
        }""")
        inks = paint.pop("inks")
        for name, style in paint.items():
            assert style["background"] != "rgba(0, 0, 0, 0)", (scheme, name, style)
        # The highlights that set the marked words' ink reach the token, in place of its
        # syntax colour, a draft's in the comment's ink as a posted comment's; hover and
        # the open thread paint under the mark and leave the ink to it.
        assert paint["lf-mark"]["color"] == inks["comment"], (scheme, inks, paint)
        assert paint["lf-pending"]["color"] == inks["comment"], (scheme, inks, paint)
        backgrounds.append(paint["lf-mark"]["background"])
        marked = Image.open(io.BytesIO(row.screenshot())).convert("RGB")
        page.evaluate("""() => {
          window.lfTestMark = CSS.highlights.get('lf-mark');
          CSS.highlights.delete('lf-mark');
        }""")
        quiet = Image.open(io.BytesIO(row.screenshot())).convert("RGB")
        page.evaluate("CSS.highlights.set('lf-mark', window.lfTestMark)")
        assert ImageChops.difference(quiet, marked).getbbox(), (
            f"{engine} painted no highlight over nested syntax in {scheme}"
        )
    assert backgrounds == ["rgb(250, 160, 180)", "rgb(90, 50, 120)"]


# A passage for each state a mark on words takes, and one nobody has said anything about.
# Each state's words lie in one text node, the comment's inside a link.
MARKED_PAGE = leaf_page(
    "marked",
    """
<h1 id="t">Marked</h1>
<p id="said">A line of prose with <a href="#t">a link someone commented on</a> in it.</p>
<p id="aimed">A line of prose the pointer comes to rest on.</p>
<p id="stood">A line of prose whose thread the user opens.</p>
<p id="drafted">A line of prose the user starts a comment on and then stops.</p>
<p id="quiet">A line of prose nobody has said anything about.</p>
""",
)
PASSAGES = {
    "mark": ("said", "a link someone commented on"),
    "pointed at": ("aimed", "the pointer comes to rest on"),
    "open thread": ("stood", "whose thread the user opens"),
    "draft": ("drafted", "the user starts a comment on"),
    "unmarked": ("quiet", "nobody has said anything about"),
}
# A passage's words, the box they draw scrolled to the window's middle, clear of the
# floating panel, and their element's colour.
WORDS_BOX = """([id, words]) => {
  const walker = document.createTreeWalker(document.getElementById(id), NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (!node.data.includes(words)) node = walker.nextNode();
  node.parentElement.scrollIntoView({block: 'center', behavior: 'instant'});
  const range = new Range();
  range.setStart(node, node.data.indexOf(words));
  range.setEnd(node, node.data.indexOf(words) + words.length);
  const b = range.getBoundingClientRect();
  return {box: {x: Math.round(b.x), y: Math.round(b.y),
                width: Math.round(b.width), height: Math.round(b.height)},
          own: getComputedStyle(node.parentElement).color.match(/\\d+/g).slice(0, 3)
            .map(Number)};
}"""
# About the least difference between two colours the eye tells apart, in CIELAB.
SEEN_APART = 2.3
_TO_LAB = ImageCms.buildTransform(
    ImageCms.createProfile("sRGB"), ImageCms.createProfile("LAB"), "RGB", "LAB"
)


def _apart(one, other):
    """How far apart two sRGB colours look: their distance in CIELAB, whose 8-bit form
    holds L as an unsigned byte over 0–100 and a and b as signed bytes."""
    lab = ImageCms.applyTransform(
        Image.frombytes("RGB", (2, 1), bytes([*one, *other])), _TO_LAB
    )
    assert lab is not None
    l1, a1, b1, l2, a2, b2 = struct.unpack("BbbBbb", lab.tobytes())
    return math.hypot((l1 - l2) * 100 / 255, a1 - a2, b1 - b2)


def _contrast(one, other):
    """WCAG's contrast ratio between two sRGB colours."""

    def luminance(colour):
        linear = [
            v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
            for v in (channel / 255 for channel in colour)
        ]
        return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]

    light, dark = sorted((luminance(one), luminance(other)), reverse=True)
    return (light + 0.05) / (dark + 0.05)


def _drawn(page, passage):
    """The ground behind a passage's words and the ink of their glyphs, as drawn, and
    the colour the page gives those words: the commonest colour in the words' box, the
    commonest of the pixels farthest from it, which are the cores of the strokes, and
    their element's computed colour."""
    words = page.evaluate(WORDS_BOX, list(passage))
    box = words["box"]
    shot = Image.open(io.BytesIO(page.screenshot(clip=box))).convert("RGB")
    raw = shot.tobytes()
    counts = Counter(tuple(raw[i : i + 3]) for i in range(0, len(raw), 3))
    ground = counts.most_common(1)[0][0]
    far = {colour: math.dist(colour, ground) for colour in counts}
    top = max(far.values())
    ink = max((n, c) for c, n in counts.items() if far[c] >= 0.85 * top)[1]
    return ground, ink, tuple(words["own"])


def _point_at(page, passage):
    box = page.evaluate(WORDS_BOX, list(passage))["box"]
    return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2


def _comment_on(passage, **fields):
    """The user's comment on a passage's words."""
    section, quote = passage
    return {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "anchor": {"element": section, "quote": quote},
        **fields,
    }


# A light page holding a panel with a scheme of its own, drawn in the paper and ink a
# page in that scheme wears, and the same words commented on, on the page and in the
# panel.
SCHEMED_PAGE = leaf_page(
    "schemed",
    """
<h1 id="t">Schemed</h1>
<p id="on-page">Words on the page that someone commented on in the middle of a line.</p>
<section class="dark-panel">
<p id="in-panel">Words in the panel that someone commented on in the middle of a line.</p>
</section>
""",
    head="""<style>
.dark-panel { color-scheme: dark; background: var(--lf-paper); color: var(--lf-ink); }
</style>""",
)
SCHEMED_PASSAGES = {
    where: (where, "someone commented on") for where in ("on-page", "in-panel")
}


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_words_marked_in_a_dark_panel_wear_a_dark_pages_marks(request, serve, engine):
    """Words marked in a region with a `color-scheme` of its own, here a dark panel on a
    light page, wear the marks a page in that scheme gives them. In the light page's
    violet they would sink into the panel's dark ground. Read from screenshots, since
    Chromium has painted a highlight in another scheme than its computed style says
    (browser/browser-support.md, "A highlight's `light-dark()` colour in a dark
    region")."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            SCHEMED_PAGE,
            events=[
                _comment_on(passage, id=f"c-{where}", text="Why these words?")
                for where, passage in SCHEMED_PASSAGES.items()
            ],
        ),
    )
    page.wait_for_function("() => (CSS.highlights.get('lf-mark')?.size ?? 0) === 2")
    page.emulate_media(color_scheme="light")
    in_panel = _drawn(page, SCHEMED_PASSAGES["in-panel"])
    page.emulate_media(color_scheme="dark")
    on_dark_page = _drawn(page, SCHEMED_PASSAGES["on-page"])
    for part, panel, dark in zip(
        ("ground", "ink"), in_panel[:2], on_dark_page[:2], strict=True
    ):
        assert _apart(panel, dark) < SEEN_APART, (
            f"words marked in the dark panel of a light page wear a {part} of {panel},"
            f" where a dark page's marked words wear {dark}"
        )


# A comment on a link, a comment on a keyword in a plain boxed code block, and a
# comment on a string in a text document, whose syntax colours are highlights of their
# own (`lf-syntax-*` for plain code blocks, `lf-token-*` for text documents). The
# document's first string stands far below the first screen so `lf-token-syn-string`
# registers after the marks are painted. Unmarked tokens of each kind wear the colours
# the marked ones owe.
_STEPS = "\n".join(
    [f"step_{n} = advance(step_{n - 1}, {n})" for n in range(1, 400)]
    + ['message = "resend now"', 'fallback = "retry later"']
)
OWN_COLOURS_PAGE = leaf_page(
    "own colours",
    f"""
<h1 id="t">Own colours</h1>
<p id="said">A line of prose with <a href="#t">a link someone commented on</a> in it.</p>
<pre id="snippet"><code class="language-python">def send():
    return True
    yield False
</code></pre>
<lf-text-document id="doc" label="steps.py"><pre><code class="language-python">{_STEPS}</code></pre></lf-text-document>
""",
)
OWN_COLOURS = {
    "link": PASSAGES["mark"],
    "keyword": ("snippet", "return"),
    "string": ("doc", '"resend now"'),
}
UNMARKED_KEYWORD = ("snippet", "yield")
UNMARKED_STRING = ("doc", '"retry later"')


def test_anchored_comment_box_marks_the_passage_instead_of_quoting_it(browser, serve):
    """The passage stays visible while its comment is written. Focus moves into the
    anchored comment box the moment it opens, which drops the browser's own selection, so the
    runtime paints the anchor itself, and repaints it after every pass that redraws
    the posted threads' marks around it — otherwise a comment arriving mid-sentence
    would leave the user's passage stranded across stale text nodes. It comes down
    with the box, and the whole time it never touches the document.

    And because the mark says which passage the box is on, the box doesn't say it too:
    the quote inside it stays out of sight while the page is marking the passage."""
    url = serve(INLINE_PAGE)
    page = open_page(browser, url)

    page.locator("#p").click(
        click_count=3
    )  # a real selection, spanning the inline tags
    page.keyboard.press("c")
    page.locator(".lf-response-control").click()
    page.wait_for_function(
        "() => document.querySelector('.lf-anchored-comment-box-draft').hasAttribute('data-lf-open')"
    )

    passage = " ".join(page.locator("#p").inner_text().split())
    quote = anchored_comment_box_quote(page)
    assert pending_text(page) == passage, (
        f"the page marks {pending_text(page)!r}, but the anchored comment box is anchored to {quote['text']!r}"
    )
    assert not quote["shown"], (
        f"the passage is marked on the page and the anchored comment box prints it as well: {quote['text']!r}"
    )
    # Out of sight, not gone: it is what the box's description resolves to, and a screen
    # reader hears nothing from a painted mark.
    assert quote["text"] == f"“{passage}”", (
        f"the anchored comment box's description of its passage says {quote['text']!r}"
    )
    assert (
        page.evaluate(
            "() => document.querySelector('.lf-anchored-comment-box-draft leaf-text').getAttribute('aria-describedby')"
        )
        == "lf-anchored-comment-box-quote"
    ), "nothing announces what the box is anchored to"
    # Carrying that description costs the node an id, which is what makes it the one piece
    # of injected chrome that could answer "which section of the document is this in" with
    # itself. The reading position rides on that answer, so a reload would scroll to the
    # comment box instead of to the page.
    assert (
        page.evaluate(
            "() => document.getElementById('lf-anchored-comment-box-quote')"
            ".closest('[id]:not(.lf-ui)')?.id ?? null"
        )
        is None
    ), (
        "the anchored comment box's own quote offers itself as a landmark in the document"
    )

    # A comment landing from elsewhere re-runs the anchor pass, which splits the text
    # nodes the painted range is pinned to. The user is mid-sentence; their passage
    # can neither blink out nor come back covering the wrong words.
    post_event(
        page,
        url.rsplit("/versions/", 1)[0] + "/api/event",
        data={
            "kind": "comment",
            "revision": 1,
            "text": "arriving mid-sentence",
            "anchor": {"element": "p", "quote": "bold text"},
        },
    )
    page.wait_for_function("() => (CSS.highlights.get('lf-mark')?.size ?? 0) > 0")
    assert pending_text(page) == passage, (
        "a poll landing while the anchored comment box is open disturbed the passage"
    )

    page.keyboard.press("Escape")
    assert pending_text(page) == "", "the highlight outlived its anchored comment box"

    # A selection across two options crosses their passage fence, so the anchored comment box
    # shows its detached quote. The widget's own control is not part of that quote.
    chrome = page.locator("#opts .lf-pick").first.text_content().strip()
    assert chrome, "this assertion needs the widget to have rendered chrome inside it"
    page.evaluate("""() => {
        const r = document.createRange();
        r.selectNodeContents(document.querySelector('#opts'));
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        document.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}));
    }""")
    selection_field(page).click()
    page.locator(".lf-response-control").click()
    quote = anchored_comment_box_quote(page)
    assert quote["shown"], "a selection across option cells cannot paint one passage"
    assert "Keep the store" in quote["text"]
    assert "Signed tokens" in quote["text"]
    assert chrome not in quote["text"], (
        f"the detached quote included the widget's own {chrome!r} control"
    )
    assert pending_text(page) == ""
    page.keyboard.press("Escape")

    # A diagram has no text to quote, so its anchor is the element and its mark is an
    # outline. That one the anchor pass really does take down, so it has to be redrawn.
    page.locator("#fig svg").click(modifiers=["Alt"])
    page.locator(".lf-response-control").click()
    page.locator("#fig[data-lf-mark~=pending]").wait_for()
    assert not anchored_comment_box_quote(page)["shown"], (
        "the outline is on the figure and the anchored comment box names its section as well"
    )
    post_event(
        page,
        url.rsplit("/versions/", 1)[0] + "/api/event",
        data={"kind": "comment", "revision": 1, "text": "and another"},
    )
    told(page)
    assert page.locator("#fig[data-lf-mark~=pending]").count() == 1, (
        "a poll landing while the anchored comment box is open dropped the outline"
    )

    page.keyboard.press("Escape")
    assert page.locator("#fig[data-lf-mark~=pending]").count() == 0, (
        "the mark outlived its anchored comment box"
    )

    # A drag across the caption remains a native selection, so the anchored comment box carries the
    # caption's words rather than the enclosing figure's element anchor.
    cap = page.locator("#fig figcaption").bounding_box()
    y = cap["y"] + cap["height"] / 2
    select(page, (cap["x"] + 2, y), (cap["x"] + cap["width"] - 2, y))
    page.locator(".lf-response-control").click()
    wait_for_pending_mark(page)
    assert "sample" in pending_text(page), (
        "the visual containing the drag replaced its selected passage"
    )
    assert page.locator("#fig[data-lf-mark~=pending]").count() == 0, (
        "the figure got the element mark over a live selection"
    )
    page.keyboard.press("Escape")


@pytest.mark.parametrize(
    "reply_paragraphs",
    # Either side of the card's fit, and a reply that does not fit at all.
    [0, 10, 18],
    ids=["short", "near-fit", "long"],
)
def test_pressing_a_page_mark_stands_in_the_thread_it_opens(
    browser, serve, reply_paragraphs
):
    """Pointer and keyboard arrival open one compact thread card. Enter or c
    enters its reply, and Escape returns through each layer. The Page Map fallback
    remains live at the same time: declaration order cannot move it ahead of the causal
    frame. The page mark follows both focus modes. A long reply needs no other landing
    than the card's."""
    url = serve(
        INLINE_PAGE, anchored=[("p", "bold text"), ("p2", "neighbouring block")]
    )
    if reply_paragraphs:
        root = next(
            event["id"]
            for event in events_model.read_events(serve.page_dir)
            if event["kind"] == "comment"
        )
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "agent",
                "parent": root,
                "revision": 1,
                "text": "\n\n".join(
                    f"Consideration {i}: the response needs room for its explanation."
                    for i in range(reply_paragraphs)
                ),
            },
        )
    page = open_page(browser, url)
    page.emulate_media(reduced_motion="reduce")
    first_id, second_id = (
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    )
    thread = page.locator(
        f'.lf-margin-preview .lf-page-thread[data-lf-thread="{first_id}"]'
    )
    second = page.locator(
        f'.lf-margin-preview .lf-page-thread[data-lf-thread="{second_id}"]'
    )
    reply = thread.locator("leaf-text")

    page.mouse.click(*mark_point(page, "lf-mark"))
    expect(page.locator(".lf-margin-preview")).to_be_visible()
    expect(page.locator(PANEL)).not_to_have_attribute("data-lf-open", re.compile("."))

    # In its reply, and on the thread once Escape stands the user there.
    expect(reply).to_be_focused()
    expect(reply).to_be_visible()
    wait_current_location(page, "bold text")
    page.keyboard.press("Escape")
    expect(thread).to_be_focused()
    page.keyboard.press("Enter")
    expect(reply).to_be_focused()
    expect(reply).to_be_visible()
    page.keyboard.type("t")
    expect(reply).to_have_js_property("value", "t")
    expect(reply).to_be_focused()
    page.keyboard.press("Escape")
    expect(thread).to_be_focused()
    page.keyboard.press("Escape")  # the card, in one press
    expect(page.locator(".lf-margin-preview")).to_be_hidden()
    comment_note(page, "#p").press("Enter")
    expect(thread).to_be_focused()
    # The note reopened this view without a navigation step, so the Page Map rung is the way out.
    # A sequence armed afterward is an inner interaction; Escape cancels it first.
    page.keyboard.press("g")
    expect(page.locator("body")).to_have_attribute("data-lf-go-to-active", "")
    page.keyboard.press("Escape")
    expect(thread).to_be_focused()
    expect(page.locator(".lf-margin-preview")).to_be_visible()
    page.keyboard.press("c")
    expect(reply).to_be_focused()
    page.keyboard.press("Escape")
    expect(thread).to_be_focused()
    expect(page.locator(".lf-margin-preview")).to_be_visible()
    page.keyboard.press("Escape")  # the card, in one press
    expect(page.locator(".lf-margin-preview")).to_be_hidden()
    comment_note(page, "#p").press("Enter")
    expect(thread).to_be_focused()
    page.keyboard.press("t")
    expect(second).to_be_focused()
    wait_current_location(page, "neighbouring block")
    page.keyboard.press("Enter")
    expect(second.locator("leaf-text")).to_be_focused()
    page.keyboard.press("Escape")
    expect(second).to_be_focused()
    expect(page.locator(".lf-margin-preview")).to_be_visible()
    page.keyboard.press("Escape")  # the card, in one press
    expect(page.locator(".lf-margin-preview")).to_be_hidden()
    # Enter the known source before testing the directional walk. After Escape,
    # that walk starts from the visible passage rather than a saved card cursor.
    comment_note(page, "#p").press("Enter")
    expect(thread).to_be_focused()
    page.keyboard.press("t")
    expect(second).to_be_focused()
    page.keyboard.press("Shift+t")
    expect(thread).to_be_focused()
    page.keyboard.press("Enter")
    expect(reply).to_be_focused()
    expect(reply).to_be_visible()


def test_the_page_marks_the_comment_the_user_is_located_in(browser, serve):
    """A user sent from a comment to its passage lands among every other mark on the
    page, all of them painted alike. The page says which one they asked for too: the
    thread holding the focus paints its own passage apart from the rest for as long as
    the user remains in that thread.

    Read off the focus rather than off the travel, so it answers where the user *is*.
    The walk moves it, a reply box keeps it — being located in a comment keeps that location
    while writing back — and leaving the thread takes it down, rather than leaving a
    page wearing "you are here" about a comment nobody is in."""
    url = serve(INLINE_PAGE)
    page = open_page(browser, url)
    api = url.rsplit("/versions/", 1)[0] + "/api/event"
    for anchor, text in (
        ({"element": "p", "quote": "bold text"}, "on the first"),
        ({"element": "p2", "quote": "neighbouring block"}, "on the second"),
        ({"element": "fig"}, "on the figure"),
    ):
        post_event(
            page,
            api,
            data={"kind": "comment", "revision": 1, "text": text, "anchor": anchor},
        )
    roots = [
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    page.wait_for_function("() => (CSS.highlights.get('lf-mark')?.size ?? 0) >= 2")
    page.locator('[data-lf-margin-for="fig"]').wait_for()

    assert current_location_mark(page) == {
        "text": "",
        "elements": [],
    }, "a page nobody has opened a comment on is already saying the user is in one"

    page.keyboard.press("t")
    wait_current_location(page, "bold text")

    # The four readings of a marked passage have to stay in this order, or one of them
    # stops being visible where they overlap: the hover's wash, the current comment's
    # deeper wash, the posted mark over both with its ink, and above all three the draft
    # the user is writing. Asked with the pointer actually resting on the
    # current-location mark, because that is the overlap the order exists for and
    # because nothing registers the hover until a mouse has been over a passage. A
    # higher highlight supplies only the properties it states, so this is what lets one
    # mark say "clickable" and "you are here" at once, in the posted mark's ink.
    # Opening the inline card moves the document to the passage; settle it before
    # reading pointer geometry.
    page_at_rest(page)
    page.mouse.move(*mark_point(page, "lf-mark-here"))
    page.wait_for_function("() => (CSS.highlights.get('lf-mark-hover')?.size ?? 0) > 0")
    ranks = page.evaluate(
        """() => ['lf-mark-hover', 'lf-mark-here', 'lf-mark', 'lf-pending']
            .map(n => CSS.highlights.get(n)?.priority ?? null)"""
    )
    assert all(r is not None for r in ranks) and ranks == sorted(set(ranks)), (
        f"the marks' paint order is not strictly increasing: {ranks}"
    )
    assert current_location_mark(page)["text"] == "bold text", (
        "the pointer resting on the current-location mark took its own ink away"
    )

    page.keyboard.press("t")
    wait_current_location(page, "neighbouring block")

    # A passage with no words to paint says the same thing with the outline it already
    # wears, so the two kinds of anchor answer one question and not two.
    page.keyboard.press("t")
    wait_current_location(page, "", ["fig"])
    # Past the last comment the walk comes round to the first, and back again.
    first = page.locator(
        f'.lf-margin-preview .lf-page-thread[data-lf-thread="{roots[0]}"]'
    )
    page.keyboard.press("t")
    expect(first).to_be_focused()
    wait_current_location(page, "bold text")
    page.keyboard.press("Shift+t")
    expect(
        page.locator(f'.lf-margin-preview .lf-page-thread[data-lf-thread="{roots[2]}"]')
    ).to_be_focused()
    wait_current_location(page, "", ["fig"])
    page.keyboard.press("Shift+t")
    wait_current_location(page, "neighbouring block")
    page.keyboard.press("Shift+t")
    expect(first).to_be_focused()
    wait_current_location(page, "bold text")

    # Located in a comment while writing back to it is still located in it: the reply
    # box is inside the thread, and knowing which passage it is on is worth most there.
    first.locator("leaf-text").focus()
    wait_current_location(page, "bold text")

    # And leaving the thread takes it down. A mark that outlived the user's attention
    # would be a page insisting on a comment nobody is in.
    page.evaluate("() => document.activeElement.blur()")
    wait_current_location(page, "")
    assert painted(page, "lf-mark") != "", (
        "the posted marks went down with the current one"
    )


def test_the_mark_ramp_ranks_posted_pointed_and_current_location(browser, serve):
    """Three things a mark can be — posted, indicated, stood in — are three steps of one
    wash, ranked apart from the page's own ground, so a hand resting where it just
    clicked never lights the two alike."""
    url = serve(INLINE_PAGE)
    page = open_page(browser, url)
    api = url.rsplit("/versions/", 1)[0] + "/api/event"
    post_event(
        page,
        api,
        data={
            "kind": "comment",
            "revision": 1,
            "text": "on the first",
            "anchor": {"element": "p", "quote": "bold text"},
        },
    )
    page.wait_for_function("() => (CSS.highlights.get('lf-mark')?.size ?? 0) >= 1")

    # Measured as composited pixels rather than as declarations, because a rule full of
    # var() and color-mix reads back non-empty whatever it resolves to, and two alphas of
    # one hue is exactly the pair a string comparison calls different and the eye does
    # not. So the wash is painted over the page's own ground and the result compared in
    # Lab: ordering by distance from that ground, which holds in both colour schemes
    # because the wash is darker than the page in one and lighter in the other, and a
    # floor under each step, because ordering alone passes a middle set one alpha unit
    # from its neighbour. The floor is 4, against a just noticeable difference near 2.3
    # and the palette's own 6.4 and 6.5 in light, 7.4 and 7.2 in dark.
    ramp = page.evaluate("""() => {
        const declared = (name) =>
            getComputedStyle(document.querySelector('#p strong'), `::highlight(${name})`)
                .backgroundColor;
        const paper = getComputedStyle(document.body).backgroundColor;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext('2d', {willReadFrequently: true});
        const over = (css) => {
            ctx.fillStyle = paper; ctx.fillRect(0, 0, 1, 1);
            if (css !== null) { ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1); }
            return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
        };
        const lab = (px) => {
            const [r, g, b] = px.map(v => {
                const c = v / 255;
                return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
            });
            const f = (t) => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
            const x = f((r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047);
            const y = f(r * 0.2126 + g * 0.7152 + b * 0.0722);
            const z = f((r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883);
            return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
        };
        const de = (a, b) => Math.hypot(...lab(a).map((v, i) => v - lab(b)[i]));
        const ground = over(null);
        const steps = {};
        for (const [step, name] of [['posted', 'lf-mark'], ['pointed', 'lf-mark-hover'],
                                    ['currentLocation', 'lf-mark-here']]) {
            steps[step] = over(declared(name));
        }
        return {
            fromGround: Object.fromEntries(
                Object.entries(steps).map(([k, v]) => [k, +de(v, ground).toFixed(2)])),
            apart: {
                'posted→pointed': +de(steps.posted, steps.pointed).toFixed(2),
                'pointed→current-location': +de(steps.pointed, steps.currentLocation).toFixed(2),
            },
        };
    }""")
    order = ramp["fromGround"]
    assert order["posted"] < order["pointed"] < order["currentLocation"], (
        "the three things a mark can be are not three steps away from the page's own"
        f" ground, so the wash does not rank them: {order}"
    )
    assert min(ramp["apart"].values()) >= 4, (
        "two steps of the mark ramp are too close for a user to tell apart without one"
        f" of the other beside it: {ramp['apart']}"
    )


def test_a_commented_block_says_so_to_a_screen_user(browser, serve):
    """A mark is painted, not wrapped, so it builds no accessibility node and a passage
    carrying a comment reads exactly like one that doesn't. So each commented block names
    a note as its details, ARIA's relation for an annotation: a button in the chrome
    saying how many comments the block carries, counting up per block, riding in on a
    sent comment's round trip, and leaving with its thread. The note is the runtime's, so
    it stays out of the document: out of a selection, out of the next quote, and out of
    the mutations a screen reader rebuilds its buffer on."""
    url = serve(NOTED_PAGE)
    d = serve.page_dir

    def comment(anchor, text):
        return append_carried_log_record(
            d,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": text,
                "anchor": anchor,
            },
        )["id"]

    c1 = comment({"quote": "first passage"}, "Sharpen this.")
    c2 = comment({"quote": "two separate remarks"}, "Second thought.")
    comment({"element": "fig"}, "The figure too.")
    page = open_page(browser, url)
    page.wait_for_function("() => (CSS.highlights.get('lf-mark')?.size ?? 0) > 0")
    # Two threads on one block count up, and leave one note rather than two.
    expect_comment_notes(page, "#p1", 1)
    # The block is named by its words, cut short as every chrome name is.
    named = "2 comments on § paragraph · The first passage under discussion, with words enough for…"
    assert accessible_details(page, "#p1") == [named], (
        "a screen reader reading the block is told nothing about the comments on it"
    )
    note = comment_note(page, "#p1")
    # Hidden means hidden from the eye, not the tree.
    assert note.evaluate(
        "el => { const r = el.getBoundingClientRect(); return r.width <= 1 && r.height <= 1; }"
    ), "the resting note is painting on screen"
    assert note.evaluate("el => getComputedStyle(el).opacity") == "0"
    assert note.evaluate("el => el.tabIndex") == -1, (
        "the note is a Tab stop in the chrome, after the whole page"
    )
    page.evaluate("""() => {
        window.__lfNote = document.getElementById('p1').ariaDetailsElements[0];
    }""")
    inline1 = page.locator(f'.lf-margin-preview .lf-page-thread[data-lf-thread="{c1}"]')
    inline2 = page.locator(f'.lf-margin-preview .lf-page-thread[data-lf-thread="{c2}"]')
    expect(note).to_have_role("button")
    # Focused with the keyboard's modality, as a screen reader moving to it focuses it,
    # the note shows nothing of its own: its block wears the focus ring, in view. The
    # note enters the first thread, and the walk goes on from there.
    page.locator("#p1").evaluate("p => { p.style.marginTop = '150vh'; }")
    page.keyboard.press("Tab")
    note.focus()
    expect(note).to_be_focused()
    assert note.evaluate("el => getComputedStyle(el).opacity") == "0"
    expect(page.locator("#p1")).to_be_in_viewport()
    expect(page.locator("[data-lf-proxied]")).to_have_count(1)
    assert _ring_round(page, "#p1")
    page.locator("#p1").evaluate(
        "p => { p.style.marginTop = ''; scrollTo({top: 0, behavior: 'instant'}); }"
    )
    note.press("Enter")
    expect(inline1).to_be_focused()
    expect(page.locator(PANEL)).not_to_have_attribute("data-lf-open", re.compile("."))
    page.keyboard.press("t")
    expect(inline2).to_be_focused()

    # Once the first thread resolves, the same control enters the next one.
    append_carried_log_record(d, {"kind": "resolve", "author": "user", "thread": c1})
    note.focus()
    told(page)
    expect(note).to_have_text("1 comment")
    expect(note).to_be_focused()
    assert page.evaluate("""() =>
        window.__lfNote === document.getElementById('p1').ariaDetailsElements[0]
    """), "a count change replaced the note"
    note.press("Enter")
    expect(inline2).to_be_focused()
    # An element anchor has no text to paint, and the element it names carries the note.
    assert any(
        detail.startswith("1 comment on § figure")
        for detail in accessible_details(page, "#fig")
    ), "the figure's comment note is missing from its accessible details"

    # A pass that finds nothing to change must change nothing: a screen reader rebuilds
    # its buffer on every mutation, and this pass runs on every poll. A comment on no
    # passage at all is what proves a pass ran without touching the block's count. The
    # Enter's own repaint, which takes the margin's trace off the block the note stands
    # for, lands first.
    rendered(page)
    page.evaluate("""() => {
        window.__churn = 0;
        new MutationObserver(rs => (window.__churn += rs.length))
            .observe(document.getElementById('p1'), {childList: true,
                     characterData: true, attributes: true, subtree: true});
    }""")
    comment({}, "On the page as a whole.")
    told(page)
    assert page.evaluate("() => window.__churn") == 0, (
        "a poll that changed nothing still rewrote the block, so a screen reader re-reads it"
    )

    # The note belongs to the runtime, not the document: a user dragging across the
    # block neither copies it nor quotes it.
    page.locator("#p1").click(click_count=3)
    assert "comment" not in page.evaluate("() => getSelection().toString()"), (
        "the note came along in the user's own selection"
    )
    page.locator(".lf-response-control").click()
    assert "comment" not in anchored_comment_box_quote(page)["text"], (
        "the note came along in the quote the comment would store"
    )
    page.keyboard.press("Escape")

    # The gesture's own comment reaches the note once the send's round trip lands.
    box = page.locator("#p2").bounding_box()
    y = box["y"] + box["height"] / 2
    select(page, (box["x"] + 2, y), (box["x"] + box["width"] - 2, y))
    page.locator(".lf-response-control").click()
    page.wait_for_function(
        "() => document.querySelector('.lf-anchored-comment-box-draft').hasAttribute('data-lf-open')"
    )
    write(page.locator(".lf-anchored-comment-box-draft leaf-text"), "Too short.")
    with sending(page, "the comment on the second passage"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect_comment_notes(page, "#p2", 1)
    c4 = [e for e in events_model.read_events(d) if e.get("kind") == "comment"][-1][
        "id"
    ]

    # A resolved thread takes its note with it, and gives the block back its own
    # attributes: the pass owns what it wrote.
    append_carried_log_record(d, {"kind": "resolve", "author": "user", "thread": c4})
    told(page)
    expect_comment_notes(page, "#p2", 0)
    expect(page.locator("#p2")).not_to_have_attribute("aria-details", re.compile(".*"))
    assert accessible_details(page, "#p1")[0].startswith("1 comment on ")

    # A passage crossing two blocks says so in both: a user landing on either block
    # hears about the comment, the way the paint reaches both.
    comment({"quote": "to land in it. A short second"}, "Crosses the boundary.")
    told(page)
    expect_comment_notes(page, "#p2", 1)
    assert accessible_details(page, "#p1")[0].startswith("2 comments on ")
    assert accessible_details(page, "#p2")[0].startswith("1 comment on ")


def _ring_round(page, selector):
    """Whether the element `selector` names wears the proxy ring (`data-lf-proxied`), which
    it draws whole round itself in the accent, outside its edge at its gap
    (surfaces.css)."""
    block = page.locator(selector)
    expect(block).to_have_attribute("data-lf-proxied", "")
    mark = block.evaluate(MARK)
    return (
        mark is not None
        and mark["style"] == "solid"
        and mark["width"] == 2
        and not mark["brackets"]
        and mark["offset"] > 0
        and mark["color"] == token_colour(page, "--lf-ok")
    )


def test_any_focus_on_a_note_rings_its_block_and_follows_it_redrawn(browser, serve):
    """A note takes no pointer, so only the keys or a screen reader reach it, and any
    focus on it rings its block: after a click on the page, where the browser counts a
    scripted focus as no keyboard focus, too. A block the page draws anew while the note
    keeps focus takes the ring with it."""
    url = serve(NOTED_PAGE)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Sharpen this.",
            "anchor": {"element": "p1"},
        },
    )
    page = open_page(browser, url)
    expect_comment_notes(page, "#p1", 1)
    page.locator("#p2").click()
    note = comment_note(page, "#p1")
    note.evaluate("note => note.focus()")
    expect(note).to_be_focused()
    assert not note.evaluate("note => note.matches(':focus-visible')")
    assert _ring_round(page, "#p1")
    # From the keys, the block also wears the trace of the card the note's thread
    # shows, in the comment's violet, which the ring's accent outranks. The Tab leaves the page: the ring comes off at the
    # blur, and the runtime reads the departure a task later (dom/focus.js,
    # `readDeparture`). Focus back on the note before that reading is no arrival, since
    # the user never left, so the refocus waits for a task queued after it.
    page.keyboard.press("Tab")
    expect(page.locator("#p1")).not_to_have_attribute("data-lf-proxied", "")
    page.evaluate("() => new Promise((r) => setTimeout(r))")
    note.focus()
    expect(page.locator("#p1")).to_have_attribute("data-lf-traced", "comment")
    assert _ring_round(page, "#p1")

    # The copy leaves the ring's class behind, so the ring on it is the runtime's doing.
    page.locator("#p1").evaluate(
        "p => { const copy = p.cloneNode(true); copy.dataset.redrawn = '';"
        " copy.removeAttribute('data-lf-proxied'); p.replaceWith(copy); }"
    )
    rendered(page)
    assert note.evaluate(
        "note => document.getElementById('p1').ariaDetailsElements?.includes(note)"
    )
    expect(note).to_be_focused()
    assert _ring_round(page, "#p1[data-redrawn]")


def test_notes_of_one_passage_across_two_blocks_each_follow_their_block_redrawn(
    browser, serve
):
    """A passage across two blocks gives each its note, both entering the same thread.
    When the page draws both blocks anew in one task, each note goes to its own block's
    copy: none is left on the shelf named by nothing, and the user on the first block's
    note stays on it, ringed round the first block's copy."""
    url = serve(NOTED_PAGE)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Crosses the boundary.",
            "anchor": {"quote": "to land in it. A short second"},
        },
    )
    page = open_page(browser, url)
    expect_comment_notes(page, "#p1", 1)
    expect_comment_notes(page, "#p2", 1)
    note = comment_note(page, "#p1")
    note.evaluate("note => { window.__lfNote = note; note.focus(); }")
    page.evaluate(
        """() => {
          for (const id of ["p1", "p2"]) {
            const block = document.getElementById(id);
            const copy = block.cloneNode(true);
            copy.dataset.redrawn = "";
            // Left behind, so the ring on the copy is the runtime's doing.
            copy.removeAttribute("data-lf-proxied");
            block.replaceWith(copy);
          }
        }"""
    )
    rendered(page)
    assert page.evaluate(
        """() => [...document.querySelectorAll('.lf-mark-note')].map((note) =>
          [...document.querySelectorAll('[aria-details]')].filter(
            (block) => block.isConnected && block.ariaDetailsElements?.includes(note),
          ).map((block) => block.id),
        )"""
    ) == [["p1"], ["p2"]]
    assert page.evaluate(
        """() => document.activeElement === window.__lfNote &&
          document.getElementById('p1').ariaDetailsElements.includes(window.__lfNote)"""
    )
    assert _ring_round(page, "#p1[data-redrawn]")


def test_a_note_follows_its_words_into_another_block_while_their_first_stays(
    browser, serve
):
    """A script that moves a commented passage's words into another block, leaving the
    block they stood in on the page, takes the note with them: the block that now holds
    the words names it, and the block they left names none."""
    url = serve(NOTED_PAGE)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Moves on.",
            "anchor": {"quote": "to land in it."},
        },
    )
    page = open_page(browser, url)
    expect_comment_notes(page, "#p1", 1)
    page.evaluate(
        """() => {
          const text = document.getElementById('p1').firstChild;
          const moved = text.splitText(text.data.indexOf('to land in it.'));
          document.getElementById('p2').append(moved);
        }"""
    )
    rendered(page)
    assert page.evaluate(
        """() => [...document.querySelectorAll('.lf-mark-note')].map((note) =>
          [...document.querySelectorAll('[aria-details]')].filter(
            (block) => block.isConnected && block.ariaDetailsElements?.includes(note),
          ).map((block) => block.id),
        )"""
    ) == [["p2"]]


def test_a_focused_note_rings_its_block_where_the_page_draws_its_own_annotations(
    browser, serve
):
    """The ring a focused note draws round its block is the chrome's own (readings/target-paint.js),
    not the annotation overlay's, so a page that presents its own annotations, which loads
    no overlay, still shows a sighted screen reader user where they are."""
    url = serve(NOTED_PAGE.replace("<body>", '<body data-annotations="page">', 1))
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Sharpen this.",
            "anchor": {"element": "p1"},
        },
    )
    page = open_page(browser, url)
    expect_comment_notes(page, "#p1", 1)
    note = comment_note(page, "#p1")
    page.keyboard.press("Tab")
    note.focus()
    expect(note).to_be_focused()
    assert _ring_round(page, "#p1")
    # Leaving the note takes its ring down.
    note.evaluate("note => note.blur()")
    expect(page.locator("[data-lf-proxied]")).to_have_count(0)


def test_a_revision_keeps_a_block_naming_its_comment_note(browser, serve):
    """A revision that keeps a commented block and changes its own `aria-details` writes
    the new source's value over the block's name for its note. The next pass names the
    note again after the source's own details, and the note's release keeps the source's
    value rather than the one the block had when the comment arrived."""
    url = serve(NOTED_PAGE, anchored=[("p1", "first passage")])
    page = open_page(browser, live_url(url))
    expect_comment_notes(page, "#p1", 1)
    source = (serve.page_dir / "index.html").read_text(encoding="utf-8")
    stamp_page(
        serve.page_dir,
        source.replace('<p id="p1">', '<p id="p1" aria-details="p2">'),
        "Point the first passage at the second",
    )
    told(page)
    expect(page.locator("#p2")).to_be_attached()
    rendered(page)
    assert (
        page.evaluate(
            """() => document.getElementById('p1').ariaDetailsElements
              ?.map((el) => el.id || el.textContent).join('|')"""
        )
        == "p2|1 comment"
    )


def test_a_comment_leaves_its_block_as_the_page_wrote_it(browser, serve):
    """Nothing Leaf draws moves the page's content (browser/AGENTS.md, "Nothing Leaf
    draws moves the page's content"), and the page's own rules read a block's
    structure: here the last item of a list takes a wide bottom margin. A comment on the
    list adds no child to it, so the rule keeps matching and the paragraph after the
    list stays where it stood."""
    url = serve(COMMENTED_LIST_PAGE)
    page = open_page(browser, url)
    read = """() => ({
        children: [...document.getElementById('list').children].map(el => el.id),
        after: document.getElementById('after').getBoundingClientRect().top,
    })"""
    before = page.evaluate(read)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Is this list complete?",
            "anchor": {"element": "list"},
        },
    )
    told(page)
    expect_comment_notes(page, "#list", 1)
    assert page.evaluate(read) == before


# A widget that stages a sentence into its declared shadow root, inside an element of its
# own there.
SHADOW_WORDS = "Words a widget stages in its shadow root."
SHADOW_WORDS_DECLARATION = {
    "description": "A widget whose shadow root holds a sentence.",
    "attributes": {"properties": {}, "required": ["id"]},
    "content": "empty",
    "shadow": True,
    "example": '<lf-staged-words id="example"></lf-staged-words>',
}
SHADOW_WORDS_MODULE = f"""
import {{ Component, Effect, Html, Mount, Schema }} from '/vendor/effect-ui.js';
import {{ defineWidget, drawRoot, widgetProps }} from '/runtime/effect-widget.js';
import {{ shadowStage }} from '/runtime/widget-api.js';

const StageWords = Mount.make('test/StagedWords', {{ args: {{}} }}, (node) =>
  Effect.sync(() => {{
    const host = node.closest('lf-staged-words');
    if (!host || host.shadowRoot) return Component.noop;
    const words = document.createElement('p');
    words.id = 'staged';
    words.textContent = '{SHADOW_WORDS}';
    shadowStage(host, [words]);
    return Component.noop;
  }}),
);

const StagedWords = Html.component({{
  name: 'StagedWords',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}}).make({{
  init: () => null,
  update: {{}},
  view: (h) => drawRoot(h, (root) => root.children(h.span.onMount(StageWords({{}})))),
}});

export default defineWidget('lf-staged-words', StagedWords);
"""


def test_a_mark_in_a_shadow_tree_paints_there_and_hands_its_host_the_pointer(
    browser, serve
):
    """A comment's mark paints the words a widget stages in its declared shadow root,
    on the element there that holds them, which the mark's rules name. The pointer over
    the marked words stands on the shadow root's host as the document sees it, so the
    host wears the hand a press on the mark opens the thread with."""
    comment = {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "text": "Which words?",
        "anchor": {"element": "staged", "quote": "stages in its shadow"},
    }
    url = serve(
        leaf_page(
            "Shadow words",
            '<h1>Shadow words</h1><lf-staged-words id="host"></lf-staged-words>',
        ),
        events=[comment],
        layer_registry={"lf-staged-words": SHADOW_WORDS_DECLARATION},
        layer_widgets={"lf-staged-words.js": SHADOW_WORDS_MODULE},
    )
    page = open_page(browser, url)
    page.wait_for_function("() => (CSS.highlights.get('lf-mark')?.size ?? 0) > 0")
    assert painted(page, "lf-mark") == "stages in its shadow"
    holder = page.locator("#host").locator("#staged")
    expect(holder).to_have_attribute("data-lf-marked-words", "")
    assert (
        holder.evaluate(
            "p => getComputedStyle(p, '::highlight(lf-mark)').backgroundColor"
        )
        != "rgba(0, 0, 0, 0)"
    )
    x, y = mark_point(page, "lf-mark")
    page.mouse.move(x - 40, y - 40)
    page.mouse.move(x, y, steps=3)
    expect(page.locator("[data-lf-over-mark]")).to_have_count(1)
    expect(page.locator("#host[data-lf-over-mark]")).to_have_count(1)


def test_a_thread_on_a_tab_not_chosen_lights_once_the_tab_is_chosen(browser, serve):
    """A thread on an element in a tab the page didn't open shows nothing there, and
    once the user chooses the tab, its row in Threads lights the element as any other
    thread's does. Choosing a tab changes only what hides the element."""
    url = serve(named_source("root-tabs"))
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "id": "results-thread",
            "author": "user",
            "revision": 1,
            "text": "Which run is this?",
            "anchor": {"element": "rehearsal-results"},
        },
    )
    page = open_page(browser, url)
    results = page.locator("#rehearsal-results")
    expect(results).to_be_hidden()
    page.get_by_role("tab", name="Evidence").click()
    expect(results).to_be_visible()
    thread_row(page, "results-thread").hover()
    # Read once the hover has drawn: a later reading of the whole page, such as the
    # state read retried after two minutes, would light it and hide a reading that
    # never heard the tab open.
    rendered(page)
    assert "hover" in (results.get_attribute("data-lf-mark") or "").split(), (
        "the row lit nothing on the element its thread stands on in the chosen tab"
    )
