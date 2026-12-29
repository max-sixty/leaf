/**
 * Pure delivery batch shape shared by `server/agents/delivery.ts` and
 * `tests/e2e/leaf-host/` without pulling in storage or `bun:*` modules.
 */

export interface DeliveryBatch {
  readonly page: string;
  readonly replaced?: ReadonlyArray<string> | undefined;
  readonly on_hold?: ReadonlyArray<Readonly<Record<string, unknown>>> | undefined;
  readonly threads: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly handling: Readonly<Record<string, string>>;
  readonly events: ReadonlyArray<Readonly<Record<string, unknown>>>;
}
