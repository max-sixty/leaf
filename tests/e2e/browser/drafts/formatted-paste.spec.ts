/** Pasting a formatted passage into a text field. */
import type { Locator } from "playwright/test";
import type * as PanelMotion from "../../../in_page/panel_motion.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import { PROBE_POLL_MS } from "../../harness/session.ts";
import { draftControl, openPage } from "../../harness/waits.ts";

test.use({ watchShifts: false });

const panelMotion = inPage<typeof PanelMotion>("tests/in_page/panel_motion.js");

const PASSAGE = leafPage(
  "Formatted paste",
  `<h1>Formatted paste</h1>
<section id="passage"><h2>The spring menu</h2>
<p>We open <strong>every day</strong>, as <a href="https://a.example/menu">the menu</a> says.</p>
<ul><li>Soup, <a href="#note">below</a></li><li>Bread</li></ul>
<div>12 Pier Road</div><div>Tern Bay</div>
<pre><code><span style="display:block">npm install tide</span><span style="display:block">npx tide</span></code></pre></section>
<lf-draft id="note"><pre>Saved words.</pre></lf-draft>`,
);

const PASTED = `## The spring menu

We open **every day**, as [the menu](https://a.example/menu) says.

- Soup, [below](#note)
- Bread

12 Pier Road
Tern Bay

\`\`\`
npm install tide
npx tide
\`\`\``;

for (const field of ["draft", "comment"] as const) {
  test(
    `a formatted passage pastes as markdown (${field})`,
    { tag: ["@firefox", "@webkit"] },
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
        await panelMotion.waitFor("settled", page, [false, null], {
          polling: PROBE_POLL_MS,
        });
        editor = page.locator('.lf-fp-field leaf-text[name="comment"]');
        await editor.click();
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
