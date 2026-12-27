/* The gestures a tab sends: their ledger, posting one, and a widget's commands, checked
   before they are submitted. Presentation belongs to the composition root; its
   callbacks run after the ledger publishes the command synchronously.

   A widget's action, and an undo of one, carries what the widget says of its
   question as the gesture leaves its state (`awaits`): the ledger asks the widget
   (`widgetAnswered`) as it takes the gesture, and publishes the gesture with its word
   before transport sends it. */
import { actionForWidget, isThreadEvent } from "../../state/pending/model.js";
import { createPendingLedger } from "./state.js";
import { applicationState, readApplication } from "../../state/semantic-state.js";
import type { Atom } from "/vendor/effect-ui.js";
import { newAttempt } from "../../state/storage.js";
import { unitOf } from "../../state/registry-contract.js";
import { getService } from "../../base/document-context.js";
import { ServerClock } from "../../state/clock.js";
import { ServerClient } from "../../transport/server-client.js";
import { InteractionLog } from "../../transport/interaction-log.js";
import { Errors } from "../../transport/errors.js";
import { messageText } from "../thread/messages.js";
import { widgetAnswered } from "../questions/answer.js";
import type { DraftPayload } from "../drafts.js";
import type { Event, PendingCommand } from "../../../types/domain.js";
import type {
  WidgetDescriptor,
  createSemanticApplication,
} from "../../state/semantic-application.js";
import type { DeliveryHandle } from "./state.js";
import { readAtom } from "../../base/state-atom.js";
import { undoCandidates } from "../../state/widget-reading.js";
import type { WidgetIdentity } from "../../state/widget-output.js";
import { widgetDescriptorFor } from "../widget-descriptors.js";
import { loadDraft, saveDraft, widgetDraft } from "../drafts.js";

type Application = ReturnType<typeof createSemanticApplication>;
export type UndoCandidate = Atom.Type<
  ReturnType<Application["selectWidget"]>["atom"]
>["actions"][string]["undo"][number];
/** A widget's command (`action` or `undo`). Admission judges each registry-declared
 * detail schema. An action's `says` names the gesture in the widget's words: the one
 * name Leaf acknowledges it by once the log admits it, and names it by when the user
 * undoes it. */
export type WidgetCommand =
  | { kind: "undo"; target: string }
  | {
      kind: "action";
      verb: string;
      detail?: Record<string, unknown>;
      attempt?: string;
      says?: string;
      through?: number;
      wrote?: Wrote;
    };
/** The draft an action was sent from, as it stood. */
export type Wrote = { ctx: string; text: string; payload?: DraftPayload };

/** The user's newest act of `widget`'s `verb` that `beside` admits, of those the page
 *  draws (`shown`) and those in the active revision's view: a page showing an older
 *  version draws no act made since. One on its way to the log is newer than any it holds. */
function newestAct(
  state: ReturnType<typeof readApplication>["authoritative"],
  widget: string,
  verb: string,
  shown: readonly UndoCandidate[],
  beside: (act: { detail?: unknown }) => boolean,
) {
  const view = state?.browser.views[String(state.active.revision)];
  const logged = [view?.document.projection, view?.thread.projection].flatMap(
    (projection) =>
      projection?.entries
        .map(({ event }) => event)
        .filter(
          (event) =>
            event.widget === widget &&
            event.verb === verb &&
            projection.desired.includes(event.id),
        ) ?? [],
  );
  const order = ({ seq }: { seq?: number }) => seq ?? Infinity;
  return [...logged, ...shown]
    .filter(beside)
    .sort((a, b) => order(a) - order(b))
    .at(-1);
}

const wordsIn = (act: { detail?: unknown } | undefined) =>
  (act?.detail as { words?: readonly string[] } | undefined)?.words ?? [];

/** The gestures this tab has sent that the log hasn't answered. */
export function createCommandLedger() {
  const submitted = new Set();
  return createPendingLedger({
    newAttempt,
    enqueue: (event) => {
      // Capture local Send before publication or a prior transport can delay it.
      // Retrying the same attempt does not begin another response-time interval.
      if (!submitted.has(event.attempt)) {
        submitted.add(event.attempt);
        getService(InteractionLog).record("event_submit", {
          kind: event.kind,
          attempt: event.attempt,
        });
      }
      return applicationState.enqueue(event, getService(ServerClock).saidNow(), {
        plainText:
          isThreadEvent(event) || event.kind === "edit"
            ? messageText(event)
            : undefined,
        launching: getService(ServerClient).writeLaunchesAgent(),
        answered: widgetAnswered,
      });
    },
  });
}

export function createSender({
  ledger,
  afterEnqueue,
}: {
  ledger: ReturnType<typeof createCommandLedger>;
  afterEnqueue: (entry: DeliveryHandle) => void;
}) {
  const send = (event: PendingCommand) => {
    const entry = ledger.enqueue(event);
    if (!entry) {
      getService(Errors).raiseError(
        `Not sent — attempt ${event.attempt} is already in use`,
      );
      return null;
    }
    afterEnqueue(entry);
    return entry;
  };
  const post = (event: PendingCommand) => send(event)?.answer ?? Promise.resolve(null);
  return { send, post };
}

export function createCommandDispatch({
  send,
  sent,
  withdraw,
}: {
  send: ReturnType<typeof createSender>["send"];
  sent: (entry: DeliveryHandle, wrote: Wrote | undefined) => void;
  withdraw: (event: UndoCandidate) => Promise<Event | null> | null;
}) {
  const dispatchWidget = (descriptor: WidgetDescriptor, command: WidgetCommand) => {
    const reading = readAtom(applicationState.selectWidget(descriptor).atom);
    if (command.kind === "undo") {
      const candidate = Object.values(reading.actions)
        .flatMap(({ undo }) => undo)
        .find(
          (event) =>
            ("attempt" in event && event.attempt === command.target) ||
            event.id === command.target,
        );
      return candidate ? withdraw(candidate) : null;
    }
    const { authoritative, document } = readApplication();
    const { revision } = document;
    if (revision === null) return null;
    // An adopted document lists every verb the user sends from this widget; any other,
    // a misspelling or an agent's verb, would otherwise be dropped without a word.
    const action = reading.actions[command.verb];
    if (!action)
      throw new Error(
        `<${descriptor.tag} id="${descriptor.id}"> cannot dispatch ${JSON.stringify(command.verb)}; its user verbs are: ${Object.keys(reading.actions).join(", ") || "none"}`,
      );
    if (!action.available) return null;
    // Words an act takes out of the user's answer go back to the field they were written
    // in, ahead of any there, as an undo of them does (records/undo.js). Newer words sent
    // from that field (`attempt`) are the answer the user wrote in their place.
    const verb = descriptor.declaration.verbs?.[command.verb];
    const unit = unitOf(verb, command.detail);
    const returned =
      verb?.words && !command.attempt
        ? wordsIn(
            newestAct(
              authoritative,
              descriptor.id,
              command.verb,
              action.inForce.map(({ event }) => event),
              ({ detail }) => unitOf(verb, detail) === unit,
            ),
          ).filter((words) => !wordsIn(command).includes(words))
        : [];
    const entry = send(actionForWidget(descriptor, command, revision));
    if (!entry) return null;
    if (returned.length) {
      const field = widgetDraft(descriptor.id, command.verb, unit);
      const begun = loadDraft(field)?.text;
      saveDraft(field, [...returned, begun].filter(Boolean).join("\n\n"));
    }
    sent(entry, command.wrote);
    return entry.answer;
  };
  const resolveActionDescriptor = (
    identity: WidgetIdentity,
  ): WidgetDescriptor | null => {
    const descriptor = widgetDescriptorFor(identity);
    return descriptor?.declaration.verbs ? descriptor : null;
  };
  const recordWidgetAction = (
    identity: WidgetIdentity,
    action: {
      verb: string;
      detail?: Record<string, unknown>;
      says?: string;
      attempt?: string;
      through?: number;
      wrote?: Wrote;
    },
  ) => {
    const descriptor = resolveActionDescriptor(identity);
    if (!descriptor) return null;
    return dispatchWidget(descriptor, {
      kind: "action",
      verb: action.verb,
      ...(action.detail && { detail: action.detail }),
      ...(action.says && { says: action.says }),
      ...(action.attempt && { attempt: action.attempt }),
      ...(action.through !== undefined && { through: action.through }),
      ...(action.wrote && { wrote: action.wrote }),
    });
  };
  const takeBackWidgetAction = (
    identity: WidgetIdentity,
    args: { verb: string; unit?: string },
  ) => {
    const descriptor = resolveActionDescriptor(identity);
    if (!descriptor) return null;
    const { state, actions } = readAtom(applicationState.selectWidget(descriptor).atom);
    const units = undoCandidates(actions[args.verb]);
    const verbState = state[args.verb];
    const candidate =
      verbState && "units" in verbState
        ? units.get(args.unit ?? "")
        : units.values().next().value;
    if (!candidate) return null;
    return withdraw(candidate);
  };
  return Object.freeze({
    dispatchWidget,
    recordWidgetAction,
    takeBackWidgetAction,
  });
}
