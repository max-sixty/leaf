/** WebKit storage, background visibility drop, and unsent-act recovery checks. */
import { test } from "../../harness/fixtures.ts";
import {
  runBackgroundDrop,
  runEndedPendingThread,
  runUnsentPickOutage,
} from "./kept-words-support.ts";

test.use({ browserName: "webkit", watchShifts: false });
test.skip(
  () => test.info().project.name !== "browser",
  "WebKit kept-words coverage runs once under browser project",
);

test("WebKit keeps unsent comments, background drops, and unsent picks across restarts", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  await test.step("ENDED tab at unsent comment URL recovers across reload", () =>
    runEndedPendingThread(browser, serve, isolatedSession.env));
  await test.step("background drop recovers saved draft after drafts.json vanishes", () =>
    runBackgroundDrop(browser, serve));
  await test.step("unsent pick is named after outage and clears on re-pick", () =>
    runUnsentPickOutage(browser, serve, isolatedSession.env));
});
