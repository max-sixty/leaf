/* What tests/browser/controls/test_focus.py and its journeys namesake do inside the
   page. */
import {
  handBack,
  holdFocus,
  move,
  onCurrentLocation,
  setChildren,
} from "/runtime/check-api.js";

let restore: ReturnType<typeof holdFocus> = null;

/** Hold the user's place inside `scope` (dom/focus-holds.ts, `holdFocus`), for
 *  `handHeldBack` to hand them back to. */
export function holdIn(scope: Element): void {
  restore = holdFocus(scope);
}

/** Whether the hold `holdIn` took handed the user back to their place. */
export async function handHeldBack(): Promise<boolean> {
  if (!restore) throw new Error("no hold to hand back");
  return await restore();
}

/** Whether a hold taken in `scope` once it has left the document holds anything. */
export function holdsWhenRemoved(scope: Element): boolean {
  scope.remove();
  return holdFocus(scope) !== null;
}

/** A step of a layer closing with the user inside it, and what else happens before
 *  the page's next two frames. */
type HandBackStep =
  | "first that lands"
  | "disabled first"
  | "nothing to land on"
  | "body"
  | "shown by the next frame"
  | "user moved on"
  | "user pressed another key"
  | "user landed and let go";

/** Close a layer the user stands in and hand them back (dom/focus-layers.ts,
 *  `handBack`) as `step` says, then answer where they stand two frames later, by id
 *  or else tag. The layer holds the button they stand on, and hiding it drops their
 *  focus; `#shut` is a hidden button and `#open` a shown one, both at the start of
 *  `main`. */
export async function handBackAfter(step: HandBackStep): Promise<string> {
  const main = document.querySelector("main");
  if (!main) throw new Error("the page has no main");
  const made = (tag: string, id: string, parent: Element = main, hidden = false) => {
    document.getElementById(id)?.remove();
    const node = document.createElement(tag);
    node.id = id;
    node.textContent = id;
    node.hidden = hidden;
    parent.prepend(node);
    return node;
  };
  const open = made("button", "open");
  const shut = made("button", "shut", main, true);
  const layer = made("div", "layer");
  made("button", "inside", layer).focus();
  layer.hidden = true;
  if (step === "first that lands") handBack(shut, open);
  if (step === "disabled first") {
    const disabled = made("button", "disabled");
    disabled.setAttribute("disabled", "");
    handBack(disabled, open);
  }
  if (step === "nothing to land on") handBack(document.createElement("button"));
  if (step === "body") handBack(document.body);
  if (step === "shown by the next frame") {
    handBack(shut);
    shut.hidden = false;
  }
  if (step === "user moved on") {
    handBack(shut);
    open.focus();
    shut.hidden = false;
  }
  if (step === "user pressed another key") {
    handBack(shut);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
    shut.hidden = false;
  }
  if (step === "user landed and let go") {
    handBack(shut);
    open.focus();
    open.blur();
    shut.hidden = false;
  }
  for (let frame = 0; frame < 2; frame++) await new Promise(requestAnimationFrame);
  const at = document.activeElement;
  return at ? at.id || at.localName : "nothing";
}

let blurs = 0;
let heldDocument: Document | null = null;

/** Paint three rows into `#rows-<index>`, each a field labelled `<row>-<index>` and a
 *  frame, as Leaf's retained child lists do (dom/dom-children.ts, `setChildren`). In
 *  the last row's field, Alt+ArrowUp paints it first, and Alt+ArrowDown moves it to
 *  `#other-<index>` (dom/dom-move.ts, `move`). With `nativeMove` false the browser's
 *  `moveBefore` is taken away first. `retained` counts each blur of the field. */
export function paintRetainedRows(index: number, nativeMove: boolean): void {
  const rows = document.getElementById(`rows-${index}`);
  const other = document.getElementById(`other-${index}`);
  if (!rows || !other) throw new Error(`no #rows-${index} and #other-${index}`);
  if (!nativeMove) Object.assign(Element.prototype, { moveBefore: undefined });
  const row = (id: string) => {
    const node = document.createElement("div");
    node.dataset.row = id;
    node.innerHTML = `<input aria-label="${id}-${index}">
      <iframe title="${id}-${index}" srcdoc="<p>Retained frame</p>"></iframe>`;
    return node;
  };
  const [first, second, last] = [row("a"), row("b"), row("c")];
  setChildren(rows, [first, second, last]);
  const editor = last.querySelector("input");
  if (!editor) throw new Error("the last row has no field");
  editor.addEventListener("blur", () => blurs++);
  editor.addEventListener("keydown", (event) => {
    if (!event.altKey) return;
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setChildren(rows, [last, first, second]);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      move(other, last, null);
    }
  });
}

/** Count blurs from now, and hold the document `frame` shows, for `retained`. */
export function countFrom(frame: HTMLIFrameElement): void {
  blurs = 0;
  heldDocument = frame.contentDocument;
}

/** How many blurs the rows' fields have had since `countFrom`, and whether `frame`
 *  still shows the document it held. */
export function retained(frame: HTMLIFrameElement): {
  blurs: number;
  sameDocument: boolean;
} {
  return { blurs, sameDocument: frame.contentDocument === heldDocument };
}

const heard: [string | null, string][] = [];

/** Listen to the readers of where the user stands (dom/focus.ts,
 *  `onCurrentLocation`), for `locationsHeard`: each place by id, or `reference` for a
 *  dialog, with what moved the user there. */
export function listenToLocation(): void {
  onCurrentLocation((node, cause) =>
    heard.push([node?.matches("dialog") ? "reference" : (node?.id ?? null), cause]),
  );
}

/** What `listenToLocation` has heard. */
export function locationsHeard(): [string | null, string][] {
  return heard;
}
