/* Compiled from drafts_round_trip.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/drafts/test_round_trip.py reads inside the page. */
import {
  alignInlineText,
  alignText,
  sentenceUnits,
} from "/runtime/lib/text-alignment.js";

/** The runs the page's text aligner (lib/text-alignment.ts) aligns `before` with
 *  `after` in, by words, by sentences, or `inline` as a version comparison does: each
 *  run's kind, "same", "delete" or "insert", with its text, in order. The words and
 *  sentences are the browser's own `Intl.Segmenter`'s. */
export function aligned(
  before        ,
  after        ,
  unit                                ,
)                     {
  const runs =
    unit === "inline"
      ? alignInlineText(before, after)
      : alignText(before, after, unit === "sentence" ? sentenceUnits : undefined);
  return runs.map(({ kind, text }) => [kind, text]);
}
