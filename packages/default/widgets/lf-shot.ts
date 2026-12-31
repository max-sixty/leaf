import { Component } from "/vendor/effect-ui.js";
import { type WidgetComponent } from "/runtime/effect-widget.js";
import { Shot, shotQueries } from "./shot-component.js";

export default Component.provide(Shot, shotQueries) satisfies WidgetComponent;
