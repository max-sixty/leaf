/** A reading stream over one Leaf data source. Browsing stays in the tab and
 * creates no obligation. An explicit question starts agent work. Keyed story
 * cards keep comments and native disclosures attached by GitHub id.
 *
 * A Mount uses HeldReading against the committed list. It reports bound data and
 * resolves datum navigation once the requested card draws. A collection Command
 * takes one pass through GitHub with a copy of its retrieval state. Its progress
 * and result return to update, which decides what the feed draws next.
 */
import {
  Command,
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { declare, defineWidget, widgetProps } from "/runtime/effect-widget.js";
import {
  clockValue,
  HeldReading,
  pageLinks,
  readThreads,
  tabStore,
} from "/runtime/widget-api.js";
import {
  FetchFromConnection,
  Generate,
  KeepInTab,
  OpenThread,
  ShowHeld,
  StartThread,
  leafServices,
} from "/runtime/widget-services.js";
import { offerAttributes } from "/runtime/lib/controls.js";
import { loadMarkdown, renderMarkdown } from "/runtime/lib/markdown.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";

import { GitHubFeed, Scan, hasMore, initialScan } from "../github-feed.js";

const DISTANCES = new Map([
  ["all", "For you"],
  ["home", "Your repos"],
  ["nearby", "Nearby"],
  ["discovery", "Discover"],
]);
const TOPICS = new Map([
  ["all", "Everything"],
  ["agents", "Agents"],
  ["tools", "Dev tools"],
  ["data", "Data & languages"],
]);
const BATCH = 12;
const DAY = 86400000;
const date = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "America/Los_Angeles",
});

const byIdentity =
  () => (/** @type {unknown} */ left, /** @type {unknown} */ right) =>
    left === right;
const Host = Schema.instanceOf(HTMLElement).pipe(
  Schema.overrideToEquivalence(byIdentity),
);
const StoryItem = Schema.Struct({
  id: Schema.String,
  repo: Schema.String,
  title: Schema.String,
  body: Schema.String,
  url: Schema.String,
  at: Schema.String,
  author: Schema.String,
  kind: Schema.Literals(["pull_request", "release", "project"]),
  additions: Schema.Number,
  deletions: Schema.Number,
  files: Schema.Number,
  distance: Schema.String,
  topic: Schema.String,
  commentary: Schema.String,
  reason: Schema.String,
  headline: Schema.String,
  angle: Schema.String,
  retrieval_score: Schema.Number,
  score_components: Schema.Array(Schema.String),
  source_url: Schema.String,
});
const Feed = Schema.Struct({
  fetched_at: Schema.String,
  method: Schema.String,
  coverage: Schema.String,
  items: Schema.Array(StoryItem),
});
// Leaf identifies the bound delivery by object identity, even for equal data.
const Reading = Schema.NullOr(Feed).pipe(Schema.overrideToEquivalence(byIdentity));
const Filter = Schema.Literals(["distance", "topic"]);
const Filters = { distance: Schema.String, topic: Schema.String };
const ReadingChoice = Schema.Struct({ shown: Reading, pending: Reading });
const RepoFeedMessage = UiSchema.TaggedEnum({
  ReadFeed: ReadingChoice.fields,
  RequestedReveal: { key: Schema.String },
  ChoseFilter: { field: Filter, value: Schema.String },
  ClickedRefresh: {},
  ClickedMore: {},
  ReachedMore: {},
  ClickedNews: {},
  ClickedDiscuss: { id: Schema.String },
  OpenedSource: { id: Schema.String },
  LoadedMarkdown: { ready: Schema.Boolean },
  ProgressedCollection: { stage: Schema.String },
  SucceededCollection: {
    live: Feed,
    scan: Scan,
    added: Schema.Number,
    reveal: Schema.Boolean,
  },
  FailedCollection: { error: Schema.String, scan: Scan },
});
const M = RepoFeedMessage;
const RepoFeedProps = Schema.Struct({
  ...widgetProps,
  host: Host,
  id: Schema.String,
  value: Schema.optional(Reading),
  initialDistance: Schema.String,
  initialTopic: Schema.String,
  ages: Schema.Record(Schema.String, Schema.String),
  presented: Schema.Boolean,
  exhibit: Schema.Boolean,
  threads: Schema.Record(Schema.String, Schema.String),
});
const RepoFeedModel = Schema.Struct({
  ...Filters,
  limit: Schema.Number,
  reading: ReadingChoice,
  live: Reading,
  liveEnabled: Schema.Boolean,
  loading: Schema.Boolean,
  paused: Schema.Boolean,
  stage: Schema.String,
  error: Schema.String,
  exhausted: Schema.Boolean,
  scan: Scan,
  opened: Schema.Array(Schema.String),
  markdown: Schema.Boolean,
});

/** @param {typeof Reading.Type} value @param {{ distance: string, topic: string }} filters */
const filtered = (value, { distance, topic }) =>
  value?.items.filter(
    (item) =>
      (distance === "all" || item.distance === distance) &&
      (topic === "all" || item.topic === topic),
  ) ?? [];

const PresentFeed = Mount.makeStream(
  "PresentFeed",
  {
    args: {
      host: Host,
      value: Reading,
      live: Reading,
      shown: Reading,
      presented: Schema.Boolean,
      ...Filters,
      limit: Schema.Number,
      visible: Schema.Array(Schema.String),
      opened: Schema.Array(Schema.String),
      markdown: Schema.Boolean,
    },
  },
  (/** @type {HTMLElement} */ node, initial, changes) =>
    Stream.callback(
      (
        /** @type {Queue.Queue<typeof RepoFeedMessage.Type, import("/vendor/effect-ui.js").Cause.Done>} */ queue,
      ) =>
        Effect.gen(function* () {
          const { host } = initial;
          let current = initial;
          /** @type {typeof Reading.Type} */
          let output = null;
          /** @type {Map<string, PromiseWithResolvers<void>>} */
          const reveals = new Map();
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              for (const reveal of reveals.values()) reveal.resolve();
            }),
          );
          declare(node, {
            lfRevealDatum: (key) => {
              if (
                current.visible.includes(key) ||
                !current.shown?.items.some((item) => item.id === key)
              )
                return null;
              const pending = reveals.get(key);
              if (pending) return pending.promise;
              const reveal = Promise.withResolvers();
              reveals.set(key, reveal);
              Queue.offerUnsafe(queue, M.RequestedReveal({ key }));
              return reveal.promise;
            },
          });

          const presentations = changes.pipe(
            Stream.tap((args) =>
              Effect.sync(() => {
                current = args;
                const { live, shown, visible } = args;
                if (live && live !== output) {
                  output = live;
                  Reflect.set(host, "stories", live);
                  host.dispatchEvent(new Event("change"));
                }
                if (shown) {
                  host.dispatchEvent(
                    new CustomEvent("drawn", {
                      detail: { value: shown === live ? null : shown },
                    }),
                  );
                }
                for (const [key, reveal] of reveals) {
                  if (
                    visible.includes(key) ||
                    !shown?.items.some((item) => item.id === key)
                  ) {
                    reveal.resolve();
                    reveals.delete(key);
                  }
                }
              }),
            ),
          );
          const wakes = yield* Queue.sliding(1);
          /** @type {HeldReading<typeof Reading.Type>} */
          const held = yield* Effect.acquireRelease(
            Effect.sync(
              () =>
                new HeldReading(
                  host,
                  () => [...node.querySelectorAll(".feed-list")],
                  () => Queue.offerUnsafe(wakes, undefined),
                ),
            ),
            (reading) => Effect.sync(reading.dispose),
          );
          const readings = Stream.zipLatestWith(
            presentations,
            Stream.fromQueue(wakes).pipe(Stream.prepend([undefined])),
            (args) => {
              const { value, shown, limit } = args;
              const incoming = filtered(value, args);
              const prefix = filtered(shown, args).slice(0, limit);
              if (
                !value ||
                prefix.every((item, index) => item.id === incoming[index]?.id)
              )
                held.release();
              const next = held.hold(value);
              return M.ReadFeed({
                shown: next,
                pending: next === value ? null : value,
              });
            },
          );
          yield* Stream.runForEach(readings, (reading) =>
            Effect.sync(() => Queue.offerUnsafe(queue, reading)),
          );
        }),
    ),
);

const ObserveMore = Mount.makeStream(
  "ObserveMore",
  { args: { enabled: Schema.Boolean, limit: Schema.Number } },
  (/** @type {Element} */ button, _initial, changes) =>
    Stream.switchMap(changes, ({ enabled }) =>
      enabled
        ? Stream.callback((queue) =>
            Effect.acquireRelease(
              Effect.sync(() => {
                const observer = new IntersectionObserver(
                  (entries) => {
                    if (
                      entries.some(
                        (entry) => entry.isIntersecting && entry.target.isConnected,
                      )
                    )
                      Queue.offerUnsafe(queue, M.ReachedMore());
                  },
                  { rootMargin: "350px" },
                );
                observer.observe(button);
                return observer;
              }),
              (observer) => Effect.sync(() => observer.disconnect()),
            ),
          )
        : Stream.empty,
    ),
);

const LoadFeedMarkdown = Command.make(
  "LoadFeedMarkdown",
  { args: { host: Host }, mode: "switch" },
  ({ host }) =>
    Effect.promise(async () => {
      const loading = loadMarkdown();
      host.dispatchEvent(new PendingTaskEvent(loading));
      return M.LoadedMarkdown({ ready: await loading });
    }),
);

export const CollectStories = Command.make(
  "CollectStories",
  {
    stream: true,
    args: {
      host: Host,
      scan: Scan,
      value: Feed,
      distance: Schema.String,
      refresh: Schema.Boolean,
      reveal: Schema.Boolean,
    },
  },
  ({ host, scan, value, distance, refresh, reveal }) =>
    Stream.callback(
      (
        /** @type {Queue.Queue<typeof RepoFeedMessage.Type, import("/vendor/effect-ui.js").Cause.Done>} */ queue,
      ) =>
        Effect.promise(async (signal) => {
          const provide = leafServices(host);
          const github = new GitHubFeed(
            scan,
            (path) =>
              Effect.runPromise(
                FetchFromConnection.make({ connection: "github", path }).effect.pipe(
                  provide,
                ),
                { signal },
              ),
            (request) =>
              Effect.runPromise(Generate.make(request).effect.pipe(provide), {
                signal,
              }),
          );
          try {
            if (refresh) {
              github.scanned.clear();
              github.exhausted = false;
              await github.discover();
            }
            const stories = await github.collect(value.items, distance, (stage) =>
              Queue.offerUnsafe(queue, M.ProgressedCollection({ stage })),
            );
            Queue.offerUnsafe(
              queue,
              M.SucceededCollection({
                live: {
                  ...value,
                  fetched_at: new Date().toISOString(),
                  items: refresh
                    ? [...stories, ...value.items]
                    : [...value.items, ...stories],
                },
                scan: github.snapshot(),
                added: stories.length,
                reveal: !refresh && reveal,
              }),
            );
          } catch (error) {
            Queue.offerUnsafe(
              queue,
              M.FailedCollection({
                error: error instanceof Error ? error.message : String(error),
                scan: github.snapshot(),
              }),
            );
          } finally {
            Queue.endUnsafe(queue);
          }
        }),
    ),
);

/** @param {typeof RepoFeedModel.Type} model */
const canCollect = ({ liveEnabled, loading, error, exhausted }) =>
  liveEnabled && !loading && !error && !exhausted;

/** @param {typeof RepoFeedProps.Type} props
 *  @param {typeof RepoFeedModel.Type} model
 *  @param {boolean} refresh @param {boolean} reveal */
function collect({ host }, { live, reading, scan, distance }, refresh, reveal) {
  const value = live ?? reading.shown;
  return value && CollectStories.make({ host, value, scan, distance, refresh, reveal });
}

const collecting = {
  liveEnabled: true,
  loading: true,
  error: "",
  stage: "Reading GitHub…",
};

/** @param {typeof RepoFeedProps.Type} props @param {typeof RepoFeedModel.Type} model
 *  @param {boolean} automatic */
function advance(props, model, automatic) {
  const count = filtered(model.reading.shown, model).length;
  if (automatic && (model.paused || (model.limit >= count && !canCollect(model))))
    return { changes: {}, command: null };
  if (model.limit < count) {
    const limit = model.limit + BATCH;
    return {
      changes: { limit },
      command:
        canCollect(model) && limit >= count - BATCH
          ? collect(props, model, false, false)
          : null,
    };
  }
  return {
    changes: {},
    command: model.loading ? null : collect(props, model, false, true),
  };
}

export const RepoFeed = Html.component({
  name: "RepoFeed",
  props: RepoFeedProps,
  model: RepoFeedModel,
  message: RepoFeedMessage,
}).make({
  init: ($) =>
    $.set({
      distance: $.props.initialDistance,
      topic: $.props.initialTopic,
      limit: BATCH,
      reading: { shown: $.props.value ?? null, pending: null },
      live: null,
      liveEnabled: false,
      loading: false,
      paused: false,
      stage: "",
      error: "",
      exhausted: false,
      scan: initialScan,
      opened: [],
      markdown: false,
    }).run(LoadFeedMarkdown.make({ host: $.props.host })),
  update: {
    ReadFeed: ($, { shown, pending }) => {
      const current = $.model.reading;
      return current.shown === shown && current.pending === pending
        ? $
        : $.evolve({ reading: { shown, pending } });
    },
    RequestedReveal: ($, { key }) => {
      const index =
        $.model.reading.shown?.items.findIndex((item) => item.id === key) ?? -1;
      return index < 0
        ? $
        : $.evolve({
            distance: "all",
            topic: "all",
            limit: Math.max($.model.limit, index + 1),
          });
    },
    ChoseFilter: ($, { field, value }) => {
      const filters = {
        distance: $.model.distance,
        topic: $.model.topic,
        [field]: value,
      };
      const exhausted = $.model.scan.loaded && !hasMore($.model.scan, filters.distance);
      const step = $.evolve({ ...filters, paused: false, exhausted, limit: BATCH }).run(
        KeepInTab.make({ key: `${$.props.id}:${field}`, value }),
      );
      const next = { ...$.model, ...filters };
      const command =
        $.model.liveEnabled &&
        !$.model.loading &&
        !exhausted &&
        filtered(next.reading.shown, next).length <= 2 * BATCH
          ? collect($.props, next, false, false)
          : null;
      return command ? step.evolve(collecting).run(command) : step;
    },
    ClickedRefresh: ($) => {
      const command = $.model.loading ? null : collect($.props, $.model, true, false);
      return command ? $.evolve(collecting).run(command) : $;
    },
    ClickedMore: ($) => {
      const { changes, command } = advance($.props, $.model, false);
      const step = $.evolve(changes);
      return command ? step.evolve(collecting).run(command) : step;
    },
    ReachedMore: ($) => {
      const { changes, command } = advance($.props, $.model, true);
      const step = $.evolve(changes);
      return command ? step.evolve(collecting).run(command) : step;
    },
    ClickedNews: ($) => {
      const { shown, pending } = $.model.reading;
      if (!pending) return $;
      const prior = new Set(shown?.items.map((item) => item.id));
      const added = pending.items.filter((item) => !prior.has(item.id)).length;
      return $.evolve({ limit: $.model.limit + added }).run(ShowHeld.make());
    },
    ClickedDiscuss: ($, { id }) => {
      const thread = Object.hasOwn($.props.threads, id) ? $.props.threads[id] : null;
      if (thread) return $.run(OpenThread.make({ thread, part: "reply" }));
      const item = $.model.reading.shown?.items.find((story) => story.id === id);
      return item
        ? $.run(
            StartThread.make({
              text: `How does “${item.title}” in ${item.repo} connect to my work?\n\n${item.url}`,
              anchor: { section: $.props.id, datum: id },
            }).pipe(Command.asNoop),
          )
        : $;
    },
    OpenedSource: ($, { id }) => {
      const step = $.model.opened.includes(id)
        ? $
        : $.evolve({ opened: [...$.model.opened, id] });
      return $.model.markdown
        ? step
        : step.run(LoadFeedMarkdown.make({ host: $.props.host }));
    },
    LoadedMarkdown: ($, { ready }) => $.evolve({ markdown: ready }),
    ProgressedCollection: ($, { stage }) => $.evolve({ stage }),
    SucceededCollection: ($, { live, scan, added, reveal }) =>
      $.evolve({
        live,
        scan,
        loading: false,
        exhausted: !hasMore(scan, $.model.distance),
        paused: added === 0,
        limit: $.model.limit + (reveal ? BATCH : 0),
      }),
    FailedCollection: ($, { error, scan }) =>
      $.evolve({
        scan,
        loading: false,
        error: `${error} Live exploration needs a host-granted github connection and an active agent session for generation. The captured stories remain available.`,
      }),
  },
  view: (h, model) => {
    const { distance, topic, limit, live, opened, markdown, reading } = model;
    const { shown, pending } = reading;
    const rows = filtered(shown, model);
    const visible = rows.slice(0, limit);
    const root = h.div.style({ display: "contents" }).onMount(
      PresentFeed({
        host: h.props.host,
        value: live ?? h.props.value ?? null,
        live,
        shown,
        presented: h.props.presented,
        distance,
        topic,
        limit,
        visible: visible.map((item) => item.id),
        opened,
        markdown,
      }),
    );
    if (!shown)
      return root.children(
        h.p
          .class("feed-empty")
          .children(
            "The stream is waiting for its first collection of repository changes.",
          ),
      );
    const indices = new Map(shown.items.map((item, index) => [item.id, index]));
    const freshCount = pending
      ? pending.items.filter((item) => !indices.has(item.id)).length
      : 0;
    const expanded = new Set(opened);
    return root.children(
      h.div
        .class("feed-layout")
        .children(
          sidebar(h, distance),
          h.div
            .class("feed-main")
            .children(
              toolbar(h, model, freshCount),
              h.div
                .class("feed-list")
                .children(
                  visible.map((item) =>
                    card(
                      h,
                      item,
                      indices.get(item.id),
                      expanded.has(item.id),
                      markdown,
                      h.props.ages[item.at],
                      h.props.exhibit,
                    ),
                  ),
                ),
              visible.length
                ? null
                : h.p
                    .class("feed-empty")
                    .children(
                      "Quiet in this corner. Try Everything, or wander a little further.",
                    ),
              footer(h, model, rows.length),
            ),
        ),
    );
  },
});

/** @typedef {Html.H<typeof RepoFeedMessage.Type>} FeedView */

/** @param {FeedView} h @param {string} distance */
function sidebar(h, distance) {
  return h.aside
    .class("feed-sidebar")
    .attr("aria-label", "Explore the feed")
    .children(
      h.nav
        .class("feed-distance")
        .attr("aria-label", "Closeness")
        .children(
          Array.from(DISTANCES, ([key, label]) =>
            h.button
              .key(key)
              .attrs(offerAttributes("button"))
              .attr("aria-pressed", String(distance === key))
              .on("click", M.ChoseFilter({ field: "distance", value: key }))
              .children(
                h.span.children(label),
                h.span.class("feed-nav-dot").attr("aria-hidden", "true"),
              ),
          ),
        ),
      h.p
        .class("feed-aside-note")
        .children("Follow a rabbit hole.", h.br, "Leave the rest behind."),
      h.details
        .class("feed-about")
        .children(
          h.summary.children("About this page"),
          h.p.children(
            "Projects to try, capabilities to explore, and changes that matter to your work. Open a source for the evidence.",
          ),
          h.p.children(
            "Contribution, follows, stars and recency prioritize candidates. The host’s LLM then judges what is worth your attention. Scores help retrieval; they are not a prediction of your interest.",
          ),
          h.p.children(
            "Your repos use public contribution evidence captured when this page was authored. Stars and followed people are read from GitHub as the page explores. Nearby connects to followed owners; Discover goes further.",
          ),
          h.p.children(
            "The initial stories are a captured snapshot. Browsing and filtering it makes no API requests. Refresh or Find more starts live exploration; subsequent scrolling can read ahead. New stories live in this tab; reloading returns to the snapshot. Exports can browse the snapshot.",
          ),
          h.p.children(
            "Live exploration reads GitHub through a host-granted HTTP connection and asks Leaf’s LLM API to choose and explain useful finds. Each pass reads two repositories, up to three releases per repository, and unfamiliar project READMEs. The sample is bounded and public only.",
          ),
          h.p.children(
            "To enable it, claim the page with an agent session and grant the connection on the host. Put the credential in the host environment; never in this page. The allowance below covers HTTP requests, not LLM spending.",
          ),
          h.pre.children(
            h.code.children(
              "leaf connection bind PAGE github https://api.github.com --credential-env GITHUB_TOKEN --max-requests 200",
            ),
          ),
          h.p.children(
            "Edit this page’s profile.js to choose another account and contribution evidence.",
          ),
        ),
    );
}

/** @param {FeedView} h @param {typeof RepoFeedModel.Type} model @param {number} freshCount */
function toolbar(h, model, freshCount) {
  const pending = model.reading.pending !== null;
  return h.header.class("feed-topbar").children(
    h.div.class("feed-status").children(
      h.h2.children(DISTANCES.get(model.distance) ?? "For you"),
      h.button
        .attrs(offerAttributes("button", pending ? "feed-news" : "feed-refresh"))
        .attr("disabled", !pending && model.loading ? "" : undefined)
        .attr("aria-label", pending ? undefined : "Refresh the feed")
        .on("click", pending ? M.ClickedNews() : M.ClickedRefresh())
        .children(
          pending
            ? [
                freshCount
                  ? `${freshCount} new ${freshCount === 1 ? "story" : "stories"}`
                  : "Show refreshed stream",
                h.span.attr("aria-hidden", "true").children(" ↑"),
              ]
            : [
                h.svg
                  .attr("viewBox", "0 0 20 20")
                  .attr("aria-hidden", "true")
                  .children(h.path.attr("d", "M16 7a6.5 6.5 0 1 0 .2 5M16 3v4h-4")),
                h.span.children("Refresh"),
              ],
        ),
    ),
    h.div.class("feed-toolbar").children(
      h.nav
        .class("feed-topics")
        .attr("aria-label", "Topics")
        .children(
          Array.from(TOPICS, ([key, label]) =>
            h.button
              .key(key)
              .attrs(offerAttributes("button"))
              .attr("aria-pressed", String(model.topic === key))
              .on("click", M.ChoseFilter({ field: "topic", value: key }))
              .children(label),
          ),
        ),
      h.span
        .class("feed-live")
        .children(
          h.span.attr("aria-hidden", "true"),
          model.liveEnabled ? "Live exploration" : "Captured discoveries",
        ),
    ),
  );
}

/** @param {FeedView} h @param {typeof RepoFeedModel.Type} model @param {number} count */
function footer(h, model, count) {
  const more = (/** @type {string} */ label) =>
    h.button
      .attrs(offerAttributes("button", "feed-more"))
      .on("click", M.ClickedMore())
      .onMount(
        ObserveMore({
          enabled: !model.paused && (model.limit < count || canCollect(model)),
          limit: model.limit,
        }),
      )
      .children(label, h.span.attr("aria-hidden", "true").children("↓"));
  let contents;
  if (model.reading.pending) {
    contents = [
      h.button
        .attrs(offerAttributes("button", "button"))
        .on("click", M.ClickedNews())
        .children("Show new stories and keep going"),
      h.p.children("A few more finds are waiting to join the stream."),
    ];
  } else if (model.limit < count) {
    contents = [
      more("Keep wandering "),
      model.loading ? h.p.children("Reading ahead for your next few finds…") : null,
    ];
  } else if (model.loading) {
    contents = h.div
      .class("feed-loading")
      .children(
        h.span
          .class("feed-loading-dots")
          .attr("aria-hidden", "true")
          .children(h.i, h.i, h.i),
        h.p.children(model.stage),
        h.p.children(
          "Reading sources and choosing useful finds. You can keep browsing.",
        ),
      );
  } else if (model.error) {
    contents = [
      h.p.children(model.error),
      h.button
        .attrs(offerAttributes("button", "button"))
        .on("click", M.ClickedMore())
        .children("Try again"),
    ];
  } else if (model.exhausted) {
    contents = [
      h.p.children("A good place to come up for air."),
      h.p.children("Refresh to check for new releases."),
    ];
  } else {
    contents = [
      more("Find more "),
      h.p.children(
        model.paused
          ? "No strong finds in that batch. Continue to explore another pair of repositories."
          : model.liveEnabled
            ? "More stories arrive as you scroll."
            : "Explore live with a GitHub connection and an active agent session.",
      ),
    ];
  }
  return h.footer.class("feed-end").attr("aria-live", "polite").children(contents);
}

// Markdown stays source evidence; resolve its relative links against its own home.
/** @param {typeof StoryItem.Type} item */
function sourceMarkdown(item) {
  const imageBase =
    item.kind === "project"
      ? item.source_url
          .replace("https://github.com/", "https://raw.githubusercontent.com/")
          .replace("/blob/", "/")
      : item.source_url;
  return renderMarkdown(item.body, {
    link: (href) => {
      const attributes = pageLinks.link?.(href);
      return {
        ...attributes,
        href: new URL(attributes?.href ?? href, item.source_url).href,
      };
    },
    picture: (image) => {
      const picture = pageLinks.picture?.(image) ?? image;
      const href = image.getAttribute("src");
      if (href) image.setAttribute("src", new URL(href, imageBase).href);
      image.loading = "lazy";
      return picture;
    },
  });
}

const ANGLES = new Map([
  ["unlock", "New possibility"],
  ["fix", "Rough edge gone"],
  ["idea", "Worth a detour"],
  ["release", "Fresh release"],
]);

/** @param {FeedView} h @param {string} href */
const externalLink = (h, href) =>
  h.a.attr("href", href).attr("target", "_blank").attr("rel", "noreferrer");

/** @param {FeedView} h @param {typeof StoryItem.Type} item
 *  @param {number | undefined} index @param {boolean} opened @param {boolean} markdown
 *  @param {string | undefined} age @param {boolean} exhibit */
function card(h, item, index, opened, markdown, age, exhibit) {
  const project = item.kind === "project";
  const repository = `https://github.com/${item.repo}`;
  const mark = item.repo
    .split("/")
    .at(-1)
    ?.replace(/[^a-z0-9]/gi, "")
    .slice(0, 2)
    .toUpperCase();
  const day = date.format(new Date(item.at));
  const when = age || day;
  return h.article
    .key(item.id)
    .class("feed-card")
    .attr("data-change", item.id)
    .attr("data-angle", item.angle)
    .attr("data-topic", item.topic)
    .attr("data-lf-datum", item.id)
    .attr("data-lf-identity", item.id)
    .attr("data-lf-datum-label", item.headline)
    .attr("data-lf-origin-path", JSON.stringify(["items", index]))
    .children(
      // The adjacent repository name supplies the same link to keyboard and AT users.
      externalLink(h, repository)
        .class("feed-avatar")
        .attr("aria-hidden", "true")
        .attr("tabindex", "-1")
        .children(mark),
      h.div.class("feed-story").children(
        h.div.class("feed-meta").children(
          externalLink(h, repository).class("feed-repo").children(item.repo),
          h.time
            .class("feed-age")
            .attr("datetime", item.at)
            .attr("title", day)
            .children(project ? `Updated ${when}` : when),
          project ? h.span.class("feed-angle").children("Project to explore") : null,
          h.span.class("feed-angle").children(ANGLES.get(item.angle)),
        ),
        h.h3.children(externalLink(h, item.url).children(item.headline)),
        h.div
          .class("feed-commentary")
          .prop("innerHTML", renderMarkdown(item.commentary, pageLinks)),
        h.div
          .class("feed-context")
          .attr("data-distance", item.distance)
          .children(
            h.svg
              .attr("viewBox", "0 0 16 16")
              .attr("aria-hidden", "true")
              .children(h.path.attr("d", "M2 8h10M8 4l4 4-4 4")),
            h.div.prop("innerHTML", renderMarkdown(item.reason, pageLinks)),
          ),
        h.div.class("feed-actions").children(
          sourceDetails(h, item, day, opened, markdown),
          exhibit
            ? null
            : h.button
                .attrs(offerAttributes("button", "feed-ask"))
                .attr("title", "Ask the agent how this connects to your work")
                .on("click", M.ClickedDiscuss({ id: item.id }))
                .children("Talk about this"),
        ),
      ),
    );
}

/** @param {FeedView} h @param {typeof StoryItem.Type} item @param {string} day
 *  @param {boolean} opened @param {boolean} markdown */
function sourceDetails(h, item, day, opened, markdown) {
  const project = item.kind === "project";
  const change =
    item.kind === "pull_request"
      ? ` · +${item.additions} −${item.deletions} · ${item.files} files`
      : "";
  const evidence = h.div.class("feed-markdown");
  return h.details
    .class("feed-source")
    .on("toggle", ({ open }) => (open ? M.OpenedSource({ id: item.id }) : undefined))
    .children(
      h.summary.children(
        "Source & details",
        h.svg
          .attr("viewBox", "0 0 16 16")
          .attr("aria-hidden", "true")
          .children(h.path.attr("d", "m4 6 4 4 4-4")),
      ),
      h.div.class("feed-evidence").children(
        h.p
          .class("feed-source-title")
          .children(externalLink(h, item.url).children(item.title)),
        h.div
          .class("feed-source-meta")
          .children(
            `${item.author} · ${project ? "Repository updated " : ""}${day}${change}`,
          ),
        h.p.children(
          `Retrieval priority: ${item.retrieval_score}. `,
          `${item.score_components.join(" · ")}. This prioritizes the shortlist; it is not an interest prediction.`,
        ),
        !opened
          ? evidence
          : !item.body
            ? evidence.children(h.p.children("No description was included on GitHub."))
            : markdown
              ? evidence.prop("innerHTML", sourceMarkdown(item))
              : evidence.children(h.p.children("Opening source…")),
        externalLink(h, item.source_url)
          .class("feed-source-link")
          .children(
            project ? "Read the project README" : "Continue on GitHub",
            h.span.attr("aria-hidden", "true").children("↗"),
          ),
      ),
    );
}

// The clock follows the captions on the drawn cards, including an older reading
// HeldReading still shows. A clock pulse only wakes this widget if a caption changes.
/** @param {HTMLElement} host */
const drawnDates = (host) =>
  Array.from(
    host.querySelectorAll("time[datetime].feed-age"),
    (node) => node.getAttribute("datetime") ?? "",
  );

/** @param {number} now @param {number} at */
function ageAt(now, at) {
  const days = Math.floor((now - at) / DAY);
  return days < 1 ? "Today" : days === 1 ? "Yesterday" : days < 7 ? `${days}d ago` : "";
}

defineWidget("lf-repo-feed", RepoFeed, {
  properties: ["value"],
  inputs: (host, reread, signal) => {
    const page = host.ownerDocument;
    const presented = page.body.hasAttribute("data-lf-presented");
    // HeldReading needs the first ready drawing even when the source stayed equal.
    if (!presented)
      page.addEventListener("lf-presentation", reread, { once: true, signal });
    const dates = drawnDates(host);
    const fingerprint = dates.join("\n");
    host.addEventListener(
      "drawn",
      () => {
        if (drawnDates(host).join("\n") !== fingerprint) reread();
      },
      { signal },
    );
    const times = dates.map((at) => Date.parse(at));
    const ages = clockValue((now) =>
      times.map((at) => ageAt(now, at)).join("\n"),
    ).split("\n");
    const threads = new Map();
    const id = host.id;
    for (const { anchor, key, resolved } of readThreads().threads)
      if (
        anchor?.section === id &&
        anchor.datum &&
        !resolved &&
        !threads.has(anchor.datum)
      )
        threads.set(anchor.datum, key);
    return {
      host,
      id,
      presented,
      ages: Object.fromEntries(dates.map((at, index) => [at, ages[index] ?? ""])),
      initialDistance: tabStore.get(`${id}:distance`) ?? "all",
      initialTopic: tabStore.get(`${id}:topic`) ?? "all",
      threads: Object.fromEntries(threads),
      exhibit: host.matches("[data-lf-exhibit] *"),
    };
  },
});
