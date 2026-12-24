/** The surfaces that name keys, the command reference and ARIA, and the passing words
 *  the panel says: every key a surface names is one that works, every key the runtime
 *  binds is named somewhere, news keeps its order, and a page at rest repaints nothing. */
import type { Locator, Page } from "playwright/test";
import type * as PanelSeat from "../../../../dev/leaf_dev/in_page/panel_seat.ts";
import type * as NavigationKeySurfaces from "../../../in_page/navigation_key_surfaces.ts";
import type * as Notices from "../../../in_page/notices.ts";
import type * as ThreadReading from "../../../in_page/thread_reading.ts";
import type * as WalkWords from "../../../in_page/walk_words.ts";
import {
  openPanelThread,
  PANEL_THREAD,
  panelField,
  postUserEvent,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import {
  availableCommands,
  openPage,
  panelMenu,
  panelSettled,
  rendered,
  told,
  waitForRevision,
} from "../../harness/waits.ts";

test.use({ watchShifts: false });

const navigationKeySurfaces = inPage<typeof NavigationKeySurfaces>(
  "tests/in_page/navigation_key_surfaces.js",
);
const notices = inPage<typeof Notices>("tests/in_page/notices.js");
const threadReading = inPage<typeof ThreadReading>("tests/in_page/thread_reading.js");
const walkWords = inPage<typeof WalkWords>("tests/in_page/walk_words.js");
const panelSeat = inPage<typeof PanelSeat>("dev/leaf_dev/in_page/panel_seat.js");

const NOTED_PAGE = leafPage(
  "noted",
  `
<h1 id="t">Noted</h1>
<p id="p1">The first passage under discussion, with words
enough for two separate remarks to land in it.</p>
<p id="p2">A short second passage.</p>
<figure id="fig"><svg viewBox="0 0 120 40" width="120" height="40" role="img"
aria-label="sample"><rect x="2" y="2" width="116" height="36" fill="none"
stroke="currentColor"></rect></svg><figcaption>A figure, for element anchors.</figcaption></figure>
`,
);

const QUESTIONS_PAGE = leafPage(
  "questions",
  `
<h1 id="h">What is still open</h1>
<lf-group id="live-question-decision" label="Where should sessions live?"><h2 id="live-question-decision-h">Where should sessions live?</h2>
<lf-options id="live-question">
  <lf-option id="lq-keep" label="Keep the store"><strong>Keep the store</strong> Sessions stay where they are.</lf-option>
  <lf-option id="lq-token" label="Signed tokens"><strong>Signed tokens</strong> No store at all.</lf-option>
</lf-options></lf-group>
<lf-suggestion id="sug-refill">
  <lf-old><p id="refill-was">Refill every feeder each morning.</p></lf-old>
  <lf-new><p id="refill-now">Refill a feeder when its camera says so.</p></lf-new>
</lf-suggestion>
<lf-test-tasks id="plan">
  <lf-test-task id="t-mounts" status="done"><strong>Replace the mounts</strong></lf-test-task>
  <lf-test-task id="t-baffles" status="review" owner="finch"><strong>Fit squirrel baffles</strong>
    <lf-group id="t-baffles-decision" label="Are the baffles ready?"><h2 id="t-baffles-decision-h">Are the baffles ready?</h2>
      <lf-options id="t-baffles-review">
        <lf-option id="t-baffles-approve" label="Approve"><strong>Approve</strong></lf-option>
        <lf-option id="t-baffles-revise" label="Request changes"><strong>Request changes</strong></lf-option>
      </lf-options>
    </lf-group>
  </lf-test-task>
  <lf-test-task id="t-bath" status="blocked"><strong>Heat the bird bath</strong>
    <lf-group id="t-bath-decision" label="How should the bath proceed?"><h2 id="t-bath-decision-h">How should the bath proceed?</h2>
      <lf-options id="t-bath-choice">
        <lf-option id="t-bath-wait" label="Wait for the transformer"><strong>Wait for the transformer</strong></lf-option>
        <lf-option id="t-bath-skip" label="Leave it unheated"><strong>Leave it unheated</strong></lf-option>
      </lf-options>
    </lf-group>
  </lf-test-task>
  <lf-test-task id="t-camera" status="active"><strong>Mount the camera</strong></lf-test-task>
</lf-test-tasks>
<lf-group id="honored-decision" label="Which gate design?"><h2 id="honored-decision-h">Which gate design?</h2>
<lf-options id="honored">
  <lf-option id="hon-tiers" label="Two-tier gates"><strong>Two-tier gates</strong></lf-option>
  <lf-option id="hon-one" label="One gate"><strong>One gate</strong></lf-option>
</lf-options></lf-group>
<section id="retired-decision"><h2>Which cookie policy?</h2>
<lf-options id="retired" settled>
  <lf-option id="ret-lax" label="Lax cookie"><strong>Lax cookie</strong></lf-option>
</lf-options></section>
<ol id="rail">
  <li id="m-survey"><small>done</small> <strong>Survey the sites</strong></li>
  <li id="m-build"><small>active</small> <strong>Build the feeders</strong></li>
  <li id="m-install"><small>blocked</small> <strong>Install and watch</strong></li>
</ol>
<lf-sample id="spec" label="a decision">
  <lf-options id="spec-opts">
    <lf-option id="spec-paper" label="Paper maps"><strong>Paper maps</strong></lf-option>
  </lf-options>
</lf-sample>
`,
);

interface RestProbeWindow extends Window {
  __lfProbe?: { frames: number; paints: number };
}

async function seedComments(baseUrl: string, count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await postUserEvent(baseUrl, {
      kind: "comment",
      revision: 1,
      text: `Comment ${i}. ${"Long enough to wrap. ".repeat(4)}`,
    });
  }
}

async function serveQuestions(serve: ServeFixture, comments: number = 0) {
  const served = await serve(QUESTIONS_PAGE);
  await postUserEvent(served.baseUrl, {
    kind: "action",
    revision: 1,
    widget: "honored",
    verb: "choose",
    detail: { value: ["hon-tiers"] },
    answered: true,
  });
  await seedComments(served.baseUrl, comments);
  return served;
}

async function pageComment(page: Page): Promise<Locator> {
  const host = page.locator(".lf-floating-panel");
  if ((await host.getAttribute("data-lf-open")) !== null) {
    await page.locator(".lf-fp-close").click();
    await expect(host).not.toHaveAttribute("data-lf-open", /.+/);
  }
  if ((await host.getAttribute("data-lf-rest")) === "mark") {
    await page.locator("body").press(".");
    await expect(host).toHaveAttribute("data-lf-rest", "row");
  }
  await panelSettled(page, false);
  const box = page.locator('.lf-fp-field leaf-text[name="comment"]');
  await box.click();
  await expect(box).toBeFocused();
  return box;
}

async function shownCommands(page: Page) {
  const available = await availableCommands(page);
  const runs = new Set(
    Object.entries(available)
      .filter(([, keys]) => keys.length > 0)
      .map(([command]) => command),
  );
  const runsAny = new Set(Object.keys(available));

  const help = page.locator(".lf-command-reference");
  await page.keyboard.press("?");
  await expect(help).toBeVisible();
  const reference = new Set(
    await help
      .locator("[role=option][data-lf-command]")
      .evaluateAll((rows) =>
        rows.map((r) => (r as HTMLElement).dataset["lfCommand"] ?? ""),
      ),
  );
  const runnable = new Set(
    await help
      .locator("button[data-lf-command]")
      .evaluateAll((buttons) =>
        buttons.map((b) => (b as HTMLElement).dataset["lfCommand"] ?? ""),
      ),
  );
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  return { runs, runsAny, reference, runnable };
}

test("overlapping identical live announcements are fresh changes", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE);
  await openPage(page, served.url);
  await page.locator(".lf-fp-leaf").focus();
  await navigationKeySurfaces.call("hearLiveRegion", page);
  await navigationKeySurfaces.call("announce", page, "Same update", 2);
  await navigationKeySurfaces.waitFor("arrived", page, ["Same update", 2]);
  expect(await navigationKeySurfaces.call("regionAndFocusKept", page)).toBe(true);
});

test("registered shortcuts are exposed to assistive technology", async ({
  page,
  serve,
}) => {
  const served = await serveQuestions(serve);
  await openPage(page, served.url);

  await expect(await pageComment(page)).toHaveAttribute(
    "aria-keyshortcuts",
    "Enter Meta+Enter Control+Enter Meta+Shift+s Control+Shift+s",
  );
  await page.keyboard.press("Escape");

  // A box names the keys it answers while the user is in it, where they run.
  const field = page.locator("#live-question .lf-options-write leaf-text");
  await expect(field).not.toHaveAttribute("aria-keyshortcuts", /.*/);
  await field.focus();
  await expect(field).toHaveAttribute(
    "aria-keyshortcuts",
    "Enter Meta+Enter Control+Enter",
  );
  await page.keyboard.press("Escape");
  await expect(field).not.toBeFocused();

  // On an option's mark, its walk, its press, and the digit that picks it. In the
  // command reference the user is on none of them, so the mark names none.
  const mark = page.locator("#live-question .lf-pick").first();
  await mark.focus();
  await expect(mark).toHaveAttribute(
    "aria-keyshortcuts",
    "ArrowUp ArrowDown Home End Space 1",
  );

  await page.keyboard.press("?");
  await expect(mark).not.toHaveAttribute("aria-keyshortcuts", /.*/);
  await expect(
    page
      .locator(".lf-command-reference [role=option]", { hasText: "Next question" })
      .locator("kbd"),
  ).toHaveText("q");
  await expect(
    page
      .locator(".lf-command-reference [role=option]", { hasText: "Previous question" })
      .locator("kbd"),
  ).toHaveText("Q");
  await expect(
    page.getByRole("button", { name: "Close Keyboard shortcuts" }),
  ).toHaveAttribute("aria-keyshortcuts", "Escape");
  await page.keyboard.press("Escape");
});

test("a key the runtime binds is a key some surface names", async ({ page, serve }) => {
  const served = await serve(NOTED_PAGE);
  await openPage(page, served.url);

  await page.keyboard.press("?");
  await expect(page.locator(".lf-command-reference")).toContainText("Page down");
  await expect(page.locator(".lf-command-reference")).toContainText("Page up");
  await expect(page.locator(".lf-command-reference")).toContainText("Caret browsing");
  await page.keyboard.press("Escape");

  await page.evaluate(() => {
    const owner = document.createElement("div");
    owner.id = "native-companion";
    owner.tabIndex = -1;
    // In view, where a key acts at the control it is pressed on.
    owner.style.cssText = "position:fixed;top:0;left:0;width:20px;height:20px";
    document.body.append(owner);
    owner.focus();
  });
  const owner = page.locator("#native-companion");
  await navigationKeySurfaces.call("giveNativeCompanion", owner);
  const prevented = await owner.evaluate((el) => {
    const event = new KeyboardEvent("keydown", {
      key: "F2",
      bubbles: true,
      cancelable: true,
    });
    el.dispatchEvent(event);
    return event.defaultPrevented;
  });
  await navigationKeySurfaces.waitFor("companionRuns", page);
  expect([await navigationKeySurfaces.call("companionRuns", page), prevented]).toEqual([
    1,
    false,
  ]);
});

test("a coarse pointer keeps useful status without keyboard hints", async ({
  browser,
  serve,
}) => {
  const served = await serveQuestions(serve, 2);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const page = await openPage(await context.newPage(), served.url);
  expect(
    await page.evaluate(() => matchMedia("(pointer: coarse)").matches),
    "the touch fixture never reached Leaf's coarse-pointer rules",
  ).toBe(true);

  const badge = page.locator(".lf-fp-field .lf-key-badge:visible");
  await expect(badge).toHaveCount(0);

  await notices.call("say", page, "Saved");
  await page.evaluate(() => dispatchEvent(new Event("resize")));
  await expect(panelField(page)).toHaveAttribute(
    "placeholder",
    "Saved · Next question",
  );
  const press = page.locator(".lf-fp-field .lf-compose-press");
  await expect(press.locator(".lf-compose-press-word")).toHaveText("Next question");
  await expect(press.locator("kbd")).toHaveCount(0);
  await expect(badge).toHaveCount(0);

  // Tapping a text input on a phone clears the field-end control until focus leaves it.
  const addOption = page.locator("#live-question leaf-text");
  await addOption.tap();
  await expect(addOption).toBeFocused();
  await expect(press).toHaveCount(0);
  await page.locator("h1").tap();
  await expect(press.locator(".lf-compose-press-word")).toHaveText("Next question");
  await expect(press.locator("kbd")).toHaveCount(0);

  // The page is still whole underneath: hints still find what the page shows.
  await page.keyboard.press("s");
  await expect(page.locator(".lf-select-mode-hint").first()).toBeVisible();
  await expect(press).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.keyboard.press("q");
  await walkWords.waitFor("positionIs", page, ["Question 1 of 4"]);

  await expect(await pageComment(page)).not.toHaveAttribute("placeholder", / c$/);
  await expect(badge).toHaveCount(0);

  const ids = await threadReading.call("threadIds", page);
  await openPanelThread(page, ids[0]!);
  const reply = panelField(page);
  await expect(reply).toHaveAttribute("name", "reply");
  await expect(reply).not.toHaveAttribute("placeholder", / c$/);
  await reply.focus();
  await expect(reply).not.toHaveAttribute("placeholder", / c$/);
  await expect(badge).toHaveCount(0);
});

test("the menu shows a key only where it runs", async ({ page, serve }) => {
  const served = await serve(NOTED_PAGE);
  await seedComments(served.baseUrl, 1);
  await openPage(page, served.url);

  const menu = await panelMenu(page);
  const search = page.getByRole("combobox", { name: "Search menu" });
  await search.click();
  await expect(search).toBeFocused();

  const undo = menu.locator('.lf-fp-item[data-lf-row="command:history.undo"]');
  await expect(undo.locator(".lf-fp-label")).toContainText("Undo: commented");
  await expect(menu.locator("kbd.lf-key-badge")).toHaveCount(0);
  expect(await availableCommands(page)).not.toHaveProperty(["history.undo"]);

  await page.keyboard.press("Shift+Tab");
  await expect(search).not.toBeFocused();
  await expect(menu.locator('[data-lf-row="keyboard"] kbd.lf-key-badge')).toHaveText([
    "?",
  ]);
  await expect(undo.locator("kbd.lf-key-badge")).toHaveText([/^(⌘z|Ctrl\+z)$/]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".lf-live")).toContainText("Undone: commented");
});

test("a page at rest repaints the panel only when the state moves", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE);
  await seedComments(served.baseUrl, 2);
  await openPage(page, served.url);

  await page.evaluate(() => {
    const probe = { frames: 0, paints: 0 };
    (window as RestProbeWindow).__lfProbe = probe;
    const panel = document.querySelector(".lf-floating-panel");
    if (!panel) throw new Error("missing .lf-floating-panel");
    new MutationObserver(() => {
      probe.paints += 1;
    }).observe(panel, { attributes: true, childList: true, subtree: true });
    const tick = () => {
      probe.frames += 1;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  // Count the page's own frames rather than wall time: a repaint loop fires once per
  // frame regardless of machine speed.
  const settled = await page.waitForFunction(
    () => ((window as RestProbeWindow).__lfProbe?.frames ?? 0) >= 90,
  );
  await settled.dispose();
  const probe = await page.evaluate(() => (window as RestProbeWindow).__lfProbe);
  expect(
    probe?.paints,
    `the panel repainted without state moving over ${probe?.frames} frames: ${JSON.stringify(probe)}`,
  ).toBeLessThanOrEqual(1);
});

test("a key on screen is a key that works", async ({ page, serve }) => {
  const served = await serve(NOTED_PAGE);
  await openPage(page, served.baseUrl);

  const surfacesNameWhatRuns = async () => {
    const shown = await shownCommands(page);
    const unrunnable = [...shown.runnable].filter((cmd) => !shown.runsAny.has(cmd));
    expect(
      unrunnable,
      `the command reference offers ${unrunnable.join(", ")} as runnable, which would not run`,
    ).toEqual([]);
    return shown;
  };

  // No threads and one version: the thread walk still runs, and the page has no thread
  // scope and no link.
  let shown = await surfacesNameWhatRuns();
  expect(shown.runs.has("thread.next")).toBe(true);
  expect(shown.runs.has("thread.previous")).toBe(true);
  expect(shown.reference.has("thread.primary")).toBe(false);
  expect(shown.reference.has("link.follow")).toBe(false);

  // The press says there is nothing to walk and opens no thread.
  await page.keyboard.press("t");
  await panelSeat.waitFor("says", page, ["No open threads", true]);
  await page.keyboard.press("Shift+t");
  await rendered(page);
  await expect(page.locator(PANEL_THREAD)).toHaveCount(0);

  // Threads arrive, giving the walk somewhere to go and the page a thread scope.
  for (const text of ["A thread.", "Another."]) {
    await postUserEvent(served.baseUrl, { kind: "comment", revision: 1, text });
  }
  await told(page);
  await threadReading.waitFor("holdsOpenThreads", page, [2]);
  shown = await surfacesNameWhatRuns();
  expect(shown.runs.has("thread.next")).toBe(true);
  expect(shown.runs.has("thread.previous")).toBe(true);
  // A thread's own commands wait until the user stands in one.
  expect(shown.reference.has("thread.resolution.resolve")).toBe(false);

  // The walk's key stands the user on a thread open in the panel, where its own commands run.
  await page.keyboard.press("t");
  await expect(page.locator(PANEL_THREAD)).toBeFocused();
  shown = await surfacesNameWhatRuns();
  expect(shown.runs.has("thread.resolution.resolve")).toBe(true);
  expect(shown.reference.has("thread.resolution.resolve")).toBe(true);
  expect(shown.runs.has("thread.resolution.reopen")).toBe(false);

  // A second version gives the versions somewhere to go.
  await served.publish(2, NOTED_PAGE, "two");
  await waitForRevision(page, 2);
  shown = await surfacesNameWhatRuns();
  // Reached through Go-to (`g V`), so `?` runs it where no key of its own does.
  expect(shown.runsAny.has("version.open")).toBe(true);
  expect(shown.reference.has("panel.floating.versions.pick")).toBe(false);

  // With every thread resolved and a resolved one open, the reference still names only
  // what runs.
  const threads = await threadReading.call("threadIds", page);
  for (let i = 0; i < threads.length; i += 1) {
    await openPanelThread(page, threads[i]!);
    await page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)").click();
    await threadReading.waitFor("holdsOpenThreads", page, [threads.length - 1 - i]);
  }
  await (await openPanelThread(page, threads[0]!)).focus();
  shown = await surfacesNameWhatRuns();
  expect(shown.runs.has("thread.resolution.reopen")).toBe(true);
  expect(shown.reference.has("thread.resolution.reopen")).toBe(true);
  expect(shown.reference.has("thread.resolution.resolve")).toBe(false);
});
