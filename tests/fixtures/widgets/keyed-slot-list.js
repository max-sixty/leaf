/* Compiled from keyed-slot-list.ts by build/typescript.mjs; edit that file. */ /* A keyed shadow row that holds a native slotted editor: the row in the shadow root
 * holds a slot, and the editor stands in the host's light DOM, assigned to it. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { shadowStage } from "/runtime/widget-api.js";

const SlotListMount = Mount.make(
  "test/KeyedSlotList",
  { args: {} },
  (host             ) =>
    Effect.sync(() => {
      const scope = document.createElement("section");
      const row = document.createElement("div");
      row.dataset.row = "draft";
      const slot = document.createElement("slot");
      slot.name = "editor";
      row.append(slot);
      scope.append(row);
      const editor = document.createElement("input");
      editor.slot = "editor";
      editor.setAttribute("aria-label", "Draft");
      shadowStage(host, [scope]);
      host.append(editor);
      return Component.noop;
    }),
);

const KeyedSlotList = Html.component({
  name: "KeyedSlotList",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => drawRoot(h, (root) => root.onMount(SlotListMount({}))),
});

export default defineWidget("lf-keyed-slot-list", KeyedSlotList);
