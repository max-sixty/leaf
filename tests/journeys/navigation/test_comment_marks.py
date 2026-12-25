"""Tests scheduled by the measured cost of their boundary."""

import itertools
import re

import pytest
from browser.navigation import SEEN_APART, WORDS_BOX, _apart, _drawn
from in_page import focus
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_cases_navigation import (
    pending_text,
    wait_current_location,
    wait_for_pending_mark,
)
from render_harness import (
    CHROME_ROOT,
    leaf_page,
    open_page,
    select,
    stamp_page,
    wait_for_revision,
)

from leaf.source.render_probes import rendered

pytestmark = pytest.mark.shifts_unsurveyed

MARKED_PAGE = leaf_page(
    "marked",
    """
<h1 id="t">Marked</h1>
<p id="said">A line of prose with <a href="#t">a link someone commented on</a> in it.</p>
<p id="aimed">A line of prose the pointer comes to rest on.</p>
<p id="stood">A line of prose whose thread the user opens.</p>
<p id="drafted">A line of prose the user starts a comment on and then stops.</p>
<p id="quiet">A line of prose nobody has said anything about.</p>
<section style="background: #14213d; color: #f4f1ea"><p id="band">Light words in a band
the author made dark in either scheme.</p></section>
<section style="background: #fbf3e4; color: #3a2a1c"><p id="card">Dark words on a card
the author made light in either scheme.</p></section>
<section style="background: linear-gradient(#14213d, #1d2f55); color: #f4f1ea"><p
id="fade">Light words over a gradient the author made dark in either scheme.</p></section>
<section style="background: #14213d; color: #f4f1ea"><div id="slotted"><template
shadowrootmode="open"><div style="background: #fbf3e4; color: #3a2a1c"><slot></slot></div>
</template>Dark words in a light card its shadow tree paints on a dark band.</div></section>
""",
)
PASSAGES = {
    "mark": ("said", "a link someone commented on"),
    "pointed at": ("aimed", "the pointer comes to rest on"),
    "open thread": ("stood", "whose thread the user opens"),
    "draft": ("drafted", "the user starts a comment on"),
    "unmarked": ("quiet", "nobody has said anything about"),
}
OWN_GROUNDS = {
    "dark band": ("band", "Light words in a band"),
    "light card": ("card", "Dark words on a card"),
    "dark gradient": ("fade", "Light words over a gradient"),
    "light card in a shadow tree": ("slotted", "Dark words in a light card"),
}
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


def _contrast(one, other):
    def luminance(colour):
        linear = [
            v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
            for v in (channel / 255 for channel in colour)
        ]
        return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]

    light, dark = sorted((luminance(one), luminance(other)), reverse=True)
    return (light + 0.05) / (dark + 0.05)


def _point_at(page, passage):
    box = page.evaluate(WORDS_BOX, list(passage))["box"]
    return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2


def _point_away(page):
    """Off the words a pointer lit, once the card it can open over the next words is gone."""
    page.mouse.move(0, 0)
    page.wait_for_function("() => !(CSS.highlights.get('lf-mark-lit')?.size ?? 0)")
    expect(page.locator(".lf-preview")).to_be_hidden()


def _comment_on(passage, **fields):
    section, quote = passage
    return {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "anchor": {"element": section, "quote": quote},
        **fields,
    }


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_marked_words_are_seen_and_told_apart(request, serve, engine):
    """A mark on words is the user's notice that somebody said something about them,
    and each state a gesture puts it in is the answer to that gesture: the words the
    pointer rests on, those of the thread the user opened, and those their draft is on.
    The last three are lit alike (marks.css).

    The wash alone can't be that notice: --lf-mark composites to 1.13:1 over the light
    paper, and no alpha of its hue reaches 1.5:1. So the words take the mark's ink, and
    each state's paint, read off the drawn page in both schemes, is seen against the
    words' own colour, keeps its words legible on its ground, and differs from every
    other state's in its ground or its ink, the lit ones aside. Words on a ground the
    author coloured without saying its scheme stay legible, at rest and lit.

    Read from screenshots rather than computed styles, because what a highlight
    pseudo may carry is the browser's to decide, and a declaration that stopped
    applying would say nothing."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            MARKED_PAGE,
            events=[
                _comment_on(PASSAGES[state], id=f"c-{n}", text="Why these words?")
                for n, state in enumerate(("mark", "pointed at", "open thread"))
            ]
            + [
                _comment_on(passage, id=f"c-{passage[0]}", text="Why these words?")
                for passage in OWN_GROUNDS.values()
            ],
        ),
    )
    page.wait_for_function("() => (CSS.highlights.get('lf-mark')?.size ?? 0) === 7")
    for scheme in ("light", "dark"):
        page.emulate_media(color_scheme=scheme)
        rendered(page)
        for place, passage in OWN_GROUNDS.items():
            for state in ("at rest", "pointed at"):
                if state == "pointed at":
                    page.mouse.move(*_point_at(page, passage))
                    page.wait_for_function(
                        "() => (CSS.highlights.get('lf-mark-lit')?.size ?? 0)"
                    )
                ground, words, _ = _drawn(page, passage)
                assert _contrast(words, ground) >= 4.5, (
                    f"words marked on a {place} of the {scheme} page, {state}, wear "
                    f"{words} on {ground}, {_contrast(words, ground):.2f}:1"
                )
            _point_away(page)
        drawn = {state: _drawn(page, PASSAGES[state]) for state in ("mark", "unmarked")}

        page.mouse.move(*_point_at(page, PASSAGES["pointed at"]))
        page.wait_for_function("() => (CSS.highlights.get('lf-mark-lit')?.size ?? 0)")
        drawn["pointed at"] = _drawn(page, PASSAGES["pointed at"])
        _point_away(page)

        page.mouse.click(*_point_at(page, PASSAGES["open thread"]))
        wait_current_location(page, PASSAGES["open thread"][1])
        page.mouse.move(0, 0)
        drawn["open thread"] = _drawn(page, PASSAGES["open thread"])
        # Out of the reply onto the thread, then off it, so the card stands over nothing
        # the next gesture aims at. A key is read where the page last drew the user, so
        # an Escape sent before the first one's move is drawn is read in the reply again
        # (#5758); the second waits for the thread to hold the focus.
        page.keyboard.press("Escape")
        expect(page.locator(".lf-margin-preview .lf-page-thread")).to_be_focused()
        page.keyboard.press("Escape")
        expect(page.locator(".lf-margin-preview")).to_be_hidden()

        box = page.evaluate(WORDS_BOX, list(PASSAGES["draft"]))["box"]
        middle = box["y"] + box["height"] / 2
        select(page, (box["x"] + 1, middle), (box["x"] + box["width"] - 1, middle))
        page.locator(".lf-response-control").click()
        wait_for_pending_mark(page)
        assert pending_text(page) == PASSAGES["draft"][1]
        page.mouse.move(0, 0)
        drawn["draft"] = _drawn(page, PASSAGES["draft"])
        page.keyboard.press("Escape")
        page.wait_for_function("() => !CSS.highlights.get('lf-pending')?.size")

        # The control: words nobody marked come back in their own colour, so a reading
        # of marked words that does is reading words the mark left alone.
        _, ink, own = drawn.pop("unmarked")
        assert _apart(ink, own) < SEEN_APART, (scheme, ink, own)
        for state, (ground, words, own) in drawn.items():
            assert _apart(words, own) >= 10, (
                f"the {scheme} page's {state} words wear {words}, too near their own "
                f"{own} for the user to see that anything was said: {drawn}"
            )
            assert _contrast(words, ground) >= 3, (
                f"the {scheme} page's {state} words wear {words} on {ground}, "
                f"{_contrast(words, ground):.2f}:1: {drawn}"
            )
        for one, other in itertools.combinations(drawn, 2):
            if "mark" not in (one, other):
                continue
            assert (
                max(
                    _apart(drawn[one][0], drawn[other][0]),
                    _apart(drawn[one][1], drawn[other][1]),
                )
                >= SEEN_APART
            ), f"the {scheme} page draws {one} and {other} alike: {drawn}"


BAND_PAGE = """<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>band</title><style>.band { background: #14213d; color: #f4f1ea }</style></head>
<body><main><h1>Band</h1><section class="band" style="padding: 20px"><p id="band">Light
words in a band the author made dark.</p></section></main></body></html>"""


@pytest.mark.parametrize(
    "recoloured",
    [
        BAND_PAGE.replace("padding: 20px", "background: #fbf3e4; color: #3a2a1c"),
        BAND_PAGE.replace("#14213d; color: #f4f1ea", "#fbf3e4; color: #3a2a1c"),
    ],
    ids=["style attribute", "stylesheet"],
)
def test_marked_words_follow_a_revision_that_recolours_their_ground(
    browser, serve, recoloured
):
    """The user says a band is too dark and the agent lightens it in reply: the words
    commented on stay legible though the revision keeps their element."""
    passage = ("band", "a band the author made")
    page = open_page(
        browser,
        live_url(
            serve(
                BAND_PAGE, events=[_comment_on(passage, id="c-band", text="Too dark.")]
            )
        ),
    )
    page.wait_for_function("() => (CSS.highlights.get('lf-mark')?.size ?? 0) === 1")
    before, words, _ = _drawn(page, passage)
    assert _contrast(words, before) >= 4.5
    page.locator("#band").evaluate("(band) => { band.first = true }")

    stamp_page(serve.page_dir, recoloured, "Lighten the band")
    wait_for_revision(page, 2)
    rendered(page)
    assert page.locator("#band").evaluate("(band) => band.first")
    ground, words, _ = _drawn(page, passage)
    assert _contrast(ground, before) >= 4.5, f"the band is still {ground}"
    assert _contrast(words, ground) >= 4.5, (
        f"the marked words wear {words} on {ground}, {_contrast(words, ground):.2f}:1"
    )


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_hiding_annotations_gives_marked_words_their_own_colours_back(
    request, serve, engine
):
    """Hiding the annotations (`g H`) takes the durable marks down, and the words they
    covered wear the page's own colours again: a link's blue, prose's ink, a plain boxed
    code block's keyword colour, and a text document's syntax colour, which are
    highlights under the mark's. While the marks show, their ink is over the syntax
    colour however late the document colours the words, and showing them again brings
    the ink back. Standing in a thread while they are hidden washes its words and leaves
    them their own colour."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            OWN_COLOURS_PAGE,
            events=[
                _comment_on(PASSAGES["mark"], id="c-link", text="Why this link?"),
                _comment_on(OWN_COLOURS["keyword"], id="c-code", text="Why return?"),
                # Words in a text document are anchored on its one datum, as capture
                # writes them.
                {
                    "kind": "comment",
                    "author": "user",
                    "revision": 1,
                    "anchor": {
                        "element": "doc",
                        "datum": "document",
                        "identity": "document",
                        "quote": 'message = "resend now"',
                    },
                    "id": "c-doc",
                    "text": "Why now?",
                },
            ],
        ),
    )
    page.wait_for_function("() => (CSS.highlights.get('lf-mark')?.size ?? 0) === 3")
    assert not page.evaluate("CSS.highlights.has('lf-token-syn-string')"), (
        "the document coloured a string before it was scrolled to, so this page no "
        "longer registers a syntax colour after the marks"
    )
    page.evaluate(WORDS_BOX, list(UNMARKED_STRING))
    page.wait_for_function(
        "() => (CSS.highlights.get('lf-token-syn-string')?.size ?? 0) >= 2"
    )
    for scheme in ("light", "dark"):
        page.emulate_media(color_scheme=scheme)
        # WebKit can screenshot the words before it paints a newly registered syntax
        # colour or the scheme's colours, so read them after a rendering update.
        rendered(page)
        _, keyword_ink, keyword_plain = _drawn(page, UNMARKED_KEYWORD)
        assert _apart(keyword_ink, keyword_plain) >= 10, (
            f"the {scheme} boxed code block's keyword wears {keyword_ink}, too near its "
            f"plain ink {keyword_plain} (::highlight rule did not reach boxed lines)"
        )
        owed = {
            "keyword": keyword_ink,
            "string": _drawn(page, UNMARKED_STRING)[1],
        }
        shown = {name: _drawn(page, passage) for name, passage in OWN_COLOURS.items()}
        for name, (_, words, own) in shown.items():
            assert _apart(words, owed.get(name, own)) >= 10, (
                f"the {scheme} {name} wears {words} under its mark, its own colour "
                f"{owed.get(name, own)}: {shown}"
            )
        focus.release_focus(page)
        page.keyboard.press("g")
        page.keyboard.press("Shift+H")
        expect(page.locator(CHROME_ROOT)).to_have_attribute(
            "data-lf-annotations-hidden", ""
        )
        hidden = {name: _drawn(page, passage) for name, passage in OWN_COLOURS.items()}
        for name, (_, words, own) in hidden.items():
            assert _apart(words, owed.get(name, own)) < SEEN_APART, (
                f"with the annotations hidden, the {scheme} {name} wears {words}, "
                f"where its own colour is {owed.get(name, own)}: {hidden}"
            )
        # Standing in a thread with the annotations hidden washes its words, and they
        # keep their own colour under the wash rather than take the mark's ink. Read
        # against both, since a translucent wash shifts the drawn cores of thin strokes.
        # `t` walks from the reader's place, which the syntax colour's read left at the
        # document's last lines, so the reader goes back to the top, before the link.
        page.evaluate("scrollTo({top: 0, behavior: 'instant'})")
        rendered(page)
        page.keyboard.press("t")
        wait_current_location(page, PASSAGES["mark"][1])
        page.mouse.move(0, 0)
        ground, words, own = _drawn(page, PASSAGES["mark"])
        ink = shown["link"][1]
        assert ground != hidden["link"][0], (
            f"standing in the {scheme} link's thread drew no wash under its words"
        )
        assert _apart(words, own) < _apart(words, ink), (
            f"standing in the {scheme} link's thread with the annotations hidden, its "
            f"words wear {words}, nearer the mark's ink {ink} than their own {own}"
        )
        page.keyboard.press("Escape")
        page.keyboard.press("Escape")
        wait_current_location(page, "")
        expect(page.locator(".lf-margin-preview")).to_be_hidden()
        focus.release_focus(page)
        page.keyboard.press("g")
        page.keyboard.press("Shift+H")
        expect(page.locator(CHROME_ROOT)).not_to_have_attribute(
            "data-lf-annotations-hidden", re.compile(".*")
        )
        page.wait_for_function("() => (CSS.highlights.get('lf-mark')?.size ?? 0) === 3")
        # The highlight is registered at once, but WebKit can screenshot the link before
        # it paints the re-registered mark, so read it after a rendering update.
        rendered(page)
        again = {name: _drawn(page, passage) for name, passage in OWN_COLOURS.items()}
        assert all(
            _apart(again[name][1], shown[name][1]) < SEEN_APART for name in shown
        ), (scheme, shown, again)
