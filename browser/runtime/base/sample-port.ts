/* A live sample's private port to the page that frames it, which the bootstrap's
   handshake connects before any module loads (bootstrap.ts): `window.lfSampleConnection`
   holds the port and the settings the host offered with it, and is undefined in a
   document no host frames.

   The document root provides `SamplePort` (document-root.js): its `messages` start the
   port as the Subscription of the page the host frames starts reading them
   (host/sample-child.js, `HostedSample`), and a transferred port holds what the host
   sent until then, in order (HTML's channel messaging), so nothing the host says is
   dropped before the page can hear it. What this document sends waits for the
   connection, in the order it was sent, since the host may not have offered the port
   yet (`sendToHost`): the page's Commands send through the service, and the owners
   outside the root's tree that tell the host something call `sendToHost`. */
import { Context, Effect, Layer, Queue, Stream } from "/vendor/effect-ui.js";
import type { ChildMessage, ParentMessage } from "./sample-protocol.js";

const connection = window.lfSampleConnection;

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
    Layer.succeed(SamplePort, {
      messages: port
        ? Stream.callback<ParentMessage>((queue) =>
            Effect.acquireRelease(
              Effect.sync(() => {
                port.onmessage = ({ data }: MessageEvent<ParentMessage>) =>
                  Queue.offerUnsafe(queue, data);
              }),
              () => Effect.sync(() => (port.onmessage = null)),
            ),
          )
        : Stream.empty,
      send: (message) => Effect.sync(() => sendToHost(message)),
    });
}
