/** What a test worker (`harness/leaf-host.ts`) and its host (`main.ts`) exchange. */

/** A test's environment, which stands in for that of a `leaf` process of its own. */
export type HostSessionEnv = Readonly<Record<string, string | undefined>>;

export interface HostOutputReading {
  readonly tag: string;
  readonly id: string;
  readonly output: string;
  readonly contract: string;
  readonly value: unknown;
  readonly document?: string;
}

export interface HostComposedDoc {
  readonly html: string;
  readonly media: Readonly<Record<string, string>>;
}

export interface HostReplyAddress {
  readonly parent?: string;
  readonly responds?: string;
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
  | {
      readonly op: "serve";
      readonly pageDir: string;
      readonly env: HostSessionEnv;
      readonly token?: string | undefined;
      readonly port?: number | undefined;
      readonly publication?: Readonly<{ readonly agent: string }> | undefined;
    }
  | {
      readonly op: "outputFindings";
      readonly outputs: readonly HostOutputReading[];
      readonly registry: Readonly<Record<string, unknown>>;
    }
  | { readonly op: "events"; readonly pageDir: string; readonly env: HostSessionEnv }
  | { readonly op: "stop"; readonly url: string }
  | {
      readonly op: "postReply";
      readonly pageDir: string;
      readonly address: HostReplyAddress;
      readonly options: HostReplyOptions & { readonly text: string };
      readonly env: HostSessionEnv;
    }
  | {
      readonly op: "failAnswer";
      readonly pageDir: string;
      readonly responds: string;
      readonly env: HostSessionEnv;
    }
  | {
      readonly op: "freezeEvent";
      readonly pageDir: string;
      readonly eventId: string;
      readonly env: HostSessionEnv;
    }
  | {
      readonly op: "pickUp";
      readonly pageDir: string;
      readonly eventIds: readonly string[];
      readonly failure?: string | undefined;
      readonly env: HostSessionEnv;
    }
  | {
      readonly op: "initTemplate";
      readonly selection: readonly string[];
      readonly pageDir: string;
    }
  | {
      readonly op: "authoredSource";
      readonly source: string;
      readonly env: HostSessionEnv;
    }
  | {
      readonly op: "prepareAuthored";
      readonly source: string;
      readonly pageDir: string;
      readonly env: HostSessionEnv;
      readonly html?: string | undefined;
      readonly log?: false | undefined;
    }
  | { readonly op: "composeDoc"; readonly source: string; readonly env: HostSessionEnv }
  | {
      readonly op: "takeWaitLease";
      readonly pageDir: string;
      readonly env: HostSessionEnv;
    }
  | { readonly op: "releaseWaitLease"; readonly pageDir: string }
  | {
      readonly op: "claimCodex";
      readonly url: string;
      readonly pageDir: string;
      readonly env: HostSessionEnv;
    };

export type HostRequest = HostOperation & { readonly id: number };

export type HostAnswer =
  | { readonly id: number; readonly value: string }
  | { readonly id: number; readonly error: string };
