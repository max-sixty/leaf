/**
 * Contract tests for `seen` / `last_visit` read-state semantics across event
 * admission, served browser state (`buildServedReading`), `leaf page state`,
 * and hosted publication snapshots.
 *
 * A `seen` event names the live revision a visible tab presented (`events.md`,
 * "Read state"); served `seen` is the newest one named, older tabs never move
 * `seen` backwards, unknown revisions are refused, `page state` exposes
 * `{ revision, label }`, and hosted publications strip both `seen` and
 * `last_visit`.
 */
import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import { describe, expect, it } from "vitest";
import { LiveAgentsLayer } from "../agents/live-layer";
import { Presence } from "../agents/presence";
import { cmdPageState, type WholePageState } from "../commands/page-state";
import { cmdInit } from "../pages/vendoring";
import { activateSource } from "../records/activation";
import { readEvents } from "../records/events";
import { withPageTransaction } from "../records/transaction";
import { readData } from "../source/data";
import { grantedFiles } from "../source/file-bindings";
import {
  type LoadedRevision,
  listRevisions,
  loadRevision,
} from "../source/revisions";
import { buildServedReading, neededRevisions } from "./served-page";

const PAGE = `<!doctype html>
<html lang="en">
<head><title>Seen contract</title></head>
<body>
<main>
<section id="plan">
  <h2>Plan</h2>
  <p>Initial revision body.</p>
</section>
</main>
</body>
</html>
`;

const makeTestLayer = (stateHome: string) =>
  LiveAgentsLayer.pipe(
    Layer.provideMerge(
      ConfigProvider.layer(
        ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: stateHome }),
      ),
    ),
    Layer.provideMerge(BunServices.layer),
  );

const setupPage = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const root = yield* fs.realPath(
    yield* fs.makeTempDirectoryScoped({ prefix: "leaf-seen-test-" }),
  );
  const pageDir = pathService.join(root, "page");
  const stateHome = pathService.join(root, "state");
  yield* fs.makeDirectory(stateHome, { recursive: true });
  return { root, pageDir, stateHome };
});

const revise = Effect.fn("seenTest.revise")(function* (
  pageDir: string,
  words: string,
) {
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
  expect(activated.revision).not.toBeNull();
  return activated.revision!;
});

const readServed = Effect.fn("seenTest.readServed")(function* (
  pageDir: string,
  publication?: { readonly agent: string },
) {
  const presence = yield* Presence;
  const events = yield* readEvents(pageDir);
  const allRevs = listRevisions(events);
  const activeRevision = allRevs.at(-1) ?? null;
  const needed = neededRevisions(events, activeRevision, { publication });
  const revisions = new Map<number, LoadedRevision>();
  for (const rev of needed) {
    revisions.set(rev, yield* loadRevision(pageDir, rev, events));
  }
  const activeLoaded =
    activeRevision !== null ? (revisions.get(activeRevision) ?? null) : null;
  const { work } = yield* presence.readWork(pageDir, events);
  const pagePresence = yield* presence.presence(pageDir, events, {
    process: false,
  });
  const data =
    activeLoaded !== null
      ? yield* readData(pageDir, activeLoaded.reading.registry)
      : { version: "empty", sources: {} };
  const files = yield* grantedFiles(pageDir);
  const state = buildServedReading({
    now: "2026-06-01T12:00:00+00:00",
    taken: 1780315200,
    activeRevision,
    events,
    allRevisions: new Set(allRevs),
    revisions,
    work,
    data,
    files,
    presence: pagePresence,
    ...(publication !== undefined ? { publication } : {}),
  });
  if (state.seen !== null) {
    expect(typeof state.seen.revision).toBe("number");
    expect(typeof state.seen.url).toBe("string");
    expect(typeof state.seen.label).toBe("string");
    expect(typeof state.seen.activated_at).toBe("string");
    expect(typeof state.seen.executable).toBe("string");
  }
  return state;
});

describe("server/serving/seen", () => {
  it("marks changes since the newest revision a tab showed and ignores older tabs", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { pageDir, stateHome } = yield* setupPage;
          const layer = makeTestLayer(stateHome);
          yield* Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const pathService = yield* Path.Path;
            yield* cmdInit(pageDir, { selected: ["reading"] });
            yield* fs.writeFileString(pathService.join(pageDir, "index.html"), PAGE);

            const activated = yield* activateSource(pageDir);
            expect(activated.error).toBeNull();
            const first = activated.revision!;
            expect((yield* readServed(pageDir)).seen).toBeNull();

            const { record: seen } = yield* withPageTransaction(pageDir, {}, (tx) =>
              tx.appendAdmitted({
                kind: "seen",
                author: "user",
                revision: first,
              }),
            );
            // Bookkeeping: it wakes no agent and owes no answer.
            expect(seen.attention).toBe(false);

            const second = yield* revise(
              pageDir,
              "A revision the user has not been shown.",
            );

            const state = yield* readServed(pageDir);
            expect(state.seen?.revision).toBe(first);
            // The browser fetches the base document from the revision's own address.
            expect(state.seen?.url.startsWith(`/revisions/r${first}-`)).toBe(true);
            expect(state.active?.revision).toBe(second);

            yield* withPageTransaction(pageDir, {}, (tx) =>
              tx.appendAdmitted({
                kind: "seen",
                author: "user",
                revision: second,
              }),
            );
            // Once they have seen the live revision, their visit before it stays to compare with.
            expect((yield* readServed(pageDir)).last_visit?.revision).toBe(first);

            // A tab still showing the older revision moves nothing back.
            yield* withPageTransaction(pageDir, {}, (tx) =>
              tx.appendAdmitted({
                kind: "seen",
                author: "user",
                revision: first,
              }),
            );
            const afterOlder = yield* readServed(pageDir);
            expect(afterOlder.seen).toEqual(afterOlder.active);
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("refuses a seen event naming a revision the page does not hold", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { pageDir, stateHome } = yield* setupPage;
          const layer = makeTestLayer(stateHome);
          yield* Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const pathService = yield* Path.Path;
            yield* cmdInit(pageDir, { selected: ["reading"] });
            yield* fs.writeFileString(pathService.join(pageDir, "index.html"), PAGE);
            yield* activateSource(pageDir);

            const refused = yield* withPageTransaction(pageDir, {}, (tx) =>
              tx.appendAdmitted({ kind: "seen", author: "user", revision: 9 }),
            ).pipe(Effect.flip);
            expect(refused._tag).toBe("EventRefusedError");
            expect(refused.message).toMatch(/revision/i);
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("exposes seen { revision, label } in page state beside the active revision", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { pageDir, stateHome } = yield* setupPage;
          const layer = makeTestLayer(stateHome);
          yield* Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const pathService = yield* Path.Path;
            yield* cmdInit(pageDir, { selected: ["reading"] });
            yield* fs.writeFileString(pathService.join(pageDir, "index.html"), PAGE);

            const first = (yield* activateSource(pageDir)).revision!;
            const before = (yield* cmdPageState(pageDir)) as WholePageState;
            expect(before.seen).toBeNull();

            yield* withPageTransaction(pageDir, {}, (tx) =>
              tx.appendAdmitted({ kind: "seen", author: "user", revision: first }),
            );
            yield* revise(pageDir, "A revision the user has not been shown.");

            const after = (yield* cmdPageState(pageDir)) as WholePageState;
            expect(after.seen).toEqual({ revision: first, label: "Draft" });
            expect(after.active).not.toBeNull();
            expect(after.active!.revision).toBeGreaterThan(after.seen!.revision);
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("strips seen and last_visit from a hosted publication", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { pageDir, stateHome } = yield* setupPage;
          const layer = makeTestLayer(stateHome);
          yield* Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const pathService = yield* Path.Path;
            yield* cmdInit(pageDir, { selected: ["reading"] });
            yield* fs.writeFileString(pathService.join(pageDir, "index.html"), PAGE);

            const first = (yield* activateSource(pageDir)).revision!;
            yield* withPageTransaction(pageDir, {}, (tx) =>
              tx.appendAdmitted({ kind: "seen", author: "user", revision: first }),
            );
            yield* revise(pageDir, "A revision the author has not been shown.");

            const live = yield* readServed(pageDir);
            expect(live.seen?.revision).toBe(first);

            const hosted = yield* readServed(pageDir, { agent: "Claude" });
            expect(hosted.seen).toBeNull();
            expect(hosted.last_visit).toBeNull();
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });
});
