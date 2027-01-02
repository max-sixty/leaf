/** What a speaker relies on in a talk built as the guide says (references/slides.md):
 *  their slide stays through a revision, keys meant for a control in a slide or for a
 *  comment never turn a slide, full screen shows the notes and the time until N hides
 *  them, and a chart on a slide nobody opened is drawn for the handout. Its author hears
 *  of a slide that holds more than fits. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage, runLeaf } from "../harness/serve.ts";
import { reviseSource, selectWords } from "../harness/actions.ts";
import { consumeBrowserErrors } from "../harness/watches.ts";
import { openPage, sending } from "../harness/waits.ts";

const guide = (name: string) =>
  readFileSync(
    new URL(`../../../skills/leaf/references/${name}`, import.meta.url),
    "utf8",
  );
const FILES = {
  "page/slides.js": guide("slides.js"),
  "page/slides.css": guide("slides.css"),
};
const BAR = guide("slides.md").match(/<div class="talk-bar">[^]*?<\/div>/)![0];
const slide = (id: string, words: string, more = "") =>
  `<section id="${id}" data-minutes="1.5"><h2 id="${id}-h">${words}</h2>${more}
<aside id="${id}-notes">Say ${words}.</aside></section>`;
const WHY = slide("why", "Mondays are late");
const HOW = slide(
  "how",
  "One more person",
  `<details id="more"><summary>More</summary><input id="name"></details>`,
);
const DAYS = slide(
  "days",
  "By day",
  `<lf-chart id="chart" data-height="300"><script type="text/plain">({ariaLabel: "Late by day", marks: [Plot.barY([["Mon", 3], ["Sat", 7]], {x: "0", y: "1"})]})</script></lf-chart>
<button id="play" type="button">Play</button>`,
);
const talk = (...slides: string[]) =>
  leafPage(
    "Talk",
    `<link rel="stylesheet" href="/page/slides.css"><script type="module" src="/page/slides.js"></script>
<div id="talk" tabindex="-1">${BAR}${slides.join("")}</div>`,
    { layout: null },
  );

test("a talk keeps the speaker's slide, and presents it with its notes and the time", async ({
  page,
  serve,
}) => {
  const served = await serve(talk(WHY, HOW, DAYS), { files: FILES });
  await openPage(page, served.baseUrl);
  const shown = page.locator("#talk > section:not([hidden], [inert])");
  await expect(page.locator("#days")).toHaveAttribute("hidden", "until-found");
  await expect(page.locator('#chart [data-lf-plot="bar"] rect')).toHaveCount(2);
  await page.keyboard.press("ArrowRight");
  await expect(shown).toHaveId("how");

  await page.locator("#more summary").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#name")).toBeVisible();
  await page.locator("#name").focus();
  await page.keyboard.type("Ana n");
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("#name")).toHaveValue("Ana n");
  await expect(shown).toHaveId("how");

  await selectWords(page, "#how-h");
  await page.keyboard.press("c");
  await page.keyboard.type("Next, name them");
  await page.keyboard.press("ArrowLeft");
  await expect(shown).toHaveId("how");
  await sending(page, "the comment", () => page.keyboard.press("Enter"));
  await page.keyboard.press("Escape");

  await reviseSource(served, talk(HOW, WHY, DAYS));
  await expect(page.locator("#talk-count")).toHaveText("1 of 3");
  await expect(shown).toHaveId("how");
  await reviseSource(served, talk(WHY, DAYS));
  await expect(shown).toHaveId("why");

  await page.getByRole("button", { name: "Present" }).click();
  await expect(page.locator("#why-notes")).toBeInViewport();
  await expect(page.locator("#talk-clock")).toHaveText(/^0:0\d, move on by 1:30$/);
  await page.keyboard.press("Space");
  await expect(shown).toHaveId("days");
  await expect(page.locator("#talk-clock")).toHaveText(/by 3:00$/);
  await page.locator("#play").focus();
  await page.keyboard.press("n");
  await expect(page.locator("#days-notes")).toBeHidden();
  await expect(page.locator("#talk-clock")).toBeEmpty();
  await page.getByRole("button", { name: "Notes" }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(shown).toHaveId("why");
  await expect(page.locator("#talk-clock")).toBeEmpty();
  // The press of Present moves the slide to the whole screen, and the script lifts each
  // slide's notes out of the way, within one task, to measure what the slide holds.
  await consumeBrowserErrors(
    page,
    { code: "moved-without-input" },
    { code: "unchanged-write", what: "style" },
  );
});

for (const [side, more] of [
  ["taller", `<div style="height: 800px">More</div>`],
  ["wider", `<div style="width: 1500px">First load to last load</div>`],
])
  test(`a talk reports a slide that holds something ${side} than fits`, async ({
    page,
    serve,
  }) => {
    const served = await serve(talk(WHY, slide("how", "One more person", more)), {
      files: FILES,
    });
    const reported = page.waitForEvent("console", (said) =>
      said.text().includes("Slide how is"),
    );
    await page.goto(served.url);
    await reported;
    await consumeBrowserErrors(
      page,
      { code: "page-exception" },
      { code: "console-error" },
      { code: "unchanged-write", what: "style" },
    );
  });

test("a copy without scripts shows every slide, without the bar or the notes", async ({
  browser,
  isolatedSession: session,
  serve,
}) => {
  const served = await serve(talk(WHY, HOW), { files: FILES });
  const out = path.join(session.dir, "talk.html");
  await runLeaf(["page", "export", served.pageDir, "--out", out], session.env);
  const copy = await browser.newPage({ javaScriptEnabled: false });
  await copy.goto(pathToFileURL(out).href);
  await expect(copy.locator("#why-h")).toBeVisible();
  await expect(copy.locator("#how-h")).toBeVisible();
  await expect(copy.locator(".talk-bar")).toBeHidden();
  await expect(copy.locator("#why-notes")).toBeHidden();
});
