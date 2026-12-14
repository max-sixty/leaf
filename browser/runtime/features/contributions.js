/* Compiled from contributions.ts by build/typescript.mjs; edit that file. */ /* One current reading and activation capability for every contributed page action.
   The registration owns data and commands; shared control views retain browser
   capabilities, and each subscribed renderer owns its own paint and geometry.
   Changes in one script publish once. Each subscriber asks its renderer to draw them
   and returns the promise of that draw: the margin draws on the annotations presenter's
   pass, at the end of the task that changed them, so a press paints the margin once.
   A focus asked with an update, or by `focus`, lands once those draws have committed,
   on the control they left, still in that task. A control lookup in the same script
   finds the controls already drawn and none about to be. */
import { afterScript } from "../base/rendering.js";
import { followKeys, invalidateKeys,               } from "../base/state-atom.js";
import {
  contributionControl,
  contributionContains,
  contributionHasCurrentLocation,
  focusContributionControl,
  forgetContributionControls,
} from "./contribution-controls.js";
import { focusDestination } from "../dom/focus.js";
import { normalizeContributionReading } from "../base/contribution-model.js";








// The control the press was on, which a command the entry runs records as its origin.




































const text = (value         ) => String(value ?? "").trim();
function readPublication(
  offered                                                                             ,
  source                          ,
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
  });
  return { reading, readingActions, model };
}
function publishReading(offered                    ) {
  Object.assign(offered, readPublication(offered, offered.model.source));
}

const contributions = new Set                    ();
// A subscriber asks its renderer to draw the change and returns the promise of that
// draw, which a landing waits for before it reads the controls drawn (`drawn`).
const listeners                     = new Set();
let owed = false;
let drawn                   = Promise.resolve();
// The key a reading of the contributions follows them by in the document's keyed
// invalidation (base/state-atom.js, `followKeys`), which each change to them moves at
// once, so a reading in the same script, as the margin's inventory, reads the change.
const CONTRIBUTIONS = "contributions";
/** Has the reading `get` belongs to read again once a contribution comes, changes or
 *  goes. */
export const followContributions = (get          ) => followKeys(get, [CONTRIBUTIONS]);
const changed = () => {
  invalidateKeys([CONTRIBUTIONS]);
  owed = true;
  afterScript(settle);
};
function settle() {
  if (!owed) return;
  owed = false;
  drawn = Promise.all(Array.from(listeners, (listener) => listener()));
}

export const contributionEntries = () => contributions.values();
// A render that reads every contribution presents whatever change was owed.
export function presentingContributions() {
  owed = false;
}
export function watchContributions(listener               ) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}


export function registerContribution({
  key,
  target,
  source = target,
  read,
  activate,
}





 )                           {
  const owner = text(key);
  if (!owner) throw new TypeError("A contribution needs a key");
  // A target is an element or a function returning the one that anchors the action
  // now; consumers call it each time, so a function target follows its live anchor.
  const targetOf = typeof target === "function" ? target : () => target;
  const sourceOf =
    source === target ? targetOf : typeof source === "function" ? source : () => source;
  const sourceCapability = () => offered;
  const publication = readPublication({ key: owner, read, activate }, sourceCapability);

  const entry = (entryKey        ) =>
    offered.reading.entries.find((candidate) => candidate.key === entryKey) ?? null;
  const control = (
    entryKey        ,
    surface                             = null,
    visible          = false,
  ) => {
    settle();
    return contributionControl(offered, entryKey, surface, visible);
  };
  let owedFocus                = null;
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
  const registration                           = Object.freeze({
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
      forgetContributionControls(offered);
      changed();
    },
  });
  const offered                     = {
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
