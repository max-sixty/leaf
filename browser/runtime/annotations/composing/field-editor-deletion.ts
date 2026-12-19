/* Edge Backspace and Delete commands over hidden Markdown block markers, hard breaks,
 * and blank gaps, plus container unwrapping (`unwrapContainers`, shared with Shift+Tab).
 *
 * Keys at the edge of a line's shown words act on what the field shows there: a block,
 * its marker and the lines around it, never the source characters the preview hides or
 * dims beside the words one at a time, which a key would otherwise turn into words
 * (`#Title`, `-second item`, a stray `\`). Inline markup the preview shows at the
 * caret, as a revealed `**`, is edited as the characters it is.
 * - Backspace at the start of a block's words takes the marker opening the block, the
 *   innermost first: a heading's `#` (a setext heading's underline), an indented code
 *   block's indent, a task's box, an item's marker (turning the item into a plain
 *   paragraph), or a quote's `>` with the rest of its paragraph's and the blank quote
 *   lines beside it (`unwrap`). With no marker left it joins the block to the one
 *   before, after taking one at a time the blank lines the field draws as lines.
 *   Delete at the end of a block's words does the same to the block after it, the
 *   blank lines first. On a blank line between blocks, either key takes the line where
 *   the blocks around it read the same without it (`keeps`).
 * - Inside a block, a line break goes with the markup carrying it: a hard break's
 *   marker and the next line's markers, or a file's soft break with the joint that
 *   stands for it (`joints`). If a leading escape breaks the joined words, the escape
 *   can go with the break. A backslash hard break left with no words after it goes
 *   too, since it would show as `\`; a space hard break keeps its empty line when
 *   that line still continues the paragraph (`takeLastAfterBreak`).
 * - Code, a rule, a table and an HTML block are never joined to another block, and a
 *   fence's lines stay whole.
 * - A line holding nothing past its markers, as a fence's first code line or the next
 *   item Shift+Enter begins does, goes whole. Where the marker opens its list or quote,
 *   or a blank line stands above it, the user typed it, so Backspace takes the marker
 *   and leaves the line.
 * These rules propose each key's edits; the edit made is the first the draft reads as
 * before under (`keeps`). Where none does, and at an edge the rules never take, as the
 * start of code below its fence, the key moves the caret over the edge, as an arrow
 * does, so it never changes nothing, which reads as a broken field.
 *
 * Rejected: making hidden markup one of CodeMirror's atomic ranges, as a file's joints
 * are. The preview shows a heading's `# ` and a hard break's `\` dimmed while the caret
 * stands beside them, so no range hidden there would hold them, and CodeMirror's motion
 * skips an atomic range, so the caret could no longer reach an item's marker to change
 * it.
 */
import { LEAF, isBlockPlacement } from "../../lib/markdown.js";
import {
  LIST,
  carried,
  columns,
  differing,
  endOfContinuation,
  indentation,
  isCode,
  item,
  itemEnd,
  lastLine,
  markerOn,
  opened,
  trailingIndentation,
  type ContainerPlacement,
  type FieldReading,
  type LineParts,
  type Placement,
} from "./field-editor-reading.js";
import type { FieldPreview } from "./field-editor-preview.js";
import type { ChangeSet, EditorState, Line } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

type Edit = { from: number; to?: number; insert?: string };

const whole = (c: Placement) =>
  c.token.type !== "paragraph_open" && c.token.type !== "heading_open";

/** Build the Backspace/Delete edge-deletion handler (`deleteAtEdge`) and container
 * unwrapping (`unwrapContainers`, shared with Shift+Tab). */
export function createFieldDeletion(
  { message, reading, lineParts, hardBreakBefore, nextHolding, keeps }: FieldReading,
  jointBefore: FieldPreview["jointBefore"],
) {
  const deindent = (l: Line, outer: ContainerPlacement[], limit: number) => {
    const start = opened(l, outer);
    const rest = l.text.slice(start - l.from);
    const lead = rest.slice(0, indentation(rest));
    let cut = 0;
    while (cut < lead.length && columns(lead.slice(0, cut)) < limit) cut++;
    return { start, cut };
  };

  // A block's opening marker goes: a heading's `#` with its closing marks, an indented
  // code block's indent, an item's marker (lifting the whole item and its child blocks
  // out a level), and a quote's `>` with those of each line of the paragraph it opens
  // and the blank quote lines directly beside it, so the paragraph leaves the quote
  // whole and stays parted from what stays quoted. A setext heading's underline goes
  // with its line. In a file, a line the block above would take in as its own
  // words stands apart after a blank line, and a multi-line indented code block's
  // first line parts from the remaining code lines below. Where none of these keeps the
  // draft, as for a heading's words that would read as a rule (`# ___`), the marker
  // stays.
  function unwrap(
    state: EditorState,
    parts: LineParts & { own: [number, number] },
    stop: number = parts.words,
    owner: ContainerPlacement | undefined = parts.containers.find(
      (c) => markerOn(c, parts.line)?.[0] === parts.own[0],
    ),
  ): Edit[][] {
    const { line, own, block, containers } = parts;
    const [from] = own;
    if (from > line.to) {
      const underline = state.doc.lineAt(from);
      return [
        [{ from: underline.from - 1, to: underline.to }],
        [{ from: underline.from - 1, to: underline.to, insert: "\n" }],
      ];
    }
    const heading = block && isBlockPlacement(block, "heading_open") ? block : null;
    const changes: Edit[] = [{ from, to: stop }];
    const close =
      heading && own === heading.markers[0] ? heading.markers[1] : undefined;
    if (close && close[0] < close[1])
      changes.push({ from: parts.end, to: Math.max(parts.end, close[1]) });
    const trimEmpty = (endLine: number) => {
      let last = endLine;
      while (last > line.number && !state.doc.line(last).length) last--;
      return last;
    };
    let unwrappedLast: number | null = null;
    if (owner && isBlockPlacement(owner, "blockquote_open") && block) {
      const dropMark = (l: Line, [a, b]: [number, number], trimBefore: boolean) => ({
        from: trimBefore ? a - trailingIndentation(l.text.slice(0, a - l.from)) : a,
        to: b,
      });
      for (let n = line.number - 1; n >= 1; n--) {
        const l = state.doc.line(n);
        const mark = markerOn(owner, l);
        if (!mark || state.sliceDoc(mark[1], l.to).trim()) break;
        changes.unshift(dropMark(l, mark, true));
      }
      const last = trimEmpty(lastLine(state, block));
      unwrappedLast = last;
      for (let n = line.number + 1; n <= Math.min(last + 1, state.doc.lines); n++) {
        const l = state.doc.line(n);
        const mark = markerOn(owner, l);
        if (!mark) continue;
        const afterBlock = n > last;
        if (afterBlock && state.sliceDoc(mark[1], l.to).trim()) break;
        changes.push(dropMark(l, mark, afterBlock));
      }
    }
    if (owner && item(owner)) {
      unwrappedLast = trimEmpty(
        state.doc.lineAt(
          Math.max(
            owner.from,
            Math.min(
              itemEnd(state.field(reading).placed, owner, state.doc),
              state.doc.length,
            ) - 1,
          ),
        ).number,
      );
      const outer = containers.filter((c) => c !== owner);
      const limit = owner.token.lfSource.indent;
      for (let n = line.number + 1; n <= unwrappedLast; n++) {
        const { start, cut } = deindent(state.doc.line(n), outer, limit);
        if (cut > 0) changes.push({ from: start, to: start + cut });
      }
    }
    if (unwrappedLast !== null && unwrappedLast > line.number) {
      const tail = state.doc.line(unwrappedLast);
      // Include a lazy continuation line at the unwrapped block's end so `keeps` checks
      // only blocks outside this span (`narrowed` strips this no-op before dispatch).
      if (tail.from < tail.to && (changes.at(-1)?.to ?? 0) < tail.from)
        changes.push({
          from: tail.from,
          to: tail.from + 1,
          insert: tail.text.slice(0, 1),
        });
    }
    const carry = containers
      .filter((c) => c !== owner)
      .map(carried)
      .join("")
      .trimEnd();
    const afterEnd =
      unwrappedLast !== null
        ? state.doc.line(unwrappedLast).to
        : block && block.token.type !== "code_block"
          ? state.doc.line(lastLine(state, block)).to
          : line.to;
    const before = { from: line.from, insert: `${carry}\n` };
    // A message shows every line break. Include a neighbouring paragraph's
    // boundary in the edit so `keeps` lets it join. Other blocks must keep
    // their extent, or a table above could take in the words as another row.
    const keepBreak = (at: number, edge: "from" | "to"): Edit[] =>
      state.facet(message) &&
      state
        .field(reading)
        .placed.some((p) => p.token.type === "paragraph_open" && p[edge] === at)
        ? [{ from: at - 1, to: at, insert: "\n" }]
        : [];
    const left = keepBreak(line.from, "to");
    const right = keepBreak(afterEnd + 1, "from");
    // Order `before` ahead of marker removal at `line.from` so `mapPos(head, 1)` keeps
    // a caret at the line's start with the unwrapped words rather than on the blank line.
    const candidates = [
      [...left, ...changes, ...right],
      [before, ...changes, ...right],
    ];
    if (afterEnd < state.doc.length) {
      const after = { from: afterEnd, insert: `\n${carry}` };
      candidates.push([...left, ...changes, after], [before, ...changes, after]);
    }
    return candidates;
  }

  // Where taking `line` away starts: at the line break before it, and where that break
  // is a hard one, at its backslash, and at the breaks of the lines above it that hold
  // nothing else, since a hard break with no words after it shows as `\`.
  function brokenFrom(state: EditorState, line: Line) {
    let from = line.from - 1;
    for (let l = line, hard = hardBreakBefore(state, l); hard;) {
      from = hard.from;
      l = state.doc.lineAt(hard.from);
      const before = state.sliceDoc(
        opened(l, lineParts(state, l).containers),
        hard.from,
      );
      hard = before.trim() ? undefined : hardBreakBefore(state, l);
    }
    return from;
  }

  // An escape can keep a line's first mark from opening a block or inline format.
  // Try keeping the escape first, then taking it if the joined words need it gone.
  function joinHardBreak(state: EditorState, from: number, next: LineParts): Edit[][] {
    const join = { from, to: endOfContinuation(next) };
    const at = next.words;
    const escaped = state
      .field(reading)
      .placed.some(({ spelled }) =>
        spelled?.some(
          ([a, b, shown]) => a === at && shown && state.sliceDoc(a, b) === `\\${shown}`,
        ),
      );
    return escaped ? [[join], [join, { from: at, to: at + 1 }]] : [[join]];
  }

  // How many blank lines between two blocks the field draws as the gap between them
  // rather than as lines: one in a file, where the gap stands for it, and none in a
  // message, which shows each.
  const gapLines = (state: EditorState) => (state.facet(message) ? 0 : 1);

  // Takes a line holding nothing past its markers by `change`, which removes it whole,
  // or, where the blocks beside it would then read as one, as a paragraph and the `---`
  // under it would, leaves it blank (`keeps`).
  const lineGone = (line: Line, change: Edit): Edit[][] => [
    [change],
    [{ from: line.from, to: line.to }],
  ];

  // A heading holds one line, so words joining it from a line that ends in a hard break
  // leave that break, which would show as `\` at the heading's end, and the lines after
  // stand below it as a paragraph.
  function intoHeading(state: EditorState, prior: LineParts, words: number) {
    if (!prior.block || !isBlockPlacement(prior.block, "heading_open")) return [];
    const line = state.doc.lineAt(words);
    const hard = state
      .field(reading)
      .placed.find(
        ({ token, from }) =>
          token.type === "hardbreak" && from >= words && from <= line.to,
      );
    return hard ? [{ from: hard.from, to: line.to }] : [];
  }

  // The block ending on the line `prior` holds, joined by the words starting at `words`:
  // they follow its last word. An item or quote line holding none goes whole instead,
  // with the blank lines after it, and the words keep their own block. True where it is
  // a block never joined, one whose last line is its marks, as a setext heading's
  // underline, or source the field draws as typed, as a link's definition.
  function joined(
    state: EditorState,
    prior: LineParts,
    words: number,
  ): Edit[][] | boolean {
    if (prior.block)
      return (
        whole(prior.block) ||
        prior.marks || [
          [{ from: prior.end, to: words }, ...intoHeading(state, prior, words)],
        ]
      );
    if (!prior.bare) return true;
    return lineGone(prior.line, {
      from: prior.line.from,
      to: state.doc.lineAt(words).from,
    });
  }

  // Deleting the last character on a line after a hard break: a space break keeps its
  // empty continuation line when that line still continues the paragraph (`hardBreakBefore`),
  // while a backslash break goes with the character since an empty line leaves `\` visible.
  function takeLastAfterBreak(
    state: EditorState,
    line: Line,
    hard: Placement,
    words: number,
    end: number,
  ): Edit[][] {
    const gone = [{ from: brokenFrom(state, line), to: end }];
    if (state.sliceDoc(hard.from, line.from - 1).trim()) return [gone];
    const left = state.update({ changes: { from: words, to: end } }).state;
    return hardBreakBefore(left, left.doc.lineAt(words))
      ? [[{ from: hard.from, to: end, insert: state.sliceDoc(hard.from, words) }], gone]
      : [gone];
  }

  // What Backspace at `at` takes: the edits it would make, in the order tried (see the
  // header for which is made); true at an edge it never takes, and false where
  // CodeMirror's own deletion acts.
  function deletionBefore(state: EditorState, at: number): Edit[][] | boolean {
    const line = state.doc.lineAt(at);
    const parts = lineParts(state, line);
    const { block, own, words } = parts;
    if (parts.bare) {
      const gone = lineGone(line, {
        from: line.number > 1 ? brokenFrom(state, line) : line.from,
        to: line.to,
      });
      const opens =
        state
          .field(reading)
          .placed.some(
            ({ token, from }) =>
              from === line.from &&
              (LIST.test(token.type) || token.type === "blockquote_open"),
          ) || !state.doc.line(line.number - 1).text.trim();
      if (!own || !opens) return gone;
      // The edit runs from the line above, so the check lets that line's block take in
      // the spaces left on this one, as Backspace's other edits that span blocks do.
      const from = Math.max(0, line.from - 1);
      return [[{ from, to: line.to, insert: state.sliceDoc(from, own[0]) }], ...gone];
    }
    // A blank line of a file goes whole where the blocks around it read as they did
    // without it, and otherwise stays, as between a paragraph and the `---` that would
    // make it a heading.
    if (!block && !line.text.trim() && !state.facet(message) && line.number > 1)
      return [[{ from: brokenFrom(state, line), to: line.to }]];
    if (!block) return false;
    if (!parts.first) {
      const hard = hardBreakBefore(state, line);
      if (hard && at === parts.end && [...state.sliceDoc(words, at)].length === 1)
        return takeLastAfterBreak(state, line, hard, words, at);
      if (at > words) return false;
      if (parts.code) return [[{ from: line.from - 1, to: words }]];
      if (parts.marks) return true;
      // A table's and an HTML block's lines show their source at the caret, which keys
      // edit as characters.
      if (whole(block)) return false;
      if (hard) return joinHardBreak(state, hard.from, parts);
      return [[jointBefore(state, line) ?? { from: line.from - 1, to: parts.markers }]];
    }
    if (at > words) return false;
    if (own) return unwrap(state, { ...parts, own });
    if (parts.code && !state.sliceDoc(words, line.to).trim())
      return [[{ from: line.from - 1, to: line.to }]];
    if (whole(block)) return true;
    const { held, between } = nextHolding(state, line, false);
    if (!held) return false;
    // The blank line above goes, from the end of the block before, which it joins in a
    // message, which shows each blank line.
    if (between > gapLines(state)) {
      const blank = state.doc.line(line.number - 1);
      return [
        [{ from: held.to, to: line.from, insert: state.sliceDoc(held.to, blank.from) }],
      ];
    }
    return joined(state, lineParts(state, held), words);
  }

  // What Delete at `at` takes, as `deletionBefore` says.
  function deletionAfter(state: EditorState, at: number): Edit[][] | boolean {
    const line = state.doc.lineAt(at);
    const parts = lineParts(state, line);
    const below =
      line.number < state.doc.lines ? state.doc.line(line.number + 1) : null;
    if (parts.bare)
      return below !== null && lineGone(line, { from: line.from, to: below.from });
    const { block, end } = parts;
    // A blank line goes whole, as Backspace takes it, so the line below keeps its start
    // rather than taking the blank line's spaces, which can make it code, or keep a `#`
    // from opening a heading. A message shows each line, so there it goes even where the
    // blocks beside it then join, and the edit runs from the end of the block above, so
    // the check sees the blocks it joins.
    if (!block && below && !line.text.trim()) {
      const { held } = nextHolding(state, line, false);
      return [
        [
          state.facet(message) && held
            ? {
                from: held.to,
                to: below.from,
                insert: state.sliceDoc(held.to, line.from),
              }
            : { from: line.from, to: below.from },
        ],
      ];
    }
    if (!block) return false;
    const hard = hardBreakBefore(state, line);
    if (
      hard &&
      !parts.first &&
      at === parts.words &&
      [...state.sliceDoc(at, end)].length === 1
    )
      return takeLastAfterBreak(state, line, hard, at, end);
    if (at < end || !below) return false;
    if (isCode(block.token)) {
      if (!parts.code || parts.code.last) return true;
      return [[{ from: line.to, to: lineParts(state, below).words }]];
    }
    if (whole(block)) return at === line.to && line.number === lastLine(state, block);
    if (line.number < lastLine(state, block)) {
      const next = lineParts(state, below);
      if (next.marks) return true;
      const breaks = hardBreakBefore(state, below);
      if (breaks) return joinHardBreak(state, breaks.from, next);
      return [[jointBefore(state, below) ?? { from: line.to, to: next.markers }]];
    }
    if (parts.marks) return true;
    const breaks = hardBreakBefore(state, below);
    if (breaks && keeps(state, state.changes({ from: breaks.from, to: below.to })))
      return [[{ from: breaks.from, to: below.to }]];
    const { held, between } = nextHolding(state, line, true);
    if (!held) return false;
    if (between > gapLines(state))
      return [
        [{ from: line.to, to: held.from, insert: state.sliceDoc(below.to, held.from) }],
      ];
    const next = lineParts(state, held);
    if (next.bare) return lineGone(held, { from: held.from - 1, to: held.to });
    if (next.own) return unwrap(state, { ...next, own: next.own });
    if (!next.block || whole(next.block)) return true;
    return [[{ from: at, to: next.words }, ...intoHeading(state, parts, next.words)]];
  }

  // `changes` without the source each edit puts back as it was, so the field rewrites
  // only what the key changes: an edit spans the blocks it joins for `keeps` to check
  // them, as Backspace on a message's blank line runs from the end of the block above.
  function narrowed(state: EditorState, changes: ChangeSet) {
    const edits: Edit[] = [];
    changes.iterChanges((from, to, _fromB, _toB, inserted) =>
      edits.push(differing(state.sliceDoc(from, to), inserted.toString(), from)),
    );
    return state.changes(edits);
  }

  const deleteAtEdge =
    (forward: boolean): ((view: EditorView) => boolean) =>
    (view) => {
      const { state } = view;
      const { main } = state.selection;
      if (state.readOnly || !main.empty || state.selection.ranges.length > 1)
        return false;
      const taken = (forward ? deletionAfter : deletionBefore)(state, main.head);
      if (taken === false) return false;
      const changes = (taken === true ? [] : taken)
        .map((edits) => state.changes(edits))
        .find((edit) => !edit.empty && keeps(state, edit));
      view.dispatch(
        changes
          ? state.update({
              changes: narrowed(state, changes),
              // The caret stays before the words it stood before, past a line put above them.
              selection: { anchor: changes.mapPos(main.head, 1) },
              scrollIntoView: true,
              userEvent: forward ? "delete.forward" : "delete.backward",
            })
          : state.update({
              selection: view.moveByChar(main, forward),
              scrollIntoView: true,
              userEvent: "select",
            }),
      );
      return true;
    };

  // Unwrap the innermost list item or blockquote holding `line` by one level: a depth-1
  // list item un-bullets whole (or de-indents from a second paragraph onward), and a
  // blockquote un-quotes the paragraph or block it holds.
  function unwrapAt(state: EditorState, line: Line) {
    const parts = lineParts(state, line);
    const inner = parts.containers.at(-1);
    if (!inner) return null;
    const startLine = parts.block ? state.doc.lineAt(parts.block.from) : line;
    const startParts =
      startLine.number === line.number ? parts : lineParts(state, startLine);
    let own: [number, number];
    let stop: number;
    if (item(inner) && startLine.number !== state.doc.lineAt(inner.from).number) {
      const outer = startParts.containers.filter((c) => c !== inner);
      const { start, cut } = deindent(startLine, outer, inner.token.lfSource.indent);
      if (cut <= 0) return null;
      own = [start, start + cut];
      stop = start + cut;
    } else {
      const mark = markerOn(inner, startLine);
      if (!mark) return null;
      own = mark;
      stop =
        !startParts.block || startParts.block.token.type === "paragraph_open"
          ? startParts.words
          : mark[1];
    }
    const expectedDepth = startParts.containers.length - 1;
    // Accept a candidate only when it keeps surrounding blocks (`keeps`), actually moves
    // `startLine` one container shallower, and preserves every leaf block's kind inside
    // the unwrapped span (e.g. stripping an item's indent from an over-indented paragraph
    // or code block can leave it inside the item or demote code to prose).
    const made = unwrap(state, { ...startParts, own }, stop, inner)
      .map((edits) => state.changes(edits))
      .find((changes) => {
        if (!keeps(state, changes)) return false;
        const next = state.update({ changes }).state;
        const moved = (at: number) => next.doc.lineAt(changes.mapPos(at, 1));
        if (lineParts(next, moved(startLine.from)).containers.length !== expectedDepth)
          return false;
        let lastEdited = startLine.to;
        changes.iterChangedRanges((_fromA, toA) => {
          lastEdited = Math.max(lastEdited, toA);
        });
        const spanEnd = state.doc.lineAt(lastEdited).to;
        for (const b of state.field(reading).placed) {
          if (!LEAF.test(b.token.type) || b.from < startLine.from || b.from > spanEnd)
            continue;
          if (
            lineParts(next, moved(state.doc.lineAt(b.from).from)).block?.token.type !==
            b.token.type
          )
            return false;
        }
        return true;
      });
    return made ? { start: startLine.number, changes: made } : null;
  }

  // Unwrap every container covered by `[from, to]` by one level, bottom-up so earlier
  // line numbers stay stable and one undo step reverses the whole press.
  function unwrapContainers(state: EditorState, from: number, to: number) {
    const first = state.doc.lineAt(from).number;
    const last =
      to > from && state.doc.lineAt(to).from === to
        ? state.doc.lineAt(to - 1).number
        : state.doc.lineAt(to).number;
    let cur = state;
    let full = state.changes([]);
    for (let n = last; n >= first; n--) {
      const step = unwrapAt(cur, cur.doc.line(n));
      if (!step) continue;
      full = full.compose(step.changes);
      cur = cur.update({ changes: step.changes }).state;
      n = step.start;
    }
    return full.empty ? null : { changes: full, narrowed: narrowed(state, full) };
  }

  return { deleteAtEdge, unwrapContainers };
}
