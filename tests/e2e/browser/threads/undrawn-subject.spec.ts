/** A thread about something its widget doesn't draw now: what the user writes about
 *  anything else in the widget starts a thread of its own. */
import type { Page } from "playwright/test";
import { writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { openPage, sending, tabOnto } from "../../harness/waits.ts";
import { COMMENT_FIELD, lastComment } from "../aim/helpers.ts";
import { marginCard, markerFor, serveMonthItems } from "./support.ts";

test.use({ watchShifts: false });

const send = (page: Page) =>
  sending(page, "the comment", () => page.keyboard.press("ControlOrMeta+Enter"));

// With `standIn`, which says the widget's data holds an item it hasn't drawn, as without.
for (const tag of ["lf-month-items", "lf-month-items-named"])
  test(`a comment on another item of ${tag} is its own while the first isn't drawn`, async ({
    page,
    serve,
  }) => {
    const served = await serveMonthItems(serve, tag);
    await openPage(page, served.url);
    const item = (name: string) => page.getByRole("button", { name, exact: true });
    await item("Pear in March").focus();
    await page.keyboard.press("c");
    await writeField(page.locator(COMMENT_FIELD), "Too early?");
    await send(page);
    const march = await lastComment(served);
    expect(march.anchor).toMatchObject({ datum: "pear/march" });
    await page.keyboard.press("Escape");
    await page.getByLabel("Month").fill("2");

    // By keyboard, on an item drawn in the first one's place.
    await page.locator("#t").click();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(item("Pear in August")).toBeFocused();
    await expect(marginCard(page, march.id)).toHaveCount(0);
    await page.keyboard.press("c");
    await writeField(page.locator(COMMENT_FIELD), "Is it ripe?");
    await send(page);
    expect((await lastComment(served)).anchor).toMatchObject({ datum: "pear/august" });
    await page.keyboard.press("Escape");

    // From the first thread's own marker, `c` still writes in it.
    await tabOnto(markerFor(page, "beds").first());
    await page.keyboard.press("c");
    await expect(marginCard(page, march.id)).toBeVisible();
    await page.keyboard.type("Frost came late.");
    await send(page);
    expect((await served.readEvents()).at(-1)).toMatchObject({
      kind: "reply",
      parent: march.id,
    });
  });
