import { claimPage } from "../browser/margin/helpers.ts";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage, refuse, rendered, resized } from "../harness/waits.ts";
import { ticked } from "../harness/actions.ts";

test("a message's age grows with the days and moves nothing else in its thread", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const comment = (element: string) => ({
    kind: "comment" as const,
    author: "user" as const,
    revision: 1,
    text: "Check whether these jobs can share one visit.",
    anchor: { element },
  });
  const served = await serve(
    leafPage(
      "Threads by the day",
      '<h1 id="title">Before the frost</h1><p id="visit">One visit, two jobs.</p>' +
        '<lf-test-plan id="jobs" label="Jobs"><lf-test-task id="bracket" status="active" talk>' +
        "<strong>Which jobs can share a visit?</strong></lf-test-task></lf-test-plan>",
    ),
    { events: [comment("visit"), comment("bracket")] },
  );
  await claimPage(served, isolatedSession.env);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await page.locator('[data-lf-margin-for="visit"] .lf-margin-marker').click();
  // Off the message's time, whose tooltip would follow its words as they widen.
  await page.mouse.move(0, 0);
  const surfaces = [".lf-margin-preview", "#bracket .lf-page-thread"].map((selector) =>
    page.locator(selector),
  );
  const times = surfaces.map((surface) => surface.locator(".lf-msg-head time").first());
  for (const time of times) await expect(time).toHaveText(/^(just now|\d+m ago)$/);
  const places = () =>
    Promise.all(
      surfaces.map((surface) =>
        surface.evaluate((root) =>
          [root, ...root.querySelectorAll("b, button, leaf-text, .lf-msg-body")].map(
            (node) => node.getBoundingClientRect().toJSON() as object,
          ),
        ),
      ),
    );
  await rendered(page);
  const before = await places();
  const clock = await times[0]!.evaluate((node) =>
    new Date((node as HTMLTimeElement).dateTime).toLocaleTimeString(undefined, {
      timeStyle: "short",
    }),
  );
  // Past Chrome's grace for recent input, so the ages change as news.
  await page.waitForFunction(
    (at) => performance.now() - at > 500,
    await page.evaluate(() => performance.now()),
  );
  // A state read would set the page's clock back by the server's.
  await page.route("**/api/state*", refuse);
  const now = Date.now();
  for (const [days, age] of [
    [1, /^Yesterday /],
    // A day in an earlier year also names its year, as three days on from late December.
    [3, /^\p{L}+ \d{1,2}(, \d{4})? /u],
  ] as const) {
    await page.clock.setFixedTime(now + days * 24 * 60 * 60 * 1000);
    await ticked(page);
    for (const time of times) {
      await expect(time).toHaveText(age);
      expect(await time.textContent()).toContain(clock);
    }
    expect(await places()).toEqual(before);
  }
});
