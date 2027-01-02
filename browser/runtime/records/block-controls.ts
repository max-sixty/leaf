/* The controls the runtime stands over the page's blocks: Copy at a code block's
   top-right corner, and the link at the start of a heading the page gives an address,
   whose press copies the page's URL ending in that address's fragment. A block a widget
   draws as its own notation, such as a code listing or a draft's toolbar, draws its own
   Copy with it (`actionPress` with `PresentCopy`).

   The view that draws a Source supplies its blocks: it draws, on every `pre` holding
   code and every heading but those of a live sample, an attribute holding the block's
   anchor name, from a key unique to that view, which one rule names the block by
   (marks.css) and the control finds it by (readings/block-anchors.js). So the page's
   blocks have controls, and so do the blocks a draft draws from its saved Markdown, and
   a block a page script writes has none, since Leaf serves what its views draw. The
   controls of blocks in the page are one view the chrome draws (`BlockControls`,
   document-root.js), outside the blocks, so the page's own sibling and child selectors
   keep matching what the page wrote, and its headings' names keep theirs. A thread
   message's code stands in Leaf's own surface, whose view draws its Copy beside its
   words (`MessageCopies`).

   Where a block in the page doesn't take the rule's name, because a name the page gives
   it in its style or its stylesheet outranks the rule, or because the engine reads no
   typed `attr()`, its control's Mount writes the block's name into its style after the
   page's names (`nameBlock`). So the page keeps its names, and the control reaches its
   block whatever the page calls it. A message's Copy has no such Mount, so an engine
   without typed `attr()` stands it outside the window, and Enter on the block still
   copies it.

   A control is drawn while it shows: while a pointer is over its block or the control,
   or while the user is on the block or in the control. For a heading that is the heading
   itself, or after Enter on its address copied the link, until they move; while the user
   is on its address the link is drawn unshown, so Enter there copies it. A finger has no
   hover, so a tap on the block stands the user on it, the touch form of the same reveal,
   and only a press that began on the shown control presses it (dom/press.js). Copy covers
   the first line's last words only while it shows. A heading's link stands in the gutter
   before the heading's first line, or right after its last line of words where the
   gutter has no room for it, as on a phone, leaving the top-right corner free for
   standing margin pins.

   Where a control stands is measured as it is drawn and in the frame after a window
   resize or a widget's move (`LAYOUT`), by its subscription (`measureBlock`): the anchor
   it stands by, the block's color scheme, the frames the page's sticky headers cut it in
   (dom/css-anchors.js, `headerLevels`), its anchor's insets, and a heading's line. Each
   control keeps its own measurement, and draws itself and its frames from it once it
   arrives. The control passes under the sticky headers the page declares over its block,
   as the block's own words do, so a block scrolled under a stuck toolbar offers no
   control over the toolbar's; it takes its block's scheme, so Copy over code a page draws
   dark is dark from its first showing.

   Enter on a block the user is on copies it, through a scope that stands with the
   document around the user only while they are on one, so a link inside a code block
   keeps its Enter. Tab or Shift+Tab from a control, which a press can focus, goes back
   to its block, and the next Tab goes on from the block's place in the document rather
   than the control's place in chrome. */
import type { View } from "effect/ui";
import {
  Atom,
  Command,
  Component,
  Effect,
  Equal,
  Html,
  Schema,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  anchorBox,
  anchorReading,
  cutFrameStyle,
  headerLevels,
  nameAnchor,
} from "../dom/css-anchors.js";
import { focusDestination, focused, tabStep } from "../dom/focus.js";
import { PRESSES } from "../dom/control-selectors.js";
import { onPress } from "../dom/press.js";
import { PresentCopy } from "../transport/copy-control.js";
import { actionPress, type PressButton } from "../lib/controls.js";
import { contents, listenEvents, Press } from "../lib/effect-helpers.js";
import { cancelRender, nextRender } from "../lib/frame-pass.js";
import { layoutPx } from "../lib/dom-diff.js";
import { hasArea, union } from "../lib/rect.js";
import { drawn } from "../shared/shadow-tree.js";
import { contentsRects } from "../lib/shown-box.js";
import { LAYOUT } from "../shared/widget-events.js";
import { fragmentUrl } from "../base/anchor-coordinate.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { inChrome } from "../base/ui-marks.js";
import { DATA_BODY } from "../readings/syntax.js";
import { HEADING } from "../readings/passages.js";
import { isAddressable } from "../readings/anchor-resolution.js";
import { titledElement, titlingHeading } from "../readings/addressable-names.js";
import { blockKind, codeOf } from "../readings/block-anchors.js";
import { BLOCK, blockAnchor, type BlockKind } from "../readings/block-attributes.js";
import type { SourceNode } from "../state/page-source.js";
import { DOCUMENT } from "../dom/keyboard/key-location.js";
import { KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import type { KeyScope } from "../dom/keyboard/key-reading.js";

/** The block element of `id`, the anchor name its view drew, as it stands now. */
const blockElement = (id: string) => document.querySelector(`[${BLOCK}="${id}"]`);
// The attribute a control carries with its block's id.
const CONTROL_FOR = "data-lf-control-for";
// What a tap on a block is for, where it lands on one.
const TAKES_TAP = `${PRESSES}, [${PAGE_PAINT_ATTRIBUTE.overMark}]`;
const kindOf = (block: Element): BlockKind =>
  block.localName === "pre" ? "code" : "heading";
// The code block the user is on at `at`: the block, or the code in it, which a press
// focuses where it scrolls by itself, as a wide formula does (shared/formulas.js).
const codeOn = (at: Element) =>
  at.matches(`pre[${BLOCK}], pre[${BLOCK}] > code`)
    ? at.closest("pre")!.getAttribute(BLOCK)
    : null;
// A block the page's controls stand over: one the page draws, not one in Leaf's chrome.
const inPage = (block: Element | null | undefined): block is Element =>
  !!block && !inChrome(block);

const Target = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["code", "heading"]),
});
type Target = typeof Target.Type;
const targetOf = (block: Element): Target => ({
  id: block.getAttribute(BLOCK)!,
  kind: kindOf(block),
});
// The page block control `at` stands in, as the block it stands for.
function controlIn(at: Element | null | undefined): Target | null {
  const control = at?.closest(`.lf-block-controls [${CONTROL_FOR}]`);
  return control
    ? {
        id: control.getAttribute(CONTROL_FOR)!,
        kind: control.matches(".lf-code-copy") ? "code" : "heading",
      }
    : null;
}

// ---------- headings ----------

/** The element `heading`'s link names, or null where it has no address: the outermost
 *  authored addressable between it and the element it titles
 *  (readings/addressable-names.js, `titledElement`), else the heading's own id. A heading
 *  with none of these has no link, since a lent id would not survive the next revision. */
export function headingAddress(heading: Element) {
  const titled = titledElement(heading);
  let address = null;
  for (let at = heading as Element | null; at; at = at.parentElement) {
    if (isAddressable(at)) address = at;
    if (at === titled) break;
  }
  return address;
}
// The heading the user is on: the heading itself, or the address it opens.
function headingOn(at: Element) {
  if (at.matches(HEADING))
    return at.hasAttribute(BLOCK) && headingAddress(at) ? at : null;
  const title = titlingHeading(at);
  return title?.hasAttribute(BLOCK) && headingAddress(title) === at ? title : null;
}

// Where the user stands among the page's blocks: the code block they are on, the
// heading they are on and whether on the heading itself, and the control they are in.
const standing = Atom.make((get) => {
  const raw = focused(get);
  const at = raw instanceof Element ? raw : null;
  const heading = inPage(at) ? headingOn(at) : null;
  return {
    code: inPage(at) ? codeOn(at) : null,
    heading: heading?.getAttribute(BLOCK) ?? null,
    onHeading: !!heading && heading === at,
    control: controlIn(at),
  };
}).pipe(Atom.withEquality(Equal.equals));
const Standing = UiAtom.share(standing, { name: "BlockStanding" });

// ---------- what a control measures ----------

const Insets = Schema.Struct({
  dx: Schema.Number,
  dy: Schema.Number,
  dw: Schema.Number,
});
const Line = Schema.Struct({
  top: Schema.Number,
  height: Schema.Number,
  end: Schema.Boolean,
  endGap: Schema.Number,
});
const Measure = Schema.Struct({
  addressed: Schema.Boolean,
  scheme: Schema.String,
  // Each frame's style, outermost first (`cutFrameStyle`).
  frames: Schema.Array(Schema.String),
  insets: Insets,
  line: Schema.NullOr(Line),
});
type Measure = typeof Measure.Type;

// How far `anchor()` reads the block's corner from where it shows, and `anchor-size()`
// its width, which only an engine that leaves transforms out makes other than nothing
// (dom/css-anchors.js, `anchorBox`), such as Firefox on a block in a scaled slide.
function readInsets(block: Element) {
  const box = block.getBoundingClientRect();
  const at = anchorBox(block);
  return { dx: box.left - at.left, dy: box.top - at.top, dw: box.width - at.width };
}
// The line of a heading its link is level with: its first, or where the gutter has no
// room for the link, its last, which an anchor can't offer, since it gives the box.
function headingLine(heading: Element) {
  const box = heading.getBoundingClientRect();
  const rects = contentsRects(heading).filter(hasArea);
  const size = parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue(
      "--lf-heading-link-size",
    ),
  );
  const end = box.left < size;
  const anchor = end ? rects.at(-1) : rects[0];
  if (!anchor) return { top: 0, height: box.height, end, endGap: 0 };
  const line = end
    ? (union(
        rects.filter((rect) => {
          const middle = (rect.top + rect.bottom) / 2;
          return middle > anchor.top && middle < anchor.bottom;
        }),
      ) ?? anchor)
    : anchor;
  return {
    top: line.top - box.top,
    height: line.height,
    end,
    endGap: box.right - line.right,
  };
}
// Where the rule that names a block by its attribute (marks.css) doesn't, because a name
// the page gives the block outranks it or the engine reads no typed `attr()`, this
// writes the block's own name into its style after the page's names (dom/css-anchors.js,
// `anchorReading`), so the control reaches its block whatever the page names it, even
// inside an `anchor-scope` of the page's.
function nameBlock(block: Element) {
  const own = block.getAttribute(BLOCK)!;
  const names = getComputedStyle(block).anchorName?.split(",");
  if (!names?.some((name) => name.trim() === own))
    nameAnchor(anchorReading(block, own));
}

// Everything a control's stand reads of its block, once the block holds its own name and
// before the frames' anchor names are written (`cutFrameStyle`).
function measure(block: Element, kind: BlockKind): Measure {
  nameBlock(block);
  const levels = headerLevels(block);
  const style = getComputedStyle(block);
  const insets = readInsets(block);
  const line = kind === "heading" ? headingLine(block) : null;
  return {
    addressed: kind === "code" || headingAddress(block) !== null,
    scheme: style.colorScheme,
    insets,
    line,
    frames: levels.map((level) => {
      const frame = document.createElement("div");
      Object.assign(frame.style, cutFrameStyle(level));
      return frame.style.cssText;
    }),
  };
}

/** Measures where a control stands over block `id` (`kind`): as it starts, after a window
 *  resize or a widget's move, and as a revision draws the block as no longer one, as code
 *  taken out of its `pre` while the user stays on it, and as one again. */
const measureBlock = (id: string, kind: BlockKind) =>
  Subscription.make("BlockControls.measure", [id, kind], ([blockId, blockKind]) =>
    listenEvents<typeof ControlMessage.Type>((send, signal) => {
      const block = blockElement(blockId);
      const report = () =>
        send(
          ControlMessage.Measured({
            measure:
              block?.getAttribute(BLOCK) === blockId && drawn(block)
                ? measure(block, blockKind)
                : null,
          }),
        );
      report();
      const redrawn = new MutationObserver(report);
      if (block) redrawn.observe(block, { attributes: true, attributeFilter: [BLOCK] });
      let frame = 0;
      for (const type of ["resize", LAYOUT])
        window.addEventListener(
          type,
          () => {
            frame ||= nextRender(() => {
              frame = 0;
              report();
            });
          },
          { passive: true, signal },
        );
      return () => {
        cancelRender(frame);
        redrawn.disconnect();
      };
    }),
  );

// ---------- what a control does ----------

/** Stand the user on block `id`: as a finger's tap on it (`move`), or back from its
 *  control as Tab or Shift+Tab, from where the next Tab goes on (`step`). */
const PlaceOnBlock = Command.make(
  "BlockControls.place",
  { args: { id: Schema.String, cause: Schema.Literals(["move", "step"]) } },
  ({ id, cause }) =>
    Effect.sync(() => {
      const block = blockElement(id);
      if (block) focusDestination(block, cause);
      return Component.noop;
    }),
);

// What a press on a block's `control` copies, read from its block as it stands then.
function copied(control: HTMLButtonElement) {
  const block = blockElement(control.getAttribute(CONTROL_FOR)!);
  if (!block) return "";
  if (kindOf(block) === "code") return codeOf(block)?.textContent ?? "";
  const address = headingAddress(block);
  return address ? fragmentUrl(address) : "";
}
const WORDS = {
  code: {
    role: "mark",
    label: "Copy code",
    action: "copy",
    noun: "code",
  },
  heading: {
    role: "symbol",
    label: "Copy link to section",
    action: "copy-link",
    noun: "link",
  },
} as const;
const keyScope = (kind: BlockKind, of: string): KeyScope => ({
  scope: DOCUMENT,
  of,
  title: kind === "code" ? "On a code block" : "On a section heading",
  stands: "around",
  rows: [
    kind === "code"
      ? { command: "code.copy", title: "copy code", keys: ["Enter"], does: "runs" }
      : {
          command: "heading.link.copy",
          title: "copy link to section",
          keys: ["Enter"],
          does: "runs",
        },
  ],
});
// The one listener on a control, of either kind, that hears a Tab step (`tabStep`), and no
// other key, from the user in it, and sends `message`, which stands them back on its
// block (`PlaceOnBlock`).
const handsTabBack = <Msg>(press: PressButton<Msg>, message: Msg) =>
  press.on("keydown", (payload) => (tabStep(payload) ? message : undefined), {
    preventDefault: true,
  });

// ---------- one control ----------

const ControlMessage = UiSchema.TaggedEnum({
  Measured: { measure: Schema.NullOr(Measure) },
  Pressed: {},
  TabbedOut: {},
});
const ControlEvents = UiSchema.TaggedEnum({ Copied: {} });
// The control Enter presses as a pointer would.
const Face = Html.ref("BlockControl.face", "button");

/** One block's control, drawn while it shows or while its block's Enter stands, with
 *  the measurement it stands by. */
const BlockControl = Html.component({
  name: "BlockControl",
  props: Schema.Struct({
    ...Target.fields,
    shown: Schema.Boolean,
    entered: Schema.Boolean,
  }),
  model: Schema.Struct({ measure: Schema.NullOr(Measure) }),
  message: ControlMessage,
  events: ControlEvents,
}).make({
  init: () => ({ measure: null }),
  update: {
    Measured: ($, { measure }) =>
      Equal.equals($.model.measure, measure)
        ? $.model
        : $.evolve({ measure: () => measure }),
    Pressed: ($) => {
      const press = Press.make({ ref: Face });
      return $.props.kind === "heading"
        ? $.emit(ControlEvents.Copied()).run(press)
        : $.run(press);
    },
    TabbedOut: ($) => $.run(PlaceOnBlock.make({ id: $.props.id, cause: "step" })),
  },
  subscriptions: ({ props: { id, kind } }) => [measureBlock(id, kind)],
  view: (h, { measure }) => {
    const { id, kind, shown, entered } = h.props;
    const stand = h.div.class("lf-block-control");
    const keys = entered
      ? KeyScopeRows(h, {
          key: "keys",
          props: { scope: keyScope(kind, id) },
          onEmit: { Pressed: () => ControlMessage.Pressed() },
        })
      : null;
    if (!measure?.addressed) return stand.children([keys]);
    const words = WORDS[kind];
    const face = actionPress(
      h,
      words.role,
      kind === "code"
        ? "lf-code-copy"
        : Html.classNames(
            "lf-heading-link",
            shown && "lf-heading-link-shown",
            measure.line?.end && "lf-heading-link-end",
          ),
      words.label,
      { key: "face", action: words.action },
      (press) =>
        handsTabBack(
          press
            .ref(Face)
            .attr("data-lf-bar", kind === "code" ? "" : undefined)
            .attr(CONTROL_FOR, id)
            .attr("tabindex", "-1"),
          ControlMessage.TabbedOut(),
        )
          .style({
            positionAnchor: id,
            colorScheme: measure.scheme || undefined,
            "--lf-block-control-dx": measure.insets.dx
              ? layoutPx(measure.insets.dx)
              : undefined,
            "--lf-block-control-dy": measure.insets.dy
              ? layoutPx(measure.insets.dy)
              : undefined,
            "--lf-block-control-dw": measure.insets.dw
              ? layoutPx(measure.insets.dw)
              : undefined,
            ...(measure.line && {
              "--lf-heading-link-top": layoutPx(measure.line.top),
              "--lf-heading-link-line": layoutPx(measure.line.height),
              "--lf-heading-link-end-gap": layoutPx(measure.line.endGap),
            }),
          })
          .onMount(
            PresentCopy({
              noun: words.noun,
              action: words.action,
              beforeCopy: copied,
            }),
          ),
    );
    // The control stands in the frames its block's headers cut, each nested in the one
    // before (dom/css-anchors.js, `cutFrameStyle`).
    const framed = (
      at: number,
    ): View.Content<typeof ControlMessage.Type, View.Requirements<typeof face>> =>
      at === measure.frames.length
        ? face
        : h.div
            .key(`frame:${at}`)
            .class("lf-block-control-cut")
            .attr("style", measure.frames[at])
            .children(framed(at + 1));
    return stand.children([keys, framed(0)]);
  },
});

// ---------- the page's controls ----------

const Message = UiSchema.TaggedEnum({
  Pointed: { target: Schema.NullOr(Target) },
  Touched: { id: Schema.String },
  Moved: {},
  Copied: { id: Schema.String },
});
const Model = Schema.Struct({
  pointed: Schema.NullOr(Target),
  // The heading whose link Enter on its address copied, shown until the user moves.
  copiedOn: Schema.NullOr(Schema.String),
});

// The block a pointer is over, by its own or its control's id; and a tap on a block, which
// stands the user on it.
const pointing = Subscription.make("block-controls/pointer", null, () =>
  listenEvents<typeof Message.Type>((send, signal) => {
    const options = { capture: true, passive: true, signal };
    window.addEventListener(
      "pointerover",
      (event) => {
        if (event.pointerType === "touch") return;
        const target = event.target instanceof Element ? event.target : null;
        const block = target?.closest(`[${BLOCK}]`);
        // A heading the page gave no address has no link to show.
        const linked =
          inPage(block) && (block.localName === "pre" || headingAddress(block));
        send(
          Message.Pointed({
            target: controlIn(target) ?? (linked ? targetOf(block) : null),
          }),
        );
      },
      options,
    );
    window.addEventListener(
      "pointerout",
      (event) => {
        if (!event.relatedTarget) send(Message.Pointed({ target: null }));
      },
      options,
    );
    // As the finger lifts, since one that lands on a block may be scrolling the page. A
    // tap on a link, a fold's summary or commented words is theirs alone, since Safari on
    // an iPhone sends a tap no click if a control comes into view before it.
    const quiet = onPress((start) => {
      if (start.pointerType !== "touch") return;
      const target = start.target instanceof Element ? start.target : null;
      const block = target?.closest(`[${BLOCK}]`);
      if (!inPage(block) || (block.localName !== "pre" && !headingAddress(block)))
        return;
      return (_end, completed) => {
        if (completed && !target!.closest(TAKES_TAP))
          send(Message.Touched({ id: block.getAttribute(BLOCK)! }));
      };
    });
    signal.addEventListener("abort", quiet, { once: true });
  }),
);

/** The controls over the page's blocks, which the chrome draws (document-root.js). */
export const BlockControls = Html.component({
  name: "BlockControls",
  model: Model,
  message: Message,
  reads: { standing: { provider: Standing, onChange: () => Message.Moved() } },
}).make({
  init: () => ({ pointed: null, copiedOn: null }),
  update: {
    Pointed: ($, { target }) =>
      Equal.equals($.model.pointed, target)
        ? $.model
        : $.evolve({ pointed: () => target }),
    Touched: ($, { id }) => $.run(PlaceOnBlock.make({ id, cause: "move" })),
    Moved: ($) =>
      $.model.copiedOn === null ? $.model : $.evolve({ copiedOn: () => null }),
    Copied: ($, { id }) => $.evolve({ copiedOn: () => id }),
  },
  subscriptions: () => [pointing],
  view: (h, model) => {
    const on = h.reads.standing;
    const code: Target | null = on.code ? { id: on.code, kind: "code" } : null;
    const heading: Target | null = on.heading
      ? { id: on.heading, kind: "heading" }
      : null;
    const copiedOn: Target | null = model.copiedOn
      ? { id: model.copiedOn, kind: "heading" }
      : null;
    // The blocks whose controls show, and the block the user's Enter copies, whose
    // control is drawn unshown where it doesn't show, in one order however they came.
    const shown = [
      model.pointed,
      code,
      on.control,
      copiedOn,
      on.onHeading ? heading : null,
    ];
    const entered = code ?? heading;
    const drawn = new Map(
      [...shown, entered].flatMap((target) => (target ? [[target.id, target]] : [])),
    );
    return h.div.class("lf-block-controls").children(
      [...drawn.values()]
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .map(({ id, kind }) =>
          BlockControl(h, {
            key: id,
            props: {
              id,
              kind,
              shown: shown.some((target) => target?.id === id),
              entered: entered?.id === id,
            },
            onEmit: { Copied: () => Message.Copied({ id }) },
          }),
        ),
    );
  },
});

/** Where each document Copy stands over its block once shown, so a margin pin keeps off
 *  it (pin-placement.js, `coverIn`) and takes no press meant for it: at the block's
 *  top-right corner, `--lf-block-control-inset` inside both edges, at the size its rules
 *  give it (integration.css, `.lf-code-copy`). A block the browser doesn't draw, as in a
 *  closed disclosure, has none, and is asked nothing (shared/shadow-tree.js, `drawn`). A
 *  heading's link has none, since a pin keeping clear of it would move as the pointer
 *  passed. */
export function blockControlBoxes() {
  const root = getComputedStyle(document.documentElement);
  const inset = Number.parseFloat(root.getPropertyValue("--lf-block-control-inset"));
  const size = Number.parseFloat(root.getPropertyValue("--lf-code-copy-box"));
  return [...document.querySelectorAll(`pre[${BLOCK}]:not(${DATA_BODY})`)].flatMap(
    (block) => {
      if (!inPage(block) || !drawn(block)) return [];
      const { top, right } = block.getBoundingClientRect();
      return [new DOMRect(right - inset - size, top + inset, size, size)];
    },
  );
}

// ---------- code in a message ----------

/** The anchor name of each code block among `nodes`, which a message's view draws
 *  (`MessageCopies`). */
export function codeBlocks(nodes: readonly SourceNode[]): readonly string[] {
  return nodes.flatMap((node) =>
    typeof node === "string"
      ? []
      : blockKind(node) === "code"
        ? [blockAnchor(node.key)]
        : node.markup === undefined
          ? codeBlocks(node.children)
          : [],
  );
}

const Focused = UiAtom.share(
  Atom.make((get) => focused(get)),
  { name: "MessageCopies.focused" },
);
const MessageCopyMessage = UiSchema.TaggedEnum({
  Pressed: {},
  TabbedOut: { id: Schema.String },
});
const EnteredCopy = Html.ref("MessageCopies.entered", "button");

/** Copy for each code block of a message, which the message's view draws beside the
 *  message's words (records/thread/transcript.js): inside the surface showing the
 *  message, so a press on it neither dismisses the surface nor falls behind it. It stands
 *  at its block's top-right corner and shows while the words are under the pointer or
 *  hold focus (integration.css), and Enter on a block copies it. */
export const MessageCopies = Html.component({
  name: "MessageCopies",
  props: Schema.Struct({ ids: Schema.Array(Schema.String) }),
  model: Schema.Null,
  message: MessageCopyMessage,
  reads: { focused: Focused },
}).make({
  init: () => null,
  update: {
    Pressed: ($) => $.run(Press.make({ ref: EnteredCopy })),
    TabbedOut: ($, { id }) => $.run(PlaceOnBlock.make({ id, cause: "step" })),
  },
  view: (h) => {
    const at = h.reads.focused;
    const on = at instanceof Element ? codeOn(at) : null;
    return contents(h, [
      ...(on !== null && h.props.ids.includes(on)
        ? [
            KeyScopeRows(h, {
              key: `keys:${on}`,
              props: { scope: keyScope("code", on) },
              onEmit: { Pressed: () => MessageCopyMessage.Pressed() },
            }),
          ]
        : []),
      ...h.props.ids.map((id) =>
        actionPress(
          h,
          "mark",
          "lf-code-copy",
          WORDS.code.label,
          { key: `code:${id}`, action: WORDS.code.action },
          (press) =>
            handsTabBack(
              (on === id ? press.ref(EnteredCopy) : press)
                .attr("data-lf-bar", "")
                .attr(CONTROL_FOR, id)
                .attr("tabindex", "-1"),
              MessageCopyMessage.TabbedOut({ id }),
            )
              .style({ positionAnchor: id })
              .onMount(
                PresentCopy({
                  noun: WORDS.code.noun,
                  action: WORDS.code.action,
                  beforeCopy: copied,
                }),
              ),
        ),
      ),
    ]);
  },
});
