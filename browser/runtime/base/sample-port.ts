/* A live sample's private port to the page that frames it, which the bootstrap's
   handshake connects before any module loads (bootstrap.ts): `window.lfSampleConnection`
   holds the port and the settings the host offered with it, and is undefined in a
   document no host frames.

   `hostMessages` starts the port as the document root's Subscription starts reading it
   (host/sample-child.js), and a transferred port holds what the host sent until then, in
   order (HTML's channel messaging), so nothing the host says is dropped before the page
   can hear it. Whatever tells the host something, some of it before the host has offered
   the port, calls `sendToHost`, which waits for the connection and keeps the order they
   sent in. */
import { Effect, Stream } from "/vendor/effect-ui.js";
import type { ChildMessage, ParentMessage } from "./sample-protocol.js";

const connection = window.lfSampleConnection;

/** Whether a host frames this document as a live sample. */
export const inSample = connection !== undefined;

/** Sends `message` to the host once the port is connected, after every message sent
 *  before it. Does nothing in a document no host frames. */
export function sendToHost(message: ChildMessage) {
  void connection?.then(({ port }) => port.postMessage(message));
}

/** What the host sends, in order; empty in a document no host frames. */
export const hostMessages: Stream.Stream<ParentMessage> = connection
  ? Stream.unwrap(
      Effect.map(
        Effect.promise(() => connection),
        ({ port }) =>
          Stream.fromEventListener<MessageEvent<ParentMessage>>(port, "message").pipe(
            Stream.onStart(Effect.sync(() => port.start())),
            Stream.map(({ data }) => data),
          ),
      ),
    )
  : Stream.empty;
