/* Compiled from app-services.ts by build/typescript.mjs; edit that file. */ /* The Leaf application's narrow Effect services, provided via `Layer` in
   `application.ts` and resolved via `getService` until the single root provides them. */
import { Context } from "/vendor/effect-ui.js";
import { documentContextFor } from "../readings/effect-root.js";









































export class ThreadActions extends Context.Service















 ()("leaf/ThreadActions") {}

export class CommandDispatch extends Context.Service






 ()("leaf/CommandDispatch") {}

export class PageNavigation extends Context.Service














 ()("leaf/PageNavigation") {}

export class WidgetProjection extends Context.Service





 ()("leaf/WidgetProjection") {}

export class MarginLayout extends Context.Service                          ()(
  "leaf/MarginLayout",
) {}

export const getService =       (
  service                   ,
  doc           = document,
)    => Context.getUnsafe(documentContextFor(doc), service);
