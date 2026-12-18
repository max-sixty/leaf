/* What tests/browser/projection/test_widget_actions.py does inside the page. */
import {
  addressableLabel,
  adoptRegistry,
  CommandDispatch,
  elementReading,
  getService,
  pageText,
  readAtom,
  registry,
  settledAway,
  shallowSigs,
} from "/runtime/check-api.js";

/** The replay signature (records/projection/presentation.ts, `shallowSigs`) of the
 *  widget `widget` as decided, then after the runtime paints a user override on it,
 *  marks it with a declared mark, and takes off its settlement's paint: paint each
 *  of these is, never authored state. */
export function paintSignatures(widget: Element): {
  decided: string;
  painted: string;
  marked: string;
  undecided: string;
} {
  const read = () => {
    const signature: unknown = shallowSigs(document.body).get(widget.id);
    if (typeof signature !== "string")
      throw new Error(`#${widget.id} has no replay signature`);
    return signature;
  };
  const decided = read();
  widget.setAttribute("data-lf-user-override", "probe");
  const painted = read();
  widget.setAttribute("data-lf-space", "wide");
  const marked = read();
  widget.removeAttribute("data-lf-state");
  const undecided = read();
  return { decided, painted, marked, undecided };
}

/** The replay signatures of a tree of authored elements with Leaf's own controls among
 *  them, before and after the runtime replaces its controls and an unnamed sibling
 *  joins, and after an authored element moves to the front. */
export function positionSignatures(): {
  before: Record<string, string>;
  painted: Record<string, string>;
  moved: Record<string, string>;
} {
  const root = document.createElement("div");
  root.id = "signature-root";
  root.innerHTML =
    '<i></i><div id="first"><b id="nested"></b></div>' +
    '<div class="lf-ui" id="runtime-control"></div>' +
    '<div class="lf-ui" id="runtime-parent">' +
    '<lf-options id="thread-widget"></lf-options></div>' +
    '<i></i><div id="second"></div>';
  const signatures = (): Record<string, string> =>
    Object.fromEntries(shallowSigs(root));
  const before = signatures();
  root.insertBefore(document.createElement("i"), root.firstElementChild);
  const parent = root.querySelector("#runtime-parent");
  if (parent) parent.id = "replacement-runtime-parent";
  root.querySelector("#runtime-control")?.replaceWith(
    Object.assign(document.createElement("div"), {
      className: "lf-ui",
      id: "replacement-runtime-control",
    }),
  );
  const painted = signatures();
  const last = root.lastElementChild;
  if (last) root.prepend(last);
  return { before, painted, moved: signatures() };
}

const suggestion = (id: string) => ({
  id,
  tag: "lf-suggestion",
  scope: { kind: "page" as const },
});

/** Decide the suggestion `id` with `outcome`, as its ✓ or ✗ does. */
export function decideSuggestion(id: string, outcome: "accept" | "reject"): void {
  getService(CommandDispatch).recordWidgetAction(suggestion(id), {
    verb: "decide",
    detail: { outcome },
  });
}

/** Take back the decision on the suggestion `id`, as Undo does. */
export function takeBackDecision(id: string): void {
  getService(CommandDispatch).takeBackWidgetAction(suggestion(id), { verb: "decide" });
}

const element = (id: string) => {
  const found = document.getElementById(id);
  if (!found) throw new Error(`no #${id} on the page`);
  return found;
};

/** What the page's reading says of the elements `ids` name and of the page's words,
 *  then the same, read once a registry adopted anew has made every kept piece go, and
 *  the words the element `said` says. */
export function readings(
  ids: readonly string[],
  said: string,
): { scoped: string; fresh: string; says: string } {
  const read = () => {
    const elements = ids.map(element);
    const { raw, fences, segments } = pageText();
    return JSON.stringify({
      page: [
        raw,
        fences,
        segments.map(({ node, start, end }) => [node.data, start, end]),
      ],
      says: elements.map((at) => elementReading(readAtom, at, "says")),
      labels: elements.map((at) => addressableLabel(at)),
      away: elements.map((at) => settledAway(readAtom, at)),
    });
  };
  const scoped = read();
  adoptRegistry({
    ...registry,
    $layer: { ...registry.$layer, generation: `fresh-${performance.now()}` },
  });
  return {
    scoped,
    fresh: read(),
    says: elementReading(readAtom, element(said), "says"),
  };
}
