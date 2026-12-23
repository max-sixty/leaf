/* Compiled from editor-sessions.ts by build/typescript.mjs; edit that file. */ /* Editing sessions: one for each draft the user edits, outliving any field that shows it.

   A draft's words live in the draft store (drafts.ts), which every field showing the
   draft follows. What editing it keeps besides lives in its session: the field that
   presents it, whose words, caret and undo history (`LeafText.held`) the next field to
   present the session takes up where it shows the same words; whether the user is in
   that field, or was as a draw took it away (`userIn`), which tells the next field's
   owner to put them back in it; an image upload, which lands in whichever field
   presents the session when its bytes have arrived, with a press of Send made meanwhile,
   unless the draft changes or the box is put away first; a dictation, which writes
   into that field; and whether the user is writing there (`engaged`). Words an input
   method is composing as a field is replaced aren't held: the next field shows them as
   typed, and the user converts them again.

   A session is keyed by what it edits (`SessionKey`): a box's draft, as a thread's
   reply's (`reply:<key>`), or the comment box's own key whatever passage it stands on.
   A field names its session on the box it stands in, and its Send on itself
   (`data-lf-session`, `sessionAt`), so a listener finds the session a node belongs to
   from the node, even a Send a draw has taken out of the page.

   A session lives while anything holds it (`RcMap`): a field presenting it, in its
   Mount's scope (`attach`), the user engaged in it, an upload running in it, or an owner
   keeping it in its own scope (`keep`), as the comment surface and the floating panel
   keep theirs for the page's life. It holds nothing once the last of those lets go,
   and a batch of arrivals takes the old field away before it connects the new one
   (dom/arrivals.ts), so a field replaced while nothing else holds its session takes up
   no caret or history: a box the user is writing in is engaged. A dictation holds
   nothing: a microphone left listening once its last box had gone, with no owner
   bringing the session to another, would listen with no control in sight.

   The user writing in a box is the user's own act, so only that begins engagement: words
   typed, a press in the box, a Tab into it, or a command that takes them there (`c`,
   Enter on a thread, Dictate; `engage`). A caret alone is not that act: the one an
   opening places (records/thread/focus.js, `openingPart`) begins nothing, so a thread
   settled meanwhile leaves the margin as it would for a reader. A caret landing on
   words the box already holds does begin it, since those words are the user's draft. A
   press away from the box ends it, and stops its dictation, except a press within the
   thread whose reply it is, as on the thread's controls and messages, and a drag into or
   out of the box; the draft it writes settling ends it, as a send's acceptance does,
   though not the send itself, which a refusal may still give back; and its owner ends
   it, as Resolve does (`end`). Thread
   presentation reads engagement (`engagedAtom`, records/thread/replies.js,
   `replyIsEditing`). */
import {
  Atom,
  AtomRegistry,
  Context,
  Effect,
  FiberMap,
  FiberSet,
  Layer,
  RcMap,
  Scope,
} from "/vendor/effect-ui.js";
import { unhandledKeyedRunner, unhandledRunner } from "../base/effect-runtime.js";
import { holdRendering } from "../base/rendering.js";
import {
  invalidate,
  invalidation,
  readAtom,

} from "../base/state-atom.js";
import { focusDestination, onCurrentLocation } from "../dom/focus.js";
import { drawn } from "../dom/focus-targets.js";
import { onPressAway } from "../dom/press.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { entryInputCount } from "../dom/user-inputs.js";
import { describeFailure } from "../lib/exception.js";
import { closestAcross } from "../lib/shadow-tree.js";
import { applicationState } from "../state/semantic-state.js";
import { Errors } from "../transport/errors.js";
import { ServerClient } from "../transport/server-client.js";
import { Notifications } from "../transport/notifications.js";

import { readAttachedMedia, scopedMediaUrl, writeAttachedMedia } from "./media.js";
import {
  activeDraft,
  activeDraftRecord,
  draftAtom,
  draftHasContent,
  saveDraft,
} from "./drafts.js";

import { THREAD, threadPart } from "./thread/selectors.js";

/** What a field holds as data another field takes up: its words, with whatever else its
 *  kind keeps, as `<leaf-text>` keeps its caret and undo history
 *  (annotations/composing/text-field.js, `FieldHeld`). */

/** A field presenting a session, a `leaf-text` (annotations/composing/text-field.js), by
 *  what a session reads of it and does to it. */










/** What a session is keyed by: a draft's or the comment box's name. */

/** What a box shows while its draft holds nothing (`text`), and what a draft started
 *  from those words keeps beside them (`payload`, records/drafts.js): a rewrite shows
 *  its message's words, and a draft started from them keeps the message's content
 *  version they come from. */

/** A field presenting a session: the field, the draft it writes, which an error about
 *  an upload into it is about (transport/errors.js), what its box holds while that
 *  draft holds nothing (`blank`), and how it puts on its draft the pictures an upload
 *  brought, as a step of the box's history, showing the newest while the user's word on
 *  seeing it stands (`mayReveal`), with the press kept meanwhile (`send`), which lands
 *  the user on its thread where they have done nothing since (`lands`). */











/** What a field shows of its session: whether an upload runs in it; the press of Send
 *  kept until it lands, by whether the second send made it, or null (`send`); and where
 *  its dictation stands, with the words it says meanwhile and how it last failed. */









/** A session with no upload or dictation running, as one that isn't open reads. */
const IDLE_SESSION                 = Object.freeze({
  uploading: false,
  send: null,
  dictation: Object.freeze({ phase: "idle", status: "", failure: null }),
});
/** What the fields of the session `key` show of it (`SessionReading`), which a view
 *  follows through `get` and the sessions alone write: idle while none is open. Each
 *  stays in the registry for the document's life, as the reading of a draft does
 *  (drafts.js, `draftAtom`). */
export const sessionAtom = Atom.family((_key        ) =>
  Atom.make                (IDLE_SESSION).pipe(
    Atom.keepAlive,
    Atom.withEquality(
      (a                , b                ) =>
        a.uploading === b.uploading &&
        a.send === b.send &&
        a.dictation.phase === b.dictation.phase &&
        a.dictation.status === b.dictation.status &&
        a.dictation.failure === b.dictation.failure,
    ),
  ),
);

/** The attribute naming the session a box or its Send belongs to. */
export const SESSION = "data-lf-session";
/** The session the node stands in, by the box or Send naming it (`SESSION`). */
export const sessionAt = (node                         ) =>
  closestAcross(node ?? null, `[${SESSION}]`)?.getAttribute(SESSION) ?? null;

/** The sessions the user is writing in, by key. The engagement of each is written as it
 *  begins and as it ends, and nowhere else. */
const NONE_ENGAGED                      = new Set        ();
const engagements = Atom.make                     (NONE_ENGAGED).pipe(Atom.keepAlive);
export const engagedAtom                                 = engagements;




















































































export class EditorSessions extends Context.Service


 ()("leaf/EditorSessions") {
  static          layer = Layer.effect(
    EditorSessions,
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const errors = yield* Errors;
      const notifications = yield* Notifications;
      const { uploadMedia } = yield* ServerClient;

      // The sessions open now, by key, which plain readers ask: each is added by its
      // session's acquisition and taken out by its release.
      const live = new Map                     ();
      const sessions = yield* RcMap.make({
        lookup: (key            ) =>
          Effect.acquireRelease(
            Effect.sync(() => {
              const session          = {
                key,
                fields: [],
                last: null,
                in: false,
                released: false,
                steps: [],
                keeps: 0,
                upload: null,
                dictation: {
                  recognizer: null,
                  loading: false,
                  failure: "",
                  generation: 0,
                  words: "",
                  unshown: null,
                  stopRevision: null,
                },
              };
              live.set(key, session);
              return session;
            }),
            (session) =>
              Effect.sync(() => {
                cancelDictation(session);
                live.delete(session.key);
                registry.set(sessionAtom(session.key), IDLE_SESSION);
              }),
          ),
      });

      // Each hold on a session holds its entry in a scope: a field's in its Mount's
      // (`attach`), an owner's in its own (`keep`), an upload's while it runs, and the
      // user's engagement in a fiber under the session's key, until it ends.
      const entry = (key            ) => RcMap.get(sessions, key);
      const engaging = yield* FiberMap.make            ();
      const runEngaged = yield* FiberMap.runtime(engaging)       ().pipe(
        Effect.map(unhandledKeyedRunner),
      );
      const runUpload = yield* FiberSet.makeRuntimePromise       ();
      const runTask = yield* FiberSet.makeRuntime       ().pipe(
        Effect.map(unhandledRunner),
      );
      const holding =       (
        key            ,
        use                                                        ,
      ) => Effect.scoped(Effect.flatMap(entry(key), use));

      // The field presenting the session, which the user writes in: the one they came
      // into or acted in last among those standing, else the one standing longest.
      // Another field that comes meanwhile, as a surface drawing the thread again does,
      // shows the words and stands behind it until the user comes into it or the
      // presenting field goes.
      const presenting = (session         ) => session.fields.at(-1) ?? null;
      // A field coming to present the session takes up what the field that presented it
      // held, where it shows the same words, as a draft saved meanwhile from another tab
      // would not; a field another draft came to (`arrive`) holds a history started
      // afresh. Words a dictation wrote in the draft while no field showed them become
      // a step of that history, written in the field that went, whose edits no longer
      // reach the dictation as the user's own; and a dictation whose words the coming
      // field doesn't show stops there, as another writer changed them meanwhile. The
      // steps the owner recorded for the field's draft meanwhile go into its history.
      const carry = (session         , from                     , to              ) => {
        const { dictation } = session;
        const words = to.field.value;
        const before = dictation.unshown;
        dictation.unshown = null;
        if (from && from !== to) {
          if (from.field.value === before && words === dictation.words)
            from.field.edit(words);
          const held = from.field.held;
          if (held && held.text === words) to.field.adopt?.(held);
        }
        if (phase(session) !== "idle" && words !== dictation.words)
          cancelDictation(session);
        for (const { draft, undo, redo } of session.steps.splice(0))
          if (draft === to.draft) to.field.record(undo, redo);
      };
      // Moves as the field presenting a session changes, for a reading of `field`.
      const presentedFields = invalidation();
      const present = (session         , field              ) => {
        const at = session.fields.indexOf(field);
        if (at >= 0 && at === session.fields.length - 1) return;
        carry(session, presenting(session) ?? session.last, field);
        if (at >= 0) session.fields.splice(at, 1);
        session.fields.push(field);
        session.last = field;
        session.released = false;
        invalidate(presentedFields);
      };
      const publish = (session         ) =>
        registry.set(sessionAtom(session.key), readingOf(session));

      const attach = (key            , field              ) =>
        entry(key).pipe(
          Effect.flatMap((session) =>
            Effect.acquireRelease(
              Effect.sync(() => {
                if (presenting(session)) session.fields.unshift(field);
                else present(session, field);
                const listening = new AbortController();
                const { signal } = listening;
                // In `focusin`, never `focus`: taking up a held state can build the
                // field's editor, which moves focus inside its closed root, and the
                // browsers send no `focusin` for a node that passes focus on in its own
                // `focus` handler, so the page would never hear the user arrive
                // (annotations/composing/text-field.js). A control slotted into the
                // field is not the field.
                field.field.addEventListener(
                  "focusin",
                  (event) => {
                    if (event.target !== field.field) return;
                    present(session, field);
                    session.in = true;
                  },
                  { signal },
                );
                // A draw can drop focus before removing the field, as when a file
                // folds away its editor. Only a field still drawn was theirs to leave.
                field.field.addEventListener(
                  "blur",
                  () =>
                    queueMicrotask(() => {
                      if (presenting(session) === field && drawn(field.field))
                        session.in = false;
                    }),
                  { signal },
                );
                return listening;
              }),
              (listening) =>
                Effect.sync(() => {
                  listening.abort();
                  // Only the field presenting the session hands it on.
                  const handsOn = presenting(session) === field;
                  const at = session.fields.indexOf(field);
                  if (at >= 0) session.fields.splice(at, 1);
                  const next = presenting(session);
                  if (handsOn && next) {
                    carry(session, field, next);
                    session.last = next;
                    session.released = false;
                    invalidate(presentedFields);
                  }
                  stopUnshown(session);
                }),
            ),
          ),
          Effect.asVoid,
        );

      // ---------- engagement ----------
      const engage = (key        ) =>
        runEngaged(
          key,
          holding(key, (session) =>
            Effect.acquireRelease(
              Effect.sync(() => {
                registry.update(engagements, (keys) => new Set(keys).add(key));
                // Settled, not sent: a send masks the words and leaves them the
                // draft's, since a refusal gives them back.
                return registry.subscribe(draftAtom(key), (reading) => {
                  if (reading === null && !draftHasContent(key)) {
                    end(key);
                    cancelDictation(session);
                  }
                });
              }),
              (stop) =>
                Effect.sync(() => {
                  stop();
                  registry.update(engagements, (keys) => {
                    const next = new Set(keys);
                    next.delete(key);
                    return next;
                  });
                }),
            ).pipe(Effect.andThen(Effect.never)),
          ),
          { onlyIfMissing: true },
        );
      const end = (key        ) => runTask(FiberMap.remove(engaging, key));
      const engaged = (key        ) => registry.get(engagedAtom).has(key);

      // Focus arriving in a box begins the user's writing there where they are already
      // writing, the box holds words, or a Tab brought them in from outside it.
      const stopFocus = onCurrentLocation((node, cause, left) => {
        const key = sessionAt(node);
        const session = key === null ? null : live.get(key);
        if (key === null || !session) return;
        const field = session.fields.find((shown) => shown.field === node);
        const words = (field ?? presenting(session))?.field.value;
        if (engaged(key) || words || (cause === "step" && sessionAt(left) !== key))
          engage(key);
      });
      // The session a press keeps: the box's it lands in, or the reply's of the thread
      // it lands in, wherever the thread draws its reply.
      const pressKeeps = (target                         ) => {
        const node = target instanceof Element ? target : null;
        const key = sessionAt(node);
        if (key !== null) return key;
        const thread = closestAcross(node, THREAD);
        return thread ? sessionAt(threadPart(thread, "reply")) : null;
      };
      const stopPresses = onPressAway(
        ([node]) =>
          [...registry.get(engagedAtom)].some((key) => key !== pressKeeps(node)),
        ([node], [from]) => {
          const kept = [pressKeeps(node), pressKeeps(from)];
          for (const key of registry.get(engagedAtom)) {
            if (kept.includes(key)) continue;
            end(key);
            const session = live.get(key);
            if (session) cancelDictation(session);
          }
        },
      );

      // What the box `at` holds on its draft: the draft's words and payload, else its
      // blank. Words and pictures that come while no box shows the session join these,
      // so a draft they start keeps what the box's owner keeps beside its words, as a
      // rewrite keeps the message content version its words come from.
      const drafted = (at              ) => {
        if (!at.draft) return null;
        const { text, payload } = activeDraftRecord(at.draft) ?? at.blank;
        return { draft: at.draft, payload, ...readAttachedMedia(text) };
      };

      // ---------- uploads ----------
      // An upload holds the page's rendering from the paste to the picture standing in
      // the shelf (base/rendering.js), since the picture is the paste's result. It lands
      // in the field presenting the session once every picture has decoded, since one
      // decoding after its tile draws grows the tile and moves the shelf without input,
      // unless another draft came to the field since (`arrive`).
      const upload = (key            , images                 ) => {
        const mayReveal = retainUserIntent();
        return runUpload(
          holding(key, (session) =>
            Effect.gen(function* () {
              yield* Effect.acquireRelease(
                Effect.sync(() => holdRendering()),
                (release) => Effect.sync(() => release()),
              );
              const pending                    = { moved: false, send: null };
              yield* Effect.acquireRelease(
                Effect.sync(() => {
                  session.upload = pending;
                  publish(session);
                }),
                () =>
                  Effect.sync(() => {
                    if (session.upload === pending) session.upload = null;
                    publish(session);
                  }),
              );
              const subject = () =>
                (presenting(session) ?? session.last)?.draft ?? null;
              const generation = Atom.make((get) => {
                get(presentedFields);
                const draft = subject();
                return draft && activeDraft(get, draft)?.attempt;
              });
              const takeBack = () => {
                pending.send = null;
                publish(session);
              };
              yield* Effect.acquireRelease(
                Effect.sync(() => registry.subscribe(generation, takeBack)),
                (stop) => Effect.sync(stop),
              );
              const paths = yield* Effect.tryPromise({
                try: () => Promise.all(images.map((image) => uploadMedia(image))),
                catch: (error) => error,
              }).pipe(
                Effect.tapError((error) =>
                  Effect.sync(() =>
                    errors.raiseError(`Image not added — ${describeFailure(error)}`, {
                      subject: subject(),
                    }),
                  ),
                ),
                Effect.orElseSucceed(() => null),
              );
              if (!paths) return false;
              yield* Effect.promise(() =>
                Promise.all(
                  paths.map((path) => {
                    const picture = document.createElement("img");
                    picture.src = scopedMediaUrl(path);
                    return picture.decode().catch(() => {});
                  }),
                ),
              );
              if (pending.moved) {
                errors.raiseError(
                  "Image not added — the comment moved before it finished uploading",
                  { subject: subject() },
                );
                return false;
              }
              // The box presenting the session takes them as a step of its history;
              // where none stands, as once a card holding the box has closed, they go
              // on the draft the last box wrote, beside what it holds there.
              const field = presenting(session);
              const { send } = pending;
              if (field)
                field.land(
                  paths,
                  mayReveal,
                  send && {
                    alternate: send.alternate,
                    lands: send.inputs === entryInputCount(),
                  },
                );
              else {
                const held = session.last && drafted(session.last);
                if (!held) return false;
                saveDraft(
                  held.draft,
                  writeAttachedMedia(held.text, [...held.paths, ...paths]),
                  held.payload,
                );
              }
              notifications.announce(
                paths.length === 1 ? "Image added" : `${paths.length} images added`,
              );
              return true;
            }),
          ),
        );
      };
      const keepSend = (key            , send                ) => {
        const session = live.get(key);
        if (!session?.upload) return;
        session.upload.send =
          send === null ? null : { alternate: send, inputs: entryInputCount() };
        publish(session);
      };
      const arrive = (key            ) => {
        const session = live.get(key);
        if (!session) return;
        cancelDictation(session);
        if (session.upload) {
          session.upload.moved = true;
          session.upload = null;
          publish(session);
        }
        session.steps.length = 0;
        for (const { field } of session.fields) field.restartHistory?.();
        if (session.last && !session.fields.includes(session.last)) session.last = null;
      };
      const record = (
        key            ,
        draft        ,
        undo           ,
        redo           ,
      ) => {
        const session = live.get(key);
        const shown = session && presenting(session);
        if (shown?.draft === draft) shown.field.record(undo, redo);
        else session?.steps.push({ draft, undo, redo });
      };

      // ---------- dictation ----------
      // A dictation writes into the field presenting its session, or keeps the words it
      // heard while none does, as an owner carries the session from one field to the
      // next (`keep`) or a surface lets its thread go on elsewhere (`release`), for the
      // next to show at its next reading. It stops as the last field goes with nothing
      // carrying the session on, as a box put away does, and as a revision the page
      // shows meanwhile, a send, or the box closing would change the draft under it.
      // Words heard while no field shows the session, as its thread moves between
      // surfaces or the panel shows another view over its page box, go into the draft
      // the last field wrote, beside the pictures it holds, so the next field shows them
      // and a reload keeps them. Words another writer put in the draft meanwhile stop
      // the dictation rather than go under its words. Says whether the words went in.
      const writeUnshown = (session         , words        ) => {
        const { dictation } = session;
        const held = session.last && drafted(session.last);
        if (!held || held.text !== dictation.words) {
          cancelDictation(session);
          return false;
        }
        dictation.unshown ??= held.text;
        saveDraft(held.draft, writeAttachedMedia(words, held.paths), held.payload);
        return true;
      };
      const stopUnshown = (session         ) => {
        if (session.fields.length || session.keeps || session.released) return;
        cancelDictation(session);
        keepSend(session.key, null);
      };
      const shown = (session         ) => {
        const field = presenting(session)?.field;
        return field?.isConnected ? field : null;
      };
      const phase = ({ dictation }         )                 =>
        dictation.loading ? "starting" : (dictation.recognizer?.phase ?? "idle");
      const changed = (session         ) => {
        const { dictation } = session;
        if (phase(session) === "idle") {
          dictation.stopRevision?.();
          dictation.stopRevision = null;
        }
        publish(session);
      };
      function cancelDictation(session         ) {
        const { dictation } = session;
        dictation.stopRevision?.();
        dictation.stopRevision = null;
        dictation.generation += 1;
        const dirty = dictation.loading || Boolean(dictation.failure);
        dictation.loading = false;
        dictation.failure = "";
        dictation.recognizer?.cancel();
        if (dirty) changed(session);
      }
      const dictate = async (key            , from             ) => {
        const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
        const session = live.get(key);
        const pressed = from
          ? session?.fields.find(({ field }) => field === from)
          : session && presenting(session);
        if (!Recognition || !session || !pressed) return;
        present(session, pressed);
        const field = shown(session);
        if (!field) return;
        const { dictation } = session;
        dictation.words = field.value;
        if (dictation.loading) return cancelDictation(session);
        if (dictation.recognizer && dictation.recognizer.phase !== "idle")
          return dictation.recognizer.stop();
        focusDestination(field, "return");
        engage(key);
        const revision = applicationState.peek().document.revision;
        dictation.stopRevision ??= applicationState
          .select((root) => root.document.revision)
          .subscribe((next) => {
            if (next !== revision) cancelDictation(session);
          });
        if (!dictation.recognizer) {
          const generation = ++dictation.generation;
          dictation.loading = true;
          dictation.failure = "";
          changed(session);
          let loaded                                 ;
          try {
            loaded = await import("./dictation.js");
          } catch (error) {
            if (generation !== dictation.generation) return;
            dictation.loading = false;
            dictation.failure = "Dictation couldn’t start";
            changed(session);
            notifications.announce(dictation.failure);
            throw error;
          }
          if (generation !== dictation.generation) return;
          dictation.loading = false;
          dictation.recognizer = loaded.createDictation({
            Recognition,
            language: document.documentElement.lang || navigator.language,
            read: () => shown(session)?.value ?? dictation.words,
            write: (words) => {
              const into = shown(session);
              if (into) into.edit(words);
              else if (!writeUnshown(session, words)) return;
              dictation.words = words;
            },
            changed: () => changed(session),
            announce: (news) => notifications.announce(news),
          });
        }
        dictation.recognizer.start();
      };
      const dictationEdited = (key            ) => {
        const session = live.get(key);
        if (!session) return;
        const { dictation } = session;
        if (dictation.failure) {
          dictation.failure = "";
          changed(session);
        }
        dictation.recognizer?.edited();
        if (dictation.loading) cancelDictation(session);
      };
      const stopAll = () => {
        for (const session of live.values()) cancelDictation(session);
      };
      window.addEventListener("pagehide", stopAll);

      function readingOf(session         )                 {
        const { dictation } = session;
        const now = phase(session);
        if (
          !session.upload &&
          now === "idle" &&
          !dictation.failure &&
          !dictation.recognizer
        )
          return IDLE_SESSION;
        return {
          uploading: session.upload !== null,
          send: session.upload?.send?.alternate ?? null,
          dictation: {
            phase: now,
            status: dictation.loading
              ? "Starting microphone…"
              : dictation.failure || dictation.recognizer?.status || "",
            failure: dictation.failure
              ? "start"
              : (dictation.recognizer?.failure?.error ?? null),
          },
        };
      }

      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          stopFocus();
          stopPresses();
          window.removeEventListener("pagehide", stopAll);
        }),
      );

      return {
        attach,
        field: (key, get = readAtom) => {
          get(presentedFields);
          const session = live.get(key);
          return session
            ? ((presenting(session) ?? session.last)?.field ?? null)
            : null;
        },
        userIn: (key) => Boolean(live.get(key)?.in),
        leave: (key) => {
          const session = live.get(key);
          if (session) session.in = false;
        },
        release: (key, field) => {
          const session = live.get(key);
          if (session && (presenting(session) ?? session.last)?.field === field)
            session.released = true;
        },
        engage,
        end,
        engaged,
        keep: (key) =>
          Effect.flatMap(entry(key), (session) =>
            Effect.acquireRelease(
              Effect.sync(() => {
                session.keeps += 1;
              }),
              () =>
                Effect.sync(() => {
                  session.keeps -= 1;
                  stopUnshown(session);
                }),
            ),
          ),
        upload,
        keepSend,
        arrive,
        dictate,
        dictationEdited,
        record,
        cancelDictation: (key) => {
          const session = live.get(key);
          if (session) cancelDictation(session);
        },
      };
    }),
  );
}
