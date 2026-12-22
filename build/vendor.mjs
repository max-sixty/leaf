/**
 * The third-party bundles Leaf ships outside the browser framework.
 *
 * Nothing builds them at install time, so they are tracked. The files under
 * `browser/vendor/` and each package's own `vendor/` are page payload:
 * `page init` copies them into a page directory and a user's browser runs them. A
 * vendored library is payload of the package whose widget draws with it, not of the
 * layer: Pele and Pierre reach a page only when it selects `diagram` or `diff`.
 *
 * Each row of `bundles` bundles only what its consumer needs, from the installed
 * packages and the registry's declarations; a directory under `build/entries/` named
 * after a row holds that row's inputs. A `.patch` beside this file starts with the
 * name of the row that applies it. Every version a bundle carries is the one
 * `pnpm-lock.yaml` resolved: `package.json` names each package an entry imports, and
 * the lock settles the rest of the closure. An upstream module a bundle adapts is
 * edited as esbuild loads it, through `adapt`: a `seam` replaces text that must occur
 * exactly as often as stated, and a `.patch` beside this file applies a recorded
 * upstream backport. A changed seam, a patch that no longer applies, or an adaptation
 * whose module the bundle no longer loads fails the build, so an upgrade rechecks
 * each one. `node_modules` is never written.
 *
 * Every output passes through `build/browser/shipped.mjs`: it refuses a module an
 * export cannot load, and each bundle's `<name>.LICENSES.txt` states the packages that
 * reached it. `build/browser/build.mjs` writes and checks these outputs with its own.
 */
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyPatch, parsePatch } from "diff";
import { build } from "./esbuild.mjs";
import { bundledPackages, checkModule, licenseNotices } from "./browser/shipped.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const assets = "browser";
const packageVendor = (name) => `packages/${name}/vendor`;
const input = (file) => path.join(root, "build", file);

/** The installed version of a package, which is the one the lock resolved. */
const version = (name) =>
  JSON.parse(
    readFileSync(path.join(root, "node_modules", name, "package.json"), "utf8"),
  ).version;

/** The registry's language names, the vocabulary `page check` accepts. */
const registry = () =>
  JSON.parse(readFileSync(path.join(root, assets, "registry.json"), "utf8"));
const languages = () => registry().$languages.names;
const seriesColors = () =>
  Array.from(
    { length: registry().$series.steps },
    (_, i) => `var(--lf-series-${i + 1})`,
  );

/** Replace text an upstream module must contain exactly `count` times. */
export function seam(source, original, replacement, what, count = 1) {
  if (source.split(original).length - 1 !== count)
    throw new Error(`${what} seam changed: ${original}`);
  return source.replaceAll(original, replacement);
}

/** Apply recorded patches to the modules they name, in order. */
function patches(...files) {
  const recorded = files.flatMap((file) =>
    parsePatch(readFileSync(input(file), "utf8")).map((patch) => ({
      file,
      patch,
      module: patch.newFileName.slice(patch.newFileName.indexOf("node_modules/")),
    })),
  );
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  return {
    file: new RegExp(`(?:${recorded.map(({ module }) => escape(module)).join("|")})$`),
    edit: (source, at) =>
      recorded
        .filter(({ module }) => at.endsWith(module))
        .reduce((text, { file, patch }) => {
          const patched = applyPatch(text, patch);
          if (patched === false) throw new Error(`${file} no longer applies to ${at}`);
          return patched;
        }, source),
  };
}

/**
 * An esbuild plugin editing upstream modules as they load. Each adaptation names
 * the modules it edits by path, one adaptation to a module; one that edits nothing in
 * a build fails it. An edited module loads as the build's `loader` option says for its
 * extension, as a stylesheet bundled as text does.
 */
export function adapt(adaptations) {
  const used = new Set();
  return {
    name: "leaf-adapt",
    setup(builder) {
      adaptations.forEach(({ file, edit }, index) =>
        builder.onLoad({ filter: file }, async ({ path: at }) => {
          used.add(index);
          return {
            contents: await edit(await readFile(at, "utf8"), at),
            resolveDir: path.dirname(at),
            // esbuild reads what a plugin returns as JavaScript unless told otherwise.
            loader: builder.initialOptions.loader?.[path.extname(at)],
          };
        }),
      );
      builder.onEnd((result) => {
        if (result.errors.length) return;
        for (const [index, { file }] of adaptations.entries())
          if (!used.has(index)) throw new Error(`no module matches adaptation ${file}`);
      });
    },
  };
}

/** Bind side-effect-free libraries to the shared module a page serves at `target`. */
const bindTo = (filter, target) => ({
  name: `leaf-bind ${target}`,
  setup(builder) {
    builder.onResolve({ filter }, () => ({
      path: target,
      external: true,
      sideEffects: false,
    }));
  },
});

/**
 * Leaf's edits to CodeMirror, which every bundle holding CodeMirror's core applies:
 * the runtime's, for its comment fields, and the file editor's own.
 */
const codemirrorAdaptations = (fullViewport = false) => [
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
  // give these editors the window, which a drag at the window's foot would scroll, and
  // which the measure would scroll by the height a draft gives up at the page's end.
  // CodeMirror 6.44.2.
  {
    file: /@codemirror\/view\/dist\/index\.js$/,
    edit: (source) => {
      let edited = seam(
        seam(
          source,
          "Math.abs(contentWidth - oldContentWidth) > oracle.charWidth",
          "Math.abs(Math.max(5, contentWidth / oracle.charWidth) - oracle.lineLength) > 1",
          "CodeMirror wrapping measurement",
        ),
        "                x = cur;\n            cur = cur.assignedSlot || cur.parentNode;",
        `                x = cur;
            if (getComputedStyle(cur).position == "fixed" && !cur.offsetParent) {
                y = y || cur;
                if (getX) x = x || cur;
                break;
            }
            cur = cur.assignedSlot || cur.parentNode;`,
        "CodeMirror scroll walk",
      );
      // CodeMirror 6.44.3 reads a line break after a line's DOM only when
      // `isEmptyToEnd` finds content after it, and that check counts a line with no
      // next sibling as empty, as the last line inside a `BlockWrapper` is. Letters
      // typed at the end of such a line then join it to the next one: a list item in
      // a comment field or draft swallows the line break after it. Read the break
      // from the line's tile alone, as 6.44.2 did.
      edited = seam(
        edited,
        "if ((tile ? tile.breakAfter : isBlockElement(cur)) && !isEmptyToEnd(cur, end))",
        "if (tile ? tile.breakAfter : isBlockElement(cur) && !isEmptyToEnd(cur, end))",
        "CodeMirror line break after a wrapper's last line",
      );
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
      // seam stays until an upgrade's listener stops measuring. CodeMirror 6.44.3.
      edited = seam(
        edited,
        `        this.view.inputState.runHandlers("scroll", e);
        if (this.intersecting)
            this.view.measure();`,
        `        this.view.inputState.runHandlers("scroll", e);
        if (this.intersecting)
            this.view.requestMeasure();`,
        "CodeMirror measure on scroll",
      );
      // The runtime's editor draws the whole document. A draft's editor stands in the
      // page's flow in place of a body the page drew whole. CodeMirror, which has no
      // option for this, draws only the lines near the window and stands an estimated
      // height in for the rest, so opening a draft scrolled past its top would move the
      // words on screen by the estimate's error. The file editor's bundle keeps
      // CodeMirror's viewport for the long files it scrolls in a box of its own.
      // CodeMirror 6.44.2.
      if (fullViewport)
        edited = seam(
          seam(
            seam(
              edited,
              "    getViewport(bias, scrollTarget) {",
              "    getViewport(bias, scrollTarget) {\n        return new Viewport(0, this.state.doc.length);",
              "CodeMirror full viewport",
            ),
            "    viewportIsAppropriate({ from, to }, bias = 0) {",
            "    viewportIsAppropriate({ from, to }, bias = 0) {\n        return from == 0 && to == this.state.doc.length;",
            "CodeMirror full viewport check",
          ),
          "    ensureLineGaps(current, mayMeasure) {",
          "    ensureLineGaps(current, mayMeasure) {\n        return [];",
          "CodeMirror full viewport line gaps",
        );
      // Omit empty `cm-widgetBuffer` images around hidden `NullWidget` replacements
      // (`Decoration.replace({})`) and text-only `Spelled` entity widgets (`noBuffer`).
      // An `<img>` between adjacent text nodes breaks HarfBuzz kerning and ligatures
      // across hidden Markdown syntax and entities (`[sparkjoy](…),`, `~~stray~~,`,
      // `y\,`, `&ldquo;A&rdquo;`), shifting words by 1–4 px on edit-mode entry and
      // introducing spurious line-break opportunities. Interactive/replaced widgets
      // and unrevealed soft-break joints keep their buffers.
      // CodeMirror 6.44.2.
      if (fullViewport)
        edited = seam(
          seam(
            edited,
            `        if (!noSpace && !(widget.flags & 16 /* TileFlag.Before */))
            parent.append(this.getBuffer(1));`,
            `        if (!noSpace && !(widget.flags & 16 /* TileFlag.Before */) && !widget.isHidden && !widget.widget.noBuffer)
            parent.append(this.getBuffer(1));`,
            "CodeMirror hidden replace leading buffer",
          ),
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
          "CodeMirror hidden replace trailing buffer",
        );
      return edited;
    },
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
    edit: (source) => {
      const generation =
        "for (let prop in spec) render(splitSelector(prop), spec[prop], this.rules)";
      const placing = "target.insertBefore(this.styleTag, target.firstChild)";
      return seam(
        seam(
          source,
          generation,
          generation +
            '\n    this.rules = ["@layer lf-base {\\n" + this.getRules() + "\\n}"]',
          "CodeMirror style-module generation",
        ),
        placing,
        "target.appendChild(this.styleTag)",
        "CodeMirror style-module placement",
      );
    },
  },
];

/**
 * Each bundle, by name. A row's `out` is its first output, which names the bundle's
 * license notices. Rows give esbuild either `entry`, a module's source, or their own
 * entry points, and may add `adapt`ations, esbuild options, and a `place` for an
 * output committed outside the build's directory, and name in `inlined` the packages
 * a prebuilt input carries inside it, which no input names (`bundledPackages`), and
 * in `notice` the license file of an input no package ships. A `copy` row takes a
 * published file as it stands instead, and may `finish` it.
 */
const bundles = {
  // Browser-native DOM rasterization, loaded only when capturing a page region.
  snapdom: () => ({
    out: `${assets}/vendor/snapdom.esm.js`,
    entryPoints: [input("entries/snapdom/entry.mjs")],
  }),

  // Effect and Effect UI, the component model widgets and chrome draw with
  // (runtime/effect-widget.js; browser/AGENTS.md, "Renderers"). One module, so a page
  // runs one Effect runtime.
  // The `production` condition picks Effect UI's builds without its development
  // checks and hot reload, which read session storage and scan every root at each
  // mount.
  //
  // Works around Effect: Effect UI creates MathML elements as XHTML.
  //   `dom.js`: Effect UI creates SVG elements in the SVG namespace but omits MathML
  //   (creating `<math>` and its descendants as XHTML). The seam adds HTML5 MathML
  //   namespace creation, `fits`, and case-preserving MathML attribute normalization
  //   (`definitionURL`). Removed by Effect UI creating MathML in its namespace
  //   (Effect-TS/effect#11760).
  //
  // Works around Effect: a text write collapses every selection in the node.
  //   `dom.js`: Effect UI writes a text node's new words as its whole `data`, which
  //   collapses every Range in the node to its start: the user's selection in words a
  //   live revision kept goes, when the revision rewrites other words of the same text
  //   node (runtime/records/leaf-root.js). The seam writes only the run between the
  //   words the two share at either end (`replaceData`), so a selection on either side
  //   stays put. Removed by Effect UI writing only the changed run, or by a Leaf design
  //   that preserves selections across live revisions without the seam (not filed; React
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
  //   never hears the close. The seam leaves such a dialog closed until its `close`
  //   event has reached the Model, whose prop then decides; a dialog the host closed
  //   itself, as `pause` does, still reopens. Removed by Effect UI waiting for that
  //   `close` before showing the dialog again (not filed).
  //
  // Works around Effect: dirty and reader lookups scan the whole tree.
  //   `sharedRun.js` & `kernel.js`: Effect UI finds dirty ancestors by scanning every
  //   dirty instance (`renderAbove`), and `tree.drawn` scans every reader in the tree
  //   whenever a bound child (`Component.child` / `Component.childMany`) is placed or
  //   unplaced. Indexing dirty instances by `inst.path` keeps `renderAbove` `O(depth)`,
  //   and indexing readers by their bound ancestors (`byBound` WeakMap) keeps
  //   `tree.drawn` `O(readers inside kept)` instead of `O(total readers)`. Count guards
  //   on `readers.add`/`delete`, `made.readers`, and `dirty.push` fail the build if an
  //   upgrade adds one outside these seams. Removed by Effect UI indexing dirty
  //   ancestors and bound-child readers (not filed).
  //
  // Works around Effect: Atom.batch rebuilds kept-alive atoms nothing reads.
  //   `effect-ui-atom-batch.patch`: local fix for Effect-TS/effect#11584 (carrying the
  //   change from Effect-TS/effect#11585, closed unmerged while #11584 settles the
  //   intended behavior), so `Atom.batch` leaves unobserved lazy atoms stale until read
  //   while still rebuilding observed atoms and atoms written during the batch (`Atom.fn`
  //   / `Atom.fnSync`). Removed by an Effect release that fixes Effect-TS/effect#11584.
  //
  // Works around Effect: a settled lazy child keeps removed nodes alive.
  //   `kernel.js` `settle`: `Kernel.settle` mounts a settled child outside any draw, so
  //   the entry it pushes on the module-wide stack of children born in a draw (`born`,
  //   which `paint` and `render` truncate) stays for the session and keeps settled nodes
  //   alive after a revision removes them. `settle` truncates `born` as `paint` does.
  //   Removed by Effect's `settle` truncating `born` (not filed).
  //
  // Works around Effect: a dropped row lands away from its marked place.
  //   `sortableDrag.js`: `Sortable` reads the slot under the pointer as the pointer moves
  //   and again as it lets go, so a scroll, or content arriving above, leaves the marked
  //   place behind and then drops the row at another. One seam reads the slot as anything
  //   scrolls, and the other drops at the marked place unless the pointer itself moved.
  //   Reading it every frame instead loses wheel ticks in WebKit. Removed by Effect doing
  //   both (not filed).
  //
  // Works around Effect: a drag past a scroller's edge stops scrolling it.
  //   `sortableDrag.js`: `scrollNear` scrolls only what the pointer stands inside, so a
  //   row held in the page's margin beside a board, or over the browser's own toolbar,
  //   scrolls nothing. The seam reads a pointer past an edge as on it, and off every
  //   list starts from the element that holds them. Removed by Effect doing so (not
  //   filed).
  "effect-ui": () => ({
    out: `${assets}/vendor/effect-ui.js`,
    entryPoints: [input("entries/effect-ui/entry.mjs")],
    conditions: ["production"],
    adapt: [
      {
        file: /effect\/dist\/ui\/html\/internal\/dom\.js$/,
        edit: (source) =>
          [
            [
              'export const SVG = "http://www.w3.org/2000/svg";',
              'export const SVG = "http://www.w3.org/2000/svg";\n' +
                "/** @internal */\n" +
                'export const MATHML = "http://www.w3.org/1998/Math/MathML";\n' +
                'const HTML_NS = "http://www.w3.org/1999/xhtml";\n' +
                'const MATHML_TEXT = /*#__PURE__*/new Set(["mi", "mo", "mn", "ms", "mtext"]);\n' +
                "/** @internal */\n" +
                "export const inMath = (parent, tag) => {\n" +
                "  if (parent?.namespaceURI !== MATHML) return false;\n" +
                "  const name = parent.localName;\n" +
                '  if (name === "annotation-xml") {\n' +
                '    if (tag === "svg") return false;\n' +
                '    const encoding = parent.getAttribute("encoding")?.toLowerCase();\n' +
                '    return encoding !== "text/html" && encoding !== "application/xhtml+xml";\n' +
                "  }\n" +
                '  if (MATHML_TEXT.has(name)) return tag === "mglyph" || tag === "malignmark";\n' +
                "  return true;\n" +
                "};\n" +
                'const namespaceOf = (parent, tag) => inSvg(parent) ? SVG : inMath(parent, tag) ? MATHML : tag === "svg" ? SVG : tag === "math" ? MATHML : HTML_NS;',
              "Effect UI MathML namespace",
            ],
            [
              'export const fits = (parent, node) => node.nodeType !== 1 || (node.localName === "svg" || inSvg(parent)) === (node.namespaceURI === SVG);',
              "export const fits = (parent, node) => node.nodeType !== 1 || node.namespaceURI === namespaceOf(parent, node.localName);",
              "Effect UI MathML fits",
            ],
            [
              "return html === name || element.namespaceURI !== SVG ? html : attributeName(name, true);",
              "return html === name || element.namespaceURI !== SVG && element.namespaceURI !== MATHML ? html : attributeName(name, true);",
              "Effect UI MathML attributeOf",
            ],
            [
              'if (tag === "svg" || inSvg(parent)) return document.createElementNS(SVG, tag);',
              "const ns = namespaceOf(parent, tag);\n" +
                "      if (ns !== HTML_NS) return document.createElementNS(ns, tag);",
              "Effect UI MathML createElement",
            ],
            [
              "return node.namespaceURI === SVG ? attrs : canonicalAttrs(attrs);",
              "return node.namespaceURI === SVG || node.namespaceURI === MATHML ? attrs : canonicalAttrs(attrs);",
              "Effect UI MathML normalizeAttrs",
            ],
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
              "Effect UI text writes",
            ],
            [
              "  const showDialog = (dialog, want) => {\n    adoptShowing(dialog);\n",
              "  const showDialog = (dialog, want) => {\n" +
                "    if (want !== false && !dialog.open && showings.get(dialog)?.at(-1)?.closed === false) return;\n" +
                "    adoptShowing(dialog);\n",
              "Effect UI dialog closed elsewhere",
            ],
          ].reduce(
            (edited, [original, replacement, what]) =>
              seam(edited, original, replacement, what),
            source,
          ),
      },
      {
        file: /effect\/dist\/ui\/internal\/sharedRun\.js$/,
        edit: (source) =>
          [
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
          ].reduce(
            /** @param {string} edited @param {[string, string, number?]} entry */
            (edited, [original, replacement, count]) =>
              seam(edited, original, replacement, "Effect UI shared index", count),
            source,
          ),
      },
      {
        file: /effect\/dist\/ui\/internal\/kernel\.js$/,
        edit: (source) =>
          [
            ["dirty.push(", "dirty.push(", 1],
            [
              "  inst.tree.dirty.push(inst);",
              "  const dirty = inst.tree.dirty;\n" +
                "  dirty.push(inst);\n" +
                "  const byPath = (dirty.byPath ??= new Map());\n" +
                "  const same = byPath.get(inst.path);\n" +
                "  if (same === undefined) byPath.set(inst.path, [inst]);\n" +
                "  else same.push(inst);",
            ],
            [
              "    for (let index = 0; index < dirty.length; index++) {\n" +
                "      const at = dirty[index];\n" +
                '      if (at.dirty && path.startsWith(at.path + "/")) above.push(at);\n' +
                "    }",
              '    for (let end = path.indexOf("/"); end !== -1; end = path.indexOf("/", end + 1)) {\n' +
                "      const same = dirty.byPath?.get(path.slice(0, end));\n" +
                "      if (same === undefined) continue;\n" +
                "      for (let index = 0; index < same.length; index++) {\n" +
                "        if (same[index].dirty) above.push(same[index]);\n" +
                "      }\n" +
                "    }",
            ],
          ].reduce(
            /** @param {string} edited @param {[string, string, number?]} entry */
            (edited, [original, replacement, count]) =>
              seam(
                edited,
                original,
                replacement,
                "Effect UI dirty ancestor lookup",
                count,
              ),
            seam(
              seam(
                source,
                "  const old = rec.kids[0];\n  const outer = slot;\n  slot = at;\n",
                "  const old = rec.kids[0];\n  const outer = slot;\n  const from = born.length;\n  slot = at;\n",
                "Effect UI settle stack",
              ),
              '    fail(owner, "view", Cause.die(error));\n  } finally {\n    slot = outer;\n  }\n};\nconst noContent',
              '    fail(owner, "view", Cause.die(error));\n  } finally {\n    born.length = from;\n    slot = outer;\n  }\n};\nconst noContent',
              "Effect UI settle stack",
            ),
          ),
      },
      {
        file: /effect\/dist\/ui\/kit\/internal\/sortableDrag\.js$/,
        edit: (source) =>
          [
            [
              'document.addEventListener("selectionchange", unselect, signal);',
              'document.addEventListener("selectionchange", unselect, signal);\n' +
                '      document.addEventListener("scroll", () => {\n' +
                '        if (self.phase === "dragging") follow();\n' +
                "      }, { ...signal, capture: true });",
              "Effect UI drag under a still pointer",
            ],
            [
              '      if (self.phase === "dragging") {\n        x = up.clientX;',
              '      if (self.phase === "dragging" && (x !== up.clientX || y !== up.clientY)) {\n        x = up.clientX;',
              "Effect UI drop at the marked place",
            ],
            [
              "    if (!inside(rect, x, y)) continue;\n" +
                "    const dx = toward(rect.left, rect.right, x);\n" +
                "    const dy = toward(rect.top, rect.bottom, y);",
              "    const within = (low, high, at) => Math.min(Math.max(at, low), high);\n" +
                "    const dx = toward(rect.left, rect.right, within(rect.left, rect.right, x));\n" +
                "    const dy = toward(rect.top, rect.bottom, within(rect.top, rect.bottom, y));",
              "Effect UI scroll past an edge",
            ],
            [
              "scrollNear(under ?? row, x, y)",
              "scrollNear(listAt(node, under) === undefined ? node : under, x, y)",
              "Effect UI scroll from outside every list",
            ],
          ].reduce((text, args) => seam(text, ...args), source),
      },
      patches("effect-ui-atom-batch.patch"),
    ],
    banner: {
      js: `/*! effect ${version("effect")} — MIT — https://github.com/Effect-TS/effect */`,
    },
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
        edit: (source) =>
          /** @type {[string, string, number?][]} */ ([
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
          ]).reduce(
            (text, [original, replacement, count]) =>
              seam(text, original, replacement, "Markdown block source", count),
            source,
          ),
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

  // Pele owns Mermaid parsing and rendering. Keep every diagram family in one
  // optional module, so offline exports share the browser's complete vocabulary
  // without fetching per-family chunks. The widget imports it only when it draws.
  pele: () => ({
    out: `${packageVendor("diagram")}/pele.esm.js`,
    entryPoints: [input("entries/pele/entry.mjs")],
    adapt: [
      {
        file: /pele\/dist\/pele\.js$/,
        edit: (source) =>
          [
            // Pele consumes every HTML-looking label tag, discarding unsupported
            // tags such as a literal <img> code sample. Consume only the formatting
            // tags its tokenizer recognizes; other characters stay in its text buffer
            // and the SVG builder escapes them. Breaks are handled before this scan.
            [
              "if(y||aT.has(m)){c+=d[0].length;continue}",
              "if(y){c+=d[0].length;continue}",
              "Pele literal unsupported label tags",
            ],
            // Pele measures labels on an OffscreenCanvas where one exists. Firefox's
            // resolves `system-ui`, Leaf's sans, to another face than the page draws
            // in, so at 12px "admits it, reads the whole log" measured 144px where the
            // page draws it 166px, and labels ran past their boxes. A canvas the
            // document makes measures in the page's own fonts, in every engine.
            [
              'if(e.OffscreenCanvas)return new e.OffscreenCanvas(1,1).getContext("2d");if(e.document)return e.document.createElement("canvas").getContext("2d")',
              'if(e.document)return e.document.createElement("canvas").getContext("2d");if(e.OffscreenCanvas)return new e.OffscreenCanvas(1,1).getContext("2d")',
              "Pele text measurer",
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
              "Pele balanced label lines",
            ],
            // Pele's flowchart renderers write an edge's classes on its group, but
            // its converters replace the authored classes with fixed ones, and an
            // edge label's group takes none. Carry the authored classes to both, as
            // a node's reach its group, so page CSS can mark an edge in theme tokens.
            [
              'minlen:b.length,classes:"edge-thickness-normal edge-pattern-solid flowchart-link",arrowTypeStart:"none"',
              'minlen:b.length,classes:"edge-thickness-normal edge-pattern-solid flowchart-link "+b.classes.join(" "),arrowTypeStart:"none"',
              "Pele edge classes",
            ],
            [
              'classes:x.stroke==="invisible"?"":"edge-thickness-normal edge-pattern-solid flowchart-link",',
              'classes:(x.stroke==="invisible"?"":"edge-thickness-normal edge-pattern-solid flowchart-link ")+x.classes.join(" "),',
              "Pele edge classes",
            ],
            [
              'function ln(e,t,n,r,i,s){let a=t.width+8,o=t.height;return`<g class="pele-edge-label" data-id',
              'function ln(e,t,n,r,i,s,cl=""){let a=t.width+8,o=t.height;return`<g class="pele-edge-label${cl}" data-id',
              "Pele edge label classes",
            ],
            [
              'ln(ne.id,q,J,te,se?.text??"",h)',
              'ln(ne.id,q,J,te,se?.text??"",h,ue)',
              "Pele edge label classes",
            ],
            [
              'ln(ne.id,q,J,te,k?.text??"",y)',
              'ln(ne.id,q,J,te,k?.text??"",y,Nt(ne.classes.replace(/edge-thickness-normal|edge-pattern-solid|flowchart-link/g,"")))',
              "Pele edge label classes",
            ],
          ].reduce((text, edit) => seam(text, ...edit), source),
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
  // copy, and its editor colours every language with the syntax module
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
  // `floating-ui-zoom.patch` backports upstream CSS-zoom support, merged but absent
  // from published 1.8.0 (floating-ui/floating-ui#3492, commit
  // 584a3afb1174ec00a371624afde50fc052b75a32). `floating-ui-element-zoom.patch`
  // locally completes the same platform conversion, kept apart from the verbatim
  // backport: relative CSS zoom scales positioning pixels, and parent borders cross
  // into viewport pixels with its scale.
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
    adapt: [patches("floating-ui-zoom.patch", "floating-ui-element-zoom.patch")],
  }),

  // Share one Shiki engine between code blocks and Pierre, loading grammars only for
  // languages the page draws. Static imports share embedded grammars; the runtime's
  // loader map (`syntaxLoaders`) names each registry language's entry point.
  syntax: () => ({
    out: `${assets}/vendor/syntax.esm.js`,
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
  // browser draws itself (`runtime/lib/formulas.js`). Its sheet travels in the module as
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
        edit: (source) =>
          seam(
            source,
            "url('Temml.woff2')",
            `url(data:font/woff2;base64,${readFileSync(
              input("entries/temml/leaf-math-script.woff2.base64"),
              "utf8",
            ).trim()})`,
            "Temml font",
          ),
      },
    ],
  }),

  // DOMPurify takes the script out of the HTML a Markdown file's preview draws
  // (`markdownFileFragment` in the default package's widgets/markdown-file.js), which
  // only the widgets that read a file load.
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

  // Bundle diff-match-patch-es's diff and semantic cleanup for inline prose alignment.
  "diff-match-patch": () => ({
    out: `${assets}/vendor/diff-match-patch.esm.js`,
    entryPoints: [input("entries/diff-match-patch/entry.mjs")],
    banner: {
      js: `/*! diff-match-patch-es ${version("diff-match-patch-es")} — Apache-2.0 — https://github.com/antfu/diff-match-patch-es */`,
    },
  }),

  // The same array comparison for the default package's text documents, which bring
  // their own copy rather than import the runtime's.
  "array-diff": () => ({
    out: `${packageVendor("default")}/array-diff.esm.js`,
    entryPoints: [input("entries/array-diff/entry.mjs")],
    banner: {
      js: `/*! jsdiff ${version("diff")} — BSD-3-Clause — https://github.com/kpdecker/jsdiff */`,
    },
  }),

  // DBSCAN groups screenshot fragments by their original neighborhoods.
  "density-clustering": () => ({
    out: `${packageVendor("default")}/density-clustering.esm.js`,
    entryPoints: [input("entries/density-clustering/entry.mjs")],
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
  // them in are decided inside Plot's tip mark, by functions Plot doesn't export.
  // The chart's preview says a point by those decisions, so Plot's published module,
  // `dist/plot.js`, exports them (`tipSources` and `tipRows` in the entry).
  //
  // `build/@observablehq__plot.patch` has Plot's pointer pool rank only the pointers
  // that picked something. Unpatched, a pointer or facet that picks nothing outranks a
  // pick farther than its 40px reach, so a faceted chart with `tip: "x"` shows no tip,
  // and lf-chart's pick (chart-points.js `nearest`) no longer matches Plot's. The hunk
  // goes once Plot ships the fix (observablehq/plot#2475).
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
        edit: (source) =>
          [
            [
              '  const valueType = typeof value;\n  return valueType === "string"',
              `  const valueType = typeof value;
  const has = (row) => typeof row !== "object" || row === null || Array.isArray(row) || value in row || value in Object(row.properties);
  if (valueType === "string" && Array.isArray(data) && data.length && !data.some(has))
    throw new Error(\`a mark reads "\${value}", a column no row has. The rows have \${Object.keys({ ...data[0], ...data[0].properties }).join(", ")}\`);
  return valueType === "string"`,
              "Plot column no row has",
            ],
            [
              'labelAnchor ?? (scale.bandwidth ? "center" : "top")',
              'labelAnchor ?? "top"',
              "Plot vertical axis title default",
            ],
            [
              "\nfunction getSourceChannels(channels, scales) {",
              "\nexport function getSourceChannels(channels, scales) {",
              "Plot tip sources",
            ],
            [
              "\nfunction* formatChannels(i, index, channels, scales, values) {",
              "\nexport function* formatChannels(i, index, channels, scales, values) {",
              "Plot tip rows",
            ],
            // Categorical color scales up to `$series.steps` default to Leaf's theme
            // series tokens; larger domains keep Plot's 10-color palette so categories
            // past `$series.steps` do not silently repeat colors. Ordinal, boolean, and
            // continuous scales keep Plot's own defaults.
            [
              '    if (scheme === undefined && range === undefined) {\n      scheme = type === "ordinal" ? "turbo" : "observable10";\n    }',
              `    if (scheme === undefined && range === undefined) {\n      if (type === "ordinal") scheme = "turbo";\n      else {\n        const leafSeries = ${JSON.stringify(seriesColors())};\n        range = (d) => d.length <= leafSeries.length ? leafSeries : ordinalScheme("observable10");\n      }\n    }`,
              "Plot categorical color default",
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
              "Plot horizontal axis margin default",
            ],
          ].reduce((text, edit) => seam(text, ...edit), source),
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
  // and the token theme. Its grammar and core imports are made static below so
  // offline exports can inline them without bundling Shiki's full catalogs.
  // The unused WASM import carries no binary or separate module.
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
        edit: (source) =>
          seam(
            source,
            '\tif (lineDiffType === "word-line") return',
            "\tlet leafChanged = 0;\n" +
              "\tfor (const item of lineDiff) if (item.added || item.removed) leafChanged += item.value.length;\n" +
              "\tif (leafChanged > 0.6 * (deletionLine.length + additionLine.length)) return NO_RANGES;\n" +
              '\tif (lineDiffType === "word-line") return',
            "Pierre changed-word distance",
          ),
      },
      {
        file: /@pierre\/diffs\/dist\/highlighter\/backends\/shiki\.js$/,
        edit: (source) =>
          seam(
            source,
            'import("shiki/wasm")',
            "Promise.resolve({default: undefined})",
            "Pierre unused WASM import",
          ),
      },
      {
        file: /@pierre\/diffs\/dist\/highlighter\/languages\/resolveLanguage\.js$/,
        edit: (source) =>
          'import { bundledLanguages } from "shiki/langs";\n' +
          seam(
            source,
            'const { bundledLanguages } = await import("shiki/langs");',
            "",
            "Pierre shared grammar catalog",
          ),
      },
      {
        file: /@pierre\/diffs\/dist\/highlighter\/themes\/themeResolver\.js$/,
        edit: (source) =>
          'import * as leafShikiCore from "shiki/core";\n' +
          seam(
            source,
            'createCachedLoader(() => import("shiki/core"))',
            "createCachedLoader(() => Promise.resolve(leafShikiCore))",
            "Pierre shared Shiki core",
          ),
      },
    ],
    platform: "browser",
    external: ["/runtime/widget-api.js"],
    target: "chrome105",
    banner: {
      js: `/*! @pierre/diffs ${version("@pierre/diffs")} — Apache-2.0 — licenses: pierre-diffs.LICENSES.txt */`,
    },
    plugins: [
      bindTo(
        /^(?:shiki(?:\/(?:core|langs))?|\/vendor\/syntax\.esm\.js)$/,
        "./syntax.esm.js",
      ),
      {
        name: "leaf-pierre-shims",
        setup(builder) {
          builder.onResolve({ filter: /^@pierre\/theming\/themes$/ }, () => ({
            path: input("entries/pierre/themes-leaf.mjs"),
          }));
        },
      },
    ],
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
        edit: (source) =>
          seam(
            seam(
              source,
              'this.#searchMode === "hide-non-matches" && matchingPathSet.size > 0',
              'this.#searchMode === "hide-non-matches"',
              "Trees empty search-result set",
            ),
            'this.#searchMode !== "hide-non-matches" || this.#searchMatchPathSet.size === 0',
            'this.#searchMode !== "hide-non-matches"',
            "Trees empty search-result visibility",
          ),
      },
      {
        file: /@pierre\/trees\/dist\/render\/scrollTarget\.js$/,
        // Trees measures its viewport with getBoundingClientRect, so a reveal target
        // can be fractional (138.16) where the browser holds the box at a device
        // pixel (138). Compared exactly, the target never equals where the box
        // stands, so each focus change writes a scroll that moves nothing and stops
        // one under way. A target within a pixel is where the box already stands.
        edit: (source) =>
          seam(
            seam(
              source,
              "return nextScrollTop === currentScrollTop ? null : nextScrollTop;",
              "return Math.abs(nextScrollTop - currentScrollTop) < 1 ? null : nextScrollTop;",
              "Trees scroll-target comparison",
              3,
            ),
            "return preservedScrollTop === currentScrollTop ? null : preservedScrollTop;",
            "return Math.abs(preservedScrollTop - currentScrollTop) < 1 ? null : preservedScrollTop;",
            "Trees preserved scroll-target comparison",
          ),
      },
      {
        file: /@pierre\/trees\/dist\/render\/FileTreeView\.js$/,
        // The viewport's clamp compares the box's scrollTop with a maximum computed
        // from the same fractional measure. At the list's end Chrome holds the box at
        // 1039 while the maximum comes out at 1038.94, so every scroll event and
        // model change there would write a scroll that moves nothing. A box within a
        // pixel of the maximum already stands at it.
        //
        // Upstream (beta.6 and 1.0.0) gives the root `role="tree"`, and the root also
        // holds the search field. A tree may own only tree items and groups, so the
        // field breaks the tree's role for assistive technology. The role moves to
        // the scroller, which holds only the rows; the root keeps the keys and the
        // layout, which `style.js`'s seam below moves with it.
        //
        // A press elsewhere on the page blurs the search, which closes. Trees still
        // counts itself the focus's owner then, so its next draw takes the focus back to
        // a row: the page scrolls to the tree and the press lands on nothing.
        edit: (source) =>
          seam(
            seam(
              seam(
                seam(
                  source,
                  "if (scrollElement.scrollTop > maxScrollTop) scrollElement.scrollTop = maxScrollTop;",
                  "if (scrollElement.scrollTop - maxScrollTop >= 1) scrollElement.scrollTop = maxScrollTop;",
                  "Trees viewport clamp",
                ),
                'onBlur: () => {\n\t\t\t\t\t\tif (searchBlurBehavior === "keep" || searchBlurBehavior === "retain" && !searchInputUserInteractedRef.current) return;\n',
                'onBlur: (event) => {\n\t\t\t\t\t\tif (searchBlurBehavior === "keep" || searchBlurBehavior === "retain" && !searchInputUserInteractedRef.current) return;\n\t\t\t\t\t\tif (!rootRef.current?.contains(event.relatedTarget)) domFocusOwnerRef.current = false;\n',
                "Trees search blur",
              ),
              '\t\trole: "tree",\n\t\ttabIndex: -1,',
              "\t\ttabIndex: -1,",
              "Trees root role",
            ),
            '\t\t\t\t"data-file-tree-virtualized-scroll": "true",\n',
            '\t\t\t\t"data-file-tree-virtualized-scroll": "true",\n\t\t\t\trole: "tree",\n',
            "Trees scroller role",
          ),
      },
      {
        file: /@pierre\/trees\/dist\/style\.js$/,
        edit: (source) =>
          seam(
            source,
            '[role=\\"tree\\"] {',
            '[data-file-tree-virtualized-root=\\"true\\"] {',
            "Trees root layout",
          ),
      },
      {
        file: /@pierre\/trees\/dist\/utils\/cssWrappers\.js$/,
        edit: (source) =>
          seam(
            seam(
              source,
              "return `${LAYER_ORDER}\n@layer base {\n  ${coreCSS}\n}`;",
              "return `@layer lf-base {\n${LAYER_ORDER}\n@layer base {\n  ${coreCSS}\n}\n}`;",
              "Trees core CSS cascade",
            ),
            "return `${LAYER_ORDER}\n@layer unsafe {\n  ${unsafeCSS}\n}`;",
            "return `@layer lf-base {\n${LAYER_ORDER}\n@layer unsafe {\n  ${unsafeCSS}\n}\n}`;",
            "Trees override CSS cascade",
          ),
      },
    ],
    banner: {
      js: `/*! @pierre/trees ${version("@pierre/trees")} — Apache-2.0 — licenses: pierre-trees.LICENSES.txt */`,
    },
  }),
};

/** One bundle's outputs, its license notices last, keyed by repository path. */
async function bundle(spec) {
  const {
    out,
    entry,
    copy,
    typeEntry: _typeEntry,
    finish = (source) => source,
    adapt: adaptations = [],
    inlined = [],
    notice,
    place = {},
    plugins = [],
    ...options
  } = spec;
  const outputs = new Map();
  let packages;
  if (copy) {
    const name = copy
      .split("/")
      .slice(0, copy.startsWith("@") ? 2 : 1)
      .join("/");
    outputs.set(
      out,
      Buffer.from(
        finish(await readFile(path.join(root, "node_modules", copy), "utf8")),
      ),
    );
    packages = [path.join(root, "node_modules", name)];
  } else {
    const result = await build({
      absWorkingDir: root,
      ...(entry === undefined
        ? {}
        : { stdin: { contents: entry, resolveDir: root, sourcefile: "entry.mjs" } }),
      ...(options.outdir ? {} : { outfile: out }),
      plugins: [...plugins, ...(adaptations.length ? [adapt(adaptations)] : [])],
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
      metafile: true,
      write: false,
      logLevel: "warning",
      ...options,
    });
    for (const file of result.outputFiles) {
      const name = path.relative(root, file.path).split(path.sep).join("/");
      outputs.set(place[name] ?? name, Buffer.from(file.contents));
    }
    packages = bundledPackages(result.metafile, root, inlined);
  }
  for (const [name, bytes] of outputs)
    if (name.endsWith(".js")) checkModule(bytes.toString(), name);
  const notices = `${path.posix.dirname(out)}/${path.posix.basename(out).split(".")[0]}.LICENSES.txt`;
  outputs.set(
    notices,
    Buffer.from(
      licenseNotices(path.posix.basename(notices, ".LICENSES.txt"), packages) +
        (notice ? `\n${readFileSync(notice, "utf8")}` : ""),
    ),
  );
  return outputs;
}

/**
 * The table of the grammars `syntax` bundles, a library module
 * (`runtime/lib/syntax-languages.js`): a literal import for each, so an export binds
 * it, and each name and alias Shiki gives a grammar, which a `language-…` class names,
 * read here so that identifying a block loads no grammar. Both come from this build,
 * which a page's grammars need anyway, so the browser doesn't read `$languages.names`
 * itself.
 */
async function syntaxLoaders() {
  const names = languages();
  const labels = {};
  for (const name of names) {
    const { default: grammars } = await import(`@shikijs/langs/${name}`);
    const grammar = grammars.find(
      (grammar) => grammar.name === name || grammar.aliases?.includes(name),
    );
    for (const label of [grammar.name, ...(grammar.aliases ?? [])])
      labels[label] = name;
  }
  return Buffer.from(
    "// Generated by build/vendor.mjs from registry.json's $languages.\n" +
      '/** @type {Record<string, () => Promise<{default: import("@shikijs/core").LanguageRegistration[]}>>} */\n' +
      "// prettier-ignore\nexport const syntaxLanguages = {\n" +
      names
        .map((name) => `  "${name}": () => import("/vendor/syntax/${name}.js"),\n`)
        .join("") +
      "};\n" +
      `/** @type {Record<string, string>} */\n// prettier-ignore\nexport const syntaxLanguageNames = ${JSON.stringify(labels)};\n`,
  );
}

/** Effect UI adaptations shared between the browser vendor build and Node runtime tests. */
export const effectUiAdaptations = () => bundles["effect-ui"]().adapt;

/** Every bundle's outputs, and the library's syntax table, keyed by repository path. */
export async function vendorOutputs() {
  const built = await Promise.all(
    Object.values(bundles).map(async (spec) => bundle(await spec())),
  );
  return new Map([
    ...built.flatMap((outputs) => [...outputs]),
    [`${assets}/runtime/lib/syntax-languages.js`, await syntaxLoaders()],
  ]);
}

/** Resolve a vendored public module to the entry that selects its native exports.
 * The checker follows the installed dependency's declarations through that entry. */
export async function vendorTypePaths() {
  const paths = {};
  for (const create of Object.values(bundles)) {
    const spec = await create();
    if ("typeEntry" in spec) {
      paths[`/vendor/${path.basename(spec.out)}`] = [spec.typeEntry];
      continue;
    }
    if (!("entryPoints" in spec)) continue;
    if (Array.isArray(spec.entryPoints)) {
      if (spec.entryPoints.length === 1)
        paths[`/vendor/${path.basename(spec.out)}`] = spec.entryPoints;
    } else {
      for (const [name, entry] of Object.entries(spec.entryPoints)) {
        if (path.isAbsolute(entry)) {
          paths[`/vendor/${name}.js`] = [entry];
          continue;
        }
        const resolved = fileURLToPath(import.meta.resolve(entry));
        // A bare entry can ship its declaration beside the exported JavaScript.
        // Keep that maintained contract instead of treating the dependency as JS.
        const declaration = resolved.replace(
          /\.(mjs|cjs|js)$/,
          (_, extension) => ({ mjs: ".d.mts", cjs: ".d.cts", js: ".d.ts" })[extension],
        );
        paths[`/vendor/${name}.js`] = [
          declaration !== resolved && existsSync(declaration) ? declaration : resolved,
        ];
      }
    }
  }
  return paths;
}
