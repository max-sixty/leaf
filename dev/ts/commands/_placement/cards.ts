/**
 * Open a thread card in each configuration of `CASES`, with the comment box before it
 * where the reader starts the thread, and write a gallery of where each stands and how
 * it is shaped.
 *
 *   dev/leaf-dev placement cards [--case NAME]... [--browser ENGINE] [--base[=REF]]
 */
import fs from "node:fs";
import path from "node:path";
import { Console, Effect } from "effect";
import { Command, Flag } from "effect/cli";
import type * as Playwright from "playwright-core";
import { tryPlaywright, waitUntilReady } from "../../../../server/render/probes.ts";
import { escapeHtml } from "../../../../server/source/html.ts";
import { runDirectory, userError } from "../../lib/cli.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  armEntries,
  type Arms,
  baseFlag,
  type BrowserDom,
  browserFlag,
  callInPage,
  capitalize,
  captureOutcome,
  chooseArms,
  type DomEl,
  type Engine,
  galleryPage,
  launchEngine,
  loadPage,
  media,
  openPngEditor,
  openTab,
  scrollSettled,
  serveArmPage,
  type ServedArmPage,
  settle,
  shot,
  takeScreenshot,
  type ViewportWindow,
  WINDOWS,
} from "./harness.ts";
import type { Box } from "./pin-cases.ts";

const ORANGE = [247, 103, 7] as const;
const WIDE: ViewportWindow = { size: [1728, 999] };
const MIDDLE: ViewportWindow = WINDOWS.macbook;
const LAPTOP: ViewportWindow = WINDOWS.desktop;
const NARROW: ViewportWindow = { size: [1000, 700] };
const SIDECAR: ViewportWindow = { size: [960, 1000] };
const PHONE: ViewportWindow = WINDOWS.phone;

const KEPT_IN_VIEW = `<style>
main { display: grid; grid-template-columns: minmax(0, 1fr); gap: 2rem; align-items: start; }
main > header { grid-column: 1 / -1; }
@media screen and (width >= 50rem) {
  main { grid-template-columns: minmax(0, 1fr) 18rem; }
  main > aside { position: sticky; top: 1rem; max-block-size: calc(100dvh - 2rem); overflow: auto; }
}
</style>`;

const QUESTION =
  "Should the old cluster stay warm for a whole week, or would three days do?";
const REASONS = [
  "A week covers the slowest batch jobs, which run on Sundays.",
  "Three days would save most of the cost, since the cluster idles after the first.",
  "The risk is a rollback after day three, which the last two migrations never needed.",
  "Keeping it warm means the on-call rotation watches both clusters' alerts.",
  "I'd keep a week for the first region and shorten it once the others follow cleanly.",
  "That also gives the billing team a full cycle of numbers to compare.",
  "Either way, the switch-over date doesn't move.",
] as const;
const MEDIUM = [QUESTION, ...REASONS.slice(0, 3)].join(" ");
const LONG = [QUESTION, ...REASONS, ...REASONS].join(" ");
const ANSWER = [...REASONS, ...REASONS].join(" ");
const TURNS = [
  QUESTION,
  "Three days, unless something needs the week.",
  REASONS.slice(0, 4).join(" "),
  "Then a week for the first region. What about the alerts?",
  REASONS.slice(3).join(" "),
  "Fine. Who watches the old cluster's alerts?",
  REASONS.join(" "),
] as const;

const TABLE_REPLY = `Two independent choices set how long the old cluster stays warm (~$4,200/week combined):

**1. Read-mirror warm standby**
Keeping the old cluster warm lets us fail back in seconds if a batch job diverges, without re-hydrating cold snapshots from archive storage.

| Approach | What changes for on-call | Operational cost |
| --- | --- | --- |
| **Keep warm for a week** | Covers the Sunday batch window and gives billing a full cycle of numbers to compare before decommissioning. | Dual alert routing for 7 days plus full standby compute across all nine regions. |
| **Keep warm for three days** | Covers weekday traffic and the first night's reconciliation; a Sunday regression requires restoring from snapshot. | Cuts standby compute by ~60% and retires duplicate paging before the weekend. |
| **Warm for region 1 only** | First region validates the full weekly cycle; later regions drop to 24-hour warm standby once the migration path is proven. | Adds a per-region schedule in the rollout manifest, but saves ~75% of total standby cost. |

**2. Dual alert routing**
While both clusters stay warm, on-call receives duplicate latency and error-budget pages unless the standby alerts route to a quiet channel.
- **Keep paging on both:** catches silent mirror drift immediately, at the cost of noisier shifts during the rollout week.
- **Log standby alerts only:** keeps on-call quiet while retaining the metrics dashboard for post-hoc rollback checks.

If you want to split these (for example, region 1 warm for a week with standby alerts logged only), say which combination you prefer.`;

const SUBJECTS = {
  "before-1": "the page's first paragraph",
  "p-medium": "a short paragraph",
  "p-long": "a sixteen-line paragraph",
  "h-steps": "a heading",
  "step-1": "a list item",
  "wide-code": "a block of code wider than the column",
  choice: "a choice widget",
  "choice-q": "a decision group",
  "toolbar-lens": "a control in a playground's top bar",
  moved: "a chart of dots",
  wide: "a section holding a table wider than the column",
  "wide-table": "a table wider than the column",
  "after-10": "the page's last paragraph",
} as const;

const WARM = "keep the old cluster warm for a week";
const FIREWALL = "waits on the firewall change";
const STEP = "compare the answers for a day";
const CODE = "keep-warm=7d";
const LAST = "Follow-up 10";

const ROUTE_WORDS = {
  q: "opened by q from the page's top",
  "q-near": "opened by q with its words already in the window's middle",
  marker: "opened from its margin marker",
  tap: "opened by a press on its words",
  comment: "the reader comments, and Send opens the card",
} as const;

export const LAYOUTS = {
  column: "the reading column",
  bare: "no Layout",
  grid: "a body beside a sticky aside",
  workspace: "a workspace pane",
} as const;
export type CardLayout = keyof typeof LAYOUTS;
const LAYOUT_SHAPES = new Set(["words", "words-long", "heading"]);

export interface CardCase {
  readonly name: string;
  readonly title: string;
  readonly subject: keyof typeof SUBJECTS;
  readonly quote: string | null;
  readonly thread: ReadonlyArray<string>;
  readonly part: string | null;
  readonly route: keyof typeof ROUTE_WORDS;
  readonly typed: string;
  readonly arrives: string | null;
  readonly scroll: number;
  readonly windows: ReadonlyArray<ViewportWindow>;
  readonly layout: CardLayout;
  readonly carry: readonly [number, number] | null;
}

const cc = (
  name: string,
  title: string,
  subject: keyof typeof SUBJECTS,
  opts: Partial<Omit<CardCase, "name" | "title" | "subject">> = {},
): CardCase => ({
  name,
  title,
  subject,
  quote: opts.quote ?? null,
  thread: opts.thread ?? [QUESTION],
  part: opts.part ?? null,
  route: opts.route ?? "q",
  typed: opts.typed ?? "Why a week?",
  arrives: opts.arrives ?? null,
  scroll: opts.scroll ?? 0,
  windows: opts.windows ?? [WIDE, MIDDLE, NARROW],
  layout: opts.layout ?? "column",
  carry: opts.carry ?? null,
});

const commented = (
  name: string,
  title: string,
  subject: keyof typeof SUBJECTS,
  quote: string | null,
  opts: Partial<Omit<CardCase, "name" | "title" | "subject" | "quote">> = {},
) =>
  cc(name, title, subject, {
    ...opts,
    quote,
    thread: [],
    route: "comment",
    typed: QUESTION,
  });

const BASE_CASES: ReadonlyArray<CardCase> = [
  cc("words", "A short question on a few words", "p-medium", { quote: WARM }),
  cc("words-long", "A long question on a few words", "p-medium", {
    quote: WARM,
    thread: [LONG],
  }),
  cc(
    "comment-answered",
    "The reader's short comment, then a long answer arrives",
    "p-medium",
    {
      quote: WARM,
      thread: [],
      route: "comment",
      arrives: ANSWER,
    },
  ),
  commented("comment-words", "The reader comments on a few words", "p-medium", WARM),
  commented(
    "comment-wide",
    "The reader comments on words in wide code",
    "wide-code",
    CODE,
  ),
  commented(
    "comment-block",
    "The reader comments on a whole paragraph",
    "before-1",
    null,
    { layout: "bare" },
  ),
  commented(
    "comment-foot",
    "The reader comments on words at the page's foot",
    "after-10",
    LAST,
    { layout: "bare" },
  ),
  commented(
    "comment-carried",
    "The reader carries the box by its grip, then comments",
    "wide-code",
    CODE,
    {
      carry: [-80, -60],
    },
  ),
  cc("turns", "A conversation of seven messages", "p-medium", {
    quote: WARM,
    thread: TURNS,
  }),
  cc("paragraph", "A long question on a sixteen-line paragraph", "p-long", {
    thread: [LONG],
  }),
  cc("section", "A conversation on a section holding a wide table", "wide", {
    thread: TURNS,
    route: "marker",
  }),
  cc("cell", "A question on words in a table cell", "wide-table", {
    quote: FIREWALL,
    thread: [MEDIUM],
  }),
  cc("heading", "A question on a heading", "h-steps", { thread: [MEDIUM] }),
  cc("list-item", "A question on words in a list item", "step-1", {
    quote: STEP,
    thread: [MEDIUM],
  }),
  cc("widget", "A question on a choice widget", "choice", {
    thread: [MEDIUM],
    route: "marker",
  }),
  cc(
    "decision-table",
    "A thread holding a wide table, on a decision group",
    "choice-q",
    {
      thread: [TABLE_REPLY],
      route: "marker",
      windows: [MIDDLE, LAPTOP, NARROW, SIDECAR],
    },
  ),
  cc(
    "toolbar",
    "A long question on a control in a playground's top bar",
    "toolbar-lens",
    { thread: [LONG], route: "marker" },
  ),
  cc("chart-point", "A question on one point of a chart", "moved", {
    thread: [MEDIUM],
    part: "point:0;x=3;y=30",
  }),
  cc("words-long-near", "A long question on a few words already in view", "p-medium", {
    quote: WARM,
    thread: [LONG],
    route: "q-near",
    windows: [NARROW],
  }),
  cc(
    "scrolled",
    "A long question opened by q, then the page scrolled down 300 px",
    "p-medium",
    {
      quote: WARM,
      thread: [LONG],
      scroll: 300,
      windows: [NARROW],
    },
  ),
  cc("phone", "A question on a few words, tapped", "p-medium", {
    quote: WARM,
    thread: [MEDIUM],
    route: "tap",
    windows: [PHONE],
  }),
];

export const CASES: ReadonlyArray<CardCase> = [
  ...BASE_CASES,
  ...(Object.keys(LAYOUTS) as ReadonlyArray<CardLayout>)
    .filter((l) => l !== "column")
    .flatMap((layout) =>
      BASE_CASES.filter((c) => LAYOUT_SHAPES.has(c.name)).map((c) => ({
        ...c,
        name: `${c.name}-${layout}`,
        title: `${c.title}, on ${LAYOUTS[layout]}`,
        windows: [WIDE, NARROW],
        layout,
      })),
    ),
];

const NOTE = [
  "The migration plan below is illustrative.",
  "Each region moves on its own schedule.",
  "The dashboards show each step's error budget.",
  "Support hears of each move a day ahead.",
  "Nothing here changes the public API.",
] as const;

const filler = (label: string, n: number) =>
  [`${label}:`, ...Array.from({ length: n }, (_, i) => NOTE[i % NOTE.length]!)].join(
    " ",
  );

export const cardFixture = (layout: CardLayout = "column"): string => {
  const before = Array.from(
    { length: 6 },
    (_, i) => `<p id="before-${i + 1}">${filler(`Background ${i + 1}`, 6)}</p>\n`,
  ).join("");
  const after = Array.from(
    { length: 10 },
    (_, i) => `<p id="after-${i + 1}">${filler(`Follow-up ${i + 1}`, 6)}</p>\n`,
  ).join("");
  const longText = Array.from(
    { length: 11 },
    (_, i) =>
      `In week ${i + 1}, region ${i + 1} moves its reads first and its writes after a day of matching answers, and the old cluster takes its traffic back if they differ.`,
  ).join(" ");
  const rows = Array.from({ length: 40 }, (_, i) => {
    const n = i + 1;
    const note =
      n === 9
        ? `Region ${n} ${FIREWALL}`
        : `Reads and writes on the new cluster since week ${n}.`;
    return `<tr><th scope="row">Region ${n}</th><td>${n < 9 ? "Moved" : "Waiting"}</td><td>${note} Its batch jobs run on day ${(n % 7) + 1}, and its on-call shift is team ${(n % 4) + 1}.</td><td>${n * 3}% of traffic, with an error budget of ${(n % 5) + 1} minutes a week.</td></tr>\n`;
  }).join("");
  const title = '<h1 id="title">Moving to the new cluster</h1>\n';
  const blocks = `${before}<p id="p-short">The rollout starts on Monday.</p>
<p id="p-medium">The migration moves each region's traffic to the new cluster in three
steps. First we mirror reads and compare the answers; then we send a tenth of writes and
watch the error budget; finally we switch the rest over and ${WARM}, in case a rollback is
needed.</p>
<p id="p-long">${longText}</p>
<h2 id="h-steps">Steps in order</h2>
<ul id="steps">
<li id="step-1">Mirror reads to the new cluster and ${STEP}.</li>
<li id="step-2">Send a tenth of writes and watch the error budget.</li>
<li id="step-3">Switch the remaining traffic and keep the old cluster warm.</li>
</ul>
<pre id="wide-code" data-width="wide">migrate --regions=all --mirror-reads --compare-for=1d --writes=10% --then=all --${CODE}
rollback --region=9 --to=old-cluster --if=answers-differ --notify=support,on-call</pre>
<section id="wide">
<h2>Where each region stands</h2>
<p id="wide-lede">Every region's state, its traffic and its error budget.</p>
<table id="wide-table" data-width="available">
<thead><tr><th scope="col">Region</th><th scope="col">State</th><th scope="col">Notes</th><th scope="col">Traffic</th></tr></thead>
<tbody>
${rows}</tbody>
</table>
</section>
<lf-chart id="moved" data-height="220"><pre>
{
  ariaLabel: "Share of traffic on the new cluster by week, rising from 3% to 80%",
  x: {label: "week"},
  y: {label: "% of traffic"},
  marks: [
    Plot.dot(
      [3, 12, 30, 55, 80].map((share, i) => ({week: i + 1, share})),
      {x: "week", y: "share"},
    ),
  ],
}
</pre></lf-chart>
<lf-group id="choice-q">
<h2 id="h-choice">How long should the old cluster stay warm?</h2>
<p id="choice-lede">Keeping the old cluster warm covers Sunday's batch jobs and gives billing a
full week to compare answers, while dropping to three days saves most of the standby compute and
retires duplicate on-call alerts before the weekend.</p>
<lf-options id="choice">
<lf-option id="choice-week" label="Keep the old cluster for a week" selected><strong>Keep the old cluster for a week</strong> Covers the
Sunday batch jobs.</lf-option>
<lf-option id="choice-days" label="Keep it for three days"><strong>Keep it for three days</strong> Saves most of the
cost.</lf-option>
</lf-options>
</lf-group>
<lf-group id="toolbar-q" label="Which bar design?">
<lf-playground id="toolbar-playground" data-width="available" controls="top">
<form id="toolbar-axes">
<fieldset id="toolbar-lens">
<legend>Scenario</legend>
<label><input type="radio" name="scenario" value="ab" checked> In-place A/B</label>
<label><input type="radio" name="scenario" value="multi"> Small multiples</label>
<label><input type="radio" name="scenario" value="explore"> Pure explore</label>
</fieldset>
<fieldset id="toolbar-palette">
<legend>Palette</legend>
<label><input type="radio" name="palette" value="light" checked> Light</label>
<label><input type="radio" name="palette" value="dark"> Dark</label>
</fieldset>
<fieldset id="toolbar-look">
<legend>Control look</legend>
<label><input type="radio" name="look" value="capsules" checked> Capsules</label>
<label><input type="radio" name="look" value="tracks"> Tracks</label>
</fieldset>
<button>Use these settings</button></form>
<div class="toolbar-stage"><p>Live preview canvas below the sticky top bar.</p></div>
<output name="summary">Use <output for="look"></output>.</output>
</lf-playground>
</lf-group>
${after}`;

  const [classes, body, head] =
    layout === "column"
      ? ["layout-column", title + blocks, ""]
      : layout === "bare"
        ? ["", title + blocks, ""]
        : layout === "grid"
          ? [
              "",
              `<article id="document">${title}${blocks}</article>\n<aside id="checks"><h2>Checks</h2><ul><li>Reads match</li><li>Error budget held</li></ul></aside>`,
              KEPT_IN_VIEW,
            ]
          : [
              "layout-workspace",
              `<header>${title}</header>\n<lf-pane id="notes" label="Notes"><div>${blocks}</div></lf-pane>`,
              "",
            ];
  return galleryPage(
    "Placement fixture",
    "The page leaf-dev placement cards opens thread cards on.",
    body,
    { head, layout: classes },
  );
};

// --- Findings and gallery HTML ---

export interface CardPlacementReading {
  readonly window: readonly [number, number];
  readonly scrollY: number;
  readonly measure: number;
  readonly gap: number;
  readonly boundary: Box;
  readonly surface: Box | null;
  readonly natural: number | null;
  readonly least: number | null;
  readonly side: string | null;
  readonly held: string | null;
  readonly panel: Box | null;
  readonly block: Box;
  readonly quote: ReadonlyArray<Box>;
}

export type CardFindings =
  | { readonly where: string }
  | {
      readonly where: string;
      readonly size: readonly [number, number];
      readonly narrower: number;
      readonly limit: string;
      readonly wider: number;
      readonly covers: readonly [number, number] | null;
      readonly covers_quote: boolean;
      readonly fits: boolean;
      readonly outside: boolean;
      readonly held: string | null;
      readonly widens: boolean;
    };

const overlap = (a: Box, b: Box): readonly [number, number] => [
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)),
  Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)),
];
const SIDES: Readonly<Record<string, string>> = {
  right: "beside its subject, on the right",
  left: "beside its subject, on the left",
  above: "above its subject",
  below: "below its subject",
};

export const cardFindings = (r: CardPlacementReading): CardFindings => {
  const { surface: card, boundary, block } = r;
  if (!card) return { where: r.panel ? "in the panel" : "nowhere: no card opened" };
  const side = r.side ?? "",
    width = card.right - card.left,
    height = card.bottom - card.top,
    natural = r.natural ?? width;
  const room =
    r.held === "left"
      ? boundary.right - card.left
      : r.held === "right"
        ? card.right - boundary.left
        : boundary.right - boundary.left;
  const limit = (
    [
      ["its words need", natural],
      ["the measure", r.measure],
      ["its room", room],
      ...(r.least
        ? ([["the least width, until a message stands tall", r.least]] as const)
        : []),
    ] as ReadonlyArray<readonly [string, number]>
  ).reduce((a, b) => (b[1] < a[1] ? b : a));
  const winBox: Box = { left: 0, top: 0, right: r.window[0], bottom: r.window[1] };
  const covered = overlap(card, {
    left: Math.max(block.left, 0),
    top: Math.max(block.top, 0),
    right: Math.min(block.right, r.window[0]),
    bottom: Math.min(block.bottom, r.window[1]),
  });
  const [ow, oh] = overlap(card, winBox);
  return {
    where: SIDES[side] ?? `at ${side}`,
    size: [width, height],
    narrower: Math.max(0, Math.round(limit[1] - width)),
    limit: limit[0],
    wider: Math.max(0, Math.round(width - natural)),
    covers: covered[0] > 0 && covered[1] > 0 ? covered : null,
    covers_quote: r.quote.some((q) => {
      const [w, h] = overlap(card, q);
      return w > 0 && h > 0;
    }),
    fits:
      side === "left" || side === "right"
        ? block.right - block.left + r.gap + width <= boundary.right - boundary.left
        : block.bottom - block.top + r.gap + height <= boundary.bottom - boundary.top,
    outside: ow !== width || oh !== height,
    held: r.held,
    widens: r.least !== null,
  };
};

const words = (text: string) => `${text.trim().split(/\s+/).length} words`;

export const described = (item: CardCase, win: ViewportWindow): string => {
  const threadText =
    item.thread.length === 1
      ? `the agent's question, ${words(item.thread[0]!)}`
      : item.thread.length > 1
        ? `${item.thread.length} messages, ${words(item.thread.join(" "))} in all`
        : `the reader's comment, ${words(item.typed)}`;
  const steps = [
    `${win.size[0]}×${win.size[1]}${win.touch ? ", touch" : ""}`,
    ...(item.layout !== "column" ? [LAYOUTS[item.layout]] : []),
    item.quote
      ? `on “${item.quote}” in ${SUBJECTS[item.subject]}`
      : item.part
        ? `on ${item.part} of ${SUBJECTS[item.subject]}`
        : `on ${SUBJECTS[item.subject]}`,
    threadText,
    ...(item.carry
      ? [
          `the box carried ${Math.abs(item.carry[0])} px ${item.carry[0] < 0 ? "left" : "right"} and ${Math.abs(item.carry[1])} px ${item.carry[1] < 0 ? "up" : "down"} by its grip`,
        ]
      : []),
    ROUTE_WORDS[item.route],
    ...(item.arrives
      ? [`then the agent's answer arrives, ${words(item.arrives)}`]
      : []),
    ...(item.scroll ? [`then the page scrolls ${item.scroll} px`] : []),
  ];
  return steps.join(" · ");
};

export type Tag = readonly [tone: string, text: string];

export const cardResult = (
  item: CardCase,
  found: CardFindings,
  scrolled: number | null,
  what: string,
  box?: CardFindings | null,
): readonly [string, ReadonlyArray<Tag>] => {
  if (!("size" in found)) return [`The thread opens ${found.where}.`, []];
  const [width, height] = found.size;
  const tags: Array<Tag> = [];
  if (found.narrower > 2)
    tags.push(["warn", `${found.narrower} px narrower than ${found.limit}`]);
  if (found.wider > 2) tags.push(["", `${found.wider} px wider than its words need`]);
  const [tone, fitting] = item.carry
    ? ["", ""]
    : found.fits
      ? ["danger", ", though both fit in the window"]
      : ["warn", "; both don't fit in the window"];
  if (found.covers_quote) tags.push([tone, `covers the quoted words${fitting}`]);
  else if (found.covers)
    tags.push([
      tone,
      `covers ${found.covers[0]} × ${found.covers[1]} px of its subject${fitting}`,
    ]);
  if (found.outside) tags.push(["danger", "partly outside the window"]);
  if (scrolled && item.route !== "q")
    tags.push(["", `page scrolled ${Math.abs(scrolled)} px to open it`]);
  const sizedBox = box && "size" in box ? box : null;
  if (sizedBox && sizedBox.held !== found.held)
    tags.push(["danger", `the box was held by its ${sizedBox.held} edge`]);
  const grown = sizedBox ? width - sizedBox.size[0] : 0;
  if (found.widens && Math.abs(grown) > 2)
    tags.push([
      "danger",
      `${Math.abs(grown)} px ${grown > 0 ? "wider" : "narrower"} than the box`,
    ]);
  return [
    `The ${what} stands ${found.where}, ${width} × ${height} px${found.held ? `, held by its ${found.held} edge` : ""}.`,
    tags,
  ];
};

const STAGES = {
  opened: "the comment box as it opens",
  typed: "the comment box once its comment is typed",
  card: "the card Send opens",
} as const;
type StageName = keyof typeof STAGES;
export interface TileArmOutcome {
  readonly image?: string;
  readonly sentence?: string;
  readonly tags?: ReadonlyArray<Tag>;
  readonly failed?: string;
}

export const cardTile = (
  item: CardCase,
  win: ViewportWindow,
  arms: Readonly<Record<string, TileArmOutcome>>,
  stage: StageName,
): string => {
  const key = `${item.name}-${win.size[0]}x${win.size[1]}${stage === "card" ? "" : `-${stage}`}`;
  const title = item.title + (item.route === "comment" ? `: ${STAGES[stage]}` : "");
  const entries = Object.entries(arms);
  const shots = entries.filter(([, g]) => Boolean(g.image));
  const shown = shots.find(([a]) => a === "head") ?? shots[0];
  const picture = shown
    ? shot(
        `shot-${key}`,
        `${title}: ${shown[1].sentence ?? ""}`,
        shown[0] === "head"
          ? (shots.find(([a]) => a === "base")?.[1].image ?? null)
          : null,
        shown[1].image!,
      )
    : "";
  const results = entries
    .map(([arm, got]) => {
      const text = got.image
        ? escapeHtml(got.sentence ?? "") +
          (got.tags ?? [])
            .map(
              ([t, s]) =>
                ` <small class="lf-tag${t ? ` ${t}` : ""}">${escapeHtml(s)}</small>`,
            )
            .join("")
        : `Failed: ${escapeHtml(got.failed ?? "unknown error")}`;
      return `<br>${entries.length > 1 ? `${capitalize(arm)}: ` : ""}${text}`;
    })
    .join("");
  return `<figure id="case-${key}">${picture}\n<figcaption><strong>${escapeHtml(title)}</strong> ${escapeHtml(described(item, win))}${results}</figcaption></figure>`;
};

const STYLE = `<style>\n  .placements { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 28rem), 1fr)); gap: var(--lf-sp-4); }\n  .placements > * { margin: 0; }\n</style>`;

export const windowSections = (
  tiles: ReadonlyMap<ViewportWindow, ReadonlyArray<string>>,
): string =>
  [...tiles.entries()]
    .map(
      ([w, figs]) =>
        `<section id="window-${w.size[0]}x${w.size[1]}">\n<h2>${w.size[0]}×${w.size[1]} window${w.touch ? ", under a finger" : ""}</h2>\n<div class="placements" data-width="available">\n${figs.join("\n")}\n</div>\n</section>`,
    )
    .join("\n");

export const cardsPage = (sections: string, arms: Arms, engine: Engine): string =>
  galleryPage(
    "Thread card placements",
    "Where Leaf stands a thread card, and how it shapes it, in each configuration of leaf-dev placement cards.",
    `<h1 id="title">Thread card placements</h1>\n<p id="lede">Each capture is a thread card as Leaf draws it in ${capitalize(engine)} (${armEntries(
      arms,
    )
      .map(([n, a]) => `${n} at ${a.commit.slice(0, 9)}`)
      .join(
        ", ",
      )}), with the block it keeps clear of outlined in orange and its quoted words filled. Regenerate with <code>dev/leaf-dev placement cards</code>; add a case to <code>CASES</code> in <code>dev/ts/commands/_placement/cards.ts</code>.</p>\n${sections}`,
    { head: STYLE },
  );

// --- Browser journey execution ---

const CARD_MOD = "dev/leaf_dev/in_page/card_placement.js";
const scrollYFn = (): number => (globalThis as unknown as BrowserDom).scrollY;
const openThreadFn = (): boolean => {
  const doc = (globalThis as unknown as BrowserDom).document;
  return Boolean(
    doc.querySelector(".lf-margin-preview:not([hidden])") ??
    doc.activeElement?.closest(".lf-fp-opened"),
  );
};
const answerShownFn = (words: string): boolean => {
  const transcript = (globalThis as unknown as BrowserDom).document.querySelector(
    ".lf-margin-preview .lf-thread-transcript",
  );
  const message =
    transcript &&
    [...transcript.querySelectorAll(".lf-msg")].find((n) =>
      (n.textContent ?? "").includes(words),
    );
  if (!transcript || !message?.checkVisibility()) return false;
  const shown = transcript.getBoundingClientRect(),
    box = message.getBoundingClientRect();
  return box.top < shown.bottom && box.bottom > shown.top;
};

interface BoxCapture {
  readonly stage: "opened" | "typed";
  readonly reading: CardPlacementReading;
  readonly image: Uint8Array;
}

const answerReader = Effect.fn(function* (
  served: ServedArmPage,
  text: string,
  leaves: "--done" | "--question",
) {
  const delivery = JSON.parse(yield* served.leaf(["wait", served.pageDir])) as {
    readonly id: string;
    readonly batches: ReadonlyArray<{
      readonly events: ReadonlyArray<{ readonly answer?: { readonly ref: string } }>;
    }>;
  };
  const ref = delivery.batches.flatMap((b) => b.events).find((e) => e.answer?.ref)
    ?.answer?.ref;
  if (!ref) return yield* userError(`delivery ${delivery.id} held no answer ref`);
  yield* served.leaf(["delivery", "ack", delivery.id]);
  yield* served.leaf(["thread", "reply", ref, leaves, "--text", text]);
});

const caughtUp = (page: Playwright.Page, served: ServedArmPage) =>
  served.getState.pipe(
    Effect.flatMap((s) => waitUntilReady(page, s, { through: "state" })),
    Effect.andThen(settle(page)),
  );

const openByRoute = Effect.fn(function* (
  page: Playwright.Page,
  item: CardCase,
  win: ViewportWindow,
  boxes: Array<BoxCapture>,
) {
  if (item.route === "q" || item.route === "q-near") {
    return yield* tryPlaywright(async () => {
      await page.locator("body").focus();
      const before = await page.evaluate(scrollYFn);
      await page.keyboard.press("q");
      await page.waitForFunction(openThreadFn);
      return before;
    });
  }
  if (item.route === "marker") {
    const marker = page.locator(
      `[data-lf-margin-for="${item.subject}"] .lf-margin-marker`,
    );
    yield* tryPlaywright(() =>
      win.touch
        ? marker.scrollIntoViewIfNeeded()
        : marker.evaluate(((m: DomEl) => {
            const g = globalThis as unknown as BrowserDom;
            const b = m.getBoundingClientRect();
            if (b.top < 0 || b.bottom > g.innerHeight)
              g.scrollBy(0, b.top - g.innerHeight / 3);
          }) as never),
    );
    yield* settle(page);
    return yield* tryPlaywright(async () => {
      const before = await page.evaluate(scrollYFn);
      await (win.touch ? marker.tap() : marker.click());
      await page.waitForFunction(openThreadFn);
      return before;
    });
  }
  if (item.route === "tap") {
    const before = yield* tryPlaywright(() => page.evaluate(scrollYFn));
    const first = yield* callInPage<{
      readonly left: number;
      readonly top: number;
      readonly height: number;
    }>(page, CARD_MOD, "firstRect", item.subject, item.quote);
    yield* tryPlaywright(async () => {
      const x = first.left + 4,
        y = first.top + first.height / 2;
      await (win.touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
      await page.waitForFunction(openThreadFn);
    });
    return before;
  }
  if (item.quote) {
    yield* callInPage<void>(page, CARD_MOD, "selectQuote", item.subject, item.quote);
    yield* tryPlaywright(() => page.keyboard.press("c"));
  } else {
    yield* tryPlaywright(() =>
      page
        .locator(`#${item.subject}`)
        .click({ modifiers: ["Alt"], position: { x: 40, y: 8 } }),
    );
  }
  yield* tryPlaywright(async () => {
    await page.locator(".lf-anchored-comment-box[data-lf-placement]").waitFor();
    if (item.carry) {
      const grip = await page
        .locator(".lf-anchored-comment-box > .lf-surface-grip")
        .boundingBox();
      if (!grip) throw new Error("comment box grip had no bounding box");
      const x = grip.x + grip.width / 2,
        y = grip.y + 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + item.carry[0], y + item.carry[1], { steps: 8 });
      await page.mouse.up();
    }
  });
  for (const [stage, typed] of [
    ["opened", ""],
    ["typed", item.typed],
  ] as const) {
    yield* tryPlaywright(async () => {
      if (typed) await page.keyboard.insertText(typed);
      await page.mouse.move(0, 0);
    });
    yield* settle(page);
    const reading = yield* callInPage<CardPlacementReading>(
      page,
      CARD_MOD,
      "read",
      ".lf-anchored-comment-box",
      item.subject,
      item.quote,
    );
    boxes.push({ stage, reading, image: yield* takeScreenshot(page) });
  }
  return yield* tryPlaywright(async () => {
    const before = await page.evaluate(scrollYFn);
    await page.keyboard.press("ControlOrMeta+Enter");
    await page.waitForFunction(openThreadFn);
    return before;
  });
});

const runJourney = Effect.fn(function* (
  page: Playwright.Page,
  served: ServedArmPage,
  rootId: string | null,
  item: CardCase,
  win: ViewportWindow,
) {
  yield* settle(page);
  if (item.thread.length > 1 && rootId !== null) {
    for (let rest = item.thread.slice(1), n = 0; n < rest.length; n += 2) {
      yield* served.postEvent({
        kind: "reply",
        parent: rootId,
        attempt: `placements-turn-${String(n).padStart(3, "0")}`,
        text: rest[n]!,
      });
      yield* answerReader(
        served,
        rest[n + 1]!,
        n + 2 < rest.length ? "--done" : "--question",
      );
    }
    yield* caughtUp(page, served);
  }
  if (item.route !== "q") {
    yield* callInPage<void>(page, CARD_MOD, "centre", item.subject, item.quote);
    yield* scrollSettled(page);
    yield* settle(page);
  }
  const boxes: Array<BoxCapture> = [];
  const before = yield* openByRoute(page, item, win, boxes);
  yield* settle(page);
  const opened = yield* tryPlaywright(async () => {
    await page.mouse.move(0, 0);
    return page.evaluate(scrollYFn);
  });
  if (item.arrives) {
    yield* answerReader(served, item.arrives, "--done");
    yield* caughtUp(page, served);
    const sample = item.arrives.slice(0, 40);
    yield* tryPlaywright(async () => {
      const news = page.locator(".lf-margin-preview [data-lf-news] >> visible=true");
      await news
        .or(page.locator(".lf-margin-preview .lf-msg", { hasText: sample }))
        .first()
        .waitFor();
      if (!(await page.evaluate(answerShownFn, sample))) {
        await news.first().click();
        await page.waitForFunction(answerShownFn, sample);
        await page.mouse.move(0, 0);
      }
    });
    yield* settle(page);
  }
  if (item.scroll) {
    yield* tryPlaywright(async () => {
      await page.mouse.move(2, win.size[1] / 2);
      await page.mouse.wheel(0, item.scroll);
    });
    yield* scrollSettled(page);
    yield* settle(page);
    yield* tryPlaywright(() => page.mouse.move(0, 0));
  }
  return { opening_scrolled: Math.round(opened - before), boxes };
});

const CASE_NAMES = CASES.map((c) => c.name) as [string, ...Array<string>];

export const cardsCommand = Command.make(
  "cards",
  {
    names: Flag.Literals("case", CASE_NAMES).pipe(
      Flag.atLeast(0),
      Flag.withDescription(
        "Run only this case, in each of its windows; repeat for more.",
      ),
    ),
    engine: browserFlag,
    base: baseFlag,
  },
  Effect.fn(function* ({ base, engine, names }) {
    const runs = CASES.filter(
      (c) => names.length === 0 || names.includes(c.name),
    ).flatMap((c) => c.windows.map((w) => [c, w] as const));
    const { outDir, scratch } = yield* runDirectory(REPO_ROOT, "cards");
    const mediaDir = path.join(outDir, "media");
    fs.mkdirSync(mediaDir, { recursive: true });
    const fixtures = new Map<CardLayout, string>();
    for (const [item] of runs) {
      if (!fixtures.has(item.layout)) {
        const html = cardFixture(item.layout);
        fixtures.set(item.layout, html);
        fs.writeFileSync(path.join(outDir, `fixture-${item.layout}.html`), html);
      }
    }
    const arms = yield* chooseArms(base, scratch);
    const browser = yield* launchEngine(engine);
    const editPng = yield* openPngEditor(browser);
    const tiles = new Map<ViewportWindow, Array<string>>();
    const readingsPath = path.join(outDir, "readings.jsonl");
    let failed = false;

    const drawCapture = (
      item: CardCase,
      reading: CardPlacementReading,
      shotBytes: Uint8Array,
      scrolled: number | null,
      what: string,
      box?: CardFindings | null,
    ) =>
      editPng(shotBytes, {
        color: ORANGE,
        outlined: [reading.block],
        filled: reading.quote,
      }).pipe(
        Effect.map((marked) => {
          const found = cardFindings(reading);
          const [sentence, tags] = cardResult(item, found, scrolled, what, box);
          return [
            { image: media(mediaDir, marked), sentence, tags } satisfies TileArmOutcome,
            found,
          ] as const;
        }),
      );

    for (const [item, win] of runs) {
      const key = `${item.name}-${win.size[0]}x${win.size[1]}`;
      const got: Record<StageName, Record<string, TileArmOutcome>> = {
        opened: {},
        typed: {},
        card: {},
      };
      for (const [armName, arm] of armEntries(arms)) {
        const record: Record<string, unknown> = {
          case: item.name,
          window: [...win.size],
          arm: armName,
          commit: arm.commit,
        };
        let doing = "open";
        const outcome = yield* captureOutcome(
          Effect.scoped(
            Effect.gen(function* () {
              const served = yield* serveArmPage(
                arm,
                fixtures.get(item.layout)!,
                path.join(scratch, key, armName),
              );
              const rootId =
                item.thread.length > 0
                  ? (
                      JSON.parse(
                        yield* served.leaf([
                          "thread",
                          "create",
                          served.pageDir,
                          "--title",
                          "Card placement",
                          "--question",
                          "--element",
                          item.subject,
                          ...(item.quote ? ["--quote", item.quote] : []),
                          ...(item.part ? ["--part", item.part] : []),
                          "--text",
                          item.thread[0]!,
                        ]),
                      ) as { readonly id: string }
                    ).id
                  : null;
              const page = yield* openTab(browser, win, {
                motion: "no-preference",
              });
              doing = "load";
              yield* loadPage(page, served.url);
              doing = "journey";
              const ran = yield* runJourney(page, served, rootId, item, win);
              doing = "settle";
              yield* settle(page);
              doing = "read";
              const reading = yield* callInPage<CardPlacementReading>(
                page,
                CARD_MOD,
                "read",
                ".lf-margin-preview",
                item.subject,
                item.quote,
              );
              return { ran, reading, shotBytes: yield* takeScreenshot(page) };
            }),
          ),
        );

        if (!outcome.ok) {
          failed = true;
          fs.writeFileSync(
            path.join(outDir, `${key}-${armName}-error.txt`),
            outcome.trace,
          );
          const msg = `${doing}: ${outcome.message}`;
          record["failed"] = msg;
          got.card[armName] = { failed: msg };
        } else {
          const { ran, reading, shotBytes } = outcome.value;
          let lastBox: CardFindings | null = null;
          const recordedBoxes: Array<Record<string, unknown>> = [];
          for (const boxed of ran.boxes) {
            const [tileOutcome, boxFound] = yield* drawCapture(
              item,
              boxed.reading,
              boxed.image,
              null,
              "box",
            );
            got[boxed.stage][armName] = tileOutcome;
            lastBox = boxFound;
            recordedBoxes.push({
              stage: boxed.stage,
              reading: boxed.reading,
              found: boxFound,
              image: (tileOutcome.image ?? "").replace(/^\//, ""),
            });
            yield* Console.log(
              `${key} ${armName} ${boxed.stage}: ${JSON.stringify(boxFound)}`,
            );
          }
          if (recordedBoxes.length > 0) record["boxes"] = recordedBoxes;
          const [cardOutcome, found] = yield* drawCapture(
            item,
            reading,
            shotBytes,
            ran.opening_scrolled,
            "card",
            lastBox,
          );
          got.card[armName] = cardOutcome;
          Object.assign(record, {
            reading,
            found,
            opening_scrolled: ran.opening_scrolled,
            image: (cardOutcome.image ?? "").replace(/^\//, ""),
          });
        }
        fs.appendFileSync(readingsPath, `${JSON.stringify(record)}\n`);
        yield* Console.log(
          `${key} ${armName}: ${typeof record["failed"] === "string" ? record["failed"] : JSON.stringify(record["found"])}`,
        );
      }
      const list = tiles.get(win) ?? [];
      tiles.set(win, list);
      for (const stage of ["opened", "typed", "card"] as const)
        if (Object.keys(got[stage]).length > 0)
          list.push(cardTile(item, win, got[stage], stage));
    }

    const sections = windowSections(tiles);
    fs.writeFileSync(path.join(outDir, "gallery.html"), sections);
    const indexPath = path.join(outDir, "index.html");
    fs.writeFileSync(indexPath, cardsPage(sections, arms, engine));
    yield* Console.log(`wrote ${indexPath}`);
    if (failed)
      return yield* userError("a case failed; see its line in readings.jsonl");
  }, Effect.scoped),
).pipe(
  Command.withShortDescription(
    "Open a thread card in each case of CASES and write a gallery of its placement.",
  ),
  Command.withDescription(
    "Open a thread card in each configuration of CASES, with the comment box before it where the reader starts the thread, and write a gallery under .tmp/cards/run-*/.",
  ),
);
