/* PostMessage bridge for a Leaf page framed by an embedding host (not a live sample,
   which uses its private MessageChannel port in base/sample-port.js).

   Silent until the immediate parent opts in with `{ type: "leaf-embed", kind: "hello" }`
   from an origin matching `location.ancestorOrigins[0]` whose hostname matches this
   page's or shares loopback (`localhost`, `127.0.0.1`, `[::1]`). Never sends with `"*"`.

   The bridge carries only what can't reach the host another way. The browser sends keys
   to the focused frame alone, and a host on another origin can't read into this page,
   so Escape pressed while nothing here holds focus hands the reader back to the host
   as `return`. A fact the server already serves the host, such as this page's counts,
   stays off the bridge, so it keeps one source. A live sample hands Escape back over
   its own port instead; one channel could carry both once something else needs to
   cross. */
import { createStateAtom, type AtomRead } from "./state-atom.js";
import { inSample } from "./sample-port.js";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

type EmbedMessage = { readonly type: "leaf-embed"; readonly kind: "return" };

function trustedParentOrigin(): string | null {
  if (inSample || window.parent === window) return null;
  const parentUrl = URL.parse(location.ancestorOrigins?.[0] ?? "");
  if (!parentUrl || parentUrl.origin === "null") return null;
  const sameHost =
    parentUrl.hostname === location.hostname ||
    (LOOPBACK.has(parentUrl.hostname) && LOOPBACK.has(location.hostname));
  return sameHost ? parentUrl.origin : null;
}

const hostOrigin = createStateAtom<string | null>(null);

if (!inSample) {
  window.addEventListener("message", (event) => {
    const data = event.data;
    if (
      window.parent === window ||
      event.source !== window.parent ||
      !data ||
      data.type !== "leaf-embed" ||
      data.kind !== "hello"
    )
      return;
    const trusted = trustedParentOrigin();
    if (trusted && event.origin === trusted) hostOrigin.set(trusted);
  });
}

/** The connected embedding parent's verified origin, or null until the parent opts in
 *  with `{ type: "leaf-embed", kind: "hello" }` (or when top-level, in a live sample,
 *  or framed by a foreign host). */
export function embedParentOrigin(get?: AtomRead): string | null {
  const connected = get ? get(hostOrigin.atom) : hostOrigin.peek();
  return connected && connected === trustedParentOrigin() ? connected : null;
}

/** Posts `message` to the connected embedding parent window, if one opted in. */
export function notifyParent(message: EmbedMessage): void {
  const target = embedParentOrigin();
  if (target) window.parent.postMessage(message, target);
}
