/**
 * Pure delivery batch shape shared by `server/agents/delivery.ts` and
 * `tests/e2e/leaf-host/` without pulling in storage or `bun:*` modules.
 */

export interface DeliveryBatch {
  readonly page: string;
  readonly replaced?: ReadonlyArray<string> | undefined;
  /** What the page still asks the user, where an event is owed a reply. */
  readonly questions?: ReadonlyArray<Readonly<Record<string, unknown>>> | undefined;
  readonly on_hold?: ReadonlyArray<Readonly<Record<string, unknown>>> | undefined;
  readonly threads: ReadonlyArray<Readonly<Record<string, unknown>>>;
  /**
   * An event's `handling` is the texts of its clauses. The agent reads ids in their
   * place (`presented` in `delivery.ts`).
   */
  readonly events: ReadonlyArray<Readonly<Record<string, unknown>>>;
}
