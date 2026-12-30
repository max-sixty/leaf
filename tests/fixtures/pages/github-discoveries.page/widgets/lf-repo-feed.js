/** A reading stream over one Leaf data source. Browsing stays in the tab and
 * asks no question. An explicit question starts agent work. Keyed story
 * cards keep comments and native disclosures attached by GitHub id.
 *
 * `HoldReading` holds the reading of new stories while their list is seen, so each
 * card names where the stories it shows came from. `PresentFeed` resolves datum
 * navigation once the requested card draws. `StoryAges`
 * derives displayed card ages from the shared `Clock` atom for the accepted stories so
 * the feed redraws only when a card's displayed day label changes. The reading its
 * cards draw, the held one, is the element's `stories` member, an output, and the
 * filters the feed shows are members too, kept in the tab (`members`), so a reload
 * opens on them. A collection Command
 * takes one pass through GitHub with a copy of its retrieval state. Its progress
 * and result return to update, which decides what the feed draws next.
 */
import {
  Atom,
  Command,
  Effect,
  Html,
  Mount,
  Option,
  Queue,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  Clock,
  itemMarks,
  defineWidget,
  drawRoot,
  FetchFromConnection,
  Generate,
  HoldReading,
  InputReading,
  Kept,
  WidgetOutput,
  widgetProps,
  WidgetReveal,
} from "/runtime/effect-widget.js";
import { pageLinks } from "/runtime/widget-api.js";
import { OpenThread, ThreadAction, readThreads } from "/runtime/threads.js";
import { offerAttributes } from "/runtime/lib/controls.js";
import { renderMarkdown } from "/runtime/lib/markdown.js";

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

const byIdentity = () => (/** @type {unknown} */ left, /** @type {unknown} */ right) =>
  left === right;
// The registry owns the story fields and the metadata it delivers with the collection.
const Feed = Schema.StructWithRest(
  Schema.Struct({ items: Schema.Array(Schema.Unknown) }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
// A delivery compared by identity, even for equal data.
const Reading = Schema.NullOr(Feed).pipe(Schema.overrideToEquivalence(byIdentity));
// The stories' reading, their value and where it came from: Leaf's of the bound
// source, or the feed's own collection, which came from no source.
const Stories = InputReading();
/** @type {import("/runtime/effect-widget.js").InputReading<typeof Feed.Type>} */
const NO_STORIES = Object.freeze({ value: null, origin: null });
const Filter = Schema.Literals(["distance", "topic"]);
const Filters = { distance: Schema.String, topic: Schema.String };
export const FeedDistance = Kept.atom({
  key: "distance",
  schema: Schema.Literals([...DISTANCES.keys()]),
  defaultValue: () => "all",
});
export const FeedTopic = Kept.atom({
  key: "topic",
  schema: Schema.Literals([...TOPICS.keys()]),
  defaultValue: () => "all",
});
const ReadingChoice = Schema.Struct({ shown: Stories, pending: Reading });
const RepoFeedMessage = UiSchema.TaggedEnum({
  ReadFeed: ReadingChoice.fields,
  RequestedReveal: { id: Schema.Number, key: Schema.String },
  ChoseFilter: { field: Filter, value: Schema.String },
  ClickedRefresh: {},
  ClickedMore: {},
  ReachedMore: {},
  ClickedNews: {},
  ClickedDiscuss: { id: Schema.String },
  OpenedSource: { id: Schema.String },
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
const repoFeedHostProps = {
  ...widgetProps,
  id: Schema.String,
  value: Schema.optional(Stories),
};
const RepoFeedProps = Schema.Struct({
  ...repoFeedHostProps,
  distance: Schema.optional(Schema.String),
  topic: Schema.optional(Schema.String),
});
const RepoFeedModel = Schema.Struct({
  limit: Schema.Number,
  reading: ReadingChoice,
  live: Schema.NullOr(Stories),
  liveEnabled: Schema.Boolean,
  loading: Schema.Boolean,
  paused: Schema.Boolean,
  stage: Schema.String,
  error: Schema.String,
  exhausted: Schema.Boolean,
  scan: Scan,
  opened: Schema.Array(Schema.String),
  // The last trip Leaf made to a story here (`WidgetReveal`).
  trip: Schema.NullOr(Schema.Struct({ id: Schema.Number, key: Schema.String })),
  release: Schema.Number,
});

/** @param {typeof RepoFeedProps.Type} props */
const filtersOf = ({ distance, topic }) => ({
  distance: distance ?? "all",
  topic: topic ?? "all",
});

/** @param {typeof Reading.Type} value @param {{ distance: string, topic: string }} filters */
const filtered = (value, { distance, topic }) =>
  value?.items.filter(
    (item) =>
      (distance === "all" || item.distance === distance) &&
      (topic === "all" || item.topic === topic),
  ) ?? [];

// What the last trip to a story came to: the story, once the cards the feed shows hold
// it; nothing, where the feed holds no such story; or no answer yet.
const tripShown = (model, props) => {
  const { trip, reading, limit } = model;
  if (!trip) return null;
  const { id, key } = trip;
  if (!reading.shown.value?.items.some((item) => item.id === key))
    return { id, at: null };
  return filtered(reading.shown.value, filtersOf(props))
    .slice(0, limit)
    .some((item) => item.id === key)
    ? { id, at: key }
    : null;
};

/** @type {Readonly<Record<string, string>>} */
const EMPTY_AGES = Object.freeze({});
const EMPTY_AGES_ATOM = Atom.make(EMPTY_AGES);
/** @type {WeakMap<object, Atom.Atom<Readonly<Record<string, string>>>>} */
const storyAgeAtoms = new WeakMap();

/** @param {typeof Reading.Type} shown */
function storyAgesAtom(shown) {
  if (!shown) return EMPTY_AGES_ATOM;
  let atom = storyAgeAtoms.get(shown);
  if (!atom) {
    const dates = [...new Set(shown.items.map(({ at }) => at))];
    const times = dates.map((at) => Date.parse(at));
    atom = Atom.make((get) => {
      const now = get(Clock.atom);
      const next = Object.fromEntries(
        dates.map((at, index) => [at, ageAt(now, times[index])]),
      );
      const previous = Option.getOrUndefined(get.self());
      if (previous && dates.every((at) => previous[at] === next[at])) return previous;
      return next;
    });
    storyAgeAtoms.set(shown, atom);
  }
  return atom;
}

export const StoryAges = UiAtom.family(storyAgesAtom, { name: "StoryAges" });

/** @type {Readonly<Record<string, string>>} */
const EMPTY_DATUM_THREADS = Object.freeze({});
const EMPTY_DATUM_THREADS_ATOM = Atom.make(EMPTY_DATUM_THREADS);

export const DatumThreads = UiAtom.family(
  (id) => {
    if (!id) return EMPTY_DATUM_THREADS_ATOM;
    return Atom.make((get) => {
      /** @type {Record<string, string>} */
      const threads = {};
      for (const { anchor, key, resolved } of readThreads(get).threads) {
        if (
          anchor?.element === id &&
          anchor.item &&
          !resolved &&
          !Object.hasOwn(threads, anchor.item)
        )
          threads[anchor.item] = key;
      }
      return threads;
    });
  },
  { name: "RepoFeed.datumThreads" },
);

const HoldFeed = HoldReading(
  {
    value: Stories,
    ...Filters,
    limit: Schema.Number,
    release: Schema.Number,
  },
  {
    current: ({ value }) => value,
    release: ({ release }) => release,
    regions: (mount) => [...mount.querySelectorAll(".feed-list")],
    moves: (shown, current, args) => {
      if (!shown.value || !current.value) return false;
      const incoming = filtered(current.value, args);
      const prefix = filtered(shown.value, args).slice(0, args.limit);
      return !prefix.every((item, index) => item.id === incoming[index]?.id);
    },
  },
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

export const CollectStories = Command.make(
  "CollectStories",
  {
    stream: true,
    args: {
      scan: Scan,
      value: Feed,
      distance: Schema.String,
      refresh: Schema.Boolean,
      reveal: Schema.Boolean,
    },
  },
  ({ scan, value, distance, refresh, reveal }) =>
    Stream.callback(
      (
        /** @type {Queue.Queue<typeof RepoFeedMessage.Type, import("/vendor/effect-ui.js").Cause.Done>} */ queue,
      ) =>
        Effect.gen(function* () {
          const run = Effect.runPromiseWith(yield* Effect.context());
          yield* Effect.promise(async (signal) => {
            const github = new GitHubFeed(
              scan,
              (path) =>
                run(FetchFromConnection.make({ connection: "github", path }).effect, {
                  signal,
                }),
              (request) => run(Generate.make(request).effect, { signal }),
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
          });
        }),
    ),
);

/** @param {typeof RepoFeedModel.Type} model */
const canCollect = ({ liveEnabled, loading, error, exhausted }) =>
  liveEnabled && !loading && !error && !exhausted;

/** @param {typeof RepoFeedModel.Type} model
 *  @param {string} distance @param {boolean} refresh @param {boolean} reveal */
function collect({ live, reading, scan }, distance, refresh, reveal) {
  const value = (live ?? reading.shown).value;
  return value && CollectStories.make({ value, scan, distance, refresh, reveal });
}

const collecting = {
  liveEnabled: true,
  loading: true,
  error: "",
  stage: "Reading GitHub…",
};

/** @param {typeof RepoFeedModel.Type} model
 *  @param {{ distance: string, topic: string }} filters
 *  @param {boolean} automatic */
function advance(model, filters, automatic) {
  const count = filtered(model.reading.shown.value, filters).length;
  if (automatic && (model.paused || (model.limit >= count && !canCollect(model))))
    return { changes: {}, command: null };
  if (model.limit < count) {
    const limit = model.limit + BATCH;
    return {
      changes: { limit },
      command:
        canCollect(model) && limit >= count - BATCH
          ? collect(model, filters.distance, false, false)
          : null,
    };
  }
  return {
    changes: {},
    command: model.loading ? null : collect(model, filters.distance, false, true),
  };
}

export const RepoFeed = Html.component({
  name: "RepoFeed",
  props: RepoFeedProps,
  model: RepoFeedModel,
  message: RepoFeedMessage,
  reads: {
    ages: {
      provider: StoryAges,
      select: (model) => model.reading.shown.value,
    },
    datumThreads: {
      provider: DatumThreads,
      select: (_model, props) => props.id,
    },
    output: {
      provider: WidgetOutput,
      optional: true,
      report: ({ reading }) => ({
        stories: reading.shown.value,
      }),
    },
    reveal: {
      provider: WidgetReveal,
      optional: true,
      onChange: (trip) => (trip ? M.RequestedReveal(trip) : undefined),
      report: tripShown,
    },
  },
}).make({
  init: ($) =>
    $.set({
      limit: BATCH,
      reading: { shown: $.props.value ?? NO_STORIES, pending: null },
      live: null,
      liveEnabled: false,
      loading: false,
      paused: false,
      stage: "",
      error: "",
      exhausted: false,
      scan: initialScan,
      opened: [],
      release: 0,
      trip: null,
    }),
  update: {
    ReadFeed: ($, { shown, pending }) => {
      const current = $.model.reading;
      return current.shown === shown && current.pending === pending
        ? $
        : $.evolve({ reading: { shown, pending } });
    },
    RequestedReveal: ($, { id, key }) => {
      const trip = () => ({ id, key });
      const index =
        $.model.reading.shown.value?.items.findIndex((item) => item.id === key) ?? -1;
      if (index < 0 || tripShown({ ...$.model, trip: trip() }, $.props))
        return $.evolve({ trip });
      return $.evolve({
        trip,
        limit: Math.max($.model.limit, index + 1),
      }).run(FeedDistance.set($.props, "all"), FeedTopic.set($.props, "all"));
    },
    ChoseFilter: ($, { field, value }) => {
      const filters = { ...filtersOf($.props), [field]: value };
      const exhausted = $.model.scan.loaded && !hasMore($.model.scan, filters.distance);
      const atom = field === "distance" ? FeedDistance : FeedTopic;
      const step = $.evolve({ paused: false, exhausted, limit: BATCH }).run(
        atom.set($.props, value),
      );
      const command =
        $.model.liveEnabled &&
        !$.model.loading &&
        !exhausted &&
        filtered($.model.reading.shown.value, filters).length <= 2 * BATCH
          ? collect($.model, filters.distance, false, false)
          : null;
      return command ? step.evolve(collecting).run(command) : step;
    },
    ClickedRefresh: ($) => {
      const command = $.model.loading
        ? null
        : collect($.model, filtersOf($.props).distance, true, false);
      return command ? $.evolve(collecting).run(command) : $;
    },
    ClickedMore: ($) => {
      const { changes, command } = advance($.model, filtersOf($.props), false);
      const step = $.evolve(changes);
      return command ? step.evolve(collecting).run(command) : step;
    },
    ReachedMore: ($) => {
      const { changes, command } = advance($.model, filtersOf($.props), true);
      const step = $.evolve(changes);
      return command ? step.evolve(collecting).run(command) : step;
    },
    ClickedNews: ($) => {
      const { shown, pending } = $.model.reading;
      if (!pending) return $;
      const prior = new Set(shown.value?.items.map((item) => item.id));
      const added = pending.items.filter((item) => !prior.has(item.id)).length;
      return $.evolve({
        limit: $.model.limit + added,
        release: $.model.release + 1,
      });
    },
    ClickedDiscuss: ($, { id }) => {
      const threads = $.reads.datumThreads;
      const thread = Object.hasOwn(threads, id) ? threads[id] : null;
      if (thread) return $.run(OpenThread.make({ thread, part: "reply" }));
      const item = $.model.reading.shown.value?.items.find((story) => story.id === id);
      return item
        ? $.run(
            ThreadAction.make({
              action: {
                kind: "start",
                text: `How does “${item.title}” in ${item.repo} connect to my work?\n\n${item.url}`,
                item: id,
              },
            }).pipe(Command.asNoop),
          )
        : $;
    },
    OpenedSource: ($, { id }) =>
      $.model.opened.includes(id) ? $ : $.evolve({ opened: [...$.model.opened, id] }),
    ProgressedCollection: ($, { stage }) => $.evolve({ stage }),
    SucceededCollection: ($, { live, scan, added, reveal }) =>
      $.evolve({
        live: Object.freeze({ value: live, origin: null }),
        scan,
        loading: false,
        exhausted: !hasMore(scan, filtersOf($.props).distance),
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
    const filters = filtersOf(h.props);
    const { distance, topic } = filters;
    const { limit, live, opened, reading } = model;
    const { pending } = reading;
    const shown = reading.shown.value;
    const rows = filtered(shown, filters);
    const visible = rows.slice(0, limit);
    const value = live ?? h.props.value ?? NO_STORIES;
    const hold = HoldFeed({
      value,
      distance,
      topic,
      limit,
      release: model.release,
    }).pipe(
      Mount.map(({ shown: next, pending }) =>
        M.ReadFeed({ shown: next, pending: pending ? value.value : null }),
      ),
    );
    if (!shown)
      return drawRoot(h, (root) =>
        root
          .onMount(hold)
          .children(
            h.p
              .class("feed-empty")
              .children(
                "The stream is waiting for its first collection of repository changes.",
              ),
          ),
      );
    const known = new Set(shown.items.map((item) => item.id));
    const freshCount = pending
      ? pending.items.filter((item) => !known.has(item.id)).length
      : 0;
    const expanded = new Set(opened);
    return drawRoot(h, (root) =>
      root
        .onMount(hold)
        .children(
          h.div
            .class("feed-layout")
            .children(
              sidebar(h, distance),
              h.div
                .class("feed-main")
                .children(
                  toolbar(h, model, filters, freshCount),
                  h.div
                    .class("feed-list")
                    .children(
                      visible.map((item) =>
                        card(
                          h,
                          item,
                          expanded.has(item.id),
                          h.reads.ages[item.at],
                          Boolean(h.props.readonly),
                          reading.shown.origin,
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

/** @param {FeedView} h @param {typeof RepoFeedModel.Type} model
 *  @param {{ distance: string, topic: string }} filters @param {number} freshCount */
function toolbar(h, model, filters, freshCount) {
  const pending = model.reading.pending !== null;
  return h.header.class("feed-topbar").children(
    h.div.class("feed-status").children(
      h.h2.children(DISTANCES.get(filters.distance) ?? "For you"),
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
              .attr("aria-pressed", String(filters.topic === key))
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

/** @param {FeedView} h
 *  @param {boolean} opened
 *  @param {string | undefined} age @param {boolean} exhibit
 *  @param {import("/runtime/effect-widget.js").DataOrigin | null} origin */
function card(h, item, opened, age, exhibit, origin) {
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
    .attrs(
      itemMarks(item.id, origin, {
        label: item.headline,
        identity: item.id,
      }),
    )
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
          sourceDetails(h, item, day, opened),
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

/** @param {FeedView} h @param {string} day @param {boolean} opened */
function sourceDetails(h, item, day, opened) {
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
            : evidence.prop("innerHTML", sourceMarkdown(item)),
        externalLink(h, item.source_url)
          .class("feed-source-link")
          .children(
            project ? "Read the project README" : "Continue on GitHub",
            h.span.attr("aria-hidden", "true").children("↗"),
          ),
      ),
    );
}

/** @param {number} now @param {number} at */
function ageAt(now, at) {
  const days = Math.floor((now - at) / DAY);
  return days < 1 ? "Today" : days === 1 ? "Yesterday" : days < 7 ? `${days}d ago` : "";
}

const RepoFeedHost = Html.component({
  name: "lf-repo-feed-host",
  props: Schema.Struct(repoFeedHostProps),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    distance: { provider: FeedDistance, select: (_model, props) => props },
    topic: { provider: FeedTopic, select: (_model, props) => props },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    RepoFeed(h, {
      props: {
        ...h.props,
        distance: h.reads.distance,
        topic: h.reads.topic,
      },
    }),
});

export default defineWidget("lf-repo-feed", RepoFeedHost);
