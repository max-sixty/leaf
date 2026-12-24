/** In WebKit, which lacks `moveBefore`, a live summary folds its messages where they
 *  stand without reloading an iframe sample or losing the user's selection. */
import { test } from "../../harness/fixtures.ts";
import { runSummaryFoldsInPlace } from "./support.ts";

test.use({
  browserName: "webkit",
  watchShifts: false,
});

test.skip(
  () => test.info().project.name !== "browser",
  "runs once in WebKit under the browser tier",
);

test("a summary folds its messages where they stand in WebKit", async ({
  isolatedSession,
  page,
  serve,
}) => {
  await runSummaryFoldsInPlace(page, serve, isolatedSession.env);
});
