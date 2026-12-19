/* What tests/browser/test_render_application_boundary.py and its journeys namesake do
   inside the page. */
import {
  applicationPresented,
  dispatchWidget,
  getService,
  holdFocus,
  readApplication,
  readApplicationPresentation,
  readAtom,
  readingRegionFor,
  readWidget,
  ThreadActions,
  watchPresentation,
  watchSemantic,
} from "/runtime/check-api.js";
import { readThreads } from "/runtime/threads.js";
import { readWork, scrollerFor } from "/runtime/widget-api.js";
import { beforeLandingFrame } from "./landing.js";
import { offerMessages } from "./package_reader.js";
import { threadRow } from "./thread_reading.js";

let requestedAt: number | null = null;

/** Before the next trip's first frame, note where the window stands and go back in
 *  history in a microtask; `backRequestedAt` says where it stood. */
export function backBeforeLanding(): void {
  requestedAt = null;
  beforeLandingFrame(() => {
    requestedAt = scrollY;
    queueMicrotask(() => history.back());
  });
}

/** Where the window stood as `backBeforeLanding` went back, or null before it has. */
export function backRequestedAt(): number | null {
  return requestedAt;
}

let moves = 0;

/** Count each move of the page's semantic reading from now (`watchSemantic`), for
 *  `standing`. */
export function countMoves(): void {
  moves = 0;
  watchSemantic(() => {
    moves += 1;
  });
}

/** Where the page's application stands: its reading's phase, how often the reading
 *  has moved since `countMoves`, whether its publication has sealed, the regions it
 *  has yet to present, and whether it stands presented. */
export function standing(): {
  phase: string;
  moves: number;
  sealed: boolean;
  pending: string[];
  presented: boolean;
} {
  const { sealed, pending } = readApplicationPresentation();
  return {
    phase: readApplication().phase,
    moves,
    sealed,
    pending: [...pending],
    presented: applicationPresented(),
  };
}

const refusal = (attempt: () => unknown): string | null => {
  try {
    attempt();
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

/** Why `owner`'s widget would not send the action `verb` (`dispatchWidget`), in its
 *  words, or null where it sent it. */
export function actionRefusal(owner: Element, verb: string): string | null {
  return refusal(() => dispatchWidget(owner, { kind: "action", verb }));
}

/** Why Leaf can't read `owner`'s widget (`readWidget`), in its words, or null where it
 *  can. */
export function readingRefusal(owner: Element): string | null {
  return refusal(() => readWidget(owner));
}

/** What `owner`'s widget's own Undo offers to take back of its action `verb`, each by
 *  the attempt or id that names it. */
export function undoTargets(owner: Element, verb: string): string[] {
  return (readWidget(owner).actions[verb]?.undo ?? []).map((candidate) =>
    "attempt" in candidate ? (candidate.attempt ?? candidate.id) : candidate.id,
  );
}

/** Take back `target` from `owner`'s widget `times` times in one task, as its own Undo
 *  does (`dispatchWidget`): for each, whether it sent anything, and the value the
 *  reading Leaf answered with gives `verb`. */
export function undo(
  owner: Element,
  target: string,
  verb: string,
  times: number,
): { sent: boolean; value: unknown }[] {
  return Array.from({ length: times }, () => {
    const sent = dispatchWidget(owner, { kind: "undo", target });
    return { sent: sent !== null, value: sent?.reading.state[verb]?.value ?? null };
  });
}

/** The id of the first work item waiting on the user that a widget asks
 *  (`readWork`). */
export function askedByWidget(): string {
  const item = readWork(readAtom).user.find(({ source }) => source.kind === "widget");
  if (!item) throw new Error("no widget asks the user anything");
  return item.id;
}

let opening: Promise<Element | null> | null = null;
let destination: Element | null = null;

/** Open the reply of the thread `id`, travelling to its place where `travel`
 *  (`threadActions.open`); `replyOpened` waits for the trip. */
export function openReply(id: string, travel: boolean): void {
  const row = threadRow(id);
  if (!row) throw new Error(`the page holds no thread ${id}`);
  destination = null;
  opening = getService(ThreadActions).threadActions.open(row.key, {
    part: "reply",
    travel,
  });
}

/** Wait for the trip `openReply` started: whether it arrived anywhere. */
export async function replyOpened(): Promise<boolean> {
  if (!opening) throw new Error("no reply is being opened");
  destination = await opening;
  return destination !== null;
}

/** Whether the focus stands on where the trip to the reply arrived, through every
 *  shadow root it reaches into. */
export function replyFocused(): boolean {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active !== null && active === destination;
}

/** Open the thread `id` at its message `message`, both by id, as a widget's link to
 *  the message does (`threadActions.open`): whether it arrived anywhere. */
export async function openMessage(id: string, message: string): Promise<boolean> {
  const thread = readThreads(readAtom).threads.find((one) => one.id === id);
  const key = thread?.msgs.find((one) => one.id === message)?.key;
  if (!thread || !key) throw new Error(`the page holds no message ${message} in ${id}`);
  return (
    (await getService(ThreadActions).threadActions.open(thread.key, {
      message: key,
    })) !== null
  );
}

/** Whether Leaf holds the focus within `scope` across a change to it (`holdFocus`),
 *  handing back the call that restores it. */
export function holdsFocusIn(scope: Element): boolean {
  return typeof holdFocus(scope) === "function";
}

/** Replace the keyed row of `list`'s shadow tree and the editor slotted into it with
 *  copies, as a widget redrawing both does, holding the focus across them by the rows'
 *  `data-row` key (`holdFocus`). Returns whether the hold put the focus back. */
export function replaceSlottedEditor(list: Element): boolean | PromiseLike<boolean> {
  const scope = list.shadowRoot?.querySelector("section");
  const row = scope?.querySelector("[data-row]");
  const editor = list.querySelector("input[slot=editor]");
  if (!scope || !(row instanceof HTMLElement) || !(editor instanceof HTMLInputElement))
    throw new Error(`${list.id} holds no keyed row with a slotted editor`);
  const restore = holdFocus(scope, { key: "data-row" });
  if (!restore) throw new Error(`nothing in ${list.id} holds the focus`);
  const nextRow = row.cloneNode(true);
  const nextEditor = editor.cloneNode(true);
  if (!(nextEditor instanceof HTMLInputElement))
    throw new Error("an input copies as one");
  nextRow.dataset.revision = "2";
  nextEditor.placeholder = "Updated draft";
  nextEditor.value = editor.value;
  row.replaceWith(nextRow);
  editor.replaceWith(nextEditor);
  return restore();
}

/** Open the comment box on `widget`, as its own control does (`composeThread`). */
export function composeOn(widget: Element): boolean {
  return getService(ThreadActions).composeThread({
    id: widget.id,
    tag: widget.localName,
    scope: { kind: "page" },
  });
}

/** Whether two reads of the page's threads through one `get` hold the same threads. */
export function threadsHeldOnce(): boolean {
  return readThreads(readAtom).threads === readThreads(readAtom).threads;
}

/** What the page's threads reading lets a caller keep: whether two regions that hold
 *  no thread each read empty places of their own, whether the open comment box's
 *  anchor is frozen, and the element it is anchored to. */
export function readingsHeldApart(): {
  emptyPlacesApart: boolean;
  anchorFrozen: boolean;
  anchoredTo: string | null;
} {
  const first = readThreads(readAtom, document.createElement("div"));
  const second = readThreads(readAtom, document.createElement("div"));
  const { composing } = readThreads(readAtom);
  return {
    emptyPlacesApart:
      first.places !== second.places && !first.places.size && !second.places.size,
    anchorFrozen: composing !== null && Object.isFrozen(composing.anchor),
    anchoredTo: composing?.anchor.element ?? null,
  };
}

/** Whether `editor` scrolls with, and the page reads it in, the closest ancestor that
 *  matches `region` (`scrollerFor`, `readingRegionFor`). */
export function readsWithin(editor: Element, region: string): boolean {
  const reader = editor.closest(region);
  return (
    reader !== null &&
    scrollerFor(editor) === reader &&
    readingRegionFor(editor)?.body === reader
  );
}

/** On each of the next presses of `key`, offer the threads' messages as parts in
 *  `outlet` (package_reader.ts, `offerMessages`): the first press emptying `outlet`
 *  and offering them in order, the second reversing them. */
export function offerMessagesOnPress(outlet: Element, key: string): void {
  let presses = 0;
  const offer = (event: KeyboardEvent) => {
    if (event.key !== key) return;
    presses += 1;
    if (presses === 1) outlet.replaceChildren();
    else document.removeEventListener("keydown", offer);
    void offerMessages(outlet, presses > 1);
  };
  document.addEventListener("keydown", offer);
}

let created: string | null = null;

/** On the next press of `key`, start a thread of `text` as a package's control does
 *  (`threadActions.create`), which `createdKey` names. */
export function startThreadOnPress(key: string, text: string): void {
  const start = (event: KeyboardEvent) => {
    if (event.key !== key) return;
    document.removeEventListener("keydown", start);
    created = getService(ThreadActions).threadActions.create({ text })?.key ?? null;
  };
  document.addEventListener("keydown", start);
}

/** The key of the thread `startThreadOnPress` started, which its message's
 *  `data-lf-attempt` names until the log admits it. */
export function createdKey(): string {
  if (!created) throw new Error("no thread was started");
  return created;
}

let presentedWithout: string[] = [];

/** Watch each pass that presents the page for the message `id`, which the reading holds
 *  but `reader`, a package's reader, hasn't drawn, with the widget `widget` its words
 *  hold rendered (`presentedBeforeParts`). */
export function watchPresentedParts(reader: Element, id: string, widget: string): void {
  presentedWithout = [];
  watchPresentation(() => {
    const held = readThreads(readAtom).threads.some((thread) => thread.id === id);
    const drawn = reader.querySelector(
      `[data-lf-event="${id}"] #${widget}[data-lf-rendered]`,
    );
    if (held && !drawn) presentedWithout.push(id);
  });
}

/** The messages a pass presented the page without, since `watchPresentedParts`. */
export function presentedBeforeParts(): string[] {
  return presentedWithout;
}
