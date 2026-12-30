/* Both arms ask the same host model for the same request under different output
 * contracts. The component owns each arm's progress, renders the authored form and
 * comparison lanes declaratively via `renderSource`, shares the current request and
 * instructions documents with `<lf-generated-document>` children via
 * `BuilderDocumentsShare`, and keeps the typed request in tab-scoped `Kept` state. */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  Subscription,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  defineWidget,
  renderHost,
  renderSource,
  Generate,
  Kept,
  widgetProps,
} from "/runtime/effect-widget.js";
import { highlightCode } from "/runtime/widget-api.js";
import { stagePreview, stageLeafPreview } from "../preview.js";
import * as catalog from "../catalog.js";

const htmlInstructions = `Build a small, polished interactive widget for the user's request.

- Return \`html\` (body fragment), \`css\`, and \`js\` as strings.
- Use plain HTML, CSS and JavaScript: no libraries, network, external assets,
  imports, storage or Leaf elements. Scripts run after the fragment is inserted.
- Use real accessible controls with working behavior.
- Keep it compact and responsive down to 300px wide. Use a white background,
  warm dark text and one accent color.
- Let the content determine its height, without inner scroll areas or
  viewport-height layouts.

Produce the complete widget in one response.`;
const HtmlOutput = Schema.Struct({
  html: Schema.String,
  css: Schema.String,
  js: Schema.String,
});
const readHtml = Schema.decodeUnknownSync(HtmlOutput);
const htmlSchema = {
  ...Schema.toJsonSchemaDocument(HtmlOutput).schema,
  additionalProperties: false,
};
const approaches = {
  leaf: { instructions: catalog.instructions, schema: catalog.schema },
  html: { instructions: htmlInstructions, schema: htmlSchema },
};
/** @type {("leaf" | "html")[]} */
const names = ["leaf", "html"];
const Name = Schema.Literals(names);

const Output = Schema.Struct({
  code: Schema.String,
  compiled: Schema.String,
  css: Schema.String,
  js: Schema.String,
  limited: Schema.Boolean,
  model: Schema.String,
  tokens: Schema.NullOr(Schema.Number),
});
const Lane = Schema.Struct({
  phase: Schema.Literals([
    "idle",
    "generating",
    "rendering",
    "ready",
    "failed",
    "preview-error",
  ]),
  output: Schema.NullOr(Output),
  error: Schema.String,
  generatedAt: Schema.Number,
  finishedAt: Schema.Number,
});
const Props = Schema.Struct({ ...widgetProps });
const Lanes = Schema.Struct({ leaf: Lane, html: Lane });
const Model = Schema.Struct({
  request: Schema.NullOr(Schema.String),
  start: Schema.Number,
  now: Schema.Number,
  lanes: Lanes,
});
/** @type {typeof Lane.Type} */
const idle = {
  phase: "idle",
  output: null,
  error: "",
  generatedAt: 0,
  finishedAt: 0,
};
/** The request the tab kept, or null where it kept none.
 *  @param {typeof Props.Type} props */
const keptDraft = ({ kept }) => (typeof kept?.draft === "string" ? kept.draft : null);
/** @param {typeof Lane.Type} lane */
const waiting = ({ phase }) => phase === "generating" || phase === "rendering";
/** @param {typeof Lanes.Type} lanes */
const comparing = (lanes) => names.some((name) => waiting(lanes[name]));
/** @param {number} ms */
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;

const Message = UiSchema.TaggedEnum({
  Typed: { text: Schema.String },
  Submitted: { input: Schema.String, at: Schema.Number },
  Ticked: { at: Schema.Number },
  Generated: { name: Name, output: Output, at: Schema.Number },
  Failed: {
    name: Name,
    error: Schema.String,
    at: Schema.Number,
    output: Schema.optional(Output),
  },
  PreviewFailed: {
    name: Name,
    start: Schema.Number,
    error: Schema.String,
    at: Schema.Number,
  },
  PreviewReady: {
    name: Name,
    start: Schema.Number,
    at: Schema.Number,
  },
});

/** Share key publishing the generated request and instructions text by element id to
 *  descendant `<lf-generated-document>` widgets. */
export const BuilderDocumentsShare = Component.sharedKey({
  name: "WidgetBuilderDocuments",
  schema: Schema.Record(Schema.String, Schema.String),
});

const BuilderDocumentsScope = Html.component({
  name: "WidgetBuilderDocuments",
  props: Schema.Struct({ docs: Schema.Record(Schema.String, Schema.String) }),
  model: Schema.Null,
  message: Schema.Never,
  shares: {
    key: BuilderDocumentsShare,
    schema: Schema.Record(Schema.String, Schema.String),
    value: ({ props }) => props.docs,
  },
}).make({
  init: () => null,
  update: {},
  parts: () => ({}),
});

/** @param {typeof Model.Type} model */
function displayOf({ request, start, now, lanes }) {
  const busy = comparing(lanes);
  const { leaf, html } = lanes;
  const status = names.some((name) => lanes[name].phase === "preview-error")
    ? "A preview encountered an error."
    : busy
      ? "Comparing the same request…"
      : request === null
        ? "Ready when you are."
        : "Comparison finished.";
  /** @param {typeof Lane.Type} lane */
  const displayLane = (lane) => {
    const { phase, output, error, generatedAt, finishedAt } = lane;
    const elapsed = seconds(finishedAt - start);
    const statuses = {
      idle: "Ready when you are.",
      generating: "Generating…",
      rendering: "Rendering…",
      ready: `${output?.limited ? "Limited result" : "Preview ready"} in ${elapsed}`,
      failed: `Failed after ${elapsed}`,
      "preview-error": "Widget error.",
    };
    return {
      status: statuses[phase],
      clock: waiting(lane) ? seconds(now - start) : "",
      metrics:
        (phase === "ready" || phase === "preview-error") && output
          ? `${output.tokens ?? "Unknown"} output tokens · ${seconds(generatedAt - start)} generation · ${seconds(finishedAt - generatedAt)} rendering · ${output.model}`
          : request === null
            ? "Time and output tokens will appear here."
            : "",
      error,
      ready: phase === "ready",
      output,
    };
  };
  return {
    request,
    busy,
    status,
    lanes: { leaf: displayLane(leaf), html: displayLane(html) },
  };
}

// Restores a tab-kept draft into the uncontrolled textarea once on mount without
// interfering with live typing, keeps what the reader types there, and captures the
// request form's submission, on the box that holds the author's markup.
const BindBuilderForm = Mount.makeStream(
  "BindWidgetBuilderForm",
  { args: { initialRequest: Schema.NullOr(Schema.String) } },
  (authored, { initialRequest }) =>
    Stream.callback((queue) =>
      Effect.gen(function* () {
        const field = /** @type {HTMLTextAreaElement | null} */ (
          authored.querySelector("#widget-request")
        );
        if (field && initialRequest !== null) field.value = initialRequest;
        const controller = new AbortController();
        const { signal } = controller;
        yield* Effect.addFinalizer(() => Effect.sync(() => controller.abort()));
        authored.addEventListener(
          "input",
          (event) => {
            if (
              event.target instanceof HTMLTextAreaElement &&
              event.target.id === "widget-request"
            )
              Queue.offerUnsafe(queue, Message.Typed({ text: event.target.value }));
          },
          { signal },
        );
        authored.addEventListener(
          "submit",
          (event) => {
            const form = event.target;
            if (!(form instanceof HTMLFormElement) || form.id !== "widget-form") return;
            event.preventDefault();
            const current = /** @type {HTMLTextAreaElement | null} */ (
              form.querySelector("#widget-request")
            );
            Queue.offerUnsafe(
              queue,
              Message.Submitted({
                input: current?.value.trim() ?? "",
                at: performance.now(),
              }),
            );
          },
          { signal },
        );
      }),
    ),
);

// Dresses a listing's code, which the view draws anew for each text it shows, and
// releases the dressing as the listing goes.
const DressListing = Mount.make("DressWidgetBuilderListing", {}, (code) =>
  Effect.acquireRelease(
    Effect.promise(() => highlightCode(code)),
    (release) => Effect.sync(release),
  ).pipe(Effect.as(Component.noop)),
);

// Stages the generated iframe inside its lane's authored `<lf-sample>` preview container
// and keeps the empty placeholder hidden while ready. Its marker stands in the widget's
// own element, beside the author's markup.
const Preview = Mount.makeStream(
  "WidgetBuilderPreview",
  {
    args: {
      name: Name,
      output: Output,
      start: Schema.Number,
      ready: Schema.Boolean,
    },
  },
  (marker, { name, output, start }, changes) =>
    Stream.callback((queue) =>
      Effect.gen(function* () {
        const lane = marker.parentElement?.querySelector(`[data-approach="${name}"]`);
        const container = /** @type {HTMLElement | null} */ (
          lane?.querySelector('[data-part="preview"]') ?? null
        );
        if (!container) return;
        const empty = /** @type {HTMLElement | null} */ (
          lane?.querySelector('[data-part="empty"]') ?? null
        );
        /** @param {unknown} error */
        const failed = (error) => {
          Queue.offerUnsafe(
            queue,
            Message.PreviewFailed({
              name,
              start,
              error: error instanceof Error ? error.message : String(error),
              at: performance.now(),
            }),
          );
        };
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const staged =
              name === "leaf"
                ? stageLeafPreview(container, output.compiled, failed)
                : stagePreview(
                    container,
                    { html: output.code, css: output.css, js: output.js },
                    failed,
                  );
            staged.ready.then(() => {
              staged.frame.removeAttribute("data-staging");
              staged.frame.inert = false;
              staged.frame.removeAttribute("aria-hidden");
              Queue.offerUnsafe(
                queue,
                Message.PreviewReady({ name, start, at: performance.now() }),
              );
            }, failed);
            return staged;
          }),
          (staged) =>
            Effect.sync(() => {
              empty?.toggleAttribute("hidden", false);
              staged.dispose();
            }),
        );
        yield* Stream.runForEach(changes, ({ ready }) =>
          Effect.sync(() => {
            empty?.toggleAttribute("hidden", ready);
          }),
        );
      }),
    ),
);

const Clock = Subscription.make(
  "WidgetBuilderClock",
  Stream.tick("100 millis").pipe(
    Stream.map(() => Message.Ticked({ at: performance.now() })),
  ),
);

/** @param {typeof Name.Type} name @param {string} input */
function generate(name, input) {
  return Generate.make({ input, ...approaches[name] }).pipe(
    Command.match({
      onSuccess: ({ value, model, usage }) => {
        const at = performance.now();
        /** @type {typeof Output.Type | undefined} */
        let output;
        try {
          if (name === "html") {
            const { html, css, js } = readHtml(value);
            return Message.Generated({
              name,
              at,
              output: {
                code: html,
                compiled: "",
                css,
                js,
                limited: false,
                model,
                tokens: usage.outputTokens,
              },
            });
          }

          output = {
            code: JSON.stringify(value, null, 2),
            compiled: "",
            css: "",
            js: "",
            limited: Boolean(
              value &&
              typeof value === "object" &&
              "limitation" in value &&
              value.limitation,
            ),
            model,
            tokens: usage.outputTokens,
          };
          return Message.Generated({
            name,
            at,
            output: { ...output, compiled: catalog.compile(value) },
          });
        } catch (error) {
          return Message.Failed({
            name,
            error: error instanceof Error ? error.message : String(error),
            at,
            ...(output && { output }),
          });
        }
      },
      onFailure: (error) =>
        Message.Failed({ name, error: error.message, at: performance.now() }),
    }),
  );
}

/**
 * @param {import("/vendor/effect-ui.js").Component.Update<typeof Model.Type, typeof Message.Type, never, typeof Props.Type>} $
 * @param {typeof Name.Type} name
 * @param {Partial<typeof Lane.Type>} change
 */
function changeLane($, name, change) {
  return $.evolve({
    lanes: (lanes) => ({ ...lanes, [name]: { ...lanes[name], ...change } }),
  });
}

const LISTING_META = {
  "leaf-code": {
    lane: "leaf",
    part: "code",
    lang: "language-json",
    fallback: "No output yet.",
  },
  "leaf-compiled": {
    lane: "leaf",
    part: "compiled",
    lang: "language-html",
    fallback: "No source yet.",
  },
  "html-code": {
    lane: "html",
    part: "code",
    lang: "language-html",
    fallback: "No output yet.",
  },
  "html-css": {
    lane: "html",
    part: "css",
    lang: "language-css",
    fallback: "No output yet.",
  },
  "html-js": {
    lane: "html",
    part: "js",
    lang: "language-javascript",
    fallback: "No output yet.",
  },
};

/** Recursively decorate authored builder markup from pure display state. */
function drawBuilderNode(h, node, display, activeLane) {
  if (typeof node === "string") return node;
  const id = node.attrs.id ?? "";

  if (node.tag === "button" && id === "widget-generate") {
    return renderSource(h, node, {
      attrs: { disabled: display.busy ? "" : null },
    });
  }

  if (id === "widget-status") {
    return renderSource(h, node, { children: display.status });
  }

  if (node.tag === "pre" && Object.hasOwn(LISTING_META, id)) {
    if (display.request === null) return renderSource(h, node);
    const meta = LISTING_META[id];
    const output = display.lanes[meta.lane].output;
    const text = output?.[meta.part] || meta.fallback;
    return renderSource(h, node, {
      children: h.code
        .key(text)
        .class(meta.lang)
        .attr("data-part", meta.part)
        .onMount(DressListing())
        .children(text),
    });
  }

  const nextLane =
    node.attrs["data-approach"] === "leaf" || node.attrs["data-approach"] === "html"
      ? node.attrs["data-approach"]
      : activeLane;

  if (nextLane) {
    const lane = display.lanes[nextLane];
    const part = node.attrs["data-part"];
    if (part === "status") return renderSource(h, node, { children: lane.status });
    if (part === "clock") return renderSource(h, node, { children: lane.clock });
    if (part === "metrics") return renderSource(h, node, { children: lane.metrics });
    if (part === "error") {
      return renderSource(h, node, {
        attrs: { hidden: lane.error ? null : "" },
        children: lane.error,
      });
    }
  }

  // Stop descending into declared child widgets (`lf-sample`, `lf-generated-document`, etc.)
  // so their own `Seat`s draw them directly.
  if (node.tag.includes("-") || !node.children.length || node.markup !== undefined)
    return renderSource(h, node);

  return renderSource(h, node, {
    children: node.children.map((child) =>
      drawBuilderNode(h, child, display, nextLane),
    ),
  });
}

export const WidgetBuilder = Html.component({
  name: "WidgetBuilder",
  props: Props,
  model: Model,
  message: Message,
}).make({
  init: () => ({
    request: null,
    start: 0,
    now: 0,
    lanes: { leaf: idle, html: idle },
  }),
  update: {
    // The textarea holds what the reader types; the tab keeps it, so a reload restores
    // it (`keptDraft`).
    Typed: ($, { text }) => {
      const id = $.props.id;
      return id
        ? $.run(Kept.set({ id, name: "draft", scope: $.props.scope }, text))
        : $.model;
    },
    Submitted: ($, { input, at }) => {
      if ($.props.readonly || !input || comparing($.model.lanes)) return $.model;
      /** @type {typeof Lane.Type} */
      const lane = { ...idle, phase: "generating" };
      return $.evolve({
        request: input,
        start: at,
        now: at,
        lanes: { leaf: lane, html: lane },
      }).run(...names.map((name) => generate(name, input)));
    },
    Ticked: ($, { at }) => $.evolve({ now: at }),
    Generated: ($, { name, output, at }) =>
      changeLane($, name, { phase: "rendering", output, generatedAt: at }),
    Failed: ($, { name, error, at, output }) =>
      changeLane($, name, {
        phase: "failed",
        error,
        finishedAt: at,
        output: output ?? null,
      }),
    PreviewReady: ($, { name, start, at }) =>
      start === $.model.start
        ? changeLane($, name, { phase: "ready", finishedAt: at })
        : $.model,
    PreviewFailed: ($, { name, start, error, at }) => {
      if (start !== $.model.start) return $.model;
      return $.model.lanes[name].phase === "ready"
        ? changeLane($, name, { phase: "preview-error", error })
        : changeLane($, name, { phase: "failed", error, finishedAt: at });
    },
  },
  subscriptions: ({ model }) => [comparing(model.lanes) ? Clock : null],
  view: (h, model) => {
    const exhibit = Boolean(h.props.readonly);
    const display = displayOf(model);
    const initialRequest = keptDraft(h.props);
    // The box that holds the author's markup, on which the request form is bound.
    const authored = h.div.attr("data-lf-authored", "").style({ display: "contents" });
    const requestDoc = model.request ?? "No generation yet.";
    const docs = {
      "leaf-instructions": approaches.leaf.instructions,
      "leaf-request": requestDoc,
      "html-instructions": approaches.html.instructions,
      "html-request": requestDoc,
    };
    return BuilderDocumentsScope(h, {
      props: { docs },
      view: () =>
        renderHost(h, (root) =>
          root.children(
            // The previews' mount anchors come first, so the author's last block is the
            // last child of the page's frame, whose margin it trims (rendered.css).
            exhibit
              ? null
              : names.map((name) => {
                  const { phase, output } = model.lanes[name];
                  return output && (phase === "rendering" || phase === "ready")
                    ? h.span
                        .key(`${name}:${model.start}`)
                        .attr("hidden", "")
                        .attr("data-lf-gen", "1")
                        .onMount(
                          Preview({
                            name,
                            output,
                            start: model.start,
                            ready: phase === "ready",
                          }),
                        )
                    : null;
                }),
            (exhibit
              ? authored
              : authored.onMount(BindBuilderForm({ initialRequest }))
            ).children(
              (h.props.children ?? []).map((child) =>
                drawBuilderNode(h, child, display, null),
              ),
            ),
          ),
        ),
    });
  },
});

export default defineWidget("lf-widget-builder", WidgetBuilder, {
  kept: ["draft"],
});
