// Stands in for Pi around Leaf's extension (`hooks/pi.ts`): the handful of
// ExtensionAPI calls it makes, driven one Pi event at a time from stdin.
//
// Each stdin line is `{"emit": <event>, "idle": <bool>, "aborted": <bool>, "reason": <string>, "toolName": <string>, "input": <object>}`:
// the driver calls that event's handlers with the current run signal and `idle`, and
// prints `{"event", "result"}` once they resolve. `{"load": true}` loads a
// fresh instance of the extension, as Pi's `/reload` does, and prints
// `{"loaded": true}`. Every message the extension sends prints as
// `{"sent", "options"}`, and every completion call prints as `{"completed"}`.
// The first line printed is `{"pid"}`, the process the extension states as Pi's.
// A second argument `print` runs it as `pi --print` does, with no UI. An optional
// third argument is a JSON object configuring completions (`completeReply`,
// `completeRefusals`).
import "../dev/leaf_dev/pi_watch_observer.mjs";
import * as readline from "node:readline";
import leaf from "../hooks/pi.ts";

const session = process.argv[2];
const config = process.argv[4] ? JSON.parse(process.argv[4]) : {};
const handlers = new Map();
let idle = true;
let controller = new AbortController();
let refusals = config.completeRefusals ?? 0;
const defaultModel = { provider: "openai-codex", id: "gpt-6.1-sol" };
const print = (line) => process.stdout.write(`${JSON.stringify(line)}\n`);
const ctx = {
  hasUI: process.argv[3] !== "print",
  isIdle: () => idle,
  get signal() {
    return controller.signal;
  },
  sessionManager: { getSessionId: () => session },
  model: defaultModel,
  modelRegistry: {
    streamSimple: (model, context, options) => {
      print({
        completed: {
          model: `${model.provider}/${model.id}`,
          systemPrompt: context.systemPrompt,
          messages: context.messages,
          disableContinuation: options?.disableContinuation,
          timeoutMs: options?.timeoutMs,
        },
      });
      const zeroUsage = {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      };
      return {
        result: async () => {
          if (refusals > 0) {
            refusals -= 1;
            options?.onResponse?.({ status: 429, headers: {} });
            return {
              role: "assistant",
              content: [],
              provider: model.provider,
              model: model.id,
              usage: zeroUsage,
              stopReason: "error",
              errorMessage: "rate_limit",
              timestamp: Date.now(),
            };
          }
          options?.onResponse?.({ status: 200, headers: {} });
          return {
            role: "assistant",
            content: [{ type: "text", text: config.completeReply ?? "{}" }],
            provider: model.provider,
            model: model.id,
            usage: {
              input: 200,
              output: 7,
              cacheRead: 10,
              cacheWrite: 0,
              totalTokens: 217,
              cost: {
                input: 0,
                output: 0,
                cacheRead: 0,
                cacheWrite: 0,
                total: 0.00048,
              },
            },
            stopReason: "stop",
            timestamp: Date.now(),
          };
        },
      };
    },
  },
};

function load() {
  handlers.clear();
  leaf({
    on: (event, handler) =>
      handlers.set(event, [...(handlers.get(event) ?? []), handler]),
    sendMessage: (message, options) => print({ sent: message, options }),
  });
}
load();
print({ pid: process.pid });

for await (const line of readline.createInterface({ input: process.stdin })) {
  const {
    emit,
    idle: now = idle,
    aborted = false,
    reason,
    message,
    toolName,
    input,
    load: reload,
  } = JSON.parse(line);
  if (reload) {
    load();
    print({ loaded: true });
    continue;
  }
  idle = now;
  if (emit === "agent_start") controller = new AbortController();
  if (aborted) controller.abort();
  let result;
  for (const handler of handlers.get(emit) ?? []) {
    result =
      (await handler({ type: emit, reason, message, toolName, input }, ctx)) ?? result;
  }
  print({ event: emit, result: result ?? null });
}
