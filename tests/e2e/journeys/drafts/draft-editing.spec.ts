/** End-to-end `lf-draft` editing journeys: reply drafts inside the panel and
 *  empty-body edits surviving revisions, reloads, and transient save failures. */
import type * as Posts from "../../../in_page/posts.ts";
import { openPanelThread, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { JOURNEY_V1, JOURNEY_V2 } from "../../harness/pages.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  openPage,
  pressDraftControl,
  told,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import { storedDraftText, untilDraftSettled } from "../../browser/drafts/helpers.ts";
import { appendComment } from "../../browser/threads/support.ts";

test.use({ watchShifts: false });

const posts = inPage<typeof Posts>("tests/in_page/posts.js");

test("a click on a reply's draft opens it in the panel", async ({ page, serve }) => {
  // A draft an agent sends in a reply opens at a click on its words in the panel's
  // thread, as one on the page does. The message the reader draws it in is Leaf's own
  // surface, marked as generated chrome, and a draft that took that mark for a press
  // of its own would leave the click to it, so only its pencil would open it.
  const served = await serve(leafPage("Reply draft", "<h1>Reply draft</h1>"));
  const question = appendComment(served, "Could you draft the note?");
  await served.postReply(
    { responds: question },
    'Here it is:\n\n<lf-draft id="reply-draft">\n<pre>The note to send.</pre></lf-draft>',
    { done: true },
  );
  await openPage(page, served.url);
  const draft = (await openPanelThread(page, question)).locator("lf-draft");
  await draft
    .locator(".lf-draft-body")
    .getByText("The note to send.")
    .click({ modifiers: ["ControlOrMeta"] });
  await expect(draft.locator("leaf-text")).toBeFocused();
});

test("an empty draft survives reload and a live revision", async ({ page, serve }) => {
  // Empty text is a real replacement, not the absence of a saved draft. Deleting
  // the whole body must survive a live revision and reload, then arrive in the log
  // as an ordinary absolute edit.
  const served = await serve(JOURNEY_V1);
  await openPage(page, served.baseUrl);
  const draft = page.locator("#draft-ops");
  await draft.locator('[data-lf-draft-action="edit"]').click();
  await writeField(draft.locator("leaf-text"), "");
  expect(await storedDraftText(page, "widget:edit:draft-ops")).toBe("");

  await served.publish(2, JOURNEY_V2, "v2");
  await told(page);
  await waitForRevision(page, 2);
  await expect(draft.locator("leaf-text")).toBeFocused();
  await expect(draft.locator("leaf-text")).toHaveJSProperty("value", "");
  expect(page.url()).not.toContain("/versions/");

  await page.reload({ waitUntil: "load" });
  await waitUntilReady(page);
  await expect(draft.locator("leaf-text")).toBeVisible();
  await expect(draft.locator("leaf-text")).toHaveJSProperty("value", "");

  await posts.call("failAction", page, "edit");
  await pressDraftControl(page, "save", "draft-ops");
  // A 503 cannot say whether the server appended before its answer was lost. Keep
  // the one saved gesture visibly pending and its draft recoverable; reopening the
  // editor would invite a second gesture while this attempt is still retrying.
  await expect(draft).toHaveAttribute("aria-busy", "true");
  await expect(draft.locator("leaf-text")).toHaveCount(0);
  await expect(draft.locator(".lf-draft-body")).toHaveText("");
  expect(await storedDraftText(page, "widget:edit:draft-ops")).toBe("");

  await posts.call("stopFailing", page);
  await waitForRevision(page, 2);
  await expect(page.locator("#draft-ops .lf-draft-body")).toHaveText("");
  await untilDraftSettled(page, "widget:edit:draft-ops");
  const actions = (await served.readEvents()).filter((e) => e.kind === "action");
  expect(actions.at(-1)?.["verb"]).toBe("edit");
  expect(actions.at(-1)?.["detail"]).toEqual({ value: "" });
});
