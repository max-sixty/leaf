/* Normalization for a widget's `<pre>` data body text and `text-document` contract values. */

type TextDocument = string | { readonly name: string; readonly text: string };

/** The text of a `body` as a module reads its lines: leading blank lines and trailing
 * whitespace are the `<pre>`'s layout, not lines. */
export const bodyText = (body: string | null | undefined): string =>
  (body ?? "").replace(/^\n+/, "").trimEnd();

/** The text of a `text-document` contract value, or `""` when absent. */
export const textDocumentText = (doc: TextDocument | null | undefined): string =>
  typeof doc === "string" ? doc : (doc?.text ?? "");

/** The file name of a `text-document` contract value, or `null` for plain text or absence. */
export const textDocumentName = (doc: TextDocument | null | undefined): string | null =>
  typeof doc === "string" ? null : (doc?.name ?? null);
