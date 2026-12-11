/* Compiled from app-services.ts by build/typescript.mjs; edit that file. */ /* The Leaf application's Effect service tags (`Context.Service`), provided by
   `application.ts` (and `tests/runtime/boot.mjs`) at the composition root. */
import { Context } from "/vendor/effect-ui.js";









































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
