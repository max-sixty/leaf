/* PostMessage bridge for a Leaf page framed by an embedding host (not a live sample,
   which uses its private MessageChannel port in base/sample-port.js).

   Sends only to an immediate parent origin from `location.ancestorOrigins[0]` whose
   hostname matches this page's or shares loopback (`localhost`, `127.0.0.1`, `[::1]`).
   Never sends with `"*"`. */
import { inSample } from "./sample-port.js";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

type EmbedMessage =
  | { readonly type: "leaf-embed"; readonly kind: "return" }
  | {
      readonly type: "leaf-embed";
      readonly kind: "on-me";
      readonly reason: "empty" | "boundary";
      readonly dir: 1 | -1;
    };

/** The immediate embedding parent's origin, or null when top-level, in a live sample,
 *  or framed by an opaque or foreign host. */
export function embedParentOrigin(): string | null {
  if (inSample) return null;
  const parentUrl = URL.parse(location.ancestorOrigins?.[0] ?? "");
  if (!parentUrl || parentUrl.origin === "null") return null;
  const sameHost =
    parentUrl.hostname === location.hostname ||
    (LOOPBACK.has(parentUrl.hostname) && LOOPBACK.has(location.hostname));
  return sameHost ? parentUrl.origin : null;
}

/** Posts `message` to the embedding parent window when its origin is trusted. */
export function notifyParent(message: EmbedMessage): void {
  const target = embedParentOrigin();
  if (target) window.parent.postMessage(message, target);
}
