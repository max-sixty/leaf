/**
 * The pin catalog: small pieces of page, ordinary or pathological, with comments
 * anchored in them (`CASES`), and what a pin standing for one may not cover (`faults`).
 *
 * Pure TypeScript with zero external imports so both `pins.ts` and
 * `tests/e2e/browser/margin/pins.spec.ts` share one canonical catalog.
 */

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}
interface PinAnchor {
  readonly element: string;
  readonly quote?: string;
}
export interface PinAnchorWithSays extends PinAnchor {
  readonly says: string;
}
export type PinViewport = "desktop" | "phone";
export interface PinCase {
  readonly name: string;
  readonly says: string;
  readonly body: string;
  readonly anchors: ReadonlyArray<PinAnchor>;
  readonly allow?: Readonly<Record<string, ReadonlyArray<PinViewport>>>;
  readonly why?: string;
}
export type PinCommentEvent = {
  readonly kind: "comment";
  readonly author: "user";
  readonly revision: 1;
  readonly text: string;
  readonly anchor: PinAnchor;
};
export interface PinReading {
  readonly width: number;
  readonly height: number;
  readonly box: Box;
  readonly words: ReadonlyArray<Box>;
  readonly markers: ReadonlyArray<Box>;
  readonly controls: ReadonlyArray<Box>;
  readonly drawings: ReadonlyArray<Box>;
  readonly targets: ReadonlyArray<{
    readonly for: string;
    readonly parts: ReadonlyArray<Box>;
    /** Whether the target is a run of words, which the reader decides on. */
    readonly run: boolean;
    readonly blocks: ReadonlyArray<Box>;
  }>;
  readonly pins: ReadonlyArray<{
    readonly for: string;
    readonly row: number;
    readonly place: string | null;
    readonly entries: ReadonlyArray<Box>;
  }>;
}
export type PinFault = readonly [kind: string, target: string];

const REACH = 12;
const SLIVER = 2;
export const VIEWPORTS: ReadonlyArray<PinViewport> = ["desktop", "phone"];
export const PIN_VIEWPORTS = {
  desktop: { size: [1280, 800], touch: false },
  phone: { size: [390, 844], touch: true },
} as const;

const WORDS =
  "Placement reads the room around a target before it seats the pin, and a pin " +
  "that covers the words it is about makes the reader hide it to read them.";
const MORE =
  "Where every seat touching the target is taken, the pin stands on the target " +
  "itself, and pressing o hides it.";

const cardsMarkup = (prefix: string, count: number): string =>
  Array.from(
    { length: count },
    (_, i) =>
      `<section id="${prefix}${i}" style="border:1px solid var(--lf-rule);background:var(--lf-card);margin:0;height:44px">` +
      '<div style="background:var(--lf-chip);height:44px"><button style="float:right">Action</button></div></section>',
  ).join("");

const tilesMarkup = (prefix: string, count: number): string =>
  '<div style="display:grid;gap:4px;grid-template-columns:repeat(auto-fill,minmax(150px,1fr))">' +
  Array.from(
    { length: count },
    (_, i) =>
      `<div id="${prefix}${i}" style="border:1px solid var(--lf-rule);padding:8px">` +
      `<strong>Tile ${i}</strong><p style='margin:4px 0 0'>Twelve open, three late, one blocked on review.</p></div>`,
  ).join("") +
  "</div>";

const chartRowsMarkup = (): string => {
  const line = "M0 92L1 90L2 93L3 88L4 91L5 70L6 84L7 89L8 87L9 90L10 86";
  const track = "position:relative;height:8px;border-radius:4px;background:#dde1e6";
  const fill =
    '<i style="position:absolute;inset:0 auto 0 0;width:81%;background:#e8a33d;border-radius:4px"></i>';
  const label =
    '<span style="position:absolute;left:0;bottom:10px;visibility:hidden">Disk used</span>';
  const plain = `<span data-drawn aria-hidden="true" style="${track}">${fill}</span>`;
  const meters = [
    plain,
    `<span data-drawn style="${track}">${label}${fill}</span>`,
    plain,
    '<span data-drawn class="pin-case-meter"></span>',
    plain,
  ];
  const rows = meters
    .map(
      (meter, i) =>
        `<div id="chart-rows-${i}" style="display:grid;align-items:center;column-gap:14px;grid-template-columns:auto minmax(3rem,8rem) auto minmax(4rem,1fr) auto 24px;min-height:40px;white-space:nowrap">` +
        `<strong>s${i + 2}</strong>${meter}<span>80.8%</span>` +
        '<span aria-hidden="true" style="height:30px"><svg viewBox="0 0 10 100" preserveAspectRatio="none" style="display:block;width:100%;height:100%">' +
        `<path d="${line}" fill="none" stroke="#5b8bd9" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg></span>` +
        `<span>0.36 s</span><button aria-label="Ask about s${i + 2}" style="padding:0;height:24px">?</button></div>`,
    )
    .join("");
  return (
    '<style>.pin-case-meter::before{content:"";display:block;height:8px;border-radius:4px;background:linear-gradient(to right,#e8a33d 81%,#dde1e6 81%)}</style>' +
    `<div style="border:1px solid var(--lf-rule);margin-left:24px;padding:4px 10px">${rows}</div>`
  );
};

const pinCase = (
  name: string,
  says: string,
  body: string,
  anchors: ReadonlyArray<PinAnchor>,
  allow?: Readonly<Record<string, ReadonlyArray<PinViewport>>>,
  why?: string,
): PinCase => ({
  name,
  says,
  body,
  anchors,
  ...(allow !== undefined ? { allow } : {}),
  ...(why !== undefined ? { why } : {}),
});

export const CASES: ReadonlyArray<PinCase> = [
  pinCase(
    "paragraph",
    "A short paragraph narrower than the window: room beside its corner.",
    `<p id="paragraph-p" style="max-width:34ch">${WORDS}</p>`,
    [{ element: "paragraph-p" }],
  ),
  pinCase(
    "wide-paragraph",
    "A paragraph that runs the window's full width, so nothing stands beside it.",
    `<p id="wide-paragraph-p">${WORDS} ${MORE}</p>`,
    [{ element: "wide-paragraph-p" }],
  ),
  pinCase(
    "heading",
    "A short heading over a paragraph.",
    `<h2 id="heading-h">Release checklist</h2><p>${WORDS}</p>`,
    [{ element: "heading-h" }],
  ),
  pinCase(
    "quote-mid-line",
    "A passage in the middle of a line of a full-width paragraph.",
    `<p id="quote-mid-line-p">${WORDS} ${MORE}</p>`,
    [{ element: "quote-mid-line-p", quote: "before it seats the pin" }],
    { far: ["phone"] },
    "Where a phone's narrower line puts the passage between full lines, as Linux's fonts do, every seat by it is on words, so the pin takes its paragraph's clear corner rather than covering them.",
  ),
  pinCase(
    "quote-paragraph-end",
    "A passage that ends its paragraph, short of the window's edge.",
    `<p id="quote-paragraph-end-p">${WORDS}</p>`,
    [{ element: "quote-paragraph-end-p", quote: "to read them." }],
  ),
  pinCase(
    "quote-above-control",
    "A passage ends at the edge of a clipped preview. A control on the next line leaves room beneath the passage’s last word.",
    '<div style="overflow:clip;width:100%"><button style="width:100%">Previous</button>' +
      '<p id="quote-above-control-p" style="margin:0;text-align:right">Updates to the release schedule</p>' +
      '<button style="width:50%;height:52px">Next</button></div>',
    [{ element: "quote-above-control-p", quote: "Updates to the release schedule" }],
  ),
  pinCase(
    "quote-deep",
    "A passage in the middle line of a long paragraph, full lines above and below.",
    `<p id="quote-deep-p">${WORDS} ${MORE} ${WORDS} ${MORE} The pin for a passage deep in a paragraph has words on every side. ${MORE} ${WORDS}</p>`,
    [{ element: "quote-deep-p", quote: "deep in a paragraph" }],
    { far: ["desktop", "phone"] },
    "Every seat touching the words, and the end of their line, is on words, so the pin takes its paragraph's clear corner rather than covering them; the words' highlight says which they are.",
  ),
  pinCase(
    "quote-long",
    "A passage in the middle of a paragraph taller than the window, words all round.",
    `<p id="quote-long-p">${`${WORDS} ${MORE} `.repeat(7)}The pin for a passage deep in a long paragraph has words on every side. ${`${MORE} ${WORDS} `.repeat(3)}</p>`,
    [{ element: "quote-long-p", quote: "deep in a long paragraph" }],
    { far: ["desktop"], words: ["phone"] },
    "On a desktop the paragraph's corner is within half a window of the words, so the pin takes it; on a phone it is not, and a pin there would be off screen whenever the words are on it, so the pin covers words beside them instead.",
  ),
  pinCase(
    "one-word",
    "A single word inside a sentence.",
    `<p id="one-word-p">${WORDS}</p>`,
    [{ element: "one-word-p", quote: "seats" }],
    { far: ["phone"] },
    "On a phone every seat touching the word is on words, so the pin takes its paragraph's clear corner rather than covering them; the word's highlight says which it is.",
  ),
  pinCase(
    "change-mid-line",
    "Two small changes, each among full lines of a column that leaves its margins free.",
    `<p id="change-mid-line-p" style="width:600px;max-width:calc(100% - 80px);margin-inline:auto">${WORDS} ${MORE} I first told you about this on <lf-suggestion id="change-mid-line-a"><lf-old>4 October</lf-old><lf-new>14 October</lf-new></lf-suggestion>, by email, with four photographs, and you rang me the next day, which I appreciated. I don't know whether he did.<lf-suggestion id="change-mid-line-b"><lf-new> If he didn't, please ask him.</lf-new></lf-suggestion> Since then I have written on 16 November. ${MORE} ${WORDS}</p>`,
    [{ element: "change-mid-line-a" }, { element: "change-mid-line-b" }],
    { far: ["desktop", "phone"], words: ["phone"] },
    "On a desktop each pin stands in the margin beside the paragraph, level with its change, so it hides no words. On a phone the margin is narrower than a pin, so the pin covers words beside the change, never the change's own (`deciding`).",
  ),
  pinCase(
    "list-items",
    "Three neighboring list items, each with a comment.",
    `<ul>${[0, 1, 2].map((i) => `<li id="list-items-${i}">Item ${i}: check the release notes</li>`).join("")}</ul>`,
    [0, 1, 2].map((i) => ({ element: `list-items-${i}` })),
  ),
  pinCase(
    "tight-list",
    "Full-width list items shorter than a pin, one comment on the first.",
    `<ul style="line-height:20px;margin:0">${[0, 1, 2].map((i) => `<li id="tight-list-${i}">${WORDS.slice(0, 30 + 10 * i)}</li>`).join("")}</ul>`,
    [{ element: "tight-list-0" }],
  ),
  pinCase(
    "two-comments-one-target",
    "Two comments on one short paragraph.",
    `<p id="two-comments-p" style="max-width:34ch">${WORDS}</p>`,
    [
      { element: "two-comments-p", quote: "Placement reads the room" },
      { element: "two-comments-p", quote: "to read them." },
    ],
  ),
  pinCase(
    "image",
    "A figure narrower than the window.",
    '<svg id="image-svg" width="320" height="180" role="img" aria-label="chart"><rect width="320" height="180" fill="#9cc"/></svg>',
    [{ element: "image-svg" }],
  ),
  pinCase(
    "wide-image",
    "A figure as wide as the window, right under a paragraph.",
    `<p style="margin:0">${WORDS} ${MORE}</p><svg id="wide-image-svg" width="100%" height="160" role="img" aria-label="chart"><rect width="100%" height="160" fill="#9cc"/></svg>`,
    [{ element: "wide-image-svg" }],
  ),
  pinCase(
    "table",
    "A full-width table with text in every cell.",
    '<table id="table-t" style="width:100%"><tr><th>Stage</th><th>Owner</th><th>State</th></tr><tr><td>Build</td><td>Release</td><td>Green</td></tr><tr><td>Deploy</td><td>Platform</td><td>Waiting on review</td></tr></table>',
    [{ element: "table-t" }],
  ),
  pinCase(
    "code-block",
    "A preformatted block whose lines run past its scrolling box.",
    `<pre id="code-block-pre" style="overflow:auto"><code>def seat(pin, target):\n    return ${"target.corner() + ".repeat(12)}\n</code></pre>`,
    [{ element: "code-block-pre" }],
  ),
  pinCase(
    "toolbar",
    "A full-width row with its buttons at the right edge.",
    '<div id="toolbar-row" style="display:flex;gap:8px;align-items:center"><strong>Filters</strong><span style=\'flex:1\'></span><button>Reset</button><button>Apply</button></div>',
    [{ element: "toolbar-row" }],
  ),
  pinCase(
    "cards",
    "Cards edge to edge, each a header with Action at its right; the comment is on the second.",
    cardsMarkup("cards-", 4),
    [{ element: "cards-1" }],
  ),
  pinCase(
    "tiles",
    "A grid of tiles across the window, tight together; comments on the second and the sixth.",
    tilesMarkup("tiles-", 8),
    [{ element: "tiles-1" }, { element: "tiles-5" }],
  ),
  pinCase(
    "chart-rows",
    "A panel's table rows, each drawing a meter and a sparkline beside its figures, Ask at its right; every column but the sparkline's is as wide as what it holds, so the only room in a row's top clear of words, Ask and the sparkline is on its meter, and past the row's start, where the panel stands in from the window's edge. The comments are on the second and fourth rows.",
    chartRowsMarkup(),
    [{ element: "chart-rows-1" }, { element: "chart-rows-3" }],
    { drawings: ["phone"] },
    "On a phone a pin is a finger's width, too wide for the room past a row's start, and every other place by the row is on Ask, words or a drawing, so the pin stands on a drawing, the end of a meter or a sparkline, rather than over a figure.",
  ),
  pinCase(
    "bar-or-figure",
    "Rows across the window, each a label, a bar filling the room to its figure, and Ask at its right; the comment is on the middle row, where every place by it covers the bar, the label, the figure or Ask.",
    `<div>${[0, 1, 2].map((i) => `<div id="bar-or-figure-${i}" style="display:grid;align-items:center;column-gap:8px;grid-template-columns:auto 1fr auto 24px;min-height:32px"><strong>s${i + 2}</strong><span data-drawn style="height:8px;border-radius:4px;background:linear-gradient(to right,#e8a33d 81%,#dde1e6 81%)"></span><span>80.8%</span><button aria-label="Ask about s${i + 2}" style="padding:0;height:24px">?</button></div>`).join("")}</div>`,
    [{ element: "bar-or-figure-1" }],
    { drawings: ["desktop", "phone"] },
    "No place by the row is clear, so the pin covers the end of the bar rather than the figure beside it, which it would misread.",
  ),
  pinCase(
    "formula-or-bar",
    "Rows across the window, each a label, a tall bar filling the room to a formula, and Ask at its right; the comment is on the middle row, where every place by it covers the bar, the label, the formula or Ask.",
    `<div>${[0, 1, 2].map((i) => `<div id="formula-or-bar-${i}" style="display:grid;align-items:center;column-gap:8px;grid-template-columns:auto 1fr auto 24px;min-height:40px"><strong>s${i + 2}</strong><span data-drawn style="height:24px;border-radius:4px;background:linear-gradient(to right,#e8a33d 81%,#dde1e6 81%)"></span><code class="language-math">0.13\\,\\mathrm{s}</code><button aria-label="Ask about s${i + 2}" style="padding:0;height:24px">?</button></div>`).join("")}</div>`,
    [{ element: "formula-or-bar-1" }],
    { drawings: ["desktop", "phone"] },
    "No place by the row is clear, so the pin covers the end of the bar rather than the formula beside it, whose figures it would hide.",
  ),
  pinCase(
    "board",
    "A board's columns side by side, a narrow gap between them; the comment is on the first column's first card, whose corner faces the next column's card.",
    `<lf-board id="board-b">${(
      [
        ["now", "Blocking", ["Digest email uses server timezone"]],
        ["next", "Next", ["CSV export quotes numerics", "Retries ignore"]],
        ["later", "Later", ["Avatar upload rejects HEIC"]],
      ] as const
    )
      .map(
        ([col, label, titles]) =>
          `<lf-column id="board-${col}" label="${label}">${titles.map((t, i) => `<lf-card id="board-${col}-${i}" label="${t}"><strong>${t}</strong> Cosmetic for most, wrong-day for UTC+13.</lf-card>`).join("")}</lf-column>`,
      )
      .join("")}</lf-board>`,
    [{ element: "board-now-0" }],
  ),
  pinCase(
    "player",
    "A player's controls at the right edge, right over a section with no line short of the edge.",
    `<div style="display:flex;justify-content:flex-end"><audio controls></audio></div><p id="player-p" style="text-align:justify;text-align-last:justify;margin:0">${WORDS} ${MORE}</p>`,
    [{ element: "player-p" }],
  ),
  pinCase(
    "form-field",
    "A full-width labeled input.",
    '<label id="form-field-l" style="display:block">Release name <input style="width:100%;box-sizing:border-box" value="2026.10"></label>',
    [{ element: "form-field-l" }],
  ),
  pinCase(
    "details",
    "A closed disclosure, whose summary is a control.",
    `<details id="details-d"><summary>Why the deploy waited</summary><p>${WORDS}</p></details>`,
    [{ element: "details-d" }],
  ),
  pinCase(
    "scroll-pane",
    "A narrow paragraph at the top of a short scrollable block, which scrolls.",
    `<div data-scrollable="start" style="height:120px;border:1px solid var(--lf-rule)"><p id="scroll-pane-p" style="max-width:260px">${WORDS}</p><p>${WORDS}</p></div>`,
    [{ element: "scroll-pane-p" }],
  ),
  pinCase(
    "scroll-pane-cut",
    "A narrow paragraph a short scrollable block shows only the top of, below another.",
    `<div data-scrollable="start" style="height:120px;border:1px solid var(--lf-rule)"><p>Placement reads the room.</p><p id="scroll-pane-cut-p" style="max-width:260px">${WORDS} ${MORE}</p><p>${WORDS}</p></div>`,
    [{ element: "scroll-pane-cut-p" }],
  ),
  pinCase(
    "paragraph-in-flow",
    "A full-width paragraph between two others, at a document's usual spacing.",
    `<p>${WORDS} ${MORE}</p><p id="paragraph-in-flow-p">${MORE} ${WORDS}</p><p>${WORDS} ${MORE}</p>`,
    [{ element: "paragraph-in-flow-p" }],
    { words: ["phone"] },
    "On a phone every seat touching it is on words, its own or its neighbors'.",
  ),
  pinCase(
    "dense-text",
    "A long, full-width section with no line short of the edge, right under a paragraph.",
    `<p style="margin:0">${WORDS} ${MORE}</p><div id="dense-text-d" style="text-align:justify;text-align-last:justify">${`${WORDS} `.repeat(6)}</div>`,
    [{ element: "dense-text-d" }],
    { words: ["phone"] },
    "On a phone the section runs past the window, and the seat below it is more than half a window down, so it is not searched. Every other seat by the section is on words or past the window's edge, so the pin stands above it at the end of the paragraph's short last line. Its top reaches the foot of the line above.",
  ),
  pinCase(
    "keypad",
    "A target made wholly of buttons, edge to edge, right under a paragraph.",
    `<p style="margin:0">${WORDS} ${MORE}</p><div id="keypad-d" style="display:grid;grid-template-columns:repeat(4,1fr)">${[..."123456789*0#"].map((k) => `<button>${k}</button>`).join("")}</div>`,
    [{ element: "keypad-d" }],
  ),
  pinCase(
    "focusable-row",
    "A full-width row the keyboard stops on, between two others, whose answers run to its right end.",
    [0, 1, 2]
      .map(
        (i) =>
          `<div id="focusable-row-${i}" tabindex="${i === 1 ? 0 : -1}" style="display:flex;gap:44px;border-bottom:1px solid var(--lf-rule)"><span style="flex:1">Party size</span><button>Fix</button><button>Leave</button></div>`,
      )
      .join(""),
    [{ element: "focusable-row-1" }],
  ),
  pinCase(
    "nested-list-marker",
    "A full-width nested list item between full lines; its pin keeps off the CSS list marker bullet beside it.",
    `<ul style="margin:0;padding-left:44px"><li>${WORDS} ${MORE}<ul style="margin:0;padding-left:28px"><li id="nested-list-marker-li">${WORDS} ${MORE}</li><li>${MORE} ${WORDS}</li></ul></li></ul>`,
    [{ element: "nested-list-marker-li" }],
    { words: ["phone"] },
    "On a phone every seat touching it is on words: its own lines, the full lines above and below it, and on its left the bullet. So the pin covers the fewest words, at the end of the line above, rather than the bullet, which counts as a fault of its own (`markers`).",
  ),
];

export const source = (): string =>
  `<!doctype html>\n<html lang="en">\n<head>\n<title>Pin cases</title>\n</head>\n<body>\n<main>\n<h1>Pin cases</h1>\n` +
  CASES.map(
    (c) =>
      `<section class="pin-case" id="case-${c.name}" style="margin:0 0 96px">${c.body}</section>`,
  ).join("\n") +
  "\n</main>\n</body>\n</html>\n";

const commentText = (item: PinCase, i: number): string =>
  `Comment ${i} on ${item.name}`;

export const events = (): Array<PinCommentEvent> =>
  CASES.flatMap((item) =>
    item.anchors.map((anchor, i) => ({
      kind: "comment" as const,
      author: "user" as const,
      revision: 1 as const,
      text: commentText(item, i),
      anchor,
    })),
  );

export const anchors = (item: PinCase): Array<PinAnchorWithSays> =>
  item.anchors.map((anchor, i) => ({ ...anchor, says: commentText(item, i) }));

const meets = (a: Box, b: Box): boolean =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > SLIVER &&
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > SLIVER;

const distance = (a: Box, b: Box): number =>
  Math.hypot(
    Math.max(0, b.left - a.right, a.left - b.right),
    Math.max(0, b.top - a.bottom, a.top - b.bottom),
  );

const beside = (block: Box, parts: ReadonlyArray<Box>): boolean =>
  Math.min(block.bottom, Math.max(...parts.map((p) => p.bottom))) -
    Math.max(block.top, Math.min(...parts.map((p) => p.top))) >
    SLIVER &&
  (block.left >= Math.max(...parts.map((p) => p.right)) - SLIVER ||
    block.right <= Math.min(...parts.map((p) => p.left)) + SLIVER);

const BOX_KINDS = ["words", "markers", "controls", "drawings"] as const;

export const faults = (reading: PinReading): Array<PinFault> => {
  if (reading.pins.length !== reading.targets.length) {
    throw new Error(
      `pin/target mismatch: ${reading.pins.length} vs ${reading.targets.length}`,
    );
  }
  const seen = new Set<string>();
  const found: Array<PinFault> = [];
  const add = (kind: string, target: string): void => {
    const key = `${kind}\0${target}`;
    if (!seen.has(key)) {
      seen.add(key);
      found.push([kind, target]);
    }
  };
  const seated = reading.pins.flatMap((p) => p.entries.map((e) => [p.row, e] as const));
  for (let i = 0; i < reading.pins.length; i++) {
    const pin = reading.pins[i]!;
    const { parts, blocks } = reading.targets[i]!;
    if (pin.entries.length === 0) {
      add("hidden", pin.for);
      continue;
    }
    for (const entry of pin.entries) {
      if (parts.length > 0 && Math.min(...parts.map((p) => distance(entry, p))) > REACH)
        add("far", pin.for);
      if (entry.left < 0 || entry.right > reading.width) add("offscreen", pin.for);
      // Over words this pin or another is for, which the user is deciding on.
      if (
        reading.targets.some(
          ({ run, parts }) => run && parts.some((b) => meets(entry, b)),
        )
      )
        add("deciding", pin.for);
      for (const kind of BOX_KINDS) {
        if (reading[kind].some((b) => meets(entry, b))) add(kind, pin.for);
      }
      if (parts.length > 0 && blocks.some((b) => meets(entry, b) && beside(b, parts)))
        add("beside", pin.for);
      if (seated.some(([other, b]) => other !== pin.row && meets(entry, b)))
        add("overlap", pin.for);
    }
  }
  return found.sort((a, b) =>
    a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0,
  );
};

export const accepted = (item: PinCase, kind: string, viewport: PinViewport): boolean =>
  item.allow?.[kind]?.includes(viewport) ?? false;

export const unaccepted = (
  item: PinCase,
  reading: PinReading,
  viewport: PinViewport,
): Array<PinFault> =>
  faults(reading).filter(([kind]) => !accepted(item, kind, viewport));
