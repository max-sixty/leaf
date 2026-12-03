import { defineWidget } from "/runtime/effect-widget.js";
import { Dial } from "./dial.js";

defineWidget("lf-dial", Dial, {
  members: { depth: { kept: true } },
});
