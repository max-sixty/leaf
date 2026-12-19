/* Compiled from visual-fixture.ts by build/typescript.mjs; edit that file. */ /* A visual stating its parts (`lfParts`), drawn together or revealed in stages.
 * Served as `widgets/<tag>.js` under each tag a test declares it for. A `staged`
 * element draws `inner` only once its `reveal` asks, as an animation or stepper draws
 * it; `outer-part` names the outer part's id, which a test makes invalid to draw the
 * package error. It keeps the parts it states as its own `parts`, which a test edits
 * (tests/in_page/render_reactions.ts). */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  declare,
  defineWidget,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";

const MARKUP = `<svg viewBox="0 0 240 120" width="240" height="120">
      <g id="outer">
        <rect id="outer-surface" x="10" y="10" width="220" height="100" rx="8"
              fill="#dbeafe" stroke="#2563eb" stroke-width="2"></rect>
        <line id="outer-decoration" x1="25" y1="36" x2="215" y2="36"
              stroke="#2563eb" stroke-width="2"></line>
        <g id="inner">
          <path d="M120 44 L158 76 L120 104 L82 76 Z"
                fill="#fef3c7"></path>
          <line x1="100" y1="76" x2="140" y2="76"
                stroke="#d97706" stroke-width="2"></line>
        </g>
      </g>
    </svg>
    <div id="html" style="width: 220px; padding: 8px;">
      <span id="html-surface" style="display: inline-block; border-radius: 12px; padding: 4px 10px; background: #dbeafe;">HTML surface</span>
      <span id="html-decoration"> · decoration</span>
    </div>`;

const tag =
  new URL(import.meta.url).pathname.split("/").at(-1)?.replace(/\.js$/, "") ?? "";

const VisualMount = Mount.make(
  "test/VisualFixture",
  {
    args: {
      staged: Schema.Boolean,
      outerPart: Schema.String,
    },
  },
  (host             , { staged, outerPart }) =>
    Effect.suspend(() => {
      const drawn = (selector        ) => {
        const element = host.querySelector(selector);
        if (!element) throw new Error(`The visual draws no ${selector}`);
        return element;
      };
      const inner = drawn("#inner");
      const parts = [
        {
          id: outerPart,
          element: drawn("#outer"),
          surface: drawn("#outer-surface"),
          label: "Outer store",
        },
        { id: "inner", element: inner, label: "Inner decision" },
        {
          id: "html",
          element: drawn("#html"),
          surface: drawn("#html-surface"),
          label: "HTML target",
        },
      ];
      Object.assign(host, { parts });
      if (staged && inner instanceof SVGElement) inner.style.display = "none";
      const release = declare(host, {
        lfParts: {
          read: () =>
            staged
              ? parts.filter(
                  (part) =>
                    part.id !== "inner" ||
                    !(inner instanceof SVGElement) ||
                    inner.style.display !== "none",
                )
              : parts,
          ...(staged && {
            reveal: (id        ) => {
              if (id !== "inner" || !(inner instanceof SVGElement)) return;
              inner.style.display = "";
              host.dispatchEvent(
                new CustomEvent("lf-layout", { bubbles: true, composed: true }),
              );
            },
          }),
        },
      });
      return Effect.acquireRelease(Effect.succeed(Component.noop), () =>
        Effect.sync(release),
      );
    }),
);

const VisualFixture = Html.component({
  name: `VisualFixture:${tag}`,
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const attrs = h.props.attrs ?? {};
    const staged = Object.hasOwn(attrs, "staged");
    const outerPart = attrs["outer-part"] ?? "outer";
    return drawRoot(h, (root) =>
      root
        .onMount(VisualMount({ staged, outerPart }))
        .children(h.div.style({ display: "contents" }).prop("innerHTML", MARKUP)),
    );
  },
});

export default defineWidget(tag, VisualFixture);
