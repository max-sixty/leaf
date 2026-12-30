/* What tests/e2e/browser/application-boundary/ does inside the page. */
import {
  getService,
  readAtom,
  readingRegionFor,
  ThreadActions,
} from "/runtime/check-api.js";
import { readWork, scrollerFor } from "/runtime/widget-api.js";
import { beforeLandingFrame } from "./landing.js";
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
