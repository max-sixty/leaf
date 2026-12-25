/** What a Playwright worker (`harness/leaf-host.ts`) and its host (`main.ts`) exchange. */

/** A test's environment, which stands in for that of a `leaf` process of its own. */
export type HostSessionEnv = Readonly<Record<string, string | undefined>>;

export interface HostReplyAddress {
  readonly parent?: string;
  readonly responds?: string;
  readonly ref?: string;
}

export interface HostReplyOptions {
  readonly done?: boolean;
  readonly ephemeral?: boolean;
  readonly question?: boolean;
  readonly task?: Readonly<Record<string, unknown>>;
  readonly running?: string;
  readonly identity?: Readonly<{ readonly agent: string; readonly session?: string }>;
}

export type HostOperation =
  | {
      readonly op: "run";
      readonly args: readonly string[];
      readonly env: HostSessionEnv;
    }
  | { readonly op: "serve"; readonly pageDir: string; readonly env: HostSessionEnv }
  | { readonly op: "events"; readonly pageDir: string; readonly env: HostSessionEnv }
  | {
      readonly op: "observations";
      readonly pageDir: string;
      readonly env: HostSessionEnv;
    }
  | { readonly op: "stop"; readonly url: string }
  | {
      readonly op: "postReply";
      readonly pageDir: string;
      readonly address: HostReplyAddress;
      readonly text: string;
      readonly options?: HostReplyOptions;
      readonly env: HostSessionEnv;
    }
  | {
      readonly op: "failAnswer";
      readonly pageDir: string;
      readonly responds: string;
      readonly failure: string;
      readonly text: string;
      readonly attempt: string;
      readonly env: HostSessionEnv;
    }
  | {
      readonly op: "freezeEvent";
      readonly pageDir: string;
      readonly eventId: string;
      readonly env: HostSessionEnv;
    }
  | {
      readonly op: "claimCodex";
      readonly pageDir: string;
      readonly env: HostSessionEnv;
    }
  | { readonly op: "releaseClaim"; readonly token: string };

export type HostRequest = HostOperation & { readonly id: number };

export type HostAnswer =
  | { readonly id: number; readonly value: string }
  | { readonly id: number; readonly error: string };
