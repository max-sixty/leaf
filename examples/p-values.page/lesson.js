const TOSSES = 20;
const COINS = Array.from({ length: TOSSES + 1 }, (_, heads) => heads);

/* The coins of the run the page opens on, 9 of them heads. */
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
const count = (n) => n.toLocaleString("en-GB");

/* How many runs landed on each number of heads, and the coins of the latest run. */
let tally;
let last;
function clear() {
  tally = COINS.map(() => 0);
  last = null;
}
function record(run) {
  last = run;
  tally[headsIn(run)] += 1;
}
clear();
record(FIRST);

/* Toss one more run, or enough to bring the count to the next whole thousand. */
function toss(runs) {
  for (let run = sum(tally) % runs; run < runs; run++)
    record(Array.from({ length: TOSSES }, () => Math.random() < 0.5));
}

function histogram(yours, isExtreme) {
  const width = Math.max(260, $("chart").clientWidth);
  const [height, top, base] = [250, 24, 212];
  const slot = width / COINS.length;
  const tallest = Math.max(5, ...tally) * 1.05;
  const middle = (heads) => (heads + 0.5) * slot;
  const label = (x, y, words, more = "") =>
    `<text x="${x}" y="${y}" text-anchor="middle" ${more}>${words}</text>`;

  const columns = COINS.map((heads) => {
    const left = heads * slot;
    const tall = tally[heads] && Math.max(1, (tally[heads] / tallest) * (base - top));
    const side = isExtreme(heads) ? "extreme" : "ordinary";
    return `<g class="${side}"><title>${heads} heads: ${count(tally[heads])} of ${count(sum(tally))}</title>
      <rect class="ground" x="${left}" y="${top}" width="${slot + 0.5}" height="${base - top}"/>
      <rect class="bar" x="${left + 1}" y="${base - tall}" width="${slot - 2}" height="${tall}"/>
      ${heads % 2 === 0 || slot > 26 ? label(middle(heads), base + 16, heads) : ""}</g>`;
  });
  const anchor = yours > 16 ? "end" : yours < 4 ? "start" : "middle";
  return `<svg viewBox="0 0 ${width} ${height}" height="${height}" role="img"
      aria-label="Heads in each of ${count(sum(tally))} runs of 20 tosses. Runs with 0 to 20 heads: ${tally.join(", ")}.">
    ${columns.join("")}
    <line class="axis" x1="0" x2="${width}" y1="${base}" y2="${base}"/>
    ${label(width / 2, height - 4, "heads in 20 tosses of a fair coin")}
    <line class="yours" x1="${middle(yours)}" x2="${middle(yours)}" y1="${top - 6}" y2="${base}"/>
    <text class="yours" x="${middle(yours)}" y="12" text-anchor="${anchor}">your coin: ${yours}</text>
  </svg>`;
}

function drawLab() {
  const yours = Number($("heads").value);
  const away = Math.abs(yours - 10);
  const twoTailed = $("two").checked;
  const isExtreme = (heads) =>
    twoTailed ? Math.abs(heads - 10) >= away : heads >= yours;
  const p = sum(chance.filter((_, heads) => isExtreme(heads)));
  const landed = sum(tally.filter((_, heads) => isExtreme(heads)));
  const runs = sum(tally);

  $("k").textContent = yours;
  $("chart").innerHTML = histogram(yours, isExtreme);
  $("coins").innerHTML = last
    ? `Last run: ${last.map((head) => `<i class="${head ? "head" : "tail"}">${head ? "H" : "T"}</i>`).join("")} ${headsIn(last)} heads`
    : "No runs yet.";

  const range = !twoTailed
    ? `${yours} or more heads`
    : away === 0
      ? "any number of heads"
      : `${10 - away} or fewer, or ${10 + away} or more, heads`;
  const often =
    p > 0.9995
      ? "every time"
      : p < 0.001
        ? "less than 0.1% of the time"
        : `${(p * 100).toFixed(1)}% of the time`;
  $("pval").textContent = p < 0.001 ? "p < 0.001" : `p = ${p.toFixed(3)}`;
  $("say").innerHTML =
    `<strong>If the coin were fair</strong>, a result this extreme (${range}) would happen ${often}. ` +
    (runs < 100
      ? "Toss a fair coin 1,000 times and see how many runs land in the shaded part."
      : `In your ${count(runs)} runs it happened ${count(landed)} times (${((landed / runs) * 100).toFixed(1)}%).`);
}

/* Say under each statement whether the answer given is right. The playground keeps the
   answers in its own attributes, across a reload too. */
function markQuiz() {
  for (const claim of document.querySelectorAll("#quiz .claim")) {
    const { name } = claim.querySelector("input");
    const answer = $("quiz").getAttribute(`data-lf-playground-field-${name}`);
    const { truth } = claim.dataset;
    const why = claim.querySelector(".why");
    why.hidden = answer !== "true" && answer !== "false";
    why.dataset.right = answer === truth;
    why.querySelector("strong").textContent =
      answer === truth ? "Right." : `Not quite: this is ${truth}.`;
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

const resized = new ResizeObserver(drawLab);
const answered = new MutationObserver(markQuiz);
document.addEventListener("lf-page-interface", () => {
  resized.disconnect();
  resized.observe($("chart"));
  answered.observe($("quiz"), { attributes: true });
  drawLab();
  markQuiz();
});
