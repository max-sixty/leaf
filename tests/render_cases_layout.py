"""Shared layout browser-integration cases and readings."""

import hashlib
import io
import json
import math
import struct
import zlib

from axe_playwright_python.sync_playwright import Axe
from leaf_support import run_leaf
from PIL import Image
from playwright.sync_api import expect
from render_harness import (
    LONG_PAGE,
    leaf_page,
    panel_settled,
    picture_flagged,
    rendered,
    rgb_pixel,
    wait_for_probe,
)

from leaf_dev.browser import open_questions

# Two wrappers that generate no box, differing only in whether anything inside them
# does. `#veiled` is a shape any page can write in a line — it is the control: the gate
# must not report it, or it reports every page that styles a wrapper away. `#ghost` is
# the same wrapper with its words loose inside it, where there is nothing at all for a
# mark to hang on.
UNMARKABLE_PAGE = LONG_PAGE.replace(
    "</main>",
    "<div id='veiled' style='display: contents'>"
    "<p id='seen'>Words in a box of their own.</p></div>"
    "<div id='ghost' style='display: contents'>Words in no box at all.</div>\n</main>",
)
# One question, so a page has something in Questions.
ONE_QUESTION = (
    '<lf-group id="go-decision" label="Ship it?"><h2 id="go-decision-h">Ship it?</h2>'
    '<lf-options id="go">'
    '<lf-option id="go-yes" label="Yes"><strong>Yes</strong></lf-option>'
    '<lf-option id="go-no" label="No"><strong>No</strong></lf-option>'
    "</lf-options></lf-group>"
)


def toggle_questions(page, open=True):
    """Open the panel's Questions view from the Leaf icon, or close it by its ✕, and
    wait for it to stand or go."""
    if open:
        open_questions(page)
    else:
        page.locator(".lf-fp-close").click()
    panel_settled(page, open=open, view="work-list" if open else None)


# Two sets, because pointing at a control and pressing it are different questions.
#
# What must hold still is everything a user aims at, however the widget that built
# one made it: the runtime's real buttons and selects, the spans a view marks with
# `selectableAttributes`, a tab, a pick mark, a reference. Naming the ways a control is
# constructed rather than the widgets that construct them is what lets a twelfth
# widget's join this sweep without editing it.
NEIGHBOUR = (
    "[data-lf-offer], [role=tab], [role=button], .lf-btn, .lf-pick, "
    "button, select, summary, a[href]"
)
# What this sweep presses is narrower, and both exclusions are about the press landing
# rather than about the control. A <select> opens a native popup the page cannot see and
# the next click closes instead of pressing — so a sweep pressing one can pass while
# pressing nothing at all, the shape of vacuous pass AGENTS.md is about. A link is a
# user's control and its press is a scroll, so it belongs to the set above and has
# nothing here to disturb.
PRESS = "[data-lf-offer], [role=tab], [role=button], .lf-btn, .lf-pick, button, summary"


def unfolded_button(control):
    """Return a secondary margin entry, opening `…` only for a larger peer set.

    A single peer is already visible. In either posture the contribution's real
    control stays with its owner and the visible proxy forwards the user's press.
    Asking this helper for a primary still fails: it has no secondary proxy.
    """
    item = control.locator(
        "xpath=ancestor::*[contains(concat(' ', normalize-space(@class), ' '),"
        " ' lf-margin-cluster ')][1]"
    )
    more = item.locator(":scope > .lf-margin-more")
    if more.is_visible():
        more.click()
    options = item.locator(":scope > .lf-margin-options")
    expect(options).to_be_visible()
    return options.get_by_role(
        "button", name=control.get_attribute("aria-label"), exact=True
    )


def page_at_rest(page):
    """Render the known edge, finish finite motion, then render its ending."""
    rendered(page)
    wait_for_probe(page, "pageSettled")
    rendered(page)


def displaced(before, boxes, news=False):
    """Which of the watched controls are somewhere else, in the failure's own words.

    A control that is hidden or removed reads None and is left out: it was put away
    rather than moved, which is a thing both sweeps below deliberately allow.

    `news` reads the rule for a change nobody gestured (`browser/AGENTS.md`,
    "The page holds still under the user's aim"): a box whose own words changed may grow or shrink into free room, so its
    width is its own, but its place is not, and no other box may move or resize. The
    free room may lie on either side: a box packed against the run to its right grows
    leftward into the room before it, and the edge that holds still is its place. A box that grew by pushing its neighbours still fails, as
    they do."""

    # Either engine moves a box by at least its layout unit, 1/64 px in Chromium and
    # 1/60 px in Firefox, but Firefox reads an edge through float32, so an edge that holds
    # still while its box's width changes can read a hundred-thousandth of a pixel off.
    def same(a, b):
        return abs(a - b) < 0.01

    def moved(was, now):
        if now is None:
            return False
        if news and was[4] != now[4]:
            held = same(was[0], now[0]) or same(was[2], now[2])
            return not held or not same(was[1], now[1]) or not same(was[3], now[3])
        return not all(same(a, b) for a, b in zip(was[:4], now[:4], strict=True))

    return [
        f"{name} moved by "
        f"{[round(float(a - b), 1) for a, b in zip(now[:4], was[:4], strict=True)]} (left, top, right, bottom)"
        for name, was, now in zip(before["names"], before["boxes"], boxes, strict=True)
        if moved(was, now)
    ]


def aim_targets(page_dir):
    """Everything an ⌥-press can land on that something is waiting to answer.

    Every control however its widget built one, and every element of the vocabulary,
    whose handlers sit on the widget rather than on a control — an option is picked by
    clicking its prose. The vocabulary is read from the page's own registry rather than
    listed, so the twelfth widget is swept by existing. Prose has no handler at all, so
    one press into it proves what fifty would."""
    registry = json.loads(run_leaf("page", "reference", page_dir).stdout)
    tags = ", ".join(name for name in registry if name.startswith("lf-"))
    return f":is({PRESS}, {tags}):not(.lf-chrome *)"


# Where in a target to aim, asked of the rendered page rather than assumed: near its
# leading corner, since the middle of a container is usually one of its children, and only
# where the point is really the target's, read through open shadow roots as
# `render_aim.cursor_at` reads it — an element under the panel or clipped to nothing is
# somewhere no aim can land, which is a skip rather than a failure.
AIM_POINT = """(el) => {
  const r = el.getBoundingClientRect();
  const spots = [[r.left + Math.min(8, r.width / 2), r.top + Math.min(8, r.height / 2)],
                 [r.left + r.width / 2, r.top + r.height / 2]];
  for (const [x, y] of spots) {
    let at = document.elementFromPoint(x, y);
    for (let inner = at?.shadowRoot?.elementFromPoint(x, y); inner && inner !== at;
         inner = at.shadowRoot?.elementFromPoint(x, y))
      at = inner;
    for (; at; at = at.parentElement ?? at.getRootNode().host)
      if (at === el) return [x, y];
  }
  return null;
}"""
# The promise itself, read where the runtime states it: the aimed box wears `data-lf-aimed`
# (readings/target-paint.js, `paintAim`) and draws the aim round itself. The anchored comment box's own mark
# then stands on that same item once the press is made, so the aim's answer before the
# press and the draft's after it agreeing is the promise being kept.
AIMED = (
    """() => document.querySelector("[data-lf-aimed]")?.closest("[id]")?.id ?? null"""
)
# A mark round a box, read off the box that draws it as its own outline (element-marks.css,
# "Every runtime mark on a box is drawn by the box itself"): the outline's style, width,
# colour and offset, whether the box cuts its band to brackets (`brackets`), the box's
# border box (`box`) and `ring`, the rectangle the outline's outer edge stands on: the box
# grown by its offset and width. Null where the box draws no outline.
MARK = """(box) => {
  const s = getComputedStyle(box);
  if (s.outlineStyle === "none") return null;
  const width = parseFloat(s.outlineWidth) || 0;
  const offset = parseFloat(s.outlineOffset) || 0;
  const r = box.getBoundingClientRect();
  const grow = offset + width;
  return {
    style: s.outlineStyle, width, offset, color: s.outlineColor,
    brackets: s.clipPath !== "none",
    box: {left: r.left, top: r.top, right: r.right, bottom: r.bottom},
    ring: {left: r.left - grow, top: r.top - grow, right: r.right + grow,
           bottom: r.bottom + grow},
  };
}"""
# A mark on a drawing's part, read off the shapes the part draws (surfaces.css, "A
# drawing's part"): the part's own outline style, which the mark leaves at none, and
# each shape's stroke as [colour, width], which the mark sets.
DRAWN_MARK = """(part) => {
  const shapes = "path, rect, circle, ellipse, line, polyline, polygon";
  const drawn = part.matches(shapes) ? [part] : [...part.querySelectorAll(shapes)];
  return {
    outline: getComputedStyle(part).outlineStyle,
    strokes: drawn.map((shape) => {
      const s = getComputedStyle(shape);
      return [s.stroke, parseFloat(s.strokeWidth)];
    }),
  };
}"""


def assert_drawn_in(part, ink, width):
    """A drawing's part wears its mark along each shape it draws: every shape stroked
    in `ink` at `width` CSS px, and no outline round the part."""
    drawn = part.evaluate(DRAWN_MARK)
    assert drawn["outline"] == "none" and drawn["strokes"], drawn
    assert all(stroke == [ink, width] for stroke in drawn["strokes"]), (drawn, ink)


# The item the draft stands on, which is not always the element wearing the outline: a
# mark hangs on the boxes its element shows through, and a display: contents wrapper shows
# through its slots. Reading the raw id would say the promise was broken for every
# suggestion on every example, while a reading of the outline's own element passes
# vacuously, the outline sitting on a wrapper that draws nothing.
DRAFT_MARK = """() =>
  document.querySelector("[data-lf-mark~=pending]")?.closest("[id]")?.id ?? null"""
# Where focus ended up, which is the effect a press has that leaves no mark in the markup:
# every press Leaf builds takes focus, a native control by itself and a selectable span
# by the tabindex its view gives it, so a press the page received lands on the control,
# where the aim's own leaves focus to the anchored comment box it opened.
FOCUS_IN_PAGE = """() => {
  const at = document.activeElement;
  return !!at && at !== document.body && !at.closest(".lf-chrome");
}"""
MARK_PAD = 6  # CSS px of ground kept around the element in the clip
MARK_NEAR = 12  # per channel, wide enough for the stroke's antialiased shoulder only


def token_colour(page, name):
    """What a theme token resolves to on this page, as the browser serializes it.

    The mark's own reading is no reading at all: taken off the marked element's
    `outlineColor`, every measurement below is against whatever that rule happens to
    say, so pointing the marked element's outline rule at the accent leaves the gate
    green. The token is the thing the rule is supposed to name, so the colour comes
    from there and the rule is checked against it."""
    return page.evaluate(
        """(name) => {
        const probe = document.createElement('span');
        probe.style.color = `var(${name})`;
        document.body.append(probe);
        const seen = getComputedStyle(probe).color;
        probe.remove();
        return seen;
    }""",
        name,
    )


def button_radius(page):
    """Resolve the shared margin entry corner through the page's own theme token."""
    return page.evaluate(
        """() => {
        const probe = document.createElement('span');
        probe.style.borderRadius = 'var(--lf-r)';
        document.body.append(probe);
        const seen = getComputedStyle(probe).borderRadius;
        probe.remove();
        return seen;
    }"""
    )


def mark_edges(page, ident, ink, outset=None):
    """How wide the mark is painted on each side of an element, in device pixels.

    `outset` names, in CSS px, how far out from the element's edge the mark's outer
    edge stands on each side it doesn't start at the edge, as a region's ring does at
    its room (base.css); each scan then starts there and counts in.

    Geometry can't answer this and neither can the computed style: the mark is an
    outline, so every rect is identical whether the stroke survived or something
    painted over it, and `outlineWidth` is what was asked for rather than what
    landed. Pixels are the only reading — the same recourse the draft's focus ring
    needed, one screenshot up from a byte comparison because the four sides have to
    be compared with each other rather than with an earlier frame.

    Each scan starts at the element's own edge and stops at the first pixel that
    isn't the mark's colour, because counting the first ink-coloured run *anywhere*
    along the scanline reads an accent status dot sitting in the clip's own padding as
    "mark" on a side the mark never reached, and a marked code block would count its
    identifiers. What follows from that is the tolerance too — ±12 per channel admits
    the stroke's antialiased shoulder and nothing else, where ±40 reaches both
    --lf-accent and --lf-syn-name.

    Three samples a side, returned as a set rather than a majority. A majority is a
    vote for the mark being intact when part of the edge has been painted over, which
    is the failure this exists to catch; a disagreement is the finding, so the caller
    sees {1, 0} rather than 1.

    The clip is squared off to whole CSS pixels first, and each side is then asked for
    its own ground, because a leaf page's boxes do not land on whole pixels — 17px of
    body serif at a line-height of 1.6 is 27.2px a line, so a widget's height is a stack
    of fractions. A clip is asked for in CSS pixels and answered in device ones, and
    Chrome truncates the rect to whole CSS pixels before it scales, taking the fraction
    off the bottom, which can put the element's own edge two device pixels from where
    MARK_PAD says it is — outside the window below — so a stroke painted whole on all
    four sides would read as half of one along the bottom. Squaring the clip is what
    makes that loss nothing to model rather than something to allow for.

    The edge is then snapped in CSS space and scaled, in that order, because that is the
    order Blink paints in: the painted edge lands at `floor(ground + 0.5) * scale`, and
    multiplying first makes `round(gap * scale)` disagree with it — by a pixel the window
    below covers, until a scale of 4 makes it two. The window is kept for a device
    pixel of engine drift either side."""
    outset = outset or {}
    pad = MARK_PAD + max(outset.values(), default=0)
    box = page.locator(f"#{ident}").bounding_box()
    clip = {"x": math.floor(box["x"] - pad), "y": math.floor(box["y"] - pad)}
    clip["width"] = math.ceil(box["x"] + box["width"] + pad) - clip["x"]
    clip["height"] = math.ceil(box["y"] + box["height"] + pad) - clip["y"]
    fits = page.evaluate(
        """([x, y, w, h]) => x >= 0 && y >= 0
             && x + w <= innerWidth && y + h <= innerHeight""",
        [clip["x"], clip["y"], clip["width"], clip["height"]],
    )
    assert fits, (
        f"#{ident} is not wholly on screen with the {pad}px around it this squares "
        f"off, and a screenshot clip is the viewport's: scroll it in and size the "
        f"viewport to it first, or the scans measure a truncated image"
    )
    image = Image.open(io.BytesIO(page.screenshot(clip=clip))).convert("RGB")
    width, height = image.size
    scale = page.evaluate("() => devicePixelRatio")
    # The image is the squared clip and nothing else — asserted rather than assumed,
    # because the trailing scans count in from the far edge, so a single row of slack
    # there reads as a stroke a pixel thin and names the element rather than the shot.
    assert (width, height) == (clip["width"] * scale, clip["height"] * scale), (
        f"the clip asked for {clip['width']}x{clip['height']} CSS px at dpr {scale} and "
        f"came back {width}x{height} device px: every scan below counts from an edge "
        f"this arithmetic no longer locates"
    )
    # Each side's own ground, since squaring the clip is not symmetric: MARK_PAD plus
    # whatever that side's rounding added. Snapped in CSS space and then scaled, per the
    # docstring — and a trailing side counts in from the far end of a clip whose width is
    # a whole number, which flips the half, so the two directions round opposite ways.
    lead = {
        "top": box["y"] - clip["y"] - outset.get("top", 0),
        "left": box["x"] - clip["x"] - outset.get("left", 0),
    }
    trail = {
        "bottom": clip["y"]
        + clip["height"]
        - box["y"]
        - box["height"]
        - outset.get("bottom", 0),
        "right": clip["x"]
        + clip["width"]
        - box["x"]
        - box["width"]
        - outset.get("right", 0),
    }
    edge = {s: round(math.floor(g + 0.5) * scale) for s, g in lead.items()}
    edge |= {s: round(math.ceil(g - 0.5) * scale) for s, g in trail.items()}

    def stroke(scan, at):
        """Mark-coloured pixels contiguous with the element's edge, and no others."""
        inked = [
            all(abs(a - b) <= MARK_NEAR for a, b in zip(pixel, ink, strict=True))
            for pixel in scan
        ]
        start = next((i for i in range(at - 1, at + 2) if inked[i]), None)
        if start is None:
            return 0
        seen = 0
        while start + seen < len(inked) and inked[start + seen]:
            seen += 1
        return seen

    def quarters(size):
        return (size // 4, size // 2, 3 * size // 4)

    columns = [
        [rgb_pixel(image, (x, y)) for y in range(height)] for x in quarters(width)
    ]
    rows = [[rgb_pixel(image, (x, y)) for x in range(width)] for y in quarters(height)]
    return {
        "top": {stroke(c, edge["top"]) for c in columns},
        "bottom": {stroke(c[::-1], edge["bottom"]) for c in columns},
        "left": {stroke(r, edge["left"]) for r in rows},
        "right": {stroke(r[::-1], edge["right"]) for r in rows},
    }


# One line past any phone column, so the box a diff renders in has to scroll and the
# rule is the one on trial rather than the fit.
WIDE_DIFF_PAGE = leaf_page(
    "wide diff",
    """
<h1 id="t">A diff wider than the column</h1>
<lf-diff id="wide-diff"><pre>
diff --git a/client/offline/merge.ts b/client/offline/merge.ts
--- a/client/offline/merge.ts
+++ b/client/offline/merge.ts
@@ -18 +18 @@ export function merge(base: Doc, mine: Edit[], theirs: Edit[]): Doc {
-  return apply(base, [...theirs, ...mine]);
+  const clash = theirs.find((t) =&gt; t.field === edit.field &amp;&amp; t.at &gt; edit.at);
</pre></lf-diff>
""",
)


def serious_axe_violations(page, skipped_rules=()):
    """Serious/critical WCAG A/AA findings in accessible documents, with a report.
    `skipped_rules` names axe rules left unrun, for a gap a dependency owns.

    `scrollable-region-focusable` is skipped because axe-core checks for static
    `tabindex` or focusable descendants (its rule targets "accessible by keyboard in
    Safari") rather than native keyboard-focusable scrollers under Leaf's Chrome 132
    floor (`browser/browser-support.md`, `browser/runtime/dom/reach.ts`)."""
    axe = Axe()
    disabled = {"scrollable-region-focusable", *skipped_rules}
    options = {
        "runOnly": {
            "type": "tag",
            "values": [
                "wcag2a",
                "wcag2aa",
                "wcag21a",
                "wcag21aa",
                "wcag22a",
                "wcag22aa",
            ],
        },
        "resultTypes": ["violations"],
        "iframes": False,
        "rules": {rule: {"enabled": False} for rule in disabled},
    }
    violations = []
    for frame in accessible_documents(page):
        for violation in axe.run(frame, options=options).response["violations"]:
            if violation["impact"] not in {"serious", "critical"}:
                continue
            violations.append({**violation, "document": frame.url})
            for node in violation["nodes"]:
                node["boxes"] = _axe_boxes(frame, node)
                for selector in node["target"]:
                    element = frame.evaluate_handle(AXE_TARGET, selector).as_element()
                    if element is not None:
                        picture_flagged(
                            frame.page,
                            element,
                            f"{violation['id']}: {axe_selector(selector)}",
                        )
    report = "\n\n".join(
        f"{violation['document']}: {violation['id']} ({violation['impact']}): {violation['help']}\n"
        + "\n".join(
            "  {}: {}\n{}".format(
                ", ".join(axe_selector(sel) for sel in node["target"]),
                node["failureSummary"],
                node["boxes"],
            )
            for node in violation["nodes"]
        )
        for violation in violations
    )
    return violations, report


def _axe_boxes(frame, node):
    """Where a flagged node and each node axe relates to it (the neighbour or cover a
    target-size finding measured, the background a contrast finding read) stand just
    after axe runs. A finding that a passing state of the page caused, which the picture
    taken later no longer shows, can then still be diagnosed from the report."""
    related = {
        axe_selector(sel): sel
        for check in node["any"] + node["all"] + node["none"]
        for related_node in check["relatedNodes"]
        for sel in related_node["target"]
    }
    lines = []
    for label, selectors in [("at", node["target"]), ("beside", related.values())]:
        for sel in selectors:
            box = frame.evaluate(
                f"s => {{ const el = ({AXE_TARGET})(s); if (!el) return null;"
                " const r = el.getBoundingClientRect();"
                " return [r.left, r.top, r.width, r.height]; }",
                sel,
            )
            where = "{:.1f},{:.1f} {:.1f}x{:.1f}px".format(*box) if box else "not found"
            lines.append(f"    {label} {axe_selector(sel)}: {where}")
    return "\n".join(lines)


def axe_selector(selector):
    """An axe target's selector as one line: a target inside a shadow tree arrives as a
    selector chain (a list), one hop per root."""
    return selector if isinstance(selector, str) else " >>> ".join(selector)


def accessible_documents(page):
    """The root and visible child documents Axe must inspect individually.

    Parent-to-child messages warn on sandboxed frames with opaque origins. Running
    each exposed frame directly reads it without that cross-origin message path.
    """

    def exposed(frame):
        yield frame
        for child in frame.child_frames:
            element = child.frame_element()
            if element.is_visible() and element.evaluate(
                """element => {
                  for (let current = element; current; current = current.getRootNode().host) {
                    if (current.closest('[aria-hidden="true"], [inert]')) return false;
                  }
                  return true;
                }"""
            ):
                yield from exposed(child)

    yield from exposed(page.main_frame)


# The element at an axe target's selector within one document: a list is a chain of
# shadow roots, one selector per root.
AXE_TARGET = """(selector) => {
  let el = document;
  for (const hop of [].concat(selector)) el = (el.shadowRoot ?? el).querySelector(hop);
  return el;
}"""
# Whether boxes that paint nothing are all that stand over these words: no background
# colour or image, border, shadow, or replaced content. Axe finds what stands over words
# by geometry and ignores pointer-events, so such a box hides words from it that no
# reader loses. A painted box over words, as a scroller's edge fade or a margin pin is,
# covers them for the reader too, where the layer's own rules put it. Axe also reads a
# box's whole extent, where an ancestor's overflow clip leaves the reader only part of it:
# a shortened line's inline words run on past its ellipsis, under the words beside it.
# Such a box stands over only the words its visible part reaches; words it reaches only
# in axe's geometry go unmeasured, as any word beside an ellipsis can.
UNDER_EMPTY_BOXES = r"""(el) => {
  const paints = (box) => {
    if (/^(img|svg|canvas|video|iframe|object|embed)$/i.test(box.localName)) return true;
    const s = getComputedStyle(box);
    const seen = (colour) => !/^(transparent|rgba\(.*,\s*0\)|color\(.* \/ 0\))$/.test(colour);
    return seen(s.backgroundColor) || s.backgroundImage !== 'none' || s.boxShadow !== 'none'
      || s.filter.includes('drop-shadow')
      || ['Top', 'Right', 'Bottom', 'Left'].some((side) =>
        parseFloat(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== 'none'
        && seen(s[`border${side}Color`]));
  };
  const words = el.getBoundingClientRect();
  const reaches = (box) => {
    let { left, top, right, bottom } = box.getBoundingClientRect();
    for (let up = box.parentElement ?? box.getRootNode().host; up;
         up = up.parentElement ?? up.getRootNode().host) {
      const s = getComputedStyle(up);
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const clip = up.getBoundingClientRect();
      if (s.overflowX !== 'visible') [left, right] = [Math.max(left, clip.left), Math.min(right, clip.right)];
      if (s.overflowY !== 'visible') [top, bottom] = [Math.max(top, clip.top), Math.min(bottom, clip.bottom)];
    }
    return Math.max(left, words.left) < Math.min(right, words.right)
      && Math.max(top, words.top) < Math.min(bottom, words.bottom);
  };
  axe.setup();
  try {
    const over = axe.commons.dom.getTextElementStack(el).flatMap((stack) =>
      stack.slice(0, stack.indexOf(el)).filter((box) => !box.contains(el) && reaches(box)));
    return over.length > 0 && !over.some(paints);
  } finally {
    axe.teardown();
  }
}"""


def overlapped_words(page):
    """Words axe read no contrast for because a box that paints nothing stands over them.

    Axe answers these as incomplete, not as violations, so a sweep keeping violations
    alone passes words it never measured. A window-sized transparent layer over the
    first screen hides every word under it this way. The run reads the same
    exposed documents as `serious_axe_violations`."""
    axe = Axe()
    unread = []
    for frame in accessible_documents(page):
        result = axe.run(
            frame,
            options={
                "runOnly": {"type": "rule", "values": ["color-contrast"]},
                "resultTypes": ["incomplete"],
                "iframes": False,
            },
        )
        for rule in result.response["incomplete"]:
            for node in rule["nodes"]:
                if not any(
                    isinstance(check.get("data"), dict)
                    and check["data"].get("messageKey") == "bgOverlap"
                    for check in node["any"]
                ):
                    continue
                words = node["target"]
                element = frame.evaluate_handle(AXE_TARGET, words)
                if frame.evaluate(UNDER_EMPTY_BOXES, element):
                    said = " >>> ".join(words)
                    picture_flagged(
                        frame.page, element.as_element(), f"unread words: {said}"
                    )
                    unread.append(f"{frame.url}: {said}")
    return unread


def solid_png(width: int, height: int, rgb: tuple, patch: tuple = ()) -> bytes:
    """A solid-colour PNG, written here rather than committed, so the pair a shot
    test flips between is two files whose only difference is the one the test made.
    `patch` is `(x, y, width, height, rgb)`, a rectangle painted in another colour."""
    rows = [bytearray(bytes(rgb) * width) for _ in range(height)]
    if patch:
        x, y, w, h, colour = patch
        for row in rows[y : y + h]:
            row[x * 3 : (x + w) * 3] = bytes(colour) * w
    raw = b"".join(b"\x00" + bytes(row) for row in rows)

    def chunk(tag, data):
        body = tag + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw))
        + chunk(b"IEND", b"")
    )


SHOTS = {
    "before": solid_png(600, 300, (210, 220, 235)),
    "after": solid_png(600, 300, (235, 215, 205)),
}
SHOT_SRC = {
    k: f"/media/{hashlib.sha256(v).hexdigest()[:16]}.png" for k, v in SHOTS.items()
}
SHOT_PAGE = LONG_PAGE.replace(
    "</main>",
    f"""<p id="lede">What moved, in words, because the picture cannot say it.</p>
<lf-shot id="shot-nav" view="slider" alt="the navigation rail"
         before="{SHOT_SRC["before"]}" after="{SHOT_SRC["after"]}"></lf-shot>
</main>""",
)


def shown_frames(page):
    return page.evaluate("""() => [...document.querySelectorAll('.lf-shotframe')]
        .filter(f => getComputedStyle(f).visibility === 'visible')
        .map(f => f.dataset.lfState)""")


# A diagram body the renderer refuses outright: a family it does not implement is
# refused at the header, which is where the widget fails soft on any page, gated or not.
UNPARSABLE_DIAGRAM = LONG_PAGE.replace(
    "</main>",
    "<lf-diagram id='d-broken'><pre>\nleaf-unsupported\n  Ada,Review,3\n</pre></lf-diagram>\n</main>",
)
