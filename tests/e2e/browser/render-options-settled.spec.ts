/** Settled-options disclosure and presentation tests. */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Locator } from "playwright/test";
import { openPanelThread, undo, writeField } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import {
  QUESTION_SHAPES_PAGE,
  SETTLED_PAGE,
  SETTLED_QUESTION_PAGE,
} from "../harness/pages.ts";
import { tokenColor } from "../harness/rings.ts";
import { leafPage } from "../harness/serve.ts";
import {
  compareWith,
  openPage,
  rendered,
  select,
  sending,
  told,
  waitForRevision,
  waitUntilReady,
} from "../harness/waits.ts";

test.use({ watchShifts: false });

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
  const chipBg = await tokenColor(page, "--lf-chip");
  const chipInk = await tokenColor(page, "--lf-ink");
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

test("a settled question folds to a line in its column, whatever room its options take", async ({
  browser,
  serve,
}) => {
  const group = (id: string, attributes: string) =>
    `<lf-group id="${id}-q"><h2>Which shape?</h2><lf-options id="${id}" settled ${attributes}>` +
    `<lf-option id="${id}-a" selected>A switch</lf-option>` +
    `<lf-option id="${id}-b">A new function</lf-option></lf-options></lf-group>`;
  const served = await serve(
    leafPage(
      "Settled wide",
      group("across", 'across data-width="available"') +
        group("list", 'data-width="available"'),
    ),
  );
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await openPage(page, served.url);
  const edges = (id: string) =>
    page.locator(`#${id}`).evaluate((el) => {
      const row = el.querySelector(".lf-settled")!.getBoundingClientRect();
      const heading = el.parentElement!.querySelector("h2")!.getBoundingClientRect();
      return { start: row.left - heading.left, end: row.right - heading.right };
    });
  for (const id of ["across", "list"]) {
    const { start, end } = await edges(id);
    expect(Math.abs(start), id).toBeLessThanOrEqual(1);
    expect(Math.abs(end), id).toBeLessThanOrEqual(1);
  }
  // Opened, the options take the room they asked for.
  await page.locator("#across .lf-settled").click();
  await expect(page.locator("#across-b")).toBeVisible();
  const { start, end } = await edges("across");
  expect(end - start).toBeGreaterThan(100);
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

test("a settled question names the option chosen in words over a pick made after another, and Undo leaves it", async ({
  page,
  serve,
}) => {
  const asked = QUESTION_SHAPES_PAGE.replace(
    '<lf-option id="c-pg"',
    '<lf-option id="c-files" label="Files"><strong>Files</strong></lf-option>$&',
  );
  const served = await serve(asked);
  await openPage(page, served.baseUrl);
  const selected = page.locator("#cards lf-option[selected]");
  for (const option of ["c-files", "c-redis"] as const) {
    await sending(page, "the pick", () => page.locator(`#${option} .lf-pick`).click());
    await expect(selected).toHaveId(option);
  }

  await served.publish(
    2,
    asked
      .replace('id="cards"', 'id="cards" settled')
      .replace('id="c-redis"', 'id="c-redis" invalidated')
      .replace('id="c-pg"', 'id="c-pg" selected'),
    "Took Postgres, as you said in chat",
  );
  await waitForRevision(page, 2);
  const row = page.locator("#cards .lf-settled");
  await expect(row).toHaveText("Settled: Postgres");
  await expect(selected).toHaveId("c-pg");

  // The pick made next reaches the log after anything the press sent.
  await page.keyboard.press("ControlOrMeta+z");
  await sending(page, "a later pick", () => page.locator("#r-drill .lf-pick").click());
  const log = fs.readFileSync(path.join(served.pageDir, "events.jsonl"), "utf8");
  expect(log).toContain("r-drill");
  expect(log).not.toContain('"undoes"');
  await expect(row).toHaveText("Settled: Postgres");
  await expect(selected).toHaveId("c-pg");
});

test("a question settled over half-typed words stands open on them", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_SHAPES_PAGE);
  await openPage(page, served.baseUrl);
  const group = page.locator("#cards");
  const field = group.locator("leaf-text");
  const row = group.locator(".lf-settled");
  await writeField(field, "Half an ans");
  await page.keyboard.press("Escape");
  await served.publish(
    2,
    QUESTION_SHAPES_PAGE.replace('id="cards"', 'id="cards" settled'),
    "Settled the store",
  );
  await waitForRevision(page, 2);
  await expect(row).toHaveAttribute("aria-expanded", "true");
  await expect(field).toBeVisible();

  await row.click();
  await expect(field).toBeHidden();
  // The words going on in another tab leave the group as the user folded it.
  const other = await openPage(await page.context().newPage(), served.baseUrl);
  await other.locator("#cards leaf-text").click();
  await other.keyboard.press("End");
  await other.keyboard.type("w");
  await expect(field).toHaveJSProperty("value", "Half an answ");
  await rendered(page);
  expect(await row.getAttribute("aria-expanded")).toBe("false");
  await other.close();
  await page.bringToFront();

  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await expect(field).toBeFocused();

  await row.click();
  await page.reload();
  await waitUntilReady(page);
  await expect(field).toBeVisible();
  await expect(field).toHaveJSProperty("value", "Half an answ");
  await expect(page.locator("#done .lf-settled")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
});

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
  page,
  serve,
}) => {
  const served = await serve(QUESTION_SHAPES_PAGE);
  const created = await served.leafJson<{ id: string }>([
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
  ]);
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

test("a settled pick reads from the log, at its version's address and in an export, until undone", async ({
  browser,
  isolatedSession,
  page,
  serve,
}) => {
  const source = leafPage(
    "Rollout choice",
    '<lf-group id="rollout-q" label="How should it roll out?"><h2>How should it roll out?</h2>' +
      '<lf-options id="rollout"><lf-option id="flag" label="Flag first"><strong>Flag first</strong></lf-option>' +
      '<lf-option id="backfill" label="Backfill first"><strong>Backfill first</strong></lf-option></lf-options></lf-group>',
  );
  const served = await serve(source);
  await openPage(page, served.baseUrl);
  await sending(page, "the pick", () => page.locator("#backfill").click());
  const pick = (await served.readEvents()).find((event) => event.kind === "action")!;

  // The agent settles the question without writing `selected` into the markup.
  await served.publish(
    2,
    source.replace('id="rollout">', 'id="rollout" settled>'),
    "Applied the backfill",
  );
  await waitForRevision(page, 2);
  await served.run(["task", "status", served.pageDir, String(pick.id), "done"]);
  await told(page);
  const said = "Settled: Backfill first";
  const row = page.locator("#rollout .lf-settled");
  await expect(row).toHaveText(said);

  const exported = path.join(isolatedSession.dir, "rollout.html");
  await served.run(["page", "export", served.pageDir, "--runtime", "--out", exported]);
  for (const url of [served.versionUrl(2), pathToFileURL(exported).href]) {
    const copy = await browser.newPage();
    await copy.goto(url);
    await waitUntilReady(copy);
    await expect(copy.locator("#rollout .lf-settled")).toHaveText(said);
    await copy.context().close();
  }

  await undo(page);
  expect((await served.readEvents()).at(-1)).toMatchObject({
    kind: "undo",
    undoes: pick.id,
  });
  await expect(row).toHaveText("Settled");
  await expect(page.locator("#rollout lf-option[selected]")).toHaveCount(0);
});
