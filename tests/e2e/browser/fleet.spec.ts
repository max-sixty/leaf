/** `<lf-fleet>`'s sidebar over the machine's live pages, cross-version listings, and
 *  its New session launch flow. */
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
import { leafPage, runLeaf } from "../harness/serve.ts";
import {
  holdRoutes,
  openPage,
  readTraffic,
  rendered,
  roundTrip,
  sending,
  waitUntilReady,
} from "../harness/waits.ts";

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
): unknown[] {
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

async function listPages(page: Page, pages: readonly unknown[]): Promise<void> {
  const listing = JSON.stringify({ reading: "fixture", pages });
  await page.route("**/api/news*", (route) =>
    route.request().url().includes("pages=1")
      ? route.fulfill({
          body: `event: pages\ndata: ${listing}\n\n`,
          contentType: "text/event-stream",
        })
      : route.continue(),
  );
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

  const launches = (await served.readEvents()).filter(
    (event) => event["verb"] === "launch",
  );
  const requestId = (launches[0]!["detail"] as { request: string }).request;
  const created = JSON.parse(
    await runLeaf(
      [
        "thread",
        "create",
        served.pageDir,
        "--title",
        "Bench flake",
        "--text",
        "Is ~/work trusted?",
        "--question",
      ],
      isolatedSession.env,
    ),
  ) as { id: string };

  const line = "Couldn’t start: ~/work isn’t trusted";
  await runLeaf(
    [
      "data",
      "set",
      served.pageDir,
      "fleet-answers",
      "--text",
      JSON.stringify({
        answers: {
          [requestId]: { thread: created.id, line, failed: true },
        },
      }),
    ],
    isolatedSession.env,
  );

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
