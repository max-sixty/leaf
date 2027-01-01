/* PostMessage bridge for a Leaf page framed by an embedding host (not a live sample,
   which uses its private MessageChannel port in base/sample-port.js).

   Silent until the immediate parent opts in with `{ type: "leaf-embed", kind: "hello" }`
   from an origin matching `location.ancestorOrigins[0]` whose hostname matches this
   page's or shares loopback (`localhost`, `127.0.0.1`, `[::1]`). Never sends with `"*"`.

   The bridge carries only what can't reach the host another way: Escape returning focus
   (`return`), focused-slice control (`focus`) for switching decisions or toggling
   full-page view without reloading the frame, and whether the host shows the frame
   (`shown`, base/frame-visibility.js). */
import { createStateAtom, type AtomRead } from "./state-atom.js";
import { hearHostShows } from "./frame-visibility.js";
import { inSample } from "./sample-port.js";

/** The names a machine has for itself. */
export const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export type EmbedMessage = { readonly type: "leaf-embed"; readonly kind: "return" };

type FocusEmbedMessage = Readonly<{
  readonly type: "leaf-embed";
  readonly kind: "focus";
  readonly target: string | null;
  readonly expanded?: boolean;
  readonly land?: boolean;
}>;

type ParentEmbedMessage =
  | { readonly type: "leaf-embed"; readonly kind: "hello" }
  | { readonly type: "leaf-embed"; readonly kind: "shown"; readonly shown: boolean }
  | FocusEmbedMessage;

const hostOrigin = createStateAtom<string | null>(null);
const parentFocus = createStateAtom<FocusEmbedMessage | null>(null);
/** Whether the host has asked for the user to be put on its target (`land`) and the page
 *  has yet to do it. The host repeats its latest directive, without `land`, at each
 *  `load` of the frame, which Chromium also fires as the host changes the frame's
 *  fragment, so the page can hear the repeat before it has started. */
export const landingOwed = createStateAtom(false);

function isParentEmbedMessage(data: unknown): data is ParentEmbedMessage {
  if (!data || typeof data !== "object") return false;
  const record = data as Record<string, unknown>;
  if (record.type !== "leaf-embed") return false;
  if (record.kind === "hello") return true;
  if (record.kind === "shown") return typeof record.shown === "boolean";
  if (record.kind === "focus") {
    return (
      (record.target === null || typeof record.target === "string") &&
      (record.expanded === undefined || typeof record.expanded === "boolean") &&
      (record.land === undefined || typeof record.land === "boolean")
    );
  }
  return false;
}

function trustedParentOrigin(): string | null {
  if (inSample || window.parent === window) return null;
  const parentUrl = URL.parse(location.ancestorOrigins?.[0] ?? "");
  if (!parentUrl || parentUrl.origin === "null") return null;
  const sameHost =
    parentUrl.hostname === location.hostname ||
    (LOOPBACK.has(parentUrl.hostname) && LOOPBACK.has(location.hostname));
  return sameHost ? parentUrl.origin : null;
}

if (!inSample) {
  window.addEventListener("message", (event) => {
    if (
      window.parent === window ||
      event.source !== window.parent ||
      !isParentEmbedMessage(event.data)
    )
      return;
    const trusted = trustedParentOrigin();
    if (!trusted || event.origin !== trusted) return;
    if (event.data.kind === "hello") {
      hostOrigin.set(trusted);
      return;
    }
    if (embedParentOrigin() !== trusted) return;
    if (event.data.kind === "shown") {
      hearHostShows(event.data.shown);
      return;
    }
    if (event.data.land) landingOwed.set(true);
    parentFocus.set({ ...event.data });
  });
}

/** The connected embedding parent's verified origin, or null until the parent opts in
 *  with `{ type: "leaf-embed", kind: "hello" }` (or when top-level, in a live sample,
 *  or framed by a foreign host). */
export function embedParentOrigin(get?: AtomRead): string | null {
  const connected = get ? get(hostOrigin.atom) : hostOrigin.peek();
  return connected && connected === trustedParentOrigin() ? connected : null;
}

/** The latest verified `focus` directive from the connected embedding parent, or null.
 *  A fresh object is written on each verified message so repeat `land` requests emit. */
export const parentFocusAtom = parentFocus.atom;

/** Posts `message` to the connected embedding parent window, if one opted in. */
export function notifyParent(message: EmbedMessage): void {
  const target = embedParentOrigin();
  if (target) window.parent.postMessage(message, target);
}
