/* The Leaf application's Effect service tags (`Context.Service`), provided by
   `application.ts` (and `tests/runtime/boot.mjs`) at the composition root. */
import { Context } from "/vendor/effect-ui.js";
import type { AnchorTravel } from "../features/anchor-travel.js";
import type { createCommandDispatch } from "../records/pending/dispatch.js";
import type { Walk } from "../records/walks.js";
import type { WidgetIdentity } from "../state/widget-output.js";

type DispatchMethods = ReturnType<typeof createCommandDispatch>;

export class CommandDispatch extends Context.Service<
  CommandDispatch,
  Readonly<{
    dispatchWidget: DispatchMethods["dispatchWidget"];
    recordWidgetAction: DispatchMethods["recordWidgetAction"];
    takeBackWidgetAction: DispatchMethods["takeBackWidgetAction"];
  }>
>()("leaf/CommandDispatch") {}

export class PageNavigation extends Context.Service<
  PageNavigation,
  Readonly<{
    navigateToDatum: Context.Service.Shape<typeof AnchorTravel>["navigateToDatum"];
    restoreSelection: Context.Service.Shape<typeof AnchorTravel>["restoreSelection"];
    /** Goes to the question or task `id` names, answering whether the user arrived.
     *  `from` is the widget that asked, where one did. */
    goTo: (id: string, from?: WidgetIdentity) => Promise<boolean>;
    /** Steps to the next question waiting on the user inside `region`. */
    nextWithin: (region: Element) => Promise<boolean>;
    /** The walk `q` steps. */
    questions: Walk;
  }>
>()("leaf/PageNavigation") {}
