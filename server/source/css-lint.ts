/**
 * Canonical pure-JS CSS convention and selector-cost linter shared by
 * `leaf package check` and repository checks.
 *
 * Built over `@csstools/css-tokenizer` and `@csstools/css-parser-algorithms` via
 * `server/source/css.ts` with exact 1-based source line numbers.
 * Pure TypeScript functions: zero Effect, zero `node:*`.
 */
import {
  type ComponentValue,
  isFunctionNode,
  isSimpleBlockNode,
  isTokenNode,
  isWhitespaceNode,
  type SimpleBlockNode,
  walk as walkCssValues,
} from "@csstools/css-parser-algorithms";
import { TokenType } from "@csstools/css-tokenizer";
import {
  buildLineIndex,
  type CssBlockItem,
  type CssDeclaration,
  type CssRuleNode,
  componentStartOffset,
  cssDeclarations,
  cssSelectorClasses,
  isDelim,
  isIdent,
  isTokenType,
  meaningfulValues,
  parseCssBlockContents,
  parseStylesheet,
  serializeComponentValues,
  tokenizeCss,
} from "./css";
import type { SourceFinding } from "../platform/refusals";

const MOTION_PROPERTY_RE =
  /^(?:animation(?:-(?:delay|duration|name|timing-function))?|transition(?:-(?:delay|duration|property|timing-function))?)$/;
const NO_MOTION_RE = /^(?:none|0(?:m?s)?)(?:\s*,\s*(?:none|0(?:m?s)?))*$/i;
const HOVER_PAINT_RE =
  /^(?:color|background(?:-color|-image)?|border(?:-[a-z-]+)?-color|border|box-shadow|outline(?:-color)?|text-decoration(?:-color)?|filter|fill|stroke)$/;
const SIZE_FEATURE_RE = /^(?:(?:min|max)-)?(?:width|height|inline-size|block-size)$/;
const TYPOGRAPHY_RE = /^(?:font|(?:letter-spacing|line-height)$)/;
const SHADOW_PSEUDO_RE = /^::(?:details-content|placeholder|file-selector-button)\b/;
const FROM_END_RE = /^:(?:nth-last-child|nth-last-of-type|last-of-type)\b/;
const WS_RE = /\s+/g;
const NAMED_WIDGET_RE = /(?<![\w-])lf-|:host\b/;
const LAYOUT_CLASS_NAME_RE = /^layout-[a-z-]+$/;

// --- Selectors ---

interface Part {
  readonly text: string;
  readonly pseudo: string;
  readonly pseudoElement: boolean;
  readonly className: string;
  readonly lists: ReadonlyArray<Selector>;
}

interface Compound {
  readonly join: string;
  readonly parts: ReadonlyArray<Part>;
}

type Selector = ReadonlyArray<Compound>;

const MATCHES_PSEUDOS: ReadonlySet<string> = new Set(["is", "where"]);
const TAKES_SELECTORS: ReadonlySet<string> = new Set([
  "is",
  "where",
  "not",
  "nth-child",
  "nth-last-child",
  "has",
  "host",
  "host-context",
  "slotted",
]);
const OWN_THROUGH_NOT: ReadonlySet<string> = new Set(["is", "where", "not"]);
const ROOT_SELECTOR_NAMES: ReadonlySet<string> = new Set([
  ":root",
  "html",
  ".lf-chrome",
]);

const isSelectorErrorToken = (cv: ComponentValue): boolean =>
  isTokenNode(cv) &&
  (cv.value[0] === TokenType.BadString ||
    cv.value[0] === TokenType.BadURL ||
    cv.value[0] === TokenType.CloseCurly ||
    cv.value[0] === TokenType.CloseSquare ||
    cv.value[0] === TokenType.CloseParen ||
    cv.value[0] === TokenType.EOF);

const splitCommas = (
  cvs: ReadonlyArray<ComponentValue>,
): Array<Array<ComponentValue>> => {
  const groups: Array<Array<ComponentValue>> = [[]];
  for (const cv of cvs) {
    if (isTokenType(cv, TokenType.Comma)) {
      groups.push([]);
    } else {
      groups[groups.length - 1]!.push(cv);
    }
  }
  return groups;
};

const serializeNormalized = (cvs: ReadonlyArray<ComponentValue>): string =>
  serializeComponentValues(cvs).replace(WS_RE, " ").trim();

const parsePart = (written: ReadonlyArray<ComponentValue>): Part => {
  const text = serializeComponentValues(written);
  const first = written[0];
  const named = written[written.length - 1];
  if (first === undefined || named === undefined) {
    return { text, pseudo: "", pseudoElement: false, className: "", lists: [] };
  }
  if (written.length === 2 && isDelim(first, ".") && isIdent(named)) {
    return {
      text,
      pseudo: "",
      pseudoElement: false,
      className: named.value[4].value,
      lists: [],
    };
  }
  if (!isTokenType(first, TokenType.Colon)) {
    return { text, pseudo: "", pseudoElement: false, className: "", lists: [] };
  }
  const pseudoElement =
    written.length >= 2 && isTokenType(written[1]!, TokenType.Colon);
  if (!isFunctionNode(named)) {
    const pseudo = isIdent(named) ? named.value[4].value.toLowerCase() : "";
    return { text, pseudo, pseudoElement, className: "", lists: [] };
  }
  const pseudo = named.getName().toLowerCase();
  if (!TAKES_SELECTORS.has(pseudo)) {
    return { text, pseudo, pseudoElement, className: "", lists: [] };
  }
  let taken: ReadonlyArray<ComponentValue> = named.value;
  if (pseudo.startsWith("nth-")) {
    const ofIndex = taken.findIndex(
      (cv) => isIdent(cv) && cv.value[4].value.toLowerCase() === "of",
    );
    taken = ofIndex >= 0 ? taken.slice(ofIndex + 1) : [];
  }
  return { text, pseudo, pseudoElement, className: "", lists: parseSelectors(taken) };
};

const parseSelector = (cvs: ReadonlyArray<ComponentValue>): Selector => {
  const compounds: Array<Compound> = [];
  let join = "";
  let parts: Array<Part> = [];

  const close = (combinator: string): string => {
    if (parts.length > 0) {
      compounds.push({ join, parts });
      parts = [];
      return combinator;
    }
    return combinator !== " " ? combinator : join;
  };

  let i = 0;
  while (i < cvs.length) {
    const cv = cvs[i++]!;
    if (isWhitespaceNode(cv)) {
      join = close(" ");
    } else if (
      isTokenNode(cv) &&
      cv.value[0] === TokenType.Delim &&
      (cv.value[4].value === ">" ||
        cv.value[4].value === "+" ||
        cv.value[4].value === "~")
    ) {
      join = close(cv.value[4].value);
    } else if (!isSelectorErrorToken(cv)) {
      const written: Array<ComponentValue> = [cv];
      while (i < cvs.length) {
        const last = written[written.length - 1]!;
        if (!isDelim(last, ".") && !isTokenType(last, TokenType.Colon)) break;
        written.push(cvs[i++]!);
      }
      parts.push(parsePart(written));
    }
  }
  close("");
  return compounds;
};

const parseSelectors = (cvs: ReadonlyArray<ComponentValue>): Array<Selector> =>
  splitCommas(cvs)
    .map(parseSelector)
    .filter((sel) => sel.length > 0);

/** Parse one selector string into its compounds, in order. */
const selectorTree = (text: string): Selector => parseSelector(tokenizeCss(text).cvs);

const expandSelectors = (
  prelude: ReadonlyArray<ComponentValue>,
  parents: ReadonlyArray<string>,
): Array<string> => {
  const written = splitCommas(prelude)
    .map(serializeNormalized)
    .filter((text) => text.length > 0);
  if (parents.length === 0) return written;
  const alone = parents.length === 1 && selectorTree(parents[0]!).length === 1;
  const outer = alone ? parents[0]! : `:is(${parents.join(", ")})`;
  return written.map((one) =>
    one.includes("&") ? one.replaceAll("&", outer) : `${outer} ${one}`,
  );
};

function* everyPart(parts: ReadonlyArray<Part>): Generator<Part> {
  for (const part of parts) {
    yield part;
    for (const selector of part.lists) {
      for (const compound of selector) {
        yield* everyPart(compound.parts);
      }
    }
  }
}

function* selectorParts(selector: Selector): Generator<Part> {
  for (const compound of selector) {
    yield* everyPart(compound.parts);
  }
}

const namesElement = (
  parts: ReadonlyArray<Part>,
  test: (part: Part) => boolean,
  options?: { readonly lists?: boolean; readonly anywhere?: boolean },
): boolean => {
  const allowLists = options?.lists ?? true;
  const anywhere = options?.anywhere ?? false;

  const named = (selector: Selector): boolean => {
    const slice = anywhere ? selector : selector.slice(-1);
    return slice.some((compound) => namesElement(compound.parts, test, options));
  };

  return parts.some(
    (part) =>
      test(part) ||
      (MATCHES_PSEUDOS.has(part.pseudo) &&
        (part.lists.length === 1 || (allowLists && part.lists.length > 0)) &&
        part.lists.every(named)),
  );
};

const isElementPart = (part: Part): boolean =>
  part.text.length > 0 && !"*&:".includes(part.text[0]!);

const isKeyPart = (part: Part): boolean =>
  part.text.length > 0 && ".#[".includes(part.text[0]!);

const isRarePart = (part: Part): boolean =>
  isKeyPart(part) ||
  part.text === "html" ||
  part.text === "body" ||
  part.text === ":root" ||
  (isElementPart(part) && part.text.includes("-"));

const isFiledPart = (part: Part): boolean =>
  isElementPart(part) || part.pseudo.startsWith("host");

const isFilterPart = (part: Part): boolean =>
  isFiledPart(part) &&
  part.text !== "html" &&
  part.text !== "body" &&
  part.text !== "main";

const isListedSubject = (parts: ReadonlyArray<Part>): boolean =>
  !namesElement(parts, isFiledPart, { lists: false }) &&
  parts.some(
    (part) =>
      MATCHES_PSEUDOS.has(part.pseudo) &&
      part.lists.length > 0 &&
      (part.lists.length === 1
        ? isListedSubject(part.lists[0]![part.lists[0]!.length - 1]!.parts)
        : part.lists.every((each) =>
            namesElement(each[each.length - 1]!.parts, isFiledPart, { lists: false }),
          )),
  );

const readsFocus = (parts: ReadonlyArray<Part>): boolean => {
  for (const part of everyPart(parts)) {
    if (part.pseudo.startsWith("focus")) return true;
  }
  return false;
};

function* ownParts(
  parts: ReadonlyArray<Part>,
  through: ReadonlySet<string>,
): Generator<Part> {
  for (const part of parts) {
    yield part;
    if (through.has(part.pseudo)) {
      for (const selector of part.lists) {
        yield* ownParts(selector[selector.length - 1]!.parts, through);
      }
    }
  }
}

interface HasUse {
  readonly head: ReadonlyArray<Part>;
  readonly parts: ReadonlyArray<Part>;
  readonly has: Part;
  readonly shown: string;
  readonly after: ReadonlyArray<Compound>;
}

function* collectHasUses(
  selector: Selector,
  head: ReadonlyArray<Part> = [],
  others: ReadonlyArray<Part> = [],
  after: ReadonlyArray<Compound> = [],
  shown = "",
): Generator<HasUse> {
  const last = selector[selector.length - 1]!;
  for (const compound of selector) {
    const isSubject = compound === last;
    const before = isSubject ? head : [];
    const beside = isSubject ? others : [];
    const then = isSubject ? after : [...after, last];
    const written = compound.parts.map((p) => p.text).join("");
    const text = (isSubject ? shown : "") || written;
    for (let at = 0; at < compound.parts.length; at++) {
      const part = compound.parts[at]!;
      const asked = [...before, ...compound.parts.slice(0, at)];
      if (part.pseudo === "has") {
        yield {
          head: asked,
          parts: [...beside, ...compound.parts],
          has: part,
          shown: text,
          after: then,
        };
        continue;
      }
      const rest = [
        ...beside,
        ...compound.parts.slice(0, at),
        ...compound.parts.slice(at + 1),
      ];
      for (const inner of part.lists) {
        yield* collectHasUses(inner, asked, rest, then, text);
      }
    }
  }
}

// `body:has(> .keyed)` inspects only `<body>`'s direct children, `.lf-chrome` among
// them, without putting an attribute on `<body>` that forces Firefox to walk every
// descendant (#6245).
const isHasOnRoot = (use: HasUse): boolean => {
  const names = new Set<string>();
  for (const part of ownParts(use.parts, MATCHES_PSEUDOS)) {
    names.add(part.text);
  }
  for (const rootName of ROOT_SELECTOR_NAMES) {
    if (names.has(rootName)) return true;
  }
  return (
    names.has("body") &&
    !use.has.lists.every(
      (asked) =>
        asked.length === 1 &&
        asked[0]!.join === ">" &&
        namesElement(asked[0]!.parts, isRarePart, { anywhere: true }),
    )
  );
};

const isUnguardedChildHas = (use: HasUse): boolean =>
  use.after.length > 0 &&
  use.has.lists.some((asked) => asked[0]!.join === ">") &&
  !namesElement(use.parts, isRarePart, { anywhere: true }) &&
  !use.head.some(
    (part) =>
      part.pseudo === "has" && !part.lists.some((asked) => asked[0]!.join.length > 0),
  );

interface RawFault {
  readonly code: CssLintCode;
  readonly values: Record<string, unknown>;
}

const selectorFaults = (
  selector: Selector,
  scopedInput: boolean,
  keyed: boolean,
): Array<RawFault> => {
  if (selector.length === 0) return [];
  const faults: Array<RawFault> = [];
  const uses = [...collectHasUses(selector)];
  const subject = selector[selector.length - 1]!.parts;
  const ancestors: Array<ReadonlyArray<Part>> = [];
  for (let i = 0; i + 1 < selector.length; i++) {
    const nextJoin = selector[i + 1]!.join;
    if (nextJoin !== "+" && nextJoin !== "~") {
      ancestors.push(selector[i]!.parts);
    }
  }
  const filtered = ancestors.some((each) =>
    namesElement(each, isFilterPart, { anywhere: true }),
  );

  // --- css-has-typed-subject ---
  // A `:has()` before a rule's subject requires a subject that names an element: a
  // type, class, id or attribute. In Chromium, one rule anywhere whose `:has()`
  // leads on to a subject naming none, as `.a:has(> b) > :not(c)`, `.a:has(> b) > *`
  // and `.a:has(> b) :first-child` do, makes every write to an attribute another
  // `:has()` reads restyle everything under the element whose `:has()` the write may
  // change, whether or not the rule matched anything there. A pointer's hover and a
  // margin row's selection are such writes. A pseudo-element Chromium draws in the
  // element's own shadow tree, such as `::details-content`, `::placeholder` or
  // `::file-selector-button`, names no element either; `::before`, `::after` and
  // `::marker` stand for their element. A `:has()` on the chrome root, `body`, or
  // `html` (other than a direct-child `body:has(> .keyed)`, which inspects only
  // the body's direct children without adding a body attribute, #6245) is
  // re-evaluated on writes below it whatever the subject (`root-has`).
  //
  // An `@scope` root is held to the same: `@scope (:has(> lf-toc))`, even under a
  // container query few pages meet, can make each style recalc in a Tab restyle the
  // whole page. A root names its element by a class, id or attribute, not by a type
  // alone: Chromium tests the root's `:has()` on every element of that type, so with
  // `@scope (div:has(> lf-toc))` adding or removing a node inside any `div` can
  // restyle the page. A root reaches only its subtree, never its later siblings.
  //
  // A `:has()` before a rule's subject may not look for `*` either, as
  // `.file:has(> .bar > *) .meta` does: in Firefox each element that joins or leaves
  // the box then walks all of it for the subject.
  if (
    uses.some((use) =>
      use.after.some((then) => !namesElement(then.parts, isElementPart)),
    ) ||
    (uses.length > 0 && subject.some((part) => SHADOW_PSEUDO_RE.test(part.text)))
  ) {
    faults.push({ code: "css-has-typed-subject", values: { kind: "after-has" } });
  }
  if (
    uses.some(
      (use) =>
        use.after.length > 0 &&
        use.has.lists.some((asked) => {
          const tail = asked[asked.length - 1]!.parts;
          return tail.length === 1 && tail[0]!.text === "*" && tail[0]!.pseudo === "";
        }),
    )
  ) {
    faults.push({ code: "css-has-typed-subject", values: { kind: "any-argument" } });
  }
  if (uses.some(isHasOnRoot)) {
    faults.push({ code: "css-has-typed-subject", values: { kind: "root-has" } });
  }
  if (uses.some(isUnguardedChildHas)) {
    faults.push({
      code: "css-has-typed-subject",
      values: { kind: "unguarded-child-has" },
    });
  }

  // --- css-highlight-keyed ---
  // A `::highlight()` rule naming no element (or only `:root`/`html`/`body`/`main`)
  // forces the engine to match the highlight pseudo against every element in the
  // document. Key the subject (e.g. `[data-lf-marked-words]::highlight(...)`) or
  // scope it under a filtered ancestor (`browser/runtime/marks.css`).
  if (
    subject.some((part) => part.pseudo === "highlight") &&
    !filtered &&
    !namesElement(subject, isFilterPart, { lists: false })
  ) {
    faults.push({ code: "css-highlight-keyed", values: {} });
  }

  // --- css-focus-ancestor-type ---
  // Reading a focus state in an ancestor compound before a type-only
  // subject (`td`, `a`, `small`, `*`) makes Chromium restyle every matching element
  // under the changed ancestor whenever focus moves. Key the subject by class, id,
  // attribute, or custom tag instead.
  if (
    ancestors.some(readsFocus) &&
    !namesElement(subject, isRarePart, { anywhere: true })
  ) {
    faults.push({ code: "css-focus-ancestor-type", values: {} });
  }

  // --- css-from-end-position ---
  // A from-end positional pseudo (`:nth-last-child()`, `:nth-last-of-type()`,
  // `:last-of-type`) on an unkeyed subject without a filtered ancestor forces style
  // invalidation to count siblings from the end of every container as children
  // arrive or leave (`browser/styles/components/rendered.css`).
  if (
    [...ownParts(subject, OWN_THROUGH_NOT)].some((part) =>
      FROM_END_RE.test(part.text),
    ) &&
    !filtered &&
    !namesElement(subject, isRarePart, { anywhere: true })
  ) {
    faults.push({ code: "css-from-end-position", values: {} });
  }

  // --- css-no-has-focus ---
  // A `:has()` reads where focus is, by `:focus`, `:focus-visible` or
  // `:focus-within`, only in the rule's subject compound, with nothing after it, as
  // a ring frame reads its scroller's keyboard focus with
  // `.frame:has(> .body:focus-visible)::after`. A focus move restyles what lies
  // under each element whose `:has()` it may change. In the subject's own
  // compound that element is the subject, which the rule styles alone, so the
  // move restyles the subject and its pseudo-elements, as an attribute written on
  // the subject would. On 13 Dec 2026, in Chromium, a Tab into or out of a framed
  // scroller restyled 4 and 3 elements with a child or a descendant argument, as
  // with a mark the runtime wrote, on a page of one frame over 3,000 rows and on
  // one of 200 frames of 20 focusable rows each, a move between rows the argument
  // doesn't name restyling nothing more; Firefox exposes no such count. The counts
  // miss two costs. A property the rule sets that inherits, such as
  // `--lf-msg-offered`, restyles everything under the subject when the match flips,
  // as a mark would. And when focus moves inside a box that hosts other `:has()`
  // rules, Chromium checks those rules again and restyles what they style: a Tab
  // between the picks of an `lf-options` restyled 68 elements a move, against
  // 22 with the marks and 4 with no `:has()` reading focus inside the group.
  //
  // Before the subject, as `.a:has(:focus-visible) .b`, a `:has()` reading focus
  // makes each focus move restyle what lies under `.a`, and the whole page
  // wherever any rule, an author's included, puts a `:has()` before a subject
  // naming no element (`css-has-typed-subject`); and so does one in an `@scope`
  // start. Both stay refused.
  //
  // A rule for focus anywhere in a box reads `:focus-within` in the box's own
  // compound.
  //
  // Reading focus in a compound before the subject has a cost of its own,
  // which no rule here checks. Chromium answers a change to a state that a compound
  // before the subject reads by restyling every element under the changed one that
  // the subject could match, whether or not the rule matches there.
  // `:focus-within` matches every ancestor of the focused element, `main` and
  // `body` included, so a subject naming only a type, as `td` or `a` does, restyles
  // every cell or link on the page as focus enters `main`. What the box holds names
  // a class only it carries (`packages/default/styles/toc.css`, the map's words), or
  // asks the box for a property the box sets by a style query on a container the box
  // names (`browser/styles/components/prose-face.css`, the sticky row names). The
  // query leaves what the box holds alone only while no style under the container
  // depends on it; once one does, Chromium restyles everything under the container
  // when the property changes. An inherited property restyles everything the box
  // holds when it changes, and so does an explicit `inherit` on each element between
  // the box and its readers.
  if (uses.some((use) => use.after.length > 0 && readsFocus([use.has]))) {
    faults.push({ code: "css-no-has-focus", values: {} });
  }

  // --- css-has-sibling-subject ---
  // A `:has()` that reads its element's later siblings, as `:has(~ b)` does, names
  // that element by a class, id or attribute, a custom element's tag, `html` or
  // `body`, or reaches it through a `:where()` whose ancestor does, as
  // `aside:where(.panel > *)` does. Chromium flags every later sibling of
  // each element it asks such a `:has()` of, and on each write to an attribute some
  // `:has()` reads walks back from a flagged element through every earlier sibling
  // and restyles each one some `:has()` names as its subject. Asked of every child
  // of `main`, as `:where(main > *):has(~ [data-lf-views])` would ask it,
  // it makes each focus move restyle every block before the focused one; a style
  // query on `main` answers the same question for far less.
  if (
    uses.some(
      (use) =>
        use.has.lists.some((asked) => asked[0]!.join === "~") &&
        !namesElement(use.parts, isRarePart, { anywhere: true }),
    )
  ) {
    faults.push({ code: "css-has-sibling-subject", values: {} });
  }

  // --- css-has-named-anchor ---
  // When a DOM write may have changed what a `:has()` answers, Firefox restyles each
  // element round the write that it has asked the `:has()` of (its anchors), and
  // what the rule's selector reaches from them, without asking the `:has()` again.
  // Two forms make nearly every element an anchor, so that each write, such as a
  // line a widget draws, restyles boxes the rule never styles, on every page that
  // loads the sheet:
  // - Inside `@scope`, a compound that asks `:has()` without naming its element by a
  //   type, class, id or attribute before the `:has()`. Firefox treats `:scope`,
  //   written or implied, as matching any element while it checks whether two
  //   elements may share a style and while it works out what a write changed. A name
  //   written after the `:has()` comes too late, since Firefox tests a compound's
  //   parts in order.
  // - A subject that asks `:has()` without naming its element, where a compound of
  //   the `:has()` names no element, as `:not(…)` or `*` alone doesn't. Firefox
  //   tests a subject against every element the rule's ancestors admit, and such a
  //   compound lets any written element be one the `:has()` reads. Where the `:has()`
  //   names an element in every compound, most writes can't change its answer (one
  //   inserted between two siblings it names still can), so an unnamed subject asking
  //   it restyles far less, and this rule leaves it alone.
  // Name the element at no weight where the rule's weight matters, as
  // `:scope:where(lf-options):has(…)` does, or have the element's owner paint the
  // fact on it, as the runtime paints which of a box's children are panes
  // (`data-lf-panes`, `browser/runtime/readings/declared-marks.ts`).
  let scoped = scopedInput;
  if (!scoped) {
    outer: for (const compound of selector) {
      for (const part of everyPart(compound.parts)) {
        if (part.pseudo === "scope") {
          scoped = true;
          break outer;
        }
      }
    }
  }
  const seenAnchors = new Set<string>();
  for (const use of uses) {
    if (namesElement(use.head, isElementPart)) continue;
    const unguardedSubject =
      use.after.length === 0 &&
      use.has.lists.some((asked) =>
        asked.some((each) => !namesElement(each.parts, isElementPart)),
      );
    if (!scoped && !unguardedSubject) continue;
    if (seenAnchors.has(use.shown)) continue;
    seenAnchors.add(use.shown);
    faults.push({
      code: "css-has-named-anchor",
      values: { anchor: use.shown, scoped },
    });
  }

  // --- css-selector-subject-key ---
  // A rule should cost only the elements it could style. Chromium files each rule
  // under one id, class, attribute or type its subject names, and skips a rule at
  // once for an element whose ancestors lack the key an ancestor compound names; a
  // rule filed under none it matches against every element it restyles. A key counts
  // alone, in an `:is()` or `:where()` of one selector, or in a nested rule's `&`
  // when the rule it stands in has one selector. A list names none, so `:is(.a, .b)`,
  // `:where(p, li)` and `&::after` under two selectors each cost every element a
  // match, where Firefox, which files a list under each member, pays nothing for
  // them. Write each member as a selector of its own, as `.a, .b`. Where a lighter
  // member must keep the list's weight, name the key at no weight before the list,
  // as `:where(.a):is(.a, .b[x])`, and in a nested rule under a list name one, as
  // `&:where(.a)::after`. Or give the rule an ancestor that names one, as
  // `:where(svg) :where(:not(foreignObject *))` does; `html`, `body` and `main`
  // stand over every element, so they filter nothing. A subject that can name no
  // key, such as `*` or a frame's edge trims (`browser/styles/components/rendered.css`),
  // has no list to split, so this rule leaves it alone; write one only for what
  // every element needs.
  //
  // The ancestor filter is a Bloom filter, so an ancestor's key passes over a rule
  // only where its hash misses the bits the element's ancestors set:
  // `[data-lf-turn="user"]` alone can match those bits on every row of a page, where
  // naming `.lf-margin-face` beside it lets the filter reject the rule. Chromium's
  // selector stats, not this rule, measure what a rule costs.
  //
  // A subject a general sibling combinator (`~`) leads to names an ancestor key too,
  // or every element its key matches reads back over all its earlier siblings, which
  // costs a code block's thousands of token or line spans the square of their count.
  if (
    keyed &&
    !ancestors.some((each) =>
      namesElement(each, isFilterPart, { lists: false, anywhere: true }),
    )
  ) {
    if (isListedSubject(subject)) {
      faults.push({
        code: "css-selector-subject-key",
        values: { kind: "listed-subject" },
      });
    }
    if (selector[selector.length - 1]!.join === "~") {
      faults.push({
        code: "css-selector-subject-key",
        values: { kind: "sibling-unfiltered" },
      });
    }
  }

  return faults;
};

const scopeFaults = (start: Selector): Array<RawFault> => {
  const faults: Array<RawFault> = [];
  const uses = [...collectHasUses(start)];
  if (uses.some((use) => !namesElement(use.parts, isKeyPart))) {
    faults.push({
      code: "css-has-typed-subject",
      values: { kind: "scope-unkeyed-has" },
    });
  }
  if (uses.some(isHasOnRoot)) {
    faults.push({ code: "css-has-typed-subject", values: { kind: "root-has" } });
  }
  if (uses.some((use) => readsFocus([use.has]))) {
    faults.push({ code: "css-no-has-focus", values: {} });
  }
  return faults;
};

// --- Declarations, motion variables, layout classes, and queries ---

const isMotionDeclaration = (
  declaration: CssDeclaration,
  motionVars: ReadonlySet<string>,
): boolean =>
  MOTION_PROPERTY_RE.test(declaration.lowerName) || motionVars.has(declaration.name);

/** Custom properties consumed transitively by any CSS motion property. */
export const motionVarsFromCss = (
  texts: ReadonlyArray<string>,
  seed: ReadonlySet<string> = new Set(),
): ReadonlySet<string> => {
  const readers: Array<{
    readonly declaration: CssDeclaration;
    readonly reads: ReadonlyArray<string>;
  }> = [];
  for (const text of texts) {
    for (const declaration of cssDeclarations(parseStylesheet(text))) {
      const reads: Array<string> = [];
      walkCssValues(declaration.value as Array<ComponentValue>, ({ node }) => {
        if (isFunctionNode(node) && node.getName().toLowerCase() === "var") {
          const ident = node.value.find(isIdent);
          if (ident !== undefined) reads.push(ident.value[4].value);
        }
      });
      if (reads.length > 0) readers.push({ declaration, reads });
    }
  }
  const found = new Set<string>(seed);
  let size = -1;
  while (size !== found.size) {
    size = found.size;
    for (const { declaration, reads } of readers) {
      if (isMotionDeclaration(declaration, found)) {
        for (const name of reads) found.add(name);
      }
    }
  }
  return found;
};

/**
 * Extract Layout class names (`.layout-[a-z-]+`) owned by `browser/layouts.css`
 * from its parsed selector and `@scope` preludes.
 */
export const extractLayoutClasses = (layoutsCss: string): Array<string> =>
  [...cssSelectorClasses(layoutsCss)]
    .filter((name) => LAYOUT_CLASS_NAME_RE.test(name))
    .sort();

const isParenBlock = (cv: ComponentValue): cv is SimpleBlockNode =>
  isSimpleBlockNode(cv) && cv.startToken[0] === TokenType.OpenParen;

// Kleene three-valued logic for evaluating `@media` hover predicates without
// losing track of `not` applied to sibling features like `prefers-reduced-motion`.
type Tri = boolean | "unknown";
type HoverCapability = "hover" | "none";

const triNot = (v: Tri): Tri => (v === "unknown" ? "unknown" : !v);
const triAnd = (a: Tri, b: Tri): Tri =>
  a === false || b === false ? false : a === true && b === true ? true : "unknown";
const triOr = (a: Tri, b: Tri): Tri =>
  a === true || b === true ? true : a === false && b === false ? false : "unknown";

const lowerIdent = (cv: ComponentValue | undefined): string | undefined =>
  cv !== undefined && isIdent(cv) ? cv.value[4].value.toLowerCase() : undefined;

const evalMediaTerm = (
  term: ReadonlyArray<ComponentValue>,
  capability: HoverCapability,
): Tri => {
  if (term.length === 0) return "unknown";
  const first = term[0]!;
  const keyword = lowerIdent(first);
  if (keyword === "not") {
    return triNot(evalMediaCondition(term.slice(1), capability));
  }
  if (term.length === 1) {
    if (keyword === "all") return true;
    if (isParenBlock(first)) {
      const inner = meaningfulValues(first.value);
      if (inner.length === 0) return "unknown";
      if (lowerIdent(inner[0]) === "not" || inner.some(isParenBlock)) {
        return evalMediaCondition(inner, capability);
      }
      if (lowerIdent(inner[0]) === "hover") {
        if (inner.length === 1) return capability === "hover";
        if (inner.length === 3 && isTokenType(inner[1]!, TokenType.Colon)) {
          const val = lowerIdent(inner[2]);
          if (val === "hover") return capability === "hover";
          if (val === "none") return capability === "none";
        }
      }
    }
  }
  return "unknown";
};

const evalMediaCondition = (
  items: ReadonlyArray<ComponentValue>,
  capability: HoverCapability,
): Tri => {
  if (items.length === 0) return "unknown";
  if (lowerIdent(items[0]) === "not") {
    return triNot(evalMediaCondition(items.slice(1), capability));
  }
  let acc: Tri | undefined;
  let op: "and" | "or" = "and";
  let current: Array<ComponentValue> = [];
  const flush = (): void => {
    const val = evalMediaTerm(current, capability);
    acc = acc === undefined ? val : op === "and" ? triAnd(acc, val) : triOr(acc, val);
    current = [];
  };
  for (const cv of items) {
    const kw = lowerIdent(cv);
    if ((kw === "and" || kw === "or") && current.length > 0) {
      flush();
      op = kw;
    } else {
      current.push(cv);
    }
  }
  if (current.length > 0) flush();
  return acc ?? "unknown";
};

const evalMediaBranch = (
  cvs: ReadonlyArray<ComponentValue>,
  capability: HoverCapability,
): Tri => {
  const items = meaningfulValues(cvs);
  if (items.length === 0) return "unknown";
  if (lowerIdent(items[0]) === "only") {
    return evalMediaCondition(items.slice(1), capability);
  }
  return evalMediaCondition(items, capability);
};

const evalMediaList = (
  prelude: ReadonlyArray<ComponentValue>,
  capability: HoverCapability,
): Tri => {
  let acc: Tri = false;
  for (const branch of splitCommas(prelude)) {
    acc = triOr(acc, evalMediaBranch(branch, capability));
  }
  return acc;
};

const isNoHoverBranch = (branch: ReadonlyArray<ComponentValue>): boolean =>
  evalMediaBranch(branch, "hover") === false &&
  evalMediaBranch(branch, "none") !== false;

const queryFaults = (
  tokens: ReadonlyArray<ComponentValue>,
  atRule: string,
  byWidth: boolean,
  lineOf: (offset: number) => number,
): Array<{ readonly line: number; readonly values: Record<string, unknown> }> => {
  const found: Array<{
    readonly line: number;
    readonly values: Record<string, unknown>;
  }> = [];
  for (const block of tokens) {
    if (!isParenBlock(block)) continue;
    if (block.value.some(isParenBlock)) {
      found.push(...queryFaults(block.value, atRule, byWidth, lineOf));
      continue;
    }
    const feature = block.value.find(
      (cv) => isIdent(cv) && SIZE_FEATURE_RE.test(cv.value[4].value.toLowerCase()),
    );
    if (feature === undefined || !isIdent(feature)) continue;
    const name = feature.value[4].value.toLowerCase();
    const featureLine = lineOf(componentStartOffset(feature));
    // --- css-responsive-query ---
    // Responsive size queries (`@media` and `@container`) use font-relative `rem`/`em`
    // units and Media Queries Level 4 range syntax (`width >= 44rem`, `height >= 30rem`)
    // so breakpoints stay aligned under zoom and browser text-size settings and read in
    // one syntax across the codebase. With `disallowMediaWidth` (Layouts and widget
    // packages), viewport `@media` width/inline-size queries are also refused so
    // components and Layouts adapt to the container holding them rather than the window
    // (`browser/AGENTS.md`, `extending-styling.md`). Viewport `height` / `block-size` stays
    // allowed because `inline-size` containers cannot answer height queries.
    if (
      !byWidth &&
      atRule !== "container" &&
      (name.endsWith("width") || name.endsWith("inline-size"))
    ) {
      found.push({ line: featureLine, values: { kind: "media-width", feature: name } });
    }
    if (
      (name.startsWith("min-") || name.startsWith("max-")) &&
      block.value.some((cv) => isTokenType(cv, TokenType.Colon))
    ) {
      found.push({
        line: featureLine,
        values: { kind: "legacy-feature", feature: name },
      });
    }
    walkCssValues(block.value as Array<ComponentValue>, ({ node: cv }) => {
      if (isTokenNode(cv) && cv.value[0] === TokenType.Dimension) {
        const lowerUnit = cv.value[4].unit.toLowerCase();
        if (lowerUnit !== "rem" && lowerUnit !== "em") {
          found.push({
            line: lineOf(componentStartOffset(cv)),
            values: { kind: "unit", unit: cv.value[1] },
          });
        }
      }
    });
  }
  return found;
};

const declarationFaults = (
  declaration: CssDeclaration,
  hover: boolean,
  media: ReadonlyArray<ReadonlyArray<ComponentValue>>,
  motionVars: ReadonlySet<string>,
): Array<RawFault> => {
  const faults: Array<RawFault> = [];
  const name = declaration.lowerName;
  const value = serializeNormalized(declaration.value);

  // --- css-hover-media ---
  // A tint, wash or ink that a rule draws under `:hover` stands under
  // `@media (hover: hover)`: a finger leaves the control it tapped matching `:hover`
  // until its next tap elsewhere, so an unguarded tint stays on the tapped control
  // and reads as a state. A rule that pairs `:hover` with another state, such as
  // `:focus-visible`, splits its hover half out. A reveal (opacity, pointer events), a
  // raise (z-index) and a rule that takes a paint away (`none`, `transparent`) are
  // no tint, since a tap that leaves them standing shows nothing false.
  //
  // A transition or animation under `:hover` takes the same guard, and so does a
  // custom property that a `transition*` or `animation*` value reads, such as
  // `--lf-msg-control-fade`. On touch, a tapped control keeps matching `:hover`, so
  // its transition stays on, and an element that mounts or unhides fades in again
  // from its `@starting-style`. For the same reason, no transition or animation
  // stands under `@media (hover: none)` or `not (hover: hover)`, where touch shows
  // reveal controls at once.
  const noHover = media.some((prelude) => splitCommas(prelude).some(isNoHoverBranch));
  const unguarded =
    hover && !media.some((prelude) => evalMediaList(prelude, "none") === false);

  if (unguarded && HOVER_PAINT_RE.test(name)) {
    if (value !== "none" && value !== "transparent") {
      faults.push({
        code: "css-hover-media",
        values: { kind: "hover-paint", property: name, value },
      });
    }
  } else if (
    (unguarded || noHover) &&
    isMotionDeclaration(declaration, motionVars) &&
    !NO_MOTION_RE.test(value)
  ) {
    faults.push({
      code: "css-hover-media",
      values: {
        kind: noHover ? "no-hover-motion" : "hover-motion",
        property: declaration.name,
        value,
      },
    });
  }

  if (name === "z-index") {
    const items = meaningfulValues(declaration.value);
    const single = items.length === 1 ? items[0] : undefined;
    if (
      single !== undefined &&
      isTokenNode(single) &&
      single.value[0] === TokenType.Number
    ) {
      const numeric = single.value[4].value;
      if (!(numeric >= -1 && numeric <= 5)) {
        faults.push({
          code: "css-page-layer-z-index",
          values: { value: single.value[1] },
        });
      }
    }
  }

  return faults;
};

// --- Finding formatting ---

type CssLintCode =
  | "css-responsive-query"
  | "css-layout-isolation"
  | "css-page-layer-z-index"
  | "css-hover-media"
  | "css-has-typed-subject"
  | "css-highlight-keyed"
  | "css-focus-ancestor-type"
  | "css-from-end-position"
  | "css-no-has-focus"
  | "css-has-sibling-subject"
  | "css-has-named-anchor"
  | "css-selector-subject-key"
  | "css-widget-shadow-scoped"
  | "css-no-defined-pseudo";

const formatCssLintText = (
  code: CssLintCode,
  v: Readonly<Record<string, unknown>>,
): string => {
  const sheet = String(v["sheet"]);
  const line = String(v["line"]);
  switch (code) {
    case "css-responsive-query": {
      const kind = String(v["kind"]);
      if (kind === "media-width") {
        return `${sheet}:${line}: query \`@container\` instead of viewport \`@media\` width (\`${String(v["feature"])}\`) so widgets and Layouts adapt to the box that holds them`;
      }
      if (kind === "legacy-feature") {
        return `${sheet}:${line}: use range syntax (such as \`(width >= ...)\`) instead of legacy \`${String(v["feature"])}\` in \`@${String(v["at_rule"])}\` queries`;
      }
      return `${sheet}:${line}: use font-relative \`rem\` or \`em\` units instead of \`${String(v["unit"])}\` in \`@${String(v["at_rule"])}\` size queries so breakpoints scale with text size`;
    }
    case "css-layout-isolation": {
      if (v["kind"] === "layout-class") {
        return `${sheet}:${line}: \`${String(v["subject"])}\` reads a Layout class outside \`layouts.css\`; adapt to theme tokens and \`@container\` queries instead`;
      }
      if (v["kind"] === "layout-typography") {
        return `${sheet}:${line}: \`layouts.css\` owns placement, not type (\`${String(v["subject"])}\`)`;
      }
      return `${sheet}:${line}: avoid \`:host-context()\` in \`${String(v["subject"])}\`; adapt to theme tokens and \`@container\` queries instead`;
    }
    case "css-page-layer-z-index":
      return `${sheet}:${line}: \`z-index: ${String(v["value"])}\` is outside the range \`-1..5\` a widget's own layers use; number them within it, under \`isolation: isolate\` on their container (only Leaf's own sheets take a \`--lf-z-*\` token)`;
    case "css-hover-media": {
      const kind = String(v["kind"]);
      const property = String(v["property"]);
      const value = String(v["value"]);
      if (kind === "hover-paint") {
        return `${sheet}:${line}: hover paint \`${property}: ${value}\` stands outside \`@media (hover: hover)\`, so a touch tap leaves it painted`;
      }
      if (kind === "no-hover-motion") {
        return `${sheet}:${line}: motion \`${property}: ${value}\` under \`@media (hover: none)\` or \`not (hover: hover)\` keeps reveal transitions active on touch`;
      }
      return `${sheet}:${line}: hover motion \`${property}: ${value}\` stands outside \`@media (hover: hover)\`, so a sticky touch \`:hover\` keeps the motion active`;
    }
    case "css-has-typed-subject": {
      const kind = String(v["kind"]);
      const selector = String(v["selector"]);
      if (kind === "after-has") {
        return `${sheet}:${line}: name an element in the subject after \`:has()\` in \`${selector}\` so Chromium does not restyle the whole \`:has()\` subtree on attribute writes`;
      }
      if (kind === "any-argument") {
        return `${sheet}:${line}: name what \`:has()\` looks for instead of \`*\` in \`${selector}\`, or Firefox searches the whole box for the subject each time any element joins or leaves it`;
      }
      if (kind === "scope-unkeyed-has") {
        return `${sheet}:${line}: key \`@scope (${selector})\` by a class, id, or attribute, not by a type or \`:has()\` alone`;
      }
      if (kind === "root-has") {
        return `${sheet}:${line}: avoid \`:has()\` on \`:root\`, \`html\`, \`body\`, or \`.lf-chrome\` in \`${selector}\` (except a direct-child \`body:has(> .keyed)\`); carry the state on the styled container or \`.lf-chrome\` instead`;
      }
      return `${sheet}:${line}: in \`${selector}\`, put a class, id, attribute, or custom tag on the element before \`:has(> …)\`, since the selector goes on after it`;
    }
    case "css-highlight-keyed":
      return `${sheet}:${line}: name an element, class, id, or attribute before \`::highlight()\` in \`${String(v["selector"])}\``;
    case "css-focus-ancestor-type":
      return `${sheet}:${line}: focus state in an ancestor compound before a type-only subject in \`${String(v["selector"])}\` restyles every matching element on focus moves; key the subject with a class, id, attribute, or custom tag`;
    case "css-from-end-position":
      return `${sheet}:${line}: \`${String(v["selector"])}\` counts from the end, so name the element or an ancestor by a class, id, attribute, or custom tag`;
    case "css-no-has-focus":
      return `${sheet}:${line}: \`:has()\` reads focus state only in the rule's subject compound, with nothing after it (\`.box:has(> .x:focus-visible)\`): \`${String(v["selector"])}\``;
    case "css-has-sibling-subject":
      return `${sheet}:${line}: name the element \`:has(~ …)\` is asked of by a class, id, attribute, or custom tag in \`${String(v["selector"])}\``;
    case "css-has-named-anchor":
      return v["scoped"] === true
        ? `${sheet}:${line}: name the element \`${String(v["anchor"])}\` asks \`:has()\` of by a type, class, id, or attribute before \`:has()\` so Firefox does not test every element as an anchor`
        : `${sheet}:${line}: name the element \`${String(v["anchor"])}\` asks \`:has()\` of, or an element in each compound inside \`:has()\`, so Firefox does not restyle unrelated siblings on writes`;
    case "css-selector-subject-key":
      return v["kind"] === "listed-subject"
        ? `${sheet}:${line}: \`${String(v["selector"])}\` names the element it styles only in a list; split it into separate selectors, or put a class, id, or attribute before the list`
        : `${sheet}:${line}: name the siblings' parent by a class, id, attribute, or custom tag before \`${String(v["selector"])}\``;
    case "css-widget-shadow-scoped":
      return `${sheet}:${line}: rule \`${String(v["selector"])}\` in \`widget-shadow.css\` must name an \`lf-\` element/class or \`:host\``;
    case "css-no-defined-pseudo":
      return `${sheet}:${line}: avoid \`:defined\` in \`${String(v["selector"])}\` — Leaf widgets render through \`WidgetHost\` rather than custom-element upgrades; match \`[data-lf-rendered]\` instead`;
  }
};

export interface CssLintOptions {
  readonly disallowMediaWidth?: boolean;
  readonly isPackage?: boolean;
  readonly isLayoutsCss?: boolean;
  readonly checkSelectorSubjectKey?: boolean;
  readonly checkWidgetShadowScoped?: boolean;
  readonly onlyRules?: ReadonlySet<string>;
  readonly motionVars?: ReadonlySet<string>;
  readonly layoutClasses?: ReadonlyArray<string>;
}

/** Run Leaf's canonical CSS rules on one stylesheet. */
export const lintCss = (
  css: string,
  sheet: string,
  options?: CssLintOptions,
): Array<SourceFinding> => {
  const {
    checkSelectorSubjectKey = false,
    checkWidgetShadowScoped = false,
    disallowMediaWidth = false,
    isLayoutsCss = false,
    isPackage = true,
    onlyRules,
  } = options ?? {};
  const motionVars = options?.motionVars ?? motionVarsFromCss([css]);
  const layoutClasses: ReadonlySet<string> = new Set(options?.layoutClasses ?? []);

  const locate = buildLineIndex(css);
  const lineOf = (offset: number): number => locate(offset).row;

  const findings: Array<SourceFinding> = [];
  const add = (
    code: CssLintCode,
    line: number,
    values: Record<string, unknown>,
  ): void => {
    if (onlyRules !== undefined && !onlyRules.has(code)) return;
    const allValues = { sheet, line, ...values };
    findings.push({
      code,
      severity: "warning",
      values: allValues,
      text: formatCssLintText(code, allValues),
    });
  };

  const hasPseudoClass = (tree: Selector, pseudo: string): boolean => {
    for (const part of selectorParts(tree)) {
      if (part.pseudo === pseudo && !part.pseudoElement) return true;
    }
    return false;
  };

  const checkSelectorParts = (
    trees: ReadonlyArray<Selector>,
    subject: string,
    line: number,
  ): void => {
    if (
      !isLayoutsCss &&
      layoutClasses.size > 0 &&
      trees.some((tree) => {
        for (const part of selectorParts(tree)) {
          if (part.className.length > 0 && layoutClasses.has(part.className)) {
            return true;
          }
        }
        return false;
      })
    ) {
      add("css-layout-isolation", line, { kind: "layout-class", subject });
    }
    // --- css-no-defined-pseudo ---
    // Single-tree Effect UI renders widgets through `WidgetHost` rather than registering
    // custom elements on Leaf pages, so `:defined` never matches a Leaf widget and
    // `:not(:defined)` would stay matched forever. Use `[data-lf-rendered]` instead.
    if (trees.some((tree) => hasPseudoClass(tree, "defined"))) {
      add("css-no-defined-pseudo", line, { selector: subject });
    }
  };

  const checkSelector = (
    text: string,
    line: number,
    scopes: ReadonlyArray<string>,
  ): Selector => {
    const tree = selectorTree(text);
    checkSelectorParts([tree], text, line);
    if (isPackage && hasPseudoClass(tree, "host-context")) {
      add("css-layout-isolation", line, { kind: "host-context", subject: text });
    }
    for (const fault of selectorFaults(
      tree,
      scopes.length > 0,
      checkSelectorSubjectKey,
    )) {
      const named = Object.hasOwn(fault.values, "anchor") ? {} : { selector: text };
      add(fault.code, line, { ...fault.values, ...named });
    }
    // --- css-widget-shadow-scoped ---
    // `widget-shadow.css` is also loaded into the document layer, so every rule (or
    // an enclosing `@scope`) must name an `lf-` element/class or `:host`.
    if (
      checkWidgetShadowScoped &&
      ![text, ...scopes].some((candidate) => NAMED_WIDGET_RE.test(candidate))
    ) {
      add("css-widget-shadow-scoped", line, { selector: text });
    }
    return tree;
  };

  const walk = (
    nodes: ReadonlyArray<CssBlockItem | CssRuleNode>,
    selectors: ReadonlyArray<string>,
    hover = false,
    media: ReadonlyArray<ReadonlyArray<ComponentValue>> = [],
    scopes: ReadonlyArray<string> = [],
  ): void => {
    for (const node of nodes) {
      if (node.type === "error") continue;
      const line = lineOf(node.offset);
      if (node.type === "declaration") {
        for (const fault of declarationFaults(node, hover, media, motionVars)) {
          add(fault.code, line, fault.values);
        }
        if (isLayoutsCss && TYPOGRAPHY_RE.test(node.lowerName)) {
          add("css-layout-isolation", line, {
            kind: "layout-typography",
            subject: node.lowerName,
          });
        }
      } else if (node.type === "qualified-rule") {
        const inner = expandSelectors(node.prelude, selectors);
        let innerHover = false;
        for (const text of inner) {
          const tree = checkSelector(text, line, scopes);
          if (hasPseudoClass(tree, "hover")) innerHover = true;
        }
        walk(parseCssBlockContents(node.content), inner, innerHover, media, scopes);
      } else if (!node.lowerName.endsWith("keyframes")) {
        const keyword = node.lowerName;
        const prelude = serializeNormalized(node.prelude);
        if (keyword === "media" || keyword === "import" || keyword === "container") {
          for (const fault of queryFaults(
            node.prelude,
            keyword,
            !disallowMediaWidth,
            lineOf,
          )) {
            add("css-responsive-query", fault.line, {
              at_rule: keyword,
              ...fault.values,
            });
          }
        }
        if (keyword === "scope") {
          const scopeSelectors = node.prelude
            .filter(isParenBlock)
            .flatMap((block) => parseSelectors(block.value));
          checkSelectorParts(scopeSelectors, prelude, line);
          const start = node.prelude.find(isParenBlock);
          if (start !== undefined) {
            for (const each of splitCommas(start.value)) {
              const text = serializeNormalized(each);
              for (const fault of scopeFaults(selectorTree(text))) {
                add(fault.code, line, { selector: text, ...fault.values });
              }
            }
          }
        }
        if (node.content !== undefined) {
          walk(
            parseCssBlockContents(node.content),
            selectors,
            hover,
            keyword === "media" ? [...media, node.prelude] : media,
            keyword === "scope" ? [...scopes, prelude] : scopes,
          );
        }
      }
    }
  };

  walk(parseStylesheet(css), []);
  return findings;
};
