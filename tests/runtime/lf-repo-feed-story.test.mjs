import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { Kept } from "/runtime/effect-widget.js";
import { acceptData, notifyDataSubscribers } from "/runtime/host/data.js";
import "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { mountTree } from "./mount-tree.mjs";
import { afterDraw } from "/runtime/readings/effect-root.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { OpenThread, ThreadAction } from "/runtime/threads.js";
import RepoFeedWidget, {
  CollectStories,
  RepoFeed,
  StoryAges,
} from "../../examples/github-discoveries.page/widgets/lf-repo-feed.js";
import { registerTestWidget } from "./test-widgets.mjs";

registerTestWidget("lf-repo-feed", RepoFeedWidget);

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

const story = (run, kept) =>
  Effect.gen(function* () {
    const steps = yield* Story.make(RepoFeed, {
      id: "repo-feed",
      value,
      exhibit: false,
      threads: { 1: "discussion" },
      ...(kept && { kept }),
    });
    steps.shared(StoryAges, {});
    run(steps);
  }).pipe(Effect.scoped, Effect.runSync);

// The tab keeps `distance` and `topic` via `Kept.set`.
test("browsing the captured feed reads no GitHub connection and starts no thread", () =>
  story((s) => {
    assert.deepEqual([s.model.distance, s.model.topic], ["all", "all"]);
    s.send({ _tag: "ReachedMore" }).expectNone();
    assert.equal(s.model.limit, 24);
    const keepTopic = Kept.set(
      { id: "repo-feed", name: "topic", scope: undefined },
      "data",
    );
    s.send({ _tag: "ChoseFilter", field: "topic", value: "data" })
      .expectExact(keepTopic)
      .resolve(keepTopic, Component.noop);
    assert.equal(s.model.topic, "data");
    assert.equal(s.model.limit, 12);
    const keepDistanceAll = Kept.set(
      { id: "repo-feed", name: "distance", scope: undefined },
      "all",
    );
    const keepTopicAll = Kept.set(
      { id: "repo-feed", name: "topic", scope: undefined },
      "all",
    );
    s.send({ _tag: "RequestedReveal", key: "14" })
      .expectExact(keepDistanceAll, keepTopicAll)
      .resolve(keepDistanceAll, Component.noop)
      .resolve(keepTopicAll, Component.noop);
    assert.equal(s.model.topic, "all");
    assert.equal(s.model.limit, 15);
  }));

test("the feed opens on the filters the tab kept, and on every story for one it can't read", () =>
  story((s) => assert.deepEqual([s.model.distance, s.model.topic], ["all", "data"]), {
    distance: 3,
    topic: "data",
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
    s.send({ _tag: "ClickedNews" }).expectNone();
    assert.equal(s.model.limit, previousLimit + 1);
    assert.equal(s.model.release, 1);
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
            datum: "2",
          },
        }),
      )
      .resolve(ThreadAction, "admitted");
  }));

// The cards a feed draws are its data on a Leaf page, named with the stories they show
// (`extending-leaf.md`, "Verbs, `state`, obligations, and bound data"), so a draw that
// takes every card away leaves none of them data, and the feed names no source.
test("a feed whose source empties leaves no card its data", async () => {
  let dataSeq = 0;
  adoptRegistry({
    "lf-repo-feed": {
      inputs: {
        stories: { contract: "discoveries", source: "source", property: "value" },
      },
    },
    $modules: { "lf-repo-feed": true },
    $data: { contracts: { discoveries: {} } },
  });
  const setFeedData = async (data) => {
    acceptData(
      {
        version: `feed-${++dataSeq}`,
        sources:
          data === null
            ? {}
            : {
                discoveries: {
                  contract: "discoveries",
                  revision: `rev-${dataSeq}`,
                  value: data,
                },
              },
      },
      dataSeq,
    );
    await notifyDataSubscribers();
  };
  await setFeedData(null);

  const container = document.createElement("div");
  document.body.append(container);
  const tpl = document.createElement("template");
  tpl.innerHTML =
    '<lf-repo-feed id="emptied-feed" source="discoveries"></lf-repo-feed>';
  const tree = mountTree(container, walkSource(tpl.content));
  const feed = /** @type {HTMLElement} */ (container.querySelector("lf-repo-feed"));
  assert.ok(feed);
  // The feed's data: how many cards it stamped, and the source and revision it names.
  const data = () => [
    feed.querySelectorAll("[data-lf-projection][data-lf-datum]").length,
    feed.dataset.lfSource ?? null,
    feed.dataset.lfSourceRevision ?? null,
  ];
  // Settles once the feed's data reads `expected`, or fails, naming it, if it hasn't in
  // ten seconds, hundreds of times what a draw takes.
  /** @param {unknown[]} expected */
  const reads = async (expected) => {
    const deadline = Date.now() + 10_000;
    while (JSON.stringify(data()) !== JSON.stringify(expected)) {
      if (Date.now() > deadline)
        throw new Error(`the feed's data read ${JSON.stringify(data())}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  try {
    await afterDraw(() => {});
    await setFeedData(value);
    // The feed draws its first batch of twelve cards.
    await reads([12, "discoveries", "rev-2"]);
    await setFeedData(null);
    await reads([0, null, null]);
    assert.equal(feed.querySelector("[data-lf-datum]"), null);
  } finally {
    tree.close();
    container.remove();
  }
});
