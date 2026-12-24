/** The panel's status and the chrome holding still through news: the agent's state
 *  announced in its own words, and the row's controls left where they stood when news
 *  arrives. */
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { Locator, Page } from "playwright/test";
import type * as Displacement from "../../../in_page/displacement.ts";
import type * as ThreadReading from "../../../in_page/thread_reading.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  LEAF_COMMAND,
  PROBE_POLL_MS,
  REPO_ROOT,
  SERVED_TIMEOUT_MS,
} from "../../harness/session.ts";
import { openPage, refuse, rendered } from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";

test.use({ watchShifts: false });

const execFileAsync = promisify(execFile);
const [LEAF_EXEC, ...LEAF_PREFIX] = LEAF_COMMAND;

const displacement = inPage<typeof Displacement>("tests/in_page/displacement.js");
const threadReading = inPage<typeof ThreadReading>("tests/in_page/thread_reading.js");

const NEIGHBOUR =
  "[data-lf-offer], [role=tab], [role=button], .lf-btn, .lf-pick, " +
  "button, select, summary, a[href]";

const SUGGESTION_PAGE = leafPage(
  "suggestions",
  `
<h1 id="h">Feeder notes</h1>
<p id="replace">The camera survey found two dead zones.
  <lf-suggestion id="sug-refill">
    <lf-old>Refill every feeder each morning.</lf-old>
    <lf-new>Refill a feeder when its camera shows it half-empty.</lf-new>
  </lf-suggestion></p>
<p id="insert">Seed mix stays through the migration.
  <lf-suggestion id="sug-thistle">
    <lf-new>Switch the north feeder to thistle in autumn.</lf-new>
  </lf-suggestion></p>
<lf-board id="feeders">
  <lf-column id="col-todo" label="To do">
    <lf-card id="card-heater" label="Heated perch">      <strong>Heated perch</strong> <lf-suggestion id="sug-in-card">
        <lf-old>Wire the south feeder.</lf-old>
        <lf-new>Wire the south feeder to the porch circuit.</lf-new>
      </lf-suggestion></lf-card>
  </lf-column>
  <lf-column id="col-done" label="Done"></lf-column>
</lf-board>
`,
);

type WatchedBox = [number, number, number, number, string] | null;

async function runLeaf(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<string> {
  const { stdout } = await execFileAsync(LEAF_EXEC, [...LEAF_PREFIX, ...args], {
    cwd: REPO_ROOT,
    env,
    timeout: SERVED_TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout;
}

function panelField(page: Page): Locator {
  return page.locator(".lf-fp-field leaf-text");
}

function nudge(pageDir: string): void {
  const target = path.join(pageDir, "events.jsonl");
  const now = new Date();
  fs.utimesSync(target, now, now);
}

async function pageAtRest(page: Page): Promise<void> {
  await rendered(page);
  const loaded = await page.evaluate(() =>
    globalThis.__leafRenderDriver.load("/probes/index.js"),
  );
  if (!loaded) {
    const ready = await page.waitForFunction(
      () => globalThis.__leafRenderDriver.load("/probes/index.js"),
      undefined,
      { polling: PROBE_POLL_MS },
    );
    await ready.dispose();
  }
  const settled = await page.waitForFunction(
    () =>
      Boolean(globalThis.__leafRenderDriver.call({ name: "pageSettled", args: [] })),
    undefined,
    { polling: PROBE_POLL_MS },
  );
  await settled.dispose();
  await rendered(page);
}

function formatTenths(delta: number): string {
  const rounded = Math.round(delta * 10) / 10;
  return Object.is(rounded, -0) ? "0.0" : rounded.toFixed(1);
}

function displaced(
  before: { readonly names: readonly string[]; readonly boxes: readonly WatchedBox[] },
  boxes: readonly WatchedBox[],
  news: boolean = false,
): string[] {
  const same = (a: number, b: number) => Math.abs(a - b) < 0.01;
  const moved = (was: WatchedBox, now: WatchedBox): boolean => {
    if (now === null || was === null) return false;
    if (news && was[4] !== now[4]) {
      const held = same(was[0], now[0]) || same(was[2], now[2]);
      return !held || !same(was[1], now[1]) || !same(was[3], now[3]);
    }
    return !(
      same(was[0], now[0]) &&
      same(was[1], now[1]) &&
      same(was[2], now[2]) &&
      same(was[3], now[3])
    );
  };

  const result: string[] = [];
  for (let i = 0; i < before.names.length; i += 1) {
    const was = before.boxes[i] ?? null;
    const now = boxes[i] ?? null;
    if (was !== null && now !== null && moved(was, now)) {
      const deltas = [
        now[0] - was[0],
        now[1] - was[1],
        now[2] - was[2],
        now[3] - was[3],
      ].map(formatTenths);
      result.push(
        `${before.names[i]} moved by [${deltas.join(", ")}] (left, top, right, bottom)`,
      );
    }
  }
  return result;
}

test("a status kind change is announced in the status's own words", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(SUGGESTION_PAGE);
  await runLeaf(["page", "claim", served.pageDir], isolatedSession.env);
  await runLeaf(
    [
      "task",
      "create",
      served.pageDir,
      "page",
      "--title",
      "Writing the page",
      "--status",
      "running",
      "--text",
      "Writing the page",
    ],
    isolatedSession.env,
  );
  await openPage(page, served.url);

  const live = page.locator(".lf-live");
  await expect(page.locator('.lf-fp-leaf[data-lf-tone="working"]')).toBeVisible();
  // The page arriving is the document's own announcement, not a change in it.
  const opening = await live.textContent();
  expect(
    opening,
    `the status announced its first reading: ${JSON.stringify(opening)}`,
  ).toBe("");

  await page.route("**/api/**", refuse);
  try {
    // A healthy page never asks without news, so give it one: the read that follows
    // is the one the route refuses.
    nudge(served.pageDir);
    await expect(live).toContainText("Page offline");
    await expect(page.locator('.lf-fp-leaf[data-lf-tone="blocked"]')).toBeVisible();
    await expect(panelField(page)).toHaveAttribute("data-lf-says", "status");

    await page.route("**/api/state*", (route) =>
      route.fulfill({ status: 401, body: "{}" }),
    );
    await expect(live).toContainText("This tab lost access");
    await expect(panelField(page)).toHaveAttribute("data-lf-says", "error");

    await page.route("**/api/state*", (route) =>
      route.fulfill({ status: 500, json: { error: "projection failed" } }),
    );
    await expect(live).toContainText("Hit a problem: projection failed");

    // The refused and failed reads recur on the page's clock until it closes.
    await page.close();
    await consumeBrowserErrors(page, httpErrorConsole(401), httpErrorConsole(500));
  } finally {
    if (!page.isClosed()) {
      await page.unroute("**/api/**");
    }
  }
});

test("the neighbour reading detects a whole row moving on press", async ({
  watchedBrowser,
}) => {
  const unwatchedPage = await watchedBrowser.unwatched.newPage();
  try {
    await unwatchedPage.setViewportSize({ width: 800, height: 600 });
    await unwatchedPage.setContent(`
      <div class="lf-margin-cluster">
        <button id="move" onclick="this.parentElement.style.transform =
          this.parentElement.style.transform ? 'translate(2000px, 24px)' :
            'translate(32px, 24px)'">Move row</button>
        <button>Neighbour</button>
      </div>
    `);

    const before = await displacement.call(
      "watchNeighbours",
      unwatchedPage.locator("#move"),
      NEIGHBOUR,
    );
    expect(before.names).toEqual(['button "Neighbour"']);
    expect(displaced(before, await displacement.call("boxes", unwatchedPage))).toEqual(
      [],
    );

    await unwatchedPage.locator("#move").click();
    expect(displaced(before, await displacement.call("boxes", unwatchedPage))).toEqual([
      'button "Neighbour" moved by [32.0, 24.0, 32.0, 24.0] (left, top, right, bottom)',
    ]);

    // Moving beyond the viewport is displacement too, not hiding the control.
    await unwatchedPage.locator("#move").click();
    const neighbourBox = await unwatchedPage
      .getByRole("button", { name: "Neighbour" })
      .boundingBox();
    expect(neighbourBox?.x ?? 0).toBeGreaterThan(800);
    expect(displaced(before, await displacement.call("boxes", unwatchedPage))).toEqual([
      'button "Neighbour" moved by [2000.0, 24.0, 2000.0, 24.0] (left, top, right, bottom)',
    ]);
  } finally {
    await unwatchedPage.close();
  }
});

test("the poll leaves the panel where it was", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(SUGGESTION_PAGE);
  for (let i = 0; i < 9; i += 1) {
    await served.postEvent({
      kind: "comment",
      revision: 1,
      text: `Comment ${i}. ${"Long enough to wrap. ".repeat(4)}`,
    });
  }

  const pinnedUrl = `${served.url}${served.url.includes("?") ? "&" : "?"}pin`;
  await openPage(page, pinnedUrl);

  const leaf = page.locator(".lf-fp-leaf");
  const badge = leaf.locator(".lf-fp-badge");
  await threadReading.waitFor("holdsOpenThreads", page, [9], {
    polling: PROBE_POLL_MS,
  });
  await pageAtRest(page);
  const owed = Number.parseInt((await badge.textContent()) ?? "", 10);
  expect(owed).toBeGreaterThanOrEqual(3);

  const decide = async (...widgets: readonly string[]) => {
    for (const widget of widgets) {
      await served.postEvent({
        kind: "action",
        revision: 1,
        widget,
        verb: "decide",
        detail: { outcome: "accept" },
        answered: true,
      });
    }
  };

  const steps: readonly {
    readonly what: string;
    readonly drive: () => Promise<void>;
    readonly arrived: () => Promise<void>;
  }[] = [
    {
      what: "an agent's comment arrives, dotting the Leaf icon with news",
      drive: async () => {
        await runLeaf(
          [
            "thread",
            "create",
            served.pageDir,
            "--title",
            "Tenth",
            "--text",
            "A tenth.",
          ],
          isolatedSession.env,
        );
      },
      arrived: async () => {
        await expect(leaf).toHaveAttribute("aria-label", /1 unread thread/);
      },
    },
    {
      what: "a new version is published",
      drive: async () => {
        await served.publish(2, SUGGESTION_PAGE, "two");
      },
      arrived: async () => {
        await expect(
          page
            .locator(".lf-fp-field .lf-compose-press")
            .filter({ hasText: "Open latest" }),
        ).toBeVisible();
      },
    },
    {
      what: "another tab decides two of the three pending suggestions",
      drive: () => decide("sug-refill", "sug-thistle"),
      arrived: async () => {
        await expect(badge).toHaveText(String(owed - 2));
      },
    },
    {
      what: "another tab decides the last one",
      drive: () => decide("sug-in-card"),
      arrived: async () => {
        await expect(badge).toHaveText(owed > 3 ? String(owed - 3) : "");
      },
    },
  ];

  for (const { what, drive, arrived } of steps) {
    const before = await displacement.call("watchChrome", page, NEIGHBOUR);
    expect(
      before.names.length,
      `before ${what} the panel was showing only ${JSON.stringify(before.names)}, which is fewer controls than its row always has`,
    ).toBeGreaterThanOrEqual(3);
    await drive();
    await arrived();
    await pageAtRest(page);
    const moved = displaced(before, await displacement.call("boxes", page), true);
    expect(moved, `${what} and the panel moved:\n  ${moved.join("\n  ")}`).toEqual([]);
  }
});
