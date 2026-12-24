/** WebKit localStorage recovery for unsent comments, background tab drops, and unsent picks. */
import { test } from "../../harness/fixtures.ts";
import {
  runBackgroundDrop,
  runEndedPendingThread,
  runUnsentPickOutage,
} from "./kept-words-support.ts";

test.use({ browserName: "webkit", watchShifts: false });

test.beforeEach(({}, testInfo) => {
  test.skip(
    testInfo.project.name !== "browser",
    "runs once in the default browser project",
  );
});

test("WebKit ENDED tab at unsent comment URL recovers across reload", ({
  browser,
  isolatedSession,
  serve,
}) => runEndedPendingThread(browser, serve, isolatedSession.env));

test("WebKit background drop recovers saved draft after drafts.json vanishes", ({
  browser,
  serve,
}) => runBackgroundDrop(browser, serve));

test("WebKit unsent pick is named after outage and clears on re-pick", ({
  browser,
  isolatedSession,
  serve,
}) => runUnsentPickOutage(browser, serve, isolatedSession.env));
