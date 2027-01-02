/** Real-browser `<lf-fleet>` checks (layout, iframes, SSE, live cross-page answering,
 *  chat keys, and engine quirks). Pure state-machine tests live in
 *  `tests/runtime/lf-fleet-story.test.mjs`. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page, Route } from "playwright/test";
import type * as Baselines from "../../../dev/in_page/baselines.ts";
import {
  appendAgentReply,
  appendComment,
  center,
  EDITOR_ROOTS,
  type EditorRootsWindow,
  pastePngFromClipboard,
  storedDrafts,
  textField,
  writeField,
} from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { ringsDrawn, samplePng, sampleRect, tokenColor } from "../harness/rings.ts";
import { leafPage, type ServedPage } from "../harness/serve.ts";
import {
  contentFrameOf,
  openPage,
  readTraffic,
  rendered,
  sending,
  waitUntilReady,
} from "../harness/waits.ts";
import { drainBrowserErrors } from "../harness/watches.ts";
import { OVERLAID_KEYBOARD } from "./on-screen-keyboard.ts";

const baselines = inPage<typeof Baselines>("dev/in_page/baselines.js");

const FLEET = leafPage(
  "Fleet",
  '<lf-fleet id="fleet" answers="fleet-answers" sessions="fleet-sessions"></lf-fleet>',
  { layout: "workspace" },
);

const ON_FLEET = { packages: ["ui", "fleet"], reading: false } as const;

const PROMPT = "Fix the flaky bench test";

interface Marks {
  readonly questions?: number;
  readonly unread?: number;
}

interface ListedOptions {
  readonly questions?: readonly string[];
  readonly unread?: number;
  readonly session?: string;
  readonly name?: string | null;
  readonly cwd?: string;
  readonly state?: string;
  readonly step?: { readonly kind: string; readonly since: string | null } | null;
  readonly detail?: string;
  readonly ts?: string;
}

/** One page in the machine's listing, held by its own session unless `session` names one.
 *  It stands at a sample's address, by which the console check knows a framed page and
 *  drops Firefox's warning that it was laid out while still loading (`consoleFinding`). */
function listed(
  key: string,
  title: string,
  {
    questions = [],
    unread = 0,
    session,
    name = null,
    cwd,
    state = "waiting",
    step = null,
    detail = "",
    ts = new Date(Date.now() - 4 * 60_000).toISOString(),
  }: ListedOptions = {},
): Record<string, unknown> {
  return {
    page_key: key,
    url: `/api/samples/${key}/`,
    title,
    claim_session: session ?? `session-${key}`,
    session_name: name,
    session_cwd: cwd ?? `/Users/max/workspace/aviary.${key.slice(0, 4)}`,
    turn: null,
    agent: "Claude",
    opened: true,
    activity: {
      presence: "here",
      state,
      reason: null,
      intervention: null,
      detail,
      step,
      counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
      ts,
      next_transition_at: null,
    },
    questions: questions.map((q) => ({
      id: `widget:${q}`,
      kind: "widget",
      title: q,
      target: q,
      thread: null,
    })),
    threads: { open: unread, unread },
    unread_threads: Array.from({ length: unread }, (_, t) => ({
      id: `t${t}`,
      title: null,
      last_unread: `m${t}`,
    })),
  };
}

/** Pages one session holds, as the machine's listing gives them. */
function sessionPages(
  marks: Readonly<Record<string, Marks>>,
): Record<string, unknown>[] {
  return Object.entries(marks).map(([title, { questions = 0, unread = 0 }], n) =>
    listed(n.toString(16).repeat(32), title, {
      questions: Array.from({ length: questions }, (_, q) => `q${q}`),
      unread,
      session: "prose",
      name: "Campaign: prose",
      cwd: "/Users/max/workspace/aviary",
      ts: new Date().toISOString(),
    }),
  );
}

/** Lists `pages` as they stand each time Fleet asks, beside the page's own news. Fleet
 *  asks again a moment after the answer's stream ends. */
async function listPages(page: Page, pages: readonly unknown[]): Promise<void> {
  await page.route("**/api/stream*", async (route) => {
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
    const serialized = JSON.stringify(
      (pages as { url: string }[]).map((item) => ({
        ...item,
        url: new URL(item.url, request.url()).href,
      })),
    );
    const listing = `{"reading":${JSON.stringify(serialized)},"pages":${serialized}}`;
    return route.fulfill({
      body: `${new TextDecoder().decode(news.value)}event: pages\ndata: ${listing}\n\n`,
      contentType: "text/event-stream",
    });
  });
  await page.route("**/api/samples/**", (route) =>
    route.fulfill({
      body: '<!doctype html><meta charset="utf-8"><textarea></textarea>',
      contentType: "text/html",
    }),
  );
}

function withPage(url: string, pageId: string): string {
  const target = new URL(url);
  target.searchParams.set("page", pageId);
  return target.href;
}

/** The detail of each `verb` request the log holds, each asking for the agent. */
async function requested(
  served: ServedPage,
  verb: string,
): Promise<Record<string, unknown>[]> {
  const asked = (await served.readEvents()).filter((event) => event["verb"] === verb);
  // A launch wakes no agent: the server starts it.
  for (const event of asked) expect(event["attention"]).toBe(verb !== "launch");
  return asked.map((event) => event["detail"] as Record<string, unknown>);
}

const boxes = (parts: Locator) =>
  parts.evaluateAll((all) =>
    all.map((part) => part.getBoundingClientRect().toJSON() as DOMRectReadOnly),
  );

/** Each control of `bar` stands whole on its one line, clear of the next. */
const expectOneLine = async (bar: Locator) => {
  const [line] = await boxes(bar);
  const controls = await boxes(
    bar.locator(":is(button, .lf-search-field)").filter({ visible: true }),
  );
  let clear = line!.left;
  for (const control of controls) {
    expect(control.left).toBeGreaterThanOrEqual(clear);
    expect(control.top).toBeGreaterThanOrEqual(line!.top);
    expect(control.bottom).toBeLessThanOrEqual(line!.bottom);
    clear = control.right;
  }
  expect(clear).toBeLessThanOrEqual(line!.right);
};

test.describe("the sidebar's line of controls", () => {
  const openSidebar = async (
    page: Page,
    serve: (html: string, on: object) => Promise<ServedPage>,
  ) => {
    // With Leaf's icon in its corner, as `start.ts` makes Fleet.
    const icon = '<lf-icon id="icon"></lf-icon>';
    const served = await serve(
      leafPage(
        "Fleet",
        `<lf-fleet id="fleet" source="fleet-order">${icon}</lf-fleet>`,
        { layout: "workspace" },
      ),
      { packages: ["fleet"], reading: false },
    );
    const twelve = Array.from({ length: 12 }, (_, n) => [`Nest box ${n + 1}`, {}]);
    await listPages(
      page,
      sessionPages(Object.fromEntries(twelve)).map((listing, n) => ({
        ...listing,
        claim_session: `box-${n}`,
        session_name: null,
      })),
    );
    await openPage(page, served.url);
    const head = page.locator("lf-fleet .lf-fleet-rail-head");
    return {
      head,
      count: head.locator(".lf-fleet-total"),
      rows: page.locator("lf-fleet .lf-fleet-band .lf-fleet-row"),
      find: head.getByRole("button", { name: "Find a page" }),
      field: head.getByRole("searchbox", { name: "Find a page" }),
    };
  };

  test("Find opens its field in the line, and the field stays while it filters", async ({
    page,
    serve,
  }) => {
    const { head, count, rows, find, field } = await openSidebar(page, serve);
    await expect(count).toHaveText("12");
    await expect(count).toBeInViewport({ ratio: 1 });
    await expect(field).toHaveCount(0);
    await expectOneLine(head);

    await find.click();
    await expect(field).toBeFocused();
    await expect(find).toHaveAttribute("aria-pressed", "true");
    await expectOneLine(head);
    await page.keyboard.type("box 12");
    await expect(rows).toHaveCount(1);
    await rows.click();
    await expect(field).toHaveValue("box 12");

    // Escape clears the words, then shuts the field and leaves Fleet's keys at hand.
    await field.click();
    await page.keyboard.press("Escape");
    await expect(rows).toHaveCount(12);
    await expect(field).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(field).toHaveCount(0);
    await page.keyboard.press("/");
    await expect(field).toBeFocused();

    // A second press on Find shuts it, and the words go with it.
    await page.keyboard.type("box 12");
    await find.click();
    await expect(field).toHaveCount(0);
    await expect(rows).toHaveCount(12);

    // Ask Fleet stays in view below more matches than the list has room for.
    await page.setViewportSize({ width: 1440, height: 320 });
    await find.click();
    await page.keyboard.type("box");
    await expect(rows).toHaveCount(12);
    await expect(rows.last()).not.toBeInViewport();
    await expect(page.getByRole("button", { name: "Ask Fleet “box”" })).toBeInViewport({
      ratio: 1,
    });
  });

  test.describe("under a finger", () => {
    test.use({ viewport: { width: 320, height: 659 }, hasTouch: true });

    test(
      "every control stands in the drawer's line and answers a tap",
      { tag: "@webkit" },
      async ({ page, serve }) => {
        const { head, count, rows, find, field } = await openSidebar(page, serve);
        await page.locator("lf-fleet .lf-fleet-ribbon-trigger").tap();
        await expect(count).toBeInViewport({ ratio: 1 });
        await expectOneLine(head);

        // A tap just after another beside it would reach the browser as one double tap.
        await head.getByRole("button", { name: "New session" }).tap();
        const dialog = page.getByRole("dialog", { name: "New session" });
        await expect(dialog).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(dialog).toBeHidden();

        await find.tap();
        await expect(field).toBeFocused();
        await expectOneLine(head);
        await page.keyboard.type("box 12");
        await expect(rows).toHaveCount(1);
        await find.tap();
        await expect(rows).toHaveCount(12);
      },
    );
  });
});

test("a page's row holds its marks still as its menu button shows", async ({
  page,
  serve,
}) => {
  const served = await serve(FLEET, ON_FLEET);
  const ends: Record<string, Marks> = {
    "Cut the film": { unread: 1 },
    "Fit the baffles": { unread: 1, questions: 1 },
    "Draft the minutes": { unread: 1, questions: 12 },
    "Mount the poles, and say which of the ladders reaches them": {},
  };
  await listPages(page, sessionPages(ends));
  await openPage(page, served.url);

  for (const title of Object.keys(ends)) {
    const row = page.locator('lf-fleet [data-lf-fleet-row="beneath"]', {
      hasText: title,
    });
    const parts = row.locator(
      ".lf-fleet-row :is(.lf-fleet-row-main, .lf-fleet-row-end) > *",
    );
    const more = row.getByRole("button", { name: `Details and actions for ${title}` });
    await expect(row).toBeVisible();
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

  await test.step("what the user asked of a page stands on its title's baseline", async () => {
    const title = "Mount the poles, and say which of the ladders reaches them";
    const row = page.locator('lf-fleet [data-lf-fleet-row="beneath"]', {
      hasText: title,
    });
    await row.hover();
    await row.getByRole("button", { name: `Details and actions for ${title}` }).click();
    await page.getByRole("button", { name: "Close page" }).click();
    await expect(row).toContainText("Close requested");
    expect(await baselines.call("splits", page)).toEqual([]);
  });
});

test("another page's listing reaches the reader on its news without refetching state", async ({
  page,
  serve,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const fleet = await serve(FLEET, ON_FLEET);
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

  const fleet = await serve(FLEET, ON_FLEET);
  await openPage(page, fleet.url);
  await page.locator("lf-fleet .lf-fleet-row", { hasText: "Served elsewhere" }).click();
  const frame = page.frameLocator("lf-fleet iframe:not([inert])");
  await expect(frame.getByRole("heading", { name: "Served elsewhere" })).toBeVisible();
});

test("new session keeps its words and picture until sent and records one launch", async ({
  page,
  serve,
}) => {
  const served = await serve(FLEET, ON_FLEET);
  await openPage(page, served.url);

  const newButton = page.getByRole("button", { name: "New session" });
  const dialog = page.getByRole("dialog", { name: "New session" });
  const prompt = textField(dialog, { name: "Prompt", exact: true });
  const picture = dialog.locator(".lf-compose-media-open img");

  await newButton.click();
  await expect(dialog).toBeVisible();
  // The box stands beside the sidebar, on the line of the button that opened it.
  const button = (await newButton.boundingBox())!;
  const opened = (await dialog.boundingBox())!;
  const [rail] = await boxes(page.locator("lf-fleet .lf-fleet-rail"));
  expect(opened.x).toBeGreaterThan(rail!.right);
  expect(opened.y).toBeGreaterThan(0);
  expect(opened.x - rail!.right).toBeLessThan(button.width);
  expect(opened.y).toBeLessThan(button.y + button.height / 2);
  expect(opened.y + opened.height).toBeGreaterThan(button.y + button.height / 2);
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

  // A press outside the box closes it on its words, and a drag out of them doesn't.
  const box = (await prompt.boundingBox())!;
  const outside = { x: box.x + box.width / 2, y: box.y + 400 };
  await page.mouse.move(outside.x, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(outside.x, outside.y);
  await page.mouse.up();
  await expect(dialog).toBeVisible();
  await page.mouse.click(outside.x, outside.y);
  await expect(dialog).toBeHidden();
  await newButton.click();
  await expect(prompt).toBeFocused();
  await expect(prompt).toHaveJSProperty("value", PROMPT);

  const refuseLaunch = async (route: Route) => {
    await route.fulfill({
      json: { ok: false, final: true, error: "Refused for the test" },
    });
  };
  await page.route("**/api/event", refuseLaunch);
  await sending(page, "the refused launch", () => prompt.press("Enter"));
  await expect(dialog).toBeVisible();
  await expect(prompt).toHaveJSProperty("value", PROMPT);
  await page.unroute("**/api/event", refuseLaunch);

  // The refusal stands over the words until the user comes back to them.
  await prompt.press("Enter");
  await sending(page, "the launch", () => prompt.press("Enter"));
  await expect(dialog).toBeHidden();

  const launches = await requested(served, "launch");
  expect(launches).toHaveLength(1);
  const detail = launches[0]!;
  const promptText = String(detail["prompt"] ?? "");
  delete detail["prompt"];
  const imageMatch = new RegExp(
    `^${PROMPT}\\n\\n!\\[Attached image\\]\\((/media/[0-9a-f]+\\.\\d+x\\d+\\.png)\\)$`,
  ).exec(promptText);
  expect(imageMatch).not.toBeNull();
  expect(
    fs.existsSync(path.join(served.pageDir, imageMatch![1]!.replace(/^\//, ""))),
  ).toBe(true);
  expect(detail["request"]).toBeTruthy();
  expect(detail["asked"]).toBeTruthy();
  delete detail["request"];
  delete detail["asked"];
  expect(detail).toEqual({});

  await newButton.click();
  await expect(prompt).toHaveJSProperty("value", "");
  await expect(picture).toHaveCount(0);
  await page.keyboard.press("Escape");
});

test("new session starts in the harness and model picked from its ⋯", async ({
  page,
  serve,
}) => {
  await page.addInitScript(EDITOR_ROOTS);
  const served = await serve(FLEET, ON_FLEET);
  const model = (id: string, name: string) => ({ id, name });
  await served.setData("fleet-sessions", {
    agent: null,
    sessions: [],
    models: {
      "claude-code": [model("opus", "Opus")],
      antigravity: [
        model("neon-high", "Gemini Neon (High)"),
        model("neon-low", "Gemini Neon (Low)"),
      ],
    },
  });
  await openPage(page, served.url);
  const dialog = page.getByRole("dialog", { name: "New session" });
  const prompt = textField(dialog, { name: "Prompt", exact: true });
  const options = dialog.getByRole("button", { name: "Options", exact: true });
  const harness = (name: string) => dialog.getByRole("radio", { name });
  const models = dialog.getByRole("combobox", { name: "Model" });
  const chosen = (name: string) =>
    dialog.getByRole("button", { name: `Options: ${name}` });
  await page.getByRole("button", { name: "New session" }).click();
  await writeField(prompt, PROMPT);

  // By pointer the caret stays in the words, and a pick moves nothing under it.
  await options.click();
  await expect(harness("Claude Code")).toBeChecked();
  const places = async () => [await field(), await harness("Codex").boundingBox()];
  const field = async () => (await prompt.boundingBox())!;
  const before = await places();
  await harness("Antigravity").click();
  await expect(harness("Antigravity")).toBeChecked();
  expect(await places()).toEqual(before);
  await expect(prompt).toBeFocused();

  // Escape puts the row away before the box, and so does writing on.
  await page.keyboard.press("Escape");
  await expect(harness("Codex")).toBeHidden();
  await expect(chosen("Antigravity")).toBeVisible();
  await chosen("Antigravity").click();
  await expect(harness("Antigravity")).toBeChecked();
  await page.keyboard.type(" once");
  await expect(harness("Codex")).toBeHidden();
  await expect(prompt).toHaveJSProperty("value", `${PROMPT} once`);

  // The words never run under the choice, which takes a row of its own once they reach it.
  const standing = () =>
    dialog.evaluate((box) => {
      const roots = (window as unknown as EditorRootsWindow).editorRoots!;
      const root = roots.get(box.querySelector("leaf-text")!)!;
      const name = box.querySelector(".lf-field-chosen")!.getBoundingClientRect();
      const walk = document.createTreeWalker(
        root.querySelector(".cm-content")!,
        NodeFilter.SHOW_TEXT,
      );
      const rows: DOMRect[] = [];
      while (walk.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(walk.currentNode);
        rows.push(...range.getClientRects());
      }
      const beside = rows.filter((row) => row.bottom > name.top);
      return beside.some((row) => row.right > name.left)
        ? "under"
        : beside.length > 0
          ? "beside"
          : "on its own row";
    });
  const stood = new Set<string>();
  for (let word = 0; word < 16; word += 1) {
    await page.keyboard.type(" again");
    await rendered(page);
    stood.add(await standing());
  }
  expect([...stood].toSorted()).toEqual(["beside", "on its own row"]);
  await writeField(prompt, PROMPT);

  // By key the row takes focus, and Return, as Escape, goes back to the words.
  await page.keyboard.press("Tab");
  await expect(chosen("Antigravity")).toBeFocused();
  // Its own ring is the only one: the words' goes as focus leaves them.
  expect((await ringsDrawn(page)).map((ring) => ring.focused)).toEqual([true]);
  await page.keyboard.press("Enter");
  await expect(harness("Antigravity")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(harness("Antigravity")).toBeHidden();
  await expect(prompt).toBeFocused();
  for (const key of ["Tab", "Enter"]) await page.keyboard.press(key);
  await expect(harness("Antigravity")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(models).toBeFocused();
  await models.selectOption("Gemini Neon (Low)");
  await page.keyboard.press("Enter");
  await expect(models).toBeHidden();
  await expect(prompt).toBeFocused();
  await expect(chosen("Antigravity · Gemini Neon (Low)")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // The choice stays with its words, and goes with them.
  await page.getByRole("button", { name: "New session" }).click();
  await expect(chosen("Antigravity · Gemini Neon (Low)")).toBeVisible();
  await sending(page, "the launch", () => prompt.press("Enter"));
  const [launch] = await requested(served, "launch");
  expect(launch).toMatchObject({
    prompt: PROMPT,
    harness: "antigravity",
    model: "neon-low",
  });
  await page.getByRole("button", { name: "New session" }).click();
  await expect(options).toBeVisible();
});

const shownRow = (page: Page) =>
  page.locator('lf-fleet .lf-fleet-row[aria-current="page"]');

test.describe("under a finger", () => {
  test.use({
    viewport: { width: 393, height: 659 },
    hasTouch: true,
    watchShifts: false,
  });

  test(
    "a tap outside New session closes it and presses nothing beneath",
    { tag: "@webkit" },
    async ({ page, serve }) => {
      const served = await serve(FLEET, ON_FLEET);
      await listPages(page, sessionPages({ "Cut the film": {} }));
      await openPage(page, served.url);
      const drawer = page.locator("lf-fleet .lf-fleet-ribbon [aria-expanded]");
      const row = page.locator("lf-fleet .lf-fleet-row", { hasText: "Cut the film" });
      const newButton = page.getByRole("button", { name: "New session" });
      const dialog = page.getByRole("dialog", { name: "New session" });
      const prompt = textField(dialog, { name: "Prompt", exact: true });

      await drawer.tap();
      await expect(row).toBeVisible();
      await newButton.tap();
      // With no room beside the button, the box stands whole under it.
      const button = (await newButton.boundingBox())!;
      const opened = (await dialog.boundingBox())!;
      expect(opened.y).toBeGreaterThanOrEqual(button.y + button.height);
      expect(opened.x).toBeGreaterThanOrEqual(0);
      expect(opened.x + opened.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      await writeField(prompt, PROMPT);
      await page.touchscreen.tap(...(await center(row)));
      await expect(dialog).toBeHidden();
      // A press on the row would have opened its page and closed the drawer.
      await newButton.tap();
      await expect(prompt).toHaveJSProperty("value", PROMPT);
      await expect(drawer).toHaveAttribute("aria-expanded", "true");
    },
  );

  for (const chosen of [false, true])
    test(
      `Send sends with the options open${chosen ? ", and one of them chosen" : ""}`,
      { tag: "@webkit" },
      async ({ page, serve }) => {
        const served = await serve(FLEET, ON_FLEET);
        await openPage(page, served.url);
        await page.locator("lf-fleet .lf-fleet-ribbon [aria-expanded]").tap();
        await page.getByRole("button", { name: "New session" }).tap();
        const dialog = page.getByRole("dialog", { name: "New session" });
        await writeField(textField(dialog, { name: "Prompt", exact: true }), PROMPT);
        await dialog.getByRole("button", { name: "Options" }).tap();
        const codex = dialog.getByRole("radio", { name: "Codex" });
        if (chosen) await codex.tap();
        await expect(codex).toBeVisible();
        const send = dialog.getByRole("button", { name: /^(Send|Start)/ });
        await sending(page, "the launch", async () =>
          page.touchscreen.tap(...(await center(send))),
        );
        await expect(dialog).toBeHidden();
      },
    );

  test(
    "Ask for a page waits for a tap on its row",
    { tag: "@webkit" },
    async ({ page, serve }) => {
      const served = await serve(FLEET, ON_FLEET);
      await served.setData("fleet-sessions", {
        agent: null,
        sessions: [
          {
            harness: "claude-code",
            session: "nests",
            name: "Count the nests",
            cwd: "/Users/max/workspace/aviary",
            changes: [],
            state: "awaiting_user",
          },
        ],
      });
      await listPages(page, [listed("a".repeat(32), "Cut the film")]);
      await openPage(page, served.url);
      await page.locator("lf-fleet .lf-fleet-ribbon [aria-expanded]").tap();
      const row = page.locator("lf-fleet .lf-fleet-unpaged");
      const ask = row.getByRole("button", { name: "Ask for a page" });
      await expect(row).toBeVisible();
      await expect(ask).toHaveCSS("opacity", "0");
      await row.tap({ position: { x: 60, y: 10 } });
      await expect(ask).toHaveCSS("opacity", "1");
      await sending(page, "the ask", () => ask.tap());
      await expect(row).toContainText("Page requested");
    },
  );
});

test("Fleet's keys go on working once there is nothing left to let go of", async ({
  page,
  serve,
}) => {
  const served = await serve(FLEET, ON_FLEET);
  const titles = ["Cut the film", "Fit the baffles", "Mount the poles"];
  await listPages(
    page,
    sessionPages(Object.fromEntries(titles.map((title) => [title, { questions: 1 }]))),
  );
  await openPage(page, served.url);
  const shown = shownRow(page).last();
  await expect(shown).toContainText("Cut the film");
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
  const filter = page.getByRole("searchbox", { name: "Find a page" });
  await page.keyboard.press("/");
  await page.keyboard.type("baffles");
  await page.keyboard.press("Enter");
  await page.locator("lf-fleet .lf-fleet-band-head").click();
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
    const [first, second] = sessionPages({
      "Cut the film": {},
      "Fit the baffles": {},
    });
    await listPages(page, [
      { ...first, url: film.baseUrl },
      { ...second, url: baffles.baseUrl },
    ]);
    await openPage(page, fleet.url);

    const next = page.getByRole("button", { name: "Next page" });
    const shown = page.locator(".lf-fleet-frame:not([inert])");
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
// Fleet's own page fills the window (packages/fleet/scripts/start.ts).
const FILLING = FLEET.replace("<html", '<html class="fleet-page"').replace(
  "</head>",
  "<style>main { --lf-full-height: 1; display: flex; flex-direction: column; block-size: 100dvh; padding: 0 }</style></head>",
);
const coverFoot = (page: Page, height: number) =>
  page.evaluate(
    (by) => (window as Window & { __cover?: (by: number) => void }).__cover?.(by),
    height,
  );

test(
  "on a phone held sideways, the chat's box shows between Fleet's bar and the keyboard",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const page = await browser.newPage({
      viewport: { width: 874, height: 362 },
      hasTouch: true,
      isMobile: browser.browserType().name() !== "firefox",
    });
    await page.addInitScript(OVERLAID_KEYBOARD);
    const { url } = await serve(FILLING, {
      ...ON_FLEET,
      events: [{ kind: "comment", author: "user", revision: 1, text: "Which cut?" }],
    });
    await listPages(page, sessionPages({ "Cut the film": {} }));
    await openPage(page, url);
    await page.locator(".lf-fleet-ribbon-trigger").tap();
    await page.locator(".lf-fleet-summary-row").tap();
    const summary = page.locator(".lf-fleet-summary");
    await expect(summary).toHaveAttribute("data-lf-shows", "both");
    const box = page.locator(".lf-fleet-chat leaf-text");
    const shows = async () => {
      await box.tap();
      await expect(box).toBeFocused();
      await coverFoot(page, 224);
      const foot = () => box.evaluate((node) => node.getBoundingClientRect().bottom);
      await expect.poll(foot).toBeLessThanOrEqual(362 - 224);
      await expect(box).toBeInViewport({ ratio: 1 });
      await box.blur();
      await coverFoot(page, 0);
      await expect(summary).toHaveAttribute("data-lf-shows", "both");
    };
    // The box under the list, and then the one in a thread.
    await shows();
    await page.locator(".lf-fleet-thread").tap();
    await expect(page.locator(".lf-fleet-log")).toBeVisible();
    await shows();
    // Leaf's icon and the chat stand on the pretend keyboard, which moves by no input of
    // theirs.
    await rendered(page);
    drainBrowserErrors(page, { code: "moved-without-input" });
  },
);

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
      const fleet = await serve(FILLING, {
        packages: ["ui", "fleet"],
        reading: false,
        lifetime: "persistent",
      });
      const [first] = sessionPages({ "Cut the film": {} });
      await listPages(page, [{ ...first, url: film.baseUrl }]);
      await openPage(page, fleet.url);

      const shown = page.locator(".lf-fleet-frame:not([inert])");
      const cover = (height: number) => coverFoot(page, height);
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
    const [first, second] = sessionPages({
      "Cut the film": {},
      "Fit the baffles": {},
    });
    await listPages(page, [
      { ...first, url: film.baseUrl },
      { ...second, url: baffles.baseUrl },
    ]);
    await openPage(page, fleet.url);

    const shown = page.locator(".lf-fleet-frame:not([inert])");
    const left = page.locator('.lf-fleet-frame[title="Cut the film"]').contentFrame();
    const at = () => left.locator("html").evaluate(() => location.hash);
    await expect(shown).toHaveAttribute("title", "Cut the film");
    await expect(page).toHaveTitle("Cut the film · Fleet");
    await left.getByRole("link", { name: "To the end" }).click();
    await expect(left.locator("#end")).toBeInViewport();
    await page
      .locator("lf-fleet .lf-fleet-row", { hasText: "Fit the baffles" })
      .click();
    await expect(shown).toHaveAttribute("title", "Fit the baffles");
    await expect(page).toHaveTitle("Fit the baffles · Fleet");
    await expect(shown).toBeFocused();

    await page.evaluate(() => history.back());
    await expect(shown).toHaveAttribute("title", "Cut the film");
    await expect(page).toHaveTitle("Cut the film · Fleet");
    await expect(shown).toBeFocused();
    await expect(left.locator("#end")).toBeInViewport();
    expect(await at()).toBe("#end");

    await page.evaluate(() => history.back());
    await expect.poll(at).toBe("");
    await expect(shown).toHaveAttribute("title", "Cut the film");

    await page.evaluate(() => history.forward());
    await expect.poll(at).toBe("#end");
    const finish = await page.evaluateHandle(() => {
      const held = Promise.withResolvers<void>();
      window.navigation.addEventListener(
        "navigate",
        (event) =>
          event.intercept({
            focusReset: "manual",
            scroll: "manual",
            handler: () => held.promise,
          }),
        { once: true },
      );
      history.forward();
      return held.resolve;
    });
    await expect(shown).toHaveAttribute("title", "Fit the baffles");
    await expect(shown).toBeFocused();

    // A user who moves to the rows stays on them, before the step finishes too.
    const row = shownRow(page).last();
    await row.focus();
    await page.evaluate(async (resolve) => {
      const step = window.navigation.transition;
      resolve();
      await step?.finished;
    }, finish);
    await rendered(page);
    await expect(row).toBeFocused();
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

test("Fleet arrives at the first question in line, and the strip goes to the next, keeping the loaded pages", async ({
  page,
  serve,
}) => {
  const film = await serve(leafPage("Cut the film", question("cut", "Which cut?")));
  const poles = await serve(
    leafPage(
      "Mount the poles",
      `${question("ladder", "Which ladder?")}<details id="more"><summary>More</summary>${question("pole", "Which pole?")}</details>`,
    ),
  );
  const served = await serve(FLEET, ON_FLEET);
  // As the server lists a question: by its widget, aimed at the group asking it.
  const asking = (id: string) => [
    {
      id: `widget:${id}`,
      kind: "widget",
      title: id,
      target: `${id}-ask`,
      thread: null,
    },
  ];
  const [first, second] = sessionPages({ "Cut the film": {}, "Mount the poles": {} });
  const cut = { ...first, url: film.baseUrl, questions: asking("cut") };
  const mount = { ...second, url: poles.baseUrl, questions: asking("pole") };
  const pages = [cut, mount];
  await listPages(page, pages);
  await openPage(page, served.url);
  const active = page.locator("lf-fleet iframe:not([inert])");
  const framed = active.contentFrame();
  const strip = page.getByRole("region", { name: "Waiting on you" });
  await expect(strip).toContainText("2 left");
  await expect(framed.locator("#cut-ask")).toBeInViewport();
  const loaded = await active.elementHandle();

  // Not now leaves the question for the end, and Next goes into a page Fleet has yet to
  // load, opening the fold its question stands in. A press of either made twice, or made
  // where the other stood, puts off nothing the user hasn't seen.
  const pressTwice = async (name: string) => {
    const [x, y] = await center(strip.getByRole("button", { name }));
    await page.mouse.click(x, y);
    await page.mouse.click(x, y, { delay: 150 });
  };
  await pressTwice("Not now");
  await expect(framed.locator("#cut-ask")).toBeInViewport();
  await pressTwice("Next");
  await expect(framed.locator("#pole-ask")).toBeFocused();
  await expect(strip).toContainText("1 left · 1 put off");

  // The page's later news leaves the fold as the user puts it.
  const fold = framed.locator("#more");
  await fold.locator("summary").click();
  await expect(fold).not.toHaveAttribute("open");
  await framed.locator("#ladder-1").click();
  await expect(framed.locator('#ladder-1 [aria-checked="true"]')).toBeVisible();
  await expect(fold).not.toHaveAttribute("open");

  // Once it is answered, one press goes back to the first, still loaded.
  pages[1] = { ...mount, questions: [] };
  const next = strip.getByRole("button", { name: "What you put off" });
  await expect(next).toBeVisible();
  await expect(strip).toContainText("1 put off");
  await next.click();
  await expect(framed.locator("#cut-ask")).toBeFocused();
  expect(await loaded?.evaluate((frame) => frame.isConnected)).toBe(true);
  await expect(strip).toContainText("Put off");

  pages[0] = { ...cut, questions: [] };
  await expect(strip).toContainText("No questions left");
});

test("Fleet arrives with the first question's thread open, and going on from another page returns to it", async ({
  page,
  serve,
}) => {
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
  const served = await serve(FLEET, ON_FLEET);
  const [asking, quiet] = sessionPages({
    "Sweep the floor": {},
    "Cut the film": {},
  });
  const wax = { id: "f1002001", kind: "message", title: "Wax", target: null };
  await listPages(page, [
    { ...asking, url: floor.baseUrl, questions: [{ ...wax, thread: wax.id }] },
    quiet,
  ]);
  await openPage(page, served.url);
  const framed = page.locator("lf-fleet iframe:not([inert])").contentFrame();
  const thread = framed.locator(".lf-page-thread");
  await expect(thread).toBeVisible();
  await page.keyboard.press("j");
  await expect(shownRow(page).last()).toContainText("Cut the film");
  await page.keyboard.press("s");
  await expect(thread).toBeVisible();
  await expect(page.locator("lf-fleet iframe:not([inert])")).toBeFocused();
});

test(
  "a click into the page from Fleet's search leaves what is open there, and the next closes it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    // A card fading away is still visible, and reduced motion takes it off at once.
    await page.emulateMedia({ reducedMotion: "reduce" });
    const plan = await serve(
      leafPage(
        "Plan",
        `<p id="floor">Sweep the floor.</p><p id="roof">Mend the roof.</p>
<div id="log" style="block-size: 4rem; overflow: auto">${"<p>Swept.</p>".repeat(9)}</div>`,
      ),
    );
    await appendComment(plan, "Which broom?", {
      anchor: { element: "floor", quote: "Sweep the floor." },
    });
    await appendComment(plan, "Who is coming?");
    const served = await serve(FLEET, ON_FLEET);
    const [row] = sessionPages({ Plan: {} });
    await listPages(page, [{ ...row, url: plan.baseUrl }]);
    await openPage(page, served.url);
    const shown = page.locator("lf-fleet iframe:not([inert])");
    await shown.contentFrame().locator("#roof").click();
    const frame = await contentFrameOf(shown);
    const roof = frame.locator("#roof");
    const words = { position: { x: 20, y: 8 } };
    await page.getByRole("button", { name: "Find" }).click();
    const search = page.locator("lf-fleet input");
    for (const [name, surface, open] of [
      [
        "a thread beside its words",
        frame.locator(".lf-page-thread").getByText("Which broom?"),
        () => frame.locator("#floor").click(words),
      ],
      [
        "a thread in the panel",
        frame.locator(".lf-page-thread").getByText("Who is coming?"),
        () => page.keyboard.press("t"),
      ],
      [
        "a comment being written",
        frame.locator(".lf-anchored-comment-box"),
        async () => {
          await roof.dblclick(words);
          await page.keyboard.press("c");
          await page.keyboard.type("With slate?");
        },
      ],
    ] as const)
      await test.step(name, async () => {
        await open();
        await expect(surface).toBeVisible();
        await search.click();
        // A block that scrolls takes focus from the click, where plain words take none.
        await frame.locator("#log").click();
        await rendered(frame);
        await expect(surface).toBeVisible();
        await roof.click();
        await expect(surface).toBeHidden();
      });
  },
);

test("a row's tooltip says what its session works on, beside the sidebar", async ({
  page,
  serve,
}) => {
  const served = await serve(FLEET, ON_FLEET);
  const titles = ["Cut the importer over", "Draft the minutes", "Survey notes"];
  await listPages(
    page,
    titles.map((title, n) =>
      listed("abc"[n]!.repeat(32), title, {
        state: "running",
        detail: "two agents are checking it",
        questions: ["q1"],
      }),
    ),
  );
  await openPage(page, served.url);

  const shown = page.locator(".lf-preview-face").filter({ visible: true });
  const row = page.locator("lf-fleet .lf-fleet-row", { hasText: "Draft the minutes" });
  const card = [/^Draft the minutes.*two agents are checking it · 1 question/];
  await row.hover();
  await expect(shown).toHaveText(card);
  const tip = (await shown.boundingBox())!;
  const at = (await row.boundingBox())!;
  expect(tip.x).toBeGreaterThanOrEqual(at.x + at.width);
  expect(tip.y + tip.height / 2).toBeGreaterThan(at.y);
  expect(tip.y + tip.height / 2).toBeLessThan(at.y + at.height);

  const more = page.getByRole("button", {
    name: "Details and actions for Draft the minutes",
  });
  await more.hover();
  await expect(shown).toHaveText(["Details and actions for Draft the minutes"]);

  // The ···'s tooltip stands over the middle of the row, so the pointer comes back by
  // the row's start.
  await row.hover({ position: { x: 8, y: 8 } });
  await expect(shown).toHaveText(card);
  await row.focus();
  await page.keyboard.press("Tab");
  await expect(more).toBeFocused();
  await expect(shown).toHaveText(["Details and actions for Draft the minutes"]);
});

test(
  "a session without a page shows Ask for a page under the pointer or the focus",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(FLEET, ON_FLEET);
    const session = (id: string, name: string, changes: unknown[] = []) => ({
      harness: "claude-code",
      session: id,
      name,
      cwd: "/Users/max/workspace/aviary",
      changes,
    });
    const change = { path: null, added: 0, removed: 0, state: "pushed" };
    await served.setData("fleet-sessions", {
      agent: null,
      sessions: [
        session("nests", "Count the nests", [
          { ...change, repository: "aviary", branch: "one", added: 1 },
          { ...change, repository: "site", branch: "two", removed: 2 },
        ]),
        session("owls", "Ring the owls"),
      ],
    });
    await listPages(page, [listed("a".repeat(32), "Cut the film")]);
    await openPage(page, served.url);
    await page.getByRole("button", { name: /^Sessions without a page/ }).click();
    const row = (name: string) =>
      page.locator("lf-fleet .lf-fleet-row-shell", { hasText: name });
    const ask = (name: string) =>
      row(name).getByRole("button", { name: "Ask for a page" });

    // Pointing at the row shows the button over what its session changed in all, and each
    // branch, by its repository where there are several, in the tooltip.
    await expect(row("Count the nests").locator(".lf-fleet-sub-end")).toHaveText(
      "+1 −2",
    );
    await expect(ask("Count the nests")).toHaveCSS("opacity", "0");
    await row("Count the nests").hover();
    await expect(ask("Count the nests")).toHaveCSS("opacity", "1");
    await expect(row("Count the nests").getByRole("listitem")).toHaveText([
      "aviary · one+1",
      "site · two −2",
    ]);

    // The press moves nothing: the row says so and its line counts come back.
    const parts = page.locator(
      "lf-fleet .lf-fleet-row-shell, lf-fleet .lf-fleet-sub-end",
    );
    const stood = await boxes(parts);
    await sending(page, "the ask", () => ask("Count the nests").click());
    await expect(row("Count the nests")).toContainText("Page requested");
    await expect(ask("Count the nests")).toHaveCount(0);
    await expect(row("Count the nests").locator(".lf-fleet-sub-end")).toHaveCSS(
      "opacity",
      "1",
    );
    expect(await boxes(parts)).toEqual(stood);

    // The button the press took away leaves focus on its row, so Tab goes on to the next.
    await expect(row("Count the nests")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(ask("Ring the owls")).toBeFocused();
    await expect(ask("Ring the owls")).toHaveCSS("opacity", "1");
    await sending(page, "the ask by keyboard", () => page.keyboard.press("Enter"));
    await expect(row("Ring the owls")).toBeFocused();
    await expect(row("Ring the owls")).toContainText("Page requested");
    expect(await requested(served, "ask")).toMatchObject([
      { harness: "claude-code", session: "nests" },
      { harness: "claude-code", session: "owls" },
    ]);
  },
);

test("the shown page stays while its server restarts", async ({ page, serve }) => {
  const served = await serve(FLEET, ON_FLEET);
  const survey = listed("c".repeat(32), "Survey notes");
  const pages = [listed("a".repeat(32), "Cut the importer over"), survey];
  await listPages(page, pages);
  await openPage(page, served.url);

  const row = page.locator("lf-fleet .lf-fleet-row", { hasText: "Survey notes" });
  await row.click();
  const box = page.frameLocator("lf-fleet iframe:not([inert])").locator("textarea");
  await box.click();
  await page.keyboard.type("Half a ");

  // A restarting server takes its page off the list, and the user goes on writing.
  pages.splice(pages.indexOf(survey), 1);
  await expect(row).toHaveCount(0);
  await page.keyboard.type("comment");
  await expect(box).toHaveValue("Half a comment");
  await expect(page).toHaveURL(/[?&]page=c{12}(&|$)/);

  // Back on the list, it is still the page shown, as the user left it.
  pages.push(survey);
  await expect(row).toHaveAttribute("aria-current", "page");
  await page.keyboard.type(", kept");
  await expect(box).toHaveValue("Half a comment, kept");
});

// WebKit paints white a frame whose empty first document has another color scheme
// than the page round it, so the stage would flash until the page arrives.
test(
  "a page loading in a dark browser shows no white frame",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await serve(FLEET, ON_FLEET);
    const survey = "c".repeat(32);
    await page.emulateMedia({ colorScheme: "dark" });
    await listPages(page, [
      listed("a".repeat(32), "Cut the importer over"),
      listed(survey, "Survey notes"),
    ]);
    await openPage(page, served.url);
    await expect(shownRow(page)).toContainText("Cut the importer over");

    // The page never arrives, so the frame holds its empty first document.
    const frameUrl = `**/api/samples/${survey}/**`;
    await page.route(frameUrl, () => {});
    const asked = page.waitForRequest(frameUrl);
    await page.locator("lf-fleet .lf-fleet-row", { hasText: "Survey notes" }).click();
    await asked;
    const drawn = await page.locator("lf-fleet iframe:not([inert])").screenshot();
    const { pixels } = await samplePng(page, drawn, [[200, 200]]);
    expect(Math.max(...pixels[0]!)).toBeLessThan(60);
  },
);

test("a band arriving above a scrolled list anchors rows and keeps the pinned head still", async ({
  page,
  serve,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const served = await serve(FLEET, ON_FLEET);
  const pages = Array.from({ length: 30 }, (_, n) =>
    listed(n.toString(16).padStart(32, "0"), `Worker ${String(n).padStart(2, "0")}`, {
      state: "running",
    }),
  );
  await listPages(page, pages);
  await openPage(page, served.url);

  const list = page.locator("lf-fleet .lf-fleet-list");
  const runningBand = page.locator("lf-fleet .lf-fleet-band", {
    has: page.locator(".lf-fleet-band-label", { hasText: "Running" }),
  });
  const runningHead = runningBand.locator("> .lf-rows-head");
  const worker00 = page.locator("lf-fleet .lf-fleet-row-shell", {
    hasText: "Worker 00",
  });
  const worker15 = page.locator("lf-fleet .lf-fleet-row-shell", {
    hasText: "Worker 15",
  });
  await worker15.evaluate((row) => row.scrollIntoView({ block: "center" }));
  await rendered(page);

  const listTop = (await list.boundingBox())!.y;
  expect(Math.round((await runningHead.boundingBox())!.y)).toBe(Math.round(listTop));
  const rowBefore = (await worker15.boundingBox())!.y;

  // A new band arrives above Running, whose head takes a margin over it; scroll anchoring
  // holds Worker 15 in place because Running's band box keeps its own.
  pages.push(listed("f".repeat(32), "Gate check", { questions: ["q1"] }));
  const needsAttention = page.locator("lf-fleet .lf-fleet-band", {
    has: page.locator(".lf-fleet-band-label", { hasText: "Needs attention" }),
  });
  await expect(needsAttention).toBeVisible();
  await rendered(page);
  const rowAfter = (await worker15.boundingBox())!.y;
  // Scroll anchoring snaps scrollTop to layout pixels, so allow 1px of rounding.
  expect(Math.abs(rowAfter - rowBefore)).toBeLessThanOrEqual(1);
  expect(Math.round((await runningHead.boundingBox())!.y)).toBe(Math.round(listTop));

  // Hovering inside the rail holds Worker 00's move to Needs attention until the user
  // leaves the rail; leaving glides Worker 00 without gliding the pinned Running head.
  await page.evaluate(() => {
    const seen: { glide: string; transform: string | undefined }[] = [];
    (window as unknown as { __glides: typeof seen }).__glides = seen;
    const orig = Element.prototype.animate;
    Element.prototype.animate = function (
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions,
    ) {
      const glide = this.getAttribute("data-lf-glide");
      if (glide) {
        const first = Array.isArray(keyframes)
          ? (keyframes[0]?.transform as string | undefined)
          : undefined;
        seen.push({ glide, transform: first });
      }
      return orig.call(this, keyframes, options);
    };
  });
  await worker15.hover();
  pages[0] = listed("0".repeat(32), "Worker 00", {
    state: "running",
    questions: ["q2"],
  });
  // Wait for the held update to draw on Worker 00 while it is still pinned inside Running.
  await expect(worker00.locator(".lf-fleet-count")).toHaveText("1");
  await expect(needsAttention.locator(".lf-fleet-band-count")).toHaveText("1");
  await page.mouse.click(900, 400);
  await expect(needsAttention.locator(".lf-fleet-band-count")).toHaveText("2");
  await rendered(page);

  const glides = await page.evaluate(
    () =>
      (window as unknown as { __glides: { glide: string; transform?: string }[] })
        .__glides,
  );
  expect(glides.some(({ glide }) => glide.includes("0".repeat(32)))).toBe(true);
  expect(glides.filter(({ glide }) => glide === "band:working")).toEqual([]);
});

test("a working session wears a halo no larger than a finished one's mark, and its counts look like any other", async ({
  page,
  serve,
}) => {
  const served = await serve(FLEET, ON_FLEET);
  const prose = { session: "prose", name: "Campaign: prose" };
  await listPages(page, [
    listed("a".repeat(32), "Fit the baffles", {
      questions: ["q1", "q2"],
      step: { kind: "awaiting_user", since: null },
    }),
    listed("d".repeat(32), "Draft the minutes", {
      questions: ["q1"],
      ...prose,
    }),
    listed("e".repeat(32), "Review the schema", {
      state: "running",
      ...prose,
    }),
    listed("f".repeat(32), "Count the nests", { questions: ["q1"] }),
  ]);
  await openPage(page, served.url);

  const bafflesCounts = page
    .locator(".lf-fleet-row", { hasText: "Fit the baffles" })
    .locator(".lf-fleet-count");
  await expect(bafflesCounts).toHaveText([">_", "2"]);

  const mark = page
    .locator(".lf-fleet-row", { hasText: "Campaign: prose" })
    .locator(".lf-fleet-mark");
  await expect(mark).toHaveAttribute("data-lf-mark-kind", "running");
  // Halfway through a pulse, where it is brightest, the halo looks no larger than the
  // mark of a session that waits on the user. Its light fades out past the mark, so each
  // is measured where it is at least half as strong as at its strongest. At the size the
  // maintainer set by eye, that reaches a pixel more than the mark.
  await mark.locator("svg").evaluate((halo) => {
    const [pulse] = halo.getAnimations();
    pulse!.pause();
    pulse!.currentTime = Number(pulse!.effect!.getComputedTiming().duration) / 2;
  });
  const drawnSize = async (shape: Locator) => {
    const box = (await shape.boundingBox())!;
    const side = Math.round(box.width) + 12;
    const clip = { x: box.x - 6, y: box.y - 6, width: side, height: side };
    const shot = await page.screenshot({ clip, scale: "css" });
    const { width, pixels } = await sampleRect(page, shot, [0, 0, side, side]);
    const strength = pixels.map((pixel) =>
      Math.max(...pixel.map((channel, n) => Math.abs(channel - pixels[0]![n]!))),
    );
    const half = Math.max(...strength) / 2;
    const drawn = strength.flatMap((strong, at) => (strong >= half ? [at] : []));
    const span = (along: number[]) => Math.max(...along) - Math.min(...along) + 1;
    return Math.max(
      span(drawn.map((at) => at % width)),
      span(drawn.map((at) => Math.floor(at / width))),
    );
  };
  const waiting = page
    .locator('.lf-fleet-mark[data-lf-mark-kind="waiting_me"]')
    .first();
  const halo = await drawnSize(mark);
  expect(halo).toBeGreaterThan(4);
  expect(halo).toBeLessThanOrEqual((await drawnSize(waiting)) + 1);
  const minutesCount = page
    .locator(".lf-fleet-row", { hasText: "Draft the minutes" })
    .locator(".lf-fleet-count");
  const ground = await bafflesCounts
    .last()
    .evaluate((count) => getComputedStyle(count).background);
  await expect(minutesCount).toHaveCSS("background", ground);
});

test.describe("the summary", () => {
  const POLES = "a".repeat(32);
  const CENSUS = "b".repeat(32);
  const PAGES = [
    listed(POLES, "Fit the baffles", { questions: ["Which bracket?"] }),
    listed(CENSUS, "Winter visitors", { questions: ["Which feeder?"] }),
  ];
  const ORDERED = leafPage(
    "Fleet",
    '<lf-fleet id="fleet" source="fleet-order" answers="fleet-answers" sessions="fleet-sessions"></lf-fleet>',
    { layout: "workspace" },
  );
  const SQUIRRELS = {
    id: "squirrels",
    title: "Keep squirrels off",
    says: "Eleven of 14 poles are fitted.",
  };
  const SURVEY = {
    id: "survey",
    title: "Publish the survey",
    says: "The photos are counted.",
  };
  const SEED = {
    id: "seed",
    title: "Keep the feeders full",
    says: "Two bags are left. More come on Friday.",
  };

  test.describe("as the rows settle", () => {
    // They settle a moment after the last key there, with no input.
    test.use({ watchShifts: false });

    test(
      "the list moves on once the pointer has gone to Summary, and its strip goes to what waits",
      { tag: "@firefox" },
      async ({ page, serve }) => {
        const served = await serve(ORDERED, ON_FLEET);
        const pages = [listed(POLES, "Fit the baffles", { state: "running" })];
        await listPages(page, pages);
        await openPage(page, served.url);
        const band = page.locator("lf-fleet .lf-fleet-band", {
          hasText: "Needs attention",
        });
        await page.getByRole("button", { name: /^Summary/ }).click();
        const strip = page.getByRole("region", { name: "Waiting on you" });
        await expect(strip).toHaveText("No questions left");
        await page.mouse.move(900, 400);
        pages[0] = listed(POLES, "Fit the baffles", { questions: ["Which bracket?"] });
        await expect(band).toContainText("Fit the baffles");

        // A press that leaves focus in the sidebar holds the rows for a moment only.
        const find = page.getByRole("button", { name: "Find a page" });
        await find.click();
        await find.click();
        await page.mouse.move(900, 400);
        pages.push(listed(CENSUS, "Winter visitors", { questions: ["Which feeder?"] }));
        await expect(band).toContainText("Winter visitors");

        // Focus goes with its row to another band.
        const baffles = page.locator("lf-fleet .lf-fleet-row", {
          hasText: "Fit the baffles",
        });
        await baffles.focus();
        pages[0] = listed(POLES, "Fit the baffles", { state: "running" });
        await expect(band).not.toContainText("Fit the baffles");
        await expect(baffles).toBeFocused();
        pages[0] = listed(POLES, "Fit the baffles", { questions: ["Which bracket?"] });
        await expect(band).toContainText("Fit the baffles");

        await expect(strip).toContainText("Which bracket?");
        await strip.getByRole("button", { name: "Next" }).click();
        await expect(shownRow(page)).toContainText("Fit the baffles");
      },
    );
  });

  /** Fleet with the agent's goals, each session under its own. Nothing serves the first,
   *  so it has nothing to decide. */
  const serveGoals = async (
    serve: (html: string, on: typeof ON_FLEET) => Promise<ServedPage>,
  ) => {
    const served = await serve(ORDERED, ON_FLEET);
    const placed = (key: string, title: string, goal: string, question: string) => ({
      session: `session-${key}`,
      title,
      why: "One pick",
      turn: null,
      goal,
      waiting: { questions: [`${key}:widget:${question}`], unread: [] },
    });
    const order = {
      goals: [SEED, SQUIRRELS, SURVEY],
      order: [
        placed(CENSUS, "Winter visitors", SURVEY.id, "Which feeder?"),
        placed(POLES, "Fit the baffles", SQUIRRELS.id, "Which bracket?"),
      ],
    };
    await served.run([
      "data",
      "set",
      served.pageDir,
      "fleet-order",
      "--text",
      JSON.stringify(order),
    ]);
    return served;
  };

  const summaryOf = (page: Page) => {
    const view = page.getByRole("region", { name: "Summary" });
    return {
      view,
      // The chat's one box, whether it starts a thread or replies in the one open.
      box: view.locator(".lf-fleet-chat leaf-text"),
      goal: (title: string) =>
        view.locator(".lf-fleet-goal").filter({
          has: page.getByRole("heading", { name: title }),
        }),
      said: (words: string) => view.locator(".lf-msg").filter({ hasText: words }),
      list: view.getByRole("navigation", { name: "Threads" }),
      rows: view.locator(".lf-fleet-thread"),
      row: (name: string) => view.locator(".lf-fleet-thread").filter({ hasText: name }),
      title: view.locator(".lf-fleet-chat-bar h2"),
      back: view.getByRole("button", { name: "Back to your threads" }),
      // Where the page stands among the browser's steps back and forward.
      entry: () => page.evaluate(() => navigation.currentEntry!.index),
      options: view.getByRole("button", { name: "Summary options" }),
      show: (side: string) => view.getByRole("radio", { name: side }),
    };
  };

  /** The user leaves the window, wherever the pointer rests. */
  const lookAway = (page: Page) =>
    page.evaluate(() => {
      const hasFocus = document.hasFocus;
      document.hasFocus = () => false;
      window.dispatchEvent(new Event("blur"));
      document.hasFocus = hasFocus;
    });

  /** Messages the user sent on Fleet's page, oldest first. */
  const askEarlier = async (served: ServedPage, questions: readonly string[]) => {
    for (const [n, text] of questions.entries())
      await served.appendEvent({
        id: `asked-${n}`,
        kind: "comment",
        author: "user",
        revision: 1,
        text,
      });
  };

  test("a link the agent gives to a page Fleet lists opens it in Fleet", async ({
    page,
    serve,
  }) => {
    const served = await serveGoals(serve);
    await askEarlier(served, ["who fits the baffles?"]);
    await appendAgentReply(
      served,
      "asked-0",
      `[Fit the baffles](?page=${POLES.slice(0, 12)}) does.`,
    );
    await listPages(page, PAGES);
    await openPage(page, withPage(served.url, "summary"));
    await summaryOf(page).row("who fits").click();
    await page.getByRole("link", { name: "Fit the baffles" }).click();
    await expect(shownRow(page)).toContainText("Fit the baffles");
    expect(page.context().pages()).toHaveLength(1);
  });

  test("a thread opens in place of the list, and the way back returns the user to its row", async ({
    page,
    serve,
  }) => {
    const served = await serveGoals(serve);
    await askEarlier(
      served,
      Array.from({ length: 16 }, (_, n) => `question ${n} of the day`),
    );
    await listPages(page, PAGES);
    await openPage(page, withPage(served.url, "summary"));
    const { box, list, row, rows, title, back, entry } = summaryOf(page);
    const scrolled = () => list.evaluate((node) => node.scrollTop);
    const arrived = await entry();

    // The box under the list says the key that enters it from anywhere.
    await expect(list).toBeVisible();
    await expect(box).toHaveCount(1);
    await expect(box.locator(".lf-key-badge")).toHaveText("c");
    await page.keyboard.press("c");
    await expect(box).toBeFocused();
    await page.keyboard.type("half");
    await page.keyboard.press("Shift+Tab");
    await expect(rows.first()).toBeFocused();

    await list.evaluate((node) => node.scrollTo(0, node.scrollHeight));
    const at = await scrolled();
    expect(at).toBeGreaterThan(0);
    const first = row("question 0 of");
    await first.click();
    await expect(title).toHaveText("question 0 of the day");
    await expect(list).toBeHidden();
    await expect(box).toHaveCount(1);
    await expect(box).toBeFocused();
    await expect(box).toHaveJSProperty("value", "");
    await page.keyboard.type("the wide one");

    // Each way back stands the list as it was, and leaves no step on it for the browser's.
    await back.click();
    await expect(first).toBeFocused();
    await expect(first).toContainText("Draft");
    await expect(box).toHaveJSProperty("value", "half");
    expect(await scrolled()).toBe(at);
    expect(await entry()).toBe(arrived);
    await page.goForward();
    await expect(title).toHaveText("question 0 of the day");
    await page.goBack();
    await expect(first).toBeFocused();
    expect(await entry()).toBe(arrived);

    await page.keyboard.press("ArrowUp");
    await expect(row("question 1 of")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(title).toHaveText("question 1 of the day");
    // The rows come into order while the user is away from the window, however the pointer
    // rests, and the browser's Back still finds the one they left by.
    await appendAgentReply(served, "asked-5", "Yes.");
    await expect(back.getByLabel("1 thread for you")).toBeVisible();
    await lookAway(page);
    await page.goBack();
    await expect(rows.first()).toContainText("question 5 of");
    await expect(row("question 1 of")).toBeFocused();
    expect(await scrolled()).toBe(at);

    await page.keyboard.press("Enter");
    await expect(box).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(title).toHaveText("question 1 of the day");
    await page.keyboard.press("Escape");
    await expect(row("question 1 of")).toBeFocused();
    expect(await scrolled()).toBe(at);
    expect(await entry()).toBe(arrived);
  });

  test("a browser with no navigation history to read still goes back to the list", async ({
    page,
    serve,
  }) => {
    // As Safari before 26.2.
    await page.addInitScript(() =>
      Object.defineProperty(window, "navigation", { value: undefined }),
    );
    const served = await serveGoals(serve);
    await askEarlier(served, ["did it merge?"]);
    await listPages(page, PAGES);
    await openPage(page, withPage(served.url, "summary"));
    const { list, row, title, back } = summaryOf(page);
    await row("did it merge?").click();
    await expect(title).toHaveText("did it merge?");
    await back.click();
    await expect(list).toBeVisible();
    await expect(row("did it merge?")).toBeFocused();
  });

  test("the box under the list starts a thread and takes the user into it", async ({
    page,
    serve,
  }) => {
    const served = await serveGoals(serve);
    await askEarlier(served, ["did it merge?"]);
    await listPages(page, PAGES);
    await openPage(page, withPage(served.url, "summary"));
    const { view, box, rows, title, said, goal } = summaryOf(page);

    await writeField(box, "what holds the poles?");
    await sending(page, "the new thread", () => page.keyboard.press("Enter"));
    await expect(title).toHaveText("what holds the poles?");
    await expect(said("what holds the poles?")).toBeInViewport({ ratio: 1 });
    await expect(box).toHaveCount(1);
    await expect(box).toBeFocused();
    await page.keyboard.type("and how much?");
    await sending(page, "the reply", () => page.keyboard.press("Enter"));
    const [started, replied] = (await served.readEvents()).slice(-2);
    expect(started?.["anchor"]).toBeUndefined();
    expect(replied?.["parent"]).toBe(started?.id);
    // The list the user sent it from is a step back.
    await page.goBack();
    await expect(rows.last()).toBeFocused();
    await expect(rows.last()).toContainText("what holds the poles?");
    await expect(box).toHaveJSProperty("value", "");

    // A goal picked out beside it takes the key for a comment of its own, one with
    // nothing to decide too.
    await goal(SEED.title).getByText(SEED.says).click();
    await page.keyboard.press("c");
    await expect(box).not.toBeFocused();
    await page.keyboard.insertText("are two enough?");
    await sending(page, "the comment", () => page.keyboard.press("Enter"));
    await expect(title).toHaveText("are two enough?");
    await expect(view.locator(".lf-fleet-about")).toHaveText(SEED.title);
  });

  test("Resolve returns the user to the thread's row, which keeps its place", async ({
    page,
    serve,
  }) => {
    const served = await serveGoals(serve);
    await askEarlier(served, ["did it merge?", "which bracket fits?", "is it dry?"]);
    await listPages(page, PAGES);
    await openPage(page, withPage(served.url, "summary"));
    const { view, list, row, rows, title, box } = summaryOf(page);
    const resolved = list.locator("[aria-expanded]", { hasText: "Resolved" });
    const stood = await rows.allInnerTexts();
    const middle = stood.findIndex((words) => words.includes("which bracket fits?"));

    await row("which bracket fits?").click();
    const press = view.getByRole("button", { name: "Resolve", exact: true });
    await sending(page, "the resolve", () => press.click());
    await expect(row("which bracket fits?")).toBeFocused();
    await expect(rows.nth(middle)).toContainText("which bracket fits?");
    await expect(resolved).toHaveCount(0);

    await sending(page, "the undo", () => page.keyboard.press("ControlOrMeta+z"));
    await expect(title).toHaveText("which bracket fits?");
    await view.locator(".lf-msg").click();
    await sending(page, "the key", () => page.keyboard.press("r"));
    await expect(row("which bracket fits?")).toBeFocused();

    // Leaf's keys for a thread: `r` only resolves, and `R` reopens.
    await row("which bracket fits?").click();
    await view.locator(".lf-msg").click();
    await page.keyboard.press("r");
    const reopen = view.getByRole("button", { name: "Reopen", exact: true });
    await expect(reopen).toHaveAttribute("aria-keyshortcuts", /Shift\+r/);
    await sending(page, "the reopening", () => page.keyboard.press("Shift+r"));
    await expect(press).toBeVisible();
    await sending(page, "the key", () => page.keyboard.press("r"));
    await expect(row("which bracket fits?")).toBeFocused();

    await page.reload();
    await waitUntilReady(page);
    await expect(resolved).toHaveText("Resolved1");
    await expect(row("which bracket fits?")).toHaveCount(0);
    // The list is one stop for Tab, and its arrows go on to Resolved.
    await rows.first().focus();
    await page.keyboard.press("Tab");
    await expect(box).toBeFocused();
    await rows.last().focus();
    await page.keyboard.press("ArrowDown");
    await expect(resolved).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(rows.last()).toContainText("which bracket fits?");
  });

  test("a long thread opens at what is new", async ({ page, serve }) => {
    const served = await serveGoals(serve);
    await askEarlier(served, ["how did it go?"]);
    const long = "Every pole on the north side held through the night. ".repeat(20);
    const report = (day: number) =>
      appendAgentReply(served, "asked-0", `Day ${day}. ${long}`);
    await report(1);
    await served.appendEvent({
      kind: "reply",
      author: "user",
      parent: "asked-0",
      revision: 1,
      text: "and then?",
    });
    await report(2);
    await report(3);
    await listPages(page, PAGES);
    await openPage(page, withPage(served.url, "summary"));
    const { view, said, row, box } = summaryOf(page);
    const log = view.locator(".lf-fleet-log");
    const under = async (words: string) =>
      (await said(words).boundingBox())!.y - (await log.boundingBox())!.y;
    await row("how did it go?").click();
    await expect.poll(() => under("Day 2.")).toBeLessThan(24);
    expect(await under("Day 2.")).toBeGreaterThanOrEqual(0);
    await view.getByRole("button", { name: "Go to the latest message" }).click();
    await expect(said("Day 3.")).not.toContainClass("lf-unread");
    await expect(box).toBeFocused();

    // So does one the user comes back to from a page, with no step taken to the thread.
    await page
      .locator("lf-fleet .lf-fleet-row")
      .filter({ hasText: "Winter visitors" })
      .click();
    await expect(view).toHaveCount(0);
    await report(4);
    await report(5);
    const summary = page.locator("lf-fleet .lf-fleet-summary-row");
    await expect(summary.getByLabel("1 thread for you")).toBeVisible();
    await summary.click();
    await expect(said("Day 5.")).toHaveCount(1);
    await expect.poll(() => under("Day 4.")).toBeLessThan(24);
    expect(await under("Day 4.")).toBeGreaterThanOrEqual(0);

    await test.step("the reply box stands whole over messages passing under it", async () => {
      await page.setViewportSize({ width: 1200, height: 600 });
      // Focus in the thread would show its edges whole.
      await expect(view).toBeFocused();
      /** The box and the ground beside it, as wide as the messages. */
      const foot = async () => {
        const { x, width } = (await said("Day 1.").boundingBox())!;
        const { y, height } = (await box.boundingBox())!;
        // Leaf's icon stands over its corner, and its words come and go meanwhile.
        const style = ".lf-floating-panel { opacity: 0 !important }";
        return page.screenshot({ clip: { x, y, width, height }, style });
      };
      await log.evaluate((node) => void (node.scrollTop = node.scrollHeight));
      await expect(log).not.toHaveAttribute("data-lf-more-below", /.*/);
      const atEnd = await foot();
      // The ground of the user's own message differs from the box's.
      const below = async () =>
        (await said("and then?").boundingBox())!.y - (await box.boundingBox())!.y;
      await log.evaluate(
        (node, by) => void (node.scrollTop += by),
        (await below()) - 8,
      );
      await expect.poll(below).toBeCloseTo(8, 0);
      await expect(log).toHaveAttribute("data-lf-more-below", "");
      expect((await foot()).equals(atEnd)).toBe(true);
    });
  });

  test("on Fleet's own page, every box stands on the one color that tells it from the page", async ({
    page,
    serve,
  }) => {
    const served = await serve(
      ORDERED.replace("<html", '<html class="fleet-page"'),
      ON_FLEET,
    );
    await askEarlier(served, ["did it merge?"]);
    await appendAgentReply(served, "asked-0", "Yes, at noon.");
    await listPages(page, PAGES);
    await openPage(page, withPage(served.url, "summary"));
    const { view, box, row } = summaryOf(page);
    /** The ground `field` is written on, held by whichever box round it paints one. */
    const ground = (field: Locator) =>
      field.evaluate((node) => {
        const clear = "rgba(0, 0, 0, 0)";
        let at: Element = node;
        while (getComputedStyle(at).backgroundColor === clear) at = at.parentElement!;
        return getComputedStyle(at).backgroundColor;
      });
    const chat = await ground(box);
    await row("did it merge?").click();
    const reply = await ground(textField(view, { name: "Reply", exact: true }));
    await page.getByRole("button", { name: "New session" }).click();
    const dialog = page.getByRole("dialog", { name: "New session" });
    const launch = await ground(textField(dialog, { name: "Prompt", exact: true }));
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await page.locator(".lf-fp-icon").click();
    const field = page.locator(".lf-fp-field leaf-text").filter({ visible: true });
    await field.click();
    await expect(field).toBeFocused();
    const panel = await ground(field);
    expect({ chat, reply, launch }).toEqual({
      chat: panel,
      reply: panel,
      launch: panel,
    });

    // The color is Fleet's page's own, so without its mark no box wears it. An unmarked
    // page shows it: taking the mark off this one would also unfix Fleet's frame and move it.
    const unmarked = await serve(ORDERED, ON_FLEET);
    await openPage(page, withPage(unmarked.url, "summary"));
    await page.locator(".lf-fp-icon").click();
    await field.click();
    await expect(field).toBeFocused();
    expect(await ground(field)).not.toBe(panel);
    expect(await ground(box)).toBe(await tokenColor(page, "--lf-card"));
  });

  test.describe("as sessions ask and go quiet", () => {
    // What arrives, and the moves held until the user looks away, come with no input the
    // shift watch hears.
    test.use({ watchShifts: false });

    test("a goal keeps its place as its questions come and go", async ({
      page,
      serve,
    }) => {
      const served = await serveGoals(serve);
      const pages = [...PAGES];
      await listPages(page, pages);
      await openPage(page, withPage(served.url, "summary"));
      const { view, goal } = summaryOf(page);
      const goals = view.locator(".lf-fleet-goal");
      await expect(goals).toContainText([SEED.title, SQUIRRELS.title, SURVEY.title]);
      const count = goal(SURVEY.title).getByText("1", { exact: true });
      await expect(count).toBeVisible();
      const stood = await boxes(goals);
      pages[1] = listed(CENSUS, "Winter visitors");
      await expect(count).toBeHidden();
      expect(await boxes(goals)).toEqual(stood);
    });

    test("a message arriving shows at the thread's end, and moves nothing further up", async ({
      page,
      serve,
    }) => {
      const served = await serveGoals(serve);
      await askEarlier(served, ["how did it go?"]);
      const long = "Every pole on the north side held through the night. ".repeat(6);
      for (const n of [1, 2, 3, 4, 5, 6])
        await appendAgentReply(served, "asked-0", `Day ${n}. ${long}`);
      await openPage(page, withPage(served.url, "summary"));
      const { said, row } = summaryOf(page);
      await row("how did it go?").click();
      await expect(said("Day 1.")).toBeInViewport();
      await page
        .locator(".lf-fleet-log")
        .evaluate((log) => void (log.scrollTop = log.scrollHeight));
      await appendAgentReply(served, "asked-0", "Day 7, and all is well.");
      await expect(said("Day 7,")).toBeInViewport({ ratio: 1 });

      await said("Day 2.").scrollIntoViewIfNeeded();
      const stood = await said("Day 2.").boundingBox();
      await appendAgentReply(served, "asked-0", "Day 8 brought snow.");
      await expect(
        page.locator("lf-fleet .lf-fleet-summary-row").getByLabel("1 thread for you"),
      ).toBeVisible();
      expect(await said("Day 2.").boundingBox()).toEqual(stood);
    });

    test("news in the list shows in its row, and a thread that starts stands under the open ones", async ({
      page,
      serve,
    }) => {
      const served = await serveGoals(serve);
      await askEarlier(served, ["did it merge?", "which bracket fits?", "is it dry?"]);
      await openPage(page, withPage(served.url, "summary"));
      const { row, rows, list } = summaryOf(page);
      await expect(rows).toHaveCount(3);
      const stood = await boxes(rows);

      // It holds the rows for someone in the sidebar too, and as they cross to the chat.
      await page.locator("lf-fleet .lf-fleet-summary-row").hover();
      await appendAgentReply(served, "asked-1", "The wide one fits. ".repeat(12));
      await expect(row("The wide one fits.")).toHaveText(/^which bracket fits\?/);
      await list.hover();
      expect(await boxes(rows)).toEqual(stood);

      await appendComment(served, "Snow on Friday.", { author: "agent" });
      await expect(rows).toHaveCount(4);
      await expect(rows.last()).toContainText("Snow on Friday.");
      expect((await boxes(rows)).slice(0, 3)).toEqual(stood);
    });
  });

  test(
    "a page shown in its place closes the chat's thread, which Forward and a reload open again",
    { tag: "@firefox" },
    async ({ page, serve }) => {
      const served = await serveGoals(serve);
      await askEarlier(served, ["is the sweep on?"]);
      await listPages(page, PAGES);
      await openPage(page, withPage(served.url, "summary"));
      const { view, box, options, show } = summaryOf(page);
      const pageAlone = async (key: string) => {
        await expect(view).toHaveCount(0);
        await expect(page).toHaveURL(new RegExp(`page=${key.slice(0, 12)}$`));
        await expect(page.locator(".lf-fp-view")).toHaveCount(0);
      };
      const inThread = view.locator(".lf-fleet-log :focus");

      // A message sent from the chat's box opens its thread there.
      await writeField(box, "why is it so narrow?");
      await sending(page, "the message", () => page.keyboard.press("Enter"));
      await expect(page).toHaveURL(/thread=/);
      await page
        .locator("lf-fleet .lf-fleet-row")
        .filter({ hasText: "Winter visitors" })
        .click();
      await pageAlone(CENSUS);

      // So does one a key takes the user to.
      await page.getByRole("button", { name: "Summary" }).click();
      await expect(page).toHaveTitle("Fleet");
      await page.keyboard.press("t");
      await expect(inThread).toContainText("is the sweep on?");
      // The key's move to the thread is a step of its own.
      await page.evaluate(() => history.go(-2));
      await pageAlone(CENSUS);
      await page.evaluate(() => history.go(2));
      await expect(inThread).toContainText("is the sweep on?");
      await page.reload();
      await waitUntilReady(page);
      await expect(inThread).toContainText("is the sweep on?");

      // A link to it shows it on a phone too, which has room for Goals or the chat.
      const phone = await page.context().newPage();
      await phone.setViewportSize({ width: 402, height: 714 });
      await listPages(phone, PAGES);
      await openPage(phone, `${withPage(served.url, "summary")}#thread=asked-0`);
      await expect(summaryOf(phone).said("is the sweep on?")).toBeVisible();
      await phone.close();

      // Goals puts the chat away, and Back returns the user to Goals.
      await options.click();
      await show("Goals").click();
      await page.keyboard.press("Escape");
      await expect(options).toBeFocused();
      await expect(page).toHaveURL(/page=summary$/);
      await page
        .locator("lf-fleet .lf-fleet-row")
        .filter({ hasText: "Winter visitors" })
        .click();
      await pageAlone(CENSUS);
      await page.goBack();
      await expect(view).toHaveAttribute("data-lf-shows", "goals");
      await page.keyboard.press("t");
      await expect(inThread).toHaveCount(1);
      // The agent ranks Winter visitors first.
      await page.keyboard.press("s");
      await pageAlone(CENSUS);
    },
  );

  test("the switch waits behind the ⋯, which says what waits in a hidden chat", async ({
    page,
    serve,
  }) => {
    const served = await serveGoals(serve);
    await askEarlier(served, ["is the sweep on?"]);
    await appendAgentReply(served, "asked-0", "Yes, since noon.");
    await listPages(page, PAGES);
    await openPage(page, withPage(served.url, "summary"));
    const { view, options, show } = summaryOf(page);
    const waiting = view
      .locator(".lf-fleet-summary-head")
      .getByRole("img", { name: "1 thread for you" });
    await expect(view).toHaveAttribute("data-lf-shows", "both");
    await expect(show("Both")).toHaveCount(0);
    await expect(waiting).toHaveCount(0);

    // The box and its ⋯ hold still, with the user in it, as the sides change under it.
    await options.click();
    const radios = view.getByRole("radio");
    const stood = await boxes(options.or(radios));
    for (const [side, shows] of [
      ["Chat", "chat"],
      ["Both", "both"],
      ["Goals", "goals"],
    ] as const) {
      await show(side).click();
      await expect(view).toHaveAttribute("data-lf-shows", shows);
      await rendered(page);
      await expect(show(side)).toBeFocused();
      expect(await boxes(options.or(radios))).toEqual(stood);
    }
    await page.keyboard.press("Escape");
    await expect(radios).toHaveCount(0);
    await expect(options).toBeFocused();
    await expect(waiting).toBeInViewport({ ratio: 1 });
  });

  test("a page shown in its place gives the threads back to Leaf's panel", async ({
    page,
    serve,
  }) => {
    const served = await serveGoals(serve);
    await askEarlier(served, ["is the sweep on?"]);
    await listPages(page, PAGES);
    await openPage(page, withPage(served.url, "summary"));
    const { view, said, row, title } = summaryOf(page);
    await row("is the sweep on?").click();
    await expect(said("is the sweep on?")).toBeVisible();

    await page
      .locator("lf-fleet .lf-fleet-row")
      .filter({ hasText: "Winter visitors" })
      .click();
    await expect(view).toHaveCount(0);
    await page.locator(".lf-fleet-row", { hasText: "Winter visitors" }).focus();
    await page.keyboard.press("t");
    await expect(
      page.locator(".lf-floating-panel").getByText("is the sweep on?").first(),
    ).toBeVisible();

    // The summary opens again on the thread the user left it on.
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Summary" }).click();
    await expect(title).toHaveText("is the sweep on?");
    await expect(said("is the sweep on?")).toBeVisible();
  });
});
