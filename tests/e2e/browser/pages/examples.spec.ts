/** What each worked example promises its reader, on the page as it ships. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import { openThreads, saveSource } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import type { ServeFixture } from "../../harness/serve.ts";
import {
  holdRoutes,
  openPage,
  rendered,
  resized,
  rootOverflow,
  scrollSettled,
  waitUntilReady,
} from "../../harness/waits.ts";
import { DESKTOP, PHONE } from "./helpers.ts";

test.use({ watchShifts: false });

const FILM = {
  reducedMotion: "reduce",
  viewport: DESKTOP,
} as const;

interface Step {
  readonly start: number;
  readonly dur: number;
  readonly kind: string;
  readonly line: string;
  readonly note: string | readonly { readonly tag?: string; readonly text: string }[];
}

/** The film's steps, from the page's own module. */
const filmSteps = (page: Page): Promise<Step[]> =>
  page.evaluate(async () => {
    const { imports } = JSON.parse(
      document.querySelector('script[type="importmap"]')!.textContent!,
    ) as { imports: Record<string, string> };
    const runtime = new URL(imports["/runtime/"]!, location.href);
    const { makeInput, trace } = (await import(
      new URL("../page/sort.js", runtime).href
    )) as {
      makeInput(kind: string, seed: number): unknown;
      trace(input: unknown): { steps: Step[] };
    };
    return trace(makeInput("random", 7)).steps;
  });

/** The last moment of a step. */
const endOf = (step: Step | undefined): number => {
  if (!step) throw new Error("the film has no such step");
  return step.start + step.dur - 0.01;
};

/** Move the film as its playback clock does: no input the reader made. */
const seek = (page: Page, time: number): Promise<void> =>
  page.locator("#sort-film .sort-scrub").evaluate((node, at) => {
    (node as HTMLInputElement).value = String(at);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  }, time);

function sourcePane(page: Page) {
  const pane = page.locator("#sort-source");
  return {
    pane,
    marked: pane.locator("[data-lf-code-at]"),
    scrub: page.locator("#sort-film .sort-scrub"),
    scrolled: () => pane.evaluate((node) => node.scrollTop),
    lineIn: (block: string) => page.locator(`#${block} [data-lf-code-at]`),
    async wheel(dy: number) {
      const box = (await pane.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, dy);
    },
  };
}

const pageScroll = (page: Page) =>
  page.evaluate(() => document.scrollingElement!.scrollTop);

test("the sort film's stage and step numbers hold their space and its narration renders markup", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve.authored("rust-sort")).url);
  await expect(page.locator("#sort-film svg[role='img']")).toContainText(
    "collapse(): merge if one is true",
  );
  const steps = await filmSteps(page);
  const places = [];
  for (const index of [0, 1, 8, 9, 98, 99, 198, 199]) {
    await seek(page, endOf(steps[index]));
    places.push(
      await page.locator("#sort-film").evaluate((film) => {
        const moment = film.querySelector(".sort-moment")!.getBoundingClientRect();
        const tail = film.querySelector(".sort-moment-tail")!.getBoundingClientRect();
        const stage = film.querySelector(".sort-stage")!.getBoundingClientRect();
        const bar = film.querySelector(".sort-bar")!.getBoundingClientRect();
        return [
          moment.width,
          tail.left - moment.left,
          stage.height,
          moment.top - stage.top,
          bar.top - stage.top,
        ];
      }),
    );
  }
  for (const reading of places[0]!.keys()) {
    const values = places.map((place) => place[reading]!);
    expect(Math.max(...values) - Math.min(...values)).toBeLessThan(0.1);
  }

  const note = page.locator("#sort-film .sort-note");
  await seek(page, endOf(steps.find((step) => step.kind === "run")));
  await expect(note.locator("code")).toHaveText(/v\[\d+\.\.\d+\]/);
  await expect(note).toContainText("A natural run");
  await seek(
    page,
    endOf(
      steps.find(
        ({ note: parts }) =>
          Array.isArray(parts) &&
          parts.some((part) => part.tag === "strong" && part.text.includes("≤")) &&
          parts.some((part) => part.tag === "code" && part.text === "buf"),
      ),
    ),
  );
  await expect(note.locator("strong")).toContainText("≤");
  await expect(note.locator("code")).toHaveText("buf");
});

test("coarse-pointer readers do not see the sort film's desktop Option/Alt-click hint", async ({
  browser,
  serve,
}) => {
  const { url } = await serve.authored("rust-sort");
  const desktopContext = await browser.newContext();
  try {
    const desktop = await openPage(await desktopContext.newPage(), url);
    await expect(desktop.locator("#sort-film .sort-moment-hint")).toBeVisible();
  } finally {
    await desktopContext.close();
  }
  const touchContext = await browser.newContext({
    viewport: { width: 402, height: 714 },
    hasTouch: true,
  });
  try {
    const touch = await openPage(await touchContext.newPage(), url);
    await expect(touch.locator("#sort-film .sort-moment-hint")).toBeHidden();
  } finally {
    await touchContext.close();
  }
});

test("the sort source lights the line each step runs and holds under the reader", async ({
  browser,
  serve,
}) => {
  const context = await browser.newContext(FILM);
  const served = await serve.authored("rust-sort");
  const page = await openPage(await context.newPage(), served.url);
  const steps = await filmSteps(page);
  const times = {
    insert: endOf(steps.find((step) => step.line === "ih-test")),
    merge: endOf(steps.find((step) => step.line === "m-choose")),
    second: endOf(steps[1]),
    last: endOf(steps.at(-1)),
  };
  const { pane, marked, scrub, scrolled, lineIn, wheel } = sourcePane(page);
  const expectLine = (block: string, line: string) =>
    expect(lineIn(block)).toHaveAttribute("data-lf-line", line);
  const seekMerge = async () => {
    await seek(page, times.merge);
    await expectLine("code-merge", "1414");
    await rendered(page);
  };

  await test.step("a pane the reader scrolled holds before the film runs a line there", async () => {
    await wheel(200);
    await expect.poll(scrolled).toBeGreaterThan(0);
    await scrollSettled(page, "#sort-source");
    const read = await scrolled();
    await seekMerge();
    expect(await scrolled()).toBe(read);
  });

  await test.step("a key on the film starts the following, with room round the line", async () => {
    await scrub.press("Shift");
    await seek(page, times.insert);
    await expect(marked).toHaveCount(1);
    await expectLine("code-insert-head", "1313");
    await expect(marked).toBeInViewport({ ratio: 1 });
    await scrollSettled(page, "#sort-source");
    const room = await marked.evaluate((node) => {
      const box = document.getElementById("sort-source")!.getBoundingClientRect();
      const line = node.getBoundingClientRect();
      return { above: line.top - box.top, below: box.bottom - line.bottom, box };
    });
    expect(Math.min(room.above, room.below)).toBeGreaterThanOrEqual(
      room.box.height / 4,
    );
    expect(await pageScroll(page)).toBe(0);
  });

  await test.step("a later scroll holds the pane until the reader acts on the film", async () => {
    await wheel(-5000);
    await expect.poll(scrolled).toBe(0);
    await seekMerge();
    expect(await scrolled()).toBe(0);
    await expect(marked).not.toBeInViewport();
    await scrub.press("ArrowRight");
    await expectLine("code-merge", "1416");
    await expect(marked).toBeInViewport({ ratio: 1 });
    expect(await pageScroll(page)).toBe(0);
  });

  await test.step("the last step lights nothing", async () => {
    await seek(page, times.last);
    await expect(marked).toHaveCount(0);
  });

  await test.step("a line lit in an excerpt the page doesn't draw moves nothing", async () => {
    await seek(page, 0);
    await expectLine("code-merge-sort", "1550");
    await expect(marked).toBeInViewport({ ratio: 1 });
    await scrollSettled(page, "#sort-source");
    const held = await pane.evaluate((node) => {
      document.getElementById("code-merge")!.style.display = "none";
      return node.scrollTop;
    });
    expect(held).toBeGreaterThan(0);
    await seekMerge();
    expect(await scrolled()).toBe(held);
  });

  await test.step("the first line a block is handed only marks", async () => {
    // As the page opens, with no hand yet in the pane, a revision draws a block below
    // the pane's view that follows the film, at a line it quotes.
    const fresh = await openPage(await context.newPage(), served.baseUrl);
    const source = sourcePane(fresh);
    await expect(source.lineIn("code-merge-sort")).toHaveAttribute(
      "data-lf-line",
      "1550",
    );
    const html = fs.readFileSync(path.join(served.pageDir, "index.html"), "utf8");
    const end = "            </section>\n          </div>\n        </lf-pane>";
    expect(html.split(end)).toHaveLength(2);
    const lines = Array.from({ length: 12 }, (_, n) => `line ${1548 + n}\n`).join("");
    await saveSource(
      served,
      fresh,
      html.replace(
        end,
        "            </section>\n" +
          `<lf-code id="code-arrival" for="sort-film" lines="1548-1559"><pre>${lines}</pre></lf-code>\n` +
          "          </div>\n        </lf-pane>",
      ),
    );
    const arrival = source.lineIn("code-arrival");
    await expect(fresh.locator("#code-arrival .lf-code-line")).toHaveCount(12);
    await expect(arrival).toHaveAttribute("data-lf-line", "1550");
    await rendered(fresh);
    expect(
      await arrival.evaluate(
        (line) =>
          line.getBoundingClientRect().top -
          line.closest("#sort-source")!.getBoundingClientRect().bottom,
      ),
    ).toBeGreaterThanOrEqual(0);
    expect(await source.scrolled()).toBe(0);

    // A film nobody has touched leaves the pane to the reader of its opening words.
    await seek(fresh, times.merge);
    await expect(source.lineIn("code-merge")).toHaveAttribute("data-lf-line", "1414");
    await rendered(fresh);
    expect(await source.scrolled()).toBe(0);

    // The film's next line is one the first excerpt quotes too; drawn, it would take
    // the pane there.
    await source.scrub.press("Shift");
    await fresh.locator("#code-merge-sort").evaluate((block) => {
      block.style.display = "none";
    });
    await seek(fresh, times.second);
    await expect(arrival).toHaveAttribute("data-lf-line", "1555");
    await expect(arrival).toBeInViewport({ ratio: 1 });
    expect(await source.scrolled()).toBeGreaterThan(0);
  });
});

test("the sort source stays under a thread the reader goes to", async ({
  browser,
  serve,
}) => {
  const served = await serve.authored("rust-sort");
  await served.appendEvent({
    kind: "comment",
    author: "user",
    revision: served.version,
    anchor: { element: "sort-source-note" },
    text: "Why six?",
  });
  const page = await openPage(await browser.newPage(FILM), served.url);
  const { marked, scrub, scrolled } = sourcePane(page);
  const seekPortion = async (portion: number) => {
    const line = (await marked.getAttribute("data-lf-line"))!;
    const end = await scrub.evaluate((node) => Number((node as HTMLInputElement).max));
    await seek(page, end * portion);
    await expect(marked).not.toHaveAttribute("data-lf-line", line);
    await rendered(page);
  };

  await openThreads(page);
  await page.locator(".lf-fp-thread").click();
  const card = page.locator(".lf-margin-preview");
  await expect(card).toBeInViewport({ ratio: 1 });
  await scrollSettled(page, "#sort-source");
  const held = await scrolled();
  await seekPortion(0.5);
  await expect(marked).not.toBeInViewport();
  expect(await scrolled()).toBe(held);
  await page.keyboard.type("Because");
  await seekPortion(0.7);
  await expect(marked).not.toBeInViewport();
  await expect(card).toBeInViewport({ ratio: 1 });
  expect(await scrolled()).toBe(held);

  await scrub.press("ArrowRight");
  await seekPortion(0.5);
  await expect(marked).toBeInViewport({ ratio: 1 });
});

test("the sort film fits its pane where the panes stand side by side", async ({
  browser,
  serve,
}) => {
  // 720px is the narrowest width at which the page sets its panes side by side.
  const page = await browser.newPage({
    ...FILM,
    viewport: { width: 720, height: 900 },
  });
  await openPage(page, (await serve.authored("rust-sort")).url);
  const overruns = await page.locator("#sort-stage-pane").evaluate((pane) => {
    const overrun = () =>
      pane.querySelector("#sort-film .sort-stats")!.getBoundingClientRect().bottom -
      pane.getBoundingClientRect().bottom;
    const atRest = overrun();
    const scrub = pane.querySelector<HTMLInputElement>(".sort-scrub")!;
    // The last step's summary is longer.
    scrub.value = scrub.max;
    scrub.dispatchEvent(new Event("input", { bubbles: true }));
    return [atRest, overrun()];
  });
  expect(Math.max(...overruns)).toBeLessThanOrEqual(0);
});

test("the sort film waits while the source is read", async ({
  serve,
  watchedBrowser,
}) => {
  const served = await serve.authored("rust-sort");
  const phone = {
    viewport: { width: 411, height: 659 },
    reducedMotion: "no-preference",
    nativeFrames: true,
  } as const;
  // Opened at the source rather than by its link, since a click after a slow load could
  // follow the film's autoplay delay. The source's own widget comes late, so the film is
  // drawn, and its delay passes, before the page has moved to the source.
  const page = await watchedBrowser.newPage(phone);
  await holdRoutes(page, "**/lf-code.js*", async (held) => {
    await Promise.all([held, page.goto(`${served.url}#sort-source-pane`)]);
    await expect(page.locator("#sort-film .sort-play")).toBeVisible();
    await page.clock.runFor(2500);
  });
  await waitUntilReady(page);
  await scrollSettled(page);
  await page.clock.runFor(2500);
  await rendered(page);
  await expect(page.locator("#sort-film .sort-play")).toHaveText("Play");
  await expect(page.locator("#sort-film .sort-moment-count")).toHaveText("1");

  // Control: staying on the film still plays it on a short phone screen.
  const watching = await openPage(await watchedBrowser.newPage(phone), served.url);
  await watching.clock.runFor(2500);
  await rendered(watching);
  await expect(watching.locator("#sort-film .sort-play")).toHaveText("Pause");
});

test("ship-review's summary is addressable and aligned on its baseline", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve.authored("ship-review")).url);
  const summary = page.locator("#off-facts");
  await expect(summary).toBeVisible();
  await expect(summary).toHaveCSS("align-items", "baseline");

  await summary.scrollIntoViewIfNeeded();
  await page.keyboard.press("s");
  await expect(page.locator(".lf-select-mode-hint")).not.toHaveCount(0);
  const code = await summary.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const [nearest] = [
      ...document.querySelectorAll<HTMLElement>(".lf-select-mode-hint"),
    ]
      .map((node) => {
        const at = node.getBoundingClientRect();
        return {
          code: node.dataset["lfHintCode"]!,
          distance: Math.hypot(
            at.left + at.width / 2 - box.left,
            at.top + at.height / 2 - box.top,
          ),
        };
      })
      .sort((a, b) => a.distance - b.distance);
    if (!nearest || nearest.distance >= 30) throw new Error("the summary has no hint");
    return nearest.code;
  });
  await page.keyboard.type(code);
  await expect(page.locator(".lf-live")).toContainText("Chosen list: Beta");
});

// Another author's release, service or agent can be named by a path or an address,
// which wraps in its place rather than widening the page or crossing its neighbor.
const UNBROKEN =
  "https://example.com/a/9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd1";
for (const { example, names, held } of [
  {
    example: "live-progress",
    names: [">Build and test v2<", ">deployer<"],
    held: ["#lp-owners th[scope=row]"],
  },
  {
    example: "orders-store",
    names: [">Orders store<", ">checkout-api<", ">Writes<"],
    held: ["#clients", "#note-s5"],
  },
]) {
  test(`${example} with long names fits a phone`, async ({ browser, serve }) => {
    const served = await serve.authored(example);
    const html = names.reduce(
      (text, name) => {
        expect(text).toContain(name);
        return text.replaceAll(name, `>${UNBROKEN}<`);
      },
      fs.readFileSync(path.join(served.pageDir, "index.html"), "utf8"),
    );
    await served.publish(served.version + 1, html, "Long names");
    const page = await openPage(
      await browser.newPage({ viewport: PHONE }),
      served.baseUrl,
    );
    expect(await rootOverflow(page)).toBeLessThanOrEqual(0);
    for (const selector of held) {
      const box = page.locator(selector).first();
      await expect(box).toBeVisible();
      expect(
        await box.evaluate((node) => node.scrollWidth - node.clientWidth),
      ).toBeLessThanOrEqual(0);
    }
  });
}

test("the queue page works from the number in its box", async ({ page, serve }) => {
  await openPage(page, (await serve.authored("queue")).url);
  const work = page.getByRole("spinbutton", { name: "Average work per request" });
  for (const [typed, shown] of [
    ["20000", "20 s"],
    ["0", "0.0 ms"],
    ["200", "200 ms"],
  ] as const) {
    await work.fill(typed);
    await expect(page.locator("#work-part")).toHaveText(shown);
  }
});

const openOrders = async (page: Page, serve: ServeFixture) =>
  openPage(page, (await serve.authored("orders-store")).url);

test("the next question opens the folded note it stands in", async ({
  page,
  serve,
}) => {
  await openOrders(page, serve);
  const note = page.locator("#note-s5");
  const question = page.locator("#reports-route-q");
  const fold = page.getByRole("button", {
    name: "The agent’s note on s5’s replica lag",
  });
  await fold.click();
  await expect(note).toBeHidden();
  await page.keyboard.press("q");
  await expect(question).toBeFocused();
  await expect(question).toBeVisible();
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await fold.click();
  await expect(note).toBeHidden();
});

test("'Show each run' lists only the runs of its statement", async ({
  page,
  serve,
}) => {
  // One client sends two kinds of query, and a row of "By statement" counts one.
  await openOrders(page, serve);
  const log = page.locator("#log-table");
  const press = (name: string) => log.getByRole("button", { name }).click();
  await press("By statement");
  await press("Show every run of set order status");
  await press("Show each run");
  const names = log.locator(".lrow.q .qname");
  await expect(names).toHaveText(Array<string>(15).fill("set order status"));
  await log.getByRole("combobox", { name: "Query" }).selectOption("All queries");
  await expect(names).toHaveCount(100);
});

test(
  "orders-store shards keep lag sparklines and headers under zoom",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    // At 150% phone zoom (274px wide), the shards table puts each sparkline on its
    // own row so Replica lag never prints over Now and every sparkline stays readable.
    const served = await serve.authored("orders-store");
    const page = await openPage(
      await browser.newPage({ viewport: { width: 274, height: 538 } }),
      served.url,
    );
    const measured = await page.locator("#sgrid").evaluate((grid) => {
      const lag = grid.querySelector(".shead .c-lag")!.getBoundingClientRect();
      const now = grid.querySelector(".shead .c-now")!.getBoundingClientRect();
      const sparks = [...grid.querySelectorAll(".shard .spark")].map((el) =>
        Math.round(el.getBoundingClientRect().width),
      );
      const overlap =
        lag.left < now.right &&
        now.left < lag.right &&
        lag.top < now.bottom &&
        now.top < lag.bottom;
      return {
        overflow: grid.scrollWidth - grid.clientWidth,
        lagWidth: Math.round(lag.width),
        overlap,
        sparks,
      };
    });
    expect(measured.overflow, JSON.stringify(measured)).toBeLessThanOrEqual(0);
    expect(measured.lagWidth, JSON.stringify(measured)).toBeGreaterThan(0);
    expect(measured.overlap, JSON.stringify(measured)).toBe(false);
    expect(measured.sparks, JSON.stringify(measured)).toHaveLength(8);
    for (const width of measured.sparks) {
      expect(width, JSON.stringify(measured)).toBeGreaterThanOrEqual(120);
    }
  },
);

test("a log's long line scrolls inside it on a phone", async ({ browser, serve }) => {
  const served = await serve.authored("payment-retry");
  const page = await openPage(await browser.newPage({ viewport: PHONE }), served.url);
  await page.locator("details:has(> #retry-test-new-code) > summary").click();
  const log = page.locator("#retry-test-new-output");
  await expect(log).toBeVisible();
  expect(
    await log.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeGreaterThan(0);
  expect(await rootOverflow(page)).toBe(0);
});

test(
  "payment-retry unpins its result card in short viewports",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    // In a landscape phone window, the result card scrolls with the page so the code
    // listing stays tappable; upright, it stays sticky.
    const served = await serve.authored("payment-retry");
    const page = await openPage(
      await browser.newPage({ viewport: { width: 839, height: 316 } }),
      served.url,
    );
    await page.locator("#retry-pr-28").scrollIntoViewIfNeeded();
    await rendered(page);
    expect(
      await page.locator("#retry-pr-28").evaluate((line) => {
        const r = line.getBoundingClientRect();
        const hit = document.elementFromPoint(
          r.left + r.width / 2,
          r.top + r.height / 2,
        );
        return hit !== null && line.contains(hit);
      }),
    ).toBe(true);

    // Control: an upright phone still keeps the compact result card pinned at the top.
    const upright = await openPage(
      await browser.newPage({ viewport: { width: 411, height: 806 } }),
      served.url,
    );
    await upright.locator("#retry-pr-28").scrollIntoViewIfNeeded();
    await rendered(upright);
    await expect(upright.locator(".retry-result")).toHaveCSS("position", "sticky");
  },
);

const commentGuide = async (page: Page) => {
  await page.getByRole("tab", { name: "Comment on the code" }).click();
  const guide = page.locator("#code-reader-feedback-guide");
  return { mouse: guide.locator(".by-mouse"), touch: guide.locator(".by-touch") };
};

test("the code comparison teaches a finger its own way to comment", async ({
  browser,
  serve,
}) => {
  const context = await browser.newContext({
    viewport: { width: 402, height: 714 },
    hasTouch: true,
  });
  const page = await context.newPage();
  await openPage(page, (await serve.authored("code-comparison")).url);
  const guide = await commentGuide(page);
  await expect(guide.touch).toBeVisible();
  await expect(guide.mouse).toBeHidden();
  await context.close();
});

test("each candidate of the code comparison follows its own settings", async ({
  page,
  serve,
}) => {
  const { url } = await serve.authored("code-comparison");
  await openPage(page, url);
  const playground = page.locator("#code-comparison-playground");
  const candidate = (letter: "A" | "B") => page.locator(`[data-candidate="${letter}"]`);
  const density = (letter: "a" | "b", name: string) =>
    page.locator(`#${letter}-density`).getByRole("radio", { name });
  const spacing = () =>
    playground.locator("[data-candidate] .lf-code-source").evaluateAll((sources) =>
      sources.map((source) => {
        const { lineHeight, fontSize } = getComputedStyle(source);
        return Math.round((parseFloat(lineHeight) / parseFloat(fontSize)) * 100) / 100;
      }),
    );
  // The size and the hidden part the page's script states are the reader's own.
  const statesSizes = async () => {
    await rendered(page);
    const candidates = page.locator("#code-reader-comparison .code-candidate");
    const sizes = await candidates.evaluateAll((all) =>
      all.map((one) => {
        const source = one.querySelector("lf-code .lf-code-source")!;
        const height = Math.round(source.getBoundingClientRect().height);
        const hidden = source.scrollWidth - source.clientWidth;
        const shows = hidden
          ? `${hidden}px of the longest line out of sight`
          : "every line in full";
        return `${height}px tall, ${shows}`;
      }),
    );
    expect(sizes).toHaveLength(2);
    await expect(candidates.locator(".code-measurement")).toHaveText(sizes);
  };

  await expect(density("a", "Compact")).toBeChecked();
  await expect(density("b", "Comfortable")).toBeChecked();
  expect(await spacing()).toEqual([1.25, 1.65]);
  await statesSizes();

  const width = playground.locator('input[name="width"]');
  for (let i = 0; i < 5; i += 1) await width.press("ArrowLeft");
  for (const letter of ["A", "B"] as const)
    await expect(candidate(letter)).toHaveCSS("width", "320px");
  await statesSizes();

  await density("b", "Compact").click();
  expect(await spacing()).toEqual([1.25, 1.25]);
  await statesSizes();
  await playground.locator("#a-wrap").click();
  await expect(candidate("A").locator(".lf-code-line").first()).toHaveCSS(
    "white-space",
    "pre-wrap",
  );
  await expect(playground.getByRole("radio", { name: "A", exact: true })).toBeChecked();

  // Reset returns the settings and leaves the width, which only sets the scene.
  await playground.getByRole("button", { name: "Reset", exact: true }).click();
  await expect.poll(spacing).toEqual([1.25, 1.65]);
  await expect(candidate("A")).toHaveCSS("width", "320px");

  const guide = await commentGuide(page);
  await expect(guide.mouse).toBeVisible();
  await expect(guide.touch).toBeHidden();
});

test(
  "the planet table names every planet on a phone zoomed to 150%",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    await page.setViewportSize({ width: 274, height: 538 });
    await openPage(page, (await serve.authored("data-explorer")).url);
    const table = page.locator("#planets .table");
    await table.scrollIntoViewIfNeeded();
    const { overflow, rows } = await table.evaluate((el) => ({
      overflow: el.scrollWidth - el.clientWidth,
      rows: [...el.querySelectorAll(".row:not(.names)")].slice(0, 5).map((row) => {
        const name = row.querySelector(".c-name")!.getBoundingClientRect();
        return {
          width: name.width,
          covered: [...row.children].some((cell) => {
            if (cell.matches(".c-name") || !cell.checkVisibility()) return false;
            const box = cell.getBoundingClientRect();
            return (
              name.left < box.right &&
              box.left < name.right &&
              name.top < box.bottom &&
              box.top < name.bottom
            );
          }),
        };
      }),
    }));
    expect(overflow).toBeLessThanOrEqual(0);
    expect(rows).toHaveLength(5);
    for (const row of rows) {
      expect(row.width).toBeGreaterThanOrEqual(100);
      expect(row.covered).toBe(false);
    }
  },
);

test(
  "the planet table keeps its column names in view on a phone, and its filters fade where they run on",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const context = await browser.newContext({
      viewport: { width: 402, height: 714 },
      hasTouch: true,
    });
    const page = await openPage(
      await context.newPage(),
      (await serve.authored("data-explorer")).url,
    );
    await page
      .locator("#planets .table .row:not(.names)")
      .nth(24)
      .scrollIntoViewIfNeeded();
    await rendered(page);
    const summary = (await page.locator("#planets .summary").boundingBox())!;
    const names = page.locator("#planets .row.names");
    const pinned = (await names.boundingBox())!;
    await expect(names).toHaveCSS("position", "sticky");
    expect(pinned.y).toBeGreaterThanOrEqual(summary.y + summary.height - 1);
    expect(pinned.y + pinned.height).toBeLessThan(714);

    await page.evaluate(() => scrollTo(0, 0));
    await page.locator("#explorer-lede a", { hasText: "Twelve" }).click();
    // Narrower than its two chips together.
    await resized(page, 320, 714);
    await expect(page.locator("#planets .chips")).toHaveAttribute(
      "data-lf-more-after",
      "",
    );
    await context.close();
  },
);

test("a link into the orders log keeps the filters it showed across a reload", async ({
  page,
  serve,
}) => {
  await openOrders(page, serve);
  const log = page.locator("#log-table");
  const clients = log.getByRole("group", { name: "Client" });
  await clients.getByRole("button", { name: /^checkout-api/ }).click();
  // A link to another client's query clears the filters on screen and opens its row.
  await page.evaluate(() => {
    location.hash = "#log-table:q-1995";
  });
  const row = log.locator("#q-1995");
  const opened = row.getByRole("button", { name: /^Show the query/ });
  await expect(opened).toHaveAttribute("aria-expanded", "true");
  await log.getByRole("combobox", { name: "Shard" }).selectOption("s0");
  // Reload without the link, which would travel to the row again.
  await page.evaluate(() => {
    history.replaceState(null, "", location.pathname + location.search);
  });
  await page.reload();
  await waitUntilReady(page);
  await expect(clients.getByRole("button", { name: /^All clients/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(log.getByRole("combobox", { name: "Shard" })).toHaveValue("s0");
  await expect(opened).toHaveAttribute("aria-expanded", "true");
});

test("the essay's dots stay where they stand as each is picked", async ({
  browser,
  serve,
}) => {
  const { url } = await serve.authored("essay-playback");
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 844 } });
    const page = await openPage(await context.newPage(), url);
    const dots = page.locator("#playback .pick");
    await dots.first().scrollIntoViewIfNeeded();
    const stood = await dots.first().boundingBox();
    // The two left out stand under a neighbor on a phone.
    for (const index of [1, 2, 5, 6]) {
      await dots.nth(index).click();
      await expect(dots.nth(index)).toHaveClass(/now/);
      expect((await dots.first().boundingBox())!.y).toBe(stood!.y);
    }
    await context.close();
  }
});

test("a listing's Hide notes stays under the finger that pressed it", async ({
  browser,
  serve,
}) => {
  const { url } = await serve.authored("payment-retry");
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const page = await openPage(await context.newPage(), url);
  const toggle = page.locator(".lf-code-notes-toggle:visible").first();
  await toggle.scrollIntoViewIfNeeded();
  const stood = (await toggle.boundingBox())!.y;
  await toggle.tap();
  await expect(toggle).toHaveAccessibleName(/^Show/);
  expect((await toggle.boundingBox())!.y).toBeCloseTo(stood, 0);
});
