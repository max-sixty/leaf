/* Focused decision slice (`?focus=<target>`).

   Allows any unaware Leaf page to isolate one decision (an `<lf-group>`, its single-
   decision enclosing `<section>`/`<article>`/pane, or an anchored thread block) via pure
   CSS attributes without altering authored DOM structure, custom scripts, or styles.
   Toggling `expanded` removes the isolation instantaneously with zero reload.

   When embedded in a trusted Leaf host (such as `<lf-inbox>`), listens for `{ kind:
   "focus", target, expanded, land }` over `embed-host.ts` and lands focus directly on
   the focused question through Leaf's canonical arrival rule so digits `1`–`9`, `c`,
   `⌘Z`, and `Escape` work natively inside the frame. */
import { Atom, Effect, Layer, Stream } from "/vendor/effect-ui.js";
import { parentFocusAtom, type FocusEmbedMessage } from "../base/embed-host.js";
import type { AtomRead } from "../base/state-atom.js";
import { inChrome } from "../base/ui-marks.js";
import { reveal } from "../dom/widget-elements.js";
import { keeps } from "../lib/keeps.js";
import { elementNamed } from "../readings/anchor-resolution.js";
import { runtimeAtoms } from "../state/context.js";
import { pageSourceAtom } from "../state/page-source.js";
import { selectPart } from "../state/semantic-state.js";
import { isTask, type Question } from "../state/work/source.js";

const FOCUS_PARAM = "focus";
const ATTR_FOCUS = "data-lf-focus";
const ATTR_EXPANDED = "data-lf-focus-expanded";
const ATTR_SLICE = "data-lf-focus-slice";
const ATTR_HIDDEN = "data-lf-focus-hidden";
const GROUP_SELECTOR = '[data-lf-reading-role="group"]';

type FocusConfig = Readonly<{
  readonly target: string | null;
  readonly expanded: boolean;
}>;

const questionsPart = selectPart((root) =>
  root.effective.work.all.filter((item): item is Question => !isTask(item)),
);
const threadsPart = selectPart((root) => root.effective.thread.collection.threads);

function initialFocusFromUrl(): FocusConfig {
  const params = new URLSearchParams(location.search);
  const raw = params.get(FOCUS_PARAM)?.trim() || null;
  return { target: raw, expanded: false };
}

function isStructuralContainer(el: Element): boolean {
  return (
    el.localName === "section" ||
    el.localName === "article" ||
    el.getAttribute("data-lf-reading-role") === "pane" ||
    el.parentElement?.hasAttribute("data-lf-views") === true
  );
}

/** Resolve the authored container to isolate for `target` purely from declared HTML
 *  structure: if the target's group is the sole asking group inside its direct
 *  `<section>`/`<article>`/pane parent, keep that enclosing section so nearby evidence
 *  (charts, tables, prose) stays visible; otherwise isolate the group itself. */
function resolveSlice(
  target: string,
  get: AtomRead,
): { slice: Element; threadId: string | null } | null {
  const questions = get(questionsPart.atom);
  const threads = get(threadsPart.atom);

  let question: Question | null =
    questions.find(
      (q) =>
        q.id === target ||
        (q.source.kind === "widget" && q.source.id === target) ||
        q.prompt.target === target,
    ) ?? null;

  let threadId: string | null = null;
  let anchorId: string | null = target;

  if (target.startsWith("thread:")) {
    threadId = target.slice("thread:".length);
    const th = threads.find((t) => t.id === threadId);
    anchorId = th?.anchor && "element" in th.anchor ? th.anchor.element : null;
    if (!question) {
      question = questions.find((q) => q.thread === threadId) ?? null;
    }
  } else if (question) {
    threadId = question.thread;
    if (question.prompt.target) {
      anchorId = question.prompt.target;
    } else if (question.source.kind === "widget") {
      anchorId = question.source.id;
    } else if (threadId) {
      const th = threads.find((t) => t.id === threadId);
      anchorId = th?.anchor && "element" in th.anchor ? th.anchor.element : null;
    }
  } else if (target.startsWith("widget:")) {
    anchorId = target.slice("widget:".length);
  }

  let element: Element | null = anchorId ? elementNamed(get, anchorId) : null;
  if (!element && question?.source.kind === "widget") {
    element = elementNamed(get, question.source.id);
  }
  if (!element || inChrome(element)) {
    return question ? { slice: document.body, threadId } : null;
  }

  const group = element.closest(GROUP_SELECTOR);
  let slice: Element = element;
  if (group && !inChrome(group)) {
    slice = group;
    const parent = group.parentElement;
    if (
      parent &&
      parent !== document.body &&
      !inChrome(parent) &&
      isStructuralContainer(parent) &&
      parent.querySelectorAll(GROUP_SELECTOR).length === 1
    ) {
      slice = parent;
    }
  } else {
    let cur: Element | null = element.parentElement;
    while (cur && cur !== document.body && !inChrome(cur)) {
      if (isStructuralContainer(cur)) {
        slice = cur;
        break;
      }
      cur = cur.parentElement;
    }
  }

  return { slice, threadId };
}

type FocusSnapshot = Readonly<{
  readonly directive: FocusEmbedMessage | null;
  readonly config: FocusConfig;
  readonly source: unknown;
  readonly waiting: boolean;
  readonly questionCount: number;
  readonly slice: Element | null;
  readonly threadId: string | null;
}>;

const IDLE_SNAPSHOT: FocusSnapshot = Object.freeze({
  directive: null,
  config: Object.freeze({ target: null, expanded: false }),
  source: null,
  waiting: false,
  questionCount: 0,
  slice: null,
  threadId: null,
});

/** Reactive layer managing `?focus=<target>` slice isolation for the document's life.
 *  Pages without `?focus=` or an embedding host directive subscribe only to
 *  `parentFocusAtom` and perform zero DOM scans on page updates or teardown. */
export const focusModeLayer = (callbacks: {
  readonly openThread?: (threadId: string) => void;
  readonly landSlice?: (slice: Element) => boolean;
}) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const initial = initialFocusFromUrl();
      let lastDirective: FocusEmbedMessage | null = null;
      let targetLandSeq = 0;
      let landedSeq = 0;
      let focusMarked = false;
      let markedSlice: Element | null = null;
      let hiddenElements = new Set<Element>();

      const clearFocusMarks = () => {
        if (!focusMarked) return;
        const root = document.documentElement;
        keeps(root, ATTR_FOCUS, null);
        keeps(root, ATTR_EXPANDED, null);
        if (markedSlice) {
          keeps(markedSlice, ATTR_SLICE, null);
          markedSlice = null;
        }
        for (const el of hiddenElements) {
          keeps(el, ATTR_HIDDEN, null);
        }
        hiddenElements.clear();
        focusMarked = false;
      };

      const applyFocusDom = (config: FocusConfig, slice: Element | null) => {
        if (!config.target) {
          clearFocusMarks();
          return;
        }
        focusMarked = true;
        const root = document.documentElement;
        const activeSlice = slice && slice !== document.body ? slice : null;
        const nextHidden = new Set<Element>();

        if (activeSlice && !config.expanded) {
          // Hide every sibling outside the ancestor chain up to `<body>`, leaving
          // `.lf-chrome` and all authored scripts, styles, and widgets intact.
          let kept: Element = activeSlice;
          let parent: Element | null = activeSlice.parentElement;
          while (parent) {
            for (const child of parent.children) {
              if (child === kept || child.classList.contains("lf-chrome")) continue;
              nextHidden.add(child);
            }
            if (parent === document.body) break;
            kept = parent;
            parent = parent.parentElement;
          }
        }

        keeps(root, ATTR_FOCUS, config.target);
        keeps(root, ATTR_EXPANDED, config.expanded ? "1" : null);

        if (markedSlice && markedSlice !== activeSlice) {
          keeps(markedSlice, ATTR_SLICE, null);
        }
        if (activeSlice) keeps(activeSlice, ATTR_SLICE, "1");
        markedSlice = activeSlice;

        for (const el of hiddenElements) {
          if (!nextHidden.has(el)) keeps(el, ATTR_HIDDEN, null);
        }
        for (const el of nextHidden) {
          if (!hiddenElements.has(el)) keeps(el, ATTR_HIDDEN, "1");
        }
        hiddenElements = nextHidden;

        if (activeSlice && !config.expanded) reveal(activeSlice, () => true);
      };

      const combinedAtom = Atom.make((get): FocusSnapshot => {
        const directive = get(parentFocusAtom);
        const config: FocusConfig = directive
          ? { target: directive.target, expanded: directive.expanded ?? false }
          : initial;
        if (!config.target) return IDLE_SNAPSHOT;
        // Subscribe to revision and state changes only while a focus target is active.
        const source = get(pageSourceAtom);
        const phase = get(runtimeAtoms.phase);
        const questions = get(questionsPart.atom);
        const resolved = resolveSlice(config.target, get);
        return {
          directive,
          config,
          source,
          waiting: phase === "waiting",
          questionCount: questions.length,
          slice: resolved?.slice ?? null,
          threadId: resolved?.threadId ?? null,
        };
      });

      let lastOpenedThread: string | null = null;
      yield* Effect.addFinalizer(() => Effect.sync(clearFocusMarks));

      yield* Stream.runForEach(Atom.toStream(combinedAtom), (snap) =>
        Effect.sync(() => {
          if (snap.directive !== lastDirective) {
            lastDirective = snap.directive;
            if (snap.directive?.land) targetLandSeq += 1;
          }
          if (!snap.config.target && !focusMarked) return;
          applyFocusDom(snap.config, snap.slice);
          if (
            snap.config.target?.startsWith("thread:") &&
            snap.threadId &&
            snap.threadId !== lastOpenedThread
          ) {
            lastOpenedThread = snap.threadId;
            callbacks.openThread?.(snap.threadId);
          }
          if (snap.slice && targetLandSeq > landedSeq) {
            reveal(snap.slice, () => true);
            const landed = callbacks.landSlice?.(snap.slice) ?? false;
            // Once initial state has arrived, stop retrying even if this slice holds no
            // asking control so a later unrelated update can never steal focus.
            if (landed || !snap.waiting) {
              landedSeq = targetLandSeq;
            }
          }
        }),
      ).pipe(Effect.forkScoped({ startImmediately: true }));
    }),
  );
