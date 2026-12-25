/** Draw Leaf's control faces onto the controls a page writes itself, and compose the
 * bundled themes' face sheets, and the playground's, from the kernel's.
 *
 * Leaf's sheets need no build: layer composition and the serving runtime place each
 * `@import` of a file beside them inline (`leaf.source.package.Package.sheet`). The faces of
 * a page's own controls are a projection of Leaf's, generated here from the rules that
 * draw Leaf's own (`regions`, below), so an edit to one of those regions of
 * controls.css takes `pnpm run build:browser` to reach a page's controls, and
 * `pnpm run check:browser` fails until it has. `build/browser/build.mjs` writes and
 * checks these outputs with its own.
 */
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** A control a page writes itself: one Leaf didn't build (`data-lf-offer`,
 * lib/controls.js) and that doesn't stand in Leaf's chrome. */
const PAGE_CONTROL = ":not([data-lf-offer], .lf-chrome *)";

/** Leaf's control faces, as a page's own controls wear them: a word is a button, the
 * commit a submit button, HTML's word for the action that commits a form, a choice a
 * label holding a radio or checkbox, and a field a text field, text box or select. A
 * symbol has no page twin. */
const LEAF_ONTO_PAGE = {
  ".lf-btn": `button${PAGE_CONTROL}`,
  ".lf-icon-action": null,
  ".lf-commit": '[type="submit"]',
  ".lf-choice": `label${PAGE_CONTROL}:has(input:is([type="checkbox"], [type="radio"]):not([data-lf-offer]))`,
  ".lf-ui": PAGE_CONTROL,
  input: "input",
  select: "select",
  textarea: "textarea",
  option: "option",
};

/** The faces of a page's own controls: the regions of controls.css that draw the faces
 * of Leaf's control roles (controls.css, "The faces of Leaf's control roles"), as
 * source, output and the regions' names, readable without build dependencies by the
 * trusted dependency publisher as well as the compiler. A
 * page's controls stand under markup's reading face, the theme's input (code-face.css,
 * prose-face.css), at no weight, so any rule of the page's own outranks them. They
 * stand in the tier Leaf's own faces do rather than a layer below it, where the
 * layer's band (surfaces.css) would outrank the rule that moves a choice's ring from
 * its mark to its label.
 * @type {[source: string, output: string, regions: string[]][]} */
export const styleEntries = [
  [
    "browser/styles/components/controls.css",
    "browser/styles/vendor/page-controls.css",
    ["Face: Word", "Face: Choice", "Face: Toggle", "Face: Field"],
  ],
];

/** Rewrite `pre` type selectors in a code-face sheet to `pre:has(> code)` so `ui`
 * pages style `<pre><code>` blocks without reformatting plain ASCII `<pre>` blocks.
 * @param {string} css
 * @param {string} filename */
async function projectPreWithCode(css, filename) {
  const { transform } = await import("lightningcss");
  /** @type {any[]} */
  let preWithCode = [];
  transform({
    filename,
    code: Buffer.from("pre:has(> code) {}"),
    visitor: {
      Rule: {
        style: (/** @type {any} */ rule) =>
          void (preWithCode = rule.value.selectors[0]),
      },
    },
  });
  return transform({
    filename,
    code: Buffer.from(css),
    visitor: {
      Rule: {
        style(/** @type {any} */ rule) {
          let changed = false;
          const selectors = rule.value.selectors.map((/** @type {any[]} */ selector) =>
            selector.flatMap((part) => {
              if (part.type === "type" && part.name === "pre") {
                changed = true;
                return structuredClone(preWithCode);
              }
              return [part];
            }),
          );
          if (!changed) return;
          return revived({ ...rule, value: { ...rule.value, selectors } });
        },
      },
    },
  })
    .code.toString()
    .trim();
}

/** Split every `#region <name> ...` through `#endregion` block out of a CSS source,
 * returning `{ rest, extracted }`. Fails when no matching region exists or one is
 * unclosed.
 * @param {string} text
 * @param {string} name
 * @param {string} from */
function partitionRegions(text, name, from) {
  const open = `/* #region ${name} `;
  const close = "/* #endregion */";
  /** @type {string[]} */
  const extracted = [];
  let rest = "";
  let pos = 0;
  for (let start = text.indexOf(open); start >= 0; start = text.indexOf(open, pos)) {
    const lineEnd = text.indexOf("\n", start);
    const end = text.indexOf(close, lineEnd);
    if (lineEnd < 0 || end < 0) throw new Error(`Unclosed region "${name}" in ${from}`);
    rest += text.slice(pos, start);
    extracted.push(text.slice(lineEnd + 1, end).trim());
    pos = end + close.length;
    if (text[pos] === "\n") pos++;
  }
  if (!extracted.length) throw new Error(`No region "${name}" in ${from}`);
  return {
    rest: (rest + text.slice(pos)).trim(),
    extracted: extracted.join("\n\n"),
  };
}

/** Package-scoped theme face sheets built from the canonical kernel component sheets so
 * each bundled theme package stays self-contained (`leaf.source.package.Package.sheet`
 * forbids cross-package `@import`) while sharing one maintained source per rule.
 * Theme scopes stop at `.lf-markdown-body` as well, whose face is Leaf's whatever the
 * theme (`DRAWN_TEXT`, `layer.py`), matching what a draft's editor draws. */
const PAGE_SCOPE = ":root, [data-lf-authored]:not(.lf-markdown-body)";
const PROSE_SCOPE =
  ".reading-prose, .reading-prose [data-lf-authored]:not(.lf-markdown-body)";
/** A playground's form, whose fields wear the face on a page with no theme too. */
const PLAYGROUND_SCOPE = "lf-playground[controls] > form";
const THEME_LIMIT = ".lf-chrome, [data-lf-gen], .lf-markdown-body";

/** Where a page's bare rules stop inside a box a widget marked as its own drawing: the
 * part of the guard (browser/styles/chrome-guard.css) that reaches elements with no
 * class of Leaf's. They reach again what the author wrote there, such as a note in a
 * patch, and rendered Markdown, whose class is no public name for a sheet of Leaf's to
 * hold. A scoped rule beats any unscoped one of its weight, so this one leaves out the
 * chrome, whose own rules dress bare elements. It also leaves out `select`, since
 * resetting one crashes Chromium 152 (chrome-guard.css, its last rule). */
const DRAWN_GUARD = `/* Generated by build/styles.mjs. */
@scope ([data-lf-gen]:not(.lf-chrome *)) to ([data-lf-authored], .lf-markdown-body) {
  :is(a, button, code, details, input, label, pre, summary, textarea) {
    all: revert-layer;
  }
}
`;

export async function styleOutputs() {
  const { readFile } = await import("node:fs/promises");
  const outputs = new Map([
    ["browser/styles/vendor/drawn-guard.css", Buffer.from(DRAWN_GUARD)],
  ]);
  for (const [source, output, names] of styleEntries)
    outputs.set(output, Buffer.from(await regions(source, names)));
  const pageControlFace = await readFile(
    resolve(root, "browser/styles/page-control-face.css"),
    "utf8",
  );
  const pageControls = outputs
    .get("browser/styles/vendor/page-controls.css")
    .toString("utf8");
  const inlineFace = await readFile(
    resolve(root, "browser/styles/components/inline-face.css"),
    "utf8",
  );
  const codeFace = await readFile(
    resolve(root, "browser/styles/components/code-face.css"),
    "utf8",
  );
  const proseFace = await readFile(
    resolve(root, "browser/styles/components/prose-face.css"),
    "utf8",
  );
  const uiFlow = await readFile(
    resolve(root, "browser/styles/components/ui-flow.css"),
    "utf8",
  );
  const uiCodeFace = await projectPreWithCode(
    codeFace,
    "browser/styles/components/code-face.css",
  );
  const { rest: flowFace, extracted: editorialFace } = partitionRegions(
    proseFace,
    "editorial",
    "browser/styles/components/prose-face.css",
  );
  const header =
    "/* Generated from browser/styles/page-control-face.css, browser/styles/vendor/page-controls.css, browser/styles/components/inline-face.css, browser/styles/components/code-face.css, browser/styles/components/prose-face.css, and browser/styles/components/ui-flow.css by build/styles.mjs. */\n";
  const scopedControls = `@scope (${PAGE_SCOPE}) to (${THEME_LIMIT}) {\n${pageControlFace}\n${pageControls}\n}\n`;
  outputs.set(
    "packages/ui/vendor/ui-faces.css",
    Buffer.from(
      `${header}${scopedControls}@layer lf-reading-face {\n@scope (${PAGE_SCOPE}) to (${THEME_LIMIT}) {\n${inlineFace}\n${uiCodeFace}\n${flowFace}\n${uiFlow.trim()}\n}\n@scope (${PROSE_SCOPE}) to (${THEME_LIMIT}) {\n${codeFace}\n${editorialFace}\n}\n}\n`,
    ),
  );
  outputs.set(
    "packages/reading/vendor/reading-faces.css",
    Buffer.from(
      `${header}${scopedControls}@layer lf-reading-face {\n@scope (${PAGE_SCOPE}) to (${THEME_LIMIT}) {\n${inlineFace}\n${codeFace}\n${proseFace}\n}\n}\n`,
    ),
  );
  const [[controls]] = styleEntries;
  outputs.set(
    "packages/playground/vendor/field-face.css",
    Buffer.from(
      `@layer lf-reading-face {\n@scope (${PLAYGROUND_SCOPE}) to (lf-playground) {\n${await regions(controls, ["Face: Field"])}\n}\n}\n`,
    ),
  );
  return outputs;
}

/** Regions of a sheet, each with its rules rewritten onto the page's elements that
 * take the faces its types and classes stand for (`LEAF_ONTO_PAGE`; controls.css says
 * which role takes which).
 *
 * A type or class the map doesn't name, and anything it maps to null, matches
 * no face: a selector that requires one goes, `:not()` of one goes from the selector
 * it stands in, and a selector that names nothing in the map goes too. Every rule then
 * weighs nothing (`:where()`), and the rules keep their source's order, which alone
 * ranks them among themselves. A region that moves or goes fails the build rather than
 * shipping an empty sheet.
 * @param {string} source
 * @param {string[]} names */
async function regions(source, names) {
  const { readFile } = await import("node:fs/promises");
  const { transform, Features } = await import("lightningcss");
  const parse = (/** @type {string} */ code, /** @type {any} */ visitor = undefined) =>
    transform({
      filename: source,
      code: Buffer.from(code),
      include: Features.Nesting,
      visitor,
    }).code.toString();
  /** @param {string} selector */
  const components = (selector) => {
    /** @type {any[]} */
    let found = [];
    parse(`${selector} {}`, {
      Rule: {
        style: (/** @type {any} */ rule) => void (found = rule.value.selectors[0]),
      },
    });
    return found;
  };
  const map = new Map(
    Object.entries(LEAF_ONTO_PAGE).map(([key, to]) => [
      key,
      to === null ? null : components(to),
    ]),
  );
  const text = await readFile(resolve(root, source), "utf8");
  let out = `/* Generated from ${source} by build/styles.mjs. */\n`;
  for (const name of names) out += `\n/* Region "${name}" */\n${region(name)}\n`;
  return out;

  /** @param {string} name */
  function region(name) {
    const flat = parse(partitionRegions(text, name, source).extracted);
    const rules = parse(flat, {
      Rule: {
        style(/** @type {any} */ rule) {
          const selectors = rule.value.selectors
            .map((/** @type {any[]} */ selector) => onFaces(selector, map))
            .filter(Boolean)
            .flatMap(spread)
            .map(weightless);
          if (!selectors.length) return [];
          return revived({ ...rule, value: { ...rule.value, selectors } });
        },
      },
    });
    return rules.trim();
  }
}

/** A selector rewritten onto the faces `map` names, or null where it names none of
 * them or requires an element no face is.
 * @param {any[]} selector
 * @param {Map<string, any[] | null>} map */
function onFaces(selector, map) {
  const rewritten = rewrite(selector, map);
  return rewritten?.named ? rewritten.parts : null;
}

/** @param {any[]} selector
 * @param {Map<string, any[] | null>} map
 * @returns {{ parts: any[], named: boolean } | null} */
function rewrite(selector, map) {
  /** @type {any[]} */
  const parts = [];
  let named = false;
  for (const part of selector) {
    const key =
      part.type === "type" ? part.name : part.type === "class" ? `.${part.name}` : null;
    const face = key === null ? undefined : map.get(key);
    if (face === null) return null;
    if (face) {
      parts.push(...structuredClone(face));
      named = true;
    } else if (part.type === "type" || part.type === "class") return null;
    else if (
      part.type === "pseudo-class" &&
      ["is", "where", "not"].includes(part.kind)
    ) {
      const within = part.selectors
        .map((/** @type {any[]} */ inner) => rewrite(inner, map))
        .filter(Boolean);
      // `:not()` of what matches no face holds for every face.
      if (part.kind === "not") {
        if (within.length)
          parts.push({ ...part, selectors: within.map((w) => w.parts) });
        continue;
      }
      if (!within.length) return null;
      parts.push({ ...part, selectors: within.map((w) => w.parts) });
      named ||= within.some((w) => w.named);
    } else if (
      (part.type === "pseudo-class" &&
        part.kind !== "has" &&
        (part.selectors || part.of)) ||
      (part.type === "pseudo-element" && part.selector)
    )
      // `:has()` asks about other elements, which no face names. Any other selector
      // argument, such as `::slotted()`'s, would need rewriting this code doesn't do,
      // so the build stops.
      throw new Error(`No rewrite for :${part.kind}() of selectors`);
    else parts.push(part);
  }
  return { parts, named };
}

/** The selector once for each alternative of an `:is()` or `:where()` that alone could
 * key its compound, as a face's list of classes does (`:is(.lf-btn, .lf-icon-action)`).
 * A compound keyed by no class, id, type or attribute files its rule under none, and
 * Chromium tests such a rule against every element on every restyle
 * (`css-selector-subject-key`); one
 * alternative each keys it.
 * Every rule here weighs nothing (`weightless`), so the copies rank as the one did.
 * @param {any[]} written
 * @returns {any[][]} */
function spread(written) {
  const selector = inlined(written);
  for (const [at, part] of selector.entries()) {
    if (!isList(part) || part.selectors.length < 2) continue;
    if (compoundAt(selector, at).some(isKey)) continue;
    if (!part.selectors.every((/** @type {any[]} */ each) => subject(each).some(isKey)))
      continue;
    return part.selectors.flatMap((/** @type {any[]} */ each) =>
      spread([
        ...selector.slice(0, at),
        { ...part, selectors: [each] },
        ...selector.slice(at + 1),
      ]),
    );
  }
  return [selector];
}

/** The selector with each `:is()` or `:where()` of one compound written into the
 * compound it stands in, as a nested rule's parent comes to stand once a face replaces
 * the types it named (`:is(:is(.lf-btn, .lf-icon-action))`). Weightless, it matches
 * as it did.
 * @param {any[]} selector
 * @returns {any[]} */
function inlined(selector) {
  return selector.flatMap((part, at) => {
    if (!isList(part) || part.selectors.length !== 1) return [part];
    const [inner] = part.selectors;
    const typed = inner.some(
      (/** @type {any} */ each) => each.type === "type" || each.type === "universal",
    );
    // A type stands first in its compound.
    const first = at === 0 || selector[at - 1].type === "combinator";
    return inner.some((/** @type {any} */ each) => each.type === "combinator") ||
      (typed && !first)
      ? [part]
      : inlined(inner);
  });
}

/** @param {any} part */
function isList(part) {
  return part.type === "pseudo-class" && ["is", "where"].includes(part.kind);
}

/** Whether a simple selector keys its compound: a class, id, type or attribute, or an
 * `:is()` or `:where()` of one selector whose subject has one.
 * @param {any} part */
function isKey(part) {
  return (
    ["class", "id", "type", "attribute"].includes(part.type) ||
    (isList(part) &&
      part.selectors.length === 1 &&
      subject(part.selectors[0]).some(isKey))
  );
}

/** The compound a selector's part stands in.
 * @param {any[]} selector
 * @param {number} at */
function compoundAt(selector, at) {
  let start = at;
  while (start > 0 && selector[start - 1].type !== "combinator") start--;
  let end = at;
  while (end < selector.length && selector[end].type !== "combinator") end++;
  return selector.slice(start, end);
}

/** A selector's subject compound.
 * @param {any[]} selector */
function subject(selector) {
  return compoundAt(selector, selector.length - 1);
}

/** The selector at no weight, each compound in a `:where()` of its own, so a compound
 * that keys the rule or an ancestor's still does (`spread`), and its pseudo-element
 * left outside.
 * @param {any[]} selector */
function weightless(selector) {
  const at = selector.findIndex((part) => part.type === "pseudo-element");
  const head = at < 0 ? selector : selector.slice(0, at);
  const tail = at < 0 ? [] : selector.slice(at);
  /** @type {any[]} */
  const out = [];
  let compound = [];
  for (const part of [...head, null]) {
    if (part && part.type !== "combinator") {
      compound.push(part);
      continue;
    }
    out.push({ type: "pseudo-class", kind: "where", selectors: [compound] });
    if (part) out.push(part);
    compound = [];
  }
  return [...out, ...tail];
}

/** A rule handed back to lightningcss 1.33, which hands optional fields over as null
 * and refuses them back unless the key is absent.
 * @param {any} rule */
function revived(rule) {
  return JSON.parse(
    JSON.stringify(rule, (key, value) => (value === null ? undefined : value)),
  );
}
