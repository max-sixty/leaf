/** Settled-options disclosure and presentation tests. */
import fs from "node:fs";
import path from "node:path";
import type { Locator } from "playwright/test";
import { openPanelThread, undo, writeField } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { tokenColour } from "../harness/rings.ts";
import { leafPage, runLeaf } from "../harness/serve.ts";
import {
  compareWith,
  openPage,
  select,
  sending,
  waitForRevision,
} from "../harness/waits.ts";

test.use({ watchShifts: false });

const SETTLED_PAGE = leafPage(
  "settled",
  `
<h1 id="h">Session transport</h1>
<p id="lede">Decided last week; open the row for the alternatives.</p>
<section id="transport-decision"><h2>How should sessions travel?</h2>
<lf-options id="transport" settled>
  <lf-option id="opt-lax" label="Lax cookie" selected><strong>Lax cookie</strong> Host-only, set by the auth
  origin, nothing for a script to read.</lf-option>
  <lf-option id="opt-strict" label="Strict cookie"><strong>Strict cookie</strong> Tighter, but a session
  started from an emailed link arrives logged out.</lf-option>
  <lf-option id="opt-bearer" label="Bearer header"><strong>Bearer header</strong> Suits the mobile client;
  puts the id where every script can read it.</lf-option>
</lf-options></section>
`,
);

const SETTLED_QUESTION_PAGE = leafPage(
  "question",
  `
<h1 id="h">Three jobs</h1>
<lf-group id="jobs-decision" label="Which jobs are worth starting?"><h2 id="jobs-decision-h">Which jobs are worth starting?</h2>
<lf-options id="jobs" multiple settled>
  <lf-option id="job-mounts" for="sec-mounts">Replace the <code>M8</code> mounts</lf-option>
  <lf-option id="job-heater" for="sec-heater"><small class="lf-tag ok">reversible</small>Heat the bird bath</lf-option>
  <lf-option id="job-camera">Neither — the camera first</lf-option>
</lf-options></lf-group>
<section id="sec-mounts"><h2>The mounts</h2><p id="mounts-p">Plastic, and one came
down in January.</p></section>
<section id="sec-heater"><h2>The bird bath</h2><p id="heater-p">Frozen eleven
mornings last winter.</p></section>
<lf-group id="bracket-decision" label="Which bracket should we use?"><h2 id="bracket-decision-h">Which bracket should we use?</h2>
<lf-options id="bracket">
  <lf-option id="br-steel" label="Steel"><strong>Steel</strong> Galvanised, drop-in.</lf-option>
  <lf-option id="br-cedar" label="Cedar"><strong>Cedar</strong> Cheap; needs sealing.</lf-option>
</lf-options></lf-group>
<lf-group id="tools-decision" label="Which tools should we bring?"><h2 id="tools-decision-h">Which tools should we bring?</h2>
<lf-options id="tools" multiple>
  <lf-option id="tl-clamp" label="Bar clamp"><strong>Bar clamp</strong> Holds the rail while it sets.</lf-option>
  <lf-option id="tl-torque" label="Torque wrench"><strong>Torque wrench</strong> The mounts are rated.</lf-option>
</lf-options></lf-group>
`,
);

const QUESTION_SHAPES_PAGE = leafPage(
  "asked",
  `
<h1 id="t">Asked</h1>
<lf-group id="cards-decision" label="Where should a session live?"><h2 id="cards-decision-h">Where should a session live?</h2>
<lf-options id="cards">
  <lf-option id="c-redis" label="Redis">  <strong>Redis</strong> <p>A store we already run, keyed by an opaque id.</p></lf-option>
  <lf-option id="c-pg" label="Postgres">  <strong>Postgres</strong> <p>One fewer moving part, at the cost of write load.</p></lf-option>
</lf-options></lf-group>
<lf-group id="rows-decision" label="Which jobs are worth starting?"><h2 id="rows-decision-h">Which jobs are worth starting?</h2>
<lf-options id="rows" multiple>
  <lf-option id="r-drill">A revocation drill</lf-option>
  <lf-option id="r-rotate">Key rotation for the fallback cookie</lf-option>
</lf-options></lf-group>
<section id="done-decision"><h2>How do parallel sessions merge?</h2>
<lf-options id="done" settled>
  <lf-option id="d-serial" label="A branch each" selected>  <strong>A branch each</strong> <p>Merged one at a time against current main.</p></lf-option>
  <lf-option id="d-shared" label="One shared branch">  <strong>One shared branch</strong> <p>Cheapest to set up, and conflicts are the norm.</p></lf-option>
</lf-options></section>
`,
);

interface DetachedViewsWindow extends Window {
  detachedViews?: Element | null;
}

test("a reconnected settled question restores its comparison reading", async ({
  page,
  serve,
}) => {
  const first = SETTLED_PAGE.replace(
    '<section id="transport-decision">',
    '<lf-tabs id="views"><lf-tab id="decision" label="Decision">' +
      '<section id="transport-decision">',
  ).replace(
    "</section>",
    '</section></lf-tab><lf-tab id="notes" label="Notes">' +
      "<p>Notes.</p></lf-tab></lf-tabs>",
  );
  const second = first.replaceAll("Lax cookie", "Gentle cookie");
  const served = await serve(first);
  await served.publish(2, second, "Revise the settled answer");
  await openPage(page, served.versionUrl(2));

  await compareWith(page);
  await expect(page.locator("#transport .lf-settled-diff")).toHaveText("Δ1");
  const decision = page.locator('[aria-controls="decision"]');
  await expect(decision).toHaveAttribute("data-lf-tab-mark", "changed");
  await expect(decision).toHaveAccessibleDescription(/^1 change/);
  await expect(page.locator('[aria-controls="notes"]')).not.toHaveAttribute(
    "data-lf-tab-mark",
    "changed",
  );
  // Version-diff counts wear neutral chip ink/ground, never the user's green.
  const chipBg = await tokenColour(page, "--lf-chip");
  const chipInk = await tokenColour(page, "--lf-ink-2");
  const chip = page.locator("#transport .lf-settled-diff");
  await expect(chip).toHaveCSS("background-color", chipBg);
  await expect(chip).toHaveCSS("color", chipInk);

  await page.evaluate(() => {
    const win = window as DetachedViewsWindow;
    win.detachedViews = document.getElementById("views");
    win.detachedViews?.remove();
  });
  // The comparison ends while the group is off the page; put back, it reads the
  // page's comparison as it now stands.
  await compareWith(page);
  await page.evaluate(() => {
    const views = (window as DetachedViewsWindow).detachedViews;
    if (views) document.querySelector("main")!.append(views);
  });
  await expect(page.locator("#transport .lf-settled")).toHaveCount(1);
  await expect(page.locator("#transport .lf-settled-diff")).toHaveCount(0);
  await expect(decision).not.toHaveAttribute("data-lf-tab-mark", "changed");
});

test("settled options collapse without going out of reach", async ({ page, serve }) => {
  // Custom card spacing must return on disclosure, without spending empty space while
  // the decision is collapsed.
  const source = SETTLED_PAGE.replace(
    "</head>",
    "<style>#transport lf-option {padding: 11px; min-height: 80px}</style></head>",
  );
  const served = await serve(source);
  await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "About this bit.",
    anchor: { element: "opt-strict", quote: "arrives logged out" },
  });
  await openPage(page, served.url);

  const group = page.locator("#transport");
  const heightOf = (locator: Locator) =>
    locator.evaluate((el) => Math.round(el.getBoundingClientRect().height));

  const collapsed = await heightOf(group);
  expect(await page.locator("#transport lf-option:visible").count()).toBe(0);
  const row = page.locator("#transport .lf-settled");
  await expect(row).toHaveText("Settled: Lax cookie");
  expect(await row.getAttribute("aria-expanded")).toBe("false");
  expect(collapsed, "hidden cards or controls keep empty space").toBe(
    await heightOf(row),
  );

  await row.focus();
  await page.keyboard.press("?");
  const settledHelp = page.getByRole("group", { name: "On a disclosure", exact: true });
  await expect(settledHelp.getByText("Open", { exact: true })).toHaveCount(1);
  await expect(settledHelp.getByText(/decision/i)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  await row.press("ArrowRight");
  const opened = await heightOf(group);
  expect(await page.locator("#transport lf-option:visible").count()).toBe(3);
  await expect(page.locator("#opt-lax")).toHaveCSS("padding-top", "11px");
  await expect(page.locator("#opt-lax")).toHaveCSS("min-height", "80px");
  expect(
    opened,
    `collapsing saved ${opened - collapsed}px of ${opened}px`,
  ).toBeGreaterThan(collapsed * 3);
  expect(await row.getAttribute("aria-expanded")).toBe("true");

  await row.click(); // closed again, so the reveal below has something to open

  // While closed, the row's label is quotable and a drag across it must not toggle it.
  const title = page.locator("#transport .lf-settled [data-lf-said]");
  const titleBox = await title.boundingBox();
  if (!titleBox) throw new Error("missing settled title box");
  const titleY = titleBox.y + titleBox.height / 2;
  await select(
    page,
    [titleBox.x + 2, titleY],
    [titleBox.x + titleBox.width - 2, titleY],
  );
  await expect(page.locator("#lf-anchored-comment-box-quote")).toHaveText(
    "“Settled: Lax cookie”",
  );
  await expect(page.locator(".lf-response-control")).not.toBeFocused();
  await expect(page.locator("#opt-strict")).toBeHidden();
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
  await page.keyboard.press("Escape");

  // Drop the selection, open the row, and comment on the card's own lede.
  await page.locator("#lede").click();
  await row.click();
  await expect(page.locator("#opt-lax")).toBeVisible();
  const lede = page.locator("#opt-lax strong");
  const ledeBox = await lede.boundingBox();
  if (!ledeBox) throw new Error("missing #opt-lax strong box");
  const ledeY = ledeBox.y + ledeBox.height / 2;
  await select(page, [ledeBox.x + 2, ledeY], [ledeBox.x + ledeBox.width - 2, ledeY]);
  await page.locator(".lf-response-control").click();
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "which copy is this on?",
  );
  await sending(page, "the comment on the card lede", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) >= 2);
  const markedIds = await page.evaluate(() =>
    [...(CSS.highlights.get("lf-mark") ?? [])]
      .map((r) => r.startContainer.parentElement?.closest("[id]")?.id ?? "")
      .sort(),
  );
  expect(
    markedIds,
    "the comment landed on the summary line rather than the card it was made on",
  ).toEqual(["opt-lax", "opt-strict"]);
  await row.click();

  const matching = (await served.readEvents()).filter(
    (event) => event.kind === "comment" && event["text"] === "which copy is this on?",
  );
  expect(matching).toHaveLength(1);
  const root = String(matching[0]!["id"]);
  await openPanelThread(page, root);
  await page
    .locator(".lf-fp-aux")
    .getByRole("button", { name: "Show on page", exact: true })
    .click();
  await expect(page.locator("#opt-strict")).toBeVisible();
});

test("a settled question folds an answer in words with its options", async ({
  page,
  serve,
}) => {
  const served = await serve(SETTLED_QUESTION_PAGE);
  await openPage(page, served.url);
  const group = page.locator("#jobs");
  const row = group.locator(".lf-settled");

  await row.click();
  const field = group
    .getByRole("group", { name: "Something else", exact: true })
    .and(group.locator("leaf-text"));
  await writeField(field, "Insulate the camera battery");
  await sending(page, "the answer in words", () => page.keyboard.press("Enter"));
  const own = group.locator("lf-option[data-lf-gen]");
  await expect(own).toBeVisible();

  await row.click();
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(
    () => document.body.getAttribute("data-lf-presented") === "1",
  );
  await expect(row).toHaveAttribute("aria-expanded", "false");
  await expect(row).toHaveText("Settled: Insulate the camera battery");
  await expect(group.locator("lf-option:visible")).toHaveCount(0);
  await row.click();
  await expect(own).toBeVisible();
  await row.click();
  await undo(page);
  await expect(own).toHaveCount(0);
});

for (const [picked, picks] of [
  ["the pick it replaced", ["c-redis"]],
  ["a pick made after another", ["c-files", "c-redis"]],
] as const)
  test(
    `a settled question names the option chosen in words over ${picked}, and Undo leaves it`,
    { tag: "@webkit" },
    async ({ page, serve }) => {
      const asked = QUESTION_SHAPES_PAGE.replace(
        '<lf-option id="c-pg"',
        '<lf-option id="c-files" label="Files"><strong>Files</strong></lf-option>$&',
      );
      const served = await serve(asked);
      await openPage(page, served.baseUrl);
      const selected = page.locator("#cards lf-option[selected]");
      for (const option of picks) {
        await sending(page, "the pick", () =>
          page.locator(`#${option} .lf-pick`).click(),
        );
        await expect(selected).toHaveId(option);
      }

      await served.publish(
        2,
        asked
          .replace('id="cards"', 'id="cards" settled')
          .replace('id="c-redis"', 'id="c-redis" restated')
          .replace('id="c-pg"', 'id="c-pg" selected'),
        "Took Postgres, as you said in chat",
      );
      await waitForRevision(page, 2);
      const row = page.locator("#cards .lf-settled");
      await expect(row).toHaveText("Settled: Postgres");
      await expect(selected).toHaveId("c-pg");

      // The pick made next reaches the log after anything the press sent.
      await page.keyboard.press("ControlOrMeta+z");
      await sending(page, "a later pick", () =>
        page.locator("#r-drill .lf-pick").click(),
      );
      const log = fs.readFileSync(path.join(served.pageDir, "events.jsonl"), "utf8");
      expect(log).toContain("r-drill");
      expect(log).not.toContain('"undoes"');
      await expect(row).toHaveText("Settled: Postgres");
      await expect(selected).toHaveId("c-pg");
    },
  );

test("a printed page says which option carries the pick", async ({ page, serve }) => {
  const served = await serve(SETTLED_PAGE);
  await openPage(page, served.url);
  const row = page.locator("#transport .lf-settled");
  await expect(row).toContainText("Settled: Lax cookie");
  await expect(page.locator(".lf-floating-panel")).toBeVisible();

  const pick = page.locator("#opt-lax .lf-pick");
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".lf-floating-panel")).toBeHidden();
  await expect(row).toBeHidden();
  await expect(pick).toBeHidden();
  await expect(page.locator("#opt-strict .lf-pick")).toBeHidden();
  const leadContent = (selector: string) =>
    page.locator(selector).evaluate((el) => getComputedStyle(el, "::before").content);
  expect(await leadContent("#opt-lax strong")).toBe('"✓"');
  expect(await leadContent("#opt-strict strong")).toBe("none");
});

test("a settled question keeps its heading above the answer", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(QUESTION_SHAPES_PAGE);
  const created = JSON.parse(
    await runLeaf(
      [
        "thread",
        "create",
        served.pageDir,
        "--title",
        "Settled in thread",
        "--text",
        "And settled in here.\n\n" +
          '<section id="th-done-decision"><h3>Where, again?</h3>' +
          '<lf-options id="th-done" settled>' +
          '<lf-option id="th-redis" label="Redis" selected><strong>Redis</strong></lf-option>' +
          '<lf-option id="th-pg" label="Postgres"><strong>Postgres</strong></lf-option>' +
          "</lf-options></section>",
      ],
      isolatedSession.env,
    ),
  ) as { id: string };
  await openPage(page, served.baseUrl);
  await openPanelThread(page, created.id);

  for (const [item, group] of [
    ["done-decision", "done"],
    ["th-done-decision", "th-done"],
  ] as const) {
    await expect(page.locator(`#${group} .lf-settled`)).toHaveCount(1);
    const question = await page
      .locator(`#${item} > :is(h1, h2, h3, h4, h5, h6)`)
      .evaluate((el) => el.getBoundingClientRect().top);
    const summary = await page
      .locator(`#${group} .lf-settled`)
      .evaluate((el) => el.getBoundingClientRect().top);
    expect(
      question,
      `#${group}'s question is drawn at ${Math.round(question)} and its answer at ${Math.round(summary)}`,
    ).toBeLessThan(summary);
  }
});
