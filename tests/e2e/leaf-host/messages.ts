/** What a test worker (`harness/leaf-host.ts`) and its host (`main.ts`) exchange. */
import type { ServedEvent } from "../../../browser/types/contract.ts";
import type { DeliveryBatch } from "../../../server/agents/delivery-types.ts";
import type {
  ReplyAddress,
  ReplyOptions,
} from "../../../server/agents/thread-types.ts";
import type { OutputReading, RenderFinding } from "../../../server/render/findings.ts";

/** A test's environment, which stands in for that of a `leaf` process of its own. */
export type HostSessionEnv = Readonly<Record<string, string | undefined>>;

export interface HostComposedDoc {
  readonly html: string;
  readonly media: Readonly<Record<string, string>>;
}

export type HostOperation =
  | {
      readonly op: "run";
      readonly args: readonly string[];
      readonly env: HostSessionEnv;
      readonly input?: string | undefined;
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
      readonly outputs: readonly OutputReading[];
      readonly registry: Readonly<Record<string, unknown>>;
    }
  | { readonly op: "events"; readonly pageDir: string; readonly env: HostSessionEnv }
  | {
      readonly op: "appendEvents";
      readonly pageDir: string;
      readonly events: readonly Readonly<Record<string, unknown>>[];
      readonly env: HostSessionEnv;
    }
  | { readonly op: "stop"; readonly url: string }
  | {
      readonly op: "postReply";
      readonly pageDir: string;
      readonly address: ReplyAddress;
      readonly options: ReplyOptions & { readonly text: string };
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
      readonly op: "prepareAuthored";
      readonly source: string;
      readonly pageDir: string;
      readonly env: HostSessionEnv;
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

export type HostOp = HostOperation["op"];

export interface HostResultMap {
  readonly run: string;
  readonly serve: string;
  readonly outputFindings: readonly RenderFinding[];
  readonly events: readonly ServedEvent[];
  readonly appendEvents: void;
  readonly stop: void;
  readonly postReply: ServedEvent;
  readonly failAnswer: ServedEvent;
  readonly freezeEvent: DeliveryBatch;
  readonly pickUp: void;
  readonly prepareAuthored: number;
  readonly composeDoc: HostComposedDoc;
  readonly takeWaitLease: void;
  readonly releaseWaitLease: void;
  readonly claimCodex: void;
}

export type HostRequest = HostOperation & { readonly id: number };

export type HostAnswer<Op extends HostOp = HostOp> =
  | { readonly id: number; readonly value: HostResultMap[Op] }
  | { readonly id: number; readonly error: string };
