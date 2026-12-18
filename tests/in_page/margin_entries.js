/* Compiled from margin_entries.ts by build/typescript.mjs; edit that file. */ /* The contributed controls tests/browser/margin/test_entries.py stands on its page's
   elements (contributions.ts, `stand`). */
import {             stand } from "../../dev/leaf_dev/in_page/contributions.js";



/** A receipt holding only the fields the margin reads; naming a field the served
 *  workflow doesn't have is still an error. */
const receipt = (fields                  ) => fields           ;

/** Stand `entry` alone on the element `id`, keyed `entry-<id>`. */
const contribute = (id        , entry       ) =>
  stand(`entry-${id}`, id, () => ({ entries: [entry] }));

/** A disclosure on `#target` whose context and title add to its name. */
export function contributeNamedControl()       {
  contribute("target", {
    key: "target",
    icon: "dot",
    label: "Read inline name",
    context: "Patch ready",
    title: "Reads at once",
    behavior: "disclosure",
  });
}

/** A status on `#target`, which nothing presses. */
export function contributeStatus()       {
  contribute("target", {
    key: "target",
    icon: "sent",
    label: "Sent",
    behavior: "status",
  });
}

/** One control of each face on the element of its name: an open disclosure, a shut
 *  one, one wearing a glyph, a disabled one, and one whose receipt the agent took in. */
export function contributeFaces()       {
  contribute("open", {
    key: "open",
    icon: "inbox",
    label: "Open",
    behavior: "disclosure",
    relation: { kind: "element", id: "open", expanded: true },
  });
  contribute("shut", {
    key: "shut",
    icon: "comment",
    label: "Shut",
    behavior: "disclosure",
  });
  contribute("glyph", {
    key: "glyph",
    glyph: "🤔",
    label: "Thinking",
    behavior: "disclosure",
  });
  contribute("held", { key: "held", icon: "check", label: "Held", disabled: true });
  contribute("delivered", {
    key: "delivered",
    icon: "comment",
    label: "Delivered",
    behavior: "disclosure",
    workflowReceipt: receipt({
      id: "delivered",
      subject: { kind: "widget", id: "delivered" },
      state: "waiting",
      reason: null,
      taken_in: true,
    }),
  });
}
