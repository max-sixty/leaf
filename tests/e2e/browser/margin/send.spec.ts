/** Where a thread's card stands once the user sends a reply from it. */
import { textField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  openPage,
  rendered,
  resized,
  scrollSettled,
  sending,
} from "../../harness/waits.ts";
import { wheelStep } from "./helpers.ts";

const PAGE = leafPage(
  "Garden plan",
  `<h1 id="title">Garden plan</h1>
<p id="beds">The beds run along the fence.</p>
<div style="height: 300vh"></div>`,
);

test(
  "a send leaves the page still while its box is in view, and otherwise brings the card back",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(PAGE);
    await served.postEvent({
      kind: "comment",
      revision: 1,
      text: "The soil near the fence stays damp well into spring. ".repeat(60),
      anchor: { element: "beds" },
    });
    await openPage(page, served.url);
    await resized(page, 1440, 800);

    await page.keyboard.press("t");
    const card = page.locator(".lf-margin-preview");
    const reply = textField(card, { name: "Reply", exact: true });
    const send = card.locator(".lf-compose-submit");
    const stands = async () => ({
      scroll: await page.evaluate(() => window.scrollY),
      card: (await card.boundingBox())?.y,
    });
    const scrollSendTo = async (y: number) => {
      await expect(send).toBeInViewport();
      await rendered(page);
      const box = await send.boundingBox();
      await page.mouse.move(400, 400);
      await wheelStep(page, (box?.y ?? 0) - y);
      await scrollSettled(page);
      await rendered(page);
    };

    await page.keyboard.press("c");
    await expect(reply).toBeFocused();
    await page.keyboard.type("Move them to the south wall.");
    await scrollSendTo(300);
    await expect(page.locator("#beds")).not.toBeInViewport();
    const before = await stands();
    await sending(page, "the reply", () => send.click());
    await expect(card.getByText("Move them to the south wall.")).toBeInViewport();
    await rendered(page);
    expect(await stands()).toEqual(before);

    await page.keyboard.press("c");
    await page.keyboard.type("Raise them a little too.");
    await scrollSendTo(-600);
    await expect(card).not.toBeInViewport();
    await sending(page, "the reply", () => page.keyboard.press("ControlOrMeta+Enter"));
    await expect(card.getByText("Raise them a little too.")).toBeInViewport();
  },
);
