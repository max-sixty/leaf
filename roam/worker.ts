/**
 * Leaf runs on This device under the session worker's PID. Its watch keeps
 * that worker alive between runs. The watch sends the main conversation a
 * pointer, not a receipt: only 'leaf delivery read' acknowledges the input.
 */
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import {
  BACKGROUND_CONTEXT,
  type Context,
  contribute,
  defineFacet,
  reportError,
  untilAborted,
  uuidv7,
  withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { Machine, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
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
  SessionHarness,
  SessionSettings,
  thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { leafPlugin } from "./plugin.ts";

// Match HOOK_TIMEOUT_SECONDS in server/agents/harnesses/types.ts.
const HOOK_TIMEOUT_MS = 20_000;

export default defineFacet((host) => {
  contribute(host, leafPlugin.id("delivery"), (self) => {
    const session = self.registry(WorkerRuntime).value.session;
    const harness = self.registry(SessionHarness);
    const settings = self.registry(SessionSettings);
    const processes = self.registry(MachineProcesses);
    const busy = self.writable(0);
    self.contribute(WorkerBusy, busy);

    let watch: AbortController | undefined;
    let following = Promise.resolve();
    let sent: SubmissionId | undefined;
    let continued = false;

    self.onLive(async (ctx) => {
      await untilAborted(ctx);
      watch?.abort();
      watch = undefined;
      await following;
    });

    thingHarness(self, Machine, (machines) => {
      const device = machines.find(
        (m) => m.kind === ThisDevice.name && m.granted.has("work"),
      );
      if (!device) {
        watch?.abort();
        return {};
      }

      // Resolve the skill link before "..": the hooks and Bash must use one copy.
      const bin = realpathSync.native(`${homedir()}/.config/pi/skills/leaf/../../bin`);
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
          command.includes("leaf") &&
          local(conversation)
        )
          return command;
      }

      async function run(event: string, context: Context, watching = false) {
        const here = local();
        if (!here) return "";
        const ctx = watching
          ? context
          : withAbortSignal(AbortSignal.timeout(HOOK_TIMEOUT_MS), context);
        const execution = await here.open.env(here.location, ctx);
        if (!execution) return "";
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
          if (code !== 0) throw new Error(`leaf hook ${event} exited ${code}`);
          const out = Buffer.concat(bytes).toString().trim();
          return watching || !out
            ? out
            : (JSON.parse(out).hookSpecificOutput.additionalContext as string);
        } finally {
          ctx.abortSignal?.removeEventListener("abort", close);
        }
      }

      async function follow(ctx: Context, interrupted: boolean) {
        // Stop leaves a plugin steer queued. Withdraw ours before Leaf retries
        // unread input, or the next run gets both the old and the new pointer.
        if (interrupted && sent !== undefined) {
          const previous = await harness.value?.durable.submission(sent, ctx);
          await previous?.abort(ctx);
        }
        sent = undefined;
        const line = await run(interrupted ? "Interrupt" : "Stop", ctx, true);
        if (!line || ctx.abortSignal?.aborted) return;
        const input = await run("UserPromptSubmit", ctx);
        const here = local();
        if (!here || ctx.abortSignal?.aborted) return;
        sent = await here.open.submit(
          here.main,
          {
            author: { kind: "plugin", plugin: leafPlugin.name, name: "Leaf" },
            text: input || line,
            requestId: uuidv7(),
            whenBusy: "steer",
          },
          ctx,
        );
      }

      function listen(interrupted = false) {
        watch?.abort();
        const current = new AbortController();
        watch = current;
        busy.set(1);
        const ctx = withAbortSignal(current.signal, BACKGROUND_CONTEXT);
        // Let the old process release the session's watch lease before replacing it.
        following = following
          .then(async () => {
            if (!current.signal.aborted) await follow(ctx, interrupted);
          })
          .catch((error) => {
            if (!current.signal.aborted) reportError("Leaf watch failed", error, ctx);
          })
          .finally(() => {
            if (watch === current) {
              watch = undefined;
              busy.set(0);
            }
          });
      }

      return {
        effect: async (_h, ctx) => {
          ctx.abortSignal?.addEventListener("abort", () => watch?.abort(), {
            once: true,
          });
          if (!local()) return;
          const notice = await run("SessionStart", ctx);
          if (notice)
            reportError("Leaf could not resume a page", new Error(notice), ctx);
          if (!ctx.abortSignal?.aborted) listen();
        },
        hooks: [
          hook(ToolTask, {
            beforeTool: (call, api) => {
              const command = leafCommand(call, api.conversationId);
              if (!command) return;
              return { arguments: { ...call.arguments, command: prelude + command } };
            },
            afterTool: (call, _result, api) => {
              if (!watch && leafCommand(call, api.conversationId)) listen();
              return undefined;
            },
          }),
          hook(GenerationTask, {
            onYield: async (_answer, api, ctx) => {
              if ((!watch && !sent) || !local(api.conversationId)) return;
              const more = await run("Stop", ctx).catch((error) => {
                if (!ctx.abortSignal?.aborted)
                  reportError("Leaf Stop hook failed", error, ctx);
              });
              if (!more) return;
              continued = true;
              return { kind: "continue", continue: more };
            },
            onRunEnd: (end, api) => {
              if (!local(api.conversationId)) return;
              continued = false;
              if (watch || sent) listen(end.kind === "unanswered");
            },
          }),
        ],
      };
    });
  });
});
