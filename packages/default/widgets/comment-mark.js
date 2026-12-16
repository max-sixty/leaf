/* Compiled from comment-mark.ts by build/typescript.mjs; edit that file. */ /* A widget's Comment button, built over `/runtime/threads.js`: a `Commentable` atom
 * checking whether Leaf can open a comment on `id`, and a neutral `actionPress` helper
 * (`commentMark`) shared by widgets in this package (mirroring `copy-mark.ts`). */
import { Atom,            UiAtom } from "/vendor/effect-ui.js";
import { actionPress,                  } from "/runtime/lib/controls.js";
import { readThreads } from "/runtime/threads.js";

/** Whether Leaf can open a comment on the live page element `id` names (false offline,
 *  without an id, or outside live page Source). */
export const Commentable = UiAtom.family(
  Atom.family((id        )                     =>
    Atom.make((get) => readThreads(get, id).commentable),
  ),
  { name: "CommentMark.commentable" },
);

/** Neutral speech-bubble press that opens Leaf's comment box when the host is live on
 *  the page and not inside an exhibit. */
export const commentMark =      (
  h             ,
  {
    commentable,
    exhibit,
    surface,
    role = "mark",
    className,
    onPress,
    configure,
  }







   ,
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
