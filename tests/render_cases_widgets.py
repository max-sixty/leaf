"""Shared widgets browser-integration cases and readings."""

import html

from interact_support import WIDGET_FIXTURES
from render_harness import (
    leaf_page,
)

from leaf.source import anchor_capture as anchor_capture_model
from leaf.source import passages as passages_model
from leaf.source import vocabulary as vocabulary_model
from leaf.source.structure import SourceDocument

# A widget module that fails to link: it imports a name the imported module lacks.
UNLINKED_MODULE = """
import { notExported } from '/runtime/widget-api.js';
export default notExported;
"""
# A page-owned widget whose drawing, delivery and asynchronous preparation can be
# controlled independently, for page and thread-message presentation journeys.
PAGE_WIDGET = (WIDGET_FIXTURES / "local-widget.js").read_text()


PAGE_DECLARATION = {
    "lf-local": {
        "description": "A page-owned local widget.",
        "attributes": {
            "properties": {
                "choice": {"type": "string"},
            },
            "required": ["id"],
        },
        "content": "empty",
        "verbs": {
            "choose": {
                "unit": "widget",
                "record": {"kind": "value", "attr": "choice"},
            }
        },
        "example": '<lf-local id="local-example" choice="idle"></lf-local>',
    }
}


# ---------- anchors written without a browser ----------
# `leaf thread create` writes an anchor by reading the mapped revision; the runtime
# resolves it against the DOM that revision becomes. Nothing static can check that those
# two readings agree, and every way they can come apart — a widget's upgrade, an
# attribute rendered as text, the space a block boundary stands for — only exists
# once the page is loaded.


def written_anchors(page_dir, html, limit=40):
    """Anchors `leaf thread create` would write for windows over a page's own prose,
    less those it notes the file's reading doesn't find once, as a window the page says
    twice or one crossing a fence: what survives is what the command expects the page
    to place."""
    registry = vocabulary_model.load_registry(page_dir)
    text = passages_model.page_passages(SourceDocument(html), registry).text
    words = text.split(" ")
    anchors = []
    for start in range(0, len(words), 3):
        quote = " ".join(words[start : start + 8])
        if len(quote) < 20:
            continue
        anchor, noted = anchor_capture_model.capture_anchor(
            SourceDocument(html), registry, quote, None
        )
        if noted is not None:
            continue
        anchors.append((quote, anchor))
        if len(anchors) == limit:
            break
    return anchors


PICTURE_PAGE = leaf_page(
    "pictures",
    """
<h1 id="t">Pictures</h1>
<p id="p">Two renderings, neither of them the page's own words.</p>
<lf-diagram id="flow"><pre>
graph LR
  A --> B
</pre></lf-diagram>
<lf-code id="tree"><pre><code>feeders/
  mount.py  +2 -2
</code></pre></lf-code>
""",
)
PART_DIAGRAM_PAGE = leaf_page(
    "diagram parts",
    """
<h1 id="t">Request path</h1>
<lf-diagram id="flow"><pre>
graph LR
  S[Start request] --> H[Handle request] --> U[Result]
</pre></lf-diagram>
""",
)
GENERIC_VISUAL_PAGE = leaf_page(
    "registered visual parts",
    """
<h1 id="title">Registered visual parts</h1>
<lf-test-visual id="visual"></lf-test-visual>
""",
)
GENERIC_VISUAL_LAYER: dict[str, dict] = {
    "lf-test-visual": {
        "description": "A generic rendered visual used to exercise Leaf's package contract.",
        "attributes": {
            "properties": {
                "staged": {"type": "boolean"},
                "outer-part": {"type": "string"},
            },
            "required": ["id"],
        },
        "content": "empty",
        "visual": {"prefixes": ["out", "inn", "htm"]},
        "example": '<lf-test-visual id="visual"></lf-test-visual>',
    }
}


def visual_widgets(tag="lf-test-visual"):
    """Serve the visual fixture as `tag`, so several tags can stand on one page."""
    return {f"{tag}.js": (WIDGET_FIXTURES / "visual-fixture.js").read_text()}


GENERIC_VISUAL_WIDGETS = visual_widgets()
# The visual drawn in two steps (`staged`, tests/fixtures/widgets/visual-fixture.ts).
STAGED_VISUAL_PAGE = GENERIC_VISUAL_PAGE.replace(
    '<lf-test-visual id="visual">', '<lf-test-visual id="visual" staged>'
)


def prefixed_visual_layer(*prefixes):
    """The generic visual, its parts bounded by `prefixes` instead."""
    entry = GENERIC_VISUAL_LAYER["lf-test-visual"]
    return {"lf-test-visual": {**entry, "visual": {"prefixes": list(prefixes)}}}


SHADOW_VISUAL_PAGE = leaf_page(
    "shadow visual clipping",
    """
<h1 id="title">Shadow visual clipping</h1>
<lf-test-shadow-visual id="shadow-visual"></lf-test-shadow-visual>
""",
)
SHADOW_VISUAL_LAYER = {
    "lf-test-shadow-visual": {
        "description": "A clipped shadow-root visual used to exercise Leaf's package contract.",
        "attributes": {"required": ["id"]},
        "content": "empty",
        "shadow": True,
        "visual": {"prefixes": ["wid"]},
        "example": '<lf-test-shadow-visual id="shadow-visual"></lf-test-shadow-visual>',
    }
}
SHADOW_VISUAL_WIDGETS = {
    "lf-test-shadow-visual.js": (WIDGET_FIXTURES / "shadow-visual.js").read_text()
}
# Every supported structural diagram whose authored ids reach a drawn box. State
# machines carry nested boxes and ER entities carry attribute tables, while sequence
# and class diagrams exercise source ids outside the flowchart renderer.
TYPED_PARTS_PAGE = leaf_page(
    "typed diagram parts",
    """
<h1 id="t">One runner</h1>
<lf-diagram id="life"><pre>
stateDiagram-v2
  [*] --&gt; Queued
  Queued --&gt; Working
  state Working {
    Fetch --&gt; Build
  }
  Working --&gt; Done
</pre></lf-diagram>
<lf-diagram id="shape"><pre>
erDiagram
  RUNNER {
    string id PK
    string name
  }
  RUNNER ||--o{ JOB : runs
</pre></lf-diagram>
<lf-diagram id="path"><pre>
graph LR
  A["Bold and plain"] --&gt; B[after]
</pre></lf-diagram>
<lf-diagram id="exchange"><pre>
sequenceDiagram
  participant User
  participant Server
  User-&gt;&gt;Server: Request
</pre></lf-diagram>
<lf-diagram id="model"><pre>
classDiagram
  class Job {
    +run()
  }
  class Runner
  Runner --&gt; Job
</pre></lf-diagram>
<lf-diagram id="trend"><pre>
xychart-beta
  title "Checks"
  x-axis [One, Two, Three]
  y-axis "Complete" 0 --&gt; 12
  line [4, 9, 12]
</pre></lf-diagram>
""",
)
# One state inserted above the anchored one, which rebuilds the drawing around it. The
# authored token does not move.
TYPED_PARTS_V2 = leaf_page(
    "typed diagram parts",
    """
<h1 id="t">One runner</h1>
<lf-diagram id="life"><pre>
stateDiagram-v2
  [*] --&gt; Fresh
  Fresh --&gt; Queued
  Queued --&gt; Working
  state Working {
    Fetch --&gt; Build
  }
  Working --&gt; Done
</pre></lf-diagram>
<lf-diagram id="shape"><pre>
erDiagram
  RUNNER {
    string id PK
    string name
  }
  RUNNER ||--o{ JOB : runs
</pre></lf-diagram>
<lf-diagram id="path"><pre>
graph LR
  A["Bold and plain"] --&gt; B[after]
</pre></lf-diagram>
<lf-diagram id="exchange"><pre>
sequenceDiagram
  participant User
  participant Server
  User-&gt;&gt;Server: Request
</pre></lf-diagram>
<lf-diagram id="model"><pre>
classDiagram
  class Job {
    +run()
  }
  class Runner
  Runner --&gt; Job
</pre></lf-diagram>
<lf-diagram id="trend"><pre>
xychart-beta
  title "Checks"
  x-axis [One, Two, Three]
  y-axis "Complete" 0 --&gt; 12
  line [4, 9, 12]
</pre></lf-diagram>
""",
)
PART_DIAGRAM_V2 = leaf_page(
    "diagram parts",
    """
<h1 id="t">Request path</h1>
<lf-diagram id="flow"><pre>
graph LR
  U[Result]
  H[Handle request]
  S[Start request]
  S --> H
  H --> U
</pre></lf-diagram>
""",
)
# A drawing that can't narrow to a desktop column: a row of six calls side by side,
# named by identifiers no wrapping shortens, in a top-down layout, which Pele doesn't
# turn. Where a drawing still outgrows its box, it scrolls there.
FAN_OUT = """\
flowchart TD
  Gate[handle_request] --> A[read_session_cookie] &amp; B[check_request_origin] &amp; C[verify_signed_token]
  Gate --> D[load_session_record] &amp; E[apply_rate_limit] &amp; F[write_audit_entry]
"""


def chart_markup(chart_id: str, body: str) -> str:
    """An lf-chart whose body is `body`, a Plot expression for Plot.plot's options."""
    return f'<lf-chart id="{chart_id}"><pre>\n{html.escape(body, quote=False)}\n</pre></lf-chart>'


# Widgets that declare each width beside one that declares none, so what the assertions
# turn on is the declaration and not the tag: the board takes all the room, the diff the
# capped width from the prose's edge, and the code block keeps the column.
WIDE_AND_NARROW_PAGE = leaf_page(
    "room",
    """
<h1 id="t">Release</h1>
<p id="prose">The board is as wide as its columns are; this sentence is not.</p>
<lf-board id="sprint">
  <lf-column id="col-todo" label="Todo">
    <lf-card id="card-heater" label="Heated perch"><strong>Heated perch</strong> Wire the south feeder.</lf-card>
  </lf-column>
  <lf-column id="col-doing" label="Doing">
    <lf-card id="card-baffle" label="Squirrel baffle"><strong>Squirrel baffle</strong></lf-card>
  </lf-column>
  <lf-column id="col-review" label="Review"></lf-column>
  <lf-column id="col-done" label="Done"></lf-column>
</lf-board>
<lf-diff id="wide-patch"><pre>
diff --git a/feeders/mount.py b/feeders/mount.py
--- a/feeders/mount.py
+++ b/feeders/mount.py
@@ -1,2 +1,2 @@
 def bracket():
-    return "plastic"
+    return "steel"
</pre></lf-diff>
<lf-code id="patch"><pre><code class="language-python">
def bracket():
    return "steel"
</code></pre></lf-code>
""",
)

# A patch with the two things the shipped review has and a one-hunk fixture cannot: more
# than one hunk in a file, and a line far longer than the box it renders in. Every hunk is
# the same six lines — one leading context, the change, three trailing — so the `@@` counts
# are the same arithmetic each time and the line a walk should land on is the number in
# the header beside it. The long line is a real one: 46 files of Rust and Markdown put the
# worst overhang at 2,563px, and this is a comment sentence of about that width.
_LONG = (
    "The comparison base is the merge-base with the default branch, or with its "
    "upstream when the branch was pushed from a fork, so a review reads the same "
    "way whichever remote it came from and nothing here depends on the checkout."
)


def _hunk(start, was, now):
    """One hunk: context, the change, three more context. Old and new both count five."""
    return (
        f"@@ -{start},5 +{start},5 @@\n"
        f" def line_{start}():\n"
        f"-    return {was}\n"
        f"+    return {now}\n"
        f"     # first tail\n"
        f"     # second tail\n"
        f"     # third tail\n"
    )


MULTI_HUNK_PATCH = (
    "diff --git a/app/handlers.py b/app/handlers.py\n"
    "--- a/app/handlers.py\n"
    "+++ b/app/handlers.py\n"
    + _hunk(1, '"old first"', '"new first"')
    + _hunk(40, '"old second"', '"new second"')
    + _hunk(80, '"old third"', f'"{_LONG}"')
    + "diff --git a/app/routes.py b/app/routes.py\n"
    "--- a/app/routes.py\n"
    "+++ b/app/routes.py\n" + _hunk(200, '"old route"', '"new route"')
)


def _filler(name, count):
    return "".join(
        f"<p id='{name}-{n}'>The handler change, described at length, paragraph {n}.</p>"
        for n in range(count)
    )


# Bound to a feed rather than written inline, because that is the form a review arrives in
# and the only one whose lines are commentable data: its marks label each retained row by file,
# side and source line, which is the coordinate a remark on a line is recorded at.
# Prose either side of it so the patch has somewhere to be scrolled from and somewhere to
# be scrolled to — a page whose whole diff fits on screen proves nothing about a header
# staying put while its rows go past, and one whose diff ends at the document's foot
# cannot be scrolled far enough to find out.
LONG_LINE_DIFF_PAGE = leaf_page(
    "patch",
    "<h1 id='t'>Review</h1>"
    + _filler("lead", 30)
    + '<lf-diff id="patch" source="review-patch"></lf-diff>'
    + _filler("tail", 30),
)


# Where the two things in the right margin stand, and how much of the board is over the
# controls. The controls stand in the rail, and they hang off the column rather than out
# of the rail's strip, so the strip's own edge says nothing about where they are.
RAIL_BAND_PAGE = leaf_page(
    "rail band",
    """
<h1 id="t">Release</h1>
<lf-suggestion id="sug-copy">
  <lf-old><p id="old-line">Refill every feeder each morning.</p></lf-old>
  <lf-new><p>Refill a feeder when its camera shows it half-empty.</p></lf-new>
</lf-suggestion>
<lf-board id="plan">
  <lf-column id="r1" label="Todo"><lf-card id="rk1" label="One">    <strong>One</strong> <lf-suggestion id="sug-card">
      <lf-old><p>By hand.</p></lf-old>
      <lf-new><p>On the timer.</p></lf-new>
    </lf-suggestion></lf-card></lf-column>
  <lf-column id="r2" label="Doing"></lf-column>
  <lf-column id="r3" label="Done"></lf-column>
</lf-board>
<p id="gap" style="margin-block: 600px">Prose far enough below the changes that no row
reaches this part of the page.</p>
<lf-board id="later">
  <lf-column id="l1" label="Todo"><lf-card id="lk1" label="Two"><strong>Two</strong></lf-card></lf-column>
  <lf-column id="l2" label="Done"></lf-column>
</lf-board>
""",
)


# A board with more columns than the room holds, so every one of them is at the floor the
# theme states and the board scrolls for the rest — the case the floor exists to decide.
# The cards carry ordinary English rather than identifiers: a path or a sha has nowhere to
# break and breaking one is the page-wide bargain, where `documented` breaking across two
# lines is a column narrower than the word it has to show.
SQUEEZED_BOARD_PAGE = leaf_page(
    "squeezed board",
    """
<h1 id="t">Sprint</h1>
<lf-board id="crowd">
"""
    + "".join(
        f"""  <lf-column id="sq-col-{i}" label="Lane {i}">
    <lf-card id="sq-card-{i}" label="Perch {i}">    <strong>Perch {i}</strong> The warden has documented every reading she takes at dawn.</lf-card>
  </lf-column>
"""
        for i in range(8)
    )
    + """</lf-board>
""",
)


# A page hanging apparatus of its own in the margin, level with a wide widget. The theme
# has no rule for a project's own furniture and cannot — this is the case the two claims
# in it are declarations of, seen from the side where nobody has declared anything.
OWN_MARGIN_FURNITURE = WIDE_AND_NARROW_PAGE.replace(
    '<main class="layout-column">',
    "<main class=\"layout-column\">\n<div id='own-rail' style='position: absolute; left: 100%;"
    " margin-left: 22px; top: 0; width: 160px; height: 600px'>Mine.</div>",
)


# The question's group is named by `aria-label`, so aiming at its heading, which carries
# no id, aims at the question.
WHERE_I_STAND_PAGE = leaf_page(
    "where i stand",
    """
<h1 id="t">Current location</h1>
<p id="p1">A first passage, with a <a href="https://example.invalid/spec">link into the
spec</a> so the walk has somewhere to stand that is not a decision.</p>
<lf-group id="shape-decision" label="Which material?"><h2>Which material?</h2>
<lf-options id="shape">
  <lf-option id="sh-steel" label="Steel"><strong>Steel</strong> Galvanised, and the
  <a href="https://example.invalid/steel">spec for it</a> is short.</lf-option>
  <lf-option id="sh-cedar" label="Cedar"><strong>Cedar</strong> Cheap; needs sealing.</lf-option>
</lf-options></lf-group>
<section id="settled-decision"><h2>Should we keep it?</h2>
<lf-options id="settled" settled>
  <lf-option id="st-keep" label="Keep it" selected><strong>Keep it</strong> Decided last week, with the
  <a href="https://example.invalid/keep">note behind it</a>.</lf-option>
  <lf-option id="st-drop" label="Drop it"><strong>Drop it</strong> The alternative.</lf-option>
</lf-options></section>
<p id="p2">A passage carrying
<lf-suggestion id="sug-window">
  <lf-old>Refill every feeder each morning.</lf-old>
  <lf-new>Refill when the camera shows it half-empty.</lf-new>
</lf-suggestion></p>
""",
)
