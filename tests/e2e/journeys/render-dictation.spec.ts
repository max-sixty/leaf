/** The native dictation affordance shares the comment editor's normal send contract.
 *
 *  Recognition events are covered at their controller boundary under tests/runtime;
 *  this browser journey checks the real comment boxes and their registered controls
 *  without depending on a remote speech service or replacing a browser API. */
import type { Locator } from "playwright/test";
import {
  pageComment,
  PANEL_THREAD,
  panelField,
  writeField,
} from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage, sending } from "../harness/waits.ts";
import { altClick } from "../browser/aim/helpers.ts";
import { openSeatBox, seatedReply } from "../browser/drafts/helpers.ts";
import { VERDICT_FILES } from "../browser/threads/support.ts";
import { boxOf } from "../browser/widgets/helpers.ts";

test("every comment surface shares the empty microphone and typed send", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Comment dictation",
      '<h1 id="title">Weekend service</h1>' +
        '<p id="passage">The shuttle runs every hour on Sunday.</p>' +
        '<lf-group id="proposal-q" label="Should the shuttle run earlier?">' +
        '<lf-verdict id="proposal" asks>Should the shuttle run earlier?' +
        "</lf-verdict></lf-group>",
    ),
    { files: VERDICT_FILES },
  );
  await openPage(page, served.url);

  const supported = await page.evaluate(
    () => "SpeechRecognition" in window || "webkitSpeechRecognition" in window,
  );

  async function enterWords(box: Locator, words: string): Promise<Locator> {
    const field = box.locator("leaf-text");
    const mic = box.locator(".lf-compose-dictate");
    const send = box.locator(".lf-compose-submit:not(.lf-compose-dictate)");
    await field.click();
    let beforeOffset: number | null = null;
    if (supported) {
      await expect(mic).toBeVisible();
      await expect(mic).toHaveAttribute("aria-label", "Dictate");
      const before = await boxOf(mic);
      const beforeField = await boxOf(box.locator(".lf-compose-field"));
      beforeOffset = beforeField.x + beforeField.width - before.x;
      await expect(send).toBeHidden();
    } else {
      await expect(mic).toHaveCount(0);
    }
    await writeField(field, words);
    await expect(mic).toBeHidden();
    await expect(send).toBeVisible();
    await expect(send).toHaveAttribute("aria-disabled", "false");
    if (beforeOffset !== null) {
      const after = await boxOf(send);
      const afterField = await boxOf(box.locator(".lf-compose-field"));
      const afterOffset = afterField.x + afterField.width - after.x;
      expect(Math.abs(beforeOffset - afterOffset)).toBeLessThan(1);
    }
    return field;
  }

  // The panel's field takes a page comment, then the reply of the thread it opens
  // stands there, empty; that reply offers the microphone again once its send clears
  // it and the user is back in it, and so does the page comment the field returns to.
  await pageComment(page);
  const panel = page.locator(".lf-fp-field");
  let field = await enterWords(panel, "Please add the Sunday timetable.");
  await sending(page, "page comment", () => field.press("Enter"));
  await expect(panelField(page)).toHaveAttribute("name", "reply");
  field = await enterWords(panel, "And the first departure time.");
  await sending(page, "panel reply", () => field.press("Enter"));
  await expect(page.locator(PANEL_THREAD)).toContainText(
    "And the first departure time.",
  );
  if (supported) {
    await panelField(page).click();
    await expect(panel.locator(".lf-compose-dictate")).toBeVisible();
  }
  await pageComment(page);
  if (supported) {
    await expect(panel.locator(".lf-compose-dictate")).toBeVisible();
  }
  await panelField(page).press("Escape");

  // A widget's first message and its continuing reply use the same comment box.
  const { seat } = await openSeatBox(page, "#proposal");
  const first = seat.locator(".lf-anchored-comment-box");
  field = await enterWords(first, "An earlier shuttle would help.");
  await sending(page, "widget comment", () => field.press("Enter"));
  const widgetReply = page.locator(seatedReply("#proposal .lf-page-thread"));
  await expect(widgetReply).toBeVisible();
  field = await enterWords(widgetReply, "Especially on Sunday mornings.");
  await sending(page, "widget reply", () => field.press("Enter"));
  if (supported) {
    await expect(widgetReply.locator(".lf-compose-dictate")).toBeVisible();
  }

  // The floating anchored comment box uses the identical action position.
  await altClick(page.locator("#passage"), { x: 30, y: 8 });
  const anchored = page.locator(".lf-anchored-comment-box-draft");
  await expect(anchored).toBeVisible();
  field = await enterWords(anchored, "Could this run every half hour?");
  await sending(page, "anchored comment", () => field.press("Enter"));
});
