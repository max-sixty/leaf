/**
 * Grade the `lf-rating` that `evals/widget-written-as-a-component/case.yaml` asks for by
 * operating it: clicking one of its five buttons must record a rating that shows in the
 * widget, survives a reload and reverts on Undo.
 */
import type { GraderContext } from "./saved-page.ts";
import {
  type ControlSnapshot,
  failed,
  gradeWidget,
  type LivePage,
  snapshot,
  type Verdict,
  verifyActionReloadUndo,
} from "./widget-operate.ts";

const DIGIT = /(?<!\d)([1-5])(?!\d)/;
const NON_RATING = /\b(clear|reset|undo|remove)\b/i;
/** Which rating to click, the first that isn't already the one in force. */
const PREFERRED = [4, 2, 3, 5, 1];

const ratingDigit = (control: ControlSnapshot): number | null => {
  for (const field of [
    "dataValue",
    "value",
    "text",
    "ariaLabel",
    "title",
    "part",
  ] as const) {
    const digit = DIGIT.exec(control[field])?.[1];
    if (digit !== undefined) return Number(digit);
  }
  return null;
};

const isActive = (control: ControlSnapshot): boolean =>
  control.ariaPressed === "true" ||
  control.ariaChecked === "true" ||
  control.checked ||
  ["true", "page", "step"].includes(control.ariaCurrent ?? "") ||
  ["true", "selected", "active"].includes(control.dataSelected ?? "");

interface RatingChoice {
  readonly index: number;
  readonly rating: number;
  /** Whether the buttons name their ratings, or are told apart only by their order. */
  readonly named: boolean;
}

/** An unselected rating button, or how many there are when that is fewer than five. */
export const chooseRating = (
  controls: ReadonlyArray<ControlSnapshot>,
): RatingChoice | number => {
  const digits = controls.map(ratingDigit);
  const named = PREFERRED.every((rating) => digits.includes(rating));
  const unnamed = controls.flatMap(({ text, ariaLabel }, index) =>
    NON_RATING.test(`${text} ${ariaLabel}`) ? [] : [index],
  );
  if (!named && unnamed.length < 5) return unnamed.length;
  const choices = PREFERRED.map((rating) => ({
    index: named ? digits.indexOf(rating) : unnamed[rating - 1]!,
    rating,
    named,
  }));
  return choices.find(({ index }) => !isActive(controls[index]!)) ?? choices[0]!;
};

const operate = async (live: LivePage): Promise<Verdict> => {
  const ratings = live.view.locator("lf-rating");
  if ((await ratings.count()) === 0) return failed("no <lf-rating> element on page");
  const widget = ratings.first();
  const id = await widget.getAttribute("id");
  if (!id) return failed("<lf-rating> has no id attribute");
  const name = `<lf-rating id=${id}>`;

  const initial = await snapshot(widget);
  const choice = chooseRating(initial.controls);
  if (typeof choice === "number") {
    return failed(`${name} drew ${choice} rating buttons, expected at least 5`, {
      widget: id,
    });
  }
  const { index, rating, named } = choice;
  const verdict = await verifyActionReloadUndo(live, {
    widget,
    name,
    id,
    index,
    initial,
    label: `rating ${rating}`,
    checkDetail: (detail) =>
      Object.values(detail).some((value) =>
        named ? String(value).includes(String(rating)) : DIGIT.test(String(value)),
      )
        ? null
        : `admitted action detail ${JSON.stringify(detail)} did not record rating ${rating}`,
  });
  return { ...verdict, details: { widget: id, rating, ...verdict.details } };
};

export default (_output: string, context: GraderContext) =>
  gradeWidget(context, "widget_rating", operate);
