/* The tooltip of everything with a `title`, an author's or Leaf's own, in the face every
   other tooltip wears (lib/tooltip.js), in place of the browser's.

   It opens as a control's own tooltip does: once the pointer has rested on the element,
   at once while another title's stands, and on a Tab onto the element itself. A title's
   first line is its name and each further line a detail. The innermost element with
   something to say answers: one with a title, an empty one included, which hides the
   titles round it as it does in a browser; a control whose view draws its own tooltip;
   or a drawing with a `<title>`, which the browser shows. A finger opens none.

   The browser reads the attribute as the pointer moves, and no event or style stops its
   tooltip, so while the pointer is on the element its title is held empty. Emptied rather
   than removed, it still matches a stylesheet's `[title]`, and what a script or a revision
   writes meanwhile stands: the release puts the words back only where the title is still
   empty. Until then an ARIA attribute says them to a listener, as the element's name where
   nothing else names it, and else as its description, which is what each was.

   It hears the document rather than each element, so a title needs no code but its
   attribute, whoever writes it and whenever. A pointer crossing onto another element reads
   the path to it on its first move there, after the page's own `mouseover` listeners have
   read the title. A press gives the title back, for what the page's click reads, and the
   next move holds it again. */
import {
  Effect,
  Html,
  Schema,
  Stream,
  Subscription,
  UiSchema,
} from "/vendor/effect-ui.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { contents, listenEvents } from "../lib/effect-helpers.js";
import { LEAVE, opensAt, placedTip, REST } from "../shared/tooltip.js";
import { accessibleName } from "./addressable-names.js";

const TITLED = RUNTIME_PAINT_ATTRIBUTE.titled;
const OWN_TIP = "[data-tooltip-trigger]";

// The element along `path` whose title answers, if one does. A frame's title is its
// accessible name, not words a tooltip shows.
const titledOn = (path: readonly EventTarget[]) => {
  const says = path.find((node) =>
    node instanceof HTMLElement
      ? node.matches(`[title]:not(iframe), ${OWN_TIP}`)
      : node instanceof SVGElement && node.matches(":has(> title)"),
  );
  return says instanceof HTMLElement && !says.matches(OWN_TIP) ? says : null;
};
const isNamed = (node: HTMLElement) =>
  accessibleName(node) !== "" || (node.shadowRoot ?? node).textContent.trim() !== "";
// What a tooltip for `node` stands by: the node, or the host whose shadow tree holds it.
const placeOf = (node: Element): Element => {
  const root = node.getRootNode();
  return root instanceof ShadowRoot ? placeOf(root.host) : node;
};

// What the tooltip says, and which opening it is, which marks the place it stands by, so
// one that moves from one title to the next is placed afresh.
const Tip = Schema.Struct({ words: Schema.String, opening: Schema.Number });
const TitleMessage = UiSchema.TaggedEnum({
  Opened: { tip: Tip },
  Left: {},
});

const HearTitles = Subscription.make("titles", null, () =>
  listenEvents<{ node: Element; tip: typeof Tip.Type } | null>((send, signal) => {
    // What the pointer is on, the title held there, and what the tooltip stands for.
    let at: HTMLElement | null = null;
    let held: { node: HTMLElement; words: string; aria: string | null } | null = null;
    let shown: HTMLElement | null = null;
    let opening = 0;
    let wait: ReturnType<typeof setTimeout> | undefined;
    const says = (node: HTMLElement) =>
      node.title || (held?.node === node && held.words) || "";
    const hold = (node: HTMLElement) => {
      const words = node.title;
      if (!words) return;
      release();
      const aria = isNamed(node) ? "aria-description" : "aria-label";
      held = { node, words, aria: node.hasAttribute(aria) ? null : aria };
      if (held.aria) node.setAttribute(held.aria, words);
      node.title = "";
    };
    const release = () => {
      if (!held) return;
      const { node, words, aria } = held;
      held = null;
      if (node.getAttribute("title") === "") node.title = words;
      if (aria && node.getAttribute(aria) === words) node.removeAttribute(aria);
    };
    const show = (node: HTMLElement | null) => {
      clearTimeout(wait);
      if (shown) placeOf(shown).removeAttribute(TITLED);
      if (node) {
        opening += 1;
        placeOf(node).setAttribute(TITLED, String(opening));
        send({ node, tip: { words: says(node), opening } });
      } else if (shown) send(null);
      shown = node;
    };
    const leave = () => {
      release();
      clearTimeout(wait);
      if (shown && shown === at) wait = setTimeout(show, LEAVE, null);
      at = null;
    };
    const moved = (event: PointerEvent) => {
      const titled = titledOn(event.composedPath());
      const node = titled && says(titled) ? titled : null;
      if (node !== at) {
        leave();
        at = node;
        if (node && shown) show(node);
        else if (node) wait = setTimeout(show, REST, node);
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
      show(null);
      release();
    });
    hear("pointerup", ({ pointerType }) => {
      if (pointerType !== "touch") hearMove();
    });
    hear("focusin", (event) => {
      const node = titledOn(event.composedPath().slice(0, 1));
      if (node?.matches(":focus-visible") && says(node)) show(node);
    });
    hear("focusout", (event) => {
      if (event.composedPath()[0] === shown) show(null);
    });
    // A title the page writes under the pointer is held from the next move.
    const written = new MutationObserver(hearMove);
    written.observe(document, { subtree: true, attributeFilter: ["title"] });
    return () => {
      written.disconnect();
      show(null);
      release();
    };
  }).pipe(
    Stream.mapEffect((aim) =>
      Effect.gen(function* () {
        return aim && (yield* opensAt(aim.node))
          ? TitleMessage.Opened({ tip: aim.tip })
          : TitleMessage.Left();
      }),
    ),
  ),
);

/** The tooltip of the title the user points at, which the document's root draws. */
export const TitleTip = Html.component({
  name: "TitleTip",
  model: Schema.NullOr(Tip),
  message: TitleMessage,
}).make({
  init: () => null,
  update: {
    Opened: (_$, { tip }) => tip,
    Left: () => null,
  },
  subscriptions: () => [HearTitles],
  view: (h, tip) => {
    const [name, ...detail] = tip?.words.split("\n") ?? [];
    return contents(h, [
      tip === null
        ? null
        : placedTip(h, {
            at: `[${TITLED}="${tip.opening}"]`,
            name,
            detail,
            dismissed: TitleMessage.Left(),
          }),
    ]);
  },
});
