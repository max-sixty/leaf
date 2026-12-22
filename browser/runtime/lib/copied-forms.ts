export const COPY = "this is a copy, so answer by replying to the message it came with";

type Submitter = HTMLButtonElement | HTMLInputElement;

const isSubmitter = (control: Element): control is Submitter =>
  (control instanceof HTMLButtonElement && control.type === "submit") ||
  (control instanceof HTMLInputElement &&
    (control.type === "submit" || control.type === "image"));

// Another server's address is the only one a copy can still send to, since an address
// relative to the page names the copy itself.
const sends = (form: HTMLFormElement, by?: Element | null) =>
  /^\s*(?:https?|mailto):/i.test(
    by?.getAttribute("formaction") ?? form.getAttribute("action") ?? "",
  );

const dismisses = (form: HTMLFormElement, by?: Element | null) =>
  /^dialog$/i.test(by?.getAttribute("formmethod") ?? form.getAttribute("method") ?? "");

export function shutForm(form: HTMLFormElement): void {
  const tree = form.getRootNode() as Document | ShadowRoot;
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
  note.textContent = `${COPY[0]!.toUpperCase()}${COPY.slice(1)}.`;
  last.after(" ", note);
}

export function shutUnsent(event: SubmitEvent): void {
  const form = event.target as HTMLFormElement;
  if (event.defaultPrevented) return;
  if (sends(form, event.submitter) || dismisses(form, event.submitter)) return;
  event.preventDefault();
  shutForm(form);
}
