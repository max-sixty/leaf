/** Names hand-written code spells out stay the ones the other runtime spells.
 *
 * Runtime modules read what they can from the kernel registry itself
 * (`runtime/state/kernel-facts.js`), but a stylesheet's selector, the inline prepaint, a
 * package's own module (`references/extending-leaf.md`), a render check's probe and
 * the markup Python writes can only spell a name out. Each test here holds those spellings to their other
 * side:
 *
 * - each `$marks` attribute is still spelled somewhere, and no source spells another
 *   `data-lf-` name formed from its fact's name, which is what a renamed attribute
 *   leaves behind;
 * - each `data-lf-` attribute Python writes into a page or reads off one is one the
 *   browser spells too, so renaming it on either side alone fails here. A name two
 *   browser sources read, such as the served script's `data-lf-layer`, still passes
 *   while one of them keeps it: the check knows names, not which reader needs one;
 * - each stylesheet selector on a page-wide allocation names a value `$authored`
 *   declares. The runtime's readers of those values are typed by the same table
 *   (`AuthoredAllocations`, build/browser/contract-types.mjs);
 * - the phrasing content a suggestion slot's block test spells out is
 *   `$passages.phrasing`, which the runtime reads;
 * - the boxes whose marks stand at a control's gap (`element-marks.css`) are the
 *   presses the runtime's gestures read (`PRESSES`, dom/control-selectors.js), and the
 *   pane bodies that keep their own size (`elements.css`) are what the runtime reads as
 *   drawing (`DRAWING_TAGS`, lib/shown-box.js). */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const root = fileURLToPath(new URL("../", import.meta.url));
// The `data-lf-` names Python writes only for itself: the export's fallback style
// hides a page until its bootstrap replaces the document, the inlined annotation
// sheet is named for the suite to find, and a static export's CSS reads what a script
// would have shown it from the marks its drawing writes (`static-export.js`).
const PYTHON_ONLY = new Set([
  "data-lf-export-pending",
  "data-lf-annotation-theme",
  "data-lf-defined",
  "data-lf-highlight",
]);

const registry = JSON.parse(
  await readFile(
    new URL("browser/runtime/kernel-registry.json", `file://${root}`),
    "utf8",
  ),
);

const tracked = (...patterns) =>
  execFileSync("git", ["ls-files", ...patterns], { cwd: root, encoding: "utf8" })
    .split("\n")
    .filter((file) => file && !file.includes("/vendor/"));
const python = tracked("src/*.py", "src/*.js");
const browser = tracked(
  "browser/*.css",
  "browser/*.js",
  "packages/*.css",
  "packages/*.js",
);

// Each `data-lf-` name the files spell, as markup or a selector writes it or as an
// element's `dataset` reads it, with the files that spell it.
async function spelledNames(files) {
  const spelled = new Map();
  const add = (name, file) => spelled.set(name, [...(spelled.get(name) ?? []), file]);
  for (const file of files) {
    const text = await readFile(`${root}${file}`, "utf8");
    for (const [name] of text.matchAll(/data-lf-[a-z0-9]+(?:-[a-z0-9]+)*/g))
      add(name, file);
    for (const [, key] of text.matchAll(/\bdataset\??\.(lf[A-Z][A-Za-z0-9]*)/g))
      add(
        `data-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`,
        file,
      );
  }
  return spelled;
}

test("hand-written sources spell each mark as `$marks` paints it", async () => {
  const { description: _, ...marks } = registry.$marks;
  const spelled = await spelledNames([...python, ...browser]);
  for (const [key, { attribute }] of Object.entries(marks)) {
    assert.ok(
      spelled.has(attribute),
      `no stylesheet or module spells ${key}'s ${attribute}`,
    );
    const stale = `data-lf-${key}`;
    if (stale !== attribute)
      assert.ok(
        !spelled.has(stale),
        `${spelled.get(stale)} spell ${stale}, but $marks paints ${key} as ${attribute}`,
      );
  }
});

test("the browser spells each `data-lf-` attribute Python spells", async () => {
  const browserNames = await spelledNames(browser);
  const unread = [...(await spelledNames(python))].filter(
    ([name]) => !browserNames.has(name) && !PYTHON_ONLY.has(name),
  );
  assert.deepEqual(
    unread.map(([name, files]) => `${name} (${[...new Set(files)].join(", ")})`),
    [],
    "no browser source spells these",
  );
  for (const name of PYTHON_ONLY)
    assert.ok(!browserNames.has(name), `the browser reads ${name}; drop it here`);
});

test("a suggestion slot's phrasing content is the kernel's", async () => {
  const sheet = await readFile(`${root}browser/elements.css`, "utf8");
  const [, spelled] =
    sheet.match(
      /> :is\(lf-old, lf-new\)\s*> :not\(([^)]*?):where\(\[data-lf-inline\]\)/,
    ) ?? [];
  assert.ok(spelled, "elements.css no longer asks whether a slot holds block content");
  assert.deepEqual(
    spelled
      .split(",")
      .map((tag) => tag.trim())
      .filter(Boolean),
    registry.$passages.phrasing,
  );
});

// A selector as both runtimes compare it: one quote style, no spaces.
const selectorKey = (selector) => selector.replaceAll("'", '"').replaceAll(" ", "");

test("the boxes whose marks stand at a control's gap are the runtime's presses", async () => {
  const { PRESSES } = await import(`${root}browser/runtime/dom/control-selectors.js`);
  const sheet = await readFile(
    `${root}browser/styles/components/element-marks.css`,
    "utf8",
  );
  const [, list] =
    sheet.match(
      /((?::where\(.*\),?\s*)+)\{\s*--lf-band-gap: var\(--lf-flush-at, var\(--lf-ring-at, var\(--lf-focus-ring-gap\)\)\);/,
    ) ?? [];
  assert.ok(list, "element-marks.css no longer lists the boxes at a control's gap");
  const spelled = [...list.matchAll(/:where\((.*)\)/g)].map(([, member]) => member);
  assert.deepEqual(
    spelled.map(selectorKey).sort(),
    PRESSES.split(",").map(selectorKey).sort(),
  );
});

test("the pane bodies that keep their own size are the runtime's drawings", async () => {
  // Read from the source, since the module measures boxes as it loads.
  const module = await readFile(`${root}browser/runtime/lib/shown-box.ts`, "utf8");
  const [, tags] = module.match(/export const DRAWING_TAGS = \[([^\]]*)\]/) ?? [];
  assert.ok(tags, "lib/shown-box.ts no longer lists DRAWING_TAGS");
  const sheet = await readFile(`${root}browser/elements.css`, "utf8");
  const [, spelled] =
    sheet.match(
      /\[data-lf-reading-role="pane"\]\)\s*> :is\(([^)]*)\) \{\s*container-type: revert-layer;/,
    ) ?? [];
  assert.ok(
    spelled,
    "elements.css no longer lists the pane bodies that keep their size",
  );
  assert.deepEqual(
    spelled.split(",").map((tag) => tag.trim()),
    [...tags.matchAll(/"([^"]+)"/g)].map(([, tag]) => tag),
  );
});

test("focusBox mirrors build/styles.mjs PAGE_CONTROL for native choice labels", async () => {
  const styles = await readFile(`${root}build/styles.mjs`, "utf8");
  const focusBoxSource = await readFile(
    `${root}browser/runtime/dom/focus-box.ts`,
    "utf8",
  );
  const [, stylesControl] = styles.match(/const PAGE_CONTROL = "([^"]+)";/) ?? [];
  const [, excluded] =
    focusBoxSource.match(/const PAGE_CONTROL_EXCLUDED = \[([\s\S]*?)\] as const;/) ??
    [];
  assert.ok(stylesControl, "build/styles.mjs no longer declares PAGE_CONTROL");
  assert.ok(excluded, "dom/focus-box.ts no longer declares PAGE_CONTROL_EXCLUDED");
  const parts = [...excluded.matchAll(/"([^"]+)"/g)].map(([, part]) => part);
  assert.equal(`:not(${parts.join(", ")})`, stylesControl);
});

test("stylesheets select only the allocation values `$authored` declares", async () => {
  const { allocations } = registry.$authored;
  const sheets = browser.filter((file) => file.endsWith(".css"));
  const selected = [];
  for (const file of sheets) {
    const text = await readFile(`${root}${file}`, "utf8");
    for (const [attr, values] of Object.entries(allocations))
      for (const [, value] of text.matchAll(
        new RegExp(`\\[${attr}\\s*[~|^$*]?=\\s*"?([^"\\]]*)"?\\s*\\]`, "g"),
      )) {
        selected.push(attr);
        assert.ok(
          values.includes(value),
          `${file} selects ${attr}="${value}", which $authored doesn't declare`,
        );
      }
  }
  assert.ok(selected.length, "no stylesheet selects a page-wide allocation");
});
