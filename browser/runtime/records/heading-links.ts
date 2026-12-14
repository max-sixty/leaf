/* A heading's link: a control at the start of a heading the page gives an address,
   whose press copies the page's URL ending in that address's fragment, so a reader can
   link to the section they are reading.

   A heading's address is the outermost authored addressable between it and the element
   it titles (readings/addressable-names.js, `titledElement`): a section's address when the
   heading opens an identified section, an hgroup's when it opens an identified hgroup,
   else the heading's own id. A heading with none of these has no link, since a lent id
   would not survive the next revision.

   The control follows Copy at a code block's corner (code-copy.js): it stands in chrome
   (block-controls.js), hidden at rest, so it covers no words and takes no presses, and
   shows while a pointer is over the heading or the control, or while the user is on the
   heading itself. A finger has no hover, so a tap on the heading stands the user on it,
   and only a later press on the shown control copies. Enter on the heading or its
   address copies the link, through a scope that stands with the document around the
   user only while they are on one (`onHeading`), so the words inside a section keep
   their Enter, and shows the mark with its result until the user moves. Rejected: showing the mark while the user is on the address, which put one
   beside every decision `m` landed on, where the user had come to answer. The control
   stands in the gutter before the heading's first line; where the gutter has no room
   for it, as on a phone or narrow window, it stands right after the heading's last line
   of words instead, leaving the top-right corner free for standing margin pins.
   It takes no room, since room made for it would move the page's content. Its height is
   that line's, which the script reads (`headingLine`), since an anchor offers only the
   heading's box.

   A control is made when its heading first shows it and released when the heading
   leaves, so a long page pays nothing for the headings nobody reaches.

   The control stands by an anchor name its heading holds only while the link shows. A
   link shows for two headings at most, the one under the pointer and the one the user
   is on, so each borrows one of two names, which marks.css gives it through an
   attribute (`lend`) the margin doesn't hear (margin-layout.js, `heardPage`).
   Rejected: a name of the heading's own written into its style, as other owners name
   a box (dom/css-anchors.js, `anchorReading`), which the margin heard as a restyle, so the
   first time the pointer reached each heading, by a move or a scroll, it ran a pass
   over every row. A heading named already, by its author or in its style, keeps
   those names, and the link writes a name of the heading's own beside them into its
   style, as other owners do, since a rule can't add a name to the ones a box has. */
import { titledElement, titlingHeading } from "../readings/addressable-names.js";
import { fragmentUrl } from "../base/anchor-coordinate.js";
import { isAddressable } from "../readings/anchor-resolution.js";
import { watchOwner } from "../dom/arrivals.js";
import {
  pressedElsewhere,
  readInsets,
  readStand,
  releaseControl,
  revealControl,
  standInChrome,
  tabFromBlock,
  watchNear,
  writeInsets,
} from "./block-controls.js";
import { copyControl } from "../transport/copy-control.js";
import { anchorReading, nameAnchor } from "../dom/css-anchors.js";
import { focusDestination, focused, onCurrentLocation } from "../dom/focus.js";
import { createStateAtom, readAtom } from "../base/state-atom.js";
import { inSample } from "../base/sample-port.js";
import { inlineStyle, keeps, keepsHidden, layoutPx } from "../lib/keeps.js";
import { nextRender } from "../lib/frame-pass.js";
import { hasArea, union } from "../lib/rect.js";
import { Atom } from "/vendor/effect-ui.js";
import { DOCUMENT } from "../dom/keyboard/key-location.js";
import { declareKeys } from "../dom/keyboard/outside-keys.js";
import { sayRan } from "../dom/keyboard/key-scopes.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { HEADING } from "../readings/passages.js";
import { upFrom } from "../lib/shadow-tree.js";
import { contentsRects } from "../lib/shown-box.js";
import { authorWrote, inChrome } from "../base/ui-marks.js";

type HeadingLink = {
  heading: Element;
  control: ReturnType<typeof copyControl>;
  shown: Set<string>;
  events: AbortController;
  stop: () => void;
};
const links = new Map<Element, HeadingLink>(); // heading → its link, from the first reveal until it leaves
const owners = new WeakMap<Element, Element>(); // control → its heading
const borrowers: [HeadingLink | null, HeadingLink | null] = [null, null]; // the link each of the two names is lent to
const LENT = RUNTIME_PAINT_ATTRIBUTE.headingLink;

/** The element `heading`'s link names, or null where it has no address (header). */
export function headingAddress(heading: Element) {
  const titled = titledElement(heading);
  let address = null;
  for (let at = heading as Element | null; at; at = at.parentElement) {
    if (isAddressable(at)) address = at;
    if (at === titled) break;
  }
  return address;
}

// The page heading `node` stands in, where a link can stand over it.
function headingAt(node: Node | null | undefined) {
  const element = node instanceof Element ? node : node?.parentElement;
  const heading = element?.closest(HEADING);
  return heading && authorWrote(heading) && !inChrome(heading) ? heading : null;
}

// The heading whose link the user is on: the heading itself or the address it names.
// A control inside the heading, such as a link, is somewhere else, with its own Enter.
function headingOn(node: Node | null | undefined) {
  if (!(node instanceof Element)) return null;
  if (headingAt(node) === node) return headingAddress(node) ? node : null;
  const title = titlingHeading(node);
  return title && headingAt(title) === title && headingAddress(title) === node
    ? title
    : null;
}

// The heading whose link holds `node`, as the button a press focuses does.
function linkHeading(node: Node | null | undefined) {
  for (let at = node; at; at = upFrom(at)) {
    const heading = at instanceof Element && owners.get(at);
    if (heading) return heading;
  }
  return null;
}

function makeLink(heading: Element): HeadingLink {
  const control = copyControl("lf-heading-link", {
    label: "Copy link to section",
    success: "Link copied",
    error: "Unable to copy link",
    action: "copy-link",
    role: "symbol",
  });
  keeps(control, "tabindex", -1);
  const link = {
    heading,
    control,
    shown: new Set<string>(),
    events: new AbortController(),
    stop: () => {},
  };
  // The address is read at the press, since a revision can rename it while it shows.
  control.addEventListener(
    "click",
    (event) => {
      const address = headingAddress(heading);
      if (address && !pressedElsewhere(event, control)) {
        keeps(control, "value", fragmentUrl(address));
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    { capture: true },
  );
  tabFromBlock(control, heading, link.events.signal);
  owners.set(control, heading);
  links.set(heading, link);
  link.stop = watchOwner(heading, { disconnect: () => retire(link) });
  // Read everything before the anchor is named or the control connects.
  const near = watchNear(control, heading);
  const stand = readStand(heading);
  const insets = readInsets(heading);
  const line = headingLine(heading);
  keepsHidden(control, !near);
  writeInsets(control, insets);
  standInChrome(control, heading, stand, false);
  writeLine(control, line);
  return link;
}

// Where the link's line of words stands in `heading`'s box: its first line when the left
// gutter has room for the control, or its last line with its trailing room when narrow so
// the link stands right after the heading's words instead of sharing the corner pins use.
function headingLine(heading: Element) {
  const box = heading.getBoundingClientRect();
  const rects = contentsRects(heading).filter(hasArea);
  const size = parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue(
      "--lf-heading-link-size",
    ),
  );
  const end = box.left < size;
  const anchor = end ? rects.at(-1) : rects[0];
  if (!anchor) return { top: 0, height: box.height, end, endGap: 0 };
  // Inline elements on the last line (`<code>`, `<a>`) can split it into several rects.
  const line = end
    ? (union(
        rects.filter((rect) => {
          const middle = (rect.top + rect.bottom) / 2;
          return middle > anchor.top && middle < anchor.bottom;
        }),
      ) ?? anchor)
    : anchor;
  return {
    top: line.top - box.top,
    height: line.height,
    end,
    endGap: box.right - line.right,
  };
}
function writeLine(
  control: HTMLElement,
  { top, height, end, endGap }: ReturnType<typeof headingLine>,
) {
  control.classList.toggle("lf-heading-link-end", end);
  for (const [property, length] of Object.entries({
    "--lf-heading-link-top": top,
    "--lf-heading-link-line": height,
    "--lf-heading-link-end-gap": endGap,
  }))
    control.style.setProperty(property, layoutPx(length));
}

// Take a link out once its heading leaves, or loses its address to a revision.
function retire(link: HeadingLink) {
  link.stop();
  link.events.abort();
  giveBack(link);
  releaseControl(link.control);
  links.delete(link.heading);
}

// The name a shown link's control stands by: one of the two lent to its heading, or one
// its heading already answers to, or none while the link hides, which leaves the
// control nowhere near the page. Whether the heading has names is read each time the
// link starts to show, since a stylesheet or another owner can name it in between.
function place(link: HeadingLink) {
  const { heading, control } = link;
  let name = "";
  if (!link.shown.size) giveBack(link);
  else if (borrowers.includes(link) || getComputedStyle(heading).anchorName === "none")
    name = lend(link);
  else name = nameAnchor(anchorReading(heading));
  if (control.style.positionAnchor !== name) control.style.positionAnchor = name;
}
function lend(link: HeadingLink) {
  let held = borrowers.indexOf(link);
  if (held < 0) {
    held = borrowers.indexOf(null);
    if (held < 0) throw new Error("A third heading link asked for an anchor name");
    borrowers[held] = link;
  }
  keeps(link.heading, LENT, held + 1);
  return `--lf-heading-link-${held + 1}`;
}
function giveBack(link: HeadingLink) {
  const held = borrowers.indexOf(link);
  if (held < 0) return;
  borrowers[held] = null;
  keeps(link.heading, LENT, null);
  // An owner that named the heading while it held the name wrote that name into the
  // heading's style beside its own (`anchorReading`), where it would outlast the loan.
  const lent = `--lf-heading-link-${held + 1}`;
  const style = inlineStyle(link.heading);
  const names = style.anchorName.split(",").map((name) => name.trim());
  if (names.includes(lent))
    style.anchorName = names.filter((name) => name !== lent).join(", ");
}

// Show or hide the heading's link for one reason; it shows while any reason holds.
// Returns the link, made on first showing, or null where the heading has no address.
function show(heading: Element, reason: string, force: boolean) {
  let link = links.get(heading);
  if (force && !headingAddress(heading)) {
    if (link) retire(link);
    return null;
  }
  if (force && !link) link = makeLink(heading);
  else if (force && link) {
    const line = headingLine(heading);
    revealControl(link.control, heading);
    writeLine(link.control, line);
  }
  if (!link) return null;
  link.shown[force ? "add" : "delete"](reason);
  place(link);
  link.control.classList.toggle("lf-heading-link-shown", link.shown.size > 0);
  return link;
}

export function watchHeadingLinks() {
  // A live sample's URL is private to the page holding it.
  if (inSample) return;
  let hovered: Element | null | undefined = null;
  const hover = (heading: Element | null | undefined) => {
    if (heading === hovered) return;
    if (hovered) show(hovered, "hover", false);
    hovered = heading;
    if (heading) show(heading, "hover", true);
  };
  addEventListener(
    "pointerover",
    (event) => {
      if (event.pointerType === "touch") return;
      const target = event.target instanceof Node ? event.target : null;
      const control = target instanceof Element && target.closest(".lf-heading-link");
      hover(control ? owners.get(control) : headingAt(target));
    },
    { capture: true },
  );
  addEventListener(
    "pointerout",
    (event) => {
      if (!event.relatedTarget) hover(null);
    },
    { capture: true },
  );
  addEventListener(
    "pointerdown",
    (event) => {
      if (event.pointerType !== "touch") return;
      const heading = headingAt(event.target instanceof Node ? event.target : null);
      if (heading && headingAddress(heading)) focusDestination(heading, "move");
    },
    { capture: true },
  );
  // The heading whose link the user is on, by it or by its address, and the address's
  // authored id, which the key's press names (`headingOn`).
  const onHeading = createStateAtom<{ heading: Element; of: string } | null>(null, {
    equals: (a, b) => a?.heading === b?.heading && a?.of === b?.of,
  });
  let current: Element | null = null;
  const stand = (heading: Element | null) => {
    if (heading === current) return heading ? links.get(heading) : null;
    if (current) show(current, "current", false);
    current = heading;
    return heading && show(heading, "current", true);
  };
  // The user is on a heading's link while focus is in its control, as after a press. A
  // let-go's focus on a heading is gone by the time its script ends, only moving where
  // Tab starts (dom/focus-layers.js, `letGo`), so the link is read once the script has ended.
  onCurrentLocation((node) =>
    queueMicrotask(() => {
      const at = focused(readAtom);
      const heading = headingOn(at);
      onHeading.set(
        heading ? { heading, of: headingAddress(heading)?.id ?? "" } : null,
      );
      if (node !== (at === document.body ? null : at)) return;
      stand(
        node?.nodeType === Node.ELEMENT_NODE
          ? (headingAt(node) ?? linkHeading(node))
          : null,
      );
    }),
  );
  let resizing = 0;
  addEventListener("resize", () => {
    resizing ||= nextRender(() => {
      resizing = 0;
      const measured = [...links.values()]
        .filter((link) => link.shown.size > 0)
        .map((link) => ({ link, line: headingLine(link.heading) }));
      for (const { link, line } of measured) writeLine(link.control, line);
    });
  });
  declareKeys(
    Atom.make((get) => {
      const on = get(onHeading.atom);
      return on
        ? [
            {
              scope: DOCUMENT,
              of: on.of,
              title: "On a section heading",
              stands: "around" as const,
              rows: [
                {
                  command: "heading.link.copy",
                  title: "copy link to section",
                  keys: ["Enter"],
                  does: "runs" as const,
                },
              ],
            },
          ]
        : [];
    }),
    (row, _scope, binding) => {
      const link = stand(onHeading.peek()?.heading ?? null);
      if (!link) return;
      sayRan(row, binding);
      link.control.click();
    },
  );
}
