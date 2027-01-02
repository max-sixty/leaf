import * as rrweb from "@rrweb/record";

export { EventType, IncrementalSource } from "@rrweb/types";
export type { eventWithTime } from "@rrweb/types";
export { END, POPOVER_OPEN, STATES } from "./shared.js";

// `build/vendor.ts` adds `readClosedRoots` to rrweb's module.
const { record, readClosedRoots } = rrweb as typeof rrweb & {
  readonly readClosedRoots: (read: (host: Node) => ShadowRoot | null) => void;
};
export { record, readClosedRoots };
