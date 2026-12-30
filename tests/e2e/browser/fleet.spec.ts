/** `<lf-fleet>`'s sidebar over the machine's live pages, cross-version listings, its keys,
 *  Sweep, session actions, git changes, sessions without a page, and its New session
 *  launch flow. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page, Route } from "playwright/test";
import {
  appendAgentReply,
  centre,
  pastePngFromClipboard,
  storedDrafts,
  textField,
  writeField,
} from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { samplePng } from "../harness/rings.ts";
import { leafPage, type ServedPage, startServer } from "../harness/serve.ts";
import {
  holdFetches,
  openPage,
  readTraffic,
  refuse,
  rendered,
  roundTrip,
  sending,
  waitUntilReady,
  holdMatching,
} from "../harness/waits.ts";
import { takeBrowserErrors } from "../harness/watches.ts";
import { OVERLAID_KEYBOARD } from "./on-screen-keyboard.ts";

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
    agent: "Claude",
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

/** One of the machine's running sessions, as the `fleet-sessions` source gives it. */
const running = (
  session: string,
  name: string,
  said: Record<string, unknown> = {},
) => ({
  harness: "claude-code",
  session,
  name,
  cwd: "/Users/max/workspace/aviary",
  changes: [],
  ...said,
});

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

/** Leave the sidebar by moving the pointer off it and pressing Escape to release focus
 *  from the rail (an outer-window key gesture the shift watch hears, unlike a click
 *  inside the full-viewport framed page). */
async function leaveSidebar(page: Page): Promise<void> {
  await page.mouse.move(900, 400);
  await page.keyboard.press("Escape");
}

async function openRowMenu(page: Page, row: Locator, title: string): Promise<Locator> {
  await row.hover();
  await row.getByRole("button", { name: `Details and actions for ${title}` }).click();
  return page.getByRole("dialog", { name: `Details and actions for ${title}` });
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

/** Fleet's agent answers the page's one request made by `verb` with a question, which
 *  `text` holds and `line` gives the row. */
async function answer(
  served: ServedPage,
  env: NodeJS.ProcessEnv,
  verb: string,
  said: { line: string; failed: boolean; title: string; text: string },
): Promise<void> {
  const request = (await requested(served, verb))[0]!["request"] as string;
  const { line, failed, title, text } = said;
  const words = ["--title", title, "--text", text, "--question"];
  const { id } = await served.leafJson<{ id: string }>(
    ["thread", "create", served.pageDir, ...words],
    { env },
  );
  const answers = JSON.stringify({
    answers: { [request]: { thread: id, line, failed } },
  });
  await served.run(
    ["data", "set", served.pageDir, "fleet-answers", "--text", answers],
    { env },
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
  // With Leaf's icon in its corner, as `start.ts` makes Fleet.
  const icon = '<lf-icon id="icon"></lf-icon>';
  const served = await serve(
    leafPage("Fleet", `<lf-fleet id="fleet" source="fleet-order">${icon}</lf-fleet>`, {
      layout: "workspace",
    }),
    { packages: ["fleet"], reading: false },
  );
  const twelve = Array.from({ length: 12 }, (_, n) => [`Nest box ${n + 1}`, {}]);
  await listPages(page, sessionPages(Object.fromEntries(twelve)));
  const head = page.locator("lf-fleet .lf-fleet-rail-head");
  const count = head.locator(".lf-fleet-total");
  await openPage(page, served.url);
  await expect(count).toHaveText("12");
  await expect(count).toBeInViewport({ ratio: 1 });

  // Goals to group by leave it the least room.
  const goals = [{ id: "nests", title: "Fill the boxes", says: "Twelve are up." }];
  const order = JSON.stringify({ goals, order: [] });
  await served.run(["data", "set", served.pageDir, "fleet-order", "--text", order]);
  await page.reload();
  await expect(head.getByRole("radio")).toHaveCount(3);
  const [bar] = await boxes(head);
  const [attention, , repo] = await boxes(head.getByRole("radio"));
  expect(attention!.top).toBeGreaterThanOrEqual(bar!.top);
  expect(repo!.top).toBe(attention!.top);
  expect(repo!.right).toBeLessThanOrEqual(bar!.right);
  await expect(count).not.toBeInViewport();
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
    const row = page.locator('lf-fleet [data-lf-row="beneath"]', { hasText: title });
    const parts = row.locator(".lf-fleet-row-main > *");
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
});

test("a row's menu says how its session or page stands, each only of itself", async ({
  page,
  serve,
}) => {
  const served = await serve(FLEET, ON_FLEET);
  const step = { kind: "working", since: new Date().toISOString() };
  const survey = { session: "survey", name: "Campaign: survey", step };
  await listPages(page, [
    listed("a".repeat(32), "Cut the film", { questions: ["q1"], step }),
    listed("b".repeat(32), "Fit the baffles", { unread: 1 }),
    listed("c".repeat(32), "Count the nests", {
      ...survey,
      state: "running",
      detail: "counting the last boxes",
    }),
    listed("d".repeat(32), "Map the feeders", { ...survey, state: "idle" }),
  ]);
  await openPage(page, served.url);

  const standing = async (title: string) => {
    const row = page.locator(".lf-fleet-row-shell", {
      has: page.getByRole("button", {
        name: `Details and actions for ${title}`,
        includeHidden: true,
      }),
    });
    const menu = await openRowMenu(page, row, title);
    await expect(menu).toBeVisible();
    const words = await menu.locator(".lf-fleet-pop-status").allInnerTexts();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    return words;
  };
  expect(await standing("Cut the film")).toEqual(["Working"]);
  expect(await standing("Fit the baffles")).toEqual(["Idle"]);
  expect(await standing("Campaign: survey")).toEqual(["counting the last boxes"]);
  expect(await standing("Count the nests")).toEqual(["counting the last boxes"]);
  // Its session works, but on the other page.
  expect(await standing("Map the feeders")).toEqual([]);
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
  const frame = page.frameLocator('lf-fleet iframe[data-lf-active="1"]');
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
  // The box stands beside the button that opened it, on the button's line.
  const button = (await newButton.boundingBox())!;
  const opened = (await dialog.boundingBox())!;
  expect(opened.x).toBeGreaterThan(button.x + button.width);
  expect(opened.x - (button.x + button.width)).toBeLessThan(button.width);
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
  const outside = { x: box.x + box.width / 2, y: box.y - 40 };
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
  expect(detail).toEqual({});

  await newButton.click();
  await expect(prompt).toHaveJSProperty("value", "");
  await expect(picture).toHaveCount(0);
  await page.keyboard.press("Escape");
});

test("a launch taken back before the server refuses it stays closed", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(FLEET, ON_FLEET)).url);
  const newButton = page.getByRole("button", { name: "New session" });
  const dialog = page.getByRole("dialog", { name: "New session" });
  const prompt = textField(dialog, { name: "Prompt", exact: true });
  const row = page.locator(".lf-fleet-row", { hasText: PROMPT });
  await newButton.click();
  await writeField(prompt, PROMPT);
  const held = await holdMatching(page, () => true);
  try {
    await page.keyboard.press("Enter");
    const route = await held.next();
    await expect(row).toBeVisible();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(row).toHaveCount(0);
    const answered = page.waitForResponse("**/api/event");
    await route.fulfill({
      json: { ok: false, final: true, error: "Refused for the test" },
    });
    await answered;
  } finally {
    await held.release();
  }
  await rendered(page);
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/Not saved/)).toHaveCount(0);
  await newButton.click();
  await expect(prompt).toHaveJSProperty("value", PROMPT);
});

test("a launch the page can't take leaves the dialog open on its words", async ({
  page,
  serve,
}) => {
  const served = await serve(FLEET, ON_FLEET);
  await openPage(page, served.url);
  const newButton = page.getByRole("button", { name: "New session" });
  const dialog = page.getByRole("dialog", { name: "New session" });
  const prompt = textField(dialog, { name: "Prompt", exact: true });
  await newButton.click();
  await writeField(prompt, PROMPT);
  // A document whose server couldn't read the log has no state to act on.
  await page.route("**/api/**", refuse);
  await page.route(
    (url) => url.href === page.url(),
    async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace(
        /(<script[^>]*data-lf-initial-state[^>]*>)[\s\S]*?(<\/script>)/,
        `$1${JSON.stringify({ status: 500, headers: {}, body: { error: "No log." } })}$2`,
      );
      await route.fulfill({ response, body });
    },
    { times: 1 },
  );
  await page.reload({ waitUntil: "commit" });
  await expect(prompt).toHaveJSProperty("value", PROMPT);
  const start = dialog.getByRole("button", { name: "Start session" });
  await start.click();
  await start.click();
  await expect(prompt).toHaveJSProperty("value", PROMPT);
  await page.unroute("**/api/**", refuse);
  await page.reload({ waitUntil: "commit" });
  await waitUntilReady(page);
  await sending(page, "the launch", () => start.click());
  await expect(dialog).toBeHidden();
  expect(await requested(served, "launch")).toHaveLength(1);
  takeBrowserErrors(page);
});

test("a launch whose undo is refused stands, and its words don't wait to go again", async ({
  page,
  serve,
}) => {
  const served = await serve(FLEET, ON_FLEET);
  await openPage(page, served.url);
  const newButton = page.getByRole("button", { name: "New session" });
  const dialog = page.getByRole("dialog", { name: "New session" });
  const prompt = textField(dialog, { name: "Prompt", exact: true });
  const row = page.locator(".lf-fleet-row", { hasText: PROMPT });
  await newButton.click();
  await writeField(prompt, PROMPT);
  const held = await holdMatching(page, () => true);
  try {
    await page.keyboard.press("Enter");
    const launch = await held.next();
    await expect(row).toBeVisible();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(row).toHaveCount(0);
    await launch.continue();
    await (
      await held.next()
    ).fulfill({
      json: { ok: false, final: true, error: "Refused for the test" },
    });
  } finally {
    await held.release();
  }
  await expect(row).toBeVisible();
  await expect(dialog).toBeHidden();
  await newButton.click();
  await expect(prompt).toHaveJSProperty("value", "");
  expect(await requested(served, "launch")).toHaveLength(1);
});

test("a launch request stands in the list until its answer is resolved", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(FLEET, ON_FLEET);
  await openPage(page, served.url);

  const dialog = page.getByRole("dialog", { name: "New session" });
  const row = page.locator(".lf-fleet-row", { hasText: PROMPT });

  const launch = async (text: string) => {
    await page.getByRole("button", { name: "New session" }).click();
    await writeField(textField(dialog, { name: "Prompt", exact: true }), text);
    await sending(page, "the launch", () => page.keyboard.press("Enter"));
  };

  await launch(PROMPT);
  const flashes = page
    .locator(".lf-fleet-request", { hasText: PROMPT })
    .evaluate((shell) =>
      shell
        .getAnimations()
        .some(({ effect }) =>
          (effect as KeyframeEffect)
            .getKeyframes()
            .some((frame) => "backgroundColor" in frame),
        ),
    );
  expect(await flashes).toBe(true);
  await page.getByRole("searchbox", { name: "Find a page" }).fill("no such page");
  await launch("Reword the docs");

  await expect(page.locator(".lf-fleet-band .lf-fleet-row")).toHaveText([
    /^Reword the docs.*Requested/,
    new RegExp(`^${PROMPT}.*Requested`),
  ]);
  const asked = page.getByRole("button", { name: new RegExp(PROMPT) });
  await expect(asked).toHaveCount(0);
  await expect(page.locator(".lf-fleet-list-empty")).toHaveCount(0);

  // ⌘Z takes back no launch, whose session it wouldn't stop.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByText("Undo failed").first()).toBeVisible();
  await expect(page.locator(".lf-fleet-band .lf-fleet-row")).toHaveCount(2);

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
});

test("a launch's row stands for its session until the session's page takes its place", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(FLEET, ON_FLEET);
  const pages: Record<string, unknown>[] = [];
  await listPages(page, pages);
  await openPage(page, served.url);
  await page.getByRole("button", { name: "New session" }).click();
  const dialog = page.getByRole("dialog", { name: "New session" });
  await writeField(textField(dialog, { name: "Prompt", exact: true }), PROMPT);
  await sending(page, "the launch", () => page.keyboard.press("Enter"));

  // As `new-session.ts` answers it.
  const { env } = isolatedSession;
  const text = "Open it with `claude attach 1a2b3c4d`.";
  const { id } = await served.leafJson<{ id: string }>(
    ["thread", "create", served.pageDir, "--title", PROMPT, "--text", text],
    { env },
  );
  const request = (await requested(served, "launch"))[0]!["request"] as string;
  const answered = { thread: id, line: "Started · Claude Code", failed: false };
  const set = (source: string, value: unknown) =>
    served.run(
      ["data", "set", served.pageDir, source, "--text", JSON.stringify(value)],
      { env },
    );
  await set("fleet-answers", {
    answers: { [request]: { ...answered, session: "flake" } },
  });
  await set("fleet-sessions", { agent: null, sessions: [running("flake", PROMPT)] });
  await served.run(["thread", "resolve", served.pageDir, id], { env });

  const row = page.locator(".lf-fleet-band .lf-fleet-row", { hasText: PROMPT });
  await expect(row).toHaveText(/Started · Claude Code/);
  await expect(page.getByText("Sessions without a page")).toHaveCount(0);
  // It asks for a page as any session without one does.
  const shell = page.locator(".lf-fleet-row-shell", { hasText: PROMPT });
  await expect(shell.getByRole("button", { name: "Ask for a page" })).toHaveCount(1);
  await row.click();
  await expect(
    page.getByText("claude attach 1a2b3c4d").locator("visible=true").first(),
  ).toBeVisible();

  pages.push(listed("flake-page", "Bench flake", { session: "flake", name: PROMPT }));
  await expect(row).toHaveCount(0);
  await expect(page.locator(".lf-fleet-row", { hasText: "Bench flake" })).toHaveCount(
    1,
  );
});

test("new session takes back a send waiting for its pasted picture", async ({
  page,
  serve,
}) => {
  const served = await serve(FLEET, ON_FLEET);
  await openPage(page, served.url);

  const newButton = page.getByRole("button", { name: "New session" });
  const dialog = page.getByRole("dialog", { name: "New session" });
  const prompt = textField(dialog, { name: "Prompt", exact: true });
  const send = dialog.locator(".lf-compose-submit");

  await newButton.click();
  await expect(prompt).toBeFocused();
  await page.keyboard.type(PROMPT);

  let mediaUploaded: Promise<unknown> | undefined;
  await holdFetches(page, "/api/media", async (held) => {
    await pastePngFromClipboard(page, 240, 120);
    await held;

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

const shownRow = (page: Page) =>
  page.locator('lf-fleet .lf-fleet-row[aria-current="page"]');

test.describe("as the rows move", () => {
  // An answer, or a session gaining or losing a page, moves rows with no input the shift
  // watch hears.
  test.use({ watchShifts: false });

  test("after a page's last answer, j goes on from where its row stood", async ({
    page,
    serve,
  }) => {
    const served = await serve(FLEET, ON_FLEET);
    const pages: Record<string, unknown>[] = sessionPages({
      "Cut the film": { questions: 1 },
      "Fit the baffles": { questions: 1 },
      "Mount the poles": { questions: 1 },
    }).map((item, n) => ({ ...item, claim_session: `s${n}`, session_name: null }));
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

  test("a row keeps its menu as its session gains and loses a page", async ({
    page,
    serve,
  }) => {
    const served = await serve(FLEET, ON_FLEET);
    const prose = { session: "prose", name: "Campaign: prose" };
    const arriving = listed("b".repeat(32), "Fit the baffles", prose);
    const pages = [
      listed("d".repeat(32), "Mount the poles", {
        questions: ["q1"],
        ...prose,
      }),
      listed("c".repeat(32), "Survey notes", { state: "running" }),
    ];
    await listPages(page, pages);
    await openPage(page, served.url);

    const row = page.locator(".lf-fleet-row-shell", { hasText: "Mount the poles" });
    const actions = await openRowMenu(page, row, "Mount the poles");
    const head = page.locator('lf-fleet [data-lf-row="session"]');

    // A second page puts the session's own row over the page's, and the page's row keeps
    // its menu open, now with what a page beneath its session offers.
    pages.push(arriving);
    await expect(head).toContainText("Campaign: prose");
    await expect(actions.getByRole("button", { name: "Close page" })).toBeVisible();

    // As the page leaves, the row stands for its session again, its menu still open.
    pages.splice(pages.indexOf(arriving), 1);
    await expect(head).toHaveCount(0);
    await expect(actions.getByRole("button", { name: "End session" })).toBeVisible();

    // Fleet's keys answer once the menu closes.
    await page.keyboard.press("Escape");
    await expect(row).toHaveAttribute("data-lf-popover-open", "0");
    await page.keyboard.press("j");
    await expect(shownRow(page)).toHaveText(/^Survey notes/);
  });

  test("the last page of a session says it was asked to close, and can still end the session", async ({
    page,
    serve,
  }) => {
    const served = await serve(FLEET, ON_FLEET);
    const prose = { session: "prose", name: "Campaign: prose", state: "running" };
    const pages = [
      listed("b".repeat(32), "Fit the baffles", prose),
      listed("d".repeat(32), "Mount the poles", prose),
    ];
    await listPages(page, pages);
    await openPage(page, served.url);
    const row = page.locator(".lf-fleet-row-shell", { hasText: "Mount the poles" });
    const actions = await openRowMenu(page, row, "Mount the poles");
    await sending(page, "the close request", () =>
      actions.getByRole("button", { name: "Close page" }).click(),
    );

    pages.shift();
    await expect(page.locator('lf-fleet [data-lf-row="session"]')).toHaveCount(0);
    await expect(row).toContainText("Close requested");

    // Its menu now ends the session, which nobody has asked for yet.
    const ending = await openRowMenu(page, row, "Mount the poles");
    await sending(page, "the end request", () =>
      ending.getByRole("button", { name: "End session" }).click(),
    );
    await expect(row).toContainText("End requested");
  });
});

test.describe("under a finger", () => {
  // The finished answer moves its page's row with no input the shift watch hears.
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
      await page.touchscreen.tap(...(await centre(row)));
      await expect(dialog).toBeHidden();
      // A press on the row would have opened its page and closed the drawer.
      await newButton.tap();
      await expect(prompt).toHaveJSProperty("value", PROMPT);
      await expect(drawer).toHaveAttribute("aria-expanded", "true");
    },
  );

  test("an open drawer holds its rows until it closes", async ({
    page,
    serve,
    isolatedSession,
  }) => {
    const served = await serve(FLEET, ON_FLEET);
    const pages: Record<string, unknown>[] = sessionPages({
      "Cut the film": { questions: 1 },
      "Fit the baffles": { questions: 1 },
      "Mount the poles": { questions: 1 },
    }).map((item, n) => ({ ...item, claim_session: `s${n}`, session_name: null }));
    await listPages(page, pages);
    await openPage(page, served.url);
    const drawer = page.locator("lf-fleet .lf-fleet-ribbon [aria-expanded]");
    const titles = page.locator("lf-fleet .lf-fleet-band .lf-fleet-row-title");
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
      const [first] = sessionPages({ "Cut the film": {} });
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
    const [first, second] = sessionPages({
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

test("a Sweep puts the user on each question it names, and keeps the loaded pages", async ({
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
  const [first, second, third] = sessionPages({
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
  await expect(shownRow(page)).toContainText("Summary");
  await expect(shownRow(page).locator(".lf-fleet-summary-count")).toHaveText("2");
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
});

test("a Sweep started from a row puts the user on a loaded page's thread", async ({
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
  const framed = page.locator('lf-fleet iframe[data-lf-active="1"]').contentFrame();
  await expect(framed.locator("#floor")).toBeVisible();
  await page.keyboard.press("j");
  await expect(shownRow(page).last()).toContainText("Cut the film");
  await page.keyboard.press("s");
  await expect(framed.locator(".lf-page-thread")).toBeFocused();
});

test.describe("parks from two places", () => {
  // A park another device made moves the rows with no input here.
  test.use({ watchShifts: false });

  for (const [act, where] of [
    ["park", "tab"],
    ["park", "device"],
    ["unpark", "device"],
  ] as const)
    test(`${act} with no signal stands beside a park made meanwhile in another ${where}`, async ({
      browser,
      page,
      serve,
    }) => {
      const served = await serve(FLEET, ON_FLEET);
      const FILM = "Cut the film";
      const POLES = "Mount the poles";
      const pages = [listed("a".repeat(32), FILM), listed("b".repeat(32), POLES)];
      const rows = (on: Page) =>
        on.locator("lf-fleet .lf-fleet-band .lf-fleet-row-shell");
      const press = async (on: Page, name: "Park" | "Unpark", title: string) => {
        const menu = await openRowMenu(on, rows(on).filter({ hasText: title }), title);
        await menu.getByRole("button", { name, exact: true }).click();
      };

      await listPages(page, pages);
      await openPage(page, served.url);
      if (act === "unpark")
        await sending(page, "a park", () => press(page, "Park", FILM));
      const context = where === "tab" ? page.context() : await browser.newContext();
      const other = await context.newPage();
      await listPages(other, pages);
      await openPage(other, served.url);
      await other.route("**/api/event", refuse);
      if (act === "unpark") {
        await other.getByRole("button", { name: /Parked/ }).click();
        await press(other, "Unpark", FILM);
      } else await press(other, "Park", FILM);
      await sending(page, "a park", () => press(page, "Park", POLES));
      await other.unroute("**/api/event", refuse);

      const unparked = act === "unpark" ? [FILM] : [];
      await expect(page.getByRole("button", { name: /Parked/ })).toContainText(
        String(2 - unparked.length),
      );
      await expect(rows(page)).toHaveCount(unparked.length);
      await expect(rows(page)).toContainText(unparked);
    });
});

test("the address names the shown page and a Sweep steps through what waits", async ({
  page,
  serve,
}) => {
  const served = await serve(FLEET, ON_FLEET);
  const importer = "a".repeat(32);
  const baffles = "b".repeat(32);
  const survey = "c".repeat(32);
  await listPages(page, [
    listed(importer, "Cut the importer over", { questions: ["q1", "q2"] }),
    listed(baffles, "Fit the baffles", {
      step: { kind: "awaiting_user", since: null },
    }),
    listed(survey, "Survey notes", { state: "running", detail: "counting" }),
  ]);

  // Arriving at an address that names a page shows that page, not the rail's first,
  // with focus in Fleet, so its keys answer at once.
  await openPage(page, withPage(served.url, survey.slice(0, 12)));
  const shown = shownRow(page);
  await expect(shown).toContainText("Survey notes");
  await expect(page.locator("lf-fleet")).toBeFocused();

  // Showing another page names it in the address, which a reload comes back to.
  await page.locator(".lf-fleet-row", { hasText: "Cut the importer over" }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]page=${importer.slice(0, 12)}(&|$)`));
  await page.reload();
  await waitUntilReady(page);
  await expect(shown).toContainText("Cut the importer over");

  // A press on a row opens its page with focus in it, so the page's keys answer at once.
  const frame = page.locator('lf-fleet iframe[data-lf-active="1"]');
  await page.locator(".lf-fleet-row", { hasText: "Survey notes" }).click();
  await expect(shown).toContainText("Survey notes");
  await expect(frame).toBeFocused();

  // Back in Fleet, `k` opens the previous page and keeps focus on its row, so the next
  // step answers there too.
  await page.locator("lf-fleet .lf-fleet-total").click();
  await page.keyboard.press("k");
  await expect(shown).toContainText("Cut the importer over");
  await expect(shown).toBeFocused();

  // A Sweep, started from that row, opens first the most urgent stop, the question
  // waiting in a terminal...
  await page.keyboard.press("s");
  const sweep = page.locator("lf-fleet .lf-fleet-sweep");
  await expect(sweep.locator(".lf-fleet-sweep-count")).toHaveText("1 of 3");
  await expect(sweep).toContainText("Fit the baffles · Waiting for you in Claude");
  await expect(shown).toContainText("Fit the baffles");
  await expect(frame).toBeFocused();

  // ...and its Next opens the next page at its question.
  await sweep.getByRole("button", { name: "Next question" }).click();
  await expect(sweep.locator(".lf-fleet-sweep-count")).toHaveText("2 of 3");
  await expect(sweep).toContainText("Cut the importer over · q1");
  await expect
    .poll(async () => (await (await frame.elementHandle())!.contentFrame())!.url())
    .toMatch(new RegExp(`/${importer}/#q1$`));

  // Escape, back in Fleet, ends it.
  await page.locator("lf-fleet .lf-fleet-total").click();
  await page.keyboard.press("Escape");
  await expect(sweep).toHaveCount(0);
});

test("rows hold still under the pointer through a press on one", async ({
  page,
  serve,
}) => {
  const served = await serve(FLEET, ON_FLEET);
  const survey = "c".repeat(32);
  const pages = [
    listed("a".repeat(32), "Cut the importer over", { questions: ["q1"] }),
    listed("d".repeat(32), "Draft the minutes", {
      state: "running",
      detail: "writing",
    }),
    listed(survey, "Survey notes", { state: "running", detail: "counting" }),
  ];
  await listPages(page, pages);
  await openPage(page, served.url);
  const titles = page.locator("lf-fleet .lf-fleet-band .lf-fleet-row-title");
  const held = ["Cut the importer over", "Draft the minutes", "Survey notes"];
  await expect(titles).toHaveText(held);

  // Survey notes comes to wait on the user while the pointer rests on the sidebar,
  // which holds it below the row it would move above.
  const draft = page.locator(".lf-fleet-row", { hasText: "Draft the minutes" });
  await draft.hover();
  pages[2] = listed(survey, "Survey notes", { questions: ["q9"] });
  const row = page.locator(".lf-fleet-row", { hasText: "Survey notes" });
  await expect(row.locator(".lf-fleet-count")).toBeVisible();

  await draft.click();
  await expect(page.locator('lf-fleet iframe[data-lf-active="1"]')).toBeFocused();
  await rendered(page);
  await expect(titles).toHaveText(held);
});

for (const resting of ["pointer", "focus"] as const) {
  test(`a folded session that asks shows while the other rows hold (${resting})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(FLEET, ON_FLEET);
    const survey = "c".repeat(32);
    const pages = [
      listed("a".repeat(32), "Cut the importer over", { questions: ["q1"] }),
      listed(survey, "Survey notes", { state: "idle" }),
      listed("d".repeat(32), "Draft the minutes", {
        state: "running",
        detail: "writing",
      }),
    ];
    await listPages(page, pages);
    await openPage(page, served.url);
    const titles = page.locator("lf-fleet .lf-fleet-band .lf-fleet-row-title");
    await expect(titles).toHaveText(["Cut the importer over", "Draft the minutes"]);

    if (resting === "focus") {
      const newButton = page.getByRole("button", { name: "New session" });
      await newButton.click();
      await page.keyboard.press("Escape");
      await expect(newButton).toBeFocused();
      await page.mouse.move(900, 400);
    } else {
      await page.locator(".lf-fleet-row", { hasText: "Draft the minutes" }).hover();
    }
    pages[1] = listed(survey, "Survey notes", { questions: ["q9"] });
    await expect(titles).toHaveText([
      "Cut the importer over",
      "Draft the minutes",
      "Survey notes",
    ]);
    const asks = page.locator(".lf-fleet-row", { hasText: "Survey notes" });
    await expect(asks.locator(".lf-fleet-count")).toHaveText("1");

    // The rows glide as the pointer leaves, which the shift watch takes for no input;
    // Escape takes focus from the sidebar with a key the shift watch hears.
    if (resting === "focus") {
      await leaveSidebar(page);
      await expect(titles).toHaveText([
        "Cut the importer over",
        "Survey notes",
        "Draft the minutes",
      ]);
    }
  });
}

test("a row's tooltip stands beside the sidebar", async ({ page, serve }) => {
  const served = await serve(FLEET, ON_FLEET);
  const titles = ["Cut the importer over", "Draft the minutes", "Survey notes"];
  await listPages(
    page,
    titles.map((title, n) => listed("abc"[n]!.repeat(32), title)),
  );
  await openPage(page, served.url);

  const shown = page.locator(".lf-preview-face").filter({ visible: true });
  const row = page.locator("lf-fleet .lf-fleet-row", { hasText: "Draft the minutes" });
  const card = [/^Draft the minutes/];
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

test("the shown page stays while its server restarts", async ({ page, serve }) => {
  const served = await serve(FLEET, ON_FLEET);
  const survey = listed("c".repeat(32), "Survey notes");
  const pages = [listed("a".repeat(32), "Cut the importer over"), survey];
  await listPages(page, pages);
  await openPage(page, served.url);

  const row = page.locator("lf-fleet .lf-fleet-row", { hasText: "Survey notes" });
  await row.click();
  const box = page
    .frameLocator('lf-fleet iframe[data-lf-active="1"]')
    .locator("textarea");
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
    const drawn = await page
      .locator('lf-fleet iframe[data-lf-active="1"]')
      .screenshot();
    const { pixels } = await samplePng(page, drawn, [[200, 200]]);
    expect(Math.max(...pixels[0]!)).toBeLessThan(60);
  },
);

test("a session ends from its row and a page beneath it closes alone", async ({
  page,
  serve,
}) => {
  const served = await serve(FLEET, ON_FLEET);
  const baffles = "b".repeat(32);
  const poles = "d".repeat(32);
  const survey = "c".repeat(32);
  const prose = { session: "prose", name: "Campaign: prose" };
  await listPages(page, [
    listed(poles, "Mount the poles", prose),
    listed(baffles, "Fit the baffles", { questions: ["q1"], ...prose }),
    listed(survey, "Survey notes", { state: "running" }),
  ]);
  await openPage(page, withPage(served.url, survey.slice(0, 12)));

  // The session holding two pages has a row of its own, over a row for each page,
  // the one with something waiting first; a press on its row shows that page.
  const attention = page.locator("lf-fleet .lf-fleet-band", {
    hasText: "Needs attention",
  });
  await expect(attention.locator(".lf-fleet-row")).toHaveText([
    /^Campaign: prose/,
    /^Fit the baffles/,
    /^Mount the poles/,
  ]);
  const head = page.locator('lf-fleet [data-lf-row="session"]');
  await head.locator(".lf-fleet-row").click();
  await expect(shownRow(page)).toHaveText(/^Fit the baffles/);

  // Its `···` ends the whole session, naming one of its pages, and its row says so.
  const headMenu = await openRowMenu(page, head, "Campaign: prose");
  await sending(page, "the end request", () =>
    headMenu.getByRole("button", { name: "End session · 2 pages" }).click(),
  );
  expect(await requested(served, "end")).toMatchObject([
    { page_key: baffles, title: "Campaign: prose" },
  ]);
  await expect(head).toContainText("End requested");

  // A page beneath it closes alone, from its own `···`, and its row says so.
  const beneath = page.locator('lf-fleet [data-lf-row="beneath"]', {
    hasText: "Mount the poles",
  });
  const beneathMenu = await openRowMenu(page, beneath, "Mount the poles");
  await sending(page, "the close request", () =>
    beneathMenu.getByRole("button", { name: "Close page" }).click(),
  );
  expect(await requested(served, "close")).toMatchObject([
    { page_key: poles, title: "Mount the poles" },
  ]);
  await expect(beneath).toContainText("Close requested");

  // A session holding one page ends from that page's row, which stands for it.
  const alone = page.locator(".lf-fleet-row-shell", { hasText: "Survey notes" });
  const actions = await openRowMenu(page, alone, "Survey notes");
  await expect(actions.getByRole("button", { name: "Close page" })).toHaveCount(0);
  await sending(page, "the end request", () =>
    actions.getByRole("button", { name: "End session" }).click(),
  );
  await expect(actions).toBeHidden();
  expect((await requested(served, "end"))[1]!["page_key"]).toBe(survey);
  await expect(alone).toContainText("End requested");

  // Each row goes on saying so once the user leaves the sidebar.
  await leaveSidebar(page);
  await expect(head).toContainText("End requested");
  await expect(beneath).toContainText("Close requested");
  await expect(alone).toContainText("End requested");
});

test("a session shows what it has changed", async ({ page, serve }) => {
  const served = await serve(FLEET, ON_FLEET);
  const home = "/Users/max/workspace";

  const change = (branch: string | null, said: Record<string, unknown> = {}) => ({
    path: null,
    repository: "leaf",
    branch,
    added: 0,
    removed: 0,
    landed: false,
    ...said,
  });
  const long = "launch/uncut-film-at-every-size-the-page-can-take";
  await served.setData("fleet-sessions", {
    agent: null,
    sessions: [
      running("launch", "Campaign: launch", {
        changes: [
          change("launch/thread-place", {
            path: `${home}/leaf.thread-place`,
            added: 1677,
            removed: 283,
          }),
          change("launch/untouched", { path: `${home}/leaf` }),
          change(long, { added: 12, removed: 3, landed: true }),
          change(null, { path: `${home}/leaf.trial`, added: 5 }),
        ],
      }),
      running("solo", "Survey", {
        changes: [change("survey", { added: 3, removed: 1, landed: true })],
      }),
      running("bare", "Count", {
        changes: [
          change("one", { added: 1 }),
          change("two", { removed: 2, repository: "site" }),
        ],
      }),
    ],
  });

  const held = { session: "launch", name: "Campaign: launch" };
  await listPages(page, [
    listed("b".repeat(32), "Draw the place", { questions: ["q1"], ...held }),
    listed("d".repeat(32), "Cut the film", held),
    listed("c".repeat(32), "Survey notes", {
      session: "solo",
      state: "running",
    }),
  ]);
  await openPage(page, served.url);

  const head = page.locator('lf-fleet [data-lf-row="session"]');
  const survey = page.locator(".lf-fleet-row-shell", { hasText: "Survey notes" });
  await expect(head.locator(".lf-fleet-sub-end")).toHaveText("+1,682 −283");
  await expect(survey.locator(".lf-fleet-sub-end")).toHaveText("4m ago");

  // The entry with no lines that hasn't landed is left out.
  const lines = (await openRowMenu(page, head, "Campaign: launch")).getByRole(
    "listitem",
  );
  await expect(lines).toHaveText([
    "launch/thread-place+1,677 −283",
    `${long}landed`,
    "leaf.trial+5",
  ]);
  // A name the menu cuts says itself whole to a resting pointer.
  const cut = lines.nth(1).getByText(long);
  await cut.hover();
  await expect(cut).toHaveAttribute("title", long);
  await page.keyboard.press("Escape");

  const beneath = page.locator('lf-fleet [data-lf-row="beneath"]', {
    hasText: "Cut the film",
  });
  const under = await openRowMenu(page, beneath, "Cut the film");
  await expect(under.getByRole("button", { name: "Close page" })).toBeVisible();
  await expect(under.getByRole("list")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await expect(
    (await openRowMenu(page, survey, "Survey")).getByRole("listitem"),
  ).toHaveText("surveylanded");
  await page.keyboard.press("Escape");

  // A session without a page has no menu, so its tooltip lists them. Where a list spans
  // two repositories, each line names its own.
  await page.getByRole("button", { name: /^Sessions without a page/ }).click();
  const bare = page.locator(".lf-fleet-row-shell", { hasText: "Count" });
  await expect(bare.locator(".lf-fleet-sub-end")).toHaveText("+1 −2");
  await bare.hover();
  await expect(bare.getByRole("listitem")).toHaveText([
    "leaf · one+1",
    "site · two −2",
  ]);
});

test("sessions without a page ask Fleet's agent to get one", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(FLEET, ON_FLEET);
  const importer = "a".repeat(32);

  await served.setData("fleet-sessions", {
    agent: null,
    sessions: [
      running("cc-1", "restart-nudge-sessions"),
      running("chat-1", "Count the visitors", {
        harness: "codex",
        cwd: "/Users/max/workspace/aviary.census",
      }),
      // The importer's row names this session as its page's.
      running(`session-${importer}`, "Importer"),
    ],
  });
  await listPages(page, [listed(importer, "Cut the importer over")]);
  await openPage(page, served.url);

  // The group stands folded at the foot of the sidebar, counting the sessions that
  // hold no page Fleet lists, and opens on each, a session's row named with its
  // harness and place.
  const group = page.getByRole("button", { name: /^Sessions without a page/ });
  await expect(group).toHaveAttribute("aria-expanded", "false");
  await expect(group.locator(".lf-fleet-band-count")).toHaveText("2");
  await group.click();
  const sessions = page
    .locator("lf-fleet .lf-fleet-band", { has: group })
    .locator(".lf-fleet-row-shell");
  await expect(sessions).toHaveCount(2);
  const census = sessions.filter({ hasText: "Count the visitors" });
  await expect(census).toContainText("Codex · aviary · census");

  // The filter matches a session by what its entry says.
  const filter = page.getByRole("searchbox", { name: "Find a page" });
  await filter.fill("Claude Code");
  await expect(sessions).toHaveCount(1);
  await expect(sessions).toContainText("restart-nudge-sessions");
  await filter.fill("");

  // The press records one request naming the session, which asks for the agent's
  // attention, and the session's row says so in the button's place.
  const ask = (row: Locator) => row.getByRole("button", { name: "Ask for a page" });
  await census.hover();
  await sending(page, "the ask", () => ask(census).click());
  expect(await requested(served, "ask")).toMatchObject([
    { harness: "codex", session: "chat-1" },
  ]);
  await expect(census).toContainText("Page requested");
  await expect(ask(census)).toHaveCount(0);

  // A press on the row then opens the agent's answer.
  await answer(served, isolatedSession.env, "ask", {
    line: "Asked it for a page",
    failed: false,
    title: "A page for Count the visitors",
    text: "It reads the message once its turn ends.",
  });
  await census.getByRole("button", { name: /Asked it for a page/ }).click();
  await expect(
    page.locator(".lf-fp-view", { hasText: "It reads the message" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");

  // From the keyboard, Tab reaches each session's button in turn, which shows once it is
  // there.
  await group.focus();
  await page.keyboard.press("Tab");
  const nudge = sessions.filter({ hasText: "restart-nudge-sessions" });
  await expect(ask(nudge)).toBeFocused();
  await expect(ask(nudge)).toHaveCSS("opacity", "1");
  await sending(page, "the ask by keyboard", () => page.keyboard.press("Enter"));
  await expect(nudge).toContainText("Page requested");
  expect(await requested(served, "ask")).toMatchObject([
    { session: "chat-1" },
    { harness: "claude-code", session: "cc-1" },
  ]);
  // Focus stays on the row, so Tab goes on to the next.
  await expect(nudge).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(census.getByRole("button", { name: /Asked it/ })).toBeFocused();
});

test("a request about a row leaves the list where the user pressed", async ({
  page,
  serve,
}) => {
  const served = await serve(FLEET, ON_FLEET);
  await served.setData("fleet-sessions", {
    agent: null,
    sessions: Array.from({ length: 30 }, (_, n) => running(`chat-${n}`, `Survey ${n}`)),
  });
  const perches = { session: "perches", name: "Perches" };
  await listPages(page, [
    listed("d".repeat(32), "Gate perch", perches),
    listed("e".repeat(32), "Hedge perch", perches),
    ...Array.from({ length: 30 }, (_, n) =>
      listed(n.toString(16).padStart(32, "0"), `Feeder ${String(n).padStart(2, "0")}`),
    ),
  ]);
  await openPage(page, served.url);

  const filter = page.getByRole("searchbox", { name: "Find a page" });
  await filter.fill("e");
  const rows = page.locator("lf-fleet .lf-fleet-row-shell");

  // The row pressed and every row under it.
  const tops = async () => (await boxes(rows)).map(({ top }) => Math.round(top));
  const holdsStill = async (
    entry: Locator,
    press: () => Promise<void>,
    what: string,
    says: string,
  ) => {
    const before = await tops();
    await sending(page, what, press);
    await expect(entry).toContainText(says);
    expect(await tops()).toEqual(before);
    await expect(filter).toHaveValue("e");
  };

  const feeder = rows.filter({ hasText: "Feeder 02" });
  const end = (await openRowMenu(page, feeder, "Feeder 02")).getByRole("button", {
    name: "End session",
  });
  await holdsStill(feeder, () => end.click(), "the end request", "End requested");

  const perch = rows.filter({ hasText: "Gate perch" });
  const close = (await openRowMenu(page, perch, "Gate perch")).getByRole("button", {
    name: "Close page",
  });
  await holdsStill(perch, () => close.click(), "the close request", "Close requested");

  const survey = rows.filter({ hasText: "Survey 20" });
  await survey.hover();
  const ask = survey.getByRole("button", { name: "Ask for a page" });
  await holdsStill(survey, () => ask.click(), "the ask", "Page requested");
  // Press into the framed page to leave the sidebar while keeping the filter (unlike
  // `leaveSidebar`, whose Escape would clear the filter first).
  const left = await tops();
  await page.mouse.click(900, 400);
  await expect(page.locator('lf-fleet iframe[data-lf-active="1"]')).toBeFocused();
  await rendered(page);
  expect(await tops()).toEqual(left);
  await expect(perch).toContainText("Close requested");
});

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
  await worker15.scrollIntoViewIfNeeded();
  await rendered(page);

  const listTop = (await list.boundingBox())!.y;
  expect(Math.round((await runningHead.boundingBox())!.y)).toBe(Math.round(listTop));
  const rowBefore = (await worker15.boundingBox())!.y;

  // A new band arrives above Running, changing Running head's margin-block-start from
  // 0 to 10px; scroll anchoring holds Worker 15 in place because Running's band box
  // keeps its margin.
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

test("a ring turns on a working session whose counts look like any other", async ({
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
  ]);
  await openPage(page, served.url);

  const bafflesCounts = page
    .locator(".lf-fleet-row", { hasText: "Fit the baffles" })
    .locator(".lf-fleet-count");
  await expect(bafflesCounts).toHaveText([">_", "2"]);

  const ring = page
    .locator(".lf-fleet-row", { hasText: "Campaign: prose" })
    .locator(".lf-fleet-mark");
  expect(
    await ring.evaluate((mark) =>
      mark.getAnimations().map(({ playState }) => playState),
    ),
  ).toEqual(["running"]);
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

  /** Fleet with the agent's goals, each session under its own. */
  const serveGoals = async (
    serve: (html: string, on: typeof ON_FLEET) => Promise<ServedPage>,
  ) => {
    const served = await serve(ORDERED, ON_FLEET);
    const placed = (key: string, title: string, goal: string, question: string) => ({
      session: `session-${key}`,
      title,
      why: "One pick",
      goal,
      waiting: { questions: [`${key}:widget:${question}`], unread: [] },
    });
    const order = {
      goals: [SQUIRRELS, SURVEY],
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
      // The list's box, which is Main's reply box once Main has begun.
      box: textField(view.locator(".lf-fleet-foot"), { name: /^(Message|Reply)$/ }),
      goal: (title: string) =>
        view.locator(".lf-fleet-goal").filter({
          has: page.getByRole("heading", { name: title }),
        }),
      said: (words: string) => view.locator(".lf-msg").filter({ hasText: words }),
      talk: (name: string) =>
        view.locator(".lf-fleet-talk").filter({ hasText: name }).first(),
      names: view.locator(".lf-fleet-talk .lf-row-main"),
      back: view.getByRole("button", { name: "Back to the threads" }),
      head: view.locator(".lf-fleet-talk-head h2"),
      reply: textField(view.locator(".lf-fleet-log"), { name: "Reply", exact: true }),
      start: textField(view, { name: "New thread", exact: true }),
      show: (side: string) => view.getByRole("radio", { name: new RegExp(`^${side}`) }),
    };
  };

  /** Takes the pointer and the keyboard out of the summary's rows, with a key the shift
   *  watch hears, since the rows held there glide as the reader leaves. */
  const leaveRows = async (page: Page) => {
    await page.mouse.move(5, 5);
    await page.keyboard.press("Escape");
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  };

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

  test("each goal holds its questions, in the sidebar too, and one opens its page", async ({
    page,
    serve,
  }) => {
    const served = await serveGoals(serve);
    await listPages(page, PAGES);
    await openPage(page, served.url);
    const heads = page.locator(".lf-fleet-band-label");
    await expect(heads).toHaveText([SQUIRRELS.title, SURVEY.title]);

    await page.getByRole("button", { name: "Summary" }).click();
    const { view, goal } = summaryOf(page);
    await expect(view).toBeFocused();
    await expect(view).toContainText("2 things to decide");
    await expect(goal(SQUIRRELS.title)).toContainText(SQUIRRELS.says);
    await expect(goal(SQUIRRELS.title).getByLabel("1 question")).toBeVisible();
    await expect(goal(SQUIRRELS.title).getByRole("listitem")).toHaveText(
      "Fit the bafflesWhich bracket?",
    );
    // In a short window, the page's row shows in the sidebar, and Back returns the user
    // to the question.
    await page.setViewportSize({ width: 1280, height: 260 });
    const feeder = goal(SURVEY.title).getByRole("button", { name: "Which feeder?" });
    await feeder.scrollIntoViewIfNeeded();
    const stood = await feeder.boundingBox();
    await feeder.click();
    await expect(view).toHaveCount(0);
    await expect(page).toHaveURL(/page=bbbb/);
    await expect(shownRow(page)).toBeInViewport({ ratio: 1 });
    await page.goBack();
    await expect.poll(() => feeder.boundingBox()).toEqual(stood);
    await goal(SQUIRRELS.title)
      .getByRole("button", { name: "Fit the baffles" })
      .click();
    await expect(page).toHaveURL(/page=aaaa/);
    await page.goBack();

    await page.getByRole("radio", { name: "Attention" }).click();
    await expect(heads).toHaveText(["Needs attention"]);
  });

  test("a choice answers its question on its own page, and a second press takes it back", async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const asking = await serve(
      leafPage(
        "Sunday’s boat",
        '<lf-group id="boat"><h2>Which boat home on Sunday?</h2><lf-options id="sail">' +
          '<lf-option id="two" label="The 2 pm"><strong>The 2 pm</strong></lf-option>' +
          '<lf-option id="late" label="The 5:30"><strong class="lf-recommended">The 5:30</strong></lf-option>' +
          "</lf-options></lf-group>" +
          '<lf-group id="bags"><h2>Which bags are coming?</h2><lf-options id="bag" multiple>' +
          '<lf-option id="blue">Blue</lf-option><lf-option id="red">Red</lf-option>' +
          "</lf-options></lf-group>",
      ),
    );
    // Only a live page's own server lists it, and Fleet reads that list as it stands.
    const live = await startServer(asking.pageDir, isolatedSession.env, "persistent");
    await asking.claimForCodex();
    const served = await serve(ORDERED, ON_FLEET);
    await openPage(page, withPage(served.baseUrl, "summary"));
    const { view } = summaryOf(page);
    const choices = view.getByRole("group", { name: "Which boat home on Sunday?" });
    const choice = (name: string) => choices.getByRole("button", { name });
    await expect(choices.getByRole("button")).toHaveText(["The 2 pm", "The 5:30"]);
    await expect(view).toContainText("2 things to decide");
    // One that takes several is answered on its page.
    await expect(view.locator(".lf-fleet-asks").getByRole("button")).toHaveText([
      "Sunday’s boat",
      "Which boat home on Sunday?",
      "The 2 pm",
      "The 5:30",
      "Which bags are coming?",
    ]);
    const answers = async () =>
      (await asking.readEvents()).flatMap((event) =>
        event.kind === "action" ? [[event.widget, event.detail, event.summary]] : [],
      );
    const parts = view.locator(".lf-fleet-asks, .lf-answer");
    const stood = await boxes(parts);
    // The second click of a double one takes nothing back.
    await choice("The 5:30").dblclick();
    await expect(choice("The 5:30")).toHaveAttribute("aria-pressed", "true");
    await expect(view).toContainText("1 thing to decide");
    const given = ["sail", { value: ["late"] }, "The 5:30"];
    await expect.poll(answers).toEqual([given]);
    // Fleet's list has dropped the question too, and the reader is still among them.
    const listed = page.locator(".lf-fleet-row", { hasText: "Sunday’s boat" });
    await expect(listed.locator(".lf-badge-count")).toHaveText("1");
    expect(await boxes(parts)).toEqual(stood);

    await choice("The 5:30").click();
    await expect(view).toContainText("2 things to decide");
    const back = ["sail", { value: null }, "Took back the answer"];
    await expect.poll(answers).toEqual([given, back]);

    // Answered, it goes as the reader leaves.
    await choice("The 2 pm").click();
    await expect.poll(answers).toHaveLength(3);
    await expect(listed.locator(".lf-badge-count")).toHaveText("1");
    await page.mouse.move(5, 5);
    await page.keyboard.press("Escape");
    await expect(choices).toHaveCount(0);

    // Undo on its own page asks it again.
    await page.getByRole("button", { name: "Summary" }).click();
    const last = (await asking.readEvents()).at(-1)!;
    await asking.postEvent({ kind: "undo", undoes: last.id });
    await expect(choices).toBeVisible();

    // Where the page takes no answer, the question is back, and the notice says why.
    await page.route("**/api/pages/*/answer", (route) =>
      route.fulfill({ status: 400, json: { error: "The question has changed" } }),
    );
    await choice("The 2 pm").click();
    await expect(
      page.getByText("Not answered: The question has changed").last(),
    ).toBeVisible();
    await expect(choice("The 2 pm")).toHaveAttribute("aria-pressed", "false");
    takeBrowserErrors(page);
    await live.stop();
  });

  test("a thread opens in the list's place, and what the box sends goes on in Main", async ({
    page,
    serve,
  }) => {
    const served = await serveGoals(serve);
    await askEarlier(served, ["did it merge?", "which bracket fits?"]);
    await appendAgentReply(served, "asked-0", "Yes, at noon.");
    await listPages(page, PAGES);
    await openPage(page, withPage(served.url, "summary"));
    const { view, box, said, talk, names, back, head, reply, show } = summaryOf(page);
    // The one with news comes before the one the agent has.
    await expect(names).toHaveText(["Main", "did it merge?", "which bracket fits?"]);
    await expect(talk("did it merge?")).toContainText("Yes, at noon.");

    // The first message starts Main, and the box under the list goes on with it.
    await view.focus();
    await page.keyboard.press("a");
    await expect(box).toBeFocused();
    await writeField(box, "what does the bracket hold?");
    await sending(page, "the message", () => page.keyboard.press("Enter"));
    await expect(head).toHaveText("Main");
    await expect(reply).toBeFocused();
    await back.click();
    await expect(talk("Main")).toBeFocused();
    await writeField(box, "and how much?");
    await sending(page, "the next", () => page.keyboard.press("Enter"));
    await expect(said("and how much?")).toBeInViewport({ ratio: 1 });
    await expect(reply).toBeFocused();
    const [main, next] = (await served.readEvents()).slice(-2);
    expect(main?.["anchor"]).toMatchObject({ element: "fleet", item: "chat:main" });
    expect(next?.["parent"]).toBe(main?.id);

    await back.click();
    await expect(box).toHaveJSProperty("value", "");
    await talk("did it merge?").click();
    await expect(said("Yes, at noon.")).toBeInViewport({ ratio: 1 });
    await expect(names).toHaveCount(0);
    await expect(reply).toBeFocused();
    await writeField(reply, "good");
    await sending(page, "the reply", () => page.keyboard.press("Enter"));
    expect((await served.readEvents()).at(-1)?.["parent"]).toBe("asked-0");

    // Back past the step that opened a thread returns to the list, as Escape does.
    await page.goBack();
    await expect(names).toHaveCount(3);
    await talk("which bracket fits?").click();
    await expect(head).toHaveText("which bracket fits?");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(talk("which bracket fits?")).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(talk("did it merge?")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(head).toHaveText("did it merge?");

    // Beside the list, the thread leaves the box there, and Escape goes to its row.
    await show("Chat").click();
    await talk("which bracket fits?").click();
    await expect(reply).toBeFocused();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(talk("which bracket fits?")).toBeFocused();
    await writeField(box, "is it raining?");
    await sending(page, "the question", () => page.keyboard.press("Enter"));
    await expect(head).toHaveText("Main");
    await expect(said("is it raining?")).toBeInViewport({ ratio: 1 });
    expect((await served.readEvents()).at(-1)?.["parent"]).toBe(main?.id);
  });

  test("New thread opens a box over the rows, whose words start one", async ({
    page,
    serve,
  }) => {
    const served = await serveGoals(serve);
    await askEarlier(served, ["did it merge?"]);
    await listPages(page, PAGES);
    await openPage(page, withPage(served.url, "summary"));
    const { view, box, start, talk, names, head, back, reply, said } = summaryOf(page);
    await writeField(box, "one for Main");
    const opens = view.getByRole("button", { name: "New thread" });
    await opens.click();
    await expect(start).toBeFocused();
    await expect(names).toHaveText(["Main", "did it merge?"]);
    await expect(talk("Main")).not.toHaveAttribute("aria-current");

    // Leaving it changes nothing, and keeps what the user wrote there.
    await page.keyboard.press("Escape");
    await expect(start).toHaveCount(0);
    await expect(opens).toBeFocused();
    await expect(opens).toHaveText("New thread");
    await page.keyboard.press("Enter");
    await writeField(start, "is the barn camera on?");
    await view.getByRole("button", { name: "Close", exact: true }).click();
    await expect(opens).toContainText("Draft");
    await expect(box).toHaveJSProperty("value", "one for Main");

    await opens.click();
    await expect(start).toHaveJSProperty("value", "is the barn camera on?");
    await sending(page, "the new thread", () => page.keyboard.press("Enter"));
    await expect(head).toHaveText("is the barn camera on?");
    await expect(reply).toBeFocused();
    expect((await served.readEvents()).at(-1)?.["anchor"]).toBeUndefined();

    // A reply left unsent says so on its thread's row, and stands there still, whatever
    // else the user left unfinished in the thread.
    await writeField(reply, "and the oak's?");
    await said("is the barn camera on?").hover();
    await view.getByRole("button", { name: "Edit message" }).click();
    await page.keyboard.type("Quick one: ");
    await back.click();
    await expect(start).toHaveCount(0);
    await expect(talk("is the barn camera on?")).toContainText("Draft and the oak's?");
    await talk("is the barn camera on?").click();
    await expect(reply).toHaveJSProperty("value", "and the oak's?");
  });

  test("what waits on the user comes first, and stays marked until they answer it", async ({
    page,
    serve,
  }) => {
    const served = await serveGoals(serve);
    await askEarlier(served, ["one?", "two?", "three?", "four?"]);
    await appendAgentReply(served, "asked-0", "Which way?", { question: true });
    await appendAgentReply(served, "asked-1", "Done.");
    await appendAgentReply(served, "asked-3", "Now or later?", {
      question: true,
    });
    await listPages(page, PAGES);
    await openPage(page, withPage(served.url, "summary"));
    const { view, talk, names, head, back, reply, show } = summaryOf(page);
    await expect(names).toHaveText(["Main", "four?", "one?", "two?", "three?"]);
    const summary = page.getByRole("button", { name: /^Summary/ });
    await expect(summary.getByLabel("3 threads for you")).toBeVisible();

    // The count steps through them, one press each.
    await view.getByRole("button", { name: "3 for you" }).click();
    await expect(head).toHaveText("four?");
    await view.getByRole("button", { name: "2 for you" }).click();
    await expect(head).toHaveText("one?");
    await view.getByRole("button", { name: "2 for you" }).click();
    await expect(head).toHaveText("two?");

    // Reading one that asks leaves it marked, and one that only told them something not.
    await back.click();
    await expect(talk("four?")).toContainText("Your turn");
    await expect(names).toHaveText(["Main", "four?", "one?", "two?", "three?"]);
    await talk("four?").click();
    await writeField(reply, "later");
    await sending(page, "the answer", () => page.keyboard.press("Enter"));
    await back.click();
    await expect(names).toHaveText(["Main", "one?", "four?", "two?", "three?"]);
    await show("Goals").click();
    await expect(show("Chat").getByLabel("1 thread for you")).toBeVisible();
  });

  test("a long thread opens at what is new, or where the user left it", async ({
    page,
    serve,
  }) => {
    const served = await serveGoals(serve);
    await askEarlier(served, ["how did it go?", "did it merge?"]);
    const long = "Every pole on the north side held through the night. ".repeat(20);
    for (const n of [1, 2, 3]) {
      await appendAgentReply(served, "asked-0", `Day ${n}. ${long}`);
      if (n === 1)
        await served.appendEvent({
          kind: "reply",
          author: "user",
          parent: "asked-0",
          revision: 1,
          text: "and then?",
        });
    }
    await listPages(page, PAGES);
    await openPage(page, withPage(served.url, "summary"));
    const { view, said, talk, back } = summaryOf(page);
    const log = view.locator(".lf-fleet-log");
    const under = async (words: string) => {
      const [top, first] = [await log.boundingBox(), await said(words).boundingBox()];
      return first!.y - top!.y;
    };
    await talk("how did it go?").click();
    await expect.poll(() => under("Day 2.")).toBeLessThan(24);
    expect(await under("Day 2.")).toBeGreaterThanOrEqual(0);

    // Read to its end, it opens there, and left higher up it opens where it stood.
    for (const day of ["Day 2.", "Day 3."]) {
      await said(day).evaluate((node) => node.scrollIntoView({ block: "center" }));
      await expect(said(day)).not.toContainClass("lf-unread");
    }
    await said("Day 1.").evaluate((node) => node.scrollIntoView({ block: "center" }));
    const stood = await under("Day 1.");
    await back.click();
    await talk("did it merge?").click();
    await expect(said("did it merge?")).toBeVisible();
    await back.click();
    await talk("how did it go?").click();
    await expect.poll(() => under("Day 1.")).toBeCloseTo(stood, 0);
    await view.getByRole("button", { name: "Go to the latest message" }).click();
    await expect(
      said("Day 3.").getByText("through the night.").last(),
    ).toBeInViewport();
    await expect(summaryOf(page).reply).toBeFocused();
  });

  test("Resolve returns to the list, which can take it back", async ({
    page,
    serve,
  }) => {
    const served = await serveGoals(serve);
    await askEarlier(served, ["did it merge?", "which bracket fits?"]);
    await listPages(page, PAGES);
    await openPage(page, withPage(served.url, "summary"));
    const { view, start, talk, names, head } = summaryOf(page);
    await talk("did it merge?").click();
    // The second press of a double one works nothing that takes the button's place.
    await sending(page, "the resolve", () =>
      view.getByRole("button", { name: "Resolve", exact: true }).dblclick(),
    );
    await expect(start).toHaveCount(0);
    await expect(names).toHaveText(["Main", "which bracket fits?"]);
    await expect(talk("which bracket fits?")).toBeFocused();
    await expect(view.getByRole("status")).toContainText("Resolved “did it merge?”");
    await sending(page, "the undo", () =>
      view.getByRole("button", { name: "Undo", exact: true }).click(),
    );
    await expect(talk("did it merge?")).toBeFocused();

    // The key does the same on a row and in the thread.
    await sending(page, "the key on a row", () => page.keyboard.press("r"));
    await expect(names).toHaveText(["Main", "which bracket fits?"]);
    await page.keyboard.press("Enter");
    await expect(head).toHaveText("which bracket fits?");
    await page.keyboard.press("Escape");
    await sending(page, "the key in the thread", () => page.keyboard.press("r"));
    await expect(names).toHaveText(["Main"]);

    // The resolved ones are found by their words, and one opens to be reopened.
    await view.getByRole("button", { name: "Resolved 2" }).click();
    await view.getByRole("searchbox", { name: "Find a resolved thread" }).fill("merge");
    await expect(names).toHaveText(["Main", "did it merge?"]);
    await talk("did it merge?").click();
    await sending(page, "the reopening", () =>
      view.getByRole("button", { name: "Reopen", exact: true }).click(),
    );
    await expect(
      view.getByRole("button", { name: "Resolve", exact: true }),
    ).toBeVisible();
  });

  test("a thread resolved in another tab stays under the user writing in it", async ({
    page,
    serve,
  }) => {
    const served = await serveGoals(serve);
    await askEarlier(served, ["did it merge?", "which bracket fits?"]);
    await listPages(page, PAGES);
    await openPage(page, withPage(served.url, "summary"));
    const { view, talk, head, reply } = summaryOf(page);
    await talk("did it merge?").click();
    await writeField(reply, "one mo");
    await served.appendEvent({ kind: "resolve", author: "user", thread: "asked-0" });
    await expect(
      view.getByRole("button", { name: "Reopen", exact: true }),
    ).toBeVisible();
    await page.keyboard.type("re");
    await expect(head).toHaveText("did it merge?");
    await expect(view.locator(".lf-fleet-log leaf-text")).toHaveJSProperty(
      "value",
      "one more",
    );
  });

  test("on Fleet's own page, every box stands on the one colour that tells it from the page", async ({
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
    const { view, box, talk } = summaryOf(page);
    /** The ground `field` is written on, held by whichever box round it paints one. */
    const ground = (field: Locator) =>
      field.evaluate((node) => {
        const clear = "rgba(0, 0, 0, 0)";
        let at: Element = node;
        while (getComputedStyle(at).backgroundColor === clear) at = at.parentElement!;
        return getComputedStyle(at).backgroundColor;
      });
    const chat = await ground(box);
    await talk("did it merge?").click();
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

    // The colour is Fleet's page's own, so without its mark no box wears it.
    await page.evaluate(() => document.documentElement.classList.remove("fleet-page"));
    await expect.poll(() => ground(field)).not.toBe(panel);
    expect(await ground(view.locator("leaf-text"))).toBe(await ground(field));
  });

  test("a link in a message opens another thread in its place", async ({
    page,
    serve,
  }) => {
    const served = await serveGoals(serve);
    await askEarlier(served, ["did it merge?", "which bracket fits?"]);
    await appendAgentReply(served, "asked-1", "See [the merge](#thread=asked-0).");
    await listPages(page, PAGES);
    await openPage(page, withPage(served.url, "summary"));
    const { view, said, talk, head } = summaryOf(page);
    await talk("which bracket fits?").click();
    await view.getByRole("link", { name: "the merge" }).click();
    await expect(head).toHaveText("did it merge?");
    await expect(said("did it merge?")).toBeVisible();
  });

  test("a thread the agent resolved leaves the list once the user has read it", async ({
    page,
    serve,
  }) => {
    const served = await serveGoals(serve);
    await askEarlier(served, ["did it merge?", "which bracket fits?"]);
    await appendAgentReply(served, "asked-0", "Yes, at noon.");
    await served.appendEvent({
      kind: "resolve",
      author: "agent",
      agent: "Claude",
      thread: "asked-0",
    });
    await listPages(page, PAGES);
    await openPage(page, withPage(served.url, "summary"));
    const { view, said, talk, names, back } = summaryOf(page);
    await talk("did it merge?").click();
    await expect(said("Yes, at noon.")).not.toContainClass("lf-unread");
    await back.click();
    await expect(names).toHaveText(["Main", "which bracket fits?"]);
    await expect(view.getByRole("button", { name: "Resolved 1" })).toBeVisible();
  });

  test("a thread the agent opened and closed alone stands among the resolved ones", async ({
    page,
    serve,
  }) => {
    const served = await serveGoals(serve);
    const byAgent = { author: "agent", agent: "Claude" } as const;
    const open = (id: string, text: string) =>
      served.appendEvent({ id, kind: "comment", revision: 1, text, ...byAgent });
    const resolve = (thread: string) =>
      served.appendEvent({ kind: "resolve", thread, ...byAgent });
    for (const n of [1, 2, 3, 4, 5, 6, 7]) {
      await open(`done-${n}`, `Reloaded plugin ${n}`);
      await resolve(`done-${n}`);
    }
    await open("feeders", "Two feeders are empty.");
    await askEarlier(served, ["did it merge?"]);
    await listPages(page, PAGES);
    await openPage(page, withPage(served.url, "summary"));
    const { view, talk, names } = summaryOf(page);
    const listed = ["Main", "Two feeders are empty.", "did it merge?"];
    await expect(names).toHaveText(listed);
    await expect(view.getByRole("button", { name: "Resolved 7" })).toBeVisible();

    // One resolved under the reader keeps its row until they look away.
    await talk("Main").focus();
    await resolve("feeders");
    await expect(talk("Two feeders")).toHaveAttribute("data-lf-resolved");
    await expect(names).toHaveText(listed);
    await leaveRows(page);
    await expect(names).toHaveText(["Main", "did it merge?"]);
    await expect(view.getByRole("button", { name: "Resolved 8" })).toBeVisible();
  });

  test("a message the server refuses goes back to the box", async ({ page, serve }) => {
    const served = await serveGoals(serve);
    await listPages(page, PAGES);
    await openPage(page, withPage(served.url, "summary"));
    const { box, said } = summaryOf(page);
    await writeField(box, "did it merge?");
    const held = await holdMatching(page, () => true);
    await page.keyboard.press("Enter");
    const route = await held.next();
    await expect(said("did it merge?")).toHaveCount(1);
    await route.fulfill({
      json: { ok: false, final: true, error: "Refused for the test" },
    });
    await held.release();
    await expect(said("did it merge?")).toHaveCount(0);
    await expect(box).toHaveJSProperty("value", "did it merge?");
    await expect(box).toBeFocused();
  });

  test("a comment on a goal is a thread that names it", async ({ page, serve }) => {
    const served = await serveGoals(serve);
    await listPages(page, PAGES);
    await openPage(page, withPage(served.url, "summary"));
    const { view, goal, said, head } = summaryOf(page);
    await goal(SQUIRRELS.title).getByText(SQUIRRELS.says).click();
    await page.keyboard.press("c");
    await page.keyboard.insertText("which three are left?");
    await sending(page, "the comment", () => page.keyboard.press("Enter"));
    await expect(head).toHaveText("which three are left?");
    await expect(said("which three are left?")).toBeVisible();
    await expect(view.locator(".lf-fleet-about")).toHaveText(SQUIRRELS.title);
  });

  test("the switch gives one side the width, and a step to a thread shows the chat", async ({
    page,
    serve,
  }) => {
    const served = await serveGoals(serve);
    await askEarlier(served, ["one?", "two?"]);
    await listPages(page, PAGES);
    await openPage(page, withPage(served.url, "summary"));
    const { view, box, goal, said, show, talk, head } = summaryOf(page);
    await expect(show("Both")).toBeChecked();
    await show("Goals").click();
    await expect(talk("one?")).toBeHidden();
    await page.reload();
    await expect(show("Goals")).toBeChecked();

    // Writing to the agent shows the chat.
    await view.focus();
    await page.keyboard.press("a");
    await expect(box).toBeFocused();
    await show("Goals").click();
    await view.focus();
    await page.keyboard.press("t");
    await expect(show("Chat")).toBeChecked();
    await expect(goal(SURVEY.title)).toBeHidden();
    await expect(said("one?")).toBeInViewport({ ratio: 1 });

    // Its width holds the list beside the thread.
    await expect(talk("one?")).toHaveAttribute("aria-current", "true");
    await talk("two?").click();
    await expect(head).toHaveText("two?");
    await expect(talk("two?")).toHaveAttribute("aria-current", "true");
    await expect(said("two?")).toBeInViewport({ ratio: 1 });

    // A window with room for one side offers no Both, and the thread takes the list's.
    await show("Both").click();
    await page.setViewportSize({ width: 390, height: 780 });
    await expect(show("Both")).toHaveCount(0);
    await expect(show("Goals")).toBeChecked();
    await show("Chat").click();
    await expect(said("two?")).toBeVisible();
    await expect(talk("one?")).toHaveCount(0);
  });

  test.describe("as sessions ask and go quiet", () => {
    // The listing, the agent's own threads and the log's answer to an undo change with no
    // input the shift watch hears.
    test.use({ watchShifts: false });

    for (const name of ["Main", "New thread"] as const)
      test(`undo right after a thread's first message returns its words (${name})`, async ({
        page,
        serve,
      }) => {
        const served = await serveGoals(serve);
        await listPages(page, PAGES);
        await openPage(page, withPage(served.url, "summary"));
        const { view, box, start, said } = summaryOf(page);
        const field = name === "Main" ? box : start;
        if (name === "Main") await view.locator(".lf-fleet-talk").first().click();
        else await view.getByRole("button", { name }).click();
        await writeField(field, "did it merge?");
        await sending(page, "the message", () => page.keyboard.press("Enter"));
        await expect(said("did it merge?")).toHaveCount(1);
        await expect(textField(view, { name: "Reply", exact: true })).toBeFocused();
        await sending(page, "its undo", () => page.keyboard.press("ControlOrMeta+z"));
        await expect(said("did it merge?")).toHaveCount(0);
        await expect(field).toBeFocused();
        await expect(field).toHaveJSProperty("value", "did it merge?");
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
      const { said, talk } = summaryOf(page);
      await talk("how did it go?").click();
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
        page.getByRole("button", { name: /^Summary/ }).getByLabel("1 thread for you"),
      ).toBeVisible();
      expect(await said("Day 2.").boundingBox()).toEqual(stood);
    });

    test("a request that asks the user something shows in the chat", async ({
      isolatedSession,
      page,
      serve,
    }) => {
      const served = await serve(FLEET, ON_FLEET);
      await listPages(page, PAGES);
      await openPage(page, withPage(served.url, "summary"));
      await page.getByRole("button", { name: "New session" }).click();
      const dialog = page.getByRole("dialog", { name: "New session" });
      await writeField(textField(dialog, { name: "Prompt", exact: true }), PROMPT);
      await sending(page, "the launch", () => page.keyboard.press("Enter"));
      await answer(served, isolatedSession.env, "launch", {
        line: "Couldn’t start: ~/work isn’t trusted",
        failed: true,
        title: "Bench flake",
        text: "Is ~/work trusted?",
      });
      await page.getByRole("button", { name: new RegExp(PROMPT) }).click();
      await expect(summaryOf(page).said("Is ~/work trusted?")).toBeInViewport();
    });

    test("questions hold still under the reader as one leaves and one joins", async ({
      page,
      serve,
    }) => {
      const served = await serveGoals(serve);
      const pages = [...PAGES];
      await listPages(page, pages);
      await openPage(page, withPage(served.url, "summary"));
      const { view, goal } = summaryOf(page);
      const feeder = goal(SURVEY.title).getByRole("button", { name: "Which feeder?" });
      await feeder.hover();
      const stood = await feeder.boundingBox();

      // The goal above the pointer loses its question and gains another.
      pages[0] = listed(POLES, "Fit the baffles", { questions: ["Which ladder?"] });
      await expect(goal("Just asked")).toContainText("Which ladder?");
      await expect(
        goal(SQUIRRELS.title).getByRole("button", { description: "Off your list" }),
      ).toHaveText("Which bracket?");
      await expect(view).toContainText("2 things to decide");
      expect(await feeder.boundingBox()).toEqual(stood);

      // Once the reader looks away, each question stands under its goal.
      await page.evaluate(() => {
        document.hasFocus = () => false;
        window.dispatchEvent(new Event("blur"));
      });
      await expect(goal("Just asked")).toHaveCount(0);
      await expect(goal(SQUIRRELS.title).getByRole("listitem")).toContainText(
        "Which ladder?",
      );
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
      const { view, box, goal, show } = summaryOf(page);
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
      await goal(SURVEY.title).getByRole("button", { name: "Which feeder?" }).click();
      await pageAlone(CENSUS);

      // So does one a key takes the user to.
      await page.getByRole("button", { name: "Summary" }).click();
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

      // Goals puts the chat away, and Back returns the user to Goals.
      await show("Goals").click();
      await expect(page).toHaveURL(/page=summary$/);
      await goal(SURVEY.title).getByRole("button", { name: "Which feeder?" }).click();
      await pageAlone(CENSUS);
      await page.goBack();
      await expect(show("Goals")).toBeChecked();
      await page.keyboard.press("t");
      await expect(inThread).toHaveCount(1);
      await page.keyboard.press("s");
      await pageAlone(POLES);
    },
  );

  test("a page shown in its place gives the threads back to Leaf's panel", async ({
    page,
    serve,
  }) => {
    const served = await serveGoals(serve);
    await askEarlier(served, ["is the sweep on?"]);
    await listPages(page, PAGES);
    await openPage(page, withPage(served.url, "summary"));
    const { view, said, goal, talk, head } = summaryOf(page);
    await talk("is the sweep on?").click();
    await expect(said("is the sweep on?")).toBeVisible();

    await goal(SURVEY.title).getByRole("button", { name: "Which feeder?" }).click();
    await expect(view).toHaveCount(0);
    await page.locator(".lf-fleet-row", { hasText: "Winter visitors" }).focus();
    await page.keyboard.press("t");
    await expect(
      page.locator(".lf-floating-panel").getByText("is the sweep on?").first(),
    ).toBeVisible();

    // The summary opens again on the thread the user left it on.
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Summary" }).click();
    await expect(head).toHaveText("is the sweep on?");
    await expect(said("is the sweep on?")).toBeVisible();
  });
});
