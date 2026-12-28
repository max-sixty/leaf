/** A version waits while the user writes and lands as they send or save. Where it puts what
 *  they were writing about in a new box, they go on where the send or save left them. */
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  openPage,
  pressDraftControl,
  sending,
  told,
  waitForRevision,
} from "../../harness/waits.ts";

// The version moves what the user wrote about.
test.use({ watchShifts: false });

const QUESTION = `<lf-group id="ask" label="When?"><h2>When do we leave?</h2>
<lf-options id="when"><lf-option id="fri">Friday</lf-option><lf-option id="sat">Saturday</lf-option></lf-options></lf-group>`;
const LETTER = `<lf-draft id="letter"><pre>
We leave on Friday.</pre></lf-draft>`;
const plan = (subject: string) =>
  leafPage("Plan", `<h1>Plan</h1><section id="part"><h2>Part</h2>${subject}</section>`);
const boxed = (subject: string) => plan(`<div id="box"><p>Moved.</p>${subject}</div>`);

test(
  "a comment and a reply stay open as a version moves their question",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(plan(QUESTION));
    await openPage(page, served.baseUrl);
    const thread = page.locator("#lf-margin-preview .lf-page-thread");

    await page.locator("#ask").getByRole("button", { name: "Comment" }).first().click();
    await page.keyboard.type("Why");
    await served.publish(2, boxed(QUESTION), "box it");
    await told(page);
    await page.keyboard.type(" then?");
    await sending(page, "the comment", () => page.keyboard.press("Enter"));
    await waitForRevision(page, 2);
    await expect(thread).toBeFocused();

    const reply = thread.locator('leaf-text[name="reply"]');
    await reply.click();
    await page.keyboard.type("Or");
    await served.publish(3, plan(QUESTION), "unbox it");
    await told(page);
    await page.keyboard.type(" Sunday");
    await sending(page, "the reply", () => page.keyboard.press("Enter"));
    await waitForRevision(page, 3);
    await expect(thread).toBeFocused();
    expect((await served.readEvents()).map(({ text }) => text)).toEqual(
      expect.arrayContaining(["Why then?", "Or Sunday"]),
    );
  },
);

test(
  "a saved letter keeps the user as a version moves it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(plan(LETTER));
    await openPage(page, served.baseUrl);
    await pressDraftControl(page, "edit", "letter");
    await page.keyboard.type("Hello. ");
    await served.publish(2, boxed(LETTER), "box it");
    await told(page);
    // By key, since Safari on a Mac gives a pressed Save no focus to keep.
    await sending(page, "the letter", () => page.keyboard.press("ControlOrMeta+Enter"));
    await waitForRevision(page, 2);
    await expect(page.locator("#letter")).toBeFocused();
  },
);
