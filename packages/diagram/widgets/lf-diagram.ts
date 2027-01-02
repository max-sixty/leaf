/* Pele parses Mermaid source, lays it out and writes inert SVG. One Mount holds Pele
 * for the drawing it shows: it parses the source once, observes the width the box
 * gives it, lays the diagram out again where that width calls for it (`widthToDraw`),
 * installs each drawing that differs from the last and names its comment targets.
 * Each drawing uses the page's font metrics and inherits its live palette. If Pele
 * refuses the source, the widget boundary renders the authored source beside the
 * diagnostic.
 *
 * Pele's maxWidth narrows or turns a left-to-right flowchart, class or entity
 * diagram when it would run past the box, at any viewport width. A flowchart that
 * still runs past it gets a compact layout if that is narrower. A drawing that
 * cannot fit scrolls at its own size (defaults.css). A box that shrinks to its
 * drawing's width skips a redraw at exactly that width, as Pele's mount does. */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  asReadingRegion,
  declare,
  type WidgetComponent,
  renderHost,
  Tell,
  widgetProps,
} from "/runtime/leaf.js";
import { bodyText } from "/runtime/lib/data-body.js";
import { nextPass, observeSize } from "/runtime/lib/effect-helpers.js";
import { labelWords } from "/runtime/lib/text-format.js";

// Room for a 15px overlay track plus the drawing's stroke. CSS lets a native classic
// track consume this same padding, retaining 1px around the marks (`defaults.css`).
const drawingPadding = 16;

// Every diagram awaits the one promise the first load made, since in Chromium and Firefox
// an `import()` call resumes its caller a task later even once the bundle has loaded.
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
  return labelWords(words);
}

// `accTitle` and `accDescr` name and describe the drawing for a reader who can't see it.
// Mermaid's grammar takes them in most kinds of diagram, but a mindmap, a block and a
// sankey diagram refuse them, and a kanban and a C4 diagram draw them as words. So they
// are read here for every kind, and Pele gets a comment in place of each line of them,
// which keeps the line its errors name right. Every kind takes a comment with a word in
// it, where some refuse a blank line or a bare `%%`. Pele would also write the name as
// the drawing's `<title>`, a tooltip over every part of it that usually repeats the
// caption or heading beside it.
const SPOKEN =
  /^[ \t]*acc(?:Title[ \t]*:([^\n]*)|Descr[ \t]*(?::([^\n]*)|\{([^}]*)\}[ \t]*))$/gm;
/** The Mermaid source Pele draws, and what its author says of the drawing. */
export function spokenWords(source: string) {
  let title: string | undefined;
  let description: string | undefined;
  const drawn = source.replace(SPOKEN, (lines: string, name, line, block) => {
    if (name === undefined) description = labelWords(line ?? block);
    else title = labelWords(name);
    return lines.replace(/^.*$/gm, "%% .");
  });
  return { drawn, title, description };
}

/** The room a drawing was laid out for, and the width it came to. */
export type Drawn = { room: number; width: number };

/** The width to lay a diagram out at, or null to keep the drawing it shows: the room
 *  its box last reported, or, before the box reports any, the natural size (0) of a box
 *  that isn't shown, as a folded one, so it can name its parts; a shown box waits for
 *  its report. A drawing isn't laid out again for the room it was laid out for, nor for
 *  its own width, so a box that shrinks to its drawing doesn't chase it. */
export function widthToDraw(
  room: number | undefined,
  shown: boolean,
  drawn: Drawn | null,
) {
  if (room === undefined) return shown || drawn ? null : 0;
  return drawn && (room === drawn.room || room === Math.floor(drawn.width))
    ? null
    : room;
}

// Each width the box comes to, as a whole number of px, once a frame at most: the
// drawing lays out in the frame after a change, never in the size delivery the drawing
// would resize.
const rooms = (node: HTMLElement) =>
  observeSize(node).pipe(
    Stream.map(({ contentRect }) => Math.floor(contentRect.width)),
    Stream.changes,
    Stream.tap(() => nextPass),
  );

function installDrawing(
  node: HTMLElement,
  type: string,
  { svg: markup, height }: { svg: string; height: number },
  { title, description }: ReturnType<typeof spokenWords>,
) {
  node.innerHTML = markup;
  const svg = node.querySelector(":scope > svg");
  if (!svg) throw new Error("Pele returned no SVG");
  if (title) svg.setAttribute("aria-label", title);
  if (description) svg.setAttribute("aria-description", description);

  node.style.setProperty("--lf-diagram-height", `${height}px`);
  node.style.setProperty("--lf-diagram-padding", `${drawingPadding}px`);

  // A class or an entity says its members too, so its name is its label.
  const named = type === "class" || type === "er";
  const parts = namedParts(type, svg).map(([id, element]) => ({
    id,
    element,
    label: (!named && wordsOf(element)) || element.getAttribute("data-id") || "",
  }));
  declare(node, { lfParts: { read: () => parts } });
}

const DiagramMessage = UiSchema.TaggedEnum({
  // The diagram drew; its source laid out with no limit comes to `natural` px.
  Drawn: { natural: Schema.Number },
  ClickedNode: { id: Schema.String },
});
type DiagramMsg = typeof DiagramMessage.Type;
// The diagram's own element, which `NODE_CLICK` goes out from.
const DiagramRoot = Renderer.ref<HTMLElement>("Diagram.root");
/** What a diagram tells page scripts, from its own element, of a click on a named box. */
export const NODE_CLICK = "lf-node-click";
/** The detail of a diagram's word of a click: the box it names. */
export type NodeClicked = { id: string };
// Tells page scripts of a click on a named box with a bubbling `NODE_CLICK` from the
// diagram's element, whose detail names the box (`{ id }`).
const NodeClick = Command.make(
  "DiagramNodeClick",
  { args: { id: Schema.String } },
  ({ id }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      Option.getOrNull(yield* refs.lookup(DiagramRoot))?.dispatchEvent(
        new CustomEvent<NodeClicked>(NODE_CLICK, {
          bubbles: true,
          composed: true,
          detail: { id },
        }),
      );
      return Component.noop;
    }),
);

// Pele on the node the view draws: it parses the source once its renderer and the
// page's fonts are ready, and lays the diagram out at each width `widthToDraw` gives.
// The renderer names its SVG definitions the same in every drawing unless given a
// prefix, so each diagram passes the id its view mints (`idPrefix`).
// The page waits for the first drawing, or for the Mount to end without one. It lays
// the diagram out for the width of the node, which fills the diagram's box.
const Paint = Mount.makeStream(
  "PaintDiagram",
  { args: { source: Schema.String, idPrefix: Schema.String } },
  (node: HTMLElement, { idPrefix }, changes) =>
    Stream.callback<DiagramMsg>((queue) =>
      Effect.gen(function* () {
        const onClick = (event: MouseEvent) => {
          if (event.defaultPrevented || !(event.target instanceof Element)) return;
          const hit = event.target.closest(".pele-node[data-id]");
          const id = hit && node.contains(hit) ? hit.getAttribute("data-id") : null;
          if (id) Queue.offerUnsafe(queue, DiagramMessage.ClickedNode({ id }));
        };
        node.addEventListener("click", onClick, { signal: yield* Effect.abortSignal });
        const [pele] = yield* Effect.promise(() =>
          Promise.all([loadRenderer(), node.ownerDocument.fonts.ready]),
        );
        const style = getComputedStyle(node);
        const options = {
          idPrefix,
          fontFamily: style.getPropertyValue("--lf-sans").trim(),
          fontFamilyMono: style.getPropertyValue("--lf-mono").trim(),
          fontSize: 14,
          padding: drawingPadding,
          responsive: false,
          links: false,
          images: false,
          directionBreakpoint: Infinity,
        };
        yield* changes.pipe(
          Stream.switchMap(({ source }) =>
            Stream.unwrap(
              Effect.sync(() => {
                const spoken = spokenWords(source);
                const normal = pele.parse(spoken.drawn);
                // A sequence is read from its messages, which Pele sets at 7/8 of this
                // size, so where it fits they take the size of other diagrams' boxes.
                const natural = pele.render(
                  normal,
                  normal.type === "sequence" ? { ...options, fontSize: 16 } : options,
                );
                let compact: typeof normal | undefined;
                let drawn: Drawn | null = null;
                let reported = false;
                let shown: string | undefined;
                const paint = (room: number | undefined, visible: boolean) => {
                  const width = widthToDraw(room, visible, drawn);
                  if (width === null) return;
                  let drawing = natural;
                  if (width && natural.width > width) {
                    const sized = { ...options, maxWidth: width };
                    drawing = pele.render(normal, sized);
                    if (drawing.width > width) {
                      compact ??= pele.parse(spoken.drawn, { config: COMPACT });
                      const narrower = pele.render(compact, sized);
                      if (narrower.width < drawing.width) drawing = narrower;
                    }
                  }
                  drawn = { room: width, width: drawing.width };
                  if (drawing.svg !== shown)
                    installDrawing(node, normal.type, drawing, spoken);
                  shown = drawing.svg;
                  if (reported) return;
                  reported = true;
                  Queue.offerUnsafe(
                    queue,
                    DiagramMessage.Drawn({ natural: Math.ceil(natural.width) }),
                  );
                };
                // Even a folded diagram has comment targets, so it draws at its natural
                // size until it has a box to measure.
                paint(undefined, node.checkVisibility({ contentVisibilityAuto: true }));
                return rooms(node).pipe(
                  Stream.tap((room) => Effect.sync(() => paint(room, true))),
                );
              }),
            ),
          ),
          Stream.runDrain,
        );
      }),
    ),
);

export const Diagram = Html.component({
  name: "Diagram",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(Schema.NullOr(Schema.String)),
  }),
  // The width its source comes to with no limit, once it has drawn.
  model: Schema.Struct({ natural: Schema.NullOr(Schema.Number) }),
  message: DiagramMessage,
}).make({
  init: () => ({ natural: null }),
  update: {
    Drawn: ($, { natural }) => $.evolve({ natural }),
    ClickedNode: ($, { id }) => $.run(NodeClick.make({ id })),
  },
  // A drawing too wide for its box scrolls there (defaults.css), so its box is a scroll
  // surface whose cut edges fade. The drawing takes focus and the host shows it
  // (`data-lf-focus-face`), so the ring stands on the host's perimeter with the section's
  // marks and outranks them there.
  view: (h, model) =>
    renderHost(h, (root) =>
      root
        .ref(DiagramRoot)
        .attr("data-lf-focus-face", "")
        .style({
          "--lf-natural-width":
            model.natural === null ? undefined : `${model.natural}px`,
        })
        .children(
          model.natural === null && Tell(h, { key: "busy", props: { busy: true } }),
          h.div
            .key("drawing")
            .pipe(asReadingRegion({ name: "" }))
            .class("lf-diagram-drawing")
            .attr("data-lf-gen", "1")
            .attr("data-lf-focus-face", "control")
            .attr("data-lf-scroll-fade", "soft")
            .onMount(
              Paint({ source: bodyText(h.props.value), idPrefix: h.id("drawing") }),
            ),
        ),
    ),
});

export default Diagram satisfies WidgetComponent;
