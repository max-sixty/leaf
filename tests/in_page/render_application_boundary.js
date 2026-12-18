/* Compiled from render_application_boundary.ts by build/typescript.mjs; edit that file. */ /* What tests/journeys/test_render_application_boundary.py does inside the page. */
import { beforeLandingFrame } from "./landing.js";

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
