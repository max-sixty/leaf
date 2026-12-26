/* The targets Go-to's letters name, and what taking one does.

   They are read across the whole document, whoever drew them: the page's own, a
   widget's, and Leaf's over the page, as the floating panel's tabs are. A target
   counts while the user sees it and the corner its chip hangs off, so a surface Leaf
   keeps closed or covered adds none.

   A target some key already presses wears that key in place of a generated letter,
   the maintainer's choice, so the chip teaches the shorter way: one of Go-to's own, as
   the panel's Questions tab wears `Q`, or one of the page's that reached it as the user
   pressed `g`, as the Resolve of the thread they are in wears `r` (`namedKey`). A page
   key goes to one target, and only to one that taking presses or enters. The letters
   go to the rest in screen order (readings/key-badges/hints.ts, `codedHints`). */
import type { AtomRead } from "../../base/state-atom.js";
import { generatedOver } from "../../base/ui-marks.js";
import type { MarginService } from "../../annotations/overlay.js";
import { hearScrollsAround } from "../../dom/arrivals.js";
import {
  DIRECT_PRESSES,
  MEDIA_ZOOM_IMAGE,
  TEXT_BOX,
} from "../../dom/control-selectors.js";
import { labelText } from "../../dom/control-labels.js";
import { focusBox } from "../../dom/focus-box.js";
import { focusDestination } from "../../dom/focus.js";
import { typesText } from "../../dom/focus-targets.js";
import { drawnBox, layoutWindow } from "../../dom/geometry.js";
import { nativePress, spell } from "../../dom/keyboard/bindings.js";
import { scopesAround } from "../../dom/keyboard/key-location.js";
import { askKey } from "../../dom/keyboard/outside-keys.js";
import { drawnByWidget, PRESSABLE } from "../../dom/widget-elements.js";
import { scrollToElement } from "../../features/anchor-travel.js";
import { actionClass } from "../../lib/control-faces.js";
import { overlaps } from "../../lib/rect.js";
import { closestAcross, drawn } from "../../lib/shadow-tree.js";
import { labelWords } from "../../lib/words.js";
import { addressableSays } from "../../readings/addressable-names.js";
import {
  beginnings,
  codedHints,
  type HeldCodes,
} from "../../readings/key-badges/hints.js";
import { targetBoxes } from "../../readings/key-badges/target-boxes.js";
import { inPage, pageQueryAll } from "../../readings/passages.js";
import { readingRegionFor } from "../../readings/reading-regions.js";
import { takesNoWords } from "../../records/comment-field.js";
import { beginReplyAt } from "../../records/thread/replies.js";
import type { NotificationsService } from "../../transport/notifications.js";
import { pageEdge, pageSteps, stepToEdge } from "./go-to-jumps.js";
import {
  destinationRows,
  goToAtom,
  goToHintKeys,
  MARGIN_TARGET_KIND,
  type GoToCandidate,
  type NamedKey,
  type TargetMember,
} from "./go-to-state.js";

/** Asks for the destination `command` as a press of its owner's row does. */
export const reach = (command: string, binding: string | null) =>
  askKey({ scope: "page", command }, binding);

// ---------- what taking a target does ----------

// A link keeps the activation its author wrote. The user is told of a new tab, which
// they may not see open.
function followLink(link: HTMLAnchorElement, say: NotificationsService) {
  let prevented = false;
  link.addEventListener("click", (event) => (prevented = event.defaultPrevented), {
    capture: true,
    once: true,
  });
  link.click();
  if (prevented || link.target !== "_blank") return;
  const name =
    link.getAttribute("aria-label")?.trim() || addressableSays(link) || "Link";
  say.announce(`Opened ${name} in a new tab`);
}

const FOCUS_ONLY_CONTROLS =
  'audio[controls], video[controls], [role="slider"], [role="spinbutton"], [role="separator"]';
// Revealed first, since a nested control can open the panel that holds it.
function press(control: HTMLElement) {
  scrollToElement(control, "nearest");
  focusDestination(control, "press");
  if (control instanceof HTMLSelectElement) {
    try {
      control.showPicker?.();
    } catch {
      // Focus still lands on the select, so Space or an arrow opens it.
    }
    return;
  }
  if (
    (control instanceof HTMLInputElement && control.type === "range") ||
    control.matches(FOCUS_ONLY_CONTROLS)
  )
    return;
  nativePress(control)?.();
}

// ---------- the kinds of target ----------

// The ages an author wrote in the page's own content, and the time in each message's
// head. Neither takes focus, so this is the keyboard's way to when it was.
const pageAges = (): Element[] => [
  ...pageQueryAll("lf-age").filter(
    (age) => inPage(age) && !generatedOver(age, null) && !drawnByWidget(age),
  ),
  ...pageQueryAll(".lf-msg-meta > time"),
];
// A diff's line buttons stand for its lines, which Select mode names.
const gutterClass = actionClass("gutter");
const controls = (): HTMLElement[] =>
  pageQueryAll(`${DIRECT_PRESSES}, ${PRESSABLE}, ${MEDIA_ZOOM_IMAGE}`).filter(
    (control): control is HTMLElement =>
      control instanceof HTMLElement &&
      !control.classList.contains(gutterClass) &&
      !typesText(control),
  );
const FIELD_SELECTOR =
  `${TEXT_BOX}, input, ` +
  '[contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"]';
// A field of Leaf's that a mode has closed stays in the map, since taking it leaves the
// mode and opens it.
const fields = (read: AtomRead): HTMLElement[] =>
  pageQueryAll(FIELD_SELECTOR).filter(
    (field): field is HTMLElement =>
      field instanceof HTMLElement &&
      typesText(field) &&
      !(field.isContentEditable && field.parentElement?.isContentEditable) &&
      (!("readOnly" in field && field.readOnly) || takesNoWords(read, field)) &&
      !field.hasAttribute("readonly") &&
      field.getAttribute("aria-readonly") !== "true",
  );

// ---------- where a chip stands, and what the walk says ----------

const px = (length: string) => Number.parseFloat(length) || 0;
// A field's chip hangs off the start of its text area, so it stays inside the field
// whether that is empty, drafted or a closed shadow component.
const fieldAnchor = (member: Element, rect: GoToCandidate["rect"]) => {
  const inner = member.shadowRoot?.querySelector("input, textarea") ?? member;
  const style = getComputedStyle(inner);
  const box = inner === member ? rect : inner.getBoundingClientRect();
  const left = box.left + px(style.paddingLeft) + px(style.borderLeftWidth);
  const top = box.top + px(style.paddingTop) + px(style.borderTopWidth);
  return {
    left: Math.min(rect.right, Math.max(rect.left, left)),
    top: Math.min(rect.bottom, Math.max(rect.top, top)),
  };
};
const nativeInputWords = (member: Element) => {
  if (!(member instanceof HTMLInputElement)) return "";
  if (member.type === "image") return member.alt.trim();
  return ["button", "submit", "reset"].includes(member.type) ? member.value.trim() : "";
};
/** What the walk says `target` is: its label, else its words, else its kind. Read as
 *  the walk reaches it, since its words can take a walk of the passage it stands in. */
export const targetSays = ({ member, kind }: Pick<TargetMember, "member" | "kind">) =>
  member.getAttribute("aria-label")?.trim() ||
  labelText(member) ||
  nativeInputWords(member) ||
  addressableSays(member) ||
  member.getAttribute("placeholder")?.trim() ||
  (member instanceof HTMLElement && labelWords(member.innerText)) ||
  kind;

// ---------- the map ----------

const screenOrder = (
  one: Pick<GoToCandidate, "rect" | "order">,
  other: Pick<GoToCandidate, "rect" | "order">,
) =>
  one.rect.top - other.rect.top ||
  one.rect.left - other.rect.left ||
  one.order - other.order;

/** The reading of the targets the user sees, each with its code, in screen order. */
export function targetReading({
  read,
  say,
  margin,
  heldByMode,
  ownKeys,
}: {
  read: AtomRead;
  say: NotificationsService;
  margin: Pick<MarginService, "visibleMarginEntries" | "activateMarginEntry">;
  heldByMode: (element: Element) => boolean;
  /** The keys the sequence's own rows bind, which no letter takes. */
  ownKeys: (get: AtomRead) => ReadonlySet<string>;
}): (held: HeldCodes) => GoToCandidate[] {
  const enterField = (field: HTMLElement) => {
    const id = field.getAttribute("data-lf-command");
    const destination = destinationRows(read).find(({ command }) => command === id);
    if (destination?.does === "runs") return reach(destination.command, null);
    scrollToElement(field, "nearest");
    focusDestination(field, "press");
    beginReplyAt(field);
  };
  const kind = <E extends Element>(
    kind: string,
    list: () => E[],
    go: (element: E) => unknown,
    {
      presses = false,
      exposure = "across",
    }: Partial<Pick<TargetMember, "presses" | "exposure">> = {},
  ) =>
    list().map((member) => ({
      kind,
      member,
      go: () => go(member),
      exposure,
      presses,
    }));
  // The more specific meaning first, since an element two kinds hold is one target.
  const kinds = (): TargetMember[][] => [
    kind(
      "Page edge",
      () => pageQueryAll(".lf-page-jump"),
      (jump) => stepToEdge(jump.getAttribute("data-lf-command")),
    ),
    kind(MARGIN_TARGET_KIND, margin.visibleMarginEntries, margin.activateMarginEntry, {
      exposure: "self",
    }),
    kind("Tab", () => pageQueryAll<HTMLElement>('[role="tab"]'), press, {
      presses: true,
    }),
    kind(
      "Link",
      () => pageQueryAll<HTMLAnchorElement>("a[href]"),
      (link) => followLink(link, say),
      { presses: true },
    ),
    kind(
      "Fold",
      () => pageQueryAll<HTMLElement>("details > summary"),
      (summary) => {
        scrollToElement(summary.parentElement, "nearest");
        focusDestination(summary, "move");
      },
    ),
    kind("Field", () => fields(read), enterField, { presses: true }),
    kind("Control", controls, press, { presses: true }),
    kind("Time", pageAges, (age) => focusDestination(age, "step")),
  ];

  // The page edge whose key now moves the box a thread's own jump moves.
  const edgeJumped = (member: Element) => {
    const to = member.getAttribute("data-lf-jump");
    const box = to && readingRegionFor(member)?.body;
    return box
      ? read(pageSteps).find(
          (step) => step.edge.amount < 0 === (to === "start") && step.box === box,
        )?.edge
      : undefined;
  };
  // The key a target answers to, read from what stood before the sequence took the
  // keyboard, so reading the map again partway through a route recodes nothing.
  function namedKey(
    { member, presses }: TargetMember,
    own: ReadonlySet<string>,
  ): NamedKey | null {
    const id = member.getAttribute("data-lf-command");
    const edge = pageEdge(id) ?? edgeJumped(member);
    if (edge) return { code: spell(edge.binding) };
    const destination = destinationRows(read).find(({ command }) => command === id);
    if (destination)
      return destination.does === "runs" && destination.through
        ? { code: spell(destination.through.binding) }
        : null;
    const pageKeys = read(goToAtom)?.pageKeys;
    if (!presses || !pageKeys) return null;
    const command = member === pageKeys.entered ? "comment.create" : id;
    const keys = (command && pageKeys.byCommand.get(command)) || [];
    const names = keys.some(({ around }) => around) ? scopesAround(member) : null;
    // A key a chip spells as one keycap, which no row of the sequence's own binds.
    const binding = keys.find(
      ({ binding, around }) =>
        (around === null || names?.has(around)) &&
        [...spell(binding)].length === 1 &&
        !own.has(binding),
    )?.binding;
    return binding === undefined ? null : { code: spell(binding), binding };
  }

  // Where a target's chip asks to stand, or null where the user doesn't see the target
  // or that corner.
  function placed(
    { kind, member, exposure }: TargetMember,
    placement: ReturnType<typeof targetBoxes>,
    view: ReturnType<typeof layoutWindow>,
  ) {
    // Before any test of view, so a member out of view is heard too.
    hearScrollsAround(member);
    // Each later test reads ancestors or the rendered stack, so they run only for what
    // the window shows. `drawn` comes first, since reading the box of content the
    // browser skips would lay it out.
    if (!drawn(member) || !overlaps(member.getBoundingClientRect(), view)) return null;
    // A transparent control is unseen, as a message's are until the pointer is on it,
    // unless a visible face stands for it, as the panel's Arrange icon does.
    const seen = { opacityProperty: true, visibilityProperty: true };
    const opaque = member.checkVisibility(seen);
    const face = opaque
      ? member
      : member.checkVisibility({ visibilityProperty: true })
        ? focusBox(member)
        : null;
    if (
      !(opaque || face?.checkVisibility(seen)) ||
      member.matches(":disabled") ||
      member.getAttribute("aria-disabled") === "true" ||
      closestAcross(member, "[inert]") ||
      heldByMode(member)
    )
      return null;
    const rect = placement.badgeBox(member);
    if (!rect || !placement.exposes(member, rect, exposure)) return null;
    // Off what the target draws in its box, which can begin in padding nearer a
    // neighbour's.
    const { left, top } =
      kind === "Field"
        ? fieldAnchor(member, rect)
        : (drawnBox(face ?? member, rect) ?? rect);
    // A cover can leave a wide target's middle in view and hide where its chip stands.
    // Asked a step in, inside a round target's shape.
    const step = Math.min(
      8,
      0.3 * Math.min(rect.right - rect.left, rect.bottom - rect.top),
    );
    const corner = {
      left,
      top,
      right: Math.min(left + 2 * step, rect.right),
      bottom: Math.min(top + 2 * step, rect.bottom),
    };
    return placement.exposes(member, corner, exposure)
      ? { rect, at: { left, top } }
      : null;
  }

  return (held) => {
    const own = ownKeys(read);
    const alphabet = goToHintKeys(own);
    const placement = targetBoxes();
    const view = layoutWindow();
    const seen = new Set<Element>();
    const found: Omit<GoToCandidate, "code">[] = [];
    for (const [order, targets] of kinds().entries())
      for (const target of targets) {
        const { member } = target;
        if (seen.has(member) || !member.isConnected) continue;
        const where = placed(target, placement, view);
        if (!where) continue;
        seen.add(member);
        found.push({ ...target, order, ...where, named: namedKey(target, own) });
      }
    found.sort(screenOrder);

    // One target wears each page key: the first to come to it, while no other target's
    // code begins with it.
    const codes = new Set(held.values());
    const begun = beginnings(codes);
    const worn = new Set<string>();
    const named = found.map((one) => {
      const code = one.named?.binding && one.named.code;
      if (!code) return one;
      const mine = held.get(one.member);
      const spoken = mine ? mine !== code : codes.has(code);
      if (spoken || begun.has(code) || worn.has(code)) return { ...one, named: null };
      worn.add(code);
      return one;
    });
    const free = (scene: typeof named) =>
      alphabet.filter((key) => !scene.some((one) => one.named?.code === key));
    // A code grows from two letters at least (`codedHints`), so where the page's keys
    // would leave fewer, theirs are the map's again.
    const scene =
      free(named).length < 2
        ? named.map((one) =>
            one.named?.binding && alphabet.includes(one.named.code)
              ? { ...one, named: null }
              : one,
          )
        : named;
    return [
      ...codedHints(
        scene.filter((one) => one.named === null),
        ({ member }) => member,
        held,
        free(scene).join(""),
      ),
      ...scene.flatMap((one) => (one.named ? [{ ...one, code: one.named.code }] : [])),
    ].sort(screenOrder);
  };
}
