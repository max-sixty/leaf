import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Effect, Layer, Stream } from "/vendor/effect-ui.js";
import {
  FetchFromConnection,
  Generate,
  KeepInTab,
  OpenThread,
  StartThread,
} from "/runtime/widget-services.js";
import { initialScan } from "../../examples/github-discoveries.page/github-feed.js";
import profile from "../../examples/github-discoveries.page/profile.js";
import {
  CollectStories,
  RepoFeed,
} from "../../examples/github-discoveries.page/widgets/lf-repo-feed.js";

const value = {
  fetched_at: "2026-11-29T00:00:00Z",
  method: "Example",
  coverage: "Example",
  items: Array.from({ length: 15 }, (_, index) => ({
    id: String(index),
    repo: "owner/repo",
    title: `Release ${index}`,
    body: "",
    url: `https://github.com/owner/repo/releases/${index}`,
    source_url: `https://github.com/owner/repo/releases/${index}`,
    at: "2026-11-29T00:00:00Z",
    author: "maintainer",
    kind: "release",
    additions: 0,
    deletions: 0,
    files: 0,
    distance: "nearby",
    topic: "tools",
    commentary: "Something to try.",
    reason: "A followed owner.",
    headline: `Release ${index}`,
    angle: "release",
    retrieval_score: 1,
    score_components: [],
  })),
};

const story = (run) =>
  Effect.gen(function* () {
    const steps = yield* Story.make(RepoFeed, {
      host: {},
      id: "repo-feed",
      value,
      initialDistance: "all",
      initialTopic: "all",
      ages: {},
      presented: true,
      exhibit: false,
      threads: { 1: "discussion" },
    });
    steps.resolve(steps.pending[0].command, { _tag: "LoadedMarkdown", ready: true });
    run(steps);
  }).pipe(Effect.scoped, Effect.runSync);

test("browsing the captured feed reads no GitHub connection and starts no thread", () =>
  story((s) => {
    s.send({ _tag: "ReachedMore" }).expectNone();
    assert.equal(s.model.limit, 24);
    s.send({ _tag: "ChoseFilter", field: "topic", value: "data" })
      .expectExact(KeepInTab.make({ key: "repo-feed:topic", value: "data" }))
      .resolve(KeepInTab, undefined);
    assert.equal(s.model.limit, 12);
    s.send({ _tag: "RequestedReveal", key: "14" }).expectNone();
    assert.equal(s.model.topic, "all");
    assert.equal(s.model.limit, 15);
  }));

test("only an explicit request starts live exploration and a held refresh stays behind its notice", () =>
  story((s) => {
    s.send({ _tag: "ClickedRefresh" }).expectExact(CollectStories);
    const { scan } = s.pending[0].command.args;
    assert.equal(s.model.loading, true);
    s.send({ _tag: "ClickedMore" }).expectExact(CollectStories);
    const added = { ...value.items[0], id: "new" };
    const live = { ...value, items: [added, ...value.items] };
    s.next(CollectStories, {
      _tag: "SucceededCollection",
      live,
      scan,
      added: 1,
      reveal: false,
    })
      .end(CollectStories)
      .send({ _tag: "ReadFeed", shown: value, pending: live })
      .expectNone();
    assert.equal(s.model.reading.shown, value);
    const previousLimit = s.model.limit;
    s.send({ _tag: "ClickedNews" })
      .send({ _tag: "ReadFeed", shown: value, pending: live })
      .send({ _tag: "ClickedNews" })
      .expectNone();
    assert.equal(s.model.admit, live);
    assert.equal(s.model.limit, previousLimit);

    const later = { ...live };
    s.send({ _tag: "ReadFeed", shown: value, pending: later }).expectNone();
    assert.equal(s.model.admit, null);
    assert.equal(s.model.limit, previousLimit);

    s.send({ _tag: "ClickedNews" })
      .send({ _tag: "ReadFeed", shown: later, pending: null })
      .expectNone();
    assert.equal(s.model.reading.shown, later);
    assert.equal(s.model.admit, null);
    assert.equal(s.model.limit, previousLimit + 1);
  }));

test("discussing a story opens its existing discussion or starts a thread on its GitHub id", () =>
  story((s) => {
    s.send({ _tag: "ClickedDiscuss", id: "1" })
      .expectExact(OpenThread.make({ thread: "discussion", part: "reply" }))
      .resolve(OpenThread, undefined);
    s.send({ _tag: "ClickedDiscuss", id: "2" })
      .expectExact(
        StartThread.make({
          text: "How does “Release 2” in owner/repo connect to my work?\n\nhttps://github.com/owner/repo/releases/2",
          anchor: { section: "repo-feed", datum: "2" },
        }),
      )
      .resolve(StartThread, "admitted");
  }));

test("live exploration collects a release alongside a starred repo with no push date", async () => {
  const repo = (name) => ({
    full_name: name,
    html_url: `https://github.com/${name}`,
    owner: { login: name.split("/")[0] },
  });
  const familiar = repo(profile.contributed[0]);
  const empty = { ...repo("example/empty"), pushed_at: null };
  const release = {
    html_url: `${familiar.html_url}/releases/tag/v1`,
    published_at: "2026-11-29T00:00:00Z",
    name: "Release 1",
  };
  const routes = new Map([
    [`/users/${profile.login}/following?per_page=30`, []],
    [`/users/${profile.login}/starred?per_page=12&page=1`, [empty]],
    [`/repos/${familiar.full_name}`, familiar],
    [`/repos/${familiar.full_name}/releases?per_page=3`, [release]],
    [`/repos/${empty.full_name}/releases?per_page=3`, []],
    [`/repos/${empty.full_name}/readme`, null],
  ]);
  const services = Layer.merge(
    FetchFromConnection.toLayer(({ connection, path }) =>
      Effect.sync(() => {
        assert.equal(connection, "github");
        assert.ok(routes.has(path), `Unexpected GitHub request for ${path}`);
        const body = routes.get(path);
        return {
          status: body === null ? 404 : 200,
          headers: {},
          body: JSON.stringify(body),
        };
      }),
    ),
    Generate.toLayer(({ schema }) =>
      Effect.succeed({
        value: schema.properties.ids
          ? { ids: [release.html_url] }
          : {
              worth: true,
              headline: "A useful release",
              commentary: "Try the release.",
              topic: "tools",
              angle: "release",
            },
        model: "stub",
        usage: { inputTokens: null, outputTokens: null },
        durationMs: 0,
      }),
    ),
  );
  const result = await Effect.runPromise(
    CollectStories.make({
      scan: initialScan,
      value,
      distance: "all",
      refresh: true,
      reveal: false,
    }).stream.pipe(Stream.runCollect, Effect.provide(services)),
  );
  const message = result.at(-1);
  assert.equal(message._tag, "SucceededCollection", message.error);
  assert.equal(message.live.items[0].headline, "A useful release");
  assert.equal(
    message.scan.repositories.find(({ full_name }) => full_name === empty.full_name)
      .pushed_at,
    null,
  );
});
