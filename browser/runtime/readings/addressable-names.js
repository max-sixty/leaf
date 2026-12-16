/* Compiled from addressable-names.ts by build/typescript.mjs; edit that file. */ /* What the chrome calls an addressable element: the words it says
 * (`addressableSays`), the name the authoring contract gives it (`addressableName`),
 * the element a heading titles by that contract (`titledElement`), the label every
 * surface shows for it away from the page (`addressableLabel`), and the word and label
 * an anchor on it shows (`sectionLabel`). Each reads authored words through the passage
 * reader, so generated chrome never names anything. The word for an element's kind is
 * its widget module's where it gives one (`kindWord`), else the library's
 * (lib/element-word.js, `addressableWord`).
 *
 * A name and a label are read by one rule from either form of an element (`Nameable`):
 * the element the page draws, or the authored Source a widget reads while it draws. A
 * control in the Source is named by the <label> HTML associates with it there, the one
 * whose `for` names its id, else the label around it. The Source holds only what the
 * author wrote, so the words and holders a widget draws are all that name an element
 * only as drawn.
 *
 * What a widget's authored Source settles about it, its module says from that Source
 * through options it registers with `defineWidget` (state/widget-output.js,
 * `WidgetMeta`): the word for its kind (`word`) and the words that name it where its
 * author gave it no name (`says`), as a suggestion is a rewrite that says "red → blue".
 * A drawn widget is asked by the Source it was drawn from (`drawnFrom`).
 *
 * Each reading has one implementation, which takes `get` and reads an element's words
 * through it (passages.js, `named`, `elementReading`). A reader that hands a Source
 * element follows the page's Source, the settlements that take words off the page and
 * the modules' options, whatever the page draws: what the author's markup settles is a
 * fold of the Source. One that hands a drawn element reads what the page draws, as a
 * widget or a script may draw an element no Source holds, and follows what the walk
 * tells of the words it reads (`elementReading`), of how the elements it reads are put
 * together (`followOwn`) and of what names a part (`followFiling`), as each naming it
 * reads does. A form without `get` reads once (`readAtom`), for a caller such as a
 * paint or a press. */
import { isElementName } from "../state/registry-contract.js";
import { registry } from "../state/registry.js";
import {
  authoredScope,
  CAPTIONS,
  elementInlineReading,
  elementReading,
  followFiling,
  followOwn,
  HEADING,
  named,
  namedInline,
  SUMMARY,
  TEXT_BLOCK_TAGS,
} from "./passages.js";
import { excerptInline, joinInline,             } from "../lib/inline.js";
import {
  PAGE_OUTPUT_SCOPE,
  sourceLabelsOf,
  sourceParentsOf,
} from "../state/page-source.js";
import { readSourceIndex, widgetMetaAtom } from "../state/widget-output.js";
import { addressableWord } from "../lib/element-word.js";
import { upFrom } from "../lib/shadow-tree.js";
import { AUTHORED, drawnFrom, uiInside } from "../base/ui-marks.js";
import { authoredHolder } from "../base/widget-roots.js";
import { excerptWords } from "../lib/words.js";
import { readAtom,               } from "../base/state-atom.js";


// The options a widget's module registers for an element's tag, and the Source it
// reads them over: the element's own, or the one a drawn element was drawn from.
const optionsFor = (get          , node          ) => {
  const source = drawn(node) ? drawnFrom(node) : node;
  return source ? { source, meta: get(widgetMetaAtom(source.tag)) } : null;
};
// The words a widget's module says name an element of its tag (`says`), or "".
const widgetSays = (get          , node          ) => {
  const options = optionsFor(get, node);
  return options?.meta?.says?.(options.source, get) ?? "";
};

// The label is rooted at the addressable and reads its authored words. Generated annotation
// chrome is excluded by the same passage reader used for anchor resolution. Display
// surfaces constrain these complete words to their available space.
const saysOf = (get          , addressable         ) =>
  widgetSays(get, addressable) || elementReading(get, addressable);
export const addressableSays = (addressable                            ) =>
  addressable ? saysOf(readAtom, addressable) : "";

/** The word for an element's kind as Leaf names it, read through `get`: the
 *  `aria-roledescription` its author gave it, else the word its widget's module gives
 *  its kind from its Source (`word`), as a suggestion is a rewrite, else the library's
 *  (lib/element-word.js, `addressableWord`). */
export const kindWordWith = (get          , node                             ) => {
  if (!node) return "";
  const role = attributeOf(node, "aria-roledescription");
  if (role) return role;
  const options = optionsFor(get, node);
  return options?.meta?.word?.(options.source) || addressableWord(node);
};
export const kindWord = (node                             ) =>
  kindWordWith(readAtom, node);

// What names an element, where the authoring contract gives it a name
// (`skills/leaf/references/extending-leaf.md`, "Reading the page and content helpers"): the name its author
// declares, else the caption HTML gives it. A widget the registry registers declares
// its name in its `label` attribute (the registry's `$attributes`), as an option, a
// card, a tab or a column does; only a `reading-role: group` widget falls back to its
// opening heading (alone or in an `<hgroup>`), and other widgets take no name from
// their markup. Plain markup is named by its caption: a disclosure by its <summary>,
// an <hgroup> by its heading, and a `section` or `article` by the heading it opens
// with, alone or in an <hgroup>. That last is a reading of position the maintainer
// agreed to (root AGENTS.md, "Read what the page states"): HTML calls h1–h6 "headings
// for their sections" without saying which element is the section, and an element that
// opens with its heading is the case where the two agree. No other element is named by
// a heading inside it, and a <strong> names nothing. The words are the ones the author
// wrote less a popover's and a tag chip's (the `named` reading), so neither a gloss's
// explanation nor a "new" chip is part of a heading's name, and generated chrome names
// nothing: chrome inside the element,
// asked about the element's own insides, since a section an agent sent in a reply
// stands inside the floating panel's chrome and its heading is still its name. An
// element the contract gives no name answers "". The server names an obligation's
// element by the same rule off the document (`passages.element_name`), and
// `tests/name_cases.json` holds both to the same cases.
//
// Rejected: naming any element by a leading heading, looked for inside a <header> or
// past an eyebrow, which names a `div` by where a heading happens to stand; and titling
// a non-group widget by its leading heading, summary or <strong>, which names an option
// by how its first words look.

// An element a name or label is read for: one the page draws, or its authored Source.

const drawn = (node          )                  => "nodeType" in node;
const tagOf = (node          ) => (drawn(node) ? node.localName : node.tag);
const attributeOf = (node          , name        ) =>
  ((drawn(node) ? node.getAttribute(name) : node.attrs[name]) ?? "").trim();
const wordsOf = (get          , node          ) =>
  drawn(node) ? elementReading(get, node, "named") : named(get, node);
const inlineOf = (get          , node          )         =>
  drawn(node) ? elementInlineReading(get, node, "named") : namedInline(get, node);
// The words a child of a drawn element holds bare, or null where it is an element: a
// run of text, or the span a widget's view draws one in (readings/authored-tree.js,
// `drawSource`).
const bareWords = (child      ) =>
  child.nodeType === Node.TEXT_NODE ||
  (child instanceof Element && child.getAttribute(AUTHORED) === "text")
    ? (child.textContent ?? "")
    : null;
// The first child of `node` the author wrote whose tag is in `wanted`, or null. Leaf's
// chrome, which only a drawn element holds, is passed over.
const childOf = (node          , wanted                     )                  =>
  (drawn(node)
    ? [...node.children].find((at) => wanted.has(at.localName) && !uiInside(at, node))
    : node.children.find(
        (at)                      => typeof at !== "string" && wanted.has(at.tag),
      )) ?? null;
// What the author put first in `node`, past blank text: words, or an element.
function firstIn(node          )                           {
  if (!drawn(node))
    return node.children.find((at) => typeof at !== "string" || at.trim()) ?? null;
  for (const child of node.childNodes) {
    const words = bareWords(child);
    if (words?.trim()) return words;
    if (words === null && child instanceof Element && !uiInside(child, node))
      return child;
  }
  return null;
}
const tagsIn = (selector        )                      => new Set(selector.split(", "));
export const HEADING_TAGS = tagsIn(HEADING);
const SUMMARY_TAGS = tagsIn(SUMMARY);
const CAPTION_TAGS = tagsIn(CAPTIONS);
const SECTION_TAGS = tagsIn("section, article");
const isGroup = (tag        ) =>
  registeredTag(tag) && registry[tag]?.["reading-role"] === "group";
/** The caption that names plain markup or a `reading-role: group` element by that
 * rule, or null: a disclosure's first <summary>, an hgroup's heading, or the heading a
 * section, article, or group opens with, alone or in an <hgroup>. Finding it reads the
 * element's children as they stand. */
export const leadingTitle = (container         ) =>
  openingTitle(container)                  ;
function openingTitle(node          )                  {
  const tag = tagOf(node);
  if (tag === "details") return childOf(node, SUMMARY_TAGS);
  if (tag === "hgroup") return childOf(node, HEADING_TAGS);
  // Any other widget's name is its `label` alone.
  if (!SECTION_TAGS.has(tag) && !isGroup(tag)) return null;
  const first = firstIn(node);
  if (!first || typeof first === "string") return null;
  if (tagOf(first) === "hgroup") return openingTitle(first);
  return HEADING_TAGS.has(tagOf(first)) ? first : null;
}
/** Whether the registry registers elements of `tag`, as it does each widget's. */
export const registeredTag = (tag        ) =>
  isElementName(tag) && Object.hasOwn(registry, tag);
// The element a heading titles: the outermost one it names by the rule above, its
// hgroup and the section or article that opens with it; or else the heading itself.
// `lf-toc` starts each row's stretch of the page at it, a heading's link takes
// its address, and a heading's link preview counts the conversations about it
// (records/thread/placement.js, `conversationsAbout`). `titlingHeading` reads it the other way
// round.
//
// Rejected: titling the outermost element whose first heading this is, past wrappers
// and an eyebrow, wherever every other heading inside ranks lower. It reads position
// and rank anywhere around the heading, so a `div`, a page's column or a section
// wrapping a question takes a title its author never gave it, and answering needs the
// document's whole outline.
export function titledElement(heading         )          {
  let titled = heading;
  for (let at = heading.parentElement; at; at = at.parentElement)
    if (leadingTitle(at) === heading) titled = at;
    else break;
  return titled;
}
/** The heading that titles `element` (`titledElement`), or null. */
export function titlingHeading(element         )                 {
  const title = leadingTitle(element);
  return title?.matches(HEADING) ? title : null;
}
// The title a widget's `label` attribute holds, such as a tab's: the one attribute
// that names its element on every widget that takes it (`$attributes`, Python's
// `registry.contract.NAME_ATTRIBUTE`).
const declaredName = (node          ) =>
  registeredTag(tagOf(node)) ? attributeOf(node, "label") : "";


// Where a name comes from: an attribute's words, or an element whose words, in the
// `named` reading, are the name. A reader that reads names as something else draws
// them, as a preview reads them as the page draws them, reads the same source.
const namingWords = (get          , naming                         )         =>
  !naming ? "" : "words" in naming ? naming.words : wordsOf(get, naming.by);
const namingInline = (get          , naming                         )         =>
  !naming ? "" : "words" in naming ? naming.words : inlineOf(get, naming.by);
// What `addressableName` reads, by the rule above: its declared attribute, else its
// leading title.
function addressableNaming(get          , node          )                          {
  const declared = declaredName(node);
  return declared
    ? { words: declared }
    : namedBy(get, drawn(node) ? leadingTitle(node) : openingTitle(node));
}
// A name read from the words of `by`, or null where it holds none.
const namedBy = (
  get          ,
  by                             ,
)                          => (by && wordsOf(get, by) ? { by } : null);
export const addressableName = (node                             ) =>
  node ? namingWords(readAtom, addressableNaming(readAtom, node)) : "";

// What the chrome calls an element away from it: an On Me row, a Page Map heading,
// a thread's anchor, a feed row. The element's name comes first: `addressableName`,
// else its own caption, the `aria-label` its author gave it, or a control's <label>.
// An element its module names (a module's `says`), or whose words are its own (a block
// of prose, a table row, anything holding text of its own), is otherwise named by them,
// cut short, and by its holder's name where it holds none. Any other
// element's words are its members' run together, a question's with its options' and
// their chips', which name nothing, so it takes the name of the nearest element
// holding it that has one, short of the document it stands in (the page's column, or
// a message's body): a question's options by the question, a chart by its section.
// Past that, plain markup is named by its words cut short, and a registered widget by
// nothing: empty, and the caller says the element's word (`addressableWord`), which it
// usually shows beside this anyway.
export const LABEL_WORDS = 60;
// A drawn element's own caption.
const captionOf = (element         ) =>
  childOf(element, CAPTION_TAGS)                  ;
// The elements whose `alt` HTML says stands for them.
const PICTURED = new Set(["area", "img", "input"]);
// A form control's caption is its <label>.
function accessibleNaming(get          , node          )                          {
  const label = attributeOf(node, "aria-label");
  if (label) return { words: label };
  const alt = PICTURED.has(tagOf(node)) ? attributeOf(node, "alt") : "";
  return namedBy(get, labelOf(get, node)) ?? (alt ? { words: alt } : null);
}
// The <label> that names a control: the first the page lists for a drawn one, and for
// one in the Source, the label whose `for` names its id, else the label around it
// whose first control it is, as HTML associates them.
function labelOf(get          , node          )                  {
  if (drawn(node)) return (node                             ).labels?.[0] ?? null;
  if (!labelable(node)) return null;
  const index = readSourceIndex(get, node.scope ?? PAGE_OUTPUT_SCOPE);
  const forIt = node.attrs.id ? sourceLabelsOf(index).get(node.attrs.id) : undefined;
  if (forIt) return forIt;
  const parents = sourceParentsOf(index);
  for (let at = parents.get(node); at; at = parents.get(at))
    if (at.tag === "label")
      return !Object.hasOwn(at.attrs, "for") && firstControlIn(at) === node ? at : null;
  return null;
}
// The elements a <label> can name (HTML's labelable elements).
const LABELABLE = new Set([
  "button",
  "input",
  "meter",
  "output",
  "progress",
  "select",
  "textarea",
]);
const labelable = (node               ) =>
  LABELABLE.has(node.tag) && node.attrs.type?.toLowerCase() !== "hidden";
// The first element under `node` a <label> can name, in the Source's order.
function firstControlIn(node               )                       {
  for (const child of node.children) {
    if (typeof child === "string" || child.tag === "template") continue;
    if (labelable(child)) return child;
    const inner = firstControlIn(child);
    if (inner) return inner;
  }
  return null;
}
export const accessibleName = (element         ) =>
  namingWords(readAtom, accessibleNaming(readAtom, element));
// The name an element has itself, before any holder lends it one, and where it comes
// from. A drawn element's is read from how it is put together, its children and
// attributes, which it follows (`followOwn`), and from the words of what names it.
const ownNamingOf = (get          , node          )                          => {
  if (drawn(node)) followOwn(get, node);
  return (
    addressableNaming(get, node) ??
    namedBy(get, drawn(node) ? captionOf(node) : childOf(node, CAPTION_TAGS)) ??
    accessibleNaming(get, node)
  );
};
export const ownNamingWith = (get          , element         ) =>
  ownNamingOf(get, element)                 ;
export const ownNaming = (element         ) => ownNamingWith(readAtom, element);
export const ownName = (element         ) => namingWords(readAtom, ownNaming(element));
// Bare words a widget's view holds in its outlet (`authored`) are still its own. A table
// row's cells are the fields of one record, so their words are the row's own, unlike a
// list's items.
const saysItself = (node          ) =>
  TEXT_BLOCK_TAGS.has(tagOf(node)) ||
  tagOf(node) === "tr" ||
  (drawn(node)
    ? [...authoredHolder(node).childNodes].some((child) => bareWords(child)?.trim())
    : node.children.some((child) => typeof child === "string" && child.trim()));
// The label is read from the authored Source handed it, which a reader that takes `get`
// follows with the settlements and the modules' options, or from a drawn element. A
// drawn element's label follows the words it is read from, each reading following its
// own (`elementReading`, `named`), and how the element and its holders are put together
// (`followOwn`), which decides whether it holds words of its own and what names it: a
// section named by its heading follows the heading and its own children, not a counter
// a script rewrites in a paragraph further down, and a result its section names follows
// the words a script later gives it. It follows a <label> for it or a caption over it
// as the walk refiles (`followFiling`).
export function addressableLabelWith(get          , node                             ) {
  if (!node) return "";
  if (drawn(node)) followFiling(get);
  const own = namingWords(get, ownNamingOf(get, node));
  if (own) return own;
  const said = widgetSays(get, node);
  if (said) return excerptWords(said, LABEL_WORDS);
  // Whether it holds words of its own is read from what its outlet holds directly.
  if (drawn(node)) followOwn(get, authoredHolder(node));
  const excerpt = () =>
    excerptWords(
      drawn(node) ? elementReading(get, node) : named(get, node),
      LABEL_WORDS,
    );
  if (saysItself(node)) {
    const words = excerpt();
    if (words) return words;
  }
  const held = namingWords(get, holderNaming(get, node));
  if (held) return held;
  // A registered widget has a word of its own, which says more than its members' words
  // run together. Plain markup has none worth saying (a `div`), so its words are the
  // last resort.
  return registeredTag(tagOf(node)) ? "" : excerpt();
}
export function addressableInlineWith(
  get          ,
  node                             ,
)         {
  if (!node) return "";
  if (drawn(node)) followFiling(get);
  const own = namingInline(get, ownNamingOf(get, node));
  if (own) return own;
  const said = widgetSays(get, node);
  if (said) return excerptWords(said, LABEL_WORDS);
  if (drawn(node)) followOwn(get, authoredHolder(node));
  const excerpt = () =>
    excerptInline(
      drawn(node) ? elementInlineReading(get, node) : namedInline(get, node),
      LABEL_WORDS,
    );
  if (saysItself(node)) {
    const words = excerpt();
    if (words) return words;
  }
  const held = namingInline(get, holderNaming(get, node));
  if (held) return held;
  return registeredTag(tagOf(node)) ? "" : excerpt();
}
export const addressableLabel = (element                            ) =>
  addressableLabelWith(readAtom, element);

// The name of the nearest element holding `element` that has one, short of the document
// it stands in (the page's column, or a message's body), or "": a question's options are
// named by the question, a chart by its section. The chrome's label for an element
// reads it (`addressableLabel`); a place's name, which follows headings inside the
// holder too, is records/thread/placement.js's `partOver`. The page's column is `main`, beside the
// body's other content; a name its author gives it, such as an `aria-label`, names the
// page, not each unnamed element in it.
function holderNaming(get          , node          )                          {
  for (const at of holdersOf(get, node)) {
    const naming = ownNamingOf(get, at);
    if (naming) return naming;
  }
  return null;
}
function* holdersOf(get          , node          )                      {
  if (drawn(node)) {
    const scope = authoredScope(node);
    const column = (at         ) =>
      at.localName === "main" && at.parentElement === scope;
    for (let at = upFrom(node); at && at !== scope && !column(at); at = upFrom(at))
      yield at;
    return;
  }
  const parents = sourceParentsOf(
    readSourceIndex(get, node.scope ?? PAGE_OUTPUT_SCOPE),
  );
  for (
    let at = parents.get(node);
    at && !(at.tag === "main" && !parents.has(at));
    at = parents.get(at)
  )
    yield at;
}

// A thread's § coordinate and the visual-action picker both show it.
export const sectionLabelWith = (
  get          ,
  addressable                             ,
) =>
  [kindWordWith(get, addressable), addressableLabelWith(get, addressable)]
    .filter(Boolean)
    .join(" · ");
export const sectionInlineWith = (
  get          ,
  addressable                             ,
)         =>
  joinInline(
    [kindWordWith(get, addressable), addressableInlineWith(get, addressable)],
    " · ",
  );
export const sectionLabel = (addressable                            ) =>
  sectionLabelWith(readAtom, addressable);
