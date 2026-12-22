import { inPage, shownBox, shownParts, TEXT_BOX } from "/runtime/check-api.js";
import { userScrollport } from "/runtime/lib/scroll-range.js";
import { closedOver, renderedParent } from "/runtime/lib/shadow-tree.js";
import { at, place, unique } from "./locate.js";
import { openRoots } from "./open-roots.js";

// The axes on which a box clips what it holds and offers the user no way in, asked of
// the overflow value per axis rather than of the scroll extent. A box that clips
// always has something to scroll, which is what clipping means, so
// `scrollWidth > clientWidth` is true of exactly the boxes in question and would wave
// every one of them through. What separates a board, whose columns run past it and are
// reached by dragging, from a group that swallowed its own pick marks is whether the
// box offers the user a way in: auto and scroll do, hidden and clip do not. Paint
// containment clips both axes while `overflow` computes `visible` (`misplacedBoxes`
// reads the same fact for its ancestors), and it denies the way in exactly where the
// axis has no scroller of its own.
/** @param {CSSStyleDeclaration} style */
export function sealedAxes(style) {
  const contained = /paint|strict|content/.test(style.contain);
  const sealed = (/** @type {string} */ overflow) =>
    overflow === "hidden" ||
    overflow === "clip" ||
    (contained && !userScrollport(overflow));
  return { across: sealed(style.overflowX), down: sealed(style.overflowY) };
}

// A control drawn where no user can reach it. `tinyBoxes` asks whether a widget got a
// box at all; this asks the question one level down, of the chrome inside it, and the
// difference is which failure each catches: a widget with no box is a widget that didn't
// render, and a control with a box its own container clips away is a widget that rendered
// and then hid its offer behind the frame it drew.
//
// It is the failure with no witness. Nothing overflows the page, so the sideways-scroll
// check is quiet; nothing is past the column, so that gate is quiet; the words are in a
// text node and technically selectable, so the unreachable-words gate is quiet. What the
// user gets is a question with no visible way to answer it — as when an option group
// in its row form states `width: 100%` on options that a live-page rule gives a 30px
// keyboard-address rail: under the default box-sizing those are the row's width *plus*
// its padding, so every row runs 28px wider than the group whose `overflow: hidden`
// keeps its cells' hairlines square, and the last cell, the pick mark, goes over the
// edge. Paper is right throughout, the rail being screen-only, so no medium outside a
// browser can see it.
//
// Only where the clip cannot be scrolled away. A board's columns run past the board and
// are reached by scrolling, which is the arrangement rather than a fault, so an ancestor
// with something to scroll answers for what it holds. And only for controls the page
// offers (data-lf-offer), which keeps it clear of everything deliberately clipped to
// nothing — the paint pass's quiet words, the line counting a block's comments — whose
// whole point is to be read and not seen. A control a widget draws in its shadow root
// is offered the same way, and the climb to what clips it goes as the box is drawn:
// a slotted node through its slot, a root's top through its host.
export function clippedControls() {
  const out = [];
  const offers = openRoots(document).flatMap((root) => [
    ...root.querySelectorAll("[data-lf-offer]"),
  ]);
  for (const el of offers) {
    // checkOpacity too: a control faded to nothing is as unreachable as one clipped
    // away, and reporting it against a box it is inside would name the wrong fault. A
    // control in a closed box (`closedOver`) is drawn nowhere the user can reach until
    // the box opens, even where a package lays the box out unseen, as a fold may be; one
    // in a closed disclosure's summary, such as a widget there draws, is drawn and asked.
    if (!el.checkVisibility({ checkOpacity: true }) || closedOver(el)) continue;
    const b = el.getBoundingClientRect();
    if (b.width < 1 && b.height < 1) continue;
    // Where the clip is escaped rather than suffered. An absolutely-positioned
    // control whose containing block is above the clipping ancestor is painted
    // outside it on purpose, exactly as `misplacedBoxes`' own margin content is.
    if (getComputedStyle(el).position === "absolute") continue;
    // Up to the body and no further: how the document itself clips and scrolls is the
    // page's arrangement, not a widget's. Leaf's chrome stands in `body` too, and its root
    // clips nothing (chrome.css), so a control there is measured against the surfaces
    // that hold it.
    for (let a = renderedParent(el); a && a !== document.body; a = renderedParent(a)) {
      const s = getComputedStyle(a);
      // A `display: contents` ancestor generates no box, so it neither clips nor scrolls.
      if (s.display === "contents") continue;
      const { across, down } = sealedAxes(s);
      if (across || down) {
        const f = a.getBoundingClientRect();
        const lost = Math.round(
          Math.max(
            across ? Math.max(b.right - f.right, f.left - b.left) : 0,
            down ? Math.max(b.bottom - f.bottom, f.top - b.top) : 0,
          ),
        );
        if (lost > 1) {
          out.push({
            code: "clipped-control",
            at: at(el),
            place: place(el),
            control: el.className,
            id: el.id,
            by: `<${a.tagName.toLowerCase()}${a.id ? " id=" + a.id : ""}>`,
            lost,
          });
          break;
        }
      }
      // And the walk stops at the first box the user can move. Above a
      // scroller, a control outside an ancestor's rect is a control that ancestor
      // will show once the scroller is dragged, so measuring it there would
      // report a press that is one gesture away as one drawn nowhere.
      if (
        (s.overflowX !== "visible" && !across) ||
        (s.overflowY !== "visible" && !down)
      )
        break;
    }
  }
  return out;
}

// A widget that upgraded into no room to be read in. The floor is two numbers, and
// which of them a widget is held to is the widget's to declare (`inline`), because
// the two kinds are laid out by different rules: one reserves a region and the other is
// set among the words around it, where the box is the words and there is no width it
// was supposed to reach. Held to the region's floor, an inline widget fails for being
// short — a chip reading a price is 31px wide and correct, and the gate would report
// the author's own words as a collapse. The height floor is both kinds': a line of
// words is a line tall wherever it is laid out, which leaves a flattened chip caught.
//
// Declared, not read off the computed display, because a custom element with no rule
// left computes as inline: a theme that lost the chip block would silence the
// check that exists to catch it.
//
// A widget in a closed box (`closedOver`) needs its own exclusion: hidden="until-found"
// (what a fold wears) resolves to content-visibility, which checkVisibility reports as
// visible on the fold itself while it measures zero, and a package may lay a fold out
// unseen. That collapse is the point of the box; the collapse being hunted here is the
// one nothing asked for.
/** @param {Readonly<Record<string, import("../../../../browser/types/contract.js").WidgetDeclaration>>} declarations */
export function tinyBoxes(declarations) {
  const declared = new Set(Object.keys(declarations));
  const inline = new Set(
    Object.entries(declarations)
      .filter(([, entry]) => entry.inline)
      .map(([tag]) => tag),
  );
  return [...document.querySelectorAll("*")]
    .filter(
      (el) =>
        declared.has(el.tagName.toLowerCase()) &&
        el.textContent.trim() &&
        el.checkVisibility() &&
        !closedOver(el),
    )
    .flatMap((el) => {
      const tag = el.tagName.toLowerCase();
      const w = Math.round(el.getBoundingClientRect().width);
      const h = Math.round(el.getBoundingClientRect().height);
      const narrow = !inline.has(tag) && w < 40;
      return h < 10 || narrow ? [{ tag, id: el.id, w, h }] : [];
    });
}

// An element the user can see and no mark can be shown on. The gate presses no keys, so
// it never watches the On Me walk paint a ring or a comment paint an outline. It can still
// read whether either would have had anywhere to land, which is the same fault one step
// earlier, before it turns into a mark nobody can see.
//
// The fault is a box that isn't there. An element with `display: contents` lays its
// children out in its parent's flow and generates no box of its own, so its rect is the
// empty one every rect starts as — zero-sized, at the document's origin, a real-looking
// answer naming a place it is not. An outline drawn on it draws nothing, and a scroll
// aimed at it lands at the top of the page. The runtime answers it by hanging a mark on
// the boxes an element shows through (shownParts) — which leaves one case that answer
// cannot reach, an element whose words are in no child element at all, where there is
// nothing to hang anything on.
//
// `tinyBoxes` is next door and cannot see this: `checkVisibility()` is false for an element
// with no box, so the very elements at issue are the ones it filters out. Both readings are
// imported rather than restated, so what the gate refuses a handover for and what the page
// actually paints cannot come apart — the whole point of the pair being that there is one
// answer to where an element is.
export function unmarkableElements() {
  const HTML = "http://www.w3.org/1999/xhtml";
  const found = [];
  for (const el of document.querySelectorAll("[id]")) {
    // The document's own elements, which is what an anchor can name and a walk can step
    // to. A rendered diagram's insides are none of those — they are one picture, whose
    // <lf-diagram> is the thing to point at and has a box of its own — and they are
    // full of shapes with ids and no layout box: a <marker> in a diagram's <defs> would
    // read as an addressable element showing words.
    if (el.namespaceURI !== HTML) continue;
    if (el.closest(".lf-chrome")) continue;
    const box = shownBox(el);
    // Nothing on screen is nothing to mark, and nothing the user can point at
    // either: a collapsed tab's contents, a slot a decision retired.
    if (!(box.width && box.height)) continue;
    if (shownParts(el).length) continue;
    found.push({
      code: "unmarkable",
      at: at(el),
      w: Math.round(box.width),
      h: Math.round(box.height),
    });
  }
  return found;
}

// Each label the page shows that labels no control, by its `for` or by holding one. One
// that an `aria-labelledby` names does its work that way, as a custom listbox's does.
// A label in a closed disclosure or tab counts as hidden, so it isn't read.
export const deadLabels = () =>
  unique(
    [...document.querySelectorAll("label")].flatMap((label) =>
      !label.control &&
      inPage(label) &&
      label.checkVisibility({ visibilityProperty: true }) &&
      !document.querySelector(`[aria-labelledby~="${CSS.escape(label.id)}"]`)
        ? [
            {
              code: "dead-label",
              at: at(label),
              words: label.textContent?.trim().slice(0, 40),
            },
          ]
        : [],
    ),
  );

// Text nodes under widget chrome that no comment can be anchored on.
// The .lf-ui class is the chrome face, a look — reaching for it as a general "this is
// chrome" marker is how a user ends up unable to comment on a heading they can
// see. The declaration is made where the label is written: data-lf-said for the page
// speaking, which the anchor pass reads over the box around it, data-lf-offer for a
// thing to work. So inside a widget, every word under .lf-ui has to be declared the
// page's, be a control's own label, or be the line the paint pass writes to say how
// many comments a block carries: that one is about the document rather than of it,
// which is the same reason it wears .lf-ui at all, and it lands inside a widget
// whenever a comment does. The thread chrome around a message is out of scope: a widget
// in a reply is markup the event log holds, not the document; its own chrome is not.
export function unreachableWords() {
  const found = [];
  // The lf-* element something stands in, if any. A .lf-ui is a widget's own
  // chrome by standing in one of these, and the runtime's layer stands in none —
  // but a widget riding a message stands in the layer, so which of the two a
  // .lf-ui is has to be asked of the .lf-ui and never of the words beneath it,
  // which are inside a widget either way.
  /** @param {Element | null} el */
  const widget = (el) => {
    for (let a = el; a; a = a.parentElement) if (a.tagName.startsWith("LF-")) return a;
  };
  // The anchor pass's own rule: the nearest element that answers wins.
  const speaks = (/** @type {Element} */ el) =>
    Boolean(el.closest(".lf-ui, [data-lf-said]")?.matches("[data-lf-said]"));
  // Where a control's own words may sit: the control a widget declared (data-lf-offer,
  // asked instead of the role it wears, because a tab wears role="tab" rather than a
  // button's, so a Δ badge in a tab would read as a heading somebody hid while the
  // identical badge in a settled row reads as chrome), or a native
  // control. `label` is among those because a radio and a checkbox have nowhere else to
  // put their words: a button holds its own, an input cannot, and HTML's answer is an
  // element beside it. lf-shot's flip is a checkbox, so that it keeps working in a page
  // whose script is gone. The line counting a passage's comments is one of these too —
  // the runtime builds it with `pressAttributes`, as a widget builds its own.
  const CONTROL = `button, ${TEXT_BOX}, input, select, label, a[href], [data-lf-offer]`;
  // The page and Leaf's chrome, where a widget riding a message stands; text outside
  // any .lf-ui is passed over below.
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  // A text walk visits text nodes.
  for (
    let n = /** @type {Text} */ (walk.nextNode());
    n;
    n = /** @type {Text} */ (walk.nextNode())
  ) {
    const el = n.parentElement;
    if (!n.data.trim() || !el) continue;
    // Whose the .lf-ui is, per `widget` above. A widget's own chrome is read
    // here wherever the widget stands, a message included; the panel around a
    // widget riding one is not, which is what the note on thread chrome means.
    const chrome = el.closest(".lf-ui");
    const owner = chrome && widget(chrome);
    if (!owner) continue;
    // Only a control inside the widget labels its words: a message the runtime draws
    // as an offer around a widget riding it labels nothing inside that widget.
    if (speaks(el) || owner.contains(el.closest(CONTROL))) continue;
    // A message workflow line is runtime chrome about its owning widget, not authored
    // words of that widget. Its subject is the anchor; the provisional sentence
    // deliberately is not another passage the user can thread.
    if (el.closest(".lf-msg-sending")) continue;
    // .lf-quiet is words for a user listening, clipped to nothing: not on
    // screen, so there is nothing here the eye can see and the pointer can't
    // reach — the failure this check exists for. [hidden] is the other half of
    // that same silence, and the one available where a clip cannot go:
    // .lf-quiet's rule is a document stylesheet that no shadow tree adopts. The
    // attribute is safe to read as "not shown" because the browser drops it on
    // the reveal — a
    // hidden="until-found" word the user finds is a word this check sees
    // again, at the moment it is on screen. The two sibling checks that ask what
    // a box shows (render-probes/widgets.js, render-probes/words.js) spell
    // the same pair.
    if (el.closest(".lf-quiet, [hidden]")) continue;
    found.push({
      code: "chrome-words",
      at: at(widget(el)),
      words: n.data.trim().slice(0, 40),
    });
  }
  return unique(found);
}

// A declared label inside a form control is out of reach whatever it is marked: WebKit
// starts no pointer selection inside one, whatever its `user-select`, which is why
// `selectableAttributes` marks a press as a span wearing its role (lib/controls.js). A
// widget module reaching for <button> anyway puts its label where no selection can go.
// The suite asks it of Leaf's own widgets over the shipped pages; an authored page has
// never been found doing it.
export function wordsInFormControls() {
  const form = `button, ${TEXT_BOX}, input, select`;
  return [...document.querySelectorAll("[data-lf-said]")]
    .filter((el) => el.closest(form))
    .map((el) => {
      /** @type {Element | null} */
      let widget = el;
      while (widget && !widget.tagName.startsWith("LF-")) widget = widget.parentElement;
      return widget
        ? {
            code: "form-control-words",
            at: at(widget),
            words: el.textContent.trim().slice(0, 40),
          }
        : null;
    })
    .filter(Boolean);
}
