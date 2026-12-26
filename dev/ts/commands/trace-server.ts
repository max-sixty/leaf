/** Serve a native Playwright trace without opening a desktop browser. */
import path from "node:path";
import { Console, Effect } from "effect";
import { Argument, Command, Flag } from "effect/cli";

// Playwright's own `show-trace` also opens a browser, so call only its server primitives.
// @ts-ignore Playwright publishes no types for it.
import coreBundle from "playwright-core/lib/coreBundle.js";

export default Command.make(
  "trace-server",
  {
    trace: Argument.File("trace", { mustExist: true }),
    host: Flag.String("host").pipe(Flag.withDefault("127.0.0.1")),
    port: Flag.Int("port").pipe(
      Flag.withDescription("Port to bind; 0 chooses a free one."),
      Flag.withDefault(0),
    ),
  },
  Effect.fn(function* ({ trace, host, port }) {
    const resolved = path.resolve(trace);
    const { startTraceViewerServer, traceViewerPath } = (coreBundle as any).server;
    const server: any = yield* Effect.promise(() =>
      startTraceViewerServer({
        host,
        port,
        allowedFileRoots: () => [path.dirname(resolved)],
      }),
    );
    server.installRootRedirect(
      traceViewerPath(`file?path=${encodeURIComponent(resolved)}`, {}),
    );
    yield* Console.log(server.rootUrl("human-readable"));
    return yield* Effect.never;
  }),
).pipe(
  Command.withDescription(
    "Serve TRACE and print its viewer URL; leave browser opening to the user.\n\n" +
      "Runs in the foreground until interrupted.",
  ),
);
