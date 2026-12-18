"""The pin catalogue: small pieces of page, ordinary or pathological, with comments
anchored in them (`CASES`), and what a pin standing for one may not cover (`faults`).

The catalogue is small, and its cases are the shapes that came to mind for a pin to
sit on, not ones picked because the placement handles them well; add one whenever a
page shows a placement that looks wrong. Every case stands on one page with no Layout
(`source`), so `main` fills the window and no rail stands beside it: each comment
takes a pin.

`leaf-dev placement pins` draws each case at each of `VIEWPORTS` beside the faults
read there, and `tests/browser/margin/test_pins.py` asserts that every case at every
viewport has no fault beyond the kinds its `allow` accepts. So a case that shows a bad
placement goes into `CASES`; the test then fails until the placement is fixed, or the
case accepts that fault and says why in `why`, which the command's page shows.
"""

from dataclasses import dataclass, field
from html import escape
from math import hypot

from leaf_dev.browser import QUOTE_RANGE

# How far a pin may stand from the nearest box of its target.
REACH = 12
# How far a pin may reach into a box before it counts as over it.
SLIVER = 2
# The windows (`leaf_dev.browser.WINDOWS`) every case is read at.
VIEWPORTS = ("desktop", "phone")


@dataclass(frozen=True)
class Case:
    """`body` is the case's markup; each anchor is a comment's, as an event names it
    (`{"element": id}` for an element, with `"quote"` for a passage inside it); `allow`
    maps each fault kind the case accepts to the viewports it accepts it at, and `why`
    says why it accepts them."""

    name: str
    says: str
    body: str
    anchors: tuple[dict, ...]
    allow: dict[str, tuple[str, ...]] = field(default_factory=dict)
    why: str = ""


WORDS = (
    "Placement reads the room around a target before it seats the pin, and a pin "
    "that covers the words it is about makes the reader hide it to read them."
)
# A second sentence, so a full-width paragraph quotes neither twice.
MORE = (
    "Where every seat touching the target is taken, the pin stands on the target "
    "itself, and pressing o hides it."
)


def _cards(prefix: str, count: int) -> str:
    return "".join(
        f'<section id="{prefix}{i}" style="border:1px solid var(--lf-rule);'
        'background:var(--lf-card);margin:0;height:44px">'
        '<div style="background:var(--lf-chip);height:44px">'
        f'<button style="float:right">Action</button></div></section>'
        for i in range(count)
    )


def _tiles(prefix: str, count: int) -> str:
    tiles = "".join(
        f'<div id="{prefix}{i}" style="border:1px solid var(--lf-rule);padding:8px">'
        f"<strong>Tile {i}</strong><p style='margin:4px 0 0'>Twelve open, three late, "
        "one blocked on review.</p></div>"
        for i in range(count)
    )
    return (
        '<div style="display:grid;gap:4px;'
        f'grid-template-columns:repeat(auto-fill,minmax(150px,1fr))">{tiles}</div>'
    )


def _chart_rows() -> str:
    """The rows of `chart-rows`. Each meter is `data-drawn`, which `READING` counts as a
    drawing; row 1's track also holds a hidden label, and row 3's meter is its
    `::before`."""
    line = "M0 92L1 90L2 93L3 88L4 91L5 70L6 84L7 89L8 87L9 90L10 86"
    track = "position:relative;height:8px;border-radius:4px;background:#dde1e6"
    fill = (
        '<i style="position:absolute;inset:0 auto 0 0;width:81%;background:#e8a33d;'
        'border-radius:4px"></i>'
    )
    label = (
        '<span style="position:absolute;left:0;bottom:10px;visibility:hidden">'
        "Disk used</span>"
    )
    plain = f'<span data-drawn aria-hidden="true" style="{track}">{fill}</span>'
    meters = (
        plain,
        f'<span data-drawn style="{track}">{label}{fill}</span>',
        plain,
        '<span data-drawn class="pin-case-meter"></span>',
        plain,
    )
    rows = "".join(
        f'<div id="chart-rows-{i}" style="display:grid;align-items:center;'
        "column-gap:14px;grid-template-columns:auto minmax(3rem,8rem) auto "
        f'minmax(4rem,1fr) auto 24px;min-height:40px;white-space:nowrap">'
        f"<strong>s{i + 2}</strong>{meter}<span>80.8%</span>"
        '<span aria-hidden="true" style="height:30px"><svg viewBox="0 0 10 100" '
        'preserveAspectRatio="none" style="display:block;width:100%;height:100%">'
        f'<path d="{line}" fill="none" stroke="#5b8bd9" stroke-width="1.5" '
        'vector-effect="non-scaling-stroke"/></svg></span>'
        "<span>0.36 s</span>"
        f'<button aria-label="Ask about s{i + 2}" style="padding:0;height:24px">?</button>'
        "</div>"
        for i, meter in enumerate(meters)
    )
    return (
        '<style>.pin-case-meter::before{content:"";display:block;height:8px;'
        "border-radius:4px;background:linear-gradient(to right,#e8a33d 81%,#dde1e6 81%)}"
        "</style>"
        '<div style="border:1px solid var(--lf-rule);margin-left:24px;padding:4px 10px">'
        f"{rows}</div>"
    )


CASES = (
    Case(
        "paragraph",
        "A short paragraph narrower than the window: room beside its corner.",
        f'<p id="paragraph-p" style="max-width:34ch">{WORDS}</p>',
        ({"element": "paragraph-p"},),
    ),
    Case(
        "wide-paragraph",
        "A paragraph that runs the window's full width, so nothing stands beside it.",
        f'<p id="wide-paragraph-p">{WORDS} {MORE}</p>',
        ({"element": "wide-paragraph-p"},),
    ),
    Case(
        "heading",
        "A short heading over a paragraph.",
        f'<h2 id="heading-h">Release checklist</h2><p>{WORDS}</p>',
        ({"element": "heading-h"},),
    ),
    Case(
        "quote-mid-line",
        "A passage in the middle of a line of a full-width paragraph.",
        f'<p id="quote-mid-line-p">{WORDS} {MORE}</p>',
        ({"element": "quote-mid-line-p", "quote": "before it seats the pin"},),
        allow={"far": ("phone",)},
        why="Where a phone's narrower line puts the passage between full lines, as Linux's"
        " fonts do, every seat by it is on words, so the pin takes its paragraph's"
        " clear corner rather than covering them.",
    ),
    Case(
        "quote-paragraph-end",
        "A passage that ends its paragraph, short of the window's edge.",
        f'<p id="quote-paragraph-end-p">{WORDS}</p>',
        ({"element": "quote-paragraph-end-p", "quote": "to read them."},),
    ),
    Case(
        "quote-above-control",
        "A passage ends at the edge of a clipped preview. A control on the next line"
        " leaves room beneath the passage’s last word.",
        '<div style="overflow:clip;width:100%"><button style="width:100%">Previous</button>'
        '<p id="quote-above-control-p" style="margin:0;text-align:right">'
        "Updates to the release schedule</p>"
        '<button style="width:50%;height:52px">Next</button></div>',
        (
            {
                "element": "quote-above-control-p",
                "quote": "Updates to the release schedule",
            },
        ),
    ),
    Case(
        "quote-deep",
        "A passage in the middle line of a long paragraph, full lines above and below.",
        f'<p id="quote-deep-p">{WORDS} {MORE} {WORDS} {MORE} The pin for a passage'
        f" deep in a paragraph has words on every side. {MORE} {WORDS}</p>",
        ({"element": "quote-deep-p", "quote": "deep in a paragraph"},),
        allow={"far": ("desktop", "phone")},
        why="Every seat touching the words, and the end of their line, is on words, so"
        " the pin takes its paragraph's clear corner rather than covering them; the"
        " words' highlight says which they are.",
    ),
    Case(
        "quote-long",
        "A passage in the middle of a paragraph taller than the window, words all round.",
        f'<p id="quote-long-p">{f"{WORDS} {MORE} " * 7}The pin for a passage'
        f" deep in a long paragraph has words on every side. {f'{MORE} {WORDS} ' * 3}"
        "</p>",
        ({"element": "quote-long-p", "quote": "deep in a long paragraph"},),
        allow={"far": ("desktop",), "words": ("phone",)},
        why="On a desktop the paragraph's corner is within half a window of the words,"
        " so the pin takes it; on a phone it is not, and a pin there would be off screen"
        " whenever the words are on it, so the pin covers words beside them instead.",
    ),
    Case(
        "one-word",
        "A single word inside a sentence.",
        f'<p id="one-word-p">{WORDS}</p>',
        ({"element": "one-word-p", "quote": "seats"},),
        allow={"far": ("phone",)},
        why="On a phone every seat touching the word is on words, so the pin takes its"
        " paragraph's clear corner rather than covering them; the word's highlight"
        " says which it is.",
    ),
    Case(
        "list-items",
        "Three neighbouring list items, each with a comment.",
        "<ul>"
        + "".join(
            f'<li id="list-items-{i}">Item {i}: check the release notes</li>'
            for i in range(3)
        )
        + "</ul>",
        tuple({"element": f"list-items-{i}"} for i in range(3)),
    ),
    Case(
        "tight-list",
        "Full-width list items shorter than a pin, one comment on the first.",
        '<ul style="line-height:20px;margin:0">'
        + "".join(
            f'<li id="tight-list-{i}">{WORDS[: 30 + 10 * i]}</li>' for i in range(3)
        )
        + "</ul>",
        ({"element": "tight-list-0"},),
    ),
    Case(
        "two-comments-one-target",
        "Two comments on one short paragraph.",
        f'<p id="two-comments-p" style="max-width:34ch">{WORDS}</p>',
        (
            {"element": "two-comments-p", "quote": "Placement reads the room"},
            {"element": "two-comments-p", "quote": "to read them."},
        ),
    ),
    Case(
        "image",
        "A figure narrower than the window.",
        '<svg id="image-svg" width="320" height="180" role="img" aria-label="chart">'
        '<rect width="320" height="180" fill="#9cc"/></svg>',
        ({"element": "image-svg"},),
    ),
    Case(
        "wide-image",
        "A figure as wide as the window, right under a paragraph.",
        f'<p style="margin:0">{WORDS} {MORE}</p>'
        '<svg id="wide-image-svg" width="100%" height="160" role="img" '
        'aria-label="chart"><rect width="100%" height="160" fill="#9cc"/></svg>',
        ({"element": "wide-image-svg"},),
    ),
    Case(
        "table",
        "A full-width table with text in every cell.",
        '<table id="table-t" style="width:100%"><tr><th>Stage</th><th>Owner</th>'
        "<th>State</th></tr><tr><td>Build</td><td>Release</td><td>Green</td></tr>"
        "<tr><td>Deploy</td><td>Platform</td><td>Waiting on review</td></tr></table>",
        ({"element": "table-t"},),
    ),
    Case(
        "code-block",
        "A preformatted block whose lines run past its scrolling box.",
        '<pre id="code-block-pre" style="overflow:auto"><code>'
        + escape("def seat(pin, target):\n    " + "return " + "target.corner() + " * 12)
        + "\n</code></pre>",
        ({"element": "code-block-pre"},),
    ),
    Case(
        "toolbar",
        "A full-width row with its buttons at the right edge.",
        '<div id="toolbar-row" style="display:flex;gap:8px;align-items:center">'
        "<strong>Filters</strong><span style='flex:1'></span>"
        "<button>Reset</button><button>Apply</button>"
        "</div>",
        ({"element": "toolbar-row"},),
    ),
    Case(
        "cards",
        "Cards edge to edge, each a header with Action at its right; the comment is on"
        " the second.",
        _cards("cards-", 4),
        ({"element": "cards-1"},),
    ),
    Case(
        "tiles",
        "A grid of tiles across the window, tight together; comments on the second"
        " and the sixth.",
        _tiles("tiles-", 8),
        ({"element": "tiles-1"}, {"element": "tiles-5"}),
    ),
    Case(
        "chart-rows",
        "A panel's table rows, each drawing a meter and a sparkline beside its figures,"
        " Ask at its right; every column but the sparkline's is as wide as what it holds,"
        " so the only room in a row's top clear of words, Ask and the sparkline is on its"
        " meter, and past the row's start, where the panel stands in from the window's"
        " edge. The comments are on the second and fourth rows.",
        _chart_rows(),
        ({"element": "chart-rows-1"}, {"element": "chart-rows-3"}),
        allow={"drawings": ("phone",)},
        why="On a phone a pin is a finger's width, too wide for the room past a row's"
        " start, and every other place by the row is on Ask, words or a drawing, so the"
        " pin stands on a drawing, the end of a meter or a sparkline, rather than over a"
        " figure.",
    ),
    Case(
        "bar-or-figure",
        "Rows across the window, each a label, a bar filling the room to its figure, and"
        " Ask at its right; the comment is on the middle row, where every place by it"
        " covers the bar, the label, the figure or Ask.",
        "<div>"
        + "".join(
            f'<div id="bar-or-figure-{i}" style="display:grid;align-items:center;'
            'column-gap:8px;grid-template-columns:auto 1fr auto 24px;min-height:32px">'
            f"<strong>s{i + 2}</strong>"
            '<span data-drawn style="height:8px;border-radius:4px;'
            'background:linear-gradient(to right,#e8a33d 81%,#dde1e6 81%)"></span>'
            "<span>80.8%</span>"
            f'<button aria-label="Ask about s{i + 2}" style="padding:0;height:24px">?'
            "</button></div>"
            for i in range(3)
        )
        + "</div>",
        ({"element": "bar-or-figure-1"},),
        allow={"drawings": ("desktop", "phone")},
        why="No place by the row is clear, so the pin covers the end of the bar rather"
        " than the figure beside it, which it would misread.",
    ),
    Case(
        "formula-or-bar",
        "Rows across the window, each a label, a tall bar filling the room to a formula,"
        " and Ask at its right; the comment is on the middle row, where every place by it"
        " covers the bar, the label, the formula or Ask.",
        "<div>"
        + "".join(
            f'<div id="formula-or-bar-{i}" style="display:grid;align-items:center;'
            'column-gap:8px;grid-template-columns:auto 1fr auto 24px;min-height:40px">'
            f"<strong>s{i + 2}</strong>"
            '<span data-drawn style="height:24px;border-radius:4px;'
            'background:linear-gradient(to right,#e8a33d 81%,#dde1e6 81%)"></span>'
            '<code class="language-math">0.13\\,\\mathrm{s}</code>'
            f'<button aria-label="Ask about s{i + 2}" style="padding:0;height:24px">?'
            "</button></div>"
            for i in range(3)
        )
        + "</div>",
        ({"element": "formula-or-bar-1"},),
        allow={"drawings": ("desktop", "phone")},
        why="No place by the row is clear, so the pin covers the end of the bar rather"
        " than the formula beside it, whose figures it would hide.",
    ),
    Case(
        "board",
        "A board's columns side by side, a narrow gap between them; the comment is on"
        " the first column's first card, whose corner faces the next column's card.",
        '<lf-board id="board-b">'
        + "".join(
            f'<lf-column id="board-{column}" label="{label}">'
            + "".join(
                f'<lf-card id="board-{column}-{i}" label="{title}"><strong>{title}</strong> Cosmetic'
                " for most, wrong-day for UTC+13.</lf-card>"
                for i, title in enumerate(titles)
            )
            + "</lf-column>"
            for column, label, titles in (
                ("now", "Blocking", ("Digest email uses server timezone",)),
                ("next", "Next", ("CSV export quotes numerics", "Retries ignore")),
                ("later", "Later", ("Avatar upload rejects HEIC",)),
            )
        )
        + "</lf-board>",
        ({"element": "board-now-0"},),
    ),
    Case(
        "player",
        "A player's controls at the right edge, right over a section with no line short"
        " of the edge.",
        '<div style="display:flex;justify-content:flex-end"><audio controls></audio></div>'
        '<p id="player-p" style="text-align:justify;text-align-last:justify;margin:0">'
        f"{WORDS} {MORE}</p>",
        ({"element": "player-p"},),
    ),
    Case(
        "form-field",
        "A full-width labelled input.",
        '<label id="form-field-l" style="display:block">Release name '
        '<input style="width:100%;box-sizing:border-box" value="2026.10"></label>',
        ({"element": "form-field-l"},),
    ),
    Case(
        "details",
        "A closed disclosure, whose summary is a control.",
        '<details id="details-d"><summary>Why the deploy waited</summary>'
        f"<p>{WORDS}</p></details>",
        ({"element": "details-d"},),
    ),
    Case(
        "scroll-pane",
        "A narrow paragraph at the top of a short bounded block, which scrolls.",
        '<div data-bound="start" style="height:120px;border:1px solid var(--lf-rule)">'
        f'<p id="scroll-pane-p" style="max-width:260px">{WORDS}</p>'
        f"<p>{WORDS}</p></div>",
        ({"element": "scroll-pane-p"},),
    ),
    Case(
        "scroll-pane-cut",
        "A narrow paragraph a short bounded block shows only the top of, below another.",
        '<div data-bound="start" style="height:120px;border:1px solid var(--lf-rule)">'
        "<p>Placement reads the room.</p>"
        f'<p id="scroll-pane-cut-p" style="max-width:260px">{WORDS} {MORE}</p>'
        f"<p>{WORDS}</p></div>",
        ({"element": "scroll-pane-cut-p"},),
    ),
    Case(
        "paragraph-in-flow",
        "A full-width paragraph between two others, at a document's usual spacing.",
        f"<p>{WORDS} {MORE}</p>"
        f'<p id="paragraph-in-flow-p">{MORE} {WORDS}</p>'
        f"<p>{WORDS} {MORE}</p>",
        ({"element": "paragraph-in-flow-p"},),
        allow={"words": ("phone",)},
        why="On a phone every seat touching it is on words, its own or its"
        " neighbours'.",
    ),
    Case(
        "dense-text",
        "A long, full-width section with no line short of the edge, right under a"
        " paragraph.",
        f'<p style="margin:0">{WORDS} {MORE}</p>'
        '<div id="dense-text-d" style="text-align:justify;text-align-last:justify">'
        + f"{WORDS} " * 6
        + "</div>",
        ({"element": "dense-text-d"},),
        allow={"words": ("phone",)},
        why="On a phone the section runs past the window, and the seat below it is more"
        " than half a window down, so it is not searched. Every other seat by the section"
        " is on words or past the window's edge, so the pin stands above it at the end of the"
        " paragraph's short last line. Its top reaches the foot of the line above.",
    ),
    Case(
        "keypad",
        "A target made wholly of buttons, edge to edge, right under a paragraph.",
        f'<p style="margin:0">{WORDS} {MORE}</p>'
        '<div id="keypad-d" style="display:grid;grid-template-columns:repeat(4,1fr)">'
        + "".join(f"<button>{key}</button>" for key in "123456789*0#")
        + "</div>",
        ({"element": "keypad-d"},),
    ),
    Case(
        "nested-list-marker",
        "A full-width nested list item between full lines; its pin clears both words and"
        " the CSS list marker bullet.",
        '<ul style="margin:0;padding-left:44px">'
        f"<li>{WORDS} {MORE}"
        '<ul style="margin:0;padding-left:28px">'
        f'<li id="nested-list-marker-li">{WORDS} {MORE}</li>'
        f"<li>{MORE} {WORDS}</li>"
        "</ul></li></ul>",
        ({"element": "nested-list-marker-li"},),
    ),
)


def source() -> str:
    """The page holding every case, each in a box of its own, apart from the next."""
    boxes = "\n".join(
        f'<section class="pin-case" id="case-{case.name}" '
        f'style="margin:0 0 96px">{case.body}</section>'
        for case in CASES
    )
    return f"""<!doctype html>
<html lang="en">
<head>
<title>Pin cases</title>
</head>
<body>
<main>
<h1>Pin cases</h1>
{boxes}
</main>
</body>
</html>
"""


def _says(case: Case, index: int) -> str:
    """The words of the comment on `case`'s anchor at `index`."""
    return f"Comment {index} on {case.name}"


def events() -> list[dict]:
    """One comment per anchor, as a command states it."""
    return [
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": _says(case, index),
            "anchor": anchor,
        }
        for case in CASES
        for index, anchor in enumerate(case.anchors)
    ]


# A case's targets, the pins standing for them, and what the pins may not cover, as
# client rectangles. Text and controls are clipped to the boxes that clip them, so a
# line running past a scrolling box counts only where it shows.
READING = """async (anchors) => {
  const edges = ({left, top, right, bottom}) => ({left, top, right, bottom});
  const clipped = (el, rect) => {
    let {left, top, right, bottom} = rect;
    for (let at = el; at && at !== document.body; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
      const clip = at.getBoundingClientRect();
      left = Math.max(left, clip.left); right = Math.min(right, clip.right);
      top = Math.max(top, clip.top); bottom = Math.min(bottom, clip.bottom);
    }
    return right - left > 2 && bottom - top > 2 ? {left, top, right, bottom} : null;
  };
  const boxes = (el, rects) => [...rects].map((r) => clipped(el, r)).filter(Boolean);
  const quoted = QUOTE_RANGE;
  const target = document.getElementById(anchors[0].element);
  const box = target.closest('.pin-case');
  // Near the window's top, with room above the case for a pin seated over it; a case taller
  // than the window is scrolled to its first passage instead, mid-window.
  const first = anchors[0].quote
    ? quoted(target, anchors[0].quote).getBoundingClientRect().top
    : -Infinity;
  document.scrollingElement.scrollTop += Math.max(
    box.getBoundingClientRect().top - 160,
    first - innerHeight / 2,
  );
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  // Every run of words the case draws (a formula's in its shadow root and outside list
  // markers included).
  const words = [];
  const read = (root) => {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.shadowRoot) read(node.shadowRoot);
        if (node.tagName === 'LI' && node.checkVisibility()) {
          const style = getComputedStyle(node);
          if (style.listStyleType !== 'none' && style.listStylePosition === 'outside') {
            const rect = node.getBoundingClientRect();
            const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2 || 18;
            const bullet = clipped(node.parentElement ?? node, {
              left: rect.left - 16,
              right: rect.left - 4,
              top: rect.top,
              bottom: rect.top + Math.min(line, rect.height),
            });
            if (bullet) words.push(bullet);
          }
        }
        continue;
      }
      if (!node.data.trim()) continue;
      const holder = node.parentElement ?? node.getRootNode().host;
      if (!holder.checkVisibility()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      words.push(...boxes(holder, range.getClientRects()));
    }
  };
  read(box);
  const all = (selector) => [...box.querySelectorAll(selector)]
    .filter((el) => el.checkVisibility())
    .flatMap((el) => boxes(el, el.getClientRects()));
  const targets = anchors.map((anchor) => {
    const el = document.getElementById(anchor.element);
    const rects = anchor.quote ? quoted(el, anchor.quote).getClientRects()
      : el.getClientRects();
    // Every other block in the case, as far as it shows: not a run of words, since an
    // inline box spans the empty ends of its lines, and neither the target's own nor
    // holding it.
    const blocks = [...box.querySelectorAll('*')]
      .filter((other) => !(other instanceof SVGElement && other.ownerSVGElement) &&
        !other.contains(el) && !el.contains(other) && other.checkVisibility() &&
        getComputedStyle(other).display !== 'inline')
      .flatMap((other) => boxes(other, [other.getBoundingClientRect()]));
    return {for: anchor.element, parts: boxes(el, rects), blocks};
  });
  // Each comment's row: its target's, one per passage, in the order the target's words
  // run, its own row first, as the margin orders its rows.
  const rows = [...document.querySelectorAll('[data-lf-margin-for]')];
  const runsAt = (anchor) => anchor.quote
    ? document.getElementById(anchor.element).textContent.indexOf(anchor.quote)
    : -1;
  const pins = anchors.map((anchor, index) => {
    const ordered = anchors
      .filter((other) => other.element === anchor.element)
      .sort((a, b) => runsAt(a) - runsAt(b));
    const row = rows.filter((candidate) => candidate.dataset.lfMarginFor === anchor.element)[
      ordered.indexOf(anchor)];
    return {
      for: anchor.element,
      row: rows.indexOf(row),
      place: row?.dataset.lfPlace ?? null,
      entries: row ? [...row.querySelectorAll('.lf-margin-entry')]
        .filter((entry) => entry.checkVisibility())
        .map((entry) => edges(entry.getBoundingClientRect())) : [],
    };
  });
  return {
    width: document.documentElement.clientWidth,
    height: innerHeight,
    box: edges(box.getBoundingClientRect()),
    words,
    // A box the keyboard reaches only to scroll it takes no press a pin could miss.
    controls: all('button, a[href], input, select, textarea, summary, [role=button], ' +
      'audio[controls]'),
    drawings: all('img, svg:not(svg svg), video, canvas, iframe, [data-drawn]'),
    targets,
    pins,
  };
}""".replace("QUOTE_RANGE", QUOTE_RANGE)


def read(page, case: Case) -> dict:
    """Scroll `case` into view on an open page and read it (`READING`)."""
    return page.evaluate(
        READING,
        [
            {**anchor, "says": _says(case, index)}
            for index, anchor in enumerate(case.anchors)
        ],
    )


def _meets(a: dict, b: dict) -> bool:
    """Whether `a` and `b` share more than a sliver: a text box's top or bottom pixel
    is the empty edge of its line, and two rectangles touching share none."""
    return (
        min(a["right"], b["right"]) - max(a["left"], b["left"]) > SLIVER
        and min(a["bottom"], b["bottom"]) - max(a["top"], b["top"]) > SLIVER
    )


def _distance(a: dict, b: dict) -> float:
    return hypot(
        max(0, b["left"] - a["right"], a["left"] - b["right"]),
        max(0, b["top"] - a["bottom"], a["top"] - b["bottom"]),
    )


def _beside(block: dict, parts: list[dict]) -> bool:
    """Whether `block` stands level with the target drawn in `parts`, across from it
    rather than above, below or over it."""
    top = min(part["top"] for part in parts)
    bottom = max(part["bottom"] for part in parts)
    left = min(part["left"] for part in parts)
    right = max(part["right"] for part in parts)
    return min(block["bottom"], bottom) - max(block["top"], top) > SLIVER and (
        block["left"] >= right - SLIVER or block["right"] <= left + SLIVER
    )


def faults(reading: dict) -> list[tuple[str, str]]:
    """Each fault in one case's reading, as its kind and the target it is about. A pin
    is over `words`, `controls` or `drawings`; over another block level with its target
    (`beside`), where it reads as that block's; out of reach of its target (`far`), past
    the window's edge (`offscreen`), or over another pin (`overlap`); or a comment has
    no pin shown at all (`hidden`)."""
    found = []
    seated = [
        (pin["row"], entry) for pin in reading["pins"] for entry in pin["entries"]
    ]
    for pin, target in zip(reading["pins"], reading["targets"], strict=True):
        name = pin["for"]
        if not pin["entries"]:
            found.append(("hidden", name))
            continue
        parts = target["parts"]
        for entry in pin["entries"]:
            if parts and min(_distance(entry, part) for part in parts) > REACH:
                found.append(("far", name))
            # Only across: a pin below a tall target is past the window's foot at
            # this scroll and reached by scrolling, as its target is.
            if entry["left"] < 0 or entry["right"] > reading["width"]:
                found.append(("offscreen", name))
            for kind in ("words", "controls", "drawings"):
                if any(_meets(entry, box) for box in reading[kind]):
                    found.append((kind, name))
            if any(
                parts and _meets(entry, block) and _beside(block, parts)
                for block in target["blocks"]
            ):
                found.append(("beside", name))
            if any(other != pin["row"] and _meets(entry, box) for other, box in seated):
                found.append(("overlap", name))
    return sorted(set(found))


def accepted(case: Case, kind: str, viewport: str) -> bool:
    return viewport in case.allow.get(kind, ())


def unaccepted(case: Case, reading: dict, viewport: str) -> list[tuple[str, str]]:
    return [f for f in faults(reading) if not accepted(case, f[0], viewport)]
