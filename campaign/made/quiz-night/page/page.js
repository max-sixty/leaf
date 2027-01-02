import { TEAMS, NIGHTS, PLAIN, play, season, subject } from "./quiz.js";

const $ = (id) => document.getElementById(id);
const field = (name) => $("quiz-rules").getAttribute(`data-lf-playground-field-${name}`);
const per100 = (n) => (n > 0 && n < NIGHTS / 200 ? "<1" : String(Math.round((n * 100) / NIGHTS)));
const points = (n) => `${n} point${n === 1 ? "" : "s"}`;
const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const Words = (n) => WORDS[n][0].toUpperCase() + WORDS[n].slice(1);
const ordinal = (n) => n + (["th", "st", "nd", "rd"][n] ?? "th");

const readRules = () => ({
  rounds: Number(field("rounds")),
  points: Number(field("question-points")),
  last: Number(field("last-round")),
  joker: field("joker") === "true",
  bonus: Number(field("bottom-half-bonus")),
});

function drawOdds(rules) {
  const now = season(rules);
  const was = season(PLAIN);
  const rows = [
    ["regulars", "won by The Usual Suspects, your regulars", now.wins[0], was.wins[0]],
    ["round-three", "won by whoever led after round three", now.held, was.held],
    ["last-round", "turned around in the last round", now.late, was.late],
    ["unfair", "won without the most right answers", now.robbed, was.robbed],
  ];
  $("odds-list").innerHTML = rows
    .map(([id, label, a, b]) => `<div id="odds-${id}"><dt>${label}</dt><dd class="now">${per100(a)}</dd><dd class="was">Plain quiz: ${per100(b)}</dd></div>`)
    .join("");
}

const soleLeader = (round, i) => round.places[i] === 1 && round.places.filter((p) => p === 1).length === 1;

function story(night, rules, game) {
  const { winner, order, totals, rounds } = game;
  const gap = totals[winner] - totals[order[1]];
  let from = rounds.length;
  while (from > 0 && soleLeader(rounds[from - 1], winner)) from--;
  const lead = game.tied
    ? `They finished level with ${TEAMS[order[1]].name} on ${points(totals[winner])} and won the tie-break.`
    : `They finished ${gap} ahead of ${TEAMS[order[1]].name}, ` +
      (from === 0 ? "and led from the first round to the last."
        : from === rounds.length - 1 ? "after taking the lead in the last round."
        : `and took the lead for good in round ${WORDS[from + 1]}.`);
  const plain = play(night, PLAIN).winner;
  const same = JSON.stringify(rules) === JSON.stringify(PLAIN);
  const contrast = same ? "" : plain === winner
    ? " They win this night under the plain quiz too."
    : ` Under the plain quiz, ${TEAMS[plain].name} win this night.`;
  return lead + contrast;
}

function drawRace(game) {
  const box = $("race");
  const width = box.clientWidth;
  if (!width) return;
  const height = 300, top = 12, bottom = 26, left = 30;
  const right = width < 500 ? 148 : 190;
  const n = game.rounds.length;
  const behind = game.rounds.map((r) => r.totals.map((t) => Math.max(...r.totals) - t));
  const deepest = Math.max(1, ...behind.flat());
  const step = [1, 2, 5, 10, 20, 50, 100].find((s) => deepest / s <= 6);
  const x = (r) => left + ((width - left - right) * r) / (n - 1);
  const y = (b) => top + ((height - top - bottom) * b) / deepest;

  let grid = "";
  for (let b = 0; b <= deepest; b += step)
    grid += `<line class="grid" x1="${left}" x2="${x(n - 1)}" y1="${y(b)}" y2="${y(b)}"/><text class="tick" x="${left - 10}" y="${y(b) + 4}" text-anchor="end">${b}</text>`;
  for (let r = 0; r < n; r++)
    grid += `<text class="tick" x="${x(r)}" y="${height - 4}" text-anchor="middle">${r === 0 && width >= 500 ? "Round 1" : r + 1}</text>`;

  // Names sit at their line's end, pushed apart to one text line each.
  const gap = 17, labels = [];
  for (const i of game.order) labels.push({ i, at: Math.max(y(behind[n - 1][i]), (labels.at(-1)?.at ?? -gap) + gap) });
  let limit = height - bottom;
  for (const label of [...labels].reverse()) { label.at = Math.min(label.at, limit); limit = label.at - gap; }
  const at = Object.fromEntries(labels.map((l) => [l.i, l.at]));

  // Regulars and the winner are drawn last, on top.
  const drawn = [...game.order].filter((i) => i !== 0 && i !== game.winner).concat(game.winner === 0 ? [0] : [0, game.winner]);
  const lines = drawn.map((i) => {
    const t = TEAMS[i];
    const path = behind.map((b, r) => `${r ? "L" : "M"}${x(r)} ${y(b[i])}`).join("");
    const dots = behind.map((b, r) =>
      `<circle class="dot" id="race-${t.id}-${r + 1}" cx="${x(r)}" cy="${y(b[i])}" r="4.5"><title>${t.name}, round ${r + 1}: ${points(game.rounds[r].totals[i])}, ${b[i] ? `${b[i]} behind` : "in the lead"}</title></circle>`).join("");
    const end = y(behind[n - 1][i]);
    return `<g id="race-${t.id}" class="${i === 0 ? "suspects" : ""} ${i === game.winner ? "winner" : ""}"><path class="line" d="${path}"/>${dots}<path class="leader-line" fill="none" d="M${x(n - 1) + 6} ${end}L${x(n - 1) + 18} ${at[i]}"/><text x="${x(n - 1) + 22}" y="${at[i] + 4}">${t.name}</text></g>`;
  }).join("");
  box.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Points behind the leader after each round, for all eight teams. The scoreboard below has the numbers.">${grid}${lines}</svg>`;
}

function drawScores(rules, game) {
  const { wins } = season(rules);
  $("score-head").innerHTML = `<tr><th class="n">Place</th><th>Team</th>${game.rounds.map((_, r) =>
    `<th class="n" id="round-${r + 1}" title="${subject(r, rules)}">R${r + 1}</th>`).join("")}<th class="n">Total</th><th class="n odds">Wins in<br>100 nights</th></tr>`;
  $("score-body").innerHTML = game.order.map((i, place) => {
    const t = TEAMS[i];
    const cells = game.rounds.map(({ cells }) => {
      const c = cells[i];
      const scored = c.joker ? `<span class="joker" title="Joker played: ${c.scored / 2} doubled">${c.scored}</span>` : c.scored;
      return `<td class="n">${scored}<span class="bonus">${c.bonus ? `+${c.bonus}` : ""}</span></td>`;
    }).join("");
    const shared = place > 0 && game.totals[i] === game.totals[game.winner] ? 2 : game.rounds.at(-1).places[i];
    return `<tr id="score-${t.id}" class="${i === 0 ? "suspects" : ""}"><td class="n">${ordinal(shared)}</td><td class="team">${t.name}</td>${cells}<td class="n total">${game.totals[i]}</td><td class="n odds">${per100(wins[i])}</td></tr>`;
  }).join("");
  $("score-key").textContent = [
    `Rounds in order: ${game.rounds.map((_, r) => subject(r, rules)).join(", ")}.`,
    rules.joker ? "A filled box is a joker round, already doubled." : "",
    rules.bonus ? `+${rules.bonus} is the bonus for starting that round in fifth or lower.` : "",
  ].filter(Boolean).join(" ");
}

function drawSheet(rules) {
  const times = { 2: "double", 3: "triple" }[rules.last];
  const lines = [
    `${Words(rules.rounds)} rounds of ten questions. Each right answer scores ${points(rules.points)}.`,
    times && `The last round counts ${times}: ${points(rules.points * rules.last)} for each right answer.`,
    rules.joker && "Each table has one joker. Hand it in before a round starts and your score for that round is doubled. You can’t play it in the last round. We’ll read out the subjects before round one.",
    rules.bonus && `From round two, every table in the bottom half when a round starts gets ${points(rules.bonus)} extra. A table level with one in the top half isn’t in the bottom half. With an odd number of tables, the middle one is in the top half.`,
    rules.bonus && rules.joker && "The joker doesn’t double the bonus.",
    "The highest total wins. If tables are level for first, the nearest answer to one number question decides it.",
  ].filter(Boolean);
  $("rules-text").innerHTML = `<strong>Quiz night rules</strong>\n<ol>${lines.map((l, i) => `<li id="rule-${i + 1}">${l}</li>`).join("\n")}</ol>`;
}

function draw() {
  const rules = readRules();
  const night = Number(field("night"));
  if (!rules.rounds || !night) return;
  const game = play(night, rules);
  drawOdds(rules);
  $("night-title").textContent = `Night ${night}: ${TEAMS[game.winner].name} win`;
  $("night-story").textContent = story(night, rules, game);
  drawRace(game);
  drawScores(rules, game);
  drawSheet(rules);
  $("team-rows").innerHTML = TEAMS.map((t) =>
    `<tr id="team-${t.id}"><td>${t.name}</td><td>${t.who}</td><td class="n">${(t.base * 10).toFixed(1)}</td></tr>`).join("");
}

const watch = new MutationObserver(draw);
const resize = new ResizeObserver(draw);
document.addEventListener("lf-page-interface", () => {
  watch.observe($("quiz-rules"), { attributes: true });
  resize.observe($("results"));
  draw();
});
