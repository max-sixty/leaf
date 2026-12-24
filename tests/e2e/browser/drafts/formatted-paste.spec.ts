/** Pasting a formatted passage into a text field. */
import type { Locator, Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { draftControl, openPage, panelSettled } from "../../harness/waits.ts";

test.use({ watchShifts: false });

const PASSAGE = leafPage(
  "Formatted paste",
  `<h1>Formatted paste</h1>
<section id="passage"><h2>The spring menu</h2>
<p>We open <strong>every day</strong>, as <a href="https://a.example/menu">the menu</a> says.</p>
<ul><li>Soup, <a href="#note">below</a></li><li>Bread</li></ul></section>
<lf-draft id="note"><pre>Saved words.</pre></lf-draft>`,
);

const PASTED = `## The spring menu

We open **every day**, as [the menu](https://a.example/menu) says.

- Soup, [below](#note)
- Bread`;

async function pageComment(page: Page): Promise<Locator> {
  const host = page.locator(".lf-floating-panel");
  if ((await host.getAttribute("data-lf-open")) !== null) {
    await page.locator(".lf-fp-close").click();
    await expect(host).not.toHaveAttribute("data-lf-open", /.+/);
  }
  if ((await host.getAttribute("data-lf-rest")) === "mark") {
    await page.locator("body").press(".");
    await expect(host).toHaveAttribute("data-lf-rest", "row");
  }
  await panelSettled(page, false);
  const box = page.locator('.lf-fp-field leaf-text[name="comment"]');
  await box.click();
  await expect(box).toBeFocused();
  return box;
}

for (const field of ["draft", "comment"] as const) {
  test(
    `a formatted passage pastes as markdown (${field})`,
    { tag: "@firefox" },
    async ({ page, serve }) => {
      const served = await serve(PASSAGE);
      await openPage(page, served.url);

      await page.evaluate(() => {
        const passage = document.getElementById("passage");
        if (!passage) throw new Error("missing #passage");
        window.getSelection()?.selectAllChildren(passage);
      });
      await page.keyboard.press("ControlOrMeta+c");
      await page.evaluate(() => {
        window.getSelection()?.removeAllRanges();
      });

      let editor: Locator;
      if (field === "draft") {
        await draftControl(page, "edit", "note").click();
        editor = page.locator("#note leaf-text");
      } else {
        editor = await pageComment(page);
      }

      await expect(editor).toBeFocused();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.press("Backspace");
      await page.keyboard.press("ControlOrMeta+v");
      await expect(editor).toHaveJSProperty("value", PASTED);
      await page.keyboard.press("ControlOrMeta+z");
      await expect(editor).toHaveJSProperty("value", "");
    },
  );
}
