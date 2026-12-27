/** The press check over the floating panel's views: every control in Questions and
 *  every listed thread keeps its face while its gesture travels and takes the next
 *  press without swallowing it (`AGENTS.md`, "Responsiveness"). */
import type { Page } from "playwright/test";
import type * as WidgetsPressedControls from "../../in_page/widgets_pressed_controls.ts";
import { serveShipReview } from "../browser/navigation/helpers.ts";
import {
  expandResolvedThreads,
  openPanelThread,
  openQuestions,
  openThreads,
} from "../harness/actions.ts";
import { serveExample } from "../harness/examples.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import type { ServeFixture } from "../harness/serve.ts";
import {
  evaluateProbe,
  holdRoutes,
  panelView,
  rendered,
  roundTrip,
  waitUntilReady,
} from "../harness/waits.ts";

const widgetsPressedControls = inPage<typeof WidgetsPressedControls>(
  "tests/in_page/widgets_pressed_controls.js",
);

// What a reader presses: a button, or a control that holds a choice.
const CONTROL =
  'button, [role="button"], [role="checkbox"], [role="radio"], [role="switch"], ' +
  '[role="option"], [role="tab"]';

// A view of the panel and the actions on what it shows, such as a thread's Resolve,
// but not the way out of it, its tabs, or the panel's own row.
const VIEWS = ".lf-fp-view, .lf-fp-aux";

// The pages whose questions and threads reach each kind of panel control, with the
// controls by name and the gestures whose press each page's sweep must read.
const PAGES = [
  // A single choice in Questions, and threads with Resolve, Reopen and reactions.
  {
    name: "ship-review",
    open: serveShipReview,
    controls: ["Resolve thread", "Reopen", "👍"],
    gestures: ["action", "undo", "reopen"],
  },
  // A multiple choice with Done, and a suggestion's Accept.
  {
    name: "deck",
    open: (serve: ServeFixture) => serveExample(serve, "developer/deck"),
    controls: ["Accept", "Done"],
    gestures: ["action", "undo"],
  },
  // A required draft's Edit.
  {
    name: "command-hub",
    open: (serve: ServeFixture) =>
      serveExample(serve, "../tests/fixtures/pages/command-hub"),
    controls: ["Edit"],
    gestures: ["undo"],
  },
];

/** Mark every visible, enabled control in the panel's views, shadow trees included, by
 *  its index in the names returned: its view and its words. */
const markControls = (page: Page): Promise<string[]> =>
  page.evaluate(
    ([views, controls]) => {
      const found: string[] = [];
      const walk = (root: ParentNode, view: Element | null) => {
        for (const element of root.querySelectorAll<HTMLElement>("*")) {
          const holder = view ?? element.closest(views);
          if (element.shadowRoot) walk(element.shadowRoot, holder);
          delete element.dataset?.["lfPressCheck"];
          if (
            !holder ||
            !element.matches(controls) ||
            element.matches(":disabled, [aria-disabled=true]") ||
            !element.checkVisibility({ visibilityProperty: true })
          )
            continue;
          element.dataset["lfPressCheck"] = String(found.length);
          const words =
            element.getAttribute("aria-label") || element.textContent.trim();
          found.push(`${holder.localName}#${holder.id} ${JSON.stringify(words)}`);
        }
      };
      walk(document, null);
      return found;
    },
    [VIEWS, CONTROL] as const,
  );

/** The control under the pointer, by its mark, and the face a reader sees there: the
 *  cursor, and whether the control says it is unavailable or waiting. */
const controlAt = (page: Page, point: readonly [number, number]) =>
  page.evaluate(
    ([x, y, controls]) => {
      let at = document.elementFromPoint(x, y);
      let control = at?.closest<HTMLElement>(controls);
      while (at?.shadowRoot) {
        const inner: Element | null = at.shadowRoot.elementFromPoint(x, y);
        if (!inner || inner === at) break;
        at = inner;
        control = at.closest<HTMLElement>(controls) ?? control;
      }
      if (!at || !control) return null;
      const face = [
        getComputedStyle(at).cursor,
        control.matches(":disabled, [aria-disabled=true]") ? "disabled" : "enabled",
        control.getAttribute("aria-busy") === "true" ? "busy" : "idle",
      ].join(" ");
      return { mark: control.dataset["lfPressCheck"], face };
    },
    [...point, CONTROL] as const,
  );

/** Press each control in the panel's views with its gesture held, reading the controls
 *  again after each press and taking those it revealed first, such as the Undo in
 *  Accept's seat. Once none is left, Escape closes what the last press opened and
 *  `restore` brings back what a press took away; the sweep ends when that brings back
 *  nothing to press. */
async function pressEachControl(page: Page, restore: () => Promise<unknown>) {
  const pressed = new Set<string>();
  const unreachable = new Set<string>();
  const sent: { name: string; kind: string }[] = [];
  const failures: string[] = [];
  let revealed = new Map<string, number>();
  let restored = false;
  while (true) {
    const found = await markControls(page);
    revealed = new Map(found.map((name) => [name, revealed.get(name) ?? pressed.size]));
    const [name] = found
      .filter((each) => !pressed.has(each) && !unreachable.has(each))
      .sort((a, b) => revealed.get(b)! - revealed.get(a)!);
    if (name === undefined) {
      if (restored) return { pressed, sent, failures };
      await page.keyboard.press("Escape");
      await rendered(page);
      await restore();
      restored = true;
      unreachable.clear();
      continue;
    }
    // Playwright's own scroll would wait out a control that is leaving.
    const mark = String(found.indexOf(name));
    const control = page.locator(`[data-lf-press-check="${mark}"]`);
    await control.evaluate((el) => el.scrollIntoView({ block: "nearest" }));
    await expect.poll(() => evaluateProbe<boolean>(page, "pageSettled")).toBe(true);
    const box = (await control.count()) > 0 ? await control.boundingBox() : null;
    const point = [
      (box?.x ?? 0) + (box?.width ?? 0) / 2,
      (box?.y ?? 0) + (box?.height ?? 0) / 2,
    ] as const;
    const before = box && (await controlAt(page, point));
    if (before?.mark !== mark) {
      unreachable.add(name);
      continue;
    }
    pressed.add(name);
    restored = false;

    const gestures = async () =>
      (await widgetsPressedControls.call("unresolvedGestures", page)).map((entry) =>
        JSON.stringify(entry),
      );
    let flicker: string | null = null;
    await holdRoutes(page, "**/api/event", async () => {
      const standing = await gestures();
      await page.mouse.click(...point);
      await rendered(page);
      const travelling = await controlAt(page, point);
      const after = await gestures();
      const added = after
        .filter((entry) => !standing.includes(entry))
        .map((entry) => JSON.parse(entry) as [string, string, boolean]);
      // A press that left no control under the pointer leaves nothing to flicker.
      if (added.length === 0 || !travelling) return;
      sent.push(...added.map(([, kind]) => ({ name, kind })));
      if (travelling.face !== before.face) {
        flicker = travelling.face;
        return;
      }
      // A control the press replaced may rightly send nothing. Nor does Leaf take a
      // gesture back while another that the same press sent is travelling.
      if (travelling.mark !== mark || added.length > 1 || added[0]![2]) return;
      await page.mouse.click(...point);
      await rendered(page);
      if (String(await gestures()) === String(after))
        failures.push(`${name}: a second press while the first travelled sent nothing`);
    });
    await roundTrip(page);
    await rendered(page);
    // A face the answer keeps is the press's own result, such as the next thread a
    // Resolve moves on to; one it takes away again was a flicker.
    if (flicker !== null && (await controlAt(page, point))?.face !== flicker)
      failures.push(
        `${name}: ${before.face} before the press, ${String(flicker)} while its gesture travelled`,
      );
  }
}

for (const { name, open, controls, gestures } of PAGES) {
  test(`a pressed panel control keeps its face and takes the next press (${name})`, async ({
    serve,
    watchedBrowser,
  }) => {
    const served = await open(serve);
    const page = await watchedBrowser.unwatched.newPage({
      viewport: { width: 1200, height: 900 },
    });
    try {
      await page.goto(served.url);
      await waitUntilReady(page);
      const questions = await openQuestions(page);
      expect(await questions.locator(".lf-fp-work-item").count()).toBeGreaterThan(0);
      const { pressed, sent, failures } = await pressEachControl(page, () =>
        openQuestions(page),
      );

      await openThreads(page);
      const threads = page.locator(panelView("threads"));
      if ((await threads.locator(".lf-fp-settled").count()) > 0)
        await expandResolvedThreads(page);
      const keys = await threads
        .locator(".lf-fp-thread")
        .evaluateAll((rows) =>
          rows.map((row) => (row as HTMLElement).dataset["lfKey"]!),
        );
      for (const key of keys) {
        await openPanelThread(page, key);
        const sweep = await pressEachControl(page, () => openPanelThread(page, key));
        for (const each of sweep.pressed) pressed.add(each);
        sent.push(...sweep.sent);
        failures.push(...sweep.failures);
        if (!sweep.sent.some(({ kind }) => kind === "resolve" || kind === "reopen"))
          failures.push(`no settlement was checked for thread ${key}`);
      }

      expect(failures).toEqual([]);
      const words = [...pressed].map((each) => each.slice(each.indexOf(" ") + 1));
      expect(words).toEqual(
        expect.arrayContaining(controls.map((label) => JSON.stringify(label))),
      );
      expect(sent.map(({ kind }) => kind)).toEqual(expect.arrayContaining(gestures));
    } finally {
      await page.close();
    }
  });
}
