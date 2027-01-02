/* lf-suggestion: an edit to content the user has already seen, offered as a
 * proposal rather than shipped as a fait accompli. Accept or Reject rides the action
 * channel as one `decide` with its outcome.
 *
 * The log owns the absolute outcome, so reloads and tabs converge. Once that outcome
 * stands, the surviving slot remains and the retired slot folds away as trackable
 * motion. The suggestion stays in the page's markup after that, since Questions' Done
 * reads the words before and after from it to list the decision with its Undo. The words
 * then read as finished text: Undo stands beside them only in the document where the
 * decision was made, and elsewhere while the user is at them. The optimistic content
 * and Undo carry visual feedback; a live announcement says the same decision without
 * restating it on screen. Both are drawn from the reading, the press's pending decision
 * included, so Undo is live from the press on and a refusal, which restores the
 * server's state, returns Accept and Reject.
 *
 * The suggestion owns only those entries and their semantics. It contributes an immutable
 * reading through `registerContribution`; the margin projection joins it to comment threads,
 * decisions, delivery status, activity, and temporary reaction controls for this same
 * target. Accept, Reject and Undo are its question's answers (`withKeys`, `answer`),
 * whose digits answer it wherever the user is in the question, its margin controls
 * included, and which each entry wears as its widget's answer would (`keys`); a digit
 * presses the answer's margin entry, as a click on it would.
 *
 * Single-tree Effect UI: `Suggestion` draws `<lf-suggestion>` itself (`renderHost`), with
 * the authored `<lf-old>` / `<lf-new>` slots as its children via `renderSource`, each
 * opening with the word a listener hears while the change is proposed (`srOnly`), sends `RecordAction` / `UndoAction` through
 * `update`, reports its answers' keys from the state that offers them, and manages the
 * margin contribution, word-level highlight ranges, and block-fold motion inside
 * `SuggestionMount` on `<lf-suggestion>`, which presses the entry a key asks for
 * (`asked`). Leaf paints the settlement declaratively: the host's `data-lf-state` and
 * the retired slot's `data-lf-retired` commit together in one Effect UI pass, so no
 * style pass sees one without the other: a pass that did would set off the slots'
 * padding transition (elements.css) on an undo. */
import {
  Atom,
  type AtomRegistry,
  Effect,
  Html,
  Mount,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  Draft,
  Focus,
  type WidgetComponent,
  type WidgetMeta,
  renderHost,
  renderSource,
  srOnly,
  type SourceElement,
  type SourceNode,
  SourceNodes,
  UndoAction,
  widgetContract,
  WidgetField,
  withKeys,
} from "/runtime/leaf.js";
import { offerAttributes } from "/runtime/lib/controls.js";
import { AdvertisesKeys } from "/runtime/dom/keyboard/shown-keys.js";
import { alignText } from "/runtime/lib/text-alignment.js";
import { inlineText } from "/runtime/lib/inline.js";
import { excerptWords } from "/runtime/lib/text-format.js";
import { readAtom, type AtomRead } from "../runtime/base/state-atom.js";
import { isLocationWithin, focused, onLocationChange } from "../runtime/dom/focus.js";
import { foldBlock, motionPlays } from "../runtime/dom/motion.js";
import { registerContribution } from "../runtime/features/contributions.js";
import { followDrawn, named, textNodesUnder } from "../runtime/readings/passages.js";
import type { LfSuggestion } from "../registry.js";
import type { EntryInput, ReadingOptions } from "../runtime/base/contribution-model.js";

/** CANDIDATE, not to land: which way to say it `?candidate=` turned on (prepaint.ts).
 *  `box` is the comment box's Suggest alone, `button` adds Change, which opens that box,
 *  and `place` has Change write in the text. */
const sayingIt = (way: "box" | "button" | "place") =>
  document.documentElement.dataset["lfCandidate"] === way;

const OutcomeSchema = Schema.Literals(["accept", "reject"]);
type Outcome = typeof OutcomeSchema.Type;
// An answer: a decision, or the Undo that withdraws the one in force.
// `change` opens the place the user writes their own words in, which then accept it.
const AnswerSchema = Schema.Literals(["accept", "reject", "change", "undo"]);
type Answer = typeof AnswerSchema.Type;
// The command an answer is, which its margin entry answers too.
const commandOf = (answer: Answer) => `suggestion.${answer}`;
type TextSegment = ReturnType<typeof textNodesUnder>[number];

const WORDS: Record<Answer, string> = {
  accept: "Accept",
  reject: "Reject",
  change: "Change",
  undo: "Undo",
};

// The answers offered now, in order: Accept and Reject while
// the suggestion is undecided, else the Undo of the decision in force while it can be
// withdrawn.
const offeredFor = (outcome: Outcome | null, undoable: boolean): Answer[] =>
  outcome
    ? undoable
      ? ["undo"]
      : []
    : sayingIt("button") || sayingIt("place")
      ? ["accept", "reject", "change"]
      : ["accept", "reject"];

// A suggestion's `<lf-old>` or `<lf-new>` slot in its Source.
const slotIn = (children: readonly SourceNode[], tag: "lf-old" | "lf-new") =>
  children.find(
    (child): child is SourceElement => typeof child !== "string" && child.tag === tag,
  ) ?? null;
// What the change says, old words to new, which names the suggestion wherever Leaf
// names it, its failure receipt and its margin entry included; its id where its slots
// hold no words. A slot's words are those its author wrote, which name the change
// whatever was decided: the decision in force retires a slot from what the page says,
// not from its Source.
// `cap` cuts each side to that many characters.
const changeSubject = (
  children: readonly SourceNode[],
  id: string,
  get: AtomRead,
  cap = Infinity,
) => {
  const cut = slotIn(children, "lf-old");
  const put = slotIn(children, "lf-new");
  const words = (slot: SourceElement | null | undefined) =>
    slot ? excerptWords(inlineText(named(get, slot)), cap) : "";
  const before = words(cut);
  const after = words(put);
  if (before && after) return `${before} → ${after}`;
  return before || after || id;
};

// The words the change proposes, which the user's own start from: the new ones, or the
// ones a deletion would take away.
const proposed = (children: readonly SourceNode[], get: AtomRead) => {
  const slot = slotIn(children, "lf-new") ?? slotIn(children, "lf-old");
  return slot ? inlineText(named(get, slot)) : "";
};
// The user's words with the spaces the proposed ones stand between, as ` quietly` has.
const spaced = (children: readonly SourceNode[], words: string) => {
  const slot = slotIn(children, "lf-new") ?? slotIn(children, "lf-old");
  const [first, last] = [slot?.children[0], slot?.children.at(-1)];
  const before = typeof first === "string" && /^\s/.test(first) ? " " : "";
  const after = typeof last === "string" && /\s$/.test(last) ? " " : "";
  return `${before}${words.trim()}${after}`;
};
const { props: suggestionProps, RecordAction } = widgetContract<LfSuggestion>();
const SuggestionProps = Schema.Struct(suggestionProps);

// The outcome of the decision in force, or null while the suggestion is undecided or
// has no reading.
const outcomeOf = (state: (typeof SuggestionProps.Type)["state"]): Outcome | null =>
  state?.decide?.detail.outcome ?? null;

const FACE: Record<
  Exclude<Answer, "undo">,
  Pick<EntryInput, "action" | "tone" | "rank">
> = {
  accept: { action: "accept", tone: "positive", rank: "primary" },
  reject: { action: "reject", tone: "negative", rank: "secondary" },
  change: { action: "edit", tone: "neutral", rank: "reading" },
};

// ---------- word-level emphasis ----------
// A block replacement asked the user to eyeball-diff two paragraphs for the words
// that moved. The slots' whole tints stay — they are what a dead copy keeps — and on
// the live page the words that differ deepen, painted through the highlight registry
// so no node is wrapped (Paint; don't wrap) and cleared when the suggestion settles.
// `movedWords` keeps alignment and the similarity threshold in one reading before
// this module turns its offsets into highlight ranges.
const EMPHASIS = { del: "lf-sug-del", ins: "lf-sug-ins" };
const emphasized = new Map<Element, StaticRange[]>();
let painted: { del: Highlight; ins: Highlight } | null = null;
const arriving: { del: StaticRange[]; ins: StaticRange[] } = {
  del: [],
  ins: [],
};
const leaving = new Set<AbstractRange>();
let flushing = false;

function movedWords(before: string, after: string) {
  const runs = alignText(before, after);
  const ink = (text: string) => text.replace(/\s+/g, "").length;
  const shared = runs
    .filter((run) => run.kind === "same")
    .reduce((total, run) => total + ink(run.text), 0);
  if (!shared || shared * 3 < Math.min(ink(before), ink(after))) return null;

  const del: [number, number][] = [];
  const ins: [number, number][] = [];
  let oldOffset = 0;
  let newOffset = 0;
  for (const run of runs) {
    const length = run.text.length;
    if (run.kind !== "insert") {
      if (run.kind === "delete" && run.text.trim())
        del.push([oldOffset, oldOffset + length]);
      oldOffset += length;
    }
    if (run.kind !== "delete") {
      if (run.kind === "insert" && run.text.trim())
        ins.push([newOffset, newOffset + length]);
      newOffset += length;
    }
  }
  return { del, ins };
}

function highlights() {
  if (painted) return painted;
  // Under comment marks (0) and syntax token highlights (-1): a passage the user pointed
  // at outranks the widget's emphasis, and WebKit keeps syntax ink on top of this
  // background-only highlight (browser/browser-support.md, "A highlight that sets no
  // color in WebKit").
  const make = () => Object.assign(new Highlight(), { priority: -2 });
  painted = { del: make(), ins: make() };
  CSS.highlights.set(EMPHASIS.del, painted.del);
  CSS.highlights.set(EMPHASIS.ins, painted.ins);
  return painted;
}

function schedulePaint() {
  if (flushing) return;
  flushing = true;
  queueMicrotask(paintEmphasis);
}

function paintEmphasis() {
  flushing = false;
  const paint = highlights();
  for (const kind of ["del", "ins"] as const) {
    const highlight = paint[kind];
    if (leaving.size) {
      const kept = [...highlight].filter((range) => !leaving.has(range));
      highlight.clear();
      for (const range of kept) highlight.add(range);
    }
    for (const range of arriving[kind]) if (!leaving.has(range)) highlight.add(range);
    arriving[kind] = [];
  }
  leaving.clear();
}

function clearEmphasis(suggestion: Element) {
  const ranges = emphasized.get(suggestion);
  if (!ranges) return;
  emphasized.delete(suggestion);
  for (const range of ranges) leaving.add(range);
  schedulePaint();
}

function emphasize(
  suggestion: Element,
  ranges: { del: StaticRange[]; ins: StaticRange[] },
) {
  clearEmphasis(suggestion);
  arriving.del.push(...ranges.del);
  arriving.ins.push(...ranges.ins);
  emphasized.set(suggestion, [...ranges.del, ...ranges.ins]);
  schedulePaint();
}

// [from, to) offsets in a slot's concatenated text → Ranges over its text nodes. One
// range per segment keeps generated interface between authored segments out of the
// paint: a DOM Range spanning both sides would include the excluded nodes between them.
function toRanges(
  segments: readonly TextSegment[],
  spans: readonly (readonly [number, number])[],
) {
  const ranges: StaticRange[] = [];
  for (const [from, to] of spans) {
    let pos = 0;
    for (const seg of segments) {
      const len = seg.end - seg.start;
      const start = Math.max(from - pos, 0);
      const end = Math.min(to - pos, len);
      if (start < end) {
        ranges.push(
          new StaticRange({
            startContainer: seg.node,
            startOffset: seg.start + start,
            endContainer: seg.node,
            endOffset: seg.start + end,
          }),
        );
      }
      pos += len;
      if (pos >= to) break;
    }
  }
  return ranges;
}

// ---------- Component & Mount ----------

const SuggestionMessage = UiSchema.TaggedEnum({
  // `wording` is what the user wrote in place of the proposal they accept.
  Decided: {
    outcome: OutcomeSchema,
    label: Schema.String,
    wording: Schema.optional(Schema.String),
  },
  Sent: {},
  Began: { words: Schema.String },
  Undid: {},
  // A key asked for an answer, which the mount presses as its margin entry.
  Asked: { answer: AnswerSchema },
});
// The answer a key last asked for, numbered so a second press of one key is asked again.
const Asked = Schema.NullOr(
  Schema.Struct({ answer: AnswerSchema, count: Schema.Number }),
);
type SuggestionMessage = typeof SuggestionMessage.Type;

const SuggestionMountArgs = Schema.Struct({
  id: Schema.String,
  outcome: Schema.NullOr(OutcomeSchema),
  available: Schema.Boolean,
  undoable: Schema.Boolean,
  readonly: Schema.Boolean,
  children: SourceNodes,
  asked: Asked,
  // The keys that run each answer where the user is now, which its margin entry names,
  // and whether the page shows keys, as its entry then wears them too.
  keys: Schema.Record(AnswerSchema, Schema.Array(Schema.String)),
  showsKeys: Schema.Boolean,
});
type SuggestionMountArgs = typeof SuggestionMountArgs.Type;

const SuggestionMount = Mount.makeStream(
  "SuggestionMount",
  { args: SuggestionMountArgs.fields },
  (host: HTMLElement, initial, changes) =>
    Stream.callback<SuggestionMessage, never, AtomRegistry.AtomRegistry>((queue) =>
      Effect.gen(function* () {
        const send = (message: SuggestionMessage) => Queue.offerUnsafe(queue, message);

        let current: SuggestionMountArgs = initial;
        let presentedOutcome: Outcome | null = initial.outcome;
        let folding: Animation | null = null;
        let margin: ReturnType<typeof registerContribution> | null = null;
        let pendingFocus = false;
        // Whether the decision in force was made in this document.
        let decidedHere = false;
        let lastFocusedSlot: "lf-old" | "lf-new" | null = null;

        const oldSlot = () => host.querySelector(":scope > lf-old");
        const newSlot = () => host.querySelector(":scope > lf-new");

        // What the change is about, for the button's label and failure receipt: the
        // proposal where there is one, since that is what accepting brings about.
        // A deletion has only the words it would remove, so it says it is one.
        const label = () => {
          const put = slotIn(current.children, "lf-new");
          const slot = put || slotIn(current.children, "lf-old");
          const text = (slot && inlineText(named(readAtom, slot))) || current.id;
          return `${put ? "change" : "deletion"}: ${text.length > 48 ? text.slice(0, 48) + "…" : text}`;
        };

        const subject = (cap?: number) =>
          changeSubject(current.children, current.id, readAtom, cap);

        const offered = () =>
          current.outcome && !decidedHere && !current.keys.undo?.length
            ? []
            : offeredFor(current.outcome, current.undoable);

        const focusKey = () => (current.outcome ? "undo" : "accept");

        const triggerDecide = (outcome: Outcome, wording?: string) => {
          if (current.outcome || !current.available) return false;
          // Clear any page selection inside the suggestion before moving or retiring its
          // words; otherwise reconciliation can reconstruct the range and reopen Comment.
          getSelection()?.removeAllRanges();
          decidedHere = true;
          send(SuggestionMessage.Decided({ outcome, label: label(), wording }));
          return true;
        };
        const beginChange = () => {
          if (current.outcome || !current.available) return;
          if (sayingIt("place"))
            send(
              SuggestionMessage.Began({ words: proposed(current.children, readAtom) }),
            );
          else host.dispatchEvent(new CustomEvent("lf-say-it", { bubbles: true }));
        };

        const triggerUndo = () => {
          if (!current.outcome) return false;
          send(SuggestionMessage.Undid());
          return true;
        };

        const entries = (): EntryInput[] => {
          const outcome = current.outcome;
          let words: string | undefined;
          const change = () => (words ??= label());
          // Each control's tooltip says the change's words: where several changes share a
          // line, their controls can't all stand level with their own.
          const title = subject(40);
          const undoEntry = (): EntryInput => ({
            key: "undo",
            action: "undo",
            label: "Undo",
            accessibleLabel: `Undo ${outcome === "accept" ? "accepting" : "rejecting"} the suggested ${change()}`,
            title,
            rank: "primary",
            activation: "undo",
            command: commandOf("undo"),
            keys: current.keys.undo,
            showsKeys: current.showsKeys,
          });
          const decisionEntry = (kind: Exclude<Answer, "undo">): EntryInput => ({
            key: kind,
            ...FACE[kind],
            label: WORDS[kind],
            accessibleLabel: `${WORDS[kind]} the suggested ${change()}`,
            title,
            disabled: !current.available,
            activation: kind,
            command: commandOf(kind),
            keys: current.keys[kind],
            showsKeys: current.showsKeys,
          });
          return offered().map((key) =>
            key === "undo" ? undoEntry() : decisionEntry(key),
          );
        };

        const readMargin = (): ReadingOptions => {
          const outcome = current.outcome;
          return {
            kind: "change",
            subject: subject(),
            side: "before",
            entries: entries(),
            readings: [
              {
                id: `suggestion:${current.id}`,
                kind: outcome ? "action" : "question",
                text: outcome
                  ? `${outcome === "accept" ? "Accepted" : "Rejected"} suggested change`
                  : "Accept or reject suggested change",
                activate: () => margin?.focus(focusKey(), "move"),
              },
            ],
          };
        };

        const syncEmphasis = () => {
          if (current.outcome) {
            clearEmphasis(host);
            return;
          }
          const cut = oldSlot();
          const put = newSlot();
          if (!cut || !put) {
            clearEmphasis(host);
            return;
          }
          const oldSegs = textNodesUnder(cut);
          const newSegs = textNodesUnder(put);
          const read = (segs: readonly TextSegment[]) =>
            segs.map((s) => s.node.data.slice(s.start, s.end)).join("");
          const moved = movedWords(read(oldSegs), read(newSegs));
          if (!moved) {
            clearEmphasis(host);
            return;
          }
          emphasize(host, {
            del: toRanges(oldSegs, moved.del),
            ins: toRanges(newSegs, moved.ins),
          });
        };

        const withdrawOffer = () => {
          margin?.unregister();
          margin = null;
        };

        // A press that sends a gesture holds the user for the draw that presents its
        // result, which arrives through the component's update and the next props,
        // however many turns that takes. A press that sends nothing holds no one, so no
        // later update takes focus.
        const press = (activation: string) => {
          if (activation === "accept" || activation === "reject")
            pendingFocus = triggerDecide(activation);
          else if (activation === "change") beginChange();
          else if (activation === "undo") pendingFocus = triggerUndo();
        };

        const ensureOffer = () => {
          if (current.readonly || host.matches("[data-lf-readonly] *")) {
            withdrawOffer();
            return;
          }
          if (!margin) {
            margin = registerContribution({
              key: `suggestion:${current.id}`,
              target: host,
              read: readMargin,
              activate: press,
            });
          }
        };

        const stopFocus = onLocationChange((target) => {
          if (!target || !host.contains(target)) {
            lastFocusedSlot = null;
            return;
          }
          if (oldSlot() && target.closest("lf-old") === oldSlot())
            lastFocusedSlot = "lf-old";
          else if (newSlot() && target.closest("lf-new") === newSlot())
            lastFocusedSlot = "lf-new";
        });

        // "Accept all" (`features/question-view.ts`) accepts each suggestion by this, and
        // the comment box's Suggest accepts one in the user's words.
        Reflect.set(host, "accept", (wording?: string) =>
          triggerDecide("accept", wording),
        );

        ensureOffer();
        const drawn = Atom.make((get) => {
          followDrawn(get, host);
          return {};
        });
        yield* Stream.runForEach(Atom.toStream(drawn), () =>
          Effect.sync(syncEmphasis),
        ).pipe(Effect.forkScoped({ startImmediately: true }));

        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            folding?.cancel();
            folding = null;
            stopFocus();
            withdrawOffer();
            clearEmphasis(host);
            Reflect.deleteProperty(host, "accept");
          }),
        );

        yield* Stream.runForEach(Stream.drop(changes, 1), (next) =>
          Effect.sync(() => {
            // A newer ask of a key's, pressed once this draw has settled the user,
            // so the hold it sets waits for the decision's own draw.
            const asked =
              next.asked && next.asked.count !== current.asked?.count
                ? next.asked.answer
                : null;
            current = next;
            ensureOffer();
            const outcome = next.outcome;
            const changing = outcome !== presentedOutcome;
            const goingTag =
              outcome === "accept" ? "lf-old" : outcome === "reject" ? "lf-new" : null;
            const going =
              changing && outcome
                ? host.querySelector<HTMLElement>(`:scope > ${goingTag}`)
                : null;
            const active = focused(readAtom);
            const wasInGoing =
              Boolean(going && isLocationWithin(readAtom, going)) ||
              (goingTag !== null &&
                lastFocusedSlot === goingTag &&
                (active === null || active === document.body));
            // A decision replaces the entries the user may stand on, so focus moves to
            // what replaced them; any other change, such as the keys an entry wears
            // as the user steps into the question, repaints them where they stand.
            const held =
              changing &&
              (pendingFocus || Boolean(margin?.hasCurrentLocation() || wasInGoing));
            if (changing) pendingFocus = false;
            if (changing) {
              lastFocusedSlot = null;
              folding?.cancel();
              folding = null;
              presentedOutcome = outcome;
              if (outcome) {
                clearEmphasis(host);
                if (
                  going &&
                  motionPlays() &&
                  getComputedStyle(host).display === "block"
                )
                  folding = foldBlock(going);
              } else {
                syncEmphasis();
              }
            }
            margin?.update({ focus: held ? focusKey() : null });
            if (asked) margin?.activate(asked);
          }),
        );
      }),
    ),
);

const draftOf = (id: string | undefined) => ({ id: id ?? "", verb: "decide" });
const WritingCell = Renderer.ref<HTMLElement>("Suggestion.writing");

export const Suggestion = Html.component({
  name: "Suggestion",
  props: SuggestionProps,
  model: Schema.Struct({ asked: Asked }),
  message: SuggestionMessage,
  reads: {
    showsKeys: AdvertisesKeys,
    unsent: { provider: Draft, select: (_model, props) => draftOf(props.id) },
  },
}).make({
  init: () => ({ asked: null }),
  update: {
    Began: ($, { words }) =>
      ($.reads.unsent ? $ : $.run(Draft.set(draftOf($.props.id), words))).run(
        Focus.make({ ref: WritingCell, selector: "leaf-text", cause: "move" }),
      ),
    Sent: ($) => {
      const state = $.props.state;
      const words = $.reads.unsent?.text.trim();
      if (!words || outcomeOf(state) || !state?.decide?.available) return $.model;
      const attempt = $.reads.unsent?.attempt;
      return $.run(
        RecordAction.make({
          verb: "decide",
          detail: {
            outcome: "accept",
            wording: spaced($.props.children ?? [], words),
          },
          summary: `In your words: ${words}`,
          ...(attempt && { attempt }),
        }),
      );
    },
    Decided: ($, { outcome, label, wording }) => {
      const state = $.props.state;
      if (outcomeOf(state) || !state?.decide?.available) return $.model;
      return $.run(
        RecordAction.make({
          verb: "decide",
          detail: {
            outcome,
            ...(wording && { wording: spaced($.props.children ?? [], wording) }),
          },
          summary: wording
            ? `In your words: ${wording}`
            : `${outcome === "accept" ? "Accepted" : "Rejected"} suggested ${label}`,
        }),
      );
    },
    Undid: ($) => {
      const state = $.props.state;
      if (!outcomeOf(state)) return $.model;
      return $.run(UndoAction.make({ verb: "decide" }));
    },
    Asked: ($, { answer }) =>
      $.evolve({ asked: { answer, count: ($.model.asked?.count ?? 0) + 1 } }),
  },
  view: (h, model) => {
    const state = h.props.state;
    const outcome = outcomeOf(state);
    const decided = outcome !== null;
    const decide = state?.decide;
    const available = Boolean(decide?.available);
    const undoable = Boolean(decide?.undoable);
    const children = h.props.children ?? [];
    const cut = slotIn(children, "lf-old");
    const wording = state?.decide?.detail.wording;
    const writing = sayingIt("place") && !decided && h.reads.unsent !== null;
    // A slot's children with the user's words in place of its own: inside the one block
    // it holds, such as a paragraph, where it holds one.
    const reworded = (slot: SourceElement, words: string) => {
      const standing = slot.children.filter(
        (node) => typeof node !== "string" || node.trim(),
      );
      const [only] = standing;
      return standing.length === 1 && only && typeof only !== "string"
        ? renderSource(h, only, { children: [words] })
        : words;
    };
    const answers = offeredFor(outcome, undoable).map((answer) => ({
      id: commandOf(answer),
      title: WORDS[answer],
      answer: true,
      when: answer === "undo" || available,
      message: SuggestionMessage.Asked({ answer }),
    }));
    // The Mount on `<lf-suggestion>` names the keys that run each answer, so the
    // element is drawn inside the keys' view.
    return withKeys(h, { title: "On a suggested change", rows: answers }, (keys) =>
      renderHost(h, (root) =>
        root
          .onMount(
            SuggestionMount({
              id: h.props.id ?? "",
              outcome,
              available,
              undoable,
              readonly: Boolean(h.props.readonly),
              children,
              asked: model.asked,
              keys: {
                accept: keys.keys(commandOf("accept")),
                reject: keys.keys(commandOf("reject")),
                change: keys.keys(commandOf("change")),
                undo: keys.keys(commandOf("undo")),
              },
              showsKeys: h.reads.showsKeys,
            }),
          )
          .children(
            children.map((node) => {
              if (typeof node !== "string" && node.tag === "lf-new" && writing)
                return renderSource(h, node, { children: [], attrs: { hidden: "" } });
              if (typeof node !== "string" && node.tag === "lf-new" && wording)
                return renderSource(h, node, {
                  children: [reworded(node, wording)],
                });
              if (
                typeof node !== "string" &&
                (node.tag === "lf-old" || node.tag === "lf-new")
              ) {
                const quiet = decided
                  ? null
                  : node.tag === "lf-old"
                    ? "proposed deletion"
                    : "proposed insertion";
                return renderSource(h, node, {
                  children: [srOnly(h, quiet), ...renderSource(h, node.children)],
                });
              }
              return renderSource(h, node);
            }),
            wording && cut && !slotIn(children, "lf-new")
              ? h.el("lf-new").key("wording").children(reworded(cut, wording))
              : null,
            writing
              ? h.span
                  .key("writing")
                  .ref(WritingCell)
                  .attrs(offerAttributes("span", "lf-say-it"))
                  .children(
                    WidgetField(h, {
                      key: "field",
                      props: {
                        widget: h.props.id ?? "",
                        verb: "decide",
                        name: "wording",
                        label: "Your words",
                        hint: "Your words…",
                        sends: "use these words",
                        refusesMedia: "Images can’t go in a change of words",
                        busy: !available,
                      },
                      onEmit: { RequestedSend: () => SuggestionMessage.Sent() },
                    }),
                  )
              : null,
          ),
      ),
    );
  },
});

export const says: WidgetMeta["says"] = (source, get) =>
  changeSubject(source.children, source.attrs.id ?? "", get);

export default Suggestion satisfies WidgetComponent;
