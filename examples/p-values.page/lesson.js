import { setAttrIfChanged, setTextIfChanged } from "/runtime/lib/dom-diff.js";

const TOSSES = 20;
const COINS = Array.from({ length: TOSSES + 1 }, (_, heads) => heads);

/* The coin the page opens on, which its markup draws: 9 heads. */
const FIRST = [..."HTTHTHHTTTHTHTTHHTHT"].map((coin) => coin === "H");

/* The chance that a fair coin lands exactly this many heads. */
const chance = COINS.map((heads) => {
  let ways = 1;
  for (let i = 0; i < heads; i++) ways = (ways * (TOSSES - i)) / (i + 1);
  return ways / 2 ** TOSSES;
});

const $ = (id) => document.getElementById(id);
const sum = (numbers) => numbers.reduce((total, n) => total + n, 0);
const headsIn = (run) => run.filter(Boolean).length;
const keepsHtml = (node, html) => {
  if (node.innerHTML !== html) node.innerHTML = html;
};
const count = (n) => n.toLocaleString("en-GB");

/* What the page says before enough coins are tossed, as its markup words it. */
const opening = $("say").innerHTML;

/* How many coins landed on each number of heads, and the tosses of the latest one. */
let tally;
let last;
function clear() {
  tally = COINS.map(() => 0);
  last = null;
}
function record(tosses) {
  last = tosses;
  tally[headsIn(tosses)] += 1;
}
clear();
record(FIRST);

/* Toss one more coin, or enough to bring the count to the next whole thousand. */
function toss(coins) {
  for (let coin = sum(tally) % coins; coin < coins; coin++)
    record(Array.from({ length: TOSSES }, () => Math.random() < 0.5));
}

function drawLab() {
  const yours = Number($("heads").value);
  const away = Math.abs(yours - 10);
  const twoTailed = $("two").checked;
  const isExtreme = (heads) =>
    twoTailed ? Math.abs(heads - 10) >= away : heads >= yours;
  const coins = sum(tally);
  const tallest = Math.max(5, ...tally);

  setTextIfChanged($("k"), yours);
  setTextIfChanged($("yours").firstElementChild, `your coin: ${yours}`);
  $("yours").style.setProperty("--heads", yours);
  document.querySelectorAll("#chart li").forEach((column, heads) => {
    column.classList.toggle("extreme", isExtreme(heads));
    setAttrIfChanged(
      column,
      "title",
      `${heads} heads: ${count(tally[heads])} of ${count(coins)} coins`,
    );
    column.querySelector("i").style.height = `${(tally[heads] / tallest) * 100}%`;
  });
  setAttrIfChanged(
    $("chart"),
    "aria-label",
    `How many fair coins landed on each number of heads, from 0 to 20, out of ${count(coins)} tossed: ${tally.join(", ")}.`,
  );
  keepsHtml(
    $("coins"),
    last
      ? `<span>Last fair coin:</span>${last.map((head) => (head ? '<i class="head">H</i>' : "<i>T</i>")).join("")}<span>${headsIn(last)} heads</span>`
      : "No coins tossed yet.",
  );

  /* The p-value comes with enough coins to see it in, and then follows the slider. */
  if (coins < 100) {
    setTextIfChanged($("pval"), "p = ?");
    keepsHtml($("say"), opening);
    return;
  }
  const p = sum(chance.filter((_, heads) => isExtreme(heads)));
  const landed = sum(tally.filter((_, heads) => isExtreme(heads)));
  const atLeast = (heads) => (heads === TOSSES ? "20" : `${heads} or more`);
  const atMost = (heads) => (heads === 0 ? "0" : `${heads} or fewer`);
  const range =
    p === 1
      ? "any number of heads"
      : twoTailed
        ? `${atMost(10 - away)} heads, or ${atLeast(10 + away)}`
        : `${atLeast(yours)} heads`;
  const share = p < 0.001 ? "less than 0.1%" : `${Number((p * 100).toFixed(1))}%`;
  setTextIfChanged($("pval"), p < 0.001 ? "p < 0.001" : `p = ${p.toFixed(3)}`);
  keepsHtml(
    $("say"),
    `<strong>${count(landed)} of ${count(coins)} fair coins</strong> came out at least as extreme as yours: ${range}. ` +
      `Keep tossing and that share settles at ${share}, the <strong>p-value</strong>. ` +
      (p < 0.05
        ? "That’s below the usual 5% cut-off, so there’s reason to doubt that yours is fair."
        : "That’s above the usual 5% cut-off, too common in fair coins to call yours biased."),
  );
}

/* Say under each statement whether the answer given is right. The playground keeps the
   answers in its own attributes, across a reload too. */
function markQuiz() {
  for (const claim of document.querySelectorAll("#quiz .claim")) {
    const { name } = claim.querySelector("input");
    const answer = $("quiz").getAttribute(`data-lf-playground-field-${name}`);
    const { truth } = claim.dataset;
    const why = claim.querySelector(".why");
    why.toggleAttribute("hidden", answer !== "true" && answer !== "false");
    setAttrIfChanged(why, "data-right", answer === truth);
    setTextIfChanged(
      why.querySelector("strong"),
      answer === truth ? "Right." : `Not quite: this is ${truth}.`,
    );
  }
}

document.body.addEventListener("input", (event) => {
  if (event.target.closest("#lab")) drawLab();
});
document.body.addEventListener("click", (event) => {
  const button = event.target.closest("#lab button");
  if (!button) return;
  if (button.id === "clear") clear();
  else toss(Number(button.dataset.toss));
  drawLab();
});

const answered = new MutationObserver(markQuiz);
document.addEventListener("lf-page-interface", () => {
  answered.observe($("quiz"), { attributes: true });
  drawLab();
  markQuiz();
});
