/** The pages the places and changes stand on. A thread's id starts `t-` and a message's
 *  `m-`, and each page names those its places and changes act on. */
import fs from "node:fs";
import path from "node:path";
import { leafPage, type ServedPage, type ServeFixture } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";

/** A served page, the address the user opens, and its source, which a revision edits. */
export interface Built {
  readonly served: ServedPage;
  readonly url: string;
  readonly source: string;
}

type ServeOptions = NonNullable<Parameters<ServeFixture>[1]>;
type Events = NonNullable<ServeOptions["events"]>;

export const WORDS =
  "This message has enough words in it to wrap onto a second line at a normal " +
  "reading width, so a thread of several stands taller than a short window. ";

const times = (count: number, make: (n: number) => string, first = 0): string =>
  Array.from({ length: count }, (_, i) => make(first + i)).join("");

/** Paragraphs of two lines each, with ids `prefix-n`. */
export const paragraphs = (first: number, count: number, prefix = "p"): string =>
  times(
    count,
    (n) =>
      `<p id="${prefix}-${n}">Paragraph ${n}, long enough to occupy a line of reading ` +
      "in the column, and then a little more so that it wraps onto a second.</p>",
    first,
  );

/** `count` paragraphs a revision adds, `added-0` onwards. */
export const added = (count: number): string =>
  times(
    count,
    (n) =>
      `<p id="added-${n}">An added paragraph ${n}, long enough to wrap onto a second ` +
      "line of the column, as an agent's revision writes it.</p>",
  );

const opening = (
  id: string,
  text: string,
  anchor: Readonly<Record<string, unknown>>,
  extra?: Readonly<Record<string, unknown>>,
): Events[number] => ({
  id,
  kind: "comment",
  author: "agent",
  agent: "Claude",
  revision: 1,
  text,
  anchor,
  ...extra,
});

const reply = (
  parent: string,
  author: "agent" | "user",
  text: string,
  extra?: Readonly<Record<string, unknown>>,
): Events[number] => ({
  kind: "reply",
  author,
  ...(author === "agent" ? { agent: "Claude" } : {}),
  parent,
  revision: 1,
  text,
  ...extra,
});

/** Serve `source` with `events` in its log, and open it live. */
async function live(
  serve: ServeFixture,
  source: string,
  options?: ServeOptions,
): Promise<Built> {
  const served = await serve(source, options);
  return { served, url: served.baseUrl, source };
}

const task = (id: string, status: string, question: string, more: string): string =>
  `<lf-test-task id="${id}" status="${status}" talk><strong>${question}</strong> ${more}</lf-test-task>`;

const THREAD_PAGE = leafPage(
  "Holding still",
  '<h1 id="title">Holding still</h1>' +
    paragraphs(0, 30) +
    '<lf-test-plan id="hub" label="Before the frost">' +
    task("upper", "active", "Which visit first?", "The mounts came down in January.") +
    task("fresh", "planned", "Which tools to bring?", "The shed is locked.") +
    task("jobs", "active", "Which jobs are worth starting?", "The beds need turning.") +
    "</lf-test-plan>" +
    paragraphs(30, 30) +
    '<lf-test-plan id="later" label="After the frost">' +
    task("notes", "active", "What did we learn?", "The frost came early.") +
    "</lf-test-plan>" +
    paragraphs(60, 30) +
    '<lf-test-plan id="last" label="In the spring">' +
    task("long", "active", "What changed?", "The lines below.") +
    "</lf-test-plan>",
);

/** A paragraph of `count` lines from `first`, each ending in a hard break. */
export const lineList = (first: number, count: number, word = "Line"): string =>
  Array.from(
    { length: count },
    (_, i) =>
      `${word} ${first + i}: words that keep their place as the message changes around them.`,
  ).join("  \n");

const THREAD_EVENTS: Events = [
  {
    kind: "comment",
    author: "user",
    revision: 1,
    text: "About this bit.",
    anchor: { element: "p-31", quote: "Paragraph 31" },
  },
  opening("t-upper", "Mounts or beds first?", { element: "upper" }),
  opening("t-jobs", "Which jobs first?", { element: "jobs" }),
  opening("t-notes", "What did we learn?", { element: "notes" }),
  reply("t-jobs", "user", "The beds, I think."),
  reply("t-jobs", "agent", `The beds first, then. ${WORDS}`, { id: "m-early" }),
  reply("t-jobs", "user", "And the mounts?"),
  reply(
    "t-jobs",
    "agent",
    "See [the mounts](#p-5) before you start. They were last checked " +
      `<lf-age datetime="2026-11-20T02:10:00Z">20 Nov</lf-age>. ${WORDS}`,
    { id: "m-linked" },
  ),
  reply("t-jobs", "user", "Fine, and after that?"),
  reply("t-notes", "user", "That the beds drain slowly."),
  reply(
    "t-notes",
    "agent",
    `A short first paragraph.\n\nThe paragraph being read. ${WORDS.repeat(2)}`,
    { id: "m-read" },
  ),
  // The first two steps take a line each, so with `m-read` at the reading line the last
  // message starts inside the window. The last runs long, so the reply box under it lies
  // below the window whatever the platform's line height.
  ...[0, 1, 2].flatMap((n) => [
    reply("t-notes", "user", `And then ${n}?`),
    reply("t-notes", "agent", `Then step ${n}. ${n > 1 ? WORDS.repeat(8) : ""}`),
  ]),
  opening("t-long", "What changed?", { element: "long" }),
  reply("t-long", "user", "Show me the lines."),
  reply("t-long", "agent", lineList(0, 80), { id: "m-lines" }),
];

/** A unified diff's twenty context lines and sixty added, `deleted` lines removed after
 *  the nineteenth. */
export function diffRows(deleted: number): string {
  const rows = Array.from(
    { length: 80 },
    (_, i) => `${i < 20 ? " " : "+"}row ${i + 1}\n`,
  );
  const removed = Array.from({ length: deleted }, (_, n) => `-removed ${n}\n`);
  return (
    "diff --git a/review.py b/review.py\n--- a/review.py\n+++ b/review.py\n" +
    `@@ -1,${20 + deleted} +1,80 @@\n${rows.toSpliced(19, 0, ...removed).join("")}`
  );
}

const DIFF_PAGE = leafPage(
  "A diff",
  '<h1 id="title">Review</h1>' +
    paragraphs(0, 6) +
    '<lf-diff id="patch" source="review-patch"></lf-diff>' +
    paragraphs(6, 10) +
    '<details id="context"><summary>Show context</summary>' +
    '<div style="height: 140px">Context the reader opens.</div></details>' +
    paragraphs(16, 20) +
    '<textarea id="note" aria-label="Note"></textarea>',
);

const INCIDENT_REPORT = fs.readFileSync(
  path.join(REPO_ROOT, "examples", "incident-report.html"),
  "utf8",
);

/** The incident report example without its chart, with the words of the cause's first
 *  paragraph, `repeat` times over, in an `em`, inline text the dial's Skim folds behind
 *  the section's gist, and `impact` in the chart's place, after the impact's gist. The
 *  dial's places were measured on the report's words alone: the chart, a gist Skim keeps,
 *  moves where each line stands and which block the browser anchors on. */
async function dialPage(serve: ServeFixture, repeat = 1, impact = ""): Promise<Built> {
  const replaced = (source: string, pattern: RegExp, to: (words: string) => string) => {
    if (!pattern.test(source)) throw new Error(`the report holds no ${pattern}`);
    return source.replace(pattern, (_, words: string) => to(words));
  };
  const source = replaced(
    replaced(
      INCIDENT_REPORT,
      /<figure class="gist" id="incident-impact-chart">[\s\S]*?<\/figure>/,
      () => impact,
    ),
    /(?<=<p id="incident-cause-1">)([\s\S]*?)(?=<\/p>)/,
    (words) => `<em>${Array(repeat).fill(words).join(" ")}</em>`,
  );
  const served = await serve(source);
  return { served, url: served.url, source };
}

const PANE_PAGE = leafPage(
  "Panes",
  '<header><h1>Reading workspace</h1></header><div id="split">' +
    `<lf-pane id="left" label="Left reading"><div id="left-body">${paragraphs(0, 60, "q")}</div></lf-pane>` +
    `<lf-pane id="right" label="Right reading"><div>${paragraphs(0, 60, "r")}</div></lf-pane></div>`,
  {
    head: "<style>#split { display: grid; grid-template-columns: 1fr 1fr; }</style>",
    layout: "workspace",
  },
);

export const ASKS = 32;
const askWords = (n: number) => `Ask ${n}: which way should part ${n} go?`;
const ASKED_PARTS = Array.from({ length: ASKS }, (_, i) => i + 1);

const DECISIONS_PAGE = leafPage(
  "Decisions",
  `<section id="ask-0"><h2>Part 0</h2>${paragraphs(0, 3)}</section>` +
    ASKED_PARTS.map(
      (n) =>
        `<section id="ask-${n}"><h2>Part ${n}</h2>${paragraphs(n * 3, 2)}` +
        `<lf-group id="decide-${n}" label="${askWords(n)}"><h3 id="decide-${n}-h">${askWords(n)}</h3>` +
        `<lf-options id="ways-${n}"><lf-option id="north-${n}">North</lf-option>` +
        `<lf-option id="south-${n}">South</lf-option></lf-options></lf-group></section>`,
    ).join(""),
);

const QUOTED = "The beds drain slowly after rain";
export const QUOTED_PARAGRAPH = `<p>${QUOTED}, so the paths flood first.</p>`;

const deckCard = (name: string, question: string, body = ""): string =>
  `<lf-group id="${name}-ask" label="${question}"><h3>${question}</h3>${body}` +
  `<lf-options id="${name}-choice">` +
  `<lf-option id="${name}-yes" label="Yes"><strong>Yes</strong></lf-option>` +
  `<lf-option id="${name}-no" label="No"><strong>No</strong></lf-option>` +
  "</lf-options></lf-group>";

/** A question between screens of paragraphs, its first option long enough that the
 *  window's foot can cut it above the floating panel, and a text field twelve paragraphs
 *  below it. */
export const PICK_PAGE = leafPage(
  "Pick",
  '<h1 id="title">Pick</h1>' +
    paragraphs(0, 30) +
    '<lf-group id="design" label="Which design?"><h2 id="design-h">Which design?</h2>' +
    `<lf-options id="designs"><lf-option id="tidy"><strong>Tidy</strong>${paragraphs(0, 6, "tidy")}</lf-option>` +
    '<lf-option id="scale"><strong>Scale</strong></lf-option></lf-options></lf-group>' +
    paragraphs(30, 12) +
    '<div><label>Your reason <input id="reason"></label></div>' +
    paragraphs(42, 18),
);

/** `source` with `html` before its element `before`, an opening tag such as `<p id="p-3">`. */
export function withBefore(source: string, before: string, html: string): string {
  if (!source.includes(before)) throw new Error(`the page holds no ${before}`);
  return source.replace(before, () => html + before);
}

/** A patch that adds a file of `lines` lines. */
export const newFile = (lines: number): string =>
  "diff --git a/new.py b/new.py\n--- /dev/null\n+++ b/new.py\n" +
  `@@ -0,0 +1,${lines} @@\n${times(lines, (n) => `+row ${n}\n`)}`;

export const pickPage = (serve: ServeFixture) => live(serve, PICK_PAGE);

/** A question two paragraphs below a short diff the page holds, whose drawing a test can
 *  hold back. */
export const latePage = (serve: ServeFixture) =>
  live(
    serve,
    withBefore(
      PICK_PAGE,
      '<p id="p-28">',
      `<lf-diff id="patch"><pre>${newFile(5)}</pre></lf-diff>\n`,
    ),
  );

export const PAGES = {
  /** Two plans of seats between screens of paragraphs. In the first, `upper` holds a
   *  thread of one message, `fresh` none, and `jobs` a short thread the user works in,
   *  whose agent messages `m-early` and `m-linked` stand among the user's; in the second,
   *  `notes` holds a long one whose agent message `m-read` (a short paragraph, then a
   *  long one) stands a screen above its reply box. A third, after the page's paragraphs,
   *  holds `long`, whose agent message `m-lines` is one paragraph of eighty lines, each
   *  its own words between line breaks. A user's comment on paragraph 31 puts a pin in
   *  the margin. */
  thread: (serve) => live(serve, THREAD_PAGE, { events: THREAD_EVENTS }),

  /** Thirty paragraphs, each with the agent's question but the fifteenth, so Page Map
   *  lists a row for each of those. */
  map: (serve) =>
    live(
      serve,
      leafPage(
        "Page Map",
        times(30, (n) => `<p id="place-${n}">Target ${n} of the plan.</p>`),
      ),
      {
        events: Array.from({ length: 30 }, (_, n) =>
          opening(`t-${n}`, `Question ${String(n).padStart(2, "0")}?`, {
            element: `place-${n}`,
          }),
        ).toSpliced(14, 1),
      },
    ),

  diff: async (serve) => {
    const built = await live(serve, DIFF_PAGE);
    await built.served.setData("review-patch", diffRows(0));
    return built;
  },

  dial: (serve) => dialPage(serve),

  /** The dial's page with the cause's first paragraph taller than the window. */
  "tall-dial": (serve) => dialPage(serve, 12),

  /** The dial's page with a diff after the impact's gist, which Skim folds behind that
   *  gist. */
  "dial-diff": (serve) =>
    dialPage(
      serve,
      1,
      `<lf-diff id="impact-patch"><pre>${diffRows(0)}</pre></lf-diff>`,
    ),

  /** Two panes side by side in a workspace, each a scroller of sixty paragraphs. */
  pane: (serve) => live(serve, PANE_PAGE),

  /** Fourteen asks the agent waits on the user for, one on each part but the first. */
  queue: (serve) =>
    live(
      serve,
      leafPage(
        "Asks",
        times(
          ASKS + 1,
          (n) =>
            `<section id="ask-${n}"><h2>Part ${n}</h2>${paragraphs(n * 3, 3)}</section>`,
        ),
      ),
      {
        events: ASKED_PARTS.map((n) =>
          opening(`t-${n}`, askWords(n), { element: `ask-${n}` }, { question: true }),
        ),
      },
    ),

  /** Fourteen decisions the page itself asks, one on each part but the first, so
   *  Questions' cards hold widgets' questions and no message for Leaf's reader to draw. */
  decisions: (serve) => live(serve, DECISIONS_PAGE),

  /** Ninety paragraphs, with two threads on words of the page, which the margin shows as
   *  rows and opens as cards: `t-told`, where the agent has answered the user, so its
   *  next message is news, and `t-asked`, where it hasn't, so its next message is the
   *  answer they wait for. A third, `t-quoted`, is on words low in a section whose
   *  paragraphs have no ids. */
  floating: (serve) =>
    live(
      serve,
      leafPage(
        "Floating",
        '<h1 id="title">Floating</h1>' +
          paragraphs(0, 90) +
          '<section id="notes"><h2>Notes</h2>' +
          "<p>A note that says enough to take a line of its own.</p>".repeat(8) +
          QUOTED_PARAGRAPH +
          "<p>A later note.</p>".repeat(3) +
          "</section>",
      ),
      {
        events: [
          opening("t-told", "Does paragraph 20 hold?", { element: "p-20" }),
          reply("t-told", "user", "It does, I think.", { id: "m-said" }),
          reply("t-told", "agent", `Good. ${WORDS}`, { responds: "m-said" }),
          opening("t-asked", "Does paragraph 22 hold?", { element: "p-22" }),
          reply("t-asked", "agent", `It may. ${WORDS}`),
          reply("t-asked", "user", "Which part of it?"),
          opening("t-quoted", "Do they still?", { element: "notes", quote: QUOTED }),
        ],
      },
    ),

  /** A deck that ends the page, a short card before a tall one, so at the page's end Back
   *  from the tall card brings up one shorter than the deck stood. */
  deck: (serve) =>
    live(
      serve,
      leafPage(
        "Deck at the end",
        '<h1 id="title">Deck at the end</h1>' +
          paragraphs(0, 12) +
          `<lf-deck id="deck">${deckCard("short", "Keep Redis?")}` +
          `${deckCard("tall", "Ship the beta?", paragraphs(0, 6, "tall"))}</lf-deck>`,
      ),
    ),

  /** A list ending a long page, short enough to see its controls at the bottom. */
  filter: (serve) =>
    live(
      serve,
      leafPage(
        "Session changes",
        `<h1>Session changes</h1>${paragraphs(0, 20)}<lf-filter id="changes" by="status">` +
          times(8, (n) => `<p data-status="Merged">Change ${n}</p>`) +
          '<p data-status="Draft">Preview replies</p></lf-filter>',
      ),
    ),

  pick: pickPage,
  late: latePage,

  /** A table that takes answers, its Done in view under it. */
  table: (serve) => {
    const rows = ["csv", "nav", "pdf"]
      .map((name) => `<tr id="${name}" data-recommended="Keep"><td>${name}</td></tr>`)
      .join("");
    return live(
      serve,
      withBefore(
        PICK_PAGE,
        '<p id="p-28">',
        '<lf-group id="stay" label="Which files stay?"><lf-table id="files" answers="Cut, Keep">' +
          `<table><thead><tr><th>File</th></tr></thead><tbody>${rows}</tbody></table></lf-table></lf-group>`,
      ),
      { packages: ["table"] },
    );
  },
} satisfies Readonly<Record<string, (serve: ServeFixture) => Promise<Built>>>;

export type PageName = keyof typeof PAGES;
