/* The last half minute of the page, kept as the user works so that they can play back
   something odd they just saw (panel/page-views/playback.ts).

   rrweb records what the page draws: a picture of the whole document, and each change
   after it. Playing that repeats nothing the user did, so it can send nothing twice and
   shows a glitch that wouldn't happen again. Repeating the user's input in a copy of the
   page was the other way, and a page can only send input the browser doesn't trust, which
   types, scrolls and selects nothing.

   A new picture takes the place of the changes before it. Drawing one holds the main
   thread, on a very long page for a third of a second and more, so it comes only once
   those changes take more room than the last picture did, at most every half minute, and
   waits until the user's hands have rested. So what is kept stays in proportion to the
   page, and a page that changes little is seldom drawn again.
   A recording starts at the last picture before the half minute, so it can hold minutes, or
   on a very long page hours. All of it plays, so the user can see what they pass on.

   It runs only on a page the user's own Leaf serves: a published page, an exported one
   and a live sample keep no recording. A page that Fleet or Inbox shows keeps its own,
   since the page around it has another origin and can't see into its frame. The recording
   stays in this tab's memory, goes with the page, and leaves it only as the user downloads
   it. It has no secret in it (`heldSecret`): rrweb masks each such field as it reads it,
   and its keys go down as dots. About this page names the session and its folder, which
   its diagnostics leave out, so neither it nor the window that plays the recording is in
   it.

   rrweb doesn't see some of what Leaf draws, so this tells it, as attributes the player
   reads (`build/entries/rrweb/player.ts`): which popovers are open, and what stands in a
   closed shadow root (`closedStage`). What a canvas, a frame of another origin or a CSS
   highlight draws is missing from a recording. */
import { AtomRegistry, Effect, Layer } from "/vendor/effect-ui.js";
import type { eventWithTime } from "/vendor/rrweb-record.esm.js";
import { closedStage } from "../base/closed-stages.js";
import { inSample } from "../base/sample-port.js";
import { createStateAtom, until } from "../base/state-atom.js";
import { MODIFIER_KEYS } from "../dom/control-selectors.js";
import { spell } from "../dom/keyboard/bindings.js";
import { nativeLayers, watchLayerChanges } from "../dom/layer-stack.js";
import { handsBusy, hearInputs, heldSecret } from "../dom/user-inputs.js";
import { noop } from "../lib/effect-helpers.js";
import { afterPresentation, whenArrived } from "../readings/presentation.js";
import { DocumentConfig, SHARE_ROOT, runtimeAtoms } from "../state/context.js";
import { errorsAtom } from "../transport/errors.js";

const WINDOW_MS = 30_000;
const sizeOf = (events: unknown) => JSON.stringify(events).length;

/** The last half minute, as rrweb's events. */
export type Recording = readonly eventWithTime[];
const recorder = createStateAtom<(() => Recording) | null>(null);
/** Takes the last half minute, or null on a page that keeps no recording. */
export const recorderAtom = recorder.atom;

const key = SHARE_ROOT && new URL(SHARE_ROOT).searchParams.get("t");
/** A copy of `recording` to pass on, without the key to every page on the user's machine,
 *  which the page's address holds, or the machine's name. */
export const copyOf = (recording: Recording): eventWithTime[] => {
  const text = JSON.stringify(recording).replaceAll(location.origin, "");
  return JSON.parse(key ? text.replaceAll(key, "") : text);
};

// A key as the strip says it: a letter's Shift shows in its capital, and a modifier held
// alone says nothing until the key it goes with. Chromium sends a field it
// autofills a keydown with no key, which says nothing either.
const spelled = (event: KeyboardEvent) => {
  const { key, altKey, shiftKey } = event;
  if (!key || MODIFIER_KEYS.includes(key)) return null;
  if (heldSecret(event.composedPath()[0])) return "•";
  const mod = event.ctrlKey || event.metaKey;
  const held = [
    mod && "Mod",
    altKey && "Alt",
    shiftKey && (mod || altKey || key.length > 1) && "Shift",
  ].filter(Boolean);
  return held.length || key.length > 1 ? spell([...held, key].join("+")) : key;
};

export const recorderLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const { pageRoot, interactionLog, delivery, runtimeResource } =
      yield* DocumentConfig;
    if (pageRoot === null || !interactionLog || delivery.release || inSample) return;
    const registry = yield* AtomRegistry.AtomRegistry;
    // The address is computed, so no export embeds the bundle.
    const address = runtimeResource("/vendor/rrweb-record.esm.js");
    yield* Effect.forkScoped(
      Effect.gen(function* () {
        // Once the page has shown and drawn what it draws late, so the first picture takes
        // nothing from either and holds both.
        yield* Effect.promise(() => afterPresentation(noop));
        yield* Effect.promise(whenArrived);
        const { END, EventType, IncrementalSource, record, ...rrweb } =
          yield* Effect.promise(
            (): Promise<typeof import("/vendor/rrweb-record.esm.js")> =>
              import(address),
          );

        // Each picture with what came after it, oldest first.
        let kept: eventWithTime[][] = [];
        // The characters that the last picture takes, and the changes since.
        let pictureSize = 0;
        let changesSize = 0;
        const keep = (event: eventWithTime) => {
          // What a picture starts with.
          if (event.type === EventType.Meta) kept.push([]);
          kept.at(-1)?.push(event);
          if (event.type !== EventType.FullSnapshot) changesSize += sizeOf(event);
        };
        // A picture takes several events, and plays as one. rrweb says what styles its
        // shadow roots in a task after the rest.
        const pictured = async () => {
          await new Promise((resolve) => setTimeout(resolve));
          const at = Date.now();
          for (const event of kept.at(-1)!) event.timestamp = at;
          pictureSize = sizeOf(kept.at(-1));
          changesSize = 0;
        };
        // What the picture before `from` and all after it say.
        const since = (from: number) =>
          kept.slice(
            Math.max(
              0,
              kept.findLastIndex(([first]) => first!.timestamp <= from),
            ),
          );

        const tell = (node: Node, name: string, value: string | null, at: number) => {
          const id = record.mirror.getId(node);
          if (id > 0)
            keep({
              type: EventType.IncrementalSnapshot,
              data: {
                source: IncrementalSource.Mutation,
                texts: [],
                removes: [],
                adds: [],
                attributes: [{ id, attributes: { [name]: value } }],
              },
              timestamp: at,
            });
        };
        // The states last told of each element with a closed root, none of one new to the
        // recording.
        const stages = new Map<Node, string | null>();
        const tellStates = (at: number) => {
          for (const [host, told] of stages) {
            const states = [...(closedStage(host)?.states ?? [])].join(" ");
            if (!host.isConnected) stages.delete(host);
            else if (states !== told) {
              stages.set(host, states);
              tell(host, rrweb.STATES, states, at);
            }
          }
        };
        let open: readonly HTMLElement[] = [];
        const tellPopovers = (at = Date.now()) => {
          const now = nativeLayers()
            .filter(({ kind }) => kind === "popover")
            .map(({ root }) => root);
          for (const root of open)
            if (!now.includes(root)) tell(root, rrweb.POPOVER_OPEN, null, at);
          for (const root of now)
            if (!open.includes(root)) tell(root, rrweb.POPOVER_OPEN, "", at);
          open = now;
        };

        rrweb.readClosedRoots((host) => {
          const stage = closedStage(host);
          if (stage) stages.set(host, null);
          return stage?.root ?? null;
        });
        const stop = record({
          emit: (event) => {
            keep(event);
            if (event.type === EventType.FullSnapshot) {
              open = [];
              tellPopovers(event.timestamp);
            }
            tellStates(event.timestamp);
          },
          blockSelector: ".lf-about-dialog, .lf-page-views",
          // A stylesheet goes by its address, as its text would take most of the recording.
          inlineStylesheet: false,
          // By tag, which rrweb reads beside the types its own type lists, so every field
          // passes through `maskInputFn`.
          maskInputOptions: { input: true, textarea: true } as { textarea: true },
          maskInputFn: (text, field) => (heldSecret(field) ? "" : text),
          // The words a field was written with, which it may still hold once emptied.
          maskTextSelector: "textarea",
          maskTextFn: () => "",
          slimDOMOptions: { script: true, comment: true },
        });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            recorder.set(null);
            stop?.();
          }),
        );
        yield* Effect.promise(pictured);

        const signal = yield* Effect.abortSignal;
        const mark = (row: "keys" | "leaf", label: string | null) => {
          if (label) record.addCustomEvent(row, label);
        };
        hearInputs((event) => mark("keys", spelled(event as KeyboardEvent)), signal, [
          "keydown",
        ]);
        // Errors stand newest first, their ids counting up.
        let newest = registry.get(errorsAtom)[0]?.id ?? 0;
        for (const unhear of [
          watchLayerChanges(() => tellPopovers()),
          registry.subscribe(runtimeAtoms.revision, (revision) =>
            mark("leaf", `Revision ${revision}`),
          ),
          registry.subscribe(errorsAtom, ([error]) => {
            if (!error || error.id <= newest) return;
            newest = error.id;
            // Its words can name files and addresses.
            mark("leaf", "Error");
          }),
        ])
          signal.addEventListener("abort", () => unhear());

        recorder.set(() => {
          const now = Date.now();
          const held = since(now - WINDOW_MS).flat();
          const drawn = held[0]!.timestamp;
          const changed = held.find(({ timestamp }) => timestamp > drawn)?.timestamp;
          // A page may have stood still for hours since its picture, which leaves out all
          // but what falls in the half minute.
          const from = Math.max(drawn, Math.min(changed ?? now, now - WINDOW_MS));
          return [
            ...held.map((event) =>
              event.timestamp === drawn ? { ...event, timestamp: from } : event,
            ),
            {
              type: EventType.Custom,
              data: { tag: END, payload: null },
              timestamp: now,
            },
          ];
        });

        const drawAgain = async () => {
          kept = since(Date.now() - WINDOW_MS);
          if (changesSize <= pictureSize) return;
          await until((get) => !handsBusy(get) || null);
          record.takeFullSnapshot(true);
          await pictured();
        };
        return yield* Effect.sleep(WINDOW_MS).pipe(
          Effect.andThen(Effect.promise(drawAgain)),
          Effect.forever,
        );
      }),
    );
  }),
);
