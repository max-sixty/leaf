"""Shared navigation browser-integration cases and readings."""

import hashlib
import json
import re
from contextlib import contextmanager

from click.testing import CliRunner
from playwright.sync_api import TimeoutError as PlaywrightTimeout
from playwright.sync_api import expect
from render_cases_interaction import (
    SUGGESTION_PAGE,
)
from render_cases_layout import (
    SHOT_SRC,
)
from render_harness import (
    LONG_PAGE,
    leaf_page,
    told,
    write,
)

from leaf.base import leases as leases_model
from leaf.base import service as service_model
from leaf.commands import cli as cli_model
from leaf.log import event_log as events_model
from leaf.records import page_data as page_data_model
from leaf.source import data as data_model
from leaf.source.render_probes import rendered
from leaf.source.vocabulary import read_page_registry


def call_node(label, file=None, line=None, *, status="same", children=(), kind="call"):
    """A native CallDiff node, including optional locations and ordered children."""
    node = {
        "key": label,
        "label": label,
        "status": status,
        "kind": kind,
        "children": list(children),
    }
    if file is not None:
        node["file"] = file
    if line is not None:
        node["line"] = line
    return node


def call_diff(*roots, to="feature", message=None):
    """CallDiff's JSON result; ASCII display fields are optional to Leaf's consumer."""
    result = {
        "mode": "diff",
        "from": "main",
        "to": to,
        "trees": [{"entry": root["key"], "tree": root} for root in roots],
    }
    if message is not None:
        result["message"] = message
    return result


BINDING_BADGE_PAGE = leaf_page(
    "binding badges",
    """
<h1 id="h">Two questions, two forms</h1>
<lf-group id="cards-decision" label="How should the bath be heated?"><h2 id="cards-decision-h">How should the bath be heated?</h2>
<lf-options id="cards">
  <lf-option id="c-heater" label="Immersion heater"><strong>Immersion heater</strong> Drops into the basin.</lf-option>
  <lf-option id="c-cable" label="Heated cable"><strong>Heated cable</strong> A cord across the base.</lf-option>
  <lf-option id="c-hand" label="Break the ice"><strong>Break the ice</strong> Someone goes out each morning.</lf-option>
</lf-options></lf-group>
<p id="plan">The camera mount is the part nobody has costed.</p>
<lf-group id="rows-decision" label="When should it be costed?"><h2 id="rows-decision-h">When should it be costed?</h2>
<lf-options id="rows">
  <lf-option id="r-now" for="plan">Cost it now</lf-option>
  <lf-option id="r-later" for="plan">Leave it for the spring</lf-option>
</lf-options></lf-group>
""",
)

# The first ancestor that cuts this element, and by how much. `overflow` and `clip-path`
# cut at the padding box, so the border comes off the ancestor's own box before the
# comparison; half a pixel of tolerance for subpixel layout. The walk crosses a shadow root
# to its host, since an option draws its badge in its own root.
CLIPPED_BY = """el => {
    const r = el.getBoundingClientRect();
    const up = (n) => n.parentElement ?? n.getRootNode().host ?? null;
    for (let p = up(el); p; p = up(p)) {
      const s = getComputedStyle(p);
      if (s.overflow === "visible" && s.clipPath === "none") continue;
      const b = p.getBoundingClientRect();
      const box = {left: b.left + parseFloat(s.borderLeftWidth),
                   right: b.right - parseFloat(s.borderRightWidth),
                   top: b.top + parseFloat(s.borderTopWidth),
                   bottom: b.bottom - parseFloat(s.borderBottomWidth)};
      const cut = {left: box.left - r.left, right: r.right - box.right,
                   top: box.top - r.top, bottom: r.bottom - box.bottom};
      const worst = Math.max(...Object.values(cut));
      if (worst > 0.5)
        return {by: p.tagName.toLowerCase() + (p.id ? "#" + p.id : ""),
                overflow: s.overflow, px: +worst.toFixed(1)};
    }
    return null;
}"""


# Any of the group's own words this element is drawn over, taken a rendered line at a
# time (a wrapped run's box spans the whole column and would answer for a line the chip
# is nowhere near). The runtime's own chrome is not the page's words, so it is skipped.
OVER_WORDS = """(el, id) => {
    const group = document.getElementById(id).closest("lf-options");
    const r = el.getBoundingClientRect();
    const walk = document.createTreeWalker(group, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.textContent.trim() || n.parentElement.closest(".lf-ui")) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const b of range.getClientRects())
        if (r.right > b.left && r.left < b.right && r.bottom > b.top && r.top < b.bottom)
          return n.textContent.trim().slice(0, 24);
    }
    return null;
}"""

# Where the chip sits in the option holding it: from its corner, against the option's own
# middle, and whether it reaches past the bottom. Every rect in one pass, because these are
# differences between boxes and a difference is only a fact if both sides were read at one
# instant.
#
# `level` is the middle of the box the row's words fill, not the middle of the first line,
# which is what the row's rule actually promises: a label long enough to wrap carries its
# digit down with it, 13.7px below that first line on a two-line row. Asked of the first
# line this would fail a perfectly good layout the day a shipped label grew a word. It is
# the content box and not the border box, so that a row whose padding stopped being
# symmetric — which is the whole of why centring on the box centres on the words — is a
# failure and not a pass.
#
# Two `bounding_box()` calls are two instants, and the page moves between them: a viewport
# rect is relative to the scroller, so a scroll landing between the two reads is subtracted
# straight into the answer. `d` scrolls to the decision it steps to, the root is the scroller,
# and a page whose content sits on fractional pixels settles that scroll across a frame —
# so the chip's offset can come back a pixel out, on whichever row the frame happens to
# fall between. Nothing has moved by then except the root scrollport, which is the one
# thing this measurement is not about.
#
# Every reading is stated from the option's padding box, because that is where the chip is
# placed from and where the option's own room starts: a joined cell wears the hairline
# below it as its own border, so measured from the border box, the last cell of every
# group would sit one pixel apart from the rest while the page shows them level.
#
# The option's width and the opening of its prose come back with the chip, because where
# the chip belongs is a relation rather than a pinned number. A compact row keeps its
# binding badge before that opening; a titled card puts it after the opening in the trailing
# header-state slot. Both keep it inside the cell and off the authored words.
#
# `first` is the chip's middle against the middle of the first rendered line of the
# option's own words, which is where a card centres its digit: level with its title.
INSIDE_ITS_OPTION = """el => {
    const option = el.closest('lf-option');
    const chip = el.getBoundingClientRect();
    const walk = document.createTreeWalker(option, NodeFilter.SHOW_TEXT);
    let text = walk.nextNode();
    while (text && (!text.textContent.trim() || text.parentElement.closest('.lf-ui')))
      text = walk.nextNode();
    const range = document.createRange();
    range.selectNodeContents(text);
    const line = range.getClientRects()[0];
    const opt = option.getBoundingClientRect();
    const s = getComputedStyle(option);
    const top = opt.y + parseFloat(s.borderTopWidth);
    const left = opt.x + parseFloat(s.borderLeftWidth);
    const bottom = opt.bottom - parseFloat(s.borderBottomWidth);
    const above = parseFloat(s.paddingTop), below = parseFloat(s.paddingBottom);
    const words = top + above + (bottom - top - above - below) / 2;
    return {x: chip.x - left, ends: chip.right - left,
            width: opt.right - parseFloat(s.borderRightWidth) - left,
            y: chip.y - top, past: chip.bottom - bottom,
            level: (chip.y + chip.height / 2) - words,
            first: (chip.y + chip.height / 2) - (line.y + line.height / 2),
            opens: parseFloat(s.paddingInlineStart)};
}"""


def painted(page, name):
    """What the page is painting under a highlight name, whitespace-flattened. Marks are
    ranges in the highlight registry, not elements, so this is where a test looks."""
    return " ".join(
        page.evaluate(
            """(name) => {
        const h = CSS.highlights.get(name);
        if (!h) return '';
        return [...h].map(r => {
            if (r instanceof Range) return r.toString();
            const live = document.createRange();
            live.setStart(r.startContainer, r.startOffset);
            live.setEnd(r.endContainer, r.endOffset);
            return live.toString();
        }).join('');
    }""",
            name,
        ).split()
    )


def wait_for_search_mark(page, matches=None):
    """Wait until an open page search paints its active match highlight, and optionally
    at least `matches` total ranges in `lf-search-match`."""
    page.wait_for_function(
        """(min) => (CSS.highlights.get('lf-search-active')?.size ?? 0) > 0
          && (min === null || (CSS.highlights.get('lf-search-match')?.size ?? 0) >= min)""",
        arg=matches,
    )


def search_match_box(page, name="lf-search-active", index=0):
    """Client bounding box of a painted search highlight StaticRange."""
    return page.evaluate(
        """([name, index]) => {
        const h = CSS.highlights.get(name);
        const r = h ? [...h][index] : null;
        if (!r) return null;
        const live = document.createRange();
        live.setStart(r.startContainer, r.startOffset);
        live.setEnd(r.endContainer, r.endOffset);
        const { x, y, width, height, left, top, right, bottom } = live.getBoundingClientRect();
        return { x, y, width, height, left, top, right, bottom };
    }""",
        [name, index],
    )


def pending_text(page):
    return painted(page, "lf-pending")


def wait_for_pending_mark(page):
    """Wait until the open anchored comment box's own passage is painted: the ranges over its words,
    or the outline on the element it named.

    Not `CSS.highlights.get('lf-pending')`. The anchor pass registers that name on every
    run, empty ranges and all, so the registry holds it from the page's first pass and a
    wait on the key alone returns before the anchored comment box has painted anything — a read behind
    it takes the frame before the press, which is an unmarked page.

    Either form of paint satisfies it, because which one the anchored comment box chose is what the
    callers assert. Waiting for the ranges alone would spend the whole timeout on a
    anchored comment box that took the element anchor, and report the wrong-anchor result as a wait
    that ran out rather than the assertion written to name it."""
    page.wait_for_function(
        "() => (CSS.highlights.get('lf-pending')?.size ?? 0) > 0"
        " || document.querySelector('[data-lf-mark~=pending]') !== null"
    )


def mark_point(page, name, index=0):
    """A point inside a painted range, for a real mouse press. A highlight is not an
    element, so there is nothing for a locator to click.

    On screen, and asserted here, because a press the user cannot make proves nothing
    about what a press does. A range keeps its client rects while it is scrolled away —
    they simply go negative — so the arithmetic above will hand back a point above the
    window as readily as one in it, and `page.mouse` will press there. Nothing in the
    page hears that press: `elementFromPoint` answers null outside the window, the
    runtime's hit test declines a point that is over none of the page's words, and the
    click arrives at `<html>`. A caller pressing 141px above the top edge therefore read
    the silence that followed as the mark's thread refusing to open, 30 seconds later
    and in another function."""
    box = page.evaluate(
        """([name, index]) => {
        const r = [...CSS.highlights.get(name)][index].getClientRects()[0];
        return {x: r.left + r.width / 2, y: r.top + r.height / 2,
                w: innerWidth, h: innerHeight};
    }""",
        [name, index],
    )
    assert 0 <= box["x"] < box["w"] and 0 <= box["y"] < box["h"], (
        f"the {name} mark at index {index} is painted at ({box['x']:.0f}, "
        f"{box['y']:.0f}), off a {box['w']:.0f}×{box['h']:.0f} window — scroll the "
        f"passage into view before pressing it"
    )
    return box["x"], box["y"]


def anchored_comment_box_quote(page):
    """What the anchored comment box says about its own passage, and whether the user can see it.
    The node stays in the accessibility tree either way — a painted mark has no exposure,
    so it is the box's aria description — which is why this asks the class, not the text."""
    return page.evaluate("""() => {
        const q = document.getElementById('lf-anchored-comment-box-quote');
        return {text: q.textContent, shown: !q.classList.contains('lf-quiet')};
    }""")


def mark_shows_beside_anchored_comment_box(page):
    """Whether any of the anchored comment box's own mark is on screen and not behind the box. The mark
    is the only thing naming the passage the box is about, so a box covering all of it is a
    box about nothing — which no state may reach."""
    return page.evaluate("""() => {
        const box = document.querySelector('.lf-anchored-comment-box').getBoundingClientRect();
        const rects = [...(CSS.highlights.get('lf-pending') ?? [])]
            .flatMap(r => [...r.getClientRects()])
            .concat([...document.querySelectorAll('[data-lf-mark~=pending]')]
                .map(e => e.getBoundingClientRect()));
        const onScreen = (r) => r.right > 0 && r.left < innerWidth
                             && r.bottom > 48 && r.top < innerHeight;
        const behind = (r) => r.left >= box.left && r.right <= box.right
                           && r.top >= box.top && r.bottom <= box.bottom;
        return rects.some(r => onScreen(r) && !behind(r));
    }""")


# Every kind of destination the g sequence offers, on one page: the tests add comments, this
# fixture supplies a decision, and the authored document supplies links and a disclosure.
# They stand together so one sequence must distinguish direct panels from numbered lists.
ADDRESSED_PAGE = leaf_page(
    "addressed",
    """
<h1 id="t">Addressed</h1>
<p id="p1">The first passage under discussion, with words
enough for two separate remarks to land in it.</p>
<p id="refs">See <a id="lk1" href="#p1">the first passage, whose link text is long
enough that it runs past the end of one line and carries on onto the next</a>, and then
<a id="lk2" href="#p2">the second</a>.</p>
<details id="dsc"><summary id="dsc-head">What the store costs</summary>
<p id="dsc-body">A replica in each region, and a read on every request that carries a
session.</p></details>
<lf-group id="opts-decision" label="How should sessions work?"><h2 id="opts-decision-h">How should sessions work?</h2>
<lf-options id="opts">
  <lf-option id="opt-a" label="Keep the store"><strong>Keep the store</strong> Sessions stay where they are,
  which costs a replica and buys revocation for free.</lf-option>
  <lf-option id="opt-b" label="Signed tokens"><strong>Signed tokens</strong> No store at all, until revocation
  quietly puts one back.</lf-option>
</lf-options></lf-group>
<p id="p2">A short second passage.</p>
{tail}
""",
).format(
    # Enough page below the decision that it can be scrolled up past the window's top.
    tail="\n".join(
        f"<p id='t{i}'>Tail {i}. " + "Words. " * 20 + "</p>" for i in range(12)
    )
)
# Generated go-to hints, painted in their own transient layer. The code is metadata on the
# chip because its visible text also carries the ellipsis marking a sequence in progress.
# A chip a typed letter or a filter rules out keeps its seat, hidden, so a count of the
# map the user sees counts `:visible` chips. The map holds Leaf's own controls and
# fields too, the floating panel's Leaf icon and comment field on every page, so a
# count of a page's links and folds counts `ROUTE_CHIPS`, the chips of every kind
# but a control's or a field's, the page's own left out with Leaf's.
CHIPS = ".lf-go-to-hints .lf-go-to-hint[data-lf-hint-code]"
ROUTE_CHIPS = (
    f'{CHIPS}:not([data-lf-go-to-kind="Control"]):not([data-lf-go-to-kind="Field"])'
)


def address_codes(page, chips=CHIPS):
    rendered(page)
    return page.locator(f"{chips}:visible").evaluate_all(
        "chips => chips.map(chip => chip.dataset.lfHintCode)"
    )


def address_code(page, kind, target, margin_entry=None):
    """Read a generated hint by its exact target and optional margin-entry identity."""
    attributes = {"data-lf-go-to-kind": kind, "data-lf-go-to-target": target}
    if margin_entry:
        attributes["data-lf-go-to-margin-entry"] = margin_entry
    selector = page.evaluate(
        """({selector, attributes}) => selector + Object.entries(attributes)
          .map(([name, value]) => `[${name}="${CSS.escape(value)}"]`).join('')""",
        {"selector": CHIPS, "attributes": attributes},
    )
    chip = page.locator(selector)
    expect(chip).to_have_count(1)
    code = chip.get_attribute("data-lf-hint-code")
    assert code
    return code


def go_to_address(page, kind, target, margin_entry=None):
    page.keyboard.press("g")
    code = address_code(page, kind, target, margin_entry)
    page.keyboard.type(code)
    return code


NOTED_PAGE = leaf_page(
    "noted",
    """
<h1 id="t">Noted</h1>
<p id="p1">The first passage under discussion, with words
enough for two separate remarks to land in it.</p>
<p id="p2">A short second passage.</p>
<figure id="fig"><svg viewBox="0 0 120 40" width="120" height="40" role="img"
aria-label="sample"><rect x="2" y="2" width="116" height="36" fill="none"
stroke="currentColor"></rect></svg><figcaption>A figure, for element anchors.</figcaption></figure>
""",
)


# A list whose last item the page's own rule sets apart, for a comment on the list.
COMMENTED_LIST_PAGE = leaf_page(
    "commented list",
    """
<h1 id="t">Commented list</h1>
<div id="list" class="list"><p id="one">The first item.</p><p id="two">The second
item, which the page's rule gives room below.</p></div>
<p id="after">The paragraph after the list.</p>
""",
    head="<style>.list > :last-child { margin-bottom: 80px; }</style>",
)


def current_location_mark(page):
    """Which passage the page is painting as the comment the user is located in, and
    which elements wear the same fact as an outline. One reading, because the two are one
    paint over two kinds of anchor and a test that asked for only the text half would go
    green on a page whose element marks had stopped answering. A pointer resting on
    another comment's words lights those too, so a caller moves it off them first."""
    return {
        "text": painted(page, "lf-mark-lit"),
        "elements": page.evaluate(
            "() => [...document.querySelectorAll('[data-lf-mark~=here]')].map(e => e.id)"
        ),
    }


CURRENT_LOCATION = """([text, ids]) => {
    const h = CSS.highlights.get('lf-mark-lit');
    const said = (h ? [...h].map(r => r.toString()).join('') : '').split(/\\s+/)
        .filter(Boolean).join(' ');
    const on = [...document.querySelectorAll('[data-lf-mark~=here]')].map(e => e.id);
    return said === text && String(on) === String(ids);
}"""


def wait_current_location(page, text, ids=()):
    """Wait for the page to be marking exactly this comment's passage.

    The paint follows focus through the runtime's one coalesced repaint,
    so it lands a frame after the press that moved the user. Reading straight after the
    key reads the press before its answer, and passes or fails on how loaded the machine
    is. The failure carries what was painted instead, since a timeout on a predicate says
    only that it never came true."""
    try:
        page.wait_for_function(CURRENT_LOCATION, arg=[text, list(ids)])
    except PlaywrightTimeout:
        raise AssertionError(
            f"the page should be marking {text or list(ids)!r} as the comment the user"
            f" is located in; it is marking {current_location_mark(page)}"
        ) from None


# Addressable links that start within one digit's width of each other: a run of footnote
# markers, followed by a link that is the whole of a summary.
CROWDED_PAGE = leaf_page(
    "crowded",
    """
<h1 id="t">Crowded</h1>
<p id="notes">Claims rest on sources<a id="fn1" href="#s1">1</a><a id="fn2" href="#s2">2</a><a
id="fn3" href="#s3">3</a> and are checked below.</p>
<details id="dsc"><summary id="dsc-head"><a id="lk-sum" href="#s1">The sources</a></summary>
<p id="s1">One.</p><p id="s2">Two.</p><p id="s3">Three.</p></details>
""",
)
# Links all the way down, so one of them starts in the corner the floating panel stands in.
FOOTED_PAGE = leaf_page(
    "footed",
    """
<h1 id="t">Footed</h1>
"""
    + "\n".join(
        f'<p id="p{i}"><a id="lk{i}" href="#t">Source {i}</a> says so, at some length, with '
        + "words enough to carry the paragraph onto a second line. " * 2
        + "</p>"
        for i in range(9)
    ),
)
# c's three destinations on one page: prose to select, a visual to target (no words to
# quote, so it anchors on the element), and the page itself with neither in hand.
TARGETS_PAGE = leaf_page(
    "targets",
    """
<h1 id="t">Targets</h1>
<p id="prose">A paragraph with enough words in it to select by dragging across, which
is what raises the button the key then presses.</p>
<figure id="fig"><svg viewBox="0 0 240 60" width="240" height="60" role="img"
aria-label="sample"><rect x="2" y="2" width="236" height="56" fill="none"
stroke="currentColor"></rect></svg><figcaption>A sample.</figcaption></figure>
""",
)
UNDO_PAGE = leaf_page(
    "undo",
    """
<h1 id="h">Undo</h1>
<lf-draft id="note-cli"><pre>
First line of the note.

Second paragraph of the note.
</pre></lf-draft>
<lf-group id="picks-decision" label="Should we keep the mounts?"><h2 id="picks-decision-h">Should we keep the mounts?</h2>
<lf-options id="picks">
  <lf-option id="opt-a">Keep the mounts</lf-option>
  <lf-option id="opt-b" selected>Replace the mounts</lf-option>
</lf-options></lf-group>
""",
)


def actions(page_dir):
    return [e for e in events_model.read_events(page_dir) if e["kind"] == "action"]


NESTED_SUGGESTION = (
    SUGGESTION_PAGE.replace(
        "<lf-new>Switch the north feeder to thistle in autumn.</lf-new>",
        "<lf-new>Switch the north feeder to thistle in autumn."
        '<lf-group id="blend-decision" label="Which seed blend?"><h2 id="blend-decision-h">Which seed blend?</h2>'
        '<lf-options id="blend">'
        '<lf-option id="blend-nyjer">Nyjer only</lf-option>'
        '<lf-option id="blend-mixed">Mixed thistle</lf-option>'
        "</lf-options></lf-group></lf-new>",
    )
    .replace('<p id="insert">', '<div id="insert">')
    .replace("</lf-suggestion></p>\n<lf-board", "</lf-suggestion></div>\n<lf-board")
)
# A label a widget renders into a control it also built. The tab strip is the case with
# nowhere else to say it: once the strip exists the panel heading stands down, so the
# button is the panel's only name. Every word here is distinct, so a quote can only
# anchor where it was picked, and the panels are long enough that a drag across one of
# these labels is an ordinary drag.
CONTROL_LABEL_PAGE = leaf_page(
    "labels",
    """
<h1 id="h">Aviary projects</h1>
<p id="lede">Two views, one page.</p>
<lf-tabs id="projects">
  <lf-tab id="tab-feeders" label="Winter feeders">
    <p id="p-feeders">Two of the four feeders are mounted; the south pair waits on brackets.</p>
  </lf-tab>
  <lf-tab id="tab-bath" label="Heated bird bath">
    <p id="p-bath">The thermostat arrived cracked and a replacement is on order.</p>
  </lf-tab>
</lf-tabs>
""",
)
CODE_PAGE = leaf_page(
    "code",
    """
<h1 id="t">Code</h1>
<section id="walk">
<p id="lede">The key changes shape:</p>
<lf-code id="walk-code" hi="2"><pre><code class="language-python">
def bucket_key(request):
    if request.token:
        return f"tok:{request.token.id}"
    return "anon"
</code></pre>
<lf-note at="2">A token id shaped like an address would collide.</lf-note>
</lf-code>
<pre><code class="language-bash"># apply the migration, then run the marked suite
cd gateway &amp;&amp; alembic upgrade head</code></pre>
<lf-code id="plain-code"><pre>
$ leaf page check ./page --render
v1.html: renders clean
</pre></lf-code>
</section>
""",
)
# A diff of three files, one per thing the colouring has to get right: a Python file
# whose second hunk moves a docstring across lines and whose two sides disagree about
# what is open, a yaml file (the grammar that reads a leading `-` as a sequence bullet
# and a leading `+` as a string, so the prefix column has to be off before it looks),
# and a file whose extension names no language at all.
DIFF_PAGE = leaf_page(
    "diff",
    """
<h1 id="t">Diff</h1>
<lf-diff id="patch"><pre>
diff --git a/gateway/limits.py b/gateway/limits.py
--- a/gateway/limits.py
+++ b/gateway/limits.py
@@ -38,2 +38,3 @@ class Limiter:
     def bucket_key(self, request):
-        return request.remote_addr
\\ No newline at end of file
+        if request.token:
+            return f"tok:{request.token.id}"
@@ -71,4 +73,6 @@ class Limiter:
     def reset(self, key):
-        \"\"\"Drop one bucket.
-        Called on logout.\"\"\"
+        \"\"\"Drop one bucket, prefix and all.
+
+        Called on logout, and once per renamed key.
+        \"\"\"
         self.buckets.pop(key, None)
diff --git a/gateway/config.yaml b/gateway/config.yaml
--- a/gateway/config.yaml
+++ b/gateway/config.yaml
@@ -4,2 +4,2 @@ ratelimit:
-  burst: 20
+  burst: 40
   window: 60
diff --git a/deploy/Dockerfile b/deploy/Dockerfile
--- a/deploy/Dockerfile
+++ b/deploy/Dockerfile
@@ -9 +9 @@ COPY gateway /srv/gateway
-RUN pip install -r requirements.txt
+RUN pip install --no-cache-dir -r requirements.txt
</pre></lf-diff>
""",
)
# A page carrying a comparison handle and a <summary> staged in widget shadow trees.
NATIVE_CONTROL_PAGE = DIFF_PAGE.replace(
    "</main>",
    f"""<lf-shot id="shot-keys" alt="the navigation rail"
         before="{SHOT_SRC["before"]}" after="{SHOT_SRC["after"]}"></lf-shot>
</main>""",
)
# A page that says the same thing twice *within one section*, which is the only case a
# quote alone cannot place — scoping to a section already separates copies that live under
# different ids. A unified diff is the case that matters and the reason the section can't
# help: it holds the changed line on both sides, under one id, so the two occurrences are a
# bug and its fix, and landing on the wrong one inverts what the comment means.
TWICE_PAGE = leaf_page(
    "twice",
    """
<h1 id="t">Twice</h1>
<section id="repeat">
<p>Ahead of the repeat, so the copies have different neighbours before them.</p>
<p>A first copy follows. The version stamp never lands. And a first tail after it.</p>
<p>Something else entirely, so the two copies do not touch each other.</p>
<p>A second copy follows. The version stamp never lands. And a second tail after it.</p>
</section>
<lf-diff id="patch"><pre>
diff --git a/gateway/cache.py b/gateway/cache.py
--- a/gateway/cache.py
+++ b/gateway/cache.py
@@ -18,3 +18,3 @@ class Bucket:
 def key(self, request):
-    return request.path
+    return request.path, request.headers.get("Accept")
 def store(self, request):
</pre></lf-diff>
""",
)
DRIFT_V1 = leaf_page(
    "drift",
    """
<h1 id="t">Drift</h1>
<section id="drift">
<p>Cache warmup runs first. {phrase}. Retries are capped at three.</p>
<p>Queue drain runs first. {phrase}. Retries are capped at four.</p>
</section>
""",
).replace("{phrase}", "The version stamp never lands")
# v2 rewrites the words on both sides of the *commented* copy and leaves the other alone,
# so the untouched copy is now the better match for the context the comment stored.
DRIFT_V2 = DRIFT_V1.replace(
    "Cache warmup runs first.", "Cache warmup is gone now."
).replace("lands. Retries are capped at three.", "lands. Backoff is capped at three.")
# A passage among padded emoji, which is the only shape that catches the seam between how a
# context is stored and how it is compared: astral characters make the stored string longer
# in code units than in the code points the capture counted, and the padding makes the
# search's window collapse to less than it read. Both are needed, and the padding is tuned
# rather than decorative — a marker plus three spaces collapses 5 units to 3, which leaves
# the pre-fix window just short of the stored length. Two spaces and it is already long
# enough; five and the window doubles and overshoots. Tied to CONTEXT = 24, and to markers
# outside the BMP: ✅ and ⚠ are one code unit each and will not do it.
# The two inputs a well-meaning edit would touch, asserted so the fixture can't quietly
# stop guarding: BMP symbols and padding outside the band both leave the pre-fix code
# passing, and neither shows up as a failure anywhere.
MARKERS = "🔴🟢🟡🔵🟣🟤🟠🟥🟩🟦🔴🟢🟡🔵🟣🟤"
PAD = "   "
assert all(ord(c) > 0xFFFF for c in MARKERS), "BMP markers will not reproduce this"
assert len(PAD) in (3, 4), "outside the band the window is long enough either way"
ASTRAL_PAGE = (
    leaf_page(
        "astral",
        """
<h1 id="t">Astral</h1>
<section id="astral">
<p>Ordinary prose ahead of the first copy here. {phrase} and a tail.</p>
<p>A divider paragraph between the copies.</p>
<p>{run}{phrase} and a tail.</p>
</section>
""",
    )
    .replace("{run}", "".join(m + PAD for m in MARKERS))
    .replace("{phrase}", "TARGET PHRASE")
)
# Two copies of one phrase behind an identical lead, the second closing its section. The
# words that tell them apart are the next section's, which only a capture reading past the
# section edge can store.
EDGE_PAGE = leaf_page(
    "edge",
    """
<h1 id="t">Edge</h1>
<section id="edge">
<p>First pass: when the deploy fails again in the night, the run is retried until it lands. Nothing else moves.</p>
<p>Second pass: when the deploy fails again in the night, the run is retried until it lands.</p>
</section>
<section id="tail">
<p>Rollout resumes once the queue drains completely.</p>
</section>
""",
)


# The same page with nothing after the section, so the closing copy ends the document —
# the one place no capture can supply a second side. What it stores there is an empty
# suffix, which says the passage had nothing after it anywhere on the page, and only one
# occurrence can be somewhere that is still true of.
TAIL_PAGE = EDGE_PAGE.replace(
    """<section id="tail">
<p>Rollout resumes once the queue drains completely.</p>
</section>
""",
    "",
)
assert TAIL_PAGE != EDGE_PAGE, (
    "the section this removes has moved; the contrast is gone"
)
# A passage longer than the search's pattern, twice over, so the pattern's own lead
# matches both copies and only their neighbours tell them apart. Prose rather than
# filler, because the walk that confirms the rest of a quote steps word by word.
LONG_PASSAGE = "Note: the migration replays on every deploy because the version stamp never lands, and the guard reads a column the writer never fills, and the whole batch runs again from the top on each release, and the counters disagree with the log and with each other, and the retry budget is spent before anyone looks at it, and the operator reads the dashboard at noon and files the incident, and the fix ships behind a flag nobody remembers to turn on, and the runbook still names a host that was retired last spring."
TWO_COPIES_PAGE = leaf_page(
    "long passages",
    """
<h1 id="t">Long passages</h1>
<section id="copies">
<p>Ahead of the first copy sits this line.</p>
<p id="first">{passage}</p>
<p>Between the copies sits this other line.</p>
<p id="second">{passage}</p>
</section>
""",
).replace("{passage}", LONG_PASSAGE)
# Prose past the pattern's own ceiling. One expression with a term per character stops
# compiling somewhere past ten thousand of them, and the throw would land inside the
# pass that draws every mark on the page, not just this one's. A user reaches it in one
# keystroke, so the guard is a page long enough to prove it.
CEILING_PAGE = leaf_page(
    "everything",
    """
<h1 id="t">Everything</h1>
{paras}
""",
).format(
    paras="\n".join(
        f"<p>Paragraph {i} of the record. "
        + f"The deploy replays and the guard reads a column the writer never fills, "
        f"so the whole batch runs again from the top on release {i}. " * 3 + "</p>"
        for i in range(40)
    )
)
# A passage that opens its section stores no prefix — note there is no whitespace between
# the section tag and the paragraph, which is what makes the copy's leading context empty
# rather than short. Both copies carry the identical tail, so a suffix on its own is a bar
# the other copy clears just as well.
THIN_V1 = leaf_page(
    "thin",
    """
<h1 id="t">Thin</h1>
<section id="thin"><p>{phrase}. Retries are capped at three.</p>
<p>An unrelated middle paragraph.</p>
<p>Queue drain runs first. {phrase}. Retries are capped at three.</p>
</section>
""",
).replace("{phrase}", "The version stamp never lands")
# Only the commented copy's tail changes, so the untouched copy is now the better match for
# the one neighbour the comment stored.
THIN_V2 = THIN_V1.replace(
    "lands. Retries are capped at three.</p>\n<p>An unrelated",
    "lands. Backoff is capped at three.</p>\n<p>An unrelated",
)
# The journey's page: a passage to comment on, a board to drag, and a draft to
# edit. In v2 the commented paragraph moves below the notes heading — same text,
# new position — so the anchor has to re-find its passage rather than replay a
# location. The draft's source lines are indented like any other child content;
# the widget owes the user the text without them.
SENTENCE = "The version stamp never lands, so migration 0041 replays on every deploy."
DRAFT_TEXT = "Run the migration before deploying.\nIt is online."
# A draft reads as a Markdown file, so its source's line break inside the paragraph
# draws as a space.
DRAFT_DRAWN = "Run the migration before deploying. It is online."
DRAFT_EDITED = "Run the migration before deploying. It takes about a minute."
JOURNEY_SCAFFOLD = leaf_page(
    "journey",
    """
<h1 id="t">Journey</h1>
{before}
<lf-board id="board">
  <lf-column id="col-todo" label="Todo">
    <lf-card id="card-x" label="Guard the session delete"><strong>Guard the session delete</strong> One line.</lf-card>
  </lf-column>
  <lf-column id="col-done" label="Done"></lf-column>
</lf-board>
<lf-draft id="draft-ops"><pre>Run the migration before deploying.
It is online.</pre></lf-draft>
<h2 id="notes">Notes</h2>
{after}
""",
)
PASSAGE = f'<p id="intro">{SENTENCE}</p>'
JOURNEY_V1 = JOURNEY_SCAFFOLD.format(
    before=PASSAGE, after="<p id='p-filler'>Filler.</p>"
)
JOURNEY_V2 = JOURNEY_SCAFFOLD.format(
    before="<p id='p-filler'>Filler.</p>", after=PASSAGE
)


def _draft_says(html, text, attrs=""):
    """Rewrite the exact Markdown source the draft and log share."""
    return html.replace(
        f'<lf-draft id="draft-ops"><pre>{DRAFT_TEXT}</pre>',
        f'<lf-draft id="draft-ops"{attrs}><pre>{text}</pre>',
    )


def _publish(page_dir, version, html, note):
    """Save a revision and stamp it, asserting the expected public number."""
    source = html.replace("</body>", f"<!-- test revision {version} -->\n</body>")
    (page_dir / "index.html").write_text(source)
    result = CliRunner().invoke(
        cli_model.cli,
        [
            "page",
            "stamp",
            str(page_dir),
            "--text",
            note,
        ],
        catch_exceptions=False,
    )
    assert result.exit_code == 0, result.output
    assert json.loads(result.output)["version"] == version


def compose(page, passage, text=None):
    """Open the anchored comment box on a passage the way a user does, and type into it.

    Without text it only opens, which is how a second tab meets a draft already
    attached to that passage: the two gestures are the same one, so the anchor the
    key is built from is the same in both tabs."""
    page.locator(passage).scroll_into_view_if_needed()
    page.locator(passage).click(click_count=3)
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()
    expect(page.locator(".lf-response-control:focus")).to_have_count(0)
    page.keyboard.press("c")
    expect(page.locator(".lf-response-control")).to_be_focused()
    if text is not None:
        write(page.locator(".lf-response-control"), text)


# The two presses this asks about, on one page: a draft's ✎ (a thing to do) and a pick
# mark (a thing to do that becomes a thing the page says once it is pressed).
# Both spellings a page has for a folded section: the platform's <details>, and a settled
# option group, which is a span the widget wrote `aria-expanded` onto. They stand together
# because a user located on one cannot see which of the two it is — a fixture holding
# one of them proves the scope for that spelling and says nothing about the other.
DISCLOSED_PAGE = leaf_page(
    "disclosed",
    """
<h1 id="t">Disclosed</h1>
<p id="p1">A first passage, so the page reads as one rather than as two controls.</p>
<details id="dsc"><summary id="dsc-head">What the store costs</summary>
<p id="dsc-body">A replica in each region, and a read on every request that carries a
session.</p></details>
<section id="settled-decision"><h2>Should we keep it?</h2>
<lf-options id="settled" settled>
  <lf-option id="st-keep" label="Keep it" selected><strong>Keep it</strong> Decided last week.</lf-option>
  <lf-option id="st-drop" label="Drop it"><strong>Drop it</strong> The alternative.</lf-option>
</lf-options></section>
""",
)
KEYS_PAGE = leaf_page(
    "keys",
    """
<h1 id="h">Session store</h1>
<lf-group id="opts-decision" label="How should sessions work?"><h2 id="opts-decision-h">How should sessions work?</h2>
<lf-options id="opts">
  <lf-option id="opt-keep" label="Keep the store"><strong>Keep the store</strong> Sessions stay where they are.</lf-option>
  <lf-option id="opt-token" label="Signed tokens"><strong>Signed tokens</strong> No store at all.</lf-option>
</lf-options></lf-group>
<lf-draft id="draft-ops"><pre>Run the migration before deploying.</pre></lf-draft>
""",
)
SMOOTH_LONG_PAGE = LONG_PAGE.replace(
    "</head>", "<style>html { scroll-behavior: smooth; }</style>\n</head>"
)
FIRST_PRESENTATION = """
  window.__lfPresentation = { frames: [], releases: 0 };
  new MutationObserver((changes) => {
    window.__lfPresentation.releases += changes.length;
  }).observe(document, {
    subtree: true,
    attributeFilter: ["data-lf-presented"],
  });
  const sample = () => {
    const old = document.querySelector("#sug lf-old");
    if (old) {
      const box = old.getBoundingClientRect();
      window.__lfPresentation.frames.push({
        upgraded: document.body.hasAttribute("data-lf-upgraded"),
        authoredPainted: old.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        }),
        authoredHit: old.contains(document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        )),
        height: old.getBoundingClientRect().height,
        startupSheet: getComputedStyle(document.body, "::after").content,
      });
    }
    if (document.body?.dataset.lfPresented === undefined)
      requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
"""
_CARD = '<lf-card id="card-x" label="Guard the session delete"><strong>Guard the session delete</strong> One line.</lf-card>'


def _card_done(html):
    """The journey page with its card written in Done — the honoring of a
    recorded drag, or the author's own relocation."""
    return html.replace(
        f'    {_CARD}\n  </lf-column>\n  <lf-column id="col-done" label="Done"></lf-column>',
        f'  </lf-column>\n  <lf-column id="col-done" label="Done">{_CARD}</lf-column>',
    )


SUGGEST_BLOCK = (
    '<lf-suggestion id="sug-fix" resolves="c1">'
    '<lf-old><p id="old-claim">It is not online.</p></lf-old>'
    "<lf-new><p>It takes a minute of downtime.</p></lf-new>"
    "</lf-suggestion>"
)


@contextmanager
def live_watcher(page_dir, page):
    """Hold the exact lease `leaf wait` uses for the duration of the block."""
    session = service_model.page_claim(page_dir)
    lease_path = leases_model.waiter_lease_path(
        page_dir, session["id"] if session else None
    )
    assert lease_path is not None
    lease = leases_model.take_wait_lease(lease_path)
    assert lease
    told(page)
    try:
        yield
    finally:
        leases_model.release_lease(lease)
    # Outside the finally: a block that raised has its own failure to report, and
    # nothing after it to wait for.
    told(page)


# What the tab is wearing, once the Leaf icon has judged `want` and the tab agrees
# with it. The runtime builds the href, so reading it back is reading what the browser
# was handed; null until both hold, which is what makes this a wait — a status arrives on
# a poll, and the tab is repainted in the pass that repaints the dot.
#
# Naming the state is what keeps a read off one the page is passing through: dropping the
# watcher takes a waiting page through `away` on its way to `unheld`, and a wait asking
# only for agreement is answered from there, by a tab that is perfectly correct about a
# state the test is not about.
#
# The tone read is the sheet the runtime appended, never the mark's own — and the two are
# not told apart by their colours. The mark is authored in the accent, so a working page
# paints it the shade it already was, and a reading that took the first rule it found
# would agree with the Leaf icon on the one state where nothing had to have happened.
TAB_TONE = """(want) => {
    const leaf = document.querySelector('.lf-fp-leaf');
    const el = leaf.querySelector('svg[data-lf-icon=leaf]');
    const judged = leaf.getAttribute('data-lf-tone') ?? '';
    const prefix = 'data:image/svg+xml,';
    const href = document.querySelector('link[rel=icon]').getAttribute('href');
    const svg = href.startsWith(prefix)
        ? new DOMParser().parseFromString(
              decodeURIComponent(href.slice(prefix.length)), 'image/svg+xml',
          ).documentElement
        : null;
    const sheets = svg ? [...svg.querySelectorAll('style')] : [];
    const tone =
        sheets.length > 1 ? /fill: ([^}]+) \\}/.exec(sheets.at(-1).textContent)?.[1] : null;
    const dot = getComputedStyle(el).color;
    return VERDICT;
}"""
# The same reading with nothing required of it, for a failure that says what it found.
TAB_AND_DOT = TAB_TONE.replace("VERDICT", "[judged, tone, dot]")
TAB_TONE = TAB_TONE.replace("VERDICT", "judged === want && tone === dot ? tone : null")
# A project widget whose body is entirely supplied at runtime. Two rows deliberately say
# the same word: text and document order cannot identify either one, while each record's
# key can.
DATA_PROJECTION_PAGE = leaf_page(
    "data projection",
    """
<h1 id="title">Deployments</h1>
<p id="lede">Live status follows.</p>
<lf-feed id="deployments" source="deployments"></lf-feed>
""",
)

DATA_PROJECTION_MODULE = """
import { Component, Equal, Html, Mount, Schema, Stream, UiSchema } from '/vendor/effect-ui.js';
import { datumMarks, defineWidget, drawRoot, ShowFailure, widgetProps } from '/runtime/effect-widget.js';
import { offerAttributes } from '/runtime/lib/controls.js';
import { valueDigest } from '/runtime/lib/digest.js';

const tokens = new WeakMap();
const tokenFor = (value) => {
  if (value === null || typeof value !== 'object') return value;
  let token = tokens.get(value);
  if (!token) tokens.set(value, (token = Equal.byReferenceUnsafe({ value })));
  return token;
};

const FeedMessage = UiSchema.TaggedEnum({
  Failed: { token: Schema.Any, reason: Schema.Defect() },
});
const ShowFeed = Mount.makeStream(
  'test/FeedShown',
  { args: { token: Schema.Any } },
  (host, _initial, changes) =>
    Stream.map(changes, ({ token }) => {
      const value = token && typeof token === 'object' ? token.value : token;
      host.value = value;
      try {
        host.show?.(value);
        return Component.noop;
      } catch (reason) {
        return FeedMessage.Failed({ token, reason });
      }
    }),
);

const Feed = Html.component({
  name: 'Feed',
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(Schema.Any),
  }),
  model: Schema.Struct({ failed: Schema.NullOr(FeedMessage.cases.Failed) }),
  message: FeedMessage,
}).make({
  init: () => ({ failed: null }),
  update: { Failed: ($, failed) => $.evolve({ failed: () => failed }) },
  view: (h, { failed }) => {
    const value = h.props.value?.value ?? null;
    const rows = Array.isArray(value) ? value : [];
    const token = tokenFor(value);
    return drawRoot(h, (root) => root
      .onMount(ShowFeed({ token }))
      .children(
        failed?.token === token && ShowFailure(h, { props: { reason: failed.reason } }),
        ...rows.map(({ key, value: words }) =>
          h.p
            .key(key)
            .attrs(datumMarks(key, h.props.value?.origin ? { source: h.props.value.origin.source, value: valueDigest(words) } : null))
            .children(
              words,
              h.button.attrs(offerAttributes('button', 'inspect')).children('Inspect'),
            ),
        ),
      ));
  },
});

export default defineWidget('lf-feed', Feed);
"""


def _source_reading(page_dir, source):
    registry = read_page_registry(page_dir).registry
    return data_model.read_data(page_dir, registry)["sources"][source]


def source_revision(page_dir, source):
    """The revision a reader of `source` receives now, as a comment on a datum with an
    identity records it."""
    return _source_reading(page_dir, source)["revision"]


def value_digest(value):
    """What a widget names a part of its data by (`runtime/lib/digest.js`)."""
    encoded = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    return hashlib.md5(encoded.encode()).hexdigest()[:16]


def patch_value(page_dir, source, datum=None):
    """What a comment on `datum`, a line or file of the patch `source`, records the
    patch holds now: the digest of its file's patch, or of the only file's."""
    path = json.loads(datum)[0] if datum else None
    value = _source_reading(page_dir, source)["value"]
    if isinstance(value, dict):
        [shown] = [
            [file["patch"], file["before"]] if "before" in file else file["patch"]
            for file in value["files"]
            if path in (None, file["path"])
        ]
    else:
        [shown] = [
            section
            for section in re.split(r"(?m)^(?=diff --git )", value)
            if section.startswith("diff --git ")
            and (path is None or section.split("\n", 1)[0].endswith(f" b/{path}"))
        ]
    return value_digest(shown)


def data_projection_page(serve):
    feed = {
        "description": "A project-supplied live feed.",
        "attributes": {
            "properties": {
                "source": {"type": "string"},
            },
            "required": ["id", "source"],
        },
        "content": "empty",
        "inputs": {
            "rows": {
                "contract": "deployment-rows",
                "source": "source",
                "property": "value",
            }
        },
        "example": '<lf-feed id="feed-example" source="deployments"></lf-feed>',
    }
    contract = {
        "description": "Current deployment status rows.",
        "schema": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "key": {"type": "string", "minLength": 1},
                    "value": {"type": "string"},
                },
                "required": ["key", "value"],
                "additionalProperties": False,
            },
        },
    }
    url = serve(
        DATA_PROJECTION_PAGE,
        layer_registry={
            "lf-feed": feed,
            "$data": {"contracts": {"deployment-rows": contract}},
        },
        layer_widgets={"lf-feed.js": DATA_PROJECTION_MODULE},
    )
    d = serve.page_dir
    page_data_model.cmd_data_set(
        d,
        "deployments",
        [
            {"key": "api", "value": "Ready"},
            {"key": "worker", "value": "Ready"},
        ],
    )
    return url
