/* One current reading and activation capability for every contributed page action.
   The registration owns data and commands; each surface draws its own controls for it
   as a view (contribution-controls.js). Every change publishes at once to whatever reads
   the contributions through `get` (`followContributions`): the margin's inventory and the
   seats beside widgets in thread messages, which draw it with the rest of the root's
   draw. A focus asked with an update, or by `focus`, is state the surfaces read, and
   lands on the control a surface shows for the entry once the draw that shows it has
   committed (`requestControlFocus`). A control lookup in the same script finds the
   controls already drawn and none about to be. */
import { followKeys, invalidateKeys, type AtomRead } from "../base/state-atom.js";
import {
  contributionControl,
  contributionContains,
  contributionHasCurrentLocation,
  forgetContributionControls,
  requestControlFocus,
} from "./contribution-controls.js";
import { focusDestination } from "../dom/focus.js";
import { normalizeContributionReading } from "../base/contribution-model.js";
import { declarationFor } from "../state/registry.js";
import { questionScope } from "../state/questions/source.js";
import type {
  ContributionModel,
  ContributionReading,
  OwnedEntry,
  ReadingOptions,
} from "../base/contribution-model.js";

export type ContributionSurface = "margin" | "map" | "inline";
// The control the press was on, which a command the entry runs records as its origin.
type ActivationRequest = { origin?: Element | null };
type ActivationContext = ActivationRequest & { entry: OwnedEntry };
type Activate = (activation: string, context: ActivationContext) => unknown;
export type ContributionOffer = ContributionModel & {
  source: () => ContributionSource;
  // The key scope of the question the contribution's source asks, where it asks one
  // (`askedBy`), which every control drawn for it carries among its key scopes.
  question: string | null;
};
export type ContributionSource = {
  key: string;
  target: () => Element | null;
  source: () => Element | null;
  read: () => ReadingOptions;
  activate: Activate | undefined;
  reading: ContributionReading;
  model: ContributionOffer;
  readingActions: Map<string, (() => unknown) | undefined>;
  registration: ContributionRegistration;
};
type ContributionRegistration = {
  entry: (key: string) => OwnedEntry | null;
  control: (
    key: string,
    surface?: ContributionSurface | null,
    visible?: boolean,
  ) => Element | null;
  contains: (node: Node | null) => boolean;
  hasCurrentLocation: () => boolean;
  activate: (key: string, context?: ActivationRequest) => boolean;
  activateReading: (id: string) => boolean;
  focus: (
    key: string,
    cause: Parameters<typeof focusDestination>[1],
    surface?: ContributionSurface | null,
  ) => void;
  update: (options?: { focus?: string | null }) => void;
  unregister: () => void;
};
const text = (value: unknown) => String(value ?? "").trim();
// The question a contribution's source asks, where it is a widget that declares it asks
// (`awaits`): the scope of that widget's question, `widget:<id>`.
const askedBy = (source: Element | null) =>
  source?.id && declarationFor(source)?.awaits
    ? questionScope(`widget:${source.id}`)
    : null;
function readPublication(
  offered: {
    key: string;
    read: () => ReadingOptions;
    activate: Activate | undefined;
    source: () => Element | null;
  },
  source: () => ContributionSource,
) {
  const declared = offered.read();
  const reading = normalizeContributionReading(declared, offered.key);
  if (!offered.activate && reading.entries.some((entry) => entry.behavior !== "status"))
    throw new TypeError("A contribution action needs an activate function");
  const readingActions = new Map(
    (declared.readings ?? []).map(({ id, activate }) => [id, activate]),
  );
  const { readings, ...fields } = reading;
  const model = Object.freeze({
    key: offered.key,
    reading: Object.freeze({ ...fields, hasReadings: readings.length > 0 }),
    source,
    question: askedBy(offered.source()),
  });
  return { reading, readingActions, model };
}
function publishReading(offered: ContributionSource) {
  Object.assign(offered, readPublication(offered, offered.model.source));
}

const contributions = new Set<ContributionSource>();
// The key a reading of the contributions follows them by in the document's keyed
// invalidation (base/state-atom.js, `followKeys`), which each change to them moves at
// once, so a reading in the same script, as the margin's inventory, reads the change.
const CONTRIBUTIONS = "contributions";
/** Has the reading `get` belongs to read again once a contribution comes, changes or
 *  goes. */
export const followContributions = (get: AtomRead) => followKeys(get, [CONTRIBUTIONS]);
const changed = () => invalidateKeys([CONTRIBUTIONS]);

export const contributionEntries = () => contributions.values();

type ContributionTarget = Element | null | (() => Element | null);
export function registerContribution({
  key,
  target,
  source = target,
  read,
  activate,
}: {
  key: string;
  target: ContributionTarget;
  source?: ContributionTarget;
  read: () => ReadingOptions;
  activate?: Activate;
}): ContributionRegistration {
  const owner = text(key);
  if (!owner) throw new TypeError("A contribution needs a key");
  // A target is an element or a function returning the one that anchors the action
  // now. Consumers call it each time they read the contributions, which they read again
  // only on a change to them, so a function whose answer moves publishes it (`update`).
  const targetOf = typeof target === "function" ? target : () => target;
  const sourceOf =
    source === target ? targetOf : typeof source === "function" ? source : () => source;
  const sourceCapability = () => offered;
  const publication = readPublication(
    { key: owner, read, activate, source: sourceOf },
    sourceCapability,
  );

  const entry = (entryKey: string) =>
    offered.reading.entries.find((candidate) => candidate.key === entryKey) ?? null;
  const control = (
    entryKey: string,
    surface: ContributionSurface | null = null,
    visible: boolean = false,
  ) => contributionControl(offered, entryKey, surface, visible);
  const registration: ContributionRegistration = Object.freeze({
    entry(entryKey) {
      return entry(text(entryKey));
    },
    control,
    contains(node) {
      return contributionContains(offered, node);
    },
    hasCurrentLocation() {
      return contributionHasCurrentLocation(offered);
    },
    activate(entryKey, context = {}) {
      if (!contributions.has(offered)) return false;
      const current = entry(text(entryKey));
      if (
        !current ||
        !current.visible ||
        current.disabled ||
        current.behavior === "status" ||
        !offered.activate
      )
        return false;
      offered.activate(current.activation, { ...context, entry: current });
      return true;
    },
    activateReading(id) {
      const activate = offered.readingActions.get(id);
      if (!activate) return false;
      activate();
      return true;
    },
    // Puts the user on the entry's control, saying what moved them (dom/focus.js,
    // `focusDestination`), once a surface shows it.
    focus(entryKey, cause, surface = null) {
      requestControlFocus(offered, text(entryKey), cause, surface);
    },
    // A focus asked for with an update lands on the control the script's draw leaves:
    // two updates in one script (an undo shown pending, then its publication) draw once
    // rather than painting the step between them, and the later ask replaces the
    // earlier. The user is handed across from what the update replaced, a return.
    update({ focus = null } = {}) {
      publishReading(offered);
      changed();
      if (focus != null) requestControlFocus(offered, text(focus), "return");
    },
    unregister() {
      if (!contributions.delete(offered)) return;
      forgetContributionControls(offered);
      changed();
    },
  });
  const offered: ContributionSource = {
    key: owner,
    target: targetOf,
    source: sourceOf,
    read,
    activate,
    ...publication,
    registration,
  };
  contributions.add(offered);
  changed();
  return registration;
}
