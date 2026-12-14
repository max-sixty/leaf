/* The controls the runtime stands over the page's blocks: Copy at an authored code
   block's top-right corner, and the link at the start of a heading the page gives an
   address, whose press copies the page's URL ending in that address's fragment. A block
   a widget draws, such as a code listing or a draft's Markdown, draws its own Copy with
   it (`actionPress` with `PresentCopy`).

   Which blocks have one is read from the page's Source (`blocks`): every `pre` holding
   `code` but a widget's data body, and every heading but those of a live sample, whose
   addresses would open another page. A block a page script writes has none, since Leaf
   serves what its views draw. Each such block's own view draws the attribute its
   control finds it by and the name the control anchors to (readings/block-anchors.js).
   The controls are one view the chrome draws (`BlockControls`, document-root.js),
   outside the blocks, so the page's own sibling and child selectors keep matching what
   the page wrote, and its headings' names keep theirs.

   A control is drawn while it shows: while a pointer is over its block or the control,
   or while the user is on the block. For a heading that is the heading itself, or after
   Enter on its address copied the link, until they move; while the user is on its
   address the link is drawn unshown, so Enter there copies it. A finger has no hover, so
   a tap on the block stands the user on it, the touch form of the same reveal, and only
   a press that began on the shown control presses it (dom/press.js, `pressedElsewhere`).
   Copy covers the first line's last words only while it shows. A heading's link stands
   in the gutter before the heading's first line, or right after its last line of words
   where the gutter has no room for it, as on a phone, leaving the top-right corner free
   for standing margin pins.

   Where a control stands is measured as it is drawn and as the window resizes, by the
   Mount on its stand (`MeasureBlock`): the block's colour scheme, the frames the page's
   sticky headers cut it in (dom/css-anchors.js, `headerLevels`), its anchor's insets,
   and a heading's line. The view draws the control and its frames from that
   measurement, hidden until the first one arrives. The control passes under the sticky
   headers the page declares over its block, as the block's own words do, so a block
   scrolled under a stuck toolbar offers no control over the toolbar's; it takes its
   block's scheme, so Copy over code a page draws dark is dark from its first showing.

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
  HtmlSubscription,
  Mount,
  Queue,
  Schema,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { anchorBox, cutFrameStyle, headerLevels } from "../dom/css-anchors.js";
import { focusDestination, focused } from "../dom/focus.js";
import { PresentCopy } from "../transport/copy-control.js";
import { actionPress } from "../lib/controls.js";
import { contents, Press } from "../lib/effect-helpers.js";
import { nextRender } from "../lib/frame-pass.js";
import { layoutPx } from "../lib/keeps.js";
import { hasArea, union } from "../lib/rect.js";
import { drawn } from "../lib/shadow-tree.js";
import { contentsRects } from "../lib/shown-box.js";
import { fragmentUrl } from "../base/anchor-coordinate.js";
import { inSample } from "../base/sample-port.js";
import {
  pageSourceAtom,
  type SourceElement,
  type SourceNode,
} from "../state/page-source.js";
import { bodyIsData, registry } from "../state/registry.js";
import { isElementName } from "../state/registry-contract.js";
import { DATA_BODY } from "../readings/syntax.js";
import { HEADING } from "../readings/passages.js";
import { isAddressable } from "../readings/anchor-resolution.js";
import { titledElement, titlingHeading } from "../readings/addressable-names.js";
import {
  BLOCK,
  anchorOf,
  anchorRules,
  blockId,
  kindOf,
  type BlockKind,
} from "../readings/block-anchors.js";
import { DOCUMENT } from "../dom/keyboard/key-location.js";
import { KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import type { KeyScope } from "../dom/keyboard/key-reading.js";

// ---------- which blocks ----------

// A widget whose body is data draws that body itself.
const dataBody = (parent: SourceElement | null) =>
  parent !== null && isElementName(parent.tag) && bodyIsData(registry[parent.tag]);

// Each block of the page's Source that carries a control, by id, with its place in the
// document's order, which the controls are drawn in.
type Blocks = ReadonlyMap<string, { kind: BlockKind; order: number }>;
const blocks = Atom.make((get): Blocks => {
  const found = new Map<string, { kind: BlockKind; order: number }>();
  const walk = (nodes: readonly SourceNode[], parent: SourceElement | null) => {
    for (const node of nodes) {
      if (typeof node === "string") continue;
      const kind = kindOf(node);
      if ((kind === "code" && !dataBody(parent)) || (kind === "heading" && !inSample))
        found.set(blockId(node.key), { kind, order: found.size });
      if (node.markup === undefined) walk(node.children, node);
    }
  };
  walk(get(pageSourceAtom), null);
  return found;
}).pipe(
  Atom.withEquality(
    (a: Blocks, b: Blocks) =>
      a.size === b.size &&
      [...a].every(([id, { kind, order }]) => {
        const other = b.get(id);
        return other?.kind === kind && other.order === order;
      }),
  ),
);
const Blocks = UiAtom.share(blocks, { name: "Blocks" });

/** The block element of `id` as it stands now. */
const blockElement = (id: string) => document.querySelector(`[${BLOCK}="${id}"]`);
// The attribute a control carries with its block's id.
const CONTROL_FOR = "data-lf-control-for";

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

// Where the user stands among the blocks: the code block they are on, the heading they
// are on and whether on the heading itself, and the block whose control they are in.
const standing = Atom.make((get) => {
  const raw = focused(get);
  const at = raw instanceof Element ? raw : null;
  const heading = at && headingOn(at);
  return {
    code: at?.matches(`pre[${BLOCK}]`) ? at.getAttribute(BLOCK) : null,
    heading: heading?.getAttribute(BLOCK) ?? null,
    onHeading: !!heading && heading === at,
    control: at?.closest(`[${CONTROL_FOR}]`)?.getAttribute(CONTROL_FOR) ?? null,
  };
}).pipe(Atom.withEquality(Equal.equals));
const Standing = UiAtom.share(standing, { name: "BlockStanding" });

// ---------- what a control measures ----------

const Insets = Schema.Struct({
  dx: Schema.Number,
  dy: Schema.Number,
  dw: Schema.Number,
  dh: Schema.Number,
});
const Line = Schema.Struct({
  top: Schema.Number,
  height: Schema.Number,
  end: Schema.Boolean,
  endGap: Schema.Number,
});
const Measure = Schema.Struct({
  anchor: Schema.String,
  addressed: Schema.Boolean,
  scheme: Schema.String,
  frames: Schema.Array(Schema.Record(Schema.String, Schema.String)),
  insets: Insets,
  line: Schema.NullOr(Line),
});
type Measure = typeof Measure.Type;

// How far `anchor()` reads the block's corner from where it shows, and `anchor-size()`
// its size, which only an engine that leaves transforms out makes other than nothing
// (dom/css-anchors.js, `anchorBox`), such as Firefox on a block in a scaled slide.
function readInsets(block: Element) {
  const box = block.getBoundingClientRect();
  const at = anchorBox(block);
  return {
    dx: box.left - at.left,
    dy: box.top - at.top,
    dw: box.width - at.width,
    dh: box.height - at.height,
  };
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

// The name a block's control anchors to: Leaf's (`anchorRules`), or where the page names
// the block itself, which outranks Leaf's, the page's first.
function anchorIn(block: Element, id: string) {
  const names = getComputedStyle(block)
    .anchorName.split(",")
    .map((name) => name.trim());
  const own = anchorOf(id);
  return names.includes(own) || !names[0]?.startsWith("--") ? own : names[0];
}

// Everything a control's stand reads of its block, before the frames' anchor names are
// written (`cutFrameStyle`).
function measure(block: Element, id: string, kind: BlockKind): Measure {
  const levels = headerLevels(block);
  const style = getComputedStyle(block);
  const insets = readInsets(block);
  const line = kind === "heading" ? headingLine(block) : null;
  return {
    anchor: anchorIn(block, id),
    addressed: kind === "code" || headingAddress(block) !== null,
    scheme: style.colorScheme,
    insets,
    line,
    frames: levels.map((level) => cutFrameStyle(level) as Record<string, string>),
  };
}

/** The Mount on a control's stand, which measures where the control stands over its
 *  block as it is drawn and in the frame a window resize draws. */
const MeasureBlock = Mount.makeStream(
  "BlockControls.measure",
  { args: { id: Schema.String, kind: Schema.Literals(["code", "heading"]) } },
  (_stand: HTMLElement, { id, kind }) =>
    Stream.callback<Measure>((queue) =>
      Effect.gen(function* () {
        const report = () => {
          const block = blockElement(id);
          if (block && drawn(block)) Queue.offerUnsafe(queue, measure(block, id, kind));
        };
        report();
        let resizing = 0;
        const resized = () => {
          resizing ||= nextRender(() => {
            resizing = 0;
            report();
          });
        };
        window.addEventListener("resize", resized, { passive: true });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => window.removeEventListener("resize", resized)),
        );
      }),
    ),
);

// ---------- the view ----------

const Message = UiSchema.TaggedEnum({
  Pointed: { id: Schema.NullOr(Schema.String) },
  Measured: { id: Schema.String, measure: Measure },
  Moved: { control: Schema.NullOr(Schema.String) },
  Pressed: { id: Schema.String, command: Schema.String },
  TabbedOut: {},
});
const Model = Schema.Struct({
  pointed: Schema.NullOr(Schema.String),
  // The block whose control the user is in, whose Tab goes back to its block.
  control: Schema.NullOr(Schema.String),
  measures: Schema.Record(Schema.String, Measure),
  // The heading whose link Enter on its address copied, shown until the user moves.
  copiedOn: Schema.NullOr(Schema.String),
});
// The control of the block the user is on, which Enter presses as a pointer would.
const EnteredControl = Html.ref("BlockControls.entered", "button");

// The block a pointer is over, by its own or its control's id; and a finger standing
// the user on a block.
const pointing = Subscription.make("block-controls/pointer", null, () =>
  Stream.callback<typeof Message.Type>((queue) =>
    Effect.gen(function* () {
      const point = (id: string | null) =>
        Queue.offerUnsafe(queue, Message.Pointed({ id }));
      const over = (event: PointerEvent) => {
        if (event.pointerType === "touch") return;
        const target = event.target instanceof Element ? event.target : null;
        const at = target?.closest(`[${BLOCK}], [${CONTROL_FOR}]`);
        // A heading the page gave no address has no link to show.
        const linked = !at?.matches(HEADING) || headingAddress(at) !== null;
        point(
          (linked && (at?.getAttribute(BLOCK) ?? at?.getAttribute(CONTROL_FOR))) ||
            null,
        );
      };
      const out = (event: PointerEvent) => {
        if (!event.relatedTarget) point(null);
      };
      const down = (event: PointerEvent) => {
        if (event.pointerType !== "touch") return;
        const target = event.target instanceof Element ? event.target : null;
        const block = target?.closest(`[${BLOCK}]`);
        if (block && (block.matches("pre") || headingAddress(block)))
          focusDestination(block, "move");
      };
      window.addEventListener("pointerover", over, { capture: true });
      window.addEventListener("pointerout", out, { capture: true });
      window.addEventListener("pointerdown", down, { capture: true });
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          window.removeEventListener("pointerover", over, { capture: true });
          window.removeEventListener("pointerout", out, { capture: true });
          window.removeEventListener("pointerdown", down, { capture: true });
        }),
      );
    }),
  ),
);

// Tab or Shift+Tab from a control, which stands in chrome, goes back to its block, so
// the next Tab goes on from the block's place in the document rather than the chrome's.
// Its own default never runs, so nothing races the step.
const tabbing = HtmlSubscription.onDocument(
  "keydown",
  ({ key, ctrl, alt, meta }) =>
    key === "Tab" && !ctrl && !alt && !meta ? Message.TabbedOut() : undefined,
  { preventDefault: true, capture: true },
);
const StepBack = Command.make(
  "BlockControls.stepBack",
  { args: { id: Schema.String } },
  ({ id }) =>
    Effect.sync(() => {
      const block = blockElement(id);
      if (block) focusDestination(block, "step");
      return Component.noop;
    }),
);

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

/** The controls over the page's blocks, which the chrome draws (document-root.js). */
export const BlockControls = Html.component({
  name: "BlockControls",
  model: Model,
  message: Message,
  reads: {
    blocks: Blocks,
    standing: {
      provider: Standing,
      onChange: ({ control }) => Message.Moved({ control }),
    },
  },
}).make({
  init: () => ({ pointed: null, control: null, measures: {}, copiedOn: null }),
  update: {
    Pointed: ($, { id }) =>
      $.model.pointed === id ? $.model : $.evolve({ pointed: () => id }),
    Measured: ($, { id, measure }) =>
      Equal.equals($.model.measures[id], measure)
        ? $.model
        : $.evolve({ measures: (all) => ({ ...all, [id]: measure }) }),
    Moved: ($, { control }) =>
      $.model.copiedOn === null && $.model.control === control
        ? $.model
        : $.evolve({ copiedOn: () => null, control: () => control }),
    TabbedOut: ($) =>
      $.model.control === null
        ? $.model
        : $.run(StepBack.make({ id: $.model.control })),
    Pressed: ($, { id, command }) =>
      (command === "heading.link.copy" ? $.evolve({ copiedOn: () => id }) : $).run(
        Press.make({ ref: EnteredControl }),
      ),
  },
  subscriptions: ({ model }) => [pointing, model.control !== null && tabbing],
  view: (h, model) => {
    const { blocks: kinds, standing: on } = h.reads;
    // The block the user's Enter copies, and every block whose control shows.
    const entered = on.code ?? on.heading;
    const shown = new Set([
      model.pointed,
      on.code,
      on.control,
      model.copiedOn,
      on.onHeading ? on.heading : null,
    ]);
    const drawn = [...new Set([...shown, entered])]
      .flatMap((id) => {
        const block = id === null ? undefined : kinds.get(id);
        return id === null || !block ? [] : [{ id, ...block }];
      })
      .sort((a, b) => a.order - b.order);
    const enteredKind = entered === null ? undefined : kinds.get(entered)?.kind;
    return h.div.class("lf-block-controls").children([
      h.el("style").key("names").children(anchorRules(kinds.keys())),
      ...(entered !== null && enteredKind
        ? [
            KeyScopeRows(h, {
              key: `keys:${entered}`,
              props: { scope: keyScope(enteredKind, entered) },
              onEmit: {
                Pressed: ({ command }) => Message.Pressed({ id: entered, command }),
              },
            }),
          ]
        : []),
      ...drawn.map(({ id, kind }) =>
        control(h, id, kind, model.measures[id], {
          shown: shown.has(id),
          hovered: model.pointed === id,
          entered: entered === id,
        }),
      ),
    ]);
  },
});

const insetStyle = ({ dx, dy, dw, dh }: typeof Insets.Type) => ({
  "--lf-block-control-dx": dx ? layoutPx(dx) : undefined,
  "--lf-block-control-dy": dy ? layoutPx(dy) : undefined,
  "--lf-block-control-dw": dw ? layoutPx(dw) : undefined,
  "--lf-block-control-dh": dh ? layoutPx(dh) : undefined,
});
const lineStyle = (line: typeof Line.Type | null | undefined) =>
  line
    ? {
        "--lf-heading-link-top": layoutPx(line.top),
        "--lf-heading-link-line": layoutPx(line.height),
        "--lf-heading-link-end-gap": layoutPx(line.endGap),
      }
    : {};

// What a press copies, read from the block as it stands when pressed.
const copied = (id: string, kind: BlockKind) => () => {
  const block = blockElement(id);
  if (kind === "code") return block?.querySelector(":scope > code")?.textContent ?? "";
  const address = block && headingAddress(block);
  return address ? fragmentUrl(address) : "";
};
const WORDS = {
  code: {
    role: "mark",
    label: "Copy code",
    action: "copy",
    success: "Code copied",
    error: "Unable to copy code",
  },
  heading: {
    role: "symbol",
    label: "Copy link to section",
    action: "copy-link",
    success: "Link copied",
    error: "Unable to copy link",
  },
} as const;

// A control's stand, which its measurement mounts on and which takes no box, holding the
// control in the frames its block's headers cut, each nested in the one before
// (dom/css-anchors.js, `cutFrameStyle`). The control is drawn once the stand has measured
// where it stands, and a heading's only where the heading has an address.
function control<Msg>(
  h: Html.H<Msg>,
  id: string,
  kind: BlockKind,
  measured: Measure | undefined,
  { shown, hovered, entered }: { shown: boolean; hovered: boolean; entered: boolean },
) {
  const stand = h.div
    .key(`stand:${id}`)
    .class("lf-block-control")
    .onMount(
      MeasureBlock({ id, kind }).pipe(
        Mount.map((measure) => Message.Measured({ id, measure }) as never),
      ),
    );
  if (!measured?.addressed) return stand;
  const words = WORDS[kind];
  const face = actionPress(
    h,
    words.role,
    kind === "code"
      ? Html.classNames(
          "lf-code-copy",
          hovered && "lf-code-copy-hover",
          shown && "lf-code-copy-focused",
        )
      : Html.classNames(
          "lf-heading-link",
          shown && "lf-heading-link-shown",
          measured.line?.end && "lf-heading-link-end",
        ),
    words.label,
    { key: `${kind}:${id}`, action: words.action },
    (press) =>
      (entered ? press.ref(EnteredControl) : press)
        .attr("data-lf-bar", kind === "code" ? "" : undefined)
        .attr(CONTROL_FOR, id)
        .attr("tabindex", "-1")
        .style({
          positionAnchor: measured.anchor,
          colorScheme: measured.scheme || undefined,
          ...insetStyle(measured.insets),
          ...lineStyle(measured.line),
        })
        .onMount(
          PresentCopy({
            success: words.success,
            error: words.error,
            action: words.action,
            beforeCopy: copied(id, kind),
          }),
        ),
  );
  const framed = measured.frames.reduceRight<View.Input<Msg, any>>(
    (inner, frame, at) =>
      h.div
        .key(`frame:${at}`)
        .class("lf-block-control-cut")
        .style(frame as Html.Style)
        .children(inner as never),
    face,
  );
  return stand.children(framed as never);
}

/** Where each document Copy stands over its block once shown, so a margin pin keeps off
 *  it (pin-seating.js, `coverIn`) and takes no press meant for it: at the block's
 *  top-right corner, `--lf-block-control-inset` inside both edges, at the size its rules
 *  give it (integration.css, `.lf-code-copy`). A block the browser doesn't draw, as in a
 *  closed disclosure, has none, and is asked nothing (lib/shadow-tree.js, `drawn`). A
 *  heading's link has none, since a pin keeping clear of it would move as the pointer
 *  passed. */
export function blockControlBoxes() {
  const root = getComputedStyle(document.documentElement);
  const inset = Number.parseFloat(root.getPropertyValue("--lf-block-control-inset"));
  const size = Number.parseFloat(root.getPropertyValue("--lf-code-copy-box"));
  return [...document.querySelectorAll(`pre[${BLOCK}]:not(${DATA_BODY})`)].flatMap(
    (block) => {
      if (!drawn(block)) return [];
      const { top, right } = block.getBoundingClientRect();
      return [new DOMRect(right - inset - size, top + inset, size, size)];
    },
  );
}

// ---------- code in a message ----------

/** The id of each code block among `nodes`, which a message's view draws
 *  (`MessageCopies`). */
export function codeBlocks(nodes: readonly SourceNode[]): readonly string[] {
  return nodes.flatMap((node) =>
    typeof node === "string"
      ? []
      : kindOf(node) === "code"
        ? [blockId(node.key)]
        : node.markup === undefined
          ? codeBlocks(node.children)
          : [],
  );
}

const MessageCopyMessage = UiSchema.TaggedEnum({ Pressed: {} });
const EnteredCopy = Html.ref("MessageCopies.entered", "button");

/** Copy for each code block of a message, which the message's view draws after the
 *  message's words (records/thread/transcript.js, `codeBlocks`): inside the surface
 *  showing the message, so a press on it neither dismisses the surface nor falls behind
 *  it. It stands at its block's top-right corner and shows while the words are under the
 *  pointer or hold focus (integration.css), and Enter on a block copies it. */
export const MessageCopies = Html.component({
  name: "MessageCopies",
  props: Schema.Struct({ ids: Schema.Array(Schema.String) }),
  model: Schema.Null,
  message: MessageCopyMessage,
  reads: { standing: Standing },
}).make({
  init: () => null,
  update: { Pressed: ($) => $.run(Press.make({ ref: EnteredCopy })) },
  view: (h) => {
    const on = h.reads.standing.code;
    return contents(h, [
      h.el("style").key("names").children(anchorRules(h.props.ids)),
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
            (on === id ? press.ref(EnteredCopy) : press)
              .attr("data-lf-bar", "")
              .attr(CONTROL_FOR, id)
              .attr("tabindex", "-1")
              .style({ positionAnchor: anchorOf(id) })
              .onMount(
                PresentCopy({
                  success: WORDS.code.success,
                  error: WORDS.code.error,
                  action: WORDS.code.action,
                  beforeCopy: copied(id, "code"),
                }),
              ),
        ),
      ),
    ]);
  },
});
