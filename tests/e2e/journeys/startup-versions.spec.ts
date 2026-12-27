/** Version diffing ignores DOM words written by module or classic page scripts. */
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { compareWith, openPage, waitForRevision } from "../harness/waits.ts";

test.use({ watchShifts: false });

const SCRIPT_WORDS = leafPage(
  "Script words",
  `
<h1 id="title">Script words</h1>
<p id="readout">Counting…</p>
<section id="tally"><p id="tally-note">The script appends a paragraph here.</p></section>
<div id="listed"></div>
<p id="glossed">Plain words around a <lf-gloss id="term">term<span popover>A term.</span></lf-gloss>.</p>
<p id="cloned">Words a script copies.</p>
<p id="outro">The last authored paragraph.</p>
`,
);

const SCRIPT_WRITES = `
document.getElementById("readout").textContent = "42 items counted by the script.";
const cloned = document.getElementById("cloned");
const copy = cloned.cloneNode(true);
copy.className = "copied";
cloned.replaceWith(copy);
const added = document.createElement("p");
added.textContent = "A paragraph the script appended.";
document.getElementById("tally").append(added);
`;

const SCRIPTED = {
  module: SCRIPT_WORDS.replace(
    "</head>",
    `<script type="module">\n${SCRIPT_WRITES}document.getElementById("listed").innerHTML = "<ul><li>Item alpha</li><li>Item beta</li></ul>";\n</script>\n</head>`,
  ),
  classic: SCRIPT_WORDS.replace(
    "</main>",
    `</main>\n<script>${SCRIPT_WRITES}document.getElementById("listed").innerHTML = "<ul><li>Item alpha</li><li>Item beta</li></ul>";\n</script>`,
  ),
} as const;

for (const script of ["module", "classic"] as const) {
  test(`the diff marks what the author changed and no word a script wrote (${script})`, async ({
    browser,
    page,
    serve,
  }) => {
    const source = SCRIPTED[script];
    const served = await serve(source);
    await openPage(page, served.baseUrl);
    await served.publish(
      2,
      source
        .replace("Counting…", "Tallying…")
        .replace("The last authored paragraph.", "The closing authored paragraph.")
        .replace("Plain words around", "Reworded words around")
        .replace("Words a script copies.", "Reworded words a script copies."),
      "reworded four paragraphs",
    );
    await waitForRevision(page, 2);

    // The revision lands with the arrival tint on the blocks it changed, and only those.
    const tinted = await (
      await page.waitForFunction(() => {
        const animated = [...document.querySelectorAll("main *")]
          .filter((node) => node.getAnimations().length > 0)
          .map((node) => node.id || node.localName);
        return animated.length > 0 ? animated : null;
      })
    ).jsonValue();
    expect(tinted).toEqual(["readout", "glossed", "cloned", "outro"]);

    await expect(page.locator("#tally > p:not([id])")).toHaveText(
      "A paragraph the script appended.",
    );
    await expect(page.locator("#listed li")).toHaveCount(2);

    const fresh = await openPage(await browser.newPage(), served.baseUrl);
    for (const shown of [page, fresh]) {
      await compareWith(shown, 1);
      const marked = shown.locator("main [data-lf-ins-block]");
      await expect(marked).toHaveCount(4);
      expect(await marked.evaluateAll((blocks) => blocks.map((b) => b.id))).toEqual([
        "readout",
        "glossed",
        "cloned",
        "outro",
      ]);
    }

    const change = (block: string) =>
      fresh.locator(`[data-lf-margin-for="${block}"] [data-lf-kinds~="change"]`);

    await expect(fresh.locator("#readout")).toHaveText(
      "42 items counted by the script.",
    );
    await expect(change("glossed")).toHaveAttribute("aria-expanded", "false");
    await expect(change("glossed")).toHaveAttribute("aria-controls", "lf-change-card");
    await expect(change("outro")).toHaveCount(0);
    await expect(change("readout")).not.toHaveAttribute("aria-expanded", /.*/);
  });
}
