/** Someone answering in a widget. */
import { expect } from "playwright/test";
import { textField } from "../../harness/actions.ts";
import type { Block, Place } from "../matrix.ts";

export const question: Block = {
  id: "which-ask",
  html:
    '<lf-group id="which-ask" label="When do we leave?"><h2 id="which-h">When do we leave?</h2><lf-options id="which">' +
    '<lf-option id="fri" label="Friday">Friday, by van</lf-option><lf-option id="sat" label="Saturday">Saturday, by train</lf-option></lf-options></lf-group>',
  reworded:
    '<lf-group id="which-ask" label="Which day do we leave?"><h2 id="which-h">Which day do we leave?</h2><lf-options id="which">' +
    '<lf-option id="fri" label="Friday">Friday after lunch</lf-option><lf-option id="sat" label="Saturday">Saturday at eight</lf-option></lf-options></lf-group>',
};

export const ANSWERS: readonly Place[] = [
  {
    name: "something else",
    block: question,
    subject: { question: { group: "which-ask", widget: "which", option: "sat" } },
    async enter({ page }) {
      const field = textField(page.locator("#which .lf-options-write"), {
        name: "Something else",
        exact: true,
      });
      await field.click();
      await expect(field).toBeFocused();
    },
  },
];
