/* Pele parses Mermaid source, lays it out and writes inert SVG. The component
 * decides when to draw from the width its Mount observes and the last drawing's
 * size. Each drawing uses the page's font metrics and inherits its live palette.
 * The Mount installs Pele's SVG and names its comment targets. The authored source
 * stays in the light DOM. If Pele refuses it, the widget boundary reports the
 * diagnostic beside that source.
 *
 * Pele's maxWidth narrows or turns a left-to-right flowchart, class or entity
 * diagram when it would run past the box, at any viewport width. A flowchart that
 * still runs past it gets a compact layout if that is narrower. A drawing that
 * cannot fit scrolls at its own size (defaults.css). A box that shrinks to its
 * drawing's width skips a redraw at exactly that width, as Pele's mount does. */
import {
  Command,
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { declare, defineWidget } from "/runtime/effect-widget.js";
import { frameFor } from "/runtime/portable-api.js";
import { bodyText } from "/runtime/lib/data-body.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";

// Room for a 15px overlay track plus the drawing's stroke. CSS lets a native
// classic track consume this same padding, retaining 1px around the marks.
const drawingPadding = 16;

let rendererReady: Promise<typeof import("/vendor/pele.esm.js")> | undefined;
const loadRenderer = () => (rendererReady ??= import("/vendor/pele.esm.js"));

// For `maxWidth`, Pele turns a left-to-right flowchart and tightens its spacing, but
// keeps Mermaid's 120px wrapping width for its labels, so a top-down flowchart with a
// few boxes side by side stays wider than a phone's column. A flowchart that still runs
// past its box is drawn again with its labels wrapped at 84px and its boxes 8px apart,
// as an author fitting one to a phone sets them, and kept where that is narrower. A
// flowchart config the author writes in the source's frontmatter replaces this one.
// Pele's own `maxWidth` would be its home, and this goes once Pele wraps labels for it.
const COMPACT = { flowchart: { wrappingWidth: 84, nodeSpacing: 8 } };

// In most kinds of diagram Pele draws each box its author named as a node or a cluster
// carrying the name as `data-id`, the same at every width: the Mermaid id, or the box's
// words where the language gives it none, as a kanban card or a timeline's period has.
// So each such box takes a comment of its own, keyed by its name. A start or end
// point, a state's divider and a note are Pele's own, numbered in order, and a sequence
// diagram's foot row draws the participants its head row draws again, so none of those
// is a part. Nor is a group its author left unnamed, as an untitled block group or a
// subgraph titled only in quotes, which Pele numbers too (`id-1`, `subGraph0`). The
// kinds left out number what they draw: a journey draws its tasks as numbered steps at
// a phone's width, and charts, such as a Gantt chart or a pie, number their items. A
// numbered key would move a comment to another box once the author adds one above it.
//
// A group that shares its name with a box, as a sequence diagram's `box A` with its
// `participant A`, or a namespace with its class, leaves the name to the box, so a
// state keeps its comment when it gains substates and Pele draws it as a group. A name
// drawn twice otherwise, as one label on two periods of a timeline, points at no one
// box, so each copy takes the whole diagram's comment rather than one of them taking it
// by its place in the drawing.
const NAMING = new Set([
  "architecture",
  "block",
  "c4",
  "class",
  "er",
  "flowchart",
  "kanban",
  "mindmap",
  "requirement",
  "sequence",
  "state",
  "timeline",
]);
const NAMED =
  'g[data-id]:not([data-id=""]):is(.pele-node,.pele-cluster):not(.pele-note,' +
  ".pele-state-start,.pele-state-end,.pele-state-divider,.pele-actor-footer)";
function namedParts(type: string, drawn: Element): [key: string, box: Element][] {
  if (!NAMING.has(type)) return [];
  const boxes = [...drawn.querySelectorAll(NAMED)];
  const id = (box: Element) => box.getAttribute("data-id") ?? "";
  const group = (box: Element) => box.matches(".pele-cluster");
  const named = new Set(boxes.filter((box) => !group(box)).map(id));
  const kept = boxes.filter(
    (box) =>
      !group(box) || !(named.has(id(box)) || /^(?:id-|subGraph)\d+$/.test(id(box))),
  );
  const seen = new Map<string, number>();
  for (const box of kept) seen.set(id(box), (seen.get(id(box)) ?? 0) + 1);
  return kept.flatMap((box) =>
    seen.get(id(box)) === 1 ? [[`node:${encodeURIComponent(id(box))}`, box]] : [],
  );
}

// The words a drawn box says, with a space where a line wraps. Pele sets each line of a
// wrapped label in a `tspan` at a `y` of its own, and the runs a line's styles split it
// into share their line's, so the box's `textContent` ran "Start" and "request"
// together as "Startrequest", which named its Respond control and its Comment target.
// A `title` is a tooltip, not the box's words, and nor are the words of a named box
// Pele draws inside it, as a journey's section holds its tasks.
function wordsOf(box: Element) {
  let words = "";
  for (const text of box.querySelectorAll("text")) {
    if (text.closest(NAMED) !== box) continue;
    let line = text.getAttribute("y");
    words += " ";
    for (const run of text.childNodes) {
      const y = run instanceof Element ? run.getAttribute("y") : null;
      if (y !== null && y !== line) words += " ";
      line = y ?? line;
      words += run.textContent;
    }
  }
  return words.replace(/\s+/g, " ").trim();
}

// `accTitle` names the drawing for a reader who can't see it. Pele writes it as the
// drawing's `<title>`, which the browser also shows as a tooltip over every part of the
// drawing that has none of its own, saying a name the caption or heading beside it
// usually says already. The same words as `aria-label` name it with no tooltip.
function nameWithoutTooltip(drawing: Element) {
  const id = drawing.getAttribute("aria-labelledby");
  const title = id ? drawing.querySelector(`:scope > title#${CSS.escape(id)}`) : null;
  if (!title) return;
  drawing.setAttribute("aria-label", title.textContent ?? "");
  drawing.removeAttribute("aria-labelledby");
  title.remove();
}

const Host = Schema.instanceOf(HTMLElement);
const Drawing = Schema.Struct({
  svg: Schema.String,
  type: Schema.String,
  width: Schema.Number,
  height: Schema.Number,
});
const Layout = Schema.Struct({ drawing: Drawing, available: Schema.Number });
const RenderInput = Schema.Struct({
  source: Schema.String,
  idPrefix: Schema.String,
  fontFamily: Schema.String,
  fontFamilyMono: Schema.String,
});
type RenderInput = typeof RenderInput.Type;
type Pele = Awaited<ReturnType<typeof loadRenderer>>;
type ParsedDiagram = ReturnType<Pele["parse"]>;
type ParsedSource = { normal: ParsedDiagram; compact?: ParsedDiagram };

// Pele's parsed objects include renderer methods. They can be rebuilt from the
// input, and the normal and compact parses live only as long as that input does.
const parses = new WeakMap<RenderInput, ParsedSource>();
function parsed(input: RenderInput, { parse }: Pele): ParsedSource {
  const cached = parses.get(input);
  if (cached) return cached;
  const result = { normal: parse(input.source) };
  parses.set(input, result);
  return result;
}

const Message = UiSchema.TaggedEnum({
  Attached: {},
  Measured: { width: Schema.Number },
  Prepared: { input: RenderInput, visible: Schema.Boolean },
  Drawn: { layout: Layout },
});

let seq = 0;
const Prepare = Command.make(
  "PrepareDiagram",
  { args: { host: Host, source: Schema.String } },
  ({ host, source }) =>
    Effect.promise(async () => {
      const [pele] = await Promise.all([
        loadRenderer(),
        host.ownerDocument.fonts.ready,
      ]);
      const style = getComputedStyle(host);
      const input = {
        source,
        idPrefix: `lf-diagram-${++seq}`,
        fontFamily: style.getPropertyValue("--lf-sans").trim(),
        fontFamilyMono: style.getPropertyValue("--lf-mono").trim(),
      };
      parsed(input, pele);
      return Message.Prepared({
        input,
        visible: host.checkVisibility({ contentVisibilityAuto: true }),
      });
    }),
);

const LayOut = Command.make(
  "LayoutDiagram",
  { args: { input: RenderInput, width: Schema.Number } },
  ({ input, width }) =>
    Effect.promise(async () => {
      const pele = await loadRenderer();
      const models = parsed(input, pele);
      const { source, ...settings } = input;
      const options = {
        ...settings,
        fontSize: 14,
        padding: drawingPadding,
        responsive: false,
        links: false,
        images: false,
        directionBreakpoint: Infinity,
        ...(width ? { maxWidth: width } : {}),
      };
      let drawing = pele.render(models.normal, options);
      if (width && drawing.width > width) {
        models.compact ??= pele.parse(source, { config: COMPACT });
        const narrower = pele.render(models.compact, options);
        if (narrower.width < drawing.width) drawing = narrower;
      }
      const { svg, height, width: drawnWidth } = drawing;
      return Message.Drawn({
        layout: {
          drawing: { svg, height, width: drawnWidth, type: models.normal.type },
          available: width,
        },
      });
    }),
);

function installDrawing(
  node: HTMLElement,
  host: HTMLElement,
  drawing: typeof Drawing.Type,
) {
  node.innerHTML = drawing.svg;
  const svg = node.querySelector(":scope > svg");
  if (!svg) throw new Error("Pele returned no SVG");
  nameWithoutTooltip(svg);

  host.style.setProperty("--lf-diagram-height", `${drawing.height}px`);
  host.style.setProperty("--lf-diagram-padding", `${drawingPadding}px`);
  host.classList.toggle("lf-rendered", true);
  host.toggleAttribute("data-lf-scroll", true);

  // A class or an entity says its members too, so its name is its label.
  const named = drawing.type === "class" || drawing.type === "er";
  const parts = namedParts(drawing.type, svg).map(([id, element]) => ({
    id,
    element,
    label: (!named && wordsOf(element)) || element.getAttribute("data-id") || "",
  }));
  declare(node, { lfParts: { read: () => parts } });
}

const DiagramSurface = Mount.makeStream(
  "DiagramSurface",
  { args: { host: Host, drawing: Schema.UndefinedOr(Drawing) } },
  (node: HTMLElement, { host }, changes) => {
    const first = Promise.withResolvers<void>();
    const measurements = Stream.callback<typeof Message.Type>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          let width: number | undefined;
          const measure = frameFor(node, () => {
            if (width !== undefined)
              Queue.offerUnsafe(queue, Message.Measured({ width }));
          });
          const sizes = sizeObserver((entries) => {
            const next = Math.floor(entries.at(-1)?.contentRect.width ?? 0);
            if (width === next) return;
            width = next;
            measure();
          });
          sizes.observe(host);
          host.dispatchEvent(new PendingTaskEvent(first.promise));
          Queue.offerUnsafe(queue, Message.Attached());
          return sizes;
        }),
        (sizes) =>
          Effect.sync(() => {
            sizes.disconnect();
            host.classList.toggle("lf-rendered", false);
            host.toggleAttribute("data-lf-scroll", false);
            first.resolve();
          }),
      ),
    );
    let svg: string | undefined;
    return measurements.pipe(
      Stream.mergeEffect(
        Stream.runForEach(changes, ({ drawing }) =>
          Effect.sync(() => {
            if (!drawing || drawing.svg === svg) return;
            installDrawing(node, host, drawing);
            svg = drawing.svg;
            first.resolve();
          }),
        ),
      ),
    );
  },
);

export const Diagram = Html.component({
  name: "Diagram",
  props: Schema.Struct({ host: Host, source: Schema.String }),
  model: Schema.Struct({
    width: Schema.optional(Schema.Number),
    input: Schema.optional(RenderInput),
    layout: Schema.optional(Layout),
  }),
  message: Message,
}).make({
  init: () => ({}),
  update: {
    Attached: ($) => $.run(Prepare.make($.props)),
    Measured: ($, { width }) => {
      if ($.model.width === width) return $;
      const next = $.evolve({ width });
      const { input, layout } = $.model;
      return input &&
        width !== layout?.available &&
        width !== Math.floor(layout?.drawing.width ?? -1)
        ? next.run(LayOut.make({ input, width }))
        : next;
    },
    Prepared: ($, { input, visible }) => {
      const next = $.evolve({ input });
      // Even a folded diagram has comment targets. Give it its natural size until
      // it has a box to measure. A visible box waits for its first observation.
      const width = $.model.width ?? (visible ? undefined : 0);
      return width === undefined ? next : next.run(LayOut.make({ input, width }));
    },
    Drawn: ($, { layout }) => $.evolve({ layout }),
  },
  view: (h, { layout }) =>
    h.div
      .class("lf-diagram-drawing")
      .onMount(DiagramSurface({ host: h.props.host, drawing: layout?.drawing })),
});

defineWidget("lf-diagram", Diagram, {
  inputs: (host) => ({ host, source: bodyText(host) }),
});
