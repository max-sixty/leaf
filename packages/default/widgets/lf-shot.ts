import { Component } from "/vendor/effect-ui.js";
import { type WidgetComponent } from "/runtime/leaf.js";
import { Shot, shotQueries } from "./shot-component.js";

export default Component.provide(Shot, shotQueries) satisfies WidgetComponent;
