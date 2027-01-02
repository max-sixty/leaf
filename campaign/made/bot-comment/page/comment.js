// Draws the bot's comment from the playground's settings.
const host = () => document.getElementById("bot-comment");
const field = (name) => host().getAttribute(`data-lf-playground-field-${name}`);

const FAILED = [
  { id: "quebec", name: "Checkout taxes shipping to Quebec", at: "checkout/shipping-tax.spec.ts:88",
    why: "No tax rate was found for “Quebec”", hit: "src/tax/rate.ts:34" },
  { id: "total", name: "Order total includes shipping tax", at: "checkout/order-total.spec.ts:41",
    why: "No tax rate was found for “Quebec”", hit: "src/tax/rate.ts:34" },
  { id: "receipt", name: "Receipt email shows the tax line", at: "emails/receipt.spec.ts:27",
    why: "The line should read “Shipping tax” and reads “Tax”", hit: null },
];
const RETRIED = [
  { id: "search", name: "Search suggests as you type", at: "catalog/search.spec.ts:64", why: "Timed out after 5 s" },
  { id: "ledger", name: "Refund posts to the ledger", at: "refunds/ledger.spec.ts:19", why: "Connection reset" },
];
const SUITES = [["checkout", 412, 2, "2m 38s"], ["emails", 96, 1, "41s"], ["catalog", 538, 0, "1m 52s"], ["refunds", 238, 0, "1m 30s"]];
const ERRORS = `checkout/shipping-tax.spec.ts:88
  RateNotFound: no tax rate for "Quebec"
    at taxRate (src/tax/rate.ts:34)
    at shippingTax (src/tax/shipping.ts:12)

checkout/order-total.spec.ts:41
  RateNotFound: no tax rate for "Quebec"
    at taxRate (src/tax/rate.ts:34)
    at orderTotal (src/checkout/total.ts:57)

emails/receipt.spec.ts:27
  Expected: "Shipping tax"
  Received: "Tax"`;

const code = (s) => `<code>${s}</code>`;
const table = (id, heads, rows) =>
  `<table id="${id}"><thead><tr>${heads.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows
    .map(([key, ...cells]) => `<tr id="${id}-${key}">${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
const list = (id, rows) => `<ul id="${id}">${rows.map(([key, s]) => `<li id="${id}-${key}">${s}</li>`).join("")}</ul>`;

const OPENING = {
  count: "3 of 1,284 tests failed",
  merge: `Not ready to merge: 3 tests that pass on ${code("main")} fail here`,
  fix: `Look at ${code("src/tax/rate.ts:34")} first: this pull request changed it, and 2 of the 3 failures stop there`,
  author: `<span class="mention">@mira-okafor</span>, 3 tests that pass on ${code("main")} fail on your branch`,
};

function parts(length, asTable) {
  const long = length === "long";
  const all = [];
  all.push({ key: "failures", title: "3 failing tests", html:
    asTable
      ? table("failures", ["Test", ...(length === "short" ? [] : ["Why it failed"]), ...(long ? ["Changed line it hit"] : [])],
          FAILED.map((t) => [t.id, length === "short" ? t.name : `${t.name}<br>${code(t.at)}`,
            ...(length === "short" ? [] : [t.why]), ...(long ? [t.hit ? code(t.hit) : "None"] : [])]))
      : length === "short"
        ? `<p id="failures">${FAILED[0].name}, ${FAILED[1].name} and ${FAILED[2].name} failed.</p>`
        : list("failures", FAILED.map((t) => [t.id,
            `<b>${t.name}</b> failed at ${code(t.at)}. ${t.why}.${long ? (t.hit ? ` It stopped at ${code(t.hit)}, which this pull request changed.` : " Its error points at no line this pull request changed.") : ""}`])) });
  if (length === "short") return all;
  all.push({ key: "errors", title: "Error output", html: `<pre id="errors">${ERRORS}</pre>` });
  all.push({ key: "retries", title: "2 tests passed on retry", html:
    asTable
      ? table("retries", ["Test", "First try"], RETRIED.map((t) => [t.id, `${t.name}<br>${code(t.at)}`, t.why]))
      : list("retries", RETRIED.map((t) => [t.id, `<b>${t.name}</b> at ${code(t.at)} failed once, then passed. First try: ${t.why.toLowerCase()}.`])) });
  if (long) all.push({ key: "suites", title: "Results by suite", html:
    asTable
      ? table("suites", ["Suite", "Tests", "Failed", "Time"], SUITES.map(([n, ...rest]) => [n, n, ...rest]))
      : `<p id="suites">Two of the 412 checkout tests failed, in 2m 38s, and one of the 96 emails tests, in 41s. All 538 catalog tests passed in 1m 52s, and all 238 refunds tests in 1m 30s.</p>` });
  return all;
}

const words = (html) => {
  const box = document.createElement("template");
  box.innerHTML = html.replace(/<(br|\/(p|li|td|th|h3|pre|summary))>/g, " $&");
  return box.content.textContent.trim().split(/\s+/).filter(Boolean).length;
};

let drawn = "";
function draw() {
  const length = field("length"), opening = field("opening");
  if (!length || !opening) return;
  const body = document.getElementById("bot-body");
  const all = parts(length, field("format") === "table");
  let shown = "", hidden = 0, html = "";
  const add = (s) => { html += s; shown += s; };

  add(`<h3 class="opening" id="opening-line">${OPENING[opening]}</h3>`);
  add(`<p id="run-line">${opening === "count" ? "The other 1,281 passed" : "3 of 1,284 tests failed"} on ${code("a41f9c2")} in 6m 41s. <span class="link">See the full run</span></p>`);
  for (const p of all) {
    if (field(`fold-${p.key}`) === "true") {
      const summary = `<summary>${p.title}</summary>`;
      html += `<details id="part-${p.key}">${summary}${p.html}</details>`;
      shown += summary;
      hidden += words(p.html);
    } else {
      // The opening already introduces the failures; the other parts need a heading.
      add((p.key === "failures" ? "" : `<h3 id="title-${p.key}">${p.title}</h3>`) + p.html);
    }
  }
  if (html !== drawn || !body.firstChild) {
    // Keep open what the reader opened in the preview.
    const open = [...body.querySelectorAll("details[open]")].map((d) => d.id);
    body.innerHTML = drawn = html;
    for (const id of open) document.getElementById(id)?.setAttribute("open", "");
  }
  document.getElementById("preview-size").textContent =
    `The bot’s comment: ${words(shown)} words showing, ${hidden ? `${hidden} folded away` : "none folded away"}`;
}

// A part the chosen length leaves out can't be folded.
function limitFolds() {
  const form = host().querySelector("form");
  const length = form.querySelector("[name=length]:checked").value;
  const has = { failures: true, errors: length !== "short", retries: length !== "short", suites: length === "long" };
  for (const [key, on] of Object.entries(has)) form.querySelector(`[name="fold-${key}"]`).disabled = !on;
  document.getElementById("folds-note").textContent =
    length === "short" ? "A short comment holds only the failing tests." : length === "medium" ? "Only a long comment has results by suite." : "";
}

const observer = new MutationObserver(() => { limitFolds(); draw(); });
document.addEventListener("lf-page-interface", () => {
  observer.observe(host(), { attributes: true });
  limitFolds();
  draw();
});
