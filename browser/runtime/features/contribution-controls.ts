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
   (`owedPlace`), read as a control stops standing and by a surface about to put back a
   user its draw dropped (`contributionTakesUserFrom`):
   - A focus asked for an entry (`requestControlFocus`) outranks everything else.
   - Else a user standing on an entry's control when its target moves, between the page
     and a Thread or to another place on the page, follows the entry there: the control
     that goes asks for the entry's focus, as a return, wherever its target now is.
   - Else the surface puts a user its draw dropped back itself, as a margin row does.
   An asked focus is state, one for the page, so a later ask replaces an earlier one. It
   stands until a surface lands it, or until the user acts or focus moves elsewhere, and
   its reading (`askedFocus`) names the surfaces standing a control for its entry, so it
   changes as one comes to stand. Each surface's view reads it beside what its own draw
   shows: where that draw shows the asked control, the view's update issues the
   surface's Command, which runs once that draw has committed and lands the user its own
   way through `landAsked`, as the margin reveals the pin a hidden annotation layer
   hides. Which control the ask lands on is decided there, the same for every surface:
   the one a surface shows for the entry, in the lookup order, else one its surface has
   yet to place.

   A control a widget that asks the user contributes stands for the widget's question:
   the contribution's reading names the question (features/contributions.js,
   `question`), each surface draws its name among the control's key scopes, and the
   question's digits answer it there as on the widget. */
import { renderedUnder } from "../shared/shadow-tree.js";
import { symbolSvg, workingDot } from "../shared/symbols.js";
import { progressFace, workflowWord } from "../records/thread/workflow.js";
import { runtimeAtoms } from "../state/context.js";
import { inlineStyle, setAttrIfChanged } from "../shared/dom-diff.js";
import { isLocationWithin, focusDestination, focused } from "../dom/focus.js";
import { holdFocus } from "../dom/focus-holds.js";
import { retainUserIntent, type UserIntent } from "../dom/user-intent.js";
import { inChrome } from "../base/ui-marks.js";
import {
  createStateAtom,
  followKeys,
  invalidateKeys,
  readAtom,
} from "../base/state-atom.js";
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
  Atom,
  Component,
  Effect,
  Mount,
  Schema,
  Stream,
  UiAtom,
  type Html,
  type Renderer,
} from "/vendor/effect-ui.js";
import { offerAttributes, buttonAttributes } from "../lib/controls.js";
import { actionClass } from "../shared/control-faces.js";
import { objectSchema } from "../lib/effect-helpers.js";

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
  setAttrIfChanged(control, "data-lf-agent-arrival", "1");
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

/** An entry's face as a view draws it: its symbol, or its glyph where it has none, then
 *  its badges in one row on its top edge where it has any (`.lf-badges`, controls.css):
 *  the key that answers its question with it where the user is now, in Leaf's key face,
 *  empty where none does or where the page shows no keys (`showsKeys`), as a widget's
 *  own answer does (dom/keyboard/shown-keys.ts, `ScopeKeys`' `badge`); the dot, for
 *  unread agent content (the same Thread `unread` the panel paints), which also stands
 *  for a draft the user put away when nothing is unread, as the icon's does, or else the
 *  working dot while the agent works in a thread there; and its count where it stands for
 *  more than one. Its `aria-keyshortcuts` keeps the keys
 *  (`entryAttributes`) for a keyboard someone attaches. Every surface draws its
 *  contributed controls' faces so (header). */
export const entryFace = <Msg>(
  h: Html.H<Msg>,
  record: Entry,
  {
    unread = false,
    unreadUserTurn = false,
    working = false,
    draft = false,
  }: {
    unread?: boolean;
    unreadUserTurn?: boolean;
    working?: boolean;
    draft?: boolean;
  } = {},
) => {
  const { symbol, glyph, command, count } = record;
  const counted = count > 1;
  const dotted = unread || draft;
  const [binding] = record.showsKeys ? record.keys : [];
  return [
    symbol
      ? symbolSvg(h, symbol, "lf-margin-entry-symbol")
      : h.span
          .class("lf-margin-entry-glyph")
          .attr("aria-hidden", "true")
          .children(glyph ?? ""),
    command || dotted || working || counted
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
                  .attr("data-lf-turn", unread && unreadUserTurn ? "user" : undefined)
                  .attr("data-lf-drafts", !unread && draft ? "" : undefined)
              : working
                ? workingDot(h)
                : null,
            counted ? h.span.class("lf-badge-count").children(String(count)) : null,
          )
      : null,
  ];
};

type Cause = Parameters<typeof focusDestination>[1];
/** How a surface puts the user on one of its controls (`landAsked`): the margin's way
 *  reveals the pin a hidden annotation layer hides, and `focusDestination` is every
 *  other surface's. */
export type PlaceControl = (control: Element, cause: Cause) => unknown;
// The surface and entry each control stood for, and where the entry's target stood as it
// was drawn, kept after it goes, so a control that goes tells whether its user follows
// the entry. Whether the control stands for the entry now is its surface's slot in
// `presented` (`standing`).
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

// The surfaces in the order a lookup with none named takes them (header).
const SURFACES: readonly Surface[] = ["margin", "map", "inline"];

// The focus asked for an entry's control (header): the contribution and the entry's key,
// what moves the user there, the surface it names, if any, and the gesture it belongs
// to, which the user's next act ends.
type Ask = {
  readonly offered: ContributionSource;
  readonly key: string;
  readonly cause: Cause;
  readonly surface: Surface | null;
  readonly intent: UserIntent;
};
const asked = createStateAtom<Ask | null>(null);
// The ask, while the user has done nothing since it was made.
const pendingAsk = () => {
  const ask = asked.peek();
  return ask?.intent() ? ask : null;
};

// What `askedFocus` follows the asked entry's controls by: it moves as a surface comes to
// stand, or stops standing, a control for that entry.
const ASKED_STANDS = "contribution-controls/asked-stands";
const restand = (offered: ContributionSource, key: string) => {
  const ask = asked.peek();
  if (ask?.offered === offered && ask.key === key) invalidateKeys([ASKED_STANDS]);
};

/** The focus asked for an entry's control, while it stands (header): the ask, whose
 *  identity tells one from the next, and the controls the surfaces stand for its entry,
 *  in the lookup order. */
export type AskedFocus = {
  readonly ask: Pick<Ask, "offered" | "key">;
  readonly stands: readonly { readonly surface: Surface; readonly control: Element }[];
};
const sameAsked = (a: AskedFocus | null, b: AskedFocus | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.ask === b.ask &&
    a.stands.length === b.stands.length &&
    a.stands.every((stand, index) => stand.control === b.stands[index]?.control));
/** The asked focus as a surface reads it (`AskedFocus`), changing as the ask does and as a
 *  surface comes to stand a control for its entry. */
export const askedFocus = Atom.make((get): AskedFocus | null => {
  const ask = get(asked.atom);
  if (!ask) return null;
  followKeys(get, [ASKED_STANDS]);
  const stands = SURFACES.flatMap((surface) => {
    const control = contributionControl(ask.offered, ask.key, surface);
    return control ? [{ surface, control }] : [];
  });
  return { ask, stands };
}).pipe(Atom.withEquality(sameAsked));
export const AskedControlFocus = UiAtom.share(askedFocus, {
  name: "ContributionControls.asked",
});

/** Ask for the user on `offered`'s control for `key`, on `surface` or any (header). A
 *  later ask replaces this one. */
export function requestControlFocus(
  offered: ContributionSource,
  key: string,
  cause: Cause,
  surface: Surface | null = null,
) {
  asked.set(
    Object.freeze({ offered, key, cause, surface, intent: retainUserIntent() }),
  );
}

/** Lands the asked focus (header) on `surface`'s control for the asked entry, the
 *  surface's way (`place`), where that control is the one the ask lands on: the one a
 *  surface shows for the entry, in the lookup order, else one its surface has yet to
 *  place, which its way puts up. A surface's Command runs it once the draw that shows the
 *  control has committed. The ask stands until the user is on the control, so a control
 *  focus can't reach yet, as one a closed group hides, takes them once a draw shows it;
 *  an ask the user has acted since is dropped. */
export function landAsked(
  surface: Surface,
  place: PlaceControl = (control, cause) => focusDestination(control, cause),
) {
  const ask = asked.peek();
  if (!ask) return;
  if (!ask.intent()) {
    asked.set(null);
    return;
  }
  const { offered, key } = ask;
  const control =
    contributionControl(offered, key, ask.surface, true) ??
    contributionControl(offered, key, ask.surface);
  if (!control || stoodFor.get(control)?.surface !== surface) return;
  place(control, ask.cause);
  if (asked.peek() === ask && renderedUnder(focused(readAtom), control))
    asked.set(null);
}

/** Who places a user that a control standing for `stood`'s entry dropped (header): the
 *  focus asked for its contribution (`"request"`), which outranks the rest; else, where
 *  the entry's target has moved since the control was drawn, the control standing for
 *  the same entry where it is now (`"follow"`); else nobody here, and the control's
 *  surface puts its own user back. */
function owedPlace(stood: Stood): "request" | "follow" | null {
  if (pendingAsk()?.offered === stood.offered) return "request";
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
  if (controls.get(key) === control) return;
  controls.set(key, control);
  restand(offered, key);
}

// Takes `control` off what `surface` presents of `offered` under `key`, where it still
// stands there. A user on it, or dropped from it (`holdFocus`, read and never restored),
// who follows the entry is asked onto the entry's control wherever its target now is.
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
  restand(offered, key);
  if (stood && owedPlace(stood) === "follow" && holdFocus(control))
    requestControlFocus(offered, key, "return");
}

/** What a control's Mount takes a contribution's offer, entry or receipt as: the value
 *  itself, as the view's reading holds it. */
export const ContributionValue = objectSchema();

/** DOM id of a contributed control on `surface`, referenced by `aria-controls`. */
export const controlDomId = (
  surface: "margin" | "inline",
  seat: string,
  record: { owner: string; key: string },
) =>
  `lf-${surface}-control-${encodeURIComponent(JSON.stringify([seat, record.owner, record.key]))}`;

/** Stable key of a contributed control within a surface's view and landings. */
export const controlId = (record: { owner: string; key: string }) =>
  `control:${JSON.stringify([record.owner, record.key])}`;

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
    .attrs(buttonAttributes("entry", "lf-margin-entry"))
    .attrs(marks);
  return (focusin === undefined ? button : button.on("focusin", focusin))
    .on("click", pressed)
    .onMount(stand)
    .children(face);
}

/** Whether the user the change dropped from `node`, a contributed control, is placed by
 *  its contribution: by a focus asked for it, which the control that went asks for a
 *  user who follows its entry (`owedPlace`). A surface that would put such a user on
 *  something of its own leaves them to it. */
export function contributionTakesUserFrom(node: Element | null) {
  const stood = node && stoodFor.get(node);
  return Boolean(stood && owedPlace(stood) === "request");
}

export function contributionControl(
  offered: ContributionSource,
  entryKey: string,
  surface: Surface | null = null,
  visible: boolean = false,
) {
  const surfaces = presented.get(offered);
  for (const name of surface ? [surface] : SURFACES) {
    const control = surfaces?.get(name)?.get(entryKey);
    if (control?.isConnected && (!visible || control.checkVisibility())) return control;
  }
  return null;
}

const presentedControls = (offered: ContributionSource) =>
  [...(presented.get(offered)?.values() ?? [])].flatMap((controls) => [
    ...controls.values(),
  ]);

/** The registration spans each of its controls, whichever surface presents them. */
export const contributionHasCurrentLocation = (offered: ContributionSource) =>
  presentedControls(offered).some((control) => isLocationWithin(readAtom, control));

/** Lets go of every control a contribution that leaves stood for, and of a focus asked
 *  for one. */
export function forgetContributionControls(offered: ContributionSource) {
  presented.delete(offered);
  if (asked.peek()?.offered === offered) asked.set(null);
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
