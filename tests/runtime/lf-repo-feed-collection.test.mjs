import assert from "node:assert/strict";
import test from "node:test";
import { Effect, Layer, Stream } from "/vendor/effect-ui.js";
import { FetchFromConnection, Generate } from "/runtime/effect-widget.js";
import { initialScan } from "../fixtures/pages/github-discoveries.page/github-feed.js";
import profile from "../fixtures/pages/github-discoveries.page/profile.js";
import { CollectStories } from "../fixtures/pages/github-discoveries.page/widgets/lf-repo-feed.js";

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
      value: {
        fetched_at: release.published_at,
        method: "Example",
        coverage: "Example",
        items: [],
      },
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
