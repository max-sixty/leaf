/* What tests/journeys/test_render_widgets.py does inside the page. */
let release: (() => void) | null = null;
let reply: { result: unknown } | null = null;

/** A field of a message on the sample's port, if it has one. */
const field = (message: unknown, name: string): unknown =>
  typeof message === "object" && message !== null
    ? Reflect.get(message, name)
    : undefined;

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
  const send = (message: unknown, options: Sent) =>
    void Reflect.apply(post, port, [message, options]);
  port.postMessage = (message: unknown, options?: Sent) => {
    if (field(message, "method") !== "restore-current-location")
      return send(message, options);
    port.postMessage = post;
    release = () => {
      const answered = ({ data }: MessageEvent<unknown>) => {
        if (
          field(data, "type") !== undefined ||
          field(data, "id") !== field(message, "id")
        )
          return;
        port.removeEventListener("message", answered);
        reply = { result: field(data, "result") };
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
