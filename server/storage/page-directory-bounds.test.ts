/**
 * A page's directory holds Leaf's own files beside the author's, and whatever it holds,
 * Leaf reads its revisions from it and writes the page's state in it, and nowhere else.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  ConfigProvider,
  Effect,
  FileSystem,
  Layer,
  Path,
  type PlatformError,
} from "effect";
import { LiveAgentsLayer } from "../agents/live-layer";
import { runMainCli } from "../commands/cli-test-helpers";
import { cmdPageState } from "../commands/page-state";
import { cmdInit, renewPage } from "../pages/vendoring";
import { RefusedError } from "../platform/refusals";
import { activateSource } from "../records/activation";
import { readEvents } from "../records/events";
import { FILE_BINDINGS_RECORD, bindFile } from "../source/file-bindings";
import {
  manifestPath,
  readRevisionArtifact,
  revisionEvents,
} from "../source/revisions";
import {
  EVENTS_FILE,
  FILE_BINDINGS_FILE,
  REVISIONS_DIR,
  canonicalPath,
  resolvePageDir,
} from "../storage/files";

const PAGE =
  '<!doctype html><html lang="en"><head><title>t</title></head><body><main><section id="plan"><h2>Plan</h2><p>Body.</p></section></main></body></html>';

const makeEnvLayer = (stateHome: string) =>
  LiveAgentsLayer.pipe(
    Layer.provideMerge(
      ConfigProvider.layer(ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: stateHome })),
    ),
    Layer.provideMerge(BunServices.layer),
  );

type BoundsEnv = Layer.Success<ReturnType<typeof makeEnvLayer>>;

const inPage = <A, E>(
  prefix: string,
  body: (
    pageDir: string,
    dir: string,
  ) => Effect.Effect<A, E, BoundsEnv | import("effect/Scope").Scope>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix });
    const stateHome = pathService.join(dir, "state");
    return yield* Effect.gen(function* () {
      const pageDir = pathService.join(dir, "page");
      yield* cmdInit(pageDir, { selected: ["default"] });
      yield* fs.writeFileString(pathService.join(pageDir, "index.html"), PAGE);
      return yield* body(yield* canonicalPath(pageDir), dir);
    }).pipe(Effect.provide(makeEnvLayer(stateHome)));
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

const cliEnv = (stateHome: string): Record<string, string | undefined> => ({
  XDG_STATE_HOME: stateHome,
  CLAUDE_CODE_SESSION_ID: undefined,
  CODEX_THREAD_ID: undefined,
  PI_SESSION_ID: undefined,
  ANTIGRAVITY_CONVERSATION_ID: undefined,
  LEAF_SESSION_ID: undefined,
});

const snapshotDir = Effect.fnUntraced(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const out: Record<string, Uint8Array | null> = {};
  const walk = Effect.fnUntraced(function* (
    current: string,
  ): Effect.fn.Return<void, PlatformError.PlatformError> {
    const entries = [...(yield* fs.readDirectoryEntries(current))].sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    for (const entry of entries) {
      const full = pathService.join(current, entry.name);
      const rel = pathService.relative(directory, full);
      if (entry.type === "Directory") {
        out[rel] = null;
        yield* walk(full);
      } else if (entry.type === "File") {
        out[rel] = yield* fs.readFile(full);
      } else {
        out[rel] = null;
      }
    }
  });
  yield* walk(directory);
  return out;
});

const appendRawLine = Effect.fnUntraced(function* (
  pageDir: string,
  event: Readonly<Record<string, unknown>>,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const logPath = pathService.join(pageDir, EVENTS_FILE);
  const existing = yield* fs.readFileString(logPath);
  yield* fs.writeFileString(logPath, `${existing}${JSON.stringify(event)}\n`);
});

describe("storage/page-directory-bounds", () => {
  for (const name of ["events.jsonl", "files.json", "revisions"] as const) {
    it.live(
      `refuses a page with a symbolic link in place of Leaf's own file (${name})`,
      () =>
        inPage(`leaf-bounds-link-${name.replace(".", "-")}-`, (pageDir, dir) =>
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const pathService = yield* Path.Path;
            yield* bindFile(pageDir, "notes", pathService.join(pageDir, "index.html"));
            yield* fs.makeDirectory(pathService.join(pageDir, REVISIONS_DIR), {
              recursive: true,
            });
            const outside = pathService.join(dir, "outside");
            yield* fs.makeDirectory(outside, { recursive: true });

            const link =
              name === "files.json"
                ? FILE_BINDINGS_RECORD.file(
                    pathService.join(pageDir, FILE_BINDINGS_FILE),
                    pathService,
                  )
                : pathService.join(pageDir, name);
            const moved = pathService.join(outside, pathService.basename(link));
            yield* fs.rename(link, moved);
            yield* fs.symlink(moved, link);
            const before = yield* snapshotDir(outside);

            // `page state` goes through `resolvePageDir` before `cmdPageState`.
            const stateErr = yield* Effect.flip(
              resolvePageDir(pageDir).pipe(Effect.flatMap((p) => cmdPageState(p))),
            );
            assert.instanceOf(stateErr, RefusedError);
            assert.include(stateErr.reason, `${link} is a symbolic link`);

            // `page init` without `--package` takes `cmdInit(pageDir)` directly.
            const initDefaultErr = yield* Effect.flip(cmdInit(pageDir));
            assert.instanceOf(initDefaultErr, RefusedError);
            assert.include(initDefaultErr.reason, `${link} is a symbolic link`);

            const logBefore = yield* fs.readFile(
              pathService.join(pageDir, EVENTS_FILE),
            );
            const reinitErr = yield* Effect.flip(
              cmdInit(pageDir, { selected: ["default", "reading"] }),
            );
            assert.instanceOf(reinitErr, RefusedError);
            assert.include(reinitErr.reason, "is a symbolic link");

            const renewed = yield* renewPage(pageDir, null);
            assert.isNotNull(renewed);
            assert.include(renewed!.text, "is a symbolic link");

            assert.deepStrictEqual(
              yield* fs.readFile(pathService.join(pageDir, EVENTS_FILE)),
              logBefore,
            );
            assert.deepStrictEqual(yield* snapshotDir(outside), before);
          }),
        ),
    );
  }

  for (const linked of ["pages", "page"] as const) {
    it.live(
      `works end-to-end when a page is reached through a symlink (${linked})`,
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: `leaf-bounds-reached-${linked}-`,
          });
          const env = cliEnv(pathService.join(dir, "state"));

          const kept = pathService.join(dir, "kept");
          yield* fs.makeDirectory(kept, { recursive: true });
          let page: string;
          if (linked === "pages") {
            yield* fs.symlink(kept, pathService.join(dir, "pages"));
            page = pathService.join(dir, "pages", "plan");
          } else {
            page = pathService.join(dir, "plan");
            yield* fs.symlink(kept, page);
          }

          const notes = pathService.join(dir, "notes.txt");
          yield* fs.writeFileString(notes, "Outside the page\n");

          for (const command of [
            ["page", "init", page],
            ["file", "bind", page, "notes", notes],
          ] as const) {
            const done = yield* runMainCli(command, { env });
            assert.strictEqual(done.exitCode, 0, done.stderr || done.stdout);
          }

          yield* fs.writeFileString(pathService.join(page, "index.html"), PAGE);
          const state = yield* runMainCli(["page", "state", page], { env });
          assert.strictEqual(state.exitCode, 0, state.stderr || state.stdout);
          const read = JSON.parse(state.stdout) as {
            source: { live: boolean };
            active: { revision: number };
            files: { notes: { path: string } };
          };
          assert.isTrue(read.source.live);
          assert.strictEqual(read.active.revision, 1);
          assert.strictEqual(read.files.notes.path, yield* fs.realPath(notes));

          const artifact = yield* readRevisionArtifact(page, 1);
          assert.strictEqual(new TextDecoder().decode(artifact.html), PAGE);
        }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    );
  }

  for (const by of ["manifest", "link"] as const) {
    it.live(`refuses a revision that brings a file from outside its page (${by})`, () =>
      inPage(`leaf-bounds-outside-${by}-`, (pageDir, dir) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const outside = pathService.join(dir, "outside.txt");
          yield* fs.writeFileString(outside, "Not the page's\n");
          const authored = pathService.join(pageDir, "page");
          yield* fs.makeDirectory(authored, { recursive: true });
          yield* fs.writeFileString(
            pathService.join(authored, "notes.txt"),
            "The page's own\n",
          );

          const activated = yield* activateSource(pageDir);
          assert.strictEqual(activated.revision, 1);

          const events = yield* readEvents(pageDir);
          const revName = revisionEvents(events).get(1)?.activation;
          assert.isDefined(revName);

          const held = pathService.join(pageDir, REVISIONS_DIR);
          const stored = manifestPath(pageDir, revName!, pathService);
          const manifest = JSON.parse(yield* fs.readFileString(stored)) as {
            html: string;
            layer?: { packages?: ReadonlyArray<string> };
            resources: Record<string, string>;
          };

          if (by === "link") {
            const digest = manifest.resources["/page/notes.txt"]!.replace(
              /^sha256:/,
              "",
            );
            const captured = pathService.join(held, `${digest}.txt`);
            yield* fs.remove(captured);
            yield* fs.symlink(outside, captured);
          } else {
            const outsideStem = pathService.join(
              pathService.dirname(outside),
              pathService.basename(outside, pathService.extname(outside)),
            );
            manifest.resources["/page/notes.txt"] = pathService.relative(
              held,
              outsideStem,
            );
            yield* fs.writeFileString(stored, JSON.stringify(manifest));
          }

          const err = yield* Effect.flip(readRevisionArtifact(pageDir, 1));
          assert.instanceOf(err, RefusedError);
          assert.include(err.reason, "leads out of its `revisions/`");
        }),
      ),
    );
  }

  it.live(
    "refuses a hand-edited revision manifest naming a resource path outside the page",
    () =>
      inPage("leaf-bounds-manifest-path-", (pageDir) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const authored = pathService.join(pageDir, "page");
          yield* fs.makeDirectory(authored, { recursive: true });
          yield* fs.writeFileString(
            pathService.join(authored, "notes.txt"),
            "The page's own\n",
          );
          const activated = yield* activateSource(pageDir);
          assert.strictEqual(activated.revision, 1);

          const events = yield* readEvents(pageDir);
          const revName = revisionEvents(events).get(1)?.activation;
          assert.isDefined(revName);

          const stored = manifestPath(pageDir, revName!, pathService);
          const manifest = JSON.parse(yield* fs.readFileString(stored)) as {
            html: string;
            layer?: { packages?: ReadonlyArray<string> };
            resources: Record<string, string>;
          };
          const digest = manifest.resources["/page/notes.txt"]!;

          for (const named of [
            "/../../notes.txt",
            "/page/../../../notes.txt",
            "/notes.txt",
          ]) {
            yield* fs.writeFileString(
              stored,
              JSON.stringify({ ...manifest, resources: { [named]: digest } }),
            );
            const err = yield* Effect.flip(readRevisionArtifact(pageDir, 1));
            assert.instanceOf(err, RefusedError);
            assert.include(err.reason, "outside the page");
          }
        }),
      ),
  );

  for (const name of ["r2-../../site", "../../site-{digest}"] as const) {
    it.live(
      `passes by a tampered activation in the log naming anything outside revisions (${name})`,
      () =>
        inPage("leaf-bounds-activation-", (pageDir) =>
          Effect.gen(function* () {
            const activated = yield* activateSource(pageDir);
            assert.strictEqual(activated.revision, 1);

            const eventsBefore = yield* readEvents(pageDir);
            const live = revisionEvents(eventsBefore).get(1)?.activation;
            assert.isDefined(live);
            const digest = live!.slice(live!.indexOf("-") + 1);

            yield* appendRawLine(pageDir, {
              kind: "activation",
              author: "page",
              id: "outside",
              ts: "2026-12-01T00:00:00Z",
              revision: 2,
              activation: name.replace("{digest}", digest),
            });

            yield* resolvePageDir(pageDir).pipe(Effect.flatMap((p) => cmdPageState(p)));

            const eventsAfter = yield* readEvents(pageDir);
            const revMap = revisionEvents(eventsAfter);
            assert.deepStrictEqual(
              Object.fromEntries(
                [...revMap.entries()].map(([rev, ev]) => [
                  rev,
                  `${ev.activation}.html`,
                ]),
              ),
              { 1: `${live}.html` },
            );
          }),
        ),
    );
  }
});
