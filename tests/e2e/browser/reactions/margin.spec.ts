/** Reactions raised in a target's margin cluster: how they stand in for its actions, the
 *  face they wear, and where the user is left as they go. */
import type { Locator, Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { FOLDING_PAGE, PROPOSED_PAGE, SUGGESTION_PAGE } from "../../harness/pages.ts";
import { tokenColour } from "../../harness/rings.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  marginsLaidOut,
  openPage,
  resized,
  sending,
  told,
} from "../../harness/waits.ts";
import { rowFor } from "../margin/helpers.ts";
import { BAR, button, focusVisible, lastEvent, MARGIN_RESPONSES } from "./helpers.ts";
import { commentOn, marginControl } from "../../harness/actions.ts";

test.use({ watchShifts: false });

const entry = (item: Locator, key: string) =>
  item.locator(`[data-lf-margin-entry-key="${key}"]`);
const choicesIn = (scope: Page | Locator) =>
  scope.locator(`${MARGIN_RESPONSES}:visible`);

/** Stand on an item without opening its margin disclosure. A second stand on one item
 *  leaves the stop the first lent it, which an invalidated value would rewrite. */
async function focusItem(page: Page, selector: string): Promise<void> {
  const item = page.locator(selector);
  await item.evaluate((node: HTMLElement) => {
    if (node.getAttribute("tabindex") !== "-1") node.tabIndex = -1;
    node.focus({ preventScroll: true });
  });
  await expect(item).toBeFocused();
}

async function tabInto(page: Page, target: Locator): Promise<void> {
  const inside = () => target.evaluate((node) => node.contains(document.activeElement));
  for (let step = 0; step < 12 && !(await inside()); step += 1)
    await page.keyboard.press("Tab");
}

const face = (node: Element) => {
  const style = getComputedStyle(node);
  const mark = getComputedStyle(node, "::after");
  return {
    ink: style.color,
    ring: style.borderTopColor,
    fill: style.backgroundColor,
    // A second mark drawn over the control, which a reaction never adds.
    marked:
      mark.content === '""' &&
      parseFloat(mark.width) > 0 &&
      parseFloat(mark.height) > 0 &&
      mark.backgroundColor !== "rgba(0, 0, 0, 0)",
  };
};

for (const scheme of ["light", "dark"] as const) {
  test(`a selected reaction wears the user's green face (${scheme})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Reaction selection",
        '<p><lf-suggestion id="reaction-target"><lf-old>A passage to react to.</lf-old><lf-new>A revised passage to react to.</lf-new></lf-suggestion></p>',
      ),
    );
    await openPage(page, served.url);
    await page.emulateMedia({ colorScheme: scheme });
    await resized(page, 1440, 900);
    const item = rowFor(page, "reaction-target");
    const reaction = button(item, "👍");
    const reopen = async (pressed: boolean) => {
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await tabInto(page, entry(item, "accept"));
      await expect(entry(item, "accept")).toBeFocused();
      await page.keyboard.press("e");
      await expect(choicesIn(item)).toHaveCount(6);
      await expect(reaction).toBeVisible();
      await expect(reaction).toHaveAttribute("aria-pressed", String(pressed));
      await page.mouse.move(0, 0);
    };
    // The press applied, and not merely delivered: the margin draws the arriving state
    // after the round trip, and would rebuild a row reopened before that.
    const press = async () => {
      await sending(page, "the reaction", () => reaction.click());
      await told(page);
    };

    await reopen(false);
    const resting = await reaction.evaluate(face);
    expect(resting.marked).toBe(false);
    await reaction.hover();
    const hovered = await reaction.evaluate(face);
    expect(hovered).toEqual({ ...resting, fill: hovered.fill });
    expect(hovered.fill).not.toBe(resting.fill);

    await press();
    await reopen(true);
    const selected = {
      ...resting,
      ring: await tokenColour(page, "--lf-ok"),
      fill: await tokenColour(page, "--lf-ok-wash"),
    };
    expect(await reaction.evaluate(face)).toEqual(selected);
    await reaction.hover();
    expect(await reaction.evaluate(face)).toEqual(selected);
    await page.mouse.move(0, 0);
    await page.keyboard.press("Tab");
    await reaction.focus();
    await expect(reaction).toBeFocused();
    expect(await focusVisible(reaction)).toBe(true);
    expect(await reaction.evaluate(face)).toEqual(selected);

    await press();
    await reopen(false);
    expect(await reaction.evaluate(face)).toEqual(resting);
  });
}

for (const [width, opener] of [
  [1440, "click"],
  [390, "keyboard"],
] as const) {
  test(`reactions keep all six buttons on an occupied target (${width}, ${opener})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(SUGGESTION_PAGE);
    await openPage(page, served.url);
    await resized(page, width, 900);
    const item = rowFor(page, "sug-refill");
    const accept = entry(item, "accept");
    // At 390px the pin stands whole or folds to its toggle, as the host's serif face ends
    // the target's last line. Tab reaches Accept either way, unfolding the pin onto it.
    await tabInto(page, accept);
    await expect(accept).toBeFocused();
    await page.keyboard.press("e");
    const choices = choicesIn(item);
    await expect(choices).toHaveCount(6);
    await expect(item.locator(".lf-margin-spill:visible")).toHaveCount(0);
    await expect(accept.filter({ visible: true })).toHaveCount(0);
    const reaction = choices.nth(1);
    await choices.first().focus();
    await page.keyboard.press("ArrowRight");
    await expect(reaction).toBeFocused();
    await sending(page, "the direct reaction", () =>
      opener === "click" ? reaction.click() : page.keyboard.press("Enter"),
    );
    const sent = await lastEvent(served);
    expect(sent).toMatchObject({ kind: "comment", emoji: "❌" });
    expect(sent["anchor"]).toEqual({ element: "sug-refill" });
    await expect(item.locator(MARGIN_RESPONSES)).toHaveCount(0);
    await expect(accept).toBeFocused();
  });
}

test("the reactions hand the user back to the option they stood in place of", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(SUGGESTION_PAGE)).url);
  await resized(page, 1440, 900);
  const item = rowFor(page, "sug-refill");
  const reject = entry(item, "reject");
  await entry(item, "accept").focus();
  await page.keyboard.press("ArrowRight");
  await expect(reject).toBeFocused();
  await page.keyboard.press("e");
  await expect(choicesIn(item)).toHaveCount(6);
  await page.keyboard.press("Escape");
  await expect(reject).toBeFocused();
  await page.keyboard.press("e");
  await expect(choicesIn(item)).toHaveCount(6);
  await sending(page, "the reaction 2 chose", () => page.keyboard.press("2"));
  // The reaction's thread folds the option behind More.
  await expect(item.locator(":scope > .lf-margin-more")).toBeFocused();
});

test("reactions raised from a folded pin's toggle take the focus, and a printed key they leave puts them away", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(FOLDING_PAGE)).url);
  await resized(page, 390, 844);
  await marginsLaidOut(page);
  const row = page.locator('.lf-margin-cluster[data-lf-margin-for="s"]');
  await expect(row).toHaveAttribute("data-lf-folded", "");
  const toggle = row.locator(".lf-margin-more");
  // Tab arrives on the toggle and unfolds it onto Accept; Escape folds it back.
  await tabInto(page, row);
  await expect(entry(row, "accept")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(toggle).toBeFocused();
  await page.keyboard.press("e");
  const choices = choicesIn(row);
  await expect(row.locator(".lf-margin-options")).toBeFocused();
  await expect(choices).toHaveCount(6);
  await expect(toggle).toBeHidden();

  await page.keyboard.press("c");
  await expect(choices).toHaveCount(0);
  await expect(page.locator("leaf-text")).not.toBeFocused();
});

test("focus entering a field puts the margin's reactions away and stays", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "a suggestion beside a field",
      `
<h1 id="h">Feeder notes</h1>
<p id="replace">The camera survey found two dead zones.
  <lf-suggestion id="sug-refill">
    <lf-old>Refill every feeder each morning.</lf-old>
    <lf-new>Refill a feeder when its camera shows it half-empty.</lf-new>
  </lf-suggestion></p>
<p><label>Feeder <input id="feeder" type="text"></label></p>
`,
    ),
  );
  await openPage(page, served.url);
  const item = rowFor(page, "sug-refill");
  await focusItem(page, "#sug-refill");
  await page.keyboard.press("e");
  await expect(choicesIn(item)).toHaveCount(6);
  const field = page.locator("#feeder");
  await field.focus();
  await expect(item.locator(MARGIN_RESPONSES)).toHaveCount(0);
  await expect(field).toBeFocused();
  await page.keyboard.type("12");
  await expect(field).toHaveValue("12");
});

test("deciding a reaction target releases its temporary choices", async ({
  page,
  serve,
}) => {
  const served = await serve(PROPOSED_PAGE);
  await openPage(page, served.url);
  const item = rowFor(page, "sug-delete");
  await entry(item, "accept").focus();
  await page.keyboard.press("e");
  await expect(choicesIn(item)).toHaveCount(6);
  // A printed key the reactions leave puts them away, and Page Map holds the decision.
  await page.keyboard.press("g");
  await expect(choicesIn(item)).toHaveCount(0);
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+p");
  const sheet = page.getByRole("dialog", { name: "Page Map", exact: true });
  const decision = marginControl(sheet, "suggestion:sug-delete", "accept", {
    visible: false,
  });
  await decision.focus();
  await expect(decision).toBeFocused();
  await sending(page, "the map decision", () => page.keyboard.press("Enter"));
  expect(await lastEvent(served)).toMatchObject({
    kind: "action",
    widget: "sug-delete",
    detail: { outcome: "accept" },
  });
  await expect(page.locator(MARGIN_RESPONSES)).toHaveCount(0);
  await expect(page.locator(BAR)).toBeHidden();
});

test("putting a reaction down folds back only the cluster it unfolded", async ({
  page,
  serve,
}) => {
  // A thread on the target gives its cluster more entries than it shows, so a fold.
  const served = await serve(SUGGESTION_PAGE, {
    events: [commentOn("sug-refill", "Why refill?")],
  });
  await openPage(page, served.url);
  await resized(page, 1920, 900);
  const item = rowFor(page, "sug-refill");
  const more = item.locator(":scope > .lf-margin-more");

  // A raise that finds the fold already open leaves it open.
  await more.click();
  await expect(item).toHaveAttribute("data-lf-options-open", "");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await tabInto(page, entry(item, "accept"));
  await expect(entry(item, "accept")).toBeFocused();
  await page.keyboard.press("e");
  await expect(choicesIn(item)).toHaveCount(6);
  await expect(item).toHaveAttribute("data-lf-options-open", "");
  await page.keyboard.press("Escape");
  await expect(page.locator(MARGIN_RESPONSES)).toHaveCount(0);
  await expect(item).toHaveAttribute("data-lf-options-open", "");

  // One that unfolds the cluster to stand its choices in folds it back.
  const option = item.locator(".lf-margin-options .lf-margin-entry:visible").first();
  await option.focus();
  await expect(option).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(more).toBeVisible();
  await focusItem(page, "#sug-refill");
  await page.keyboard.press("e");
  await expect(choicesIn(item)).toHaveCount(6);
  await page.keyboard.press("Escape");
  await expect(choicesIn(item)).toHaveCount(0);
  await expect(more).toBeVisible();
});

test("the fold a put-down takes back does not take the user's focus", async ({
  page,
  serve,
}) => {
  const served = await serve(SUGGESTION_PAGE, {
    events: [commentOn("sug-refill", "Why refill?")],
  });
  await openPage(page, served.url);
  const refill = rowFor(page, "sug-refill");
  const accept = entry(rowFor(page, "sug-thistle"), "accept");
  const raiseThenLeave = async () => {
    await focusItem(page, "#sug-refill");
    await page.keyboard.press("e");
    await expect(choicesIn(refill)).toHaveCount(6);
    await expect(refill).toHaveAttribute("data-lf-options-open", "");
    await accept.focus();
  };

  await raiseThenLeave();
  await page.keyboard.press("Escape");
  await expect(page.locator(MARGIN_RESPONSES)).toHaveCount(0);
  await expect(refill.locator(".lf-margin-more")).toBeVisible();
  await expect(accept).toBeFocused();

  // A press reaches the newly focused target, never the one whose choices just went.
  await raiseThenLeave();
  await sending(page, "the accept", () => page.keyboard.press("Enter"));
  expect(await lastEvent(served)).toMatchObject({
    kind: "action",
    widget: "sug-thistle",
    detail: { outcome: "accept" },
  });
});
