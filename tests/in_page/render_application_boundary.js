/* Compiled from render_application_boundary.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/test_render_application_boundary.py and its journeys namesake do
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
  watchSemantic,
} from "/runtime/check-api.js";
import { readThreads } from "/runtime/threads.js";
import { readWork, scrollerFor } from "/runtime/widget-api.js";
import { beforeLandingFrame } from "./landing.js";
import { offerMessages } from "./package_reader.js";
import { threadRow } from "./thread_reading.js";
import {
  drawingsPending,
  presentationPending,
  underWay,
} from "./widget_preparation.js";

let requestedAt                = null;

/** Before the next trip's first frame, note where the window stands and go back in
 *  history in a microtask; `backRequestedAt` says where it stood. */
export function backBeforeLanding()       {
  requestedAt = null;
  beforeLandingFrame(() => {
    requestedAt = scrollY;
    queueMicrotask(() => history.back());
  });
}

/** Where the window stood as `backBeforeLanding` went back, or null before it has. */
export function backRequestedAt()                {
  return requestedAt;
}

let moves = 0;

/** Count each move of the page's semantic reading from now (`watchSemantic`), for
 *  `standing`. */
export function countMoves()       {
  moves = 0;
  watchSemantic(() => {
    moves += 1;
  });
}

/** Where the page's application stands: its reading's phase, how often the reading
 *  has moved since `countMoves`, whether its publication has sealed, the regions it
 *  has yet to present, and whether it stands presented. */
export function standing()





  {
  const { sealed, pending } = readApplicationPresentation();
  return {
    phase: readApplication().phase,
    moves,
    sealed,
    pending: [...pending],
    presented: applicationPresented(),
  };
}

/** The work `name` (widget_preparation.ts) as the preparation the test page's
 *  `lf-local` widget `id` says it has under way as it mounts (`PAGE_WIDGET`,
 *  tests/render_cases_widgets.py, reads `__heldLocalPresentations`). */
export function prepareOnMount(id        , name        )       {
  const held          = Reflect.get(globalThis, "__heldLocalPresentations");
  const work = held instanceof Map ? held : new Map                       ();
  work.set(id, underWay(name));
  Object.assign(globalThis, { __heldLocalPresentations: work });
}

/** Whether the page has yet to present its region `region` and a drawing of each
 *  widget `ids` names. */
export function waitsOn(region        , ids          )          {
  return (
    presentationPending().includes(region) && ids.every((id) => drawingsPending(id) > 0)
  );
}

const refusal = (attempt               )                => {
  try {
    attempt();
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

/** Why `owner`'s widget would not send the action `verb` (`dispatchWidget`), in its
 *  words, or null where it sent it. */
export function actionRefusal(owner         , verb        )                {
  return refusal(() => dispatchWidget(owner, { kind: "action", verb }));
}

/** Why Leaf can't read `owner`'s widget (`readWidget`), in its words, or null where it
 *  can. */
export function readingRefusal(owner         )                {
  return refusal(() => readWidget(owner));
}

/** What `owner`'s widget's own Undo offers to take back of its action `verb`, each by
 *  the attempt or id that names it. */
export function undoTargets(owner         , verb        )           {
  return (readWidget(owner).actions[verb]?.undo ?? []).map((candidate) =>
    "attempt" in candidate && typeof candidate.attempt === "string"
      ? candidate.attempt
      : candidate.id,
  );
}

/** Take back `target` from `owner`'s widget as its own Undo does (`dispatchWidget`):
 *  the value the reading Leaf answers with gives `verb`, or null where it sent
 *  nothing. */
export function undo(owner         , target        , verb        )          {
  const sent = dispatchWidget(owner, { kind: "undo", target });
  return sent ? (sent.reading.state[verb]?.value ?? null) : null;
}

/** The id of the first work item waiting on the user that a widget asks
 *  (`readWork`). */
export function askedByWidget()         {
  const item = readWork(readAtom).user.find(({ source }) => source.kind === "widget");
  if (!item) throw new Error("no widget asks the user anything");
  return item.id;
}

let opening                                 = null;
let destination                 = null;

/** Open the reply of the thread `id`, travelling to its place where `travel`
 *  (`threadActions.open`); `replyOpened` waits for the trip. */
export function openReply(id        , travel         )       {
  const row = threadRow(id);
  if (!row) throw new Error(`the page holds no thread ${id}`);
  destination = null;
  opening = getService(ThreadActions).threadActions.open(row.key, {
    part: "reply",
    travel,
  });
}

/** Wait for the trip `openReply` started: whether it arrived anywhere. */
export async function replyOpened()                   {
  if (!opening) throw new Error("no reply is being opened");
  destination = await opening;
  return destination !== null;
}

/** Whether the focus stands on where the trip to the reply arrived, through every
 *  shadow root it reaches into. */
export function replyFocused()          {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active !== null && active === destination;
}

/** Open the thread `id` at its message `message`, both by id, as a widget's link to
 *  the message does (`threadActions.open`): whether it arrived anywhere. */
export async function openMessage(id        , message        )                   {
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
export function holdsFocusIn(scope         )          {
  return typeof holdFocus(scope) === "function";
}

/** Open the comment box on `widget`, as its own control does (`composeThread`). */
export function composeOn(widget         )          {
  return getService(ThreadActions).composeThread({
    id: widget.id,
    tag: widget.localName,
    scope: { kind: "page" },
  });
}

/** Whether two reads of the page's threads through one `get` hold the same threads. */
export function threadsHeldOnce()          {
  return readThreads(readAtom).threads === readThreads(readAtom).threads;
}

/** What the page's threads reading lets a caller keep: whether two regions' readings
 *  each hold places of their own, whether the open comment box's anchor is frozen,
 *  and the element it is anchored to. */
export function readingsHeldApart()



  {
  const first = readThreads(readAtom, document.createElement("div"));
  const second = readThreads(readAtom, document.createElement("div"));
  const { composing } = readThreads(readAtom);
  return {
    separatePlaces: first.places !== second.places,
    anchorFrozen: composing !== null && Object.isFrozen(composing.anchor),
    anchoredTo: composing?.anchor.element ?? null,
  };
}

/** Whether `editor` scrolls with, and the page reads it in, the closest ancestor that
 *  matches `region` (`scrollerFor`, `readingRegionFor`). */
export function readsWithin(editor         , region        )          {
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
export function offerMessagesOnPress(outlet         , key        )       {
  let presses = 0;
  const offer = (event               ) => {
    if (event.key !== key) return;
    presses += 1;
    if (presses === 1) outlet.replaceChildren();
    else document.removeEventListener("keydown", offer);
    void offerMessages(outlet, presses > 1);
  };
  document.addEventListener("keydown", offer);
}

let created                                                     = null;

/** On the next press of `key`, start a thread of `text` as a package's control does
 *  (`threadActions.create`); `createdKey` and `createdDelivered` follow it. */
export function startThreadOnPress(key        , text        )       {
  const start = (event               ) => {
    if (event.key !== key) return;
    document.removeEventListener("keydown", start);
    created = getService(ThreadActions).threadActions.create({ text });
  };
  document.addEventListener("keydown", start);
}

const started = () => {
  if (!created) throw new Error("no thread was started");
  return created;
};

/** The key of the thread `startThreadOnPress` started, which its message's
 *  `data-lf-attempt` names until the log admits it. */
export function createdKey()         {
  return started().key;
}

/** Wait for the delivery of the thread `startThreadOnPress` started to end. */
export async function createdDelivered()                {
  await started().delivery;
}
