/* Shows the recorded run for the version and the failure chosen in the listing. The
 * playground keeps both choices in its own attributes; this reads them and draws. */
import { RUNS } from "/page/payment-retry-runs.js";

const PLACES = ["The customer’s app", "idempotency_keys", "payments", "Card processor"];

const make = (tag, className, ...children) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.append(...children);
  return element;
};

function failure(stop) {
  if (stop === "late") return "The processor’s reply came too late";
  if (stop === "lost") return "The reply never reached the app";
  if (stop.startsWith("commit")) return "The server stopped just before the commit";
  return `The server stopped just before line ${stop}`;
}

function slip([id, at], index) {
  const facts = make("dl", "");
  for (const [name, value] of [
    ["order", "1042"],
    ["charge", id],
    ["at", `${at} s`],
  ])
    facts.append(make("dt", "", name), make("dd", "", value));
  return make(
    "div",
    index ? "retry-slip copy" : "retry-slip",
    make("span", "", index ? "Second charge" : "Charge"),
    make("strong", "", "$84.00"),
    facts,
  );
}

function draw() {
  const runs = document.getElementById("retry-runs");
  const setting = (name) => runs?.getAttribute(`data-lf-playground-field-${name}`);
  const version = setting("version");
  const stop = setting(`stop-${version}`);
  const run = RUNS[version]?.[stop];
  if (!run) return;

  const twice = run.charges.length > 1;
  runs
    .querySelector(".retry-heading")
    .replaceChildren(
      twice ? "The card is charged twice" : "The card is charged once",
      make("small", "", `${failure(stop)}, and the app retried.`),
    );
  runs.querySelector(".retry-slips").replaceChildren(...run.charges.map(slip));

  runs.querySelector(".retry-after tbody").replaceChildren(
    ...PLACES.map((place, row) => {
      const head = make("th", "", row === 1 || row === 2 ? make("code", "", place) : place);
      head.scope = "row";
      const second = twice && run.retry[row].includes("ch_2");
      return make(
        "tr",
        "",
        head,
        make("td", "", run.first[row]),
        make("td", second ? "second" : "", run.retry[row]),
      );
    }),
  );
  runs.querySelector(".retry-after .retry-log").replaceChildren(
    ...run.log
      .trim()
      .split("\n")
      .map((line) => {
        const [, at, who, text] = /^(\S+) (\S+) (.*)$/.exec(line);
        return make(
          "li",
          text.startsWith("charge ch_2") ? "copy" : "",
          make("span", "", at),
          make("span", "", who),
          make("span", "", text),
        );
      }),
  );
}

const choices = new MutationObserver(draw);

// Leaf sends this once it has drawn the page, and again after each revision.
document.addEventListener("lf-page-interface", () => {
  choices.disconnect();
  const runs = document.getElementById("retry-runs");
  if (!runs) return;
  choices.observe(runs, { attributes: true });
  draw();
});
