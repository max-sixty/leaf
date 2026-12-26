const $ = id => document.getElementById(id);
const DAYS = [3, 4, 5];
const NUMBERS = ["nursery", "nweeks", "travel", "wweeks", "need", "pay3", "pay4", "pay5"];
const gbp = n => { const r = Math.round(n); return (r < 0 ? "−£" : "£") + Math.abs(r).toLocaleString("en-GB"); };
const pct = n => String(+n.toFixed(1)) + "%";

function read() {
  const f = $("sums").elements, v = { bad: [] };
  for (const n of NUMBERS) {
    const el = f[n], ok = el.value !== "" && el.validity.valid;
    v[n] = Number(ok ? el.value : el.defaultValue);
    if (!ok) v.bad.push(`“${el.closest("label").firstElementChild.textContent}” needs ${el.max ? `a number from 0 to ${el.max}` : "a number, 0 or more"}. Using ${v[n]} until then.`);
  }
  v.rise = Number(f.rise.value);
  v.mum = f.mum.value === "on";
  v.days = Number(f.days.value);
  return v;
}

function sums(v) {
  const perDay = [v.nursery * v.nweeks / 12, v.nursery * (1 + v.rise / 100) * v.nweeks / 12];
  const travelDay = v.travel * v.wweeks / 12;
  // period: 0 = March to August, 1 = from September
  const month = (days, mum, period) => {
    const booked = days - (mum ? 1 : 0), pay = v["pay" + days];
    const nursery = booked * perDay[period], travel = days * travelDay;
    return { booked, pay, nursery, travel, left: pay - nursery - travel };
  };
  // whole pounds, so the page never says "£500, £0 short"
  const over = (days, mum, period) => Math.round(month(days, mum, period).left) - Math.round(v.need);
  const fewest = (mum, period) => DAYS.find(d => over(d, mum, period) >= 0);
  return { perDay, travelDay, month, over, fewest };
}

function verdict(v, s, mum) {
  const who = mum ? "while your mum helps" : "without your mum";
  const a = s.fewest(mum, 0), b = s.fewest(mum, 1), need = gbp(v.need);
  if (!a && !b) return `${mum ? "Even" : "And"} ${who}, none of them leaves ${need}`.replace("And without", "Without");
  if (a === b) return `${a} days is enough ${who}`;
  if (!a) return `Nothing is enough ${who} until September, then ${b} days is`;
  return `${a} days is enough ${who} until September, then ${b ? `it takes ${b}` : "nothing is"}`;
}
function verdictOther(v, s) {
  const mum = !v.mum;
  let t = verdict(v, s, mum) + ".";
  if (!s.fewest(mum, 0) && !s.fewest(mum, 1)) {
    const best = DAYS.reduce((x, d) => s.over(d, mum, 0) > s.over(x, mum, 0) ? d : x);
    t += ` ${best} days comes closest, ${gbp(-s.over(best, mum, 0))} a month short (${gbp(-s.over(best, mum, 1))} from September).`;
  }
  return t;
}
const amount = o => o >= 0 ? `<em>${gbp(o)} over</em>` : `<em class="short">${gbp(-o)} short</em>`;
const tr = (id, name, a, b, cls = "") => `<tr id="${id}" class="${cls}"><th scope="row">${name}</th><td>${a}</td><td>${b}</td></tr>`;
const minus = n => Math.round(n) === 0 ? "£0" : "−" + gbp(n);

function draw() {
  if (!$("sums")) return;
  const v = read(), s = sums(v), need = gbp(v.need), d = v.days;
  $("verdict").textContent = verdict(v, s, v.mum) + ".";
  $("verdict-other").textContent = verdictOther(v, s);
  $("rise-shown").textContent = pct(v.rise);
  $("rise").setAttribute("aria-valuetext", pct(v.rise));
  $("rise-effect").textContent = `Last year was 6%. ${pct(v.rise)} makes it £${(v.nursery * (1 + v.rise / 100)).toFixed(2)} a day.`;
  $("problem").textContent = v.bad.join(" ");

  const all = DAYS.flatMap(x => [0, 1].map(p => s.month(x, v.mum, p).left));
  const top = Math.max(v.need, ...all, 1) * 1.08;
  $("plot").style.setProperty("--need", v.need / top * 100 + "%");
  $("need-label").textContent = `You need ${need}`;
  for (const x of DAYS) {
    let bars = "", vals = "";
    for (const p of [0, 1]) {
      const left = s.month(x, v.mum, p).left, o = s.over(x, v.mum, p), key = `${x}-${p ? "from-sept" : "to-aug"}`;
      bars += `<span id="bar-${key}" class="bar ${p ? "sep" : "now"}${o < 0 ? " under" : ""}" style="width:${Math.max(0, left / top * 100)}%"></span>`;
      vals += `<span id="left-${key}"><b>${gbp(left)}</b>${amount(o)}</span>`;
    }
    $("bars-" + x).innerHTML = bars;
    $("vals-" + x).innerHTML = vals;
  }

  const [m, n] = [0, 1].map(p => s.month(d, v.mum, p));
  $("breakdown-title").textContent = `How ${d} days adds up, ${v.mum ? "with" : "without"} your mum`;
  const [o1, o2] = [0, 1].map(p => s.over(d, v.mum, p));
  $("breakdown-rows").innerHTML =
    tr("sum-pay", "Take-home pay", gbp(m.pay), gbp(n.pay)) +
    tr("sum-nursery", `Nursery, ${m.booked} days a week`, minus(m.nursery), minus(n.nursery)) +
    tr("sum-travel", `Getting to work, ${d} days a week`, minus(m.travel), minus(n.travel)) +
    tr("sum-left", "Left for bills", gbp(m.left), gbp(n.left), "total") +
    tr("sum-need", `Against the ${need} you need`, amount(o1), amount(o2), "vs");
  $("mini").textContent = `${d} days leaves ${gbp(m.left)}, then ${gbp(n.left)} from Sept`;

  const extra = v.pay5 - v.pay4, w = s.perDay.map(c => extra - c - s.travelDay);
  $("fifth-title").textContent = Math.round(w[0]) > 0 ? `The 5th day is worth ${gbp(w[0])} a month` : Math.round(w[0]) < 0 ? `The 5th day costs you ${gbp(-w[0])} a month` : "The 5th day is worth nothing";
  $("fifth-rows").innerHTML =
    tr("fifth-pay", "Extra take-home pay", gbp(extra), gbp(extra)) +
    tr("fifth-nursery", "One more nursery day a week", minus(s.perDay[0]), minus(s.perDay[1])) +
    tr("fifth-travel", "One more trip to work a week", minus(s.travelDay), minus(s.travelDay)) +
    tr("fifth-left", "What you keep", gbp(w[0]), gbp(w[1]), "total");
  const worth = n => Math.round(n) < 0 ? `costs you ${gbp(-n)} a month` : `is worth only ${gbp(n)} a month`;
  $("verdict-fifth").textContent = `The 5th day ${Math.round(w[0]) > 100 ? worth(w[0]).replace("only ", "") : worth(w[0])} after nursery and travel, ${w[0] < 0 === w[1] < 0 ? `and ${gbp(Math.abs(w[1]))} from September` : `then costs you ${gbp(-w[1])} a month from September`}.`;
  let note = "";
  if (w[0] > 0 && v.wweeks > 0) {
    note = `That’s about ${gbp(w[0] * 12 / v.wweeks)} for each extra day at work${v.rise ? `, and ${gbp(w[1] * 12 / v.wweeks)} from September` : ""}. `;
    if (s.perDay[0] > 0) note += `If fees rise by more than about ${pct((w[0] / s.perDay[0]) * 100)}, the 5th day costs you money. `;
  }
  const two = [0, 1].map(p => s.month(5, v.mum, p).left - s.month(3, v.mum, p).left);
  note += `Going from 3 days to 5 changes what’s left by ${gbp(two[0])} a month, then ${gbp(two[1])} from September, for two fewer days a week with Rafi. Your mum’s day makes no difference to these figures.`;
  $("fifth-note").textContent = note;

  const off = [0, 1].map(p => s.over(d, false, p)), on = s.over(d, true, 0);
  const say = o => o >= 0 ? `${gbp(o)} above what you need` : `${gbp(-o)} short`;
  $("stop-gap").textContent = `Paying nursery for her day too, ${d} days would leave ${gbp(s.month(d, false, 0).left)} a month (${say(off[0])}), or ${gbp(s.month(d, false, 1).left)} from September (${say(off[1])}).`;
  const five = [0, 1].map(p => s.over(5, false, p));
  $("stop-five").textContent = d === 5 ? "" : five[0] < 0
    ? `Choosing 5 days wouldn’t protect you from that. It would still be ${gbp(-five[0])} short${five[1] < 0 ? `, or ${gbp(-five[1])} from September` : ""}.`
    : five[1] < 0 ? `5 days would keep you above ${need} until September, then be ${gbp(-five[1])} short.`
    : `5 days would keep you above ${need} all year.`;
  const pot = Math.max(0, on) * 6, months = off[1] < 0 ? Math.floor(pot / -off[1]) : 0;
  $("stop-save").textContent = off[1] >= 0 ? "You’d still have enough without saving anything."
    : pot === 0 ? "There’d be nothing spare to save up beforehand, even while she’s helping."
    : `What would help is saving the ${gbp(on)} a month you’d have over ${need} while she’s helping. From March to August that makes ${gbp(pot)}, enough to cover ${months ? `${months} full month${months > 1 ? "s" : ""}` : "less than a month"} without her from September. If she stops sooner, you’d have saved less.`;
}

draw();
document.addEventListener("lf-page-interface", draw);
document.body.addEventListener("input", e => { if (e.target.closest?.("#sums")) draw(); });
document.body.addEventListener("reset", () => setTimeout(draw));
