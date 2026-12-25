/** The two ticks a widget that declares `awaits.receipt` shows on the control the user
 *  pressed, once the agent has the answer: when they show and go, whose they are where one
 *  asking widget stands in another, and the ways a widget gets them. Each bundled widget's
 *  own ticks are tested with that widget. */
import type { Locator } from "playwright/test";
import { takeIn, ticksOn, undo } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, resized, sending } from "../../harness/waits.ts";
import { claimPage, rowFor } from "../margin/helpers.ts";
import { pageWidgets, widgetFixture } from "./helpers.ts";

const asks = (verb: string, attribute: string) => ({
  description: "Records an answer.",
  attributes: {
    properties: { id: { type: "string" }, [attribute]: { type: "string" } },
    required: ["id"],
  },
  content: "empty",
  awaits: { receipt: true, value: verb },
  verbs: { [verb]: { record: { attr: attribute } } },
});
const { awaits: _, ...records } = asks("rate", "rating");
const FILES = {
  ...pageWidgets(
    {
      "lf-note-rating": records,
      "lf-rating": asks("rate", "rating"),
      "lf-vote": { ...asks("vote", "vote"), shadow: true },
    },
    {
      "lf-rating.js": widgetFixture("design-rating.js"),
      "lf-note-rating.js": widgetFixture("design-rating.js").replace(
        '"lf-rating"',
        '"lf-note-rating"',
      ),
      "lf-vote.js": widgetFixture("shadow-vote.js"),
    },
  ),
  // As a package's stylesheet draws them for a widget with no `answer` or `commit`.
  "page/theme.css": `@container style(--lf-receipt: 1) {
    #sealed::after { content: "" / "Delivered"; display: inline-block; inline-size: 1em;
      block-size: 1em; background: var(--lf-ok); mask: var(--lf-ticks) center / contain; }
  }`,
};
const ask = (id: string, body: string) =>
  `<lf-group id="${id}-ask"><h2 id="${id}-h">How is ${id}?</h2>${body}</lf-group>`;
const PAGE = leafPage(
  "Receipts",
  "<h1>Receipts</h1>" +
    ask("plan", '<lf-rating id="plan"></lf-rating>') +
    ask("sealed", '<lf-rating id="sealed"></lf-rating>') +
    ask("vote", '<lf-vote id="vote"></lf-vote>') +
    ask(
      "outer",
      '<lf-options id="outer"><lf-option id="lease" label="Lease"><p>Lease it.</p>' +
        '<lf-rating id="inner"></lf-rating><lf-note-rating id="aside"></lf-note-rating>' +
        '<lf-options id="crew" multiple><lf-option id="ann" label="Ann">Ann</lf-option>' +
        "</lf-options></lf-option>" +
        '<lf-option id="queue" label="Queue">Queue it.</lf-option></lf-options>',
    ),
  { head: '<style>@import url("/page/theme.css");</style>' },
);

test.use({ actionTimeout: 10_000 });

const rate = (rating: Locator, value: string) =>
  rating.locator(`[data-lf-part="rate:${value}"]`);

test(
  "ticks stand on the pressed control while the agent has that answer",
  { tag: ["@firefox"] },
  async ({ page, serve, isolatedSession }) => {
    const served = await serve(PAGE, { files: FILES });
    await claimPage(served.pageDir, isolatedSession.env);
    await openPage(page, served.baseUrl);
    await resized(page, 1440, 900);
    const plan = page.locator("#plan");
    const marker = rowFor(page, "plan-ask").locator(".lf-margin-marker");

    await sending(page, "a rating", () => rate(plan, "3").click());
    expect(await ticksOn(rate(plan, "3"))).toBe(false);
    await takeIn(page, served);
    expect(await ticksOn(rate(plan, "3"))).toBe(true);
    expect(await ticksOn(rate(plan, "4"))).toBe(false);
    await expect(marker).toBeHidden();

    await sending(page, "another rating", () => rate(plan, "4").click());
    expect(await ticksOn(rate(plan, "4"))).toBe(false);
    expect(await ticksOn(rate(plan, "3"))).toBe(false);
    await expect(marker).toBeHidden();
    await takeIn(page, served);
    expect(await ticksOn(rate(plan, "4"))).toBe(true);

    // The agent's harness gives the answer back, which the margin says.
    await takeIn(page, served, { phase: "failed", failure: "turn_failed" });
    expect(await ticksOn(rate(plan, "4"))).toBe(false);
    await expect(marker).toHaveAttribute("aria-label", /^Not answered/);

    // Undo puts back the rating the agent already had.
    await undo(page);
    await expect(rate(plan, "3")).toHaveAttribute("aria-pressed", "true");
    expect(await ticksOn(rate(plan, "3"))).toBe(true);
    await undo(page);
    await expect(plan.locator('[aria-pressed="true"]')).toHaveCount(0);
    await expect(plan).not.toHaveAttribute("data-lf-receipt");
  },
);

test(
  "each asking widget shows the ticks of its own answer",
  { tag: ["@firefox"] },
  async ({ page, serve, isolatedSession }) => {
    const served = await serve(PAGE, { files: FILES });
    await claimPage(served.pageDir, isolatedSession.env);
    await openPage(page, served.baseUrl);
    const inner = page.locator("#inner");
    const pick = (id: string) => page.locator(`#${id} > .lf-pick`);

    await sending(page, "the outer pick", () => pick("lease").click());
    await takeIn(page, served);
    await sending(page, "the inner rating", () => rate(inner, "2").click());
    expect(await ticksOn(pick("lease"))).toBe(true);
    expect(await ticksOn(rate(inner, "2"))).toBe(false);

    await takeIn(page, served);
    // A widget that asks nothing has no answer for the agent to have.
    const aside = rate(page.locator("#aside"), "3");
    await sending(page, "a rating nobody asked for", () => aside.click());
    expect(await ticksOn(aside)).toBe(false);

    // Done with nothing picked keeps its ticks inside an option that is picked.
    const done = page.locator("#crew .lf-done");
    await sending(page, "none of the crew", () => done.click());
    expect(await ticksOn(done)).toBe(false);
    await takeIn(page, served);
    expect(await ticksOn(done)).toBe(true);

    await sending(page, "a new outer pick", () => pick("queue").click());
    expect(await ticksOn(pick("queue"))).toBe(false);
    expect(await ticksOn(rate(inner, "2"))).toBe(true);
  },
);

test(
  "a press in a shadow tree and a package's own mark show the ticks",
  { tag: ["@firefox"] },
  async ({ page, serve, isolatedSession }) => {
    const served = await serve(PAGE, { files: FILES });
    await claimPage(served.pageDir, isolatedSession.env);
    await openPage(page, served.baseUrl);
    const vote = page.locator("#vote").getByRole("button");
    const sealed = page.locator("#sealed");

    await sending(page, "a vote", () => vote.click());
    await sending(page, "a rating", () => rate(sealed, "5").click());
    await expect(vote).toHaveAttribute("aria-pressed", "true");
    expect(await ticksOn(vote)).toBe(false);
    expect(await ticksOn(sealed, "::after")).toBe(false);
    await takeIn(page, served);
    expect(await ticksOn(vote)).toBe(true);
    expect(await ticksOn(sealed, "::after")).toBe(true);
  },
);
