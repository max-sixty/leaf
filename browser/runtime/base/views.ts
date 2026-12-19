/* The document's views (`Views`), which records/views.js provides as a Layer over the
   document's atom registry: the member a view holder opens on, Leaf's half of each
   switch a widget makes, and the reveal of a member travel reaches
   (`dom/widget-elements.js`, `reveal`). Its tag stands here so travel and widgets
   (`viewsOf`, effect-widget.js) reach it without depending on records/. */
import { Context, type Effect, type Stream } from "/vendor/effect-ui.js";

export class Views extends Context.Service<
  Views,
  Readonly<{
    /** The member `holder` opens on, else null, and the widget opens its first. */
    opening: (holder: Element) => Element | null;
    /** The widget shows `member` of `holder`, having moved off `from`, run in a
     *  Command or Mount of the widget's own. */
    show: (
      holder: Element,
      member: Element | null,
      from: Element | null,
    ) => Effect.Effect<void>;
    /** Show `member` of `holder`, as travel to a place inside it asks, and wait for
     *  the holder's widget to draw it (records/views.js). */
    reveal: (holder: Element, member: Element) => Promise<void>;
    /** Each member of `holder` a reveal shows. */
    reveals: (holder: Element) => Stream.Stream<Element>;
  }>
>()("leaf/Views") {}
