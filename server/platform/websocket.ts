/**
 * Minimal Effect-scoped WebSocket client supporting both `ws://` loopback and
 * `unix://` Unix domain socket endpoints for Codex App Server JSON-RPC
 * (`src/leaf/agents/app_server.py`).
 *
 * Keeps `node:net` and `node:crypto` strictly inside `server/platform/`.
 * Bun's built-in `WebSocket` does not yet support Unix sockets, so `unix://`
 * runs a lean RFC 6455 client frame codec directly over `net.createConnection`
 * with unbounded message payloads (App Server completion items routinely exceed
 * 1 MiB) and automatic ping->pong replies.
 */
import { Deferred, Duration, Effect, Exit, Queue, Schema, type Scope } from "effect";
import * as crypto from "node:crypto";
import * as net from "node:net";

export class WebSocketError extends Schema.TaggedError<
  WebSocketError,
  { readonly brand: unique symbol }
>()("WebSocketError", {
  endpoint: Schema.String,
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export class WebSocketTimeoutError extends Schema.TaggedError<
  WebSocketTimeoutError,
  { readonly brand: unique symbol }
>()("WebSocketTimeoutError", {
  endpoint: Schema.String,
  message: Schema.String,
}) {}

export interface WebSocketConnection {
  readonly endpoint: string;
  readonly send: (text: string) => Effect.Effect<void, WebSocketError>;
  readonly receive: (
    timeout?: Duration.Input,
  ) => Effect.Effect<string, WebSocketError | WebSocketTimeoutError>;
  readonly close: Effect.Effect<void>;
}

type IncomingItem =
  | { readonly _tag: "message"; readonly text: string }
  | { readonly _tag: "closed"; readonly reason: string }
  | { readonly _tag: "error"; readonly message: string };

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/** Encode a single masked client-to-server RFC 6455 frame. */
const encodeClientFrame = (opcode: number, payload: Buffer): Buffer => {
  const mask = crypto.randomBytes(4);
  const len = payload.byteLength;
  let headerLen = 2 + 4;
  if (len >= 126 && len <= 0xffff) headerLen += 2;
  else if (len > 0xffff) headerLen += 8;

  const frame = Buffer.allocUnsafe(headerLen + len);
  frame[0] = 0x80 | (opcode & 0x0f);
  let offset = 2;
  if (len < 126) {
    frame[1] = 0x80 | len;
  } else if (len <= 0xffff) {
    frame[1] = 0x80 | 126;
    frame.writeUInt16BE(len, 2);
    offset = 4;
  } else {
    frame[1] = 0x80 | 127;
    frame.writeBigUInt64BE(BigInt(len), 2);
    offset = 10;
  }
  mask.copy(frame, offset);
  offset += 4;
  for (let i = 0; i < len; i++) {
    frame[offset + i] = payload[i]! ^ mask[i & 3]!;
  }
  return frame;
};

/** Decode one server-to-client RFC 6455 frame if complete, or `undefined` if incomplete. */
const tryDecodeServerFrame = (
  buf: Buffer,
):
  | {
      readonly fin: boolean;
      readonly opcode: number;
      readonly payload: Buffer;
      readonly consumed: number;
    }
  | undefined => {
  if (buf.byteLength < 2) return undefined;
  const b0 = buf[0]!;
  const b1 = buf[1]!;
  const fin = (b0 & 0x80) !== 0;
  const opcode = b0 & 0x0f;
  const masked = (b1 & 0x80) !== 0;
  let length = b1 & 0x7f;
  let offset = 2;
  if (length === 126) {
    if (buf.byteLength < 4) return undefined;
    length = buf.readUInt16BE(2);
    offset = 4;
  } else if (length === 127) {
    if (buf.byteLength < 10) return undefined;
    length = Number(buf.readBigUInt64BE(2));
    offset = 10;
  }
  const maskOffset = offset;
  if (masked) offset += 4;
  if (buf.byteLength < offset + length) return undefined;
  const rawPayload = buf.subarray(offset, offset + length);
  let payload: Buffer;
  if (masked) {
    payload = Buffer.allocUnsafe(length);
    for (let i = 0; i < length; i++) {
      payload[i] = rawPayload[i]! ^ buf[maskOffset + (i & 3)]!;
    }
  } else {
    payload = Buffer.from(rawPayload);
  }
  return { fin, opcode, payload, consumed: offset + length };
};

const connectUnixWebSocket = Effect.fn("websocket.connectUnix")(function* (
  endpoint: string,
  socketPath: string,
  openTimeout: Duration.Input,
): Effect.fn.Return<WebSocketConnection, WebSocketError, Scope.Scope> {
  const queue = yield* Queue.unbounded<IncomingItem>();
  const opened = yield* Deferred.make<void, WebSocketError>();
  const key = crypto.randomBytes(16).toString("base64");
  const expectedAccept = crypto
    .createHash("sha1")
    .update(key + WS_GUID)
    .digest("base64");

  const socket = yield* Effect.acquireRelease(
    Effect.sync(() => {
      let handshakeDone = false;
      let closed = false;
      let buffer: Buffer = Buffer.alloc(0);
      let fragmentedOpcode: number | undefined;
      let fragments: Array<Buffer> = [];

      const enqueue = (item: IncomingItem): void => {
        Queue.offerUnsafe(queue, item);
      };

      const failOpen = (message: string): void => {
        Deferred.doneUnsafe(
          opened,
          Exit.fail(new WebSocketError({ endpoint, message })),
        );
      };

      const sock = net.createConnection({ path: socketPath });

      const drainFrames = (): void => {
        while (true) {
          const decoded = tryDecodeServerFrame(buffer);
          if (decoded === undefined) break;
          buffer = buffer.subarray(decoded.consumed);

          if (decoded.opcode === 0x09) {
            // Ping -> reply with Pong carrying identical payload.
            if (!sock.destroyed) {
              sock.write(encodeClientFrame(0x0a, decoded.payload));
            }
            continue;
          }
          if (decoded.opcode === 0x0a) {
            continue;
          }
          if (decoded.opcode === 0x08) {
            closed = true;
            if (!sock.destroyed) {
              sock.write(encodeClientFrame(0x08, Buffer.alloc(0)));
              sock.end();
            }
            enqueue({ _tag: "closed", reason: "peer closed websocket" });
            return;
          }
          if (decoded.opcode === 0x00) {
            fragments.push(decoded.payload);
            if (decoded.fin && fragmentedOpcode !== undefined) {
              const combined = Buffer.concat(fragments);
              fragmentedOpcode = undefined;
              fragments = [];
              enqueue({ _tag: "message", text: combined.toString("utf8") });
            }
            continue;
          }
          if (decoded.opcode === 0x01 || decoded.opcode === 0x02) {
            if (decoded.fin) {
              enqueue({ _tag: "message", text: decoded.payload.toString("utf8") });
            } else {
              fragmentedOpcode = decoded.opcode;
              fragments = [decoded.payload];
            }
          }
        }
      };

      sock.on("connect", () => {
        const req = [
          "GET /rpc HTTP/1.1",
          "Host: localhost",
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Key: ${key}`,
          "Sec-WebSocket-Version: 13",
          "\r\n",
        ].join("\r\n");
        sock.write(req);
      });

      sock.on("data", (chunk: Buffer) => {
        buffer = buffer.byteLength === 0 ? chunk : Buffer.concat([buffer, chunk]);
        if (!handshakeDone) {
          const headerEnd = buffer.indexOf("\r\n\r\n");
          if (headerEnd === -1) return;
          const headerText = buffer.subarray(0, headerEnd).toString("latin1");
          buffer = buffer.subarray(headerEnd + 4);
          const lines = headerText.split("\r\n");
          const statusLine = lines[0] ?? "";
          if (!/^HTTP\/1\.[01]\s+101\b/.test(statusLine)) {
            sock.destroy();
            failOpen(`WebSocket handshake rejected: ${statusLine}`);
            return;
          }
          const acceptHeader = lines
            .slice(1)
            .map((line) => {
              const idx = line.indexOf(":");
              return idx === -1
                ? (["", ""] as const)
                : ([
                    line.slice(0, idx).trim().toLowerCase(),
                    line.slice(idx + 1).trim(),
                  ] as const);
            })
            .find(([name]) => name === "sec-websocket-accept")?.[1];
          if (acceptHeader !== expectedAccept) {
            sock.destroy();
            failOpen("WebSocket handshake Sec-WebSocket-Accept mismatch");
            return;
          }
          handshakeDone = true;
          Deferred.doneUnsafe(opened, Exit.void);
        }
        drainFrames();
      });

      sock.on("error", (err) => {
        if (!handshakeDone) {
          failOpen(err.message);
        } else if (!closed) {
          closed = true;
          enqueue({ _tag: "error", message: err.message });
        }
      });

      sock.on("close", () => {
        if (!handshakeDone) {
          failOpen("Unix socket closed before WebSocket handshake completed");
        } else if (!closed) {
          closed = true;
          enqueue({ _tag: "closed", reason: "connection closed" });
        }
      });

      return sock;
    }),
    (sock) =>
      Effect.sync(() => {
        if (!sock.destroyed) {
          try {
            sock.write(encodeClientFrame(0x08, Buffer.alloc(0)));
          } catch {
            // Socket already half-closed.
          }
          sock.destroy();
        }
      }),
  );

  yield* Deferred.await(opened).pipe(
    Effect.timeoutOrElse({
      duration: openTimeout,
      orElse: () =>
        Effect.fail(
          new WebSocketError({
            endpoint,
            message: `Timed out connecting to ${endpoint}`,
          }),
        ),
    }),
  );

  const send = (text: string): Effect.Effect<void, WebSocketError> =>
    Effect.try({
      try: () => {
        if (socket.destroyed) {
          throw new Error("socket is closed");
        }
        socket.write(encodeClientFrame(0x01, Buffer.from(text, "utf8")));
      },
      catch: (cause) =>
        new WebSocketError({
          endpoint,
          message: `Failed sending WebSocket frame: ${cause instanceof Error ? cause.message : String(cause)}`,
          cause,
        }),
    });

  const receive = (
    timeout?: Duration.Input,
  ): Effect.Effect<string, WebSocketError | WebSocketTimeoutError> => {
    const take = Queue.take(queue).pipe(
      Effect.flatMap((item): Effect.Effect<string, WebSocketError> => {
        if (item._tag === "message") return Effect.succeed(item.text);
        return Effect.fail(
          new WebSocketError({
            endpoint,
            message: item._tag === "closed" ? item.reason : item.message,
          }),
        );
      }),
    );
    if (timeout === undefined) return take;
    return take.pipe(
      Effect.timeoutOrElse({
        duration: timeout,
        orElse: () =>
          Effect.fail(
            new WebSocketTimeoutError({
              endpoint,
              message: `WebSocket receive timed out on ${endpoint}`,
            }),
          ),
      }),
    );
  };

  return {
    endpoint,
    send,
    receive,
    close: Effect.sync(() => {
      if (!socket.destroyed) socket.destroy();
    }),
  };
});

const connectNativeWebSocket = Effect.fn("websocket.connectNative")(function* (
  endpoint: string,
  openTimeout: Duration.Input,
): Effect.fn.Return<WebSocketConnection, WebSocketError, Scope.Scope> {
  const queue = yield* Queue.unbounded<IncomingItem>();
  const opened = yield* Deferred.make<void, WebSocketError>();

  const ws = yield* Effect.acquireRelease(
    Effect.sync(() => {
      let handshakeDone = false;
      let closed = false;
      const client = new WebSocket(endpoint);
      client.onopen = () => {
        handshakeDone = true;
        Deferred.doneUnsafe(opened, Exit.void);
      };
      client.onmessage = (event) => {
        const text =
          typeof event.data === "string"
            ? event.data
            : new TextDecoder().decode(event.data as ArrayBuffer);
        Queue.offerUnsafe(queue, { _tag: "message", text });
      };
      client.onerror = () => {
        if (!handshakeDone) {
          Deferred.doneUnsafe(
            opened,
            Exit.fail(
              new WebSocketError({
                endpoint,
                message: `WebSocket connection failed for ${endpoint}`,
              }),
            ),
          );
        } else if (!closed) {
          closed = true;
          Queue.offerUnsafe(queue, { _tag: "error", message: "WebSocket error" });
        }
      };
      client.onclose = () => {
        if (!handshakeDone) {
          Deferred.doneUnsafe(
            opened,
            Exit.fail(
              new WebSocketError({
                endpoint,
                message: `WebSocket closed before opening (${endpoint})`,
              }),
            ),
          );
        } else if (!closed) {
          closed = true;
          Queue.offerUnsafe(queue, { _tag: "closed", reason: "connection closed" });
        }
      };
      return client;
    }),
    (client) =>
      Effect.sync(() => {
        if (
          client.readyState === WebSocket.OPEN ||
          client.readyState === WebSocket.CONNECTING
        ) {
          client.close();
        }
      }),
  );

  yield* Deferred.await(opened).pipe(
    Effect.timeoutOrElse({
      duration: openTimeout,
      orElse: () =>
        Effect.fail(
          new WebSocketError({
            endpoint,
            message: `Timed out connecting to ${endpoint}`,
          }),
        ),
    }),
  );

  const send = (text: string): Effect.Effect<void, WebSocketError> =>
    Effect.try({
      try: () => {
        if (ws.readyState !== WebSocket.OPEN) {
          throw new Error("WebSocket is not open");
        }
        ws.send(text);
      },
      catch: (cause) =>
        new WebSocketError({
          endpoint,
          message: `Failed sending WebSocket frame: ${cause instanceof Error ? cause.message : String(cause)}`,
          cause,
        }),
    });

  const receive = (
    timeout?: Duration.Input,
  ): Effect.Effect<string, WebSocketError | WebSocketTimeoutError> => {
    const take = Queue.take(queue).pipe(
      Effect.flatMap((item): Effect.Effect<string, WebSocketError> => {
        if (item._tag === "message") return Effect.succeed(item.text);
        return Effect.fail(
          new WebSocketError({
            endpoint,
            message: item._tag === "closed" ? item.reason : item.message,
          }),
        );
      }),
    );
    if (timeout === undefined) return take;
    return take.pipe(
      Effect.timeoutOrElse({
        duration: timeout,
        orElse: () =>
          Effect.fail(
            new WebSocketTimeoutError({
              endpoint,
              message: `WebSocket receive timed out on ${endpoint}`,
            }),
          ),
      }),
    );
  };

  return {
    endpoint,
    send,
    receive,
    close: Effect.sync(() => {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    }),
  };
});

/**
 * Connect to a local App Server WebSocket endpoint (`unix:///path/to.sock` or
 * `ws://127.0.0.1:port/...`), closing automatically when the caller's `Scope` exits.
 */
export const connectWebSocket = (
  endpoint: string,
  options?: { readonly openTimeout?: Duration.Input | undefined },
): Effect.Effect<WebSocketConnection, WebSocketError, Scope.Scope> => {
  const openTimeout = options?.openTimeout ?? Duration.seconds(20);
  if (endpoint.startsWith("unix://")) {
    const socketPath = endpoint.slice("unix://".length);
    return connectUnixWebSocket(endpoint, socketPath, openTimeout);
  }
  return connectNativeWebSocket(endpoint, openTimeout);
};
