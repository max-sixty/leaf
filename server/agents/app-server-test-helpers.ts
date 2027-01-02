/**
 * Shared Unix-socket JSON-RPC App Server test double for `codex-observer.test.ts`,
 * `inference.test.ts`, and `worker/server/agent.test.ts`.
 */
import { Effect, Predicate, type Scope } from "effect";

export interface MockAppServerSocket {
  readonly send: (msg: unknown) => void;
  readonly ping: () => void;
  readonly close: () => void;
}

type MockAppServerHandler = (
  msg: Readonly<Record<string, unknown>>,
  socket: MockAppServerSocket,
  connectionIndex: number,
) => void | Promise<void>;

/**
 * Start a real Unix-socket WebSocket JSON-RPC App Server (`unix://<socketPath>`)
 * tied to the caller's `Scope`.
 */
export const startMockUnixAppServer = (
  socketPath: string,
  handler: MockAppServerHandler,
  options?: { readonly onPong?: () => void },
): Effect.Effect<
  {
    readonly endpoint: string;
    readonly closeAllConnections: () => void;
    readonly stop: () => void;
  },
  never,
  Scope.Scope
> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      let nextConn = 0;
      const openSockets = new Set<Bun.ServerWebSocket<{ connIndex: number }>>();
      const server = Bun.serve<{ connIndex: number }>({
        unix: socketPath,
        fetch(req, srv) {
          const connIndex = nextConn++;
          if (srv.upgrade(req, { data: { connIndex } })) return undefined;
          return new Response("upgrade required", { status: 426 });
        },
        websocket: {
          open(ws) {
            openSockets.add(ws);
          },
          close(ws) {
            openSockets.delete(ws);
          },
          pong() {
            options?.onPong?.();
          },
          message(ws, raw) {
            const text =
              typeof raw === "string"
                ? raw
                : new TextDecoder().decode(raw as Uint8Array);
            let parsed: unknown;
            try {
              parsed = JSON.parse(text);
            } catch {
              return;
            }
            if (!Predicate.isObject(parsed) || Array.isArray(parsed)) return;
            const sock: MockAppServerSocket = {
              send: (msg) => ws.send(JSON.stringify(msg)),
              ping: () => ws.ping(),
              close: () => ws.close(),
            };
            void handler(
              parsed as Readonly<Record<string, unknown>>,
              sock,
              ws.data.connIndex,
            );
          },
        },
      });
      const closeAllConnections = () => {
        for (const ws of openSockets) ws.close();
        openSockets.clear();
      };
      return {
        endpoint: `unix://${socketPath}`,
        closeAllConnections,
        stop: () => {
          closeAllConnections();
          void server.stop(true);
        },
        stopAsync: () => {
          closeAllConnections();
          return server.stop(true);
        },
      };
    }),
    ({ stopAsync }) => Effect.promise(() => stopAsync()),
  );
