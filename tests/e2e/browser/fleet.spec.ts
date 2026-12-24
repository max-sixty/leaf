/** `<lf-fleet>`'s sidebar over the machine's pages, and its keys. The test answers each
 *  news stream with the pages as one `pages` event (`serving/news.py`). */
import type { Locator, Page } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage } from "../harness/waits.ts";

interface Marks {
  readonly questions?: number;
  readonly unread?: number;
  readonly terminal?: boolean;
}

/** Pages one session holds, as the machine's listing gives them. */
function sessionPages(
  origin: string,
  marks: Readonly<Record<string, Marks>>,
): Record<string, unknown>[] {
  return Object.entries(marks).map(
    ([title, { questions = 0, unread = 0, terminal = false }], n) => {
      const key = String(n).repeat(32);
      return {
        page_key: key,
        url: `${origin}/api/samples/${key}/`,
        title,
        claim_session: "prose",
        session_name: "Campaign: prose",
        session_cwd: "/Users/max/workspace/aviary",
        agent: "Claude",
        activity: {
          presence: "here",
          state: terminal ? "running" : "waiting",
          reason: null,
          intervention: terminal ? "terminal" : null,
          detail: "",
          observed: "",
          observed_kind: null,
          counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
          ts: new Date().toISOString(),
          next_transition_at: null,
        },
        questions: Array.from({ length: questions }, (_, q) => ({
          id: `widget:q${q}`,
          kind: "widget",
          title: `q${q}`,
          target: `q${q}`,
          thread: null,
        })),
        threads: { open: unread, unread },
        unread_threads: Array.from({ length: unread }, (_, t) => ({
          id: `t${t}`,
          title: null,
          last_unread: `m${t}`,
        })),
      };
    },
  );
}

/** Lists `pages` as they stand each time Fleet asks, which it does again a moment after
 *  the answer's stream ends. */
async function listPages(page: Page, pages: readonly unknown[]): Promise<void> {
  await page.route("**/api/news*", (route) => {
    if (!route.request().url().includes("pages=1")) return route.continue();
    const listed = JSON.stringify(pages);
    const listing = `{"reading":${JSON.stringify(listed)},"pages":${listed}}`;
    return route.fulfill({
      body: `event: pages\ndata: ${listing}\n\n`,
      contentType: "text/event-stream",
    });
  });
  await page.route("**/api/samples/**", (route) =>
    route.fulfill({
      body: '<!doctype html><meta charset="utf-8">',
      contentType: "text/html",
    }),
  );
}

const boxes = (parts: Locator) =>
  parts.evaluateAll((all) =>
    all.map((part) => part.getBoundingClientRect().toJSON() as DOMRectReadOnly),
  );

test("a page's row holds its marks still as its menu button shows", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Fleet", '<lf-fleet id="fleet"></lf-fleet>', { layout: "workspace" }),
    { packages: ["ui", "fleet"], reading: false },
  );
  const ends: Record<string, Marks> = {
    "Cut the film": { unread: 1 },
    "Fit the baffles": { unread: 1, questions: 1 },
    "Draft the minutes": { unread: 1, questions: 12, terminal: true },
    "Mount the poles, and say which of the ladders reaches them": {},
  };
  await listPages(page, sessionPages(new URL(served.url).origin, ends));
  await openPage(page, served.url);

  for (const title of Object.keys(ends)) {
    const row = page.locator('lf-fleet [data-lf-row="beneath"]', { hasText: title });
    const parts = row.locator(".lf-fleet-row-main > *");
    const more = row.getByRole("button", { name: `Details and actions for ${title}` });
    const stood = await boxes(parts);

    await row.hover();
    await expect(row.locator(".lf-fleet-more-slot")).toHaveCSS("opacity", "1");
    expect(await boxes(parts), title).toEqual(stood);
    const [button] = await boxes(more);
    for (const dot of await boxes(row.getByRole("img")))
      expect(dot.right, title).toBeLessThan(button?.left ?? 0);

    await more.click();
    const menu = page.getByRole("dialog", { name: `Details and actions for ${title}` });
    await expect(menu).toBeVisible();
    expect(await boxes(parts), title).toEqual(stood);
    await page.keyboard.press("Escape");
  }
});

const FLEET = leafPage("Fleet", '<lf-fleet id="fleet"></lf-fleet>', {
  layout: "workspace",
});

const shownRow = (page: Page) =>
  page.locator('lf-fleet .lf-fleet-row[aria-current="page"]');

test.describe("as the rows move", () => {
  // An answer moves its page's row with no input the shift watch hears.
  test.use({ watchShifts: false });

  test("after a page's last answer, j goes on from where its row stood", async ({
    page,
    serve,
  }) => {
    const served = await serve(FLEET, { packages: ["ui", "fleet"], reading: false });
    const pages: Record<string, unknown>[] = sessionPages(new URL(served.url).origin, {
      "Cut the film": { questions: 1 },
      "Fit the baffles": { questions: 1 },
      "Mount the poles": { questions: 1 },
    }).map((listed, n) => ({ ...listed, claim_session: `s${n}`, session_name: null }));
    await listPages(page, pages);
    await openPage(page, served.url);
    const answered = page.locator("lf-fleet .lf-fleet-row", {
      hasText: "Fit the baffles",
    });

    await answered.click();
    await expect(page.locator('lf-fleet iframe[data-lf-active="1"]')).toBeFocused();
    await page.mouse.move(900, 400);
    // Its last question answered, the page's row goes into the closed Quiet.
    pages[1] = { ...pages[1], questions: [] };
    await expect(answered).toHaveCount(0);

    await page.locator("lf-fleet .lf-fleet-total").click();
    await page.keyboard.press("j");
    await expect(shownRow(page)).toContainText("Mount the poles");
    await page.keyboard.press("k");
    await expect(shownRow(page)).toContainText("Cut the film");
  });
});

test("Fleet's keys go on working once there is nothing left to let go of", async ({
  page,
  serve,
}) => {
  const served = await serve(FLEET, { packages: ["ui", "fleet"], reading: false });
  const titles = ["Cut the film", "Fit the baffles", "Mount the poles"];
  await listPages(
    page,
    sessionPages(
      new URL(served.url).origin,
      Object.fromEntries(titles.map((title) => [title, { questions: 1 }])),
    ),
  );
  await openPage(page, served.url);
  const shown = shownRow(page).last();
  await page.keyboard.press("j");
  await expect(shown).toContainText("Fit the baffles");
  await expect(shown).toBeFocused();

  // From a row...
  await page.keyboard.press("Escape");
  await expect(shown).not.toBeFocused();
  await page.keyboard.press("j");
  await expect(shown).toContainText("Mount the poles");

  // ...and from a comment on Fleet, whose box returns the user to Fleet itself.
  await page.keyboard.press("c");
  await expect(page.locator("leaf-text:focus")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("lf-fleet")).toBeFocused();
  await page.keyboard.press("k");
  await expect(shown).toContainText("Fit the baffles");

  // Going back to a filter selects its words, so new ones replace them.
  const filter = page.getByRole("searchbox", { name: "Filter pages" });
  await page.keyboard.press("/");
  await page.keyboard.type("baffles");
  await page.keyboard.press("Enter");
  await page.locator("lf-fleet .lf-fleet-total").click();
  await page.keyboard.press("/");
  await page.keyboard.type("film");
  await expect(filter).toHaveValue("film");
});

const question = (id: string, asks: string) =>
  `<lf-group id="${id}-ask"><h2>${asks}</h2><lf-options id="${id}">` +
  ["One", "Two"]
    .map(
      (name, n) =>
        `<lf-option id="${id}-${n + 1}"><h3 id="${id}-${n + 1}-t">${name}</h3></lf-option>`,
    )
    .join("") +
  "</lf-options></lf-group>";

test(
  "a Sweep puts the user on each question it names, and keeps the loaded pages",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const film = await serve(leafPage("Cut the film", question("cut", "Which cut?")));
    const poles = await serve(
      leafPage(
        "Mount the poles",
        `${question("ladder", "Which ladder?")}<details id="more"><summary>More</summary>${question("pole", "Which pole?")}</details>`,
      ),
    );
    const served = await serve(FLEET, { packages: ["ui", "fleet"], reading: false });
    const asking = (target: string) => [
      { id: `widget:${target}`, kind: "widget", title: target, target, thread: null },
    ];
    const [first, second, third] = sessionPages(new URL(served.url).origin, {
      "Cut the film": {},
      "Mount the poles": {},
      "Sweep the floor": {},
    });
    await listPages(page, [
      { ...first, url: film.baseUrl, questions: asking("cut") },
      { ...second, url: poles.baseUrl, questions: asking("pole") },
      third,
    ]);
    await openPage(page, served.url);
    const active = page.locator('lf-fleet iframe[data-lf-active="1"]');
    const framed = active.contentFrame();
    await expect(framed.locator("#cut-1")).toBeVisible();
    const loaded = await active.elementHandle();

    // From another page's row, the Sweep goes into the page it names, still loaded...
    await page.keyboard.press("k");
    await expect(shownRow(page).last()).toContainText("Sweep the floor");
    await page.keyboard.press("s");
    const strip = page.getByRole("region", { name: "Sweep" });
    await expect(strip).toContainText("Cut the film · cut");
    await expect(framed.locator("#cut-ask")).toBeFocused();
    expect(await loaded?.evaluate((frame) => frame.isConnected)).toBe(true);
    await page.keyboard.press("1");
    await expect(framed.locator('#cut-1 [aria-checked="true"]')).toBeVisible();

    // ...and into one it has yet to load, opening the fold its question stands in.
    await strip.getByRole("button", { name: "Next question" }).click();
    await expect(framed.locator("#pole-ask")).toBeFocused();

    // The page's later news leaves the fold as the user puts it.
    const fold = framed.locator("#more");
    await fold.locator("summary").click();
    await expect(fold).not.toHaveAttribute("open");
    await framed.locator("#ladder-1").click();
    await expect(framed.locator('#ladder-1 [aria-checked="true"]')).toBeVisible();
    await expect(fold).not.toHaveAttribute("open");
  },
);
