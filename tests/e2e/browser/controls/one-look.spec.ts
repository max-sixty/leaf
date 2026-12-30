/** Things that mean one thing look the same wherever they stand: a file's name over its
 *  contents, and the button to the next question. The maintainer chose each look. */
import fs from "node:fs";
import path from "node:path";
import type { Locator } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, runLeaf } from "../../harness/serve.ts";
import { openPage } from "../../harness/waits.ts";

test.use({ watchShifts: false });

const styleOf = (at: Locator, ...properties: string[]) =>
  at.evaluate((node, names) => {
    const style = getComputedStyle(node);
    return Object.fromEntries(
      names.map((name) => [name, style.getPropertyValue(name)]),
    );
  }, properties);

const DIFF = `diff --git a/src/app.py b/src/app.py
--- a/src/app.py
+++ b/src/app.py
@@ -1 +1 @@
-old = 1
+new = 1
`;

test("a file's name reads as a diff's does in each widget that shows a file", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Files",
      '<h1>Files</h1><lf-diff id="patch"><pre>' +
        DIFF +
        "</pre></lf-diff>" +
        '<lf-text-document id="capture" label="src/app.py"><pre>new = 1</pre></lf-text-document>' +
        '<lf-text-document id="guide" label="guide.md" preview="markdown"><pre>' +
        "&lt;figure&gt;&lt;figcaption&gt;Requests&lt;/figcaption&gt;&lt;/figure&gt;" +
        "</pre></lf-text-document>" +
        '<lf-prose-diff id="prose" before="before" after="after"></lf-prose-diff>' +
        '<lf-file-editor id="editor" source="notes"></lf-file-editor>',
    ),
    { packages: ["diff", "file-editor"] },
  );
  const notes = path.join(isolatedSession.dir, "docs", "notes.md");
  fs.mkdirSync(path.dirname(notes), { recursive: true });
  fs.writeFileSync(notes, "Notes.\n");
  await runLeaf(["file", "bind", served.pageDir, "notes", notes], isolatedSession.env);
  await served.setData("before", { name: "README.md", text: "Old." });
  await served.setData("after", { name: "README.md", text: "New." });
  await openPage(page, served.url);

  const type = ["font-family", "font-size", "font-weight"];
  const diffs = await styleOf(page.locator("#patch .lf-diff-base"), ...type);
  expect(diffs["font-weight"]).toBe("600");
  for (const name of [
    "#capture figcaption",
    "#prose .lf-prose-diff-name",
    "#editor .lf-file-editor-name > span:last-child",
  ])
    expect(await styleOf(page.locator(name), ...type), name).toEqual(diffs);

  const ground = await styleOf(
    page.locator("#patch summary").first(),
    "background-color",
  );
  for (const head of [
    "#capture figcaption",
    "#prose .lf-prose-diff-head",
    "#editor .lf-file-editor-head",
  ])
    expect(await styleOf(page.locator(head), "background-color"), head).toEqual(ground);

  // A caption in a file's own text is the file's words, not its header.
  const caption = page.locator("#guide .lf-text-document-preview figcaption");
  await expect(caption).toHaveText("Requests");
  expect(await styleOf(caption, "background-color")).not.toEqual(ground);
});

test("a tally's Next question looks as the floating panel's does", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Questions",
      '<h1>Questions</h1><p><lf-tally id="left" for="ask" next></lf-tally></p>' +
        '<lf-group id="ask" label="Which route?"><h2>Which route?</h2>' +
        '<lf-options id="route"><lf-option id="fast">Fast</lf-option>' +
        '<lf-option id="slow">Slow</lf-option></lf-options></lf-group>',
    ),
  );
  await openPage(page, served.url);
  const pageOwn = page.locator("#left .lf-tally-next");
  const panel = page.locator(".lf-fp-field .lf-compose-press", {
    hasText: "Next question",
  });
  await expect(pageOwn).toHaveText("Next question");
  const face = [
    "color",
    "background-color",
    "border-color",
    "border-width",
    "font-family",
    "font-size",
    "font-weight",
    "height",
  ];
  const look = (press: Locator) => styleOf(press.locator("> :first-child"), ...face);
  expect(await look(pageOwn)).toEqual(await look(panel));
  await pageOwn.hover();
  const hovered = await look(pageOwn);
  await panel.hover();
  expect(hovered).toEqual(await look(panel));
});
