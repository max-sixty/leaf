/* Compiled from question.ts by build/typescript.mjs; edit that file. */ /* The rules of a widget's question and recorded verb values that the server and the
   browser share. A tag that declares `question` asks, and an act on the verb it names
   answers. The answer stands while that act does (`InForce` in
   server/records/threads.ts, `foldProjection`). */

/** Whether an element of a tag that declares `question` asks: its author ends that with
 *  `settled`. */
export const stillAsks = (attrs                                   )          =>
  !Object.hasOwn(attrs, "settled");





/** Whether the user's acts on `verb` are quiet: they neither answer their widget's question
 *  nor give the agent work (`task`). Leaf saves them, and the agent hears of the last of
 *  them with its next delivery, as something the user hasn't sent. */
export const isQuiet = (
  {
    question,
    verbs = {},
  }                                                              ,
  verb        ,
)          => {
  const spec = verbs[verb];
  return (
    spec !== undefined && spec.writer !== "agent" && verb !== question && !spec.task
  );
};

/** Where a verb records the values of its widget's fields: the property of its `detail`
 *  schema that is a map by name (`propertyNames`), or undefined where it records none. */
export const fieldValues = (detail         )                     =>
  Object.entries(
    (detail                                                                        )
      ?.properties ?? {},
  ).find(([, schema]) => Object.hasOwn(Object(schema), "propertyNames"))?.[0];

/** Whether an act on the answering verb gives an answer, which any value but `null` does.
 *  `null` says that the user cleared the answer, so it replaces the answers before it and
 *  asks again, until an undo of it brings the last of them back. */
export const givesAnswer = (detail                                   )          =>
  detail["value"] !== null;

/** The value an event's `detail` records for `record`: an attribute record is a set,
 *  listed sorted so both runtimes compare and draw the same value. */
export const foldedRecordValue = (
  detail                                   ,
  record                           ,
)          => {
  const value = detail["value"];
  return record.kind === "attribute" && Array.isArray(value)
    ? [...value].sort()
    : value;
};
