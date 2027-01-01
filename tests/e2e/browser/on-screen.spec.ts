/** The record of what was on the user's screen and for how long
 *  (`browser/runtime/host/on-screen.ts`). */
import { createHash } from "node:crypto";
import { expect, test } from "../harness/fixtures.ts";
import { readObservations } from "../harness/interaction-log.ts";
import { leafPage } from "../harness/serve.ts";
import { rendered } from "../harness/waits.ts";

const named = (words: string) =>
  createHash("md5").update(JSON.stringify(words)).digest("hex").slice(0, 16);

const TOP = "The ferry leaves at noon.";
const MIDDLE = "The crossing takes an hour.";
const FOOT = "The last boat back is at six.";

test("each stretch at the page records the passages shown in it, and for how long", async ({
  page,
  serve,
}) => {
  const gap = '<div style="height: 300vh"></div>';
  const served = await serve(
    leafPage(
      "Ferry",
      `<p id="top">${TOP}</p>${gap}<p>${MIDDLE}</p>${gap}<p id="foot">${FOOT}</p>`,
    ),
  );
  const stretches = () =>
    readObservations(served.pageDir).filter(({ type }) => type === "on_screen");
  const words = (row = stretches().at(-1)!) =>
    (row["passages"] as { words: string; ms: number }[]).map((passage) => passage.words);

  await page.clock.install();
  await page.goto(served.baseUrl);
  await rendered(page);
  await page.clock.runFor(61_000);
  expect(stretches()).toEqual([]);

  // The first input past a minute ends the stretch, and is the next one's own.
  await page.mouse.click(5, 5);
  await expect.poll(stretches).toHaveLength(1);
  const [first] = stretches();
  expect(first).toMatchObject({ focused: true, revision: 1 });
  expect(first!["last_input_ms"]).toBeUndefined();
  expect(first!["ms"]).toBeGreaterThanOrEqual(60_000);
  expect(words()).toContain(named(TOP));
  expect(words()).not.toContain(named(FOOT));

  // Scrolling past the middle shows it for less than a glance.
  await page.locator("#foot").scrollIntoViewIfNeeded();
  await rendered(page);
  await page.clock.runFor(5000);
  await page.goto("about:blank");
  await expect.poll(stretches).toHaveLength(2);
  const last = stretches().at(-1)!;
  expect(last["last_input_ms"]).toBeDefined();
  expect(words()).toContain(named(FOOT));
  expect(words()).not.toContain(named(MIDDLE));
});
