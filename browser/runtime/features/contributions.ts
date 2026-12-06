/* One current reading and activation capability for every contributed page action.
   The registration owns data and commands; shared control views retain browser
   capabilities, and each subscribed renderer owns its own paint and geometry.
   Changes in one script publish once. Each subscriber asks its renderer to draw them
   and returns the promise of that draw: the margin draws on the annotations presenter's
   pass, at the end of the task that changed them, so a press paints the margin once.
   A focus asked with an update, or by `focus`, lands once those draws have committed,
   on the control they left, still in that task. A control lookup in the same script
   finds the controls already drawn and none about to be. */
import { commandRun } from "../dom/keyboard/bindings.js";
import { afterScript } from "../base/rendering.js";
import { invoke, watchCommandAvailability } from "../dom/keyboard/scopes.js";
import {
  normalizeReading,
  contributionCommand,
  contributionOwnsCommand,
  contributionCommandDisabled,
  contributionControl,
  contributionContains,
  contributionHasCurrentLocation,
  focusContributionControl,
  forgetContributionControls,
} from "./contribution-controls.js";
import { focusDestination } from "../dom/focus.js";
import { readAtom } from "../base/state-atom.js";
import { Atom, Equal } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import type { ReadingOptions } from "./contribution-controls.js";
import type {
  ContributionModel,
  ContributionReading,
  OwnedEntry,
} from "../base/contribution-model.js";

export type ContributionSurface = "margin" | "map" | "inline";
// The control the press was on, which a command the entry runs records as its origin.
type ActivationRequest = { origin?: Element | null };
type ActivationContext = ActivationRequest & { entry: OwnedEntry };
type Activate = (activation: string, context: ActivationContext) => unknown;
type UnscopedAction = {
  entry: Exclude<OwnedEntry, { behavior: "status" }>;
  activate: Activate;
};
export type ContributionOffer = ContributionModel & {
  source: () => ContributionSource;
};
export type ContributionSource = {
  key: string;
  target: () => Element | null;
  source: () => Element | null;
  read: () => ReadingOptions;
  activate: Activate | undefined;
  reading: ContributionReading;
  model: ContributionOffer;
  unscoped: UnscopedAction[];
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
  ) => Promise<boolean>;
  update: (options?: { focus?: string | null }) => void;
  unregister: () => void;
};
const text = (value: unknown) => String(value ?? "").trim();
let publishing = 0;
function readPublication(
  offered: { key: string; read: () => ReadingOptions; activate: Activate | undefined },
  previous: ContributionReading | null,
  source: () => ContributionSource,
) {
  // A command's control lookup cannot settle an older update during normalization.
  publishing++;
  try {
    const declared = offered.read();
    const reading = normalizeReading(declared, offered.key, previous);
    const unscoped: UnscopedAction[] = [];
    for (const entry of reading.entries) {
      if (entry.behavior === "status" || contributionOwnsCommand(entry)) continue;
      const activate = offered.activate;
      if (!activate)
        throw new TypeError(
          "An unscoped contribution action needs an activate function",
        );
      unscoped.push({ entry, activate });
    }
    const readingActions = new Map(
      (declared.readings ?? []).map(({ id, activate }) => [id, activate]),
    );
    const { readings, ...fields } = reading;
    // Each publication is a model of its own, compared by identity (`Equal`), since it
    // can carry a command its values don't show.
    const model = Equal.byReferenceUnsafe(
      Object.freeze({
        key: offered.key,
        reading: Object.freeze({ ...fields, hasReadings: readings.length > 0 }),
        source,
      }),
    );
    return { reading, readingActions, unscoped, model };
  } finally {
    publishing--;
  }
}
function publishReading(offered: ContributionSource) {
  Object.assign(
    offered,
    readPublication(offered, offered.reading, offered.model.source),
  );
  hearAvailability(offered);
}

// Whether each entry that owns a command is disabled, read through `get`, one atom per
// entry of a registration's current reading. A registration hears its entries' while it
// stands, and publishes again when one moves; every pass that paints keys reads them
// again, since a command's predicate may read a widget's nodes.
const registry = documentRuntime.registry;
const hearing = new Map<
  ContributionSource,
  { readonly atoms: readonly Atom.Atom<boolean>[]; readonly stop: () => void }
>();
function hearAvailability(offered: ContributionSource) {
  hearing.get(offered)?.stop();
  hearing.delete(offered);
  if (!contributions.has(offered)) return;
  const owning = offered.reading.entries.filter(contributionOwnsCommand);
  const atoms = owning.map((entry) =>
    Atom.make((get) => contributionCommandDisabled(get, entry)),
  );
  // Held before any subscription is made, so one that throws leaves those already made
  // for the next hearing to stop.
  const stops: (() => void)[] = [];
  hearing.set(offered, {
    atoms,
    stop: () => {
      for (const stop of stops) stop();
    },
  });
  // Hearing reads each entry's command, whose control lookup is part of publishing the
  // reading, so it settles no older update.
  publishing++;
  try {
    owning.forEach((entry, index) =>
      stops.push(
        registry.subscribe(atoms[index]!, (disabled) => {
          if (entry.disabled !== disabled) offered.registration.update();
        }),
      ),
    );
  } finally {
    publishing--;
  }
}

const contributions = new Set<ContributionSource>();
// A subscriber asks its renderer to draw the change and returns the promise of that
// draw, which a landing waits for before it reads the controls drawn (`drawn`).
const listeners: Set<() => unknown> = new Set();
let owed = false;
let drawn: Promise<unknown> = Promise.resolve();
const changed = () => {
  owed = true;
  afterScript(settle);
};
function settle() {
  if (!owed || publishing) return;
  owed = false;
  drawn = Promise.all(Array.from(listeners, (listener) => listener()));
}

export const contributionEntries = () => contributions.values();
// A refresh that moves an entry publishes its registration again, which hears its new
// reading, so the pass reads the registrations heard as it began, each until one of its
// own entries' moves replaces it. An entry whose reading fails is reported, and every
// other one is still read.
watchCommandAvailability(() => {
  for (const [offered, heard] of [...hearing])
    for (const atom of heard.atoms) {
      if (hearing.get(offered) !== heard) break;
      try {
        registry.refresh(atom);
      } catch (error) {
        reportError(error);
      }
    }
});
// A render that reads every contribution presents whatever change was owed.
export function presentingContributions() {
  owed = false;
}
export function watchContributions(listener: () => unknown) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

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
  // now; consumers call it each time, so a function target follows its live anchor.
  const targetOf = typeof target === "function" ? target : () => target;
  const sourceOf =
    source === target ? targetOf : typeof source === "function" ? source : () => source;
  const sourceCapability = () => offered;
  const publication = readPublication(
    { key: owner, read, activate },
    null,
    sourceCapability,
  );

  const entry = (entryKey: string) =>
    offered.reading.entries.find((candidate) => candidate.key === entryKey) ?? null;
  const control = (
    entryKey: string,
    surface: ContributionSurface | null = null,
    visible: boolean = false,
  ) => {
    settle();
    return contributionControl(offered, entryKey, surface, visible);
  };
  let owedFocus: string | null = null;
  // Once the script's render has drawn, on the control it left. The user is handed
  // across from what the update replaced, a return.
  const landFocus = async () => {
    settle();
    await drawn;
    const key = owedFocus;
    owedFocus = null;
    if (key == null) return;
    const destination = control(key, null, true);
    if (destination) focusContributionControl(destination, "return");
  };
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
        (contributionOwnsCommand(current)
          ? contributionCommandDisabled(readAtom, current)
          : current.disabled) ||
        current.behavior === "status"
      )
        return false;
      const activationContext = { ...context, entry: current };
      const command = contributionCommand(current);
      const run = command && commandRun(command.row, command.binding);
      if (command && run) {
        const { row, route } = command;
        invoke({ id: route?.id ?? row.id, row, entry: { route } }, run);
      } else if (!command) {
        const action = offered.unscoped.find(({ entry }) => entry === current);
        if (!action) return false;
        action.activate(action.entry.activation, activationContext);
      }
      return true;
    },
    activateReading(id) {
      const activate = offered.readingActions.get(id);
      if (!activate) return false;
      activate();
      return true;
    },
    // Puts the user on the entry's control, saying what moved them (dom/focus.js,
    // `focusDestination`), once the current surface has drawn it.
    async focus(entryKey, cause, surface = null) {
      changed();
      settle();
      await drawn;
      const destination = control(text(entryKey), surface, true);
      if (!destination) return false;
      focusContributionControl(destination, cause);
      return true;
    },
    // A focus asked for with an update lands when the script's render does, on the
    // control that render leaves: two updates in one script (an undo shown pending, then
    // its publication) render once rather than painting the step between them.
    update({ focus = null } = {}) {
      publishReading(offered);
      if (focus != null) {
        owedFocus = text(focus);
        afterScript(landFocus);
      }
      changed();
    },
    unregister() {
      if (!contributions.delete(offered)) return;
      hearAvailability(offered);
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
  hearAvailability(offered);
  changed();
  return registration;
}
