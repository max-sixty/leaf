/* Shows the recorded run for the version and the failure chosen in the listing. The
 * playground keeps both choices in its own attributes; this reads them and draws. The
 * markup holds the run the page opens on, so the page reads whole before this runs, and
 * RUNS holds the others. */
import { RUNS } from "/page/payment-retry-runs.js";

const PARTS = [
  ".retry-heading",
  ".retry-slips",
  ".retry-after tbody",
  ".retry-after .retry-log",
];
const PLACES = ["The customer’s app", "idempotency_keys", "payments", "Card processor"];

// The parts as the markup has them, kept to draw again when the reader comes back.
let opening;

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

// One run's drawing, an element for each of PARTS holding what that part shows.
function drawing(stop, run) {
  const twice = run.charges.length > 1;
  const heading = make(
    "p",
    "",
    twice ? "The card is charged twice" : "The card is charged once",
    make("small", "", `${failure(stop)}.`),
  );
  const rows = PLACES.map((place, row) => {
    const isTable = row === 1 || row === 2;
    const head = make("th", "", isTable ? make("code", "", place) : place);
    head.scope = "row";
    const second = twice && run.retry[row].includes("ch_2");
    return make(
      "tr",
      "",
      head,
      make("td", "", run.first[row]),
      make("td", second ? "second" : "", run.retry[row]),
    );
  });
  const log = run.log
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
    });
  return [
    heading,
    make("div", "", ...run.charges.map(slip)),
    make("tbody", "", ...rows),
    make("ol", "", ...log),
  ];
}

function draw() {
  const runs = document.getElementById("retry-runs");
  const setting = (name) => runs.getAttribute(`data-lf-playground-field-${name}`);
  const version = setting("version");
  if (!version) return;
  const stop = setting(`stop-${version}`);
  const run = RUNS[version][stop];

  const parts = PARTS.map((part) => runs.querySelector(part));
  opening ??= parts.map((part) => part.cloneNode(true));
  const next = run ? drawing(stop, run) : opening;
  parts.forEach((part, n) => {
    // A part that two failures share stays as it is drawn.
    if (part.innerHTML === next[n].innerHTML) return;
    part.replaceChildren(...next[n].cloneNode(true).childNodes);
    if (!part.classList.contains("changed")) part.classList.add("changed");
  });
}

const choices = new MutationObserver(draw);

// Leaf sends this once it has drawn the page, and again after each revision.
document.addEventListener("lf-page-interface", () => {
  // A revision may change the opening run, so read it again from the new markup.
  opening = undefined;
  choices.disconnect();
  const runs = document.getElementById("retry-runs");
  if (!runs) return;
  choices.observe(runs, { attributes: true });
  draw();
});
