import { assert, describe, it } from "@effect/vitest";
import { Data, PlatformError, Schema } from "effect";
import { RefusedError, errorClassName, errorMessage } from "./refusals";

class ReasonOnlyError extends Schema.TaggedError<
  ReasonOnlyError,
  { readonly brand: unique symbol }
>()("ReasonOnlyError", {
  reason: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

class StoreStyleError extends Schema.TaggedError<
  StoreStyleError,
  { readonly brand: unique symbol }
>()("StoreStyleError", {
  path: Schema.String,
  status: Schema.Int,
  reason: Schema.String,
}) {
  override get message(): string {
    return `${this.path} answered ${this.status}: ${this.reason}`;
  }
}

class ReasonAndMessageError extends Schema.TaggedError<
  ReasonAndMessageError,
  { readonly brand: unique symbol }
>()("ReasonAndMessageError", {
  reason: Schema.Literals(["missing", "replaced"]),
  message: Schema.String,
}) {}

class DataReasonError extends Data.TaggedError("DataReasonError")<{
  readonly reason: string;
}> {}

describe("platform/refusals", () => {
  it("errorMessage reads message, tagged reason, platform errors, causes, and plain objects", () => {
    // Tagged errors that carry text in `reason` without overriding `message`.
    assert.strictEqual(
      errorMessage(new ReasonOnlyError({ reason: "page store refused" })),
      "page store refused",
    );
    assert.strictEqual(
      errorMessage(
        new ReasonOnlyError({
          reason: "write failed",
          cause: new Error("disk full"),
        }),
      ),
      "write failed: disk full",
    );
    assert.strictEqual(
      errorMessage(new ReasonOnlyError({ reason: "" })),
      "ReasonOnlyError",
    );
    assert.strictEqual(
      errorMessage(new DataReasonError({ reason: "unsupported image" })),
      "unsupported image",
    );

    // Explicit `message` (field or getter) wins over `reason`.
    assert.strictEqual(
      errorMessage(new RefusedError({ reason: "missing revision" })),
      "missing revision",
    );
    assert.strictEqual(
      errorMessage(
        new StoreStyleError({ path: "/p/events", status: 504, reason: "timed out" }),
      ),
      "/p/events answered 504: timed out",
    );
    assert.strictEqual(
      errorMessage(
        new ReasonAndMessageError({
          reason: "missing",
          message: "events.jsonl is missing",
        }),
      ),
      "events.jsonl is missing",
    );

    // PlatformError formats path + OS reason rather than Effect's wrapper text.
    assert.strictEqual(
      errorMessage(
        PlatformError.systemError({
          _tag: "NotFound",
          module: "FileSystem",
          method: "readFile",
          pathOrDescriptor: "/nonexistent/x.json",
        }),
      ),
      "/nonexistent/x.json: No such file or directory",
    );

    // Plain Error with cause (appended once) and AggregateError / code fallbacks.
    assert.strictEqual(
      errorMessage(new Error("outer", { cause: new Error("inner") })),
      "outer: inner",
    );
    assert.strictEqual(
      errorMessage(new Error("outer: inner", { cause: new Error("inner") })),
      "outer: inner",
    );
    assert.strictEqual(
      errorMessage(new AggregateError([new Error("first"), new Error("second")], "")),
      "first; second",
    );
    assert.strictEqual(
      errorMessage(Object.assign(new Error(""), { code: "EACCES" })),
      "EACCES",
    );

    // Plain non-Error objects and primitives.
    assert.strictEqual(errorMessage({ reason: "plain reason" }), "plain reason");
    assert.strictEqual(errorMessage({ message: "plain message" }), "plain message");
    assert.strictEqual(
      errorMessage({ message: "full text", reason: "short_code" }),
      "full text",
    );
    assert.strictEqual(
      errorMessage({ message: "", reason: "fallback reason" }),
      "fallback reason",
    );
    assert.strictEqual(errorMessage({}), "[object Object]");
    assert.strictEqual(errorMessage("raw failure"), "raw failure");
    assert.strictEqual(errorMessage(null), "null");
  });

  it("errorClassName prefers _tag, then Error.name, falling back to Error", () => {
    assert.strictEqual(
      errorClassName(new ReasonOnlyError({ reason: "why" })),
      "ReasonOnlyError",
    );
    assert.strictEqual(
      errorClassName(new DataReasonError({ reason: "why" })),
      "DataReasonError",
    );
    assert.strictEqual(
      errorClassName(
        PlatformError.systemError({
          _tag: "NotFound",
          module: "FileSystem",
          method: "readFile",
        }),
      ),
      "PlatformError",
    );
    assert.strictEqual(errorClassName({ _tag: "PlainTag" }), "PlainTag");
    assert.strictEqual(errorClassName(new RangeError("out of bounds")), "RangeError");
    assert.strictEqual(errorClassName(new Error("boom")), "Error");
    assert.strictEqual(
      errorClassName(Object.assign(new Error("boom"), { name: "" })),
      "Error",
    );
    assert.strictEqual(errorClassName({ _tag: "" }), "Error");
    assert.strictEqual(errorClassName({}), "Error");
    assert.strictEqual(errorClassName("boom"), "Error");
    assert.strictEqual(errorClassName(null), "Error");
  });
});
