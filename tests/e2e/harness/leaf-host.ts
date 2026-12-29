/** The worker's end of its Leaf host (`tests/e2e/leaf-host/main.ts`), one Bun process
 *  that serves each test's page, runs the page, data, file and thread commands `serve`
 *  needs, caches `page init` templates, and drives the server-only thread, delivery, and
 *  Codex-claim operations tests use. */
import { execFileSync, fork } from "node:child_process";
import path from "node:path";
import type {
  HostAnswer,
  HostComposedDoc,
  HostOperation,
  HostOutputReading,
  HostReplyAddress,
  HostReplyOptions,
} from "../leaf-host/messages.ts";
import { LEAF, REPO_ROOT } from "./session.ts";

export interface PostedReply {
  readonly id: string;
  readonly ts: string;
}

export interface LeafHost {
  /** Run a `leaf page` or `leaf data` command and return what it prints. */
  run(args: readonly string[], env: NodeJS.ProcessEnv): Promise<string>;
  /** The page's log, as `leaf page events` reads it, in JSON. */
  events(pageDir: string, env: NodeJS.ProcessEnv): Promise<string>;
  /** Serve a page as `leaf server run --lifetime temporary` does. */
  serve(
    pageDir: string,
    env: NodeJS.ProcessEnv,
  ): Promise<{ readonly baseUrl: string; stop(): Promise<void> }>;
  /** Validate widget outputs against the served page's composed registry. */
  outputFindings(
    outputs: readonly HostOutputReading[],
    registry: Readonly<Record<string, unknown>>,
  ): Promise<
    readonly {
      readonly code: string;
      readonly at?: string;
      readonly values?: Readonly<Record<string, unknown>>;
    }[]
  >;
  /** Post an agent reply directly through `Thread.postReply`. */
  postReply(
    pageDir: string,
    address: HostReplyAddress,
    text: string,
    env: NodeJS.ProcessEnv,
    options?: HostReplyOptions,
  ): Promise<PostedReply>;
  /** Record a `turn_failed` receipt directly through `Thread.failAnswer`. */
  failAnswer(
    pageDir: string,
    responds: string,
    env: NodeJS.ProcessEnv,
  ): Promise<PostedReply>;
  /** Freeze one logged event into a delivery batch JSON string. */
  freezeEvent(
    pageDir: string,
    eventId: string,
    env: NodeJS.ProcessEnv,
  ): Promise<string>;
  /** Record that the claiming session took `eventIds` in (or failed to) through
   *  `Delivery.recordPickup`. */
  pickUp(
    pageDir: string,
    eventIds: readonly string[],
    env: NodeJS.ProcessEnv,
    failure?: string,
  ): Promise<void>;
  /** Copy a worker-cached `page init` template for `selection` into `pageDir`. */
  initTemplate(selection: readonly string[], pageDir: string): Promise<void>;
  /** Resolve an authored source path or fixture stem to its canonical HTML path. */
  authoredSource(source: string, env: NodeJS.ProcessEnv): Promise<string>;
  prepareAuthored(
    source: string,
    pageDir: string,
    env: NodeJS.ProcessEnv,
    options?: {
      readonly html?: string | undefined;
      readonly log?: false | undefined;
    },
  ): Promise<number>;
  composeDoc(source: string, env: NodeJS.ProcessEnv): Promise<HostComposedDoc>;
  /** Hold the lease a running `leaf wait` holds on a page no session claims, until the
   *  answer is called. */
  takeWaitLease(pageDir: string, env: NodeJS.ProcessEnv): Promise<() => Promise<void>>;
  /** Hold a live Codex claim and wait lease on `pageDir` in the scope of `url`. */
  claimCodex(url: string, pageDir: string, env: NodeJS.ProcessEnv): Promise<void>;
  dispose(): void;
}

/** The Bun that `bin/leaf` picks, which needn't be on `PATH`: the launcher starts it,
 *  and `BUN_OPTIONS` has it print its own path in place of running Leaf. */
const leafBun = (env: NodeJS.ProcessEnv): string =>
  execFileSync(LEAF, ["--root"], {
    env: { ...env, BUN_OPTIONS: "--print process.execPath" },
    encoding: "utf8",
  }).trim();

export function startLeafHost(env: NodeJS.ProcessEnv): LeafHost {
  const child = fork(path.join(REPO_ROOT, "tests", "e2e", "leaf-host", "main.ts"), {
    execPath: leafBun(env),
    execArgv: ["--no-install", "--no-env-file", "--config=/dev/null"],
    cwd: REPO_ROOT,
    env,
    // Ctrl-C reaches the terminal's whole process group, and a test it stops still has
    // its servers to stop here.
    detached: true,
  });
  const waiting = new Map<number, (answer: HostAnswer) => void>();
  let nextId = 0;
  let ended: string | undefined;
  const end = (reason: string) => {
    ended ??= reason;
    for (const [id, settle] of waiting) settle({ id, error: ended });
    waiting.clear();
  };
  child.on("error", (error) => end(`the Leaf host failed: ${error.message}`));
  child.on("exit", (code, signal) =>
    end(`the Leaf host exited (code=${code}, signal=${signal})`),
  );
  child.on("message", (message) => {
    const answer = message as HostAnswer;
    waiting.get(answer.id)?.(answer);
    waiting.delete(answer.id);
  });

  // The error is made here, after the wait, so that its stack names the caller's line.
  const ask = async (what: string, operation: HostOperation): Promise<string> => {
    const answer = await new Promise<HostAnswer>((resolve) => {
      const id = nextId++;
      if (ended !== undefined) return resolve({ id, error: ended });
      waiting.set(id, resolve);
      child.send({ ...operation, id });
    });
    if ("error" in answer) throw new Error(`${what} failed:\n${answer.error}`);
    return answer.value;
  };

  return {
    run: (args, env) => ask(`leaf ${args.join(" ")}`, { op: "run", args, env }),
    events: (pageDir, env) =>
      ask(`reading the log of ${pageDir}`, { op: "events", pageDir, env }),
    async serve(pageDir, env) {
      const url = await ask(`serving ${pageDir}`, { op: "serve", pageDir, env });
      return {
        baseUrl: url,
        async stop() {
          await ask(`stopping ${url}`, { op: "stop", url });
        },
      };
    },
    async outputFindings(outputs, registry) {
      return JSON.parse(
        await ask("checking widget outputs", {
          op: "outputFindings",
          outputs,
          registry,
        }),
      ) as {
        readonly code: string;
        readonly at?: string;
        readonly values?: Readonly<Record<string, unknown>>;
      }[];
    },
    async postReply(pageDir, address, text, env, options) {
      const raw = await ask(`posting reply on ${pageDir}`, {
        op: "postReply",
        pageDir,
        address,
        options: { ...options, text },
        env,
      });
      return JSON.parse(raw) as PostedReply;
    },
    async failAnswer(pageDir, responds, env) {
      const raw = await ask(`recording failure receipt on ${pageDir}`, {
        op: "failAnswer",
        pageDir,
        responds,
        env,
      });
      return JSON.parse(raw) as PostedReply;
    },
    freezeEvent: (pageDir, eventId, env) =>
      ask(`freezing event ${eventId} on ${pageDir}`, {
        op: "freezeEvent",
        pageDir,
        eventId,
        env,
      }),
    async pickUp(pageDir, eventIds, env, failure) {
      await ask(`recording pickup on ${pageDir}`, {
        op: "pickUp",
        pageDir,
        eventIds,
        ...(failure !== undefined ? { failure } : {}),
        env,
      });
    },
    async initTemplate(selection, pageDir) {
      await ask(`initializing template for ${pageDir}`, {
        op: "initTemplate",
        selection,
        pageDir,
      });
    },
    authoredSource: (source, env) =>
      ask(`resolving ${source}`, { op: "authoredSource", source, env }),
    async prepareAuthored(source, pageDir, env, options) {
      return Number(
        await ask(`preparing ${source}`, {
          op: "prepareAuthored",
          source,
          pageDir,
          env,
          ...(options?.html !== undefined ? { html: options.html } : {}),
          ...(options?.log === false ? { log: false as const } : {}),
        }),
      );
    },
    async composeDoc(source, env) {
      return JSON.parse(
        await ask(`composing ${source}`, { op: "composeDoc", source, env }),
      ) as HostComposedDoc;
    },
    async takeWaitLease(pageDir, env) {
      await ask(`leasing ${pageDir}`, { op: "takeWaitLease", pageDir, env });
      return async () => {
        await ask(`releasing ${pageDir}`, { op: "releaseWaitLease", pageDir });
      };
    },
    async claimCodex(url, pageDir, env) {
      await ask(`claiming ${pageDir} for Codex`, {
        op: "claimCodex",
        url,
        pageDir,
        env,
      });
    },
    dispose() {
      child.disconnect();
    },
  };
}
