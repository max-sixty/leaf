/** The card a comment on a wide drawing opens has room for the answer, though the window
 *  shows little room beside the drawing. */
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, runLeaf } from "../../harness/serve.ts";
import { openPage, rendered, told } from "../../harness/waits.ts";

const ANSWER = "The lamp hangs lower now, over the table's middle. ".repeat(5);

const planOf = (height: number) =>
  leafPage(
    "Plan",
    `<h1>Plan</h1>${"<p>Before the drawing.</p>".repeat(14)}
<svg id="plan" role="img" aria-label="Plan" viewBox="0 0 960 ${height}"><rect width="960" height="${height}" fill="#ddd"/></svg>
${"<p>After the drawing.</p>".repeat(30)}`,
    {
      head: `<style>main { max-width: 960px } #plan { display: block; width: 960px; height: ${height}px }</style>`,
    },
  );

for (const { room, height, top, soon } of [
  { room: "a drawing that nearly fills the window", height: 600, top: 60, soon: false },
  {
    room: "a drawing that nearly fills the window, answered as it opens",
    height: 600,
    top: 60,
    soon: true,
  },
  {
    room: "a drawing with more room over it than under",
    height: 300,
    top: 300,
    soon: false,
  },
])
  for (const touch of [false, true])
    test(`the card sent on ${room} shows its answer whole (touch=${touch})`, async ({
      browser,
      isolatedSession,
      serve,
    }) => {
      const page = await browser.newPage({
        hasTouch: touch,
        viewport: { width: 1180, height: 820 },
      });
      const served = await serve(planOf(height));
      await openPage(page, served.url);
      await page.locator("#plan").evaluate((plan, at) => {
        scrollBy({ top: plan.getBoundingClientRect().top - at, behavior: "instant" });
      }, top);
      await rendered(page);

      // Ink as tall as the drawing, which the card stands by.
      await page.mouse.move(400, top + 20);
      await page.keyboard.press("w");
      await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
      await page.mouse.down();
      await page.mouse.move(520, top + height - 20, { steps: 8 });
      await page.mouse.up();
      const field = page.locator(".lf-response-control");
      await expect(field).toBeVisible();
      // A finger's next stroke would land on the keyboard, so its box waits for a tap.
      if (touch) {
        await rendered(page);
        await expect(field).not.toBeFocused();
        await field.tap();
      }
      await expect(field).toBeFocused();
      await page.keyboard.type("Hang it here");
      await page.locator(".lf-anchored-comment-box .lf-compose-submit").click();
      const card = page.locator(".lf-margin-preview");
      await expect(card.locator(".lf-msg")).toHaveCount(1);
      await expect
        .poll(async () => (await served.readEvents()).at(-1)?.kind)
        .toBe("comment");

      const comment = (await served.readEvents()).at(-1)!;
      const id = String(comment["id"]);
      if (soon) await served.postReply({ responds: id }, ANSWER, { done: true });
      else
        await runLeaf(
          ["thread", "reply", served.pageDir, id, "--done", "--text", ANSWER],
          isolatedSession.env,
        );
      await told(page);
      const answer = card.locator(".lf-msg-text").last();
      await expect(answer).toContainText("The lamp hangs lower");
      await expect
        .poll(() =>
          answer.evaluate((words) => {
            const list = words
              .closest(".lf-thread-transcript")!
              .getBoundingClientRect();
            const box = words.getBoundingClientRect();
            return box.top >= list.top && box.bottom <= list.bottom + 1;
          }),
        )
        .toBe(true);
    });
