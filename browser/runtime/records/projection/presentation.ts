/* The marks Leaf paints on every widget, whatever the widget's own module renders.

   Each widget's module renders its own state. This module's `projection:chrome` region
   paints the marks the layer derives for every widget: the restated, user-override and
   reported origin marks (`paintStateOrigins`), and each widget's settlement
   (`paintSettlements`). It also stamps `document.body` with how many log events the
   projection covers, once every widget they touch has painted; a waiter
   outside the page reads that stamp to know the page has caught up. Threads then
   resolve their passages over the words it writes into authored elements. */
import { projectionOriginsAtom } from "./authored.js";
import type { projectionOrigins } from "../../state/projection/model.js";
import {
  applicationState,
  regionPresenter,
  selectPart,
  whenProjectionRegionsPresented,
} from "../../state/semantic-state.js";
import { decisionFor } from "../../state/registry.js";
import { addressableAt } from "../thread/messages.js";
import { authored, elementById, renderRetired } from "../../readings/passages.js";
import { isPagePaint } from "../../readings/declared-marks.js";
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
  origins: ReturnType<typeof projectionOrigins>,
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
// whether or not its module renders anything, and writes the owner's mark and its
// slots' in one step, since a settled slot's style reads both. A module that animates
// its own settling, as lf-suggestion does, starts that motion from its own reading. A
// widget in a message's markup is marked before the thread mounts it, so it joins the
// panel settled and the thread's passages skip what it retired. A seat whose module's
// box replaces the authored children it drew while loading presents the document, and
// this marks the new slots (host/widget-seat.js, `onCommitted`).
function paintSettlements(widgets: Reading["widgets"]) {
  for (const [widgetId, { state }] of widgets) {
    const owner = addressableAt(widgetId);
    const decision = owner && decisionFor(owner.localName);
    if (!decision) continue;
    const wanted = state[decision.verb]?.detail?.outcome;
    const outcome =
      Object.keys(decision.retires).find((candidate) => candidate === wanted) ?? null;
    keeps(owner, PAGE_PAINT_ATTRIBUTE.settlement, outcome);
    renderRetired(owner, outcome);
  }
}

const answered = selectPart((root) => root.authoritative !== null).atom;
const phase = selectPart((root) => root.phase).atom;
const widgetStates = selectPart((root) => root.effective.widgets).atom;

// What the region paints: the projection, with the widget states its settlements read
// and the authored values its origin marks compare against. Until the server's first
// state or the offline fallback arrives, and while the page waits on the server, the
// page cannot know which actions are available, so there is nothing to paint; widget
// controllers already show each widget's authored state.
const reading = (get: AtomRead) =>
  get(answered) && get(phase) !== "waiting"
    ? {
        origins: get(projectionOriginsAtom),
        widgets: get(widgetStates),
      }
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
      paintSettlements(painting.widgets);
      paintStateOrigins(painting.origins, originPaint);
    },
  });

  // The stamp keeps the last complete coverage. It waits only for the widgets whose
  // events it covers to paint, so another widget's preparation cannot hold it back.
  // A live revision keeps that reading until its next projection completes. Current
  // document readiness belongs to the presentation coordinator, whose document:revision
  // region holds the revision (records/leaf-root.js), rather than to erasing and
  // restoring this count.
  // Publication keeps the coverage records while no event joins the log (base/snapshot.js,
  // `share`), so a presentation that moves no widget event, such as a thread's repaint,
  // waits for nothing and walks no log.
  const covered = selectPart((root) =>
    root.phase === "waiting" || root.authoritative === null
      ? null
      : root.effective.coverage,
  );
  let latest: unknown = null;
  covered.subscribe((records) => {
    latest = records;
    if (records === null) return;
    const projection = applicationState.peek().effective.projection;
    const widgets = records.flatMap((record) => {
      if (record.coordinate === null) return [];
      const e = record.event;
      const target = projection.classified.get(e.kind === "undo" ? e.undoes : e.id);
      return !target || target.terminal ? [] : record.coordinate.slice(0, 1);
    });
    void whenProjectionRegionsPresented(widgets, () => latest === records).then(
      (outcome) => {
        if (outcome === "presented")
          keeps(document.body, PAGE_PAINT_ATTRIBUTE.applied, String(records.length));
      },
    );
  });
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
