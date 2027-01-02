/**
 * Canonical catalog of every Leaf HTTP JSON endpoint's request and response
 * Effect Schemas (`API_ENDPOINTS`).
 *
 * `server/serving/routes.ts` reads every JSON route's schemas from
 * `API_ENDPOINTS` to decode POST bodies and compile-time check responses
 * (`/api/state` and `/api/event` narrow `PageSource.formatStateDelivery` until
 * `page-source.ts` types it), and `build/browser/server-schemas.ts` projects
 * the same table into `Api*` request types and `ApiContracts` in
 * `browser/types/contract.ts`.
 */
import { Schema, SchemaAST } from "effect";
import { LlmRequestSchema } from "../agents/inference/types";
import { OutsideAnswer } from "../records/choices";
import { AttemptSchema, DraftPartsSchema } from "../records/drafts-store";
import { interactionBatch } from "../records/interaction-batch";
import { ReaderPayloadSchema } from "../records/reader";
import { ServedHistoryRevision, ServedTurnsResponse } from "../records/served-readings";
import { SaveFilePayloadSchema } from "../source/file-bindings";
import type { JsonSchemaObject } from "../source/schema";
import { ConnectionRequestSchema } from "./connections";
import {
  ServedAnswerResponse,
  ServedConnectionResponse,
  ServedDraftWriteResponse,
  ServedDraftsResponse,
  ServedEventResponse,
  ServedEventsResponse,
  ServedFileResponse,
  ServedFileSnapshot,
  ServedFindResponse,
  ServedLlmResponse,
  ServedMediaResponse,
  ServedOpenedPage,
  ServedRefusal,
  ServedSampleReleaseResponse,
  ServedSampleResponse,
  ServedStateOrDelta,
  ServedTraceResponse,
  ServedViewResponse,
} from "./served-state";

const AnyObject = Schema.Record(Schema.String, Schema.Unknown);

// --- HTTP JSON request schemas ---

const SamplePostSchema = Schema.Union([
  Schema.Struct({
    template: Schema.String.check(Schema.isNonEmpty()),
    message: Schema.optionalKey(
      Schema.NullOr(Schema.String.check(Schema.isNonEmpty())),
    ),
    source: Schema.optionalKey(Schema.Null),
  }),
  Schema.Struct({
    source: Schema.String.check(Schema.isNonEmpty()),
    template: Schema.optionalKey(Schema.Null),
    message: Schema.optionalKey(Schema.Null),
  }),
]);

const ActiveDraftInputSchema = Schema.Struct({
  attempt: AttemptSchema,
  text: Schema.String,
  parts: Schema.optionalKey(DraftPartsSchema),
  payload: Schema.optionalKey(AnyObject),
  held: Schema.optionalKey(Schema.String),
  heldAttempt: Schema.optionalKey(AttemptSchema),
}).check(
  Schema.makeFilter(
    (rec) => (rec.held !== undefined) === (rec.heldAttempt !== undefined),
    {
      title: "held-pair",
      description: "held and heldAttempt must be supplied together",
    },
  ),
);

const SettledDraftInputSchema = Schema.Struct({
  attempt: AttemptSchema,
  settled: Schema.Literal(true),
  heldAttempt: Schema.optionalKey(AttemptSchema),
});

const WriteDraftPayloadSchema = Schema.Struct({
  context: Schema.String.check(Schema.isMinLength(1)),
  /** The generations the write may replace. */
  expect: Schema.Array(AttemptSchema),
  /** The generations whose words the browser is done with, which the store refuses from
   *  then on: its own writes that it had no answer to, and the one this puts away. */
  unanswered: Schema.optionalKey(Schema.Array(AttemptSchema)),
  record: Schema.Union([ActiveDraftInputSchema, SettledDraftInputSchema]),
});
export type WriteDraftPayload = typeof WriteDraftPayloadSchema.Type;

const FindRequestSchema = Schema.Struct({ query: Schema.String });

export const ServedAnswerOrRefusal = Schema.Union([
  ServedAnswerResponse,
  ServedRefusal,
]);

/** Single source of truth pairing each HTTP JSON route with its request/response schemas. */
export const API_ENDPOINTS = {
  "GET /api/state": { response: ServedStateOrDelta },
  "GET /api/events": { response: ServedEventsResponse },
  "GET /api/turns": { response: ServedTurnsResponse },
  "GET /api/trace": { response: ServedTraceResponse },
  "GET /api/drafts": { response: ServedDraftsResponse },
  /** One line of JSON for each revision. */
  "GET /api/history": { response: ServedHistoryRevision },
  "GET /api/view": { response: ServedViewResponse },
  "GET /api/files/:name": { response: ServedFileResponse },
  "POST /api/event": { response: ServedEventResponse },
  "POST /api/answer": { request: OutsideAnswer, response: ServedAnswerResponse },
  "POST /api/find": { request: FindRequestSchema, response: ServedFindResponse },
  "POST /api/pages/:key/open": { response: ServedOpenedPage },
  "POST /api/pages/:key/answer": {
    request: OutsideAnswer,
    response: ServedAnswerResponse,
  },
  "POST /api/draft": {
    request: WriteDraftPayloadSchema,
    response: ServedDraftWriteResponse,
  },
  "POST /api/reader": { request: ReaderPayloadSchema },
  "POST /api/interaction": { request: interactionBatch },
  "POST /api/media": { response: ServedMediaResponse },
  "POST /api/files/:name": {
    request: SaveFilePayloadSchema,
    response: ServedFileSnapshot,
  },
  "POST /api/connections/:name": {
    request: ConnectionRequestSchema,
    response: ServedConnectionResponse,
  },
  "POST /api/llm": { request: LlmRequestSchema, response: ServedLlmResponse },
  "POST /api/samples": { request: SamplePostSchema, response: ServedSampleResponse },
  "POST /api/samples/:segment/api/release": { response: ServedSampleReleaseResponse },
} as const;

// --- JSON Schema projection for `browser/types/contract.ts` ---

const API_REQUEST_SCHEMAS = {
  LlmRequest: LlmRequestSchema,
  ConnectionRequest: ConnectionRequestSchema,
  SaveFileRequest: SaveFilePayloadSchema,
  AnswerRequest: OutsideAnswer,
  FindRequest: FindRequestSchema,
  SampleRequest: SamplePostSchema,
  DraftRequest: WriteDraftPayloadSchema,
  ReaderRequest: ReaderPayloadSchema,
  InteractionRequest: interactionBatch,
} as const;

const REQUEST_NAME_BY_SCHEMA = new Map<Schema.Top, string>(
  Object.entries(API_REQUEST_SCHEMAS).map(([name, schema]) => [schema, name]),
);

const servedRefFromAst = (ast: SchemaAST.AST): JsonSchemaObject => {
  const id = SchemaAST.resolveIdentifier(ast);
  if (id !== undefined) return { $ref: id === "State" ? "#" : `#/$defs/${id}` };
  if (ast._tag === "Null") return { type: "null" };
  if (ast._tag === "Union") {
    return { anyOf: ast.types.map(servedRefFromAst) };
  }
  throw new Error(`Expected a named served-state schema or union, got ${ast._tag}`);
};

const toJsonSchema = (schema: Schema.Top): JsonSchemaObject => {
  const { schema: json, definitions } = Schema.toJsonSchemaDocument(schema, {
    onExcessProperty: "error",
  });
  return Object.keys(definitions).length > 0
    ? { ...(json as JsonSchemaObject), $defs: definitions }
    : (json as JsonSchemaObject);
};

export interface ApiEndpointJsonContract {
  readonly request?: JsonSchemaObject;
  readonly response?: JsonSchemaObject;
}

/**
 * Project `API_ENDPOINTS` and its request schemas into JSON Schemas for
 * `build/browser/server-schemas.ts` -> `browser/types/contract.ts`.
 */
export const apiContractJsonSchemas = (): {
  readonly requests: Readonly<Record<string, JsonSchemaObject>>;
  readonly endpoints: Readonly<Record<string, ApiEndpointJsonContract>>;
} => ({
  requests: Object.fromEntries(
    Object.entries(API_REQUEST_SCHEMAS).map(([name, schema]) => [
      name,
      toJsonSchema(schema),
    ]),
  ),
  endpoints: Object.fromEntries(
    Object.entries(API_ENDPOINTS).map(([route, contract]) => {
      const request =
        route === "POST /api/event"
          ? { $ref: "leaf:browser-command" }
          : "request" in contract
            ? { $ref: `#/$api/${REQUEST_NAME_BY_SCHEMA.get(contract.request)!}` }
            : undefined;
      const response =
        "response" in contract ? servedRefFromAst(contract.response.ast) : undefined;
      return [
        route,
        {
          ...(request !== undefined ? { request } : {}),
          ...(response !== undefined ? { response } : {}),
        },
      ];
    }),
  ),
});
