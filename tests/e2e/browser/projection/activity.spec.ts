/** The activity feed: how it words a pick, holds arrivals until the reader reveals them,
 *  and prints its complete history. */
import { postUserEvent } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, runLeaf } from "../../harness/serve.ts";
import {
  openPage,
  roundTrip,
  told,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";

test.use({ watchShifts: false });

// Matches the server's history window (`server/records/facts.ts:HISTORY_LIMIT`).
const HISTORY_LIMIT = 50;

interface DetachedFeedWindow extends Window {
  detachedFeed?: HTMLElement | null;
}

test("the activity feed words a pick in the document it was made in", async ({
  page,
  serve,
}) => {
  const pageWith = (question: string) =>
    leafPage(
      "Route",
      `<h1>Route</h1>${question}` +
        '<section id="recent"><h2>Recent</h2>' +
        '<lf-activity id="feed"></lf-activity></section>',
    );

  const item = (fast: string, restated: string = "") =>
    `<lf-group id="route-ask" label="Which route?"><h2 id="route-ask-h">Which route?</h2>
  <lf-options id="route">
    <lf-option id="route-fast"${restated}>${fast}</lf-option>
    <lf-option id="route-slow">Slow path</lf-option>
  </lf-options>
</lf-group>`;

  const served = await serve(pageWith(item("Fast path")));
  await openPage(page, served.baseUrl);
  await page.locator("#route-fast .lf-pick").click();
  await roundTrip(page);
  await page.locator("#feed .lf-activity-news").click();
  const row = page.locator("#feed .lf-activity-row", { hasText: "chose" });
  await expect(row).toContainText("chose “Fast path” in");

  // Push the pick out of the server's 50-row history window before publishing revision 2,
  // so revision 2's version row completes 50 newer rows and evicts the pick from history.
  for (let i = 1; i < HISTORY_LIMIT; i += 1) {
    await postUserEvent(served.baseUrl, {
      kind: "comment",
      revision: 1,
      text: `Later record ${i}.`,
    });
  }

  await served.publish(
    2,
    pageWith(item("Quick route", " restated")),
    "reword the option",
  );
  await waitForRevision(page, 2);
  // Confirm the pick actually fell out of the server's history window rather than passing
  // vacuously if `HISTORY_LIMIT` rises later.
  const pick = (await served.readEvents()).find((event) => event["verb"] === "choose");
  expect(pick).toBeDefined();
  const stateResponse = await page.request.get(
    `${new URL(page.url()).origin}/api/state`,
  );
  try {
    expect(stateResponse.ok()).toBe(true);
    const state = (await stateResponse.json()) as {
      browser: { history: readonly { id: string }[] };
    };
    expect(state.browser.history.some((entry) => entry.id === pick!["id"])).toBe(false);
  } finally {
    await stateResponse.dispose();
  }
  await expect(page.locator("#feed .lf-activity-news")).toHaveText(
    `Show ${HISTORY_LIMIT} new`,
  );
  await expect(row).toContainText("chose “Fast path” in");
  await expect(row.getByRole("link")).toHaveCount(0);

  await served.publish(3, pageWith(""), "drop the question");
  await waitForRevision(page, 3);
  await expect(row).toContainText("chose “Fast path” in");
});

test("activity prints complete history even when closed or held", async ({
  browserName,
  page,
  serve,
}) => {
  // This follows Chromium's printing, which passes the live document through print media
  // and back. Firefox prints a static copy of the document, and the print emulation that
  // stands in for it drops the live page's focus as it starts.
  test.skip(
    browserName !== "chromium",
    "Firefox print emulation drops live document focus",
  );

  const served = await serve(
    leafPage(
      "History",
      '<h1>History</h1><lf-activity id="feed"></lf-activity>',
      // Keep the outer boxes fixed so only the feed changes size at each media
      // transition; a shallower resize masks observer re-registration.
      {
        head: "<style>body { block-size: 900px !important; padding: 0 !important; }</style>",
      },
    ),
  );
  await openPage(page, served.url);

  const control = page.locator("#feed .lf-activity-news");
  await expect(control).toHaveAttribute("aria-expanded", "false");

  // A feed reconnected after the media changed reads its current print mode.
  await page.evaluate(() => {
    const win = window as DetachedFeedWindow;
    win.detachedFeed = document.getElementById("feed");
    win.detachedFeed?.remove();
  });
  await page.emulateMedia({ media: "print" });
  await page.evaluate(() => {
    const feed = (window as DetachedFeedWindow).detachedFeed;
    if (!feed) throw new Error("missing detachedFeed");
    document.querySelector("main")?.append(feed);
  });
  await expect(page.locator("#feed .lf-activity-row")).toHaveCount(1);
  await expect(page.locator("#feed .lf-activity-row")).toBeVisible();
  await expect(control).toBeHidden();

  await page.emulateMedia({ media: "screen" });
  await expect(control).toBeVisible();
  await expect(control).toHaveAttribute("aria-expanded", "false");

  await control.click();
  const comment = await postUserEvent(served.baseUrl, {
    revision: 1,
    kind: "comment",
    text: "A held record for paper.",
  });
  await told(page);
  await expect(control).toHaveText("Show 1 new");
  await expect(page.locator("#feed .lf-activity-row")).toHaveCount(1);

  await page.emulateMedia({ media: "print" });
  await expect(page.locator("#feed .lf-activity-row")).toHaveCount(2);
  await expect(page.locator("#feed .lf-activity-row").first()).toContainText(
    "A held record for paper.",
  );

  await page.emulateMedia({ media: "screen" });
  await expect(control).toHaveText("Show 1 new");
  await expect(page.locator("#feed .lf-activity-row")).toHaveCount(1);

  await control.click();
  const resolution = await postUserEvent(served.baseUrl, {
    kind: "resolve",
    thread: comment.id,
  });
  await told(page);
  await control.click();

  const target = page.locator("#feed .lf-activity-row").first().locator("button");
  await control.press("Tab");
  await expect(target).toBeFocused();

  await postUserEvent(served.baseUrl, {
    kind: "undo",
    undoes: resolution.id,
  });
  await told(page);
  await expect(control).toHaveText("Refresh activity");

  await page.emulateMedia({ media: "print" });
  await expect(page.locator("#feed .lf-activity-row").first()).toHaveAttribute(
    "data-lf-withdrawn",
    "",
  );

  await page.emulateMedia({ media: "screen" });
  await expect(control).toHaveText("Refresh activity");
  await expect(target).toBeFocused();
});

test("activity holds what arrived while away against the rows its tab kept", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "History",
      '<h1>History</h1><section id="recent"><h2>Recent</h2>' +
        '<lf-activity id="feed"></lf-activity></section><section id="policy">' +
        '<h2>Policy</h2><p id="reading">Keep this visible line.</p></section>',
    ),
  );
  await openPage(page, served.baseUrl);

  const control = page.locator("#feed .lf-activity-news");
  const rows = page.locator("#feed .lf-activity-row");
  const first = await postUserEvent(served.baseUrl, {
    revision: 1,
    kind: "comment",
    anchor: { element: "policy" },
    text: "First incoming update",
  });
  await told(page);
  await control.click();
  await expect(control).toHaveText("Hide activity");
  await expect(rows).toHaveCount(2);

  // The tab is away while the arrival lands, so only the new document's first answer
  // can carry it.
  await page.goto("about:blank");
  await runLeaf(
    [
      "thread",
      "reply",
      served.pageDir,
      first.id,
      "--text",
      "An arrival while the tab was away, long enough to grow the feed.",
    ],
    isolatedSession.env,
  );
  await page.goto(served.baseUrl);
  await waitUntilReady(page);
  await expect(control).toHaveText("Show 1 new");
  await expect(rows).toHaveCount(2);
});
