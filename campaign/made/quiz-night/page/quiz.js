// The quiz itself: eight invented teams, the answers they get right, and the scoring rules.
export const QUESTIONS = 10;
export const HALF = 4; // places that count as the top half
export const NIGHTS = 1000;
export const PLAIN = { rounds: 6, points: 1, last: 1, joker: false, bonus: 0 };

// The last round is always general knowledge, which suits nobody in particular.
// A shorter quiz drops rounds from the end of this list.
const SUBJECTS = [
  "Film & TV", "Sport", "History", "Music", "Food & drink",
  "Science", "Geography", "Books", "Local",
];
const FINAL = SUBJECTS.length;
const slot = (round, rules) => (round === rules.rounds - 1 ? FINAL : round);
export const subject = (round, rules) => SUBJECTS[slot(round, rules)] ?? "General knowledge";

// base: chance of getting any one question right. On its best and worst subjects that moves by SWING.
const SWING = 0.14;
export const TEAMS = [
  { id: "suspects", name: "The Usual Suspects", who: "Your regulars, good at everything", base: 0.82 },
  { id: "agatha", name: "Agatha Quiztie", who: "Book club, strong on history", base: 0.69, best: 2, worst: 1 },
  { id: "rascals", name: "Quizzy Rascals", who: "Primary school teachers, strong on music", base: 0.67, best: 3, worst: 4 },
  { id: "tequila", name: "Tequila Mockingbird", who: "Film buffs", base: 0.63, best: 0, worst: 2 },
  { id: "offside", name: "Offside Trap", who: "Five-a-side team, strong on sport", base: 0.59, best: 1, worst: 3 },
  { id: "vinyl", name: "Vinyl Countdown", who: "Record shop staff", base: 0.57, best: 3, worst: 1 },
  { id: "barflies", name: "The Barflies", who: "Whoever was at the bar, strong on food", base: 0.52, best: 4, worst: 2 },
  { id: "crisps", name: "Here for the Crisps", who: "First-timers, fine on film", base: 0.45, best: 0, worst: 3 },
];

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const chance = (team, subjectIndex) =>
  team.base + (subjectIndex === team.best ? SWING : subjectIndex === team.worst ? -SWING : 0);

// Right answers per team per round. They depend only on the night, never on the rules,
// so changing a rule rescores the same evening.
const answered = new Map();
function answers(night) {
  if (!answered.has(night)) {
    const random = seeded(night * 7919);
    const right = [...SUBJECTS, "final"].map((_, r) =>
      TEAMS.map((team) => {
        let n = 0;
        for (let q = 0; q < QUESTIONS; q++) if (random() < chance(team, r)) n++;
        return n;
      }),
    );
    answered.set(night, { right, tiebreak: TEAMS.map(() => random()), whim: TEAMS.map(() => random()) });
  }
  return answered.get(night);
}

// Half the time a team plays its joker on its best subject, otherwise on a round it fancies.
// The joker is not allowed in the last round.
const jokerRound = (team, rules, whim) => {
  const open = rules.rounds - 1;
  if (whim < 0.5 && team.best < open) return team.best;
  return Math.floor(((whim * 2) % 1) * open);
};

// Standing 1 is the lead; teams on the same total share the higher place.
const places = (totals) => totals.map((t) => 1 + totals.filter((u) => u > t).length);

export function play(night, rules) {
  const { right, tiebreak, whim } = answers(night);
  const totals = TEAMS.map(() => 0);
  const correct = TEAMS.map(() => 0);
  const rounds = [];
  for (let r = 0; r < rules.rounds; r++) {
    const before = places(totals);
    const worth = rules.points * (r === rules.rounds - 1 ? rules.last : 1);
    const cells = TEAMS.map((team, i) => {
      const joker = rules.joker && jokerRound(team, rules, whim[i]) === r;
      const bonus = r > 0 && before[i] > HALF ? rules.bonus : 0;
      const scored = right[slot(r, rules)][i] * worth * (joker ? 2 : 1);
      correct[i] += right[slot(r, rules)][i];
      totals[i] += scored + bonus;
      return { right: right[slot(r, rules)][i], joker, bonus, scored, points: scored + bonus };
    });
    rounds.push({ cells, totals: [...totals], places: places(totals) });
  }
  const order = TEAMS.map((_, i) => i).sort((a, b) => totals[b] - totals[a] || tiebreak[b] - tiebreak[a]);
  const winner = order[0];
  return { rounds, totals, correct, order, winner, tied: totals.filter((t) => t === totals[winner]).length > 1 };
}

const remembered = new Map();
export function season(rules) {
  const key = JSON.stringify(rules);
  if (remembered.has(key)) return remembered.get(key);
  const wins = TEAMS.map(() => 0);
  let held = 0, late = 0, robbed = 0;
  for (let night = 1; night <= NIGHTS; night++) {
    const n = play(night, rules);
    wins[n.winner]++;
    // A tie for the lead is no lead: the night is still open.
    const leads = (r) => n.rounds[r].places[n.winner] === 1 && n.rounds[r].places.filter((p) => p === 1).length === 1;
    if (leads(2)) held++;
    if (!leads(rules.rounds - 2)) late++;
    if (n.correct[n.winner] < Math.max(...n.correct)) robbed++;
  }
  const result = { wins, held, late, robbed };
  remembered.set(key, result);
  return result;
}
