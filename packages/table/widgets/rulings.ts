/* What the user has answered of an lf-table's rows, and the acts that record it, for rows
 * the author wrote (lf-table.ts) and rows the page binds as data (one-by-one.ts) alike. */
import { Schema } from "/vendor/effect-ui.js";
import { InputReading, widgetContract } from "/runtime/leaf.js";
import type { DataRows, LfTable } from "../registry.js";

/** `recommended` is what the user answered, or what the agent recommends until they do. */
export type Row = Readonly<{
  id: string;
  name: string;
  recommended: string;
  ruling: string;
  reason?: string;
}>;

const { props, RecordAction } = widgetContract<LfTable>();
export const TableProps = Schema.Struct({
  ...props,
  bound: Schema.optional(InputReading<DataRows>()),
});
export type TableProps = typeof TableProps.Type;

export const answersOf = ({ attrs }: Pick<TableProps, "attrs">) =>
  (attrs.answers ?? "").split(",").map((each) => each.trim());
/** An answer that a revision no longer offers is no answer to it. */
export const offeredIn = (answers: readonly string[], answer: unknown) =>
  answers.find((each) => each === answer) ?? "";

export const standing = (
  answers: readonly string[],
  list: readonly Row[],
  state: TableProps["state"],
) => {
  const done = state?.done;
  const sent = done?.detail.answered ?? null;
  const reasons = done?.detail.reasons ?? {};
  return {
    answers,
    list,
    answered: list.filter(({ ruling }) => ruling),
    left: list.filter(({ ruling }) => !ruling),
    /** Whether Done has sent an answer that the user hasn't taken back. */
    sent: sent !== null,
    /** Whether that answer says each answer the rows show. */
    done:
      sent !== null &&
      list.every(
        ({ id, ruling, reason }) =>
          (sent[id] ?? "") === ruling && (reasons[id] ?? "") === (reason ?? ""),
      ),
    /** Whether the agent has that answer. */
    delivered: Boolean(done?.delivered),
  };
};
type Standing = ReturnType<typeof standing>;

export const live = ({ readonly, state }: TableProps) =>
  !readonly && Boolean(state?.mark?.available);

const takeBack = () =>
  RecordAction.make({
    verb: "done",
    detail: { value: null },
    summary: "Took back the answers",
  });

/** Gives the row `answer`, or clears the one it has, once the answers Done `sent` are taken
 *  back. `attempt` is the draft its reason was typed in. */
export const rule = (
  props: TableProps,
  sent: boolean,
  row: Row,
  answer: string | null,
  attempt?: string,
) =>
  live(props)
    ? [
        ...(sent ? [takeBack()] : []),
        RecordAction.make({
          verb: "mark",
          detail: {
            row: row.id,
            answer,
            ...(answer && row.recommended && { recommended: row.recommended }),
            ...(row.reason && { reason: row.reason }),
          },
          summary: `${answer ?? (row.reason ? "Reason" : "Cleared")}: ${row.name}`,
          ...(attempt && { attempt }),
        }),
      ]
    : [];

/** Sends the answers as they stand. Its summary counts them in the author's words:
 *  "26 Delete, 6 Keep". */
export const send = (
  props: TableProps,
  { answers, list, answered, left }: Standing,
) => {
  const reasons = list.filter(({ reason }) => reason);
  return live(props)
    ? [
        RecordAction.make({
          verb: "done",
          detail: {
            answered: Object.fromEntries(
              answered.map(({ id, ruling }) => [id, ruling]),
            ),
            changed: answered
              .filter(
                ({ recommended, ruling }) => recommended && ruling !== recommended,
              )
              .map(({ id }) => id),
            left: Object.fromEntries(
              left.map(({ id, recommended }) => [id, recommended || null]),
            ),
            ...(reasons.length && {
              reasons: Object.fromEntries(
                reasons.map(({ id, reason }) => [id, reason!]),
              ),
            }),
          },
          summary: answers
            .map((answer) => [
              answered.filter(({ ruling }) => ruling === answer).length,
              answer,
            ])
            .filter(([count]) => count)
            .map((counted) => counted.join(" "))
            .join(", "),
        }),
      ]
    : [];
};
