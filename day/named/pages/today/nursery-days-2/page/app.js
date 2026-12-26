const DAYS = [3, 4, 5];
const NUMBERS = ["pay3", "pay4", "pay5", "fee", "feeweeks", "travel", "workweeks", "need", "rise"];
const last = {}; // the last usable value of each number, kept while a field is blank or out of range
const $ = (id) => document.getElementById(id);
const gbp = (n) => {
  const r = Math.round(n);
  return (r < 0 ? "−£" : "£") + Math.abs(r).toLocaleString("en-GB");
};
const pence = (n) => "£" + n.toFixed(2);
const put = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };
const then = (a, b) => gbp(a) === gbp(b) ? gbp(a) : `${gbp(a)}, then ${gbp(b)} from September`;

function read(form) {
  const v = {}, bad = [];
  for (const name of NUMBERS) {
    const el = form.elements[name];
    const ok = el.value !== "" && el.validity.valid;
    if (ok) last[name] = Number(el.value);
    else {
      last[name] ??= Number(el.defaultValue);
      bad.push([el, last[name]]);
    }
    el.setAttribute("aria-invalid", String(!ok));
    v[name] = last[name];
  }
  v.mum = form.elements.mum.checked;
  v.days = Number(form.elements.days.value) || 3;
  return { v, bad };
}

// One month's figures. `after` is from 1 September.
function month(v, days, mum, after) {
  const paid = days - (mum ? 1 : 0);
  const pay = v["pay" + days];
  const nursery = paid * v.fee * (after ? 1 + v.rise / 100 : 1) * v.feeweeks / 12;
  const travel = days * v.travel * v.workweeks / 12;
  return { paid, pay, nursery, travel, left: pay - nursery - travel };
}

function verdict(v, mum) {
  const all = DAYS.map((d) => ({ d, a: month(v, d, mum, false).left, b: month(v, d, mum, true).left }));
  const ok = all.find((o) => o.a >= v.need && o.b >= v.need);
  if (ok) return [`${ok.d} days is enough`, `It leaves ${then(ok.a, ok.b)}. You need ${gbp(v.need)}.`];
  const early = all.find((o) => o.a >= v.need);
  if (early) return [`${early.d} days is enough until September`, `It leaves ${gbp(early.a)}, then ${gbp(early.b)}, which is ${gbp(v.need - early.b)} short.`];
  const best = all.reduce((x, y) => (y.b > x.b ? y : x));
  return ["none of them is enough", `Even the best, ${best.d} days, leaves ${then(best.a, best.b)}. You need ${gbp(v.need)}.`];
}

function rows(id, list) {
  $(id).innerHTML = list.map(([key, head, a, b]) =>
    `<tr id="${id}-${key}"><th scope="row">${head}</th><td>${a}</td><td>${b}</td></tr>`).join("");
}

function draw() {
  const form = document.querySelector("#pay-tool form");
  if (!form) return;
  const { v, bad } = read(form);

  put("bad", bad.length ? `${bad.map(([el, n]) => `${el.labels[0].firstChild.textContent.trim()} needs a valid number, so I’m still using ${n}`).join(". ")}.` : "");
  put("rise-out", `${v.rise}%`);

  // The answer, with and without Mum whatever the switch says
  const [on, onWhy] = verdict(v, true), [off, offWhy] = verdict(v, false);
  put("v-mum", `With your mum’s day, ${on}`); put("v-mum-why", onWhy);
  put("v-alone", `Without it, ${off}`); put("v-alone-why", offWhy);

  const extra = (d) => {
    const g = (after) => month(v, d, false, after), h = (after) => month(v, d - 1, false, after);
    return { pay: g(0).pay - h(0).pay, nursery: g(0).nursery - h(0).nursery, nurseryB: g(1).nursery - h(1).nursery,
      travel: g(0).travel - h(0).travel, a: g(0).left - h(0).left, b: g(1).left - h(1).left };
  };
  const four = extra(4), five = extra(5);
  put("v-fifth", five.a >= 0 ? `The 5th day is worth ${gbp(five.a)} a month` : `The 5th day costs you ${gbp(-five.a)} a month`);
  const sept = gbp(five.a) === gbp(five.b) ? "" : five.b >= 0 ? ` From September it’s ${gbp(five.b)}.` : ` From September it costs you ${gbp(-five.b)}.`;
  put("v-fifth-why", `It pays ${gbp(five.pay)} more, but nursery takes ${gbp(five.nursery)} and travel ${gbp(five.travel)}.${sept}`);

  // Three options on one scale
  put("days-mum", v.mum ? "with your mum’s day" : "without your mum’s day");
  const every = DAYS.flatMap((d) => [true, false].flatMap((m) => [false, true].map((t) => month(v, d, m, t).left)));
  const top = Math.max(v.need, ...every, 1) * 1.02;
  $("days").style.setProperty("--need", v.need / top);
  put("axis-need", `${gbp(v.need)} for bills`);
  for (const d of DAYS) {
    $("bars-" + d).innerHTML = [["Mar–Aug", false], ["From Sep", true]].map(([name, after]) => {
      const left = month(v, d, v.mum, after).left, gap = left - v.need;
      const says = Math.round(gap) === 0 ? "just enough" : gap > 0 ? `${gbp(gap)} over` : `${gbp(-gap)} short`;
      return `<span class="bar ${gap < 0 ? "short" : "over"}${after ? " after" : ""}"><span class="when">${name}</span><span class="track"><i style="inline-size:${Math.max(0, left / top) * 100}%"></i></span><strong>${gbp(left)}</strong><span class="gap">${says}</span></span>`;
    }).join("");
  }

  // The picked option, line by line
  const a = month(v, v.days, v.mum, false), b = month(v, v.days, v.mum, true);
  put("breakdown-title", `${v.days} days, ${v.mum ? "with" : "without"} your mum’s day`);
  rows("breakdown-rows", [
    ["pay", "Take-home pay", gbp(a.pay), gbp(b.pay)],
    ["nursery", `Nursery, ${a.paid} days a week`, gbp(-a.nursery), gbp(-b.nursery)],
    ["travel", `Travel, ${v.days} days a week`, gbp(-a.travel), gbp(-b.travel)],
    ["left", "Left", gbp(a.left), gbp(b.left)],
  ]);
  rows("extra-rows", [
    ["pay", "Extra pay", gbp(four.pay), gbp(five.pay)],
    ["nursery", "Extra nursery", gbp(-four.nursery), gbp(-five.nursery)],
    ["travel", "Extra travel", gbp(-four.travel), gbp(-five.travel)],
    ["keep", "You keep", gbp(four.a), gbp(five.a)],
    ["sept", "You keep, from September", gbp(four.b), gbp(five.b)],
  ]);
  put("extra-note", v.workweeks > 0 && five.a > 0 ? `The 5th day comes to about ${gbp(five.a * 12 / v.workweeks)} for each extra day you go in.` : "");

  // Where the 5th day stops paying
  const limit = v.feeweeks > 0 ? (five.pay - five.travel) * 12 / v.feeweeks : 0;
  const pct = v.fee > 0 ? (limit / v.fee - 1) * 100 : Infinity;
  put("rise-hint", pct < 0 ? "Last year was 6%. The 5th day already costs more than it pays."
    : pct > 100 ? "Last year was 6%." : `Last year was 6%. Above about ${pct.toFixed(1)}%, the 5th day costs more than it pays.`);
  put("check-limit", limit > 0 ? `The 5th day stops being worth it if it costs more than ${pence(limit)}.` : "");

  // Mum stops
  const L = (d, m, t) => month(v, d, m, t).left - v.need;
  const d = v.days, s0 = -L(d, false, false), s1 = -L(d, false, true), spare = L(d, true, false);
  const f0 = -L(5, false, false), f1 = -L(5, false, true);
  const shortBy = (x, y) => gbp(x) === gbp(y) ? `${gbp(x)} a month short` : `${gbp(x)} a month short, or ${gbp(y)} from September`;
  let first;
  if (s1 <= 0) first = `On ${d} days you’d still have enough, with ${gbp(v.need - s1)} left.`;
  else if (s0 <= 0) first = `On ${d} days you’d manage until September, then be ${gbp(s1)} a month short.`;
  else first = `On ${d} days you’d be ${shortBy(s0, s1)}.`;
  if (s1 > 0 && d !== 5) first += f1 <= 0 ? " Going up to 5 days would cover it."
    : f0 <= 0 ? ` Going up to 5 days would cover it until September, then leave you ${gbp(f1)} short.`
    : ` Going up to 5 days wouldn’t fix it: you’d still be ${shortBy(f0, f1)}.`;
  put("stop-short", first);
  let second = "";
  if (s1 > 0 && spare > 0) {
    const pot = spare * 6, n = Math.floor(pot / s1);
    second = `While she’s helping, you’d have ${gbp(spare)} a month to spare. If you put that by from March to August you’d have ${gbp(pot)}, `
      + (n < 1 ? "which wouldn’t cover one month without her from September." : `enough for ${n} ${n === 1 ? "month" : "months"} without her from September. If she stops sooner, you’d have saved less.`);
  }
  put("stop-spare", second);
}

document.body.addEventListener("input", (e) => { if (e.target.closest?.("#pay-tool")) draw(); });
document.body.addEventListener("reset", (e) => { if (e.target.closest?.("#pay-tool")) setTimeout(draw); });
document.addEventListener("lf-page-interface", draw);
draw();
