/* A widget's commands, checked before they are submitted. Presentation belongs to the
   composition root; its callback runs after the command is drawn. */
import { actionForWidget } from "../../state/pending/model.js";
import { applicationState, readApplication } from "../../state/semantic-state.js";
import { Effect, Layer, type Atom } from "/vendor/effect-ui.js";
import { unitOf } from "../../state/registry-contract.js";
import type { DraftPayload } from "../drafts.js";
import type { Command, Event, PendingCommand } from "../../../types/domain.js";
import type {
  WidgetDescriptor,
  createSemanticApplication,
} from "../../state/semantic-application.js";
import { readAtom } from "../../base/state-atom.js";
import { standingActs, undoCandidates } from "../../state/widget-reading.js";
import type { WidgetIdentity } from "../../state/widget-output.js";
import { widgetDescriptorFor } from "../widget-descriptors.js";
import { elementById } from "../../readings/passages.js";
import { changedSettings, settingsSaid } from "../recorded-settings.js";
import { loadDraft, saveDraft, widgetDraft } from "../drafts.js";
import { CommandDispatch, Sending, Undo } from "../app-services.js";
import { Notifications } from "../../transport/notifications.js";
import { deriveEventId } from "../../shared/event-id.js";
import { makeFirstClick } from "./first-click.js";

/** The log's event for a gesture: null once refused, undefined if unsent or taken back. */
export type Answer = Event | null | undefined;
/** A gesture on its way to the log, and what became of it. */
export type Sent = Readonly<{
  event: Command;
  answer: Promise<Answer>;
  resolve: (accepted: Answer) => void;
}>;
/** Sends a gesture: its answer, or null where the page can't take it. */
export type Post = (event: PendingCommand) => Sent["answer"] | null;
type Application = ReturnType<typeof createSemanticApplication>;
export type UndoCandidate = Atom.Type<
  ReturnType<Application["selectWidget"]>["atom"]
>["actions"][string]["undo"][number];
/** A widget's command (`action` or `undo`). Admission judges each registry-declared
 * detail schema. An action's `summary` names the gesture in the widget's words: the one
 * name Leaf acknowledges it by once the log admits it, and names it by when the user
 * undoes it. */
export type WidgetCommand =
  | { kind: "undo"; target: string }
  | {
      kind: "action";
      verb: string;
      detail?: Record<string, unknown>;
      attempt?: string;
      summary?: string;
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
        .filter(
          ({ event, in_force }) =>
            in_force && event.widget === widget && event.verb === verb,
        )
        .map(({ event }) => event) ?? [],
  );
  const order = ({ seq }: { seq?: number }) => seq ?? Infinity;
  return [...logged, ...shown]
    .filter(beside)
    .sort((a, b) => order(a) - order(b))
    .at(-1);
}

const wordsIn = (act: { detail?: unknown } | undefined) =>
  (act?.detail as { words?: readonly string[] } | undefined)?.words ?? [];

export const makeCommandDispatch = Effect.gen(function* () {
  const { send } = yield* Sending;
  const { retainGesture, withdraw } = yield* Undo;
  const notifications = yield* Notifications;
  const firstClick = yield* makeFirstClick;
  // The gestures a widget has recorded in this task, oldest first. What one update records
  // is one act of the user's, which ⌘Z takes back whole (records/undo.js).
  const together = new Map<string, string[]>();
  const dispatchWidget = (
    descriptor: WidgetDescriptor,
    command: WidgetCommand,
  ): Sent["answer"] | null => {
    const reading = readAtom(applicationState.selectWidget(descriptor).atom);
    if (command.kind === "undo") {
      const candidate = Object.values(reading.actions)
        .flatMap(({ undo }) => undo)
        .find((event) => event.id === command.target);
      return candidate ? withdraw(candidate) : null;
    }
    const { authoritative, document } = readApplication();
    const { revision } = document;
    if (revision === null) return null;
    // An adopted document lists every verb this widget declares; any other, such as a
    // misspelling, would otherwise be dropped without a word.
    const action = reading.actions[command.verb];
    if (!action)
      throw new Error(
        `<${descriptor.tag} id="${descriptor.id}"> cannot dispatch ${JSON.stringify(command.verb)}; its verbs are: ${Object.keys(reading.actions).join(", ") || "none"}`,
      );
    if (!action.available) return null;
    // Words an act takes off the widget go back to the field they were written in, ahead of
    // any there, as an undo of them does (records/undo.js). Newer words sent from that field
    // (`attempt`) are the answer the user wrote in their place.
    const verb = descriptor.declaration.verbs?.[command.verb];
    const unit = unitOf(verb, command.detail);
    const said =
      verb?.words && !command.attempt
        ? wordsIn(
            newestAct(
              authoritative,
              descriptor.id,
              command.verb,
              action.inForce.map(({ event }) => event),
              ({ detail }) => unitOf(verb, detail) === unit,
            ),
          )
        : [];
    // An act on a form goes by the settings it changed, read as it is drawn.
    const before = reading.state[command.verb];
    const changed = command.summary
      ? []
      : changedSettings(descriptor.tag, command, () =>
          before && "detail" in before ? before.detail : undefined,
        );
    const drawn = changed.length ? elementById(descriptor.id) : null;
    const summary = drawn ? settingsSaid(readAtom, drawn, changed) : command.summary;
    const entry = send(
      actionForWidget(
        descriptor,
        { ...command, ...(summary && { summary }) },
        revision,
      ),
    );
    if (!entry) return null;
    const target = deriveEventId(entry.event.attempt);
    firstClick.recorded(descriptor.id, () =>
      dispatchWidget(descriptor, { kind: "undo", target }),
    );
    const shown = standingActs(readAtom, descriptor.id, unit).flatMap(wordsIn);
    const returned = said.filter((words) => !shown.includes(words));
    if (returned.length) {
      const field = widgetDraft(descriptor.id, command.verb, unit);
      const begun = loadDraft(field)?.text;
      saveDraft(field, [...returned, begun].filter(Boolean).join("\n\n"));
    }
    const made = together.get(descriptor.id) ?? [];
    if (!together.size) queueMicrotask(() => together.clear());
    together.set(descriptor.id, [...made, entry.event.attempt]);
    if (made[0])
      retainGesture([...made, entry.event.attempt], { act: { id: made[0] } });
    const { wrote } = command;
    if (wrote) retainGesture(entry.event.attempt, { wrote });
    // A widget's gesture is announced by the name the widget gave it, the name its undo
    // is announced by too. The live region alone says it: the pick is drawn where the
    // user made it.
    if (summary)
      void entry.answer.then((admitted) => {
        if (admitted) notifications.announce(summary);
      });
    return entry.answer;
  };
  const resolveActionDescriptor = (
    identity: Pick<WidgetIdentity, "id" | "tag">,
  ): WidgetDescriptor | null => {
    const descriptor = widgetDescriptorFor(identity);
    return descriptor?.declaration.verbs ? descriptor : null;
  };
  const recordWidgetAction = (
    identity: Pick<WidgetIdentity, "id" | "tag">,
    action: {
      verb: string;
      detail?: Record<string, unknown>;
      summary?: string;
      attempt?: string;
      wrote?: Wrote;
    },
  ) => {
    const descriptor = resolveActionDescriptor(identity);
    if (!descriptor) return null;
    return dispatchWidget(descriptor, {
      kind: "action",
      verb: action.verb,
      ...(action.detail && { detail: action.detail }),
      ...(action.summary && { summary: action.summary }),
      ...(action.attempt && { attempt: action.attempt }),
      ...(action.wrote && { wrote: action.wrote }),
    });
  };
  const takeBackWidgetAction = (
    identity: Pick<WidgetIdentity, "id" | "tag">,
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
});
export const commandDispatchLayer = Layer.effect(CommandDispatch, makeCommandDispatch);
