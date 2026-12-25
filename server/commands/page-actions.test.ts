import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  ConfigProvider,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Path,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { LiveServingLayer } from "../serving-layer";
import {
  PictureBrowser,
  PictureBrowserError,
  type PictureRenderRequest,
  cmdPicture,
} from "../pages/picture";
import { pageFilesDir } from "../render/screens";
import { ExitStatusError, RefusedError } from "../platform/refusals";
import { activateSource, authoredFiles, authoredRoots } from "../records/activation";
import { type EventRecord, readEvents } from "../records/events";
import { readObservations } from "../records/observations";
import { readRenderReading } from "../records/render-reading";
import { withPageTransaction } from "../records/transaction";
import { HandoverRunner } from "../serving/services";
import { listRevisions, loadRevision } from "../source/revisions";
import { EVENTS_FILE, KERNEL_PROTOCOL, canonicalPath } from "../storage/files";
import {
  collectStreamText,
  getMainTs,
  runMainCli,
  runMainCliWithStdin,
} from "./cli-test-helpers";
import { cmdRead } from "./page-actions";

const WORKER_REGISTRY = {
  "lf-worker-task": {
    description: "Worker-updated task widget.",
    attributes: {
      properties: {
        status: { type: "string", enum: ["active", "review", "done"] },
      },
      required: ["status"],
    },
    content: "markup",
    verbs: {
      status: {
        writer: "agent",
        record: { kind: "value", attr: "status" },
      },
    },
    example: '<lf-worker-task id="ex-task" status="active">Task</lf-worker-task>',
    instructions: "Use lf-worker-task for worker-reported statuses.",
  },
};

const WORKER_WIDGET_JS = "export class LfWorkerTask extends HTMLElement {}\n";

const makePage = Effect.fnUntraced(function* (
  root: string,
  name: string,
  options?: {
    readonly html?: string;
    readonly withWorkerWidget?: boolean;
  },
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const pageDir = yield* canonicalPath(pathService.join(root, name));
  yield* fs.makeDirectory(pageDir, { recursive: true });
  yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
  yield* fs.writeFileString(
    pathService.join(pageDir, "layer.json"),
    JSON.stringify({
      format: `leaf-layer/${KERNEL_PROTOCOL}`,
      packages: ["default"],
    }) + "\n",
  );
  if (options?.withWorkerWidget) {
    yield* fs.makeDirectory(pathService.join(pageDir, "page", "widgets"), {
      recursive: true,
    });
    yield* fs.writeFileString(
      pathService.join(pageDir, "page", "registry.json"),
      JSON.stringify(WORKER_REGISTRY, null, 2) + "\n",
    );
    yield* fs.writeFileString(
      pathService.join(pageDir, "page", "widgets", "lf-worker-task.js"),
      WORKER_WIDGET_JS,
    );
  }
  if (options?.html !== undefined) {
    yield* fs.writeFileString(pathService.join(pageDir, "index.html"), options.html);
  }
  return pageDir;
});

const workerHtml = (status: string, extra = "") =>
  "<!doctype html><html><head><title>Worker Page</title></head><body><main>" +
  `<lf-worker-task id="t-parser" status="${status}"${extra}><strong>Parser</strong></lf-worker-task>` +
  '<lf-group id="g-choice" label="Which choice?">' +
  '<lf-options id="choice"><lf-option id="opt-a">Option A</lf-option></lf-options>' +
  "</lf-group>" +
  "</main></body></html>";

describe("commands/page {stamp, report, picture, _read}", () => {
  it.live(
    "lists stamp, report, and picture in page --help with RESULT schemas while keeping _read unlisted",
    () =>
      Effect.gen(function* () {
        const pageHelp = yield* runMainCli(["page", "--help"]);
        assert.strictEqual(pageHelp.exitCode, 0, pageHelp.stderr);
        assert.include(pageHelp.stdout, "stamp");
        assert.include(pageHelp.stdout, "report");
        assert.include(pageHelp.stdout, "picture");
        assert.notInclude(pageHelp.stdout, "publish");
        assert.notInclude(pageHelp.stdout, "_read");

        for (const sub of ["stamp", "report", "picture"]) {
          const help = yield* runMainCli(["page", sub, "--help"]);
          assert.strictEqual(help.exitCode, 0, help.stderr);
          assert.include(help.stdout, "RESULT");
        }
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "stamps versions, enforces refusals (including socket stdin), settles absorbed/overruled reports, and reads piped/FIFO stdin",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-stamp-cli-" });
        const stateHome = pathService.join(dir, "state");
        const env: Record<string, string | undefined> = {
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: "stamp-sess-1",
          LEAF_AGENT: "Builder",
          CODEX_THREAD_ID: undefined,
          PI_SESSION_ID: undefined,
          ANTIGRAVITY_CONVERSATION_ID: undefined,
        };

        const pageDir = yield* makePage(dir, "page", {
          html: workerHtml("active"),
          withWorkerWidget: true,
        });

        // 1. Pre-activate via `page state`, then stamp v1 without creating a second revision.
        const stateBefore = yield* runMainCli(["page", "state", pageDir], { env });
        assert.strictEqual(stateBefore.exitCode, 0, stateBefore.stderr);
        const v1Res = yield* runMainCli(
          ["page", "stamp", pageDir, "--text", "Initial version"],
          { env },
        );
        assert.strictEqual(v1Res.exitCode, 0, v1Res.stderr || v1Res.stdout);
        const v1 = JSON.parse(v1Res.stdout) as EventRecord & {
          version: number;
          revision: number;
          text: string;
          agent?: string;
          session?: string;
        };
        assert.strictEqual(v1.kind, "version");
        assert.strictEqual(v1.version, 1);
        assert.strictEqual(v1.revision, 1);
        assert.strictEqual(v1.text, "Initial version");
        assert.strictEqual(v1.agent, "Builder");
        assert.strictEqual(v1.session, "stamp-sess-1");
        assert.deepStrictEqual(listRevisions(yield* readEvents(pageDir)), [1]);

        // 2. Re-stamping the same unchanged revision is refused.
        const dup = yield* runMainCli(["page", "stamp", pageDir, "--text", "Again"], {
          env,
        });
        assert.strictEqual(dup.exitCode, 1);
        assert.include(
          JSON.parse(dup.stdout).error,
          "revision r1 is already stamped as v1",
        );

        // 3. Empty note, open non-pipe socket stdin, and missing /media/ are refused.
        const emptyNote = yield* runMainCli(["page", "stamp", pageDir], { env });
        assert.strictEqual(emptyNote.exitCode, 1);
        assert.include(JSON.parse(emptyNote.stdout).error, "empty text");

        // Open socket stdin without LEAF_STDIN_PIPED=1 refuses immediately instead of hanging.
        const mainTs = yield* getMainTs;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const socketHandle = yield* spawner.spawn(
          ChildProcess.make(
            process.execPath,
            ["--no-install", mainTs, "page", "stamp", pageDir],
            {
              env: { ...env, LEAF_STDIN_PIPED: undefined },
              extendEnv: true,
              stdin: { stream: Stream.never },
              stdout: "pipe",
              stderr: "pipe",
            },
          ),
        );
        const [sockStdout, , sockStatus] = yield* Effect.all(
          [
            collectStreamText(socketHandle.stdout),
            collectStreamText(socketHandle.stderr),
            socketHandle.exitStatus,
          ],
          { concurrency: "unbounded" },
        );
        assert.strictEqual(
          sockStatus._tag === "Exited" ? Number(sockStatus.code) : -1,
          1,
        );
        assert.include(JSON.parse(sockStdout).error, "empty text");

        const missingMedia = yield* runMainCli(
          [
            "page",
            "stamp",
            pageDir,
            "--text",
            "See ![missing](/media/0000000000000001.png)",
          ],
          { env },
        );
        assert.strictEqual(missingMedia.exitCode, 1);
        assert.include(
          JSON.parse(missingMedia.stdout).error,
          "text names media the page won't show",
        );

        // 4. Post a worker report on r1, then absorb it in r2 -> `settles` lists the report id.
        const repRes = yield* runMainCli(
          ["page", "report", pageDir, "t-parser", "status", "value=review"],
          { env },
        );
        assert.strictEqual(repRes.exitCode, 0, repRes.stderr || repRes.stdout);
        const repEvent = JSON.parse(repRes.stdout) as { id: string };

        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          workerHtml("review"),
        );
        const v2Res = yield* runMainCliWithStdin(
          ["page", "stamp", pageDir],
          "Absorbed review status",
          { env },
        );
        assert.strictEqual(v2Res.exitCode, 0, v2Res.stderr || v2Res.stdout);
        const v2 = JSON.parse(v2Res.stdout) as {
          version: number;
          revision: number;
          settles?: ReadonlyArray<string>;
        };
        assert.strictEqual(v2.version, 2);
        assert.strictEqual(v2.revision, 2);
        assert.deepStrictEqual(v2.settles, [repEvent.id]);

        // 5. Overruling a report with `overruled` also settles it.
        const rep2Res = yield* runMainCli(
          ["page", "report", pageDir, "t-parser", "status", "value=done"],
          { env },
        );
        assert.strictEqual(rep2Res.exitCode, 0, rep2Res.stderr || rep2Res.stdout);
        const rep2 = JSON.parse(rep2Res.stdout) as { id: string };
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          workerHtml("active", " overruled"),
        );
        const v3Res = yield* runMainCli(
          ["page", "stamp", pageDir, "--text", "- Fixed the chart"],
          { env },
        );
        assert.strictEqual(v3Res.exitCode, 0, v3Res.stderr || v3Res.stdout);
        const v3 = JSON.parse(v3Res.stdout) as {
          version: number;
          revision: number;
          text: string;
          settles?: ReadonlyArray<string>;
        };
        assert.strictEqual(v3.version, 3);
        assert.strictEqual(v3.text, "- Fixed the chart");
        assert.deepStrictEqual(v3.settles, [rep2.id]);

        // 6. Real shell FIFO pipe works without `LEAF_STDIN_PIPED`.
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          workerHtml("active").replace("Worker Page", "Fifo Page"),
        );
        const fifoHandle = yield* spawner.spawn(
          ChildProcess.make(
            "sh",
            [
              "-c",
              'printf "From fifo" | "$1" --no-install "$2" page stamp "$3"',
              "_",
              process.execPath,
              mainTs,
              pageDir,
            ],
            {
              env: { ...env, LEAF_STDIN_PIPED: undefined },
              extendEnv: true,
              stdin: "ignore",
              stdout: "pipe",
              stderr: "pipe",
            },
          ),
        );
        const [fifoStdout, fifoStderr, fifoStatus] = yield* Effect.all(
          [
            collectStreamText(fifoHandle.stdout),
            collectStreamText(fifoHandle.stderr),
            fifoHandle.exitStatus,
          ],
          { concurrency: "unbounded" },
        );
        assert.strictEqual(
          fifoStatus._tag === "Exited" ? Number(fifoStatus.code) : -1,
          0,
          fifoStderr || fifoStdout,
        );
        assert.strictEqual(JSON.parse(fifoStdout).text, "From fifo");
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "supports atomic --replace with stale digest refusal, broken/mid-write rollback, and directory pruning",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-replace-cli-" });
        const stateHome = pathService.join(dir, "state");
        const env: Record<string, string | undefined> = {
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: "replace-sess-1",
          LEAF_AGENT: "Builder",
          CODEX_THREAD_ID: undefined,
          PI_SESSION_ID: undefined,
          ANTIGRAVITY_CONVERSATION_ID: undefined,
        };
        const pageDir = yield* makePage(dir, "page", {
          html: workerHtml("active"),
          withWorkerWidget: true,
        });

        const stateJson = JSON.parse(
          (yield* runMainCli(["page", "state", pageDir], { env })).stdout,
        ) as { source: { digest: string } };
        const currentDigest = stateJson.source.digest;

        const candidate = pathService.join(dir, "candidate");
        yield* fs.makeDirectory(pathService.join(candidate, "page", "widgets"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(candidate, "page", "registry.json"),
          JSON.stringify(WORKER_REGISTRY, null, 2) + "\n",
        );
        yield* fs.writeFileString(
          pathService.join(candidate, "page", "widgets", "lf-worker-task.js"),
          WORKER_WIDGET_JS,
        );
        yield* fs.writeFileString(
          pathService.join(candidate, "page", "extra.js"),
          'import "./missing.js";\n',
        );
        yield* fs.writeFileString(
          pathService.join(candidate, "index.html"),
          workerHtml("done").replace(
            "</head>",
            '<script type="module" src="/page/extra.js"></script></head>',
          ),
        );

        // Stale digest refused cleanly without modifying files.
        const staleReplace = yield* runMainCli(
          [
            "page",
            "stamp",
            pageDir,
            "--replace",
            candidate,
            "0".repeat(64),
            "--text",
            "Stale",
          ],
          { env },
        );
        assert.strictEqual(staleReplace.exitCode, 1);
        assert.include(
          JSON.parse(staleReplace.stdout).error,
          "authored inputs changed",
        );

        // Broken candidate rolls back completely (leaving extra.js removed and original index.html intact).
        const roots = authoredRoots(pageDir, pathService);
        const beforeFiles = yield* authoredFiles(roots.source, roots.companions);
        const brokenReplace = yield* runMainCli(
          [
            "page",
            "stamp",
            pageDir,
            "--replace",
            candidate,
            currentDigest,
            "--text",
            "Broken candidate",
          ],
          { env },
        );
        assert.strictEqual(brokenReplace.exitCode, 1);
        assert.include(JSON.parse(brokenReplace.stdout).error, "missing.js");
        const afterRollback = yield* authoredFiles(roots.source, roots.companions);
        assert.deepStrictEqual([...afterRollback.keys()], [...beforeFiles.keys()]);
        assert.isFalse(yield* fs.exists(pathService.join(pageDir, "page", "extra.js")));

        // Fix candidate and stamp v1 cleanly with `--replace=DIR DIGEST` and `--text "-- draft"`.
        yield* fs.writeFileString(
          pathService.join(candidate, "page", "extra.js"),
          "export const ok = 1;\n",
        );
        const goodReplace = yield* runMainCli(
          [
            "page",
            "stamp",
            pageDir,
            `--replace=${candidate}`,
            currentDigest,
            "--text",
            "-- draft",
          ],
          { env },
        );
        assert.strictEqual(
          goodReplace.exitCode,
          0,
          goodReplace.stderr || goodReplace.stdout,
        );
        const v1 = JSON.parse(goodReplace.stdout) as {
          version: number;
          revision: number;
          text: string;
        };
        assert.strictEqual(v1.version, 1);
        assert.strictEqual(v1.revision, 2);
        assert.strictEqual(v1.text, "-- draft");
        assert.isTrue(yield* fs.exists(pathService.join(pageDir, "page", "extra.js")));

        // Mid-copy failure during `--replace` rolls back already-overwritten `index.html`.
        const beforeMidFailHtml = yield* fs.readFileString(
          pathService.join(pageDir, "index.html"),
        );
        const blockedDir = pathService.join(pageDir, "page", "blocked");
        yield* fs.makeDirectory(blockedDir, { recursive: true });
        yield* fs.symlink(
          pathService.join(dir, "dangling-target"),
          pathService.join(blockedDir, "link"),
        );
        const midFailCandidate = pathService.join(dir, "mid-fail-candidate");
        yield* fs.makeDirectory(pathService.join(midFailCandidate, "page", "widgets"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(midFailCandidate, "page", "registry.json"),
          JSON.stringify(WORKER_REGISTRY, null, 2) + "\n",
        );
        yield* fs.writeFileString(
          pathService.join(midFailCandidate, "page", "widgets", "lf-worker-task.js"),
          WORKER_WIDGET_JS,
        );
        yield* fs.writeFileString(
          pathService.join(midFailCandidate, "page", "blocked"),
          "cannot overwrite directory",
        );
        yield* fs.writeFileString(
          pathService.join(midFailCandidate, "index.html"),
          workerHtml("done").replace("Worker Page", "Partial Write Should Roll Back"),
        );
        const preMidFailDigest = (
          JSON.parse(
            (yield* runMainCli(["page", "state", pageDir], { env })).stdout,
          ) as { source: { digest: string } }
        ).source.digest;
        const midFailRes = yield* runMainCli(
          [
            "page",
            "stamp",
            pageDir,
            "--replace",
            midFailCandidate,
            preMidFailDigest,
            "--text",
            "Should roll back mid-write",
          ],
          { env },
        );
        assert.notStrictEqual(midFailRes.exitCode, 0);
        assert.strictEqual(
          yield* fs.readFileString(pathService.join(pageDir, "index.html")),
          beforeMidFailHtml,
        );
        yield* fs.remove(blockedDir, { recursive: true });

        // `--replace` can repair a missing `index.html` and prune nested directories dropped by the candidate.
        const nestedDir = pathService.join(pageDir, "page", "nested", "deep");
        yield* fs.makeDirectory(nestedDir, { recursive: true });
        yield* fs.writeFileString(pathService.join(nestedDir, "old.txt"), "stale");
        yield* fs.remove(pathService.join(pageDir, "index.html"));
        yield* fs.writeFileString(
          pathService.join(candidate, "index.html"),
          workerHtml("done").replace("Worker Page", "Repaired Page"),
        );
        const brokenState = JSON.parse(
          (yield* runMainCli(["page", "state", pageDir], { env })).stdout,
        ) as { source: { digest: string; error: string | null } };
        assert.isNotNull(brokenState.source.error);
        const repaired = yield* runMainCli(
          [
            "page",
            "stamp",
            pageDir,
            "--replace",
            candidate,
            brokenState.source.digest,
            "--text",
            "Repaired source",
          ],
          { env },
        );
        assert.strictEqual(repaired.exitCode, 0, repaired.stderr || repaired.stdout);
        assert.strictEqual(
          (JSON.parse(repaired.stdout) as { version: number }).version,
          2,
        );
        assert.isFalse(yield* fs.exists(pathService.join(pageDir, "page", "nested")));

        // Incomplete `--replace` or non-existent candidate exits 2.
        const badReplaceArity = yield* runMainCli(
          ["page", "stamp", pageDir, "--replace", candidate, "--text", "Missing hash"],
          { env },
        );
        assert.strictEqual(badReplaceArity.exitCode, 2);

        const missingDirReplace = yield* runMainCli(
          [
            "page",
            "stamp",
            pageDir,
            "--replace",
            pathService.join(dir, "no-such-dir"),
            currentDigest,
            "--text",
            "Nope",
          ],
          { env },
        );
        assert.strictEqual(missingDirReplace.exitCode, 2);
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "validates page report fields, widget verbs, voice stamping, and missing active revision",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-report-cli-" });
        const stateHome = pathService.join(dir, "state");
        const env: Record<string, string | undefined> = {
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: "worker-1",
          LEAF_AGENT: "Indexer",
          CODEX_THREAD_ID: undefined,
          PI_SESSION_ID: undefined,
          ANTIGRAVITY_CONVERSATION_ID: undefined,
        };

        // Page with no index.html -> refuses with no active revision.
        const emptyPage = yield* makePage(dir, "empty");
        const noRev = yield* runMainCli(
          ["page", "report", emptyPage, "t-parser", "status", "value=review"],
          { env },
        );
        assert.strictEqual(noRev.exitCode, 1);
        assert.include(JSON.parse(noRev.stdout).error, "no active revision");

        const pageDir = yield* makePage(dir, "page", {
          html: workerHtml("active"),
          withWorkerWidget: true,
        });

        // Happy path activates index.html and stamps voice + revision.
        const ok = yield* runMainCli(
          ["page", "report", pageDir, "t-parser", "status", "value=review"],
          { env },
        );
        assert.strictEqual(ok.exitCode, 0, ok.stderr || ok.stdout);
        const event = JSON.parse(ok.stdout) as {
          kind: string;
          author: string;
          agent: string;
          session: string;
          widget: string;
          verb: string;
          detail: Record<string, unknown>;
          revision: number;
        };
        assert.strictEqual(event.kind, "report");
        assert.strictEqual(event.author, "agent");
        assert.strictEqual(event.agent, "Indexer");
        assert.strictEqual(event.session, "worker-1");
        assert.strictEqual(event.widget, "t-parser");
        assert.strictEqual(event.verb, "status");
        assert.deepStrictEqual(event.detail, { value: "review" });
        assert.strictEqual(event.revision, 1);

        // Outside a harness session, `report` omits agent/session voice fields.
        const plainEnv: Record<string, string | undefined> = {
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: undefined,
          LEAF_AGENT: undefined,
          CODEX_THREAD_ID: undefined,
          PI_SESSION_ID: undefined,
          ANTIGRAVITY_CONVERSATION_ID: undefined,
        };
        const unvoiced = yield* runMainCli(
          ["page", "report", pageDir, "t-parser", "status", "value=done"],
          { env: plainEnv },
        );
        assert.strictEqual(unvoiced.exitCode, 0, unvoiced.stderr || unvoiced.stdout);
        const unvoicedEv = JSON.parse(unvoiced.stdout) as Record<string, unknown>;
        assert.isUndefined(unvoicedEv["agent"]);
        assert.isUndefined(unvoicedEv["session"]);

        // All refusal cases preserve structured findings and append nothing.
        const beforeCount = (yield* readEvents(pageDir)).length;
        for (const [args, expectedError, expectedCode] of [
          [
            ["nope", "status", "value=review"],
            "unknown report widget",
            "unknown-sender",
          ],
          [
            ["t-parser", "finish", "value=done"],
            "does not declare report verb",
            "undeclared-verb",
          ],
          [
            ["choice", "choose", "option=opt-a"],
            "'choose' is a verb the user writes; this report came from the agent",
            "foreign-verb",
          ],
          [
            ["t-parser", "status", "value=shipping"],
            "detail is invalid",
            "invalid-detail",
          ],
          [["t-parser", "status", "malformed"], "name=value", "detail-field"],
          [["t-parser", "status", "=empty-name"], "name=value", "detail-field"],
          [["t-parser", "status"], "detail is invalid", "invalid-detail"],
        ] as const) {
          const refused = yield* runMainCli(["page", "report", pageDir, ...args], {
            env,
          });
          assert.strictEqual(refused.exitCode, 1, args.join(" "));
          const payload = JSON.parse(refused.stdout) as {
            error: string;
            findings: ReadonlyArray<{ code: string }>;
          };
          assert.include(payload.error, expectedError, args.join(" "));
          assert.isTrue(
            payload.findings.some((f) => f.code === expectedCode),
            `${args.join(" ")}: expected ${expectedCode} in ${JSON.stringify(payload.findings)}`,
          );
        }
        assert.strictEqual((yield* readEvents(pageDir)).length, beforeCount);
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "validates page picture refusals, freezes snapshot through comment.seq over preview PageServer, and runs PictureBrowser",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-picture-cli-" });
        const stateHome = pathService.join(dir, "state");
        const env: Record<string, string | undefined> = { XDG_STATE_HOME: stateHome };
        const pageDir = yield* makePage(dir, "swatch", {
          html: '<!doctype html><html><head><title>Draw</title></head><body><main><div id="swatch">Area</div></main></body></html>',
        });

        const envLayer = ConfigProvider.layer(
          ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: stateHome }),
        );
        const testLayer = LiveServingLayer.pipe(Layer.provideMerge(envLayer));

        // Activate r1 and append: plain comment, drawing comment, and a later comment after the drawing.
        const { plainId, drawId, laterId } = yield* Effect.gen(function* () {
          const act = yield* activateSource(pageDir);
          assert.strictEqual(act.revision, 1);
          return yield* withPageTransaction(pageDir, {}, (tx) =>
            Effect.gen(function* () {
              const plain = (yield* tx.appendAdmitted({
                kind: "comment",
                author: "user",
                revision: 1,
                text: "Plain comment",
              })).record;
              const draw = (yield* tx.appendAdmitted({
                kind: "comment",
                author: "user",
                revision: 1,
                anchor: { element: "swatch" },
                drawing: {
                  strokes: [
                    [
                      [10, 10],
                      [50, 50],
                    ],
                  ],
                  box: [200, 100],
                  viewport: [800, 600],
                  scheme: "dark",
                },
              })).record;
              const later = (yield* tx.appendAdmitted({
                kind: "comment",
                author: "user",
                revision: 1,
                text: "Later comment after drawing",
              })).record;
              return { plainId: plain.id, drawId: draw.id, laterId: later.id };
            }),
          );
        }).pipe(Effect.provide(testLayer));

        // CLI refusal cases: missing message, non-drawing message, path-like message id, unavailable browser.
        const missing = yield* runMainCli(["page", "picture", pageDir, "nope"], {
          env,
        });
        assert.strictEqual(missing.exitCode, 1);
        assert.include(JSON.parse(missing.stdout).error, "has no message nope");

        const noDrawing = yield* runMainCli(["page", "picture", pageDir, plainId], {
          env,
        });
        assert.strictEqual(noDrawing.exitCode, 1);
        assert.include(JSON.parse(noDrawing.stdout).error, "carries no drawing");

        const traversal = yield* runMainCli(
          ["page", "picture", pageDir, "../outside"],
          { env },
        );
        assert.strictEqual(traversal.exitCode, 1);
        assert.include(JSON.parse(traversal.stdout).error, "has no message");

        // Even if a crafted log record carries a path as its id, picture refuses and never overwrites it.
        const outsidePhoto = pathService.join(dir, "keep.png");
        yield* fs.writeFileString(outsidePhoto, "original-photo");
        const craftedId = outsidePhoto.slice(0, -".png".length);
        yield* fs.writeFileString(
          pathService.join(pageDir, EVENTS_FILE),
          (yield* fs.readFileString(pathService.join(pageDir, EVENTS_FILE))) +
            JSON.stringify({
              kind: "comment",
              author: "user",
              id: craftedId,
              ts: "2026-12-01T00:00:00Z",
              revision: 1,
              attention: true,
              drawing: {
                strokes: [[[1, 1]]],
                box: [10, 10],
                viewport: [800, 600],
                scheme: "light",
              },
            }) +
            "\n",
        );
        const craftedPathRefused = yield* runMainCli(
          ["page", "picture", pageDir, craftedId],
          { env },
        );
        assert.strictEqual(craftedPathRefused.exitCode, 1);
        assert.include(JSON.parse(craftedPathRefused.stdout).error, "has no message");
        assert.strictEqual(yield* fs.readFileString(outsidePhoto), "original-photo");

        const noBrowser = yield* runMainCli(["page", "picture", pageDir, drawId], {
          env: {
            ...env,
            LEAF_BROWSER_EXECUTABLE: pathService.join(dir, "no-browser"),
          },
        });
        assert.strictEqual(noBrowser.exitCode, 1);
        assert.include(JSON.parse(noBrowser.stdout).error, "no picture:");

        // Full in-process `cmdPicture` with a real live preview server and test `PictureBrowser`.
        const seen: Array<{
          readonly req: PictureRenderRequest;
          readonly servedIds: ReadonlyArray<string>;
          readonly activeRev: number | null;
        }> = [];
        const stubBrowser = Layer.succeed(PictureBrowser, {
          renderPicture: (req) =>
            Effect.gen(function* () {
              const homeResp = yield* Effect.promise(() => fetch(req.url));
              assert.strictEqual(homeResp.status, 200);
              const setCookie = homeResp.headers.get("set-cookie");
              assert.isNotNull(setCookie);
              const cookie = setCookie!.split(";")[0]!;
              const stateUrl = new URL(
                "api/state",
                req.url.endsWith("/") ? req.url : `${req.url}/`,
              );
              const resp = yield* Effect.promise(() =>
                fetch(stateUrl.toString(), { headers: { cookie } }),
              );
              assert.strictEqual(resp.status, 200);
              const body = (yield* Effect.promise(() => resp.json())) as {
                active: { revision: number } | null;
                browser: {
                  views: Record<
                    string,
                    { thread: { threads: ReadonlyArray<{ id: string }> } }
                  >;
                } | null;
              };
              const viewThreads = body.browser?.views["1"]?.thread.threads ?? [];
              seen.push({
                req,
                servedIds: viewThreads.map((t) => t.id),
                activeRev: body.active?.revision ?? null,
              });
              const outDir = yield* pageFilesDir("pictures", req.pageDir).pipe(
                Effect.provide(testLayer.pipe(Layer.provideMerge(BunServices.layer))),
                Effect.orDie,
              );
              yield* fs.makeDirectory(outDir, { recursive: true }).pipe(Effect.orDie);
              const outPath = pathService.join(outDir, `${req.messageId}.png`);
              yield* Effect.promise(() =>
                Bun.write(outPath, new Uint8Array([0x89, 0x50, 0x4e, 0x47])),
              );
              return outPath;
            }),
        });

        const pictured = yield* cmdPicture(pageDir, drawId).pipe(
          Effect.provide(Layer.mergeAll(testLayer, stubBrowser)),
        );
        const expectedDir = yield* pageFilesDir("pictures", pageDir).pipe(
          Effect.provide(testLayer),
        );
        assert.strictEqual(
          pictured.file,
          pathService.join(expectedDir, `${drawId}.png`),
        );
        assert.isTrue(yield* fs.exists(pictured.file));
        assert.strictEqual(seen.length, 1);
        assert.deepStrictEqual(seen[0]!.req.viewport, [800, 600]);
        assert.strictEqual(seen[0]!.req.colorScheme, "dark");
        assert.strictEqual(seen[0]!.req.anchorElement, "swatch");
        assert.strictEqual(seen[0]!.activeRev, 1);
        // Frozen through comment.seq: includes drawing comment, excludes later comment!
        assert.include(seen[0]!.servedIds, drawId);
        assert.notInclude(seen[0]!.servedIds, laterId);

        // Non-no-browser refusal is prefixed with `message <id>:`.
        const failingBrowser = Layer.succeed(PictureBrowser, {
          renderPicture: () =>
            Effect.fail(
              new PictureBrowserError({
                kind: "failed",
                message: "its element #swatch does not resolve on r1 at 800x600",
              }),
            ),
        });
        const inkFail = yield* Effect.flip(
          cmdPicture(pageDir, drawId).pipe(
            Effect.provide(Layer.mergeAll(testLayer, failingBrowser)),
          ),
        );
        assert.isTrue(inkFail instanceof RefusedError);
        if (inkFail instanceof RefusedError) {
          assert.strictEqual(
            inkFail.reason,
            `message ${drawId}: its element #swatch does not resolve on r1 at 800x600`,
          );
        }
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "executes unlisted page _read via CLI and in-process HandoverRunner with idempotency and timeout",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-read-cli-" });
        const stateHome = pathService.join(dir, "state");
        const env: Record<string, string | undefined> = { XDG_STATE_HOME: stateHome };
        const pageDir = yield* makePage(dir, "page", {
          html: '<!doctype html><html><head><title>Read</title></head><body><main><p id="p1">Hello</p></main></body></html>',
        });

        // 1. CLI `leaf page _read` runs silently with exit 0 and records a `render_pass` observation.
        const cliRun = yield* runMainCli(["page", "_read", pageDir], {
          env: {
            ...env,
            LEAF_BROWSER_EXECUTABLE: pathService.join(dir, "no-browser"),
          },
        });
        assert.strictEqual(cliRun.exitCode, 0, cliRun.stderr || cliRun.stdout);
        assert.strictEqual(cliRun.stdout, "");
        const obs = yield* readObservations(pageDir, { types: ["render_pass"] });
        assert.strictEqual(obs.length, 1);
        assert.strictEqual(obs[0]!["outcome"], "unread");

        // 2. Uninitialized page refuses cleanly.
        const uninit = yield* runMainCli(
          ["page", "_read", pathService.join(dir, "missing")],
          { env },
        );
        assert.strictEqual(uninit.exitCode, 1);

        // 3. In-process `cmdRead` with a custom `HandoverRunner` appends `render` event,
        //    writes `render-reading@57`, and skips re-running on the same digest.
        let runnerCalls = 0;
        const envLayer = ConfigProvider.layer(
          ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: stateHome }),
        );
        const runnerLayer = Layer.succeed(HandoverRunner, {
          runRenderPass: () =>
            Effect.sync(() => {
              runnerCalls += 1;
              return {
                outcome: "read" as const,
                dataVersion: "0000000000000000",
                findings: [
                  {
                    code: "past-column",
                    severity: "error",
                    at: "<p id=p1>",
                    values: { by: 24 },
                    text: "at 360px wide, <p id=p1> is set 24px past the column",
                  },
                ],
                visuals: {},
                findingCodes: ["past-column"],
              };
            }),
        });
        const customLayer = Layer.merge(LiveServingLayer, runnerLayer).pipe(
          Layer.provideMerge(envLayer),
        );

        yield* cmdRead(pageDir).pipe(Effect.provide(customLayer));
        assert.strictEqual(runnerCalls, 1);
        const renderEvents = (yield* readEvents(pageDir)).filter(
          (e) => e.kind === "render",
        );
        assert.strictEqual(renderEvents.length, 1);
        assert.strictEqual(renderEvents[0]!.attention, true);
        const reading = yield* readRenderReading(pageDir).pipe(
          Effect.provide(envLayer),
        );
        assert.isNotNull(reading);
        assert.strictEqual(reading!.findings.length, 1);

        // Second `cmdRead` sees revision already read and skips runner.
        yield* cmdRead(pageDir).pipe(Effect.provide(customLayer));
        assert.strictEqual(runnerCalls, 1);

        // 4. Timeout returns ExitStatusError(142).
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          '<!doctype html><html><head><title>Read 2</title></head><body><main><p id="p1">Updated</p></main></body></html>',
        );
        const hangingRunner = Layer.succeed(HandoverRunner, {
          runRenderPass: () => Effect.never,
        });
        const hangLayer = Layer.merge(LiveServingLayer, hangingRunner).pipe(
          Layer.provideMerge(envLayer),
        );
        const timedOut = yield* Effect.flip(
          cmdRead(pageDir, { deadline: Duration.millis(25) }).pipe(
            Effect.provide(hangLayer),
          ),
        );
        assert.isTrue(timedOut instanceof ExitStatusError);
        if (timedOut instanceof ExitStatusError) {
          assert.strictEqual(timedOut.exitCode, 142);
        }
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "leaf page export requires -o/--out flag (both short and long forms) and refuses positional out path",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-export-cli-" });
        const stateHome = pathService.join(dir, "state");
        const pageDir = pathService.join(dir, "page");
        yield* fs.makeDirectory(pageDir, { recursive: true });
        yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
        yield* fs.writeFileString(
          pathService.join(pageDir, "layer.json"),
          JSON.stringify({
            format: `leaf-layer/${KERNEL_PROTOCOL}`,
            packages: ["default"],
          }) + "\n",
        );
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          '<!doctype html><html><head><title>Export CLI</title></head><body><main><p id="p1">Hello export</p></main></body></html>',
        );

        const env = { XDG_STATE_HOME: stateHome };
        const outLong = pathService.join(dir, "long.html");
        const outShort = pathService.join(dir, "short.html");

        const longRes = yield* runMainCli(
          ["page", "export", pageDir, "--draft", "--runtime", "--out", outLong],
          { env },
        );
        assert.strictEqual(longRes.exitCode, 0, longRes.stderr || longRes.stdout);
        assert.strictEqual(JSON.parse(longRes.stdout).file, outLong);
        assert.isTrue(yield* fs.exists(outLong));

        // `--runtime` outer fallback leaves body visible with JS off (no
        // `<template id="lf-source">`) and omits outer prepaint / chrome sheets / `data-eui`.
        const exportedHtml = yield* fs.readFileString(outLong);
        assert.include(exportedHtml, '<main><p id="p1">Hello export</p></main>');
        assert.notInclude(exportedHtml, '<template id="lf-source">');
        assert.notInclude(exportedHtml, "data-lf-sheets");
        assert.notInclude(exportedHtml, "data-eui=");
        assert.notInclude(exportedHtml, "data-lf-annotation-theme");
        assert.include(exportedHtml, '<noscript><p role="note">');
        assert.include(exportedHtml, '<script type="application/gzip" data-lf-export>');

        const shortRes = yield* runMainCli(
          ["page", "export", pageDir, "--draft", "--runtime", "-o", outShort],
          { env },
        );
        assert.strictEqual(shortRes.exitCode, 0, shortRes.stderr || shortRes.stdout);
        assert.strictEqual(JSON.parse(shortRes.stdout).file, outShort);
        assert.isTrue(yield* fs.exists(outShort));

        const positionalRes = yield* runMainCli(
          ["page", "export", pageDir, outShort, "--draft", "--runtime"],
          { env },
        );
        assert.strictEqual(positionalRes.exitCode, 2);

        // `leaf server run` and `leaf wait` emit refusal JSON on stdout (not stderr).
        const badServerRun = yield* runMainCli(
          ["server", "run", pathService.join(dir, "nowhere")],
          { env },
        );
        assert.strictEqual(badServerRun.exitCode, 1);
        assert.include(JSON.parse(badServerRun.stdout).error, "no page at");

        const badWait = yield* runMainCli(["wait", pathService.join(dir, "nowhere")], {
          env,
        });
        assert.strictEqual(badWait.exitCode, 1);
        assert.include(JSON.parse(badWait.stdout).error, "no page at");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "assigns versions to exact immutable revision HTML with no versions/ dir and refuses broken saves",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-stamp-immut-" });
        const env = { XDG_STATE_HOME: pathService.join(dir, "state") };
        const initialHtml =
          '<!doctype html><html lang="en"><head><title>t</title></head><body><main><section id="plan"><h2>Plan</h2></section></main></body></html>\n';
        const pageDir = yield* makePage(dir, "page", { html: initialHtml });

        const first = yield* runMainCli(
          ["page", "stamp", pageDir, "--text", "first cut"],
          { env },
        );
        assert.strictEqual(first.exitCode, 0, first.stderr || first.stdout);
        const firstNote = (yield* readEvents(pageDir)).at(-1)!;
        assert.deepStrictEqual([firstNote["version"], firstNote["revision"]], [1, 1]);
        const loaded1 = yield* loadRevision(pageDir, 1, yield* readEvents(pageDir));
        assert.strictEqual(
          yield* fs.readFileString(pathService.join(pageDir, loaded1.htmlRelPath)),
          initialHtml,
        );
        assert.isFalse(yield* fs.exists(pathService.join(pageDir, "versions")));

        const repeated = yield* runMainCli(
          ["page", "stamp", pageDir, "--text", "again"],
          { env },
        );
        assert.notStrictEqual(repeated.exitCode, 0);
        assert.include(repeated.stdout, "already stamped as v1");

        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          initialHtml.replace("</section>", ""),
        );
        const refused = yield* runMainCli(
          ["page", "stamp", pageDir, "--text", "broken"],
          { env },
        );
        assert.notStrictEqual(refused.exitCode, 0);
        assert.deepStrictEqual(listRevisions(yield* readEvents(pageDir)), [1]);
        assert.strictEqual((yield* readEvents(pageDir)).length, 1);

        const changed = initialHtml.replace(
          "<title>t</title>",
          "<title>second</title>",
        );
        yield* fs.writeFileString(pathService.join(pageDir, "index.html"), changed);
        const second = yield* runMainCli(
          ["page", "stamp", pageDir, "--text", "second cut"],
          { env },
        );
        assert.strictEqual(second.exitCode, 0, second.stderr || second.stdout);
        const events = yield* readEvents(pageDir);
        const versions = events
          .filter((e) => e.kind === "version")
          .map((e) => [e["version"], e["revision"]] as const);
        assert.deepStrictEqual(versions, [
          [1, 1],
          [2, 2],
        ]);
        const loaded2 = yield* loadRevision(pageDir, 2, events);
        assert.strictEqual(
          yield* fs.readFileString(pathService.join(pageDir, loaded2.htmlRelPath)),
          changed,
        );
        assert.isFalse(yield* fs.exists(pathService.join(pageDir, "versions")));
      }).pipe(
        Effect.scoped,
        Effect.provide(LiveServingLayer.pipe(Layer.provideMerge(BunServices.layer))),
      ),
  );
});
