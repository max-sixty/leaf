/** What the user does on another device or tab, in words. */
import type { Arrival } from "../matrix.ts";
import { device, has } from "./on.ts";

export const DEVICE_WORDS: readonly Arrival[] = [
  {
    name: "resolves the thread there",
    from: "device",
    fits: has("thread"),
    land: (rig) => device(rig, { kind: "resolve", thread: rig.subject.thread }),
  },
];
