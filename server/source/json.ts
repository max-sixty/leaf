/** JSON that a person or agent wrote, whose mistakes are named by their place. */
import { parse as parseWithPlaces } from "@humanwhocodes/momoa";
import { Result } from "effect";

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Parse `text`, failing with what is wrong and the line and column it is at. */
export const parseWrittenJson = (
  text: string,
  reviver?: Parameters<typeof JSON.parse>[1],
): Result.Result<unknown, string> =>
  Result.try({
    try: (): unknown => JSON.parse(text, reviver),
    catch: (error) => {
      try {
        parseWithPlaces(text);
      } catch (placed) {
        const { column, line } = placed as {
          readonly line: number;
          readonly column: number;
        };
        return `${messageOf(error)}, line ${line}, column ${column}`;
      }
      return messageOf(error);
    },
  });
