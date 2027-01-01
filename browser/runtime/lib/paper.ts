/* Whether the page is on paper: the one reading of the print media query that every
   reader of it shares, so the annotations that stand as the screen last showed them
   while the page prints and a widget measured afresh once the page is back on screen
   agree on when printing begins and ends. */

/** The print media query, whose `change` says the page went to paper or came back. */
export const paper = matchMedia("print");
