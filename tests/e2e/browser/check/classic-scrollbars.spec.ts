/** A classic scrollbar, which takes a track of its own under a sideways scroller. */
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage } from "../../harness/waits.ts";
import { expectDiagramClearOfTrack, scrollbarClearance } from "./helpers.ts";

// Classic scrollbars require Chromium without `--hide-scrollbars` and `::-webkit-scrollbar`.
test.skip(
  ({ browserName }) => browserName !== "chromium",
  "classic scrollbars require Chromium without --hide-scrollbars",
);

test.use({
  watchShifts: false,
  launchOptions: async ({ launchOptions }, use) => {
    await use({ ...launchOptions, ignoreDefaultArgs: ["--hide-scrollbars"] });
  },
});

for (const track of [15, 20]) {
  test(`a drawn diagram keeps clear of its ${track}px scrollbar`, async ({
    page,
    serve,
  }) => {
    await expectDiagramClearOfTrack(page, serve, track);
  });
}

test("the clearance reading accepts the room a classic track takes", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Classic scrollbar room",
      `<h1 id="t">Allocated track</h1><div id="classic">${"sideways words ".repeat(30)}</div>`,
      {
        head: `<style>
  #classic { width: 240px; overflow: auto; white-space: nowrap; padding: 0; border: 0; }
  #classic::-webkit-scrollbar { height: 20px; }
</style>`,
      },
    ),
  );
  await openPage(page, served.url);
  expect(
    await page.locator("#classic").evaluate((box: HTMLElement) => ({
      scrolls: box.scrollWidth > box.clientWidth,
      track: box.offsetHeight - box.clientHeight,
    })),
  ).toEqual({ scrolls: true, track: 20 });
  expect(await scrollbarClearance(page)).toEqual([]);
});
