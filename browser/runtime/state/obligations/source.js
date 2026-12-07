/* Compiled from source.ts by build/typescript.mjs; edit that file. */ /* Source-kind selection over canonical obligation records, and the indexes of where a
   list's records stand by the ids their sources name. The source owns the answer's
   shape, so selection preserves that relationship for every reader. */


/** An obligation the user answers through its source, a widget or a message: every
 * one but an update handed over and a to-do. */





export const hasObligationSource =


 (
  item                      ,
  kind   ,
)                                              => item?.source.kind === kind;




/** Where in a list of obligations each id that names a place stands
 * (records/obligations/place.js, `obligationPlace`): the id of a widget's source and of
 * its context, each with the places in the list of the obligations it names, in the
 * list's order. An id finds candidates, and placing each says whether it stands there,
 * so asking which of them holds a node costs the node's depth
 * (records/current-target.js, `obligationHolding`). The page's inventory publishes its
 * own (`placeNames`); a list made of some of its records takes one where it is made. */
export function obligationPlaceNames(
  items                             ,
)                       {
  const names = new Map                  ();
  const add = (name        , order        ) => {
    const listed = names.get(name);
    if (!listed) names.set(name, [order]);
    else if (listed.at(-1) !== order) listed.push(order);
  };
  items.forEach((item, order) => {
    if (item.source.kind !== "widget") return;
    add(item.source.id, order);
    if (item.prompt.target) add(item.prompt.target, order);
  });
  return names;
}

/** The ids of the widget obligations each context holds, so placing every obligation of
 * the inventory costs one pass over it rather than one per obligation. */
export function obligationContexts(
  items                             ,
)                     {
  const held = new Map                            ();
  for (const { id, source, prompt } of items) {
    if (source.kind !== "widget") continue;
    const ids = held.get(prompt.target);
    if (ids) ids.add(id);
    else held.set(prompt.target, new Set([id]));
  }
  return held;
}
