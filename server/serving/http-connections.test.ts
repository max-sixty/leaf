/**
 * Page-authored HTTPS connections stay within host grants, allowances,
 * redirect refusals, size caps, credential redaction, and live-page gates.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import { runMainCli } from "../commands/cli-test-helpers";
import { startLog } from "../storage/files";
import {
  bindConnection,
  clearConnections,
  ConnectionError,
  ConnectionHttpClient,
  fetchConnection,
  unbindConnection,
} from "./connections";
import {
  activatedPage,
  inDirectory,
  servePage,
  servePreview,
  servingLayer,
  type TestEnv,
} from "./serving-test-helpers";

const TOKEN = "CONNECTION_TEST_TOKEN";
const withToken = (env: TestEnv) => servingLayer({ ...env, [TOKEN]: "host-secret" });
const connection = "api/connections/source";

const bind = (pageDir: string, origin: string) =>
  bindConnection(pageDir, "source", origin, { credentialEnv: TOKEN });

const refusal = <A, E, R>(attempt: Effect.Effect<A, E, R>, what?: string) =>
  attempt.pipe(
    Effect.flip,
    Effect.map((error) => {
      assert.instanceOf(error, ConnectionError, what);
      return error as ConnectionError;
    }),
  );

/** In-memory `ConnectionHttpClient` recording requests without sockets or global `fetch` spies. */
const fakeUpstream = () => {
  const origin = "https://api.example.test";
  const requests: Array<{
    readonly path: string;
    readonly headers: Readonly<Record<string, string>>;
  }> = [];
  const client = HttpClient.make((request, url) => {
    requests.push({
      path: `${url.pathname}${url.search}`,
      headers: request.headers,
    });
    if (url.pathname === "/redirect") {
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(null, { status: 302, headers: { Location: "/leak" } }),
        ),
      );
    }
    return Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        new Response(
          url.pathname === "/large"
            ? "x".repeat(1024 * 1024 + 1)
            : '{"items":["hello"]}',
          {
            status: url.pathname === "/limited" ? 429 : 200,
            headers: {
              "Content-Type": "application/json",
              "X-RateLimit-Remaining": "7",
              "Set-Cookie": "must-not-forward=1",
            },
          },
        ),
      ),
    );
  });
  return { origin, requests, client };
};

describe("server/serving/connections (HTTP & CLI)", () => {
  it.live(
    "CLI grant authenticates reads, enforces allowance, and stays outside page",
    () =>
      // The server never sees the credential, which the grant captured.
      inDirectory(servingLayer, (dir, env) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const { origin, requests, client } = fakeUpstream();
          const pageDir = yield* activatedPage(dir);
          const before = yield* fs.readFile(`${pageDir}/index.html`);

          const bound = yield* runMainCli(
            [
              ...["connection", "bind", pageDir, "source", origin],
              ...["--credential-env", TOKEN, "--max-requests", "2"],
            ],
            { env: { ...env, [TOKEN]: "host-secret" } },
          );
          assert.strictEqual(bound.exitCode, 0, bound.stderr || bound.stdout);
          assert.notInclude(bound.stdout + bound.stderr, "host-secret");
          assert.deepStrictEqual(yield* fs.readFile(`${pageDir}/index.html`), before);

          for (const entry of yield* fs.readDirectory(pageDir, { recursive: true })) {
            assert.notInclude(entry, "connection");
            const file = pathService.join(pageDir, entry);
            if ((yield* fs.stat(file)).type === "File") {
              assert.notInclude(yield* fs.readFileString(file), "host-secret");
            }
          }
          const grants = `${env.XDG_STATE_HOME}/leaf/http-connections`;
          const entries = yield* fs.readDirectory(grants);
          assert.deepStrictEqual(
            entries.filter((name) => name.endsWith(".lock")),
            [],
          );
          const records = entries.filter((name) => name.endsWith(".json"));
          assert.strictEqual(records.length, 1);
          const record = `${grants}/${records[0]}`;
          assert.strictEqual((yield* fs.stat(record)).mode & 0o777, 0o600);
          assert.include(yield* fs.readFileString(record), "host-secret");

          const { post } = yield* servePage(pageDir).pipe(
            Effect.provideService(ConnectionHttpClient, client),
          );
          const read = (path: string) => post(connection, { path });
          assert.deepStrictEqual(yield* read("/items?page=2"), [
            200,
            {
              status: 200,
              headers: {
                "content-type": "application/json",
                "x-ratelimit-remaining": "7",
              },
              body: '{"items":["hello"]}',
            },
          ]);
          assert.strictEqual(requests[0]!.path, "/items?page=2");
          assert.strictEqual(
            requests[0]!.headers["authorization"],
            "Bearer host-secret",
          );
          const [status, answer] = yield* read("/limited");
          assert.deepStrictEqual([status, answer["status"]], [200, 429]);

          // Allowance of 2 is exhausted on the third call.
          assert.strictEqual((yield* read("/items"))[0], 429);
          assert.strictEqual(requests.length, 2);
          yield* unbindConnection(pageDir, "source");
          assert.strictEqual((yield* read("/items"))[0], 403);
          yield* clearConnections(pageDir);
          assert.deepStrictEqual(yield* fs.readDirectory(grants), []);
        }),
      ),
  );

  it.live(
    "refuses ungranted requests, unsafe paths, unauthenticated calls, and missing credentials",
    () =>
      inDirectory(withToken, (dir, env) =>
        Effect.gen(function* () {
          const { origin, requests, client } = fakeUpstream();
          const pageDir = yield* activatedPage(dir);
          yield* bind(pageDir, origin);
          for (const request of [
            { path: "//other.invalid/" },
            { path: "https://other.invalid/" },
            { path: "/\\other.invalid/" },
            { path: "/#fragment" },
            { path: "/\r\nInjected: value" },
            { path: "/", method: "POST" },
            { path: "/", headers: { Authorization: "mine" } },
          ]) {
            yield* refusal(
              fetchConnection(pageDir, "source", request).pipe(
                Effect.provideService(ConnectionHttpClient, client),
              ),
              JSON.stringify(request),
            );
          }
          const { post } = yield* servePage(pageDir).pipe(
            Effect.provideService(ConnectionHttpClient, client),
          );
          assert.strictEqual((yield* post(connection, { path: "/" }, true))[0], 401);

          const missing = yield* refusal(
            bind(pageDir, origin).pipe(Effect.provide(servingLayer(env))),
          );
          assert.include(missing.reason, "names is unset or empty");
          assert.deepStrictEqual(requests, []);
        }),
      ),
  );

  it.live("never follows redirects and bounds responses at 1 MiB", () =>
    inDirectory(withToken, (dir) =>
      Effect.gen(function* () {
        yield* startLog(dir);
        const { origin, requests, client } = fakeUpstream();
        yield* bind(dir, origin);
        const read = (path: string) =>
          refusal(
            fetchConnection(dir, "source", { path }).pipe(
              Effect.provideService(ConnectionHttpClient, client),
            ),
          );
        assert.include((yield* read("/redirect")).reason, "redirect");
        assert.deepStrictEqual(
          requests.map(({ path }) => path),
          ["/redirect"],
        );
        assert.include((yield* read("/large")).reason, "exceeds 1 MiB");

        // Verify the real `ConnectionHttpClient.layer` leaves `redirect: "manual"` on Bun fetch.
        const seen: Array<string> = [];
        const peer = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              fetch({ url }) {
                const { pathname } = new URL(url);
                seen.push(pathname);
                return pathname === "/redirect"
                  ? new Response(null, { status: 302, headers: { Location: "/leak" } })
                  : new Response("leaked", { status: 200 });
              },
            }),
          ),
          (server) => Effect.promise(() => server.stop(true)),
        );
        const realClient = yield* ConnectionHttpClient;
        const response = yield* realClient.get(
          `http://127.0.0.1:${peer.port}/redirect`,
        );
        assert.strictEqual(response.status, 302);
        assert.deepStrictEqual(seen, ["/redirect"]);
      }),
    ),
  );

  it.live("binds only to a bare HTTPS origin", () =>
    inDirectory(withToken, (dir) =>
      Effect.forEach(
        [
          "http://example.com",
          "https://user:secret@example.com",
          "https://example.com/path",
          "https://example.com?query",
          "https://example.com/#fragment",
          "https://example.com:bad",
        ],
        (origin) => refusal(bind(dir, origin), origin),
      ),
    ),
  );

  it.live("redacts transport failures so credentials never leak", () =>
    inDirectory(withToken, (dir) =>
      Effect.gen(function* () {
        yield* startLog(dir);
        yield* bind(dir, "https://api.example.com");
        const failingClient = HttpClient.make((request) =>
          Effect.fail(
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({
                request,
                cause: new Error("BadStatusLine: host-secret"),
              }),
            }),
          ),
        );
        const error = yield* refusal(
          fetchConnection(dir, "source", { path: "/" }).pipe(
            Effect.provideService(ConnectionHttpClient, failingClient),
          ),
        );
        assert.strictEqual(error.status, 502);
        assert.notInclude(error.reason, "host-secret");
      }),
    ),
  );

  it.live("connections are unavailable in read-only previews", () =>
    inDirectory(withToken, (dir) =>
      Effect.gen(function* () {
        const { origin, requests, client } = fakeUpstream();
        const pageDir = yield* activatedPage(dir);
        yield* bind(pageDir, origin);
        const { post } = yield* servePreview(pageDir).pipe(
          Effect.provideService(ConnectionHttpClient, client),
        );
        assert.strictEqual((yield* post(connection, { path: "/" }))[0], 403);
        assert.deepStrictEqual(requests, []);
      }),
    ),
  );
});
