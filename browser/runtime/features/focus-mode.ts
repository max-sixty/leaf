/* Focused decision slice (`?focus=<target>`).

   Allows any unaware Leaf page to isolate one decision (an `<lf-group>`, its single-
   decision enclosing `<section>`/`<article>`/pane, or an anchored thread block) via pure
   CSS attributes without altering authored DOM structure, custom scripts, or styles.
   Toggling `expanded` removes the isolation instantaneously with zero reload.

   When embedded in a trusted Leaf host (such as `<lf-inbox>`), listens for `{ kind:
   "focus", target, expanded, land }` over `embed-host.ts` and lands focus directly on
   the focused question through Leaf's canonical arrival rule so digits `1`–`9`, `c`,
   `⌘Z`, and `Escape` work natively inside the frame. */
import { Atom, AtomRegistry, Effect, Layer, Stream } from "/vendor/effect.js";
import { landingDue, parentFocusAtom } from "../base/embed-host.js";
import type { AtomRead } from "../base/state-atom.js";
import { inChrome } from "../base/ui-marks.js";
import { focused } from "../dom/focus.js";
import { reveal } from "../dom/widget-elements.js";
import { setAttrIfChanged, syncAttrMap, trackSingleAttr } from "../shared/dom-diff.js";
import { isTask } from "../shared/work-status.js";
import { elementNamed } from "../readings/anchor-resolution.js";
import { returnTo } from "../readings/scroll-containers.js";
import { drawn } from "../records/thread/destination.js";
import { threadList } from "../records/thread/state.js";
import { workAtom } from "../records/work/place.js";
import { runtimeAtoms } from "../state/context.js";
import { pageSourceAtom } from "../state/page-source.js";
import type { Question } from "../state/work/source.js";

const GROUP = '[data-lf-reading-role="group"]';
const STRUCTURE =
  'section, article, [data-lf-reading-role="pane"], [data-lf-views] > *';

type Focus = Readonly<{ target: string | null; expanded: boolean }>;
const UNFOCUSED: Focus = { target: null, expanded: false };

/** The authored container to isolate for a focused element, from declared HTML structure:
 *  its asking group, or the section, article or pane directly around the group where the
 *  group is the only one there, so nearby evidence (charts, tables, prose) stays visible;
 *  and for an element in no group, the nearest such container. */
function sliceAround(element: Element): Element {
  const group = element.closest(GROUP);
  if (!group) return element.parentElement?.closest(STRUCTURE) ?? element;
  const parent = group.parentElement;
  return parent?.matches(STRUCTURE) && parent.querySelectorAll(GROUP).length === 1
    ? parent
    : group;
}

/** What `target` names, a question, a thread or an element: its slice, null where the page
 *  draws none, and its thread. A question about no element is the whole page's. */
function resolveFocus(target: string, get: AtomRead) {
  const questions = get(workAtom).all.filter((item): item is Question => !isTask(item));
  const placeOf = (id: string | null) =>
    threadList(get).find((thread) => thread.id === id)?.anchor?.element;
  const named = target.startsWith("thread:") ? target.slice("thread:".length) : null;
  const question =
    questions.find(
      ({ id, source, prompt }) =>
        id === target ||
        (source.kind === "widget" && source.id === target) ||
        prompt.target === target,
    ) ?? questions.find(({ thread }) => named !== null && thread === named);
  const widget = question?.source.kind === "widget" ? question.source.id : null;
  const threadId = named ?? question?.thread ?? null;
  const place =
    named !== null
      ? placeOf(named)
      : question
        ? question.prompt.target || widget || placeOf(threadId)
        : target.startsWith("widget:")
          ? target.slice("widget:".length)
          : target;
  const element =
    (place && elementNamed(get, place)) || (widget && elementNamed(get, widget));
  if (element && !inChrome(element)) return { slice: sliceAround(element), threadId };
  return question
    ? { slice: document.body, threadId }
    : { slice: null, threadId: null };
}

// Every sibling outside the ancestor chain of `slice` up to `<body>`, leaving
// `.lf-chrome` and all authored scripts, styles and widgets intact.
function outside(slice: Element) {
  const found: Element[] = [];
  for (let at = slice; at !== document.body && at.parentElement; at = at.parentElement)
    for (const child of at.parentElement.children)
      if (child !== at && !child.classList.contains("lf-chrome")) found.push(child);
  return found;
}

/** Reactive layer managing `?focus=<target>` slice isolation for the document's life.
 *  Pages without `?focus=` or an embedding host directive subscribe only to
 *  `parentFocusAtom` and perform zero DOM scans on page updates or teardown. */
export const focusModeLayer = ({
  openThread,
  closeThread,
  landSlice,
}: {
  readonly openThread: (threadId: string) => void;
  readonly closeThread: () => void;
  readonly landSlice: (slice: Element) => boolean;
}) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const read: AtomRead = (atom) => registry.get(atom);
      const asked = new URLSearchParams(location.search).get("focus")?.trim() || null;
      const markSlice = trackSingleAttr("data-lf-focus-slice");
      const markHidden = syncAttrMap("data-lf-focus-hidden");
      const mark = ({ target, expanded }: Focus, slice: Element | null) => {
        const root = document.documentElement;
        const shown = slice === document.body ? null : slice;
        const alone = expanded ? null : shown;
        // The question stays where the user reads it as the page comes up around it and
        // goes again. Their press chose that place in the page, so a later resize keeps
        // it, as it wouldn't one a hold restores (readings/user-place.js).
        const turned = expanded !== root.hasAttribute("data-lf-focus-expanded");
        const held =
          turned && shown?.hasAttribute("data-lf-focus-slice") ? shown : null;
        const top = held?.getBoundingClientRect().top ?? 0;
        setAttrIfChanged(root, "data-lf-focus", target);
        setAttrIfChanged(root, "data-lf-focus-expanded", expanded ? "1" : null);
        markSlice(shown);
        markHidden(new Map((alone ? outside(alone) : []).map((el) => [el, "1"])));
        if (alone) reveal(alone, () => true);
        if (held) returnTo(held, "top", top);
        setAttrIfChanged(root, "data-lf-focus-due", null);
      };
      yield* Effect.addFinalizer(() => Effect.sync(() => mark(UNFOCUSED, null)));

      const focusAtom = Atom.make((get) => {
        const directive = get(parentFocusAtom);
        const target = directive ? directive.target : asked;
        if (!target)
          return {
            focus: UNFOCUSED,
            slice: null,
            threadId: null,
            waiting: false,
          };
        // The page's revisions and state move the slice only while a target is focused.
        get(pageSourceAtom);
        return {
          focus: { target, expanded: directive?.expanded ?? false },
          ...resolveFocus(target, get),
          waiting: get(runtimeAtoms.phase) === "waiting",
        };
      });

      let opened: string | null = null;
      yield* Stream.runForEach(
        Atom.toStream(focusAtom),
        ({ focus, slice, threadId, waiting }) =>
          Effect.sync(() => {
            mark(focus, slice);
            // A thread's question is answered in the thread, so opening it lands the user
            // there. In its slice stands another question, if any, whose digits would
            // answer that one.
            const thread = focus.target?.startsWith("thread:") ? threadId : null;
            if (thread) {
              // The host asks as the frame finishes loading, when the user may already
              // be writing in the thread.
              const at = focused(read);
              const there = drawn(read)?.id === thread && at !== null && inChrome(at);
              if (thread !== opened || (registry.get(landingDue.atom) && !there))
                openThread(thread);
              landingDue.set(false);
              opened = thread;
              return;
            }
            if (opened) closeThread();
            opened = null;
            if (!slice || !registry.get(landingDue.atom)) return;
            reveal(slice, () => true);
            // Once initial state has arrived, stop retrying even if this slice holds no
            // asking control so a later unrelated update can never steal focus.
            if (landSlice(slice) || !waiting) landingDue.set(false);
          }),
      ).pipe(Effect.forkScoped({ startImmediately: true }));
    }),
  );
