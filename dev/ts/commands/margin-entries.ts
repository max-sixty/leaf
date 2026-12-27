/**
 * Draw every margin entry's face as Leaf draws it, and show the faces side by side.
 *
 *   uv run leaf-dev margin-entries [--base[=REF]]
 *
 * Writes a page on which each face (`SECTIONS`) is the one entry of a margin row,
 * has Leaf draw it on this working tree (and with `--base`, on the merge base or REF
 * too), and crops each face around its bottom centre at 2× so every face stands on
 * one baseline. Writes `.tmp/margin-entries/report/index.html`.
 */
import fs from "node:fs";
import path from "node:path";
import type * as Playwright from "playwright-core";
import { escapeHtml } from "../../../server/source/html.ts";
import type * as ContributionsMod from "../../leaf_dev/in_page/contributions.ts";
import {
  inPage,
  settle,
  takeScreenshot,
  type ViewportWindow,
  waitUntilReady,
} from "../lib/browser.ts";
import {
  type GalleryItem,
  type GallerySection,
  galleryPage,
  type GalleryVisit,
  makeGalleryCommand,
  SCALE,
} from "../lib/gallery.ts";
import { asAgent, watched } from "../lib/states/helpers.ts";

// Tall enough to hold every face's row without scrolling.
const WINDOW: ViewportWindow = { size: [1440, 2600] };
// Every crop's size in CSS pixels, and how far below its face's bottom edge it ends:
// the room left above the face holds the badges on its top edge.
const TILE = [72, 60] as const;
const BELOW = 12;

const contributionsInPage = inPage<
  Pick<typeof ContributionsMod, "contributeControls" | "drawn">
>("dev/leaf_dev/in_page/contributions.js");

type ContributedControl = Parameters<
  typeof ContributionsMod.contributeControls
>[0][number];
type SeedEvent = Readonly<Record<string, unknown>>;

interface Face extends GalleryItem {
  readonly says: string;
  readonly events: ReadonlyArray<SeedEvent>;
  readonly control?: ContributedControl;
  readonly working?: string;
}

const face = (
  name: string,
  says: string,
  opts?: {
    readonly events?: ReadonlyArray<SeedEvent>;
    readonly control?: ContributedControl;
    readonly working?: string;
  },
): Face => ({
  name,
  says,
  alt: says,
  caption: says,
  events: opts?.events ?? [],
  ...(opts?.control !== undefined ? { control: opts.control } : {}),
  ...(opts?.working !== undefined ? { working: opts.working } : {}),
});

const comment = (id: string, target: string): SeedEvent => ({
  kind: "comment",
  id,
  author: "user",
  revision: 1,
  text: "Is this the right call?",
  anchor: { element: target },
});

const reply = (id: string, parent: string, question = false): SeedEvent => ({
  kind: "reply",
  id,
  author: "agent",
  agent: "Claude",
  revision: 1,
  parent,
  responds: parent,
  ...(question ? { question: true } : {}),
  text: question ? "Keep it or drop it?" : "It is.",
});

const choice = (
  id: string,
  widget: string,
  fields?: Readonly<Record<string, unknown>>,
): SeedEvent => ({
  kind: "action",
  id,
  author: "user",
  revision: 1,
  widget,
  verb: "choose",
  detail: { value: [`${widget}-keep`] },
  answered: true,
  ...fields,
});

const THREADS: ReadonlyArray<Face> = [
  face(
    "thread",
    "A thread. Delivered, which only an agent session holding the page draws, draws" +
      " it the same: a thread's symbol wears the accent already",
    { events: [comment("thread-1", "thread")] },
  ),
  face(
    "working",
    "Working: a thread the agent is at work on, drawn as any thread at rest; its" +
      " words and one arrival pulse say so",
    { events: [comment("working-1", "working")], working: "working-1" },
  ),
  face("your-turn", "Your turn: the agent asked, and the user has read it", {
    events: [
      comment("turn-1", "your-turn"),
      reply("turn-2", "turn-1", true),
      {
        kind: "read",
        author: "user",
        messages: [{ message: "turn-2", version: "turn-2" }],
      },
    ],
  }),
  face("unread", "News: an unread reply", {
    events: [comment("unread-1", "unread"), reply("unread-2", "unread-1")],
  }),
  face("unread-question", "An unread question: the dot in the user's green", {
    events: [
      comment("asked-1", "unread-question"),
      reply("asked-2", "asked-1", true),
    ],
  }),
  face("three", "Three threads on one paragraph", {
    events: [0, 1, 2].map((n) => comment(`three-${n}`, "three")),
  }),
  face("three-unread", "Count and news: three threads, one with an unread reply", {
    events: [
      ...[0, 1, 2].map((n) => comment(`three-unread-${n}`, "three-unread")),
      reply("three-unread-r", "three-unread-0"),
    ],
  }),
];

// An unanswered question, whose row shows that it waits on the user; first on the
// page of all that waits on the user, so `q` arrives at it and selects its marker.
const ASKED = face("waiting-question", "A question waiting on the user");
const SELECTED = face(
  "selected",
  "The question the user arrived at with q, selected",
);

const CHOICES: ReadonlyArray<Face> = [
  face("queued", "A choice queued for the agent (Sent, in the old catalogue)", {
    events: [choice("queued-1", "queued-options")],
  }),
  face(
    "stale",
    "A choice no agent took in, gone stale: the clock every stalled receipt wears," +
      " as Waiting for delivery and Turn ended did",
    // Old enough that no agent would still take it in.
    { events: [choice("stale-1", "stale-options", { ts: "2026-01-01T00:00:00Z" })] },
  ),
  face(
    "on-it",
    "A choice the agent is at work on: its dot in the accent (Working · fallback," +
      " in the old catalogue)",
    { events: [choice("on-it-1", "on-it-options")], working: "on-it-1" },
  ),
];

const control = (
  name: string,
  label: string,
  symbol: string | null,
  behavior: ContributedControl["behavior"] = "disclosure",
  rank: ContributedControl["rank"] = "reading",
  tone: ContributedControl["tone"] = "neutral",
  opts?: {
    readonly says?: string;
    readonly expanded?: boolean;
    readonly glyph?: string;
    readonly count?: number;
  },
): Face =>
  face(name, opts?.says ?? `${rank} · ${tone} · ${behavior}`, {
    control: {
      id: name,
      label,
      symbol,
      glyph: opts?.glyph ?? null,
      behavior,
      rank,
      tone,
      expanded: opts?.expanded ?? false,
      count: opts?.count ?? null,
    },
  });

// A rank orders the entries within a row and draws nothing on a face.
const ranked = (sameAs: string) =>
  `drawn as ${sameAs} is: a rank orders a row's entries and draws nothing`;

const CONTRIBUTED: ReadonlyArray<Face> = [
  control("save", "Save", "check", "action", "complete", "positive"),
  control("cancel", "Cancel", "cross", "action", "escape", "negative"),
  control("accept", "Accept", "check", "action", "primary", "positive", {
    says: `primary · positive · action, ${ranked("complete")}`,
  }),
  control("reject", "Reject", "cross", "action", "secondary", "negative", {
    says: `secondary · negative · action, ${ranked("escape")}`,
  }),
  control("reading", "Thread", "comment"),
  control("overflow", "More", "more", "disclosure", "overflow"),
  control("status", "Changed", "change", "status"),
  control("glyph", "Thinking", null, "disclosure", "reading", "neutral", {
    says: "A glyph for a face",
    glyph: "🤔",
  }),
  control("count", "Three readings", "comment", "disclosure", "reading", "neutral", {
    says: "A count badge",
    count: 3,
  }),
  control("open", "Open", "inbox", "disclosure", "reading", "neutral", {
    says: "An open disclosure",
    expanded: true,
  }),
  control("pointed", "Pointed", "inbox", "disclosure", "reading", "neutral", {
    says: "Under the pointer",
  }),
  control("focused", "Focused", "inbox", "disclosure", "reading", "neutral", {
    says: "With the keyboard's focus",
  }),
];

const WORKING: ReadonlyArray<string> = [...THREADS, ...CHOICES].flatMap((f) =>
  f.working !== undefined ? [f.working] : [],
);

const LATER = new Set<string>([SELECTED.name, "pointed", "focused"]);

const SECTIONS: ReadonlyArray<GallerySection<Face>> = [
  { id: "threads", title: "Threads", items: THREADS },
  {
    id: "questions-and-choices",
    title: "Questions and choices",
    items: [ASKED, SELECTED, ...CHOICES],
  },
  {
    id: "contributed-controls",
    title: "Contributed controls",
    items: CONTRIBUTED,
  },
];

// Room around each block, so no face's crop holds its neighbour's, and whole-pixel
// lines, so each row and its face stand on whole pixels.
const SPACED =
  "<style>main > * { margin-block: 0; padding-block: 24px; }" +
  " main * { line-height: 24px; }</style>";

const fixture = (): string => {
  const question = (group: string, options: string, says: string) =>
    `<lf-group id="${group}" label="${escapeHtml(says)}?">` +
    `<h2>${escapeHtml(says)}?</h2>` +
    `<lf-options id="${options}"><lf-option id="${options}-keep">Keep` +
    `</lf-option><lf-option id="${options}-drop">Drop</lf-option>` +
    "</lf-options></lf-group>";

  const blocks = [
    question(ASKED.name, `${ASKED.name}-options`, ASKED.says),
    ...CHOICES.map((f) => question(f.name, `${f.name}-options`, f.says)),
    ...THREADS.map((f) => `<p id="${f.name}">${escapeHtml(f.says)}</p>`),
    ...CONTRIBUTED.map((f) => `<p id="${f.name}">${escapeHtml(f.says)}</p>`),
  ];
  return galleryPage(
    "Margin entries",
    "Every margin entry's face.",
    blocks.join("\n"),
    { head: SPACED },
  );
};

const LATER_ACTIONS: ReadonlyArray<
  readonly [string, (page: Playwright.Page) => Promise<string>]
> = [
  [
    SELECTED.name,
    async (page) => {
      await page.keyboard.press("q");
      await page.waitForSelector(
        `[data-lf-margin-for="${ASKED.name}"] [data-lf-target-selected]`,
      );
      return ASKED.name;
    },
  ],
  [
    "pointed",
    async (page) => {
      await page.hover('[data-lf-margin-for="pointed"] .lf-margin-entry');
      return "pointed";
    },
  ],
  [
    "focused",
    async (page) => {
      await page.mouse.move(0, 0);
      await page.focus('[data-lf-margin-for="focused"] .lf-margin-entry');
      // A step away and back, so the ring is the one the keyboard draws.
      await page.keyboard.press("Tab");
      await page.keyboard.press("Shift+Tab");
      return "focused";
    },
  ],
];

// Each face's figure, wide enough for two crops side by side, in rows that span the
// width the page has.
const STYLE = `<style>
  .faces {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(19rem, 1fr));
    gap: var(--lf-sp-4);
  }
  .faces > figure {
    margin: 0;
  }
  .faces img + img {
    margin-inline-start: var(--lf-sp-2);
  }
</style>`;

export default makeGalleryCommand({
  command: "margin-entries",
  slot: "margin-entries",
  description:
    "Draw every margin entry's face as Leaf draws it and write a Leaf page to .tmp/margin-entries/report/index.html.",
  window: WINDOW,
  title: "Margin entries",
  pageDescription: "Every margin entry's face, as Leaf draws it.",
  style: STYLE,
  // Twice the size Leaf draws them, as the crops hold them, so a face's detail shows.
  displaySize: [SCALE * TILE[0], SCALE * TILE[1]],
  comparison: "side-by-side",
  figuresClass: "faces",
  missingAltPrefix: "No row: ",
  sections: SECTIONS,
  intro: (commits) => {
    const against = commits.base
      ? `, beside the base, ${commits.base.slice(0, 10)}: a face the base draws otherwise` +
        " shows the base's crop on its right"
      : "";
    return (
      `Every face a margin row wears, as Leaf draws it on this tree\n` +
      `(${commits.head.slice(0, 10)})${against}. Each crop is cut to one size around its face's bottom\n` +
      `centre and shown at twice the size Leaf draws it, so the faces stand on one\n` +
      `baseline. Regenerate with <code>uv run leaf-dev margin-entries --base</code>.`
    );
  },
  visits: (_outDir, scratch): ReadonlyArray<GalleryVisit> => {
    const source = path.join(scratch, "entries.html");
    fs.writeFileSync(source, fixture(), "utf8");
    fs.writeFileSync(
      path.join(scratch, "entries.jsonl"),
      SECTIONS.flatMap((section) => section.items.flatMap((f) => f.events))
        .map((event) => `${JSON.stringify(event)}\n`)
        .join(""),
      "utf8",
    );

    const allFaceNames = SECTIONS.flatMap((section) =>
      section.items.map((f) => f.name),
    );
    const restingNames = allFaceNames.filter((name) => !LATER.has(name));
    const [width, height] = TILE;

    return [
      {
        name: "margin-entries",
        items: allFaceNames,
        source,
        drive: async (page, ctx) => {
          await contributionsInPage.call(
            "contributeControls",
            page,
            CONTRIBUTED.map((f) => f.control!),
          );
          await contributionsInPage.waitFor("drawn", page, [
            CONTRIBUTED.map((f) => f.name),
          ]);
          // Hold the page as an agent session does, so the agent's start stands.
          const client = await watched(ctx);
          for (const update of WORKING) {
            await asAgent(ctx, "task", "status", [
              update,
              "running",
              "--text",
              "On it",
            ]);
          }
          await waitUntilReady(page, await client.state(), { through: "state" });
        },
        read: async (page) => {
          const out: Record<string, Uint8Array> = {};

          const captureRow = async (name: string, row: string): Promise<void> => {
            const entry = page
              .locator(`[data-lf-margin-for="${row}"] .lf-margin-entry:visible`)
              .first();
            if ((await entry.count()) === 0) return;
            const box = await entry.boundingBox();
            if (box === null) return;
            const x = Math.round(SCALE * (box.x + box.width / 2 - width / 2)) / SCALE;
            const y =
              Math.round(SCALE * (box.y + box.height + BELOW - height)) / SCALE;
            out[name] = await takeScreenshot(page, { x, y, width, height });
          };

          for (const name of restingNames) {
            await captureRow(name, name);
          }
          // The comment box rests beside the place the user is on, over its row, which
          // these captures leave out.
          await page.addStyleTag({
            content: ".lf-anchored-comment-box { display: none !important }",
          });
          for (const [name, act] of LATER_ACTIONS) {
            const row = await act(page);
            await settle(page);
            await captureRow(name, row);
          }
          return out;
        },
      },
    ];
  },
});
