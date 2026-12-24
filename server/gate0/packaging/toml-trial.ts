/**
 * TOML settings parity trial using `effect/encoding/Toml`.
 *
 * Matches `src/leaf/base/machine.py:settings`:
 * - Known keys (`host: string`, `instructions: string`, `full_trace: boolean`) are
 *   validated for exact type; wrong types fail naming the file path.
 * - Unknown keys are ignored without inspecting their values (forward compatibility).
 * - Missing settings file returns `{}`; malformed TOML fails naming the file path.
 */
import { Effect, FileSystem, Option, Predicate, Result, Schema } from "effect";
import { Toml } from "effect/encoding";
import type { PlatformError } from "effect/PlatformError";

export interface LeafSettings {
  readonly host?: string;
  readonly instructions?: string;
  readonly full_trace?: boolean;
}

export class SettingsError extends Schema.TaggedError<
  SettingsError,
  { readonly brand: unique symbol }
>()("SettingsError", {
  path: Schema.String,
  message: Schema.String,
}) {}

const SETTINGS_TYPES = {
  host: "string",
  instructions: "string",
  full_trace: "boolean",
} as const;

/** Parse TOML text with the exact contract of `src/leaf/base/machine.py:settings`. */
export const parseSettings = Effect.fn("tomlTrial.parseSettings")(function* (
  text: string,
  path: string,
): Effect.fn.Return<LeafSettings, SettingsError> {
  const parsed = Toml.parse(text);
  if (Result.isFailure(parsed)) {
    return yield* new SettingsError({
      path,
      message: `${path}: ${parsed.failure.message}`,
    });
  }

  let host: string | undefined;
  let instructions: string | undefined;
  let fullTrace: boolean | undefined;

  for (const [key, value] of Object.entries(parsed.success)) {
    if (key === "host") {
      if (!Predicate.isString(value)) {
        return yield* new SettingsError({
          path,
          message: `${path}: host takes a string, not ${JSON.stringify(value)}`,
        });
      }
      host = value;
    } else if (key === "instructions") {
      if (!Predicate.isString(value)) {
        return yield* new SettingsError({
          path,
          message: `${path}: instructions takes a string, not ${JSON.stringify(value)}`,
        });
      }
      instructions = value;
    } else if (key === "full_trace") {
      if (!Predicate.isBoolean(value)) {
        return yield* new SettingsError({
          path,
          message: `${path}: full_trace takes true or false, not ${JSON.stringify(value)}`,
        });
      }
      fullTrace = value;
    }
    // Keys outside `SETTINGS_TYPES` are intentionally ignored without inspecting values.
  }

  const resolved: {
    host?: string;
    instructions?: string;
    full_trace?: boolean;
  } = {};
  if (host !== undefined) resolved.host = host;
  if (instructions !== undefined) resolved.instructions = instructions;
  if (fullTrace !== undefined) resolved.full_trace = fullTrace;
  return resolved;
});

/** Read and parse `~/.config/leaf/config.toml` through Effect's `FileSystem`. */
export const loadSettings = Effect.fn("tomlTrial.loadSettings")(function* (
  path: string,
): Effect.fn.Return<
  LeafSettings,
  SettingsError | PlatformError,
  FileSystem.FileSystem
> {
  const fs = yield* FileSystem.FileSystem;
  const exists = yield* fs.exists(path);
  if (!exists) return {};
  const text = yield* fs.readFileString(path);
  return yield* parseSettings(text, path);
});

/** Stripped `instructions` from settings, or `Option.none()` when unset or blank. */
export function userInstructions(settings: LeafSettings): Option.Option<string> {
  const trimmed = settings.instructions?.trim() ?? "";
  return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
}

export const KNOWN_SETTING_KEYS = Object.keys(SETTINGS_TYPES);
