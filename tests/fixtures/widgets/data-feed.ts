/* A project widget whose body is entirely supplied at runtime: each row of its input
 * draws as a paragraph keyed and marked by the row's key, with an Inspect button. Its
 * element carries the value it shows (`value`) and calls a `show` a page's script may
 * set on it with each value; a `show` that throws draws as the widget's failure. */
import {
  Component,
  Equal,
  Html,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  itemMarks,
  type WidgetComponent,
  renderHost,
  InputReading,
  Tell,
  widgetProps,
} from "/runtime/effect-widget.js";
import { offerAttributes } from "/runtime/lib/controls.js";
import { valueDigest } from "/runtime/lib/digest.js";

type Row = { readonly key: string; readonly value: string };
type FeedElement = HTMLElement & { value?: unknown; show?: (value: unknown) => void };

// The Mount's args carry a value object as its token, one per object and equal only
// to itself (`Equal.byReferenceUnsafe`).
const tokens = new WeakMap<object, { readonly value: object }>();
const tokenFor = (value: unknown): unknown => {
  if (value === null || typeof value !== "object") return value;
  let token = tokens.get(value);
  if (!token) tokens.set(value, (token = Equal.byReferenceUnsafe({ value })));
  return token;
};

const FeedMessage = UiSchema.TaggedEnum({
  Failed: { token: Schema.Unknown, reason: Schema.Defect() },
});
const ShowFeed = Mount.makeStream(
  "test/FeedShown",
  { args: { token: Schema.Unknown } },
  (host: HTMLElement, _initial, changes) =>
    Stream.map(changes, ({ token }) => {
      const value =
        typeof token === "object" && token !== null && "value" in token
          ? token.value
          : token;
      const feed: FeedElement = host;
      feed.value = value;
      try {
        feed.show?.(value);
        return Component.noop;
      } catch (reason) {
        return FeedMessage.Failed({ token, reason });
      }
    }),
);

const Feed = Html.component({
  name: "Feed",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(InputReading<readonly Row[]>()),
  }),
  model: Schema.Struct({ failed: Schema.NullOr(FeedMessage.cases.Failed) }),
  message: FeedMessage,
}).make({
  init: () => ({ failed: null }),
  update: { Failed: ($, failed) => $.evolve({ failed: () => failed }) },
  view: (h, { failed }) => {
    const value = h.props.value?.value ?? null;
    const origin = h.props.value?.origin ?? null;
    const token = tokenFor(value);
    return renderHost(h, (root) =>
      root.onMount(ShowFeed({ token })).children(
        failed !== null &&
          failed.token === token &&
          Tell(h, { props: { failure: { reason: failed.reason } } }),
        (value ?? []).map(({ key, value: words }) =>
          h.p
            .key(key)
            .attrs(
              itemMarks(
                key,
                origin ? { source: origin.source, value: valueDigest(words) } : null,
              ),
            )
            .children(
              words,
              h.button.attrs(offerAttributes("button", "inspect")).children("Inspect"),
            ),
        ),
      ),
    );
  },
});

export default Feed satisfies WidgetComponent;
