const $ = (id) => document.getElementById(id);
const IDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], JESS = 1, ALI = 5, MARCUS = 7, OFFER = 5000;
const START = { nights: [4, 4, 2, 3, 4, 2, 1], tub: [1, 1, 0, 0, 1, 1, 1] };
const sum = (a) => a.reduce((x, y) => x + y, 0);
const pence = (id) => Math.max(0, Math.round((parseFloat($(id).value) || 0) * 100));
const nightsOf = (i) => Math.min(4, Math.max(0, Math.round(+$("nights" + i).value || 0)));

// Share whole pence by weight, so every column adds up to exactly what was paid.
function share(total, weights) {
  const w = sum(weights);
  if (!w) return weights.map(() => 0);
  const out = weights.map((x) => Math.floor((total * x) / w));
  let left = total - sum(out);
  const order = weights.map((x, i) => [((total * x) % w), i]).filter(([, i]) => weights[i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; left > 0; k++, left--) out[order[k][1]]++;
  return out;
}
function work(nights, tub, c) {
  const all = sum(nights);
  const food = c.shop ?? c.food * all;
  const parts = {
    cabin: share(c.cabin, nights),
    cleaning: share(c.cleaning, nights.map((n) => +(n > 0))),
    food: share(food, nights),
    tub: share(c.hottub, nights.map((n, i) => +(n > 0 && tub[i]))),
  };
  const total = nights.map((_, i) => parts.cabin[i] + parts.cleaning[i] + parts.food[i] + parts.tub[i]);
  const pays = total.map((t, i) => (i === ALI - 1 ? t - sum(parts.tub) : t));
  pays[JESS - 1] = 0;
  pays[JESS - 1] = -sum(pays); // what comes back to Jess
  return { nights, parts, total, pays, all };
}
const pad = (a) => IDS.map((_, i) => +a[i] || 0);
const plan = work(pad(START.nights), pad(START.tub), { cabin: 112000, cleaning: 8400, hottub: 15000, food: 900 });

const money = (p, full) => (p < 0 ? "−" : "") + "£" + (Math.abs(p) / 100).toLocaleString("en-GB",
  full || p % 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {});
const nightsWord = (n) => n + (n === 1 ? " night" : " nights");
const nameOf = (i) => $("p" + i).dataset.name || $("name" + i).value.trim() || "New person";
const cell = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
let now;

function draw() {
  const c = { cabin: pence("cabin"), cleaning: pence("cleaning"), hottub: pence("hottub"), food: pence("food"),
    shop: $("shop").value === "" ? null : pence("shop") };
  const nights = IDS.map(nightsOf), tub = IDS.map((i) => $("tub" + i).checked);
  const r = (now = work(nights, tub, c));
  r.guess = c.shop === null;
  const full = [...r.pays, ...r.total].some((p) => p % 100);
  const m = (p) => money(p, full);

  const short = r.total[MARCUS - 1] - OFFER;
  for (const i of IDS) {
    const k = i - 1, n = nights[k], extra = i > 7;
    const row = $("p" + i);
    row.hidden = extra && !n && !$("name" + i).value;
    row.classList.toggle("out", !n);
    const [less, more] = row.querySelectorAll(".bump");
    less.setAttribute("aria-disabled", n <= 0);
    more.setAttribute("aria-disabled", n >= 4);
    const pay = r.pays[k], note = $("note" + i);
    $("amt" + i).textContent = m(Math.abs(pay));
    let text = "";
    if (i === JESS) text = pay > 0 ? "you pay out" : "comes back to you";
    else if (!n) text = pay < 0 ? "not coming, you pay them" : "not coming";
    else if (pay < 0) text = "you pay them";
    else if (i === ALI && sum(r.parts.tub)) text = `after ${money(sum(r.parts.tub))} for the tub`;
    if (i <= 7 && pay !== plan.pays[k]) text += (text ? ", " : "") + "was " + money(Math.abs(plan.pays[k]));
    if (i === MARCUS && n && short > 0) {
      const a = Object.assign(cell("a", `£50 is ${money(short)} short`), { href: "#marcus" });
      note.replaceChildren(a);
    } else note.textContent = text;
  }

  const perNight = r.all ? c.cabin / r.all : 0;
  const tubbers = tub.filter((t, k) => t && nights[k]).length, coming = nights.filter(Boolean).length;
  const status = $("status");
  const lost = c.hottub && !tubbers;
  status.classList.toggle("warn", !r.all || !!lost);
  status.textContent = !r.all ? "Nobody’s down for any nights, so nothing is being split."
    : lost ? `Nobody’s ticked for the hot tub, so its ${money(c.hottub)} isn’t being split.`
    : `The cabin is ${money(Math.round(perNight))} a night each, over ${nightsWord(r.all)} between ${coming}.` +
      (Math.round(perNight) !== 5600 ? " It was £56." : " If someone drops a night, this goes up for everyone.");

  $("rate-cabin").textContent = `By nights: ${money(Math.round(perNight))} a night`;
  $("rate-cleaning").textContent = `Same for all ${coming}: ${money(Math.round(coming ? c.cleaning / coming : 0))} each`;
  $("rate-hottub").textContent = tubbers ? `${tubbers} ${tubbers === 1 ? "person" : "people"}: ${money(Math.round(c.hottub / tubbers))} each` : "Nobody’s ticked";
  $("rate-food").textContent = r.guess ? `Your guess: ${money(c.food * r.all)} in all` : "Not used, you’ve put in the real total";
  $("rate-shop").textContent = r.guess ? "Fill in after the shop to replace the guess"
    : `By nights: ${money(Math.round(r.all ? c.shop / r.all : 0))} a night each`;

  const k = MARCUS - 1, p = r.parts, share_ = r.total[k];
  if (!nights[k]) $("marcus-text").textContent = "Marcus is on 0 nights, so there’s nothing to pay.";
  else {
    const bits = [`cabin ${money(p.cabin[k])}`, `cleaning ${money(p.cleaning[k])}`, `food ${money(p.food[k])}`];
    if (p.tub[k]) bits.push(`hot tub ${money(p.tub[k])}`);
    const verdict = short > 500 ? `No, it’s ${money(short)} short.` : short >= -500 ? "Yes, near enough." : `It’s ${money(-short)} too much.`;
    const dry = share_ - p.tub[k];
    $("marcus-text").replaceChildren(cell("strong", verdict),
      ` ${nightsWord(nights[k])} comes to ${money(share_)}: ${bits.join(", ")}.` +
      (p.tub[k] && dry > OFFER ? ` Even without the hot tub it would be ${money(dry)}.` : "") +
      (short > 500 ? " If you take £50, you cover the rest." : ""));
  }

  const cols = [p.cabin, p.cleaning, p.food, p.tub, r.total];
  $("sums-body").replaceChildren(...IDS.filter((i) => nights[i - 1]).map((i) => {
    const tr = document.createElement("tr");
    tr.id = "sum" + i;
    const th = cell("th", nameOf(i)); th.scope = "row";
    tr.append(th, ...cols.map((col) => cell("td", col[i - 1] ? m(col[i - 1]).replace("£", "") : "–")));
    return tr;
  }));
  const foot = document.createElement("tr"), th = cell("th", "All");
  th.scope = "row";
  foot.append(th, ...cols.map((col) => cell("td", m(sum(col)).replace("£", ""))));
  $("sums-foot").replaceChildren(foot);
}

function message() {
  const lines = IDS.filter((i) => i !== JESS && (now.nights[i - 1] || now.pays[i - 1])).map((i) => {
    const pay = now.pays[i - 1], n = now.nights[i - 1];
    const tub = i === ALI && sum(now.parts.tub) ? `, ${money(sum(now.parts.tub))} hot tub already taken off` : "";
    return pay < 0 ? `${nameOf(i)}: Jess pays you ${money(-pay)} (${nightsWord(n)}${tub})` : `${nameOf(i)}: ${money(pay)} (${nightsWord(n)}${tub})`;
  });
  return ["Cabin 12–16 Feb, what to pay Jess:", ...lines, ...(now.guess ? ["Food is a guess until the shop’s done."] : [])].join("\n");
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  // Phones on plain http have no clipboard API.
  const t = Object.assign(document.createElement("textarea"), { value: text, readOnly: true });
  t.style.cssText = "position:fixed;top:0;left:0;opacity:0;font-size:16px";
  $("people").append(t); t.select(); t.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand("copy"); } catch {}
  t.remove();
  return ok;
}
const set = (el, v) => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); };

let timer;
document.body.addEventListener("click", async (e) => {
  const b = e.target.closest?.("#split button");
  if (!b) return;
  if (b.matches(".bump")) {
    const i = +b.closest(".person").id.slice(1), n = nightsOf(i) + +b.dataset.by;
    if (n >= 0 && n <= 4) set($("nights" + i), n);
  } else if (b.id === "add") {
    const i = IDS.find((x) => $("p" + x).hidden);
    if (!i) { $("status").textContent = "That’s all the spare places. Put someone new in a place that’s on 0 nights."; return; }
    set($("nights" + i), 4);
    $("name" + i).focus();
  } else if (b.id === "copy") {
    const ok = await copy(message());
    b.textContent = ok ? "Copied" : "Couldn’t copy";
    b.focus({ preventScroll: true });
    clearTimeout(timer);
    timer = setTimeout(() => (b.textContent = "Copy for the group chat"), 2000);
  }
});
document.body.addEventListener("input", (e) => { if (e.target.closest?.("#split")) draw(); });
document.body.addEventListener("reset", (e) => { if (e.target.closest?.("#split")) setTimeout(draw); });
document.addEventListener("lf-page-interface", draw);
draw();
