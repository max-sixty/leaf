/* What tests/browser/test_render_initial_delivery.py reads inside the page. */
import { readApplication } from "/runtime/check-api.js";

/** What the page's typed state holds as chosen in the authored options `id`, or null
 *  where it holds no choice for them. */
export function chosen(id: string): unknown {
  return readApplication().document.authored.get(id)?.state.choose?.value ?? null;
}
