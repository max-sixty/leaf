/* Both arms ask the same host model for the same request under different output
 * contracts. The component owns each arm's progress and settles the comparison
 * after both previews have started or failed. The form and result sections are
 * authored, so their controls, disclosure state and anchors stay in place. */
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
const byIdentity = () => Object.is;
const ElementNode = Schema.instanceOf(HTMLElement).pipe(
  Schema.overrideToEquivalence(byIdentity),
);
const Form = Schema.Struct({
  form: Schema.instanceOf(HTMLFormElement).pipe(
    Schema.overrideToEquivalence(byIdentity),
  ),
  field: Schema.instanceOf(HTMLTextAreaElement).pipe(
    Schema.overrideToEquivalence(byIdentity),
  ),
  button: Schema.instanceOf(HTMLButtonElement).pipe(
    Schema.overrideToEquivalence(byIdentity),
  ),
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
});
const Props = Schema.Struct({
  form: Form,
  regions: Regions,
  saved: Schema.NullOr(Schema.String),
  exhibit: Schema.Boolean,
});
const Lanes = Schema.Struct({ leaf: Lane, html: Lane });
const Model = Schema.Struct({ start: Schema.Number, lanes: Lanes });
/** @type {typeof Lane.Type} */
const idle = { phase: "idle", output: null, error: "", generatedAt: 0, finishedAt: 0 };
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
    frame: ElementNode,
    at: Schema.Number,
  },
});

/** @param {HTMLElement} element @param {string} text */
function holdDocument(element, text) {
  Reflect.set(element, "document", text);
  element.dispatchEvent(new Event("change"));
}

const Seed = Command.make(
  "SeedWidgetBuilder",
  { args: { form: Form, regions: Regions, saved: Schema.NullOr(Schema.String) } },
  ({ form, regions, saved }) =>
    Effect.sync(() => {
      if (saved !== null) form.field.value = saved;
      for (const name of names) {
        holdDocument(regions[name].instructions, approaches[name].instructions);
        holdDocument(regions[name].request, "No generation yet.");
      }
      return Component.noop;
    }),
);

const PaintComparison = Command.make(
  "PaintWidgetComparison",
  { args: { form: Form, status: Schema.String, busy: Schema.Boolean } },
  ({ form, status, busy }) =>
    Effect.sync(() => {
      form.button.toggleAttribute("disabled", busy);
      keepsText(form.status, status);
      return Component.noop;
    }),
);

const PaintLane = Command.make(
  "PaintWidgetLane",
  {
    args: {
      region: Region,
      lane: Lane,
      start: Schema.Number,
      input: Schema.optional(Schema.String),
    },
  },
  ({ region, lane, start, input }) =>
    Effect.sync(() => {
      const { phase, output, error, generatedAt, finishedAt } = lane;
      if (input !== undefined) holdDocument(region.request, input);
      /** @type {[HTMLElement | null, string][]} */
      const listings = [
        [region.code, output?.code ?? "No output yet."],
        [region.compiled, output?.compiled || "No source yet."],
        [region.css, output?.css ?? "No output yet."],
        [region.js, output?.js ?? "No output yet."],
      ];
      for (const [listing, text] of listings) {
        if (!listing || listing.textContent === text) continue;
        keepsText(listing, text);
        delete listing.dataset.lfSyntax;
      }
      if (phase === "rendering") void dressCode(region.section);
      const elapsed = seconds(finishedAt - start);
      const status = {
        idle: "Ready when you are.",
        generating: "Generating…",
        rendering: "Rendering…",
        ready: `${output?.limited ? "Limited result" : "Preview ready"} in ${elapsed}`,
        failed: `Failed after ${elapsed}`,
        "preview-error": "Widget error.",
      };
      keepsText(region.status, status[phase]);
      if (phase !== "preview-error")
        keepsText(
          region.metrics,
          phase === "ready" && output
            ? `${output.tokens ?? "Unknown"} output tokens · ${seconds(generatedAt - start)} generation · ${seconds(finishedAt - generatedAt)} rendering · ${output.model}`
            : "",
        );
      keepsText(region.error, error);
      region.error.toggleAttribute("hidden", !error);
      region.empty.toggleAttribute("hidden", phase === "ready");
      if (phase !== "rendering")
        keepsText(region.clock, phase === "generating" ? "0.0 s" : "");
      return Component.noop;
    }),
);

const PaintClock = Command.make(
  "PaintWidgetClock",
  { args: { clocks: Schema.Array(ElementNode), elapsed: Schema.String } },
  ({ clocks, elapsed }) =>
    Effect.sync(() => {
      for (const clock of clocks) keepsText(clock, elapsed);
      return Component.noop;
    }),
);

const RevealPreview = Command.make(
  "RevealWidgetPreview",
  { args: { frame: ElementNode } },
  ({ frame }) =>
    Effect.sync(() => {
      frame.removeAttribute("data-staging");
      frame.inert = false;
      frame.removeAttribute("aria-hidden");
      return Component.noop;
    }),
);

const ReadForm = Mount.makeStream(
  "WidgetBuilderForm",
  { args: { form: Form } },
  (_marker, { form }) =>
    Stream.callback((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const controller = new AbortController();
          const { signal } = controller;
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
          return controller;
        }),
        (controller) => Effect.sync(() => controller.abort()),
      ),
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
      /** @param {unknown} error */
      const failed = (error) =>
        Queue.offerUnsafe(
          queue,
          Message.PreviewFailed({
            name,
            start,
            error: error instanceof Error ? error.message : String(error),
            at: performance.now(),
          }),
        );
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
          staged.ready.then(
            () =>
              Queue.offerUnsafe(
                queue,
                Message.PreviewReady({
                  name,
                  start,
                  frame: staged.frame,
                  at: performance.now(),
                }),
              ),
            failed,
          );
          return staged;
        }),
        (staged) => Effect.sync(() => staged.dispose()),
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
 * @param {Component.Update<typeof Model.Type, typeof Message.Type, never, typeof Props.Type>} $
 * @param {typeof Name.Type} name
 * @param {Partial<typeof Lane.Type>} change
 */
function settle($, name, change) {
  const { form, regions } = $.props;
  const { start, lanes } = $.model;
  const lane = { ...lanes[name], ...change };
  const next = { ...lanes, [name]: lane };
  const busy = comparing(next);
  const step = $.evolve({ lanes: next }).run(
    PaintLane.make({ region: regions[name], lane, start }),
  );
  if (lane.phase === "preview-error")
    return step.run(
      PaintComparison.make({ form, busy, status: "A preview encountered an error." }),
    );
  return busy
    ? step
    : step.run(PaintComparison.make({ form, busy, status: "Comparison finished." }));
}

export const WidgetBuilder = Html.component({
  name: "WidgetBuilder",
  props: Props,
  model: Model,
  message: Message,
}).make({
  init: ($) => {
    const { form, regions, saved, exhibit } = $.props;
    const step = $.set({ start: 0, lanes: { leaf: idle, html: idle } });
    return exhibit ? step : step.run(Seed.make({ form, regions, saved }));
  },
  update: {
    Typed: ($, { text }) =>
      $.run(KeepInTab.make({ key: requestKey, value: text }).pipe(Command.asNoop)),
    Submitted: ($, { input, at }) => {
      const { exhibit, form, regions } = $.props;
      if (exhibit || !input || comparing($.model.lanes)) return $.model;
      /** @type {typeof Lane.Type} */
      const lane = { ...idle, phase: "generating" };
      return $.set({ start: at, lanes: { leaf: lane, html: lane } }).run(
        PaintComparison.make({
          form,
          status: "Comparing the same request…",
          busy: true,
        }),
        ...names.map((name) =>
          PaintLane.make({ region: regions[name], lane, start: at, input }),
        ),
        ...names.map((name) => generate(name, input)),
      );
    },
    Ticked: ($, { at }) =>
      $.run(
        PaintClock.make({
          clocks: names
            .filter((name) => waiting($.model.lanes[name]))
            .map((name) => $.props.regions[name].clock),
          elapsed: seconds(at - $.model.start),
        }),
      ),
    Generated: ($, { name, output, at }) =>
      settle($, name, { phase: "rendering", output, generatedAt: at }),
    Failed: ($, { name, error, at, output }) =>
      settle($, name, {
        phase: "failed",
        error,
        finishedAt: at,
        output: output ?? null,
      }),
    PreviewReady: ($, { name, start, frame, at }) =>
      start === $.model.start
        ? settle($, name, { phase: "ready", finishedAt: at }).run(
            RevealPreview.make({ frame }),
          )
        : $.model,
    PreviewFailed: ($, { name, start, error, at }) =>
      start === $.model.start
        ? settle($, name, {
            phase: $.model.lanes[name].phase === "ready" ? "preview-error" : "failed",
            error,
            finishedAt: at,
          })
        : $.model,
  },
  subscriptions: ({ model }) => [comparing(model.lanes) ? Clock : null],
  view: (h, model) => {
    const marker = h.div.attr("hidden", "");
    if (h.props.exhibit) return marker;
    return marker.onMount(ReadForm({ form: h.props.form })).children(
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
      saved: tabStore.get(requestKey),
      exhibit: host.matches("[data-lf-exhibit] *"),
    }),
});
