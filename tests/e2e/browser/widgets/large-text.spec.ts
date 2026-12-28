/** Words a user has set larger in their browser stay whole in a widget's rows and
 *  controls. */
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage } from "../../harness/waits.ts";

test.use({ watchShifts: false });

const LONG = "plugins/worktrunk/skills/worktrunk/reference-for-every-command";

test("a widget's rows are as tall as larger text", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Larger text",
      `<h1>Larger text</h1>
<lf-timeline id="race" label="Race"><lf-lane label="Job A">
  <lf-event id="read" at="0" label="Reads balance: 100"></lf-event>
  <lf-event id="write" at="4200" label="Pays by giro"></lf-event>
</lf-lane></lf-timeline>
<lf-activity id="feed"></lf-activity>
<lf-motion id="study" label="Study" duration="1000"><p>A</p></lf-motion>
<div style="width: 20rem"><lf-file-tree id="tree" source="tree"></lf-file-tree></div>`,
      {
        head: "<style>:root { font-size: 200%; }</style>",
      },
    ),
  );
  await served.setData("tree", { files: [{ path: `${LONG}/a.md`, additions: 4 }] });
  await openPage(page, served.url);

  for (const words of [
    "#race .lf-timeline-label",
    "#feed .lf-activity-news",
    "#study select",
    "#tree [role=treeitem]",
  ]) {
    const boxes = page.locator(words);
    await expect(boxes.first()).toBeVisible();
    const cut = await boxes.evaluateAll((all) =>
      all.map((box) => {
        const line = document.createElement("span");
        line.textContent = "gÅ";
        line.style.font = getComputedStyle(box).font;
        line.style.lineHeight = "normal";
        document.body.append(line);
        const tall = Math.max(line.getBoundingClientRect().height, box.scrollHeight);
        line.remove();
        return Math.round(tall - box.clientHeight);
      }),
    );
    expect.soft(Math.max(...cut), words).toBeLessThanOrEqual(1);
  }
});
