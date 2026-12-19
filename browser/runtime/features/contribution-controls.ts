/* Shared contribution controls. Records carry no browser capabilities; this owner
   keeps the control each surface presents for each entry, so a producer updates one
   registration whichever surface shows it.

   Each surface draws its own control for an entry as a view: the margin's rail, the
   Page Map and the seat beside a widget in a thread message
   (features/inline-contributions.js). The view draws the control's element
   (`contributionHostTag`), its face (`entryFace`) and every attribute it wears: the
   entry's identity, role, state and relations, and the receipt the surface shows on it
   (`entryAttributes`, `receiptAttributes`), with the question its contribution's source
   asks among its key scopes. One Mount on each control keeps what a view can't draw:
   the control stands as that surface's control for its entry while it is drawn
   (`standContributionControl`), a margin or inline control answers presses and the
   margin's focus with its entry (`recordEntry`), and its receipt's arrival plays in
   step on every control carrying it (`syncAgentArrival`). The arrival's mark and delay,
   which only a clock can set, are the one thing this module writes on a control. A
   lookup with no surface named takes the margin's, then the Page Map's, then the inline
   seat's.

   Where the user goes when a contribution's controls change is one decision
   (`owedPlace`), read as a control stops standing, as one comes to stand, and by a
   surface about to put back a user its draw dropped (`contributionTakesUserFrom`):
   - A focus asked for an entry (`requestControlFocus`) outranks everything else. It
     lands on the control a surface stands for the entry: the one standing once the
     script that asked has run, or else the next one a surface draws, while the user has
     done nothing since.
   - Else a user standing on an entry's control when its target moves, between the page
     and a Thread or to another place on the page, follows the entry there: the control
     that goes hands them to the one standing for the entry, and the one that comes takes
     a user the other dropped, whichever draws first.
   - Else the surface puts a user its draw dropped back itself, as a margin row does.
   Each surface puts the user on its controls its own way (`placeOnSurface`), as the
   margin reveals the pin a hidden annotation layer hides. A requested focus, its retry
   as a surface stands the control, and the hand-offs of a following user from the
   control that goes and to the one that comes run at the end of the script that set
   them off (`afterScript`). Each waits for the control that some surface stands for
   the contribution once that script's draws have committed.

   A control a widget that asks the user contributes stands for the widget's question:
   the contribution's reading names the question (features/contributions.js,
   `question`), each surface draws its name among the control's key scopes, and the
   question's digits answer it there as on the widget. */
import { renderedUnder } from "../lib/shadow-tree.js";
import { iconSvg } from "../lib/icon-paths.js";
import { progressFace, workflowWord } from "../records/thread/workflow.js";
import { runtimeAtoms } from "../state/context.js";
import { keeps, inlineStyle } from "../lib/keeps.js";
import { currentLocationIn, focusDestination, focused } from "../dom/focus.js";
import { holdCurrentLocation, holdFocus } from "../dom/focus-holds.js";
import { drawn } from "../dom/focus-targets.js";
import { retainUserIntent, type UserIntent } from "../dom/user-intent.js";
import { afterScript } from "../base/rendering.js";
import { inChrome } from "../base/ui-marks.js";
import { readAtom } from "../base/state-atom.js";
import { motionPlays } from "../dom/motion.js";
import { motionTime } from "../lib/motion-timing.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import { ariaKeys, spell } from "../dom/keyboard/bindings.js";
import { wordsText } from "../base/voice.js";
import type { ContributionEntry, OwnedEntry } from "../base/contribution-model.js";
import type {
  ContributionOffer,
  ContributionSource,
  ContributionSurface,
} from "./contributions.js";
import type { Workflow } from "../../types/domain.js";
import {
  Component,
  Effect,
  Mount,
  Schema,
  Stream,
  type Html,
  type Renderer,
} from "/vendor/effect-ui.js";
import { offerAttributes, pressAttributes } from "../lib/controls.js";
import { actionClass } from "../lib/control-faces.js";

type Entry = ContributionEntry;
type PresentedEntry = Entry & { owner?: string };
type Surface = ContributionSurface;

// The control each surface stands for each entry of each contribution, while it does.
const presented: WeakMap<
  ContributionSource,
  Map<Surface, Map<string, Element>>
> = new WeakMap();
const records = new WeakMap<Element, PresentedEntry>();

/** The element an entry's control is: a status, which nothing presses, a span, and every
 *  other entry a button, whichever surface draws it. */
export const contributionHostTag = (record: Pick<Entry, "behavior">) =>
  record.behavior === "status" ? "span" : "button";

/** Has `control`, which a view draws for `record`, answer for it to presses and the
 *  margin's focus (`contributionEntryRecord`), from the Mount on it (header). */
export const recordEntry = (control: Element, record: PresentedEntry) => {
  records.set(control, record);
};

export function contributionEntryRecord(control: Element) {
  const record = records.get(control);
  if (!record)
    throw new TypeError("A presented margin control needs a margin entry record");
  return record;
}

export function contributionEntrySource(control: Element) {
  return standing(control)?.source() ?? null;
}

// Agent workflow is projection state. One claim gets one shared arrival window so the
// independently rendered Margin and Page Map carriers join rather than replay its pulse.
// The window lasts while a published workflow holds the claim: the first paint after
// the workflows change drops each claim none of them holds, so the page keeps arrivals
// only for unsettled updates, and a claim that comes back arrives anew.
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

/** Plays the arrival of the work `receipt` stands for on `control`, from the Mount on
 *  it, in step with every other control carrying the same claim (above): a control
 *  drawn partway through the arrival takes it up from there, and one drawn after it
 *  ends plays none. */
export function syncAgentArrival(
  control: Element,
  receipt: Workflow | null | undefined,
) {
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

// What a receipt says on a control while the agent is at work on it or a turn has
// taken it in (`progressFace`): its workflow's word and the line the agent last wrote
// on it. It says nothing in any other standing, where the face paints none.
const receiptWork = (receipt: Workflow | null | undefined, agent: string) =>
  receipt && progressFace(receipt)
    ? [workflowWord(receipt, agent)?.text ?? null, receipt.detail]
    : [];

// A receipt's marks on a control from its words (`receiptWork`), which its description
// says after what the control's own entry says of itself (`description`).
const receiptMarks = (
  receipt: Workflow | null | undefined,
  awaitsUser: boolean,
  description: string | null,
  work: readonly (string | null)[],
) => ({
  "data-lf-agent-workflow": progressFace(receipt) ?? undefined,
  "data-lf-turn": awaitsUser ? "user" : undefined,
  "aria-description": [description, ...work].filter(Boolean).join(" · ") || undefined,
});

/** What a control says of the receipt its surface shows on it, as a view draws it:
 *  the face of the agent's progress on it (`data-lf-agent-workflow`), whose turn it is
 *  where that is the user's (`data-lf-turn`), and the receipt's word and line as its
 *  description. A receipt is the surface's to show, not the entry's, so a control keeps
 *  none from a surface it stood on before. */
export const receiptAttributes = (
  receipt: Workflow | null | undefined,
  { awaitsUser = false, agent = "" }: { awaitsUser?: boolean; agent?: string } = {},
) => receiptMarks(receipt, awaitsUser, null, receiptWork(receipt, agent));

// The browser's own tooltip on an entry's control (`entryAttributes`, `titled`).
const entryTitle = (record: PresentedEntry, work: readonly (string | null)[]) => {
  const parts = [
    ...new Set([
      record.glyph === record.label ? null : record.label,
      record.context ? wordsText(record.context) : null,
      record.title,
      ...work,
    ]),
  ];
  return (
    parts
      .filter((part) => part && !parts.some((p) => p !== part && p?.includes(part)))
      .join(" · ") || undefined
  );
};

/** What an entry's control says beyond its face, as the view that draws it puts it on
 *  the control (`h.attrs`), on every surface (header):
 *  - the entry it stands for and its role: its key and owner, behavior, tone, rank and
 *    state, its offer, whether it is pressed or busy, and whether it presses at all.
 *    A span (`element`) that presses takes the role of a button, and a status that of
 *    a status, out of the Tab order where the surface seats it (`seat`); a surface that
 *    seats its own stops, as the rail's roving does its markers, says `seat: false`;
 *  - its accessible name (`label`, else the entry's) and the keys that answer its
 *    question with it where the user is now (`aria-keyshortcuts`), as its face wears
 *    the first;
 *  - what it opens (`relation`): a disclosure says whether it stands open, and it names
 *    the element it controls, or the controls of the entries it relates to that the
 *    surface draws (`related`, their ids). A surface that says what its own controls
 *    open says `relation: false`;
 *  - the receipt the surface shows on it (`receiptAttributes`), its description saying
 *    the entry's own `description` first;
 *  - the browser's own tooltip (`titled`), where no Leaf tooltip names it: its label,
 *    unless its face is that, as a reaction's emoji is, then its context line and what
 *    its contributor and its receipt say beyond them. */
export const entryAttributes = (
  record: PresentedEntry,
  {
    element = contributionHostTag(record),
    label = null,
    related = [],
    relation = true,
    seat = true,
    titled = true,
    receipt = null,
    awaitsUser = false,
    agent = "",
  }: {
    element?: "span" | "button";
    label?: string | null;
    related?: readonly string[];
    relation?: boolean;
    seat?: boolean;
    titled?: boolean;
    receipt?: Workflow | null | undefined;
    awaitsUser?: boolean;
    agent?: string;
  } = {},
): Record<string, string | undefined> => {
  const status = record.behavior === "status";
  const opens = record.relation;
  const work = receiptWork(receipt, agent);
  return {
    "data-lf-margin-entry-key": record.key,
    "data-lf-margin-entry-owner": record.owner || undefined,
    "data-lf-behavior": record.behavior,
    "data-lf-tone": record.tone,
    "data-lf-rank": record.rank,
    "data-lf-state": record.state,
    "data-lf-offer": status ? "" : "button",
    "aria-pressed": record.pressed === null ? undefined : String(record.pressed),
    "aria-busy": record.state === "busy" ? "true" : undefined,
    // A pending action can be the user's retained place even while it refuses a second
    // activation. A native disabled button cannot hold that place, so the immutable
    // record and registration refuse the press while aria says so to the user.
    "aria-disabled": status ? undefined : String(record.disabled),
    role: element === "button" ? undefined : status ? "status" : "button",
    tabindex: element === "button" || !seat ? undefined : status ? "-1" : "0",
    "aria-label": label ?? record.accessibleLabel,
    "aria-keyshortcuts": ariaKeys(record.keys),
    ...(relation && {
      "aria-expanded":
        record.behavior === "disclosure" ? String(opens?.expanded ?? false) : undefined,
      "aria-controls":
        opens?.kind === "element"
          ? opens.id
          : opens?.kind === "entries" && related.length
            ? related.join(" ")
            : undefined,
      "aria-haspopup": opens?.popup || undefined,
    }),
    ...receiptMarks(receipt, awaitsUser, record.description, work),
    title: titled ? entryTitle(record, work) : undefined,
  };
};

/** An entry's face as a view draws it: its icon, or its glyph where it has none, then
 *  its badges in one row on its top edge where it has any (`.lf-badges`, controls.css):
 *  the key that answers its question with it where the user is now, in Leaf's key face,
 *  empty where none does or where the page shows no keys (`showsKeys`), as a widget's
 *  own answer does (dom/keyboard/shown-keys.ts, `ScopeKeys`' `badge`); the dot, for
 *  unread agent content (the same Thread `unread` the panel paints), which also stands
 *  for a draft the user put away when nothing is unread, as the Leaf icon's does; and its
 *  count where it stands for more than one. Its `aria-keyshortcuts` keeps the keys
 *  (`entryAttributes`) for a keyboard someone attaches. Every surface draws its
 *  contributed controls' faces so (header). */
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
// a user it dropped. Whether the control stands for the entry now is its surface's slot
// in `presented` (`standing`).
type Stood = {
  surface: Surface;
  offered: ContributionSource;
  key: string;
  at: ReturnType<typeof targetPlace>;
};
const stoodFor = new WeakMap<Element, Stood>();
// The contribution `control` stands for an entry of, while its surface presents it.
function standing(control: Element) {
  const stood = stoodFor.get(control);
  return stood &&
    presented.get(stood.offered)?.get(stood.surface)?.get(stood.key) === control
    ? stood.offered
    : null;
}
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

// The contributions whose user a control that went is handing on, until the hand-off
// has run (`untrackContributionControl`).
const handing = new WeakSet<ContributionSource>();

/** Who places a user that a control standing for `stood`'s entry dropped (header): the
 *  focus asked for its contribution (`"request"`), which outranks the rest; else, where
 *  the entry's target has moved since the control was drawn, the control standing for
 *  the same entry now (`"follow"`); else nobody here, and the control's surface puts its
 *  own user back. */
function owedPlace(stood: Stood): "request" | "follow" | null {
  if (pendingRequest(stood.offered)) return "request";
  return targetMoved(stood) ? "follow" : null;
}

function trackContributionControl(
  offered: ContributionSource,
  surface: Surface,
  key: string,
  control: Element,
) {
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
  // A user another control for this entry dropped, who follows the entry, lands here
  // once the surface that drew this one has placed it.
  const held = holdCurrentLocation();
  const was = held && stoodFor.get(held.node);
  if (
    held &&
    held.node !== control &&
    !drawn(held.node) &&
    was?.offered === offered &&
    was.key === key &&
    owedPlace(was) === "follow"
  )
    afterScript(() => held.restore(handOn(control)));
}

// Takes `control` off what `surface` presents of `offered` under `key`, where it still
// stands there; a user on it who follows the entry goes to the control standing for it
// where its target now is.
function untrackContributionControl(
  offered: ContributionSource,
  surface: Surface,
  key: string,
  control: Element,
) {
  const controls = presented.get(offered)?.get(surface);
  if (controls?.get(key) !== control) return;
  const stood = stoodFor.get(control);
  controls.delete(key);
  if (!stood || owedPlace(stood) !== "follow") return;
  const restore = holdFocus(control);
  if (!restore) return;
  handing.add(offered);
  afterScript(() => {
    handing.delete(offered);
    restore(() => handOn(contributionControl(offered, key))());
  });
}

/** What a control's Mount takes a contribution's offer, entry or receipt as: the value
 *  itself, as the view's reading holds it. */
export const ContributionValue = Schema.declare(
  (value: unknown): value is object => typeof value === "object" && value !== null,
);

/** The life of a control a surface's view draws for an entry, run by the Mount on the
 *  control from its draws' args (`changes`): `present` keeps what the Mount keeps for
 *  the surface (header) and names the entry the control stands for, if any, and the
 *  control stands as the surface's control for that entry until a draw names another
 *  or the view stops drawing it. */
export const standContributionControl = <A>(
  surface: Surface,
  control: Element,
  changes: Stream.Stream<A>,
  present: (args: A) => { offered: ContributionSource; key: string } | null,
) => {
  let stands: { offered: ContributionSource; key: string } | null = null;
  const release = () => {
    if (stands)
      untrackContributionControl(stands.offered, surface, stands.key, control);
    stands = null;
  };
  return Stream.runForEach(changes, (args) =>
    Effect.sync(() => {
      const next = present(args);
      if (stands && (stands.offered !== next?.offered || stands.key !== next.key))
        release();
      if (next) trackContributionControl(next.offered, surface, next.key, control);
      stands = next;
    }),
  ).pipe(Effect.ensuring(Effect.sync(release)), Effect.as(Component.noop));
};

// The Mount on a contributed control a surface's view draws (`contributedControl`): the
// entry the control answers for, the arrival of the receipt the surface shows on it,
// and the control standing as the surface's for its entry while it is drawn, before the
// draw commits so a landing in that draw finds it standing.
const StandControl = Mount.make(
  "ContributedControl",
  {
    args: {
      surface: Schema.Literals(["margin", "map", "inline"]),
      // The contribution's offer as its latest reading publishes it, a new one for
      // each reading and each registration.
      offer: ContributionValue,
      record: ContributionValue,
      receipt: Schema.NullOr(ContributionValue),
    },
    beforeCommit: true,
  },
  (control: HTMLElement, first, changes) =>
    standContributionControl(first.surface, control, changes, (args) => {
      const record = args.record as OwnedEntry;
      recordEntry(control, record);
      syncAgentArrival(control, args.receipt as Workflow | null);
      return { offered: (args.offer as ContributionOffer).source(), key: record.key };
    }),
);

/** A contributed control as a surface's view draws it, keyed by `id` among the
 *  surface's controls: a status, which nothing presses, a span, and any other entry a
 *  button the surface hears pressed (`pressed`) and finds by `ref`, each wearing the
 *  entry's face (`entryFace`) and what it says of the entry and of the receipt the
 *  surface shows for it (`entryAttributes`, in the words `agent` names the agent by),
 *  with its contribution's question among its key scopes, and standing as the surface's
 *  control for the entry while it is drawn. A disclosure among the contribution's
 *  entries names the elements of those it relates to that the surface draws (`related`,
 *  an entry's element id, or null where the surface doesn't draw it). The surface adds
 *  the rest of what it puts on the control (`attrs`, and a `focusin` it hears). */
export function contributedControl<Msg>(
  h: Html.H<Msg>,
  {
    surface,
    offer,
    record,
    receipt,
    agent,
    id,
    attrs,
    related,
    ref,
    pressed,
    focusin,
  }: {
    surface: Surface;
    offer: ContributionOffer;
    record: OwnedEntry;
    receipt: Workflow | null;
    agent: string;
    id: string;
    attrs: Readonly<Record<string, string | undefined>>;
    related: (entry: { owner: string; key: string }) => string | null;
    ref: Renderer.Ref<HTMLButtonElement>;
    pressed: Msg;
    focusin?: Msg | undefined;
  },
) {
  const stand = StandControl({ surface, offer, record, receipt });
  const marks = {
    ...entryAttributes(record, {
      related:
        record.relation?.kind === "entries"
          ? record.relation.keys.flatMap(
              (key) => related({ owner: record.owner, key }) ?? [],
            )
          : [],
      receipt,
      agent,
    }),
    [KEY_SCOPE]: offer.question ?? undefined,
    ...attrs,
  };
  const face = entryFace(h, record);
  if (contributionHostTag(record) === "span") {
    const span = h.span
      .key(id)
      .attrs(offerAttributes("span", actionClass("entry", "lf-margin-entry")))
      .attrs(marks);
    return (focusin === undefined ? span : span.on("focusin", focusin))
      .onMount(stand)
      .children(face);
  }
  const button = h.button
    .key(id)
    .ref(ref)
    .attrs(pressAttributes("entry", "lf-margin-entry"))
    .attrs(marks);
  return (focusin === undefined ? button : button.on("focusin", focusin))
    .on("click", pressed)
    .onMount(stand)
    .children(face);
}

/** Whether the user the change dropped from `node`, a contributed control, is placed by
 *  its contribution: a focus asked for it, or the control that went handing them on
 *  (`owedPlace`). A surface that would put such a user on something of its own leaves
 *  them to it. */
export function contributionTakesUserFrom(node: Element | null) {
  const stood = node && stoodFor.get(node);
  return Boolean(
    stood && (owedPlace(stood) === "request" || handing.has(stood.offered)),
  );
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

/** The control `surface` shows for the entry `control` stood for, wherever that was. */
export function contributionControlShown(control: Element, surface: Surface) {
  const stood = stoodFor.get(control);
  return stood ? contributionControl(stood.offered, stood.key, surface, true) : null;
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

/** Lets go of every control a contribution that leaves stood for. */
export function forgetContributionControls(offered: ContributionSource) {
  presented.delete(offered);
}

/** Activate the entry a control stands for, as a press on it does. Where the user goes
 *  once the press retires that control is the contributor's to say, through the update
 *  its activation publishes (`registration.update({ focus })`). */
export function pressContributionControl(control: Element) {
  const offered = standing(control);
  const record = records.get(control);
  return Boolean(
    offered && record && offered.registration.activate(record.key, { origin: control }),
  );
}
