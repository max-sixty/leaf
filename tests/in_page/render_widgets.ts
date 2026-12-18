/* What tests/journeys/test_render_widgets.py does inside the page. */
import type { ChildMessage, ParentMessage } from "/runtime/check-api.js";

let release: (() => void) | null = null;
let reply: { result: unknown } | null = null;

/** Hold the page's next request that its sample put the user back where they stood
 *  (`restore-current-location`, base/sample-protocol.ts), on the port the host
 *  publishes on the entry (`lfDocumentPort`), until `releaseRestore` sends it; once the
 *  sample answers, `restoreReply` says what. */
export function holdRestore(): void {
  const entry = document.querySelector<HTMLScriptElement>("script[data-lf-entry]");
  const port = entry?.lfDocumentPort;
  if (!port) throw new Error("the page hosts no sample port");
  const post = port.postMessage;
  release = null;
  reply = null;
  // Either form of the port's `postMessage`, sent on as it came.
  type Sent = Transferable[] | StructuredSerializeOptions | undefined;
  const send = (message: ParentMessage, options: Sent) =>
    void Reflect.apply(post, port, [message, options]);
  port.postMessage = (message: ParentMessage, options?: Sent) => {
    if (message.method !== "restore-current-location") return send(message, options);
    port.postMessage = post;
    release = () => {
      const answered = ({ data }: MessageEvent<ChildMessage>) => {
        if (data.type !== undefined || data.id !== message.id) return;
        port.removeEventListener("message", answered);
        reply = { result: data.result };
      };
      port.addEventListener("message", answered);
      send(message, options);
    };
  };
}

/** Whether `holdRestore` holds a request. */
export function holdsRestore(): boolean {
  return release !== null;
}

/** Send the request `holdRestore` held. */
export function releaseRestore(): void {
  if (!release) throw new Error("no restore is held");
  release();
}

/** What the sample answered the released request, or null before it has. */
export function restoreReply(): { result: unknown } | null {
  return reply;
}
