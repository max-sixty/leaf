/**
 * Explicit local-file grants, lossless saves, path-lock serialization,
 * bound-file data sources, and authenticated HTTP door contracts
 * (`server/source/file-bindings.ts`, `server/serving/routes.ts`).
 */
import { assert, describe, it } from "@effect/vitest";
import {
  DateTime,
  Deferred,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Result,
  Schema,
  type Scope,
} from "effect";
import { Workspace } from "../agents/test-helpers";
import { runMainCli } from "../commands/cli-test-helpers";
import { cmdPageState, type WholePageState } from "../commands/page-state";
import { capturePageSnapshot } from "../pages/snapshot";
import { cmdInit } from "../pages/vendoring";
import { FileLock } from "../platform/file-lock";
import { fileCtimeMs } from "../platform/fs-ops";
import { activateSource } from "../records/activation";
import { readEvents } from "../records/events";
import { cmdDataClear, cmdDataSet } from "../records/page-data";
import { cmdStamp } from "../records/stamping";
import { unleasedPageFingerprintMeta } from "../serving/page-inputs";
import {
  openPageApp,
  type PageAppHandle,
  servingWorkspaceLayer,
} from "../serving/serving-test-helpers";
import {
  FILE_BINDINGS_FILE,
  canonicalPath,
  fileStamp,
  startLog,
} from "../storage/files";
import { sha256Hex, stateHomeRoot } from "../storage/state-home";
import { readData, sourceReading, writeData } from "./data";
import {
  FILE_BINDINGS_RECORD,
  FileBindingError,
  MAX_EDITED_BYTES,
  SaveFilePayloadSchema,
  StaleFileError,
  bindFile,
  boundPaths,
  copyBoundFiles,
  grantedFiles,
  hostBindingsPath,
  labels,
  linkedFile,
  namedBindings,
  observedFile,
  readShown,
  readFile,
  saveFile,
  unbindFile,
} from "./file-bindings";
import { parseSourceDocument } from "./html";
import { readPageCandidate } from "./layer";
import { latestRevision, loadRevision } from "./revisions";

const utf8Encoder = new TextEncoder();

const PAGE_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>File Bindings Test</title></head>
<body><main><section id="plan"><h2>Plan</h2><p id="p1">Hello.</p></section></main></body>
</html>
`;

const FileBindingsWorkspaceLayer = servingWorkspaceLayer({
  prefix: "leaf-file-",
});

const readText = (res: Response) => Effect.promise(() => res.text());
const readJson = <A>(res: Response) => Effect.promise(() => res.json() as Promise<A>);
const refused = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((err) => assert.isTrue(err instanceof FileBindingError)),
  );

const makeWorkspacePage = Effect.fnUntraced(function* (options?: {
  readonly html?: string;
  readonly init?: boolean;
}) {
  const { at, dir: root, fs, path: pathService } = yield* Workspace;
  const pageDir = at("page");
  if (options?.init === false) {
    yield* fs.makeDirectory(pageDir, { recursive: true });
  } else {
    yield* cmdInit(pageDir, { selected: [] });
    yield* fs.writeFileString(
      pathService.join(pageDir, "index.html"),
      options?.html ?? PAGE_HTML,
    );
  }
  return { fs, pathService, root, pageDir: yield* canonicalPath(pageDir) };
});

interface AskOptions {
  readonly method?: string;
  readonly body?: string;
  readonly headers?: Record<string, string>;
  readonly auth?: boolean;
}

interface AppContext {
  readonly origin: string;
  readonly pageRoot: string;
  readonly token: string;
  readonly ask: (path: string, options?: AskOptions) => Effect.Effect<Response>;
  readonly askJson: <T>(path: string, options?: AskOptions) => Effect.Effect<T>;
}

const withPageApp = <A, E, R, SE, SR>(
  appEffect: Effect.Effect<PageAppHandle, SE, SR | Scope.Scope>,
  use: (ctx: AppContext) => Effect.Effect<A, E, R>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const app = yield* appEffect;
      const cookie = `${app.cookieName}=${app.token}`;
      const ask = (path: string, options?: AskOptions) =>
        app.fetch(`${app.origin}${app.pageRoot}${path}`, {
          method: options?.method ?? (options?.body !== undefined ? "POST" : "GET"),
          headers: {
            ...(options?.auth === false ? {} : { Cookie: cookie }),
            ...(options?.body !== undefined
              ? { "Content-Type": "application/json" }
              : {}),
            ...options?.headers,
          },
          ...(options?.body !== undefined ? { body: options.body } : {}),
        });
      return yield* use({
        origin: app.origin,
        pageRoot: app.pageRoot,
        token: app.token,
        ask,
        askJson: <T>(path: string, options?: AskOptions) =>
          ask(path, options).pipe(Effect.flatMap(readJson<T>)),
      });
    }),
  );

const withLiveApp = <A, E, R>(
  pageDir: string,
  use: (ctx: AppContext) => Effect.Effect<A, E, R>,
) => withPageApp(openPageApp({ pageDir }), use);

describe("source/file-bindings — pure labels", () => {
  it("disambiguates colliding basenames and shared target paths in labels()", () => {
    const out = labels(
      new Map([
        ["a", "/repo/apps/web/config.ts"],
        ["b", "/repo/apps/api/config.ts"],
        ["c", "/repo/README.md"],
      ]),
    );
    assert.deepStrictEqual(Object.fromEntries(out), {
      a: "apps/web/config.ts",
      b: "apps/api/config.ts",
      c: "README.md",
    });

    // When only `/` is common, disambiguate with minimal unique trailing segments;
    // two bindings naming the exact same file do not collide with each other.
    const disambig = labels(
      new Map([
        ["a", "/home/ana/proj/README.md"],
        ["b", "/srv/site/README.md"],
        ["c", "/srv/site/notes.md"],
        ["d", "/srv/site/notes.md"],
      ]),
    );
    assert.deepStrictEqual(Object.fromEntries(disambig), {
      a: "proj/README.md",
      b: "site/README.md",
      c: "notes.md",
      d: "notes.md",
    });
  });
});

it.layer(FileBindingsWorkspaceLayer, {
  excludeTestServices: true,
  buildPerTest: true,
})("source/file-bindings", (it) => {
  it.effect(
    "reads page and host-grant bindings with host grants authorizing page entries",
    () =>
      Effect.gen(function* () {
        const { fs, pathService, root, pageDir } = yield* makeWorkspacePage({
          init: false,
        });
        const hostFile = pathService.join(root, "override.txt");
        const ungrantedFile = pathService.join(root, "ungranted space.txt");
        yield* fs.writeFileString(hostFile, "from host\n");
        yield* fs.writeFileString(ungrantedFile, "secret\n");

        yield* FILE_BINDINGS_RECORD.write(
          pathService.join(pageDir, FILE_BINDINGS_FILE),
          {
            bindings: {
              doc: { path: hostFile, text: true },
              ungranted: { path: ungrantedFile, text: true },
            },
          },
        );
        const hostPath = yield* hostBindingsPath(pageDir);
        yield* fs.makeDirectory(pathService.dirname(hostPath), {
          recursive: true,
        });
        yield* FILE_BINDINGS_RECORD.write(hostPath, {
          bindings: { doc: { path: hostFile, text: true } },
        });

        const named = yield* namedBindings(pageDir);
        assert.deepStrictEqual(named.get("doc"), {
          path: hostFile,
          text: true,
          granted: true,
        });
        assert.deepStrictEqual(named.get("ungranted"), {
          path: ungrantedFile,
          text: true,
          granted: false,
        });

        const paths = yield* boundPaths(pageDir);
        assert.strictEqual(paths.get("doc"), hostFile);
        assert.isFalse(paths.has("ungranted"));

        const granted = yield* grantedFiles(pageDir);
        assert.deepStrictEqual(granted["doc"], {
          path: hostFile,
          label: "override.txt",
        });
        assert.include(granted["ungranted"]?.error ?? "", "leaf file bind");
        assert.include(granted["ungranted"]?.error ?? "", `'${ungrantedFile}'`);
      }),
  );

  it.effect(
    "shows UTF-8 files whatever their size, color codes or line endings, and refuses missing, symlink, directory, and binary files",
    () =>
      Effect.gen(function* () {
        const { fs, pathService, root, pageDir } = yield* makeWorkspacePage({
          init: false,
        });
        const textPath = pathService.join(root, "hello.txt");
        const binPath = pathService.join(root, "bin.dat");
        const linkPath = pathService.join(root, "link.txt");
        const logPath = pathService.join(root, "build.log");
        const dirPath = pathService.join(root, "subdir");

        yield* fs.writeFileString(textPath, "hello\r\nworld\r\n");
        yield* fs.writeFile(binPath, Uint8Array.from([0x89, 0x50, 0x4e, 0x47]));
        yield* fs.symlink(textPath, linkPath);
        const long = "compiled a module\n".repeat(MAX_EDITED_BYTES / 16);
        yield* fs.writeFileString(
          logPath,
          `${long}\x1b[32m✓\x1b[39m built\r\n10%\r90%\rdone\n`,
        );
        yield* fs.makeDirectory(dirPath);

        const ok = yield* readShown(pageDir, textPath, "hello.txt");
        assert.strictEqual(ok.snapshot.label, "hello.txt");
        assert.strictEqual(ok.snapshot.text, "hello\nworld\n");
        assert.match(ok.snapshot.revision, /^[a-f0-9]{64}$/);
        const log = yield* readShown(pageDir, logPath, "build.log");
        assert.strictEqual(log.snapshot.text, `${long}✓ built\n10%\n90%\ndone\n`);

        for (const [target, label, fragment] of [
          [pathService.join(root, "absent.txt"), "absent.txt", "Could not access"],
          [linkPath, "link.txt", "symlink"],
          [dirPath, "subdir", "regular file"],
          [binPath, "bin.dat", "UTF-8"],
        ] as const) {
          const err = yield* readShown(pageDir, target, label).pipe(Effect.flip);
          assert.include(err.message, fragment);
        }
      }),
  );

  it.effect(
    "binds via CLI, persists page and host grants, saves CRLF losslessly with mode and special bits preserved, and rejects stale writes",
    () =>
      Effect.gen(function* () {
        const { env } = yield* Workspace;
        const { fs, pathService, root, pageDir } = yield* makeWorkspacePage();
        const target = pathService.join(root, "notes.md");
        const initialBytes = utf8Encoder.encode("# café\r\n\r\nhello\r\n");
        yield* fs.writeFile(target, initialBytes);
        yield* fs.chmod(target, 0o640);

        const boundCli = yield* runMainCli(["file", "bind", pageDir, "notes", target], {
          env,
        });
        assert.strictEqual(boundCli.exitCode, 0, boundCli.stderr || boundCli.stdout);
        assert.deepStrictEqual(JSON.parse(boundCli.stdout), {
          binding: "notes",
          path: target,
          label: "notes.md",
          link: "/files/notes",
          bytes: initialBytes.byteLength,
        });

        for (const record of [
          pathService.join(pageDir, FILE_BINDINGS_FILE),
          yield* hostBindingsPath(pageDir),
        ]) {
          assert.deepStrictEqual(yield* FILE_BINDINGS_RECORD.read(record), {
            bindings: { notes: { path: target, text: true } },
          });
        }

        const original = yield* readFile(pageDir, "notes");
        assert.strictEqual(original?.text, "# café\n\nhello\n");

        const saved = yield* saveFile(pageDir, "notes", {
          revision: original!.revision,
          text: "# café\nchanged\n",
        });
        assert.deepStrictEqual(
          yield* fs.readFile(target),
          utf8Encoder.encode("# café\r\nchanged\r\n"),
        );
        assert.strictEqual((yield* fs.stat(target)).mode & 0o7777, 0o640);
        assert.deepStrictEqual(saved, yield* readFile(pageDir, "notes"));
        assert.notStrictEqual(saved.revision, original!.revision);

        yield* fs.writeFileString(target, "external\n");
        const stale = yield* saveFile(pageDir, "notes", {
          revision: saved.revision,
          text: "mine\n",
        }).pipe(Effect.flip);
        assert.isTrue(stale instanceof StaleFileError);
        if (stale instanceof StaleFileError) {
          assert.strictEqual(stale.current.text, "external\n");
        }
        assert.strictEqual(yield* fs.readFileString(target), "external\n");

        // Special permission bits (setgid, setuid+setgid, sticky) survive saves.
        const execTarget = pathService.join(root, "executable");
        yield* fs.writeFileString(execTarget, "original\n");
        yield* bindFile(pageDir, "executable", execTarget);
        let snap = yield* readFile(pageDir, "executable");
        for (const mode of [0o2755, 0o6755, 0o1755] as const) {
          yield* fs.chmod(execTarget, mode);
          assert.strictEqual((yield* fs.stat(execTarget)).mode & 0o7777, mode);
          const text = `saved ${mode.toString(8)}\n`;
          snap = yield* saveFile(pageDir, "executable", {
            revision: snap!.revision,
            text,
          });
          assert.strictEqual(yield* fs.readFileString(execTarget), text);
          assert.strictEqual((yield* fs.stat(execTarget)).mode & 0o7777, mode);
        }
      }),
  );

  it.effect(
    "updates bound file labels below the shared ancestor and exposes them in page state",
    () =>
      Effect.gen(function* () {
        const { fs, pathService, root, pageDir } = yield* makeWorkspacePage();
        yield* fs.makeDirectory(pathService.join(root, "deploy"), {
          recursive: true,
        });
        yield* fs.makeDirectory(pathService.join(root, "docs"), {
          recursive: true,
        });

        const values = pathService.join(root, "deploy", "values.yaml");
        const runbook = pathService.join(root, "docs", "runbook.md");
        yield* fs.writeFileString(values, "replicas: 3\n");
        yield* fs.writeFileString(runbook, "# Runbook\n");

        assert.strictEqual(
          (yield* bindFile(pageDir, "values", values)).label,
          "values.yaml",
        );
        assert.strictEqual(
          (yield* bindFile(pageDir, "runbook", runbook)).label,
          "docs/runbook.md",
        );
        const granted = yield* grantedFiles(pageDir);
        assert.deepStrictEqual(
          Object.fromEntries(Object.entries(granted).map(([k, v]) => [k, v.label])),
          { values: "deploy/values.yaml", runbook: "docs/runbook.md" },
        );
        assert.strictEqual(
          (yield* readFile(pageDir, "values"))?.label,
          "deploy/values.yaml",
        );

        const state = (yield* cmdPageState(pageDir)) as WholePageState;
        assert.deepStrictEqual(state.files, {
          runbook: { label: "docs/runbook.md", path: runbook },
          values: { label: "deploy/values.yaml", path: values },
        });
      }),
  );

  it.effect(
    "keeps in-page bindings portable across page directory copies with identical revision digests",
    () =>
      Effect.gen(function* () {
        const { fs, pathService, root, pageDir } = yield* makeWorkspacePage();
        const target = pathService.join(pageDir, "files", "deploy", "values.yaml");
        yield* fs.makeDirectory(pathService.dirname(target), {
          recursive: true,
        });
        yield* fs.writeFileString(target, "replicas: 3\n");

        yield* bindFile(pageDir, "values", target);
        assert.deepStrictEqual(
          yield* FILE_BINDINGS_RECORD.read(
            pathService.join(pageDir, FILE_BINDINGS_FILE),
          ),
          { bindings: { values: { path: "files/deploy/values.yaml", text: true } } },
        );

        const copy = pathService.join(root, "copy");
        yield* fs.copy(pageDir, copy);

        const original = yield* readFile(pageDir, "values");
        const copied = yield* readFile(copy, "values");
        assert.strictEqual(copied?.revision, original?.revision);

        yield* saveFile(copy, "values", {
          revision: copied!.revision,
          text: "replicas: 4\n",
        });
        assert.strictEqual(
          yield* fs.readFileString(
            pathService.join(copy, "files", "deploy", "values.yaml"),
          ),
          "replicas: 4\n",
        );
        assert.strictEqual(yield* fs.readFileString(target), "replicas: 3\n");
      }),
  );

  it.effect(
    "keeps outside grants scoped to their page across copy, rebind, directory swap, and re-init",
    () =>
      Effect.gen(function* () {
        const { fs, pathService, root, pageDir } = yield* makeWorkspacePage();
        const outside = pathService.join(root, "outside.txt");
        const inside = pathService.join(pageDir, "inside.txt");
        yield* fs.writeFileString(outside, "outside\n");
        yield* fs.writeFileString(inside, "inside\n");

        yield* bindFile(pageDir, "notes", outside);
        const copy = pathService.join(root, "copy");
        yield* fs.copy(pageDir, copy);
        assert.strictEqual((yield* boundPaths(copy)).size, 0);
        const namedOnCopy = (yield* grantedFiles(copy))["notes"];
        assert.strictEqual(namedOnCopy?.path, outside);
        assert.include(
          namedOnCopy?.error ?? "",
          `leaf file bind ${copy} notes ${outside}`,
        );

        yield* bindFile(pageDir, "notes", inside);
        assert.deepStrictEqual(Object.fromEntries(yield* boundPaths(pageDir)), {
          notes: inside,
        });
        yield* bindFile(pageDir, "notes", outside);
        assert.deepStrictEqual(Object.fromEntries(yield* boundPaths(pageDir)), {
          notes: outside,
        });

        const copyOwn = pathService.join(copy, "own.txt");
        yield* fs.writeFileString(copyOwn, "own\n");
        yield* bindFile(copy, "notes", copyOwn);
        yield* fs.rename(pageDir, pathService.join(root, "aside"));
        yield* fs.rename(copy, pageDir);
        assert.deepStrictEqual(Object.fromEntries(yield* boundPaths(pageDir)), {
          notes: pathService.join(pageDir, "own.txt"),
        });

        yield* fs.remove(pageDir, { recursive: true });
        yield* cmdInit(pageDir, { selected: [] });
        assert.strictEqual((yield* boundPaths(pageDir)).size, 0);
      }),
  );

  it.effect(
    "refuses to edit unsupported files, invalid binding ids, malformed save bodies, self-grants, and post-bind symlink swaps",
    () =>
      Effect.gen(function* () {
        const { fs, pathService, root, pageDir } = yield* makeWorkspacePage();
        const target = pathService.join(root, "file.txt");

        for (const content of [
          Uint8Array.of(0xff),
          utf8Encoder.encode("binary\0"),
          utf8Encoder.encode("mixed\r\nnew\n"),
          utf8Encoder.encode("old\r"),
          new Uint8Array(MAX_EDITED_BYTES + 1).fill(0x78),
        ]) {
          yield* fs.writeFile(target, content);
          yield* bindFile(pageDir, "notes", target);
          yield* refused(readFile(pageDir, "notes"));
        }

        yield* fs.writeFileString(target, "original\n");
        yield* refused(readFile(pageDir, target));
        yield* refused(bindFile(pageDir, "../notes", target));

        yield* bindFile(pageDir, "notes", target);
        const snapshot = yield* readFile(pageDir, "notes");
        const decodeSave = Schema.decodeUnknownResult(SaveFilePayloadSchema, {
          onExcessProperty: "error",
        });
        for (const badShape of [
          {},
          { revision: snapshot!.revision, text: 5 },
          { revision: snapshot!.revision, text: "x", path: target },
        ]) {
          assert.isTrue(Result.isFailure(decodeSave(badShape)));
        }
        for (const body of [
          { revision: "old", text: "" },
          { revision: snapshot!.revision, text: "binary\0" },
          {
            revision: snapshot!.revision,
            text: "x".repeat(MAX_EDITED_BYTES + 1),
          },
        ]) {
          yield* refused(saveFile(pageDir, "notes", body));
        }
        assert.strictEqual(yield* fs.readFileString(target), "original\n");

        const ownGrants = pathService.join(pageDir, FILE_BINDINGS_FILE);
        yield* refused(bindFile(pageDir, "grants", ownGrants));

        const substitute = pathService.join(root, "other.txt");
        yield* fs.writeFileString(substitute, "private\n");
        yield* fs.remove(target);
        yield* fs.symlink(substitute, target);

        yield* refused(readFile(pageDir, "notes"));
        yield* refused(
          saveFile(pageDir, "notes", {
            revision: snapshot!.revision,
            text: "overwrite\n",
          }),
        );
        assert.strictEqual(yield* fs.readFileString(substitute), "private\n");
        assert.isNull(yield* readFile(pageDir, "other"));
      }),
  );

  it.effect(
    "changes revision digest on rebinding to an identical other file so old buffers fail as stale",
    () =>
      Effect.gen(function* () {
        const { fs, pathService, root, pageDir } = yield* makeWorkspacePage();
        const first = pathService.join(root, "first.txt");
        const second = pathService.join(root, "second.txt");
        yield* fs.writeFileString(first, "same\n");
        yield* fs.writeFileString(second, "same\n");

        yield* bindFile(pageDir, "notes", first);
        const original = yield* readFile(pageDir, "notes");
        yield* bindFile(pageDir, "notes", second);
        const rebound = yield* readFile(pageDir, "notes");
        assert.notStrictEqual(rebound?.revision, original?.revision);

        assert.isTrue(
          (yield* saveFile(pageDir, "notes", {
            revision: original!.revision,
            text: "old buffer\n",
          }).pipe(Effect.flip)) instanceof StaleFileError,
        );
        assert.strictEqual(yield* fs.readFileString(second), "same\n");
      }),
  );

  it.effect(
    "refuses a save when another program writes the file while the new text is being staged",
    () =>
      Effect.gen(function* () {
        const { fs, pathService, root, pageDir } = yield* makeWorkspacePage();
        const target = pathService.join(root, "notes.txt");
        yield* fs.writeFileString(target, "original\n");
        yield* bindFile(pageDir, "notes", target);
        const read = yield* readFile(pageDir, "notes");

        // Staging sets the new file's mode before it syncs it.
        const stale = yield* saveFile(pageDir, "notes", {
          revision: read!.revision,
          text: "mine\n",
        }).pipe(
          Effect.flip,
          Effect.provideService(
            FileSystem.FileSystem,
            FileSystem.make({
              ...fs,
              chmod: (path, mode) =>
                path !== target
                  ? Effect.andThen(
                      fs.writeFileString(target, "external\n"),
                      fs.chmod(path, mode),
                    )
                  : fs.chmod(path, mode),
            }),
          ),
        );
        assert.isTrue(stale instanceof StaleFileError);
        if (stale instanceof StaleFileError)
          assert.strictEqual(stale.current.text, "external\n");
        assert.strictEqual(yield* fs.readFileString(target), "external\n");
        assert.deepStrictEqual(
          (yield* fs.readDirectory(root)).filter((name) => name.startsWith(".leaf-")),
          [],
        );
      }),
  );

  it.effect(
    "serializes concurrent saves from two pages targeting the same file on one shared path lock",
    () =>
      Effect.gen(function* () {
        const { at, fs: disk, path: pathService } = yield* Workspace;
        const realLock = yield* FileLock;
        const target = at("shared.txt");
        yield* disk.writeFileString(target, "original\n");

        const pageOne = at("one");
        const pageTwo = at("two");
        yield* disk.makeDirectory(pageOne, { recursive: true });
        yield* disk.makeDirectory(pageTwo, { recursive: true });
        yield* startLog(pageOne);
        yield* startLog(pageTwo);
        yield* bindFile(pageOne, "notes", target);
        yield* bindFile(pageTwo, "notes", target);

        const initial = yield* readFile(pageOne, "notes");
        const expectedLock = pathService.join(
          yield* stateHomeRoot(),
          "path-locks",
          `${sha256Hex(target)}.lock`,
        );

        const firstMidSave = yield* Deferred.make<void>();
        const secondWaitingOnLock = yield* Deferred.make<void>();
        let pathLockCount = 0;

        // Hold fiber 1 after it acquires the real OS path lock and reaches atomic rename,
        // and verify fiber 2 sees the exact same OS lock held before entering withLock.
        const observedLayer = Layer.mergeAll(
          Layer.succeed(
            FileSystem.FileSystem,
            FileSystem.make({
              ...disk,
              rename: (from, to) =>
                to === target
                  ? Effect.gen(function* () {
                      yield* Deferred.succeed(firstMidSave, undefined);
                      yield* Deferred.await(secondWaitingOnLock);
                      return yield* disk.rename(from, to);
                    })
                  : disk.rename(from, to),
            }),
          ),
          Layer.succeed(
            FileLock,
            FileLock.of({
              ...realLock,
              withLock: (filePath, use, options) =>
                filePath === expectedLock
                  ? Effect.gen(function* () {
                      pathLockCount += 1;
                      if (pathLockCount === 2) {
                        assert.isTrue(yield* realLock.probeHeld(expectedLock));
                        yield* Deferred.succeed(secondWaitingOnLock, undefined);
                      }
                      return yield* realLock.withLock(filePath, use, options);
                    })
                  : realLock.withLock(filePath, use, options),
            }),
          ),
        );

        const firstFiber = yield* Effect.forkChild(
          saveFile(pageOne, "notes", {
            revision: initial!.revision,
            text: "first\n",
          }).pipe(Effect.provide(observedLayer)),
        );
        yield* Deferred.await(firstMidSave);

        const secondFiber = yield* Effect.forkChild(
          saveFile(pageTwo, "notes", {
            revision: initial!.revision,
            text: "second\n",
          }).pipe(Effect.provide(observedLayer)),
        );

        assert.strictEqual((yield* Fiber.join(firstFiber)).text, "first\n");
        assert.isTrue(
          (yield* Fiber.join(secondFiber).pipe(Effect.flip)) instanceof StaleFileError,
        );
        assert.strictEqual(pathLockCount, 2);
        assert.strictEqual(yield* disk.readFileString(target), "first\n");

        // A save that races with unbind refuses cleanly before replacing the target file.
        const snap = yield* readFile(pageOne, "notes");
        assert.isNotNull(snap);
        const holdingPathLock = yield* Deferred.make<void>();
        const releasePathLock = yield* Deferred.make<void>();
        const holdPathLock = yield* Effect.forkChild(
          realLock.withLock(expectedLock, () =>
            Deferred.succeed(holdingPathLock, undefined).pipe(
              Effect.andThen(Deferred.await(releasePathLock)),
            ),
          ),
        );
        yield* Deferred.await(holdingPathLock);
        const saveEntering = yield* Deferred.make<void>();
        const racingSaveLayer = Layer.succeed(
          FileLock,
          FileLock.of({
            ...realLock,
            withLock: (filePath, use, options) =>
              filePath === expectedLock
                ? Deferred.succeed(saveEntering, undefined).pipe(
                    Effect.andThen(realLock.withLock(filePath, use, options)),
                  )
                : realLock.withLock(filePath, use, options),
          }),
        );
        const racingSave = yield* Effect.forkChild(
          saveFile(pageOne, "notes", {
            revision: snap!.revision,
            text: "after-unbind\n",
          }).pipe(Effect.provide(racingSaveLayer), Effect.flip),
        );
        yield* Deferred.await(saveEntering);
        yield* unbindFile(pageOne, "notes");
        yield* Deferred.succeed(releasePathLock, undefined);
        yield* Fiber.join(holdPathLock);
        const refusedSave = yield* Fiber.join(racingSave);
        assert.instanceOf(refusedSave, FileBindingError);
        assert.include(refusedSave.message, "No file is bound as 'notes'");
        assert.strictEqual(yield* disk.readFileString(target), "first\n");
      }),
  );

  it.effect(
    "restricts page-owned files.json grants to files inside the page directory and blocks traversal or symlink escapes",
    () =>
      Effect.gen(function* () {
        const { fs, pathService, root, pageDir } = yield* makeWorkspacePage();
        const outside = pathService.join(root, "outside.txt");
        yield* fs.writeFileString(outside, "kept\n");
        yield* fs.symlink(outside, pathService.join(pageDir, "linked.txt"));
        yield* fs.symlink(root, pathService.join(pageDir, "linked"));
        yield* fs.writeFileString(pathService.join(pageDir, "notes.txt"), "notes\n");
        yield* fs.writeFileString(pathService.join(pageDir, "beside.txt"), "beside\n");

        const relOutside = pathService.relative(pageDir, outside);
        const written: Record<string, string> = {
          absolute: outside,
          climbing: relOutside,
          winding: `page/../${relOutside}`,
          link: "linked.txt",
          through: "linked/outside.txt",
          notes: "notes.txt",
        };
        yield* FILE_BINDINGS_RECORD.write(
          pathService.join(pageDir, FILE_BINDINGS_FILE),
          {
            bindings: Object.fromEntries(
              Object.entries(written).map(([id, path]) => [id, { path, text: true }]),
            ),
          },
        );
        yield* activateSource(pageDir);

        yield* withLiveApp(pageDir, ({ ask, askJson }) =>
          Effect.gen(function* () {
            for (const binding of Object.keys(written)) {
              if (binding === "notes") continue;
              for (const suffix of [
                "",
                "/relative?path=outside.txt",
                `/relative?path=${encodeURIComponent(outside)}`,
              ]) {
                const text = yield* ask(`/api/files/${binding}${suffix}`).pipe(
                  Effect.flatMap(readText),
                );
                assert.notInclude(text, "kept", `${binding}${suffix}`);
              }
              yield* refused(
                saveFile(pageDir, binding, {
                  revision: "0".repeat(64),
                  text: "changed\n",
                }),
              );
            }

            const state = yield* askJson<{
              data: { sources: Record<string, { value?: { text?: string } }> };
            }>("/api/state");
            assert.notInclude(JSON.stringify(state.data.sources), "kept");
            assert.strictEqual(state.data.sources["notes"]?.value?.text, "notes\n");

            const okBeside = yield* ask("/api/files/notes/relative?path=beside.txt");
            assert.strictEqual(okBeside.status, 200);
            assert.strictEqual(yield* readText(okBeside), "beside\n");

            for (const escaped of [outside, relOutside, "linked.txt"]) {
              assert.strictEqual(
                (yield* ask(
                  `/api/files/notes/relative?path=${encodeURIComponent(escaped)}`,
                )).status,
                404,
                escaped,
              );
            }
          }),
        );
        assert.strictEqual(yield* fs.readFileString(outside), "kept\n");
      }),
  );

  it.effect(
    "revokes open editor HTTP access only for the unbound grant on CLI unbind and moves page reading",
    () =>
      Effect.gen(function* () {
        const { env } = yield* Workspace;
        const { fs, pathService, root, pageDir } = yield* makeWorkspacePage();
        const target = pathService.join(root, "notes.txt");
        yield* fs.writeFileString(target, "saved work\n");

        yield* bindFile(pageDir, "notes", target);
        const original = yield* readFile(pageDir, "notes");
        yield* bindFile(pageDir, "other", target);
        yield* activateSource(pageDir);

        yield* withLiveApp(pageDir, ({ ask, askJson }) =>
          Effect.gen(function* () {
            const stateBefore = yield* askJson<{
              files: Record<string, unknown>;
            }>("/api/state");
            assert.deepStrictEqual(Object.keys(stateBefore.files).sort(), [
              "notes",
              "other",
            ]);

            const before = (yield* unleasedPageFingerprintMeta(pageDir)).reading;
            for (let i = 0; i < 2; i++) {
              const unbound = yield* runMainCli(["file", "unbind", pageDir, "notes"], {
                env,
              });
              assert.strictEqual(unbound.exitCode, 0, unbound.stderr || unbound.stdout);
              assert.deepStrictEqual(JSON.parse(unbound.stdout), {
                binding: "notes",
                bound: false,
              });
            }
            assert.notStrictEqual(
              (yield* unleasedPageFingerprintMeta(pageDir)).reading,
              before,
            );

            const stateAfter = yield* askJson<{
              files: Record<string, unknown>;
            }>("/api/state");
            assert.deepStrictEqual(Object.keys(stateAfter.files), ["other"]);

            const getNotes = yield* ask("/api/files/notes");
            assert.strictEqual(getNotes.status, 200);
            assert.strictEqual(yield* readText(getNotes), "null");

            const postNotes = yield* ask("/api/files/notes", {
              body: JSON.stringify({
                revision: original!.revision,
                text: "old draft\n",
              }),
            });
            assert.strictEqual(postNotes.status, 400);
            assert.deepStrictEqual(yield* readJson(postNotes), {
              error: "No file is bound as 'notes'. Run `leaf file bind` to choose one.",
            });
          }),
        );

        assert.strictEqual(yield* fs.readFileString(target), "saved work\n");
        assert.deepStrictEqual(yield* readFile(pageDir, "other"), original);
      }),
  );

  it.effect(
    "gives a copy of the page files of its own, named as the page names them",
    () =>
      Effect.gen(function* () {
        const { fs, pathService, root, pageDir } = yield* makeWorkspacePage();
        const inside = pathService.join(pageDir, "draft.txt");
        const files = {
          notes: pathService.join(root, "work", "notes.txt"),
          draft: inside,
          gone: pathService.join(root, "work", "gone.txt"),
        };
        yield* fs.makeDirectory(pathService.join(root, "work"));
        for (const [binding, file] of Object.entries(files)) {
          yield* fs.writeFileString(file, `${binding}\n`);
          yield* bindFile(pageDir, binding, file);
        }
        yield* fs.remove(files.gone);

        const report = pathService.join(root, "work", "report.docx");
        yield* fs.writeFile(report, Uint8Array.of(0x50, 0x4b, 0, 0xff));
        yield* bindFile(pageDir, "report", report);

        // A link set in a bound file's place since, and one the page holds.
        const swapped = pathService.join(root, "work", "swapped.txt");
        yield* fs.writeFileString(swapped, "swapped\n");
        yield* bindFile(pageDir, "swapped", swapped);
        yield* fs.remove(swapped);
        yield* fs.symlink(files.notes, swapped);
        const outside = pathService.join(root, "outside");
        yield* fs.makeDirectory(outside);
        yield* fs.symlink(outside, pathService.join(pageDir, "bound-files"));

        const copy = pathService.join(root, "copy");
        yield* fs.copy(pageDir, copy);
        yield* copyBoundFiles(pageDir, copy);

        for (const binding of ["notes", "draft"] as const) {
          const shown = (yield* readFile(copy, binding))!;
          const own = (yield* readFile(pageDir, binding))!;
          assert.deepStrictEqual([shown.label, shown.text], [own.label, own.text]);
          yield* saveFile(copy, binding, { revision: shown.revision, text: "tried\n" });
          assert.strictEqual((yield* readFile(copy, binding))!.text, "tried\n");
          assert.strictEqual(yield* fs.readFileString(files[binding]), `${binding}\n`);
        }
        const handed = (yield* linkedFile((yield* namedBindings(copy)).get("report")))!;
        assert.notStrictEqual(handed, report);
        assert.deepStrictEqual(yield* fs.readFile(handed), yield* fs.readFile(report));
        yield* refused(readFile(copy, "gone"));
        yield* refused(readFile(copy, "swapped"));
        assert.deepStrictEqual(yield* fs.readDirectory(outside), []);
      }),
  );

  it.effect(
    "requires the page key on /api/files, allows saves across newer revisions, hides host paths on error, and keeps preview read-only",
    () =>
      Effect.gen(function* () {
        const { fs, pathService, root, pageDir } = yield* makeWorkspacePage();
        const target = pathService.join(root, "notes.txt");
        yield* fs.writeFileString(target, "hello\n");
        yield* bindFile(pageDir, "notes", target);
        const original = yield* readFile(pageDir, "notes");
        yield* activateSource(pageDir);

        const posted = JSON.stringify({
          revision: original!.revision,
          text: "edited\n",
        });

        yield* withLiveApp(pageDir, ({ ask }) =>
          Effect.gen(function* () {
            assert.strictEqual(
              (yield* ask("/api/files/notes", { auth: false })).status,
              401,
            );
            const got = yield* ask("/api/files/notes");
            assert.strictEqual(got.status, 200);
            assert.deepStrictEqual(yield* readJson(got), original);
            assert.strictEqual((yield* ask("/files.json")).status, 404);

            const unboundGet = yield* ask("/api/files/unbound");
            assert.strictEqual(unboundGet.status, 200);
            assert.strictEqual(yield* readText(unboundGet), "null");
            assert.strictEqual(
              (yield* ask("/api/files/unbound", { body: posted })).status,
              400,
            );
            assert.strictEqual(
              (yield* ask("/api/files/notes", { body: "[]" })).status,
              400,
            );

            // A newer revision activates, yet a tab showing the earlier revision still saves.
            const shown = latestRevision(yield* readEvents(pageDir));
            yield* fs.writeFileString(
              pathService.join(pageDir, "index.html"),
              PAGE_HTML.replace("</main>", "<p>Later.</p></main>"),
            );
            const activated = yield* activateSource(pageDir);
            assert.isNull(activated.error);
            assert.notStrictEqual(activated.revision, shown);

            const savedRes = yield* ask("/api/files/notes", {
              body: posted,
              headers: { "Leaf-View-Revision": String(shown) },
            });
            assert.strictEqual(savedRes.status, 200);
            assert.strictEqual(
              (yield* readJson<{ text: string }>(savedRes)).text,
              "edited\n",
            );
            assert.strictEqual(yield* fs.readFileString(target), "edited\n");

            const staleRes = yield* ask("/api/files/notes", { body: posted });
            assert.strictEqual(staleRes.status, 409);
            assert.strictEqual(
              (yield* readJson<{ current: { text: string } }>(staleRes)).current.text,
              "edited\n",
            );

            // Unlinking target returns 400 without exposing host directory paths.
            yield* fs.remove(target);
            for (const req of [
              ask("/api/files/notes"),
              ask("/api/files/notes", { body: posted }),
            ]) {
              const res = yield* req;
              assert.strictEqual(res.status, 400);
              const raw = yield* readText(res);
              assert.isTrue(
                (JSON.parse(raw) as { error: string }).error.startsWith(
                  "Could not access the bound file:",
                ),
              );
              assert.notInclude(raw, pathService.dirname(target));
            }
          }),
        );

        const rev = latestRevision(yield* readEvents(pageDir))!;
        const loaded = yield* loadRevision(pageDir, rev);
        assert.isFalse(loaded.artifact.resources.has("/files.json"));

        // A check draws the file as the page would, and an export holds none of it.
        yield* fs.writeFileString(target, "back\n");
        for (const [readsFiles, shown] of [
          [true, "back\n"],
          [false, undefined],
        ] as const) {
          const snapshot = yield* capturePageSnapshot(
            pageDir,
            parseSourceDocument(
              yield* fs.readFileString(pathService.join(pageDir, "index.html")),
            ),
            rev,
            { url: "/", process: false, readsFiles },
          );
          yield* withPageApp(openPageApp({ snapshot: snapshot.source }), ({ ask }) =>
            Effect.gen(function* () {
              assert.strictEqual((yield* ask("/files.json")).status, 404);
              const prevGet = yield* ask("/api/files/notes");
              assert.strictEqual(prevGet.status, 200);
              assert.strictEqual(
                (yield* readJson<{ text: string } | null>(prevGet))?.text,
                shown,
              );
              assert.strictEqual(
                (yield* ask("/api/files/notes", { body: posted })).status,
                403,
              );
            }),
          );
        }
        assert.strictEqual(yield* fs.readFileString(target), "back\n");
      }),
  );

  it.effect(
    "serves files beside a bound file above its folder sandboxed while refusing state-home reads and unauthenticated requests",
    () =>
      Effect.gen(function* () {
        const { fs, pathService, root, pageDir } = yield* makeWorkspacePage();
        yield* fs.makeDirectory(pathService.join(root, "docs"), {
          recursive: true,
        });

        const readme = pathService.join(root, "docs", "README.md");
        const logo = pathService.join(root, "logo.svg");
        const svgMarkup =
          '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>';
        yield* fs.writeFileString(readme, "![logo](../logo.svg)\n");
        yield* fs.writeFileString(logo, svgMarkup);
        yield* bindFile(pageDir, "readme", readme);
        yield* activateSource(pageDir);

        const kept = pathService.join(yield* stateHomeRoot(), "kept-beside-test.txt");
        yield* fs.makeDirectory(pathService.dirname(kept), { recursive: true });
        yield* fs.writeFileString(kept, "private\n");
        const shared = pathService.join(root, "shared.txt");
        yield* fs.writeFileString(shared, "shared\n");

        yield* withLiveApp(pageDir, ({ token, ask }) =>
          Effect.gen(function* () {
            const byQuery = yield* ask(
              `/api/files/readme/relative?path=../logo.svg&t=${token}`,
              { auth: false },
            );
            assert.strictEqual(byQuery.status, 200);
            assert.strictEqual(yield* readText(byQuery), svgMarkup);
            assert.isTrue(
              (byQuery.headers.get("content-type") ?? "").startsWith("image/svg+xml"),
            );
            assert.strictEqual(
              byQuery.headers.get("content-security-policy"),
              "sandbox",
            );

            assert.strictEqual(
              (yield* ask("/api/files/readme/relative?path=../logo.svg", {
                auth: false,
              })).status,
              401,
            );
            assert.strictEqual(
              (yield* ask("/api/files/readme/relative?path=missing.png")).status,
              404,
            );
            assert.strictEqual(
              (yield* ask(
                `/api/files/readme/relative?path=${encodeURIComponent(kept)}`,
              )).status,
              404,
            );
            const sharedRes = yield* ask(
              `/api/files/readme/relative?path=${encodeURIComponent(shared)}`,
            );
            assert.strictEqual(sharedRes.status, 200);
            assert.strictEqual(yield* readText(sharedRes), "shared\n");
          }),
        );
      }),
  );

  it.effect(
    "moves page reading and source run on outside writes, identical rewrites, same-size mtime-restored writes, missing files, and symlinked parents",
    () =>
      Effect.gen(function* () {
        const { fs, pathService, root, pageDir } = yield* makeWorkspacePage();
        const folder = pathService.join(root, "notes");
        yield* fs.makeDirectory(folder, { recursive: true });
        const target = pathService.join(folder, "notes.txt");
        yield* fs.writeFileString(target, "hello\n");
        yield* bindFile(pageDir, "notes", target);
        yield* activateSource(pageDir);

        interface FileSourceState {
          readonly run: string;
          readonly value?: { readonly text: string };
          readonly error?: string;
        }

        yield* withLiveApp(pageDir, ({ askJson }) =>
          Effect.gen(function* () {
            const readSourceState = () =>
              askJson<{ data: { sources: Record<string, FileSourceState> } }>(
                "/api/state",
              ).pipe(Effect.map((body) => body.data.sources["notes"]!));

            const moves = (change: Effect.Effect<void, unknown>) =>
              Effect.gen(function* () {
                const ranBefore = (yield* readSourceState()).run;
                const readingBefore = (yield* unleasedPageFingerprintMeta(pageDir))
                  .reading;
                yield* change;
                const after = yield* readSourceState();
                assert.notStrictEqual(
                  (yield* unleasedPageFingerprintMeta(pageDir)).reading,
                  readingBefore,
                );
                assert.notStrictEqual(after.run, ranBefore);
                return after;
              });

            const firstRun = (yield* readSourceState()).run;
            const firstReading = (yield* unleasedPageFingerprintMeta(pageDir)).reading;
            assert.strictEqual((yield* readSourceState()).run, firstRun);
            assert.strictEqual(
              (yield* unleasedPageFingerprintMeta(pageDir)).reading,
              firstReading,
            );

            assert.strictEqual(
              (yield* moves(fs.writeFileString(target, "ALPHA\n"))).value?.text,
              "ALPHA\n",
            );
            assert.strictEqual(
              (yield* moves(fs.writeFileString(target, "ALPHA\n"))).value?.text,
              "ALPHA\n",
            );

            // Pin mtime to a fixed instant, then rewrite same-size bytes and restore that mtime.
            const fixed = DateTime.toDateUtc(
              DateTime.makeUnsafe("2026-06-01T00:00:00Z"),
            );
            yield* fs.utimes(target, fixed, fixed);
            assert.strictEqual(
              (yield* moves(
                Effect.gen(function* () {
                  yield* fs.writeFileString(target, "BRAVO\n");
                  yield* fs.utimes(target, fixed, fixed);
                }),
              )).value?.text,
              "BRAVO\n",
            );

            const aside = pathService.join(root, "aside");
            const missing = yield* moves(fs.rename(target, aside));
            assert.strictEqual(
              missing.error,
              "Could not access the bound file: No such file or directory.",
            );
            assert.strictEqual(
              (yield* moves(fs.rename(aside, target))).value?.text,
              "BRAVO\n",
            );

            const moved = pathService.join(root, "moved");
            const symlinked = yield* moves(
              Effect.gen(function* () {
                yield* fs.rename(folder, moved);
                yield* fs.symlink(moved, folder);
              }),
            );
            assert.include(symlinked.error ?? "", "symlink");

            const restored = yield* moves(
              Effect.gen(function* () {
                yield* fs.remove(folder);
                yield* fs.rename(moved, folder);
              }),
            );
            assert.strictEqual(restored.value?.text, "BRAVO\n");
          }),
        );
      }),
  );

  it.effect(
    "exposes a bound file as a text-document source with digest parity, held-basis relabel patches, datum comments, and data refusal",
    () =>
      Effect.gen(function* () {
        const html = PAGE_HTML.replace(
          "</main>",
          '<lf-text-document id="readme-preview" source="readme" preview="markdown"></lf-text-document></main>',
        );
        const { fs, pathService, root, pageDir } = yield* makeWorkspacePage({
          html,
        });
        yield* fs.makeDirectory(pathService.join(root, "sub"), {
          recursive: true,
        });
        const target = pathService.join(root, "sub", "README.md");
        yield* fs.writeFileString(target, "# Notes\n");
        yield* bindFile(pageDir, "readme", target);
        yield* cmdStamp(pageDir, "v1");

        const registry = (yield* readPageCandidate(pageDir))!.registry;
        const read = (yield* readData(pageDir, registry)).sources["readme"]!;
        const saved = yield* readFile(pageDir, "readme");
        assert.strictEqual(read.contract, "text-document");
        assert.deepStrictEqual(read.value, {
          key: "readme",
          name: "README.md",
          text: "# Notes\n",
          revision: saved!.revision,
        });

        const copiedDir = pathService.join(root, "copy");
        yield* fs.makeDirectory(copiedDir, { recursive: true });
        yield* writeData(copiedDir, {
          readme: {
            contract: read.contract,
            run: read.run,
            updated: read.updated,
            value: read.value,
          },
        });
        assert.strictEqual(
          (yield* sourceReading(copiedDir, "readme", registry))?.revision,
          read.revision,
        );

        yield* withLiveApp(pageDir, ({ ask, askJson }) =>
          Effect.gen(function* () {
            const comment = (sourceRevision: string, attempt: string) =>
              ask("/api/event", {
                body: JSON.stringify({
                  kind: "comment",
                  revision: 1,
                  text: "Say what the notes are for.",
                  anchor: {
                    element: "readme-preview",
                    item: "source",
                    source: "readme",
                    source_revision: sourceRevision,
                    quote: "Notes",
                  },
                  attempt,
                }),
              });

            assert.strictEqual(
              (yield* comment(read.revision, "file_source_comment_1")).status,
              200,
            );

            const held = (yield* askJson<{
              browser: { basis: { key: string } };
            }>("/api/state")).browser.basis.key;

            const other = pathService.join(root, "other.md");
            yield* fs.writeFileString(other, "Other.\n");
            yield* bindFile(pageDir, "other", other);

            const relabeled = (yield* readData(pageDir, registry)).sources["readme"]!;
            assert.strictEqual(
              (relabeled.value as { name: string }).name,
              "sub/README.md",
            );
            assert.notStrictEqual(relabeled.revision, read.revision);

            const tail = yield* askJson<{
              patch: ReadonlyArray<{
                at: ReadonlyArray<string>;
                value?: Record<string, unknown>;
              }>;
            }>("/api/state", { headers: { "Leaf-State-Key": held } });
            const valueChange = tail.patch.find(
              (c) => c.at.join(".") === "data.sources.readme.value",
            );
            assert.strictEqual(valueChange?.value?.["name"], "sub/README.md");

            yield* fs.writeFile(target, Uint8Array.of(0xff));
            const unreadable = (yield* readData(pageDir, registry)).sources["readme"]!;
            assert.strictEqual(unreadable.error, "File must be UTF-8 text.");

            const badComment = yield* comment(
              unreadable.revision,
              "file_source_comment_2",
            );
            assert.strictEqual(badComment.status, 400);
            const badBody = yield* readJson<{
              findings: ReadonlyArray<{ code: string }>;
            }>(badComment);
            assert.strictEqual(badBody.findings[0]?.code, "item-undrawn-source");
            assert.strictEqual(
              (yield* comment(read.revision, "file_source_comment_3")).status,
              200,
            );
          }),
        );

        assert.include(
          (yield* cmdDataSet(pageDir, "readme", "# Notes\n").pipe(Effect.flip)).message,
          "'readme' is a bound file",
        );
        assert.include(
          (yield* cmdDataClear(pageDir, "readme").pipe(Effect.flip)).message,
          "'readme' is a bound file",
        );
      }),
  );

  it.effect(
    "changes observedFile when a bound file is rewritten at the same length with its mtime restored",
    () =>
      Effect.gen(function* () {
        const { at, fs } = yield* Workspace;
        const target = at("note.txt");
        const probe = at("tick.txt");
        const fixedMtime = 1_700_000_000;

        yield* fs.writeFileString(target, "alpha\n");
        yield* fs.utimes(target, fixedMtime, fixedMtime);
        const before = yield* observedFile(target);
        const beforeStamp = yield* fileStamp(target);
        const beforeCtime = yield* fileCtimeMs(target);
        assert.isDefined(beforeCtime);

        // Wait for one filesystem timestamp tick so restoring mtime still moves ctimeMs
        // on coarse-tick Linux filesystems.
        let tickCtime = beforeCtime!;
        while (tickCtime <= beforeCtime!) {
          yield* fs.writeFileString(probe, "x");
          tickCtime = (yield* fileCtimeMs(probe)) ?? tickCtime;
          if (tickCtime <= beforeCtime!) {
            yield* Effect.sleep("2 millis");
          }
        }

        yield* fs.writeFileString(target, "omega\n");
        yield* fs.utimes(target, fixedMtime, fixedMtime);
        const afterInfo = yield* fs.stat(target);
        const after = yield* observedFile(target);
        const afterStamp = yield* fileStamp(target);

        assert.strictEqual(
          afterInfo.mtime._tag === "Some" ? afterInfo.mtime.value.getTime() : -1,
          fixedMtime * 1000,
        );
        assert.notStrictEqual(afterStamp, beforeStamp);
        assert.notStrictEqual(after, before);
      }),
  );

  it.effect("changes observedFile across rapid same-millisecond rewrites", () =>
    Effect.gen(function* () {
      const { at, fs } = yield* Workspace;
      const target = at("note.txt");

      const mtimePart = (s: string | null) => s?.split(":").slice(0, 5).join(":");
      yield* fs.writeFileString(target, "v0000\n");
      let prevStamp = yield* fileStamp(target);
      let prevCtime = yield* fileCtimeMs(target);
      let prevObserved = yield* observedFile(target);
      let caughtSameMs = false;

      for (let i = 1; i <= 100 && !caughtSameMs; i++) {
        yield* fs.writeFileString(target, `v${String(i).padStart(4, "0")}\n`);
        const stamp = yield* fileStamp(target);
        const ctime = yield* fileCtimeMs(target);
        const observed = yield* observedFile(target);
        if (ctime !== prevCtime) {
          assert.notStrictEqual(observed, prevObserved);
          if (mtimePart(stamp) === mtimePart(prevStamp)) {
            caughtSameMs = true;
          }
        }
        prevStamp = stamp;
        prevCtime = ctime;
        prevObserved = observed;
      }

      assert.strictEqual(prevObserved, `${prevStamp}:1`);
    }),
  );

  it.effect(
    "returns fallback stamps in observedFile for missing, symlink, directory, and empty paths",
    () =>
      Effect.gen(function* () {
        const { at, fs } = yield* Workspace;
        const target = at("real.txt");
        const empty = at("empty.txt");
        const link = at("link.txt");
        const dir = at("subdir");
        const missing = at("absent.txt");

        yield* fs.writeFileString(target, "hello\n");
        yield* fs.writeFileString(empty, "");
        yield* fs.symlink(target, link);
        yield* fs.makeDirectory(dir);

        assert.strictEqual(yield* observedFile(missing), "-:0");
        assert.strictEqual(yield* observedFile(link), `${yield* fileStamp(link)}:0`);
        assert.strictEqual(yield* observedFile(dir), `${yield* fileStamp(dir)}:1`);
        assert.match(yield* observedFile(empty), /^F:0:\d+:\d+:\d+:\d+(?:\.\d+)?:1$/);
      }),
  );

  it.effect(
    "ignores corrupt file-binding grants and replaces them cleanly on rebind",
    () =>
      Effect.gen(function* () {
        const { fs, pathService, root, pageDir } = yield* makeWorkspacePage({
          init: false,
        });
        yield* startLog(pageDir);
        const second = pathService.join(root, "second.md");
        yield* fs.writeFileString(second, "second\n");

        const pageRecord = pathService.join(pageDir, FILE_BINDINGS_FILE);
        yield* fs.writeFileString(pageRecord, "{corrupt");

        const hostPath = yield* hostBindingsPath(pageDir);
        yield* fs.makeDirectory(pathService.dirname(hostPath), {
          recursive: true,
        });
        yield* fs.writeFileString(hostPath, "{corrupt");

        assert.deepStrictEqual(yield* boundPaths(pageDir), new Map());
        yield* bindFile(pageDir, "second", second);
        assert.deepStrictEqual([...(yield* boundPaths(pageDir)).keys()], ["second"]);

        yield* unbindFile(pageDir, "second");
        assert.deepStrictEqual(yield* boundPaths(pageDir), new Map());
      }),
  );
});
