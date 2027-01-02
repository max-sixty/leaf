/** Suggestions in a real browser: margin layout and pin geometry, print media for
 *  proposed labels, inline display, card moves, cross-tab focus handoff to Undo, folded
 *  animation (`@firefox`), and comment/version survival (`@firefox @webkit`).
 *  State-machine, highlight threshold, Accept all, margin digit keys, reduced motion,
 *  and optimistic/refusal/retry delivery live in
 *  `tests/runtime/lf-suggestion-story.test.mjs`. */
import type { Page } from "playwright/test";
import type * as RenderedWords from "../../../in_page/rendered_words.ts";
import { appendComment, boxOf, panelField, undo } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import {
  NESTED_PROPOSAL_PAGE,
  PROPOSED_PAGE,
  SUGGESTION_PAGE,
} from "../../harness/pages.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";
import {
  compose,
  expectNear,
  type HeldMotionWindow,
  HOLD_MOTION,
  holdRoutes,
  marginsLaidOut,
  openPage,
  rendered,
  resized,
  rootOverflow,
  roundTrip,
  sending,
  tabOnto,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
import { claimPage, rowFor } from "../margin/helpers.ts";
import { unfoldedButton } from "../projection/helpers.ts";
import { openMarginCard } from "../threads/support.ts";
import { expectAcceptAll } from "./helpers.ts";

test.use({ watchShifts: false });

const renderedWords = inPage<typeof RenderedWords>("tests/in_page/rendered_words.js");

interface SugWindow extends HeldMotionWindow {
  __lfSugStates?: Array<string | null>;
}

const COLLAPSED_PAGE = leafPage(
  "collapsed",
  `<h1 id="h">Winter</h1>
<p id="stocked">The feeders are stocked. <lf-suggestion id="sug-now"><lf-new>Thistle goes out in October.</lf-new></lf-suggestion></p>
<details id="later"><summary id="sum">Deferred</summary>
<p id="deferred">Nest boxes wait for spring. <lf-suggestion id="sug-boxes"><lf-new>Order them in February.</lf-new></lf-suggestion></p>
</details>`,
);

const SHORT_SUGGESTION = leafPage(
  "short suggestion",
  `<h1 id="t">Short</h1>
<section id="s">
<lf-suggestion id="sug"><lf-old><p id="was">Retry twice.</p></lf-old><lf-new><p id="now">Retry three times.</p></lf-new></lf-suggestion>
<p id="after">The backoff is unchanged either way.</p>
</section>`,
);

interface PaintedWord {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

const marginBtn = (page: Page, id: string, key: string) =>
  rowFor(page, id).locator(`[data-lf-margin-entry-key=${key}]`);

const expectNoNotice = (page: Page, words: string) =>
  expect(panelField(page)).not.toHaveAttribute("placeholder", new RegExp(words));

async function readDecisions(served: ServedPage) {
  return (await served.readEvents())
    .filter((e) => e.kind === "action")
    .map((e) => {
      const detail = e["detail"] as Record<string, unknown> | undefined;
      return [e["widget"], detail?.["outcome"] ?? e["verb"]];
    });
}

const wrapped = (id: string, was: string, now: string) =>
  `<lf-suggestion id="${id}"><lf-old>${was}</lf-old><lf-new>${now}</lf-new></lf-suggestion>`;

test(
  "a digit still answers a question as a version wraps it in the page's first suggestion",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const ask = (id: string, last: string) =>
      `<lf-group id="${id}-ask" label="When do we leave?"><h2>When do we leave?</h2><lf-options id="${id}">` +
      `<lf-option id="${id}-fri">Friday</lf-option><lf-option id="${id}-sat">${last}</lf-option></lf-options></lf-group>`;
    const served = await serve(leafPage("Leaving", ask("when", "Saturday")));
    await openPage(page, served.baseUrl);
    await tabOnto(page.locator("#when-fri .lf-pick"));

    const proposed = wrapped("later", ask("when", "Saturday"), ask("then", "Sunday"));
    await holdRoutes(page, "**/lf-suggestion.js", async (asked) => {
      await served.publish(2, leafPage("Leaving", proposed), "Proposed Sunday");
      await asked;
    });
    await expect(page.locator("#later #when-ask")).toBeVisible();
    await told(page);

    await sending(page, "the answer", () => page.keyboard.press("2"));
    const actions = (await served.readEvents()).filter((e) => e.kind === "action");
    expect(actions.map((e) => [e["widget"], e["detail"]])).toEqual([
      ["when", { value: ["when-sat"] }],
    ]);
  },
);

test("a reply stays in its card as a version wraps its paragraph in the page's first suggestion", async ({
  page,
  serve,
}) => {
  const plan = '<p id="plan">We leave on Friday, with the tents.</p>';
  const served = await serve(leafPage("Plan", plan));
  const thread = await appendComment(served, "How long is it?", {
    anchor: { element: "plan" },
  });
  await openPage(page, served.baseUrl);
  const card = await openMarginCard(page, thread, "plan");
  const reply = card.locator(".lf-thread-reply leaf-text");
  await reply.click();
  await page.keyboard.type("Two");

  const proposed = wrapped("later", plan, "<p>We leave on Sunday.</p>");
  await holdRoutes(page, "**/lf-suggestion.js", async (asked) => {
    await served.publish(2, leafPage("Plan", proposed), "Proposed Sunday");
    await asked;
  });
  await expect(page.locator("#later #plan")).toBeVisible();
  await told(page);

  await page.keyboard.type(" days");
  await expect(reply).toBeFocused();
  await expect(reply).toHaveJSProperty("value", "Two days");
});

test("suggestions sharing a block keep source and keyboard order", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "suggestion-order",
      `<h1>Release wording</h1>
<section id="shared-block">
  <p>First <lf-suggestion id="first-change"><lf-new>first proposal</lf-new></lf-suggestion>.</p>
  <p>Second <lf-suggestion id="second-change"><lf-new>second proposal</lf-new></lf-suggestion>.</p>
  <p>Third <lf-suggestion id="third-change"><lf-new>third proposal</lf-new></lf-suggestion>.</p>
</section>`,
    ),
  );
  await openPage(page, served.url);

  const rows = page.locator(".lf-margin-cluster");
  await expect(rows).toHaveCount(3);
  const readOrder = () =>
    rows.evaluateAll((els) =>
      els.map((r) => (r as HTMLElement).dataset["lfMarginFor"]),
    );
  expect(await readOrder()).toEqual(["first-change", "second-change", "third-change"]);

  await page.locator("#first-change").evaluate((el) => {
    window.lfUnwatched(() => {
      const parent = el.parentNode!;
      const next = el.nextSibling;
      el.remove();
      parent.insertBefore(el, next);
    });
  });
  expect(await readOrder()).toEqual(["first-change", "second-change", "third-change"]);

  await marginBtn(page, "first-change", "accept").focus();
  const walked: Array<string | undefined> = [];
  for (let i = 0; i < 3; i += 1) {
    walked.push(
      await page.evaluate(
        () =>
          document.activeElement?.closest<HTMLElement>(".lf-margin-cluster")?.dataset[
            "lfMarginFor"
          ],
      ),
    );
    for (let tabs = 0; tabs < 3; tabs += 1) await page.keyboard.press("Tab");
    if (
      await page.evaluate(() =>
        Boolean(document.activeElement?.matches(".lf-margin-marker")),
      )
    ) {
      await page.keyboard.press("Tab");
    }
  }
  expect(walked).toEqual(["first-change", "second-change", "third-change"]);
});

test("suggestion controls stay out of the column", async ({ page, serve }) => {
  await page.addInitScript(HOLD_MOTION);
  const served = await serve(SUGGESTION_PAGE);
  await openPage(page, served.url);

  const column = await page
    .locator("#replace")
    .evaluate((el) => el.getBoundingClientRect().right);
  const marginRows = page.locator(
    "[data-lf-margin-for='sug-refill'], [data-lf-margin-for='sug-thistle']",
  );
  expect(await marginRows.count()).toBe(2);
  const [first, second] = await Promise.all(
    [0, 1].map((i) => marginRows.nth(i).evaluate((el) => el.getBoundingClientRect())),
  );
  expect(first!.left).toBeGreaterThan(column);
  expect(second!.left).toBeGreaterThan(column);
  expect(first!.bottom).toBeLessThanOrEqual(second!.top);

  const standsBy = async (widgetId: string) => {
    const words = await renderedWords.call("paintedWords", page, `#${widgetId}`);
    return rowFor(page, widgetId).evaluate((row, painted) => {
      const change = document.getElementById(
        (row as HTMLElement).dataset["lfMarginFor"]!,
      )!;
      const entries = [...row.querySelectorAll(".lf-margin-entry")]
        .filter((e) => e.checkVisibility())
        .map((e) => e.getBoundingClientRect());
      const hit = (a: DOMRect, b: PaintedWord) =>
        a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      const r = row.getBoundingClientRect();
      const touches = [...change.getClientRects()].some(
        (p) =>
          Math.hypot(
            Math.max(0, r.left - p.right, p.left - r.right),
            Math.max(0, r.top - p.bottom, p.top - r.bottom),
          ) <= 12,
      );
      return {
        covers: entries.filter((e) => painted.some((w) => hit(e, w))).length,
        touches,
        inPage: r.right <= document.body.getBoundingClientRect().right,
      };
    }, words);
  };

  await expect(rowFor(page, "sug-in-card")).toHaveAttribute("data-lf-place", "pin");
  expect(await standsBy("sug-in-card")).toEqual({
    covers: 0,
    touches: true,
    inPage: true,
  });

  await resized(page, 820, 900);
  await page.waitForFunction(() =>
    [...document.querySelectorAll<HTMLElement>("[data-lf-margin-for^=sug-]")].every(
      (r) => r.dataset["lfPlace"] === "pin",
    ),
  );
  expect(await rootOverflow(page)).toBe(0);
  for (const widget of ["sug-refill", "sug-in-card"]) {
    expect(await standsBy(widget)).toEqual({ covers: 0, touches: true, inPage: true });
  }
});

test("the page says a change is only proposed", async ({ page, serve }) => {
  const served = await serve(PROPOSED_PAGE);
  await openPage(page, served.url);

  const read = () =>
    page.evaluate(() =>
      [
        ...document.querySelectorAll(
          "lf-suggestion:not([data-lf-state]) :is(lf-old, lf-new) > .lf-quiet",
        ),
      ].map((el) => {
        const r = el.getBoundingClientRect();
        return {
          word: el.textContent,
          shown: el.checkVisibility(),
          w: Math.round(r.width),
          h: Math.round(r.height),
        };
      }),
    );

  const live = await read();
  expect(live.map((q) => q.word)).toEqual([
    "proposed deletion",
    "proposed insertion",
    "proposed insertion",
    "proposed deletion",
  ]);
  for (const q of live) expect(q.w <= 1 && q.h <= 1, JSON.stringify(q)).toBe(true);
  await expect(page.locator(".lf-margin-cluster")).toHaveCount(3);

  await page.emulateMedia({ media: "print" });
  const shown = await read();
  expect(shown.map((q) => q.word)).toEqual(live.map((q) => q.word));
  for (const q of shown) expect(q.shown && q.w > 1, JSON.stringify(q)).toBe(true);
});

test("a moved change takes its controls with it", async ({ page, serve }) => {
  const served = await serve(SUGGESTION_PAGE);
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "feeders",
    verb: "move",
    detail: { unit: "card-heater", value: "col-done", rank: "0i" },
  });
  await openPage(page, served.url);
  await expect(page.locator("#col-done #card-heater")).toBeVisible();
  await page.locator("#col-done #card-heater").scrollIntoViewIfNeeded();
  await marginsLaidOut(page);

  const row = rowFor(page, "sug-in-card");
  await expect(row).toBeVisible();
  const [card, stands] = await Promise.all([
    page.locator("#card-heater").evaluate((el) => el.getBoundingClientRect()),
    row.evaluate((el) => el.getBoundingClientRect()),
  ]);
  expect(stands.top >= card.top - 5 && stands.bottom <= card.bottom + 5).toBe(true);
  expect(stands.right > card.left && stands.right <= card.right + 40).toBe(true);
  expect(
    await page.evaluate(() =>
      [...(CSS.highlights.get("lf-sug-ins") ?? [])].some(
        (r) =>
          !r.collapsed &&
          document.getElementById("card-heater")!.contains(r.startContainer),
      ),
    ),
  ).toBe(true);
  await (await unfoldedButton(marginBtn(page, "sug-in-card", "accept"))).click();
  await expect(page.locator("#sug-in-card lf-old")).toBeHidden();
});

test("an undone suggestion stays inline among the words", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "stores",
      `<h1 id="h">Session store</h1>
<div id="cmp-stores" class="cells">
  <section id="v-service"><lf-suggestion id="sug-store"><lf-old>Redis</lf-old><lf-new><lf-gloss id="replacement-name">Valkey<span popover>A Redis-compatible store.</span></lf-gloss></lf-new></lf-suggestion>, one hop from the app</section>
  <section id="v-cookie">A signed cookie, with nothing to run</section>
</div>`,
      {
        head: `<style>.cells { display: grid; gap: var(--lf-sp-4); grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr)); } .cells > * { margin: 0; }</style>`,
      },
    ),
  );
  await openPage(page, served.url);
  const display = () =>
    page.evaluate(
      () => getComputedStyle(document.querySelector("#sug-store lf-new")!).display,
    );
  await expect(page.locator("#replacement-name")).toHaveAttribute("data-lf-inline", "");
  expect(await display()).toBe("inline");
  await marginBtn(page, "sug-store", "accept").click();
  await roundTrip(page);
  await expect(page.locator("#sug-store lf-old")).toBeHidden();
  await undo(page);
  await expect(page.locator("#sug-store lf-old")).toBeVisible();
  expect(await display()).toBe("inline");
});

test("a row waits for the change it decides to be on screen", async ({
  page,
  serve,
}) => {
  const served = await serve(COLLAPSED_PAGE);
  await openPage(page, served.url);
  const waiting = rowFor(page, "sug-boxes");
  await expect(rowFor(page, "sug-now")).toBeVisible();
  await expect(waiting).toBeHidden();

  await page.locator("#sum").click();
  await expect(waiting).toBeVisible();
  const [row, deferred, newSlot] = await Promise.all([
    waiting.evaluate((el) => el.getBoundingClientRect()),
    page.locator("#deferred").evaluate((el) => el.getBoundingClientRect()),
    page.locator("#sug-boxes lf-new").evaluate((el) => el.getBoundingClientRect()),
  ]);
  expect(row.left).toBeGreaterThan(deferred.right);
  expectNear(row.top, newSlot.top, 5);
});

test("the question walk lands on a suggestion the reveal just opened", async ({
  page,
  serve,
}) => {
  const served = await serve(COLLAPSED_PAGE);
  await openPage(page, served.url);
  await page.keyboard.press("q");
  await expect(page.locator("#sug-now[data-lf-in-question]")).toHaveCount(1);
  await page.keyboard.press("q");
  await expect(page.locator("#later")).toHaveAttribute("open", "");
  await expect(page.locator("#sug-boxes[data-lf-in-question]")).toHaveCount(1);
  await expect(marginBtn(page, "sug-boxes", "accept")).toBeVisible();
});

test("emphasis covers a nested question drawn after the change", async ({
  page,
  serve,
}) => {
  const served = await serve(NESTED_PROPOSAL_PAGE);
  const readEmphasized = () =>
    page.evaluate(() =>
      [...(CSS.highlights.get("lf-sug-ins") ?? [])]
        .filter(({ startContainer }) => startContainer.isConnected)
        .map(({ startContainer: node, startOffset, endOffset }) =>
          (node as Text).data.slice(startOffset, endOffset).trim(),
        )
        .filter(Boolean),
    );
  await holdRoutes(page, "**/widgets/lf-options.js", async (held) => {
    await Promise.all([held, page.goto(served.url, { waitUntil: "commit" })]);
    await expect.poll(async () => (await readEmphasized()).length).toBeGreaterThan(0);
  });
  await waitUntilReady(page);
  await expect(page.locator("#route .lf-pick")).toHaveCount(2);
  expect(await readEmphasized()).toEqual([
    "Take",
    "outside.",
    "Which route should the walk follow?",
    "Through the garden",
    "Along the river",
  ]);
});

test("accepting a suggestion settles it and reaches Claude", async ({
  page,
  serve,
}) => {
  await page.addInitScript(HOLD_MOTION);
  const served = await serve(SUGGESTION_PAGE);
  await openPage(page, served.url);

  const inside = () =>
    page.evaluate(
      () =>
        Object.fromEntries(
          ["lf-sug-del", "lf-sug-ins"].map((name) => [
            name,
            [...(CSS.highlights.get(name) ?? [])].filter((r) =>
              document.getElementById("sug-refill")!.contains(r.startContainer),
            ).length,
          ]),
        ) as Record<string, number>,
    );
  const refill = await inside();
  expect(refill["lf-sug-del"]! >= 1 && refill["lf-sug-ins"]! >= 1).toBe(true);

  const row = rowFor(page, "sug-refill");
  const accept = row.locator("[data-lf-margin-entry-key=accept]");
  const reject = row.locator("[data-lf-margin-entry-key=reject]");
  expect(await accept.getAttribute("aria-label")).toMatch(
    /^Accept the suggested change: Refill a feeder when/,
  );

  const offsetBox = (loc: typeof accept) =>
    loc.evaluate((el: HTMLElement) => [
      el.offsetLeft,
      el.offsetTop,
      el.offsetWidth,
      el.offsetHeight,
    ]);
  const before = await offsetBox(accept);
  await expect(accept.locator(".lf-margin-entry-symbol")).toHaveAttribute(
    "data-lf-symbol",
    "check",
  );
  expect(await page.locator("#sug-refill lf-old").ariaSnapshot()).toContain("deletion");
  expect(await page.locator("#sug-refill lf-new").ariaSnapshot()).toContain(
    "insertion",
  );

  await accept.click();
  await expect(page.locator("#sug-refill lf-old")).toBeHidden();
  await expect(page.locator("#sug-refill lf-new")).toBeVisible();
  expect(await inside()).toEqual({ "lf-sug-del": 0, "lf-sug-ins": 0 });
  expect(await page.evaluate(() => (window as SugWindow).__lfHeld!.length)).toBe(0);
  await expect(accept).toHaveCount(0);

  const undoButton = row.getByRole("button", { name: /^Undo accepting/ });
  await expect(undoButton.locator(".lf-margin-entry-symbol")).toHaveAttribute(
    "data-lf-symbol",
    "undo",
  );
  await expect(row).not.toContainText("Accepted");
  expect(await undoButton.getAttribute("data-lf-said")).toBeNull();
  await expect(undoButton).toBeEnabled();
  await expect(undoButton).toBeFocused();
  expect(await offsetBox(undoButton)).toEqual(before);
  await expectNoNotice(page, "Accepted");
  await expect(page.locator(".lf-live")).toHaveText(
    /^Accepted suggested change: Refill a feeder when/,
  );
  await expect(reject).toBeHidden();

  const settled = await page
    .locator("#sug-refill lf-new")
    .evaluate(
      (el) =>
        `${getComputedStyle(el).textDecorationLine} ${getComputedStyle(el).backgroundColor}`,
    );
  expect(await page.locator("#sug-refill lf-new").ariaSnapshot()).not.toContain(
    "insertion",
  );
  expect(settled).not.toContain("line-through");
  expect(settled).toContain("rgba(0, 0, 0, 0)");
  await expectAcceptAll(page, 2);

  await roundTrip(page);
  expect(
    (await served.readEvents())
      .filter((e) => e.kind === "action")
      .map((e) => [e["widget"], e["verb"], e["author"]]),
  ).toEqual([["sug-refill", "decide", "user"]]);
});

test("a change after one that wraps keeps its controls beside its words", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "wrapped",
      `<h1 id="h">Email</h1>
<p id="p">We lost bookings, and some people <lf-suggestion id="sug-wraps"><lf-old>won't be</lf-old><lf-new>may not have been<br>on your list</lf-new></lf-suggestion>.<lf-suggestion id="sug-end"><lf-new> Nearly all are back.</lf-new></lf-suggestion></p>
<p id="after">Here is what we know.</p>`,
      { head: "<style>main { max-width: 62rem } p { max-width: 38rem }</style>" },
    ).replace("<body", '<body data-rail="none"'),
  );
  await openPage(page, served.url);
  await marginsLaidOut(page);
  const lines = (id: string) =>
    page
      .locator(`#${id} lf-new`)
      .evaluate((el) =>
        [...el.getClientRects()]
          .filter((line) => line.width > 1)
          .map((line) => line.toJSON() as DOMRect),
      );
  expect((await lines("sug-wraps")).length).toBeGreaterThan(1);
  const words = (await lines("sug-end")).at(-1)!;
  for (const key of ["accept", "reject"]) {
    const control = (await marginBtn(page, "sug-end", key).boundingBox())!;
    expect(control.x).toBeGreaterThanOrEqual(words.right);
    expect(control.y).toBeLessThan(words.bottom);
    expect(control.y + control.height).toBeGreaterThan(words.top);
  }
});

// The usual course: the user comments on their words and the agent answers with a change
// to them, so the comment's mark already has the seat the change's controls prefer.
test("a press on a change that answered a comment lands", async ({ page, serve }) => {
  const words =
    "Obviously if nothing happens I will have to take it further, which I would rather not do as I am sure you would also rather I did not.";
  const letter = (passage: string) =>
    leafPage(
      "letter",
      `<h1 id="h">Letter</h1>
<p id="ask">What I want is for a proper surveyor to come and look at that wall. ${passage}</p>
<p id="close">I look forward to hearing from you.</p>`,
      { head: "<style>main { max-width: 62rem } p { max-width: 38rem }</style>" },
    ).replace("<body", '<body data-rail="none"');
  const served = await serve(letter(words));
  await served.postEvent({
    kind: "comment",
    revision: 1,
    anchor: { element: "ask", quote: words },
    text: "Too meek.",
  });
  await openPage(page, served.baseUrl);
  await marginsLaidOut(page);
  await served.publish(
    2,
    letter(
      `<lf-suggestion id="sug-firm"><lf-old>${words}</lf-old><lf-new>If I have not heard by then I will take it further.</lf-new></lf-suggestion>`,
    ),
    "Firmer ending",
  );
  const accept = marginBtn(page, "sug-firm", "accept");
  await expect(accept).toBeVisible();
  await marginsLaidOut(page);
  const stood = (await accept.boundingBox())!;
  await page.mouse.move(stood.x + stood.width / 2, stood.y + stood.height / 2);
  await page.mouse.down();
  await expect(accept).toBeFocused();
  await marginsLaidOut(page);
  expect(await accept.boundingBox()).toEqual(stood);
  await page.mouse.up();
  await expect.poll(() => readDecisions(served)).toEqual([["sug-firm", "accept"]]);
});

test("a settled deletion keeps Undo and its work where its words stood", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(PROPOSED_PAGE);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await sending(page, "accept the deletion", () =>
    marginBtn(page, "sug-delete", "accept").click(),
  );
  await expect(page.locator("#sug-delete")).toBeHidden();
  const passage = rowFor(page, "sug-delete");
  const undoBtn = passage.getByRole("button", {
    name: "Undo accepting the suggested deletion: Check the thermostat every Sunday.",
    exact: true,
  });
  await expect(undoBtn).toBeVisible();
  await expect(passage).not.toHaveClass(/\blf-withheld\b/);
  await expect(passage.getByRole("status", { name: /^No agent/ })).toBeVisible();

  await claimPage(served, isolatedSession.env);
  const moveId = String(
    (await served.readEvents()).findLast((e) => e["widget"] === "sug-delete")!["id"],
  );
  await served.run([
    "task",
    "status",
    served.pageDir,
    moveId,
    "running",
    "--text",
    "removing the reminder",
  ]);
  await told(page);
  await expect(undoBtn).toHaveAttribute("data-lf-agent-workflow", "working");
  await expect(undoBtn).toHaveAttribute("aria-description", /removing the reminder/);

  // Once the decision's receipt ends, an own task opened on the suggestion stands there
  // too.
  await served.run(["task", "status", served.pageDir, moveId, "done"]);
  await told(page);
  await expect(undoBtn).not.toHaveAttribute("data-lf-agent-workflow", /.*/);
  await served.run([
    "task",
    "create",
    served.pageDir,
    "sug-delete",
    "--title",
    "Check porch circuit",
    "--status",
    "running",
    "--text",
    "checking the porch circuit",
  ]);
  await told(page);
  const ownTask = passage.getByRole("button", { name: /^On it\b/ });
  await expect(ownTask).toBeVisible();
  await expect(ownTask).toHaveAttribute("title", "On it · Check porch circuit");
});

// A decision can leave a suggestion with no words. Each keeps the place its words had, so
// several in one paragraph or section stand apart and none sends the user to the top.
const WRITABLE_PAGE = leafPage(
  "writable",
  `<h1 id="t">The piano</h1>
<p id="before">It smelled of coal and oranges that December, and nobody had yet told us that the piano was going, though the house had gone quiet.</p>
<p id="said">My mother, ${wrapped("said-sug", "who had taught half the street to play,", "who had taught half the street its scales,")} had stopped taking pupils.</p>
<p id="cut">She said <lf-suggestion id="cut-sug"><lf-old>very quietly</lf-old></lf-suggestion> that it was furniture.</p>
${wrapped("two-sug", "<p>They were slow.</p>", "<p>They were careful.</p><p>They talked the whole time.</p>")}
<p id="last">The older one asked for water.</p>`,
);

for (const width of [1440, 390])
  test(
    `a suggested change is accepted in the user's own words, written in its place, at ${width}px`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      await resized(page, width, 844);
      const served = await serve(WRITABLE_PAGE);
      await openPage(page, served.baseUrl);
      const change = page.locator("#said-sug");
      const field = change.locator("leaf-text");
      const words = () =>
        field.evaluate((el: HTMLElement & { value: string }) => el.value);
      const edit = async () => {
        const button = marginBtn(page, "said-sug", "edit");
        if (!(await button.isVisible()))
          await marginBtn(page, "said-sug", "options").click();
        await button.click();
        await expect(field).toBeFocused();
      };

      // It is offered only where there is one run of words to write.
      await expect(marginBtn(page, "cut-sug", "edit")).toHaveCount(0);
      await expect(marginBtn(page, "two-sug", "edit")).toHaveCount(0);

      // The field opens on the proposed words, the caret at their end, in the window,
      // and the text below steps down for it.
      const below = (await boxOf(page.locator("#last"))).y;
      await edit();
      expect(await words()).toBe("who had taught half the street its scales,");
      expect((await boxOf(page.locator("#last"))).y).toBeGreaterThan(below);
      const box = await boxOf(field);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      await page.keyboard.type(" and hymns,");

      // Escape decides nothing, and what was typed is there on coming back.
      await page.keyboard.press("Escape");
      await expect(field).toHaveCount(0);
      await expect(change.locator("lf-new")).toContainText("its scales,");
      await expect(change.locator("lf-new")).not.toContainText("hymns");
      await edit();
      expect(await words()).toBe(
        "who had taught half the street its scales, and hymns,",
      );

      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type("who taught us all,");
      await sending(page, "the user's words", () => page.keyboard.press("Enter"));
      await expect(field).toHaveCount(0);
      await expect(page.locator("#said")).toContainText(
        "who taught us all, had stopped taking pupils.",
      );
      await expect(marginBtn(page, "said-sug", "undo")).toBeFocused();
      const details = async () =>
        (await served.readEvents())
          .filter((e) => e.kind === "action")
          .map((e) => e["detail"]);
      expect(await details()).toEqual([
        { outcome: "accept", wording: "who taught us all," },
      ]);

      // The words stand after a reload, and undo gives the suggestion back.
      await page.reload();
      await waitUntilReady(page);
      await expect(page.locator("#said")).toContainText("who taught us all, had");
      await sending(page, "the undo", () => undo(page));
      await expect(change.locator("lf-new")).toContainText("its scales,");
      await expect(change.locator("lf-old")).toBeVisible();

      // Accept with nothing changed in the field is a plain Accept.
      await edit();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type("who had taught half the street its scales,");
      await sending(page, "the proposed words", () => page.keyboard.press("Enter"));
      expect((await details()).at(-1)).toEqual({ outcome: "accept" });
    },
  );

test("a phone folds a change's three controls where they don't fit", async ({
  browser,
  serve,
}) => {
  const served = await serve(WRITABLE_PAGE);
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  await openPage(page, served.url);
  await marginsLaidOut(page);
  const toggle = marginBtn(page, "said-sug", "options");
  await toggle.tap();
  for (const key of ["accept", "reject", "edit"]) {
    const box = await boxOf(marginBtn(page, "said-sug", key));
    expect(box.x, key).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, key).toBeLessThanOrEqual(390);
  }
  await marginBtn(page, "said-sug", "edit").tap();
  await page.keyboard.type(" and hymns,");
  await sending(page, "the user's words", () =>
    page
      .locator("#said-sug")
      .getByRole("button", { name: /use these words/i })
      .tap(),
  );
  await expect(page.locator("#said")).toContainText(
    "its scales, and hymns, had stopped",
  );
  await page.close();
});

test(
  "changes that leave no words keep the user and Undo where they were decided",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const filler = (at: string) =>
      Array.from(
        { length: 12 },
        (_, n) =>
          `<p id="${at}-${n}">The supplier keeps a record of delivery ${n}.</p>`,
      ).join("");
    const cut = (id: string, words: string) =>
      `<lf-suggestion id="${id}"><lf-old>${words}</lf-old></lf-suggestion>`;
    const added = (id: string, words: string) =>
      `<lf-suggestion id="${id}"><lf-new>${words}</lf-new></lf-suggestion>`;
    const served = await serve(
      leafPage(
        "cuts",
        `<h1 id="h">Terms</h1>${filler("before")}
<p id="inline">${cut("cut-word", "Importantly, ")}the price holds. ${cut("cut-phrase", "It is worth noting that ")}it may rise${added("new-phrase", " by 5%")} once${added("new-word", " in April")}.</p>
${cut("cut-first", "<p>The first paragraph to cut.</p>")}${filler("between")}
${cut("cut-second", "<p>The second paragraph to cut.</p>")}
${added("new-first", "<p>The first paragraph offered.</p>")}<p id="apart">Apart.</p>
${added("new-second", "<p>The second paragraph offered.</p>")}${filler("after")}`,
      ),
    );
    await openPage(page, served.url);
    for (const [id, key] of [
      ["cut-word", "accept"],
      ["cut-phrase", "accept"],
      ["new-phrase", "reject"],
      ["new-word", "reject"],
      ["cut-first", "accept"],
      ["cut-second", "accept"],
      ["new-first", "reject"],
      ["new-second", "reject"],
    ] as const) {
      const button = marginBtn(page, id, key);
      await button.scrollIntoViewIfNeeded();
      const stood = await boxOf(button);
      const scrolled = await page.evaluate(() => scrollY);
      await sending(page, `the decision on ${id}`, () => button.click());
      const undoBtn = marginBtn(page, id, "undo");
      await expect(undoBtn).toBeFocused();
      await marginsLaidOut(page);
      expect(await page.evaluate(() => scrollY), id).toBe(scrolled);
      expectNear((await boxOf(undoBtn)).y, stood.y, 40);
    }
  },
);

test("a deletion decided with pins hidden reveals the pin Undo moved to", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "a deletion",
      `<h1 id="h">Heater notes</h1>
<p id="delete">The heater runs from the porch circuit. <lf-suggestion id="sug-delete"><lf-old>Check the thermostat every Sunday.</lf-old></lf-suggestion></p>
<p id="after">The porch circuit has its own breaker.</p>`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 720, 900);
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+h");
  await expect(page.locator(".lf-chrome[data-lf-annotations-hidden]")).toHaveCount(1);
  await page.keyboard.press("q");
  await expect(page.locator("#sug-delete")).toBeFocused();
  await sending(page, "the deletion's acceptance", () => page.keyboard.press("1"));
  const undoBtn = page.getByRole("button", {
    name: "Undo accepting the suggested deletion: Check the thermostat every Sunday.",
    exact: true,
  });
  await expect(undoBtn).toBeFocused();
  await expect(undoBtn).toBeVisible();
});

test("a settled boxless suggestion keeps its own margin identity", async ({
  page,
  serve,
}) => {
  const served = await serve(
    SHORT_SUGGESTION.replace(
      "</head>",
      "<style>#sug { display: contents; }</style>\n</head>",
    ),
  );
  await openPage(page, served.url);
  const item = rowFor(page, "sug");
  await marginBtn(page, "sug", "accept").click();
  await expect(item.getByRole("button", { name: /^Undo accepting/ })).toBeVisible();
});

test("a decision from another tab hands a user in the retired slot to Undo", async ({
  context,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "a control in a slot",
      `<h1 id="t">Feeder</h1>
<lf-suggestion id="sug">
  <lf-old><p>Fill the feeder. <button id="was" type="button">Log a fill</button></p></lf-old>
  <lf-new><p>Fill the feeder when half-empty. <button id="now" type="button">Log a check</button></p></lf-new>
</lf-suggestion>`,
    ),
  );
  await openPage(page, served.url);
  const control = page.locator("#now");
  await control.focus();
  const other = await openPage(await context.newPage(), served.url);
  await sending(other, "the other tab's rejection", async () => {
    await (await unfoldedButton(marginBtn(other, "sug", "reject"))).click();
  });
  await expect(marginBtn(page, "sug", "undo")).toBeFocused();
  await expect(control).toBeHidden();
});

test("a comment box stays beside a suggestion another device rejects", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve(SHORT_SUGGESTION);
  await openPage(page, served.url);
  await compose(page, "#now");
  await page.keyboard.type("Three is");
  const box = page.locator(".lf-anchored-comment-box");
  const before = await boxOf(box);
  const other = await openPage(await browser.newPage(), served.url);
  await sending(other, "the other device's rejection", async () => {
    await (await unfoldedButton(marginBtn(other, "sug", "reject"))).click();
  });
  await expect(page.locator("#now")).toBeHidden();
  await rendered(page);
  const after = await boxOf(box);
  expectNear(after.x, before.x, 1);
  expectNear(after.y, before.y, before.height);
  await page.keyboard.type(" plenty");
  await expect(page.locator(".lf-response-control")).toHaveJSProperty(
    "value",
    "Three is plenty",
  );
});

test(
  "a decided change folds away rather than vanishing",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await page.addInitScript(HOLD_MOTION);
    const served = await serve(SHORT_SUGGESTION);
    await openPage(page, served.url);

    const old = page.locator("#sug lf-old");
    const after = page.locator("#after");
    const tall = await old.evaluate((el) => el.getBoundingClientRect().height);
    expect(tall).toBeGreaterThan(0);
    const below = await after.evaluate((el) => el.getBoundingClientRect().top);

    const readHeight = () => old.evaluate((el) => el.getBoundingClientRect().height);
    const foldOp = (op: "tags" | "mid" | "end" | "finish", idx: 0 | -1 = -1) =>
      page.evaluate(
        ([action, at]) => {
          const folds = ((window as SugWindow).__lfHeld ?? []).filter((m) =>
            document
              .getElementById("sug")!
              .contains((m.effect as KeyframeEffect).target),
          );
          if (action === "tags") {
            return folds.map((m) =>
              (m.effect as KeyframeEffect).target!.tagName.toLowerCase(),
            );
          }
          const m = at === 0 ? folds[0]! : folds.at(-1)!;
          const dur = Number(m.effect!.getTiming().duration);
          if (action === "mid") {
            m.currentTime = dur / 2;
            return null;
          }
          if (action === "finish") {
            m.finish();
            return null;
          }
          m.currentTime = dur;
          const t = (m.effect as KeyframeEffect).target!;
          return {
            height: t.getBoundingClientRect().height,
            opacity: Number(getComputedStyle(t).opacity),
          };
        },
        [op, idx] as const,
      );

    await marginBtn(page, "sug", "accept").click();
    await expect(page.locator("#sug[data-lf-state='accept']")).toHaveCount(1);
    expect(await foldOp("tags")).toEqual(["lf-old"]);
    expectNear(await readHeight(), tall, 1);

    await foldOp("mid", 0);
    const middle = await readHeight();
    expect(middle > 0 && middle < tall).toBe(true);

    const endpoint = (await foldOp("end", 0)) as {
      height: number;
      opacity: number;
    };
    expectNear(endpoint.height, 0, 0.1, endpoint);
    expectNear(endpoint.opacity, 0, 0.001, endpoint);

    await foldOp("finish", 0);
    await expect(old).toBeHidden();
    await page.waitForFunction(
      () => document.querySelector("#sug lf-old")!.getAnimations().length === 0,
    );
    expect(await after.evaluate((el) => el.getBoundingClientRect().top)).toBeLessThan(
      below,
    );

    // Undo mid-fold returns the full box with no fold animation remaining.
    await roundTrip(page);
    await undo(page);
    await expect(old).toBeVisible();
    await marginBtn(page, "sug", "accept").click();
    await roundTrip(page);
    await foldOp("mid");
    const midUndo = await readHeight();
    expect(midUndo > 0 && midUndo < tall).toBe(true);
    await undo(page);
    await expect(old).toBeVisible();
    expectNear(await readHeight(), tall, 1);
    expect(
      await old.evaluate(
        (el) =>
          el
            .getAnimations()
            .filter(
              (a) =>
                !(a.effect as KeyframeEffect)
                  .getKeyframes()
                  .some((f) => "backgroundColor" in f),
            ).length,
      ),
    ).toBe(0);

    // Direct accept -> reject flip mid-fold cancels the stale fold on kept lf-old.
    await marginBtn(page, "sug", "accept").click();
    await roundTrip(page);
    await foldOp("mid");
    const midBeforeFlip = await readHeight();
    expect(midBeforeFlip > 0 && midBeforeFlip < tall).toBe(true);

    const decision = (await served.readEvents())
      .filter((e) => e.kind === "action")
      .at(-1)!;
    await holdRoutes(page, "**/api/state*", async () => {
      await page.evaluate(() => {
        const sug = document.getElementById("sug")!;
        const win = window as SugWindow;
        win.__lfSugStates = [];
        new MutationObserver(() =>
          win.__lfSugStates!.push(sug.getAttribute("data-lf-state")),
        ).observe(sug, { attributes: true, attributeFilter: ["data-lf-state"] });
      });
      await served.postEvent({
        kind: "undo",
        undoes: decision["id"],
      });
      await served.postEvent({
        kind: "action",
        revision: 1,
        widget: "sug",
        verb: "decide",
        detail: { outcome: "reject" },
      });
    });
    await told(page);
    await expect(page.locator("#sug[data-lf-state='reject']")).toHaveCount(1);
    expect(await page.evaluate(() => (window as SugWindow).__lfSugStates)).toEqual([
      "reject",
    ]);

    const flipped = await old.evaluate((el) => ({
      retired: el.hasAttribute("data-lf-retired"),
      height: el.getBoundingClientRect().height,
      opacity: Number(getComputedStyle(el).opacity),
      folds: el
        .getAnimations()
        .filter(
          (a) =>
            !(a instanceof CSSTransition) &&
            !(a.effect as KeyframeEffect)
              .getKeyframes()
              .some((f) => "backgroundColor" in f),
        ).length,
    }));
    expect(flipped.retired, JSON.stringify(flipped)).toBe(false);
    expect(flipped.folds, JSON.stringify(flipped)).toBe(0);
    expectNear(flipped.opacity, 1, 0.001, flipped);
    expect(flipped.height).toBeGreaterThan(midBeforeFlip);

    await foldOp("finish");
    await expect(page.locator("#sug lf-new")).toBeHidden();
    await expect(old).toBeVisible();
  },
);

// Pressed by where it stands, an answer beside another change decides that one.
test(
  "a suggestion made on commented words takes the place level with them",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const post = (price: string, notice: string) =>
      leafPage(
        "Price",
        `<h1>Price</h1><p id="price">The yearly price is ${price}.</p><p id="notice">We give ${notice}.</p><p>After.</p>`,
      );
    const change = (id: string, was: string, now: string) =>
      `<lf-suggestion id="${id}"><lf-old>${was}</lf-old><lf-new>${now}</lf-new></lf-suggestion>`;
    const served = await serve(post("£100", "60 days"));
    await page.setViewportSize({ width: 1280, height: 800 });
    await openPage(page, served.baseUrl);
    for (const quote of ["yearly", "price", "£100"])
      await appendComment(served, `About ${quote}`, {
        anchor: { element: "price", quote },
      });
    await told(page);
    await expect(rowFor(page, "price")).not.toHaveCount(0);
    await served.publish(
      2,
      post(change("a", "£100", "£120"), change("b", "60 days", "90 days")),
      "Suggested",
    );
    await told(page);
    await marginsLaidOut(page);
    for (const id of ["a", "b"]) {
      const reject = rowFor(page, id).locator('[data-lf-margin-entry-key="reject"]');
      await expect(reject).toBeVisible();
      const [pin, words] = [
        await boxOf(reject),
        await boxOf(page.locator(`#${id} lf-new`)),
      ];
      expectNear(pin.y + pin.height / 2, words.y + words.height / 2, 10);
      await reject.hover();
      await expect(
        page.getByText(
          id === "a" ? "Reject · £100 → £120" : "Reject · 60 days → 90 days",
        ),
      ).toBeVisible();
    }
  },
);

for (const width of [1200, 960])
  test(
    `refusing an added paragraph, and undoing that, leaves each pair level with its words (${width}px)`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const change = (id: string, was: string, now: string) =>
        `<lf-suggestion id="${id}"><lf-old>${was}</lf-old><lf-new>${now}</lf-new></lf-suggestion>`;
      const served = await serve(
        leafPage(
          "Terms",
          `<h1>Terms</h1><lf-suggestion id="title"><lf-new><p>Title passes on delivery.</p></lf-new></lf-suggestion><p>Ship by ${change("ship", "truck", "rail")}.</p><p>Pay within ${change("pay", "ten", "five")} days.</p><p>The fee is ${change("fee", "$20", "$30")}.</p>`,
        ),
      );
      const control = (id: string, key: string) =>
        rowFor(page, id).locator(`[data-lf-margin-entry-key="${key}"]`);
      const expectLevel = async (ids: readonly string[]) => {
        await rendered(page);
        await marginsLaidOut(page);
        for (const id of ids) {
          const pin = await boxOf(control(id, "accept"));
          const words = await boxOf(page.locator(`#${id} lf-new`));
          expectNear(pin.y + pin.height / 2, words.y + words.height / 2, 10);
        }
      };
      await page.setViewportSize({ width, height: 800 });
      await openPage(page, served.url);
      await marginsLaidOut(page);

      await control("title", "reject").click();
      await expect(control("title", "undo")).toBeFocused();
      await expect(page.locator("#title lf-new")).toBeHidden();
      await expectLevel(["ship", "pay", "fee"]);

      await control("pay", "accept").click();
      await expect(control("pay", "undo")).toBeFocused();
      await control("title", "undo").click();
      await expect(control("title", "accept")).toBeFocused();
      await expect(page.locator("#title lf-new")).toBeVisible();
      await expectLevel(["title", "ship", "fee"]);
    },
  );
