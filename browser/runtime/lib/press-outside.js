/* Compiled from press-outside.ts by build/typescript.mjs; edit that file. */ /* A press outside a modal dialog, which puts the dialog away.

   Leaf's own modal dialogs close at the click of a press that begins and ends outside
   the dialog's box, on its backdrop, which belongs to the dialog, so the click lands on
   the dialog and presses nothing on the page beneath. `closedby="any"` closes as a
   finger lifts instead, and Safari then aims the tap's click at whatever the closed
   dialog uncovered, opening a link or picking an answer the user never pressed. Safari
   on iOS 26 and Chrome before 134 have no `closedby` at all. A dialog a page's author
   writes keeps whatever closing its author gave it. */

/** Calls `close` on each click on `dialog` outside its box whose press began outside it
 *  too, so a drag out of the dialog's contents closes nothing, until `signal` aborts. */
export function onPressOutside(
  dialog                   ,
  close            ,
  signal             ,
)       {
  const outside = ({ target, clientX, clientY }            ) => {
    if (target !== dialog) return false;
    const box = dialog.getBoundingClientRect();
    return (
      clientX < box.left ||
      clientX >= box.right ||
      clientY < box.top ||
      clientY >= box.bottom
    );
  };
  let began = false;
  dialog.addEventListener("pointerdown", (event) => (began = outside(event)), {
    signal,
  });
  dialog.addEventListener(
    "click",
    (event) => {
      if (began && outside(event)) close();
      began = false;
    },
    { signal },
  );
}
