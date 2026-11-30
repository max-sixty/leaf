/* The face every preview wears (annotations/preview.js): the name with each press as a
   key chip group (dom/keyboard/key-sequence.js, `KeySequence`), then each line of
   detail, then a list's items and its count, in the blocks `fit` reads and holds
   (`.lf-preview-face`, chrome.css). It draws the reading and the fit its owner gives
   it, and decides nothing: what a target says, where the face stands and how much of
   it the room holds are the owner's, read from the page and from what the face drew.

   A word is drawn as its kind says (base/preview-declaration.js, `Words`): a string as
   itself, a word said in its speaker's face (base/voice.js, `voicedNodes`), a run as
   each of its words, a view function with the face's builder, and a node where the word
   stands (`Adopt`). A view function that throws, or a word of no kind, is reported and
   draws nothing, as a declaration that throws shows nothing, so the rest of the reading
   still draws, where a throw in the view would end the face and its preview. */
import { Component, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import type { View } from "@effect/ui";
import { voicedNodes } from "../base/voice.js";
import {
  KeySequence,
  keySequenceModel,
  neutralSteps,
} from "../dom/keyboard/key-sequence.js";
import type { Said } from "../base/voice.js";
import type { Line, List, Presses, Words } from "../base/preview-declaration.js";

/** What the face draws of a reading: its name, the presses its chips spell, its lines
 * of detail and its list. */
export type FaceReading = {
  name: Words | null;
  keys: Presses;
  detail: readonly Words[];
  list: List | null;
};

/** How the face holds a reading to the room it stands in (preview.js, `fit`): how many
 * blocks it keeps shown, in order its name, each line of detail and each of a list's
 * items; the block cut to the lines that fit, its last ending in an ellipsis; the last
 * block kept where the room ends after it, which says there is more; and a list's
 * count, its words and whether it shows. */
export type Fit = {
  kept: number;
  clamp: { at: number; lines: number } | null;
  cut: number | null;
  more: Words | null;
  counts: boolean;
};
/** A reading drawn whole: every block kept, and its count saying the words for all the
 * items, the longest it can say, so the face measures at its fullest. */
export const whole = (reading: FaceReading | null): Fit => ({
  kept: Infinity,
  clamp: null,
  cut: null,
  more: reading?.list ? countOf(reading.list, reading.list.items.length) : null,
  counts: true,
});
/** The words a list's declaration gives for `count` items the face hides, or none where
 * the declaration throws, which is reported, as a throwing declaration is. */
export function countOf(list: List, count: number): Words | null {
  try {
    return list.more(count);
  } catch (error) {
    queueMicrotask(() => reportError(error));
    return null;
  }
}

// What the owner derives, which no one decodes, so each Schema checks only its shape.
// Effect UI compares props that differ by reference with `Equal.equals`, which would
// walk the elements a reading holds, so the owner marks each reading and fit it gives
// to compare as itself (`Equal.byReferenceUnsafe`), and a node in a Mount's args
// compares as itself by its Schema.
const isObject = <T>(value: unknown): value is T =>
  typeof value === "object" && value !== null;
const PreviewFaceProps = Schema.Struct({
  reading: Schema.declare(
    (value): value is FaceReading | null => value === null || isObject(value),
  ),
  fit: Schema.declare<Fit>(isObject),
});
const itself = <T>(guard: (value: unknown) => value is T) =>
  Schema.declare<T>(guard).annotate({ toEquivalence: () => (a: T, b: T) => a === b });
export type PreviewFaceProps = typeof PreviewFaceProps.Type;
type H = Html.H<never>;

// A node a declaration gives as a word is the declarer's, which the face moves to where
// the word stands, into a box of the face's own, rather than copying it, which would
// repeat its ids and drop its listeners; a fragment moves its children there. They leave
// the box as the word does, back to no parent, and whatever the face draws in the box
// after them stays. A node that can't stand there, as an attribute or a node holding the
// face, is reported and the box stays empty. A node made in another window is a node
// too.
const isNode = (value: unknown): value is Node =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as Node).nodeType === "number" &&
  typeof (value as Node).cloneNode === "function";
export const Adopt = Mount.make(
  "PreviewFace.adopt",
  { args: { node: itself(isNode) }, beforeCommit: true },
  (box: HTMLElement, _args: unknown, changes: Stream.Stream<{ node: Node }>) => {
    // The word, and the nodes it put in the box: itself, or a fragment's children.
    let word: Node | null = null;
    let placed: Node[] = [];
    const release = () => {
      for (const node of placed) if (node.parentNode === box) box.removeChild(node);
      word = null;
      placed = [];
    };
    return Stream.runForEach(changes, ({ node }) =>
      Effect.sync(() => {
        if (node === word) return;
        release();
        const nodes =
          node.nodeType === node.DOCUMENT_FRAGMENT_NODE ? [...node.childNodes] : [node];
        try {
          box.append(node);
          word = node;
          placed = nodes;
        } catch (error) {
          queueMicrotask(() => reportError(error));
        }
      }),
    ).pipe(Effect.ensuring(Effect.sync(release)), Effect.as(Component.noop));
  },
);

const isRun = (words: Line): words is readonly Words[] => Array.isArray(words);
const isSaid = (words: object): words is Said => "voice" in words && "text" in words;
function drawn(h: H, words: Line): View.Input<never>[] {
  if (!words) return [];
  if (isRun(words)) return words.flatMap((word) => drawn(h, word));
  if (typeof words === "string") return [words];
  if (isNode(words)) return [h.span.onMount(Adopt({ node: words }))];
  try {
    if (typeof words === "function") return [words(h)];
    if (isSaid(words)) return voicedNodes(h, words);
    throw new TypeError(`leaf: a preview's word is of no kind: ${String(words)}`);
  } catch (error) {
    queueMicrotask(() => reportError(error));
    return [];
  }
}

export const PreviewFace = Html.component({
  name: "PreviewFace",
  props: PreviewFaceProps,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const { reading, fit } = h.props;
    const named = Boolean(reading && (reading.name || reading.keys.length));
    // Each block's marks: hidden past those kept, and clamped or cut as the fit says,
    // on the words a name holds or on the whole line.
    const shown = (at: number) => (at < fit.kept ? undefined : "hidden");
    const clamped = (at: number) =>
      fit.clamp?.at === at ? String(fit.clamp.lines) : undefined;
    const marks = (at: number) => ({
      "data-lf-clamp": clamped(at) && "",
      "data-lf-cut": fit.cut === at ? "" : undefined,
    });
    const line = (at: number, words: Words, item: boolean) =>
      h.span
        .class(item ? "lf-preview-detail lf-preview-item" : "lf-preview-detail")
        .attrs(marks(at))
        .style({ visibility: shown(at), "--lf-preview-lines": clamped(at) })
        .children(...drawn(h, words));
    const lead = named ? 1 : 0;
    const detail = reading?.detail ?? [];
    return h.div.class("lf-preview-face").children(
      reading && named
        ? h.span
            .class("lf-preview-name")
            .style({ visibility: shown(0) })
            .children(
              h.span
                .class("lf-preview-word")
                .attrs(marks(0))
                .style({ "--lf-preview-lines": clamped(0) })
                .children(...drawn(h, reading.name)),
              ...reading.keys.map((steps) =>
                KeySequence(h, keySequenceModel(neutralSteps(steps))).class(
                  "lf-preview-keys",
                ),
              ),
            )
        : null,
      ...detail.map((words, at) => line(lead + at, words, false)),
      ...(reading?.list
        ? [
            ...reading.list.items.map((words, at) =>
              line(lead + detail.length + at, words, true),
            ),
            h.span
              .class("lf-preview-more")
              .style({ visibility: fit.counts ? undefined : "hidden" })
              .children(...drawn(h, fit.more)),
          ]
        : []),
    );
  },
});
