/* Both arms ask the same host model for the same request under different output
 * contracts. The component owns each arm's progress and settles the comparison
 * after both previews have started or failed. The form and result sections are
 * authored, so one Mount follows the component’s display at those nodes. Each
 * preview Mount reveals its own frame before reporting readiness. */
import {
  Command,
  Effect,
  Html,
  Mount,
  Option,
  Queue,
  Schema,
  Stream,
  Subscription,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget } from "/runtime/effect-widget.js";
import { dressCode, tabStore } from "/runtime/widget-api.js";
import { Generate, KeepInTab } from "/runtime/widget-services.js";
import { keepsText } from "/runtime/lib/keeps.js";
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
const requestKey = "dynamic-widgets:request";
const Name = Schema.Literals(names);
const ElementNode = Schema.instanceOf(HTMLElement);
const Form = Schema.Struct({
  form: Schema.instanceOf(HTMLFormElement),
  field: Schema.instanceOf(HTMLTextAreaElement),
  button: Schema.instanceOf(HTMLButtonElement),
  status: ElementNode,
});
const Region = Schema.Struct({
  section: ElementNode,
  status: ElementNode,
  clock: ElementNode,
  metrics: ElementNode,
  error: ElementNode,
  preview: ElementNode,
  empty: ElementNode,
  request: ElementNode,
  instructions: ElementNode,
  code: ElementNode,
  compiled: Schema.NullOr(ElementNode),
  css: Schema.NullOr(ElementNode),
  js: Schema.NullOr(ElementNode),
});
const Regions = Schema.Struct({ leaf: Region, html: Region });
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
  previewErrorAt: Schema.Number,
});
const Props = Schema.Struct({
  form: Form,
  regions: Regions,
  initialRequest: Schema.NullOr(Schema.String),
  exhibit: Schema.Boolean,
});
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
  previewErrorAt: 0,
};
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

const LaneDisplay = Schema.Struct({
  status: Schema.String,
  clock: Schema.String,
  metrics: Schema.String,
  error: Schema.String,
  ready: Schema.Boolean,
  output: Schema.NullOr(Output),
});
const Display = Schema.Struct({
  request: Schema.NullOr(Schema.String),
  busy: Schema.Boolean,
  status: Schema.String,
  lanes: Schema.Struct({ leaf: LaneDisplay, html: LaneDisplay }),
});

/** @param {typeof Model.Type} model */
function displayOf({ request, start, now, lanes }) {
  const busy = comparing(lanes);
  const { leaf, html } = lanes;
  const previewErrorAt = Math.max(leaf.previewErrorAt, html.previewErrorAt);
  const status =
    previewErrorAt > Math.max(leaf.finishedAt, html.finishedAt)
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

/** @param {HTMLElement} element @param {string} text */
function holdDocument(element, text) {
  if (Reflect.get(element, "document") === text) return;
  Reflect.set(element, "document", text);
  element.dispatchEvent(new Event("change"));
}

/** @param {typeof Region.Type} region @param {typeof Output.Type | null} output */
function writeListings(region, output) {
  /** @type {[HTMLElement | null, string][]} */
  const listings = [
    [region.code, output?.code ?? "No output yet."],
    [region.compiled, output?.compiled || "No source yet."],
    [region.css, output?.css ?? "No output yet."],
    [region.js, output?.js ?? "No output yet."],
  ];
  let changed = false;
  for (const [listing, text] of listings) {
    if (!listing || listing.textContent === text) continue;
    keepsText(listing, text);
    delete listing.dataset.lfSyntax;
    changed = true;
  }
  if (changed && output) void dressCode(region.section);
}

// The page authors the controls, text and source slots, which the view cannot draw
// into. One Mount listens to the native form and reflects the current display there.
const PresentBuilder = Mount.makeStream(
  "PresentWidgetBuilder",
  {
    args: {
      form: Form,
      regions: Regions,
      initialRequest: Schema.NullOr(Schema.String),
      display: Display,
    },
  },
  (_marker, { form, regions, initialRequest }, changes) =>
    Stream.callback((queue) =>
      Effect.gen(function* () {
        const controller = new AbortController();
        const { signal } = controller;
        yield* Effect.addFinalizer(() => Effect.sync(() => controller.abort()));
        if (initialRequest !== null) form.field.value = initialRequest;
        for (const name of names)
          holdDocument(regions[name].instructions, approaches[name].instructions);
        form.field.addEventListener(
          "input",
          () => {
            Queue.offerUnsafe(queue, Message.Typed({ text: form.field.value }));
          },
          { signal },
        );
        form.form.addEventListener(
          "submit",
          (event) => {
            event.preventDefault();
            Queue.offerUnsafe(
              queue,
              Message.Submitted({
                input: form.field.value.trim(),
                at: performance.now(),
              }),
            );
          },
          { signal },
        );
        yield* Stream.runForEach(
          Stream.zipWithPrevious(changes),
          ([previous, { display }]) =>
            Effect.sync(() => {
              const before = Option.getOrUndefined(previous)?.display;
              form.button.toggleAttribute("disabled", display.busy);
              keepsText(form.status, display.status);
              for (const name of names) {
                const region = regions[name];
                const lane = display.lanes[name];
                if (before?.request !== display.request)
                  holdDocument(region.request, display.request ?? "No generation yet.");
                if (
                  display.request !== null &&
                  (before?.request === null ||
                    before?.lanes[name].output !== lane.output)
                )
                  writeListings(region, lane.output);
                keepsText(region.status, lane.status);
                keepsText(region.clock, lane.clock);
                keepsText(region.metrics, lane.metrics);
                keepsText(region.error, lane.error);
                region.error.toggleAttribute("hidden", !lane.error);
                region.empty.toggleAttribute("hidden", lane.ready);
              }
            }),
        );
      }),
    ),
);

// A preview belongs inside its authored lf-sample, which the component's light-DOM
// view cannot reach. The Mount owns the frame and its listeners until the arm fails,
// a new request clears it, or the builder closes. Ready keeps the same mount and frame.
const Preview = Mount.makeStream(
  "WidgetBuilderPreview",
  {
    args: { name: Name, container: ElementNode, output: Output, start: Schema.Number },
  },
  (_marker, { name, container, output, start }) =>
    Stream.callback((queue) => {
      let active = true;
      /** @param {unknown} error */
      const failed = (error) => {
        if (!active) return;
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
      return Effect.acquireRelease(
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
            if (!active) return;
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
            active = false;
            staged.dispose();
          }),
      );
    }),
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

export const WidgetBuilder = Html.component({
  name: "WidgetBuilder",
  props: Props,
  model: Model,
  message: Message,
}).make({
  init: () => ({ request: null, start: 0, now: 0, lanes: { leaf: idle, html: idle } }),
  update: {
    Typed: ($, { text }) =>
      $.run(KeepInTab.make({ key: requestKey, value: text }).pipe(Command.asNoop)),
    Submitted: ($, { input, at }) => {
      if ($.props.exhibit || !input || comparing($.model.lanes)) return $.model;
      /** @type {typeof Lane.Type} */
      const lane = { ...idle, phase: "generating" };
      return $.set({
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
        ? changeLane($, name, { phase: "preview-error", error, previewErrorAt: at })
        : changeLane($, name, { phase: "failed", error, finishedAt: at });
    },
  },
  subscriptions: ({ model }) => [comparing(model.lanes) ? Clock : null],
  view: (h, model) => {
    const marker = h.div.attr("hidden", "");
    if (h.props.exhibit) return marker;
    const { form, regions, initialRequest } = h.props;
    return marker
      .onMount(
        PresentBuilder({ form, regions, initialRequest, display: displayOf(model) }),
      )
      .children(
        names.map((name) => {
          const { phase, output } = model.lanes[name];
          return output && (phase === "rendering" || phase === "ready")
            ? h.span.key(`${name}:${model.start}`).onMount(
                Preview({
                  name,
                  container: h.props.regions[name].preview,
                  output,
                  start: model.start,
                }),
              )
            : null;
        }),
      );
  },
});

/** @param {HTMLElement} host @param {typeof Name.Type} name */
function readRegion(host, name) {
  const section = host.querySelector(`[data-approach="${name}"]`);
  /** @param {string} key */
  const part = (key) => section?.querySelector(`[data-part="${key}"]`);
  return {
    section,
    status: part("status"),
    clock: part("clock"),
    metrics: part("metrics"),
    error: part("error"),
    preview: part("preview"),
    empty: part("empty"),
    request: part("request"),
    instructions: part("instructions"),
    code: part("code"),
    compiled: part("compiled"),
    css: part("css"),
    js: part("js"),
  };
}

const readProps = Schema.decodeUnknownSync(Props);

defineWidget("lf-widget-builder", WidgetBuilder, {
  inputs: (host) =>
    readProps({
      form: {
        form: host.querySelector("#widget-form"),
        field: host.querySelector("#widget-request"),
        button: host.querySelector("#widget-generate"),
        status: host.querySelector("#widget-status"),
      },
      regions: { leaf: readRegion(host, "leaf"), html: readRegion(host, "html") },
      initialRequest: tabStore.get(requestKey),
      exhibit: host.matches("[data-lf-exhibit] *"),
    }),
});
