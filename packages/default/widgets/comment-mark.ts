/* A widget's Comment button, built over `/runtime/threads.js`: a `Commentable` atom
 * checking whether Leaf can open a comment on `id`, and a neutral `actionPress` helper
 * (`commentMark`) shared by widgets in this package (mirroring `copy-mark.ts`). */
import { Atom, type Html, UiAtom } from "/vendor/effect-ui.js";
import { actionPress, type PressButton } from "/runtime/lib/controls.js";
import { readThreads } from "/runtime/threads.js";

/** Whether Leaf can open a comment on the live page element `id` names (false offline,
 *  without an id, or outside live page Source). */
export const Commentable = UiAtom.family(
  Atom.family((id: string): Atom.Atom<boolean> =>
    Atom.make((get) => readThreads(get, id).commentable),
  ),
  { name: "CommentMark.commentable" },
);

/** Neutral speech-bubble press that opens Leaf's comment box when the host is live on
 *  the page and not inside an exhibit. */
export const commentMark = <Msg>(
  h: Html.H<Msg>,
  {
    commentable,
    exhibit,
    surface,
    role = "mark",
    className,
    onPress,
    configure,
  }: {
    commentable: boolean;
    exhibit?: boolean | undefined;
    surface?: "page" | "message" | undefined;
    role?: "mark" | "symbol" | undefined;
    className?: string | undefined;
    onPress: Msg;
    configure?: ((press: PressButton<Msg>) => PressButton<Msg>) | undefined;
  },
) =>
  commentable && !exhibit && surface !== "message"
    ? actionPress(
        h,
        role,
        className,
        "Comment",
        { key: "comment", action: "comment" },
        (press) => {
          const wired = press.on("click", onPress);
          return configure ? configure(wired) : wired;
        },
      )
    : null;
