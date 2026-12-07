/* What a target previews and which parts of it its visible face already shows
   (annotations/preview.js): the one reader of a control's accessible name, labels,
   quiet words, key chips, `lfPreview` declarations, links into the page
   (annotations/place-preview.js), and `title` fallback.

   - A control previews its name and its keys without declaring either: its accessible
     name where its face doesn't say it, as where the face shows a symbol or a mark its
     markup names, and each press that reaches it from where the user is
     (control-keys.js, `controlKeys`) as key chips beside its name, which a coarse
     pointer leaves out with every other advertised key. Its face is its own words, a
     select's chosen option rather than every option, and the words of the labels beside
     it. It says a name the control's markup gives where either holds the other's words,
     as a key chip or a count beside a name leaves it said, or where the name is marks
     alone that the face draws and nothing more, as a reaction's emoji, and a name its
     content gives unless it cuts a word of it short. A face that cuts none leaves
     unsaid only the control's quiet words (`.lf-quiet`, records/native-content.js),
     which the screen doesn't show, as a check's verdict beside a case's title. The
     preview reads those words alone; where key chips stand in it, the control's whole
     name heads them. A control whose face says its name and that no key reaches
     previews nothing. A field the user types in previews nothing: its words are what
     they read. A control is any native or ARIA press, a range and a select among them
     (dom/control-selectors.js, `PRESSES`), or a custom control whose `data-lf-offer`
     names its press (dom/widget-elements.js, `PRESSABLE`). The rest of Leaf's chrome,
     such as a thread card a walk lands on or a pointer rests in, previews no name of its
     own, since its words are what the user reads.
   - An element declares what pointing at it adds as its `lfPreview(route)`
     (extending-leaf.md). On a control its lines stand under the control's own name and
     keys, and its name replaces the accessible name where that says more than the face
     should; `keys` are presses the control's own chips leave out, as a grip's activation
     keys or the keys of a Go-to door, each the bindings of its steps, which the face
     spells as it spells those chips (`lines`). A widget declares it with no import, as
     it declares `lfCommands` and `lfCopy()`, so off Leaf it reads nothing. What a
     declaration throws is reported and shows nothing.
   - A `title` is its writer's, and the browser shows it to a pointer: over an element
     the browser's tooltip speaks for, its own title or one around it, a pointer reads no
     preview, so no second tooltip stands beside the browser's. Focus and a finger, which
     the browser's tooltip never reaches, read its words as a line under the element's
     name, or as its name where it has none. Nothing here writes or removes a title, so it
     says what its writer last wrote and names what it names. Leaf's own controls declare
     their words as `lfPreview` and write no title on Leaf (the library's control
     constructors, lib/controls.js, write one off Leaf, where the browser's tooltip is
     the only reading).
   - A link an author wrote into the page previews the place it names, and what that
     place holds (place-preview.js), since that is what pressing it opens.
   - Whatever supplies it, a reading says only what its target's face doesn't show
     whole: a line the face shows uncut goes, as does a press whose key chip it draws or
     the command hints label it with (command-hints.js, `drawnKeys`), as a playground's
     commit wears its `1`, and a reading left with only the face's own words shows
     nothing (`beyondFace`), so a status declaring its words for where its row, or a box
     around it, cuts them previews only while they're cut. Reading a face stops at a few
     lines (`FACE`), so a preview over a long section costs what one over a button does.

   Nothing standing open (`aria-expanded="true"`) previews, since what pressing it opens
   is already in front of the user, and the search goes on outward from it, as it does
   from a proxy, whose thing previews for it.

   Rejected: taking a title off its element as the pointer comes, to read it on every
   route with no second tooltip beside it, which keeps words a writer has since removed
   and leaves a control its title named unnamed; holding a `title` off only while the
   pointer rests within its element and putting it back as the pointer leaves, which
   writes it twice a hover, each a change of the element's description a screen reader
   hears; the platform's `title` alone for Leaf's controls, which no finger or keyboard
   reads and which can't draw a key chip; counting every element wearing `data-lf-offer`
   as a control, so a thread card previews its accessible name, its own first words, to a
   pointer resting in it and to a `t` walk landing on it, where the preview takes the
   Escape that lets go of the thread; and reading a control off `data-lf-offer` alone, a
   press marker, which left out Leaf's own ranges and selects, since they wear an empty
   one. */
import { nativeModalAdmits } from "../dom/layer-stack.js";
import { controlKeys, reachingNow } from "../dom/keyboard/control-keys.js";
import { drawnKeys } from "../readings/key-badges/command-hints.js";
import { advertisesKeys, spell } from "../dom/keyboard/bindings.js";
import { typesText } from "../dom/focus-targets.js";
import { declarationFor } from "../state/registry.js";
import { AUTHORED } from "../base/ui-marks.js";
import { labelWords } from "../lib/words.js";
import {
  isElement,
  isHTML,
  labelledBy,
  overIn,
  renderedParent,
  under,
} from "../lib/shadow-tree.js";
import { actionClass } from "../lib/control-faces.js";
import { PRESSABLE, titleOf } from "../dom/widget-elements.js";
import { PRESSES } from "../dom/control-selectors.js";
import { clippedContents, drawsText, placeHolder } from "../dom/geometry.js";
import { hasArea } from "../lib/rect.js";
import { linkPreview } from "./place-preview.js";

import type { Box } from "../base/box.js";
import type {
  Words,
  Presses,
  List,
  Preview,
  Declared,
  Route,
  Read,
} from "../base/preview-declaration.js";
import type { ClipCache } from "../dom/geometry.js";
import { readAtom } from "../base/state-atom.js";

export type Reading = {
  name: Words | null;
  keys: Presses;
  detail: Words[];
  list: List | null;
  at: Element | Box | null;
  about: Element | null;
  excerpt: boolean;
  surface: HTMLElement | null;
  restates: boolean;
  declared: Preview | null;
};

export type Target = Element | Range;

export const CONTROL = `${PRESSES}, ${PRESSABLE}`;
// A proxy stands in for what the pointer takes by itself (control-faces.js, `proxy`),
// so what it stands for previews: a gloss's proxy, its phrase.
export const PROXY = `.${actionClass("proxy")}`;

// Whether the browser shows its own tooltip over the innermost node of `path`: the
// nearest element along it with a title says, and an empty one says none.
export function tooltipped(path: Iterable<EventTarget>) {
  for (const node of path)
    if (isElement(node) && node.hasAttribute("title")) return Boolean(titleOf(node));
  return false;
}

// The words of `text` alone, as one reads them, punctuation and case aside.
const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
// What `text` draws, its spaces aside, as a face of marks with no words is read.
const marksOf = (text: string) => text.replace(/\s+/gu, "");
// The elements labelling a form control: its `<label>`s, and what `aria-labelledby`
// names, as a playground's words beside its range do.
function labelsOf(control: Element): Element[] {
  const { labels } = control as { labels?: NodeListOf<HTMLLabelElement> | null };
  return [...(labels ?? []), ...labelledBy(control)];
}
// The text of the labels naming a form control, less the control's own where a label
// holds it, as a select's options: its name, whether or not the label shows, and no more
// than a face's worth (`FACE`).
export function labelText(control: Element) {
  const runs = [];
  let room = FACE;
  for (const label of labelsOf(control)) {
    const walker = faceWalker(label, control);
    for (let node = walker.nextNode(); node && room > 0; node = walker.nextNode()) {
      const text = (node as Text).data;
      room -= 1 + text.trim().length;
      runs.push(text);
    }
  }
  return labelWords(runs.join(" "));
}
// The most a face holds, counting each run of text and each character of its words: a
// control's, a mark's or a row's few lines. A target holding more is content its
// preview stands over, whose words the face rule leaves unread, so reading a face costs
// as little over a long section as over a button.
const FACE = 300;
// The runs of text under `root` that a face or a label's text reads. The walk passes
// over `skip` and a select's or datalist's options without entering them, so they cost
// no room: the control's words aren't its label's, and a list shows only its chosen
// option (`controlFace`), however many it holds.
const faceWalker = (root: Element, skip: Element | null) =>
  document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node instanceof Text
        ? NodeFilter.FILTER_ACCEPT
        : node === skip || (node as Element).matches("select, datalist")
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_SKIP,
  });
// Whether a listener hears the text `parent` holds as part of `root`'s name: the browser
// draws it, and nothing inside `root` hides it with `aria-hidden`, as a menu row's key
// chip is hidden.
const heardIn = (parent: Element | null, root: Element) =>
  Boolean(parent && drawsText(parent) && !overIn(parent, '[aria-hidden="true"]', root));
type Face = {
  words: string;
  joined: string;
  marks: string;
  partial: boolean;
  cut: boolean;
  quiet: string;
  chips: string[];
};
// What `root` shows the user whole, less any part inside `skip`, or null where it holds
// more than a face. A run of its text counts where the browser draws it (`drawsText`) and
// every box that clips it leaves it whole (`clippedContents`), so words an ellipsis, a
// clamp to a few lines, a visually hidden label or a panel scrolled past them cut short
// don't count. `words` reads the runs apart, as a row's words and its key chip stand, and
// `joined` together, as a word split by its markup reads, and `marks` what it draws
// with its spaces aside, as a reaction's emoji is read; `partial` says some of its words
// or numbers don't show, so the face can't stand for a name it only begins, and `cut`
// that some of those are words a listener hears (`heardIn`). `quiet` is the quiet words
// a listener hears in `root` (`.lf-quiet`, records/native-content.js), which the screen never
// shows, so they aren't cut. `chips` are the key chips it shows, in order.
function faceOf(root: Element, skip: Element | null = null): Face | null {
  const walker = faceWalker(root, skip);
  const range = document.createRange();
  const clips: ClipCache = new Map();
  const runs = [];
  const quiet = [];
  const chips = [];
  let partial = false;
  let cut = false;
  let room = FACE;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    room -= 1 + text.data.trim().length;
    if (room < 0) return null;
    if (!/\S/.test(text.data)) continue;
    const parent =
      text.parentElement ??
      (text.parentNode instanceof ShadowRoot ? text.parentNode.host : null);
    const heard = heardIn(parent, root);
    if (parent && overIn(parent, ".lf-quiet", root)) {
      if (heard) quiet.push(text.data);
      continue;
    }
    range.selectNodeContents(text);
    const at = range.getBoundingClientRect();
    const left =
      parent && hasArea(at) && (heard || drawsText(parent))
        ? clippedContents(at, parent, clips)
        : null;
    if (
      !left ||
      left.left > at.left + 0.5 ||
      left.top > at.top + 0.5 ||
      left.right < at.right - 0.5 ||
      left.bottom < at.bottom - 0.5
    ) {
      const says = /[\p{L}\p{N}]/u.test(text.data);
      partial ||= says;
      cut ||= says && heard;
      continue;
    }
    runs.push(text.data);
    if (parent && overIn(parent, "kbd.lf-key-badge", root))
      chips.push(text.data.trim());
  }
  return {
    words: wordsOf(runs.join(" ")),
    joined: wordsOf(runs.join("")),
    marks: marksOf(runs.join("")),
    partial,
    cut,
    quiet: labelWords(quiet.join(" ")),
    chips,
  };
}
// What a control and its labels show, or null where it holds more than a face. A select
// shows the option chosen, not the rest. Its chips are its own and the keys the command
// hints label it with, as Done's digit or a playground's commit's `1`. The words it cuts
// and its quiet words are its own, the words a name from its content holds.
function controlFace(
  control: Element,
  reaching: ReturnType<typeof reachingNow>,
): Face | null {
  const chosen =
    control instanceof HTMLSelectElement
      ? (control.selectedOptions[0]?.textContent ?? "")
      : null;
  const own =
    chosen === null
      ? faceOf(control)
      : {
          words: wordsOf(chosen),
          joined: wordsOf(chosen),
          marks: marksOf(chosen),
          partial: false,
          cut: false,
          quiet: "",
          chips: [],
        };
  if (!own) return null;
  const faces = [
    ...labelsOf(control).flatMap((label) => faceOf(label, control) ?? []),
    own,
  ];
  const all = (read: "words" | "joined") =>
    faces
      .map((face) => face[read])
      .filter(Boolean)
      .join(" ");
  return {
    words: all("words"),
    joined: all("joined"),
    marks: faces.map((face) => face.marks).join(""),
    partial: faces.some((face) => face.partial),
    cut: own.cut,
    quiet: own.quiet,
    chips: [...own.chips, ...drawnKeys(reaching, control)],
  };
}
// Whether `face` shows `line` whole, read apart or together. A line of marks with no
// words, as a reaction's emoji, it shows where it draws those marks and nothing else.
const shows = (face: Face, line: Words | null) =>
  typeof line === "string" &&
  (/\p{L}/u.test(line)
    ? [face.words, face.joined].some((words) =>
        ` ${words} `.includes(` ${wordsOf(line)} `),
      )
    : !wordsOf(line) && Boolean(face.marks) && face.marks === marksOf(line));
// Whether a control's face says its name: the name's words stand in it, as beside a key
// chip or a count, or, where all its words show, its words stand in the name, as a
// symbol's short word under its longer label. A count alone, as a folded list's "1"
// beside its mark, names nothing; a name of marks alone, as a reaction's emoji, the
// face says where it draws just those marks (`shows`).
const faceSays = (face: Face, name: string) =>
  (/\p{L}/u.test(face.words) &&
    (shows(face, name) ||
      (!face.partial &&
        [face.words, face.joined].some((words) =>
          ` ${wordsOf(name)} `.includes(` ${words} `),
        )))) ||
  (!wordsOf(name) && shows(face, name));
// A control's name as its markup gives it, short of its content.
function markupName(control: Element) {
  const label = control.getAttribute("aria-label")?.trim();
  if (label) return label;
  const by = labelledBy(control);
  if (by.length)
    return by
      .map((el) => el.textContent.trim())
      .join(" ")
      .trim();
  return labelText(control) || titleOf(control) || "";
}
// The name a control's content gives it, as a screen reader reads it: the words the
// browser draws, each box's apart and a word its inline markup splits whole, less what
// `aria-hidden` hides, as a menu row's key chip.
function contentName(control: Element) {
  const walker = document.createTreeWalker(control, NodeFilter.SHOW_TEXT);
  let name = "";
  let last: Element | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || !heardIn(parent, control)) continue;
    if (last && apart(last, parent, control)) name += " ";
    name += (node as Text).data;
    last = parent;
  }
  return labelWords(name);
}
// Whether a box's edge falls between text in `a` and text in `b`, both inside `root`: an
// element on either's way up to the one holding both lays out as a box of its own.
function apart(a: Element, b: Element, root: Element) {
  const boxed = (from: Element, other: Element) => {
    for (
      let el = from as Element | null;
      el && el !== root && !el.contains(other);
      el = el.parentElement
    ) {
      const { display } = getComputedStyle(el);
      if (display !== "inline" && display !== "contents") return true;
    }
    return false;
  };
  return boxed(a, b) || boxed(b, a);
}

// What `node` declares, read once as its preview shows on `route`. A declaration that
// throws is a package's bug, reported where its author will see it, and says nothing.
function declaration(node: Element, route: Route): Declared {
  const declared = node.lfPreview;
  if (typeof declared !== "function") return null;
  try {
    return declared.call(node, route);
  } catch (error) {
    reportError(error);
    return null;
  }
}

// Whether the search stops at `node` to read it: it declares a preview, carries a
// `title`, or is a control.
export const mayPreview = (node: Element) =>
  typeof node.lfPreview === "function" ||
  Boolean(titleOf(node)) ||
  (node.matches(CONTROL) && !typesText(node));

/** Read `declared` into the face's lines: the name first, then each line of detail, each
 * said once, with the presses that reach `control`. */
function lines(
  declared: Preview | null,
  own: { name?: string | null; keys?: Presses; title?: string | null },
  exclude?: Element,
): Reading | null {
  const keys = advertisesKeys(readAtom)
    ? [
        ...new Map(
          [
            ...(declared?.keys ?? []).map((press) => press.map(spell)),
            ...(own.keys ?? []),
          ]
            .filter((steps) => steps.length)
            .map((steps) => [steps.join(" "), steps]),
        ).values(),
      ]
    : [];
  const said: Words[] = [];
  for (const line of [
    declared?.name ?? own.name,
    ...(declared?.detail ?? []),
    own.title,
  ])
    if (line && !(typeof line === "string" && said.includes(line))) said.push(line);
  const [name = null, ...detail] = said;
  const list = declared?.list?.items.length ? declared.list : null;
  const surface =
    isHTML(declared?.surface) &&
    declared.surface !== exclude &&
    declared.surface.hasAttribute("popover") &&
    declared.surface.isConnected &&
    nativeModalAdmits(declared.surface)
      ? declared.surface
      : null;
  if (!name && !keys.length && !list && !surface) return null;
  return {
    name,
    keys,
    detail,
    at: declared?.at ?? null,
    about: declared?.about ?? null,
    excerpt: Boolean(declared?.excerpt),
    surface,
    list,
    restates: false,
    declared,
  };
}

// What `node` previews of its own as it shows on `route`: false where it says nothing
// and nothing around it may, null where it says nothing of its own. A control says its
// accessible name where its face doesn't say it, or its quiet words alone where they are
// all its face leaves unsaid, and the keys that press it; a declaration and a `title`
// add their lines under them. Its `aria-description` is a screen reader's, which often
// names what its face shows, as a diff row's names its path, so a preview leaves it out.
function readingOf(
  node: Element,
  route: Route,
  exclude: Element,
): Reading | null | false {
  if (node.getAttribute("aria-expanded") === "true" || node.matches(PROXY)) return null;
  // A link into the page declares the place it opens, as its own declaration would.
  const declared = declaration(node, route) ?? linkPreview(node);
  if (declared === false) return false;
  const title = titleOf(node);
  if (!(node.matches(CONTROL) && !typesText(node)))
    return beyondFace(lines(declared ?? null, { title }, exclude), () => faceOf(node));
  // A control holding more than a face, as a card a link wraps, is content that says
  // what it holds, so only a name its markup gives can preview over it.
  // One reading of the keys serves the chips the face draws and the keys that press it.
  const reaching = reachingNow();
  const face = controlFace(node, reaching);
  const markup = markupName(node);
  const keys = controlKeys(reaching, node);
  // The module header's rule: a face that cuts none of a content name leaves unsaid only
  // its quiet words, which are the reading's name.
  const quiet = !markup && face && !face.cut ? face.quiet : "";
  const name = markup || quiet || (face ? contentName(node) : "");
  const unsaid = markup
    ? !(face && faceSays(face, markup))
    : Boolean(face && (face.cut || face.quiet));
  // A title the name already says, as a symbol's short word under its longer label,
  // adds no line.
  const titled =
    title && !` ${wordsOf(name)} `.includes(` ${wordsOf(title)} `) ? title : null;
  if (!declared && !unsaid && !keys.length && !titled) return null;
  const reading = lines(declared ?? null, { name, keys, title: titled }, exclude);
  // Made of the control's own name and keys alone — including a shorter declared name
  // that only repeats words the accessible name already gives — it says what a screen
  // reader already hears from them.
  const restatesName =
    reading?.name == null ||
    reading.name === name ||
    (typeof reading.name === "string" &&
      Boolean(wordsOf(reading.name)) &&
      ` ${wordsOf(name)} `.includes(` ${wordsOf(reading.name)} `));
  if (reading)
    reading.restates =
      !titled &&
      restatesName &&
      !(declared && "keys" in declared && declared.keys?.length) &&
      !reading.detail.length &&
      !reading.list &&
      !reading.surface;
  const read = beyondFace(reading, () => face);
  // Key chips the face doesn't draw press the control, so its whole name heads them.
  return quiet && read?.keys.length && read.name === quiet
    ? { ...read, name: contentName(node) }
    : read;
}
// What `reading` says beyond what its target shows (`faceOf`): a line the face shows
// goes, as a menu row's own words or a search count's, and so does a press whose chips it
// shows in order, as a menu row's; a name stays to head what is left, and a reading left
// with nothing more shows nothing. Words the face cuts short, as a row ending in an
// ellipsis, aren't among those it shows, so a line holding them stays, since the preview
// is then where the rest is read. A reading standing by a part of its target (`at`), as a
// chart's point, is about that part, so the face's other words don't speak for it.
function beyondFace(reading: Reading | null, read: () => Face | null): Reading | null {
  if (!reading || reading.at || reading.list || reading.surface) return reading;
  const face = read();
  if (!face) return reading;
  const chips = `\n${face.chips.join("\n")}\n`;
  const keys = reading.keys.filter(
    (steps) => !chips.includes(`\n${steps.join("\n")}\n`),
  );
  const detail = reading.detail.filter((line) => !shows(face, line));
  if (!detail.length && !keys.length && shows(face, reading.name)) return null;
  return detail.length === reading.detail.length && keys.length === reading.keys.length
    ? reading
    : { ...reading, detail, keys };
}
// The innermost node along `path` the search stops at, read as its preview shows.
export function candidate(
  path: Iterable<EventTarget>,
  exclude: Element,
  surface: Element | null = null,
): Element | null {
  for (const node of path) {
    if (!isElement(node)) continue;
    if (node === exclude || (surface && under(node, surface))) return null;
    if (mayPreview(node)) return node;
  }
  return null;
}
export function* climb(node: Element) {
  for (let at = node as Element | null; at; at = renderedParent(at)) yield at;
}
// The widget `target` stands in where that widget draws its previews itself, as the
// nearest widget's declaration around it says (`draws-preview`), read without running
// the widget, so a pointer only passing over runs none of its code. The declaration
// covers the widget's own drawing, not the author's children it holds
// (`[data-lf-authored]`), whose previews Leaf's face shows as anywhere on the page.
export function previewDrawer(target: Target) {
  if (!isElement(target)) return null;
  for (const at of climb(target)) {
    if (at.hasAttribute(AUTHORED)) return null;
    const declared = declarationFor(at);
    if (declared) return declared["draws-preview"] ? at : null;
  }
  return null;
}
// What previews from `node` outward on `route`, and where it stands.
function readOutward(
  node: Element,
  route: Route,
  exclude: Element,
  surface: Element | null,
): { target: Element; reading: Reading } | null {
  if (surface && under(node, surface)) return null;
  for (let at = node as Element | null; at; at = renderedParent(at)) {
    if (at === exclude || at === surface) return null;
    if (!mayPreview(at)) continue;
    const reading = readingOf(at, route, exclude);
    if (reading === false) return null;
    if (reading) return { target: at, reading };
  }
  return null;
}

// What `from` previews on `route`, a range's through the read its owner gave.
export function readFrom(
  from: Target,
  route: Route,
  read: Read | null,
  exclude: Element,
  surface: Element | null = null,
): { target: Target; holder: Element; reading: Reading } | null {
  if (!(from instanceof Range)) {
    const outward = from.isConnected
      ? readOutward(from, route, exclude, surface)
      : null;
    return outward && { ...outward, holder: outward.target };
  }
  const holder = placeHolder(from);
  let declared = null;
  try {
    declared = holder?.isConnected && read ? read(route) : null;
  } catch (error) {
    reportError(error);
  }
  const reading = declared ? lines(declared, {}, exclude) : null;
  return holder && reading ? { target: from, holder, reading } : null;
}
