const APP = "checkout-api", NEW = "v2.14.0", OLD = "v2.13.4";
const DEPLOY = `deploy ${APP} ${NEW} --env production`;
const LOGS = `deploy logs ${APP} ${NEW}`;
const CHECK = "GET /healthz on port 8080";

// `where` is "above", "below" or "" when the message prints no log.
const CASES = {
  crash: {
    cause: "The app exited with code 1 two seconds after it started.",
    check: `${CHECK}, 6 tries in 30 s, connection refused`,
    fix: (where) => where
      ? `Fix the crash in the log ${where}, then deploy again.`
      : "Find the crash in the app's log, fix it, then deploy again.",
    instances: ["7f9c  exited with code 1 after 2 s", "a21e  exited with code 1 after 2 s", "c805  exited with code 1 after 2 s"],
    log: [
      "12:04:31 INFO  config: loaded /etc/checkout/production.yml",
      "12:04:31 INFO  db: connected to orders-primary",
      "12:04:32 ERROR startup failed: PAYMENTS_API_KEY is not set",
      "    at requireEnv (/app/src/config.js:41:11)",
      "    at loadPayments (/app/src/payments/client.js:18:15)",
      "    at start (/app/src/server.js:63:9)",
      "    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)",
      "12:04:32 INFO  db: connection closed",
      "12:04:32 INFO  server: shutting down",
      "12:04:32 INFO  process: exiting with code 1",
    ],
  },
  slow: {
    cause: "The app is running, but nothing answered on port 8080 within 30 s.",
    check: `${CHECK}, 6 tries in 30 s, connection refused`,
    fix: (where) => where
      ? `If the log ${where} shows it still starting, raise health_check.timeout (now 30s) in deploy.yml, then deploy again.`
      : "If the app's log shows it still starting, raise health_check.timeout (now 30s) in deploy.yml, then deploy again.",
    instances: ["7f9c  running, no answer", "a21e  running, no answer", "c805  running, no answer"],
    log: [
      "12:04:31 INFO  config: loaded /etc/checkout/production.yml",
      "12:04:31 INFO  db: connected to orders-primary",
      "12:04:32 INFO  cache: warming 48,000 products before listening",
      "12:04:36 INFO  cache: 6,100 of 48,000",
      "12:04:41 INFO  cache: 12,300 of 48,000",
      "12:04:46 INFO  cache: 18,200 of 48,000",
      "12:04:51 INFO  cache: 24,500 of 48,000",
      "12:04:56 INFO  cache: 30,400 of 48,000",
      "12:05:00 INFO  cache: 35,900 of 48,000",
      "12:05:02 INFO  process: received SIGTERM, stopping",
    ],
  },
  database: {
    cause: "The app is running, but /healthz answered 503 and named orders-primary as failing.",
    check: `${CHECK}, 6 tries in 30 s, 503 each time`,
    fix: () => `Check that ${APP} can reach orders-primary, then deploy again.`,
    instances: ["7f9c  running, 503", "a21e  running, 503", "c805  running, 503"],
    log: [
      "12:04:31 INFO  config: loaded /etc/checkout/production.yml",
      "12:04:31 INFO  server: listening on 8080",
      "12:04:36 ERROR db: orders-primary: connect ETIMEDOUT 10.2.0.14:5432",
      "12:04:37 WARN  health: 503, failing: orders-primary",
      "12:04:42 WARN  health: 503, failing: orders-primary",
      "12:04:47 WARN  health: 503, failing: orders-primary",
      "12:04:52 WARN  health: 503, failing: orders-primary",
      "12:04:57 WARN  health: 503, failing: orders-primary",
      "12:05:02 WARN  health: 503, failing: orders-primary",
      "12:05:02 INFO  process: received SIGTERM, stopping",
    ],
  },
};

// A line is { id, indent, parts: [[kind, text]…] }; indent is where its wrapped rest starts.
function message({ detail, order, log, failure }) {
  const c = CASES[failure];
  const count = Number(log);
  const lines = [];
  const add = (id, indent, ...parts) => lines.push({ id, indent, parts });
  const gap = (id) => add(`gap-${id}`, 0);
  const field = (id, label, text, kind = "") => add(id, 13, ["label", label ? `  ${label.padEnd(11)}` : " ".repeat(13)], [kind, text]);

  const cause = () => {
    field("cause", "Cause", c.cause);
    if (detail !== "short") field("check", "Check", c.check);
    if (detail === "full") {
      c.instances.forEach((text, i) => field(`instance-${i + 1}`, i ? "" : "Instances", text));
      field("settings", "Settings", "health_check in deploy.yml: interval 5s, timeout 30s");
      field("image", "Image", `registry.example.com/${APP}:${NEW}`);
    }
  };
  const fix = () => {
    field("fix", "Fix", c.fix(count ? (order === "fix" ? "below" : "above") : ""));
    if (!count) field("log-command", "Log", LOGS, "cmd");
    if (detail !== "short") field("retry", "Retry", DEPLOY, "cmd");
  };
  const tail = () => {
    if (!count) return;
    gap("log");
    add("log-heading", 2, ["label", `  Last ${count} log lines`], ["", " from 7f9c; for all of them: "], ["cmd", LOGS]);
    c.log.slice(-count).forEach((text, i) =>
      add(`log-line-${10 - count + i + 1}`, 8, [/ ERROR /.test(text) ? "logerror" : "log", `    ${text}`]));
  };

  add("headline", 7, ["error", `error: ${APP} ${NEW} failed its health check and was not released`]);
  add("live", 7, ["", `       ${OLD} is still live`]);
  gap("top");
  if (order === "fix") { fix(); cause(); tail(); }
  else { cause(); tail(); if (count) gap("fix"); fix(); }
  return lines;
}

// Wrap at word boundaries; a word longer than the line is split.
function wrap({ indent, parts }, width) {
  const rows = [[]];
  let col = 0, blank = true;
  const put = (kind, text) => { rows.at(-1).push([kind, text]); col += text.length; };
  const turn = () => { rows.push([]); col = 0; put("", " ".repeat(indent)); blank = true; };
  for (const [kind, text] of parts)
    for (let word of text.match(/\s+|\S+/g) ?? []) {
      if (/^\s/.test(word)) { if (rows.length === 1 || !blank) put(kind, word); continue; }
      if (col + word.length > width && !blank) turn();
      while (col + word.length > width) { put(kind, word.slice(0, width - col)); word = word.slice(width - col); turn(); }
      put(kind, word);
      blank = false;
    }
  return rows;
}

const BEFORE = [
  { id: "starting", indent: 0, parts: [["", `Starting ${APP} ${NEW} on 3 instances`]] },
  { id: "checking", indent: 0, parts: [["", "Waiting for health checks"]] },
];
const PROMPT = { id: "prompt", indent: 0, parts: [["", `$ ${DEPLOY}`]] };
const AFTER = { id: "prompt-after", indent: 0, parts: [["", "$ ▏"]] };

const terminalRows = (s) => [PROMPT, ...BEFORE, { id: "gap-start", indent: 0, parts: [] }, ...message(s), AFTER]
  .flatMap((line) => wrap(line, 80).map((row, i) => ({ id: i ? `${line.id}-${i + 1}` : line.id, row })));

const span = (name, text) => Object.assign(document.createElement("span"), { className: name, textContent: text });
function rowFor(id, ...children) {
  const row = document.createElement("div");
  row.className = "row"; row.id = id; row.append(...children);
  return row;
}

const host = () => document.getElementById("message");
const read = () => Object.fromEntries(["detail", "order", "log", "failure"].map((name) =>
  [name, host().querySelector(`input[name="${name}"]:checked`).value]));

// Keep both screens as tall as the longest version, so nothing below them moves.
let most = 0;
for (const failure of Object.keys(CASES)) for (const order of ["cause", "fix"]) for (const log of ["0", "5", "10"])
  most = Math.max(most, terminalRows({ detail: "full", order, log, failure }).length);

function draw() {
  const s = read();
  const rows = terminalRows(s);
  document.getElementById("views").style.setProperty("--rows", most);
  document.getElementById("terminal-text").replaceChildren(...rows.map(({ id, row }) =>
    rowFor(`terminal-${id}`, ...row.map(([kind, text]) => span(kind ? `k-${kind}` : "", text)))));

  const ours = message(s);
  const ci = [
    { ...PROMPT, id: "run", parts: [["", `Run ${DEPLOY}`]], at: "12:04:28" },
    { ...BEFORE[0], at: "12:04:29" }, { ...BEFORE[1], at: "12:04:31" },
    { id: "gap-start", parts: [], at: "12:05:02" },
    ...ours.map((line) => ({ ...line, at: "12:05:02" })),
    { id: "exit", parts: [["", "Process completed with exit code 1"]], at: "12:05:02" },
  ];
  document.getElementById("ci-text").replaceChildren(...ci.map((line, i) =>
    rowFor(`ci-${line.id}`, span("n", i + 1), span("t", line.at), span("x", line.parts.map((p) => p[1]).join("")))));

  const printed = rows.length - 5;
  document.getElementById("terminal-size").textContent = `${printed} lines of error`;
  document.getElementById("ci-size").textContent = `${ours.length} lines of error`;
}

document.body.addEventListener("input", (event) => { if (event.target.closest?.("#message")) draw(); });
document.addEventListener("lf-page-interface", draw);
draw();
