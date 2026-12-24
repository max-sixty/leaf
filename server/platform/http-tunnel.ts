/**
 * HTTP `CONNECT` tunnel client over `node:http` (`src/leaf/base/bridge.py`).
 *
 * Inside Claude Code's sandbox, direct connections to `127.0.0.1` are refused and
 * `claude` exports `NO_PROXY=localhost,127.0.0.1`. Standard `fetch` honors
 * `NO_PROXY` and skips `HTTP_PROXY`, failing against the loopback sandbox
 * bridge. This module explicitly opens a `CONNECT` tunnel through the given
 * proxy URL (ignoring `NO_PROXY`) and runs a streaming HTTP/1.1 `POST` over the
 * established socket via `node:http`, preserving chunked streaming and tearing
 * down the tunneled socket when its `Scope` closes.
 */
import { BunStream } from "@effect/platform-bun";
import { Effect, Schema, type Scope, Stream } from "effect";
import * as http from "node:http";
import type * as net from "node:net";

class TunnelHttpError extends Schema.TaggedError<
  TunnelHttpError,
  { readonly brand: unique symbol }
>()("TunnelHttpError", {
  message: Schema.String,
  status: Schema.optional(Schema.Int),
  cause: Schema.optional(Schema.Defect()),
}) {}

interface TunnelPostRequest {
  readonly proxyUrl: string;
  readonly targetHost: string;
  readonly targetPort: number;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
}

interface TunnelPostResponse {
  readonly status: number;
  readonly text: Effect.Effect<string, TunnelHttpError>;
  readonly stream: Stream.Stream<Uint8Array, TunnelHttpError>;
}

interface ParsedProxy {
  readonly host: string;
  readonly port: number;
  readonly proxyAuthorization?: string | undefined;
}

const parseProxyUrl = (raw: string): Effect.Effect<ParsedProxy, TunnelHttpError> =>
  Effect.suspend(() => {
    const trimmed = raw.trim();
    const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
      ? trimmed
      : `http://${trimmed}`;
    const parsed = URL.parse(withScheme);
    if (parsed === null || parsed.hostname.length === 0) {
      return Effect.fail(
        new TunnelHttpError({
          message: `Invalid HTTP proxy URL: ${raw}`,
        }),
      );
    }
    const port =
      parsed.port.length > 0
        ? Number(parsed.port)
        : parsed.protocol === "https:"
          ? 443
          : 80;
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      return Effect.fail(
        new TunnelHttpError({
          message: `Invalid HTTP proxy port in URL: ${raw}`,
        }),
      );
    }
    let proxyAuthorization: string | undefined;
    if (parsed.username.length > 0) {
      const credentials = `${decodeURIComponent(parsed.username)}:${decodeURIComponent(parsed.password)}`;
      proxyAuthorization = `Basic ${Buffer.from(credentials, "utf8").toString("base64")}`;
    }
    return Effect.succeed({
      host: parsed.hostname,
      port,
      ...(proxyAuthorization !== undefined ? { proxyAuthorization } : {}),
    });
  });

const openConnectTunnel = (
  proxy: ParsedProxy,
  targetHost: string,
  targetPort: number,
): Effect.Effect<net.Socket, TunnelHttpError, Scope.Scope> => {
  const authority = `${targetHost}:${targetPort}`;
  return Effect.acquireRelease(
    Effect.callback<net.Socket, TunnelHttpError>((resume) => {
      let settled = false;
      const finish = (effect: Effect.Effect<net.Socket, TunnelHttpError>) => {
        if (settled) return;
        settled = true;
        resume(effect);
      };

      const headers: Record<string, string> = { Host: authority };
      if (proxy.proxyAuthorization !== undefined) {
        headers["Proxy-Authorization"] = proxy.proxyAuthorization;
      }

      const connectReq = http.request({
        host: proxy.host,
        port: proxy.port,
        method: "CONNECT",
        path: authority,
        headers,
      });

      connectReq.on("connect", (res, socket, head) => {
        const status = res.statusCode ?? 0;
        if (status !== 200) {
          socket.destroy();
          const detail = res.statusMessage ? ` ${res.statusMessage}` : "";
          finish(
            Effect.fail(
              new TunnelHttpError({
                status,
                message: `Proxy refused CONNECT ${authority} (${status}${detail})`,
              }),
            ),
          );
          return;
        }
        if (head.length > 0) {
          socket.unshift(head);
        }
        finish(Effect.succeed(socket));
      });

      connectReq.on("response", (res) => {
        const status = res.statusCode ?? 0;
        res.resume();
        const detail = res.statusMessage ? ` ${res.statusMessage}` : "";
        finish(
          Effect.fail(
            new TunnelHttpError({
              status,
              message: `Proxy refused CONNECT ${authority} (${status}${detail})`,
            }),
          ),
        );
      });

      connectReq.on("error", (cause) => {
        finish(
          Effect.fail(
            new TunnelHttpError({
              message: `Could not reach HTTP proxy ${proxy.host}:${proxy.port}: ${cause.message}`,
              cause,
            }),
          ),
        );
      });

      connectReq.end();
      return Effect.sync(() => {
        if (!settled) {
          settled = true;
          connectReq.destroy();
        }
      });
    }),
    (socket) =>
      Effect.sync(() => {
        socket.destroy();
      }),
  );
};

/**
 * Send a streaming HTTP/1.1 `POST` request to `targetHost:targetPort` through
 * an explicit `CONNECT` tunnel at `proxyUrl`, ignoring `NO_PROXY`.
 */
export const postViaConnectTunnel = (
  request: TunnelPostRequest,
): Effect.Effect<TunnelPostResponse, TunnelHttpError, Scope.Scope> =>
  Effect.gen(function* () {
    const proxy = yield* parseProxyUrl(request.proxyUrl);
    const socket = yield* openConnectTunnel(
      proxy,
      request.targetHost,
      request.targetPort,
    );

    const [, incoming] = yield* Effect.acquireRelease(
      Effect.callback<
        readonly [http.ClientRequest, http.IncomingMessage],
        TunnelHttpError
      >((resume) => {
        let settled = false;
        const finish = (
          effect: Effect.Effect<
            readonly [http.ClientRequest, http.IncomingMessage],
            TunnelHttpError
          >,
        ) => {
          if (settled) return;
          settled = true;
          resume(effect);
        };

        const postReq = http.request(
          {
            host: request.targetHost,
            port: request.targetPort,
            path: request.path,
            method: "POST",
            headers: {
              ...request.headers,
              "content-length": String(request.body.byteLength),
              connection: "close",
            },
            createConnection: () => socket,
          },
          (res) => {
            finish(Effect.succeed([postReq, res] as const));
          },
        );

        postReq.on("error", (cause) => {
          finish(
            Effect.fail(
              new TunnelHttpError({
                message: `Tunneled HTTP request to ${request.targetHost}:${request.targetPort}${request.path} failed: ${cause.message}`,
                cause,
              }),
            ),
          );
        });

        postReq.write(request.body);
        postReq.end();

        return Effect.sync(() => {
          if (!settled) {
            settled = true;
            postReq.destroy();
            socket.destroy();
          }
        });
      }),
      ([postReq, res]) =>
        Effect.sync(() => {
          res.destroy();
          postReq.destroy();
          socket.destroy();
        }),
    );

    const stream: Stream.Stream<Uint8Array, TunnelHttpError> = BunStream.fromReadable({
      evaluate: () => incoming,
      onError: (cause) =>
        new TunnelHttpError({
          message: `Tunneled HTTP response stream failed: ${String(cause)}`,
          cause,
        }),
    });

    const text: Effect.Effect<string, TunnelHttpError> = stream.pipe(
      Stream.decodeText(),
      Stream.mkString,
    );

    return {
      status: incoming.statusCode ?? 0,
      text,
      stream,
    };
  });
