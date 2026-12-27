/** A pressed control keeps its face while its gesture travels, and takes the next press.
 *
 *  Enforces root `AGENTS.md` ("Responsiveness"): a gesture draws its own result in the
 *  task that handles it, without flickering to a busy cursor or disabled face for one
 *  round trip, and without swallowing a second press in that window. Presses every
 *  control in every bundled package's worked examples with `/api/event` held. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import type * as WidgetsPressedControls from "../../in_page/widgets_pressed_controls.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage } from "../harness/serve.ts";
import { REPO_ROOT } from "../harness/session.ts";
import {
  evaluateProbe,
  holdRoutes,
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

// Controls no worked example shows, by package directory: a `multiple` group's Done.
const STATES: Readonly<Record<string, string>> = {
  default: `<lf-group id="pressed-question" label="Which speedups?">
<lf-options id="pressed-many" multiple>
  <lf-option id="pressed-first" label="Cache the parsed config"><strong>Cache the parsed config</strong></lf-option>
  <lf-option id="pressed-second" label="Parse it lazily"><strong>Parse it lazily</strong></lf-option>
</lf-options></lf-group>`,
};

// What a worked example names and leaves to the page it is copied into: the diff a call diff is about.
const BESIDE: Readonly<Record<string, string>> = {
  diff: `<lf-diff id="request-patch"><pre>
diff --git a/request.js b/request.js
--- a/request.js
+++ b/request.js
@@ -1 +1 @@
-send(once);
+send(twice);
</pre></lf-diff>`,
};

// Packages whose worked examples show no pressable control, so losing controls elsewhere fails.
const UNPRESSABLE = new Set([
  "diagram",
  "file-tree",
  "inbox",
  "monitoring",
  "motion",
  "work",
]);

// Widgets whose presses could flicker, which the sweep must reach sending.
const REACHED = new Set(["lf-playground", "lf-options", "lf-suggestion"]);

// A 1200x750 solid #ddd stand-in PNG for example `/media/*` references.
const BLANK_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAABLAAAALuAQMAAACEu30xAAAAA1BMVEXd3d3u346CAAAAhElEQVR4" +
    "2u3BAQEAAACCIP+vbkhAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
    "AAAAAAAAAAAAAMCjAbpxAAH3nhEVAAAAAElFTkSuQmCC",
  "base64",
);

const BUNDLED_PACKAGES: readonly { readonly name: string; readonly dir: string }[] = [
  { name: "browser", dir: path.join(REPO_ROOT, "browser") },
  ...fs
    .readdirSync(path.join(REPO_ROOT, "packages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({
      name: entry.name,
      dir: path.join(REPO_ROOT, "packages", entry.name),
    }))
    .sort((a, b) => a.name.localeCompare(b.name)),
];

function ownRegistry(pkgDir: string): Record<string, { example?: string }> {
  const registryPath = path.join(pkgDir, "registry.json");
  if (!fs.existsSync(registryPath)) return {};
  const raw = JSON.parse(fs.readFileSync(registryPath, "utf8")) as Record<
    string,
    { example?: string }
  >;
  return Object.fromEntries(
    Object.entries(raw).filter(([tag]) => tag.startsWith("lf-")),
  );
}

function examplePages(
  pkgName: string,
  registry: Record<string, { example?: string }>,
): string[] {
  const groups: string[][] = [];
  let ids = new Set<string>();
  for (const entry of Object.values(registry)) {
    if (entry.example === undefined) continue;
    const own = new Set(
      [...entry.example.matchAll(/\sid=["']?([\w-]+)/g)].map((m) => m[1]!),
    );
    const collides = [...own].some((id) => ids.has(id));
    if (groups.length === 0 || collides) {
      groups.push([]);
      ids = new Set();
    }
    groups.at(-1)!.push(entry.example);
    for (const id of own) ids.add(id);
  }
  const beside = BESIDE[pkgName];
  if (groups.length > 0 && beside) groups.at(-1)!.push(beside);
  const state = STATES[pkgName];
  if (state) groups.push([state]);
  return groups.map((examples) => examples.join("\n"));
}

async function pastADoublePress(page: Page): Promise<void> {
  const at = await page.evaluate(() => performance.now());
  const h = await page.waitForFunction((t: number) => performance.now() - t > 700, at);
  await h.dispose();
}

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
          if (selector && at.matches(selector)) return at;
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

async function pressEachControl(page: Page, within: string) {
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
      if (String(await gestures()) === String(after)) {
        failures.push(
          `${next.name}: a second press while the first travelled sent nothing`,
        );
      }
    });
    await roundTrip(page);
    await rendered(page);
    if (flicker !== null && (await controlAt(page, point))?.face !== flicker) {
      failures.push(
        `${next.name}: ${before.face} before the press, ${String(flicker)} while its gesture travelled`,
      );
    }
  }
}

for (const pkg of BUNDLED_PACKAGES) {
  test(`a pressed control keeps its face and takes the next press (${pkg.name})`, async ({
    serve,
    watchedBrowser,
  }) => {
    const registry = ownRegistry(pkg.dir);
    const tags = Object.keys(registry);
    const failures: string[] = [];
    const pressed = new Set<string>();
    const reached = new Set<string>();

    for (const body of examplePages(pkg.name, registry)) {
      const media = Object.fromEntries(
        [...new Set(body.match(/\/media\/[\w.-]+/g) ?? [])].map((ref) => [
          ref.slice(1),
          BLANK_PNG,
        ]),
      );
      const served = await serve(
        leafPage("Worked examples", `<h1>Worked examples</h1>${body}`),
        {
          packages: pkg.name === "browser" ? [] : [pkg.name],
          files: media,
          reading: false,
        },
      );
      const page = await watchedBrowser.unwatched.newPage({
        viewport: { width: 1200, height: 900 },
      });
      try {
        await page.goto(served.baseUrl);
        await waitUntilReady(page);
        await rendered(page);
        const sweep = await pressEachControl(page, tags.join(", "));
        for (const name of sweep.pressed) pressed.add(name);
        for (const { name } of sweep.sent) reached.add(name.split("#")[0]!);
        failures.push(...sweep.failures);
      } finally {
        await page.close();
      }
    }

    const expectNone = tags.length === 0 || UNPRESSABLE.has(pkg.name);
    expect(pressed.size > 0, JSON.stringify([...pressed].sort())).toBe(!expectNone);
    for (const tag of tags) {
      if (REACHED.has(tag)) {
        expect(reached.has(tag), `expected sweep to send a gesture from ${tag}`).toBe(
          true,
        );
      }
    }
    expect(failures).toEqual([]);
  });
}
