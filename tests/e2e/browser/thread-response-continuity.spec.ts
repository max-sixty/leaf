/** A thread's reply box through a send still under way. */
import type { Route } from "playwright/test";
import { openPanelThread, panelField, postUserEvent } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage, rendered, roundTrip } from "../harness/waits.ts";

test("a draft typed during a reply's send outlives its admission", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Reply drafts", "<h1>Review the release</h1>"));
  const root = await postUserEvent(served.baseUrl, {
    kind: "comment",
    revision: 1,
    text: "Keep the review clear.",
  });
  await openPage(page, served.url);
  await openPanelThread(page, root.id);
  const draft = panelField(page);

  const heldReply = Promise.withResolvers<Route>();
  let releaseRoute: Route | null = null;
  const disposable = await page.route("**/api/event", async (route) => {
    const payload = route.request().postDataJSON() as { kind?: unknown } | null;
    if (payload?.kind === "reply" && releaseRoute === null) {
      releaseRoute = route;
      heldReply.resolve(route);
      return;
    }
    await route.continue();
  });

  try {
    const first =
      "Keep the reader's words in the thread while this reply is being sent.";
    const newer = "Keep the next draft separate from the reply still being sent.";
    await draft.click();
    await page.keyboard.insertText(first);
    await page.keyboard.press("ControlOrMeta+Enter");

    const held = await heldReply.promise;
    await rendered(page);
    await expect(draft).toHaveJSProperty("value", "");

    await draft.click();
    await page.keyboard.insertText(newer);
    releaseRoute = null;
    await held.continue();
    await roundTrip(page);
    await rendered(page);
    await expect(draft).toHaveJSProperty("value", newer);
  } finally {
    if (releaseRoute !== null) {
      await (releaseRoute as Route).continue().catch(() => {});
    }
    await disposable.dispose().catch(() => {});
  }
});
