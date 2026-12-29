/**
 * Pure thread reply parameter types shared by `server/agents/thread.ts` and
 * `tests/e2e/leaf-host/` without pulling in storage or `bun:*` modules.
 */

export type VoiceIdentity = Readonly<{
  readonly agent: string;
  readonly session?: string;
}>;

export interface ReplyAddress {
  readonly parent?: string | undefined;
  readonly responds?: string | undefined;
  readonly ref?: string | undefined;
}

export interface ReplyOptions {
  readonly text?: string | undefined;
  readonly emoji?: string | undefined;
  readonly noReply?: boolean | undefined;
  readonly done?: boolean | undefined;
  readonly ephemeral?: boolean | undefined;
  readonly question?: boolean | ReadonlyArray<string> | undefined;
  readonly task?: Readonly<Record<string, unknown>> | undefined;
  readonly running?: string | undefined;
  readonly parentTask?: string | undefined;
  readonly resolve?: boolean | undefined;
  readonly quote?: string | undefined;
  readonly element?: string | undefined;
  readonly part?: string | undefined;
  readonly detach?: boolean | undefined;
  readonly attempt?: string | undefined;
  readonly identity?: VoiceIdentity | undefined;
}
