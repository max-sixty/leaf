/* The Leaf application's Effect service tags (`Context.Service`), provided by
   `application.ts` (and `tests/runtime/boot.mjs`) at the composition root. */
import { Context } from "/vendor/effect-ui.js";
import type { AnchorTravel } from "../features/anchor-travel.js";
import type { createCommandDispatch } from "../records/pending/dispatch.js";
import type { createThreadActions } from "../records/thread/actions.js";
import type { WidgetIdentity } from "../state/widget-output.js";

type ThreadActionMethods = ReturnType<typeof createThreadActions>;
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
    openWork: (
      id: string,
      caller: WidgetIdentity,
    ) => Promise<boolean | undefined> | ReturnType<ThreadActionMethods["open"]>;
    // The walk within the element the address `within` names, read from where `caller`
    // is drawn as `elementById` reads it; an address that names nothing walks nowhere.
    nextQuestion: (within: string, caller: WidgetIdentity) => Promise<boolean>;
  }>
>()("leaf/PageNavigation") {}

export class MarginLayout extends Context.Service<MarginLayout, () => void>()(
  "leaf/MarginLayout",
) {}
