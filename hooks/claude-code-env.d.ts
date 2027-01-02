// Ambient declarations for Claude Code's runtime hooks module API (`hooks/claude-code.ts`).
// Claude Code generates its own `.claude-plugin/types/` declarations only when loading the
// plugin at runtime and does not ship them in `@anthropic-ai/claude-code`, so this file
// types the subset `hooks/claude-code.ts` calls so `pnpm run check:hooks` checks it.

declare function h(
  tag: unknown,
  props: Readonly<Record<string, unknown>>,
  ...children: ReadonlyArray<unknown>
): unknown;

declare module "claude-code" {
  export type RenderSurface = "terminal" | "desktop" | (string & {});

  export type RenderElement = unknown;

  export interface UiPressArgument {
    readonly surface: RenderSurface;
  }

  export interface ModelCompleteRequest {
    readonly [field: string]: unknown;
  }

  export interface ProcessSpawnChunk {
    readonly stream: "stdout" | "stderr";
    readonly text: string;
  }

  export interface ProcessSpawnResult {
    readonly code: number | null;
    readonly signal: string | null;
  }

  export interface ProcessSpawnStream extends AsyncIterable<ProcessSpawnChunk> {
    readonly result: Promise<ProcessSpawnResult>;
    return(value?: unknown): Promise<IteratorResult<ProcessSpawnChunk, unknown>>;
  }

  export interface EngineInterface {
    readonly plugin: {
      readonly root: string;
    };
    readonly clock: {
      now(): Promise<number>;
    };
    readonly env: {
      get(name: string): Promise<string | undefined>;
      set(name: string, value: string | undefined): Promise<{ readonly deny?: string }>;
    };
    readonly fs: {
      read(path: string): Promise<string>;
      stat(
        path: string,
        options?: { readonly resolve?: boolean },
      ): Promise<{ readonly size: number; readonly realPath?: string }>;
      remove(path: string): Promise<void>;
    };
    readonly session: {
      id(): Promise<string>;
      cwd(): Promise<string>;
      info(): Promise<{
        readonly transcriptPath?: string;
        readonly promptId?: string;
      }>;
    };
    readonly command: {
      run(input: {
        readonly command: string;
        readonly args?: string;
      }): Promise<unknown>;
    };
    readonly state: {
      get(input: {
        readonly plugin: "engine";
        readonly key: "mode";
      }): Promise<{ readonly value: string; readonly version: number }>;
    };
    readonly agent: {
      spawn(request: {
        readonly prompt: string;
        readonly subagentType: string;
        readonly description?: string;
      }): Promise<{
        readonly agentId?: string;
        readonly deny?: string;
      }>;
    };
    readonly model: {
      fork(request: { readonly prompt: string; readonly effort?: string }): Promise<
        | { readonly isAnswered: true; readonly text: string; readonly usage?: unknown }
        | {
            readonly isAnswered: false;
            readonly reason: string;
            readonly usage?: unknown;
          }
      >;
      complete(request: ModelCompleteRequest): Promise<
        | { readonly isAnswered: true; readonly text: string; readonly usage?: unknown }
        | {
            readonly isAnswered: false;
            readonly reason: "api-error";
            readonly status?: number;
            readonly error?: string;
            readonly usage?: unknown;
          }
        | {
            readonly isAnswered: false;
            readonly reason: "empty-reply" | "aborted";
            readonly usage?: unknown;
          }
      >;
    };
    readonly process: {
      run(
        argv: ReadonlyArray<string>,
        options?: {
          readonly cwd?: string;
          readonly env?: Readonly<Record<string, string | undefined>>;
          readonly stdin?: string;
          readonly timeoutMs?: number;
        },
      ): Promise<{
        readonly exitCode: number | null;
        readonly stdout: string;
        readonly stderr: string;
      }>;
      spawn(request: {
        readonly argv: ReadonlyArray<string>;
        readonly cwd?: string;
        readonly env?: Readonly<Record<string, string | undefined>>;
        readonly input?: string;
      }): ProcessSpawnStream;
    };
    readonly ui: {
      log(text: string, options?: { readonly to?: "debug" }): void;
      copy(input: {
        readonly text: string;
        readonly surface: RenderSurface;
      }): Promise<
        | { readonly isCopied: true }
        | { readonly isCopied: false; readonly reason?: string }
      >;
      toast(text: string): void;
      invalidate(event: "ui.render"): void;
      resolve(event: unknown): {
        readonly Box: unknown;
        readonly Text: unknown;
        readonly Link: unknown;
        readonly Markdown: unknown;
        readonly Button: unknown;
      };
    };
  }

  export interface HookNext<E, R = E> {
    (event: E): Promise<R>;
    readonly signal?: AbortSignal;
  }

  export interface CommandRunEvent {
    readonly command: string;
    readonly [field: string]: unknown;
  }

  export interface PromptSubmitEvent {
    readonly text: string;
    readonly turnId?: string;
    readonly origin?: { readonly kind: string };
    readonly context?: ReadonlyArray<string>;
    readonly [field: string]: unknown;
  }

  export interface SessionStartEvent {
    readonly [field: string]: unknown;
  }

  export interface ToolCheckEvent {
    readonly agentId?: string;
    readonly tool: string;
    readonly tool_use_id?: string;
    readonly input: {
      readonly command?: string;
      readonly dangerouslyDisableSandbox?: boolean;
      readonly file_path?: string;
    };
  }

  export interface ToolCheckResult {
    readonly decision: "allow" | "ask" | "deny";
    readonly rule?: string;
    readonly hook?: string;
    readonly plugin?: string;
  }

  export interface ToolCallEvent {
    readonly agentId?: string;
    readonly tool: string;
    readonly tool_use_id: string;
    readonly [field: string]: unknown;
  }

  export interface ToolCallResult {
    readonly deny?: unknown;
    readonly context?: ReadonlyArray<string>;
    readonly [field: string]: unknown;
  }

  export interface TurnStartEvent {
    readonly agentId?: string;
    readonly [field: string]: unknown;
  }

  export interface TurnCompleteEvent {
    readonly agentId?: string;
    readonly reason: "answer" | "aborted" | "refusal" | "error";
    readonly answer?: string;
    readonly usage?: unknown;
    readonly [field: string]: unknown;
  }

  export interface SessionEndEvent {
    readonly sessionId: string;
    readonly reason?: string;
    readonly [field: string]: unknown;
  }

  export interface UserMessageRenderEvent {
    readonly component: "UserMessage";
    readonly surface: RenderSurface;
    readonly props: {
      readonly isExpanded?: boolean;
      readonly origin: { readonly kind: string };
      readonly text: string;
    };
  }

  export interface AbovePromptRenderEvent {
    readonly component: "AbovePrompt";
    readonly surface: RenderSurface;
    readonly props: {
      readonly hasSurvey?: boolean;
    };
  }

  export interface HookRegistrar {
    (
      event: "command.run",
      matcher: { readonly command: string | RegExp },
      handler: (
        $: EngineInterface,
        e: CommandRunEvent,
        next: HookNext<CommandRunEvent>,
      ) => Promise<CommandRunEvent> | CommandRunEvent,
    ): unknown;
    (
      event: "prompt.submit",
      handler: (
        $: EngineInterface,
        e: PromptSubmitEvent,
        next: HookNext<PromptSubmitEvent>,
      ) => Promise<PromptSubmitEvent> | PromptSubmitEvent,
    ): unknown;
    (
      event: "session.start",
      handler: (
        $: EngineInterface,
        e: SessionStartEvent,
        next: HookNext<SessionStartEvent>,
      ) => Promise<SessionStartEvent> | SessionStartEvent,
    ): unknown;
    (
      event: "tool.call",
      matcher: { readonly tool: string; readonly command?: string | RegExp },
      handler: (
        $: EngineInterface,
        e: ToolCallEvent,
        next: HookNext<ToolCallEvent, ToolCallResult>,
      ) => Promise<ToolCallResult> | ToolCallResult,
    ): unknown;
    (
      event: "tool.call",
      handler: (
        $: EngineInterface,
        e: ToolCallEvent,
        next: HookNext<ToolCallEvent, ToolCallResult>,
      ) => Promise<ToolCallResult> | ToolCallResult,
    ): unknown;
    (
      event: "tool.check",
      handler: (
        $: EngineInterface,
        e: ToolCheckEvent,
        next: HookNext<ToolCheckEvent, ToolCheckResult>,
      ) => Promise<ToolCheckResult> | ToolCheckResult,
    ): unknown;
    (
      event: "turn.start",
      handler: (
        $: EngineInterface,
        e: TurnStartEvent,
        next: HookNext<TurnStartEvent>,
      ) => Promise<TurnStartEvent> | TurnStartEvent,
    ): unknown;
    (
      event: "turn.complete",
      handler: (
        $: EngineInterface,
        e: TurnCompleteEvent,
        next: HookNext<TurnCompleteEvent>,
      ) => Promise<TurnCompleteEvent> | TurnCompleteEvent,
    ): unknown;
    (
      event: "ui.render",
      matcher: { readonly component: "UserMessage" },
      handler: (
        $: EngineInterface,
        e: UserMessageRenderEvent,
        next: HookNext<UserMessageRenderEvent, RenderElement>,
      ) => Promise<RenderElement> | RenderElement,
    ): unknown;
    (
      event: "ui.render",
      matcher: { readonly component: "AbovePrompt" },
      handler: (
        $: EngineInterface,
        e: AbovePromptRenderEvent,
        next: HookNext<AbovePromptRenderEvent, RenderElement>,
      ) => Promise<RenderElement> | RenderElement,
    ): unknown;
    (
      event: "session.end",
      handler: (
        $: EngineInterface,
        e: SessionEndEvent,
        next: HookNext<SessionEndEvent>,
      ) => Promise<SessionEndEvent> | SessionEndEvent,
    ): unknown;
  }

  export type Register = (
    on: HookRegistrar,
    options: Readonly<Record<string, unknown>>,
  ) => void;
}
