/**
 * Where Leaf places its annotation layer's surfaces and its marks, case by case:
 * comment pins, thread cards, and the aim, comment and focus marks on boxes, each drawn
 * for a list of cases on this tree and on a base. (cards, marks, pins)
 */
import { Command } from "effect/cli";
import { VisitsLayer } from "../lib/visits.ts";
import { cardsCommand } from "./_placement/cards.ts";
import { marksCommand } from "./_placement/marks.ts";
import { pinsCommand } from "./_placement/pins.ts";

export default Command.make("placement").pipe(
  Command.withDescription(
    "Where Leaf places its annotation layer's surfaces and its marks, case by case: " +
      "comment pins, thread cards, and the aim, comment and focus marks on boxes, each " +
      "drawn for a list of cases on this tree and on a base.",
  ),
  Command.withSubcommands([cardsCommand, marksCommand, pinsCommand]),
  Command.provide(VisitsLayer),
);
