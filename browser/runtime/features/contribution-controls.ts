/* Shared contribution controls. Records carry no browser capabilities; this owner
   keeps the control each surface presents for each entry, so a producer updates one
   registration whichever surface shows it.

   Each surface draws its own control for an entry and registers it while it stands
   (`trackContributionControl`): the margin's rail and the Page Map draw theirs as views,
   and the inline seat beside a target inside a thread message keeps a native control
   (`materializeContributionControls`). A lookup with no surface named takes the margin's,
   then the Page Map's, then the inline seat's. A focus asked for an entry
   (`requestControlFocus`) waits for the control a surface stands for it: the one standing
   once the script that asked has run, or else the next one a surface draws, while the
   user has done nothing since. A user standing on an entry's control when its target moves,
   between the page and a Thread or to another place on the page, follows the entry there:
   the control that goes hands them to the one standing for the entry, and the one that
   comes takes a user the other dropped. Where the target stays, the surface puts a user
   its draw dropped back itself, as a margin row does.
   Each surface puts the user on its controls its own way (`placeOnSurface`), as the
   margin reveals the pin a hidden annotation layer hides.

   A control a widget that asks the user contributes stands for the widget's question, so
   it carries the question's name among its key scopes (state/obligations/source.ts,
   `questionScope`), and the question's digits answer it there as on the widget. */
import { renderedUnder } from "../lib/shadow-tree.js";
import { iconElement, iconSvg, setIcon } from "../lib/icon-paths.js";
import { el } from "../lib/elements.js";
import { move } from "../dom/dom-move.js";
import { setChildren } from "../dom/dom-children.js";
import { progressFace, workflowWord } from "../records/thread/workflow.js";
import { agentAtom } from "../state/semantic-state.js";
import { runtimeAtoms } from "../state/context.js";
import { offerActionElement } from "../lib/controls.js";
import { keeps, keepsText, inlineStyle } from "../lib/keeps.js";
import { currentLocationIn, focusDestination, focused } from "../dom/focus.js";
import { holdCurrentLocation, holdFocus } from "../dom/focus-holds.js";
import { drawn } from "../dom/focus-targets.js";
import { retainUserIntent, type UserIntent } from "../dom/user-intent.js";
import { afterScript } from "../base/rendering.js";
import { inChrome } from "../base/ui-marks.js";
import { readAtom } from "../base/state-atom.js";
import { nativeFocusTarget } from "../dom/focus-targets.js";
import { motionPlays } from "../dom/motion.js";
import { motionTime } from "../lib/motion-timing.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import { ariaKeys, spell } from "../dom/keyboard/bindings.js";
import { declarationFor } from "../state/registry.js";
import { questionScope } from "../state/obligations/source.js";
import { contributionEntry, isContributionEntry } from "../base/contribution-model.js";
import { wordsText } from "../base/voice.js";
import type {
  ContributionEntry,
  EntryInput,
  OwnedEntry,
} from "../base/contribution-model.js";
import type {
  ContributionOffer,
  ContributionSource,
  ContributionSurface,
} from "./contributions.js";
import type { Workflow } from "../../types/domain.js";
import type { Html } from "/vendor/effect-ui.js";

type Entry = ContributionEntry;
type PresentedEntry = Entry & { owner?: string };
type Surface = ContributionSurface;
type HostOptions = {
  accessibleLabel?: string | null;
  relatedControlIds?: readonly string[];
  writesRelation?: boolean;
  writesSeat?: boolean;
  selected?: boolean;
};
type AgentDescription = {
  description: string | null;
  stage: ReturnType<typeof progressFace>;
  word: ReturnType<typeof workflowWord>;
  detail: string | null;
};
type ControlActivation = {
  offered: ContributionSource;
  entry: OwnedEntry;
  control: Element;
};
// The question a contribution's source asks, where it is a widget that declares it asks
// (`awaits`): the scope of that widget's obligation, `widget:<id>`.
const askedBy = (source: Element | null) =>
  source?.id && declarationFor(source)?.awaits
    ? questionScope(`widget:${source.id}`)
    : null;

// The native controls the inline seats in Thread messages keep for each entry
// (`materializeContributionControls`); the margin's rail and the Page Map draw their own.
const contributionControls: WeakMap<
  ContributionSource,
  Map<string, HTMLElement>
> = new WeakMap();
let relationOrdinal = 0;
const presented: WeakMap<
  ContributionSource,
  Map<Surface, Map<string, Element>>
> = new WeakMap();
const records = new WeakMap<Element, PresentedEntry>();
const controlContributions = new WeakMap<Element, ContributionSource>();

/** The element an entry's control is: a status, which nothing presses, a span, and every
 *  other entry a button, whichever surface draws it. */
export const contributionHostTag = (record: Pick<Entry, "behavior">) =>
  record.behavior === "status" ? "span" : "button";

/** Create the native host for one generated margin entry reading. */
function createContributionControl(record: Entry) {
  return offerActionElement(
    document.createElement(contributionHostTag(record)),
    "entry",
  );
}

const contributionControlMatches = (control: Element, record: Entry) =>
  control.localName === contributionHostTag(record);

export function contributionEntryRecord(control: Element) {
  const record = records.get(control);
  if (!record)
    throw new TypeError("A presented margin control needs a margin entry record");
  return record;
}

export function contributionEntrySource(control: Element) {
  const offered = controlContributions.get(control);
  if (!offered) return null;
  return offered.source();
}

// Agent workflow is projection state. One claim gets one shared arrival window so the
// independently rendered Margin and Page Map carriers join rather than replay its pulse.
// The window lasts while a published workflow holds the claim: the first paint after
// the workflows change drops each claim none of them holds, so the page keeps arrivals
// only for unsettled updates, and a claim that comes back arrives anew.
const agentWorkflowDescriptions = new WeakMap<Element, AgentDescription>();
const claimArrivals = new Map<string, number>();
const controlArrivals = new WeakMap<Element, string>();

// The published workflows the kept claims were last checked against.
let claimsChecked: readonly Workflow[] | null = null;
const claimOf = (receipt: Workflow) =>
  JSON.stringify([receipt.subject.kind, receipt.subject.id, receipt.id]);
function dropSettledClaims() {
  // A control's paint follows its own receipt, not every workflow's.
  const workflows = readAtom(runtimeAtoms.workflows);
  if (workflows === claimsChecked) return;
  claimsChecked = workflows;
  const held = new Set(workflows.map(claimOf));
  for (const claim of claimArrivals.keys())
    if (!held.has(claim)) claimArrivals.delete(claim);
}
function agentWorkflowDescription(control: Element) {
  let reading = agentWorkflowDescriptions.get(control);
  if (!reading) {
    reading = {
      description: control.getAttribute("aria-description"),
      stage: null,
      word: null,
      detail: null,
    };
    agentWorkflowDescriptions.set(control, reading);
  }
  return reading;
}

function syncAgentArrival(control: Element, receipt: Workflow | null | undefined) {
  dropSettledClaims();
  if (!receipt || progressFace(receipt) !== "working") {
    control.removeAttribute("data-lf-agent-arrival");
    controlArrivals.delete(control);
    return;
  }
  const claim = claimOf(receipt);
  let began = claimArrivals.get(claim);
  if (began === undefined) {
    began = performance.now();
    claimArrivals.set(claim, began);
  }
  const elapsed = performance.now() - began;
  if (controlArrivals.get(control) === claim) return;
  controlArrivals.set(control, claim);
  if (elapsed >= motionTime("--lf-motion-agent-arrival") || !motionPlays()) return;
  inlineStyle(control).setProperty("--lf-agent-arrival-delay", `${-elapsed}ms`);
  keeps(control, "data-lf-agent-arrival", "1");
  control.addEventListener(
    "animationend",
    () => control.removeAttribute("data-lf-agent-arrival"),
    { once: true },
  );
}

function paintAgentDescription(control: Element) {
  const reading = agentWorkflowDescriptions.get(control);
  const work = reading?.stage ? [reading.word?.text, reading.detail] : [];
  keeps(
    control,
    "aria-description",
    [reading?.description, ...work].filter(Boolean).join(" · ") || null,
  );
  // No view draws a margin entry, so the browser's own tooltip says its label, unless its
  // face is that, as a reaction's emoji is, then its context line and what its
  // contributor and its receipt say beyond them.
  const record = records.get(control);
  if (!record || !control.matches(".lf-margin-entry")) return;
  const label = record.glyph === record.label ? null : record.label;
  const context = record.context ? wordsText(record.context) : null;
  const parts = [...new Set([label, context, record.title, ...work])];
  keeps(
    control,
    "title",
    parts
      .filter((part) => part && !parts.some((p) => p !== part && p?.includes(part)))
      .join(" · ") || null,
  );
}

function syncAgentDescriptionBase(control: Element, description: string | null) {
  Object.assign(agentWorkflowDescription(control), { description });
  paintAgentDescription(control);
}

function syncContributionAgentWorkflow(
  control: Element,
  receipt: Workflow | null | undefined,
) {
  const paintedStage = progressFace(receipt);
  syncAgentArrival(control, receipt);
  const reading = agentWorkflowDescription(control);
  keeps(control, "data-lf-agent-workflow", paintedStage || null);
  Object.assign(
    reading,
    receipt && paintedStage
      ? {
          stage: paintedStage,
          word: workflowWord(receipt, readAtom(agentAtom)),
          detail: receipt.detail,
        }
      : { stage: null, word: null, detail: null },
  );
  paintAgentDescription(control);
}

function syncContributionSelection(control: Element, selected: boolean | undefined) {
  control.toggleAttribute("data-lf-target-selected", Boolean(selected));
}

// Whose word a reading is waiting on. Projection state like agent workflow, and written
// the same way: the projection decides it, both surfaces paint the same attribute, and a
// carrier that stops waiting loses it rather than keeping a stale colour. Only the
// user's turn is named, because that is the one a page has to point at; a thread with
// the agent already says so through pickup and work.
function syncContributionTurn(control: Element, awaitsUser: boolean) {
  keeps(control, "data-lf-turn", awaitsUser ? "user" : null);
  const dot = faces.get(control)?.dot;
  if (dot) keeps(dot, "data-lf-turn", awaitsUser ? "user" : null);
}

export function presentContributionHost(
  control: Element,
  offered: EntryInput | PresentedEntry,
  {
    accessibleLabel = null,
    relatedControlIds = [],
    writesRelation = true,
    writesSeat = true,
  }: HostOptions = {},
) {
  const record: PresentedEntry = isContributionEntry(offered)
    ? offered
    : contributionEntry(offered);
  if (control instanceof HTMLButtonElement && record.behavior === "status")
    throw new TypeError("A status margin entry needs a stable span host");
  records.set(control, record);
  keeps(control, "data-lf-margin-entry-key", record.key);
  keeps(control, "data-lf-margin-entry-owner", record.owner || null);
  keeps(control, "data-lf-behavior", record.behavior);
  keeps(control, "data-lf-tone", record.tone);
  keeps(control, "data-lf-rank", record.rank);
  keeps(control, "data-lf-state", record.state);
  keeps(control, "data-lf-offer", record.behavior === "status" ? "" : "button");
  keeps(control, "aria-pressed", record.pressed);
  keeps(control, "aria-busy", record.state === "busy" ? "true" : null);
  const relation = record.relation;
  if (writesRelation) {
    keeps(
      control,
      "aria-expanded",
      record.behavior === "disclosure" ? (relation?.expanded ?? false) : null,
    );
    keeps(
      control,
      "aria-controls",
      relation?.kind === "element"
        ? relation.id
        : relation?.kind === "entries" && relatedControlIds.length
          ? relatedControlIds.join(" ")
          : null,
    );
    keeps(control, "aria-haspopup", relation?.popup || null);
  }
  if (control instanceof HTMLButtonElement) {
    const wasStatus = control.getAttribute("role") === "status";
    control.removeAttribute("role");
    if (writesSeat && wasStatus) control.removeAttribute("tabindex");
    if (control.type !== "button") control.type = "button";
    // A pending action can be the user's retained place even while it refuses a
    // second activation. Native disabled buttons cannot hold that place; the immutable
    // record and registration enforce refusal while aria exposes it to the user.
    if (control.disabled) control.disabled = false;
    keeps(control, "aria-disabled", record.disabled);
  } else if (record.behavior === "status") {
    keeps(control, "role", "status");
    control.removeAttribute("aria-disabled");
    if (writesSeat) keeps(control, "tabindex", -1);
  } else {
    keeps(control, "role", "button");
    keeps(control, "aria-disabled", record.disabled);
    if (writesSeat) {
      const target = nativeFocusTarget(control);
      if (target.tabIndex < 0) target.tabIndex = 0;
    }
  }
  keeps(control, "aria-label", accessibleLabel ?? record.accessibleLabel);
  // The keys that answer its question with it where the user is now, as its face wears
  // the first (`paintFace`).
  keeps(control, "aria-keyshortcuts", ariaKeys(record.keys) ?? null);
  syncAgentDescriptionBase(control, record.description || null);
  return record;
}

// A control's receipts are seat state, not entry semantics: the seat that shows a
// control paints what its projection chose, on every pass, so a control keeps no
// receipt from the seat or the projection it last stood in. Retained controls call
// it directly, or pass `receipt` and `awaitsUser` to `presentContributionEntry` where
// they draw the entry in the same pass. A control a view draws, as the Page Map's rows
// are, takes the host's and the receipts' writers from a Mount on it
// (panel/page-map-dialog.ts, `PresentRow`), and `trackContributionControl` seats it on
// its surface.
export function presentContributionReceipts(
  control: Element,
  receipt: Workflow | null | undefined,
  awaitsUser: boolean,
) {
  syncContributionAgentWorkflow(control, receipt);
  syncContributionTurn(control, awaitsUser);
}

// The nodes of each control's face (`presentContributionEntry`), kept so a face
// presented again unchanged writes nothing.
type Face = {
  mark: Element | null;
  badges: HTMLElement;
  key: HTMLElement;
  dot: HTMLElement;
  count: HTMLElement;
};
const faces = new WeakMap<Element, Face>();
function paintFace(
  control: HTMLElement,
  record: Entry,
  unread: boolean,
  unreadOnUser: boolean,
) {
  let face = faces.get(control);
  if (!face) {
    const badges = el("span", "lf-badges");
    badges.setAttribute("aria-hidden", "true");
    face = {
      mark: null,
      badges,
      key: el("kbd", "lf-key-badge"),
      dot: el("span", "lf-unread-dot"),
      count: el("span", "lf-badge-count"),
    };
    faces.set(control, face);
  }
  const { icon, glyph } = record;
  let mark = face.mark;
  if (icon) {
    // Another icon keeps its <svg>, so a press that started on it still ends on it.
    if (!mark?.hasAttribute("data-lf-icon")) mark = iconElement(icon);
    else if (mark.getAttribute("data-lf-icon") !== icon) setIcon(mark, icon);
  } else {
    if (!mark?.classList.contains("lf-margin-entry-glyph")) {
      mark = el("span", "lf-margin-entry-glyph");
      mark.setAttribute("aria-hidden", "true");
    }
    keepsText(mark, glyph);
  }
  // The face goes after whatever the caller put in the control, so the caller's nodes
  // don't move, and its nodes go in or out only where they change, so an unchanged face
  // writes nothing (dom/dom-children.js, `setChildren`, which reads no selection for a
  // list that stands as given).
  if (mark !== face.mark) {
    if (face.mark?.parentNode === control) face.mark.replaceWith(mark);
    else control.append(mark);
    face.mark = mark;
  }
  const counted = record.count > 1;
  if (counted) keepsText(face.count, record.count);
  const { badges, key, dot, count } = face;
  // An entry that answers a question names the command, and wears the key that runs it
  // where the user is now in Leaf's key face, empty where none does or where the page
  // shows no keys (`showsKeys`), as a widget's own answer does
  // (dom/keyboard/shown-keys.ts, `ScopeKeys`' `badge`). Its `aria-keyshortcuts` keeps
  // them (`presentContributionHost`) for a keyboard someone attaches.
  const { command } = record;
  if (command) {
    const [binding] = record.showsKeys ? record.keys : [];
    keepsText(key, binding === undefined ? "" : spell(binding));
    keeps(key, "data-lf-key-for", command);
  }
  keeps(dot, "data-lf-turn", unread && unreadOnUser ? "user" : null);
  setChildren(badges, [
    ...(command ? [key] : []),
    ...(unread ? [dot] : []),
    ...(counted ? [count] : []),
  ]);
  if (command || unread || counted) move(control, badges, mark.nextSibling);
  else badges.remove();
}

/** An entry's face as a view draws it, the nodes `paintFace` writes by hand into a
 *  retained control: its icon, or its glyph where it has none, then its badges where it
 *  has any (`presentContributionEntry` says what each badge says). The dot also stands
 *  for a draft the user put away when nothing is unread, which unread news outranks,
 *  matching the leaf (controls.css). The margin rail draws its own entries' faces so
 *  (annotations/annotation-overlay/margin-rail.js). */
export const entryFace = <Msg>(
  h: Html.H<Msg>,
  record: Entry,
  {
    unread = false,
    unreadOnUser = false,
    draft = false,
  }: { unread?: boolean; unreadOnUser?: boolean; draft?: boolean } = {},
) => {
  const { icon, glyph, command, count } = record;
  const counted = count > 1;
  const dotted = unread || draft;
  const [binding] = record.showsKeys ? record.keys : [];
  return [
    icon
      ? iconSvg(h, icon, "lf-margin-entry-icon")
      : h.span
          .class("lf-margin-entry-glyph")
          .attr("aria-hidden", "true")
          .children(glyph ?? ""),
    command || dotted || counted
      ? h.span
          .class("lf-badges")
          .attr("aria-hidden", "true")
          .children(
            command
              ? h.kbd
                  .class("lf-key-badge")
                  .attr("data-lf-key-for", command)
                  .children(binding === undefined ? "" : spell(binding))
              : null,
            dotted
              ? h.span
                  .class("lf-unread-dot")
                  .attr("data-lf-turn", unread && unreadOnUser ? "user" : undefined)
                  .attr("data-lf-drafts", !unread && draft ? "" : undefined)
              : null,
            counted ? h.span.class("lf-badge-count").children(String(count)) : null,
          )
      : null,
  ];
};

// An entry's face is its icon, or its glyph where it has none, and its badges in one
// row on its top edge (`.lf-badges`, controls.css): the key that answers its question
// with it where the user is now, the dot, for unread agent content (the same Thread
// `unread` the panel paints), and its count where it stands for more than one. The face is written by hand in the control
// (`paintFace`), since the control is a retained node that each of the margin's owners
// keeps and retires in its own way, and moves to Effect UI with the margin's controls,
// as a view function of the view that draws them. Each pass presents every entry, so a
// face presented unchanged writes nothing. Rejected: an Effect UI root per control,
// which Effect UI holds until it closes, so each owner would have to close it as its
// control retires, a widget through a public call. Like `selected`,
// each receipt (`presentContributionReceipts`), `receipt` and `awaitsUser`, is painted
// where the options carry it, and otherwise left as the seat last painted it.
export function presentContributionEntry(
  control: HTMLElement,
  offered: EntryInput | PresentedEntry,
  options: HostOptions & {
    unread?: boolean;
    receipt?: Workflow | null;
    awaitsUser?: boolean;
  } = {},
) {
  const record = presentContributionHost(control, offered, options);
  if (Object.hasOwn(options, "selected"))
    syncContributionSelection(control, options.selected);
  if (Object.hasOwn(options, "receipt"))
    syncContributionAgentWorkflow(control, options.receipt);
  if (Object.hasOwn(options, "awaitsUser"))
    keeps(control, "data-lf-turn", options.awaitsUser ? "user" : null);
  control.classList.toggle("lf-margin-entry", true);
  paintFace(
    control,
    record,
    Boolean(options.unread),
    control.getAttribute("data-lf-turn") === "user",
  );
  paintAgentDescription(control);
  return control;
}

// How a surface puts the user on its controls where `focusDestination` alone would
// not: the margin's way reveals the pin a hidden annotation layer hides
// (margin-projection.ts, `placeOnSurface`).
type Cause = Parameters<typeof focusDestination>[1];
type Place = (control: Element, cause: Cause) => unknown;
const surfacePlaces = new Map<Surface, Place>();
export const placeOnSurface = (surface: Surface, place: Place) => {
  surfacePlaces.set(surface, place);
};
// The surface and entry each control stood for, and where the entry's target stood as it
// was drawn, kept after it goes, so the control a surface draws next for that entry takes
// a user it dropped.
type Stood = {
  surface: Surface;
  offered: ContributionSource;
  key: string;
  at: ReturnType<typeof targetPlace>;
};
const stoodFor = new WeakMap<Element, Stood>();
// Where an entry's target stands: its element, on the page or in a Thread. The same
// element moved into a Thread stands somewhere else.
const targetPlace = (offered: ContributionSource) => {
  const target = offered.target();
  return { target, inThread: inChrome(target) };
};
const targetMoved = ({ offered, at }: Stood) => {
  const now = targetPlace(offered);
  return now.target !== at.target || now.inThread !== at.inThread;
};
/** Put the user on a control a surface presents, as its surface does. */
function focusContributionControl(control: Element, cause: Cause) {
  const surface = stoodFor.get(control)?.surface;
  const place = surface && surfacePlaces.get(surface);
  if (place) place(control, cause);
  else focusDestination(control, cause);
}
// A hold's stand-in that hands its user on to `control`, its surface's way, answering
// whether they stand on it (dom/focus-holds.js, `holdFocus`).
const handOn = (control: Element | null) => () => {
  if (!control) return null;
  focusContributionControl(control, "return");
  return renderedUnder(focused(readAtom), control);
};

// A focus asked for an entry's control, held until a surface stands it (header).
const requests = new WeakMap<
  ContributionSource,
  { key: string; cause: Cause; surface: Surface | null; intent: UserIntent }
>();
// The focus asked for `offered`'s entry, while the user has done nothing since it was
// asked; one the user has moved on from is dropped.
function pendingRequest(offered: ContributionSource) {
  if (requests.get(offered)?.intent() === false) requests.delete(offered);
  return requests.get(offered) ?? null;
}
/** Put the user on `offered`'s control for `key`, on `surface` or any, once one stands. */
export function requestControlFocus(
  offered: ContributionSource,
  key: string,
  cause: Cause,
  surface: Surface | null = null,
) {
  requests.set(offered, { key, cause, surface, intent: retainUserIntent() });
  afterScript(() => landRequestedFocus(offered));
}
function landRequestedFocus(offered: ContributionSource) {
  const request = pendingRequest(offered);
  if (!request) return;
  // A shown control first; else one its surface has yet to place, which the surface's
  // own way puts up (`placeOnSurface`).
  const control =
    contributionControl(offered, request.key, request.surface, true) ??
    contributionControl(offered, request.key, request.surface);
  if (!control) return;
  // A control focus can't reach yet, as an option behind More, keeps the request for
  // the draw that shows it.
  focusContributionControl(control, request.cause);
  if (renderedUnder(focused(readAtom), control)) requests.delete(offered);
}

export function trackContributionControl(
  offered: ContributionSource,
  surface: Surface,
  key: string,
  control: Element,
) {
  controlContributions.set(control, offered);
  keeps(control, KEY_SCOPE, askedBy(offered.source()));
  stoodFor.set(control, { surface, offered, key, at: targetPlace(offered) });
  let surfaces = presented.get(offered);
  if (!surfaces) {
    surfaces = new Map();
    presented.set(offered, surfaces);
  }
  let controls = surfaces.get(surface);
  if (!controls) {
    controls = new Map();
    surfaces.set(surface, controls);
  }
  // A focus asked for the entry tries again each time a surface draws its control.
  if (pendingRequest(offered)?.key === key)
    afterScript(() => landRequestedFocus(offered));
  if (controls.get(key) === control) return;
  controls.set(key, control);
  // A user another control for this entry dropped lands here, once the surface that
  // drew this one has placed it.
  const held = holdCurrentLocation();
  const was = held && stoodFor.get(held.node);
  if (
    held &&
    held.node !== control &&
    !drawn(held.node) &&
    was?.offered === offered &&
    was.key === key &&
    targetMoved(was)
  )
    afterScript(() => held.restore(handOn(control)));
}

export function clearContributionControls(
  offered: ContributionSource,
  surface: Surface,
  liveKeys: ReadonlySet<string>,
) {
  for (const [key, control] of presented.get(offered)?.get(surface) ?? [])
    if (!liveKeys.has(key)) untrackContributionControl(offered, surface, key, control);
}

/** Take `control` off what `surface` presents of `offered` under `key`, where it still
 *  stands there, as a view that drew it stops drawing it; a control no other surface
 *  presents lets go of its availability and command scope. */
export function untrackContributionControl(
  offered: ContributionSource,
  surface: Surface,
  key: string,
  control: Element,
) {
  const controls = presented.get(offered)?.get(surface);
  if (controls?.get(key) !== control) return;
  // A user on the control that goes because its entry's target moved follows the entry
  // to the control standing for it where the target now is.
  const stood = stoodFor.get(control);
  controls.delete(key);
  releaseContributionControl(control);
  if (!stood || !targetMoved(stood)) return;
  const restore = holdFocus(control);
  if (!restore) return;
  handing.add(offered);
  afterScript(() => {
    handing.delete(offered);
    restore(() => handOn(contributionControl(offered, key))());
  });
}

// The sources whose user a control that went is handing on (`untrackContributionControl`).
const handing = new WeakSet<ContributionSource>();
/** Whether the user the change dropped from `node`, a contributed control, is owed a
 *  place by its contribution: a focus asked for it, or the control standing for its entry
 *  elsewhere. A surface that would put such a user on something of its own leaves them
 *  to it. */
export function contributionTakesUserFrom(node: Element | null) {
  const offered = node && stoodFor.get(node)?.offered;
  return Boolean(offered && (pendingRequest(offered) || handing.has(offered)));
}

export function contributionControl(
  offered: ContributionSource,
  entryKey: string,
  surface: Surface | null = null,
  visible: boolean = false,
) {
  const surfaces = presented.get(offered);
  const names: readonly Surface[] = surface ? [surface] : ["margin", "map", "inline"];
  for (const name of names) {
    const control = surfaces?.get(name)?.get(entryKey);
    if (control?.isConnected && (!visible || control.checkVisibility())) return control;
  }
  return null;
}

const presentedControls = (offered: ContributionSource) =>
  [...(presented.get(offered)?.values() ?? [])].flatMap((controls) => [
    ...controls.values(),
  ]);

export function contributionContains(offered: ContributionSource, node: Node | null) {
  return presentedControls(offered).some((control) => renderedUnder(node, control));
}

/** The registration spans each of its controls, whichever surface presents them. */
export const contributionHasCurrentLocation = (offered: ContributionSource) =>
  presentedControls(offered).some((control) => currentLocationIn(readAtom, control));

function releaseContributionControl(control: Element) {
  keeps(control, KEY_SCOPE, null);
  controlContributions.delete(control);
}
export function forgetContributionControls(offered: ContributionSource) {
  for (const controls of presented.get(offered)?.values() ?? [])
    for (const control of controls.values()) releaseContributionControl(control);
  presented.delete(offered);
}

/** Activate the entry a control presented, as a press on it does. */
export function pressContributionControl(control: Element) {
  const offered = controlContributions.get(control);
  const record = records.get(control);
  return Boolean(
    offered && record && offered.registration.activate(record.key, { origin: control }),
  );
}

/** Activate the current record from the control pressed. Where the user goes once the
 *  press retires that control is the contributor's to say, through the update its
 *  activation publishes (`registration.update({ focus })`). */
function activateContributionControl({ offered, entry, control }: ControlActivation) {
  return offered.registration.activate(entry.key, { origin: control });
}

/** The native controls the inline seat beside a target inside a Thread message shows for
 *  `offer`'s visible entries, in order: each kept for its source from draw to draw,
 *  presented with the entry and its receipt, and pressing the entry it shows. */
export function materializeContributionControls(offer: ContributionOffer) {
  const source = offer.source();
  let directory = contributionControls.get(source);
  if (!directory) {
    directory = new Map();
    contributionControls.set(source, directory);
  }
  const controls = directory;
  const entries = offer.reading.entries.filter((entry) => entry.visible);
  const liveKeys = new Set(entries.map((entry) => entry.key));
  for (const key of controls.keys()) if (!liveKeys.has(key)) controls.delete(key);
  const drawn = entries.map((entry) => {
    let control = controls.get(entry.key);
    let changed;
    if (!control || !contributionControlMatches(control, entry)) {
      control = createContributionControl(entry);
      controls.set(entry.key, control);
      changed = true;
    } else changed = contributionEntryRecord(control) !== entry;
    const native = control;
    native.onclick = () =>
      activateContributionControl({ offered: source, entry, control: native });
    trackContributionControl(source, "inline", entry.key, native);
    return { entry, control: native, changed };
  });
  clearContributionControls(source, "inline", liveKeys);
  for (const { entry, control, changed } of drawn) {
    const related =
      entry.relation?.kind === "entries"
        ? entry.relation.keys.flatMap((key) => controls.get(key) ?? [])
        : [];
    related.forEach((node, index) => {
      if (!node.id) node.id = `lf-margin-related-${++relationOrdinal}-${index + 1}`;
    });
    if (changed)
      presentContributionEntry(control, entry, {
        relatedControlIds: related.map((node) => node.id),
      });
    presentContributionReceipts(control, entry.workflowReceipt, false);
  }
  return drawn.map(({ control }) => control);
}
