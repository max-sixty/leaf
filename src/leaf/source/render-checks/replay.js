import { replaySeat, shallowSigs, validationWidgetStates } from "/runtime/check-api.js";
import { exceptionText } from "/runtime/lib/exception.js";
import { PENDING_TASK } from "/runtime/lib/pending-task.js";
import { at } from "./locate.js";

// The complete renderer must be idempotent. `replayStates` sets each widget's reading
// again as an equal copy, which Leaf may set (extending-leaf.md, "Verbs, `state`, obligations, and bound data") and which
// every form of widget draws in full: an Effect UI widget compares a set
// object by identity, and a plain one draws in its setter. Once the drawing the sets
// announced is in (`pending-task`, `replayDrawn`), `relativeReplays` compares both
// id-bearing structure and body records: text is absent from shallowSigs. A setter
// that throws is reported with the widget's own exception.
/** @typedef {{widget: Element, read: (widget: Element) => unknown}} Replayed */
/** @type {{rendered: Replayed[], before: Map<string, string>, bodies: string[], found: object[], drawn: boolean} | null} */
let replay = null;

export function replayStates() {
  const rendered = validationWidgetStates().flatMap(({ widget, read }) =>
    widget ? [{ widget, read }] : [],
  );
  const found = [];
  const before = shallowSigs(document.body);
  const bodies = rendered.map((s) => JSON.stringify(s.read(s.widget)));
  /** @type {PromiseLike<unknown>[]} */
  const drawing = [];
  const hear = (/** @type {Event & {complete?: PromiseLike<unknown>}} */ event) => {
    if (event.complete) drawing.push(event.complete);
  };
  document.addEventListener(PENDING_TASK, hear);
  for (const { widget } of rendered) {
    try {
      const settled = replaySeat(widget);
      if (settled) {
        drawing.push(settled);
      } else {
        const element = /** @type {Element & {state?: object}} */ (widget);
        element.state = { ...element.state };
      }
    } catch (error) {
      found.push({ code: "render-threw", at: at(widget), error: exceptionText(error) });
    }
  }
  document.removeEventListener(PENDING_TASK, hear);
  /** @type {NonNullable<typeof replay>} */
  const current = { rendered, before, bodies, found, drawn: false };
  replay = current;
  void Promise.allSettled(drawing).then(() => {
    current.drawn = true;
  });
  return null;
}

/** Whether the drawing the last replay's sets announced is in. */
export const replayDrawn = () => replay?.drawn ?? false;

export function relativeReplays() {
  if (!replay) throw new Error("relativeReplays reads a replay replayStates started");
  const { rendered, before, bodies, found } = replay;
  replay = null;
  const now = shallowSigs(document.body);
  const replayed = new Set(rendered.map((s) => s.widget));
  /** @type {Map<string, Set<string>>} */
  const groups = new Map();
  const note = (/** @type {string} */ key, /** @type {string} */ what) => {
    const group = groups.get(key);
    if (group) group.add(what);
    else groups.set(key, new Set([what]));
  };
  for (const id of new Set([...before.keys(), ...now.keys()])) {
    if (before.get(id) === now.get(id)) continue;
    let widget = document.getElementById(id);
    while (widget && !replayed.has(widget)) widget = widget.parentElement;
    note(widget ? at(widget) : `id=${id}`, id);
  }
  rendered.forEach((s, i) => {
    if (JSON.stringify(s.read(s.widget)) !== bodies[i]) note(at(s.widget), "body text");
  });
  return [
    ...found,
    ...[...groups].map(([who, moved]) => ({
      code: "relative-render",
      at: who,
      changed: [...moved],
    })),
  ];
}
