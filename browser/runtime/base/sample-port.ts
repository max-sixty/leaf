/* A live sample's private port to the page that frames it, which the bootstrap's
   handshake connects before any module loads (bootstrap.ts): `window.lfSampleConnection`
   holds the port and the settings the host offered with it, and is undefined in a
   document no host frames.

   The host's layer provides `SamplePort` (host/sample-child.js): its `messages` start
   the port as the document root's Subscription starts reading them
   (host/sample-child.js, `hostMessages`), and a transferred port holds what the host
   sent until then, in order (HTML's channel messaging), so nothing the host says is
   dropped before the page can hear it. What the page tells the host, some of it before
   the host has offered the port, goes through `sendToHost`, which waits for the
   connection and keeps the order it was sent in. */
import { Context, Effect, Layer, Stream } from "/vendor/effect-ui.js";
import type { ChildMessage, ParentMessage } from "./sample-protocol.js";

const connection = window.lfSampleConnection;

/** Whether a host frames this document as a live sample. */
export const inSample = connection !== undefined;

/** Sends `message` to the host once the port is connected, after every message sent
 *  before it. Does nothing in a document no host frames. */
export function sendToHost(message: ChildMessage) {
  void connection?.then(({ port }) => port.postMessage(message));
}

export class SamplePort extends Context.Service<
  SamplePort,
  {
    /** What the host sends, in order; empty in a document no host frames. */
    readonly messages: Stream.Stream<ParentMessage>;
  }
>()("leaf/SamplePort") {
  /** The service for `port`, the port the handshake connected, or for a document no
   *  host frames where it is undefined. */
  static readonly layer = (port: MessagePort | undefined) =>
    Layer.succeed(SamplePort, {
      messages: port
        ? Stream.fromEventListener<MessageEvent<ParentMessage>>(port, "message").pipe(
            Stream.onStart(Effect.sync(() => port.start())),
            Stream.map(({ data }) => data),
          )
        : Stream.empty,
    });
}
