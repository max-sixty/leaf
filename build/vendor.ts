/**
 * The third-party bundles Leaf ships outside the browser framework, plus the server's
 * tree-shaken vendor bundles under `server/vendor/`.
 *
 * Nothing builds them at install time, so they are tracked. The files under
 * `browser/vendor/` and each package's own `vendor/` are page payload:
 * the serving Leaf serves them to a page and a user's browser runs them. A
 * vendored library is payload of the package whose widget draws with it, not of the
 * layer: Pele and Pierre reach a page only when it selects `diagram` or `diff`.
 * `server/vendor/` holds tree-shaken ESM bundles (`effect.js` and any namespace-imported
 * server dependency such as `parse5.js`), an alias of `effect.js` for each Effect module
 * imported by its own address (`effect-Schema.cjs`), a `tsconfig.json` mapping bare specifiers to
 * them for Bun's `--tsconfig-override`, and each bundle's `.LICENSES.txt`, so installed
 * Leaf runs `server/*.ts` with no `node_modules`.
 *
 * Each row of `bundles` bundles only what its consumer needs, from the installed
 * packages and the registry's declarations; a directory under `build/entries/` named
 * after a row holds that row's inputs. Every version a bundle carries is the one
 * `pnpm-lock.yaml` resolved: `package.json` names each package an entry imports, and
 * the lock settles the rest of the closure. An upstream module a bundle adapts is
 * edited as esbuild loads it, through `adapt`: each edit replaces text that must
 * occur exactly as often as stated. Text that changed, or an adaptation whose module the bundle
 * no longer loads, fails the build, so an upgrade rechecks each one. `node_modules` is
 * never written.
 *
 * Every browser output passes through `build/browser/shipped.ts`: it refuses a module an
 * export cannot load, and each bundle's `<name>.LICENSES.txt` states the packages that
 * reached it. `build/browser/build.ts` writes and checks these outputs with its own.
 */
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { isBuiltin } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { BuildOptions, Plugin } from "esbuild";
import {
  SERVER_VENDOR_CONFIG,
  SERVER_VENDOR_DIR,
  SYNTAX_LANGUAGES,
} from "./dependency-outputs.mjs";
import { build } from "./esbuild.ts";
import { bundledPackages, checkModule, licenseNotices } from "./browser/shipped.ts";

type Edit = readonly [original: string, replacement: string, count?: number];

export interface Adaptation {
  readonly file: RegExp;
  readonly edits: readonly Edit[];
}

interface BundleSpec extends Omit<BuildOptions, "entryPoints" | "metafile" | "write"> {
  readonly out: string;
  readonly entryPoints: string[] | Record<string, string>;
  readonly adapt?: readonly Adaptation[];
  readonly inlined?: readonly string[];
  readonly notice?: string;
  readonly licenses?: Readonly<Record<string, string>>;
}

interface BrowserRegistryFile {
  readonly $languages: { readonly names: readonly string[] };
  readonly $series: { readonly steps: number };
}

interface ShikiGrammar {
  readonly name: string;
  readonly aliases?: readonly string[];
}

const root = fileURLToPath(new URL("../", import.meta.url));
const assets = "browser";
const packageVendor = (name: string) => `packages/${name}/vendor`;
const input = (file: string) => path.join(root, "build", file);

/** The installed version of a package, which is the one the lock resolved. */
const version = (name: string): string =>
  (
    JSON.parse(
      readFileSync(path.join(root, "node_modules", name, "package.json"), "utf8"),
    ) as { version: string }
  ).version;

/** The registry's language names, the vocabulary `page check` accepts. */
const registry = (): BrowserRegistryFile =>
  JSON.parse(
    readFileSync(path.join(root, assets, "registry.json"), "utf8"),
  ) as BrowserRegistryFile;
const languages = (): readonly string[] => registry().$languages.names;
const seriesColors = (): string[] =>
  Array.from(
    { length: registry().$series.steps },
    (_, i) => `var(--lf-series-${i + 1})`,
  );

/**
 * One adaptation's edits, applied to its module's `source`. Each is the text to replace,
 * what stands in its place, and how often the module must hold it, once unless stated.
 */
export function applyEdits(source: string, { file, edits }: Adaptation): string {
  for (const [original, replacement, count = 1] of edits) {
    if (source.split(original).length - 1 !== count)
      throw new Error(`${file} no longer holds ${count} of: ${original}`);
    source = source.replaceAll(original, () => replacement);
  }
  return source;
}

/**
 * An esbuild plugin editing upstream modules as they load. Each adaptation names
 * the modules it edits by path, one adaptation to a module; one that edits nothing in
 * a build fails it. An edited module loads as the build's `loader` option says for its
 * extension, as a stylesheet bundled as text does.
 */
export function adapt(adaptations: readonly Adaptation[]): Plugin {
  const used = new Set<Adaptation>();
  return {
    name: "leaf-adapt",
    setup(builder) {
      for (const adaptation of adaptations)
        builder.onLoad({ filter: adaptation.file }, async ({ path: at }) => {
          used.add(adaptation);
          const loader = builder.initialOptions.loader?.[path.extname(at)];
          return {
            contents: applyEdits(await readFile(at, "utf8"), adaptation),
            resolveDir: path.dirname(at),
            // esbuild reads what a plugin returns as JavaScript unless told otherwise.
            ...(loader !== undefined ? { loader } : {}),
          };
        });
      builder.onEnd((result) => {
        if (result.errors.length) return;
        for (const adaptation of adaptations)
          if (!used.has(adaptation))
            throw new Error(`no module matches adaptation ${adaptation.file}`);
      });
    },
  };
}

/**
 * Takes each Effect module that the page's one Effect exports whole from that bundle, so
 * the inspector reads the roots the page mounted and ships only the modules the page
 * lacks.
 */
const sharedEffect: Plugin = {
  name: "leaf-shared-effect",
  setup(builder) {
    builder.onLoad({ filter: /\/effect\/dist\/.*\.js$/ }, async ({ path: at }) => {
      const module = (await import(at)) as object;
      const shared = Object.entries(await import("./entries/effect/entry.ts")).find(
        ([, each]) => each === module,
      );
      if (!shared) return undefined;
      const names = Object.keys(module);
      // Bound under names of their own, since Effect exports some reserved words.
      return {
        contents:
          `import { ${shared[0]} as shared } from "/vendor/effect.js";\n` +
          `const { ${names.map((name, i) => `${name}: _${i}`).join(", ")} } = shared;\n` +
          `export { ${names.map((name, i) => `_${i} as ${name}`).join(", ")} };`,
      };
    });
  },
};

/** The edits the runtime's comment fields need and the file editor's long files don't. */
const fullViewportEdits: readonly Edit[] = [
  // The runtime's editor draws the whole document. A draft's editor stands in the
  // page's flow in place of a body the page drew whole. CodeMirror, which has no
  // option for this, draws only the lines near the window and stands an estimated
  // height in for the rest, so opening a draft scrolled past its top would move the
  // words on screen by the estimate's error. The file editor's bundle keeps
  // CodeMirror's viewport for the long files it scrolls in a box of its own.
  // CodeMirror 6.44.2.
  [
    "    getViewport(bias, scrollTarget) {",
    "    getViewport(bias, scrollTarget) {\n        return new Viewport(0, this.state.doc.length);",
  ],
  [
    "    viewportIsAppropriate({ from, to }, bias = 0) {",
    "    viewportIsAppropriate({ from, to }, bias = 0) {\n        return from == 0 && to == this.state.doc.length;",
  ],
  [
    "    ensureLineGaps(current, mayMeasure) {",
    "    ensureLineGaps(current, mayMeasure) {\n        return [];",
  ],
  // Omit empty `cm-widgetBuffer` images around hidden `NullWidget` replacements
  // (`Decoration.replace({})`) and text-only `Spelled` entity widgets (`noBuffer`).
  // An `<img>` between adjacent text nodes breaks HarfBuzz kerning and ligatures
  // across hidden Markdown syntax and entities (`[sparkjoy](…),`, `~~stray~~,`,
  // `y\,`, `&ldquo;A&rdquo;`), shifting words by 1–4 px on edit-mode entry and
  // introducing spurious line-break opportunities. Interactive/replaced widgets
  // keep their buffers.
  // CodeMirror 6.44.2.
  [
    `        if (!noSpace && !(widget.flags & 16 /* TileFlag.Before */))
            parent.append(this.getBuffer(1));`,
    `        if (!noSpace && !(widget.flags & 16 /* TileFlag.Before */) && !widget.isHidden && !widget.widget.noBuffer)
            parent.append(this.getBuffer(1));`,
  ],
  [
    `    flushBuffer() {
        if (this.afterWidget && !(this.afterWidget.flags & 32 /* TileFlag.After */)) {
            this.afterWidget.parent.append(this.getBuffer(-1));
            this.afterWidget = null;
        }
    }`,
    `    flushBuffer() {
        if (this.afterWidget) {
            if (!(this.afterWidget.flags & 32 /* TileFlag.After */) && !this.afterWidget.isHidden && !this.afterWidget.widget.noBuffer)
                this.afterWidget.parent.append(this.getBuffer(-1));
            this.afterWidget = null;
        }
    }`,
  ],
];

/**
 * Leaf's edits to CodeMirror, which every bundle holding CodeMirror's core applies:
 * the runtime's, for its comment fields, and the file editor's own.
 */
const codemirrorAdaptations = (fullViewport = false): Adaptation[] => [
  // The view's wrapping estimates must refresh when the content width changes.
  // CodeMirror compares the width with the previous measure's, so a comment field that
  // widens by less than a character per measure never refreshes them, leaving the
  // height oracle at an old line length. An expanding comment field can then exhaust
  // the measurement loop as each newly rendered line corrects that guess. Compare
  // against the oracle's measured line length, with its five-column floor, so
  // sub-character resizes accumulate until they warrant a measurement.
  //
  // CodeMirror scroll walk: the view finds the boxes that scroll an editor by
  // walking up from it until `body`, and takes the window where it finds none. A
  // drag selection scrolls the nearest one on each axis while the pointer stands
  // past its edge, and the view's measure keeps the nearest vertical one at its
  // end, if it stood there, as the editor changes height. No scroll outside a box
  // fixed to the window moves the words inside it, so the walk ends at such a box
  // and takes it for each axis it found no scroller on. That box doesn't scroll, so
  // the page stays still under every editor in Leaf's chrome, each of which stands
  // in one. A fixed box whose containing block is an ancestor, as a transform or
  // paint containment makes one, has that ancestor for its `offsetParent` and
  // moves with that ancestor's scrollers, so the walk passes it. Walking on, it would
  // give these editors the window, which the measure would scroll by the height a draft
  // gives up at the page's end.
  //
  // CodeMirror drag scroll: a drag selection scrolls a box only while the editor's text
  // runs past that box's edge on the side the pointer is at, since scrolling reveals no
  // text otherwise. An editor standing in the document, as an open comment box does
  // where only the page's scroll moves its words, takes the window as its scroller, and
  // a drag to the window's foot moved the page under it though the whole editor was in
  // view. CodeMirror 6.44.2.
  {
    file: /@codemirror\/view\/dist\/index\.js$/,
    edits: [
      [
        "Math.abs(contentWidth - oldContentWidth) > oracle.charWidth",
        "Math.abs(Math.max(5, contentWidth / oracle.charWidth) - oracle.lineLength) > 1",
      ],
      [
        "                x = cur;\n            cur = cur.assignedSlot || cur.parentNode;",
        `                x = cur;
            if (getComputedStyle(cur).position == "fixed" && !cur.offsetParent) {
                y = y || cur;
                if (getX) x = x || cur;
                break;
            }
            cur = cur.assignedSlot || cur.parentNode;`,
      ],
      [
        `        let scrollRect = clipMargins({ left, right, top, bottom }, getCoveredMargins(this.view));`,
        `        let scrollRect = clipMargins({ left, right, top, bottom }, getCoveredMargins(this.view));
        let content = this.view.contentDOM.getBoundingClientRect();`,
      ],
      [
        `        this.setScrollSpeed(sx, sy);
    }
    up(event) {`,
        `        if (sx < 0 ? content.left >= scrollRect.left : content.right <= scrollRect.right)
            sx = 0;
        if (sy < 0 ? content.top >= scrollRect.top : content.bottom <= scrollRect.bottom)
            sy = 0;
        this.setScrollSpeed(sx, sy);
    }
    up(event) {`,
      ],
      // CodeMirror measured inside its scroll listener, which writes what the measure
      // finds: the heights of the content and of the gaps standing in for undrawn
      // lines, where the cursor and selection stand, a gutter's height, the width of
      // the probe line it sizes in an empty field. Gecko reads a place or size written
      // through a style property during a scroll event as a box tracking the scroll,
      // and warns that the page "appears to use a scroll-linked positioning effect",
      // though each of these boxes stays put in the editor that scrolls. The listener
      // asks for the measure in the next animation frame instead. Its flush has
      // usually asked for that frame already, and the synchronous measure cancelled
      // it. A scroll event runs before the animation-frame callbacks of its own
      // rendering update, so the lines a scroll brings into view still draw before
      // that update paints. CodeMirror's maintainer takes the warning as the cost of
      // viewporting (https://code.haverbeke.berlin/codemirror/dev/issues/1678), so the
      // edit stays until an upgrade's listener stops measuring. CodeMirror 6.44.3.
      [
        `        this.view.inputState.runHandlers("scroll", e);
        if (this.intersecting)
            this.view.measure();`,
        `        this.view.inputState.runHandlers("scroll", e);
        if (this.intersecting)
            this.view.requestMeasure();`,
      ],
      // On Chrome for Android, CodeMirror holds Enter and Backspace until the next frame,
      // for the DOM changes the keyboard makes around them, and drops the held key when
      // an edit lands first. Under EditContext the keyboard changes no DOM, so the hold
      // only loses the line break of someone who types on within the frame.
      // CodeMirror 6.44.5.
      [
        "        if (browser.android && browser.chrome && !event.synthetic &&",
        "        if (browser.android && browser.chrome && !event.synthetic && !this.view.observer.editContext &&",
      ],
      // A selection can end beside a block that replaces whole lines, as a drawn formula
      // does, where no line holds its end, so CodeMirror ends the browser's selection in
      // the line beside. It asked that line for a position past the line's end and got
      // its start, which it then read back as the user's own selection: Shift+Right onto a
      // formula ending the draft selected backward. End it at the line's near end, and
      // mark the place as standing in for another, so it isn't read back.
      // CodeMirror 6.44.5.
      [
        "        return before && side < 0 || !after ? before.domIn(beforeOff, side) : after.domIn(afterOff, side);",
        `        let [near, off] = before && side < 0 || !after ? [before, beforeOff] : [after, afterOff];
        let at = Math.max(0, Math.min(near.length, off)), dom = near.domIn(at, side);
        return at == off ? dom : new DOMPos(dom.node, dom.offset, false);`,
      ],
      // In Gecko, a caret beside an uneditable element is put in the nearest text, where
      // Firefox draws it. CodeMirror moved only the selection's anchor there and
      // recorded its head where it was, so it read the browser's selection back as the
      // user's. A caret that ArrowLeft stepped to the start of a line's hidden indent
      // jumped to the line's first word, and a held ArrowLeft never left that line.
      // Move the head with the anchor. Marking the place as standing in for another, as
      // the edit above does, would keep the caret at the indent's start while typed
      // letters went in before the word, so two letters typed there landed reversed.
      // CodeMirror 6.44.5.
      [
        "                                anchor = new DOMPos(text.node, text.offset);",
        "                                anchor = head = new DOMPos(text.node, text.offset);",
      ],
      ...(fullViewport ? fullViewportEdits : []),
    ],
  },
  // CodeMirror's style-mod provider expands its selectors and mounts its sheets,
  // and has no cascade-layer option. Wrap each module's rules once generated, so
  // base themes and syntax highlights share Leaf's `lf-base` tier and page CSS
  // takes part in the ordinary cascade. Wrapping the input spec instead would
  // expand CodeMirror's &light/&dark selectors against the at-rule rather than
  // their editor class. In a document it writes its `<style>` last in the head
  // rather than first, so `lf-base` keeps the rank the page's theme declares for
  // it, which a layer first named in the head's first child would take.
  {
    file: /style-mod\/src\/style-mod\.js$/,
    edits: [
      [
        "for (let prop in spec) render(splitSelector(prop), spec[prop], this.rules)",
        'for (let prop in spec) render(splitSelector(prop), spec[prop], this.rules)\n    this.rules = ["@layer lf-base {\\n" + this.getRules() + "\\n}"]',
      ],
      [
        "target.insertBefore(this.styleTag, target.firstChild)",
        "target.appendChild(this.styleTag)",
      ],
    ],
  },
];

// rrweb ships its license at the root of its repository alone.
const rrwebLicenses = Object.fromEntries(
  ["@rrweb/record", "@rrweb/replay", "@rrweb/types", "@rrweb/utils"]
    .concat("rrweb", "rrweb-snapshot")
    .map((name) => [name, input("entries/rrweb/LICENSE.txt")]),
);

/**
 * Each bundle, by name. A row's `out` is its first output, which names the bundle's
 * license notices. A row gives esbuild its entry points, and may add `adapt`ations and
 * esbuild options, name in `inlined` the packages a prebuilt input carries inside it,
 * which no input names (`bundledPackages`), in `notice` the license file of an input no
 * package ships, and in `licenses` the license file of each package that ships none.
 */
const bundles = {
  // Browser-native DOM rasterization, loaded only when capturing a page region.
  //
  // Works around SnapDOM 3.11.1: a shadow root whose sheet has a `:focus-within` or
  // `:active` rule drops out of a capture in Firefox. Its scan of a shadow root's sheet
  // (`scanSheetProps`) starts from a state with no `holderSels`, so the rule throws a
  // TypeError there and the shadow tree is drawn without its content. The edit gives
  // that state the set the document's scan has. Remove it once a release fixes
  // `scanSheetProps`.
  //
  // Works around SnapDOM 3.12.0: a sticky box in a positioned grid, such as a
  // playground's controls, is missing from a capture. SnapDOM pins it where it stands by
  // absolute offsets from the grid, and keeps its `grid-area`, from which a browser
  // measures those offsets instead, so it is drawn off the picture. The edit drops the
  // area as it pins the box. Remove it once a release does.
  //
  // Works around SnapDOM 3.11.1: a capture makes Chrome report a diff's lines as not
  // drawn for a frame, so a comment box anchored to one stands at the window's corner.
  // SnapDOM forces each `content-visibility: auto` box near the crop to `visible` while
  // it clones, then puts the old style back. Chrome then treats the box as newly `auto`
  // and, in the next frame's animation callbacks, reports its contents skipped
  // (`checkVisibility`) though they are painted. The edit forces only a box whose
  // contents the browser is skipping, read from its first child, so a box on screen is
  // never touched. WebKit can leave an `auto` box's contents out of an SVG image, so the
  // other edit draws the box's copy `visible`, as SnapDOM's own forcing would have. Remove
  // both once a release leaves drawn boxes alone.
  snapdom: () => ({
    out: `${assets}/vendor/snapdom.esm.js`,
    entryPoints: [input("entries/snapdom/entry.mjs")],
    adapt: [
      {
        file: /@zumer\/snapdom\/dist\/snapdom\.mjs$/,
        edits: [
          [
            "importantProps:new Set,pseudoProps:new Set}",
            "importantProps:new Set,pseudoProps:new Set,holderSels:new Set}",
          ],
          [
            'c.style.position="absolute",c.style.left=`${B}px`',
            'c.style.position="absolute",c.style.gridArea="auto",c.style.left=`${B}px`',
          ],
          [
            '==="auto"&&o.push(Jf(i,[["content-visibility","visible"]]))',
            '==="auto"&&!i.firstElementChild?.checkVisibility({contentVisibilityAuto:!0})&&o.push(Jf(i,[["content-visibility","visible"]]))',
          ],
          [
            "if(p.__bgClipTextFix&&e&&e.style&&(",
            'if(p["content-visibility"]==="auto"&&e.style?.setProperty("content-visibility","visible","important"),p.__bgClipTextFix&&e&&e.style&&(',
          ],
        ],
      },
    ],
  }),

  // Effect and Effect UI, the component model widgets and chrome draw with
  // (runtime/leaf.js; browser/AGENTS.md, "Renderers"). One module, so a page
  // runs one Effect runtime.
  // The `production` condition picks Effect UI's builds without its development
  // checks and hot reload, which read session storage and scan every root at each
  // mount.
  //
  // Works around Effect: a text write collapses every selection in the node.
  //   `dom.js`: Effect UI writes a text node's new words as its whole `data`, which
  //   collapses every Range in the node to its start: the user's selection in words a
  //   live revision kept goes, when the revision rewrites other words of the same text
  //   node (runtime/records/leaf-root.js). The edit writes only the run between the
  //   words the two share at either end (`replaceData`), so a selection on either side
  //   stays put. Removed by Effect UI writing only the changed run, or by a Leaf design
  //   that preserves selections across live revisions without the edit (not filed; React
  //   and Vue overwrite text nodes the same way).
  //
  // Works around Effect: a dialog closed by anything else reopens unheard.
  //   `dom.js` `showDialog`: Effect UI shows a dialog again whenever it finds one closed
  //   that its prop wants open: at every commit for a modal one, and in the frame after
  //   one of the dialog's own events (such as `toggle`) restores its written props. When
  //   a script, the browser or DevTools closes one, either can run before the browser's
  //   queued `close` event (the focus `close()` hands back starts one, and Firefox can
  //   run the next frame first), so the host shows the dialog again and then drops that
  //   `close` as belonging to an earlier showing. The dialog stays open and its Model
  //   never hears the close. The edit leaves such a dialog closed until its `close`
  //   event has reached the Model, whose prop then decides; a dialog the host closed
  //   itself, as `pause` does, still reopens. Removed by Effect UI waiting for that
  //   `close` before showing the dialog again (not filed).
  //
  // Works around Effect: reader lookups scan the whole tree.
  //   `sharedRun.js`: `tree.drawn` scans every reader in the tree whenever a bound child
  //   (`Component.child` / `Component.childMany`) is placed or unplaced. Indexing
  //   readers by their bound ancestors (`byBound` WeakMap) keeps `tree.drawn`
  //   `O(readers inside kept)` instead of `O(total readers)`. Count guards on
  //   `readers.add`/`delete` and `made.readers` fail the build if an upgrade adds one
  //   outside these edits. Removed by Effect UI indexing bound-child readers (not
  //   filed).
  //
  // Works around Effect: a dropped row lands away from its marked place.
  //   `sortableDrag.js`: `Sortable` reads the slot under the pointer only as the pointer
  //   moves or lets go, so a scroll leaves the marked place behind. The edits read it on
  //   each scroll, and drop at the marked place unless the pointer moved. Reading it
  //   every frame loses wheel ticks in WebKit. Removed by Effect doing both (not filed).
  //
  // Works around Effect: a drag past a scroller's edge stops scrolling it.
  //   `sortableDrag.js`: `scrollNear` scrolls only what the pointer stands inside. The
  //   edits read a pointer past an edge as on it. Removed by Effect doing so (not filed).
  effect: () => ({
    out: `${assets}/vendor/effect.js`,
    entryPoints: [input("entries/effect/entry.ts")],
    conditions: ["production"],
    adapt: [
      {
        file: /effect\/dist\/ui\/html\/internal\/dom\.js$/,
        edits: [
          [
            "node.data = text;",
            "const held = node.data;\n" +
              "      if (held === text) return;\n" +
              "      let start = 0;\n" +
              "      const shorter = Math.min(held.length, text.length);\n" +
              "      while (start < shorter && held[start] === text[start]) start++;\n" +
              "      let end = 0;\n" +
              "      while (end < shorter - start && held[held.length - 1 - end] === text[text.length - 1 - end]) end++;\n" +
              "      node.replaceData(start, held.length - start - end, text.slice(start, text.length - end));",
          ],
          [
            "  const showDialog = (dialog, want) => {\n    adoptShowing(dialog);\n",
            "  const showDialog = (dialog, want) => {\n" +
              "    if (want !== false && !dialog.open && showings.get(dialog)?.at(-1)?.closed === false) return;\n" +
              "    adoptShowing(dialog);\n",
          ],
        ],
      },
      {
        file: /effect\/dist\/ui\/internal\/sharedRun\.js$/,
        edits: [
          ["readers.add(", "readers.add(", 2],
          ["readers.delete(", "readers.delete(", 3],
          ["made.readers", "made.readers", 1],
          [
            "      providers: new Map(),\n      readers: new Set(),",
            "      providers: new Map(),\n      byBound: new WeakMap(),",
          ],
          [
            "      for (const reader of made.readers) {\n" +
              "        if (reader.failure !== undefined || !within(reader, kept)) continue;\n" +
              "        if (drawn) made.hidden.delete(reader);else made.hidden.add(reader);\n" +
              "        if (!drawn || bindAll(reader)) report(reader);\n" +
              "      }",
            "      const readers = made.byBound.get(kept);\n" +
              "      if (readers !== undefined) {\n" +
              "        for (const reader of Array.from(readers)) {\n" +
              "          if (reader.closed || reader.failure !== undefined) continue;\n" +
              "          if (drawn) made.hidden.delete(reader);else made.hidden.add(reader);\n" +
              "          if (!drawn || bindAll(reader)) report(reader);\n" +
              "        }\n" +
              "      }",
          ],
          [
            "    sharedOf(inst.tree).readers.add(inst);",
            "    const byBound = sharedOf(inst.tree).byBound;\n" +
              "    for (let at = inst; at !== undefined; at = at.parent) {\n" +
              "      if (at.at?.v.bound === undefined) continue;\n" +
              "      let under = byBound.get(at);\n" +
              "      if (under === undefined) byBound.set(at, under = new Set());\n" +
              "      under.add(inst);\n" +
              "    }",
          ],
          [
            "  shared.readers.delete(inst);",
            "  if (reading !== undefined) {\n" +
              "    for (let at = inst; at !== undefined; at = at.parent) {\n" +
              "      const under = shared.byBound.get(at);\n" +
              "      if (under === undefined) continue;\n" +
              "      under.delete(inst);\n" +
              "      if (under.size === 0) shared.byBound.delete(at);\n" +
              "    }\n" +
              "  }",
          ],
        ],
      },
      {
        file: /effect\/dist\/ui\/kit\/internal\/sortableDrag\.js$/,
        edits: [
          [
            'document.addEventListener("selectionchange", unselect, signal);',
            'document.addEventListener("selectionchange", unselect, signal);\n' +
              '      document.addEventListener("scroll", () => {\n' +
              '        if (self.phase === "dragging") follow();\n' +
              "      }, { ...signal, capture: true });",
          ],
          [
            '      if (self.phase === "dragging") {\n        x = up.clientX;',
            '      if (self.phase === "dragging" && (x !== up.clientX || y !== up.clientY)) {\n        x = up.clientX;',
          ],
          [
            "    if (!inside(rect, x, y)) continue;\n" +
              "    let dx = toward(rect.left, rect.right, x);\n" +
              "    let dy = toward(rect.top, rect.bottom, y);",
            "    const within = (low, high, at) => Math.min(Math.max(at, low), high);\n" +
              "    let dx = toward(rect.left, rect.right, within(rect.left, rect.right, x));\n" +
              "    let dy = toward(rect.top, rect.bottom, within(rect.top, rect.bottom, y));",
          ],
          [
            "scrollNear(under ?? row, x, y,",
            "scrollNear(listAt(node, under) === undefined ? node : under, x, y,",
          ],
        ],
      },
    ],
    banner: {
      js: `/*! effect ${version("effect")} — MIT — https://github.com/Effect-TS/effect */`,
    },
  }),

  // The names of it that pages and packages import, each passed on from that one copy.
  "effect-ui": () => ({
    out: `${assets}/vendor/effect-ui.js`,
    entryPoints: [input("entries/effect-ui/entry.ts")],
    external: ["/vendor/effect.js"],
  }),

  // The Markdown parser bundle, including its task-list extension.
  markdown: () => ({
    out: `${assets}/vendor/markdown-it.esm.js`,
    entryPoints: [input("entries/markdown/entry.mjs")],
    // Record block syntax where native rules consume it. Public maps expose only
    // lines; guessing delimiters again disagrees with containers and code content.
    // A list item also records the columns its later lines stand past its
    // container's, where the item's own blocks start. A table's row records the
    // source of each cell its split found, between the `|`s, surplus cells included,
    // and the table its columns' alignments.
    adapt: [
      {
        file: /markdown-it\/dist\/markdown-it\.mjs$/,
        edits: [
          [
            "var StateBlock = class {",
            `function sourceSpan(state, line, from, to) {
                const start = state.src.lastIndexOf("\\n", from - 1) + 1;
                return [line, from - start, to - start];
              }
              function rowSpans(state, line, spans) {
                const from = state.bMarks[line] + state.tShift[line];
                const text = state.src.slice(from, state.eMarks[line]);
                const [, a] = sourceSpan(state, line, from, from);
                const at = a + text.length - text.trimStart().length;
                return spans.map(([b, c]) => [line, at + b, at + c]);
              }
              var StateBlock = class {`,
          ],
          [
            'const token = state.push("fence", "code", 0);',
            `const token = state.push("fence", "code", 0);
          token.lfSource = { markers: [sourceSpan(state, startLine, state.bMarks[startLine] + state.tShift[startLine], state.eMarks[startLine])] };
          if (haveEndMarker) token.lfSource.markers.push(sourceSpan(state, nextLine, state.bMarks[nextLine] + state.tShift[nextLine], state.eMarks[nextLine]));`,
          ],
          [
            'token_o.markup = "########".slice(0, level);',
            `token_o.lfSource = { markers: [sourceSpan(state, startLine, state.bMarks[startLine] + state.tShift[startLine], state.skipSpaces(pos)), sourceSpan(state, startLine, max, state.eMarks[startLine])] };
          token_o.markup = "########".slice(0, level);`,
          ],
          [
            "token_o.markup = String.fromCharCode(marker);",
            `token_o.lfSource = { markers: [sourceSpan(state, nextLine, state.bMarks[nextLine] + state.tShift[nextLine], state.eMarks[nextLine])] };
          token_o.markup = String.fromCharCode(marker);`,
          ],
          ["const oldBMarks = [];", "const markers = []; const oldBMarks = [];"],
          [
            "oldBMarks.push(state.bMarks[nextLine]);\n\t\t\tstate.bMarks[nextLine] = pos;",
            "markers.push(sourceSpan(state, nextLine, state.bMarks[nextLine] + state.tShift[nextLine], pos));\n\t\t\toldBMarks.push(state.bMarks[nextLine]);\n\t\t\tstate.bMarks[nextLine] = pos;",
          ],
          [
            'token_o.markup = ">";',
            'token_o.lfSource = { markers }; token_o.markup = ">";',
          ],
          // A quote with no words ends at its own last line. The parser skips the blank lines
          // after one before it notes where the quote ends.
          ["lines[1] = state.line;", "lines[1] = Math.min(state.line, nextLine);"],
          [
            "function escapedSplit(str) {\n\tconst result = [];",
            "function escapedSplit(str) {\n\tconst result = [];\n\tconst spans = [];\n\tlet cellStart = 0;",
          ],
          [
            "result.push(current + str.substring(lastPos, pos));",
            "result.push(current + str.substring(lastPos, pos));\n\t\t\t\tspans.push([cellStart, pos]);\n\t\t\t\tcellStart = pos + 1;",
          ],
          [
            "result.push(current + str.substring(lastPos));",
            "result.push(current + str.substring(lastPos));\n\tspans.push([cellStart, max]);\n\tresult.spans = spans;",
          ],
          [
            'if (columns.length && columns[0] === "") columns.shift();',
            'if (columns.length && columns[0] === "") { columns.shift(); columns.spans.shift(); }',
            2,
          ],
          [
            'if (columns.length && columns[columns.length - 1] === "") columns.pop();',
            'if (columns.length && columns[columns.length - 1] === "") { columns.pop(); columns.spans.pop(); }',
            2,
          ],
          [
            "token_to.map = tableLines;",
            "token_to.map = tableLines;\n\ttoken_to.lfSource = { aligns };",
          ],
          [
            "token_htro.map = [startLine, startLine + 1];",
            "token_htro.map = [startLine, startLine + 1];\n\ttoken_htro.lfSource = { markers: rowSpans(state, startLine, columns.spans) };",
          ],
          [
            "token_tro.map = [nextLine, nextLine + 1];",
            "token_tro.map = [nextLine, nextLine + 1];\n\t\ttoken_tro.lfSource = { markers: rowSpans(state, nextLine, columns.spans) };",
          ],
          [
            'token = state.push("list_item_open", "li", 1);',
            `token = state.push("list_item_open", "li", 1);
          token.lfSource = { markers: [sourceSpan(state, nextLine, state.bMarks[nextLine] + state.tShift[nextLine], Math.min(posAfterMarker + 1, contentStart))], indent: indent - state.blkIndent };`,
          ],
        ],
      },
    ],
  }),

  // Effect UI's inspector, which a page loads when the user turns it on
  // (runtime/host/inspector.ts).
  //
  // Works around Effect: Time travel hides the inspector with the page.
  //   `layer.js`: the inspector appends its frame to `<body>`, which is the container
  //   Leaf's root mounts on. Time travel hides a root's container, and the frame holding
  //   Resume would go with it. The edit puts the frame under `<html>` from the start,
  //   since an engine without `moveBefore` (WebKit 27) reloads a frame that is moved.
  //   Removed by Effect UI taking the frame's parent as an option (not filed).
  "effect-ui-devtools": () => ({
    out: `${assets}/vendor/effect-ui-devtools.js`,
    entryPoints: [input("entries/effect-ui-devtools/entry.mjs")],
    conditions: ["production"],
    external: ["/vendor/effect.js"],
    plugins: [sharedEffect],
    adapt: [
      {
        file: /@effect\/ui-devtools\/dist\/internal\/layer\.js$/,
        edits: [
          [
            "document.body.appendChild(frame);",
            "document.documentElement.appendChild(frame);",
          ],
        ],
      },
    ],
  }),

  // Load the viewer with its own styles in one optional, exportable module.
  photoswipe: () => ({
    out: `${assets}/vendor/photoswipe.esm.js`,
    entryPoints: [input("entries/photoswipe/entry.mjs")],
    loader: { ".css": "text" },
    banner: { js: `/*! PhotoSwipe ${version("photoswipe")} — MIT — photoswipe.com */` },
  }),

  // What the page drew, recorded as it changes (runtime/host/recorder.ts), and played by
  // the player in `entries/rrweb/player.ts` (runtime/panel/page-views/playback.ts). The
  // recorder loads with every page a local Leaf serves, once it has shown, and the player
  // only as a playback opens.
  //
  // Works around rrweb 2.4.2: a closed shadow root is recorded as an empty host. Leaf's
  // comment field keeps its words in one (annotations/composing/text-field.ts), which the
  // edit reads through `readClosedRoots`.
  //
  // Works around rrweb 2.4.2: a field the user emptied is recorded with its `value`
  // attribute, unmasked, since only a field with words in it is masked. The edit records
  // what the field holds, so a secret the page wrote there stays out.
  //
  // Works around rrweb 2.4.2: in Safari the recorder leaves two hidden frames in the page,
  // for DOM methods no script has replaced. Leaf replaces none, so the edit has rrweb use
  // the page's own.
  //
  // Works around rrweb 2.4.2: it reads the document of every frame as it loads. In Chromium
  // that breaks a page of this origin, whose scripts then find that its root element is no
  // `HTMLElement`, and WebKit logs a console error for each sandboxed frame. No option
  // stops it, so the edits leave every frame's document unread. One of this origin records
  // empty, without its `srcdoc`, which may hold a password.
  //
  // Works around rrweb 2.4.2: a picture asks every element for its scroll position, and the
  // question lays out all that `content-visibility` has left alone, so a long diff froze as
  // it opened. The edit asks only what the browser has rendered, so a picture leaves out
  // where a box it skips was scrolled to.
  "rrweb-record": () => ({
    out: `${assets}/vendor/rrweb-record.esm.js`,
    entryPoints: [input("entries/rrweb/record.ts")],
    inlined: ["rrweb", "@rrweb/utils", "rrweb-snapshot", "base64-arraybuffer"],
    licenses: rrwebLicenses,
    banner: { js: `/*! rrweb ${version("@rrweb/record")} — MIT — rrweb.io */` },
    adapt: [
      {
        file: /@rrweb\/record\/dist\/record\.js$/,
        edits: [
          [
            'return getUntaintedAccessor("Element", n, "shadowRoot");',
            'return getUntaintedAccessor("Element", n, "shadowRoot") ?? closedRootOf(n);',
          ],
          [
            'attributes.type !== "button" && value) attributes.value',
            'attributes.type !== "button" && (value || attributes.value)) attributes.value',
          ],
          ["if (isUntaintedAccessors && isUntaintedMethods) {", "{"],
          [
            "if (!newlyAddedElement) {\n\t\tif (n.scrollLeft)",
            "if (!newlyAddedElement && n.checkVisibility({ contentVisibilityAuto: true })) {\n\t\tif (n.scrollLeft)",
          ],
          ["!!iframe.contentDocument && !iframe.matches(", "!iframe.matches("],
          ['target.hasAttribute("src") && target.contentDocument)', "false)"],
          ["if (!n.contentDocument) attributes.rr_src", "attributes.rr_src"],
          [
            'if (!target.contentDocument) attributeName = "rr_src"',
            'if (true) attributeName = "rr_src"',
          ],
          ["onceIframeLoaded(n, () => {", "if (false) onceIframeLoaded(n, () => {"],
          [
            "export { record };",
            "let closedRootOf = () => null;\n" +
              "const readClosedRoots = (read) => { closedRootOf = read; };\n" +
              "export { record, readClosedRoots };",
          ],
        ],
      },
    ],
  }),
  "rrweb-replay": () => ({
    out: `${assets}/vendor/rrweb-replay.esm.js`,
    entryPoints: [input("entries/rrweb/player.ts")],
    loader: { ".css": "text" },
    inlined: [
      "rrweb",
      "@rrweb/utils",
      "rrweb-snapshot",
      "@xstate/fsm",
      "base64-arraybuffer",
      "mitt",
      "nanoid",
      "picocolors",
      "postcss",
    ],
    licenses: rrwebLicenses,
    banner: { js: `/*! rrweb ${version("@rrweb/replay")} — MIT — rrweb.io */` },
  }),

  // Pele owns Mermaid parsing and rendering. Keep every diagram family in one
  // optional module, so offline exports share the browser's complete vocabulary
  // without fetching per-family chunks. The widget imports it only when it draws.
  pele: () => ({
    out: `${packageVendor("diagram")}/pele.esm.js`,
    entryPoints: [input("entries/pele/entry.mjs")],
    adapt: [
      {
        file: /pele\/dist\/pele\.js$/,
        edits: [
          // Pele consumes every HTML-looking label tag, discarding unsupported
          // tags such as a literal <img> code sample. Consume only the formatting
          // tags its tokenizer recognizes; other characters stay in its text buffer
          // and the SVG builder escapes them. Breaks are handled before this scan.
          [
            "if(y||aT.has(m)){c+=d[0].length;continue}",
            "if(y){c+=d[0].length;continue}",
          ],
          // Pele measures labels on an OffscreenCanvas where one exists. Firefox's
          // resolves `system-ui`, Leaf's sans, to another face than the page draws
          // in, so at 12px "admits it, reads the whole log" measured 144px where the
          // page draws it 166px, and labels ran past their boxes. A canvas the
          // document makes measures in the page's own fonts, in every engine.
          [
            'if(e.OffscreenCanvas)return new e.OffscreenCanvas(1,1).getContext("2d");if(e.document)return e.document.createElement("canvas").getContext("2d")',
            'if(e.document)return e.document.createElement("canvas").getContext("2d");if(e.OffscreenCanvas)return new e.OffscreenCanvas(1,1).getContext("2d")',
          ],
          // Pele fills each line of a wrapped label before starting the next, so a
          // label a word too long for its box ended in a line of one word. Draw the
          // narrowest label that takes no more lines, as CSS's `text-wrap: balance`
          // does (https://github.com/obsidianmd/pele/issues/145).
          [
            "function Dg(e,t,n,r,i,s){",
            `function Dg(e,t,n,r,i,s){
                const wrap = (width) => {
                  const lines = [], widths = [];
                  greedyLines(e, t, n, width, lines, widths);
                  return { lines, widths };
                };
                let label = wrap(r);
                for (let low = 0, high = r; label.lines.length > 1 && high - low > 1; ) {
                  const middle = (low + high) / 2, narrower = wrap(middle);
                  if (narrower.lines.length > label.lines.length) low = middle;
                  else [high, label] = [middle, narrower];
                }
                i.push(...label.lines);
                s.push(...label.widths);
              }
              function greedyLines(e,t,n,r,i,s){`,
          ],
          // Pele's flowchart renderers write an edge's classes on its group, but
          // its converters replace the authored classes with fixed ones, and an
          // edge label's group takes none. Carry the authored classes to both, as
          // a node's reach its group, so page CSS can mark an edge in theme tokens.
          [
            'minlen:b.length,classes:"edge-thickness-normal edge-pattern-solid flowchart-link",arrowTypeStart:"none"',
            'minlen:b.length,classes:"edge-thickness-normal edge-pattern-solid flowchart-link "+b.classes.join(" "),arrowTypeStart:"none"',
          ],
          [
            'classes:x.stroke==="invisible"?"":"edge-thickness-normal edge-pattern-solid flowchart-link",',
            'classes:(x.stroke==="invisible"?"":"edge-thickness-normal edge-pattern-solid flowchart-link ")+x.classes.join(" "),',
          ],
          [
            'function ln(e,t,n,r,i,s){let a=t.width+8,o=t.height;return`<g class="pele-edge-label" data-id',
            'function ln(e,t,n,r,i,s,cl=""){let a=t.width+8,o=t.height;return`<g class="pele-edge-label${cl}" data-id',
          ],
          ['ln(ne.id,q,J,te,se?.text??"",h)', 'ln(ne.id,q,J,te,se?.text??"",h,ue)'],
          [
            'ln(ne.id,q,J,te,k?.text??"",y)',
            'ln(ne.id,q,J,te,k?.text??"",y,Nt(ne.classes.replace(/edge-thickness-normal|edge-pattern-solid|flowchart-link/g,"")))',
          ],
        ],
      },
    ],
    platform: "browser",
    target: "chrome105",
    banner: {
      js: `/*! pele ${version("pele")} — MIT — licenses: pele.LICENSES.txt */`,
    },
  }),

  // The CodeMirror 6 core for the runtime's comment fields. The runtime owns the
  // live-preview decorations and reads a draft with markdown-it alone, so the core
  // carries no language of its own.
  codemirror: () => ({
    out: `${assets}/vendor/codemirror.esm.js`,
    entryPoints: [input("entries/codemirror/entry.mjs")],
    banner: {
      js: `/*! CodeMirror ${version("@codemirror/view")} — MIT — https://codemirror.net */`,
    },
    adapt: codemirrorAdaptations(true),
  }),

  // The file editor's own CodeMirror: the core the runtime's bundle holds, with the
  // merge view and autocomplete, which only this package uses. A package brings the
  // libraries its widgets draw with, so the file editor doesn't import the runtime's
  // copy, and its editor colors every language with the syntax module
  // (file-editor's editor.js).
  "file-editor": () => ({
    out: `${packageVendor("file-editor")}/file-editor.esm.js`,
    entryPoints: [input("entries/file-editor/entry.mjs")],
    platform: "browser",
    target: "es2022",
    banner: {
      js: `/*! CodeMirror ${version("@codemirror/view")} — MIT — https://codemirror.net */`,
    },
    adapt: codemirrorAdaptations(false),
  }),

  // The browser's anchored-positioning primitive. Floating UI's DOM package leaves
  // its core and utility packages as bare imports, which a page cannot resolve, so the
  // three become one module exporting only the middleware Leaf's floating chrome uses.
  //
  // Floating UI reads CSS zoom only where the box's offset parent is the window. The edits
  // read a box's zoom against an element's too, as where a page zooms the comment box
  // inside a transformed block. The core's overflow then divides by the scale that
  // conversion gave, since `getScale` leaves the box's own zoom out. Floating UI 1.8.1,
  // not filed.
  //
  // In Safari, where a pinch or the keyboard pans the window, it adds that pan to each
  // box it reads for a fixed surface but takes it off a boundary given as a rectangle,
  // which held a comment box up over its own words. The last edit adds it there too.
  // Floating UI 1.8.1, not filed.
  "floating-ui": () => ({
    out: `${assets}/vendor/floating-ui.esm.js`,
    entryPoints: [input("entries/floating-ui/entry.mjs")],
    platform: "browser",
    target: "chrome105",
    banner: {
      js:
        `/*! @floating-ui/dom ${version("@floating-ui/dom")} — MIT` +
        " — licenses: floating-ui.LICENSES.txt */",
    },
    adapt: [
      {
        file: /@floating-ui\/dom\/dist\/floating-ui\.dom\.mjs$/,
        edits: [
          [
            "function getCurrentCSSZoom(element) {",
            "function getRelativeZoom(floating, offsetParent) {\n" +
              "  return getCurrentCSSZoom(floating) / (isElement(offsetParent) ? getCurrentCSSZoom(offsetParent) : 1);\n" +
              "}\nfunction getCurrentCSSZoom(element) {",
          ],
          [
            "  if (!isElement(offsetParent) && elements) {\n" +
              "    scale = createCoords(getCurrentCSSZoom(elements.floating));\n  }\n",
            "  const zoom = elements ? getRelativeZoom(elements.floating, offsetParent) : 1;\n" +
              "  rect = { x: rect.x * zoom, y: rect.y * zoom, width: rect.width * zoom, height: rect.height * zoom };\n",
          ],
          [
            "const zoom = isElement(offsetParent) ? 1 : getCurrentCSSZoom(floating);",
            "const zoom = getRelativeZoom(floating, offsetParent);",
          ],
          [
            "    const visualOffsets = getVisualOffsets(element);\n    rect = {\n" +
              "      x: clippingAncestor.x - visualOffsets.x,\n" +
              "      y: clippingAncestor.y - visualOffsets.y,",
            "    const visualOffsets = shouldAddVisualOffsets(element, strategy === 'fixed', getOffsetParent(element)) ? getVisualOffsets(element) : noOffsets;\n    rect = {\n" +
              "      x: clippingAncestor.x + visualOffsets.x,\n" +
              "      y: clippingAncestor.y + visualOffsets.y,",
          ],
        ],
      },
      {
        file: /@floating-ui\/core\/dist\/floating-ui\.core\.mjs$/,
        edits: [
          [
            "const offsetScale = (await (platform.isElement == null ? void 0 : platform.isElement(offsetParent))) && (await (platform.getScale == null ? void 0 : platform.getScale(offsetParent))) || {",
            "const offsetScale = {",
          ],
        ],
      },
    ],
  }),

  // Share one Shiki engine between code blocks and Pierre, loading grammars only for
  // languages the page draws. Static imports share embedded grammars; the runtime's
  // loader map (`syntaxLoaders`) names each registry language's entry point. The npm
  // package of grammars leaves out the licence of those it copies from VS Code.
  syntax: () => ({
    out: `${assets}/vendor/syntax.esm.js`,
    notice: input("entries/syntax/vscode-grammars.LICENSE.txt"),
    entryPoints: {
      "syntax.esm": input("entries/syntax/entry.mjs"),
      ...Object.fromEntries(
        languages().map((name) => [`syntax/${name}`, `@shikijs/langs/${name}`]),
      ),
    },
    outdir: `${assets}/vendor`,
    chunkNames: "syntax/chunk-[hash]",
    splitting: true,
    platform: "browser",
    target: "chrome105",
  }),

  // Temml typesets the LaTeX in a page's `<code class="language-math">` as MathML the
  // browser draws itself (`runtime/shared/formulas.js`). Its sheet travels in the module as
  // text, as PhotoSwipe's does, so only a page that shows a formula loads it, and the
  // font that sheet names for primes and script capitals travels inside the sheet, so
  // an export needs no file beside the module. The font is one made from KaTeX's, as its
  // notice describes, because the file Temml ships says it may not be used commercially.
  // TODO: embed Temml's own `Temml.woff2` again, and delete the notice and the font, once
  // a release replaces it (https://github.com/ronkok/Temml/issues/165).
  temml: () => ({
    out: `${assets}/vendor/temml.esm.js`,
    notice: input("entries/temml/leaf-math-script.LICENSE.txt"),
    entryPoints: [input("entries/temml/entry.mjs")],
    loader: { ".css": "text" },
    banner: {
      js: `/*! Temml ${version("temml")} — MIT; its font OFL-1.1 — licenses: temml.LICENSES.txt */`,
    },
    adapt: [
      {
        file: /temml\/dist\/Temml-Local\.css$/,
        edits: [
          [
            "url('Temml.woff2')",
            `url(data:font/woff2;base64,${readFileSync(
              input("entries/temml/leaf-math-script.woff2.base64"),
              "utf8",
            ).trim()})`,
          ],
        ],
      },
    ],
  }),

  // The maths font a formula falls back on where the computer has none
  // (`runtime/shared/formulas.ts`), a file of its own so that only that computer
  // downloads it. This is STIX Two Math 2.13 b171 as its makers publish it
  // (`fonts/static_ttf_woff2/STIXTwoMath-Regular.woff2` at their tag `v2.13b171`), since
  // the npm package leaves out its alternate glyphs and some of the pieces that stretch
  // a bracket. No package ships it whole, so the committed file is its own source.
  "stix-two-math": () => ({
    out: `${assets}/vendor/stix-two-math.woff2`,
    entryPoints: [`${assets}/vendor/stix-two-math.woff2`],
    notice: input("entries/stix-two-math/LICENSE.txt"),
    loader: { ".woff2": "copy" },
  }),

  // DOMPurify reads the HTML an agent's message holds (records/thread/messages.js).
  dompurify: () => ({
    out: `${assets}/vendor/purify.esm.js`,
    entryPoints: [input("entries/dompurify/entry.mjs")],
  }),

  // Bundle only jsdiff's array comparison for the core browser runtime.
  jsdiff: () => ({
    out: `${assets}/vendor/jsdiff.esm.js`,
    entryPoints: [input("entries/jsdiff/entry.mjs")],
    banner: {
      js: `/*! jsdiff ${version("diff")} — BSD-3-Clause — https://github.com/kpdecker/jsdiff */`,
    },
  }),

  // The HTML a paste carries, as Markdown, for the runtime's text fields.
  turndown: () => ({
    out: `${assets}/vendor/turndown.esm.js`,
    entryPoints: [input("entries/turndown/entry.mjs")],
    banner: {
      js: `/*! turndown ${version("turndown")} — MIT — https://github.com/mixmark-io/turndown */`,
    },
  }),

  // Bundle diff-match-patch-es's diff and semantic cleanup for inline prose alignment.
  "diff-match-patch": () => ({
    out: `${assets}/vendor/diff-match-patch.esm.js`,
    entryPoints: [input("entries/diff-match-patch/entry.mjs")],
    banner: {
      js: `/*! diff-match-patch-es ${version("diff-match-patch-es")} — Apache-2.0 — https://github.com/antfu/diff-match-patch-es */`,
    },
  }),

  // The array comparisons of the default package: jsdiff's for its text documents and,
  // since `default` precedes every selected package, the diff package's prose diff, and
  // node-diff3's three-way one for its drafts. A runtime bundle `$public-modules`
  // doesn't name is no package's to import.
  "array-diff": () => ({
    out: `${packageVendor("default")}/array-diff.esm.js`,
    entryPoints: [input("entries/array-diff/entry.mjs")],
    banner: {
      js: `/*! jsdiff ${version("diff")} — BSD-3-Clause; node-diff3 ${version("node-diff3")} — MIT — licenses: array-diff.LICENSES.txt */`,
    },
  }),

  // What reading a Markdown file takes (the default package's widgets/markdown-file.js):
  // DOMPurify for its HTML and js-yaml for its front matter.
  "markdown-file": () => ({
    out: `${packageVendor("default")}/markdown-file.esm.js`,
    entryPoints: [input("entries/markdown-file/entry.mjs")],
  }),

  // The round numbers d3 cuts a scale at, for the bars of lf-filter's fields of numbers.
  ticks: () => ({
    out: `${packageVendor("default")}/ticks.esm.js`,
    entryPoints: [input("entries/ticks/entry.mjs")],
    banner: { js: `/*! d3 ${version("d3")} — ISC — https://d3js.org */` },
  }),

  // Observable Plot, which lf-chart hands a page's author. Nothing published is
  // loadable as it stands: `dist/plot.js` imports d3 by bare specifier,
  // `dist/plot.umd.min.js` reads a `d3` global the page would have to load first, and
  // a CDN's prebuilt ESM (jsdelivr's `+esm`) is smaller only because it imports d3
  // from a second URL, while the layer loads nothing from the network so a chart
  // draws offline and in an export. So this is Plot and the parts of d3 it reaches
  // for, in one module with no specifier left in it; vendoring d3 whole beside it
  // would be 100KB more and two files whose versions can drift apart. The whole of
  // Plot goes in, since an author writes the chart in Plot's own API.
  //
  // Which channels a tip says, how its `format` words each, and the lines it says
  // them in are decided inside Plot's tip mark, and where its pointer reads a datum
  // inside its pointer, by functions Plot doesn't export. The chart says and picks a
  // point by those decisions, so Plot's published module, `dist/plot.js`, exports them
  // (the entry names them).
  plot: () => ({
    out: `${packageVendor("default")}/plot.esm.js`,
    entryPoints: [input("entries/plot/entry.mjs")],
    // Plot's, d3-array's and d3-delaunay's published modules carry these inside them.
    inlined: [
      "binary-search-bounds",
      "delaunator",
      "internmap",
      "interval-tree-1d",
      "isoformat",
      "robust-predicates",
    ],
    adapt: [
      {
        file: /@observablehq\/plot\/dist\/plot\.js$/,
        edits: [
          // Plot's pointer pool lets a facet that picked nothing outrank a pick farther
          // than its 40px reach, so an author's own pointer in a faceted chart shows
          // nothing, and lf-chart's own pick (chart-points.js, `nearest`) stops matching
          // Plot's. The edit goes once Plot ships its fix (observablehq/plot#2475).
          [
            "if (!best || c.ri < best.ri) best = c;",
            "if (c.ii != null && (!best || c.ri < best.ri)) best = c;",
          ],
          [
            '  const valueType = typeof value;\n  return valueType === "string"',
            `  const valueType = typeof value;
  const has = (row) => typeof row !== "object" || row === null || Array.isArray(row) || value in row || value in Object(row.properties);
  if (valueType === "string" && Array.isArray(data) && data.length && !data.some(has))
    throw new Error(\`a mark reads "\${value}", a column no row has. The rows have \${Object.keys({ ...data[0], ...data[0].properties }).join(", ")}\`);
  return valueType === "string"`,
          ],
          // An `interval`, a mark's or a scale's, rounds a date down before the scale reads
          // it, so Plot rounds one written as a string to no date and leaves its row out
          // without a word, and rounds a missing one to 1970. One of Plot's own intervals
          // reads a string as a scale or a bin does, and a string that rounds to no date
          // is refused.
          [
            "\nfunction maybeIntervalK(",
            `
function floorOf(interval, value) {
  if (!defined(value)) return undefined;
  if (typeof value === "string" && interval[intervalType]) {
    const date = (interval[intervalType] === "time" ? localDate : coerceDate)(value);
    if (isNaN(date)) throw new Error(\`an interval reads "\${value}", which is not a date. Write each date as an ISO string, such as 2026-03-02\`);
    return interval.floor(date);
  }
  const floor = interval.floor(value);
  if (typeof value === "string" && floor instanceof Date && isNaN(floor))
    throw new Error(\`an interval reads "\${value}", a string where it takes a date. Give it dates, as in x: (d) => new Date(d.day)\`);
  return floor;
}

function maybeIntervalK(`,
          ],
          ["(v) => interval.floor(v)", "(v) => floorOf(interval, v)", 2],
          [
            "(v) => interval.offset(v)",
            "(v) => (defined(v) ? interval.offset(v) : v)",
            2,
          ],
          ["(defined(v) ? i.floor(v) : v)", "(defined(v) ? floorOf(i, v) : v)"],
          // JavaScript reads a time written with no zone in the zone of whoever opens the
          // page, so it would show as another time to each reader. Plot reads it as UTC,
          // except where the chart asks for the reader's own: on a `time` scale, or in a
          // bin by a `Plot.timeInterval`.
          ["    ? parse(x)\n", "    ? parse(/T[\\d:.]+$/.test(x) ? `${x}Z` : x)\n"],
          [
            "\n// Some channels may allow a string constant to be specified;",
            `
const localDate = (x) => (typeof x === "string" ? parse(x) : coerceDate(x));

// Some channels may allow a string constant to be specified;`,
          ],
          [
            '    case "utc":\n    case "time":\n      options = coerceType(channels, options, coerceDates);',
            `    case "utc":
      options = coerceType(channels, options, coerceDates);
      break;
    case "time":
      options = coerceType(channels, options, (values) => map$1(values, localDate));`,
          ],
          // A bin takes strings for numbers unless its cuts are dates, so one cut by count
          // would draw nothing.
          [
            "const bin = (data) => {\n    let V",
            "const bin = (data, scale) => {\n    let V",
          ],
          [
            "if (isTemporal(V) || isTimeThresholds(thresholds)) {\n      V = map$1(V, coerceDate, Float64Array);",
            `if (isTemporal(V) || isTemporalString(V) || isTimeThresholds(thresholds)) {
      const local = scale?.type === "time" || thresholds?.[intervalType] === "time";
      V = map$1(V, local ? localDate : coerceDate, Float64Array);`,
          ],
          [
            "const bin = bing(bx, by, data);",
            "const bin = bing(bx, by, data, plotOptions);",
          ],
          ["function bing(bx, by, data) {", "function bing(bx, by, data, scales) {"],
          ["const EX = bx?.(data);", "const EX = bx?.(data, scales?.x);"],
          ["const EY = by?.(data);", "const EY = by?.(data, scales?.y);"],
          [
            'labelAnchor ?? (scale.bandwidth ? "center" : "top")',
            'labelAnchor ?? "top"',
          ],
          [
            "\nfunction getSourceChannels(channels, scales) {",
            "\nexport function getSourceChannels(channels, scales) {",
          ],
          [
            "\nfunction* formatChannels(i, index, channels, scales, values) {",
            "\nexport function* formatChannels(i, index, channels, scales, values) {",
          ],
          ["\nfunction applyFrameAnchor(", "\nexport function applyFrameAnchor("],
          ["\nfunction anchorX$1(", "\nexport function anchorX$1("],
          ["\nfunction anchorY$1(", "\nexport function anchorY$1("],
          // Plot sorts an axis of names by spelling, so months written January to
          // December stand April, August, December, and a line through them doubles
          // back, without a word to the author. Names stand in the order the data first
          // gives them, with rows that have none last, as Plot puts them, and numbers and
          // dates written as strings keep their own order. A color scale stays sorted, so
          // a name has one color in every chart of a page.
          [
            "  return sort$1(values, ascendingDefined);\n}\n\n// If all channels",
            `  const written = [...values].sort((a, b) => defined(b) - defined(a));
  const named = typeof written[0] === "string" && !isNumericString(written) && !isTemporalString(written);
  return named && registry.get(key) === position$1 ? written : sort$1(values, ascendingDefined);
}

// If all channels`,
          ],
          // Categorical color scales up to `$series.steps` default to Leaf's theme
          // series tokens; larger domains keep Plot's 10-color palette so categories
          // past `$series.steps` do not silently repeat colors. Ordinal, boolean, and
          // continuous scales keep Plot's own defaults.
          [
            '    if (scheme === undefined && range === undefined) {\n      scheme = type === "ordinal" ? "turbo" : "observable10";\n    }',
            `    if (scheme === undefined && range === undefined) {\n      if (type === "ordinal") scheme = "turbo";\n      else {\n        const leafSeries = ${JSON.stringify(seriesColors())};\n        range = (d) => d.length <= leafSeries.length ? leafSeries : ordinalScheme("observable10");\n      }\n    }`,
          ],
          [
            "    margin,\n" +
              '    marginTop = margin === undefined ? (anchor === "top" ? 30 : 0) : margin,\n' +
              "    marginRight = margin === undefined ? 20 : margin,\n" +
              '    marginBottom = margin === undefined ? (anchor === "bottom" ? 30 : 0) : margin,\n' +
              "    marginLeft = margin === undefined ? 20 : margin,\n" +
              "    label,",
            "    label,\n" +
              "    margin,\n" +
              '    marginTop = margin === undefined ? (anchor === "top" ? (label === null ? 30 : 44) : 0) : margin,\n' +
              "    marginRight = margin === undefined ? 20 : margin,\n" +
              '    marginBottom = margin === undefined ? (anchor === "bottom" ? (label === null ? 30 : 44) : 0) : margin,\n' +
              "    marginLeft = margin === undefined ? 20 : margin,",
          ],
        ],
      },
    ],
    banner: {
      js:
        `/*! @observablehq/plot ${version("@observablehq/plot")} — ISC — https://observablehq.com/plot\n` +
        ` *  bundled with d3 ${version("d3")} — ISC — https://d3js.org */`,
    },
  }),

  // Parsing is needed before a metadata row appears; static rendering waits for
  // textual evidence to open. Independent builds keep the shared public barrel
  // from hoisting the renderer into the parser's eager dependency graph.
  // Pierre's static renderer reads Leaf's syntax module for grammars, Shiki core
  // and the token theme.
  pierre: () => ({
    out: `${packageVendor("diff")}/pierre-diffs.esm.js`,
    entryPoints: {
      "pierre-diffs.esm": input("entries/pierre/entry.mjs"),
      "pierre-parser.esm": input("entries/pierre/parser.mjs"),
    },
    outdir: packageVendor("diff"),
    adapt: [
      {
        // A changed-word mark locates an edit only where the old and new lines are
        // mostly the same. Where most of a pair changed, marks cover most of both
        // lines and point at nothing, so the pair stays two plain rows. The cutoff is
        // delta's `--max-line-distance` default: the share of both lines' characters
        // the word diff removed or added.
        file: /@pierre\/diffs\/dist\/utils\/computeLineDiffRanges\.js$/,
        edits: [
          [
            '\tif (lineDiffType === "word-line") return',
            "\tlet leafChanged = 0;\n" +
              "\tfor (const item of lineDiff) if (item.added || item.removed) leafChanged += item.value.length;\n" +
              "\tif (leafChanged > 0.6 * (deletionLine.length + additionLine.length)) return NO_RANGES;\n" +
              '\tif (lineDiffType === "word-line") return',
          ],
        ],
      },
    ],
    platform: "browser",
    alias: {
      ...Object.fromEntries(
        ["core", "langs", "wasm", "engine/javascript", "engine/oniguruma"].map(
          (name) => [`shiki/${name}`, input("entries/pierre/shiki-leaf.mjs")],
        ),
      ),
      "@pierre/theming/themes": input("entries/pierre/themes-leaf.mjs"),
    },
    external: ["/vendor/syntax.esm.js"],
    target: "chrome105",
    banner: {
      js: `/*! @pierre/diffs ${version("@pierre/diffs")} — Apache-2.0 — licenses: pierre-diffs.LICENSES.txt */`,
    },
  }),

  // The optional file navigator uses Trees' vanilla model and its own shadow-DOM
  // renderer. Upstream includes its styles and Preact runtime; no React wrapper,
  // external stylesheet, or consumer build reaches the page.
  trees: () => ({
    out: `${packageVendor("file-tree")}/pierre-trees.esm.js`,
    entryPoints: [input("entries/trees/entry.mjs")],
    platform: "browser",
    target: "chrome105",
    // Keep upstream's core/override ordering inside the page's vendor tier, so
    // authored styles retain the same precedence as every other widget's.
    adapt: [
      {
        file: /@pierre\/trees\/dist\/model\/FileTreeController\.js$/,
        // Trees treats a nonempty query with no matches as unfiltered, exposing
        // unrelated root rows. The controller must retain an empty filtered set;
        // its existing empty-query branch remains the route back to all files.
        edits: [
          [
            'this.#searchMode === "hide-non-matches" && matchingPathSet.size > 0',
            'this.#searchMode === "hide-non-matches"',
          ],
          [
            'this.#searchMode !== "hide-non-matches" || this.#searchMatchPathSet.size === 0',
            'this.#searchMode !== "hide-non-matches"',
          ],
        ],
      },
      {
        // Trees measures its viewport with getBoundingClientRect, so a reveal target
        // can be fractional (138.16) where the browser holds the box at a device
        // pixel (138, or 138.18 at 110% zoom). Compared exactly, the target never equals
        // where the box stands, so each focus change writes a scroll that moves nothing
        // and stops one under way. A target within a pixel is where the box already stands.
        file: /@pierre\/trees\/dist\/render\/scrollTarget\.js$/,
        edits: [
          [
            "return nextScrollTop === currentScrollTop ? null : nextScrollTop;",
            "return Math.abs(nextScrollTop - currentScrollTop) < 1 ? null : nextScrollTop;",
            3,
          ],
          [
            "return preservedScrollTop === currentScrollTop ? null : preservedScrollTop;",
            "return Math.abs(preservedScrollTop - currentScrollTop) < 1 ? null : preservedScrollTop;",
          ],
        ],
      },
      {
        file: /@pierre\/trees\/dist\/render\/FileTreeView\.js$/,
        // The viewport's clamp compares the box with a maximum computed from the same
        // measure, so at the list's end every scroll and model change writes one too.
        //
        // Upstream (beta.6 and 1.0.0) gives the root `role="tree"`, and the root also
        // holds the search field. A tree may own only tree items and groups, so the
        // field breaks the tree's role for assistive technology. The role moves to
        // the scroller, which holds only the rows; the root keeps the keys and the
        // layout, which `style.js`'s edit below moves with it.
        //
        // A press elsewhere on the page blurs the search, which closes. Trees still
        // counts itself the focus's owner then, so its next draw takes the focus back to
        // a row: the page scrolls to the tree and the press lands on nothing.
        edits: [
          [
            "if (scrollElement.scrollTop > maxScrollTop) scrollElement.scrollTop = maxScrollTop;",
            "if (scrollElement.scrollTop - maxScrollTop >= 1) scrollElement.scrollTop = maxScrollTop;",
          ],
          ['\t\trole: "tree",\n\t\ttabIndex: -1,', "\t\ttabIndex: -1,"],
          [
            '\t\t\t\t"data-file-tree-virtualized-scroll": "true",\n',
            '\t\t\t\t"data-file-tree-virtualized-scroll": "true",\n\t\t\t\trole: "tree",\n',
          ],
          [
            'onBlur: () => {\n\t\t\t\t\t\tif (searchBlurBehavior === "keep" || searchBlurBehavior === "retain" && !searchInputUserInteractedRef.current) return;\n',
            'onBlur: (event) => {\n\t\t\t\t\t\tif (searchBlurBehavior === "keep" || searchBlurBehavior === "retain" && !searchInputUserInteractedRef.current) return;\n\t\t\t\t\t\tif (!rootRef.current?.contains(event.relatedTarget)) domFocusOwnerRef.current = false;\n',
          ],
        ],
      },
      {
        file: /@pierre\/trees\/dist\/style\.js$/,
        edits: [
          ['[role=\\"tree\\"] {', '[data-file-tree-virtualized-root=\\"true\\"] {'],
        ],
      },
      {
        file: /@pierre\/trees\/dist\/utils\/cssWrappers\.js$/,
        edits: [
          [
            "return `${LAYER_ORDER}\n@layer base {\n  ${coreCSS}\n}`;",
            "return `@layer lf-base {\n${LAYER_ORDER}\n@layer base {\n  ${coreCSS}\n}\n}`;",
          ],
          [
            "return `${LAYER_ORDER}\n@layer unsafe {\n  ${unsafeCSS}\n}`;",
            "return `@layer lf-base {\n${LAYER_ORDER}\n@layer unsafe {\n  ${unsafeCSS}\n}\n}`;",
          ],
        ],
      },
    ],
    banner: {
      js: `/*! @pierre/trees ${version("@pierre/trees")} — Apache-2.0 — licenses: pierre-trees.LICENSES.txt */`,
    },
  }),
} satisfies Record<string, () => BundleSpec>;

/** One bundle's outputs, keyed by repository path, with the license notices of any
 * packages it carries last. */
async function bundle(spec: BundleSpec): Promise<Map<string, Buffer>> {
  const {
    out,
    adapt: adaptations = [],
    inlined,
    notice,
    licenses,
    plugins = [],
    ...options
  } = spec;
  const result = await build({
    absWorkingDir: root,
    ...(options.outdir ? {} : { outfile: out }),
    plugins: [adapt(adaptations), ...plugins],
    bundle: true,
    format: "esm",
    minify: true,
    legalComments: "inline",
    // A page runs every bundle, and an element with id="process" is a global, so
    // `typeof process` there finds an object with no `env`. vscode-textmate reads
    // `process.env` whenever `process` is defined, and highlighting threw. Defining
    // `process` turns off esbuild's own `NODE_ENV` for minified browser builds, so
    // that is stated too.
    define: { process: "undefined", "process.env.NODE_ENV": '"production"' },
    logLevel: "warning",
    ...options,
    metafile: true,
    write: false,
  });
  const outputs = new Map<string, Buffer>(
    result.outputFiles.map((file) => [
      path.relative(root, file.path).split(path.sep).join("/"),
      Buffer.from(file.contents),
    ]),
  );
  for (const [name, bytes] of outputs)
    if (name.endsWith(".js")) checkModule(bytes.toString(), name);
  // A bundle that only passes another's names on carries nothing to credit.
  const packages = bundledPackages(result.metafile, root, inlined);
  if (!packages.length && !notice) return outputs;
  const title = path.posix.basename(out).split(".")[0] ?? path.posix.basename(out);
  outputs.set(
    `${path.posix.dirname(out)}/${title}.LICENSES.txt`,
    Buffer.from(
      licenseNotices(title, packages, licenses) +
        (notice ? `\n${readFileSync(notice, "utf8")}` : ""),
    ),
  );
  return outputs;
}

/**
 * The table of the grammars `syntax` bundles, an internal shared module
 * (`runtime/shared/syntax-languages.js`): a literal import for each, so an export binds
 * it, and each name and alias Shiki gives a grammar, which a `language-…` class names,
 * read here so that identifying a block loads no grammar. Both come from this build,
 * which a page's grammars need anyway, so the browser doesn't read `$languages.names`
 * itself.
 */
async function syntaxLoaders(): Promise<Buffer> {
  const names = languages();
  const labels: Record<string, string> = {};
  for (const name of names) {
    const mod = (await import(`@shikijs/langs/${name}`)) as {
      default: readonly ShikiGrammar[];
    };
    const grammar = mod.default.find(
      (entry) => entry.name === name || entry.aliases?.includes(name),
    );
    if (!grammar) throw new Error(`@shikijs/langs/${name} has no matching grammar`);
    for (const label of [grammar.name, ...(grammar.aliases ?? [])])
      labels[label] = name;
  }
  return Buffer.from(
    "// Generated by build/vendor.ts from registry.json's $languages.\n" +
      '/** @type {Record<string, () => Promise<{default: import("@shikijs/core").LanguageRegistration[]}>>} */\n' +
      "// prettier-ignore\nexport const syntaxLanguages = {\n" +
      names
        .map((name) => `  "${name}": () => import("/vendor/syntax/${name}.js"),\n`)
        .join("") +
      "};\n" +
      `/** @type {Record<string, string>} */\n// prettier-ignore\nexport const syntaxLanguageNames = ${JSON.stringify(labels)};\n`,
  );
}

/** Effect UI adaptations shared between the browser vendor build and runtime tests. */
export const effectUiAdaptations = (): readonly Adaptation[] => bundles.effect().adapt;

const isThirdPartySpecifier = (specifier: string): boolean =>
  specifier !== "bun" && !specifier.startsWith("bun:") && !isBuiltin(specifier);

const SERVER_VENDOR_ENTRIES: readonly string[] = [
  "server/main.ts",
  "worker/server/main.ts",
  "worker/server/answer-choice.ts",
];

interface ServerBundleExtra {
  readonly external?: readonly string[];
  readonly plugins?: Plugin[];
  readonly banner?: string;
  readonly extraNotices?: readonly {
    readonly header: string;
    readonly filePath: string;
  }[];
}

/**
 * Tree-shaken server vendor outputs under `server/vendor/`: bundles the server
 * entry points with `packages: "external"` to discover reachable third-party
 * imports, validates dynamic imports against the original reachable TypeScript
 * inputs, writes one minified ESM bundle (`effect.js`) for disjoint named
 * imports, one standalone bundle per namespace-imported package (e.g.
 * `parse5.js`), `tsconfig.json` for Bun's `--tsconfig-override`, and
 * `<name>.LICENSES.txt` notices.
 */
export async function serverVendorOutputs(
  directory = root,
  entries: readonly string[] = SERVER_VENDOR_ENTRIES,
): Promise<Map<string, Buffer>> {
  // Loaded here because Bun never frees a test file's page once a module it imports has
  // loaded this native parser, and the runtime tests' preload imports this module.
  const { parseSync, Visitor } = await import("oxc-parser");
  const traced = await build({
    absWorkingDir: directory,
    entryPoints: entries.map((entry) => path.join(directory, entry)),
    outdir: path.join(directory, ".traced"),
    bundle: true,
    format: "esm",
    platform: "node",
    packages: "external",
    external: ["bun", "bun:*", "node:*"],
    metafile: true,
    write: false,
    logLevel: "warning",
  });

  const allowedDynamicImports = new Set([
    "playwright-core",
    "effect",
    "effect/cli",
    "@effect/platform-bun",
  ]);
  const lazySpecs = new Set<string>();
  for (const { imports } of Object.values(traced.metafile.inputs))
    for (const { path: spec, kind, external } of imports) {
      if (kind !== "require-call" || !external || !isThirdPartySpecifier(spec))
        continue;
      if (spec !== "amaro") {
        throw new Error(
          `server/vendor forbids require(${JSON.stringify(spec)}); only approved vendor specifiers are allowed`,
        );
      }
      lazySpecs.add(spec);
    }
  for (const relInput of Object.keys(traced.metafile.inputs).sort()) {
    if (!/\.(?:[cm]?[jt]s|tsx|jsx)$/.test(relInput)) continue;
    const absInput = path.resolve(directory, relInput);
    const sourceText = await readFile(absInput, "utf8");
    const { program: inputProgram, errors: inputErrors } = parseSync(
      relInput,
      sourceText,
    );
    const firstInputError = inputErrors[0];
    if (firstInputError) throw new Error(`${relInput}: ${firstInputError.message}`);
    new Visitor({
      ImportExpression(node) {
        const src = node.source;
        const target =
          src.type === "MemberExpression" &&
          !src.computed &&
          src.property.type === "Identifier" &&
          src.property.name === "href"
            ? src.object
            : src;
        // A file the user names, which no bundle could hold.
        if (
          target.type === "CallExpression" &&
          target.callee.type === "Identifier" &&
          target.callee.name === "pathToFileURL"
        ) {
          return;
        }
        const raw = sourceText.slice(src.start, src.end).trim();
        if (src.type !== "Literal" || typeof src.value !== "string") {
          throw new Error(
            `${relInput}: server/vendor forbids non-literal dynamic import(${raw})`,
          );
        }
        const spec = src.value;
        if (spec.startsWith("./") || spec.startsWith("../")) return;
        if (!allowedDynamicImports.has(spec)) {
          throw new Error(
            `${relInput}: server/vendor forbids dynamic import(${raw}); only literal relative imports and approved vendor specifiers are allowed`,
          );
        }
        lazySpecs.add(spec);
      },
    }).visit(inputProgram);
  }

  const namedBySpec = new Map<string, Set<string>>();
  const namespaces = new Set<string>();
  const defaults = new Set<string>();
  const effectModules = new Map<string, string>();
  const addNamed = (spec: string, name: string): void => {
    let set = namedBySpec.get(spec);
    if (!set) namedBySpec.set(spec, (set = new Set()));
    set.add(name);
  };

  for (const outputFile of traced.outputFiles) {
    const outputName = path.relative(directory, outputFile.path);
    const { module: facts, errors } = parseSync(outputName, outputFile.text);
    const firstError = errors[0];
    if (firstError) throw new Error(`${outputName}: ${firstError.message}`);

    for (const imp of facts.staticImports) {
      const spec = imp.moduleRequest.value;
      if (!isThirdPartySpecifier(spec)) continue;
      if (imp.entries.length === 0)
        throw new Error(`Unsupported side-effect import "${spec}" in server/`);
      for (const entry of imp.entries) {
        const effectModule = /^effect\/([A-Z]\w*)$/.exec(spec)?.[1];
        if (effectModule && entry.importName.kind === "NamespaceObject") {
          effectModules.set(spec, effectModule);
          addNamed("effect", effectModule);
        } else if (entry.importName.kind === "NamespaceObject") {
          namespaces.add(spec);
          namedBySpec.delete(spec);
        } else if (entry.importName.kind === "Default") {
          defaults.add(spec);
          namedBySpec.delete(spec);
        } else if (entry.importName.kind === "Name" && entry.importName.name) {
          if (!namespaces.has(spec) && !defaults.has(spec))
            addNamed(spec, entry.importName.name);
        } else {
          throw new Error(
            `Unsupported ${entry.importName.kind} import from "${spec}" in server/; extend build/vendor.ts`,
          );
        }
      }
    }
  }

  const effectLines: string[] = [];
  const paths: Record<string, string[]> = {};
  for (const spec of [...namedBySpec.keys()].sort()) {
    const symbols = [...(namedBySpec.get(spec) ?? [])].sort();
    effectLines.push(`export { ${symbols.join(", ")} } from ${JSON.stringify(spec)};`);
    paths[spec] = ["./effect.js"];
  }

  // @cfworker/json-schema declares MIT in package.json but keeps LICENSE.md at its
  // monorepo root instead of inside the published package tarball.
  const serverLicenseFallbacks: Record<string, string> = {
    "@cfworker/json-schema": input("entries/cfworker-json-schema.LICENSE.txt"),
  };
  const outputs = new Map<string, Buffer>();
  const bundleOne = async (
    stem: string,
    contents: string,
    extra: ServerBundleExtra = {},
  ): Promise<void> => {
    const result = await build({
      absWorkingDir: directory,
      stdin: { contents, resolveDir: directory, loader: "js" },
      outfile: path.join(directory, `${SERVER_VENDOR_DIR}/${stem}.js`),
      bundle: true,
      format: "esm",
      platform: "node",
      minify: true,
      legalComments: "inline",
      external: ["bun", "bun:*", "node:*", ...(extra.external ?? [])],
      // Bun makes no bytecode of a script that names `import.meta`
      // (`server/platform/build.ts`). Effect takes the same from `process.env`.
      define: { "import.meta.env": "undefined" },
      plugins: extra.plugins ?? [],
      metafile: true,
      write: false,
      logLevel: "warning",
      banner: {
        js:
          extra.banner ??
          `/*! Leaf server vendor bundle (${stem}) — licenses: ${stem}.LICENSES.txt */`,
      },
    });
    const outputFile = result.outputFiles[0];
    if (!outputFile) throw new Error(`esbuild produced no output for ${stem}`);
    outputs.set(`${SERVER_VENDOR_DIR}/${stem}.js`, Buffer.from(outputFile.contents));
    const baseNotices = licenseNotices(
      stem,
      bundledPackages(result.metafile, directory),
      serverLicenseFallbacks,
    );
    const extraSections = (extra.extraNotices ?? []).map(
      ({ header, filePath }) =>
        `\n===== ${header} =====\n${readFileSync(filePath, "utf8").replaceAll("\r\n", "\n").trim()}\n`,
    );
    outputs.set(
      `${SERVER_VENDOR_DIR}/${stem}.LICENSES.txt`,
      Buffer.from(baseNotices + extraSections.join("")),
    );
  };

  if (effectLines.length > 0) await bundleOne("effect", `${effectLines.join("\n")}\n`);

  // A module that leaf.page's Worker shares imports `effect/Schema` rather than
  // `{ Schema }` from `effect`, of which the Worker's bundle would keep every export.
  // Here that address answers with `effect.js`'s own copy.
  for (const [spec, name] of effectModules) {
    const file = `effect-${name}.cjs`;
    outputs.set(
      `${SERVER_VENDOR_DIR}/${file}`,
      Buffer.from(`module.exports = require("./effect.js").${name};\n`),
    );
    paths[spec] = [`./${file}`];
  }

  for (const spec of [...new Set([...namespaces, ...defaults])].sort()) {
    const stem = spec.replace(/^@/, "").replace(/[^A-Za-z0-9._-]+/g, "-");
    if (stem === "effect" || outputs.has(`${SERVER_VENDOR_DIR}/${stem}.js`))
      throw new Error(`Server vendor filename collision for "${spec}" (${stem}.js)`);
    const lines: string[] = [];
    if (defaults.has(spec))
      lines.push(`export { default } from ${JSON.stringify(spec)};`);
    if (namespaces.has(spec)) lines.push(`export * from ${JSON.stringify(spec)};`);
    await bundleOne(stem, `${lines.join("\n")}\n`);
    paths[spec] = [`./${stem}.js`];
  }

  if (lazySpecs.has("amaro")) {
    const amaroRoot = path.join(directory, "node_modules", "amaro");
    await bundleOne("amaro", 'export { transformSync } from "amaro";\n', {
      extraNotices: [
        {
          header: "amaro: dist/LICENSE",
          filePath: path.join(amaroRoot, "dist", "LICENSE"),
        },
      ],
    });
    paths["amaro"] = ["./amaro.js"];
  }

  if (lazySpecs.has("playwright-core")) {
    const pwRoot = path.join(directory, "node_modules", "playwright-core");
    const pwPkg: unknown = JSON.parse(
      readFileSync(path.join(pwRoot, "package.json"), "utf8"),
    );
    const pwBrowsers: unknown = JSON.parse(
      readFileSync(path.join(pwRoot, "browsers.json"), "utf8"),
    );
    await bundleOne(
      "playwright-core",
      'export * from "playwright-core";\nexport { default } from "playwright-core";\n',
      {
        external: [
          "chromium-bidi",
          "chromium-bidi/*",
          "electron",
          "electron/*",
          "bufferutil",
          "utf-8-validate",
        ],
        plugins: [
          adapt([
            {
              file: /playwright-core[/\\]lib[/\\]coreBundle\.js$/,
              edits: [
                [
                  'packageJSON = require(import_path8.default.join(packageRoot, "package.json"));',
                  `packageJSON = ${JSON.stringify(pwPkg)};`,
                ],
                [
                  'registry = new Registry(require(import_path19.default.join(packageRoot, "browsers.json")));',
                  `registry = new Registry(${JSON.stringify(pwBrowsers)});`,
                ],
                // On macOS, Chrome clones its app at each launch, to stay validly signed if
                // an update lands while it runs, and deletes the clone only when it closes
                // itself. Leaf kills its browsers (`endBrowser`) within seconds, so each
                // clone would stay until the Mac restarts, and macOS shows the user
                // "Verifying “Google Chrome.app.bundle”…" for them. Playwright's own list
                // takes the feature because Chrome obeys only the last `--disable-features`.
                [
                  '"msEdgeUpdateLaunchServicesPreferredVersion"\n    ]',
                  '"msEdgeUpdateLaunchServicesPreferredVersion",\n      "MacAppCodeSignClone"\n    ]',
                ],
              ],
            },
          ]),
        ],
        banner:
          "/*! Leaf server vendor bundle (playwright-core) — licenses: playwright-core.LICENSES.txt */\n" +
          'import { createRequire as __leafCreateRequire } from "node:module";\n' +
          "const require = __leafCreateRequire(import.meta.url);\n" +
          "const __dirname = import.meta.dirname;\n" +
          "const __filename = import.meta.filename;",
        extraNotices: [
          {
            header: "playwright-core: ThirdPartyNotices.txt",
            filePath: path.join(pwRoot, "ThirdPartyNotices.txt"),
          },
          {
            header: "playwright-core: lib/utilsBundle.js.LICENSE",
            filePath: path.join(pwRoot, "lib", "utilsBundle.js.LICENSE"),
          },
          {
            header: "playwright-core: lib/webp_codec.LICENSE",
            filePath: path.join(pwRoot, "lib", "webp_codec.LICENSE"),
          },
        ],
      },
    );
    paths["playwright-core"] = ["./playwright-core.js"];
  }

  const sortedPaths = Object.fromEntries(
    Object.entries(paths).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  outputs.set(
    SERVER_VENDOR_CONFIG,
    Buffer.from(
      `${JSON.stringify({ compilerOptions: { paths: sortedPaths } }, null, 2)}\n`,
    ),
  );
  return outputs;
}

/** Every bundle's outputs, and the library's syntax table, keyed by repository path. */
export async function vendorOutputs(): Promise<Map<string, Buffer>> {
  const built = await Promise.all(Object.values(bundles).map((spec) => bundle(spec())));
  return new Map([
    ...built.flatMap((outputs) => [...outputs]),
    [SYNTAX_LANGUAGES, await syntaxLoaders()],
  ]);
}

/** Resolve a vendored public module to the entry that selects its native exports.
 * The checker follows the installed dependency's declarations through that entry. */
export function vendorTypePaths(): Record<string, string[]> {
  const paths: Record<string, string[]> = {};
  for (const create of Object.values(bundles)) {
    const { out, entryPoints } = create();
    if (!out.endsWith(".js")) continue;
    if (Array.isArray(entryPoints)) {
      paths[`/vendor/${path.basename(out)}`] = [...entryPoints];
      continue;
    }
    for (const [name, entry] of Object.entries(entryPoints))
      paths[`/vendor/${name}.js`] = [
        path.isAbsolute(entry)
          ? entry
          : fileURLToPath(import.meta.resolve(entry)).replace(/\.mjs$/, ".d.mts"),
      ];
  }
  return paths;
}
