/* Compiled from lf-dial.ts by build/typescript.mjs; edit that file. */ import { defineWidget } from "/runtime/effect-widget.js";
import { Dial } from "./dial.js";

defineWidget("lf-dial", Dial, {
  // The depth that stands, which the tab keeps.
  members: { depth: { get: ({ depth }) => depth, kept: true } },
  inputs: (host) => ({
    host,
    scope: host.parentElement ?? host,
  }),
});
