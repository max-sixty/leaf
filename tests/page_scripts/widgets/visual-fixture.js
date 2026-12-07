/* A visual stating its parts (`lfParts`), drawn together or revealed in stages. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import { declare, defineWidget, widgetProps } from "/runtime/effect-widget.js";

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

const VisualMount = Mount.make(
  "test/VisualFixture",
  {
    args: {
      tag: Schema.String,
      staged: Schema.Boolean,
      invalidPartId: Schema.Boolean,
    },
  },
  (node, { tag, staged, invalidPartId }) =>
    Effect.suspend(() => {
      node.innerHTML = MARKUP;
      const host = node.closest(tag);
      const outer = node.querySelector("#outer");
      const inner = node.querySelector("#inner");
      const outerSurface = node.querySelector("#outer-surface");
      const html = node.querySelector("#html");
      const htmlSurface = node.querySelector("#html-surface");
      const parts = [
        {
          id: invalidPartId ? "two words" : "outer",
          element: outer,
          surface: outerSurface,
          label: "Outer store",
        },
        { id: "inner", element: inner, label: "Inner decision" },
        { id: "html", element: html, surface: htmlSurface, label: "HTML target" },
      ];
      if (host) /** @type {any} */ (host).parts = parts;
      if (staged && inner instanceof SVGElement) inner.style.display = "none";
      const release = declare(node, {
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
            reveal: (id) => {
              if (id !== "inner" || !(inner instanceof SVGElement)) return;
              inner.style.display = "";
              host?.dispatchEvent(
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

export function defineVisualFixture({
  tag = "lf-test-visual",
  staged = false,
  invalidPartId = false,
} = {}) {
  const VisualFixture = Html.component({
    name: `VisualFixture:${tag}`,
    props: Schema.Struct(widgetProps),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      h.div
        .style({ display: "contents" })
        .onMount(VisualMount({ tag, staged, invalidPartId })),
  });
  return defineWidget(tag, VisualFixture);
}
