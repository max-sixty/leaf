/* Compiled from copied-forms.ts by build/typescript.mjs; edit that file. */ export const COPY = "this is a copy, so answer by replying to the message it came with";



const isSubmitter = (control         )                       =>
  (control instanceof HTMLButtonElement && control.type === "submit") ||
  (control instanceof HTMLInputElement &&
    (control.type === "submit" || control.type === "image"));

// Another server's address is the only one a copy can still send to, since an address
// relative to the page names the copy itself.
const sends = (form                 , by                 ) =>
  /^\s*(?:https?|mailto):/i.test(
    by?.getAttribute("formaction") ?? form.getAttribute("action") ?? "",
  );

const dismisses = (form                 , by                 ) =>
  /^dialog$/i.test(by?.getAttribute("formmethod") ?? form.getAttribute("method") ?? "");

export function shutForm(form                 )       {
  const tree = form.getRootNode()                         ;
  const submitters = [...tree.querySelectorAll("button, input")]
    .filter(isSubmitter)
    .filter((control) => control.form === form);
  const shut = submitters.filter(
    (by) => !by.disabled && !sends(form, by) && !dismisses(form, by),
  );
  for (const by of shut) by.disabled = true;
  if (![null, ...submitters].some((by) => sends(form, by)))
    form.setAttribute("method", "dialog");
  const last = shut.at(-1);
  if (!last || last.closest("[data-lf-exhibit]")) return;
  const note = document.createElement("small");
  note.textContent = `${COPY[0] .toUpperCase()}${COPY.slice(1)}.`;
  last.after(" ", note);
}

export function shutUnsent(event             )       {
  const form = event.target                   ;
  if (event.defaultPrevented) return;
  if (sends(form, event.submitter) || dismisses(form, event.submitter)) return;
  event.preventDefault();
  shutForm(form);
}
