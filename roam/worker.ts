/**
 * Leaf runs on This device under the session worker's PID. Its watch and pages
 * follower keep that worker alive while the session holds a page. The watch
 * sends the main conversation a pointer, not a receipt: only 'leaf delivery
 * read' acknowledges the input. The pages follower publishes live pages to the
 * Leaf side pane, opens it when a new page starts, and privately forwards page
 * ports through `pi.ports` when remote forwarding is ready.
 */
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import {
  arr,
  BACKGROUND_CONTEXT,
  type Context,
  contribute,
  defineFacet,
  method,
  obj,
  reportError,
  untilAborted,
  uuidv7,
  withAbortSignal,
  withTicks,
} from "@earendil-works/pi-roam/v1";
import { Machine, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { NAME_MAX, PortsKind } from "@earendil-works/pi-roam/v1/ports";
import {
  admitBySessionAccess,
  type ConversationId,
  GenerationTask,
  hook,
  type SubmissionId,
  type ToolHookCall,
  ToolTask,
  WorkerBusy,
  WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { MachineProcesses } from "@earendil-works/pi-roam/v1/worker/environments";
import {
  HeldThings,
  type HeldThing,
  SessionHarness,
  SessionSettings,
  Shows,
  thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { LEAF_PANE_PART, LeafPageRow, LeafPages, leafPlugin } from "./plugin.ts";

// Match HOOK_TIMEOUT_SECONDS in server/agents/harnesses/types.ts.
const HOOK_TIMEOUT_MS = 20_000;
// Match EX_TEMPFAIL in server/agents/hooks.ts (checkout moved on).
const EX_TEMPFAIL = 75;
// Bounded cleanup deadline when closing port forwards during worker shutdown.
const CLOSE_PORTS_TIMEOUT_MS = 3_000;
// A shell command invoking `leaf` by name or path where a command starts,
// matching hooks/pi.ts and hooks/claude-code.ts.
const LEAF_COMMAND =
  /(?:^|[;&|(\n]|\$\(|`)\s*["']?(?:[^\s;&|()"'`]*\/)?leaf["']?(?:\s|$)/;

const LivePages = leafPlugin.local("live-pages", {
  version: 1,
  params: {},
  members: {
    pages: arr(LeafPageRow),
    set: method(obj({ pages: arr(LeafPageRow) })),
  },
});

type RawLeafPage = Omit<LeafPageRow, "remoteUrl">;

function resolveLeafBin(): string | undefined {
  try {
    // Resolve the skill link before "..": the hooks and Bash must use one copy.
    return realpathSync.native(`${homedir()}/.config/pi/skills/leaf/../../bin`);
  } catch {
    return undefined;
  }
}

function parsePagesSnapshot(line: string): RawLeafPage[] | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object") return undefined;
  const raw = (parsed as { pages?: unknown }).pages;
  if (!Array.isArray(raw)) return undefined;
  const rows: RawLeafPage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.page_key !== "string" || typeof entry.url !== "string") continue;
    const threads =
      entry.threads && typeof entry.threads === "object"
        ? (entry.threads as Record<string, unknown>)
        : {};
    rows.push({
      pageKey: entry.page_key,
      url: entry.url,
      title: typeof entry.title === "string" && entry.title ? entry.title : "Leaf page",
      questions:
        typeof entry.questions === "number" && entry.questions >= 0
          ? Math.trunc(entry.questions)
          : 0,
      unread:
        typeof threads.unread === "number" && threads.unread >= 0
          ? Math.trunc(threads.unread)
          : 0,
      openThreads:
        typeof threads.open === "number" && threads.open >= 0
          ? Math.trunc(threads.open)
          : 0,
      preview: Boolean(entry.preview),
    });
  }
  return rows;
}

function localHttpPort(rawUrl: string): number | undefined {
  const parsed = URL.parse(rawUrl);
  if (!parsed || parsed.protocol !== "http:" || !parsed.port) return undefined;
  const port = Number.parseInt(parsed.port, 10);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : undefined;
}

function forwardName(title: string): string {
  let out = "";
  for (const ch of `Leaf: ${title}`) {
    const code = ch.charCodeAt(0);
    out += code < 0x20 || code === 0x7f ? " " : ch;
  }
  return out.trim().slice(0, NAME_MAX);
}

function buildRemoteUrl(forwardOrigin: string, rawLocalUrl: string): string | null {
  const parsed = URL.parse(rawLocalUrl);
  const base = URL.parse(forwardOrigin);
  if (!parsed || !base) return null;
  return `${base.origin}${parsed.pathname}${parsed.search}`;
}

export default defineFacet((host) => {
  host.serve(LivePages, (_params, self) => {
    const pages = self.writable<LeafPageRow[]>([]);
    return {
      pages: self.derive([pages], ([list]) => list),
      set: async ({ pages: next }) => {
        pages.set(next);
        return null;
      },
    };
  });

  host.serve(
    LeafPages,
    (_params, _principal, _admitted, self) => {
      const live = self.get(LivePages, {});
      return { pages: () => live.pages };
    },
    { admit: admitBySessionAccess(LeafPages) },
  );

  contribute(host, leafPlugin.id("delivery"), (self) => {
    const session = self.registry(WorkerRuntime).value.session;
    const harness = self.registry(SessionHarness);
    const settings = self.registry(SessionSettings);
    const holding = self.registry(HeldThings);
    const processes = self.registry(MachineProcesses);
    const livePages = self.get(LivePages, {});
    const shows = self.get(Shows, {});
    const busy = self.writable(0);
    self.contribute(WorkerBusy, busy);

    let watch: AbortController | undefined;
    let following = Promise.resolve();
    let pagesWatch: AbortController | undefined;
    let pagesFollowing = Promise.resolve();
    let pagesAgain = false;
    const pendingSent = new Set<SubmissionId>();
    const knownPages = new Set<string>();
    let autoOpen = false;
    let continued = false;

    // Nearest usable `pi.ports.forwards` thing from `HeldThings`, and ports
    // opened by this worker. Reading `HeldThings` avoids a duplicate
    // `ThingHarnessParts` contribution alongside `pi.ports`.
    const forwardedPorts = new Map<number, string | null>();
    let lastRawPages: RawLeafPage[] = [];
    let onPortsChanged: (() => void) | undefined;

    const usablePorts = (tool: "open" | "close") => {
      const nearest = holding.value?.things.get(PortsKind.name)?.at(-1) as
        | HeldThing<typeof PortsKind>
        | undefined;
      if (
        !nearest ||
        !nearest.granted.has("use") ||
        nearest.ref.state.value.kind !== "live"
      )
        return undefined;
      const read = withTicks(nearest.ref, "read");
      if (!read || read.disabled.value.includes(tool)) return undefined;
      return withTicks(nearest.ref, "use");
    };

    self.on(holding, () => {
      onPortsChanged?.();
    });

    const updateBusy = () => busy.set(watch || pagesWatch ? 1 : 0);

    const stopAll = () => {
      pagesAgain = false;
      watch?.abort();
      watch = undefined;
      pagesWatch?.abort();
      pagesWatch = undefined;
      updateBusy();
    };

    let closeOwnedForwards: ((ctx: Context) => Promise<void>) | undefined;

    self.onLive(async (ctx) => {
      await untilAborted(ctx);
      stopAll();
      await Promise.all([following, pagesFollowing]);
      const cleanup = withAbortSignal(
        AbortSignal.timeout(CLOSE_PORTS_TIMEOUT_MS),
        BACKGROUND_CONTEXT,
      );
      await closeOwnedForwards?.(cleanup).catch(() => {});
    });

    thingHarness(self, Machine, (machines) => {
      const device = machines.find(
        (m) => m.kind === ThisDevice.name && m.granted.has("work"),
      );
      const bin = device ? resolveLeafBin() : undefined;
      if (!device || !bin) {
        stopAll();
        onPortsChanged = undefined;
        closeOwnedForwards = undefined;
        return {};
      }

      const env = { LEAF_ROAM_SESSION_ID: session, LEAF_ROAM_PID: String(process.pid) };
      const prelude = `export PATH='${bin.replaceAll("'", "'\\''")}':"$PATH" LEAF_ROAM_SESSION_ID='${session}' LEAF_ROAM_PID=${process.pid}\n`;

      function local(conversation?: ConversationId) {
        const now = settings.value;
        const open = harness.value;
        if (!now?.known || now.ended || !open || open.closing) return;
        if (conversation !== undefined && now.main !== conversationKey(conversation))
          return;
        const location = open.locations.value[now.main];
        if (
          !location ||
          location.machine !== device?.thing ||
          device.ref.state.value.kind !== "live" ||
          !device.ref.granted.has("work")
        )
          return;
        return { open, location, main: now.main };
      }

      function leafCommand(call: ToolHookCall, conversation: ConversationId) {
        const command = call.arguments.command;
        if (
          call.name === "bash" &&
          typeof command === "string" &&
          LEAF_COMMAND.test(command) &&
          local(conversation)
        )
          return command;
      }

      async function closeForwards(ports: readonly number[], ctx: Context) {
        if (ports.length === 0) return;
        const use = usablePorts("close");
        for (const port of ports) {
          forwardedPorts.delete(port);
          if (!use) continue;
          await use.closePort({ machine: device!.thing, port }, ctx).catch(() => {});
        }
      }

      closeOwnedForwards = (ctx) => closeForwards([...forwardedPorts.keys()], ctx);

      async function syncForwards(
        rawRows: readonly RawLeafPage[],
        ctx: Context,
      ): Promise<LeafPageRow[]> {
        const activePorts = new Set<number>();
        for (const row of rawRows) {
          const port = localHttpPort(row.url);
          if (port !== undefined) activePorts.add(port);
        }
        const stalePorts = [...forwardedPorts.keys()].filter(
          (port) => !activePorts.has(port),
        );
        if (stalePorts.length > 0) await closeForwards(stalePorts, ctx);

        const use = usablePorts("open");
        const here = local();
        if (use && here && activePorts.size > 0) {
          const needOpen = rawRows.filter((row) => {
            const port = localHttpPort(row.url);
            return port !== undefined && !forwardedPorts.has(port);
          });
          if (needOpen.length > 0) {
            const listed = await use
              .forwardsOn({ machine: device!.thing }, ctx)
              .catch(() => undefined);
            if (listed?.status.kind === "ready") {
              for (const row of needOpen) {
                const port = localHttpPort(row.url)!;
                const existing = listed.forwards.find((f) => f.port === port);
                if (existing && !existing.public && existing.url !== null) {
                  forwardedPorts.set(port, existing.url);
                  continue;
                }
                const opened = await use
                  .forwardPort(
                    {
                      machine: device!.thing,
                      conversation: here.main,
                      port,
                      name: forwardName(row.title),
                      public: false,
                    },
                    ctx,
                  )
                  .catch(() => undefined);
                if (opened && !opened.public) {
                  forwardedPorts.set(port, opened.url);
                }
              }
            }
          }
        }

        return rawRows.map((row) => {
          const port = localHttpPort(row.url);
          const forwardOrigin =
            port !== undefined ? (forwardedPorts.get(port) ?? null) : null;
          return {
            ...row,
            remoteUrl: forwardOrigin ? buildRemoteUrl(forwardOrigin, row.url) : null,
          };
        });
      }

      async function hasQueuedSubmission(ctx: Context): Promise<boolean> {
        const durable = harness.value?.durable;
        if (!durable || pendingSent.size === 0) return false;
        let queued = false;
        for (const id of [...pendingSent]) {
          const sub = await durable.submission(id, ctx);
          const rec = sub ? await sub.status(ctx) : undefined;
          if (rec?.status === "queued") queued = true;
          else pendingSent.delete(id);
        }
        return queued;
      }

      async function run(event: string, context: Context, watching = false) {
        const here = local();
        if (!here) return { text: "", code: 0 };
        const ctx = watching
          ? context
          : withAbortSignal(AbortSignal.timeout(HOOK_TIMEOUT_MS), context);
        const execution = await here.open.env(here.location, ctx);
        if (!execution) return { text: "", code: 0 };
        const bytes: Uint8Array[] = [];
        const child = await processes.value.start(
          execution,
          {
            argv: [
              `${bin}/leaf`,
              "hook",
              "--harness",
              "pi-roam",
              "--if-claimed",
              ...(watching ? ["--watch"] : []),
            ],
            env,
            onStdout: (chunk) => bytes.push(chunk),
          },
          ctx,
        );
        const close = () => child.close();
        ctx.abortSignal?.addEventListener("abort", close, { once: true });
        try {
          if (ctx.abortSignal?.aborted) close();
          child.write(
            JSON.stringify({
              session_id: session,
              hook_event_name: event,
              source: event === "SessionStart" ? "resume" : undefined,
              stop_hook_active: continued,
              ended_at: Date.now() / 1000,
            }),
          );
          child.closeStdin();
          const code = await child.exited;
          if (watching && code === EX_TEMPFAIL) return { text: "", code };
          if (code !== 0) throw new Error(`leaf hook ${event} exited ${code}`);
          const out = Buffer.concat(bytes).toString().trim();
          const text =
            watching || !out
              ? out
              : (JSON.parse(out).hookSpecificOutput.additionalContext as string);
          return { text, code };
        } finally {
          ctx.abortSignal?.removeEventListener("abort", close);
        }
      }

      async function follow(ctx: Context, interrupted: boolean): Promise<boolean> {
        // Stop leaves a plugin steer queued. Withdraw ours before Leaf retries
        // unread input, or the next run gets both the old and the new pointer.
        if (interrupted && pendingSent.size > 0) {
          for (const id of [...pendingSent]) {
            await harness.value?.durable.abortSubmission(id, ctx);
            pendingSent.delete(id);
          }
        }
        const watched = await run(interrupted ? "Interrupt" : "Stop", ctx, true);
        if (watched.code === EX_TEMPFAIL) return !ctx.abortSignal?.aborted;
        if (!watched.text || ctx.abortSignal?.aborted) return false;
        const prompt = await run("UserPromptSubmit", ctx);
        const here = local();
        if (!here || ctx.abortSignal?.aborted) return false;
        const id = await here.open.submit(
          here.main,
          {
            author: { kind: "plugin", plugin: leafPlugin.name, name: "Leaf" },
            text: prompt.text || watched.text,
            requestId: uuidv7(),
            whenBusy: "steer",
          },
          ctx,
        );
        pendingSent.add(id);
        return false;
      }

      function listen(interrupted = false) {
        watch?.abort();
        const current = new AbortController();
        watch = current;
        updateBusy();
        const ctx = withAbortSignal(current.signal, BACKGROUND_CONTEXT);
        // Let the old process release the session's watch lease before replacing it.
        following = following
          .then(async () => {
            if (current.signal.aborted) return;
            const restart = await follow(ctx, interrupted);
            if (restart && watch === current && !current.signal.aborted) {
              listen(interrupted);
            }
          })
          .catch((error) => {
            if (!current.signal.aborted) reportError("Leaf watch failed", error, ctx);
          })
          .finally(() => {
            if (watch === current) {
              watch = undefined;
              updateBusy();
            }
          });
      }

      let publishChain = Promise.resolve();

      function publishPages(rawRows: RawLeafPage[], ctx: Context): Promise<void> {
        lastRawPages = rawRows;
        publishChain = publishChain
          .then(async () => {
            if (ctx.abortSignal?.aborted) return;
            const rows = await syncForwards(rawRows, ctx);
            if (ctx.abortSignal?.aborted) return;
            await livePages.set({ pages: rows }, ctx);
            const currentKeys = new Set(rows.map((r) => r.pageKey));
            for (const key of [...knownPages]) {
              if (!currentKeys.has(key)) knownPages.delete(key);
            }
            const added = rows.filter((r) => !knownPages.has(r.pageKey));
            for (const row of added) knownPages.add(row.pageKey);
            if (!autoOpen) return;
            const newest = added.at(-1);
            if (newest && !ctx.abortSignal?.aborted) {
              await shows.showPart(
                { part: LEAF_PANE_PART, value: newest.pageKey },
                ctx,
              );
            }
          })
          .catch((error) => {
            if (!ctx.abortSignal?.aborted)
              reportError("Leaf pages update failed", error, ctx);
          });
        return publishChain;
      }

      onPortsChanged = () => {
        if (lastRawPages.length > 0 && pagesWatch && !pagesWatch.signal.aborted) {
          void publishPages(
            lastRawPages,
            withAbortSignal(pagesWatch.signal, BACKGROUND_CONTEXT),
          );
        }
      };

      async function runPages(ctx: Context): Promise<boolean> {
        const here = local();
        if (!here) return false;
        const execution = await here.open.env(here.location, ctx);
        if (!execution) return false;
        const decoder = new TextDecoder();
        let buffer = "";
        let apply = Promise.resolve();
        const child = await processes.value.start(
          execution,
          {
            argv: [
              `${bin}/leaf`,
              "hook",
              "--harness",
              "pi-roam",
              "--if-claimed",
              "--pages",
            ],
            env,
            onStdout: (chunk) => {
              buffer += decoder.decode(chunk, { stream: true });
              const lines = buffer.split("\n");
              buffer = lines.pop() ?? "";
              for (const line of lines) {
                const rows = parsePagesSnapshot(line);
                if (!rows) continue;
                apply = apply.then(() =>
                  ctx.abortSignal?.aborted ? undefined : publishPages(rows, ctx),
                );
              }
            },
          },
          ctx,
        );
        const close = () => child.close();
        ctx.abortSignal?.addEventListener("abort", close, { once: true });
        try {
          if (ctx.abortSignal?.aborted) close();
          child.write(
            JSON.stringify({ session_id: session, hook_event_name: "Pages" }),
          );
          child.closeStdin();
          const code = await child.exited;
          await apply;
          if (code === EX_TEMPFAIL) return !ctx.abortSignal?.aborted;
          if (code !== 0) throw new Error(`leaf hook Pages exited ${code}`);
          // Exited cleanly with no claims left.
          if (!ctx.abortSignal?.aborted) await publishPages([], ctx);
          return false;
        } finally {
          ctx.abortSignal?.removeEventListener("abort", close);
        }
      }

      function followPages() {
        if (pagesWatch) {
          pagesAgain = true;
          return;
        }
        pagesAgain = false;
        const current = new AbortController();
        pagesWatch = current;
        updateBusy();
        const ctx = withAbortSignal(current.signal, BACKGROUND_CONTEXT);
        pagesFollowing = pagesFollowing
          .then(async () => {
            if (current.signal.aborted) return;
            const restart = await runPages(ctx);
            if (restart && pagesWatch === current && !current.signal.aborted) {
              pagesAgain = true;
            }
          })
          .catch((error) => {
            if (!current.signal.aborted)
              reportError("Leaf pages follower failed", error, ctx);
          })
          .finally(() => {
            if (pagesWatch === current) {
              pagesWatch = undefined;
              updateBusy();
              if (pagesAgain && !current.signal.aborted) followPages();
            }
          });
      }

      return {
        effect: async (_h, ctx) => {
          ctx.abortSignal?.addEventListener("abort", stopAll, { once: true });
          if (!local()) return;
          const notice = (await run("SessionStart", ctx)).text;
          if (notice)
            reportError("Leaf could not resume a page", new Error(notice), ctx);
          if (!ctx.abortSignal?.aborted) {
            listen();
            followPages();
          }
        },
        hooks: [
          hook(ToolTask, {
            beforeTool: (call, api) => {
              const command = leafCommand(call, api.conversationId);
              if (!command) return;
              return { arguments: { ...call.arguments, command: prelude + command } };
            },
            afterTool: async (call, _result, api, ctx) => {
              if (!leafCommand(call, api.conversationId)) return undefined;
              autoOpen = true;
              followPages();
              if (!watch && !(await hasQueuedSubmission(ctx))) listen();
              return undefined;
            },
          }),
          hook(GenerationTask, {
            onYield: async (_answer, api, ctx) => {
              if ((!watch && pendingSent.size === 0) || !local(api.conversationId))
                return;
              const more = (
                await run("Stop", ctx).catch((error) => {
                  if (!ctx.abortSignal?.aborted)
                    reportError("Leaf Stop hook failed", error, ctx);
                  return { text: "", code: 0 };
                })
              ).text;
              if (!more) return;
              continued = true;
              return { kind: "continue", continue: more };
            },
            onRunEnd: (end, api) => {
              if (!local(api.conversationId)) return;
              continued = false;
              // Retry unread input via Interrupt only on explicit Stop (`aborted`),
              // not on provider/network failures (`model_error`), which would spam
              // duplicate delivery pointers while offline.
              const interrupted = end.kind === "unanswered" && end.reason === "aborted";
              if (end.kind === "answered") pendingSent.clear();
              if (watch || pendingSent.size > 0) listen(interrupted);
              if (!pagesWatch && (watch || pendingSent.size > 0)) followPages();
            },
          }),
        ],
      };
    });
  });
});
