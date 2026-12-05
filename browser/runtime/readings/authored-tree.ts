/* Authored markup drawn as an Effect UI tree: the page's body, which Leaf's root draws
   (records/leaf-root.ts), and any widget no tree draws, which draws one of its own
   (effect-widget.ts, `defineWidget`).

   The source. What the author wrote reaches a tree as plain values (`SourceNode`): each
   element its tag, its attributes and its children, each text node a string. A view
   draws them as they are, so the tree's nodes are the author's nodes, and a revision is
   new source the tree reconciles with what stands. Each element carries a `key` that
   names it across revisions: the source a revision brings keeps the key of the element
   it rewrote (records/leaf-root.ts, `reviseSource`), so Effect UI keeps that element's
   node, and an element the revision left alone keeps its very value, which a tree draws
   again without reading it. Comments are no part of the source. These load in any
   document, as effect-widget.ts does.

   What a view leaves undrawn. An element whose content something other than a view
   writes holds that content as markup (`markup`) and draws no children: a template,
   whose content is a fragment no view reaches; MathML, which a view would draw in the
   HTML namespace; and a code block or formula, whose words Leaf dresses into lines,
   tokens and typeset forms (readings/code-dressing.js) that a view's text would fight.
   The view sets the markup as the element's `innerHTML` property, which Effect UI
   writes as it makes the element, before the element is in the document, and again as
   a revision changes it. So whoever reads the element as it connects, such as Leaf
   setting a data widget's body from its `<pre>` (host/element-data.js), reads the
   markup. The element's `Redressed` Mount tells `dressed` of each later write, so
   whoever dressed the first dresses it again. A template that declares a shadow root
   (`shadowrootmode`) attaches it to its parent with that markup instead, as the parser
   does (`DeclaredShadow`).

   Widgets. An element whose tag a widget defines draws a seat in place of its children
   (`registerSeat`, effect-widget.ts): the widget's component and the author's children
   it shows, all drawn in this tree. A seat draws several nodes among its element's
   children, as a tree draws several in its container, through `Contents`. A tag a
   page's script defines after the tree drew its elements, as rule A runs every script
   after the first draw (records/leaf-root.js), seats them then: every view that draws
   source reads how many tags have seats (`Seats`), so it draws again as one registers.
   Until then such an element stands held for its seat (`heldForTree`), and draws no
   tree of its own. So do the elements a tree is about to draw in place of
   (`holdForTree`), as the page as served stands while the modules its widgets need
   load, so none draws a widget the tree draws again a moment later. */
import {
  Atom,
  Component,
  Effect,
  Equal,
  Exit,
  Html,
  Mount,
  Schema,
  Scope,
  Stream,
  UiAtom,
  type Renderer,
} from "/vendor/effect-ui.js";
import { mountRoot } from "./effect-root.js";
import { strictRef } from "../lib/effect-helpers.js";

/** An element as its author wrote it (the header). */
export type SourceElement = {
  readonly tag: string;
  readonly key: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: readonly SourceNode[];
  readonly markup?: string | undefined;
  // Properties a widget's view sets on a child it places (effect-widget.ts,
  // `AuthoredStates`).
  readonly props?: Readonly<Record<string, unknown>> | undefined;
};
export type SourceNode = SourceElement | string;

/** Source in a component's props or a Mount's args, compared as itself: a revision keeps
 *  the value of what it left alone (`sealed`). */
export const SourceNodes = strictRef<readonly SourceNode[]>(
  (value): value is readonly SourceNode[] => Array.isArray(value),
);
export const SourceElementRef = strictRef<SourceElement>(
  (value): value is SourceElement => typeof value === "object" && value !== null,
);

const MATHML = "http://www.w3.org/1998/Math/MathML";

/** Whether a view leaves `element`'s content undrawn, holding it as markup (the
 *  header). */
export const holdsMarkup = (element: Element) =>
  element.localName === "template" ||
  element.localName === "pre" ||
  element.namespaceURI === MATHML ||
  (element.localName === "code" && element.classList.contains("language-math"));

let keys = 0;
/** A key no element has held. */
export const freshKey = () => `~${++keys}`;

// Source values compare as themselves: a revision keeps the value of what it left alone,
// and Effect UI's `Equal.equals` would otherwise walk every subtree a prop holds.
export const sealed = <T extends object>(value: T): T => {
  Equal.byReferenceUnsafe(value);
  return Object.freeze(value);
};

/** The source of `element`, which stands in an inert document, with a fresh key for it
 *  and each element under it, unless `keyOf` names one. */
export function sourceElement(
  element: Element,
  keyOf: (element: Element) => string = freshKey,
): SourceElement {
  const attrs: Record<string, string> = {};
  // Effect UI writes no attribute in a namespace, and SVG reads `href` as it read
  // `xlink:href`.
  for (const { name, value } of element.attributes)
    attrs[name === "xlink:href" ? "href" : name] = value;
  const markup = holdsMarkup(element)
    ? element instanceof HTMLTemplateElement
      ? element.innerHTML
      : element.innerHTML
    : undefined;
  return sealed({
    tag: element.localName,
    key: keyOf(element),
    attrs: Object.freeze(attrs),
    children:
      markup === undefined ? sourceChildren(element.childNodes, keyOf) : NO_CHILDREN,
    ...(markup !== undefined && { markup }),
  });
}

const NO_CHILDREN: readonly SourceNode[] = Object.freeze([]);

/** The source of `nodes`, elements and text, comments left out. */
export function sourceChildren(
  nodes: Iterable<Node>,
  keyOf: (element: Element) => string = freshKey,
): readonly SourceNode[] {
  const children: SourceNode[] = [];
  for (const node of nodes)
    if (node.nodeType === Node.ELEMENT_NODE)
      children.push(sourceElement(node as Element, keyOf));
    else if (node.nodeType === Node.TEXT_NODE) children.push((node as Text).data);
  return sealed(children);
}

// What a widget's tag draws in place of its element's children (effect-widget.ts).
type SeatDrawing = (h: Html.H<never>, node: SourceElement) => unknown;
const seats = new Map<string, SeatDrawing>();

// Each registry's reading of how many tags have seats, told as one registers.
const registering = new Set<() => void>();
const seatCount = Atom.make((get) => {
  const heard = () => get.setSelf(seats.size);
  registering.add(heard);
  get.addFinalizer(() => registering.delete(heard));
  return seats.size;
});
/** How many tags have seats, which every view that draws source reads (the header). */
export const Seats = UiAtom.share(seatCount, { name: "leaf/Seats" });

/** Draw `tag`'s elements' children with `draw`, as a widget's seat. */
export const registerSeat = (tag: string, draw: SeatDrawing) => {
  seats.set(tag, draw);
  for (const heard of registering) heard();
};
/** Whether `tag`'s elements draw a seat. */
export const seated = (tag: string) => seats.has(tag);

// The custom elements a tree holds for a seat: those it drew before their tag had one,
// and those it is about to draw in place of (the header).
const held = new WeakSet<Element>();
const Unseated = Mount.make("leaf/Unseated", {}, (element: Element) =>
  Effect.gen(function* () {
    held.add(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => held.delete(element)));
    return Component.noop;
  }),
);
/** Hold the custom elements in `container`, which a tree is about to draw in place of,
 *  so none whose tag defines meanwhile draws a tree of its own (the header). */
export const holdForTree = (container: Element) => {
  for (const element of container.querySelectorAll("*"))
    if (element.localName.includes("-")) held.add(element);
};
/** Whether a tree holds `element` for a seat it draws (the header). */
export const heldForTree = (element: Element) => held.has(element);

let dressAgain: (element: Element) => void = () => {};
/** Hear each element whose markup a revision wrote again (the header). */
export const dressed = (hear: (element: Element) => void) => void (dressAgain = hear);

/** Tells `dressed` of each write of the element's markup after its first (the header). */
const Redressed = Mount.make(
  "leaf/Redressed",
  { args: { markup: Schema.String } },
  (element: Element, _args, changes) =>
    Stream.runForEach(Stream.drop(changes, 1), () =>
      Effect.sync(() => dressAgain(element)),
    ).pipe(Effect.as(Component.noop)),
);

/** Attaches the shadow root a `<template shadowrootmode>` declares to the template's
 *  parent, holding the template's markup, as the parser does for the document it
 *  parses, and writes the markup again as a revision rewrites it. A tree makes the
 *  template as an element, where the attribute declares nothing. A parent that can't
 *  take the root keeps the template inert, as the parser leaves it. */
const DeclaredShadow = Mount.make(
  "leaf/DeclaredShadow",
  { args: { markup: Schema.String } },
  (template: Element, _args, changes) => {
    const mode = template.getAttribute("shadowrootmode");
    const host = template.parentElement;
    let root: ShadowRoot | null = null;
    if (host && (mode === "open" || mode === "closed"))
      try {
        root = host.attachShadow({
          mode,
          delegatesFocus: template.hasAttribute("shadowrootdelegatesfocus"),
          clonable: template.hasAttribute("shadowrootclonable"),
          serializable: template.hasAttribute("shadowrootserializable"),
        });
      } catch {
        // An element that hosts no shadow root, or already hosts one.
      }
    return Stream.runForEach(changes, ({ markup }) =>
      Effect.sync(() => root?.setHTMLUnsafe(markup)),
    ).pipe(Effect.as(Component.noop));
  },
);

/** The views of `nodes` as `h` draws them, as a view's children or a slot's content. */
export const drawNodes = <Msg>(h: Html.H<Msg>, nodes: readonly SourceNode[]): never =>
  nodes.map((node) =>
    typeof node === "string" ? node : drawElement(h as Html.H<never>, node),
  ) as never;

const drawElement = (h: Html.H<never>, node: SourceElement): unknown => {
  let element = h.el(node.tag).key(node.key).attrs(node.attrs);
  for (const [name, value] of Object.entries(node.props ?? {}))
    element = element.prop(name as never, value as never);
  if (node.markup !== undefined)
    return element
      .prop("innerHTML" as never, node.markup as never)
      .onMount(
        (node.tag === "template" && "shadowrootmode" in node.attrs
          ? DeclaredShadow({ markup: node.markup })
          : Redressed({ markup: node.markup })) as never,
      );
  const seat = seats.get(node.tag);
  if (seat) return element.children(seat(h, node) as never);
  if (node.tag.includes("-")) element = element.onMount(Unseated() as never) as never;
  return element.children(drawNodes(h, node.children));
};

/** Several nodes drawn where a view would draw one, as a tree draws the children of its
 *  container and a seat its element's: `Contents(h, { slots: { content: [...] } })`. */
export const Contents = Html.component({
  name: "leaf/Contents",
  model: Schema.Null,
  message: Schema.Never,
  slots: ["content"],
}).make({
  init: () => null,
  update: {},
  view: (h) => h.slots.content,
});

/** Leaf's root: the component a tree draws its source with. */
const LeafRoot = Html.component({
  name: "leaf/Root",
  props: Schema.Struct({ nodes: SourceNodes }),
  model: Schema.Null,
  message: Schema.Never,
  reads: { seats: Seats },
}).make({
  init: () => null,
  update: {},
  view: (h) => Contents(h, { slots: { content: drawNodes(h, h.props.nodes) } }),
});

let trees = 0;

/** A tree that draws `nodes` as `container`'s children, in place of what it held, and
 *  draws each later source `revise` gives it. `revise` returns once Effect UI has taken
 *  the source, which it draws in its flush, a microtask later; `close` takes the drawn
 *  nodes away. `failed` hears that the tree could not draw, as where a script took a
 *  node it drew out of its place. */
export function mountTree(
  container: Element,
  nodes: readonly SourceNode[],
  failed: (cause: unknown) => void = () => {},
) {
  const scope = Scope.makeUnsafe();
  container.replaceChildren();
  const root: Renderer.Root<null, never, { nodes: readonly SourceNode[] }> =
    Effect.runSync(
      mountRoot(LeafRoot, { nodes }, container, {
        key: `tree-${++trees}`,
        fallback: (failure, h) => {
          queueMicrotask(() => failed(failure.cause));
          return h.span;
        },
      }).pipe(Scope.provide(scope)),
    );
  return {
    revise: (next: readonly SourceNode[]) => root.setProps({ nodes: next }),
    close: () => void Effect.runFork(Scope.close(scope, Exit.void)),
  };
}
