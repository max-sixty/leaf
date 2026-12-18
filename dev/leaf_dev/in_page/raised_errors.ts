/* Errors a tool raises in the page as Leaf raises one (transport/errors.js), so a state
   or a bench input shows the panel and boxes that carry them. */
import { Errors, getService, raiseError } from "/runtime/check-api.js";

/** Raise an error saying each of `messages`, in turn. */
export function raiseAll(messages: readonly string[]): void {
  for (const message of messages) raiseError(message);
}

/** Raise an error saying `message` that the user has already edited past in the field,
 *  so it waits unseen in the Errors list. */
export function raisePassed(message: string): void {
  const { raiseError, passErrors } = getService(Errors);
  passErrors([raiseError(message).id]);
}

/** Raise an error saying `message` about the draft the comment box's `field` writes, so
 *  it stands over the field's words. */
export function raiseAbout(field: Element, message: string): void {
  const subject =
    field.closest<HTMLElement>("[data-lf-draft]")?.dataset["lfDraft"] ?? null;
  raiseError(message, { subject });
}
