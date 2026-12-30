/** `seen` and `last_visit` read-state contracts across served state, `page state`, and publications. */
import { BunServices } from "@effect/platform-bun";
import { describe, expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Path } from "effect";
import { LiveAgentsLayer } from "../agents/live-layer";
import { cmdPageState, type WholePageState } from "../commands/page-state";
import { capturePageSnapshot } from "../pages/snapshot";
import { cmdInit } from "../pages/vendoring";
import { activateSource } from "../records/activation";
import { readEvents } from "../records/events";
import { withPageTransaction } from "../records/transaction";
import { parseSourceDocument } from "../source/html";
import { latestRevision } from "../source/revisions";
import { ServingRuntime } from "./runtime";

const PAGE = `<!doctype html>
<html lang="en">
<head><title>Seen contract</title></head>
<body>
<main>
<section id="plan"><h2>Plan</h2><p>Initial revision body.</p></section>
</main>
</body>
</html>
`;

const TestLayer = ServingRuntime.layer.pipe(
  Layer.provideMerge(LiveAgentsLayer),
  Layer.provideMerge(BunServices.layer),
);

const setupPage = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const root = yield* fs.realPath(
    yield* fs.makeTempDirectoryScoped({ prefix: "leaf-seen-test-" }),
  );
  const pageDir = pathService.join(root, "page");
  yield* cmdInit(pageDir, { selected: ["reading"] });
  yield* fs.writeFileString(pathService.join(pageDir, "index.html"), PAGE);
  return pageDir;
});

const revise = Effect.fnUntraced(function* (pageDir: string, words: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const indexPath = pathService.join(pageDir, "index.html");
  const current = yield* fs.readFileString(indexPath);
  yield* fs.writeFileString(
    indexPath,
    current.replace("</main>", `<p>${words}</p></main>`),
  );
  const activated = yield* activateSource(pageDir);
  expect(activated.error).toBeNull();
  return activated.revision!;
});

const readServed = Effect.fnUntraced(function* (
  pageDir: string,
  publication?: { readonly agent: string },
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const html = yield* fs.readFileString(pathService.join(pageDir, "index.html"));
  const rev = latestRevision(yield* readEvents(pageDir))!;
  const snapshot = yield* capturePageSnapshot(pageDir, parseSourceDocument(html), rev, {
    url: "/",
    process: false,
    publication,
  });
  return snapshot.state;
});

describe("server/serving/seen", () => {
  it.live(
    "marks changes since the newest revision a tab showed and ignores older tabs",
    () =>
      Effect.gen(function* () {
        const pageDir = yield* setupPage;
        const first = (yield* activateSource(pageDir)).revision!;
        expect((yield* readServed(pageDir)).seen).toBeNull();

        const { record: seen } = yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendAdmitted({ kind: "seen", author: "user", revision: first }),
        );
        expect(seen.attention).toBe(false);

        const second = yield* revise(
          pageDir,
          "A revision the user has not been shown.",
        );
        const state = yield* readServed(pageDir);
        expect(state.seen?.revision).toBe(first);
        expect(state.seen?.url.startsWith(`/revisions/r${first}-`)).toBe(true);
        expect(state.active?.revision).toBe(second);

        yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendAdmitted({ kind: "seen", author: "user", revision: second }),
        );
        expect((yield* readServed(pageDir)).last_visit?.revision).toBe(first);

        // A tab still showing the older revision moves nothing back.
        yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendAdmitted({ kind: "seen", author: "user", revision: first }),
        );
        const afterOlder = yield* readServed(pageDir);
        expect(afterOlder.seen).toEqual(afterOlder.active);
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live("refuses a seen event naming a revision the page does not hold", () =>
    Effect.gen(function* () {
      const pageDir = yield* setupPage;
      yield* activateSource(pageDir);
      const refused = yield* withPageTransaction(pageDir, {}, (tx) =>
        tx.appendAdmitted({ kind: "seen", author: "user", revision: 9 }),
      ).pipe(Effect.flip);
      expect(refused._tag).toBe("RefusedError");
      expect(refused.message).toMatch(/revision/i);
    }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live(
    "exposes seen { revision, label } in page state beside the active revision",
    () =>
      Effect.gen(function* () {
        const pageDir = yield* setupPage;
        const first = (yield* activateSource(pageDir)).revision!;
        expect(((yield* cmdPageState(pageDir)) as WholePageState).seen).toBeNull();

        yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendAdmitted({ kind: "seen", author: "user", revision: first }),
        );
        yield* revise(pageDir, "A revision the user has not been shown.");

        const after = (yield* cmdPageState(pageDir)) as WholePageState;
        expect(after.seen).toEqual({ revision: first, label: "Unpublished" });
        expect(after.active!.revision).toBeGreaterThan(after.seen!.revision);
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live("strips seen and last_visit from a hosted publication", () =>
    Effect.gen(function* () {
      const pageDir = yield* setupPage;
      const first = (yield* activateSource(pageDir)).revision!;
      yield* withPageTransaction(pageDir, {}, (tx) =>
        tx.appendAdmitted({ kind: "seen", author: "user", revision: first }),
      );
      yield* revise(pageDir, "A revision the author has not been shown.");

      expect((yield* readServed(pageDir)).seen?.revision).toBe(first);
      const hosted = yield* readServed(pageDir, { agent: "Claude" });
      expect(hosted.seen).toBeNull();
      expect(hosted.last_visit).toBeNull();
    }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );
});
