/** The panel's status and the chrome holding still through news: the agent's state
 *  announced in its own words, and the row's controls left where they stood when news
 *  arrives or a widget's control is pressed. */
import type { Locator, Page } from "playwright/test";
import type * as Displacement from "../../../in_page/displacement.ts";
import type * as ThreadReading from "../../../in_page/thread_reading.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, runLeaf } from "../../harness/serve.ts";
import { PROBE_POLL_MS } from "../../harness/session.ts";
import { openPage, refuse, roundTrip } from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";
import { mediaPath, solidSvg, SUGGESTION_PAGE } from "../../harness/pages.ts";
import { pageAtRest } from "../navigation/helpers.ts";

test.use({ watchShifts: false });

const displacement = inPage<typeof Displacement>("tests/in_page/displacement.js");
const threadReading = inPage<typeof ThreadReading>("tests/in_page/thread_reading.js");

const NEIGHBOUR =
  "[data-lf-offer], [role=tab], [role=button], .lf-btn, .lf-pick, " +
  "button, select, summary, a[href]";

type Watch = ReturnType<typeof Displacement.watchChrome>;
type WatchedBox = Watch["boxes"][number];

function panelField(page: Page): Locator {
  return page.locator(".lf-fp-field leaf-text");
}

function formatTenths(delta: number): string {
  const rounded = Math.round(delta * 10) / 10;
  return Object.is(rounded, -0) ? "0.0" : rounded.toFixed(1);
}

function displaced(
  before: Watch,
  after: readonly WatchedBox[],
  news: boolean = false,
): string[] {
  expect(before.boxes).toHaveLength(before.names.length);
  expect(after).toHaveLength(before.names.length);
  const same = (a: number, b: number) => Math.abs(a - b) < 0.01;
  const moved = (
    was: NonNullable<WatchedBox>,
    now: NonNullable<WatchedBox>,
  ): boolean => {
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
    const was = before.boxes[i];
    const now = after[i];
    if (was && now && moved(was, now)) {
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

test("a status that lasts is announced in its one line", async ({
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
  await expect(page.locator('.lf-fp-icon[data-lf-tone="working"]')).toBeVisible();
  // The page arriving is the document's own announcement, not a change in it.
  const opening = await live.textContent();
  expect(
    opening,
    `the status announced its first reading: ${JSON.stringify(opening)}`,
  ).toBe("");

  await live.evaluate((region) => {
    const heard: string[] = [];
    Object.assign(window, { heard });
    new MutationObserver(() => heard.push(region.textContent.trim())).observe(region, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });

  await page.route("**/api/**", refuse);
  try {
    // A healthy page never asks without news, so give it one: the read that follows
    // is the one the route refuses.
    served.nudge();
    await expect(page.locator('.lf-fp-icon[data-lf-tone="blocked"]')).toBeVisible();
    // A state that goes again at once, as most do on the way from a comment to its
    // answer, is not heard.
    await page.unroute("**/api/**");
    served.nudge();
    await expect(page.locator('.lf-fp-icon[data-lf-tone="working"]')).toBeVisible();
    await page.route("**/api/**", refuse);
    served.nudge();
    const offline = /^Page offline — ask .+ to bring it back$/;
    await expect(live).toHaveText(offline);
    await expect(panelField(page)).toHaveAttribute("data-lf-says", "status");

    await page.route("**/api/state*", (route) =>
      route.fulfill({ status: 401, body: "{}" }),
    );
    const lost = "This tab lost access — open its link in a new tab";
    await expect(live).toHaveText(lost);
    expect(await page.evaluate("heard")).toEqual([
      expect.stringMatching(offline),
      lost,
    ]);
    await expect(panelField(page)).toHaveAttribute("data-lf-says", "error");

    await page.route("**/api/state*", (route) =>
      route.fulfill({ status: 500, json: { error: "projection failed" } }),
    );
    await expect(live).toHaveText("Hit a problem — trying again");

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

const SHOT_SVGS = [solidSvg(320, 180, "#246"), solidSvg(320, 180, "#642")] as const;

/** One control of each kind whose row must keep its place across a press. */
const STILL_CONTROLS = {
  "a margin entry's …": '[data-lf-margin-for="suggestion"] > .lf-margin-more',
  "an option's pick": "#choice-a .lf-pick",
  "a tab": "#tabs .lf-tab-btn:nth-child(2)",
  "a playground's send": "#playground [data-lf-playground-submit]",
  "a shot's view": '#shot .lf-shot-views [role="radio"]:nth-child(2)',
} as const;

test("pressing a widget's control moves none of the controls beside it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Still controls",
      `<h1 id="target">Still controls</h1>
<lf-suggestion id="suggestion"><lf-old>Keep the broad sweep.</lf-old>
  <lf-new>Keep one case per control.</lf-new></lf-suggestion>
<lf-group id="ask" label="Which control?"><h2 id="ask-h">Which control?</h2>
  <lf-options id="options">
    <lf-option id="choice-a" for="target">Keep A</lf-option>
    <lf-option id="choice-b" for="tabs">Keep B</lf-option>
  </lf-options></lf-group>
<lf-tabs id="tabs"><lf-tab id="tab-a" label="First">First panel.</lf-tab>
  <lf-tab id="tab-b" label="Second">Second panel.</lf-tab></lf-tabs>
<lf-group id="card-ask" label="Which card?"><h2 id="card-ask-h">Which card?</h2>
<lf-playground id="playground" controls="top"><form>
    <label id="radius">Corner radius <input type="range" name="radius" min="0" max="24" value="12"></label>
    <button type="reset">Reset</button><button>Use these settings</button></form>
  <div id="preview"><strong>Release card</strong></div>
  <output name="summary" id="summary">Use a <output for="radius"></output>px radius.</output>
</lf-playground></lf-group>
<lf-shot id="shot" view="slider" alt="the card" before="${mediaPath(SHOT_SVGS[0])}" after="${mediaPath(SHOT_SVGS[1])}"></lf-shot>`,
    ),
    {
      files: Object.fromEntries(SHOT_SVGS.map((svg) => [mediaPath(svg).slice(1), svg])),
      // A third margin entry puts the secondary choices behind `…`.
      events: [
        {
          kind: "comment",
          author: "user",
          revision: 1,
          text: "Does this still cover every control?",
          anchor: { element: "suggestion" },
        },
      ],
    },
  );
  await openPage(page, served.url);
  for (const [name, selector] of Object.entries(STILL_CONTROLS)) {
    await test.step(name, async () => {
      const control = page.locator(selector);
      await control.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await pageAtRest(page);
      const before = await displacement.call("watchNeighbours", control, NEIGHBOUR);
      expect(before.names, "no neighbour to hold").not.toEqual([]);
      await control.click();
      await roundTrip(page);
      await pageAtRest(page);
      const after = await displacement.call("boxes", page);
      expect(after.some((box) => box !== null)).toBe(true);
      expect(displaced(before, after)).toEqual([]);
    });
  }
});

test("the poll leaves the panel where it was", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(SUGGESTION_PAGE, { comments: 9 });
  const pinnedUrl = `${served.url}${served.url.includes("?") ? "&" : "?"}pin`;
  await openPage(page, pinnedUrl);

  const icon = page.locator(".lf-fp-icon");
  const badge = icon.locator(".lf-fp-badge");
  await threadReading.waitFor("holdsOpenThreads", page, [9], {
    polling: PROBE_POLL_MS,
  });
  await pageAtRest(page);
  const raw = (await badge.textContent())?.trim() ?? "";
  expect(/^\d+$/.test(raw), `unexpected badge count: ${JSON.stringify(raw)}`).toBe(
    true,
  );
  const owed = Number(raw);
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

  const steps = [
    {
      what: "an agent's comment arrives, dotting the icon with news",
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
        await expect(icon).toHaveAttribute("aria-label", /1 unread thread/);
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
