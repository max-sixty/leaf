/** The press check over the floating panel's views: every control in Questions and
 *  every listed thread keeps its face while its gesture travels and takes the next
 *  press without swallowing it (`AGENTS.md`, "Responsiveness"). */
import fs from "node:fs";
import path from "node:path";
import type { Page, Route } from "playwright/test";
import type * as ThreadsInPanel from "../../../dev/leaf_dev/in_page/threads_in_panel.ts";
import type * as WidgetsPressedControls from "../../in_page/widgets_pressed_controls.ts";
import { expandResolvedThreads, openThreads } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import type { ServedPage, ServeFixture } from "../harness/serve.ts";
import { REPO_ROOT } from "../harness/session.ts";
import {
  evaluateProbe,
  panelSettled,
  panelView,
  rendered,
  roundTrip,
  waitUntilReady,
} from "../harness/waits.ts";
import { serveShipReview } from "../browser/navigation/helpers.ts";

const threadsInPanel = inPage<typeof ThreadsInPanel>(
  "dev/leaf_dev/in_page/threads_in_panel.js",
);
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
const PAGES = {
  // A single choice in Questions, and threads with Resolve, Reopen and reactions.
  "ship-review": {
    controls: ["Resolve thread", "Reopen", "👍"],
    gestures: ["action", "undo", "reopen"],
  },
  // A multiple choice with Done, and a suggestion's Accept.
  deck: {
    controls: ["Accept", "Done"],
    gestures: ["action", "undo"],
  },
  // A required draft's Edit.
  "command-hub": {
    controls: ["Edit"],
    gestures: ["undo"],
  },
} as const;

type PageName = keyof typeof PAGES;

async function serveCorpusPage(
  serve: ServeFixture,
  name: PageName,
): Promise<ServedPage> {
  if (name === "ship-review") {
    return serveShipReview(serve);
  }
  if (name === "deck") {
    const html = fs.readFileSync(
      path.join(REPO_ROOT, "examples", "developer", "deck.html"),
      "utf8",
    );
    return serve(html);
  }
  const base = path.join(REPO_ROOT, "tests", "fixtures", "pages", "command-hub");
  const html = fs.readFileSync(`${base}.html`, "utf8");
  const packages = JSON.parse(
    fs.readFileSync(`${base}.layer.json`, "utf8"),
  ) as string[];
  const data = JSON.parse(fs.readFileSync(`${base}.data.json`, "utf8")) as Record<
    string,
    unknown
  >;
  const served = await serve(html, {
    packages,
    reading: packages.includes("reading"),
    pageFilesDir: `${base}.page`,
  });
  for (const [source, value] of Object.entries(data)) {
    await served.setData(source, value);
  }
  return served;
}

async function openQuestionsByKeys(page: Page): Promise<void> {
  if (
    (await page.locator(".lf-floating-panel").getAttribute("data-lf-open")) !==
    "work-list"
  ) {
    await page.locator("body").focus();
    await page.keyboard.press("g");
    await page.keyboard.press("Shift+q");
  }
  await panelSettled(page, true, "work-list");
}

async function openListedThread(page: Page, key: string): Promise<void> {
  await threadsInPanel.call("choose", page);
  await openThreads(page);
  const row = page.locator(`${panelView("threads")} .lf-fp-thread[data-lf-key="${key}"]`);
  if ((await row.count()) === 0) {
    await expandResolvedThreads(page);
  }
  await row.click();
  await panelSettled(page, true, "thread");
}

interface ControlFace {
  readonly cursor: string;
  readonly disabled: boolean;
  readonly busy: boolean;
}

function sameFace(a: ControlFace | null, b: ControlFace | null): boolean {
  if (a === null || b === null) return a === b;
  return a.cursor === b.cursor && a.disabled === b.disabled && a.busy === b.busy;
}

type GestureEntry = readonly [string | undefined, string, boolean];

function gestureKey(entry: GestureEntry): string {
  return JSON.stringify(entry);
}

async function markControls(page: Page, within: string): Promise<string[]> {
  return page.evaluate(
    ([withinSel, controlSel]: readonly [string, string]) => {
      const holderOf = (element: Element | null): Element | null => {
        for (
          let at: Element | null = element;
          at;
          at =
            at.parentElement ??
            (at.getRootNode() instanceof ShadowRoot
              ? (at.getRootNode() as ShadowRoot).host
              : null)
        ) {
          if (withinSel && at.matches(withinSel)) return at;
          const entry = (at as HTMLElement).dataset?.["lfMarginFor"];
          if (entry) return holderOf(document.getElementById(entry));
        }
        return null;
      };
      const found: string[] = [];
      const walk = (root: Document | ShadowRoot | Element) => {
        for (const element of root.querySelectorAll("*")) {
          if (element.shadowRoot) walk(element.shadowRoot);
          delete (element as HTMLElement).dataset?.["lfPressCheck"];
          if (!element.matches(controlSel)) continue;
          const holder = holderOf(element);
          if (!holder) continue;
          if (
            (element as HTMLButtonElement).disabled ||
            element.getAttribute("aria-disabled") === "true"
          ) {
            continue;
          }
          if (!element.checkVisibility({ visibilityProperty: true })) continue;
          (element as HTMLElement).dataset["lfPressCheck"] = String(found.length);
          const words =
            element.getAttribute("aria-label") || (element.textContent ?? "").trim();
          found.push(`${holder.localName}#${holder.id} ${JSON.stringify(words)}`);
        }
      };
      walk(document.documentElement);
      return found;
    },
    [within, CONTROL] as const,
  );
}

async function readFaceAt(
  page: Page,
  point: readonly [number, number],
): Promise<ControlFace | null> {
  return page.evaluate(
    ([x, y, controlSel]: readonly [number, number, string]) => {
      let at = document.elementFromPoint(x, y);
      while (at?.shadowRoot) {
        const inner = at.shadowRoot.elementFromPoint(x, y);
        if (!inner || inner === at) break;
        at = inner;
      }
      let control: Element | null = at;
      while (control && !control.matches?.(controlSel)) {
        control =
          control.parentElement ??
          (control.getRootNode() instanceof ShadowRoot
            ? (control.getRootNode() as ShadowRoot).host
            : null);
      }
      if (!control || !at) return null;
      return {
        cursor: getComputedStyle(at).cursor,
        disabled:
          Boolean((control as HTMLButtonElement).disabled) ||
          control.getAttribute("aria-disabled") === "true",
        busy: control.getAttribute("aria-busy") === "true",
      };
    },
    [point[0], point[1], CONTROL] as const,
  );
}

async function isUnderPointer(
  page: Page,
  point: readonly [number, number],
  index: number,
): Promise<boolean> {
  return page.evaluate(
    ([x, y, idx, controlSel]: readonly [number, number, number, string]) => {
      let at = document.elementFromPoint(x, y);
      while (at?.shadowRoot) {
        const inner = at.shadowRoot.elementFromPoint(x, y);
        if (!inner || inner === at) break;
        at = inner;
      }
      let control: Element | null = at;
      while (control && !control.matches?.(controlSel)) {
        control =
          control.parentElement ??
          (control.getRootNode() instanceof ShadowRoot
            ? (control.getRootNode() as ShadowRoot).host
            : null);
      }
      return (control as HTMLElement | null)?.dataset?.["lfPressCheck"] === String(idx);
    },
    [point[0], point[1], index, CONTROL] as const,
  );
}

async function pressEachControl(
  page: Page,
  within: string,
  restore: () => Promise<void>,
): Promise<{
  readonly pressed: Set<string>;
  readonly sent: [string, string][];
  readonly failures: string[];
}> {
  const sent: [string, string][] = [];
  const failures: string[] = [];
  const pressedNames = new Set<string>();
  const unreachable = new Set<string>();
  const revealed = new Map<string, number>();
  let restored = false;

  while (true) {
    const found = await markControls(page, within);
    const nextRevealed = new Map<string, number>();
    for (const shown of found) {
      nextRevealed.set(shown, revealed.get(shown) ?? pressedNames.size);
    }
    revealed.clear();
    for (const [k, v] of nextRevealed) revealed.set(k, v);

    const names = found
      .map((name, index) => [index, name] as const)
      .filter(([, name]) => !pressedNames.has(name) && !unreachable.has(name))
      .sort((a, b) => (revealed.get(b[1]) ?? 0) - (revealed.get(a[1]) ?? 0));

    if (names.length === 0) {
      if (restored) break;
      await page.keyboard.press("Escape");
      await rendered(page);
      await restore();
      restored = true;
      unreachable.clear();
      continue;
    }

    const [index, name] = names[0]!;
    const control = page.locator(`[data-lf-press-check="${index}"]`);
    await control.evaluate((el) => el.scrollIntoView({ block: "nearest" }));
    await expect.poll(() => evaluateProbe<boolean>(page, "pageSettled")).toBe(true);
    const box = (await control.count()) > 0 ? await control.boundingBox() : null;
    const point: readonly [number, number] | null = box
      ? [box.x + box.width / 2, box.y + box.height / 2]
      : null;
    if (!point || !(await isUnderPointer(page, point, index))) {
      unreachable.add(name);
      continue;
    }

    pressedNames.add(name);
    restored = false;
    const held: Route[] = [];
    const disposable = await page.route("**/api/event", (route) => {
      held.push(route);
    });
    let changed = false;
    let face: ControlFace | null = null;
    let travelling: ControlFace | null = null;
    try {
      const before = await widgetsPressedControls.call("unresolvedGestures", page);
      const beforeKeys = new Set(before.map(gestureKey));
      face = await readFaceAt(page, point);
      await page.mouse.click(point[0], point[1]);
      await rendered(page);
      travelling = await readFaceAt(page, point);
      const after = await widgetsPressedControls.call("unresolvedGestures", page);

      // A press that left no control under the pointer leaves nothing to flicker.
      const added = after.filter((entry) => !beforeKeys.has(gestureKey(entry)));
      if (added.length > 0 && travelling !== null) {
        for (const [, kind] of added) sent.push([name, kind]);
        if (!sameFace(travelling, face)) {
          changed = true;
        } else if (
          added.length === 1 &&
          added[0]![2] === false &&
          (await isUnderPointer(page, point, index))
        ) {
          await page.mouse.click(point[0], point[1]);
          await rendered(page);
          const second = await widgetsPressedControls.call("unresolvedGestures", page);
          if (JSON.stringify(second) === JSON.stringify(after)) {
            failures.push(
              `${name}: a second press while the first travelled sent nothing`,
            );
          }
        }
      }
    } finally {
      for (const route of held.splice(0)) {
        await route.continue().catch(() => {});
      }
      if (!page.isClosed()) {
        await disposable.dispose().catch(() => {});
      }
    }

    await roundTrip(page);
    await rendered(page);
    // A face the answer keeps is the press's own result, such as the next thread a
    // Resolve moves on to; one it takes away again was a flicker.
    if (changed && !sameFace(travelling, await readFaceAt(page, point))) {
      failures.push(
        `${name}: ${JSON.stringify(face)} before the press, ${JSON.stringify(travelling)} while its gesture travelled`,
      );
    }
  }

  return { pressed: pressedNames, sent, failures };
}

for (const name of Object.keys(PAGES) as PageName[]) {
  test(`a pressed panel control keeps its face and takes the next press (${name})`, async ({
    serve,
    watchedBrowser,
  }) => {
    const served = await serveCorpusPage(serve, name);
    const page = await watchedBrowser.unwatched.newPage({
      viewport: { width: 1200, height: 900 },
    });
    try {
      await page.goto(served.url);
      const stateResponse = await page.request.get(
        new URL("/api/state", served.url).href,
      );
      try {
        const held = (await stateResponse.json()) as {
          reading: string;
          taken: number;
        };
        await waitUntilReady(page, held);
      } finally {
        await stateResponse.dispose();
      }
      await rendered(page);

      await openQuestionsByKeys(page);
      const owed = await page
        .locator(`${panelView("work-list")} .lf-fp-work-item`)
        .count();
      const first = await pressEachControl(page, VIEWS, () =>
        openQuestionsByKeys(page),
      );
      const pressed = new Set(first.pressed);
      const sent = [...first.sent];
      const failures = [...first.failures];

      await openThreads(page);
      if ((await page.locator(`${panelView("threads")} .lf-fp-settled`).count()) > 0) {
        await expandResolvedThreads(page);
      }
      const keys = await page
        .locator(`${panelView("threads")} .lf-fp-thread`)
        .evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset["lfKey"]!));
      const unsettled: string[] = [];
      for (const key of keys) {
        await openListedThread(page, key);
        const sweep = await pressEachControl(page, VIEWS, () =>
          openListedThread(page, key),
        );
        failures.push(...sweep.failures);
        for (const item of sweep.pressed) pressed.add(item);
        sent.push(...sweep.sent);
        if (!sweep.sent.some(([, kind]) => kind === "resolve" || kind === "reopen")) {
          unsettled.push(key);
        }
      }

      expect(failures, failures.join("\n")).toEqual([]);
      expect(owed, "Questions lists nothing on this page").toBeGreaterThan(0);
      expect(
        unsettled,
        `no settlement was checked for ${JSON.stringify(unsettled)} of ${JSON.stringify(keys)}`,
      ).toEqual([]);

      const { controls, gestures } = PAGES[name];
      const allNamed = new Set([...pressed, ...sent.map(([n]) => n)]);
      const unpressed = controls.filter(
        (label) => ![...allNamed].some((each) => each.endsWith(`"${label}"`)),
      );
      expect(
        unpressed,
        `the sweep pressed no ${JSON.stringify(unpressed)}`,
      ).toEqual([]);
      const sentKinds = new Set(sent.map(([, kind]) => kind));
      const unsent = gestures.filter((kind) => !sentKinds.has(kind));
      expect(
        unsent,
        `the sweep sent no ${JSON.stringify(unsent)} gesture`,
      ).toEqual([]);
    } finally {
      await page.close();
    }
  });
}
