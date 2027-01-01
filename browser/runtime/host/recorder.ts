/* The last half minute of the page, kept as the user works so that they can play back
   something odd they just saw (panel/playback-view.ts).

   rrweb records what the page draws: a picture of the document once it has shown, and
   each change after it. `RecordingWindow` keeps the last half minute of those. Playing
   the recording repeats nothing the user did, so it can send nothing twice and shows a
   glitch that wouldn't happen again. Repeating the user's input in a copy of the page
   was the other way, and a page can only send input the browser doesn't trust, which
   types, scrolls and selects nothing.

   It runs only on a page the user's own Leaf serves, in the window itself: a published
   page, an exported one and a sample in a frame keep no recording. The recording stays
   in this tab's memory, goes with the page, and leaves it only as the user downloads it.
   What `UserInputs` calls secret is never in it: rrweb masks each such field as it
   reads it, and the keys come from the interaction log, which drops a secret's.

   rrweb doesn't see some of what Leaf draws, so this tells it: a closed shadow root and
   the custom states its styles read (`closedStage`), and which popovers are open. The
   last two go in as attributes the playback reads (`STATES`, `POPOVER_OPEN`). What a
   canvas, a frame of another origin or a CSS highlight draws is missing from a recording.

   It leaves out the playback itself (`NOT_RECORDED`). A stylesheet goes by its address,
   as its text would take most of the recording, and the playback puts the text in
   (panel/playback-file.ts). */
import { AtomRegistry, Effect, Layer } from "/vendor/effect-ui.js";
import type { eventWithTime } from "/vendor/rrweb-record.esm.js";
import { closedStage, hearStates } from "../base/closed-stages.js";
import { createStateAtom } from "../base/state-atom.js";
import { UserInputs } from "../dom/user-inputs.js";
import { afterPresentation, whenArrived } from "../readings/presentation.js";
import {
  type Mark,
  NOT_RECORDED,
  POPOVER_OPEN,
  type Recording,
  STATES,
} from "../shared/recording.js";
import type { Noted } from "../shared/recording-marks.js";
import { nativeLayerKind } from "../shared/shadow-tree.js";
import { DocumentConfig, SHARE_ROOT, runtimeAtoms } from "../state/context.js";
import { InteractionLog } from "../transport/interaction-log.js";

const WINDOW_MS = 30_000;

type Recorder = Readonly<{
  /** The last half minute, or null where there is nothing of it yet. */
  take: () => Recording | null;
}>;

const recorder = createStateAtom<Recorder | null>(null);
/** The page's recorder, or null on a page that keeps no recording. */
export const recorderAtom = recorder.atom;

// The page's address and About's link hold the key to every page on the user's machine,
// and a recording is made to be passed on.
const key = SHARE_ROOT && new URL(SHARE_ROOT).searchParams.get("t");
const withoutKey = (words: string) => (key ? words.replaceAll(key, "") : words);

const MODIFIERS = new Set(["Alt", "Control", "Meta", "Shift"]);
// A key as the strip says it: a secret's as a dot, and a letter's Shift by its capital.
const chord = (key: unknown, modifiers: unknown) => {
  if (typeof key !== "string") return "•";
  const held = Array.isArray(modifiers) ? modifiers.map(String) : [];
  return [...held.filter((name) => key.length > 1 || name !== "Shift"), key].join("+");
};

export const recorderLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const { pageRoot, interactionLog, delivery } = yield* DocumentConfig;
    if (
      pageRoot === null ||
      !interactionLog ||
      delivery.release ||
      window !== window.top
    )
      return;
    const registry = yield* AtomRegistry.AtomRegistry;
    const log = yield* InteractionLog;
    const { secret } = yield* UserInputs;
    yield* Effect.forkScoped(
      Effect.gen(function* () {
        // Once the page has shown and drawn what it draws late, so the picture takes
        // nothing from either and holds both.
        yield* Effect.promise(() => afterPresentation(() => undefined));
        yield* Effect.promise(whenArrived);
        const [rrweb, { RecordingWindow }, { recordingMarks }] = yield* Effect.promise(
          () =>
            Promise.all([
              import("/vendor/rrweb-record.esm.js"),
              import("../shared/recording-window.js"),
              import("../shared/recording-marks.js"),
            ]),
        );
        const { EventType, IncrementalSource, record, readClosedRoots } = rrweb;
        const kept = new RecordingWindow(WINDOW_MS);
        let did: Noted[] = [];
        const note = (row: Mark["row"], label: string, typed = false) => {
          const at = Date.now();
          did = did.filter((mark) => mark.at >= at - WINDOW_MS);
          did.push({ row, at, until: at, label, typed });
        };

        // What the picture doesn't say of the page is told at the picture's own time, so the
        // recording's first frame has it.
        let pictured: number | null = null;
        const tell = (node: Node, name: string, value: string | null) => {
          const id = record.mirror.getId(node);
          if (id < 0) return false;
          kept.add({
            type: EventType.IncrementalSnapshot,
            data: {
              source: IncrementalSource.Mutation,
              texts: [],
              removes: [],
              adds: [],
              attributes: [{ id, attributes: { [name]: value } }],
            },
            timestamp: pictured ?? Date.now(),
          } satisfies eventWithTime);
          return true;
        };
        // The elements whose states changed since rrweb last said anything. A new one has
        // no place in the recording until rrweb has said that it was added.
        const changed = new Set<Element>();
        const sayStates = () => {
          for (const host of changed) {
            const { states } = closedStage(host) ?? {};
            if (
              !host.isConnected ||
              (states && tell(host, STATES, [...states].join(" ")))
            )
              changed.delete(host);
          }
        };

        readClosedRoots((host) => {
          const stage = closedStage(host);
          // rrweb asks as it first draws the element, and again with every picture.
          if (stage) changed.add(host as Element);
          return stage?.root ?? null;
        });
        yield* Effect.acquireRelease(
          Effect.sync(() => hearStates((host) => changed.add(host))),
          (unhear) => Effect.sync(unhear),
        );
        const stop = record({
          emit: (event) => {
            kept.add(event);
            if (event.type === EventType.FullSnapshot) pictured = event.timestamp;
            if (changed.size && event.type === EventType.IncrementalSnapshot)
              sayStates();
          },
          blockSelector: `[${NOT_RECORDED}]`,
          inlineStylesheet: false,
          // By tag, which rrweb reads beside the types its own type lists, so every field
          // passes through `maskInputFn`.
          maskInputOptions: { input: true, textarea: true } as { textarea: true },
          maskInputFn: (text, field) => (secret(field) ? "" : text),
          slimDOMOptions: { script: true, comment: true },
        });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            recorder.set(null);
            stop?.();
          }),
        );

        let opened = 0;
        const tellPopover = (node: EventTarget | null) => {
          if (!(node instanceof HTMLElement) || !node.hasAttribute("popover")) return;
          const open = nativeLayerKind(node) === "popover" ? String(++opened) : null;
          tell(node, POPOVER_OPEN, open);
        };
        const signal = yield* Effect.abortSignal;
        sayStates();
        for (const node of document.querySelectorAll("[popover]"))
          if (nativeLayerKind(node)) tellPopover(node);
        pictured = null;
        document.addEventListener("toggle", ({ target }) => tellPopover(target), {
          capture: true,
          signal,
        });

        const unhear = log.hear((entry) => {
          const { type, key, modifiers, textBox, words, refused, message } = entry;
          if (type === "keydown") {
            // A modifier held alone says nothing until the key it goes with.
            if (!MODIFIERS.has(String(key)))
              note("keys", chord(key, modifiers), textBox === true);
          } else if (type === "event_answered" && typeof words === "string")
            note("leaf", refused ? `Not saved: ${words}` : words);
          else if (type === "error") note("leaf", `Error: ${String(message)}`);
        });
        yield* Effect.addFinalizer(() => Effect.sync(unhear));
        yield* Effect.acquireRelease(
          Effect.sync(() =>
            registry.subscribe(runtimeAtoms.revision, (revision) =>
              note("leaf", `Drew revision ${revision}`),
            ),
          ),
          (unsubscribe) => Effect.sync(unsubscribe),
        );

        recorder.set({
          take() {
            const now = Date.now();
            const events = kept.take(now);
            if (!events) return null;
            const from = events[0]!.timestamp;
            return {
              events: withoutKey(JSON.stringify(events)),
              length: now - from,
              marks: recordingMarks(events, did, from).map((mark) => ({
                ...mark,
                label: withoutKey(mark.label),
              })),
            };
          },
        });
      }),
    );
  }),
);
