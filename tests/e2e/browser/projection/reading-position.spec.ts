/** Where the reader's view stays when a revision, news, or a repaint changes the page:
 *  lines, landmarks, active regions, panes, stylesheets, and bounded scrollports. */
import fs from "node:fs";
import path from "node:path";
import type { Page, Route } from "playwright/test";
import type * as Landing from "../../../in_page/landing.ts";
import type * as ProjectionReadingPosition from "../../../in_page/projection_reading_position.ts";
import {
  dispatchTouch,
  openDevtools,
  panelField,
  saveSource,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { regionsSideBySide } from "../../harness/pages.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import { SERVED_TIMEOUT_MS } from "../../harness/session.ts";
import {
  holdRoutes,
  openPage,
  panelVersions,
  panelSettled,
  panelView,
  paneScrollBehavior,
  refuse,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  sending,
  told,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import { widgetFixture } from "../../harness/widget-fixture.ts";
import { SEATED_QUESTION_PAGE } from "../threads/support.ts";
import { LIVE_READING, LIVE_V1, LIVE_V2 } from "./helpers.ts";

test.use({ watchShifts: false });

const landingInPage = inPage<typeof Landing>("tests/in_page/landing.js");
const readingPositionInPage = inPage<typeof ProjectionReadingPosition>(
  "tests/in_page/projection_reading_position.js",
);

const ICON_SIZE = ".icon { width: 16px; height: 16px; }";

function landmarks(
  added: number,
  count: number = 80,
  prefix: string = "passage",
): string {
  return [
    ...Array.from({ length: added }, (_, n) => `added-${n}`),
    ...Array.from({ length: count }, (_, n) => `${prefix}-${n}`),
  ]
    .map(
      (name) =>
        `<p id="${name}">${name}, long enough to stand as a landmark of its own.</p>`,
    )
    .join("");
}

interface ReadingProbeWindow extends Window {
  seen?: string[];
  readLaterQuestions?: boolean;
  leafStepFrame?: () => Promise<void>;
  leafReleaseFrames?: () => void;
}

async function withHeldFrames(
  page: Page,
  body: (step: (frames?: number) => Promise<void>) => Promise<void>,
): Promise<void> {
  await page.evaluate(() => {
    const frame = requestAnimationFrame.bind(window);
    const cancel = cancelAnimationFrame.bind(window);
    let clock = performance.now();
    const held = new Map<number, FrameRequestCallback>();
    let handle = 1e6;
    const origNow = performance.now.bind(performance);
    performance.now = () => clock;
    window.requestAnimationFrame = (callback) => {
      held.set(++handle, callback);
      return handle;
    };
    window.cancelAnimationFrame = (id) => {
      held.delete(id);
    };
    const win = window as ReadingProbeWindow;
    win.leafStepFrame = () =>
      new Promise<void>((resolve) =>
        frame(() => {
          clock += 1000 / 60;
          const due = [...held.values()];
          held.clear();
          for (const cb of due) {
            try {
              cb(clock);
            } catch (error) {
              reportError(error);
            }
          }
          resolve();
        }),
      );
    win.leafReleaseFrames = () => {
      performance.now = origNow;
      window.requestAnimationFrame = frame;
      window.cancelAnimationFrame = cancel;
      for (const cb of held.values()) frame(cb);
      held.clear();
    };
  });
  try {
    await body((frames: number = 1) =>
      page.evaluate(async (count: number) => {
        const win = window as ReadingProbeWindow;
        for (let i = 0; i < count; i += 1) {
          await win.leafStepFrame!();
        }
      }, frames),
    );
  } finally {
    await page.evaluate(() => (window as ReadingProbeWindow).leafReleaseFrames?.());
  }
}

async function runSemanticReadingTest(
  page: Page,
  serve: ServeFixture,
  where: "above" | "inside" | "figure",
): Promise<void> {
  const anchoring = "<style>html { overflow-anchor: none; }</style>";
  let first = LIVE_V1.replace("</head>", `${anchoring}</head>`);
  let second = LIVE_V2.replace("</head>", `${anchoring}</head>`);
  if (where === "inside") {
    const words = Array.from(
      { length: 499 },
      (_, i) => `w${String(i + 1).padStart(4, "0")}`,
    ).join(" ");
    first = first.replace(LIVE_READING, words);
    second = second
      .replace(LIVE_READING, words)
      .replace(
        " w0005 ",
        ` ${"a longer phrase standing where one word stood ".repeat(6)}`,
      );
  }
  if (where === "figure") {
    const figure =
      '<svg id="live-reading" viewBox="0 0 100 300" style="display:block;width:100%;height:auto">' +
      Array.from(
        { length: 30 },
        (_, n) =>
          `<rect x="0" y="${n * 10}" width="100" height="10" fill="hsl(${n * 12} 60% 60%)"/>`,
      ).join("") +
      "</svg>";
    const paragraph = `<p id="live-reading">${LIVE_READING}</p>`;
    first = first.replace(paragraph, figure);
    second = second.replace(paragraph, figure);
  }

  const served = await serve(first);
  await openPage(page, served.baseUrl);
  await resized(page, 1200, 900);
  const reading = page.locator("#live-reading");
  await reading.scrollIntoViewIfNeeded();
  await page.evaluate((mode: "above" | "inside" | "figure") => {
    const box = document.getElementById("live-reading")!.getBoundingClientRect();
    const offset = { above: 140, inside: -300, figure: -0.4 * box.height }[mode];
    document.scrollingElement!.scrollBy({ top: box.top - offset, behavior: "instant" });
  }, where);
  await scrollSettled(page);
  await expect(reading).toBeInViewport();

  const readAtBand = async (word: string | null) => {
    const bandTop = (await landingInPage.call("band", page)).top;
    return page.evaluate(
      ([targetWord, band]: [string | null, number]) => {
        const el = document.getElementById("live-reading")!;
        if (el.localName === "svg") {
          const box = el.getBoundingClientRect();
          return { word: null as string | null, top: (band - box.top) / box.height };
        }
        const text = el.firstChild as Text;
        const range = document.createRange();
        for (const match of text.data.matchAll(/\S+/g)) {
          if (targetWord && match[0] !== targetWord) continue;
          range.setStart(text, match.index!);
          range.setEnd(text, match.index! + match[0].length);
          const rect = range.getClientRects()[0]!;
          if (targetWord || (rect.top + rect.bottom) / 2 >= band) {
            return { word: match[0], top: rect.top };
          }
        }
        throw new Error(`no word found at band ${band}`);
      },
      [word, bandTop] as [string | null, number],
    );
  };

  const before = await readAtBand(null);
  await rendered(page);
  await saveSource(served, page, second);
  await expect(page).toHaveTitle("Live second");
  await expect(page.locator("#live-new-4")).toContainText("New finding 4");
  await rendered(page);
  const after = await readAtBand(before.word);
  expect(Math.abs(after.top - before.top)).toBeLessThanOrEqual(
    where === "figure" ? 0.01 : 4,
  );
}

test.describe("shift-watched semantic reading continuity", () => {
  test.use({ watchShifts: true });

  for (const where of ["above", "figure"] as const) {
    test(`live revision keeps visible semantic reading (${where})`, async ({
      page,
      serve,
    }) => {
      await runSemanticReadingTest(page, serve, where);
    });
  }
});

test("live revision keeps visible semantic reading when rewriting words inside the paragraph", async ({
  page,
  serve,
}) => {
  await runSemanticReadingTest(page, serve, "inside");
});

test("revision keeps the paragraph under a focused stuck tab and fixed-box geometry classifies stuck boxes", async ({
  page,
  serve,
}) => {
  await test.step("stuck tab strip does not anchor reading over the scrolled paragraph", async () => {
    const source = (added: number) =>
      leafPage(
        `Stuck tab ${added}`,
        "<style>html { overflow-anchor: none; }</style>" +
          `<lf-tabs id="views" flow="page"><lf-tab id="first" label="First view">${landmarks(added)}` +
          '</lf-tab><lf-tab id="second" label="Second view"><p>Other.</p></lf-tab></lf-tabs>',
      );
    const served = await serve(source(0));
    await openPage(page, served.baseUrl);
    await resized(page, 1200, 700);
    const tab = page.getByRole("tab", { name: "First view" });
    await tab.focus();
    await rendered(page);
    await page.evaluate(() => {
      document.scrollingElement!.scrollTop = 2500;
    });
    await scrollSettled(page);
    await rendered(page);
    await expect(tab).toBeFocused();

    const stuck = await readingPositionInPage.call("stuckIn", tab);
    expect(stuck.box).not.toBeNull();
    expect(stuck.seen).toBe(true);

    const landmark = await page.evaluate(
      () =>
        [...document.querySelectorAll("#first p")].find(
          (p) => p.getBoundingClientRect().top >= 200,
        )!.id,
    );
    const reading = page.locator(`#${landmark}`);
    const before = await reading.evaluate((node) => node.getBoundingClientRect().top);

    await saveSource(served, page, source(5));
    await expect(page).toHaveTitle("Stuck tab 5");
    await rendered(page);
    const after = await reading.evaluate((node) => node.getBoundingClientRect().top);
    expect(Math.abs(after - before)).toBeLessThanOrEqual(4);
  });

  await test.step("fixed box rides scroll while anchor-positioned and transformed fixed boxes do not", async () => {
    const served = await serve(
      leafPage(
        "Fixed boxes",
        '<p id="words">Words a card stands beside.</p>' +
          Array.from({ length: 80 }, (_, n) => `<p>Paragraph ${n}.</p>`).join("") +
          '<div id="column" style="position: fixed; top: 0"><button>In the column</button></div>' +
          '<div id="card" style="position: fixed; position-anchor: --words; top: anchor(bottom); left: anchor(left)"><button>In the card</button></div>' +
          '<div style="transform: translateX(0)"><div id="held" style="position: fixed; top: 0"><button>Held</button></div></div>' +
          "<style>#words { anchor-name: --words; }</style>",
      ),
    );
    await openPage(page, served.baseUrl);
    await page.evaluate(() => {
      document.scrollingElement!.scrollTop = 0;
    });
    await rendered(page);
    const boxes = await Promise.all(
      (["column", "card", "held"] as const).map(
        async (box) =>
          (await readingPositionInPage.call("stuckIn", page.locator(`#${box} button`)))
            .box,
      ),
    );
    expect(boxes).toEqual(["column", null, null]);
  });
});

test(
  "repeated revisions keep the reader on the same line without rounding drift",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const source = (added: number) =>
      leafPage(
        `Arrivals ${added}`,
        "<style>html { overflow-anchor: none; } p { line-height: 1.37; }</style>" +
          landmarks(added),
      );

    const served = await serve(source(0));
    await openPage(page, served.baseUrl);
    await resized(page, 1200, 700);
    await page.evaluate(() => {
      document.scrollingElement!.scrollTop = 1500;
    });
    await scrollSettled(page);
    await rendered(page);
    const reading = page.locator("#passage-45");
    const before = await reading.evaluate((node) => node.getBoundingClientRect().top);

    for (let added = 1; added <= 6; added += 1) {
      await saveSource(served, page, source(added));
      await expect(page).toHaveTitle(`Arrivals ${added}`);
      await rendered(page);
    }
    const after = await reading.evaluate((node) => node.getBoundingClientRect().top);
    expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
  },
);

// WebKit's scroll anchoring stands still as a page holding a box CSS anchors to another
// grows, so there only Leaf's own place holds the reader. A section's top is no place for
// a reader whose line below it changed.
const berths = (n: number) => `<p>Berth ${n} is ready.</p>`;
const harbour = "The harbour master opens it at the turn of the tide. ".repeat(12);
for (const [change, line, revised, held, left] of [
  ["removes", berths(20), "", "Berth 21 ", "Berth 21 "],
  ["rewrites", berths(20), `<p>${harbour}</p>`, "Berth 20 ", "The harbour"],
  [
    "makes a list of",
    '<p id="line">Berth 20 is ready.</p>',
    `<ul id="line"><li>${harbour}</li><li>Shut</li></ul>`,
    "Berth 20 ",
    "The harbour",
  ],
] as const)
  for (const [where, open, close] of [
    [
      "beside a box CSS anchors",
      "<style>#held { anchor-name: --held; } #rider { position: absolute; position-anchor: --held; top: anchor(top); }</style>" +
        '<h1 id="held">Berths</h1><span id="rider">Open</span>',
      "",
    ],
    ["in a section", '<h1>Berths</h1><section id="log">', "</section>"],
  ] as const)
    test(
      `a revision that ${change} the paragraph at the edge leaves the reader there (${where})`,
      { tag: where === "beside a box CSS anchors" ? ["@firefox", "@webkit"] : [] },
      async ({ page, serve }) => {
        const source = (title: string, at20: string, above = "") => {
          const lines = Array.from({ length: 60 }, (_, n) =>
            n === 20 ? at20 : berths(n),
          );
          return leafPage(title, open + above + lines.join("") + close);
        };
        const top = (words: string) =>
          page.getByText(words).evaluate((node) => node.getBoundingClientRect().top);
        const served = await serve(source("Berths", line));
        await openPage(page, served.baseUrl);
        await page.getByText("Berth 20 ").evaluate((node) => {
          node.scrollIntoView({ block: "start", behavior: "instant" });
        });
        await scrollSettled(page);
        const before = await top(held);
        const above = "<p>A berth opened above.</p>".repeat(3);
        await saveSource(served, page, source("Revised", revised, above));
        await expect(page).toHaveTitle("Revised");
        await rendered(page);
        expect(Math.abs((await top(left)) - before)).toBeLessThanOrEqual(1);
      },
    );

for (const [label, head, carded] of [
  ["script-head", "written-by-a-script", false],
  ["script-head-with-card", "written-by-a-script", true],
  ["revision-head", "written-by-the-revision", false],
  ["as-served-with-card", "as-served", true],
] as const) {
  test(
    `revision keeps the reader's place when head changes without reloading the stylesheet (${label})`,
    { tag: label === "script-head-with-card" ? ["@firefox", "@webkit"] : [] },
    async ({ page, serve }) => {
      const said = "Dana has not yet verified the cause.";
      const icon =
        '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true">' +
        '<path d="M2 2h12v12H2z"/></svg>';
      const paragraphs = Array.from(
        { length: 45 },
        (_, n) => `<p id="line-${n}">${icon} Line ${n} of the report.</p>`,
      ).join("");
      const script =
        head === "written-by-a-script"
          ? "<script>document.querySelector('link[rel=icon]').href = 'data:,drawn';</script>"
          : "";
      const source = (title: string, caveat: string, tabIcon: string = "data:,") =>
        leafPage(
          title,
          `<div class="layout"><div>${paragraphs}</div><aside><p id="caveat">${caveat}</p></aside></div>${script}`,
          {
            head:
              `<link rel="icon" href="${tabIcon}">` +
              '<link rel="stylesheet" href="/page/style.css">',
          },
        );

      const files = {
        "page/style.css":
          ".layout { display: grid; grid-template-columns: minmax(0, 1fr) 320px; align-items: start; }" +
          " .icon { width: 16px; height: 16px; }" +
          (carded ? " aside { position: sticky; top: 20px; }" : ""),
      };
      const served = await serve(source("Report", said), { files });
      if (carded) {
        await served.postEvent({
          kind: "comment",
          revision: 1,
          text: "When will Dana know?",
          anchor: { element: "caveat", quote: said },
        });
      }

      await openPage(page, served.baseUrl);
      await resized(page, 1280, 800);
      if (carded) {
        await page.keyboard.press("t");
        await expect(page.locator(".lf-margin-preview")).toBeVisible();
      }
      await page.evaluate(() => {
        document.scrollingElement!.scrollTo({ top: 172, behavior: "instant" });
      });
      await scrollSettled(page);
      await rendered(page);
      const line = page.locator("#line-12");
      const before = await line.evaluate((node) => node.getBoundingClientRect().top);

      const revised = source(
        "Report, revised",
        carded ? `${said} A result is due at 17:30.` : said,
        head === "written-by-the-revision" ? "data:,revised" : "data:,",
      );
      await holdRoutes(page, "**/page/style.css", async (held) => {
        fs.writeFileSync(path.join(served.pageDir, "index.html"), revised, "utf8");
        await Promise.race([
          held,
          page.waitForFunction(() => document.title === "Report, revised"),
        ]);
        await page.evaluate(async () => {
          for (let n = 0; n < 30; n += 1) await new Promise(requestAnimationFrame);
        });
      });

      await told(page);
      await expect(page).toHaveTitle("Report, revised");
      await page.waitForFunction(
        () => document.querySelector(".icon")!.getBoundingClientRect().width === 16,
      );
      await rendered(page);
      const after = await line.evaluate((node) => node.getBoundingClientRect().top);
      expect(Math.abs(after - before)).toBeLessThanOrEqual(4);
    },
  );
}

async function openSheetEditsPage(page: Page, serve: ServeFixture) {
  const icon = '<svg class="icon" viewBox="0 0 16 16"><path d="M2 2h12v12H2z"/></svg>';
  const files = {
    "page/style.css": `${ICON_SIZE} p { color: rgb(1, 0, 0); }`,
    "page/notes.txt": "One",
  };
  const served = await serve(
    leafPage(
      "Report",
      Array.from(
        { length: 45 },
        (_, n) => `<p id="line-${n}">${icon} Line ${n}.</p>`,
      ).join(""),
      {
        head:
          '<link rel="stylesheet" href="/page/style.css">' +
          "<style>#line-0 { margin-top: 0; }</style>",
      },
    ),
    { files },
  );
  await openPage(page, served.baseUrl);
  await resized(page, 1280, 800);
  await page.evaluate(() => {
    document.scrollingElement!.scrollTo({ top: 172, behavior: "instant" });
  });
  await scrollSettled(page);
  await rendered(page);
  await page.evaluate(() => {
    const line = document.getElementById("line-12")!;
    const win = window as ReadingProbeWindow;
    win.seen = [];
    const read = () => {
      const frame = JSON.stringify([
        Math.round(line.getBoundingClientRect().top),
        line.firstElementChild!.getBoundingClientRect().width,
        getComputedStyle(line).color,
      ]);
      if (win.seen!.at(-1) !== frame) win.seen!.push(frame);
      requestAnimationFrame(read);
    };
    read();
  });
  return served;
}

async function sheetFrames(page: Page): Promise<string[]> {
  await rendered(page);
  const frames = (
    await page.evaluate(() => (window as ReadingProbeWindow).seen ?? [])
  ).map((frame) => JSON.parse(frame) as [number, number, string]);
  expect(new Set(frames.map(([, width]) => width))).toEqual(new Set([16]));
  expect(new Set(frames.map(([top]) => top)).size).toBe(1);
  return frames.map(([, , color]) => color);
}

test(
  "revision waits for its stylesheet and drops superseded pending sheets without flashing unstyled frames",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await openSheetEditsPage(page, serve);
    const stylePath = path.join(served.pageDir, "page", "style.css");
    const first = fs.readFileSync(stylePath, "utf8");
    const links = page.locator('link[href$="/page/style.css"]');
    const waiting = page.locator('link[media="not all"]');

    const colored = (red: number) => `${ICON_SIZE} p { color: rgb(${red}, 0, 0); }`;
    const writeColor = async (red: number) => {
      const before =
        (await waiting.count()) > 0 ? ((await waiting.getAttribute("href")) ?? "") : "";
      fs.writeFileSync(stylePath, colored(red), "utf8");
      await expect(waiting).not.toHaveAttribute("href", before);
      await expect(links).toHaveCount(2);
    };

    const address = (await links.getAttribute("href")) ?? "";
    fs.writeFileSync(path.join(served.pageDir, "page", "notes.txt"), "Two", "utf8");
    await told(page);
    await expect(links).not.toHaveAttribute("href", address);
    expect(await sheetFrames(page)).toEqual(["rgb(1, 0, 0)"]);

    const heldRoutes: Route[] = [];
    await page.route("**/page/style.css", (route) => {
      heldRoutes.push(route);
    });
    try {
      await writeColor(2);
      expect(await sheetFrames(page)).toEqual(["rgb(1, 0, 0)"]);
      await writeColor(3);
      expect(await sheetFrames(page)).toEqual(["rgb(1, 0, 0)"]);

      fs.writeFileSync(stylePath, first, "utf8");
      await told(page);
      await expect(links).toHaveCount(1);
      expect(await sheetFrames(page)).toEqual(["rgb(1, 0, 0)"]);
    } finally {
      await page.unrouteAll();
      for (const route of heldRoutes.splice(0)) {
        await route.continue().catch(() => {});
      }
    }

    // WebKit asks again for a sheet as its `media` changes, and its cache answers. A route
    // turns the cache off, and `unrouteAll` lets the held sheets load before the cache is
    // back, so one drawn then would flash. The sheet drawn here is written after.
    fs.writeFileSync(stylePath, colored(4), "utf8");
    await told(page);
    await expect(page.locator("#line-12")).toHaveCSS("color", "rgb(4, 0, 0)");
    await expect(links).toHaveCount(1);
    expect(await links.getAttribute("media")).toBeNull();
    expect(await sheetFrames(page)).toEqual(["rgb(1, 0, 0)", "rgb(4, 0, 0)"]);
  },
);

test("revision still draws when its stylesheet fails to load", async ({
  page,
  serve,
}) => {
  const served = await openSheetEditsPage(page, serve);
  await page.route("**/page/style.css", refuse);
  try {
    fs.writeFileSync(path.join(served.pageDir, "page", "style.css"), ICON_SIZE, "utf8");
    const sourcePath = path.join(served.pageDir, "index.html");
    fs.writeFileSync(
      sourcePath,
      fs.readFileSync(sourcePath, "utf8").replace("Line 12.", "Line twelve."),
      "utf8",
    );
    await told(page);
    await expect(page.locator("#line-12")).toContainText("Line twelve.");
  } finally {
    await page.unroute("**/page/style.css", refuse);
  }
});

test("revision keeps the scrolled pane steady over a pane holding offscreen focus", async ({
  page,
  serve,
}) => {
  const source = (added: number) => {
    const notes = Array.from(
      { length: 12 },
      (_, n) => `<p>Note ${n}, kept with the draft.</p>`,
    ).join("");
    return leafPage(
      `Two panes ${added}`,
      "<style>html { overflow-anchor: none; }</style>" +
        '<lf-pane id="notes" label="Notes"><div>' +
        `<textarea aria-label="Working draft"></textarea>${notes}</div></lf-pane>` +
        `<lf-pane id="log" label="Log"><div>${landmarks(added, 60, "entry")}</div></lf-pane>`,
      { layout: "workspace" },
    );
  };

  const served = await serve(source(0));
  await openPage(page, served.baseUrl);
  await resized(page, 390, 760);
  const field = page.getByRole("textbox", { name: "Working draft" });
  await field.click();
  await page.keyboard.type("Words kept in the notes");
  await rendered(page);

  await page.locator("#entry-30").evaluate((node) => {
    document.scrollingElement!.scrollBy({
      top: node.getBoundingClientRect().top - 200,
      behavior: "instant",
    });
  });
  const box = (await page.locator("#entry-30").boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 5);
  await page.mouse.wheel(0, 40);
  await scrollSettled(page);
  await rendered(page);
  await expect(field).toBeFocused();
  await expect(field).not.toBeInViewport();

  const landmark = await page.evaluate(
    () =>
      [...document.querySelectorAll("#log p")].find(
        (p) => p.getBoundingClientRect().top >= 200,
      )!.id,
  );
  const reading = page.locator(`#${landmark}`);
  const before = await reading.evaluate((node) => node.getBoundingClientRect().top);

  await saveSource(served, page, source(5));
  await expect(page).toHaveTitle("Two panes 5");
  await rendered(page);
  await expect(field).toBeFocused();
  const after = await reading.evaluate((node) => node.getBoundingClientRect().top);
  expect(Math.abs(after - before)).toBeLessThanOrEqual(4);
});

test("reading-place round-trips move nothing on headings, wrapped headings, and padded code, and follow rewrapped lines", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Reading place round trips",
      "<div style='height: 900px'></div>" +
        "<h2 id='cut-heading'>A heading the user has scrolled partly past</h2>" +
        "<p>Words that follow, long enough to name a place.</p>" +
        "<div style='height: 900px'></div>" +
        "<h2 id='cut-wrapped' style='max-width: 10em'>A heading long enough to wrap onto several lines in a narrow column ends here</h2>" +
        "<p>Words that follow, long enough to name a place.</p>" +
        "<div style='height: 900px'></div>" +
        "<p id='cut-padded'>Words before <code style='padding-top: 32px; display: inline-block'>/tmp</code> and after it.</p>" +
        "<p>Words that follow, long enough to name a place.</p>" +
        "<div style='height: 1500px'></div>",
    ),
  );
  await openPage(page, served.baseUrl);
  await resized(page, 900, 700);

  for (const id of ["cut-heading", "cut-wrapped", "cut-padded"] as const) {
    const moved = await readingPositionInPage.call(
      "placeRoundTrip",
      page.locator(`#${id}`),
    );
    expect(Math.abs(moved), id).toBeLessThanOrEqual(1);
  }

  const rewrapMoved = await readingPositionInPage.call(
    "placeThroughRewrap",
    page.locator("#cut-wrapped"),
    "ends here",
  );
  expect(Math.abs(rewrapMoved)).toBeLessThanOrEqual(1);
});

test("a heading scrolled partly past stays put across revisions and version travel", async ({
  page,
  serve,
}) => {
  const title = "The page should own the complete one-off playground";
  const revisedTitle = "The complete one-off playground belongs to the page";
  const source = (heading: string, filler: number) =>
    leafPage(
      "Heading continuity",
      `<header id="summary">
  <p>Playground replacement audit</p>
  <h1>${heading}</h1>
  <p>The opening account is long enough to become the next reading landmark.</p>
</header>
<div style="height: ${filler}px"></div>`,
    );

  const served = await serve(source(title, 1200));
  await openPage(page, served.baseUrl);
  await resized(page, 668, 704);

  const clipHeading = () =>
    page.evaluate(() => {
      const heading = document.querySelector("#summary h1")!;
      const inset = Number.parseFloat(
        getComputedStyle(document.scrollingElement!).scrollPaddingTop,
      );
      document.scrollingElement!.scrollBy({
        top: heading.getBoundingClientRect().top - inset + 12,
        behavior: "instant",
      });
      return heading.getBoundingClientRect().top;
    });
  const headingTop = () =>
    page.evaluate(
      () => document.querySelector("#summary h1")!.getBoundingClientRect().top,
    );

  let clipped = await clipHeading();

  await served.publish(2, source(title, 1201), "Changed what lies below");
  await waitForRevision(page, 2);
  expect(Math.abs((await headingTop()) - clipped)).toBeLessThanOrEqual(1);

  await served.publish(3, source(revisedTitle, 1201), "Rewrote the heading");
  await waitForRevision(page, 3);
  expect(Math.abs((await headingTop()) - clipped)).toBeLessThanOrEqual(1);

  clipped = await clipHeading();
  await (
    await panelVersions(page)
  )
    .locator(".lf-fp-version")
    .filter({ hasText: /^\s*v1(?!\d)/ })
    .locator(".lf-fp-item")
    .click();
  await page.waitForURL(/\/versions\/v1\.html/);
  await waitUntilReady(page);
  expect(Math.abs((await headingTop()) - clipped)).toBeLessThanOrEqual(1);
});

test("revision changes follow authored text inside declared shadow trees", async ({
  page,
  serve,
}) => {
  const files = {
    "page/registry.json": JSON.stringify({
      "lf-shadow-reading": {
        description: "A passage its module draws in a shadow tree.",
        attributes: { properties: {}, required: ["id"] },
        content: "markup",
        shadow: true,
      },
    }),
    "page/widgets/lf-shadow-reading.js": widgetFixture("shadow-reading"),
  };

  const reading = "The shadow-rendered passage is the user's stable semantic landmark.";
  const first = leafPage(
    "Shadow reading continuity",
    `<h1 id="title">Shadow reading continuity</h1>
<div style="height: 700px"></div>
<lf-shadow-reading id="shadow-reading">${reading}</lf-shadow-reading>
<div style="height: 1000px"></div>`,
  );
  const served = await serve(first, { files });
  await openPage(page, served.baseUrl);

  const paragraph = page.locator("lf-shadow-reading").locator("p");
  await paragraph.scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const p = document
      .querySelector("lf-shadow-reading")!
      .shadowRoot!.querySelector("p")!;
    document.scrollingElement!.scrollBy({
      top: p.getBoundingClientRect().top - 150,
      behavior: "instant",
    });
  });
  const before = await paragraph.evaluate((el) => el.getBoundingClientRect().top);

  await page.evaluate(() => dispatchEvent(new PageTransitionEvent("pagehide")));
  const saved = await readingPositionInPage.call("savedPlace", page);
  expect(saved.quote?.startsWith(reading)).toBe(true);
  expect(saved.element).toBe("shadow-reading");

  const revised = first.replace(
    '<lf-shadow-reading id="shadow-reading">',
    '<div style="height: 320px"></div><lf-shadow-reading id="shadow-reading">',
  );
  await served.publish(2, revised, "add context above the shadow reading");
  await waitForRevision(page, 2);
  const after = await paragraph.evaluate((el) => el.getBoundingClientRect().top);
  expect(Math.abs(after - before)).toBeLessThanOrEqual(4);
});

test("workspace reflow remembers the active region with or without a text landmark", async ({
  page,
  serve,
}) => {
  const split = regionsSideBySide("reading-split");

  await test.step("active region with text landmark keeps button position across bounded-to-flow reflow", async () => {
    const pane = (side: "left" | "right") => `
    <lf-pane id="${side}-reading" label="${side[0]!.toUpperCase() + side.slice(1)} reading"><div>
      <p id="${side}-start">${side} start with enough words for a landmark.</p>
      <div style="height: 320px"></div>
      <p id="${side}-landmark">The current ${side} reading has a stable semantic landmark.
        ${side === "right" ? '<button id="right-subject">Right subject</button>' : ""}
      </p>
      <div style="height: 700px"></div>
      <p>${side} end.</p>
    </div></lf-pane>`;
    const workspaceMarkup = `<header><h1>Reading workspace</h1></header><div id="reading-split">${pane("left")}${pane("right")}</div>`;
    const served = await serve(
      leafPage("Active region continuity", workspaceMarkup, {
        head: split,
        layout: "workspace",
      }),
    );
    await openPage(page, served.baseUrl);
    await resized(page, 900, 760);
    const rightPane = page.locator("#right-reading");
    await paneScrollBehavior(rightPane, "bounded");
    await page.locator("#left-reading > div").evaluate((el) => {
      el.scrollTop = 180;
    });
    await page.locator("#right-reading > div").evaluate((el) => {
      el.scrollTop = 360;
    });
    const subject = page.locator("#right-subject");
    await subject.click();
    const before = (await subject.boundingBox())!.y;

    await served.publish(
      2,
      leafPage(
        "Active region continuity",
        `<p>The revision adds context before the workspace.</p>${workspaceMarkup}`,
        { head: split },
      ),
      "put the workspace in the document",
    );
    await waitForRevision(page, 2);
    await paneScrollBehavior(rightPane, "flow");
    const after = (await subject.boundingBox())!.y;
    expect(Math.abs(after - before)).toBeLessThanOrEqual(4);
  });

  await test.step("focused control stays visible when its pane has no quotable text", async () => {
    const content = `
<header><h1>Control workspace</h1></header>
<div id="reading-split">
  <lf-pane id="left-reading" label="Left reading"><div>
    <p>Another pane's reading does not name the active control.</p>
  </div></lf-pane>
  <lf-pane id="right-reading" label="Right reading"><div>
    <div style="height: 1100px"></div>
    <button id="right-subject">Right subject</button>
    <div style="height: 500px"></div>
  </div></lf-pane>
</div>`;
    const served = await serve(
      leafPage("Focused control continuity", content, {
        head: split,
        layout: "workspace",
      }),
    );
    await openPage(page, served.baseUrl);
    await resized(page, 900, 760);
    await paneScrollBehavior(page.locator("#right-reading"), "bounded");
    await page.locator("#right-subject").click();

    await served.publish(
      2,
      leafPage(
        "Focused control continuity",
        `<div style="height: 1000px"></div>${content}`,
        { head: split },
      ),
      "put the workspace in the document",
    );
    await waitForRevision(page, 2);
    await paneScrollBehavior(page.locator("#right-reading"), "flow");
    const visible = await page.locator("#right-subject").evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= innerHeight;
    });
    expect(visible).toBe(true);
  });
});

for (const withHeading of [true, false]) {
  test(`revision reveals an active region wrapped in a disclosure (${withHeading ? "with page landmark" : "textless"})`, async ({
    page,
    serve,
  }) => {
    const content =
      (withHeading
        ? '<h1 id="reading-title">The page landmark surrounding these controls remains stable.</h1>'
        : "") +
      '<lf-pane id="controls-pane" label="Controls"><button id="focused-control">Change setting</button></lf-pane>' +
      '<div style="height: 1000px"></div>';
    const served = await serve(leafPage("Active region disclosure", content));
    await openPage(page, served.baseUrl);
    if (withHeading) {
      await page.evaluate(() => scrollTo({ top: 20, behavior: "instant" }));
    }
    await page.locator("#focused-control").focus();
    const before = withHeading
      ? await page
          .locator("#reading-title")
          .evaluate((h) => h.getBoundingClientRect().top)
      : 0;

    const revised = leafPage(
      "Active region disclosure",
      (withHeading
        ? "<p>The arriving revision adds a result above the prior content.</p>"
        : "") +
        `<details id="prior-controls"><summary>Prior controls</summary>${content}</details>`,
    );
    await served.publish(2, revised, "wrap the prior controls");
    await waitForRevision(page, 2);

    await expect(page.locator("#prior-controls")).toHaveAttribute("open", "");
    await expect(page.locator("#focused-control")).toBeVisible();
    if (withHeading) {
      const after = await page
        .locator("#reading-title")
        .evaluate((h) => h.getBoundingClientRect().top);
      expect(Math.abs(after - before)).toBeLessThanOrEqual(4);
    }
  });
}

const REVIEWED_LINES = Array.from({ length: 60 }, (_, i) => `+line_${i} = ${i}`);
const reviewedDiff = (attrs = "") =>
  `<lf-diff id="reviewed"${attrs}><pre>\ndiff --git a/app.py b/app.py\n--- a/app.py\n` +
  `+++ b/app.py\n@@ -0,0 +1,60 @@\n${REVIEWED_LINES.join("\n")}\n</pre></lf-diff>`;
const reviewedWords = Array.from(
  { length: 40 },
  (_, i) => `<p id="finding-${i}">Finding ${i} names a fault the review found.</p>`,
).join("");
const reviewedTable = `<table>${Array.from(
  { length: 20 },
  (_, i) =>
    `<tr><td>Fault-${i}</td><td>${`What goes wrong in case ${i}, and for whom. `.repeat(12)}</td></tr>`,
).join("")}</table>`;

const roundTwo = `<h2>What changed</h2>${Array.from(
  { length: 12 },
  (_, i) => `<p>Result ${i} of the second round.</p>`,
).join("")}`;
const review = (body: string) => leafPage("Review", `<h1 id="t">Review</h1>${body}`);
const FIRST_REVIEW = "<details id='first'><summary>The first review</summary>";

// Rows this far from the window are left undrawn until it comes near them.
const TALL = '<div style="height: 2500px">What the second round found</div>';

for (const { name, was, now, line, down = 0 } of [
  {
    name: "prose put in a closed section",
    was: reviewedWords,
    now: `${roundTwo}${FIRST_REVIEW}${reviewedWords}</details>`,
    line: "Finding 20 names",
  },
  {
    name: "prose put in a tab that isn't showing",
    was: reviewedWords,
    now:
      `<lf-tabs id="rounds"><lf-tab id="round-2" label="Second round">${roundTwo}</lf-tab>` +
      `<lf-tab id="round-1" label="First round">${reviewedWords}</lf-tab></lf-tabs>`,
    line: "Finding 20 names",
  },
  {
    name: "a diff put in a closed section",
    was: reviewedDiff(),
    now: `${roundTwo}${FIRST_REVIEW}${reviewedDiff()}</details>`,
    line: "line_30 = 30",
  },
  {
    name: "the pointer in a table's cell, below its words",
    was: `<p id="intro">What the author says the change does.</p>${reviewedTable}`,
    now:
      `<p id="intro">What the author says the change does.</p>${roundTwo}` +
      `${FIRST_REVIEW}${reviewedTable}</details>`,
    line: "Fault-2",
    down: 30,
  },
  {
    name: "the pointer on a diff's file name",
    was: `${reviewedWords}${reviewedDiff()}`,
    now: `${roundTwo}${reviewedWords}${FIRST_REVIEW}${reviewedDiff()}</details>`,
    line: "app.py",
  },
  {
    name: "a diff that opens a long way below the window",
    was: reviewedDiff(),
    now: `${TALL}${FIRST_REVIEW}${reviewedDiff()}</details>`,
    line: "line_30 = 30",
  },
  {
    name: "a diff moved and folded to its files",
    was: `<section id="latest"><h2>Latest</h2>${reviewedDiff()}</section>`,
    now: `${roundTwo}<section id="before"><h2>Before</h2>${reviewedDiff(" collapsed")}</section>`,
    line: "line_30 = 30",
  },
  {
    name: "a diff below an introduction that stays",
    was: `<p id="intro">What the author says the change does.</p>${reviewedDiff()}`,
    now:
      `<p id="intro">What the author says the change does.</p>${roundTwo}` +
      `${FIRST_REVIEW}${reviewedDiff()}</details>`,
    line: "line_8 = 8",
  },
])
  test(
    `a revision that folds the line under the pointer opens it in place (${name})`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(review(`${was}<div style="height: 900px"></div>`));
      await openPage(page, served.baseUrl);
      await resized(page, 1000, 800);
      const read = page.getByText(line).first();
      await read.evaluate((at) => {
        const intro = document.getElementById("intro");
        if (intro) intro.scrollIntoView({ block: "start" });
        else at.scrollIntoView({ block: "center" });
      });
      await scrollSettled(page);
      const before = (await read.boundingBox())!;
      await page.mouse.move(before.x + 20, before.y + before.height / 2 + down);

      await served.publish(
        2,
        review(`${now}<div style="height: 900px"></div>`),
        "open on the second round",
      );
      await waitForRevision(page, 2);
      await expect(read).toBeVisible();
      await expect
        .poll(async () => Math.abs((await read.boundingBox())!.y - before.y))
        .toBeLessThanOrEqual(4);
    },
  );

test(
  "a revision leaves a fold closed in a tab nobody has read",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(review(reviewedDiff()));
    await openPage(page, served.baseUrl);
    await served.publish(
      2,
      review(`${roundTwo}${FIRST_REVIEW}${reviewedDiff()}</details>`),
      "open on the second round",
    );
    await waitForRevision(page, 2);
    await rendered(page);
    await expect(page.locator("#first")).not.toHaveAttribute("open");
    expect(await page.evaluate(() => scrollY)).toBe(0);
  },
);

const SUBJECTS = ["berth", "meal", "deck"];
const threeQuestions = (settled = "") =>
  review(
    SUBJECTS.map(
      (subject) =>
        `<lf-group id="ask-${subject}"><h2>Which ${subject}?</h2>` +
        `<lf-options id="${subject}"${settled}>${[1, 2, 3, 4]
          .map(
            (at) =>
              `<lf-option id="${subject}-${at}" label="${subject} ${at}">` +
              `<strong>${subject} ${at}</strong><p>What ${subject} ${at} costs.</p>` +
              `<p>Who ${subject} ${at} suits.</p></lf-option>`,
          )
          .join("")}</lf-options></lf-group>`,
    ).join("") + '<div style="height: 1400px"></div>',
  );

for (const { name, answers, reads } of [
  { name: "left on the pick", answers: true, reads: false },
  { name: "moved on to another option", answers: true, reads: true },
  { name: "on an option, unanswered", answers: false, reads: true },
])
  test(
    `a version that settles a question ${reads ? "keeps what the pointer rests on open" : "folds it"} (${name})`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(threeQuestions());
      await openPage(page, served.baseUrl);
      await resized(page, 1000, 800);
      if (answers)
        await sending(page, "the meal", () => page.locator("#meal-2 strong").click());
      const read = page.locator("#meal-3 p").first();
      if (reads) await read.hover();
      const before = (await read.boundingBox())!.y;
      await served.publish(2, threeQuestions(" settled"), "settle the three questions");
      await waitForRevision(page, 2);
      await rendered(page);
      const row = page.locator("#meal .lf-settled");
      await expect(row).toHaveAttribute("aria-expanded", String(reads));
      await expect(page.locator('.lf-settled[aria-expanded="true"]')).toHaveCount(
        Number(reads),
      );
      if (reads)
        await expect
          .poll(async () => Math.abs((await read.boundingBox())!.y - before))
          .toBeLessThanOrEqual(4);
      else await expect(row).toHaveText("Settled: meal 2");
    },
  );

const roundOf = (at: number) =>
  `<h2>Round ${at}</h2>` +
  Array.from(
    { length: 20 },
    (_, i) =>
      `<p id="r${at}-${i}">Round ${at}, point ${i}: what ` +
      `<a id="r${at}-${i}-source" href="#t">each side</a> asks.</p>`,
  ).join("");
const roundFold = (at: number, open = "") =>
  `<details id="round-${at}"${open}><summary>Round ${at}</summary>${roundOf(at)}</details>`;
const roundsEnd = '<div style="height: 900px"></div>';

test(
  "a round of work folded once it is over stays folded, and the page lands at its fold",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(review(`${roundOf(1)}${roundsEnd}`));
    await openPage(page, served.baseUrl);
    await resized(page, 1000, 800);
    for (const at of [1, 2]) {
      // The window's top cuts one of the round's lines as the next round folds it.
      await page.mouse.move(4, 400);
      const top = (await page.locator(`#r${at}-8`).boundingBox())!.y;
      await page.mouse.wheel(0, top + 10);
      await expect
        .poll(async () => (await page.locator(`#r${at}-8`).boundingBox())!.y)
        .toBeLessThan(0);
      await scrollSettled(page);
      await served.publish(
        at + 1,
        review(
          `${roundOf(at + 1)}${Array.from({ length: at }, (_, i) => roundFold(at - i)).join("")}${roundsEnd}`,
        ),
        `open round ${at + 1}`,
      );
      await waitForRevision(page, at + 1);
      await rendered(page);
      await expect(page.locator("details")).toHaveCount(at);
      await expect(page.locator("details[open]")).toHaveCount(0);
      // The fold stands at the window's top, within a line of where the words stood.
      const landed = (await page.locator(`#round-${at}`).boundingBox())!.y;
      expect(Math.abs(landed)).toBeLessThanOrEqual(40);
    }
    await page.reload();
    await waitUntilReady(page);
    await expect(page.locator("details")).toHaveCount(2);
    await expect(page.locator("details[open]")).toHaveCount(0);
  },
);

test(
  "a diff folded away from someone scrolled into it leaves the page at its fold",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(review(`${reviewedDiff()}${roundsEnd}`));
    await openPage(page, served.baseUrl);
    await resized(page, 1000, 800);
    await page.mouse.move(4, 400);
    const line = page.getByText("line_30 = 30").first();
    await page.mouse.wheel(0, (await line.boundingBox())!.y + 5);
    await expect.poll(async () => (await line.boundingBox())!.y).toBeLessThan(0);
    await scrollSettled(page);
    await served.publish(
      2,
      review(`${roundTwo}${FIRST_REVIEW}${reviewedDiff()}</details>${roundsEnd}`),
      "open on the second round",
    );
    await waitForRevision(page, 2);
    await rendered(page);
    const fold = page.locator("#first");
    await expect(fold).not.toHaveAttribute("open");
    await expect
      .poll(async () => Math.abs((await fold.boundingBox())!.y))
      .toBeLessThanOrEqual(40);
  },
);

for (const { name, was } of [
  { name: "put in a closed section", was: roundOf(1) },
  { name: "closed where it stands", was: roundFold(1, " open") },
])
  test(
    `a round ${name} opens for someone with focus on a link in it`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(review(`${was}${roundsEnd}`));
      await openPage(page, served.baseUrl);
      await resized(page, 1000, 800);
      const link = page.locator("#r1-12-source");
      await link.focus();
      await scrollSettled(page);
      const before = (await link.boundingBox())!.y;
      await served.publish(
        2,
        review(`${roundOf(2)}${roundFold(1)}${roundsEnd}`),
        "open round 2",
      );
      await waitForRevision(page, 2);
      await expect(link).toBeVisible();
      await expect(link).toBeFocused();
      await expect
        .poll(async () => Math.abs((await link.boundingBox())!.y - before))
        .toBeLessThanOrEqual(4);
    },
  );

test(
  "a round opens for a pointer on words that scroll in a box of their own",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const round =
      '<div style="position: sticky; top: 0; max-height: 300px; overflow: auto"><label id="pick"><input type="checkbox"> Show the costs</label><div style="height: 600px"></div></div>';
    const served = await serve(review(`<h2>Round 2</h2>${round}${roundsEnd}`));
    await openPage(page, served.baseUrl);
    await resized(page, 1000, 800);
    await page.locator("#pick").hover();
    await served.publish(
      2,
      review(
        `<h2>Round 2</h2><details id="round-2"><summary>Round 2</summary>${round}</details>${roundsEnd}`,
      ),
      "fold round 2",
    );
    await waitForRevision(page, 2);
    await rendered(page);
    await expect(page.locator("#round-2")).toHaveAttribute("open");
  },
);

test(
  "a round stays folded for someone who pressed a button in it and scrolled on",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const before = `<h2>Section A</h2>${Array.from({ length: 30 }, (_, i) => `<p id="a-${i}">Section A, line ${i} of what it says.</p>`).join("")}`;
    const round =
      '<h2>Round 2</h2><button id="press" type="button">Show costs</button><p>What round 2 asks.</p>';
    const served = await serve(review(`${before}${round}${roundsEnd}`));
    await openPage(page, served.baseUrl);
    await resized(page, 1000, 800);
    const button = page.locator("#press");
    await button.scrollIntoViewIfNeeded();
    await page.mouse.move(4, 400);
    await page.mouse.wheel(0, (await button.boundingBox())!.y - 300);
    await expect.poll(async () => (await button.boundingBox())!.y).toBeLessThan(310);
    await scrollSettled(page);
    await button.click();
    await page.mouse.wheel(0, -250);
    await expect.poll(async () => (await button.boundingBox())!.y).toBeGreaterThan(540);
    await scrollSettled(page);
    const read = page.locator("#a-25");
    const stood = (await read.boundingBox())!.y;
    await served.publish(
      2,
      review(
        `${before}<details id="round-2"><summary>Round 2</summary>${round}</details>${roundsEnd}`,
      ),
      "fold round 2",
    );
    await waitForRevision(page, 2);
    await rendered(page);
    await expect(page.locator("#round-2")).not.toHaveAttribute("open");
    expect(Math.abs((await read.boundingBox())!.y - stood)).toBeLessThanOrEqual(1);
  },
);

test(
  "a version that closes a section over selected words waits for the selection to end",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(review(`${roundFold(1, " open")}${roundsEnd}`));
    await openPage(page, served.baseUrl);
    await page.locator("#r1-3").evaluate((at) => getSelection()!.selectAllChildren(at));
    const words = () => page.evaluate(() => String(getSelection()));
    const selected = await words();
    await served.publish(
      2,
      review(`<p id="news">Round 1 is over.</p>${roundFold(1)}${roundsEnd}`),
      "close round 1",
    );
    await told(page);
    await rendered(page);
    expect(await words()).toBe(selected);
    await expect(page.locator("#news")).toHaveCount(0);
    await page.evaluate(() => getSelection()!.removeAllRanges());
    await waitForRevision(page, 2);
    await expect(page.locator("#round-1")).not.toHaveAttribute("open");
  },
);

const between = Array.from(
  { length: 8 },
  (_, i) => `<p>Added ${i}: what the second round found in the part above.</p>`,
).join("");
const readings = (added: string) =>
  review(
    Array.from(
      { length: 40 },
      (_, i) =>
        (i === 21 ? added : "") +
        `<p id="finding-${i}">Finding ${i} names a fault the review found.</p>`,
    ).join("") + '<div style="height: 900px"></div>',
  );

for (const { name, x, scroll } of [
  { name: "over words, then Page Down", x: 300, scroll: "PageDown" },
  { name: "over words, then d", x: 300, scroll: "d" },
  { name: "over words, then the wheel", x: 300, scroll: "wheel" },
  { name: "in the left margin, then the wheel", x: 8, scroll: "wheel" },
])
  test(
    `a pointer left low on the page doesn't move what the user reads above it (${name})`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(readings(""));
      await openPage(page, served.baseUrl);
      await resized(page, 1000, 800);
      await page.mouse.move(x, 700);
      if (scroll === "wheel") await page.mouse.wheel(0, 500);
      else await page.keyboard.press(scroll);
      await page.waitForFunction(() => scrollY > 0);
      await scrollSettled(page);
      // Bring Finding 18 near the top by the same route the user took.
      const read = page.locator("#finding-18");
      const top = (await read.boundingBox())!.y;
      await page.mouse.wheel(0, top - 140);
      await scrollSettled(page);
      const before = (await read.boundingBox())!.y;
      expect(before).toBeLessThan(200);

      await served.publish(2, readings(between), "add what the round found");
      await waitForRevision(page, 2);
      await expect(page.getByText("Added 0")).toBeVisible();
      await expect
        .poll(async () => Math.abs((await read.boundingBox())!.y - before))
        .toBeLessThanOrEqual(4);
    },
  );

for (const { name, x, pointed } of [
  { name: "over the diff, then scrolled", x: 300, pointed: "first" },
  { name: "in the margin beside the diff", x: 8, pointed: "last" },
])
  test(
    `a revision leaves closed what the pointer no longer names (${name})`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const intro = Array.from(
        { length: 12 },
        (_, i) => `<p id="intro-${i}">Introduction ${i}, which stays as it was.</p>`,
      ).join("");
      const end = '<div style="height: 900px"></div>';
      const served = await serve(review(`${intro}${reviewedDiff()}${end}`));
      await openPage(page, served.baseUrl);
      await resized(page, 1000, 800);
      if (pointed === "first") await page.mouse.move(x, 700);
      await page.mouse.wheel(0, 200);
      await page.waitForFunction(() => scrollY > 0);
      await scrollSettled(page);
      if (pointed === "last") await page.mouse.move(x, 700);
      const read = page.locator("#intro-6");
      const before = (await read.boundingBox())!.y;
      await served.publish(
        2,
        review(`${intro}${FIRST_REVIEW}${reviewedDiff()}</details>${end}`),
        "fold the first review",
      );
      await waitForRevision(page, 2);
      await rendered(page);
      await expect(page.locator("#first")).not.toHaveAttribute("open");
      expect(Math.abs((await read.boundingBox())!.y - before)).toBeLessThanOrEqual(4);
    },
  );

const introduction = Array.from(
  { length: 12 },
  (_, i) => `<p id="intro-${i}">Introduction ${i}, which stays as it was.</p>`,
).join("");
const MOVED_INTRODUCTION = `${between}<section id="intro"><h2>Introduction</h2>${introduction}</section>`;

for (const { name, was = reviewedDiff(), now } of [
  {
    name: "pushed below a new section",
    now: `${introduction}${TALL}${reviewedDiff()}`,
  },
  {
    name: "moved under a heading of its own",
    now: `${introduction}${between}<section id="code"><h2>The code</h2>${reviewedDiff()}</section>`,
  },
  {
    name: "rewritten in a diff it folds",
    now: `${MOVED_INTRODUCTION}${FIRST_REVIEW}${reviewedDiff().replace(
      /^\+line_([12]?\d) = .*/gm,
      "+renamed_$1 = 0",
    )}</details>`,
  },
  {
    name: "hidden with no way to open it",
    was: reviewedWords,
    now: `${MOVED_INTRODUCTION}<div style="display: none">${reviewedWords}</div>`,
  },
])
  test(
    `a revision keeps what stands above a pointed line it has nothing to open for (${name})`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const end = '<div style="height: 900px"></div>';
      const served = await serve(review(`${introduction}${was}${end}`));
      await openPage(page, served.baseUrl);
      await resized(page, 1000, 800);
      await page.mouse.wheel(0, 200);
      await page.waitForFunction(() => scrollY > 0);
      await scrollSettled(page);
      await page.mouse.move(300, 700);
      const read = page.locator("#intro-6");
      const before = (await read.boundingBox())!.y;
      await served.publish(2, review(`${now}${end}`), "the second round");
      await waitForRevision(page, 2);
      await rendered(page);
      expect(Math.abs((await read.boundingBox())!.y - before)).toBeLessThanOrEqual(4);
      await expect(page.locator("#first[open]")).toHaveCount(0);
    },
  );

test("question repaints keep the scrolled Questions view reading across resize", async ({
  page,
  serve,
}) => {
  const questions = Array.from(
    { length: 30 },
    (_, i) =>
      `<lf-group id="ask-${i}" label="Question ${i} about this project"><h2 id="ask-${i}-h">Question ${i} about this project</h2>` +
      `<lf-options id="options-${i}"><lf-option id="yes-${i}">Proceed with this choice</lf-option>` +
      `<lf-option id="no-${i}">Leave this choice for now</lf-option></lf-options></lf-group>`,
  ).join("");
  const served = await serve(leafPage("Reading the Question inventory", questions));
  await openPage(page, served.url);
  await resized(page, 1200, 900);

  await page.keyboard.press("q");
  await expect(page.locator("#ask-0")).toBeFocused();
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+Q");
  await panelSettled(page, true, "work-list");

  const listSelector = panelView("work-list");
  const view = page.locator(listSelector);
  await view.evaluate((list) => {
    list.addEventListener("scroll", () => {
      if (list.scrollTop > 100) {
        (window as ReadingProbeWindow).readLaterQuestions = true;
      }
    });
  });
  const box = (await view.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 700);
  await page.waitForFunction(() =>
    Boolean((window as ReadingProbeWindow).readLaterQuestions),
  );
  await scrollSettled(page, listSelector);
  const reading = await view.evaluate((list) => list.scrollTop);
  expect(reading).toBeGreaterThan(100);

  await resized(page, 1180, 900);
  await scrollSettled(page, listSelector);
  expect(await view.evaluate((list) => list.scrollTop)).toBe(reading);
});

// Safari folds its bar away under a finger that scrolls, so the window grows mid-drag.
test("a page follows the finger while the browser's bar changes the window's height", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(browserName !== "chromium", "drags with Chromium's touch events");
  const served = await serve(
    leafPage(
      "Reading by finger",
      `<lf-pane id="reading" label="Reading"><div>${landmarks(0, 60)}</div></lf-pane>`,
    ),
  );
  const page = await browser.newPage({
    hasTouch: true,
    viewport: { width: 390, height: 600 },
  });
  await openPage(page, served.url);
  const touch = await openDevtools(page);
  const tops: number[] = [];
  let y = 500;
  const drag = async (steps: number) => {
    for (let i = 0; i < steps; i++) {
      y -= 10;
      await dispatchTouch(touch, "touchMove", [[200, y]]);
      tops.push(
        await page.evaluate(
          () =>
            new Promise<number>((drawn) => requestAnimationFrame(() => drawn(scrollY))),
        ),
      );
    }
  };
  await dispatchTouch(touch, "touchStart", [[200, y]]);
  await drag(6);
  await resized(page, 390, 680);
  await drag(6);
  await dispatchTouch(touch, "touchEnd", []);
  expect(tops[5]).toBeGreaterThan(0);
  expect(tops.at(-1)).toBeGreaterThan(tops[5]!);
  expect(tops).toEqual(tops.toSorted((a, b) => a - b));
});

for (const newerReading of [false, true]) {
  test(`pane scroll-behavior change preserves reading over stale focus (${newerReading ? "yields to newer wheel" : "keeps scrolled passage"})`, async ({
    page,
    serve,
  }) => {
    const paragraphs = Array.from(
      { length: 30 },
      (_, i) =>
        `<p id="line-${i}">Reading paragraph ${i}. ${"Words holding the current reading. ".repeat(10)}</p>`,
    ).join("");
    const source = leafPage(
      "Reading beyond the focused control",
      '<lf-pane id="reading" label="Reading"><div id="reading-body">' +
        `<button id="control">Earlier focused control</button>${paragraphs}</div></lf-pane>`,
      {
        head: `<style>
#reading-body { height: 400px; overflow: auto; }
@media (width < 720px) { #reading-body { height: auto; overflow: visible; } }
</style>`,
      },
    );
    const served = await serve(source);
    await openPage(page, served.url);
    await resized(page, 1200, 900);
    const body = page.locator("#reading-body");
    const control = page.locator("#control");
    await control.focus();
    await body.evaluate((el) => {
      el.scrollTop = 900;
    });
    await scrollSettled(page, "#reading-body");
    expect(
      await control.evaluate((el) => el.getBoundingClientRect().bottom),
    ).toBeLessThan(0);
    const landmarkId = await body.evaluate(
      (el) =>
        [...el.querySelectorAll("p")].find(
          (p) => p.getBoundingClientRect().top >= el.getBoundingClientRect().top,
        )!.id,
    );

    let later = 0;
    if (newerReading) {
      await readingPositionInPage.call("awaitHandover", page, "reading");
      await withHeldFrames(page, async (step) => {
        await page.setViewportSize({ width: 520, height: 900 });
        const deadline = Date.now() + SERVED_TIMEOUT_MS;
        while (!(await readingPositionInPage.call("handedOver", page))) {
          expect(Date.now(), "the pane was never handed over").toBeLessThan(deadline);
          await step();
        }
        await page.mouse.move(260, 450);
        later = (await page.evaluate(() => scrollY)) + 700;
        await page.mouse.wheel(0, 700);
        await page.waitForFunction((target: number) => scrollY === target, later);
      });
    } else {
      await resized(page, 520, 900);
    }

    await paneScrollBehavior(page.locator("#reading"), "flow");
    await scrollSettled(page);
    await expect(control).toBeFocused();
    if (newerReading) {
      expect(await page.evaluate(() => scrollY)).toBe(later);
    } else {
      expect(
        await page
          .locator(`#${landmarkId}`)
          .evaluate((p) => p.getBoundingClientRect().top < innerHeight),
      ).toBe(true);
      expect(
        await control.evaluate((el) => el.getBoundingClientRect().bottom),
      ).toBeLessThan(0);
    }
  });
}

test("revision does not transfer a raw scroll offset across scrollport owners", async ({
  page,
  serve,
}) => {
  await test.step("page offset does not move into a newly bounded pane", async () => {
    const pane = (name: string, withControl: boolean) => `
<lf-pane id="${name}-pane" label="${name[0]!.toUpperCase() + name.slice(1)}">
  <div>${withControl ? '<button id="focused-control">Change setting</button>' : ""}<div style="height: 1100px"></div></div>
</lf-pane>`;
    const workspaceMarkup = `<div id="all-panes">${pane("active", true)}${pane("second", false)}</div>`;
    const split = regionsSideBySide("all-panes");
    const served = await serve(
      leafPage(
        "Changing offset ownership",
        `<p>Context before the workspace.</p>${workspaceMarkup}`,
        { head: split },
      ),
    );
    await openPage(page, served.baseUrl);
    await resized(page, 900, 760);
    const active = page.locator("#active-pane");
    await paneScrollBehavior(active, "flow");
    await page
      .locator("#focused-control")
      .evaluate((c: HTMLElement) => c.focus({ preventScroll: true }));
    await page.evaluate(() => {
      document.scrollingElement!.scrollTop = 300;
    });
    expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(300);

    await served.publish(
      2,
      leafPage("Changing offset ownership", workspaceMarkup, {
        head: split,
        layout: "workspace",
      }),
      "make the workspace the page",
    );
    await waitForRevision(page, 2);
    await paneScrollBehavior(active, "bounded");
    expect(
      await page.locator("#active-pane > div").evaluate((el) => el.scrollTop),
    ).toBe(0);
  });

  await test.step("nested flow region does not transfer one bounded parent's offset into another", async () => {
    const files = {
      "page/registry.json": JSON.stringify({
        "lf-owned-scroll": {
          description: "A test-owned reading scroller.",
          attributes: { properties: {}, required: ["id"] },
          content: "markup",
        },
      }),
      "page/widgets/lf-owned-scroll.js": widgetFixture("owned-scroll"),
    };

    const active = `
<div style="height: 250px"></div>
<lf-owned-scroll id="active-region">
  <div data-scroll-body>
    <section id="removed-landmark">
      <p>The nested region landmark disappears in the arriving revision.</p>
    </section>
    <button id="focused-control">Change setting</button>
  </div>
</lf-owned-scroll>`;
    const activeWithoutLandmark = active.replace(
      `    <section id="removed-landmark">
      <p>The nested region landmark disappears in the arriving revision.</p>
    </section>\n`,
      "",
    );
    const parent = (name: string, content: string = "") => `
<lf-owned-scroll id="${name}-region">
  <div data-scroll-body style="height: 240px; overflow: auto">
    ${content}<div style="height: 700px"></div>
  </div>
</lf-owned-scroll>`;

    const served = await serve(
      leafPage("Nested offset ownership", parent("left", active) + parent("right")),
      { files },
    );
    await openPage(page, served.baseUrl);
    const left = page.locator("#left-region [data-scroll-body]").first();
    const right = page.locator("#right-region [data-scroll-body]").first();
    await left.evaluate((s) => {
      s.scrollTop = 150;
    });
    await page
      .locator("#focused-control")
      .evaluate((c: HTMLElement) => c.focus({ preventScroll: true }));
    expect(await left.evaluate((s) => s.scrollTop)).toBe(150);
    expect(await right.evaluate((s) => s.scrollTop)).toBe(0);

    await served.publish(
      2,
      leafPage(
        "Nested offset ownership",
        parent("left") + parent("right", activeWithoutLandmark),
      ),
      "move the active region",
    );
    await waitForRevision(page, 2);
    expect(await right.evaluate((s) => s.scrollTop)).toBe(0);
    await expect(page.locator("#right-region #focused-control")).toBeVisible();
  });
});

test("reading position restores onto a boxless display:contents section and keeps tall drawings over offscreen documents", async ({
  page,
  serve,
}) => {
  await test.step("display:contents section restores reading when its quote rewrites", async () => {
    const boxless = leafPage(
      "boxless section",
      `
<h1 id="t">Boxless</h1>
${Array.from({ length: 30 }, (_, i) => `<p id="lead${i}">Lead ${i}. ${"Filler. ".repeat(20)}</p>`).join("\n")}
<div id="wrap" style="display: contents">
${Array.from({ length: 6 }, (_, i) => `<p>Held paragraph ${i}, standing under a wrapper with no box of its own. ${"More words. ".repeat(12)}</p>`).join("\n")}
</div>
${Array.from({ length: 30 }, (_, i) => `<p id="tail${i}">Tail ${i}. ${"Filler. ".repeat(20)}</p>`).join("\n")}
`,
    );
    const kept = boxless.replaceAll("Held paragraph", "Kept paragraph");
    const wrapTop = () =>
      page.evaluate(() => {
        const r = document.createRange();
        r.selectNodeContents(document.getElementById("wrap")!);
        return Math.round(r.getBoundingClientRect().top);
      });

    const served = await serve(boxless);
    await openPage(page, served.baseUrl);
    await resized(page, 900, 600);
    await page.evaluate(() => {
      const scroller = document.scrollingElement!;
      const block = document.querySelectorAll("#wrap p")[1]!;
      scroller.scrollTop +=
        block.getBoundingClientRect().top -
        Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop);
    });
    const before = await wrapTop();

    await page.evaluate(() => dispatchEvent(new PageTransitionEvent("pagehide")));
    const saved = await readingPositionInPage.call("savedPlace", page);
    expect(saved.element).toBe("wrap");
    expect(saved.quote?.startsWith("Held")).toBe(true);

    await served.publish(2, kept, "two");
    await waitForRevision(page, 2);
    const after = await wrapTop();
    expect(Math.abs(after - before)).toBeLessThanOrEqual(4);
  });

  await test.step("tall chart beside an offscreen document stays the reading place through growth", async () => {
    const served = await serve(
      leafPage(
        "drawing beside a document",
        `
<style>html { overflow-anchor: none; }</style>
<h1 id="title">Drawing beside a document</h1>
<p>A paragraph above the figure section, long enough to read as a place in the page.</p>
<section id="fig">
<svg id="chart" width="600" height="1200" viewBox="0 0 600 1200" role="img"
  aria-label="Tall chart"><rect width="600" height="1200" fill="#9ab"></rect></svg>
<lf-text-document id="notes" label="notes.txt"><pre>
first line of the notes document, long enough to quote as a reading place
second line of the notes document, also long enough to quote as a place
</pre></lf-text-document>
</section>
<p>The outro paragraph closes the page with a sentence long enough to read as a place.</p>`,
      ),
    );
    await openPage(page, served.url);
    const moved = await readingPositionInPage.call(
      "placeThroughGrowth",
      page.locator("#chart"),
      "title",
      "notes",
    );
    expect(moved).toBe(0);
  });
});

test("native fragment arrival stays where the browser landed it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "native fragment arrival",
      `
<h1>Native fragment arrival</h1>
<div style="height: 900px"></div>
<section id="arrival"><h2>Arrival</h2><p>The whole destination is visible.</p></section>
<div style="height: 900px"></div>`,
    ),
  );
  await openPage(page, `${served.url}#arrival`);
  const arrival = page.locator("#arrival");
  const top = await arrival.evaluate((el) => el.getBoundingClientRect().top);
  const clear = await landingInPage.call("landingTop", arrival);
  expect(Math.abs(top - clear)).toBeLessThan(2);
});

for (const late of ["picture", "widget"] as const) {
  test(`startup fragment landing holds steady through late ${late} geometry`, async ({
    browser,
    isolatedSession,
    serve,
  }) => {
    const served = await serve(leafPage("Late geometry", "<h1>Late geometry</h1>"), {
      packages: ["file-editor"],
      files: {
        "media/0123456789abcdef.svg":
          '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"/>',
      },
    });
    let above: string;
    let routePattern: string;
    if (late === "picture") {
      above = `<p><img src="/media/0123456789abcdef.svg" alt="A late picture"></p>`;
      routePattern = "**/media/0123456789abcdef.svg";
    } else {
      const notesPath = path.join(isolatedSession.dir, "notes.md");
      fs.writeFileSync(
        notesPath,
        Array.from({ length: 60 }, (_, n) => `Line ${n} of the notes.\n`).join(""),
        "utf8",
      );
      await served.run(["file", "bind", served.pageDir, "notes", notesPath]);
      above = '<lf-file-editor id="notes-file" source="notes"></lf-file-editor>';
      routePattern = "**/api/files/notes";
    }

    await served.publish(
      2,
      leafPage(
        "Late geometry",
        `<h1>Late geometry</h1>
${above}
<div style="height: 900px"></div>
<section id="arrival"><h2>Arrival</h2><p>The destination of the address.</p></section>
<div style="height: 1800px"></div>`,
      ),
      "with late geometry",
    );

    const page = await browser.newPage();
    await holdRoutes(page, routePattern, async (firstHeld) => {
      await page.goto(`${served.baseUrl}#arrival`, { waitUntil: "commit" });
      await firstHeld;
      await waitUntilReady(page, null, { through: "presented" });
    });

    await waitUntilReady(page);
    await scrollSettled(page);
    if (late === "picture") {
      expect(
        await page
          .locator("img")
          .evaluate((img: HTMLImageElement) => img.naturalHeight),
      ).toBe(900);
    } else {
      await expect(
        page.getByRole("textbox", { name: "File contents", exact: true }),
      ).toContainText("Line 59 of the notes.");
    }
    const arrival = page.locator("#arrival");
    const top = await arrival.evaluate((el) => el.getBoundingClientRect().top);
    const clear = await landingInPage.call("landingTop", arrival);
    expect(Math.abs(top - clear)).toBeLessThan(2);
  });
}

function twoQuestions({ settled = false, lead = 0 } = {}): string {
  const question = (key: string, answered: boolean) => {
    const options = [1, 2, 3, 4, 5]
      .map(
        (at) =>
          `<lf-option id="${key}-${at}" label="${key} ${at}"` +
          `${answered && at === 1 ? " selected" : ""}><strong>${key} ${at}</strong>` +
          " One line on what it means.</lf-option>",
      )
      .join("");
    return (
      `<lf-group id="ask-${key}" label="Which ${key}?">` +
      `<lf-options id="${key}"${answered ? " settled" : ""}>${options}</lf-options></lf-group>`
    );
  };
  return leafPage(
    "Two questions",
    `<div style="height: ${lead}px"></div>` +
      question("berth", settled) +
      question("meal", false) +
      '<div style="height: 1600px"></div>',
  );
}

async function expectPicked(
  served: Awaited<ReturnType<ServeFixture>>,
  answer: string,
): Promise<void> {
  const picks = (await served.readEvents()).filter(({ kind }) => kind === "action");
  expect(picks).toHaveLength(1);
  expect(JSON.stringify(picks[0])).toContain(answer);
}

for (const aim of ["meal-1", "berth-2"]) {
  // A version that files the first question folds it away. At the page's top no scroll
  // could make up for the fold, in the question below or in the one the version files.
  test(`a version waits for an answer under way (${aim})`, async ({ page, serve }) => {
    const served = await serve(twoQuestions());
    await page.clock.install();
    await openPage(page, served.baseUrl);
    // The pointer has only just moved, however long the version takes to arrive.
    await page.clock.pauseAt(Date.now() + 1000);
    await page.locator(`#${aim}`).hover();
    await served.publish(2, twoQuestions({ settled: true }), "file the berth");
    await told(page);
    await page.mouse.down();
    await sending(page, "the pick", async () => {
      await page.mouse.up();
      await page.clock.resume();
    });
    await expectPicked(served, aim);
    await waitForRevision(page, 2);
  });
}

for (const pointer of ["mouse", "finger"] as const) {
  test(`a version waits for the press it arrives in (${pointer})`, async ({
    browser,
    browserName,
    serve,
  }) => {
    const finger = pointer === "finger";
    test.skip(finger && browserName !== "chromium", "only Chromium takes a held touch");
    const first = twoQuestions();
    const second = first.replace(
      '<lf-options id="berth">',
      '<lf-options id="berth"><lf-option id="berth-0" label="berth 0">' +
        "<strong>berth 0</strong> One line on what it means.</lf-option>",
    );
    const served = await serve(first);
    const page = await browser.newPage({ hasTouch: finger });
    await page.clock.install();
    await openPage(page, served.baseUrl);
    const box = (await page.locator("#berth-3").boundingBox())!;
    const x = box.x + 60;
    const y = box.y + box.height / 2;
    const touch = finger ? await openDevtools(page) : null;
    if (touch) {
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x, y }],
      });
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
    }
    await page.clock.runFor(3000);
    await served.publish(2, second, "add a berth above");
    await told(page);
    await roundTrip(page);
    await expect(page.locator("#berth-0")).toHaveCount(0);
    if (touch) {
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
    } else {
      await page.mouse.up();
    }
    await page.clock.runFor(3000);
    await waitForRevision(page, 2);
    await expect(page.locator("#berth-0")).toBeVisible();
    await expectPicked(served, "berth-3");
  });
}

// WebKit sends no release for a press that became a native drag.
test(
  "a version lands after a press whose release is lost",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const first = leafPage("Drag", '<p id="p"><a id="link" href="#p">A link</a></p>');
    const served = await serve(first);
    await openPage(page, served.baseUrl);
    await page.locator("#link").hover();
    await page.mouse.down();
    await page.mouse.move(300, 300, { steps: 3 });
    await page.mouse.up();
    await served.publish(2, first.replace("A link", "Another link"), "reword it");
    await page.mouse.move(400, 300);
    await waitForRevision(page, 2);
  },
);

test(
  "an answer stays under a resting pointer as a version adds one above it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const first = twoQuestions();
    const served = await serve(first);
    await openPage(page, served.baseUrl);
    await page.locator("#berth-3").hover({ position: { x: 90, y: 20 } });
    await served.publish(
      2,
      first.replace(
        '<lf-options id="berth">',
        '<lf-options id="berth"><lf-option id="berth-0">berth 0</lf-option>',
      ),
      "add a berth above",
    );
    await waitForRevision(page, 2);
    await page.mouse.down();
    await sending(page, "the pick", () => page.mouse.up());
    await expectPicked(served, "berth-3");
  },
);

test("a press as a version swaps the answer under the pointer picks neither", async ({
  page,
  serve,
}) => {
  const option = (answer: string) =>
    `<lf-option id="${answer}" label="${answer}"><strong>${answer}</strong></lf-option>`;
  const review = (...answers: string[]) =>
    leafPage(
      "Review",
      "<style>#verdict { display: grid; grid-template-columns: 1fr 1fr; }</style>" +
        '<lf-group id="ask-verdict" label="Ready?"><lf-options id="verdict">' +
        `${answers.map(option).join("")}</lf-options></lf-group>`,
    );
  const served = await serve(review("approve", "change"));
  await openPage(page, served.baseUrl);
  const [approve, change] = [page.locator("#approve"), page.locator("#change")];
  const left = (await approve.boundingBox())!.x;
  await approve.hover();
  await served.publish(2, review("change", "approve"), "swap the answers");
  await waitForRevision(page, 2);
  await page.mouse.down();
  await page.mouse.up();
  expect(Math.abs((await change.boundingBox())!.x - left)).toBeLessThanOrEqual(1);
  await told(page);
  expect((await served.readEvents()).filter(({ kind }) => kind === "action")).toEqual(
    [],
  );

  await approve.hover();
  await page.mouse.down();
  await sending(page, "the pick", () => page.mouse.up());
  await expectPicked(served, "approve");

  await approve.hover();
  await served.publish(3, review("approve", "change"), "swap them back");
  await waitForRevision(page, 3);
  await approve.hover();
  await change.hover();
  await page.mouse.down();
  await sending(page, "a pick gone back to", () => page.mouse.up());
  await expect(change.locator(".lf-pick")).toHaveAttribute("aria-checked", "true");
});

test(
  "a version keeps the answer under a resting pointer",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(twoQuestions({ lead: 900 }));
    await openPage(page, served.baseUrl);
    await page.evaluate(() => scrollTo({ top: 700, behavior: "instant" }));
    await scrollSettled(page);
    const answer = page.locator("#meal-1");
    await answer.hover();
    const before = (await answer.boundingBox())!.y;
    await served.publish(
      2,
      twoQuestions({ settled: true, lead: 900 }),
      "file the berth",
    );
    await waitForRevision(page, 2);
    await rendered(page);
    expect(Math.abs((await answer.boundingBox())!.y - before)).toBeLessThanOrEqual(1);
  },
);

test(
  "a version that files the answer under the pointer keeps the words above it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const question = (settled: string) =>
      '<lf-group id="ask-build" label="Build it?">' +
      `<lf-options id="build"${settled}><lf-option id="go" label="Build it">` +
      "<strong>Build it</strong></lf-option></lf-options></lf-group>";
    const agreed = '<p id="agreed">What the user agreed to, above the question.</p>';
    const space = (height: number) => `<div style="height: ${height}px"></div>`;
    const served = await serve(
      leafPage("Plan", space(900) + agreed + question("") + space(1600)),
    );
    await openPage(page, served.baseUrl);
    await page.evaluate(() => scrollTo({ top: 850, behavior: "instant" }));
    await scrollSettled(page);
    await sending(page, "the pick", () => page.locator("#go").click());
    const words = page.locator("#agreed");
    const before = (await words.boundingBox())!.y;
    await served.publish(
      2,
      leafPage("Built", space(1300) + agreed + space(1600) + question(" settled")),
      "file the question at the foot",
    );
    await waitForRevision(page, 2);
    await rendered(page);
    expect(Math.abs((await words.boundingBox())!.y - before)).toBeLessThanOrEqual(1);
  },
);

const DESIGNS = ["groups", "sections", "rows"];
const settling = (tag: "lf-options" | "lf-playground", settled = "") => {
  const tall = (name: string) =>
    `<strong>${name}</strong>` +
    Array.from({ length: 9 }, (_, n) => `<p>${name}, setting ${n + 1} of 9.</p>`).join(
      "",
    );
  const widget =
    tag === "lf-options"
      ? `<lf-options id="ask"${settled}>${DESIGNS.map((name) => `<lf-option id="o-${name}" label="${name}">${tall(name)}</lf-option>`).join("")}</lf-options>`
      : `<lf-playground id="ask"${settled}><form>${DESIGNS.map((name) => `<label id="o-${name}" style="display: block"><input type="radio" name="design" value="${name}">${tall(name)}</label>`).join("")}<button id="build">Build this design</button></form></lf-playground>`;
  const result = settled && '<p id="result">Built, with its tests.</p>';
  return leafPage(
    "Designs",
    `<h1>Designs</h1><lf-group id="ask-q"><h2>Which design?</h2>${widget}${result}</lf-group><div style="height: 2500px"></div>`,
  );
};

for (const tag of ["lf-options", "lf-playground"] as const)
  for (const at of ["the press", "another option"] as const) {
    const stays =
      at === "the press" ? "folds it, with its result in view" : "leaves it open";
    test(
      `a version that settles the answer of a user at ${at} ${stays} (${tag})`,
      { tag: ["@firefox", "@webkit"] },
      async ({ page, serve }) => {
        const served = await serve(settling(tag));
        const words = "groups, setting 2 of 9.";
        await openPage(page, served.baseUrl);
        if (tag === "lf-playground") await page.getByLabel("rows").check();
        // The first design's words stand at the window's top.
        const atTop = async () => {
          await page
            .locator("#ask p")
            .first()
            .evaluate((line) => {
              scrollTo({ top: scrollY + line.getBoundingClientRect().top - 4 });
            });
          await scrollSettled(page);
        };
        await atTop();
        const press = page.locator(
          tag === "lf-options" ? "#o-sections strong" : "#build",
        );
        // They press it with the design they picked in view above it.
        await press.evaluate((control) =>
          control.scrollIntoView({ block: "center", behavior: "instant" }),
        );
        await sending(page, "the answer", () => press.click());

        const read = page.getByText(words, { exact: true }).first();
        if (at === "another option") {
          await atTop();
          // A press on the page's ground leaves focus on no control.
          await page.mouse.click(4, 500);
          await read.hover();
        }
        await scrollSettled(page);
        const before = at === "the press" ? 0 : (await read.boundingBox())!.y;

        await served.publish(2, settling(tag, " settled"), "Built it");
        await waitForRevision(page, 2);
        await rendered(page);
        const line = page.locator("#ask > .lf-settled");
        if (at === "the press") {
          await expect(line).toHaveAttribute("aria-expanded", "false");
          await expect(line).toBeInViewport();
          await expect(page.locator("#result")).toBeInViewport();
          return;
        }
        await expect(line).toHaveAttribute("aria-expanded", "true");
        await expect
          .poll(async () => Math.abs((await read.boundingBox())!.y - before))
          .toBeLessThanOrEqual(2);
      },
    );
  }

for (const width of [390, 1440])
  for (const at of ["an option", "its description", "Send"])
    test(
      `the shipped playground, settled, ${at === "Send" ? "folds" : "stays open"} for a pointer on ${at} (${width} px)`,
      { tag: ["@firefox", "@webkit"] },
      async ({ page, serve }) => {
        const source = fs.readFileSync("examples/developer/playground.html", "utf8");
        const served = await serve(source);
        await page.setViewportSize({ width, height: 844 });
        await openPage(page, served.baseUrl);
        await page.locator("#focus-model-solid").click();
        await sending(page, "the style", () =>
          page.getByRole("button", { name: "Use this focus style" }).click(),
        );
        const option = page.locator("#focus-model-soft");
        const words = page.locator("#focus-model .lf-playground-words");
        const read = page.locator("#focus-model [data-lf-playground-shown]");
        if (at !== "Send") await option.hover();
        if (at === "its description") await words.hover();
        await scrollSettled(page);
        const before = (await option.boundingBox())!.y;

        const asked = '<lf-playground id="focus-playground"';
        expect(source).toContain(asked);
        await served.publish(2, source.replace(asked, `${asked} settled`), "Built it");
        await waitForRevision(page, 2);
        await rendered(page);
        await expect(page.locator("#focus-playground > .lf-settled")).toHaveAttribute(
          "aria-expanded",
          String(at !== "Send"),
        );
        if (at === "Send") return;
        await expect(read).toContainText("Translucent 3px halo");
        await expect(read).toBeInViewport();
        expect(Math.abs((await option.boundingBox())!.y - before)).toBeLessThanOrEqual(
          2,
        );
      },
    );

test.describe("watched shifts", () => {
  test.use({ watchShifts: true });

  test("live news keeps the reading draft in the thread being written in", async ({
    page,
    serve,
  }) => {
    const source = SEATED_QUESTION_PAGE.replace(
      "</main>",
      '<p id="reading">The next passage remains where I am reading.</p>' +
        `<p>Further context. ${"Context. ".repeat(300)}</p></main>`,
    );
    const served = await serve(source);
    const root = await served.appendEvent({
      kind: "comment",
      author: "user",
      revision: 1,
      anchor: { element: "jobs" },
      text: "Which job comes first?",
    });
    await openPage(page, served.baseUrl);
    await resized(page, 390, 900);

    const thread = page.locator("#jobs .lf-page-thread");
    const editor = thread.locator("leaf-text");
    const words = "  Keep the middle of this unsent thought.  ";
    await writeField(editor, words);
    await editor.evaluate((box) => {
      (
        box as HTMLElement & {
          setSelectionRange(start: number, end: number, dir: string): void;
        }
      ).setSelectionRange(7, 17, "backward");
    });
    // Read past the page's start: a page still at zero deliberately stays at its
    // start across revisions, showing any new context inserted before its title.
    await page.evaluate(() => scrollTo({ top: 20, behavior: "instant" }));
    const resolve = thread.getByRole("button", { name: "Resolve thread", exact: true });
    const reading = page.locator("#reading");
    await expect(reading).toBeInViewport();
    await rendered(page);
    const place = (await reading.boundingBox())!;
    const box = (await editor.boundingBox())!;

    const expectBoxClose = (
      actual: { x: number; y: number; width: number; height: number },
      expected: { x: number; y: number; width: number; height: number },
    ) => {
      expect(Math.abs(actual.x - expected.x)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(actual.y - expected.y)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(actual.width - expected.width)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(actual.height - expected.height)).toBeLessThanOrEqual(0.5);
    };

    const kept = async () => {
      await expect(editor).toBeFocused();
      expect(
        await editor.evaluate((el) => {
          const input = el as unknown as HTMLInputElement;
          return [
            input.value,
            input.selectionStart,
            input.selectionEnd,
            input.selectionDirection,
          ];
        }),
      ).toEqual([words, 7, 17, "backward"]);
      expectBoxClose((await reading.boundingBox())!, place);
      expectBoxClose((await editor.boundingBox())!, box);
    };

    const aboveTheEditor = async () => (await resolve.boundingBox())!.y;

    await served.run(["page", "claim", served.pageDir]);
    await served.run([
      "task",
      "status",
      served.pageDir,
      root.id,
      "running",
      "--text",
      "Checking the order of these jobs",
    ]);
    await told(page);
    await expect(panelField(page)).toHaveAttribute("placeholder", /Checking the order/);
    await expect(thread.locator(".lf-thread-working")).toHaveCount(1);
    await expect(thread.locator(".lf-thread-news")).toHaveCount(0);
    await rendered(page);
    await kept();
    const working = await aboveTheEditor();

    const reply = Array.from(
      { length: 12 },
      () => "The first job needs a careful explanation.",
    ).join("\n\n");
    await served.appendEvent({
      kind: "reply",
      author: "agent",
      parent: root.id,
      revision: 1,
      text: reply,
    });
    await told(page);
    await expect(thread.locator(".lf-msg")).toHaveCount(2);
    await expect(thread.locator(".lf-msg").last()).toContainText(
      "The first job needs a careful explanation.",
    );
    await expect(thread.locator(".lf-thread-news")).toHaveCount(0);
    await rendered(page);
    await kept();
    const answered = await aboveTheEditor();
    expect(answered).toBeLessThan(working - 100);

    // Keep the inserted block an integer height so scroll anchoring aligns to whole pixels
    // and leaves nodes below within the 0.5px tolerance.
    fs.writeFileSync(
      path.join(served.pageDir, "index.html"),
      source
        .replace("<title>seated question</title>", "<title>Jobs updated</title>")
        .replace(
          '<h1 id="h">',
          '<p id="new-context" style="height: 40px; margin: 0">New context.</p><h1 id="h">',
        ),
      "utf8",
    );
    await told(page);
    await expect(page).toHaveTitle("Jobs updated");
    await expect(page.locator("#new-context")).toHaveCount(1);
    await rendered(page);
    await kept();
    expect(Math.abs((await aboveTheEditor()) - answered)).toBeLessThanOrEqual(0.5);
  });
});
