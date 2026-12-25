/**
 * Scoped WebSocket client over `ws://`, `wss://`, and `unix://` (`ws+unix://`)
 * built directly on Effect's `Socket.makeWebSocket` and Bun's native WebSocket.
 */
import { type Duration, Effect, Option, Schema, type Scope } from "effect";
import { Socket } from "effect/socket";

const textDecoder = new TextDecoder();

export class WebSocketError extends Schema.TaggedError<
  WebSocketError,
  { readonly brand: unique symbol }
>()("WebSocketError", {
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason;
  }
}

export class WebSocketTimeoutError extends Schema.TaggedError<
  WebSocketTimeoutError,
  { readonly brand: unique symbol }
>()("WebSocketTimeoutError", {
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason;
  }
}

export interface WebSocketConnection {
  readonly send: (text: string) => Effect.Effect<void, WebSocketError>;
  readonly receive: (
    timeout?: Duration.Input,
  ) => Effect.Effect<string, WebSocketError | WebSocketTimeoutError>;
}

const toWebSocketUrl = (endpoint: string): string =>
  endpoint.startsWith("unix://")
    ? `ws+unix://${endpoint.slice("unix://".length)}`
    : endpoint;

const socketErrorMessage = (err: Socket.SocketError): string =>
  err.message || String(err.reason);

/**
 * Connect to a `ws://`, `wss://`, or `unix://` WebSocket endpoint inside the
 * caller's `Scope`. Closing the scope closes the underlying WebSocket cleanly.
 */
export const connectWebSocket = (
  endpoint: string,
  options?: { readonly openTimeout?: Duration.Input | undefined },
): Effect.Effect<WebSocketConnection, WebSocketError, Scope.Scope> =>
  Effect.gen(function* () {
    const url = toWebSocketUrl(endpoint);
    const socket = yield* Socket.makeWebSocket(url, {
      ...(options?.openTimeout !== undefined
        ? { openTimeout: options.openTimeout }
        : {}),
    });
    const writer = yield* socket.writer;
    const reader = yield* socket.reader.pipe(
      Effect.mapError((err) => new WebSocketError({ reason: socketErrorMessage(err) })),
    );

    const buffered: Array<string> = [];

    const send: WebSocketConnection["send"] = (text) =>
      writer
        .write(text)
        .pipe(
          Effect.mapError(
            (err) => new WebSocketError({ reason: socketErrorMessage(err) }),
          ),
        );

    const nextMessage: Effect.Effect<string, WebSocketError> = Effect.suspend(() => {
      if (buffered.length > 0) {
        return Effect.succeed(buffered.shift()!);
      }
      return reader.pull.pipe(
        Effect.mapError(
          (err) => new WebSocketError({ reason: socketErrorMessage(err) }),
        ),
        Effect.map((batch) => {
          for (const frame of batch) {
            buffered.push(
              typeof frame === "string" ? frame : textDecoder.decode(frame),
            );
          }
          return buffered.shift()!;
        }),
      );
    });

    const receive: WebSocketConnection["receive"] = (timeout) =>
      timeout === undefined
        ? nextMessage
        : nextMessage.pipe(
            Effect.timeoutOption(timeout),
            Effect.flatMap(
              Option.match({
                onNone: () =>
                  Effect.fail(
                    new WebSocketTimeoutError({
                      reason: "timed out waiting for WebSocket message",
                    }),
                  ),
                onSome: Effect.succeed,
              }),
            ),
          );

    return { send, receive };
  }).pipe(Effect.provide(Socket.layerWebSocketConstructorGlobal));
