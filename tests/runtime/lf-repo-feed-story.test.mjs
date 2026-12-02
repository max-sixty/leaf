import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { KeepInTab, ShowHeld } from "/runtime/widget-services.js";
import { OpenThread, ThreadAction } from "/runtime/threads.js";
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
      .expectExact(KeepInTab.make({ name: "topic", value: "data" }))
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
      .expectExact(ShowHeld.make())
      .resolve(ShowHeld, Component.noop);
    assert.equal(s.model.limit, previousLimit + 1);
    s.send({ _tag: "ReadFeed", shown: live, pending: null }).expectNone();
    assert.equal(s.model.reading.shown, live);
  }));

test("discussing a story opens its existing discussion or starts a thread on its GitHub id", () =>
  story((s) => {
    s.send({ _tag: "ClickedDiscuss", id: "1" })
      .expectExact(OpenThread.make({ thread: "discussion", part: "reply" }))
      .resolve(OpenThread, undefined);
    s.send({ _tag: "ClickedDiscuss", id: "2" })
      .expectExact(
        ThreadAction.make({
          action: {
            kind: "start",
            text: "How does “Release 2” in owner/repo connect to my work?\n\nhttps://github.com/owner/repo/releases/2",
            anchor: { section: "repo-feed", datum: "2" },
          },
        }),
      )
      .resolve(ThreadAction, "admitted");
  }));
