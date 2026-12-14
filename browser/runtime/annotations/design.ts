/* This module owns Design mode and legend geometry. Anchor resolution owns the
 * target reading shared by its direct presses, pointer promise, and keyboard picker. */
import { cancelRender, nextRender, sizeObserver } from "../lib/frame-pass.js";
import { shownBox } from "../dom/geometry.js";
import { layoutPx } from "../lib/keeps.js";
import { paintSet } from "../readings/target-paint-geometry.js";
import { el } from "../lib/elements.js";
import { tabEntry } from "../state/storage.js";
import {
  isAddressable,
  ADDRESSABLE,
  aimTargetAt,
  aimTargets,
  designPressAt,
} from "../readings/anchor-resolution.js";
import { leafSurface } from "../readings/passages.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { tagsDeclaring } from "../state/registry.js";
import { designName, DESIGN_MODE_KEY } from "../base/design-readings.js";
import { enterPageMode, leavePageMode } from "../dom/page-modes.js";
import { declareKeys } from "../dom/keyboard/outside-keys.js";
import { sayRan } from "../dom/keyboard/key-scopes.js";
import { sayKeys } from "../dom/keyboard/shown-keys.js";
import type { KeyScope } from "../dom/keyboard/key-reading.js";
import { Atom, Equal, Schema } from "/vendor/effect-ui.js";
import { repaint } from "../dom/repaint.js";
import {
  createStateAtom,
  readAtom,
  stateOf,
  type AtomRead,
} from "../base/state-atom.js";
import { Notifications } from "../transport/notifications.js";
import { getService } from "../base/document-context.js";
import { inChrome } from "../base/ui-marks.js";
import type { createResponseSurface } from "./composing/surface.js";
import type { AimOptions, AimTarget } from "../readings/anchor-resolution.js";

// The name of what the pointer is over in design mode, floated at its corner. Chrome
// nothing presses (pointer-events none, in the stylesheet); refreshAim is its one
// writer (paintInspect), in the aim's planes beside the box it names.
export const inspectEl = el("div", "lf-ui lf-inspect");
inspectEl.setAttribute("aria-hidden", "true");
// Design mode's legend: a box for every addressable element on the page while the mode stands, drawn
// here in the chrome's layer (paintLegend, its one writer). Paint about the page, so it
// says nothing to a screen reader — the mode's announcement and the names under the
// pointer are the spoken copy.
export const legendRoot = el("div", "lf-ui lf-legend");
legendRoot.setAttribute("aria-hidden", "true");

/* The user marking presentation or interaction intent: what a widget looks like or
 * does, a control on the page. A mode rather than a sequence, because it is entered for
 * a batch of remarks and changes what a press on the page means: a press comments on
 * what it lands on and does nothing else, so a card can be pointed at without moving it
 * and a pick mark without picking. The mode is about what the agent made: the page, a
 * margin entry, which stands for a page item or is a widget's own action, and a widget
 * the agent sent in a reply. Leaf's own chrome — the floating panel, its menu and its
 * views — works as it does outside the mode, as it does for the target
 * picker: a remark on it has no reader who can act on it, and a mode that took it
 * would take the way out of whatever the mode's own send opened. Prose keeps the
 * browser's selection — words are still the way to point at words — and a plain click on
 * prose comments on the block it is in. `designMode.peek()` is the state; the legend, the toggle's
 * pressed face and the name under the pointer are its renderings,
 * written by the one setter, and every comment opened while it stands carries
 * `about: "design"`, which is how the agent tells design intent from a remark about
 * the page's words. The mode owns that state and supplies `active` to every
 * renderer or command that needs the reading. */

// Whether this tab was in Design mode, kept for the page until the tab closes, so a reload
// returns to it (`restore`).
const designModeKept = tabEntry({
  key: DESIGN_MODE_KEY,
  schema: Schema.Boolean,
  defaultValue: () => false,
});

export function createDesignMode({
  refreshAim,
  pageShifted,
  syncGeneral,
  composer,
  marginTargetAt,
}: {
  refreshAim: () => unknown;
  pageShifted: () => unknown;
  syncGeneral: () => unknown;
  composer: Pick<ReturnType<typeof createResponseSurface>, "showFab" | "openComposer">;
  marginTargetAt: NonNullable<AimOptions["marginTargetAt"]>;
}) {
  // Live activation belongs to this controller, which a reload restores from what the tab
  // kept (`restore`); commands and renderers receive `active` rather than sharing mutable
  // state.
  // Whether the user is in Design mode, which the mode's scope and its door read through
  // `get`, so their keys follow it.
  const designMode = createStateAtom(false);
  const kept = stateOf(designModeKept);

  function setDesignMode(on: boolean, { spoken = true }: { spoken?: boolean } = {}) {
    if (on) enterPageMode("design", () => setDesignMode(false, { spoken: false }));
    else leavePageMode("design");
    designMode.set(on);
    kept.set(on);
    // The renderings above are the eye's copy; the mode change is spoken, or it is silent
    // to exactly the user who can't see them. Restoring after a reload changes nothing
    // the user did, so it says nothing. The words say what the mode does, and the reading
    // the keys that leave it.
    if (spoken)
      getService(Notifications).announce(
        on
          ? (get) =>
              `Design mode: a click comments on what it lands on — a widget, a control, a picture. ${sayKeys(get, [DESIGN_EXIT])}`
          : "Design mode off",
      );
    syncGeneral(); // the general box's hint says which of the two it posts
    refreshAim(); // the box and name follow the mode, not only the pointer
    paintLegend(); // and so does the legend — with the class, not a frame behind it
    repaint();
  }

  // The legend: what is on the page, shown while the mode stands rather than found by
  // hovering. One box per addressable element in the chrome's layer (the stylesheet's
  // .lf-legend-box says what it looks like and why), and on every addressable but a
  // widget's parts the element's name — the words a design comment on it will carry
  // (designName). The parts
  // keep the hairline alone: a board's cards each have an id and each is a target, but a
  // tag on every card names nothing a user can't see and hides what they can.
  //
  // Painted whole from the page on every ask that can move it, like the aim's box,
  // because a legend is a reading of the page and a box kept from a previous reading is a
  // claim about a page that has since moved. What moves it: a replay (paintAnchors), a
  // resize, the page's markup changing under it (legendMoves — a diagram finishing its
  // draw, a details opening, a card dragged), and a size changing with no mutation to
  // say so (legendSizes — an image landing inside an element, a font swapping in). The
  // shell observer in page-geometry hears the body's own size and margin motion and sends
  // them through pageShifted too. Coalesced to a frame off those
  // doors; the mode change paints in place, so the class and the legend land together.
  //
  // A scroll is none of these. Each box stands in the frames of the boxes that clip
  // what it names, anchored to what it names (readings/target-paint-geometry.js, `paintSet`), so
  // the browser carries it through every scroll, a pane's or a board's sideways one
  // included, and through a sticky offset, a transform or layout that moves its element
  // as well. Only a box whose element is within a screen of where it would show is in
  // the document, so a legend of a few hundred boxes holds a screenful of anchors, not
  // one for each, the layout cost that took the margin's rows off anchors of their own.
  // A scroll changes only which tags stand inside their box (`legendScrolled`).
  //
  // Reads before writes: a box's geometry is a DOM write, and an element's rect read
  // after one is a layout forced per element — the thrash a legend of a few hundred
  // boxes cannot afford. So the box set is settled first, every box is measured and
  // placed (`place` reads them all before it writes), and only the tags are left.
  type LegendCut = { holder: Element | null; from: number };
  type LegendEntry = {
    addressable: Element;
    box: HTMLDivElement;
    tag: HTMLSpanElement | null;
    radius?: string;
    cuts: LegendCut[];
    tagW?: number;
  };
  const legendBoxes = new Map<Element, LegendEntry>(); // addressable → { box, radius, tagW, cuts }
  // The addressables in document order, as the last pass found them.
  let legendOrder: LegendEntry[] = [];
  const legendSizes = sizeObserver(() => pageShifted());
  const legend = paintSet(legendRoot, { onNear: () => placeTags() });
  // The legend's own writes are mutations too, inside the chrome, and so is the runtime's
  // paint on page elements: a mark rewrites its classes, in the runtime's namespace, on
  // every repaint, which a shift starts, and the aim, the trace, the rings and the
  // cursor's paint stand in attributes of their own (base/page-paint.js). A repaint that heard
  // either would never stop,
  // and on a page with reactions it didn't, at thousands of mutations a second. Naming
  // the start of a scroller's words (`data-lf-content-start`) or the elements holding
  // marked words moves nothing either.
  const authoredClasses = (value: string | null) =>
    (value ?? "")
      .split(/\s+/)
      .filter((name) => name && !name.startsWith("lf-"))
      .sort()
      .join(" ");
  const {
    contentStart,
    aimed,
    traced,
    proxied,
    location,
    overMark,
    overItem,
    crosshair,
    markedWords,
    searchWords,
  } = RUNTIME_PAINT_ATTRIBUTE;
  const unmoving = new Set<string>([
    contentStart,
    aimed,
    traced,
    proxied,
    location,
    overMark,
    overItem,
    crosshair,
    markedWords,
    searchWords,
  ]);
  const movesPage = (r: MutationRecord) =>
    !inChrome(r.target) &&
    !unmoving.has(r.attributeName ?? "") &&
    !(
      r.attributeName === "class" &&
      r.target instanceof Element &&
      authoredClasses(r.oldValue) === authoredClasses(r.target.getAttribute("class"))
    );
  const legendMoves = new MutationObserver((records) => {
    if (records.some(movesPage)) pageShifted();
  });
  let legendFrame = 0;
  // One tag's height, measured once: where a box's top is nearer the window's head than this,
  // the tag sits inside.
  let legendTagH = 0;
  function queueLegend() {
    if (!designMode.peek() || legendFrame) return;
    legendFrame = nextRender(() => {
      legendFrame = 0;
      paintLegend();
    });
  }
  function paintLegend() {
    if (!designMode.peek()) {
      legend.clear();
      legendRoot.replaceChildren();
      legendBoxes.clear();
      legendOrder = [];
      legendSizes.disconnect();
      legendMoves.disconnect();
      return;
    }
    legendMoves.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeOldValue: true,
      characterData: true,
    });
    const addressables = [...document.querySelectorAll(ADDRESSABLE)].filter(
      isAddressable,
    );
    // The set: a box for every addressable, in document order so a part's box paints over
    // its widget's, and no box for an element the page no longer holds.
    const present = new Set(addressables);
    for (const addressable of legendBoxes.keys())
      if (!present.has(addressable)) {
        legendBoxes.delete(addressable);
        legendSizes.unobserve(addressable);
      }
    // A widget's part is what its declaration says it is — a tag declaring
    // `owners` has a compound owner, and is what the owner is made of — rather
    // than what stands inside a widget: a tab holds a whole page, and every heading and
    // paragraph of that page is the author's, and named.
    const parts = new Set(tagsDeclaring((e) => e.owners));
    const entries: LegendEntry[] = [];
    for (const addressable of addressables) {
      let entry = legendBoxes.get(addressable);
      if (!entry) {
        const box = el("div", "lf-legend-box lf-page-paint");
        box.dataset.lfFor = addressable.id;
        const tag = parts.has(addressable.tagName.toLowerCase())
          ? null
          : el("span", "lf-legend-tag", designName(addressable));
        if (tag) box.append(tag);
        entry = { addressable, box, tag, cuts: [] };
        legendBoxes.set(addressable, entry);
        legendSizes.observe(addressable);
      }
      entries.push(entry);
    }
    // Hidden targets retain their frames until scrolling brings them back. A box takes
    // its element's corners, read once the element shows: Chromium answers a style read
    // inside a closed tab by styling everything the tab holds, which can take tens of
    // seconds on a page of large text documents in closed tabs.
    const shown = entries
      .filter(({ addressable }) => addressable.checkVisibility())
      .map((entry) => ({
        entry,
        radius: (entry.radius ??= getComputedStyle(entry.addressable).borderRadius),
      }));
    const placed = legend
      .place(
        shown.map(({ entry: { addressable, box } }) => ({
          node: box,
          target: addressable,
          rect: ({ rect }) => ({
            left: rect.left - 1,
            top: rect.top - 1,
            right: rect.right + 1,
            bottom: rect.bottom + 1,
          }),
        })),
      )
      .values();
    for (const { entry, radius } of shown) {
      if (entry.box.style.borderRadius !== radius)
        entry.box.style.borderRadius = radius;
      const placement = placed.next().value;
      entry.cuts = (placement?.levels ?? [])
        .filter(({ axes }) => axes.y)
        .map(({ holder, from }) => ({ holder, from: from.top }));
    }
    legendOrder = entries;
    placeTags();
  }
  // Names that would land on one spot step apart: a suggestion and the block it wraps
  // share a top-left corner, and two tags written there garble both — the longer peeking
  // out past the shorter as fragments of a word nobody wrote. The later tag (document
  // order, so the part's over its widget's) steps away from the corner by tag heights
  // until it stands clear. A tag stands above its box, or inside its corner where the
  // window or a frame cutting the box leaves no room above. Read where the elements and
  // the cuts stand now, on every scroll, since a sticky or fixed element's tag and the
  // tags the page carries past it move apart; a tag is written only where its step or
  // its side changed.
  function placeTags(scrolled = false) {
    const roomTop = 0;
    const holders = new Map<Element, number>();
    const tags = [];
    for (const entry of legendOrder) {
      const { addressable, tag } = entry;
      if (!tag || !legend.stands(entry.box) || !legend.near(addressable)) continue;
      legendTagH ||= tag.getBoundingClientRect().height;
      const width =
        !scrolled || entry.tagW === undefined ? tag.offsetWidth : entry.tagW;
      entry.tagW = width;
      const rect = shownBox(addressable);
      const room = Math.max(
        roomTop,
        ...entry.cuts.map(({ holder, from }) => {
          if (!holder) return from;
          let top = holders.get(holder);
          if (top === undefined) {
            top = holder.getBoundingClientRect().top;
            holders.set(holder, top);
          }
          return top + from;
        }),
      );
      tags.push({ entry, tag, rect, width, inward: rect.top - 1 - legendTagH < room });
    }
    const said: { left: number; top: number; width: number }[] = []; // tag boxes already placed, in viewport coordinates
    for (const { entry, tag, rect, width, inward } of tags) {
      const { box } = entry;
      box.classList.toggle("lf-in", inward);
      const left = rect.left - 1;
      const step = inward ? legendTagH : -legendTagH;
      let top = inward ? rect.top - 1 : rect.top - 1 - legendTagH;
      let shift = 0;
      while (
        said.some(
          (t) =>
            left < t.left + t.width &&
            t.left < left + width &&
            top < t.top + legendTagH &&
            t.top < top + legendTagH,
        )
      ) {
        top += step;
        shift += step;
      }
      const transform = shift ? `translateY(${layoutPx(shift)})` : "";
      if (tag.style.transform !== transform) tag.style.transform = transform;
      said.push({ left, top, width });
    }
  }
  const legendScrolled = () => {
    if (designMode.peek() && legendBoxes.size) placeTags(true);
  };

  const targetOptions = { design: true, marginTargetAt };
  const designTarget = (node: Node | null) => aimTargetAt(node, targetOptions);

  // Which presses the mode takes at the press, ahead of the page: everything on the page
  // but prose, and whatever in the chrome the agent made. A widget, a control, a picture —
  // none has words to select and each has something a press would otherwise do, and the
  // mode's promise is that it does none of it. Whether the press has a durable target decides only whether a
  // composer can open; it never gives the activation back to the page. Prose is left to the
  // browser, so a drag still selects, and the click that ends a plain press on it reaches
  // the handler in the entry module rather than being taken here.
  function designPress(target: Node | null) {
    const at = target instanceof Element ? target : target?.parentElement;
    if (!designMode.peek() || !at) return false;
    return Boolean(leafSurface(at) ? designTarget(at) : designPressAt(at));
  }

  // The one way a design target becomes the composer's anchor: the element by id, and the
  // control's word where the press landed on one.
  function openOnDesign({ anchor }: AimTarget) {
    composer.showFab(null);
    composer.openComposer(anchor, "");
  }

  function destroy() {
    if (legendFrame) cancelRender(legendFrame);
    legendFrame = 0;
    legendSizes.disconnect();
    legendMoves.disconnect();
    legend.clear();
    legendBoxes.clear();
    legendRoot.replaceChildren();
    leavePageMode("design");
    designMode.set(false);
  }

  // A page mode the user is in for a batch of design remarks. The press the mode is made
  // of is not a key at all, so that row binds nothing and says nothing on the line, the
  // way the ⌥ aim's row does. A mode is the stance the whole page is in rather than
  // something standing on part of it, so it stands at its place beside the page
  // (key-reading.ts, `PLACES`): everything the user puts up while it holds is put up
  // inside it and Escape takes it off last, before the page itself. A composer opened in
  // the mode closes first, its own scope being nearer, then a panel the mode's own send
  // opened, then the mode. The way in is the page's; the mode's own scope takes the
  // letter back out, nearer than the page.
  const DESIGN_EXIT = { scope: "design mode", command: "design.mode.exit" } as const;
  const designKeys = Atom.make((get): readonly KeyScope[] => {
    const on = get(designMode.atom);
    const door: KeyScope = {
      scope: "page",
      stands: "page",
      title: null,
      rows: [
        {
          command: "design.mode.enter",
          title: "design mode",
          description: "Comment on how the page looks and works",
          keys: ["l"],
          touch: { words: "Design mode", group: "annotate" },
          does: on ? "unavailable" : "runs",
        },
      ],
    };
    if (!on) return [door];
    return [
      door,
      {
        scope: DESIGN_EXIT.scope,
        stands: "page",
        title: "In Design mode",
        stance: { says: "Design", exit: DESIGN_EXIT.command },
        rows: [
          {
            command: "design.mode.comment",
            title: "Comment on appearance",
            description:
              "Click a widget, control or picture. Text still selects as usual",
            keys: [],
            label: "click",
            does: "browser",
          },
          {
            command: DESIGN_EXIT.command,
            title: "exit Design mode",
            keys: ["l", "Escape"],
            does: "runs",
          },
        ],
      },
    ];
  }).pipe(Atom.withEquality(Equal.equals));
  declareKeys(designKeys, (row, _scope, binding) => {
    if (row.does !== "runs") return;
    if (row.command === "design.mode.enter") setDesignMode(true);
    else if (row.command === DESIGN_EXIT.command) setDesignMode(false);
    else return;
    sayRan(row, binding);
  });

  return {
    destroy,
    active: (get: AtomRead = readAtom) => get(designMode.atom),
    // Design mode as the tab left it, before the page is presented, which says nothing:
    // a reload changes nothing the user did.
    restore: () => {
      if (kept.peek()) setDesignMode(true, { spoken: false });
    },
    queueLegend,
    legendScrolled,
    paintLegend,
    target: designTarget,
    targets: () => aimTargets(targetOptions),
    press: designPress,
    open: openOnDesign,
  };
}
