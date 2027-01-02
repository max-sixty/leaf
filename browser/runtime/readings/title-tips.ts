/* The tooltip of everything with a `title`, an author's or Leaf's own, in the face every
   other tooltip wears (lib/tooltip.js), in place of the browser's.

   It opens and goes as a control's own tooltip does: once the pointer has rested on the
   element, or on a Tab onto the element itself, until either leaves. A title's first line
   is its name and each further line a detail. The innermost title answers, an empty one
   included, which says nothing and hides those round it as it does in a browser; but where
   something at or inside the titled element says more of its own (`ANSWERS`), that alone
   shows. A finger opens none. A title can stand on a whole row or picture, so the pointer's
   tooltip stands by the part of the element near the pointer (`near`).

   An answer the agent recommends says so here too, where a notch under its name stands
   for the word (`recommends`).

   The browser reads the attribute as the pointer moves, and no event or style stops its
   tooltip, so while the pointer is on the element its title is held empty. Emptied rather
   than removed, it still matches a stylesheet's `[title]`, and what a script or a revision
   writes meanwhile stands: it closes the tooltip, and the next rest says the new words. Until then an ARIA attribute says the words to a listener, as the
   element's name where nothing else names it, and else as its description, which is what
   the title was.

   In a copy, a control that would record something says why it can't (`refused`), in
   place of its title and its own tooltip. A press says so too, and after a finger's the
   reason stays where the press was, though the control may go, as a folded pin's does.

   It hears the document rather than each element, so a title needs no code but its
   attribute, whoever writes it and whenever. A pointer crossing onto another element reads
   the path to it on its first move there, after the page's own `mouseover` listeners have
   read the title. A press gives the title back, for what the page's click reads, and the
   next move holds it again. */
import {
  Effect,
  Html,
  Positioning,
  Schema,
  Stream,
  Subscription,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  coarsePointer,
  pointerAt,
  pressIsKeyboardActivation,
} from "../base/pointer.js";
import { pressAt } from "../dom/focus-box.js";
import { onLocationChange } from "../dom/focus.js";
import { contents, listenEvents } from "../lib/effect-helpers.js";
import { COPY } from "../shared/copied-controls.js";
import { setAttrIfChanged } from "../shared/dom-diff.js";
import { closestAcross } from "../shared/shadow-tree.js";
import { nextTurn, opensAt, placedTip, REST } from "../shared/tooltip.js";
import { declarationFor, tagsDeclaring } from "../state/registry.js";
import { accessibleName } from "./addressable-names.js";

// What says more of its own as the user points at it: a control whose view draws its
// tooltip, a link that opens a card (lib/tooltip.js, `placeLink`), and a drawing with a
// `<title>`, which the browser shows.
const ANSWERS = "[data-tooltip-trigger], [data-preview-card-trigger], :has(> title)";

// Whether `node` is the button or the radio's label of an answer the agent recommends,
// its name marked with a notch in place of the word (styles/components/idioms.css,
// `.lf-recommended`).
const recommends = (node: HTMLElement) => {
  const mark = node.matches("button, label") && node.querySelector(".lf-recommended");
  return (
    !!mark && getComputedStyle(mark).getPropertyValue("--lf-recommended") === "notch"
  );
};
// What `node` says: its title's words, then that the agent recommends it.
const says = (node: HTMLElement, title: string) =>
  [title, recommends(node) && "Recommended"].filter(Boolean).join("\n");

/** Whether a copy can't take a press on `node`: a control that a widget with a verb, or
 *  the margin for it, draws `aria-disabled`. A widget without a verb, such as a deck on
 *  its first card, has a reason of its own, and so has a page's own button. */
export const refused = (node: Element): boolean => {
  if (node.ariaDisabled !== "true") return false;
  if (node.matches(".lf-margin-entry")) return true;
  if (node.matches('button[type="button"]:not([data-lf-offer])')) return false;
  const widget = closestAcross(node, tagsDeclaring(({ owners }) => !owners).join());
  return !!declarationFor(widget)?.verbs;
};

// The innermost element along `path` with something to say, and whether it says it there.
// A frame's title is its accessible name, not words a tooltip shows.
const titledOn = (path: readonly EventTarget[]) => {
  const at = path.findIndex(
    (node) =>
      node instanceof HTMLElement &&
      (node.matches("[title]:not(iframe)") || recommends(node)),
  );
  return {
    node: at < 0 ? null : (path[at] as HTMLElement),
    answers: !path
      .slice(0, at + 1)
      .some((node) => node instanceof Element && node.matches(ANSWERS)),
  };
};
// Whether anything but its title names `node`: itself, or what it holds.
const isNamed = (node: Element): boolean =>
  accessibleName(node) !== "" ||
  [...(node.shadowRoot ?? node).childNodes].some((child) =>
    child instanceof Element
      ? child.getAttribute("aria-hidden") !== "true" && isNamed(child)
      : child instanceof Text && child.data.trim() !== "",
  );
// The part of `node` near the pointer: all of a word or a control, whose height is under
// this, and of a wide row, a tall picture or a wrapped line, what the user points at.
const NEAR = 64;
const near = (node: Element) => {
  const { x, y } = pointerAt();
  const box = [...node.getClientRects()].find(
    ({ left, right, top, bottom }) =>
      left <= x && x <= right && top <= y && y <= bottom,
  ) ?? { left: x, right: x, top: y, bottom: y };
  const [left, top] = [Math.max(box.left, x - NEAR), Math.max(box.top, y - NEAR)];
  return {
    x: left,
    y: top,
    width: Math.min(box.right, x + NEAR) - left,
    height: Math.min(box.bottom, y + NEAR) - top,
  };
};
// What a tooltip stands by: the part `near` the pointer, or what holds the keyboard.
const At = Schema.Union([Schema.String, Positioning.Rect]);
// `turn` tells two tooltips apart that say the same, as a copy's controls do.
const Tip = Schema.Struct({ words: Schema.String, at: At, turn: Schema.Number });
const TitleMessage = UiSchema.TaggedEnum({
  Opened: { tip: Tip },
  Left: {},
});

type Shown = { node: HTMLElement; words: string; at: typeof At.Type };
const hearTitles = (copied: boolean) =>
  listenEvents<Shown | null>((send, signal) => {
    // What the pointer is on, the title held there, and what the tooltip stands for.
    let at: HTMLElement | null = null;
    let held: { node: HTMLElement; words: string; aria: string | null } | null = null;
    let shown: HTMLElement | null = null;
    let wait: ReturnType<typeof setTimeout> | undefined;
    const release = (title = true) => {
      if (!held) return;
      const { node, words, aria } = held;
      held = null;
      if (title && node.getAttribute("title") === "") node.title = words;
      if (aria && node.getAttribute(aria) === words) node.removeAttribute(aria);
    };
    const hold = (node: HTMLElement) => {
      const words = node.title;
      if (!words) return;
      release();
      const aria = isNamed(node) ? "aria-description" : "aria-label";
      held = { node, words, aria: node.hasAttribute(aria) ? null : aria };
      if (held.aria) node.setAttribute(held.aria, words);
      node.title = "";
      // What the observer hears of a held title is the page's writing.
      written.takeRecords();
    };
    const close = () => {
      clearTimeout(wait);
      if (!shown) return;
      shown = null;
      send(null);
    };
    const open = (node: HTMLElement, words: string, at: typeof At.Type) => {
      close();
      shown = node;
      send({ node, words, at });
    };
    const leave = () => {
      clearTimeout(wait);
      if (shown && shown === at) close();
      release();
      at = null;
    };
    const refusedAt = (target: EventTarget | null | undefined) => {
      const control = copied && target instanceof Element && pressAt(target)?.control;
      return control instanceof HTMLElement && refused(control) ? control : null;
    };
    const moved = (event: PointerEvent) => {
      const path = event.composedPath();
      const refuses = refusedAt(path[0]);
      const { node, answers } = refuses
        ? { node: refuses, answers: true }
        : titledOn(path);
      if (node !== at) {
        leave();
        at = node;
        if (node && answers)
          wait = setTimeout(() => {
            const words = refuses ? COPY : says(node, held?.words ?? "");
            if (words) open(node, words, near(node));
          }, REST);
      }
      if (node) hold(node);
    };
    const passive = { capture: true, passive: true, signal };
    const hear = <K extends keyof WindowEventMap>(
      type: K,
      heard: (event: WindowEventMap[K]) => void,
      once = false,
    ) => window.addEventListener(type, heard, { ...passive, once });
    const hearMove = () => hear("pointermove", moved, true);
    hear("pointerover", (event) => {
      if (event.pointerType === "touch") return;
      if (at && !event.composedPath().includes(at)) leave();
      hearMove();
    });
    hear("pointerout", ({ relatedTarget }) => {
      if (relatedTarget === null) leave();
    });
    hear("pointerdown", () => {
      close();
      release();
    });
    // A press by key, which pointerdown doesn't tell.
    hear("click", (event) => {
      close();
      const control = refusedAt(event.target);
      if (!control) return;
      const byKey = pressIsKeyboardActivation(event);
      open(control, COPY, byKey ? ":focus" : near(control));
      // A finger's stays until the next press.
      if (!byKey && coarsePointer.matches) shown = null;
    });
    hear("pointerup", ({ pointerType }) => {
      if (pointerType !== "touch") hearMove();
    });
    hear("focusin", (event) => {
      const [target] = event.composedPath();
      if (!(target instanceof HTMLElement)) return;
      // A text field's host never matches `:focus-visible`.
      if (copied && refused(target)) {
        setAttrIfChanged(target, "aria-description", COPY);
        return open(target, COPY, ":focus");
      }
      if (!target.matches(":focus-visible")) return;
      const { node, answers } = titledOn([target]);
      const title = node?.title || (node && held?.node === node ? held.words : "");
      const label = target instanceof HTMLInputElement ? target.labels?.[0] : null;
      const option = label && recommends(label);
      const words = says(option ? label : target, title);
      if (answers && words)
        open(target, words, option ? "label:has(:focus)" : ":focus");
    });
    // Where the user is comes from its owner, which hears them leave an element that a
    // change takes away, where Firefox tells no focusout.
    const stopHearingFocus = onLocationChange((node, _, left) => {
      if (left === shown && node !== shown) close();
    });
    const written = new MutationObserver((records) => {
      const node = held?.node;
      if (node && records.some(({ target }) => target === node)) {
        release(false);
        leave();
      }
      hearMove();
    });
    written.observe(document, { subtree: true, attributeFilter: ["title"] });
    return () => {
      written.disconnect();
      stopHearingFocus();
      close();
      release();
    };
  }).pipe(
    Stream.mapEffect((aim) =>
      Effect.gen(function* () {
        return aim && (aim.words === COPY || (yield* opensAt(aim.node)))
          ? TitleMessage.Opened({
              tip: { words: aim.words, at: aim.at, turn: nextTurn() },
            })
          : TitleMessage.Left();
      }),
    ),
  );

/** The tooltip of the title the user points at, which the document's root draws. */
export const TitleTip = Html.component({
  name: "TitleTip",
  model: Schema.NullOr(Tip),
  message: TitleMessage,
  props: Schema.Struct({ copied: Schema.Boolean }),
}).make({
  init: () => null,
  update: {
    Opened: (_$, { tip }) => tip,
    Left: () => null,
  },
  subscriptions: ({ props: { copied } }) => [
    Subscription.make("titles", copied, () => hearTitles(copied)),
  ],
  view: (h, tip) => {
    const [name, ...detail] = tip?.words.split("\n") ?? [];
    return contents(h, [
      tip === null
        ? null
        : placedTip(h, {
            key: String(tip.turn),
            at: tip.at,
            name,
            detail,
            dismissed: TitleMessage.Left(),
          }),
    ]);
  },
});
