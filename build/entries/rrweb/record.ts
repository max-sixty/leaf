import * as rrweb from "@rrweb/record";

export {
  EventType,
  IncrementalSource,
  MouseInteractions,
  NodeType,
} from "@rrweb/types";
export type { eventWithTime, serializedNodeWithId } from "@rrweb/types";

// `build/vendor.ts` adds `readClosedRoots` to rrweb's module.
const { record, readClosedRoots } = rrweb as typeof rrweb & {
  readonly readClosedRoots: (read: (host: Node) => ShadowRoot | null) => void;
};
export { record, readClosedRoots };
