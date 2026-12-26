const $ = (id) => document.getElementById(id);
const NUMBERS = ["pay3","pay4","pay5","fee","feeweeks","fare","workweeks","bills"];
const lastGood = {};

const money = (n) => (Math.round(n) < 0 ? "−" : "") + "£" + Math.abs(Math.round(n)).toLocaleString("en-GB");
const exact = (n) => "£" + n.toFixed(2);
const plain = (n) => String(+n.toFixed(2));

function read() {
  const v = { mum: $("mum").checked, rise: +$("rise").value,
    days: +document.querySelector('#compare input[name="days"]:checked').value };
  let bad = false;
  for (const id of NUMBERS) {
    const f = $(id);
    if (f.validity.valid) lastGood[id] = f.valueAsNumber;
    else { bad = true; lastGood[id] ??= +f.defaultValue; }
    v[id] = lastGood[id];
  }
  v.bad = bad;
  return v;
}

/* One month's sums. later = from 1 September. */
function month(v, days, mum, later) {
  const nurseryDays = days - (mum ? 1 : 0);
  const pay = v["pay" + days];
  const nursery = nurseryDays * v.fee * (later ? 1 + v.rise / 100 : 1) * v.feeweeks / 12;
  const travel = days * v.fare * v.workweeks / 12;
  return { nurseryDays, pay, nursery, travel, left: pay - nursery - travel };
}

function draw() {
  if (!$("sums")) return;
  const v = read();
  const left = (d, mum, later) => month(v, d, mum, later).left;
  const gap = (d, mum, later) => Math.round(left(d, mum, later)) - Math.round(v.bills);
  const says = (g) => money(Math.abs(g)) + (g < 0 ? " short" : " spare");
  const over = (g) => money(Math.abs(g)) + (g < 0 ? " short" : " over");
  const bills = money(v.bills);

  const fewest = (mum, later) => [3, 4, 5].find((d) => gap(d, mum, later) >= 0);
  const enough = (mum) => {
    const a = fewest(mum, false), b = fewest(mum, true);
    if (a === b) return a ? `${a} days is enough` : `none of them leaves ${bills}, not even 5 days`;
    if (!a) return `none of them leaves ${bills} until September, then ${b} days is enough`;
    return `${a} days is enough until September, then ${b ? `you’d need ${b}` : `none of them leaves ${bills}`}`;
  };
  $("verdict").textContent = enough(true) === enough(false)
    ? `With or without your mum helping, ${enough(true)}.`
    : `With your mum helping, ${enough(true)}. Without her, ${enough(false)}.`;

  /* Mum takes one day off both sides, so the 5th day is worth the same with or without her. */
  const step = (later) => left(5, true, later) - left(4, true, later);
  const perDay = (later) => step(later) * 12 / v.workweeks;
  const s0 = step(false), s1 = step(true), two = left(5, true, false) - left(3, true, false);
  const word = (n) => money(Math.abs(n)) + (Math.round(n) < 0 ? " a month worse off" : " a month better off");
  $("worth").textContent =
    `A 5th day leaves you ${word(s0)} than 4 days` + (Math.round(s0) > 0 ? `, about ${money(perDay(false))} for each extra day at work` : "") +
    `. From September, with a ${v.rise}% rise, it’s ${word(s1).replace(" a month", "")}. Before then, 5 days leaves you ${word(two)} than 3. Your mum’s help doesn’t change this.`;

  $("rise-out").textContent = v.rise + "%";

  /* Scale covers both mum settings, so the bars move and the ruler stays put. */
  const all = [v.bills];
  for (const d of [3, 4, 5]) for (const m of [true, false]) for (const l of [true, false]) all.push(left(d, m, l));
  const top = Math.max(100, ...all) * 1.08;
  const pct = (n) => Math.max(0, Math.min(100, n / top * 100)) + "%";
  $("compare").style.setProperty("--at", pct(v.bills));
  $("axis-label").textContent = `${bills} for bills`;
  for (const d of [3, 4, 5]) {
    const bar = (later) => {
      const g = gap(d, v.mum, later), l = left(d, v.mum, later), k = later ? "sep" : "now";
      return `<span class="bar" id="bar-${d}-${k}" title="${d} days, ${later ? "from September" : "March to August"}"><span class="track"><span class="fill ${k}" style="width:${pct(l)}"></span></span><span class="val"><b>${money(l)}</b><span class="${g < 0 ? "bad" : "good"}">${says(g)}</span></span></span>`;
    };
    $("plot-" + d).innerHTML = bar(false) + bar(true) + '<span class="limit"></span>';
  }

  const now = month(v, v.days, v.mum, false), sep = month(v, v.days, v.mum, true);
  const row = (id, name, sub, a, b, cls = "") =>
    `<tr id="${id}" class="${cls}"><th scope="row">${name}${sub ? `<small>${sub}</small>` : ""}</th><td>${a}</td><td>${b}</td></tr>`;
  $("chosen-title").textContent = `The sums for ${v.days} days, ${v.mum ? "with" : "without"} your mum`;
  $("chosen-body").innerHTML =
    row("sum-pay", "Take-home pay", "", money(now.pay), money(sep.pay)) +
    row("sum-nursery", "Nursery", `${now.nurseryDays} days × ${exact(v.fee)} × ${plain(v.feeweeks)} weeks ÷ 12`, money(-now.nursery), money(-sep.nursery)) +
    row("sum-travel", "Travel", `${v.days} days × ${exact(v.fare)} × ${plain(v.workweeks)} weeks ÷ 12`, money(-now.travel), money(-sep.travel)) +
    row("sum-left", "Left for you", "", money(now.left), money(sep.left), "total");

  const more = (k, later) => month(v, 5, true, later)[k] - month(v, 4, true, later)[k];
  $("fifth-body").innerHTML =
    row("fifth-pay", "Extra pay", "", money(more("pay", false)), money(more("pay", true))) +
    row("fifth-nursery", "Extra nursery", "", money(-more("nursery", false)), money(-more("nursery", true))) +
    row("fifth-travel", "Extra travel", "", money(-more("travel", false)), money(-more("travel", true))) +
    row("fifth-left", "What you keep", "", money(s0), money(s1), "total");
  const dayFee = v.fee * v.feeweeks / 12;
  const breakEven = dayFee > 0 ? (s0 / dayFee) * 100 : null;
  $("fifth-note").textContent = s0 <= 0 ? "The 5th day already costs more than it brings in."
    : breakEven === null ? "" : `If nursery went up by more than ${breakEven.toFixed(1)}%, the 5th day would cost you money.`;

  const d = v.days, a = gap(d, false, false), b = gap(d, false, true);
  let t = `On ${d} days you’d be ${over(a)} each month until August and ${over(b)} from September, against the ${bills} you need.`;
  if (d !== 5) t += ` On 5 days you’d be ${over(gap(5, false, false))}, then ${over(gap(5, false, true))}.`;
  if (gap(d, true, false) > 0 && a < 0) {
    const m = gap(d, true, false), n = gap(d, true, true);
    t += ` In months she does help, ${d} days leaves ${money(m)} over your bills` + (n >= 0 ? ` (${money(n)} from September)` : "") + `, which you could save towards the gap.`;
  }
  $("without-mum-text").textContent = t;

  $("rate-limit").textContent = s0 > 0 && v.feeweeks > 0
    ? `If the 5th day costs more than ${exact(v.fee + s0 * 12 / v.feeweeks)}, not ${exact(v.fee)}, working it loses you money.` : "";
  $("field-error").textContent = v.bad ? "One of the numbers is blank or out of range, so the sums still use the last one that worked." : "";
}

document.body.addEventListener("input", (e) => { if (e.target.closest("#sums")) draw(); });
document.body.addEventListener("reset", (e) => { if (e.target.id === "sums") setTimeout(draw); });
document.addEventListener("lf-page-interface", draw);
draw();
