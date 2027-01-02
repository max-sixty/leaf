/* The selectors that distinguish controls from informational text.

   These platform and Leaf field declarations have one home for gesture routing,
   focus traversal and layout evidence. Informational ARIA groups and live regions do not
   imply a control. This module installs no behavior. */

// The runtime's text field (`annotations/composing/text-field.js`): every box the runtime builds
// for the user to write in is one. Code that looks for such a box names it by this, and
// code asking whether something takes typed paragraphs asks `TEXT_BOX`, since a native
// textarea on an author's page still does. One spelling of each lets the field's
// element change without a lookup somewhere silently finding nothing. A package writes
// the tag itself (extending-leaf.md, "Focus, step landings, and popovers"), so a new tag changes the
// package interface too.
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { latinKey } from "../shared/latin-key.js";
export const TEXT_FIELD = "leaf-text";
// An image `isZoomableImage` accepts (records/media.js).
export const MEDIA_ZOOM_IMAGE = `img[${RUNTIME_PAINT_ATTRIBUTE.mediaZoom}]`;

// The same modifiers as the platform's own keydowns: what `ev.key` says when a modifier
// goes down alone, ahead of the key it modifies. The dispatcher's sequence asks this to tell
// half a press from a key of its own.
export const MODIFIER_KEYS = ["Shift", "Alt", "Control", "Meta"];
// The keys that move a caret through text, and with Shift extend the selection from it:
// what a text box keeps from its ancestors' bindings, and what tells a reader of the
// caret or the selection that the keyboard has moved it.
export const CARET_KEYS = [
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
];
/** The keys the browser scrolls with. */
export const SCROLL_KEYS: ReadonlySet<string> = new Set([
  " ",
  "PageDown",
  "PageUp",
  "ArrowDown",
  "ArrowUp",
  "Home",
  "End",
]);
/** Whether `key`, one of `SCROLL_KEYS`, scrolls up. */
export const scrollsUp = (key: string, shift: boolean) =>
  ["PageUp", "ArrowUp", "Home"].includes(key) || (key === " " && shift);
// Select All under either platform's modifier. With Shift also held the key reads "A".
export const selectsAll = (event: KeyboardEvent) =>
  latinKey(event).toLowerCase() === "a" && (event.metaKey || event.ctrlKey);
// A recording the browser gives the user its own controls for.
export const PLAYER = "audio[controls], video[controls]";
export const TEXT_BOX = `textarea, ${TEXT_FIELD}`;
// What can take typed words, which `takesWords` (focus-targets.ts) judges.
export const WORD_FIELD = `${TEXT_BOX}, input, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"]`;

// What the platform puts in the tab order without being asked, which is what a layout
// keeps clear of and what "does this box already hold a stop" asks about. A disclosure's
// `summary` is one, and so is an editable region.
export const TAB_STOP = `a[href], button, input, select, ${TEXT_BOX}, summary, [contenteditable]:not([contenteditable="false"]), [tabindex]:not([tabindex="-1"])`;

// What a page's own markup works: a link to follow, a control to set, a disclosure to
// open, a player to start. Browser-native interactive content, the ARIA widget roles,
// and the platform's explicit focus/edit/drag markers are one boundary shared by every
// gesture owner. `summary` stands for `details`, because only the summary is the press and
// the body under it is prose the user may point at like any other. Nothing embedded
// (`iframe`, `embed`, `object`): a click inside one never crosses into this document, so
// listing them would guard a gesture no listener out here can see.
// Two kinds, read apart where the question is whether a picture is a control's
// rendering. A press is one control whose whole box is the gesture: what it holds, an
// icon or a thumbnail, is how the control looks. A region is somewhere a gesture can
// land that holds content of its own: a tab stop focus rests on, a composite widget
// whose items are the presses, an editing surface, a drag source.
// Directly operable native and ARIA controls — the presses a keyboard map or pointer
// works directly. Hit-only wrappers and containers (`label`, `img[usemap]`, `scrollbar`)
// and `<summary>` (owned separately as `details > summary` disclosures) stay in
// `PRESS_SELECTORS` so hit-test and preview owners share one source of truth.
const DIRECT_PRESS_SELECTORS = [
  "a[href]",
  PLAYER,
  "button",
  "input:not([type='hidden'])",
  "select",
  TEXT_BOX,
  "[role='button']",
  "[role='checkbox']",
  "[role='combobox']",
  "[role='link']",
  "[role='menuitem']",
  "[role='menuitemcheckbox']",
  "[role='menuitemradio']",
  "[role='option']",
  "[role='radio']",
  "[role='searchbox']",
  "[role='separator'][tabindex]",
  "[role='slider']",
  "[role='spinbutton']",
  "[role='switch']",
  "[role='tab']",
  "[role='textbox']",
  "[role='treeitem']",
];
const PRESS_SELECTORS = [
  ...DIRECT_PRESS_SELECTORS,
  "img[usemap]",
  "label",
  "summary",
  "[role='scrollbar']",
];
// Code-copy (`<pre>`) and zoomable images (`<img>`) claim a mechanical tab stop
// (`lentReachStop`, base/page-paint.js). That stop does not turn its content into an authored
// interactive region. A tab panel's stop lets the reader reach and scroll its contents;
// the panel itself has no press to protect from a thread mark inside those contents.
const TAB_STOP_REGION = `[tabindex]:not([tabindex='-1']):not([${RUNTIME_PAINT_ATTRIBUTE.lentReachStop}]):not([role='tabpanel'])`;
const REGION_SELECTORS = [
  TAB_STOP_REGION,
  MEDIA_ZOOM_IMAGE,
  "[contenteditable]:not([contenteditable='false'])",
  "[draggable='true']",
  "[role='application']",
  "[role='grid']",
  "[role='gridcell']",
  "[role='listbox']",
  "[role='menu']",
  "[role='menubar']",
  "[role='radiogroup']",
  "[role='tablist']",
  "[role='tree']",
  "[role='treegrid']",
];
export const DIRECT_PRESSES = DIRECT_PRESS_SELECTORS.join(",");
export const PRESSES = PRESS_SELECTORS.join(",");
// The controls that leave a scroll key to the browser, which scrolls for it pressed on
// one (scrolling.js, `scrollsFor`): a link or zoomable image takes Enter alone, so Space
// too, and a label, which wraps its control only for a pointer, takes no key; a plain
// press takes no key but Enter and Space, so an arrow, PageUp, PageDown, Home or End;
// and a radio takes the arrows that move its group's choice, so PageUp, PageDown, Home
// or End. Every other control takes those keys itself, as a select, a range or a
// composite widget moves within itself and a field moves its caret. An element's
// `role` overrides its tag's, so a native tag counts by its tag only without one: a
// `<button role="treeitem">` is a tree's row, whose arrows the tree takes.
const unroled = (tags: string[]) => tags.map((tag) => `${tag}:not([role])`);
const LINKS = [...unroled(["a[href]"]), "[role='link']", MEDIA_ZOOM_IMAGE].join(",");
export const SPACE_SCROLLS = [LINKS, ...unroled(["label"])].join(",");
export const RADIOS = [...unroled(["input[type='radio']"]), "[role='radio']"].join(",");
const ON_OFF = [
  ...unroled(["summary", "input[type='checkbox']"]),
  "[role='checkbox']",
  "[role='switch']",
];
const SWITCHES = [...ON_OFF, ...unroled(["input[type='color']"])];
// The controls a second press puts back as they were before the first.
export const TOGGLES = [
  ...ON_OFF,
  "[role='menuitemcheckbox']",
  "[aria-pressed]",
  "[aria-expanded]",
].join(",");
export const PLAIN_PRESSES = [
  LINKS,
  ...SWITCHES,
  ...unroled([
    "button",
    "input[type='button']",
    "input[type='file']",
    "input[type='image']",
    "input[type='reset']",
    "input[type='submit']",
  ]),
  "[role='button']",
].join(",");
// The controls whose press sets something they go on showing: a choice, a switch, a
// dial, a disclosure, or the Reset of them all. A link or a tab takes the user somewhere,
// and a plain button may do anything, so neither is one.
export const SETTINGS = [
  RADIOS,
  ...SWITCHES,
  ...unroled(["input[type='range']", "select", "[type='reset']"]),
  "[aria-pressed]",
  "[role='slider']",
].join(",");
export const WORKS = [...PRESS_SELECTORS, ...REGION_SELECTORS].join(",");
// The controls, native or ARIA, that work a gesture of their own: what `WORKS` names,
// less a plain tab stop, which only lets the reader reach and scroll what it holds
// (widget-elements.js, `aimableAt`).
export const CONTROLS = [
  ...PRESS_SELECTORS,
  ...REGION_SELECTORS.filter((selector) => selector !== TAB_STOP_REGION),
].join(",");
