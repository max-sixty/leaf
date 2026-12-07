/* Compiled from lf-shot.ts by build/typescript.mjs; edit that file. */ import { Component } from "/vendor/effect-ui.js";
import { defineWidget } from "/runtime/effect-widget.js";
import { Shot, shotQueries } from "./shot-component.js";

export default defineWidget("lf-shot", Component.provide(Shot, shotQueries), {
  kept: ["inspection"],
});
