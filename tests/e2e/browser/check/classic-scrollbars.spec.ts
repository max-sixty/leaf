/** A classic scrollbar, which takes a track of its own under a sideways scroller. */
import { test } from "../../harness/fixtures.ts";
import { expectDiagramClearOfTrack } from "./helpers.ts";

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
