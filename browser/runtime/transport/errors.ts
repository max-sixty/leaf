/* Errors the user should know about: one call raises each, whatever failed, and the
   chrome decides where it shows, so no producer chooses a seat or a flag.

   An error is something the user did that did not take, such as a send the server
   refused or an image the field could not attach. `raiseError` records it with the
   text field it concerns, where there is one, by the draft that field writes
   (`subject`), as a box that would not take a picture, and hands back a handle whose
   `clear()` takes it down once it no longer holds. An error nobody clears stays until the user dismisses it.
   A package's widget raises one with an `lf-error` event on the window, which carries
   only words.
   A condition that stands while a reading says so, such as the server refusing this
   tab's key or the agent's latest save failing its check, holds an error through
   `holdingError`, which raises it when the condition begins and clears it when it
   ends.

   An error about a text field stands at that field, covering the field's words and
   actions until the user comes back to them, by a key or an image there, a press on
   the cover or Resume writing (`g i`), or the field goes (`passErrorsAt`, `errorOver`;
   records/comment-field.js). An error about a draft's words (`draft`), as
   a refused send's are once they come back, stands the same way at whichever field
   holds that draft, so a field drawn afresh for it takes it up, and outlives the field
   it stood at. While no box on screen holds that draft, the
   panel's field says it as an error about nothing, with the words and press it adds
   there (`away`, `errorFace`); the Errors list keeps its own words. The floating panel's field
   also says an error about nothing, in its status's place while it is empty, until the
   user's first edit there (panel/field.js, `bind`). An error no field stands for, or one the user has
   passed, waits in the Errors list in the Leaf menu, with a dot on the Leaf icon, the
   Menu tab and the menu's Errors until the user opens the list (`seeErrors`), so the
   dots lead from the icon to the row. The user chose this over
   errors riding the passing notice, which fades after four seconds, gives way to
   whatever comes next, and goes unseen while the user types; and chose
   the cover at a passage's comment box over the error showing only as the Leaf icon's
   dot, which leaves nothing saying a refused send's words have come back.

   An error about no text field may offer the one press that recovers from it
   (`press`), as a refused send whose words came back out of view offers Resume
   writing, while that press can still act (its `stands`). The floating panel's field
   shows it after the error's words with the keys that would make it now, as it shows a
   notice's (panel/field-readings.js, `end`), and the Errors list offers it beside Dismiss. A
   text field's cover draws no press, so an error about one offers none.

   A screen reader hears each error as it is raised, unless its producer already says
   it aloud, as panel/page-status.js does a change of status. News and acknowledgements stay
   notices (notifications.js); an error is never one.

   Each error keeps the revision the page showed and the stack it was raised from
   (`revision`, `stack`), so whoever is handed a copy of it starts from the source and
   the code that raised it, however the page has moved on since (panel/errors-list.js,
   `report`).
   The tab's trace records it among the gestures that led to it (interaction-log.js). */
import { Context, Effect, Layer } from "/vendor/effect-ui.js";
import { type AtomRead, createStateAtom } from "../base/state-atom.js";
import { runtime } from "../state/context.js";
import { InteractionLog } from "./interaction-log.js";
import { Notifications } from "./notifications.js";
import type { NoticePress } from "./notifications.js";

export type RaisedError = Readonly<{
  id: number;
  message: string;
  subject: string | null;
  draft: string | null;
  away: ErrorAway | null;
  press: NoticePress | null;
  line: boolean;
  at: number;
  revision: number | null;
  stack: string;
  passed: boolean;
  seen: boolean;
}>;

/** What an error about a draft adds where no box on screen holds the draft: words after
 *  its own, and a press that reaches the draft. */
export type ErrorAway = Readonly<{ words: string | null; press: NoticePress | null }>;
export type ErrorHandle = Readonly<{ id: number; clear: () => void }>;
export type RaiseErrorOptions = {
  subject?: string | null;
  draft?: string | null;
  away?: ErrorAway | null;
  announce?: boolean;
  press?: NoticePress | null;
  /** Said on a line over the panel's field (`lineError`) rather than in it. */
  line?: boolean;
};

export type ErrorsService = Readonly<{
  raiseError: (message: string, options?: RaiseErrorOptions) => ErrorHandle;
  passErrors: (ids: readonly number[]) => void;
  passErrorsAt: (draft: string | null) => void;
  seeErrors: () => void;
  dismissError: (id: number) => void;
  dismissErrors: () => void;
  holdingError: (options?: { announce?: boolean }) => (message: string | null) => void;
}>;

// The list keeps the latest errors only; older ones have long stopped mattering.
const KEPT = 100;
const errors = createStateAtom<readonly RaisedError[]>(Object.freeze([]));

const publish = (next: readonly RaisedError[]) => {
  errors.set(Object.freeze(next.slice(0, KEPT)));
};

/** The standing errors, newest first. */
export const errorsAtom = errors.atom;

// Whether `error` is about the field that writes the draft `draft`, or about its words.
const about = (error: RaisedError, draft: string | null | undefined) =>
  draft != null && (error.subject === draft || error.draft === draft);

/** The newest error the panel says on a line over its field, whatever the field holds or
 *  says, until the user passes it: one naming what they did that was never sent. */
export const lineError = (get: AtomRead) =>
  get(errors.atom).find(({ passed, line }) => line && !passed) ?? null;

/** What `error` says and offers: its own, or with what it adds where it is about a draft
 *  no box on screen holds (`away`). */
export const errorFace = (error: RaisedError, away: boolean) =>
  away && error.away
    ? {
        message: error.away.words
          ? `${error.message}. ${error.away.words}`
          : error.message,
        press: error.away.press,
      }
    : { message: error.message, press: error.press };

/** The newest error the user has not come back to about the text field that writes
 *  the draft `draft`, or about that draft's words, which covers its words, read through
 *  `get`. */
export const errorOver = (get: AtomRead, draft: string | null | undefined) =>
  get(errors.atom).find((error) => about(error, draft) && !error.passed) ?? null;

function createErrorsService({
  speak,
  beat,
  record,
}: {
  speak: (msg: string) => void;
  beat: (moment: "error") => void;
  record: (type: string, detail?: Record<string, unknown>) => void;
}): ErrorsService {
  let raised = 0;
  // Errors raised in one task are announced together: the live region keeps only the
  // last of several words written to it at once (notifications.js, `announce`).
  let unsaid: string[] = [];

  function raise(
    message: string,
    subject: string | null,
    say: boolean,
    replaced: number | null,
    press: NoticePress | null = null,
    draft: string | null = null,
    away: ErrorAway | null = null,
    line = false,
  ): ErrorHandle {
    const id = ++raised;
    if (say && !unsaid.length)
      queueMicrotask(() => {
        thisSpeak();
      });
    function thisSpeak() {
      speak(unsaid.map((said) => said.replace(/\.$/, "")).join(". "));
      unsaid = [];
    }
    if (say) unsaid.push(message);
    // Firefox ends a stack with a line break, which would open a blank line after it
    // wherever the stack is joined to other text, as a copied error is.
    const stack = (new Error(message).stack ?? "").trimEnd();
    record("error", { message, stack });
    publish([
      Object.freeze({
        id,
        message,
        subject,
        draft,
        away,
        press,
        line,
        at: Date.now(),
        revision: runtime.currentRevision ?? null,
        stack,
        passed: false,
        seen: false,
      }),
      ...errors.peek().filter((entry) => entry.id !== replaced),
    ]);
    // An error about no field is the panel's to say, and its Leaf icon shakes at it.
    if (!subject && !draft) beat("error");
    return Object.freeze({ id, clear: () => dismissErrorFn(id) });
  }

  function raiseErrorFn(
    message: string,
    {
      subject = null,
      draft = null,
      away = null,
      announce: speak = true,
      press = null,
      line = false,
    }: RaiseErrorOptions = {},
  ) {
    return raise(message, subject, speak, null, press, draft, away, line);
  }

  function passErrorsFn(ids: readonly number[]) {
    if (errors.peek().some((entry) => ids.includes(entry.id) && !entry.passed))
      publish(
        errors
          .peek()
          .map((entry) =>
            ids.includes(entry.id) && !entry.passed
              ? Object.freeze({ ...entry, passed: true })
              : entry,
          ),
      );
  }

  function passErrorsAtFn(draft: string | null) {
    passErrorsFn(
      errors
        .peek()
        .filter((entry) => about(entry, draft))
        .map((entry) => entry.id),
    );
  }

  function seeErrorsFn() {
    if (errors.peek().some((entry) => !entry.seen))
      publish(
        errors
          .peek()
          .map((entry) =>
            entry.seen ? entry : Object.freeze({ ...entry, seen: true }),
          ),
      );
  }

  function dismissErrorFn(id: number) {
    if (errors.peek().some((entry) => entry.id === id))
      publish(errors.peek().filter((entry) => entry.id !== id));
  }

  function dismissErrorsFn() {
    if (errors.peek().length) publish([]);
  }

  function holdingErrorFn({ announce: speak = true } = {}) {
    let held: ErrorHandle | null = null;
    let said: string | null = null;
    return (message: string | null) => {
      if (message === said) return;
      if (message) held = raise(message, null, speak, held?.id ?? null);
      else {
        held?.clear();
        held = null;
      }
      said = message;
    };
  }

  return {
    raiseError: raiseErrorFn,
    passErrors: passErrorsFn,
    passErrorsAt: passErrorsAtFn,
    seeErrors: seeErrorsFn,
    dismissError: dismissErrorFn,
    dismissErrors: dismissErrorsFn,
    holdingError: holdingErrorFn,
  };
}

export class Errors extends Context.Service<Errors, ErrorsService>()("leaf/Errors") {
  static readonly layer = Layer.effect(
    Errors,
    Effect.gen(function* () {
      const notifications = yield* Notifications;
      const interactionLog = yield* InteractionLog;
      const service = createErrorsService({
        speak: notifications.announce,
        beat: (moment) => notifications.gesture(moment),
        record: interactionLog.record,
      });
      // A widget raises an error about no text field from outside Leaf's helpers: an
      // `lf-error` event on the window whose `detail` is the words, as `lf-announce`
      // carries words for a listener. A detail that is no words throws here, so the
      // page reports it rather than leave the user untold.
      const onLfError = (event: CustomEvent<string>) => {
        if (typeof event.detail !== "string" || !event.detail)
          throw new TypeError(
            "leaf: an lf-error event's detail is the words to tell the user",
          );
        service.raiseError(event.detail);
      };
      addEventListener("lf-error", onLfError);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          window.removeEventListener("lf-error", onLfError);
          publish([]);
        }),
      );
      return service;
    }),
  );
}
