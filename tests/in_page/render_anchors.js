/* Compiled from render_anchors.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/test_render_anchors.py and its journeys namesake do inside the
   page. */
import {
  anchorForRange,
  COMMENT_MARK,
  commentDraft,
  getService,
  move,
  PENDING_MARK,
  pageRange,
  placeAgain,
  queryAllUnder,
  resolveAnchor,
  SYNTAX_HIGHLIGHT_PREFIX,
  saveDraft,
  TEXT_BLOCK,
  textNodesUnder,
  ThreadActions,
  whenApplicationPresented,
} from "/runtime/check-api.js";
import { nextRender } from "/runtime/lib/frame-pass.js";
import { dressCode, focusDestination, shadowStage } from "/runtime/widget-api.js";
import { reading,                    } from "./anchors.js";
import { layoutChanged } from "../../dev/leaf_dev/in_page/layout_passes.js";
import { threadRow } from "./thread_reading.js";
import { renderingSettled } from "./widget_preparation.js";

/** Open the thread `id` in the panel by its route, with no trip to its passage, so
 *  nothing on the page moves or is revealed. */
export async function openWithoutTravel(id        )                {
  const row = threadRow(id);
  if (!row) throw new Error(`the page holds no thread ${id}`);
  await getService(ThreadActions).threadActions.open(row.key, {
    part: "thread",
    travel: false,
  });
}

const frame = () => new Promise((done) => requestAnimationFrame(done));

// Each range a syntax highlight paints inside `code`.
const highlightsIn = (code         ) => {
  const ranges                  = [];
  for (const [name, highlight] of CSS.highlights)
    if (name.startsWith(SYNTAX_HIGHLIGHT_PREFIX))
      for (const range of highlight)
        if (code.contains(range.startContainer)) ranges.push(range);
  return ranges;
};

/** Colour `code` again in another language (`dressCode`), twice, and say what that
 *  kept: its nodes and their text, the language it now names, and highlights that are
 *  new, then the same over the repeat. */
export async function redressAs(code             , language        ) {
  const mark = code.querySelector("mark");
  const target = code.querySelector("#target");
  const markText = mark?.firstChild;
  const previous = highlightsIn(code);
  code.className = `language-${language}`;
  await dressCode(code);
  const repainted = highlightsIn(code);
  await dressCode(code);
  const again = highlightsIn(code);
  return {
    nodesKept:
      code.querySelector("mark") === mark &&
      code.querySelector("#target") === target &&
      mark?.firstChild === markText,
    marked: mark?.textContent ?? null,
    named: code.dataset["lfSyntax"] ?? null,
    repainted:
      repainted.length > 0 && previous.every((range) => !repainted.includes(range)),
    repeatKept:
      repainted.length === again.length &&
      repainted.every((range, at) => range === again[at]),
  };
}

/** Put a block of Python after `after`, colour it, rewrite its words while that colours,
 *  colour it again, and return its words once both have landed. */
export async function dressWhileRewritten(after         )                  {
  const code = document.createElement("code");
  code.className = "language-python";
  code.textContent = "old = 1";
  const pre = Object.assign(document.createElement("pre"), { id: "rewritten" });
  after.after(pre);
  pre.append(code);
  const first = dressCode(code);
  code.textContent = "new = 2";
  await Promise.all([first, dressCode(code)]);
  return code.textContent;
}

/** What the page's reading says inside `drawing`, a widget's drawing, read from the
 *  whole document's reading (`textNodesUnder`): each node's text, and whether it
 *  stands in a line's comment press or a separator. */
export function wordsDrawn(
  drawing         ,
)                                                               {
  return textNodesUnder(document)
    .filter(({ node }) => drawing.contains(node))
    .map(({ node }) => ({
      text: node.data,
      lineComment: Boolean(node.parentElement?.closest(".lf-diff-line-comment")),
      separator: Boolean(node.parentElement?.closest("[data-separator]")),
    }));
}

/** Stage `host` twice (`shadowStage`), the second time keeping a container holding a
 *  field the user is in, with words and a selection in it, and say what stands after:
 *  the paragraphs and comments its stage holds, the container's label as painted after
 *  the restaging, and the field's focus, words and selection. */
export function restage(host         ) {
  const container = document.createElement("div");
  const label = document.createElement("p");
  const input = document.createElement("input");
  input.value = "draft reply";
  container.append(label, input);
  label.textContent = "Before restaging";
  const old = document.createElement("p");
  old.textContent = "old reading";
  shadowStage(host, [old, document.createComment("old stage"), container]);
  input.focus();
  input.setSelectionRange(2, 5);
  const next = document.createElement("p");
  next.textContent = "new reading";
  shadowStage(host, [next, container]);
  label.textContent = "After restaging";
  const staged = [...(host.shadowRoot?.childNodes ?? [])];
  return {
    text: staged
      .filter((node) => node.nodeName === "P")
      .map((node) => node.textContent),
    comments: staged.filter((node) => node.nodeType === Node.COMMENT_NODE).length,
    rendered: container.querySelector("p")?.textContent ?? null,
    focused: host.shadowRoot?.activeElement === input,
    value: input.value,
    selection: [input.selectionStart, input.selectionEnd],
  };
}

/** What the anchor names that a range captures from the start of one paragraph `host`'s
 *  stage holds to the end of another. */
export function stagedPassage(host         )                {
  const first = document.createElement("p");
  first.textContent = "first";
  const last = document.createElement("p");
  last.textContent = "last";
  shadowStage(host, [first, last]);
  const [start, end] = [first.firstChild, last.firstChild];
  if (!start || !end) throw new Error("a staged paragraph holds no text");
  const range = document.createRange();
  range.setStart(start, 0);
  range.setEnd(end, end.textContent?.length ?? 0);
  const anchor = anchorForRange(range);
  if (!anchor) throw new Error("the staged passage captures no anchor");
  return reading(anchor);
}

/** Move the dialog and the button of `host`'s shadow tree into a new host's, put in
 *  its place, with the runtime's own move where `immediate` or the platform's
 *  `moveBefore` else, and say whether the user stays on the first button; where
 *  `immediate`, move them on to the second. */
export function moveRetained(host         , immediate         )          {
  const oldRoot = host.shadowRoot;
  if (!oldRoot) throw new Error("the host has no shadow tree");
  const nextHost = document.createElement("div");
  const nextRoot = nextHost.attachShadow({ mode: "open" });
  host.after(nextHost);
  const place = (node             ) => {
    if (!node) throw new Error("the tree has no such node");
    if (immediate) move(nextRoot, node, null);
    else nextRoot.moveBefore(node, null);
  };
  place(oldRoot.querySelector("dialog"));
  place(oldRoot.getElementById("two"));
  nextHost.id = host.id;
  host.id = "";
  const preserved = nextRoot.activeElement === nextRoot.getElementById("one");
  if (immediate) nextRoot.querySelector             ("#two")?.focus();
  return preserved;
}

/** Enter a new shadow tree whose first button forwards its first focus to the second
 *  one, by Leaf's own move with cause `return` or else by the platform's `focus`. */
export function enterForwarding(arrival                     )       {
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = '<button id="one">First</button><button id="two">Next</button>';
  document.querySelector("main")?.append(host);
  const one = root.getElementById("one");
  if (!one) throw new Error("the tree has no first button");
  one.addEventListener("focus", () => root.getElementById("two")?.focus(), {
    once: true,
  });
  if (arrival === "return") focusDestination(one, "return");
  else one.focus();
}

/** The words the anchor of a range from the start of the paragraph before `host` to
 *  the host's own start quotes, and of one from after the host to the end of the
 *  paragraph after it: neither takes the words the host's stage shows. */
export function quotesBeside(host         )                                 {
  const before = host.previousElementSibling?.firstChild;
  const after = host.nextElementSibling?.firstChild;
  if (!before || !after) throw new Error("the host stands between no paragraphs");
  const range = document.createRange();
  range.setStart(before, 0);
  range.setEnd(host, 0);
  const leading = anchorForRange(range)?.quote ?? null;
  // An empty light DOM has just offset zero, before its shadow words; the trailing
  // range starts outside the host to leave those words out.
  range.setStartAfter(host);
  range.setEnd(after, after.textContent?.length ?? 0);
  return [leading, anchorForRange(range)?.quote ?? null];
}

/** Stage a paragraph into a host made by another window's document, as a live sample's
 *  frame makes its widgets, and say whether the host is foreign to this window, and
 *  whether a query under the host and under the body reaches the paragraph
 *  (`queryAllUnder`). */
export function foreignHostQuery() {
  const frameElement = document.body.appendChild(document.createElement("iframe"));
  const foreign = frameElement.contentDocument;
  if (!foreign) throw new Error("the frame has no document");
  const host = foreign.createElement("lf-framed-stage");
  document.body.append(host);
  const words = document.createElement("p");
  shadowStage(host, [words]);
  const found = (root         ) => queryAllUnder(root, "p").includes(words);
  return {
    foreign: !(host instanceof Element),
    itself: found(host),
    body: found(document.body),
  };
}

/** Have placement place every anchor again `times` times over, waiting out what each
 *  draws, and count how often the comment marks' highlight was built anew. */
export async function marksBuiltOver(times        )                  {
  const own = CSS.highlights.set.bind(CSS.highlights);
  let built = 0;
  CSS.highlights.set = (name, value) => {
    if (name === COMMENT_MARK) built++;
    return own(name, value);
  };
  try {
    for (let n = 0; n < times; n++) {
      placeAgain();
      await whenApplicationPresented();
    }
  } finally {
    CSS.highlights.set = own;
  }
  return built;
}

/** Put a host of `host`'s tag in its place, its light DOM `markup` staged alike through
 *  `shadowStage` while it stands apart, a frame or two before the swap, so nothing the
 *  staging did reads the page after it. */
export async function stageAgain(host         , markup        )                {
  const next = document.createElement(host.localName);
  next.innerHTML = markup;
  shadowStage(next, [...next.childNodes]);
  await frame();
  await frame();
  next.id = host.id;
  host.replaceWith(next);
}

const tick = () => new Promise((done) => setTimeout(done, 0));
// The selection's rendering: the next render, then every rendering the page still owes,
// bounded so a page that never settles fails rather than hangs.
const selectionRendered = async () => {
  let timer                                           ;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("Selection rendering did not settle")),
      10000,
    );
  });
  try {
    await Promise.race([
      deadline,
      (async () => {
        await tick();
        await new Promise      ((done) => nextRender(() => done()));
        while (!renderingSettled()) await tick();
      })(),
    ]);
  } finally {
    clearTimeout(timer);
  }
};

/** Drag across each join of two of the page's readable blocks, once per pair of block
 *  shapes, and across a block alone for a shape no join checked, as a mouse release
 *  does, and say of each drag whether the passage it captured resolves exactly and the
 *  mark it paints stands inside what was selected: the drags attempted, what the anchor
 *  names of each that resolves to no exact passage, and the words of each drag whose
 *  mark is missing, that raised no Comment field, or whose mark painted outside the
 *  selection. */
export async function dragEachJoin() {
  // The anchored comment box's field joins the page at its first open.
  const commentOffered = () =>
    document
      .querySelector(".lf-response-control")
      ?.checkVisibility({ visibilityProperty: true });
  const speaks = (el         ) => {
    const near = el.closest(".lf-ui, [data-lf-said]");
    return !near || near.matches("[data-lf-said]");
  };
  // Native passage blocks come from the runtime. The composite roots are representative
  // widgets whose direct prose otherwise has no native block; data-lf-said is the
  // runtime's marker for generated words the page still says.
  const blocks = [
    ...document.querySelectorAll(`${TEXT_BLOCK},lf-option,lf-sample,[data-lf-said]`),
  ].filter(
    (block) =>
      speaks(block) &&
      block.checkVisibility() &&
      (block.textContent?.trim().length ?? 0) > 12,
  );
  const shape = (block         ) => {
    const style = getComputedStyle(block);
    const widgets = [];
    for (let el = block.parentElement; el; el = el.parentElement)
      if (el.localName.includes("-")) widgets.push(el.localName);
    return [
      block.localName,
      block.hasAttribute("data-lf-said"),
      style.textTransform,
      style.whiteSpace,
      ...widgets,
    ].join(" ");
  };
  // Each block reaching into the next: a drag rarely stops tidily on a boundary, and
  // spanning two blocks is where the joins show. A pair crosses both blocks' own words
  // too, so a shape some pair resolved exactly needs no drag of its own. A shape whose
  // every pair crosses a fence (a tab, an option, generated words) resolves no pair
  // exactly, so it gets one drag across itself alone: otherwise nothing would check its
  // mark.
  const pairs = new Map                            ();
  blocks.forEach((block, i) => {
    const next = blocks[i + 1];
    if (!next) return;
    const join = `${shape(block)} | ${shape(next)}`;
    if (!pairs.has(join)) pairs.set(join, [block, next]);
  });
  const missed           = [];
  const skipped           = [];
  const astray           = [];
  const nonexact                  = [];
  let attempted = 0;
  // Whether the drag's mark was checked: true once it resolved as one passage.
  const drag = async (start         , end         ) => {
    attempted++;
    // A mouse selection starts in page words and ends with the native pointer/mouse
    // release pair; selectionchange alone does not snap.
    const pointer = {
      bubbles: true,
      composed: true,
      isPrimary: true,
      pointerType: "mouse",
      button: 0,
    };
    start.dispatchEvent(new PointerEvent("pointerdown", pointer));
    let range = document.createRange();
    range.setStart(start, 0);
    range.setEnd(end, end.childNodes.length);
    const selection = getSelection();
    if (!selection) throw new Error("the document has no selection");
    selection.removeAllRanges();
    selection.addRange(range);
    end.dispatchEvent(new PointerEvent("pointerup", pointer));
    end.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    await selectionRendered();
    // Mouse release snaps the native selection to word and sentence edges. The mark
    // must match the selection the reader now sees.
    range = pageRange(selection);
    // Counted, not shrugged off: a selection the field declines to offer is a passage
    // silently outside this sweep, and the sweep is the coverage.
    if (!commentOffered()) {
      skipped.push(range.toString().replace(/\s+/g, " ").trim().slice(0, 70));
      return false;
    }
    const anchor = anchorForRange(range);
    if (!anchor) throw new Error("an offered selection captured no anchor");
    const resolved = resolveAnchor(anchor);
    // A cross-cell selection remains a real native selection and a writable comment.
    // It must not acquire an exact semantic highlight by ignoring the reading's fences.
    // Generated wordless faces and identified data can also retain an element fallback.
    if (!resolved?.exact || resolved.kind !== "passage") {
      nonexact.push(reading(anchor));
      if (range.collapsed || !range.toString().trim())
        missed.push(`unusable native selection: ${range.toString().slice(0, 70)}`);
      selection.removeAllRanges();
      await selectionRendered();
      return false;
    }
    const painted = CSS.highlights.get(PENDING_MARK);
    // The captured quote, read off the node whether or not the user can see it: the
    // anchored comment box shows it only where the page has no mark to give, which is
    // the very case this loop is counting.
    const quoted =
      document.getElementById("lf-anchored-comment-box-quote")?.textContent ?? "";
    const paintedRanges = [...(painted ?? [])];
    if (
      !paintedRanges
        .map((r) => r.toString())
        .join("")
        .trim()
    )
      missed.push(quoted.slice(0, 70));
    // Inside what was selected, not merely somewhere: a matcher that finds the right
    // words in the wrong place paints, and paints a lie. A mark can land inside a
    // widget's shadow tree, and two ranges in different trees cannot be compared at
    // all, so the question crosses the way the runtime's own does: the tree renders
    // where its host stands, so a mark inside one is inside the selection exactly when
    // the host is.
    else if (
      paintedRanges.some((p) => {
        if (!(p instanceof Range)) return true;
        const root = range.commonAncestorContainer.getRootNode();
        if (p.startContainer.getRootNode() === root)
          return (
            p.compareBoundaryPoints(Range.START_TO_START, range) < 0 ||
            p.compareBoundaryPoints(Range.END_TO_END, range) > 0
          );
        let n              = p.startContainer;
        while (n && n.getRootNode() !== root) {
          const tree       = n.getRootNode();
          n = tree instanceof ShadowRoot ? tree.host : null;
        }
        return !n || !range.intersectsNode(n);
      })
    )
      astray.push(quoted.slice(0, 70));
    // The next drag reads the Comment field's state afresh only once this selection's
    // anchored comment box has closed; the rest of the page's rendering settles before
    // that drag is read.
    selection.removeAllRanges();
    for (let i = 0; commentOffered() && i < 1000; i++) await tick();
    if (commentOffered()) missed.push("Comment stayed open once the selection cleared");
    return true;
  };
  const checked = new Set        ();
  for (const [start, end] of pairs.values())
    if (await drag(start, end)) checked.add(shape(start)).add(shape(end));
  const alone = new Map                 ();
  for (const block of blocks)
    if (!checked.has(shape(block)) && !alone.has(shape(block)))
      alone.set(shape(block), block);
  for (const block of alone.values()) await drag(block, block);
  return { attempted, missed, skipped, astray, nonexact };
}

/** Keep `words` as the draft of a comment on the words `quote` of the element `element`,
 *  as an earlier visit's comment box left it (`commentDraft`), so the page opens it
 *  again on its next visit. */
export function keepCommentDraft(element        , quote        , words        )       {
  const { ctx, payload } = commentDraft({ anchor: { element, quote }, revision: 1 });
  saveDraft(ctx, words, payload);
}

/** Show the popover `tip`, and say its layout changed, as the page's script does once
 *  it has drawn one. */
export function showPopover(tip             )       {
  tip.showPopover();
  layoutChanged(tip);
}
