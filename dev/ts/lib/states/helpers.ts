/**
 * Shared selectors, constants, and interaction helpers used across `dev/ts/lib/states/`.
 */
import fs from "node:fs";
import path from "node:path";
import { DateTime } from "effect";
import type * as Playwright from "playwright-core";
import type * as RaisedErrorsMod from "../../../leaf_dev/in_page/raised_errors.ts";
import type * as StateDrivesMod from "../../../leaf_dev/in_page/state_drives.ts";
import type * as ThreadsInPanelMod from "../../../leaf_dev/in_page/threads_in_panel.ts";
import {
  browserProbes,
  goToThreads,
  inPage,
  openMenu,
  panelView,
  settle,
  textField,
  ticked,
  waitUntilReady,
} from "../browser.ts";
import { decodeDeliveryJsonSync } from "../cli.ts";
import type { AsyncPageClient, DriveContext } from "../visits.ts";

export const stateDrivesInPage = inPage<typeof StateDrivesMod>(
  "dev/leaf_dev/in_page/state_drives.js",
);
export const raisedErrorsInPage = inPage<typeof RaisedErrorsMod>(
  "dev/leaf_dev/in_page/raised_errors.js",
);
export const threadsInPanelInPage = inPage<typeof ThreadsInPanelMod>(
  "dev/leaf_dev/in_page/threads_in_panel.js",
);

// A thread the user opens stands where the window has room for it: a margin card beside
// the column, or the floating panel's view of it on a phone or for a user who chose the
// panel for threads (`threadsInPanel.choose`), which focus enters as it opens.
const openThreadPresent = (): boolean =>
  Boolean(
    document.querySelector(".lf-margin-preview:not([hidden])") ||
    document.activeElement?.closest(".lf-fp-opened"),
  );

export const THREAD = ":is(.lf-margin-preview, .lf-fp-opened)";
export const THREAD_REGION = ".lf-margin-preview:visible, .lf-fp-opened:visible";

export const MARGIN_SUGGESTION = '.lf-margin-cluster[data-lf-margin-for="rn-sug-dry"]';
export const BACKUPS_PASSAGE = "Each backup keeps a copy for 35 days.";
export const RESYNC_MARKER = '[data-lf-margin-for="off-t-resync"] .lf-margin-marker';
export const ASKED_README = "Can you tidy the README before the release?";

export const LONG_DRAFT =
  "next phase: could we integrate the status ontology & workflow into our tasks " +
  "concept? So when the agent is working on something, they're working on a task?" +
  "\n\nwhat else do we need to move around for that to work?";

export const assertPresent = <T>(
  value: T | null | undefined,
  message = "expected value to be present",
): T => {
  if (value === null || value === undefined) throw new Error(message);
  return value;
};

/** Press Tab so subsequent focus draws as keyboard focus, after Tab's step timer ends. */
export async function keyboardModality(page: Playwright.Page): Promise<void> {
  await page.keyboard.press("Tab");
  await page.evaluate(() => new Promise<void>((done) => window.setTimeout(done)));
}

/** Wait past the pointer dwell before a tooltip/preview opens (600 ms), refusing coarse pointers. */
export async function restPastDwell(page: Playwright.Page): Promise<void> {
  if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
    throw new Error(
      "a tooltip the pointer rests on: under a finger no pointer rests (--no-touch gives this window a mouse)",
    );
  }
  await page.waitForTimeout(800);
  await settle(page);
}

export async function wordLines(page: Playwright.Page, words: string) {
  return stateDrivesInPage.call("wordLines", page, words);
}

/** Paste the feature gallery's screenshot into `field` and wait for its preview.
 *  Keep the payload local to the tab so captures cannot overwrite or race the machine's
 *  clipboard; Firefox drops a constructed ClipboardEvent's `clipboardData`, so the event
 *  carries the transfer as an own property, which every engine reads. */
export async function pasteScreenshot(
  page: Playwright.Page,
  ctx: DriveContext,
  field: Playwright.Locator,
): Promise<void> {
  await Promise.all([
    page.waitForResponse((response) => response.url().endsWith("/api/media")),
    field.evaluate(async (node) => {
      const response = await fetch("/media/051bee487bfb5d13.png");
      const image = await response.blob();
      const transfer = new DataTransfer();
      transfer.items.add(new File([image], "pasted.png", { type: "image/png" }));
      const paste = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(paste, "clipboardData", { value: transfer });
      node.dispatchEvent(paste);
    }),
  ]);
  await ctx
    .expect(page.getByRole("button", { name: "Remove image", exact: true }))
    .toBeVisible();
  await settle(page);
}

/** Run `leaf COMMAND VERB PAGE ...ARGS` as the agent on the served page. */
export async function asAgent(
  ctx: DriveContext,
  command: string,
  verb: string,
  args: ReadonlyArray<string>,
  options?: { readonly voiced?: boolean },
): Promise<string> {
  const served = ctx.requireServed();
  return ctx.leaf(
    [command, verb, served.directory, ...args],
    options?.voiced ? { session: "stills-agent" } : undefined,
  );
}

/** Hold the served page's wait lease inside this visit's scope and return its client. */
export async function watched(ctx: DriveContext): Promise<AsyncPageClient> {
  await ctx.holdWaitLease();
  return ctx.requireServed().client;
}

/** Reload without `/api/news*` so subsequent routes intercept everything the page asks. */
export async function withoutNews(page: Playwright.Page): Promise<void> {
  await page.route("**/api/news*", (route) => route.abort());
  await page.reload();
}

/** Move the page's clock and `/api/state`'s `now` to `now` and wait for the tick. */
export async function clockAt(page: Playwright.Page, now: DateTime.Utc): Promise<void> {
  const iso = DateTime.formatIso(now);
  await page.route("**/api/state*", async (route) => {
    const response = await route.fetch();
    const state = (await response.json()) as Record<string, unknown>;
    state["now"] = iso;
    await route.fulfill({ response, json: state });
  });
  await page.clock.setFixedTime(iso);
  await ticked(page);
  await settle(page);
}

/** Advance the clock 40 minutes after the agent said it was on an item. */
export async function onItAged(page: Playwright.Page): Promise<void> {
  await clockAt(page, DateTime.add(DateTime.nowUnsafe(), { minutes: 40 }));
}

/** Open thread `key` from Threads in the floating panel after choosing threads-in-panel. */
export async function openThread(
  page: Playwright.Page,
  ctx: DriveContext,
  key: string,
): Promise<void> {
  await threadsInPanelInPage.call("choose", page);
  await goToThreads(page);
  await page.locator(`.lf-fp-thread[data-lf-key="${key}"]`).click();
  await ctx
    .expect(page.locator(`${panelView("thread")} .lf-msg`).first())
    .toBeVisible();
}

/** Open the thread card (or floating panel view on a phone) by clicking `marker`. */
export async function openCard(
  page: Playwright.Page,
  marker: Playwright.Locator,
): Promise<number> {
  await marker.evaluate((m) => {
    const box = m.getBoundingClientRect();
    if (box.top < 0 || box.bottom > innerHeight) {
      scrollBy(0, box.top - innerHeight / 3);
    }
  });
  await settle(page);
  const before = await page.evaluate(() => scrollY);
  await marker.click();
  await page.waitForFunction(openThreadPresent);
  return before;
}

/** Post a user comment on `section` as another tab would. */
export async function commentOn(ctx: DriveContext, section: string): Promise<void> {
  await ctx.requireServed().client.post({
    kind: "comment",
    attempt: `stills-proxy-${section}`,
    text: "Worth a second look.",
    anchor: { element: section },
  });
}

/** Focus the proxy `focus` selects with keyboard modality. */
export async function focusProxy(
  page: Playwright.Page,
  focus: () => Promise<void>,
): Promise<void> {
  await page.keyboard.press("Tab");
  await focus();
  await page.waitForFunction(() =>
    Boolean(document.activeElement?.closest(".lf-details-shelf, lf-gloss")),
  );
  await settle(page);
}

/** Focus the comment note linked by `ariaDetailsElements` on `#id`. */
export async function focusNoteOf(page: Playwright.Page, id: string): Promise<void> {
  await page.evaluate((targetId: string) => {
    const notes = document.getElementById(targetId)?.ariaDetailsElements ?? [];
    const note = notes.find((node) => node.matches(".lf-mark-note"));
    if (!note) throw new Error(`#${targetId} names no comment note`);
    (note as HTMLElement).focus();
  }, id);
}

/** Focus a visual-action proxy matching `label` (or its container's first action when `whole`). */
export async function focusVisualProxy(
  page: Playwright.Page,
  label: string,
  whole = false,
): Promise<void> {
  await page.evaluate(
    ([want, pickWhole]) => {
      const proxy = [
        ...document.querySelectorAll<HTMLElement>(".lf-visual-action"),
      ].find((node) => node.textContent?.includes(want));
      if (!proxy) throw new Error(`no visual-action proxy matching ${want}`);
      const target = pickWhole
        ? proxy.parentElement?.querySelector<HTMLElement>(".lf-visual-action")
        : proxy;
      target?.focus();
    },
    [label, whole] as const,
  );
}

/** Post an agent reply in `root`'s thread too long to fit whole in a card. */
export async function longReply(ctx: DriveContext, root: string): Promise<void> {
  await asAgent(ctx, "thread", "reply", [
    root,
    "--text",
    "The resend recovers every one of them. " +
      "The queue holds each edit until the server confirms it. ".repeat(40),
  ]);
}

/** Add a reply + summary checkpoint to the plan's backups thread. */
export async function summarizePlanBackups(ctx: DriveContext): Promise<void> {
  const root = "9303f850cbdc9b9f79f1725011251d36";
  await asAgent(ctx, "thread", "reply", [root, "--text", "The restore test passes."]);
  await asAgent(
    ctx,
    "thread",
    "summarize",
    [
      "--from",
      root,
      "--through",
      "restored-backup-reply",
      "--text",
      "A restored backup would bring erased accounts back, so restore.sh deletes them again.",
    ],
    { voiced: true },
  );
}

/** Answer the user's waiting turn with a long agent reply through `leaf wait`. */
export async function answerTheTurn(ctx: DriveContext): Promise<void> {
  const served = ctx.requireServed();
  const delivery = decodeDeliveryJsonSync(await ctx.leaf(["wait", served.directory]));
  const ref = assertPresent(
    delivery.batches.flatMap((b) => b.events).find((ev) => ev.answer?.ref)?.answer?.ref,
    "delivery held no answer ref",
  );
  await ctx.leaf([
    "thread",
    "reply",
    ref,
    "--done",
    "--text",
    "It would. " + "Someone stays on call through Sunday, and Monday too. ".repeat(80),
  ]);
}

/** Deliver both an agent reply and an other-tab user reply into `thread` while held behind news. */
export async function heldNews(
  page: Playwright.Page,
  ctx: DriveContext,
  thread: Playwright.Locator,
  options?: { readonly drafting?: boolean },
): Promise<void> {
  if (options?.drafting !== false) {
    await textField(thread, "Reply", { exact: true }).click();
    await page.keyboard.insertText("Drafting a reply while the news arrives");
  }
  const root = assertPresent(await thread.getAttribute("data-lf-thread"));
  await asAgent(ctx, "thread", "reply", [root, "--text", "That one goes first."]);
  const notice = thread.locator(".lf-thread-news");
  await ctx.expect(notice).toHaveText("1 new");
  await ctx.requireServed().client.post({
    kind: "reply",
    parent: root,
    attempt: "stills-held-news-other-tab",
    text: "Sent from my other tab.",
  });
  await ctx.expect(notice).toHaveText("2 new");
}

/** Open Questions by Go to Questions (`g` then `Q`). */
export async function goToQuestions(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await browserProbes.call("blurActive", page);
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+q");
  await ctx.expect(page.locator(panelView("work-list"))).toBeVisible();
}

/** Open page search, fill `words`, and wait for a non-zero match count. */
export async function searchFor(
  page: Playwright.Page,
  ctx: DriveContext,
  words: string,
): Promise<void> {
  await page.keyboard.press("Tab");
  await page.keyboard.press("/");
  await page.getByRole("searchbox", { name: "Search page text" }).fill(words);
  await ctx
    .expect(page.locator(".lf-page-search-status"))
    .toHaveText(/[1-9]\d* of \d+/);
}

/** Raise an error about `box`'s draft field so it stands over its words. */
export async function errorAbout(
  page: Playwright.Page,
  ctx: DriveContext,
  box: string,
): Promise<void> {
  await raisedErrorsInPage.call(
    "raiseAbout",
    page.locator(`${box} leaf-text`),
    "Draft kept; can't be edited here",
  );
  await ctx.expect(page.locator(`${box} .lf-compose-error`)).toBeVisible();
}

/** Put the agent at work on a user comment at `anchor`, on `#plan-result` if none is given. */
export async function agentAtWork(
  page: Playwright.Page,
  ctx: DriveContext,
  anchor: Readonly<Record<string, string>> = {
    element: "plan-result",
    quote: "the other services we use",
  },
): Promise<void> {
  const client = await watched(ctx);
  const asked = await client.post({
    kind: "comment",
    attempt: "stills-marks-at-work",
    text: "Can this say which services?",
    anchor,
  });
  await asAgent(ctx, "task", "status", [
    String(asked["id"]),
    "running",
    "--text",
    "Naming the services",
  ]);
  await waitUntilReady(page, await client.state(), { through: "state" });
  await page.locator(".lf-at-work-bar").waitFor();
}

export function dialDepth(page: Playwright.Page, word: string): Playwright.Locator {
  return page.locator("lf-dial").getByRole("radio", { name: word });
}

export async function moreMenu(page: Playwright.Page): Promise<void> {
  await openMenu(page);
  await page.locator(".lf-fp-menu").waitFor();
}

export async function captureMenu(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await moreMenu(page);
  await page.locator('.lf-fp-item[data-lf-row="group:annotate"]').click();
  await page.locator('.lf-fp-item[data-lf-row="command:capture.area.open"]').click();
  await ctx
    .expect(page.getByRole("region", { name: "Capture area", exact: true }))
    .toBeVisible();
}

export async function openVersions(page: Playwright.Page): Promise<void> {
  await moreMenu(page);
  await page.locator('.lf-fp-item[data-lf-row="versions"]').click();
  await page.locator(".lf-fp-version").first().waitFor();
}

export async function versionsMenu(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const served = ctx.requireServed();
  const source = path.join(served.directory, "index.html");
  const text = fs.readFileSync(source, "utf8");
  fs.writeFileSync(source, text.replace("One question is", "One choice is"), "utf8");
  await asAgent(ctx, "page", "stamp", [
    "--text",
    "Moved the question about shared notebooks into its own section and put " +
      "the backup list ahead of the other services in step three",
  ]);
  await waitUntilReady(page, await served.client.state());
  await openVersions(page);
}
