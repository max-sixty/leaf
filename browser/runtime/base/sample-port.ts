/* A live sample's private port to the page that frames it, which the bootstrap's
   handshake connects before any module loads (bootstrap.ts): `window.lfSampleConnection`
   holds the port and the settings the host offered with it, and is undefined in a
   document no host frames.

   The host's layer provides `SamplePort` (host/sample-child.js): its `messages` start
   the port as the document root's Subscription starts reading them
   (host/sample-child.js, `hostMessages`), and a transferred port holds what the host
   sent until then, in order (HTML's channel messaging), so nothing the host says is
   dropped before the page can hear it. The page's Commands send through the service,
   on the same port. The owners outside the root's tree that tell the host something,
   some of them before the host has offered the port, call `sendToHost`, which waits
   for the connection and keeps the order they sent in. */
import { Context, Effect, Layer, Stream } from "/vendor/effect-ui.js";
import type { ChildMessage, ParentMessage } from "./sample-protocol.js";

const connection =
  typeof window !== "undefined" ? window.lfSampleConnection : undefined;

/** Whether a host frames this document as a live sample. */
export const inSample = connection !== undefined;

/** Sends `message` to the host once the port is connected, after every message sent
 *  before it. Does nothing in a document no host frames. */
export function sendToHost(message: ChildMessage) {
  void connection?.then(({ port }) => port.postMessage(message));
}

export type SamplePortService = Readonly<{
  /** What the host sends, in order; empty in a document no host frames. */
  messages: Stream.Stream<ParentMessage>;
  send: (message: ChildMessage) => Effect.Effect<void>;
}>;

export class SamplePort extends Context.Service<SamplePort, SamplePortService>()(
  "leaf/SamplePort",
) {
  /** The service for `port`, the port the handshake connected, or for a document no
   *  host frames where it is undefined. */
  static readonly layer = (port: MessagePort | undefined) =>
    Layer.succeed(
      SamplePort,
      port
        ? {
            messages: Stream.fromEventListener<MessageEvent<ParentMessage>>(
              port,
              "message",
            ).pipe(
              Stream.onStart(Effect.sync(() => port.start())),
              Stream.map(({ data }) => data),
            ),
            send: (message) => Effect.sync(() => port.postMessage(message)),
          }
        : { messages: Stream.empty, send: () => Effect.void },
    );
}
