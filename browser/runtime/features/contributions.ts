/* One current reading and activation capability for every contributed page action.
   The registration owns data and commands; shared control views retain browser
   capabilities, and each subscribed renderer owns its own paint and geometry.
   Changes in one script publish once. Immediate updates settle subscribed renderers
   synchronously before focus or control lookup, without selecting a layout here. A
   renderer that draws with Effect UI, as the Page Map does, draws what a settle gives it
   a microtask later, before the next frame, so a lookup on its surface in the same
   script finds the controls it already drew and none it is about to. */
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
import { focusDestination, focused } from "../dom/focus.js";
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
  ) => boolean;
  update: (options?: { immediate?: boolean; focus?: string | null }) => void;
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
    const model = Object.freeze({
      key: offered.key,
      reading: Object.freeze({ ...fields, hasReadings: readings.length > 0 }),
      source,
    });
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
}

const contributions = new Set<ContributionSource>();
const listeners: Set<(options: { immediate: boolean }) => void> = new Set();
let owed = false;
const changed = () => {
  owed = true;
  afterScript(settle);
};
function settle({ immediate = false } = {}) {
  if (!owed || publishing) return;
  owed = false;
  for (const listener of listeners) listener({ immediate });
}

export const contributionEntries = () => contributions.values();
// Private command closures are invalidated by paintKeys. Refresh only a changed
// projection, before native controls and shortcut attributes consume that reading.
watchCommandAvailability(() => {
  for (const offered of contributions)
    if (
      offered.reading.entries.some(
        (entry) =>
          contributionOwnsCommand(entry) &&
          entry.disabled !== contributionCommandDisabled(entry),
      )
    )
      offered.registration.update({ immediate: true });
});
// A render that reads every contribution presents whatever change was owed.
export function presentingContributions() {
  owed = false;
}
export function watchContributions(
  listener: (options: { immediate: boolean }) => void,
) {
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
  const landFocus = () => {
    const key = owedFocus;
    owedFocus = null;
    if (key == null) return;
    // The update already asked for its render. Finish it and use its retained control;
    // an explicit arrival would publish the same reading again. The user is handed
    // across from what the update replaced, a return.
    settle({ immediate: true });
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
          ? contributionCommandDisabled(current)
          : current.disabled) ||
        current.behavior === "status"
      )
        return false;
      const activationContext = { ...context, entry: current };
      const command = contributionCommand(current);
      const run = command && commandRun(command.row, command.binding);
      if (command && run) {
        const { row, route } = command;
        invoke(
          { id: route?.id ?? row.id, row, entry: { route } },
          run,
          context.origin ?? focused(),
        );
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
    // `focusDestination`). The arrival draws the current surface before it reads the
    // control there.
    focus(entryKey, cause, surface = null) {
      changed();
      settle({ immediate: true });
      const destination = control(text(entryKey), surface, true);
      if (!destination) return false;
      focusContributionControl(destination, cause);
      return true;
    },
    // A focus asked for with an update lands when the script's render does, on the
    // control that render leaves: two updates in one script (an undo shown pending, then
    // its publication) render once rather than painting the step between them.
    update({ immediate = false, focus = null } = {}) {
      publishReading(offered);
      if (focus != null) {
        owedFocus = text(focus);
        afterScript(landFocus);
      }
      changed();
      if (immediate) {
        settle({ immediate: true });
      }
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
