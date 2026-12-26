/* The contributed controls tests/e2e/browser/margin/entries.spec.ts stands on its page's
   elements (contributions.ts, `stand`), the changes it makes to them, and what it hears
   the page say as they change: a picture's word that its parts moved (`LAYOUT`) and the
   margin's that it laid out its rows (`lf-margin-layout`). */
import {
  byId,
  type Entry,
  type Registration,
  presses,
  stand,
  standAt,
  update,
  withdraw,
} from "../../dev/leaf_dev/in_page/contributions.js";
import { whenApplicationRegionsPresented } from "/runtime/check-api.js";
import { LAYOUT } from "/runtime/lib/widget-events.js";
import { afterPass } from "../../dev/leaf_dev/in_page/layout_passes.js";

type Receipt = NonNullable<Entry["workflowReceipt"]>;

/** A receipt holding only the fields the margin reads; naming a field the served
 *  workflow doesn't have is still an error. */
const receipt = (fields: Partial<Receipt>) => fields as Receipt;

/** Stand `entry` alone on the element `id`, keyed `entry-<id>`. */
const contribute = (id: string, entry: Entry) =>
  stand(`entry-${id}`, id, { entries: [entry] });

/** A disclosure on `#target` whose context and title add to its name. */
export function contributeNamedControl(): void {
  contribute("target", {
    key: "target",
    symbol: "dot",
    label: "Read inline name",
    context: "Patch ready",
    title: "Reads at once",
    behavior: "disclosure",
  });
}

/** A status on `#target`, which nothing presses. */
export function contributeStatus(): void {
  contribute("target", {
    key: "target",
    symbol: "sent",
    label: "Sent",
    behavior: "status",
  });
}

/** One control of each face on the element of its name: an open disclosure, a shut
 *  one, one wearing a glyph, a disabled one, and one whose receipt the agent took in. */
export function contributeFaces(): void {
  contribute("open", {
    key: "open",
    symbol: "inbox",
    label: "Open",
    behavior: "disclosure",
    relation: { kind: "element", id: "open", expanded: true },
  });
  contribute("shut", {
    key: "shut",
    symbol: "comment",
    label: "Shut",
    behavior: "disclosure",
  });
  contribute("glyph", {
    key: "glyph",
    glyph: "🤔",
    label: "Thinking",
    behavior: "disclosure",
  });
  contribute("held", { key: "held", symbol: "check", label: "Held", disabled: true });
  contribute("delivered", {
    key: "delivered",
    symbol: "comment",
    label: "Delivered",
    behavior: "disclosure",
    workflowReceipt: receipt({
      id: "delivered",
      subject: { kind: "widget", id: "delivered" },
      state: "waiting",
      reason: null,
      taken_in: true,
    }),
  });
}

const byQuery = (selector: string) => {
  const element = document.querySelector(selector);
  if (!element) throw new Error(`nothing matches ${selector}`);
  return element;
};
/** Wait for the task to end, at whose end the margin draws what changed. */
const taskEnd = () => new Promise((resolve) => setTimeout(resolve));
/** The keys of the margin entries `scope` holds, in their order. */
const entryKeys = (scope: ParentNode, selector: string) =>
  [...scope.querySelectorAll<HTMLElement>(selector)].map(
    (node) => node.dataset["lfMarginEntryKey"],
  );

let retainedSwapped = false;
let retainedChanged = false;
let retained: Registration | null = null;

const standRetained = () => {
  retained = standAt(
    "retained",
    { target: byId("target") },
    {
      entries: [
        {
          key: "a",
          glyph: "A",
          label: retainedChanged ? "Action A now" : "Action A",
          rank: retainedSwapped ? "secondary" : "primary",
        },
        {
          key: "b",
          glyph: "B",
          label: "Action B",
          rank: retainedSwapped ? "primary" : "secondary",
        },
        { key: "c", glyph: "C", label: "Action C", rank: "secondary" },
      ],
    },
  );
};

/** On `#target`, the primary action A beside secondary actions B and C, standing under
 *  "retained". */
export function offerRetained(): void {
  retainedSwapped = false;
  retainedChanged = false;
  standRetained();
}

/** Swap A's and B's ranks, then, once the margin has drawn the swap, read the row:
 *  whether it is still `host`, whether the user is on B's control, whether its
 *  options stand open, and the keys of its direct entry and of its options. */
export async function swapRetained(host: Element): Promise<{
  sameHost: boolean;
  focused: boolean;
  open: boolean;
  direct: string | undefined;
  options: (string | undefined)[];
}> {
  retainedSwapped = true;
  standRetained();
  await taskEnd();
  const now = byQuery('[data-lf-margin-for="target"]');
  return {
    sameHost: now === host,
    focused: document.activeElement === retained?.control("b", "margin", true),
    open: now.hasAttribute("data-lf-options-open"),
    direct: entryKeys(now, "[data-lf-margin-entry-primary]")[0],
    options: entryKeys(now, ":scope > .lf-margin-options .lf-margin-entry"),
  };
}

/** Rename A to "Action A now". */
export function changeRetained(): void {
  retainedChanged = true;
  standRetained();
}

let inlineSwapped = false;
let inlineChanged = false;
let inlineTarget: Element | null = null;
let inlineWidget: Element | null = null;
let inline: Registration | null = null;
const inlineAt = () => inlineTarget;

const standInline = () => {
  if (!inlineWidget) throw new Error("no inline contribution stands");
  inline = standAt(
    "inline-kept",
    { target: inlineAt, source: inlineWidget },
    {
      entries: (inlineSwapped ? ["b", "a"] : ["a", "b"]).map((key): Entry => ({
        key,
        glyph: key.toUpperCase(),
        label:
          key === "a" && inlineChanged ? "Inline A now" : `Inline ${key.toUpperCase()}`,
      })),
    },
  );
};

/** Beside the suggestion `#sug-m` in the panel's thread, with it as their source,
 *  actions A and B, standing under "inline-kept". */
export function offerInline(): void {
  inlineWidget = byQuery(".lf-fp-view lf-suggestion#sug-m");
  inlineTarget = inlineWidget;
  inlineSwapped = false;
  inlineChanged = false;
  standInline();
}

/** Swap A and B, then, once the margin has drawn the swap, read the group: whether it
 *  is still `group`, whether A kept its node and holds the user, and the order of A
 *  and B in it. */
export async function swapInline(group: Element): Promise<{
  sameGroup: boolean;
  sameControl: boolean;
  focused: boolean;
  order: string[];
}> {
  const before = inline?.control("a", "inline", true);
  inlineSwapped = true;
  standInline();
  await taskEnd();
  const now = byQuery('.lf-fp-view [data-lf-margin-for="sug-m"]');
  const a = inline?.control("a", "inline", true);
  return {
    sameGroup: now === group,
    sameControl: a === before,
    focused: document.activeElement === a,
    order: entryKeys(now, ":scope > .lf-margin-entry").filter(
      (key): key is string => key === "a" || key === "b",
    ),
  };
}

/** Rename A to "Inline A now". */
export function changeInline(): void {
  inlineChanged = true;
  standInline();
}

/** Move the inline actions' target to the element holding the suggestion. */
export function retargetInline(): void {
  inlineTarget = inlineWidget?.parentElement ?? null;
  standInline();
}

type MoverPlace = "page" | "thread" | "elsewhere" | "carried";
let moverPlaces: Record<MoverPlace, Element> | null = null;
let moverAt: MoverPlace = "page";
let moverNext = false;
let stayKeys: readonly string[] = ["stay"];
const moverTarget = () => moverPlaces?.[moverAt] ?? null;

const standMover = () => {
  if (!moverPlaces) throw new Error("no mover stands");
  standAt(
    "mover",
    { target: moverTarget, source: moverPlaces.thread },
    {
      entries: [
        { key: "go", glyph: "G", label: "Go there" },
        ...(moverNext ? ["next"] : []).map((key): Entry => ({
          key,
          glyph: "N",
          label: "Next there",
        })),
      ],
    },
  );
};

const standStayer = () =>
  stand("stayer", "h", {
    entries: stayKeys.map((key): Entry => ({
      key,
      glyph: key[0]?.toUpperCase() ?? "",
      label: `Act ${key}`,
    })),
  });

/** "Go there", standing under "mover", with the suggestion `#sug-m` in the panel's
 *  thread as its source, whose target `moveMover` moves between the page's `#h`, the
 *  suggestion, `#insert` and a `#carried` paragraph after `#h`, which `carry` carries
 *  into the thread and back; and beside `#h` another contribution's "Act stay", under
 *  "stayer", which the row the mover leaves would otherwise put its user on. */
export function offerMovers(): void {
  const thread = byQuery(".lf-fp-view lf-suggestion#sug-m");
  let carried = document.getElementById("carried");
  if (!carried) {
    carried = document.createElement("p");
    carried.id = "carried";
    carried.textContent = "A carried target";
  }
  const home = byId("h");
  if (carried.previousElementSibling !== home) home.after(carried);
  moverPlaces = { page: home, thread, elsewhere: byId("insert"), carried };
  moverAt = "page";
  moverNext = false;
  stayKeys = ["stay"];
  standMover();
  standStayer();
}

/** Move the mover's target to `to`, putting the user on its entry `focus` names where
 *  given, as its contributor hands the user on with the update. */
export function moveMover(to: MoverPlace, focus: string | null = null): void {
  moverAt = to;
  update("mover", focus);
}

/** Carry `#carried` into the thread, after the suggestion's holder, or with `into`
 *  false back after `#h`. */
export function carry(into: boolean): void {
  if (!moverPlaces) throw new Error("no mover stands");
  const { page, thread, carried } = moverPlaces;
  if (into) thread.parentElement?.after(carried);
  else page.after(carried);
  update("mover");
}

/** Add "Next there" to the mover's entries. */
export function offerNext(): void {
  moverNext = true;
  standMover();
}

/** Whether the mover has been pressed `count` times. */
export function moverPressed(count: number): boolean {
  return presses("mover").length === count;
}

/** The stayer's entries, one for each of `keys`. */
export function keepStaying(keys: readonly string[]): void {
  stayKeys = keys;
  standStayer();
}

let asker: Registration | null = null;

/** On `#target`, one action for each of `keys`, named "Act <key>", standing under
 *  "asker". With `focus`, the update that publishes the new actions puts the user on
 *  the one it names, as a contributor that replaces the entries under the user asks for
 *  one of the new ones. */
export function ask(keys: readonly string[], focus: string | null = null): void {
  asker = standAt(
    "asker",
    { target: byId("target") },
    {
      entries: keys.map((key): Entry => ({
        key,
        glyph: key[0]?.toUpperCase() ?? "",
        label: `Act ${key}`,
      })),
    },
    { focus },
  );
}

/** Ask for the user to be put on an entry the asker doesn't hold. */
export function askForMissing(): void {
  if (!asker) throw new Error("no asker stands");
  asker.focus("missing", "move");
}

/** A frame after the page last drew, stand a new action on `#how-cap`, and read its
 *  row once the margin has presented it and before it is placed: the place it takes,
 *  whether it is seen, and its size. */
export async function offerUnplaced(): Promise<{
  place: string | null;
  visibility: string;
  width: number;
  height: number;
}> {
  await new Promise(requestAnimationFrame);
  const registration = standAt(
    "first-placement",
    { target: byId("how-cap") },
    { entries: [{ key: "act", symbol: "dot", label: "New margin action" }] },
  );
  // The annotations presenter draws the row; placement comes in a later task.
  await whenApplicationRegionsPresented(["annotations"]);
  const row = registration
    .control("act", "margin")
    ?.closest<HTMLElement>(".lf-margin-cluster");
  if (!row) throw new Error("the margin drew no row for the new action");
  const { width, height } = row.getBoundingClientRect();
  return {
    place: row.dataset["lfPlace"] ?? null,
    visibility: getComputedStyle(row).visibility,
    width,
    height,
  };
}

type Lifetime = {
  holder: Element;
  target: HTMLElement;
  anchor: Element;
  parent: ParentNode;
  registration: Registration;
  row: Element | null;
};
let lifetime: Lifetime | null = null;
const living = () => {
  if (!lifetime) throw new Error("no target lives");
  return lifetime;
};

/** On `#target-<kind>` in `#holder-<kind>`, an action "Target action <kind>", where
 *  `kind` "shadow" moves the target into a shadow root of its holder and "contents"
 *  anchors the row on the first child of a target that draws no box. */
export function offerLifetime(kind: "box" | "shadow" | "contents"): void {
  const holder = byId(`holder-${kind}`);
  const target = byId(`target-${kind}`);
  if (kind === "shadow") holder.attachShadow({ mode: "open" }).append(target);
  const anchor = kind === "contents" ? target.firstElementChild : target;
  if (!anchor?.parentNode) throw new Error(`#target-${kind} has no anchor`);
  const registration = standAt(
    `target-lifetime-${kind}`,
    { target },
    { entries: [{ key: "action", symbol: "dot", label: `Target action ${kind}` }] },
  );
  lifetime = {
    holder,
    target,
    anchor,
    parent: anchor.parentNode,
    registration,
    row: null,
  };
}

/** The row the target's action stands in, as the margin first drew it. */
const lifetimeRow = (held: Lifetime) => {
  held.row ??=
    held.registration.control("action", "margin")?.closest(".lf-margin-cluster") ??
    null;
  if (!held.row) throw new Error("the margin drew no row for the target's action");
  return held.row;
};

/** Whether the row still shows after its anchor is moved into a new box that draws
 *  none, within one task. */
export async function moveAnchorWithinTask(): Promise<boolean> {
  const held = living();
  const row = lifetimeRow(held);
  const destination = document.createElement("div");
  destination.style.display = "contents";
  held.parent.append(destination);
  held.anchor.remove();
  destination.append(held.anchor);
  held.parent = destination;
  await Promise.resolve();
  return row.checkVisibility();
}

/** Whether the row still shows after its anchor is removed. */
export async function removeAnchor(): Promise<boolean> {
  const held = living();
  held.anchor.remove();
  await Promise.resolve();
  return lifetimeRow(held).checkVisibility();
}

/** Put the anchor back, a copy of it where the target draws no box. */
export function restoreAnchor(): void {
  const held = living();
  if (held.target.style.display === "contents") {
    const copy = held.anchor.cloneNode(true);
    if (!(copy instanceof Element)) throw new Error("the anchor copied as no element");
    held.anchor = copy;
  }
  held.parent.append(held.anchor);
}

/** Whether the row still shows after its target's holder is removed. */
export async function removeHolder(): Promise<boolean> {
  const held = living();
  held.holder.remove();
  await Promise.resolve();
  return lifetimeRow(held).checkVisibility();
}

type ShadowRecord = { label: string; shell: Element; target: HTMLElement };

/** Five targets on contributions of their own, in shadow trees added to `main`: one
 *  nested in another's tree, a sibling, and two slotted into a shell's slots in the
 *  reverse of their order in it. Once the margin has drawn, read each one's control:
 *  whether its row names its target, stands in the document rather than the target's
 *  tree, and the control's shape; and the order the targets' rows stand in. Each is
 *  withdrawn and removed after. */
export async function readShadowTargets(): Promise<{
  readings: {
    ownsTarget: boolean;
    inDocument: boolean;
    itemCount: number;
    commonAction: boolean;
    width: string;
    minHeight: string;
    radius: string;
  }[];
  itemOrder: (string | null)[];
}> {
  const shadowed = (label: string): ShadowRecord => {
    const shell = document.createElement("div");
    const root = shell.attachShadow({ mode: "open" });
    const target = document.createElement("p");
    target.textContent = `${label} target`;
    root.append(target);
    return { label, shell, target };
  };
  const first = shadowed("first");
  const nested = shadowed("nested");
  first.shell.shadowRoot?.append(nested.shell);
  const second = shadowed("second");
  const slottedShell = document.createElement("div");
  slottedShell.attachShadow({ mode: "open" }).innerHTML =
    '<slot name="b"></slot><slot name="a"></slot>';
  const slotted = (label: string, slot: string): ShadowRecord => {
    const target = document.createElement("p");
    target.slot = slot;
    target.textContent = `${label} target`;
    return { label, shell: slottedShell, target };
  };
  const slotA = slotted("slot a", "a");
  const slotB = slotted("slot b", "b");
  slottedShell.append(slotA.target, slotB.target);
  byQuery("main").append(first.shell, second.shell, slottedShell);
  const records = [slotA, nested, second, slotB, first];
  const margins = new Map(
    records.map(({ label, target }) => [
      label,
      standAt(
        label,
        { target },
        { entries: [{ key: label, glyph: "!", label: `${label} controls` }] },
      ),
    ]),
  );
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const readings = [first, nested, second, slotA, slotB].map(
    ({ label, shell, target }) => {
      const control = margins.get(label)?.control(label, "margin");
      if (!control) throw new Error(`the margin drew no control for ${label}`);
      const style = getComputedStyle(control);
      return {
        // A row says the target it acts for in its name.
        ownsTarget: Boolean(
          control
            .closest(".lf-margin-cluster")
            ?.getAttribute("aria-label")
            ?.includes(target.textContent ?? ""),
        ),
        inDocument: control.getRootNode() === document,
        itemCount: shell.shadowRoot?.querySelectorAll(".lf-margin-cluster").length ?? 0,
        commonAction: control.matches(".lf-margin-entry"),
        width: style.width,
        minHeight: style.minHeight,
        radius: style.borderRadius,
      };
    },
  );
  const targets = records.map(({ target }) => target);
  const itemOrder = [
    ...document.querySelectorAll(".lf-margin-projection .lf-margin-cluster"),
  ]
    .map((item) =>
      targets.find((target) =>
        item.getAttribute("aria-label")?.includes(target.textContent ?? ""),
      ),
    )
    .filter((target) => target !== undefined)
    .map((target) => target.textContent);
  for (const { label, shell } of records) {
    withdraw(label);
    shell.remove();
  }
  return { readings, itemOrder };
}

/** On the element `id`, an action "Go", standing under its id. */
export function offerGo(id: string): void {
  stand(id, id, { entries: [{ key: "go", label: "Go", symbol: "check" }] });
}

let partMoved = false;

/** Hear the picture `picture` say its parts moved (`LAYOUT`) from here on, noting
 *  whether it said so once the part `drawn` matches stood elsewhere than at the top
 *  `was`, for `partSaidMoved`. */
export function hearPartMoved(picture: string, drawn: string, was: number): void {
  partMoved = false;
  document.addEventListener(LAYOUT, ({ target }) => {
    const part = document.querySelector(drawn);
    if (document.getElementById(picture)?.contains(target) && part)
      partMoved ||= part.getBoundingClientRect().top !== was;
  });
}

/** Whether the picture has said its parts moved, with the part moved, since
 *  `hearPartMoved`. */
export function partSaidMoved(): boolean {
  return partMoved;
}

/** As the margin's next pass ends, narrow `#box`'s content through the page's own
 *  stylesheet `#narrowing`, growing its padding while the box keeps its size. */
export function narrowAsNextPassEnds(): void {
  afterPass(() => {
    const sheet = document.getElementById("narrowing");
    if (!sheet) throw new Error("the page has no #narrowing stylesheet");
    sheet.textContent = "#box { padding-inline-start: 200px; }";
  });
}
