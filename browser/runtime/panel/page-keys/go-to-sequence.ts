/* The Go-to sequence: `g` opens one prefix grammar, and this owner holds its vocabulary.

   Visible, visually discovered targets share one generated-letter namespace, whoever
   drew them: the page, a widget, or Leaf over the page, as the floating panel's tabs
   and a thread card's Resolve are. Links, tabs, folds, editable fields, native and
   ARIA controls alongside the presses a widget or Leaf built (`DIRECT_PRESSES`,
   `PRESSABLE`), visible margin entries and the ages an author wrote in the
   page (`pageAges`) are read together in screen order and receive short prefix-free
   labels. A target
   that a key of its own presses wears that key instead, so the user learns the one key
   (`namedKey`). That key may be one of the sequence's: a target that runs a named
   destination below says so, as the floating panel's On Me tab runs `g M`'s and its
   page comment field runs `g C`'s (`data-lf-command`, which the command reference's rows
   also carry), so On Me wears `M` and the comment box wears `C`; and a jump to an edge
   of its box wears `g` or `G` while that key moves that box.
   Or it may be the page's, a key that reached the target from where the user stood as
   they pressed `g`, as `r` presses the Resolve of the thread the user is in and `/`
   runs a menu row's Search, so the chip teaches the key the user presses with no `g`
   at all. Only a target that taking presses or enters wears a page key, and one target
   each key. The
   map answers such a key as it answers a code, taking the target (`pageCodes`), so
   `g` and then the key does what a click on the target does, where the user stands
   now, and a key whose chip a filter or a typed letter hides takes nothing, as a
   hidden code takes nothing. A taken target holds focus, as every target does, where
   the key alone may land elsewhere, as a timeline's arrow lands on the step it shows.
   Each such letter leaves the generated alphabet while a target wears it. The user
   chose that rule: a set key, where one is available, always stands in place of a
   generated letter.
   `readings/key-badges/hints.js` owns that map — the codes, the typed prefix, the audible walk, the scroll freeze, the revalidation before
   activation, and the paint — and this owner declares what the scene holds, what a chip
   says, and what taking one does. The lowercase kind mnemonics are separate commands
   that filter the map: `g h` shows hyperlinks, `g f` folds, `g m` margin entries, `g t`
   threads. A filter narrows the complete map, as a typed letter does
   (readings/key-badges/hints.js, `kept`), so each member keeps its code and its chip's seat; codes are
   assigned here, over the complete map, rather than by the session.

   Lowercase `g`, `j`, `k`, and `p` retain their structural meanings, while `f`, `h`, `m`,
   and `t` name filters; `i` resumes writing, `v` restores selection and `z` aligns the
   current item at the top; these are excluded from the generated alphabet. `g g` and
   `g G` glide what `u` and `d` move, a workspace's pane as well as the page, to its
   edges (panel/navigation.js, `stepReading`); from a focused thread, `g k` and `g j` place
   its card at an edge of the list; `g p` returns focus to the page while leaving open
   surfaces in place. Uppercase mnemonics remain named
   global destinations: `g C` Comment field, `g T` Threads, `g M` On Me,
   `g A` On <agent>, `g L` All pages, `g P` the searchable Page Map and `g V` Versions,
   and one named view, `g H`, which hides or shows the annotation layer
   (annotations/annotation-layer.js). `g T`, `g M`, `g A` and
   `g L` open the floating panel's view of that name, and `g V` its Versions, through
   the panel's own doors (`doors`, panel/floating-panel.js), as its leaf, tabs and menu rows
   open them; `g C` opens and focuses the panel's comment field, leaving any open
   view or standing stance.
   Completing one that opens a surface leaves the user in that surface, whose own Escape
   step is the way out of it — the same step for a surface the user already had, and
   none of this sequence's to declare; completing the mnemonic again closes it.

   Named destinations contribute complete command rows. Each has an unbound semantic route for the
   command reference and a prefixed keyboard presentation; arming the sequence changes
   which keys reach it, not whether its capability exists. Another owner contributes a
   complete row through `directDestinations`. `TARGET_KINDS`
   declares the members, label, exposure rule, and activation for each visible target
   family. `TARGET_FILTERS` declares semantic subsets of that complete map. Exact duplicate
   activation elements collapse to one candidate, while distinct overlapping actions remain
   distinct.

   Arming paints `data-lf-go-to-active` on the body and puts an overlay hint on each
   visible target. Generated targets show only their suffix; the reference retains
   that shared prefix. A moving target cannot carry a readable opaque route, so the generated
   part of the map is withheld until the scene settles. Escape removes one typed letter,
   then a filter, then closes the sequence. Armed, the sequence is a stance
   (touch-controls.js): the panel's row names it Go to beside the ✕ that takes the
   sequence off from any step, so the next key's owner is named where the user reads.
   Any invalid or unavailable character shortcut — an unassigned hint letter, an
   unavailable destination, an unbound chord, or a miss inside a filter or prefix — is
   consumed, closes Go-to, and shows a brief panel notice with standard keycaps so a
   mistyped chord neither fires an unrelated page command nor lets the next keystroke
   accidentally fire a different Go-to target; other unrelated keys (such as modified
   browser shortcuts or navigation keys) close the sequence and keep their ordinary
   meaning.

   A press may deliberately leave layers standing while moving focus outside them. That is
   not an Escape rung, because it gives no layer back. The Go-to address states what
   remains open: `g p` returns to the document and keeps the panel's open view.

   A destination declares no way back. `g T`, `g M`, `g A` and `g L` may exchange one of
   the panel's views for another, and the surface the user ends in owns the one step that
   takes it off again — the same step whichever door opened it, and the same for a
   surface they already had. Exchanging one for another is lateral, so the one replaced
   is not put back; the user reaches it the way they reached it the first time.

   The Go-to sequence has no timeout. The user is not charged a time limit for reading
   the hints just painted. */
import {
  bindings,
  commandRoutes,
  commandRun,
  labelOf,
  live,
  nativePress,
  spell,
} from "../../dom/keyboard/bindings.js";
import type { Command, Scope } from "../../dom/keyboard/bindings.js";
import { keyBadgePlacement } from "../../readings/key-badges/key-badge-placement.js";
import { drawnBox, layoutWindow, shownWindow } from "../../dom/geometry.js";
import { overlaps } from "../../lib/rect.js";
import {
  createHintSession,
  HINT_KEYS,
  codedHints,
} from "../../readings/key-badges/hints.js";
import type { ChipFace, HintSessionOptions } from "../../readings/key-badges/hints.js";
import { objectIds } from "../../base/ids.js";
import { PAGE_PAINT_ATTRIBUTE } from "../../base/page-paint.js";
import { drawnByWidget, PRESSABLE } from "../../dom/widget-elements.js";
import {
  DIRECT_PRESSES,
  MEDIA_ZOOM_IMAGE,
  TEXT_BOX,
} from "../../dom/control-selectors.js";
import { beginReplyAt } from "../../records/thread/replies.js";
import { syncInput, takesNoWords } from "../../annotations/composing/input.js";
import { labelText } from "../../annotations/preview.js";
import { el } from "../../lib/elements.js";
import { actionClass } from "../../lib/control-faces.js";
import { offerAction } from "../../lib/controls.js";
import { actionName } from "../../lib/icon-paths.js";
import { layoutPx } from "../../lib/keeps.js";
import { generatedOver, inChrome } from "../../base/ui-marks.js";
import {
  allButCommandReference,
  pageCommand,
  pageScope,
} from "../../dom/keyboard/register.js";
import { focusedThreadTarget } from "../../records/thread/focus.js";
import { focusBox } from "../../dom/focus-paint.js";
import { focusDestination, focused } from "../../dom/focus.js";
import { createStateAtom, readAtom, type AtomRead } from "../../base/state-atom.js";
import { documentChangesAtom } from "../../state/semantic-state.js";
import { letGo } from "../../dom/focus-layers.js";
import { typesText } from "../../dom/focus-targets.js";
import { addressableSays } from "../../readings/addressable-names.js";
import { announce } from "../../transport/notifications.js";
import { inPage, pageQueryAll } from "../../readings/passages.js";
import { readingRegionFor } from "../../readings/reading-regions.js";

import { claimsEsc, invoke } from "../../dom/keyboard/scopes.js";
import { reachingNow, saying } from "../../dom/keyboard/control-keys.js";
import { repaint } from "../../dom/repaint.js";
import { landGlides } from "../../dom/scrolling.js";
import { hearScrollsAround } from "../../dom/arrivals.js";
import { counted, labelWords } from "../../lib/words.js";
import { closestAcross, drawn } from "../../lib/shadow-tree.js";
import { leavesOffered } from "../../host/live-leaves.js";
import { scrollToElement } from "../../features/anchor-travel.js";
import {
  type createNavigation,
  placeThreadEdge,
  readingStepAt,
} from "../navigation.js";
import type { createFloatingPanel } from "../floating-panel.js";

// The eye's copy of the go-to map. The layer is aria-hidden because the live region and
// Tab walk provide the same map without asking a screen reader to traverse paint chrome.
export const goToHintLayer = el("div", "lf-ui lf-key-chips lf-go-to-hints");
goToHintLayer.setAttribute("aria-hidden", "true");
// The page's jumps to its top and bottom, which stand only while the sequence does
// (`standPageJumps`). Boot places them before the hint layer, so the chips naming them
// can anchor to them.
export const goToJumps = el("div", "lf-ui lf-go-to-jumps");

// Construct the command vocabulary once; boot mounts the viewport listeners after
// the chrome is attached. Panel, margin, and scroll effects enter as capabilities.
type TargetMember = {
  kind: string;
  member: Element;
  go: () => unknown;
  exposure: "self" | "across";
  presses: boolean;
};

// `words` names one target it keeps and many, as `counted` takes them (lib/words.js).
type TargetFilter = {
  id: string;
  key: string;
  words: [string, string];
  matches: (target: TargetMember) => boolean;
};

type NamedKey = {
  code: string;
  binding?: string;
  presses?: boolean;
};

type Placed = {
  rect: { top: number; left: number };
  order: number;
};

type GoToOptions = {
  doors: Pick<
    ReturnType<typeof createFloatingPanel>["doors"],
    "threads" | "queue" | "agent" | "leaves"
  >;
  heldByStance: (element: Element) => boolean;
  openPageMap: () => unknown;
  directDestinations: () => readonly Command[];
  marginEntries: {
    visibleMarginEntries: () => HTMLElement[];
    activateMarginEntry: (element: HTMLElement) => unknown;
    marginEntryKind: (element: Element) => string | null;
  } | null;
  stepReading: ReturnType<typeof createNavigation>["stepReading"];
};

export function createGoToSequence({
  doors,
  heldByStance,
  openPageMap,
  directDestinations,
  marginEntries,
  stepReading,
}: GoToOptions) {
  // ---------- the g sequence: visible targets ----------
  // These queries declare which actions join the generated namespace, read across the
  // whole document: the page's own, the apparatus a widget generated, as lf-toc's map of
  // links is, and Leaf's chrome over the page, as a link in an agent's message or the
  // floating panel's tabs and Close are. What the user can't see or press stays out of
  // the map by the visibility and exposure tests every member passes
  // (`visibleCandidates`), so a surface Leaf keeps closed or covered adds no hint. So
  // does the part of the panel's row Go-to holds while it stands, its ✕ and the field's
  // Close (`heldByStance`), which would only end Go-to, as Escape does.
  const links = (): HTMLAnchorElement[] => pageQueryAll<HTMLAnchorElement>("a[href]");
  // The tabs rather than their panels: the visible choice is what wears the hint and
  // what the user is on afterwards. `role=tab` is the platform vocabulary, so an
  // authored tab pattern and lf-tabs take the same route without naming a widget family.
  const tabs = (): HTMLElement[] => pageQueryAll<HTMLElement>('[role="tab"]');
  // The summaries rather than the boxes they head: a summary is what the user is on,
  // what a chip sits beside, and the only part of a disclosure the platform gives a key to —
  // so a <details> whose author wrote no summary has no visible target here. Every
  // disclosure and not the shut ones, for the reason above: a list counting what is shut
  // means a different section the moment one of them opens.
  const disclosures = (): HTMLElement[] =>
    pageQueryAll<HTMLElement>("details > summary");
  // The ages an author wrote in the page's own content: the `lf-age` elements in the
  // page outside what a widget wrote, which is words a module marks as its own
  // (`generatedOver`) and the body of a widget that draws all its content
  // (dom/widget-elements.js, `drawnByWidget`). An age takes no focus, so in Safari, which
  // has no caret browsing, this is the keyboard's way to when it was. A row the panel
  // or an activity list draws says its age's time in its own preview instead
  // (panel/threads-controller.js, `ageLine`), so a list of rows adds no hints, and so does a
  // message's head. Arriving stands in for Tab (`step`), so the age previews its clock
  // time at once, which is what the user went there for.
  const pageAges = (): Element[] =>
    pageQueryAll("lf-age").filter(
      (age) => inPage(age) && !generatedOver(age, null) && !drawnByWidget(age),
    );
  // Controls across the page, widgets and Leaf chrome share the canonical native/ARIA
  // press vocabulary (`DIRECT_PRESSES`) beside declared `PRESSABLE` hosts, excluding text
  // fields (owned by `Field`, so read-only text boxes never fall through here) and gutter
  // line buttons (which stand for diff lines owned by the target picker, control-faces.js).
  const gutterClass = actionClass("gutter");
  const controls = (): HTMLElement[] =>
    pageQueryAll(`${DIRECT_PRESSES}, ${PRESSABLE}, ${MEDIA_ZOOM_IMAGE}`).filter(
      (control): control is HTMLElement =>
        control instanceof HTMLElement &&
        !control.classList.contains(gutterClass) &&
        !typesText(control),
    );
  // Editable text fields — thread reply boxes, composers, search fields and authored
  // inputs — read from the canonical `typesText` contract, excluding nested
  // contenteditable descendants and read-only fields, so Go-to can land the caret
  // directly in a reply or filter box. A wired Leaf field temporarily closed by a
  // stance (`takesNoWords`, such as the floating panel's comment or reply box while
  // Go-to stands) stays in the map because taking it leaves the stance and opens it.
  const FIELD_SELECTOR =
    `${TEXT_BOX}, input, ` +
    '[contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"]';
  const editableField = (field: Element): field is HTMLElement =>
    field instanceof HTMLElement &&
    typesText(field) &&
    !(field.isContentEditable && field.parentElement?.isContentEditable) &&
    (!("readOnly" in field && field.readOnly) || takesNoWords(readAtom, field)) &&
    !field.hasAttribute("readonly") &&
    field.getAttribute("aria-readonly") !== "true";
  const fields = (): HTMLElement[] =>
    pageQueryAll(FIELD_SELECTOR).filter(editableField);

  // A link keeps the platform activation that its author wrote. Fragment travel owns
  // arrival for every activation route; the sequence only names the new tab a link's
  // `target` opens. A cancelled click has replaced that navigation step with one of its
  // own.
  function followLink(link: HTMLAnchorElement) {
    const activation = { prevented: false };
    link.addEventListener(
      "click",
      (event) => (activation.prevented = event.defaultPrevented),
      {
        capture: true,
        once: true,
      },
    );
    link.click();
    if (activation.prevented) return;
    if (link.target === "_blank") {
      const name =
        link.getAttribute("aria-label")?.trim() || addressableSays(link) || "Link";
      announce(`Opened ${name} in a new tab`);
    }
  }

  // One-off direct travel is one vocabulary too. The mnemonic completes the navigation step or closes
  // the named panel already open, and every destination owns the liveness, landing, and
  // close that make its surface useful rather than leaving the dispatcher to know which
  // furniture it enters. Other owners' destinations rank ahead of the fixed doors, so a
  // narrow line keeps the step a notice just named, such as Resume writing.
  const destinations: Command[] = [
    ...directDestinations(),
    {
      id: "navigation.panel.threads",
      keys: ["Shift+t"],
      title: (get) => (doors.threads.shows(get) ? "close Threads" : "Threads"),
      run: () => doors.threads.press(),
      opens: () => doors.threads.scope,
      when: () => true,
    },
    {
      id: "navigation.panel.queue",
      keys: ["Shift+m"],
      // Its door is On Me's, so where the On view shows the agent's list it turns to
      // the user's rather than closing.
      title: (get) => (doors.queue.shows(get) ? "close On Me" : "On Me"),
      run: () => doors.queue.press(),
      opens: () => doors.queue.scope,
      when: () => true,
    },
    {
      id: "navigation.panel.agent",
      keys: ["Shift+a"],
      // On Me's door turned the other way: A for the agent, whatever its name.
      title: (get) =>
        doors.agent.shows(get)
          ? `close ${doors.agent.name(get)}`
          : doors.agent.name(get),
      run: () => doors.agent.press(),
      opens: () => doors.agent.scope,
      when: () => true,
    },
    {
      id: "navigation.panel.leaves",
      keys: ["Shift+l"],
      title: (get) => (doors.leaves.shows(get) ? "close All pages" : "All pages"),
      run: () => doors.leaves.press(),
      opens: () => doors.leaves.scope,
      when: (get) => doors.leaves.shows(get) || leavesOffered(get),
    },
    {
      id: "navigation.page-map",
      keys: ["Shift+p"],
      title: "Page Map dialog",
      run: () => openPageMap(),
      when: () => true,
    },
  ];
  // A press hint is an activation and an arrival. Reveal first so a nested control can open
  // the panel that holds it, then focus and use its native activation: `<select>` opens
  // its picker, range/slider/media controls focus for their own keyboard step, and every
  // other press runs its click path so pointer and keyboard remain one behavior.
  const FOCUS_ONLY_CONTROLS =
    'audio[controls], video[controls], [role="slider"], [role="spinbutton"], [role="separator"]';
  function press(control: HTMLElement) {
    scrollToElement(control, undefined, "nearest");
    focusDestination(control, "press");
    if (control instanceof HTMLSelectElement) {
      try {
        control.showPicker?.();
      } catch {
        // Focus still lands on the select so Space or Arrow keys open it.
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
  function enterField(field: HTMLElement) {
    const id = field.getAttribute("data-lf-command");
    const destination = id && destinations.find((row) => row.id === id);
    if (destination && live(readAtom, destination)) {
      commandRun(destination, bindings(readAtom, destination)[0])?.();
      return;
    }
    syncInput(field);
    scrollToElement(field, undefined, "nearest");
    focusDestination(field, "press");
    beginReplyAt(field);
  }

  // `g g` and `g G` take the box the user reads to its edges, and the page shows each
  // where it goes: a jump at that box's corner, as a thread's jumps over its messages
  // stand in its box (records/thread/thread-card.js, `#jumps`), wearing its key as its
  // chip (`namedKey`). A jump stands while the sequence does, on a box of the page's
  // own, and only where its step would move that box, as a thread's shows only while
  // messages stand past its edge. In Leaf's own surfaces, as a thread's view, the
  // surface's own jumps stand there already, and the one whose box the step moves wears
  // the key in place of a generated letter. A press on one does what its key does
  // and keeps focus where it was. A pointer press is an act like any other, so it ends
  // the region the reading keys chose (readings/reading-regions.ts,
  // `chooseReadingRegion`), and where that region stood beside a page that scrolls, the
  // press may take another box than the one the jump stood at. That rare path keeps the
  // press to the key's one route. Rejected: a press stepping the box the jump stood at,
  // which needed care of its own where that box had since stopped scrolling, and
  // skipped the region choice the key records.
  const PAGE_EDGES = [
    { id: "navigation.page.top", binding: "g", amount: -Infinity, action: "top" },
    {
      id: "navigation.page.bottom",
      binding: "Shift+g",
      amount: Infinity,
      action: "bottom",
    },
  ];
  const goToEdge = (edge: (typeof PAGE_EDGES)[number]) => {
    setGoToSequence(false); // before the travel, so the arrival's own scrolling paints nothing
    stepReading(edge.amount, "page");
  };
  // The step each edge's key would take, read as the scene is (`standPageJumps`).
  let edgeSteps: Map<
    (typeof PAGE_EDGES)[number],
    ReturnType<typeof readingStepAt> | null
  > = new Map();
  const pageJumps = PAGE_EDGES.map((edge) => {
    const jump = offerAction("mark", "lf-page-jump", undefined, {
      action: edge.action,
    });
    jump.dataset.lfBar = "";
    jump.dataset.lfCommand = edge.id;
    jump.dataset.lfJump = edge.amount < 0 ? "start" : "end";
    jump.hidden = true;
    jump.addEventListener("mousedown", (event) => event.preventDefault());
    // A press runs the edge's command as a press on any command's button does: under
    // no key, and without the confirmation that answers the key (`confirmKey`).
    jump.addEventListener("click", () => {
      const row = GO_TO_SCOPE.rows.find(({ id }) => id === "navigation.page.edge");
      const route =
        row && commandRoutes(readAtom, row).find(({ id }) => id === edge.id);
      if (row && route)
        invoke({ id: edge.id, row, entry: { route } }, () => goToEdge(edge));
    });
    goToJumps.append(jump);
    return { edge, jump };
  });
  // Stands each jump at its corner of what the window shows of the box its step would
  // move, in the room the chrome leaves in the jump's column, as the writing beacon
  // stands (annotations/annotation-overlay/writing-beacon.js): one margin in from each
  // edge, the top's below the head room and any sticky header the page declares
  // (`--lf-top-covered`) and the bottom's above the device's safe area, so the bottom's
  // sits over the floating panel only where the panel covers that column. A jump stands
  // only where that room holds it, margin included. Hides the rest. Read with the scene
  // the sequence maps (`visibleCandidates`), so a scroll or a resize under the sequence
  // moves them as it moves the chips.
  function standPageJumps() {
    const view = layoutWindow();
    edgeSteps = new Map(
      PAGE_EDGES.map((edge) => [
        edge,
        armed.peek() ? readingStepAt(edge.amount) : null,
      ]),
    );
    for (const { edge, jump } of pageJumps) {
      const step = edgeSteps.get(edge);
      const room = step && !inChrome(step.box) && jumpRoom(jump, step.shown);
      jump.toggleAttribute("hidden", !room);
      if (!room) continue;
      jump.style.right = layoutPx(view.right - room.right);
      if (edge.amount < 0)
        jump.style.top = `max(var(--lf-top-covered), ${layoutPx(room.top)})`;
      else
        jump.style.bottom = `max(var(--lf-safe-bottom), ${layoutPx(view.bottom - room.bottom)})`;
    }
  }
  // The room `jump` has at the corners of `shown`, or null where it can't hold the jump.
  function jumpRoom(
    jump: HTMLElement,
    shown: NonNullable<ReturnType<typeof readingStepAt>>["shown"],
  ) {
    const style = getComputedStyle(jump);
    const reach =
      parseFloat(style.width) +
      parseFloat(style.marginLeft) +
      parseFloat(style.marginRight);
    const room = shownWindow({
      within: shown,
      across: { left: shown.right - reach, right: shown.right },
    });
    return room.height >= reach ? room : null;
  }

  const MARGIN_TARGET_KIND = "Margin entry";
  const EDGE_TARGET_KIND = "Page edge";
  const PRESSING: Set<unknown> = new Set([press, followLink, enterField]);
  /* Each declaration binds native activation to its actual selected element before
   * heterogeneous target families join the shared map. A member `presses` where taking
   * it activates or enters it (a control, link, tab, or field), so a page key that
   * reaches it can be its code (`namedKey`); a fold taken is only revealed and focused,
   * and an age focused. */
  const targetKind = <E extends Element>(
    kind: string,
    list: () => E[],
    go: (element: E) => unknown,
    exposure: "self" | "across" = "across",
  ) => ({
    list: (): TargetMember[] =>
      list().map((member) => ({
        kind,
        member,
        go: () => go(member),
        exposure,
        presses: PRESSING.has(go),
      })),
  });
  const TARGET_KINDS = [
    targetKind(
      EDGE_TARGET_KIND,
      () => pageJumps.flatMap(({ jump }) => (jump.hidden ? [] : [jump])),
      // Taking a target has put the sequence away already (`take`).
      (jump) => {
        const edge = pageJumps.find((one) => one.jump === jump)?.edge;
        if (edge) stepReading(edge.amount, "page");
      },
    ),
    ...(marginEntries
      ? [
          targetKind(
            MARGIN_TARGET_KIND,
            marginEntries.visibleMarginEntries,
            marginEntries.activateMarginEntry,
            "self",
          ),
        ]
      : []),
    targetKind("Tab", tabs, press),
    targetKind("Link", links, followLink),
    targetKind("Fold", disclosures, (summary) => {
      scrollToElement(summary.parentElement, undefined, "nearest");
      focusDestination(summary, "move");
    }),
    targetKind("Field", fields, enterField),
    targetKind("Control", controls, press),
    targetKind("Time", pageAges, (age) => focusDestination(age, "step")),
  ];
  const TARGET_FILTERS: TargetFilter[] = [
    {
      id: "margin-entries",
      key: "m",
      words: ["margin entry", "margin entries"],
      matches: ({ kind }) => kind === MARGIN_TARGET_KIND,
    },
    {
      id: "threads",
      key: "t",
      words: ["thread", "threads"],
      matches: ({ kind, member }) =>
        kind === MARGIN_TARGET_KIND &&
        marginEntries?.marginEntryKind(member) === "comment",
    },
    {
      id: "hyperlinks",
      key: "h",
      words: ["hyperlink", "hyperlinks"],
      matches: ({ kind }) => kind === "Link",
    },
    {
      id: "folds",
      key: "f",
      words: ["fold", "folds"],
      matches: ({ kind }) => kind === "Fold",
    },
  ];
  const THREAD_EDGE_KEYS = ["k", "j"];
  const PAGE_RETURN_KEYS = ["p"];
  const PAGE_EDGE_KEYS = PAGE_EDGES.map(({ binding }) => binding);
  const FILTER_KEYS = TARGET_FILTERS.map(({ key }) => key);
  const STRUCTURAL_KEYS = new Set(
    [
      ...THREAD_EDGE_KEYS,
      ...PAGE_RETURN_KEYS,
      ...PAGE_EDGE_KEYS,
      ...FILTER_KEYS,
      ...directDestinations().flatMap((row) => bindings(readAtom, row)),
    ].filter((key) => /^[a-z]$/.test(key)),
  );
  const GO_TO_HINT_KEYS = HINT_KEYS.filter((key) => !STRUCTURAL_KEYS.has(key));
  // The page keys targets have worn as their codes since the sequence armed
  // (`namedKey`), which the map answers beside its letters (`navigation.target`). Until
  // the map is read none is (hints.js, `arm`); a key typed sooner enters `onGoToMiss`,
  // which reads the map synchronously (`hints.ready`) so a fast page-keyed press still
  // takes its target before reporting a miss.
  const pageCodes = createStateAtom<readonly string[]>([], {
    equals: (a, b) => a.length === b.length && a.every((code, at) => code === b[at]),
  });
  // The keys that reach the page's controls and commands from where the user stood as
  // they pressed `g`, read before the sequence takes the keyboard; null while it rests.
  let pageKeys: ReturnType<typeof reachingNow> | null = null;
  // Whether a target may wear `binding`, a page key that reaches it: a key a chip
  // spells as one keycap, which the map answers as it answers a code's letter, and
  // which no row of the sequence's own declares, the map's apart.
  const wearable = (binding: string) =>
    [...spell(binding)].length === 1 &&
    !(goRows ??= build()).some(
      (row) =>
        row.id !== "navigation.target" && bindings(readAtom, row).includes(binding),
    );

  const visibleWords = (member: Element) =>
    member instanceof HTMLElement ? labelWords(member.innerText) : "";
  const waLabelWords = (member: Element) =>
    "label" in member && typeof member.label === "string" ? member.label.trim() : "";
  const placeholderWords = (member: Element) =>
    member.getAttribute("placeholder")?.trim() || "";
  /* Anchor a field's Go-to chip at the start of its text area inside its padding and
   * border, so a chip centered on `at` stays inside the field and its surrounding card
   * regardless of whether the field is empty, drafted, or a closed shadow component. */
  const fieldAnchor = (
    member: Element,
    rect: { left: number; top: number; right: number; bottom: number },
  ) => {
    const inner = member.shadowRoot?.querySelector("input, textarea") ?? member;
    const style = getComputedStyle(inner);
    const box = inner === member ? rect : inner.getBoundingClientRect();
    const padLeft =
      (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.borderLeftWidth) || 0);
    const padTop =
      (parseFloat(style.paddingTop) || 0) + (parseFloat(style.borderTopWidth) || 0);
    return {
      left: Math.min(rect.right, Math.max(rect.left, box.left + padLeft)),
      top: Math.min(rect.bottom, Math.max(rect.top, box.top + padTop)),
    };
  };
  const nativeInputWords = (member: Element) => {
    if (!(member instanceof HTMLInputElement)) return "";
    if (member.type === "image") return member.alt.trim();
    if (member.type === "button" || member.type === "submit" || member.type === "reset")
      return member.value.trim();
    return "";
  };
  // What the walk says a target is (`describe`): the label its author or the platform
  // gives it, else its words, else its kind. Read as the walk reaches the target rather
  // than as the map is read, since reading words can walk the passage a target stands
  // in, and the map is read on every press of `g`.
  const saysOf = ({ member, kind }: { member: Element; kind: string }) =>
    member.getAttribute("aria-label")?.trim() ||
    labelText(member) ||
    waLabelWords(member) ||
    nativeInputWords(member) ||
    addressableSays(member) ||
    placeholderWords(member) ||
    visibleWords(member) ||
    kind;

  function visibleCandidates() {
    standPageJumps();
    const placement = keyBadgePlacement();
    const view = layoutWindow();
    const seen: Set<Element> = new Set();
    const found = [];
    for (const [order, entry] of TARGET_KINDS.entries())
      for (const candidate of entry.list()) {
        const { member } = candidate;
        // A role=tab anchor or link is one activation surface, not two: TARGET_KINDS
        // orders the more specific meaning first, so skip already-claimed or detached
        // elements before paying for layout or visibility checks.
        if (seen.has(member) || !member.isConnected) continue;
        // A member drawn in a shadow tree, as a link slotted into a page's own
        // component is, moves with that tree's scrollers, whose scroll events stay in
        // the tree. The trees of every member are heard, members out of view included,
        // so a scroll in one that brings a member into view or takes one out reads the
        // map again once it settles (readings/key-badges/hints.js, `mount`).
        hearScrollsAround(member);
        // A member whose box shares no pixel with the window is unseen, as `badgeBox`
        // would find, and reading its box costs less than any test below, each of which
        // reads its ancestors or the rendered stack: so those tests run for what the
        // window shows, not for every member of the page. Its box is read at once rather
        // than from an observer, which answers a frame late for a member shown in this
        // very reading, as a page jump standing again here is. A member in content the
        // browser skips, as in a closed tab, is unseen too, and is asked first, since
        // reading its box would make the browser lay out what it skips
        // (lib/shadow-tree.js, `drawn`).
        if (!drawn(member) || !overlaps(member.getBoundingClientRect(), view)) continue;
        // A transparent control is unseen, though it takes the pointer, as a message's
        // controls do until the pointer or focus is on the message, unless it delegates
        // its visual box to a visible `--lf-focus-box` face (as `.lf-fp-chooser > select`
        // sits invisibly over the panel's Arrange icon).
        const opaque = member.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        });
        const face = opaque
          ? member
          : member.checkVisibility({ visibilityProperty: true })
            ? focusBox(member)
            : null;
        const unavailable =
          !(
            opaque ||
            face?.checkVisibility({
              opacityProperty: true,
              visibilityProperty: true,
            })
          ) ||
          member.matches(":disabled") ||
          member.getAttribute("aria-disabled") === "true" ||
          closestAcross(member, "[inert]") ||
          heldByStance(member);
        if (unavailable) continue;
        const rect = placement.badgeBox(member);
        if (!rect || !placement.exposes(member, rect, candidate.exposure)) continue;
        // A chip hangs off the corner of what its target draws in that box, its words or
        // glyph, rather than the box's, which can begin in padding nearer a neighbour's.
        // Editable fields anchor uniformly at their text-area start corner inside their
        // padding, so empty, drafted, and shadow fields stay inside their frame.
        const { left, top } =
          candidate.kind === "Field"
            ? fieldAnchor(member, rect)
            : (drawnBox(face ?? member, rect) ?? rect);
        // The chip hangs off this corner, so the user must see it too: a cover can leave a
        // wide member's middle in view and hide where its words and chip stand. Asked a
        // step in, inside a round member's shape, no more than 8px so a tall field is
        // asked near its corner.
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
        if (!placement.exposes(member, corner, candidate.exposure)) continue;
        seen.add(member);
        const named = namedKey(member, candidate.presses);
        found.push({ ...candidate, order, rect, at: { left, top }, named });
      }
    const screenOrder = (left: Placed, right: Placed) =>
      left.rect.top - right.rect.top ||
      left.rect.left - right.rect.left ||
      left.order - right.order;
    found.sort(screenOrder);
    // One target wears each page key's chip, so each code names one target: the control
    // the key presses before one naming its command, else the first in screen order.
    const wearer: Map<string, (typeof found)[number]> = new Map();
    for (const one of found) {
      const code = one.named?.binding && one.named.code;
      const held = code && wearer.get(code);
      if (code && (!held || (one.named?.presses && !held.named?.presses)))
        wearer.set(code, one);
    }
    const worn = found.map((one) =>
      one.named?.binding && wearer.get(one.named.code) !== one
        ? { ...one, named: null }
        : one,
    );
    const lettersLeft = (scene: { named: { code: string } | null }[]) =>
      GO_TO_HINT_KEYS.filter((key) => !scene.some(({ named }) => named?.code === key));
    // A code grows from two letters at least (`codedHints`): where the page's keys would
    // leave fewer, its letters are the map's again.
    const scene =
      lettersLeft(worn).length < 2
        ? worn.map((one) =>
            one.named?.binding && GO_TO_HINT_KEYS.includes(one.named.code)
              ? { ...one, named: null }
              : one,
          )
        : worn;
    // A key stays claimed until the sequence rests, so one whose target the scene has
    // since lost reports the miss, as a retired letter does.
    pageCodes.set([
      ...new Set([
        ...pageCodes.peek(),
        ...scene.flatMap(({ named }) => named?.binding ?? []),
      ]),
    ]);
    return [
      ...codedHints(
        scene.filter(({ named }) => named === null),
        lettersLeft(scene).join(""),
      ),
      ...scene.flatMap((one) => (one.named ? [{ ...one, code: one.named.code }] : [])),
    ].sort(screenOrder);
  }
  // The key a target answers to, as its chip spells it, or null: the named destination or
  // page edge it runs, which its own row answers; else, for a target whose taking
  // activates or enters it (`pressed`, including fields), the page's first key that
  // reaches it (`wearable`), with that key's `binding`, which the map answers
  // (`pageCodes`), and whether a row names the target its `control` (`presses`) rather
  // than the target naming the key's command (`data-lf-command`). Each is
  // read from what stood before the sequence took the keyboard, rather than from the keys
  // reachable now, which a typed letter or a filter stands down, so reading the map again
  // mid-route recodes nothing. A destination's key is a capital or one the generated
  // alphabet leaves out, and a page's letter leaves it (`visibleCandidates`), so no
  // generated code begins with one.
  function namedKey(member: Element, pressed: boolean): NamedKey | null {
    const id = member.getAttribute("data-lf-command");
    const edge = PAGE_EDGES.find((one) => one.id === id) ?? edgeJumpedNow(member);
    if (edge) return { code: spell(edge.binding) };
    const destination = id && destinations.find((row) => row.id === id);
    if (destination) {
      const [own] = live(readAtom, destination) ? bindings(readAtom, destination) : [];
      return own === undefined ? null : { code: spell(own) };
    }
    if (!pressed) return null;
    const pressing = pageKeys?.controls.get(member) ?? [];
    const binding = [...pressing, ...((id && pageKeys?.commands.get(id)) || [])].find(
      wearable,
    );
    return binding === undefined
      ? null
      : { code: spell(binding), binding, presses: pressing.includes(binding) };
  }
  // The page edge whose key now moves the box a jump moves (`data-lf-jump`), the body of
  // the reading region it stands in, as a thread's jumps move its messages, which the
  // key moves once the user is in that thread; or undefined, where the jump wears a
  // generated letter.
  function edgeJumpedNow(member: Element) {
    const to = member.getAttribute("data-lf-jump");
    const edge = to && PAGE_EDGES.find((one) => one.amount < 0 === (to === "start"));
    const box = edge && readingRegionFor(member)?.body;
    return box && edgeSteps.get(edge)?.box === box ? edge : undefined;
  }

  // Every complete route starts with the same stable prefix. A partial generated hint is
  // added to the live sequence so the chips can paint how far it has advanced.
  const sequencePrefix = (get: AtomRead) => [labelOf(get, OPEN_GO_TO)].filter(Boolean);
  const sequenceKeys = (get: AtomRead) => [
    ...sequencePrefix(get),
    ...filterKeys(get),
    ...hints.prefix(get),
  ];
  // Each candidate's chip keeps its seat from one paint to the next by an opaque number
  // for its member.
  const hintRenderKey = objectIds();
  // A chip names its target's kind, and the margin entry or the element it stands for,
  // which readers of the map find it by.
  const goToChip = (
    candidate: ReturnType<typeof visibleCandidates>[number],
  ): ChipFace => {
    const marginEntryKey = candidate.member.getAttribute("data-lf-margin-entry-key");
    const targetId =
      closestAcross(candidate.member, "[data-lf-margin-for]")?.getAttribute(
        "data-lf-margin-for",
      ) ||
      candidate.member.id ||
      candidate.member.getAttribute("data-lf-margin-for") ||
      candidate.member.getAttribute("aria-controls");
    return {
      key: hintRenderKey(candidate.member),
      className: "lf-go-to-hint",
      marks: {
        "data-lf-go-to-kind": candidate.kind,
        ...(marginEntryKey ? { "data-lf-go-to-margin-entry": marginEntryKey } : {}),
        ...(targetId ? { "data-lf-go-to-target": targetId } : {}),
      },
    };
  };

  // The armed window owns every key wherever focus sits. The shared hint session holds
  // the map, the typed prefix, the audible walk, and the scroll freeze; this owner holds
  // only which kind filter the user has asked for.
  // Whether the sequence is armed, which its scope's `at` and its rows' `when` read
  // through `get`, so the keys follow it as it arms and rests.
  const armed = createStateAtom(false);
  // The kind filter the user has asked for, which the sequence's rows and words read
  // through `get`, as they read the letters typed (hints.js, `prefix`).
  const targetFilter = createStateAtom<TargetFilter | null>(null);
  const filterKeys = (get: AtomRead) => {
    const filter = get(targetFilter.atom);
    return filter ? [filter.key] : [];
  };

  // A generated label over an inline link must not become a span the passage walk then
  // has to understand, so the chips are chrome and the scene is read rather than marked.
  const hintOptions: HintSessionOptions<ReturnType<typeof visibleCandidates>[number]> =
    {
      layer: goToHintLayer,
      read: visibleCandidates,
      kept: (candidate) => targetFilter.peek()?.matches(candidate) ?? true,
      identity: (candidate) => candidate.member,
      layout: (candidates) =>
        candidates.map((candidate) => ({
          candidate,
          face: goToChip(candidate),
          target: candidate.rect,
          // A jump's chip stands beside it, where a corner chip would hide its symbol.
          placement: candidate.member.hasAttribute("data-lf-jump")
            ? "before"
            : "corner",
          left: candidate.at.left,
          top: candidate.at.top,
        })),
      take: (candidate) => {
        setGoToSequence(false);
        candidate.go();
      },
      onMiss: (key) => bounceMiss([...sequenceKeys(readAtom), key]),
      words: {
        describe: (candidate) => `${candidate.kind}, ${saysOf(candidate)}`,
        all: "All go-to hints.",
      },
    };
  const hints = createHintSession(hintOptions);
  // Highlight only a hint chip that was already visibly standing on screen.
  const confirmKey = (binding: string) => {
    hints.confirm(spell(binding));
  };

  function setGoToSequence(on: boolean) {
    // The map waits for a still scene, so the glides under way land at once, where the
    // map typed after them would read the page (dom/scrolling.js, `landGlides`); stopped
    // where they stood, `g` pressed as `t` set off left the page short of the thread.
    if (on) landGlides();
    if (on && !armed.peek()) pageKeys = reachingNow();
    armed.set(on);
    document.body.toggleAttribute(PAGE_PAINT_ATTRIBUTE.goto, on);
    targetFilter.set(null);
    // The page's jumps stand as the sequence arms and go as it rests, so the map read
    // for a key before the scene is drawn (hints.js, `arm`) moves none: a key that read
    // and took a target in one press would stand a jump and put it away again.
    standPageJumps();
    if (!on) {
      pageKeys = null;
      pageCodes.set([]);
      hints.disarm();
      return repaint();
    }
    // The chips are the eye's copy; the sequence itself is spoken, or the context change is silent
    // to exactly the user who cannot see them.
    hints.arm((found) =>
      announce(
        () =>
          `Go to — ${found.length ? `${counted(found.length, "visible target")}.` : "No visible targets."} ${saying(GO_TO_SCOPE.rows)}`,
      ),
    );
    repaint();
  }

  // Whether the page holds a target of some kind, read from its nodes, which move as a
  // change to the document is presented (`documentChangesAtom`).
  const targetCapability = (get: AtomRead) => {
    get(documentChangesAtom);
    return TARGET_KINDS.some((entry) => entry.list().length > 0);
  };
  const atGoToTargets = (get: AtomRead) =>
    !get(targetFilter.atom) && !hints.prefix(get);
  // Whether Escape has a letter or a filter to take back before it closes the sequence.
  const stepsBack = (get: AtomRead) => !atGoToTargets(get);

  function filterTargets(binding: string) {
    const chosen = TARGET_FILTERS.find(({ key }) => key === binding);
    if (!chosen) return;
    targetFilter.set(chosen);
    // The narrowed hints show the eye what the filter found, so a listener alone is
    // told; with none, the field says so while the filter stands (`goToStatus`).
    const found = hints.narrow();
    announce(
      found.length
        ? () =>
            `${counted(found.length, ...visible(chosen))}. ${saying(GO_TO_SCOPE.rows)}`
        : `No visible ${chosen.words[1]}`,
    );
  }
  const visible = ({ words: [one, many] }: TargetFilter): [string, string] => [
    `visible ${one}`,
    `visible ${many}`,
  ];

  // Hint chips show the eye that the sequence waits for a key. Where none shows, the
  // page's targets or a filter's being out of view, the field says so for as long as
  // the sequence waits, which is useful state, not a four-second event; without it the
  // next key would go to Go-to with nothing on screen saying so. Whether the map holds a
  // member is the hint session's answer from the reading it already holds, which keeps
  // the shortcut repaint out of the expensive visibility and hit-test pass; until the
  // map is read the answer is that it may (`offered`), so the field says nothing yet.
  function goToStatus() {
    if (!armed.peek() || hints.offered()) return null;
    return `No visible ${targetFilter.peek()?.words[1] ?? "targets"}`;
  }

  // The sequence is one scope: generated visible targets, named global destinations, structural
  // placements, and its own way out. Structural and named rows stand only before a hint
  // prefix; once a generated route has begun, only valid continuations, audible browsing,
  // activation, and backing remain.
  let goRows: Command[] | null = null;
  const GO_TO_SCOPE: Scope = {
    title: "Go to",
    says: (get) => {
      const filter = get(targetFilter.atom);
      return filter ? `Go to · ${filter.words[1]}` : "Go to";
    },
    escape: "inner",
    root: () => document,
    reach: "with g armed",
    sequence: sequenceKeys,
    liveInCommandReference: true,
    at: (get) => get(armed.atom),
    claims: allButCommandReference,
    onMiss: onGoToMiss,
    // Built on first use, after composition supplied the other owners' destination rows.
    // The door whose scope (`opens`) stands leads them all: its press closes what the
    // user stands beside, and a line too narrow for every door keeps that one.
    get rows() {
      goRows ??= build();
      const open = goRows.filter((row) => row.opens?.()?.at?.(readAtom));
      return open.length
        ? [...open, ...goRows.filter((row) => !open.includes(row))]
        : goRows;
    },
  };

  function build(): Command[] {
    return [
      {
        id: "navigation.thread.edge",
        touch: false,
        // A focused thread is one place, so its two placements complete the sequence
        // without naming a list or taking a digit. This is the thread-local counterpart
        // to the page edges below: k/j place the card inside its panel rather than moving
        // the document to the passage the card is about. It leads while live, after
        // only the door to the open surface, because it is the one offer specific to
        // where the user is; list members wear their Go-to hints directly when the
        // sequence starts.
        keys: THREAD_EDGE_KEYS,
        routes: [
          {
            id: "navigation.thread.top",
            binding: "k",
            title: "Put the focused thread at the top of its list",
          },
          {
            id: "navigation.thread.bottom",
            binding: "j",
            title: "Put the focused thread at the bottom of its list",
          },
        ],
        title: "thread top / bottom",
        travels: true,
        when: (get) => atGoToTargets(get) && Boolean(focusedThreadTarget(get)),
        runKey: (binding) => {
          const thread = focusedThreadTarget(readAtom);
          setGoToSequence(false);
          placeThreadEdge(thread, binding === "k" ? "start" : "end");
        },
      },
      {
        id: "navigation.page.focus",
        touch: false,
        // This changes focus without unwinding an open surface.
        keys: PAGE_RETURN_KEYS,
        title: "page",
        when: atGoToTargets,
        runKey: () => {
          setGoToSequence(false);
          letGo();
        },
      },
      {
        id: "navigation.target",
        touch: false,
        runFromCommandReference: false,
        // Every letter of the scene's alphabet is claimed while the map stands. If a
        // scene refresh retired a remembered route, that old letter must report the miss
        // rather than falling through to an unrelated page shortcut such as `d`. A
        // page key a target wears is answered as its code, spelled as its chip spells it,
        // and a hidden one reports the miss too.
        keys: (get) => [
          ...new Set([
            ...(hints.prefix(get) ? HINT_KEYS : GO_TO_HINT_KEYS),
            ...get(pageCodes.atom),
          ]),
        ],
        label: "letters",
        sequenceSteps: (get) => {
          const typed = hints.prefix(get);
          return [...filterKeys(get), ...(typed ? [...typed, "…"] : ["letters"])];
        },
        completeSequenceSteps: (get) => [...filterKeys(get), "letters"],
        title: "visible target",
        travels: true,
        // Once armed, keep the alphabet claimed even when a filter has no members. A key
        // then reports the miss inside this sequence rather than falling through to a page
        // command whose letter happened to match it.
        when: (get) => get(armed.atom) || targetCapability(get),
        runKey: (binding: string) => hints.type(spell(binding)),
      },
      {
        id: "navigation.target.filter",
        touch: false,
        keys: FILTER_KEYS,
        routes: TARGET_FILTERS.map(({ id, key, words }) => ({
          id: `navigation.target.filter.${id}`,
          binding: key,
          title: `Show only visible ${words[1]}`,
        })),
        label: FILTER_KEYS.join(" / "),
        sequenceSteps: ["kind"],
        title: "filter by kind",
        when: (get) => atGoToTargets(get) && targetCapability(get),
        runKey: filterTargets,
      },
      ...hints.walkRows({
        id: "navigation.target",
        when: (get) => (get(armed.atom) ? hints.offered(get) : targetCapability(get)),
        choose: {
          title: "go to target",
        },
      }),
      // A destination whose control belongs to another runtime owner joins this one
      // vocabulary as its complete row. The Go-to hint layer contributes only the sequence's
      // progress and cancellation; liveness, words, landing, and return remain with the
      // owner that can keep them true.
      ...destinations.map((destination): Command => {
        const { run, runKey, ...metadata } = destination;
        return {
          ...metadata,
          // A direct destination's finger route is its permanent page command in
          // More. Arming this keyboard sequence doesn't seat another gesture control.
          touch: false,
          when: (get) => atGoToTargets(get) && live(get, destination),
          runKey: (binding) => {
            confirmKey(binding);
            setGoToSequence(false);
            commandRun(destination, binding)?.();
          },
        };
      }),
      {
        id: "navigation.page.edge",
        touch: false,
        keys: PAGE_EDGE_KEYS,
        routes: pageJumps.map(({ edge: { id, binding, action }, jump }) => ({
          id,
          binding,
          title: actionName(action),
          control: jump,
        })),
        title: "top / bottom",
        travels: true,
        when: atGoToTargets,
        // A step no box can outrun stops at the edge of the box that takes it, so an
        // edge moves what `u` and `d` move, chosen and chained the same way.
        runKey: (binding) => {
          const edge = PAGE_EDGES.find((one) => one.binding === binding);
          if (edge) {
            confirmKey(binding);
            goToEdge(edge);
          }
        },
      },
      {
        id: "navigation.go-to.back",
        touch: false,
        keys: ["Escape"],
        sequenceControl: true,
        title: (get) => (hints.prefix(get) ? "back one letter" : "all targets"),
        when: stepsBack,
        run: () => {
          if (hints.backOneLetter()) return;
          targetFilter.set(null);
          hints.narrow();
          announce("All go-to targets.");
        },
      },
      // The stance's way out, live at every step so the panel's Close takes the
      // sequence off from any of them; Escape reaches it once nothing is left to back.
      {
        id: "navigation.go-to.close",
        keys: (get) => (stepsBack(get) ? [] : ["Escape"]),
        sequenceControl: true,
        title: "close Go to",
        exit: true,
        run: () => {
          setGoToSequence(false);
          announce("Go to cancelled");
        },
      },
    ];
  }

  // The way in to the sequence. Its row supplies the same leader every painted Go-to hint uses,
  // so the letter the user presses and the letter the page prints cannot diverge.
  //
  // The page-level row promises the sequence rather than any particular ephemeral hint.
  const OPEN_GO_TO: Command = {
    id: "navigation.go-to.open",
    touch: false,
    keys: ["g"],
    description: "Show hints for targets, panels and page edges",
    title: "go to",
    // The window this press stands up always holds at least the page's edges. Armed
    // over a control that has claimed Escape, one press would have two owners, the
    // control's rung and the sequence's cancel, so the sequence doesn't arm there.
    when: (get) => !claimsEsc(get, focused(get)),
    run: () => setGoToSequence(true),
    opens: () => GO_TO_SCOPE,
  };

  const goToSequenceActive = () => armed.peek();

  function bounceMiss(steps: readonly string[]) {
    setGoToSequence(false);
    hints.reportMiss(steps);
  }

  // Reading the map before checking `pageCodes` lets a fast page-keyed press (`g /`,
  // `g .`, `g 1`) typed before `armingDrawn` still land.
  function onGoToMiss(binding: string) {
    hints.ready();
    const key = spell(binding);
    if (pageCodes.peek().includes(binding)) {
      hints.type(key);
      return;
    }
    bounceMiss([...sequenceKeys(readAtom), key]);
  }

  pageScope("go to", GO_TO_SCOPE);
  pageCommand(OPEN_GO_TO);
  // Every named capability stays invocable by id outside the armed sequence. Native
  // control activation and generated touch controls remain separate from that route:
  // a run-less row delegates to its control without replacing its native default.
  for (const destination of destinations)
    pageCommand({
      ...destination,
      keys: [],
      touch: destination.touch ?? false,
    });

  return {
    goToStatus,
    setGoToSequence,
    paintGoToHints: hints.paint,
    goToSequenceActive,
    mountGoToSequence: hints.mount,
  };
}
