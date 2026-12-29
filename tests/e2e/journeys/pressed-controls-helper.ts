import type { Page } from "playwright/test";
import type * as WidgetsPressedControls from "../../in_page/widgets_pressed_controls.ts";
import { expect } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import {
  evaluateProbe,
  holdRoutes,
  pastADoublePress,
  rendered,
  roundTrip,
} from "../harness/waits.ts";

const widgetsPressedControls = inPage<typeof WidgetsPressedControls>(
  "tests/in_page/widgets_pressed_controls.js",
);

// What a reader presses: a button, or a control that holds a choice.
const CONTROL =
  'button, [role="button"], [role="checkbox"], [role="radio"], [role="switch"], ' +
  '[role="option"], [role="tab"]';

/** Mark every visible, enabled control inside `within` (or a margin entry drawn for one),
 *  shadow trees included, returning `<tag>#<id> "<words>"` per index. */
const markControls = (page: Page, within: string): Promise<string[]> =>
  page.evaluate(
    ([selector, controls]) => {
      const holderOf = (element: Element | null): Element | null => {
        for (
          let at: Element | null = element;
          at;
          at =
            at.parentElement ??
            ((at.getRootNode() as ShadowRoot).host as Element | undefined) ??
            null
        ) {
          if (at.matches(selector)) return at;
          const entry = (at as HTMLElement).dataset?.["lfMarginFor"];
          if (entry) return holderOf(document.getElementById(entry));
        }
        return null;
      };
      const found: string[] = [];
      const walk = (root: ParentNode) => {
        for (const element of root.querySelectorAll<HTMLElement>("*")) {
          if (element.shadowRoot) walk(element.shadowRoot);
          delete element.dataset?.["lfPressCheck"];
          if (!element.matches(controls)) continue;
          const holder = holderOf(element);
          if (!holder) continue;
          if (element.matches(":disabled, [aria-disabled=true]")) continue;
          if (!element.checkVisibility({ visibilityProperty: true })) continue;
          element.dataset["lfPressCheck"] = String(found.length);
          const words =
            element.getAttribute("aria-label") || element.textContent.trim();
          found.push(`${holder.localName}#${holder.id} ${JSON.stringify(words)}`);
        }
      };
      walk(document.documentElement);
      return found;
    },
    [within, CONTROL] as const,
  );

/** The control under the pointer (through shadow roots), its mark, and its computed face. */
const controlAt = (page: Page, point: readonly [number, number]) =>
  page.evaluate(
    ([x, y, controls]) => {
      let at: Element | null = document.elementFromPoint(x, y);
      while (at?.shadowRoot) {
        const inner: Element | null = at.shadowRoot.elementFromPoint(x, y);
        if (!inner || inner === at) break;
        at = inner;
      }
      let control: Element | null = at;
      while (control && !control.matches?.(controls)) {
        control =
          control.parentElement ??
          ((control.getRootNode() as ShadowRoot).host as Element | undefined) ??
          null;
      }
      if (!at || !control) return null;
      const htmlControl = control as HTMLElement & { disabled?: boolean };
      const face = [
        getComputedStyle(at).cursor,
        htmlControl.disabled || control.getAttribute("aria-disabled") === "true"
          ? "disabled"
          : "enabled",
        control.getAttribute("aria-busy") === "true" ? "busy" : "idle",
      ].join(" ");
      return { mark: htmlControl.dataset["lfPressCheck"], face };
    },
    [...point, CONTROL] as const,
  );

export async function pressEachControl(
  page: Page,
  within: string,
  restore?: () => Promise<unknown>,
) {
  const pressed = new Set<string>();
  const unreachable = new Set<string>();
  const sent: { name: string; kind: string }[] = [];
  const failures: string[] = [];
  let revealed = new Map<string, number>();
  let restored = false;

  while (true) {
    const found = await markControls(page, within);
    revealed = new Map(found.map((name) => [name, revealed.get(name) ?? pressed.size]));
    const next = found
      .map((name, index) => ({ name, index }))
      .filter(({ name }) => !pressed.has(name) && !unreachable.has(name))
      .sort((a, b) => revealed.get(b.name)! - revealed.get(a.name)!)[0];
    if (!next) {
      if (restored) return { pressed, sent, failures };
      await page.keyboard.press("Escape");
      await rendered(page);
      await restore?.();
      restored = true;
      unreachable.clear();
      continue;
    }

    const mark = String(next.index);
    const control = page.locator(`[data-lf-press-check="${mark}"]`);
    await control.evaluate((el) => el.scrollIntoView({ block: "nearest" }));
    await expect.poll(() => evaluateProbe<boolean>(page, "pageSettled")).toBe(true);
    const box = (await control.count()) > 0 ? await control.boundingBox() : null;
    const point = box
      ? ([box.x + box.width / 2, box.y + box.height / 2] as const)
      : null;
    const before = point && (await controlAt(page, point));
    if (!point || before?.mark !== mark) {
      unreachable.add(next.name);
      continue;
    }

    pressed.add(next.name);
    restored = false;
    const gestures = async () =>
      (await widgetsPressedControls.call("unresolvedGestures", page)).map((entry) =>
        JSON.stringify(entry),
      );
    let flicker: string | null = null;
    let quiet = false;
    await holdRoutes(page, "**/api/event", async () => {
      const standing = await gestures();
      await page.mouse.click(...point);
      await rendered(page);
      const travelling = await controlAt(page, point);
      const after = await gestures();
      const added = after
        .filter((entry) => !standing.includes(entry))
        .map((entry) => JSON.parse(entry) as [string, string, boolean]);
      if (added.length === 0 || !travelling) return;
      sent.push(...added.map(([, kind]) => ({ name: next.name, kind })));
      if (travelling.face !== before.face) {
        flicker = travelling.face;
        return;
      }
      // Same control still standing for a single non-unsent gesture must take a second press.
      if (travelling.mark !== mark || added.length > 1 || added[0]![2]) return;
      await pastADoublePress(page);
      await page.mouse.click(...point);
      await rendered(page);
      quiet = String(await gestures()) === String(after);
    });
    await roundTrip(page);
    await rendered(page);
    // One that sends, such as Done, has nothing left to send on a second press.
    if (quiet) {
      await holdRoutes(page, "**/api/event", async () => {
        await page.mouse.click(...point);
        await rendered(page);
        if ((await gestures()).length > 0)
          failures.push(
            `${next.name}: a second press while the first travelled sent nothing`,
          );
      });
      await roundTrip(page);
    }
    if (flicker !== null && (await controlAt(page, point))?.face !== flicker) {
      failures.push(
        `${next.name}: ${before.face} before the press, ${String(flicker)} while its gesture travelled`,
      );
    }
  }
}
