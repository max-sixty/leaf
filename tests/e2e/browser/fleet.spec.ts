/** `<lf-fleet>`'s sidebar over the machine's live pages, cross-version listings, its keys,
 *  and its New session launch flow. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page, Route } from "playwright/test";
import {
  pastePngFromClipboard,
  storedDrafts,
  textField,
  undo,
  writeField,
} from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage, runLeaf, type ServedPage } from "../harness/serve.ts";
import {
  holdRoutes,
  openPage,
  readTraffic,
  rendered,
  roundTrip,
  sending,
  waitUntilReady,
} from "../harness/waits.ts";
import { OVERLAID_KEYBOARD } from "./on-screen-keyboard.ts";

const FLEET_LAUNCH_HTML = leafPage(
  "Fleet",
  '<lf-fleet id="fleet" answers="fleet-answers"></lf-fleet>',
  { layout: "workspace" },
);

const PROMPT = "Fix the flaky bench test";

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
      const key = n.toString(16).repeat(32);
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

/** Lists `pages` as they stand each time Fleet asks, beside the page's own news. Fleet
 *  asks again a moment after the answer's stream ends. */
async function listPages(page: Page, pages: readonly unknown[]): Promise<void> {
  await page.route("**/api/news*", async (route) => {
    const request = route.request();
    if (!request.url().includes("pages=1")) return route.continue();
    // The server holds its stream open, so this takes the news it opens with. WebKit
    // leaves the cookies out of a request's headers.
    const held = new AbortController();
    const cookies = await page.context().cookies(request.url());
    const cookie = cookies.map(({ name, value }) => `${name}=${value}`).join("; ");
    const own = await fetch(request.url().replace("?pages=1", ""), {
      headers: { cookie },
      signal: held.signal,
    });
    const news = await own.body!.getReader().read();
    held.abort();
    const listed = JSON.stringify(pages);
    const listing = `{"reading":${JSON.stringify(listed)},"pages":${listed}}`;
    return route.fulfill({
      body: `${new TextDecoder().decode(news.value)}event: pages\ndata: ${listing}\n\n`,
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

/** Fleet's agent answers the page's one request made by `verb` with a question, which
 *  `text` holds and `line` gives the row. */
async function answer(
  served: ServedPage,
  env: NodeJS.ProcessEnv,
  verb: string,
  said: { line: string; failed: boolean; title: string; text: string },
): Promise<void> {
  const [asked] = (await served.readEvents()).filter((event) => event["verb"] === verb);
  const { request } = asked!["detail"] as { request: string };
  const { line, failed, title, text } = said;
  const words = ["--title", title, "--text", text, "--question"];
  const created = await runLeaf(["thread", "create", served.pageDir, ...words], env);
  const { id } = JSON.parse(created) as { id: string };
  const answers = JSON.stringify({
    answers: { [request]: { thread: id, line, failed } },
  });
  await runLeaf(
    ["data", "set", served.pageDir, "fleet-answers", "--text", answers],
    env,
  );
}

const boxes = (parts: Locator) =>
  parts.evaluateAll((all) =>
    all.map((part) => part.getBoundingClientRect().toJSON() as DOMRectReadOnly),
  );

test("the sidebar's head keeps its grouping on one line and drops a count with no room", async ({
  page,
  serve,
}) => {
  // With Leaf's icon in its corner, as `start.ts` makes Fleet, the head has least room.
  const icon = '<lf-leaf-icon id="leaf-icon"></lf-leaf-icon>';
  const served = await serve(
    leafPage("Fleet", `<lf-fleet id="fleet">${icon}</lf-fleet>`, {
      layout: "workspace",
    }),
    { packages: ["ui", "fleet"], reading: false },
  );
  const twelve = Array.from({ length: 12 }, (_, n) => [`Nest box ${n + 1}`, {}]);
  await listPages(
    page,
    sessionPages(new URL(served.url).origin, Object.fromEntries(twelve)),
  );
  const head = page.locator("lf-fleet .lf-fleet-rail-head");
  const count = head.locator(".lf-fleet-total");

  // The narrowest the docked sidebar gets.
  await page.setViewportSize({ width: 1000, height: 800 });
  await openPage(page, served.url);
  await expect(count).toHaveText("12");
  const [bar] = await boxes(head);
  const [attention, repo] = await boxes(head.getByRole("radio"));
  expect(attention!.top).toBeGreaterThanOrEqual(bar!.top);
  expect(repo!.top).toBe(attention!.top);
  expect(repo!.right).toBeLessThanOrEqual(bar!.right);
  await expect(count).not.toBeInViewport();

  // The widest has room for the count.
  await page.setViewportSize({ width: 1440, height: 800 });
  await expect(count).toBeInViewport({ ratio: 1 });
});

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

test("a row's menu puts words to its session's mark", async ({ page, serve }) => {
  const served = await serve(
    leafPage("Fleet", '<lf-fleet id="fleet"></lf-fleet>', { layout: "workspace" }),
    { packages: ["ui", "fleet"], reading: false },
  );
  const [asks, idle, silent, recent] = sessionPages(new URL(served.url).origin, {
    "Cut the film": { questions: 1 },
    "Fit the baffles": { unread: 1 },
    "Count the nests": {},
    "Map the feeders": { unread: 1 },
  });
  await listPages(page, [
    {
      ...asks,
      claim_session: "film",
      activity: { ...(asks?.activity as object), state: "running" },
    },
    idle,
    // One session, silent on its lead page, whose other page was active since.
    {
      ...silent,
      claim_session: "survey",
      activity: {
        ...(silent?.activity as object),
        state: "stalled",
        ts: new Date(Date.now() - 20 * 60_000).toISOString(),
      },
    },
    { ...recent, claim_session: "survey" },
  ]);
  await openPage(page, served.url);

  for (const [title, words, waits] of [
    ["Cut the film", "Working", "Questions"],
    ["Fit the baffles", "Idle", "Unread threads"],
    ["Map the feeders", "Last checked in 20m ago", "Unread threads"],
  ] as const) {
    const name = `Details and actions for ${title}`;
    await page.locator("lf-fleet .lf-fleet-row", { hasText: title }).hover();
    await page.getByRole("button", { name }).click();
    const menu = page.getByRole("dialog", { name });
    await expect(menu.getByText(words, { exact: true })).toBeVisible();
    await expect(menu.getByText(waits, { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
  }
});

test("another page's listing reaches the reader on its news without refetching state", async ({
  page,
  serve,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const fleet = await serve(
    leafPage("Fleet", '<lf-fleet id="fleet"></lf-fleet>', { layout: "workspace" }),
    { packages: ["ui", "fleet"], reading: false },
  );
  await openPage(page, fleet.url);
  await expect(page.locator("lf-fleet")).not.toContainText("Arrived elsewhere");

  const askedBefore = (await readTraffic(page)).asked;
  await serve(
    leafPage("Arrived elsewhere", "<h1>Arrived elsewhere</h1><p>Words.</p>"),
    { lifetime: "persistent" },
  );

  await expect(page.locator("lf-fleet")).toContainText("Arrived elsewhere");
  // News of the page's own reading would arrive before the list; another page's
  // listing must not trigger a refetch of this page's state.
  expect((await readTraffic(page)).asked).toBe(askedBefore);
});

test("fleet draws and opens a page whose listing has foreign fields and shapes", async ({
  isolatedSession,
  page,
  serve,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await serve(leafPage("Served elsewhere", "<h1>Served elsewhere</h1><p>Words.</p>"), {
    lifetime: "persistent",
  });
  const listingsDir = path.join(
    isolatedSession.env["XDG_STATE_HOME"]!,
    "leaf",
    "page-listings",
  );
  let listingName: string | undefined;
  await expect
    .poll(() => {
      if (!fs.existsSync(listingsDir)) return undefined;
      listingName = fs.readdirSync(listingsDir).find((name) => name.endsWith(".json"));
      return listingName;
    })
    .toBeDefined();
  const listingPath = path.join(listingsDir, listingName!);

  const listing = JSON.parse(fs.readFileSync(listingPath, "utf8")) as Record<
    string,
    unknown
  >;
  delete listing["session_name"];
  const activity = listing["activity"] as Record<string, unknown>;
  activity["state"] = "dreaming";
  listing["questions"] = { count: 3 };
  listing["weather"] = "fair";
  fs.writeFileSync(listingPath, JSON.stringify(listing), "utf8");

  const fleet = await serve(
    leafPage("Fleet", '<lf-fleet id="fleet"></lf-fleet>', { layout: "workspace" }),
    { packages: ["ui", "fleet"], reading: false },
  );
  await openPage(page, fleet.url);
  await page.locator("lf-fleet .lf-fleet-row", { hasText: "Served elsewhere" }).click();
  const frame = page.frameLocator('lf-fleet iframe[data-lf-active="1"]');
  await expect(frame.getByRole("heading", { name: "Served elsewhere" })).toBeVisible();
});

test("new session keeps its words and picture until sent and records one launch", async ({
  page,
  serve,
}) => {
  const served = await serve(FLEET_LAUNCH_HTML, {
    packages: ["ui", "fleet"],
    reading: false,
  });
  await openPage(page, served.url);

  const newButton = page.getByRole("button", { name: "New session" });
  const dialog = page.getByRole("dialog", { name: "New session" });
  const prompt = textField(dialog, { name: "Prompt", exact: true });
  const picture = dialog.locator(".lf-compose-media-open img");
  const repo = dialog.getByLabel("Repository");
  const harness = dialog.getByLabel("Harness");

  await newButton.click();
  await expect(dialog).toBeVisible();
  await writeField(prompt, PROMPT);

  const where = await prompt.boundingBox();
  expect(where).not.toBeNull();
  const mediaUploaded = page.waitForResponse((response) =>
    response.url().endsWith("/api/media"),
  );
  await pastePngFromClipboard(page, 240, 120);
  await mediaUploaded;
  await expect(dialog.getByRole("button", { name: "Remove image" })).toBeAttached();
  await expect(picture).toBeVisible();
  await expect(picture).toHaveJSProperty("complete", true);
  expect(await prompt.boundingBox()).toEqual(where);
  const pictureBox = await picture.boundingBox();
  expect(pictureBox).not.toBeNull();
  expect(pictureBox!.y).toBeGreaterThan(where!.y + where!.height);

  await repo.fill("~/work/repo");
  await harness.selectOption("codex");
  await prompt.focus();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  expect(Object.keys(await storedDrafts(page)).length).toBeGreaterThan(0);
  await page.reload();
  await waitUntilReady(page);
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await expect(dialog).toBeVisible();
  await expect(prompt).toBeFocused();
  await expect(prompt).toHaveJSProperty("value", PROMPT);
  await expect(picture).toBeVisible();
  await expect(repo).toHaveValue("~/work/repo");
  await expect(harness).toHaveValue("codex");

  const refuseLaunch = async (route: Route) => {
    await route.fulfill({
      json: { ok: false, final: true, error: "Refused for the test" },
    });
  };
  await page.route("**/api/event", refuseLaunch);
  await sending(page, "the refused launch", () => repo.press("Enter"));
  await expect(dialog).toBeVisible();
  await expect(prompt).toHaveJSProperty("value", PROMPT);
  await expect(repo).toHaveValue("~/work/repo");
  await page.unroute("**/api/event", refuseLaunch);

  await sending(page, "the launch", () => repo.press("Enter"));
  await expect(dialog).toBeHidden();

  const launches = (await served.readEvents()).filter(
    (event) => event["verb"] === "launch",
  );
  expect(launches).toHaveLength(1);
  const launch = launches[0]!;
  const detail = { ...(launch["detail"] as Record<string, unknown>) };
  const promptText = String(detail["prompt"] ?? "");
  delete detail["prompt"];
  const imageMatch = new RegExp(
    `^${PROMPT}\\n\\n!\\[Attached image\\]\\((/media/[0-9a-f]+\\.png)\\)$`,
  ).exec(promptText);
  expect(imageMatch).not.toBeNull();
  expect(
    fs.existsSync(path.join(served.pageDir, imageMatch![1]!.replace(/^\//, ""))),
  ).toBe(true);
  expect(detail["request"]).toBeTruthy();
  expect(detail["asked"]).toBeTruthy();
  delete detail["request"];
  delete detail["asked"];
  expect(detail).toEqual({ repo: "~/work/repo", harness: "codex" });
  expect(launch["attention"]).toBe(true);

  await newButton.click();
  await expect(prompt).toHaveJSProperty("value", "");
  await expect(picture).toHaveCount(0);
  await expect(repo).toHaveValue("");
  await expect(harness).toHaveValue("");
  await page.keyboard.press("Escape");
});

test("a launch request stands in the list until its answer is resolved", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(FLEET_LAUNCH_HTML, {
    packages: ["ui", "fleet"],
    reading: false,
  });
  await openPage(page, served.url);

  const dialog = page.getByRole("dialog", { name: "New session" });
  const row = page.locator(".lf-fleet-row", { hasText: PROMPT });

  const launch = async (text: string) => {
    await page.getByRole("button", { name: "New session" }).click();
    await writeField(textField(dialog, { name: "Prompt", exact: true }), text);
    await sending(page, "the launch", () => page.keyboard.press("Enter"));
  };

  await launch(PROMPT);
  await page.getByRole("searchbox", { name: "Filter pages" }).fill("no such page");
  await launch("Reword the docs");

  await expect(page.locator(".lf-fleet-row")).toHaveText([
    /^Reword the docs.*Requested/,
    new RegExp(`^${PROMPT}.*Requested`),
  ]);
  const asked = page.getByRole("button", { name: new RegExp(PROMPT) });
  await expect(asked).toHaveCount(0);
  const empty = page.locator(".lf-fleet-list-empty");
  await expect(empty).toHaveCount(0);

  await undo(page);
  await expect(page.locator(".lf-fleet-row")).toHaveText(new RegExp(`^${PROMPT}`));

  await page.mouse.move(900, 400);
  await page.getByRole("button", { name: "New session" }).blur();

  const line = "Couldn’t start: ~/work isn’t trusted";
  await answer(served, isolatedSession.env, "launch", {
    line,
    failed: true,
    title: "Bench flake",
    text: "Is ~/work trusted?",
  });

  const attention = page.locator(".lf-fleet-band", { hasText: "Needs attention" });
  await expect(attention.locator(".lf-fleet-row")).toHaveText(
    new RegExp(`^${PROMPT}.*${line.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
  );
  await asked.click();
  await expect(
    page.getByText("Is ~/work trusted?").locator("visible=true").first(),
  ).toBeVisible();

  await sending(page, "the resolve", () =>
    page
      .getByRole("button", { name: "Resolve" })
      .locator("visible=true")
      .first()
      .click(),
  );
  await expect(row).toHaveCount(0);
  await expect(empty).toHaveText("No other live pages");
});

test("new session takes back a send waiting for its pasted picture", async ({
  page,
  serve,
}) => {
  const served = await serve(FLEET_LAUNCH_HTML, {
    packages: ["ui", "fleet"],
    reading: false,
  });
  await openPage(page, served.url);

  const newButton = page.getByRole("button", { name: "New session" });
  const dialog = page.getByRole("dialog", { name: "New session" });
  const prompt = textField(dialog, { name: "Prompt", exact: true });
  const send = dialog.locator(".lf-compose-submit");

  await newButton.click();
  await expect(prompt).toBeFocused();
  await page.keyboard.type(PROMPT);

  let mediaUploaded: Promise<unknown> | undefined;
  await holdRoutes(page, "**/api/media", async (held) => {
    await pastePngFromClipboard(page, 240, 120);
    await held;

    await page.keyboard.press("Enter");
    await expect(send).toHaveAttribute("aria-busy", "true");
    await dialog.getByLabel("Repository").fill("leaf");
    await expect(send).not.toHaveAttribute("aria-busy", "true");

    await prompt.click();
    await page.keyboard.press("Enter");
    await expect(send).toHaveAttribute("aria-busy", "true");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    mediaUploaded = page.waitForResponse((response) =>
      response.url().endsWith("/api/media"),
    );
  });
  await mediaUploaded;
  await rendered(page);
  await roundTrip(page);

  const kinds = (await served.readEvents()).map((event) => event.kind);
  expect(kinds).not.toContain("action");

  await newButton.click();
  await expect(prompt).toHaveJSProperty("value", PROMPT);
  await expect(dialog.locator(".lf-compose-media-item")).toHaveCount(1);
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

test.describe("under a finger", () => {
  // The finished answer moves its page's row with no input the shift watch hears.
  test.use({
    viewport: { width: 393, height: 659 },
    hasTouch: true,
    watchShifts: false,
  });

  test("an open drawer holds its rows until it closes", async ({
    page,
    serve,
    isolatedSession,
  }) => {
    const served = await serve(FLEET_LAUNCH_HTML, {
      packages: ["ui", "fleet"],
      reading: false,
    });
    const pages: Record<string, unknown>[] = sessionPages(new URL(served.url).origin, {
      "Cut the film": { questions: 1 },
      "Fit the baffles": { questions: 1 },
      "Mount the poles": { questions: 1 },
    }).map((listed, n) => ({ ...listed, claim_session: `s${n}`, session_name: null }));
    await listPages(page, pages);
    await openPage(page, served.url);
    const drawer = page.locator("lf-fleet .lf-fleet-ribbon [aria-expanded]");
    const titles = page.locator("lf-fleet .lf-fleet-row-title");
    const row = (title: string) =>
      page.locator("lf-fleet .lf-fleet-row", { hasText: title });

    await drawer.tap();
    await expect(titles).toHaveText([
      "Cut the film",
      "Fit the baffles",
      "Mount the poles",
    ]);
    // Its last question answered, the first row would go into the closed Quiet, and the
    // rows beneath it would move up under the finger.
    pages[0] = { ...pages[0], questions: [] };
    await expect(row("Cut the film").locator(".lf-fleet-count")).toHaveCount(0);
    await expect(titles).toHaveText([
      "Cut the film",
      "Fit the baffles",
      "Mount the poles",
    ]);

    // The End request says so on the row, and its own row waits with the others.
    const poles = page.locator("lf-fleet .lf-fleet-row-shell", {
      hasText: "Mount the poles",
    });
    const [stood] = await boxes(poles);
    const actions = poles.getByRole("button", {
      name: "Details and actions for Mount the poles",
    });
    await actions.tap();
    await sending(page, "the end request", () =>
      page.getByRole("button", { name: "End session" }).tap(),
    );
    await expect(poles).toContainText("End requested");
    expect((await boxes(poles))[0]?.top).toBe(stood?.top);

    // The agent's answer takes those words' place, and the row's menu opens it.
    const line = "End it? Unpushed commits";
    await answer(served, isolatedSession.env, "end", {
      line,
      failed: false,
      title: "Ending Mount the poles",
      text: "Three commits are on no remote.",
    });
    await expect(poles).toContainText(line);
    expect((await boxes(poles))[0]?.top).toBe(stood?.top);
    await actions.tap();
    // A click, since Playwright's Firefox taps from a script, and the menu then closes
    // before the thread opens.
    await page.getByRole("button", { name: "Open answer" }).click();
    await expect(
      page.locator(".lf-fp-view", { hasText: "Three commits are on no remote." }),
    ).toBeFocused();

    // Its own row says it from then on.
    await page.keyboard.press("Escape");
    await row("Fit the baffles").tap();
    await drawer.tap();
    await expect(page.locator("lf-fleet .lf-fleet-request")).toContainText([line]);
    await expect(poles.filter({ hasText: line })).toHaveCount(1);
    await expect(row("Cut the film")).toHaveCount(0);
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

  // ...and from a comment on Fleet, whose box returns the user to Fleet.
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

test(
  "the arrows put the user on the page they open, which stands where they left it",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    await page.setViewportSize({ width: 402, height: 714 });
    const words = "<p>The plan keeps the old route until the new one is up.</p>";
    // Persistent servers share the host's key, whose cookie a frame can't set in WebKit.
    const long = (title: string) =>
      serve(leafPage(title, `<h1>${title}</h1>${words.repeat(80)}`), {
        lifetime: "persistent",
      });
    const film = await long("Cut the film");
    const baffles = await long("Fit the baffles");
    const fleet = await serve(FLEET, {
      packages: ["ui", "fleet"],
      reading: false,
      lifetime: "persistent",
    });
    const [first, second] = sessionPages(new URL(fleet.url).origin, {
      "Cut the film": {},
      "Fit the baffles": {},
    });
    await listPages(page, [
      { ...first, url: film.baseUrl },
      { ...second, url: baffles.baseUrl },
    ]);
    await openPage(page, fleet.url);

    const next = page.getByRole("button", { name: "Next page" });
    const shown = page.locator('.lf-fleet-frame[data-lf-active="1"]');
    const left = shown.contentFrame().locator("html");
    const title = await shown.getAttribute("title");
    await expect(shown.contentFrame().locator("h1")).toBeVisible();
    await left.evaluate((root) => {
      root.scrollTop = 900;
    });
    await shown.hover();
    await next.click();
    await expect(shown).not.toHaveAttribute("title", title ?? "");
    await expect(shown).toBeFocused();
    await page.getByRole("button", { name: "Previous page" }).click();
    await expect(shown).toHaveAttribute("title", title ?? "");
    await rendered(page);
    expect(await left.evaluate((root) => root.scrollTop)).toBe(900);
  },
);

// An iPhone's browser goes on naming what had focus in the page before the tap.
const frameUnnamed = () => {
  if (window !== window.top) return;
  const { get } = Object.getOwnPropertyDescriptor(Document.prototype, "activeElement")!;
  let last: Element | null = null;
  Object.defineProperty(Document.prototype, "activeElement", {
    get() {
      const at = get!.call(this) as Element | null;
      if (at && !at.matches("body, iframe")) last = at;
      return last ?? at;
    },
  });
};
for (const named of [true, false])
  test(
    `the page in the frame ends above a phone's keyboard, where the browser ${named ? "names the frame" : "doesn't name the frame"}`,
    { tag: "@webkit" },
    async ({ page, serve }) => {
      await page.setViewportSize({ width: 402, height: 714 });
      await page.addInitScript(OVERLAID_KEYBOARD);
      if (!named) await page.addInitScript(frameUnnamed);
      // Persistent servers share the host's key, whose cookie a frame can't set in WebKit.
      const film = await serve(leafPage("Cut the film", "<h1>Cut the film</h1>"), {
        lifetime: "persistent",
      });
      // Fleet's own page fills the window (packages/fleet/scripts/start.ts).
      const start = FLEET.replace("<html", '<html class="fleet-page"').replace(
        "</head>",
        "<style>main { --lf-full-height: 1; display: flex; flex-direction: column; block-size: 100dvh; padding: 0 }</style></head>",
      );
      const fleet = await serve(start, {
        packages: ["ui", "fleet"],
        reading: false,
        lifetime: "persistent",
      });
      const [first] = sessionPages(new URL(fleet.url).origin, { "Cut the film": {} });
      await listPages(page, [{ ...first, url: film.baseUrl }]);
      await openPage(page, fleet.url);

      const shown = page.locator('.lf-fleet-frame[data-lf-active="1"]');
      const cover = (height: number) =>
        page.evaluate(
          (by) => (window as Window & { __cover?: (by: number) => void }).__cover?.(by),
          height,
        );
      const foot = () =>
        shown.evaluate((frame) => frame.getBoundingClientRect().bottom);
      await expect.poll(foot).toBe(714);
      const box = shown
        .contentFrame()
        .locator(".lf-floating-panel leaf-text")
        .filter({ visible: true });
      await box.click();
      await expect(box).toBeFocused();
      await cover(330);
      await expect.poll(foot).toBe(714 - 330);
      await cover(0);
      await expect.poll(foot).toBe(714);
    },
  );

test(
  "Back returns to the page shown before, as the user left it",
  { tag: ["@webkit", "@firefox"] },
  async ({ page, serve }) => {
    const words = "<p>The plan keeps the old route until the new one is up.</p>";
    const long = (title: string) =>
      serve(
        leafPage(
          title,
          `<h1>${title}</h1><p><a href="#end">To the end</a></p>${words.repeat(80)}<h2 id="end">The end</h2>`,
        ),
        { lifetime: "persistent" },
      );
    const film = await long("Cut the film");
    const baffles = await long("Fit the baffles");
    const fleet = await serve(FLEET, {
      packages: ["ui", "fleet"],
      reading: false,
      lifetime: "persistent",
    });
    const [first, second] = sessionPages(new URL(fleet.url).origin, {
      "Cut the film": {},
      "Fit the baffles": {},
    });
    await listPages(page, [
      { ...first, url: film.baseUrl },
      { ...second, url: baffles.baseUrl },
    ]);
    await openPage(page, fleet.url);

    const shown = page.locator('.lf-fleet-frame[data-lf-active="1"]');
    const left = page.locator('.lf-fleet-frame[title="Cut the film"]').contentFrame();
    const at = () => left.locator("html").evaluate(() => location.hash);
    await expect(shown).toHaveAttribute("title", "Cut the film");
    await left.getByRole("link", { name: "To the end" }).click();
    await expect(left.locator("#end")).toBeInViewport();
    await page
      .locator("lf-fleet .lf-fleet-row", { hasText: "Fit the baffles" })
      .click();
    await expect(shown).toHaveAttribute("title", "Fit the baffles");
    await expect(shown).toBeFocused();

    await page.evaluate(() => history.back());
    await expect(shown).toHaveAttribute("title", "Cut the film");
    await expect(shown).toBeFocused();
    await expect(left.locator("#end")).toBeInViewport();
    expect(await at()).toBe("#end");

    await page.evaluate(() => history.back());
    await expect.poll(at).toBe("");
    await expect(shown).toHaveAttribute("title", "Cut the film");

    await page.evaluate(() => history.forward());
    await expect.poll(at).toBe("#end");
    await page.evaluate(() => history.forward());
    await expect(shown).toHaveAttribute("title", "Fit the baffles");
    await expect(shown).toBeFocused();

    // A user stepping through the rows stays on them.
    const row = shownRow(page).last();
    await row.focus();
    await page.keyboard.press("k");
    await expect(shown).toHaveAttribute("title", "Cut the film");
    await page.evaluate(async () => {
      history.back();
      await new Promise((applied) =>
        addEventListener("popstate", applied, { once: true }),
      );
      await window.navigation?.transition?.finished;
    });
    await expect(shown).toHaveAttribute("title", "Fit the baffles");
    await expect(shown).not.toBeFocused();
  },
);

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

test(
  "a Sweep started from a row puts the user on a loaded page's thread",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const floor = await serve(leafPage("Sweep the floor", '<p id="floor">Floor.</p>'), {
      events: [
        {
          kind: "comment",
          author: "agent",
          id: "f1002001",
          revision: 1,
          text: "Wax it?",
          title: "Wax",
          anchor: { section: "", element: "floor" },
          question: true,
        },
      ],
    });
    const served = await serve(FLEET, { packages: ["ui", "fleet"], reading: false });
    const [asking, quiet] = sessionPages(new URL(served.url).origin, {
      "Sweep the floor": {},
      "Cut the film": {},
    });
    const wax = { id: "f1002001", kind: "message", title: "Wax", target: null };
    await listPages(page, [
      { ...asking, url: floor.baseUrl, questions: [{ ...wax, thread: wax.id }] },
      quiet,
    ]);
    await openPage(page, served.url);
    const framed = page.locator('lf-fleet iframe[data-lf-active="1"]').contentFrame();
    await expect(framed.locator("#floor")).toBeVisible();
    await page.keyboard.press("j");
    await expect(shownRow(page).last()).toContainText("Cut the film");
    await page.keyboard.press("s");
    await expect(framed.locator(".lf-page-thread")).toBeFocused();
  },
);
