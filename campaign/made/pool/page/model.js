const LAST = { adult: 7, child: 4, card: 58, family: 390, offpeak: 0 };
const SOLD = { adult: 41000, child: 23000, card: 310, family: 480 };
const OFF_SHARE = 1 / 3;
const LAST_COSTS = 512000;
const REACTIONS = [["same", 0], ["some", -0.3], ["many", -0.6]];

const $ = (id) => document.getElementById(id);
const whole = (n) => "$" + Math.round(n).toLocaleString("en-US");
const price = (n) => "$" + n.toFixed(2);
const signed = (n) => (Math.round(n) === 0 ? "same" : (n > 0 ? "+" : "−") + whole(Math.abs(n)));

function year(p, elasticity) {
  const kept = (now, was) => Math.max(0, 1 + elasticity * (now / was - 1));
  const out = { swims: 0, peakSingles: 0 };
  for (const who of ["adult", "child"]) {
    const off = Math.max(0, p[who] - p.offpeak);
    const peakN = SOLD[who] * (1 - OFF_SHARE) * kept(p[who], LAST[who]);
    const offN = SOLD[who] * OFF_SHARE * kept(off, LAST[who]);
    out[who] = peakN * p[who] + offN * off;
    out.swims += peakN + offN;
    out.peakSingles += peakN;
  }
  const cards = SOLD.card * kept(p.card, LAST.card);
  out.card = cards * p.card;
  out.swims += cards * 10;
  out.family = SOLD.family * kept(p.family, LAST.family) * p.family;
  out.total = out.adult + out.child + out.card + out.family;
  return out;
}

function draw() {
  const host = $("prices");
  const read = (name) => Number(host.getAttribute("data-lf-playground-field-" + name));
  const p = Object.fromEntries(Object.keys(LAST).map((k) => [k, read(k)]));
  const costs = read("costs");

  const shown = { adult: price(p.adult), child: price(p.child), card: whole(p.card), family: whole(p.family), offpeak: p.offpeak ? price(p.offpeak) : "none" };
  for (const [name, text] of Object.entries(shown)) {
    const output = host.querySelector(`output[for="${name}"]`);
    if (output.textContent !== text) output.textContent = text;
  }

  const off = (v) => price(Math.max(0, v - p.offpeak));
  $("board-rows").innerHTML = `
    <tr id="board-adult"><th>Adult swim</th><td>${price(p.adult)}</td><td>${off(p.adult)}</td></tr>
    <tr id="board-child"><th>Child swim</th><td>${price(p.child)}</td><td>${off(p.child)}</td></tr>
    <tr id="board-card"><th>10-swim card</th><td colspan="2">${whole(p.card)}</td></tr>
    <tr id="board-family"><th>Family, one year</th><td colspan="2">${whole(p.family)}</td></tr>`;
  const perSwim = p.card / 10;
  $("board-note").textContent =
    perSwim >= p.adult ? `A card swim costs ${price(perSwim)}, no cheaper than a single. Nobody would buy the card.`
    : perSwim >= p.adult - p.offpeak ? `A card swim costs ${price(perSwim)}, no cheaper than an off-peak single (${off(p.adult)}).`
    : `A card swim costs ${price(perSwim)}.`;

  const last = year(LAST, 0);
  const runs = REACTIONS.map(([, e]) => year(p, e));
  const count = (n) => Math.round(n).toLocaleString("en-US");
  const money = (n) => (n < 0 ? "−" : "") + whole(Math.abs(n));
  const lastLeft = last.total - LAST_COSTS;
  const row = (id, label, run, cost, change) =>
    `<tr id="year-${id}"><th>${label}</th><td>${whole(run.total)}</td><td class="left">${money(run.total - cost)}<small>${change}</small></td><td>${count(run.swims)}</td></tr>`;
  $("year-rows").innerHTML =
    row("last", "Last season", last, LAST_COSTS, "") +
    runs.map((run, i) => row(REACTIONS[i][0], ["Change nothing", "Some react", "Many react"][i], run, costs, signed(run.total - costs - lastLeft))).join("");

  $("ticket-rows").innerHTML = [["adult", "Adult swims"], ["child", "Child swims"], ["card", "10-swim cards"], ["family", "Family years"]]
    .map(([key, label]) => `<tr id="ticket-${key}"><th>${label}</th><td>${whole(last[key])}</td><td>${whole(runs[1][key])}</td></tr>`)
    .join("");

  $("shift-note").textContent = p.offpeak
    ? `If 1 in 10 peak swimmers also moved to off-peak, take another ${whole(0.1 * runs[0].peakSingles * p.offpeak)} off.`
    : "";

  const perVisit = (q, discount) =>
    2 * (Math.min(Math.max(0, q.adult - discount), q.card / 10) + Math.max(0, q.child - discount));
  const ways = [
    ["peak", "Pay each visit, peak", (q, v) => v * perVisit(q, 0)],
    ["offpeak", "Pay each visit, off-peak", (q, v) => v * perVisit(q, q.offpeak)],
    ["member", "Family year", (q) => q.family],
  ];
  const visits = [12, 24, 48];
  const best = visits.map((v) => Math.min(...ways.map(([, , cost]) => cost(p, v))));
  $("family-rows").innerHTML = ways
    .map(([id, label, cost]) => `<tr id="family-${id}"><th>${label}</th>${visits
      .map((v, i) => {
        const now = cost(p, v);
        const cheapest = Math.abs(now - best[i]) < 0.005;
        return `<td class="${cheapest ? "best" : ""}">${cheapest ? "✓ " : ""}${whole(now)}<small>${signed(now - cost(LAST, v))}</small></td>`;
      })
      .join("")}</tr>`)
    .join("");
  const from = (q) => Math.floor(q.family / perVisit(q, 0)) + 1;
  $("family-note").textContent = `✓ cheapest; small figures are the change from last season. Adults use a card when it beats a single. At peak, a family year pays off from visit ${from(p)} (last season: ${from(LAST)}).`;
}

const observer = new MutationObserver(draw);
document.addEventListener("lf-page-interface", () => {
  observer.observe($("prices"), { attributes: true });
  draw();
});
