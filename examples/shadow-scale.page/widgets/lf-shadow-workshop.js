import { Command, Effect, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { PlaygroundMessage, PlaygroundShare } from "/widgets/lf-playground.js";

const L = (x, y, blur, spread, opacity) => ({ x, y, blur, spread, opacity });
const DEFAULT_SCALE = {
  colour: "#0e0d0a",
  resting: [L(0, 0, 1, 0, 3), L(0, 1, 1, 0, 3), L(0, 3, 2, 0, 3)],
  raised: [L(0, 1, 2, 0, 5), L(0, 4, 6, 0, 5), L(0, 10, 12, 0, 4)],
  overlay: [L(0, 2, 3, 0, 8), L(0, 7, 6, 0, 8), L(0, 15, 8, 0, 8), L(0, 26, 10, 0, 8)],
};
const LEVELS = [
  ["resting", "Resting", "Stationary surfaces"],
  ["raised", "Raised", "Interactive planes"],
  ["overlay", "Overlay", "Transient surfaces"],
];
const SLIDERS = [
  ["x", "Horizontal", -20, 20],
  ["y", "Height", 0, 40],
  ["blur", "Blur", 0, 48],
  ["spread", "Spread", -10, 10],
  ["opacity", "Opacity", 0, 30],
];
const MAX_LAYERS = 4;
const KEYS = ["colour", "resting", "raised", "overlay"];
const canonical = (scale) =>
  JSON.stringify(scale, [...KEYS, ...SLIDERS.map(([key]) => key)]);
const PRESETS = [
  [
    "Flat",
    {
      colour: "#0e0d0a",
      resting: [L(0, 0, 0, 1, 6)],
      raised: [L(0, 0, 0, 1, 6), L(0, 1, 2, 0, 5)],
      overlay: [L(0, 0, 0, 1, 8), L(0, 2, 4, 0, 6)],
    },
  ],
  ["Soft", DEFAULT_SCALE],
  [
    "Deep",
    {
      colour: "#0e0d0a",
      resting: [L(0, 1, 2, 0, 6), L(0, 4, 8, 0, 6)],
      raised: [L(0, 2, 4, 0, 8), L(0, 8, 16, 0, 8), L(0, 18, 28, 0, 7)],
      overlay: [
        L(0, 4, 6, 0, 10),
        L(0, 12, 18, 0, 10),
        L(0, 24, 32, 0, 10),
        L(0, 40, 48, -4, 12),
      ],
    },
  ],
].map(([name, scale]) => ({ name, scale, canonical: canonical(scale) }));

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(" ");
const layerCss = (l, colour) =>
  `${l.x}px ${l.y}px ${l.blur}px ${l.spread}px rgb(${rgb(colour)} / ${l.opacity / 100})`;
const shadowCss = (layers, colour) => layers.map((l) => layerCss(l, colour)).join(", ");
const summary = (l) => `${l.x}px x · ${l.y}px y · ${l.blur}px blur`;
const instructionText = (scale) => {
  const tokens = LEVELS.map(
    ([key]) => `--shadow-${key}: ${shadowCss(scale[key], scale.colour)};`,
  ).join("\n");
  return `Set the shadow tokens in src/styles/tokens.css to:\n${tokens}\nThen show me the DecisionCard at all three elevations in light and dark.`;
};

const LevelKey = Schema.Literals(["resting", "raised", "overlay"]);
const SliderKey = Schema.Literals(["x", "y", "blur", "spread", "opacity"]);

const Msg = UiSchema.TaggedEnum({
  SelectedLevel: { level: LevelKey },
  SelectedLayer: { index: Schema.Number },
  SelectedPreset: { name: Schema.String },
  AddedLayer: {},
  ChangedLayer: { key: SliderKey, value: Schema.Number },
  ChangedColour: { colour: Schema.String },
  Choose: {},
  Reset: {},
  SyncInstruction: {},
});

const InitSync = Command.make("ShadowWorkshop.initSync", {}, () =>
  Effect.succeed(Msg.SyncInstruction()),
);

const cardView = (h, boxShadow) =>
  h.article
    .class("decision-card")
    .style({ boxShadow })
    .children(
      h.span.class("decision-card__eyebrow").children("Decision"),
      h.p
        .class("decision-card__title")
        .children("A shared decision stays close to the work."),
      h.div.class("decision-card__meta").children(h.span, h.span),
    );

const ShadowWorkshop = Html.component({
  name: "ShadowWorkshop",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ level: LevelKey, layer: Schema.Number }),
  message: Msg,
  reads: {
    playground: {
      provider: PlaygroundShare,
      optional: true,
      onChange: () => Msg.SyncInstruction(),
      report: () => ({
        actions: true,
        slices: {
          scale: { default: DEFAULT_SCALE, editor: "shadow-inspector" },
        },
      }),
    },
  },
}).make({
  init: ($) => $.set({ level: "resting", layer: 0 }).run(InitSync.make()),
  update: {
    SelectedLevel: ($, { level }) => $.evolve({ level, layer: 0 }),
    SelectedLayer: ($, { index }) => $.evolve({ layer: index }),
    SelectedPreset: ($, { name }) => {
      const preset = PRESETS.find((item) => item.name === name);
      if (!preset) return $;
      return $.send(
        PlaygroundShare,
        PlaygroundMessage.SetValues({ values: { scale: preset.scale } }),
      );
    },
    AddedLayer: ($) => {
      const scale = $.reads.playground?.values?.scale ?? DEFAULT_SCALE;
      const { level } = $.model;
      const layers = scale[level];
      if (layers.length >= MAX_LAYERS) return $;
      const last = layers.at(-1);
      const next = { ...last, y: last.y * 2 || 2, blur: last.blur * 2 || 2 };
      return $.evolve({ layer: layers.length }).send(
        PlaygroundShare,
        PlaygroundMessage.SetValues({
          values: { scale: { ...scale, [level]: [...layers, next] } },
        }),
      );
    },
    ChangedLayer: ($, { key, value }) => {
      const scale = $.reads.playground?.values?.scale ?? DEFAULT_SCALE;
      const { level } = $.model;
      const layers = scale[level];
      const active = Math.min($.model.layer, layers.length - 1);
      const next = layers.map((layer, index) =>
        index === active ? { ...layer, [key]: value } : layer,
      );
      return $.send(
        PlaygroundShare,
        PlaygroundMessage.SetValues({
          values: { scale: { ...scale, [level]: next } },
        }),
      );
    },
    ChangedColour: ($, { colour }) => {
      const scale = $.reads.playground?.values?.scale ?? DEFAULT_SCALE;
      return $.send(
        PlaygroundShare,
        PlaygroundMessage.SetValues({ values: { scale: { ...scale, colour } } }),
      );
    },
    Choose: ($) => $.send(PlaygroundShare, PlaygroundMessage.Choose()),
    Reset: ($) => $.send(PlaygroundShare, PlaygroundMessage.Reset()),
    SyncInstruction: ($) => {
      const shared = $.reads.playground;
      const scale = shared?.values?.scale;
      if (!shared || !scale) return $;
      const text = instructionText(scale);
      return text !== shared.instruction
        ? $.send(PlaygroundShare, PlaygroundMessage.SetInstruction({ text }))
        : $;
    },
  },
  view: (h, model) => {
    const shared = h.reads.playground;
    const scale = shared?.values?.scale ?? DEFAULT_SCALE;
    const chosenScale = canonical(scale);
    const chosen = Boolean(shared?.chosen);
    const choosable = Boolean(shared?.choosable);
    const [, currentName, currentRole] = LEVELS.find(([key]) => key === model.level);
    const layers = scale[model.level];
    const activeLayer = Math.min(model.layer, layers.length - 1);
    const current = layers[activeLayer];
    return drawRoot(h, (root) =>
      root.children(
        h.div
          .class("ws-stage")
          .attr("data-lf-said", "")
          .children(
            h.div.children(
              h.div.class("ws-eyebrow").children("Elevation"),
              h.h3.class("ws-title").children("Shadow scale"),
            ),
            h.div.class("ws-stage-levels").children(
              LEVELS.map(([key, name, role]) =>
                h.button
                  .key(key)
                  .attr("type", "button")
                  .class("ws-level")
                  .attr("aria-pressed", String(key === model.level))
                  .on("click", Msg.SelectedLevel({ level: key }))
                  .children(
                    cardView(h, shadowCss(scale[key], scale.colour)),
                    h.span.children(
                      h.span.class("ws-level-name").children(name),
                      h.span.class("ws-level-role").children(role),
                    ),
                  ),
              ),
            ),
          ),
        h.div
          .attr("id", "shadow-inspector")
          .class("ws-inspector")
          .attr("data-lf-said", "")
          .children(
            h.div.class("ws-inspector-head").children(
              h.div.children(
                h.div.class("ws-eyebrow").children(currentRole),
                h.h3.class("ws-title").children(currentName),
              ),
              h.props.exhibit
                ? null
                : h.div.class("ws-actions").children(
                    h.button
                      .attr("type", "button")
                      .class("ws-reset")
                      .on("click", Msg.Reset())
                      .children("Reset"),
                    h.button
                      .attr("type", "button")
                      .class("ws-save")
                      .attr("data-lf-playground-choose", "")
                      .attr("data-lf-room", "Save decision\nUndo choice")
                      .attr("aria-disabled", choosable ? undefined : "true")
                      .on("click", Msg.Choose())
                      .children(
                        h.span.children(chosen ? "Undo choice" : "Save decision"),
                      ),
                  ),
            ),
            h.div
              .class("ws-presets")
              .attr("role", "group")
              .attr("aria-labelledby", "ws-presets-label")
              .children(
                h.span.attr("id", "ws-presets-label").children("Scale presets"),
                PRESETS.map((preset) =>
                  h.button
                    .key(preset.name)
                    .attr("type", "button")
                    .class("ws-preset")
                    .attr("aria-pressed", String(preset.canonical === chosenScale))
                    .on("click", Msg.SelectedPreset({ name: preset.name }))
                    .children(preset.name),
                ),
              ),
            h.div.class("ws-row").children(
              h.b.children(
                "Shadow layers ",
                h.span.children(`${layers.length} of ${MAX_LAYERS}`),
              ),
              h.button
                .attr("type", "button")
                .class("ws-add")
                .attr("aria-disabled", layers.length >= MAX_LAYERS ? "true" : undefined)
                .on("click", Msg.AddedLayer())
                .children("Add layer"),
            ),
            h.div.class("ws-layers").children(
              layers.map((layer, index) =>
                h.button
                  .key(String(index))
                  .attr("type", "button")
                  .class("ws-layer")
                  .attr("aria-pressed", String(index === activeLayer))
                  .on("click", Msg.SelectedLayer({ index }))
                  .children(
                    h.span
                      .class("ws-layer-tile")
                      .style({
                        marginLeft: `${index * 6}px`,
                        boxShadow: shadowCss([layer], scale.colour),
                      })
                      .children(String(index + 1)),
                    h.span
                      .class("ws-layer-text")
                      .children(
                        h.span.children(`Layer ${index + 1}`),
                        h.span.children(summary(layer)),
                      ),
                  ),
              ),
            ),
            h.div.class("ws-sliders").children(
              SLIDERS.map(([key, name, min, max]) => {
                const value = current[key];
                const fill = ((value - min) / (max - min)) * 100;
                return h.label
                  .key(key)
                  .class("ws-slider")
                  .style({ "--fill": `${fill}%` })
                  .children(
                    h.span.class("ws-slider-name").children(name),
                    h.span.class("ws-slider-value").children(String(value)),
                    h.input
                      .attr("type", "range")
                      .attr("min", String(min))
                      .attr("max", String(max))
                      .attr("step", "1")
                      .value(String(value))
                      .on("input", ({ value: next }) =>
                        Msg.ChangedLayer({ key, value: Number(next) }),
                      ),
                  );
              }),
              h.label.class("ws-colour").children(
                h.span.children("Colour"),
                h.span.children(
                  h.span.children(scale.colour),
                  h.input
                    .attr("type", "color")
                    .value(scale.colour)
                    .on("input", ({ value }) => Msg.ChangedColour({ colour: value })),
                ),
              ),
            ),
          ),
      ),
    );
  },
});

export default defineWidget("lf-shadow-workshop", ShadowWorkshop);
