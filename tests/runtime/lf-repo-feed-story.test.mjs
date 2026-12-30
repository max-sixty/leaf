import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { tabKey } from "/runtime/state/storage.js";
import { acceptData } from "/runtime/host/data.js";
import { notifyDataSubscribers } from "./data-delivery.mjs";
import "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { mountTree } from "./mount-tree.mjs";
import { afterDraw } from "./chrome-root.mjs";
import { adoptRegistry } from "/runtime/state/registry.js";
import { OpenThread, ThreadAction } from "/runtime/threads.js";
import RepoFeedWidget, {
  CollectStories,
  DatumThreads,
  FeedDistance,
  FeedTopic,
  RepoFeed,
  StoryAges,
} from "../fixtures/pages/github-discoveries.page/widgets/lf-repo-feed.js";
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
// The stories as the reading Leaf hands the feed, which it compares as itself.
const reading = Object.freeze({ value, origin: null });

const baseProps = {
  id: "repo-feed",
  value: reading,
  readonly: false,
};

const story = (run, filters) =>
  Effect.gen(function* () {
    const props = { ...baseProps };
    const steps = yield* Story.make(RepoFeed, props);
    steps.shared(FeedDistance, filters?.distance ?? "all");
    steps.shared(FeedTopic, filters?.topic ?? "all");
    steps.shared(StoryAges, {});
    steps.shared(DatumThreads, { 1: "discussion" });
    run(steps, props);
  }).pipe(Effect.scoped, Effect.runSync);

// The tab keeps `distance` and `topic` via `FeedDistance` and `FeedTopic`.
test("browsing the captured feed reads no GitHub connection and starts no thread", () =>
  story((s, props) => {
    s.send({ _tag: "ReachedMore" }).expectNone();
    assert.equal(s.model.limit, 24);
    const keepTopic = FeedTopic.set(props, "data");
    s.send({ _tag: "ChoseFilter", field: "topic", value: "data" })
      .expectExact(keepTopic)
      .resolve(keepTopic, Component.noop);
    assert.equal(s.model.limit, 12);
    s.shared(FeedTopic, "data");
    const keepDistanceAll = FeedDistance.set(props, "all");
    const keepTopicAll = FeedTopic.set(props, "all");
    s.send({ _tag: "RequestedReveal", id: 1, key: "14" })
      .expectExact(keepDistanceAll, keepTopicAll)
      .resolve(keepDistanceAll, Component.noop)
      .resolve(keepTopicAll, Component.noop);
    assert.equal(s.model.limit, 15);
    assert.deepEqual(s.model.shown, { id: 1, at: "14" });
  }));

test("the feed opens on the filters the tab kept, and on every story for one it can't read", () => {
  const id = "corrupt-feed";
  sessionStorage.setItem(tabKey(id, "page", "kept", "distance"), "3");
  sessionStorage.setItem(tabKey(id, "page", "kept", "topic"), JSON.stringify("data"));
  documentRuntime.registry.refresh(FeedDistance.family({ id }));
  documentRuntime.registry.refresh(FeedTopic.family({ id }));
  assert.deepEqual(
    [readAtom(FeedDistance.family({ id })), readAtom(FeedTopic.family({ id }))],
    ["all", "data"],
  );
});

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
      .send({ _tag: "ReadFeed", shown: reading, pending: live })
      .expectNone();
    assert.equal(s.model.reading.shown, reading);
    const previousLimit = s.model.limit;
    s.send({ _tag: "ClickedNews" }).expectNone();
    assert.equal(s.model.limit, previousLimit + 1);
    assert.equal(s.model.release, 1);
    // The stories the feed collected came from no source.
    assert.deepEqual(s.model.live, { value: live, origin: null });
    s.send({ _tag: "ReadFeed", shown: s.model.live, pending: null }).expectNone();
    assert.equal(s.model.reading.shown, s.model.live);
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
            item: "2",
          },
        }),
      )
      .resolve(ThreadAction, "admitted");
  }));

// The cards a feed draws are its data on a Leaf page, each naming the stories it shows
// (`extending-leaf.md`, "Verbs, `state`, questions, and bound data"), so a draw that
// takes every card away leaves none of them data.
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
  // The feed's element, which its loading view draws until the module arrives and the
  // feed's own view draws after.
  const feed = () =>
    /** @type {HTMLElement} */ (container.querySelector("lf-repo-feed"));
  assert.ok(feed());
  // The feed's data: how many cards it draws as data, and the sources and revisions
  // they name.
  const data = () => {
    const cards = [...feed().querySelectorAll("[data-lf-projection][data-lf-item]")];
    const named = cards.map(
      (card) => `${card.dataset.lfSource}@${card.dataset.lfSourceRevision}`,
    );
    return [cards.length, [...new Set(named)]];
  };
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
    await reads([12, ["discoveries@rev-2"]]);
    await setFeedData(null);
    await reads([0, []]);
    assert.equal(feed().querySelector("[data-lf-item]"), null);
  } finally {
    tree.close();
    container.remove();
  }
});
