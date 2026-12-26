/* What tests/e2e/browser/drafts/comment-targets.spec.ts and its journeys namesake do inside
   the page. */
import { observeQueuedWork } from "/runtime/lib/queued-work.js";
import { askCommand } from "./keyboard.js";
import { beforeLandingFrame } from "./landing.js";

let boxes: { top: number; bottom: number }[] | null = null;

/** Before the next trip's first frame, note where `#p3` and the comment box's field
 *  stand, then in a microtask run Resume (`writing.resume`), as a press of its key
 *  there would; `earlyResumeBoxes` says where they stood. */
export function resumeBeforeLanding(): void {
  boxes = null;
  beforeLandingFrame(() => {
    boxes = ["#p3", ".lf-response-control"].map((selector) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`no ${selector} on the page`);
      const { top, bottom } = element.getBoundingClientRect();
      return { top, bottom };
    });
    queueMicrotask(() => askCommand("writing.resume"));
  });
}

/** Where `#p3` and the field stood as Resume ran, or null before it has. */
export function earlyResumeBoxes(): { top: number; bottom: number }[] | null {
  return boxes;
}

const queued = new Set<object>();
let capturing = false;

/** From now until `endCapture`, note each job the page queues (lib/queued-work.ts), and
 *  keep it until it runs or is cancelled; `workWaiting` counts those still waiting. */
export function captureQueuedWork(): void {
  capturing = true;
  observeQueuedWork((phase, job) => {
    if (phase === "enqueue" && capturing) queued.add(job);
    if (phase === "finish" || phase === "cancel") queued.delete(job);
  });
}

/** Note no more of the jobs the page queues. */
export function endCapture(): void {
  capturing = false;
}

/** How many of the jobs `captureQueuedWork` noted have yet to run or be cancelled. */
export function workWaiting(): number {
  return queued.size;
}

/** Whether every job `captureQueuedWork` noted has run or been cancelled. */
export function workDone(): boolean {
  return queued.size === 0;
}
