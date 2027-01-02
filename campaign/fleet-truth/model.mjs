/** A stand-in for Anthropic's API, so that a real `claude` process does exactly what a
 *  life's script says. A prompt holding `run LIFE#PART` plays that part of
 *  `$LAB/scripts.json`, one step for each request; anything else gets a short answer.
 *
 *  Steps: {bash, desc, timeout, background}, {tool, input}, {say}, {status, type, message,
 *  headers} (an API error), {drop: true} (a lost connection); `hold` waits that many ms
 *  before the answer. A part named `LIFE#wake` plays when Leaf or a task wakes the session. */
import fs from "node:fs";
import http from "node:http";

const [port, lab] = [Number(process.argv[2]), process.argv[3]];
const log = (o) =>
  fs.appendFileSync(
    `${lab}/model.jsonl`,
    JSON.stringify({ t: Date.now(), ...o }) + "\n",
  );
const textOf = (content) =>
  typeof content === "string"
    ? content
    : (content ?? [])
        .map(
          (c) => c.text ?? (c.type === "tool_result" ? textOf(c.content) : ""),
        )
        .join("\n");

/** Which step a request is at: the last message naming a part, and the answers since. */
function place(messages, scripts) {
  let life = null,
    part = null,
    done = 0,
    woken = false;
  for (const m of messages) {
    if (m.role === "assistant") {
      done += 1;
      continue;
    }
    const words =
      typeof m.content === "string"
        ? m.content
        : m.content
            .filter((c) => c.type === "text")
            .map((c) => c.text)
            .join("\n");
    const named = [...words.matchAll(/\brun ([\w-]+)#([\w-]+)/g)].at(-1);
    if (named) {
      [, life, part] = named;
      done = 0;
      woken = false;
    } else if (
      life &&
      /leaf wake|^Leaf:|<task-notification>|has new input|Leaf has /im.test(
        words,
      ) &&
      scripts[life]?.wake
    ) {
      part = "wake";
      done = 0;
      woken = true;
    }
  }
  return { life, part, done, woken };
}

http
  .createServer((req, res) => {
    let body = "";
    req
      .on("data", (d) => (body += d))
      .on("end", async () => {
        if (!req.url.startsWith("/v1/messages")) {
          res.writeHead(200, { "content-type": "application/json" });
          return res.end("{}");
        }
        if (req.url.includes("count_tokens")) {
          res.writeHead(200, { "content-type": "application/json" });
          return res.end('{"input_tokens":1000}');
        }
        const ask = JSON.parse(body);
        const scripts = JSON.parse(
          fs.readFileSync(`${lab}/scripts.json`, "utf8"),
        );
        const tools = new Set((ask.tools ?? []).map((t) => t.name));
        const at = tools.size ? place(ask.messages, scripts) : { life: null };
        let step = at.life ? scripts[at.life]?.[at.part]?.[at.done] : undefined;
        step ??= { say: at.life ? "Done." : "Noted." };
        log({
          ...at,
          model: ask.model,
          step: Object.keys(step)[0],
          messages: ask.messages.length,
          tools: tools.size,
          last: textOf(ask.messages.at(-1)?.content).slice(-160),
        });
        if (tools.size && !fs.existsSync(`${lab}/tools.txt`))
          fs.writeFileSync(`${lab}/tools.txt`, [...tools].join("\n"));
        if (step.hold) await new Promise((r) => setTimeout(r, step.hold));
        if (step.drop) return req.socket.destroy();
        if (step.status) {
          res.writeHead(step.status, {
            "content-type": "application/json",
            ...step.headers,
          });
          return res.end(
            JSON.stringify({
              type: "error",
              error: { type: step.type, message: step.message },
            }),
          );
        }
        const seen =
          textOf(ask.messages.at(-1)?.content) +
          ask.messages.map((m) => textOf(m.content)).join("\n");
        const ref = [...seen.matchAll(/"ref":\s*"([^"]+)"/g)].at(-1)?.[1] ?? "";
        const fill = (v) =>
          JSON.parse(JSON.stringify(v).replaceAll("{{ref}}", ref));
        const use =
          step.bash !== undefined
            ? {
                name: "Bash",
                input: fill({
                  command: step.bash,
                  description: step.desc ?? "Work on it",
                  ...(step.timeout ? { timeout: step.timeout } : {}),
                  ...(step.background ? { run_in_background: true } : {}),
                }),
              }
            : step.tool
              ? { name: step.tool, input: fill(step.input) }
              : null;
        const block = use
          ? {
              type: "tool_use",
              id: `toolu_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`,
              name: use.name,
              input: {},
            }
          : { type: "text", text: "" };
        const message = {
          id: `msg_${Math.random().toString(36).slice(2)}`,
          type: "message",
          role: "assistant",
          model: ask.model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 1000, output_tokens: 1 },
        };
        const stop = use ? "tool_use" : "end_turn";
        if (!ask.stream) {
          res.writeHead(200, { "content-type": "application/json" });
          return res.end(
            JSON.stringify({
              ...message,
              content: [
                use
                  ? { ...block, input: use.input }
                  : { type: "text", text: step.say ?? "" },
              ],
              stop_reason: stop,
            }),
          );
        }
        res.writeHead(200, { "content-type": "text/event-stream" });
        const send = (type, data) =>
          res.write(
            `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`,
          );
        send("message_start", { message });
        send("content_block_start", { index: 0, content_block: block });
        send("content_block_delta", {
          index: 0,
          delta: use
            ? {
                type: "input_json_delta",
                partial_json: JSON.stringify(use.input),
              }
            : { type: "text_delta", text: step.say ?? "" },
        });
        send("content_block_stop", { index: 0 });
        send("message_delta", {
          delta: { stop_reason: stop, stop_sequence: null },
          usage: { output_tokens: 20 },
        });
        send("message_stop", {});
        res.end();
      });
  })
  .listen(port, "127.0.0.1");
