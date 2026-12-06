/* The marks Leaf paints on every widget, whatever the widget's own module renders.

   Each widget's module renders its own state. This module's `projection:chrome` region
   paints the marks the layer derives for every widget: the restated, user-override and
   reported origin marks (`paintStateOrigins`), and each widget's settlement
   (`paintSettlements`). It also stamps `document.body` with how many log events the
   projection covers, once every widget they touch has painted; a waiter
   outside the page reads that stamp to know the page has caught up. Threads then
   resolve their passages over the words it writes into authored elements. */
import { Atom, Equal } from "/vendor/effect-ui.js";
import type { projectionOrigins } from "../../state/projection/model.js";
import {
  authoredStatesAtom,
  foldOf,
  coverageAtom,
  regionPresenter,
  selectPart,
  stateOriginsAtom,
  whenProjectionRegionsPresented,
} from "../../state/semantic-state.js";
import { decisionFor } from "../../state/registry.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { addressableAt } from "../thread/messages.js";
import { authored, elementById, renderRetired } from "../../readings/passages.js";
import { isPagePaint, sayQuietFacts } from "../declared-words.js";
import { PAGE_PAINT_ATTRIBUTE } from "../../base/page-paint.js";
import { keeps, keepsOnEach } from "../../lib/keeps.js";
import { inChrome } from "../../base/ui-marks.js";
import type { AtomRead } from "../../base/state-atom.js";

type Origin = ReturnType<typeof projectionOrigins>[number]["origin"];

// Paint each unit's origin mark, through each origin attribute's writer
// (lib/keeps.js, `keepsOnEach`), and return every element that wears one or just lost
// one. A widget in Leaf's chrome, as one in a thread's message is, wears no user or
// reported mark.
function paintStateOrigins(
  { origins }: Reading,
  paint: Record<Origin, ReturnType<typeof keepsOnEach>>,
) {
  const wearing: Record<Origin, Map<Element, string>> = {
    restated: new Map(),
    user: new Map(),
    reported: new Map(),
  };
  for (const { origin, unit } of origins) {
    const target = elementById(unit);
    if (!target || (origin !== "restated" && inChrome(target))) continue;
    wearing[origin].set(target, "1");
  }
  return [
    ...paint.restated(wearing.restated),
    ...paint.user(wearing.user),
    ...paint.reported(wearing.reported),
  ];
}

// A widget whose tag has a deciding verb (`decisionFor`) is settled when that verb's
// current outcome is one the registry says retires it. This marks every such widget,
// whether or not its module renders anything. A module that animates its own settling,
// as lf-suggestion does, has already run it in the publication before this writes the
// same mark. A widget in a message's markup is marked before the thread mounts
// it, so it joins the panel settled and the thread's passages skip what it retired.
function paintSettlements(settlements: Reading["settlements"]) {
  for (const [widgetId, outcome] of settlements) {
    const owner = addressableAt(widgetId);
    if (!owner) continue;
    keeps(owner, PAGE_PAINT_ATTRIBUTE.settlement, outcome);
    renderRetired(owner, outcome);
  }
}

// Each captured widget whose tag decides (`decisionFor`), with the outcome in force
// that its registry says retires it, or null, read from the folds of those widgets
// alone.
const settlementsAtom = Atom.make((get) => {
  const settlements: Map<string, string | null> = new Map();
  for (const [id, { tag }] of get(authoredStatesAtom)) {
    const decision = decisionFor(tag);
    if (!decision) continue;
    const wanted = get(foldOf(id)).widget?.state[decision.verb]?.detail?.outcome;
    settlements.set(
      id,
      Object.keys(decision.retires).find((candidate) => candidate === wanted) ?? null,
    );
  }
  return settlements;
}).pipe(Atom.withEquality((a, b) => Equal.equals(a, b)));

const answered = selectPart((root) => root.authoritative !== null).atom;
const phase = selectPart((root) => root.phase).atom;

// What the region paints: the origin of each unit in force and each settlement. Until
// the server's first state or the offline fallback arrives, and while the page waits on
// the server, the page cannot know which actions are available, so there is nothing to
// paint; widget controllers already show each widget's authored state.
const reading = (get: AtomRead) =>
  get(answered) && get(phase) !== "waiting"
    ? { origins: get(stateOriginsAtom), settlements: get(settlementsAtom) }
    : null;
type Reading = NonNullable<ReturnType<typeof reading>>;

export function createProjectionPresentation() {
  // The region claims a paint as each publication that changes its reading ends, before
  // the coordinator seals which regions the pass must paint (`regionPresenter`). So its
  // previous paint cannot stand for a new reading while thread widget markup is still
  // joining the document; the pass paints it afterwards. It repaints for nothing else
  // but `presentDocument`, which a caller that changed the document calls. If painting
  // throws, the region stays unpainted and the error reaches the application's error
  // boundary; the next claim tries the current state again. The coverage stamp below
  // waits for the regions its coverage needs rather than for this region.
  const originPaint = {
    restated: keepsOnEach(PAGE_PAINT_ATTRIBUTE.restated),
    user: keepsOnEach(PAGE_PAINT_ATTRIBUTE.userOverride),
    reported: keepsOnEach(PAGE_PAINT_ATTRIBUTE.reported),
  };
  regionPresenter({
    region: "projection:chrome",
    reading,
    paint: (painting) => {
      paintSettlements(painting.settlements);
      // Every element this paint marks, or takes a mark off, says its marks again
      // quietly.
      sayQuietFacts(new Set(paintStateOrigins(painting, originPaint)));
    },
  });

  // The stamp keeps the last complete coverage. It waits only for the widgets whose
  // events it covers to paint, so another widget's preparation cannot hold it back.
  // A live revision keeps that reading until its next projection completes. Current
  // document readiness belongs to the presentation coordinator, whose document:revision
  // region holds the revision (records/leaf-root.js), rather than to erasing and
  // restoring this count.
  // The coverage keeps its records while no widget event joins the log
  // (state/semantic-application.js, `coverage`), so a presentation that moves no widget
  // event, such as a thread's repaint, waits for nothing and walks no log.
  let latest: unknown = null;
  documentRuntime.registry.subscribe(
    coverageAtom,
    (records) => {
      latest = records;
      if (records === null) return;
      // A record the view's projections classify names the widget it reaches.
      const widgets = records.flatMap((record) => record.coordinate?.slice(0, 1) ?? []);
      void whenProjectionRegionsPresented(widgets, () => latest === records).then(
        (outcome) => {
          if (outcome === "presented")
            keeps(document.body, PAGE_PAINT_ATTRIBUTE.applied, String(records.length));
        },
      );
    },
    { immediate: true },
  );
}

export function shallowSigs(root: Element) {
  const sigs = new Map();
  const siblingPositions = new Map<Element | null, Map<Element, number>>();
  const isAuthored = (node: Element) => Boolean(node.id) && authored(node)(node);
  for (const node of [root, ...root.querySelectorAll("[id]")]) {
    if (!isAuthored(node)) continue;
    const attrs = Object.fromEntries(
      [...node.attributes]
        .filter((attribute) => !isPagePaint(attribute.name))
        .map((attribute) => ({ name: attribute.name, value: attribute.value }))
        .sort((left, right) => left.name.localeCompare(right.name))
        .map(({ name, value }) => [name, value]),
    );
    const parent = node.parentElement;
    let positions = siblingPositions.get(parent);
    if (!positions) {
      positions = new Map();
      for (const sibling of parent?.children ?? [])
        if (isAuthored(sibling)) positions.set(sibling, positions.size);
      siblingPositions.set(parent, positions);
    }
    sigs.set(
      node.id,
      JSON.stringify({
        tag: node.tagName,
        attrs,
        parent: parent && isAuthored(parent) ? parent.id : "",
        index: positions.get(node) ?? -1,
      }),
    );
  }
  return sigs;
}
