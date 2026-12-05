/* lf-suggestion: an edit to content the user has already seen, offered as a
 * proposal rather than shipped as a fait accompli. Accept or Reject rides the action
 * channel as one `decide` with its outcome; the next version eventually carries the
 * settled markup.
 *
 * The log owns the absolute outcome, so reloads and tabs converge. Once that outcome
 * stands, the surviving slot remains and the retired slot folds away as trackable
 * motion. Undo remains while that decision can still be withdrawn. The optimistic
 * content and Undo carry visual feedback; a live announcement says the same decision
 * without restating it on screen. Both are drawn from the reading, the press's pending
 * decision included, so Undo is live from the press on and a refusal, which restores
 * the server's state, returns Accept and Reject.
 *
 * The suggestion owns only those entries and their semantics. It contributes an immutable
 * reading through `registerContribution`; the margin projection joins it to comment threads,
 * decisions, delivery status, activity, and temporary reaction controls for this same
 * target.
 * That owner renders and places the resulting entries, in the rail or as a pin, and
 * reads rendered descendants when a project makes the target `display: contents`. A suggestion never creates a second RHS surface or
 * geometry model of its own.
 *
 * It draws no view: its words are the author's two slots, which the theme paints from
 * the marks this module writes on them, its controls are entries the margin draws, and
 * its emphasis is highlight ranges. So it is a plain custom element on the protocol
 * host/element-integration.ts states, not an Effect UI widget (browser/AGENTS.md,
 * "Renderers"): `Contribute` (effect-widget.ts) stands entries on the widget's element and
 * hands focus nowhere, where this contribution perches on the containing passage once
 * an accepted deletion leaves layout (`#offer`) and takes the user from what a decision
 * retires to the control that replaces it (`#draw`). Each set of `state` draws in the
 * setter, a press's included, since Leaf sets the reading that holds the press before
 * `lf-action` returns. */
import { keeps } from "/runtime/lib/keeps.js";
import { COMMANDS, CONNECT, sendGesture } from "/runtime/lib/widget-events.js";
import { currentLocationIn } from "../runtime/dom/focus.js";
import { foldBlock, motionPlays } from "../runtime/dom/motion.js";
import { registerContribution } from "../runtime/features/contributions.js";
import {
  elementReading,
  renderRetired,
  textNodesUnder,
} from "../runtime/readings/passages.js";
import { alignText } from "/runtime/lib/text-alignment.js";
import { readAtom } from "../runtime/base/state-atom.js";
import type { WidgetState } from "../types/domain.js";
import type {
  EntryInput,
  ReadingOptions,
} from "../runtime/features/contribution-controls.js";

type Outcome = "accept" | "reject";
type SuggestionState = { decide?: { detail?: { outcome?: Outcome } } };
type TextSegment = ReturnType<typeof textNodesUnder>[number];

const WORDS = { accept: "Accept", reject: "Reject" };
// A slot's words as its author wrote them, which name the change whatever was decided:
// the decision in force retires a slot from what the page says (`says`).
const proposed = (slot: Element) => elementReading(readAtom, slot, "wrote");
// The outcome of the decision in force, or null while the suggestion is undecided or
// has no reading.
const outcomeOf = (state: SuggestionState | undefined) =>
  state?.decide?.detail?.outcome ?? null;
// The slot each outcome retires, and the one it keeps.
const SLOTS = {
  accept: { going: ":scope > lf-old", kept: ":scope > lf-new" },
  reject: { going: ":scope > lf-new", kept: ":scope > lf-old" },
};
const FACE: Record<Outcome, Pick<EntryInput, "action" | "tone" | "rank">> = {
  accept: { action: "accept", tone: "positive", rank: "primary" },
  reject: { action: "reject", tone: "negative", rank: "secondary" },
};

// ---------- word-level emphasis ----------
// A block replacement asked the user to eyeball-diff two paragraphs for the words
// that moved. The slots' whole tints stay — they are what a dead copy keeps — and on
// the live page the words that differ deepen, painted through the highlight registry
// so no node is wrapped (Paint; don't wrap) and cleared when the suggestion settles.
// `movedWords` keeps alignment and the similarity threshold in one reading before
// this module turns its offsets into highlight ranges.
//
// The two highlights are registered once and shared. A suggestion's ranges arrive
// and leave through `arriving` and `leaving`, applied together in a microtask at the
// end of the task, so the paint still lands before the next frame. In Firefox a
// highlight's delete costs more the larger the highlight is, since it walks the list
// to find the range; an add doesn't. So taking each suggestion's ranges off as it
// left, like rebuilding both highlights from every suggestion for each one, would
// cost the square of the ranges when a page removed or upgraded many suggestions. A
// removal rebuilds each highlight once from the ranges it keeps, as
// lf-text-document.js's `unpaint` does. The ranges are static, as lf-text-document.js's
// are: a live range collapses when a move carries its nodes, as a card carries a
// suggestion to another column, and the slots' words never change under one.
const EMPHASIS = { del: "lf-sug-del", ins: "lf-sug-ins" };
const emphasized = new Map<Element, StaticRange[]>(); // suggestion element → its ranges in either highlight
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
  // Under the comment marks (priority -1): a passage the user pointed at
  // outranks the widget's own emphasis wherever the two overlap.
  const make = () => Object.assign(new Highlight(), { priority: -1 });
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

customElements.define(
  "lf-suggestion",
  class extends HTMLElement {
    // What the obligation was answered with: the decision.
    static answerWords(value: unknown) {
      return value !== null &&
        typeof value === "object" &&
        "outcome" in value &&
        value.outcome === "accept"
        ? "Accepted"
        : "Rejected";
    }

    #state: WidgetState | undefined;
    #margin: ReturnType<typeof registerContribution> | null = null;
    #commands: HTMLElement["lfCommands"] = null;
    #presentedOutcome: Outcome | null = null;
    #folding: Animation | null = null;
    // Whether a press of the suggestion is running: one of its controls, on any surface,
    // or one of its keys (`activate`), which the draw it causes reads (`#draw`).
    #pressing = false;

    /** Leaf's reading of the suggestion (extending-leaf.md, "Verbs, `state`, obligations, and bound data"), undefined off a
     *  Leaf page. Each set draws it at once. */
    get state() {
      return this.#state;
    }
    set state(value: WidgetState | undefined) {
      this.#state = value;
      this.#draw();
    }

    // A move that keeps the element in the page (`moveBefore`, dom-move.js), as a card
    // carried to another column makes, keeps its contribution to the shared margin
    // entry cluster and its emphasis, which follow it there. A move that takes it out
    // and puts it back, as where the browser lacks `moveBefore`, disconnects it, and
    // connecting again restores both.
    connectedCallback() {
      // Leaf sets `state` before this returns where it can, which draws it.
      this.dispatchEvent(new Event(CONNECT, { bubbles: true, composed: true }));
      // The controls first, so a failure of the paint below leaves them working.
      this.#offer();
      // Presentation, not input, so an exhibited pending change gets it too: quoting
      // gates the action channel, never what a change looks like. Both read the state
      // Leaf set; painted attributes are output only.
      this.#voice();
      this.#emphasize();
    }

    connectedMoveCallback() {}

    disconnectedCallback() {
      this.#margin?.unregister();
      this.#margin = null;
      clearEmphasis(this);
    }

    #offer() {
      // Quoted material is exhibited, not offered: a suggestion inside an
      // exhibit shows what a pending change looks like, so it keeps the marks
      // the theme draws and never grows controls to decide it with.
      if (this.matches("[data-lf-exhibit] *") || this.#margin) return;
      this.#ensureCommands();
      this.#margin = registerContribution({
        key: `suggestion:${this.id}`,
        // An accepted deletion (or rejected insertion) has no surviving slot and the
        // suggestion itself leaves layout. Undo still belongs to the containing passage,
        // so that passage becomes its perch while the gesture can be withdrawn. Which
        // slot survives is the outcome's, so no reading of layout decides it.
        target: () => {
          const outcome = this.#outcome();
          return !outcome || this.querySelector(SLOTS[outcome].kept)
            ? this
            : this.parentElement;
        },
        source: () => this,
        read: () => this.#readMargin(),
        activate: (activation: string) => {
          this.#pressing = true;
          try {
            if (activation === "accept" || activation === "reject")
              this.#decide(activation);
            else if (activation === "undo") this.#undoOutcome();
          } finally {
            this.#pressing = false;
          }
        },
      });
    }

    // Which controls the suggestion offers now, as keys: the question a command row's
    // `when` asks on every keyboard repaint, answered without building the entries, whose
    // labels read the suggestion's words.
    #offered(): (Outcome | "undo")[] {
      const outcome = this.#outcome();
      const decide = this.#state?.decide;
      if (outcome)
        return decide && "undoable" in decide && decide.undoable ? ["undo"] : [];
      const decisions: Outcome[] = ["accept", "reject"];
      return decisions;
    }

    #entries() {
      const outcome = this.#outcome();
      let words: string | undefined;
      const change = () => (words ??= this.#label());
      const entry = {
        undo: (): EntryInput => ({
          key: "undo",
          action: "undo",
          label: "Undo",
          accessibleLabel: `Undo ${outcome === "accept" ? "accepting" : "rejecting"} the suggested change: ${change()}`,
          rank: "primary",
          activation: "undo",
          scope: this.#commands,
        }),
      };
      const decision = (kind: Outcome): EntryInput => ({
        key: kind,
        ...FACE[kind],
        label: WORDS[kind],
        accessibleLabel: `${WORDS[kind]} the suggested change: ${change()}`,
        disabled: !this.#state?.decide?.available,
        activation: kind,
        scope: this.#commands,
      });
      return this.#offered().map((key) =>
        key === "undo" ? entry.undo() : decision(key),
      );
    }

    #readMargin(): ReadingOptions {
      const outcome = this.#outcome();
      const entries = this.#entries();
      return {
        // What a suggestion is, for a face that stands for it: a pin folded for want of
        // room wears this kind's (features/margin-model.js, `clusterProjection`).
        kind: "change",
        // The slots use tint and strike/insert paint to carry their relationship on the
        // page. Away from that paint, concatenating them turns `red` → `blue` into the
        // meaningless `redblue`; give Page Map that relation in words.
        subject: this.#subject(),
        side: "before",
        entries,
        readings: entries.length
          ? [
              {
                id: `suggestion:${this.id}`,
                // Before settlement this contribution is the obligation, so suppress the shared
                // ask at the same target. Afterwards Undo remains without inventing a
                // second page-map reading.
                kind: outcome ? "action" : "on-me",
                ...(outcome ? {} : { represents: true }),
                text: outcome
                  ? `${outcome === "accept" ? "Accepted" : "Rejected"} suggested change`
                  : "Accept or reject suggested change",
                activate: () => this.#margin?.focus(this.#focusKey(), "move"),
              },
            ]
          : [],
      };
    }

    #focusKey() {
      return this.#outcome() ? "undo" : "accept";
    }

    #refreshMargin(held: boolean) {
      if (!this.#margin) return;
      this.#margin.update({ focus: held ? this.#focusKey() : null });
      this.dispatchEvent(new CustomEvent(COMMANDS, { bubbles: true, composed: true }));
    }

    #ensureCommands() {
      if (this.#commands) return;
      const labels: [Outcome | "undo", string][] = [
        ["accept", "Accept"],
        ["reject", "Reject"],
        ["undo", "Undo"],
      ];
      this.#commands = {
        title: "On a suggested change",
        rows: labels.map(([key, label]) => ({
          id: `suggestion.${key}`,
          contextKeys: () => {
            const position = this.#offered().indexOf(key);
            return position === -1 ? [] : [String(position + 1)];
          },
          control: () => this.#margin?.control(key) ?? null,
          bindingBadge: null,
          decision: true,
          title: label,
          when: () => this.#offered().includes(key),
          run: () => this.#margin?.activate(key),
        })),
      };
      this.lfCommands = this.#commands;
      this.dispatchEvent(new CustomEvent(COMMANDS, { bubbles: true, composed: true }));
    }

    // What the change is about, for the button's label and failure receipt: the
    // proposal where there is one, since that is what accepting brings about —
    // a deletion has only the markup it would remove.
    #label() {
      const slot =
        this.querySelector(":scope > lf-new") || this.querySelector(":scope > lf-old");
      const text = (slot && proposed(slot)) || this.id;
      return text.length > 48 ? text.slice(0, 48) + "…" : text;
    }

    #subject() {
      const cut = this.querySelector(":scope > lf-old");
      const put = this.querySelector(":scope > lf-new");
      const before = cut ? proposed(cut) : "";
      const after = put ? proposed(put) : "";
      if (before && after) return `${before} → ${after}`;
      return before || after || this.id;
    }

    // The page's blanket answer (`awaits.all`) calls the deciding verb by name.
    decide(outcome: Outcome) {
      return this.#decide(outcome);
    }

    // A press makes the reversible decision locally and the outbox carries that exact
    // projection until the log accounts for it. Leaf sets the reading that holds it
    // before `lf-action` returns, which settles the slot (`#draw`), so the retired slot
    // folds before the document-wide settlement paint can hide the old words without
    // motion. A refusal removes the local winner, and the reading returns the pending
    // suggestion with Accept and Reject.
    #decide(outcome: Outcome) {
      if (this.#outcome()) return;
      if (!this.#state?.decide?.available) return;
      const label = this.#label();
      // This decision replaces words the user may still have selected. Clear that
      // page range before moving its nodes, independent of whether activation came from
      // pointer, Enter, Space, or an address route; otherwise later reconciliation can
      // reconstruct the relocated range and raise its Comment field again.
      getSelection()?.removeAllRanges();
      // Leaf's set inside `lf-action` draws the decision, which hands a user who
      // pressed it to Undo (`#draw`).
      sendGesture(this, "lf-action", {
        verb: "decide",
        detail: { outcome },
        says: `${outcome === "accept" ? "Accepted" : "Rejected"} suggested change: ${label}`,
      });
    }

    #undoOutcome() {
      if (this.#outcome()) sendGesture(this, "lf-undo", { verb: "decide" });
    }

    // Draws the reading Leaf set. A draw that finds the outcome it presents already
    // changes nothing on the page, which is what makes the poll's replay of this tab's
    // own decision the no-op an absolute action promises to be. The private presented
    // outcome owns that idempotence; the attribute is CSS and export paint and never
    // feeds the component's semantic decisions back in. Every draw publishes the margin
    // reading, since whether a decision is available or undoable moves with no outcome
    // moving. Asked once the page stands as the decision leaves it, since a margin
    // entry says where down the page its target is.
    //
    // The user lands on the control the new state offers, Undo once decided and Accept
    // once undone, where they pressed the suggestion or stood in what the change
    // retires. A press is one of its controls on any surface, by key or pointer, whether
    // or not the browser focused it, or one of its keys; Page Map closes as it runs one.
    // Standing in it, as when another tab decides, is being on one of its controls,
    // which the new reading replaces, or in the slot a decision hides, whose typed words
    // Undo brings back. Undo stands at the head of the suggestion's row, as the
    // contribution's one entry, so after a Reject it stands where Accept stood.
    #draw() {
      const outcome = this.#outcome();
      const changing = outcome !== this.#presentedOutcome;
      const going =
        changing && outcome ? this.querySelector(SLOTS[outcome].going) : null;
      const held =
        this.#pressing ||
        Boolean(
          this.#margin?.hasCurrentLocation() ||
          (going && currentLocationIn(readAtom, going)),
        );
      if (changing) {
        // Cancel only the fold this suggestion started so any author animation on a slot survives.
        this.#folding?.cancel();
        this.#folding = null;
        if (outcome) this.#settle(outcome);
        else this.#reopen();
      }
      this.#refreshMargin(held);
    }

    #settle(outcome: Outcome) {
      // Read before the state moves: deciding retires the slot, and its words leave
      // the page's reading with it.
      const fold = this.#fold(outcome);
      this.#presentedOutcome = outcome;
      keeps(this, "data-lf-state", outcome);
      // The retired slot's marker is the layer's rendering of that state, and the
      // theme's one hide rule reads it. The accepted response replays through this
      // method on the gesture's own tab, so it hides the slot in the frame the
      // decision lands; the layer then writes the same mark unconditionally.
      renderRetired(this, outcome);
      // The emphasis goes with the pending state: a decided suggestion is plain
      // prose. So does the word naming each slot, which is the same fact said to
      // whoever is listening.
      clearEmphasis(this);
      this.#voice();
      this.#folding = fold?.() ?? null;
      // The only remaining circle is Undo, which still acts; the fold and surviving
      // content carry the outcome without leaving another status beside them.
    }

    // An undo, from this tab or another: the slots stand as proposed again, with their
    // words and emphasis, and any fold still playing was stopped above.
    #reopen() {
      this.#presentedOutcome = null;
      // The page's settlement paint (paintSettlements) writes the same marks, but only
      // in a later pass, so an Undo pressed here shows the slots in the press's task.
      this.removeAttribute("data-lf-state");
      renderRetired(this, null);
      this.#voice();
      this.#emphasize();
    }

    // The retired slot's room, given back as motion rather than taken in a frame. Only
    // where there is room worth following: a slot holding block content is the case that
    // moves the page, and an inline one swaps a few words inside a line the user is
    // looking at.
    //
    // Chosen before the decision and played after it, so the state the rest of the
    // page reads is true from the first frame — the log has it, the panel's count has
    // it, a second tab converging on it has it — while the pixels catch up. `foldBlock`
    // keeps the slot drawn over the rule that hides it for exactly as long as its
    // pixels fold, starts from its intrinsic size and releases every override when the
    // effect ends or Undo cancels it.
    #fold(outcome: Outcome) {
      if (!motionPlays()) return null;
      const going = this.querySelector<HTMLElement>(SLOTS[outcome].going);
      if (!going) return null;
      const style = getComputedStyle(going);
      if (style.display !== "block") return null;
      return () => foldBlock(going);
    }

    // Which slot is which, for a user listening. A struck red run and a green one
    // are the whole of what says "these words are going" and "these are the proposal",
    // and none of it is text: a screen reader reads the sentence twice, the two
    // readings contradicting each other, with nothing to say that either is a change.
    // Worst on the case the emphasis below hands back for the same reason — an
    // insert- or delete-only change, where the tint is the entire story and a listener
    // hears one perfectly ordinary sentence.
    //
    // ARIA's own names for the two, said as text, because text is the one thing every
    // screen reader announces in every mode, which is why role="deletion" is not what
    // stands here. It follows the state exactly as the
    // emphasis does: a decided suggestion is plain prose, so the surviving slot gives
    // up this word along with its marks.
    //
    // "proposed", because the word is only ever on a slot nobody has decided and has to
    // say so itself. Pendingness was encoded as the word's presence, which is the one
    // thing no user can perceive — there is no settled slot alongside to compare it
    // against — and `deletion` is ARIA's name for the act already carried out, so a
    // listener heard a change announced as made while the page was still asking. The
    // theme shows this word wherever the ✓/✗ row is not there to say the same thing.
    #voice() {
      const decided = Boolean(this.#outcome());
      for (const [tag, word] of [
        ["lf-old", "proposed deletion"],
        ["lf-new", "proposed insertion"],
      ] as const)
        for (const slot of this.querySelectorAll(`:scope > ${tag}`))
          keeps(slot, "data-lf-quiet", decided ? null : word);
    }

    // The words that moved, as ranges over both slots' own text nodes. Which words
    // those are, and whether the pair shares enough ink to be worth marking at all,
    // is `movedWords`.
    #emphasize() {
      if (this.#outcome()) return;
      const oldSlot = this.querySelector(":scope > lf-old");
      const newSlot = this.querySelector(":scope > lf-new");
      if (!oldSlot || !newSlot) return; // insert- or delete-only: the tint is the story
      const oldSegs = textNodesUnder(oldSlot);
      const newSegs = textNodesUnder(newSlot);
      const read = (segs: readonly TextSegment[]) =>
        segs.map((s) => s.node.data.slice(s.start, s.end)).join("");
      const moved = movedWords(read(oldSegs), read(newSegs));
      if (!moved) return;
      emphasize(this, {
        del: toRanges(oldSegs, moved.del),
        ins: toRanges(newSegs, moved.ins),
      });
    }

    // Which of the three changes this is, for anything naming it away from the page:
    // a row in the panel's On view, the label on a comment anchored here. The slots are the
    // whole of the answer — both is a rewrite, lf-new alone inserts, lf-old alone
    // deletes — and it is the reading #voice already speaks on the slots themselves,
    // said once for the element. A settled suggestion keeps the word it had: the
    // retired half stays in the markup, and a decision changed the outcome rather than
    // the kind of thing that was proposed.
    lfWord() {
      const cut = this.querySelector(":scope > lf-old");
      const put = this.querySelector(":scope > lf-new");
      return cut && put ? "rewrite" : put ? "insertion" : "deletion";
    }

    // Its words, for the same askers: the slots' text nodes run together away from the
    // strike and insert paint, and a thread on a rewrite was quoted as
    // "courtyardcovered terrace".
    lfSays() {
      return this.#subject();
    }

    #outcome() {
      return outcomeOf(this.#state);
    }
  },
);
