import { MC, CALC, PUPILS } from "/page/data.js";

const $ = (id) => document.getElementById(id);
const GRADES = ["A", "B", "C", "D", "E"];
const BOUNDS = ["a", "b", "c", "d"];
const MAX = 40;
// Marks are counted in twelfths, so thirds and quarters stay exact.
const LOSS = { none: 0, quarter: 3, third: 4, half: 6, one: 12 };
const LOSS_WORDS = { none: "0", quarter: "¼", third: "⅓", half: "½", one: "1" };
const START = "2|none|32|26|20|14";

const pupils = PUPILS.map(([name, letters, calcs]) => {
  const choices = [...letters];
  const calc = calcs.split(" ").map((c, i) => {
    const kind = c[0];
    const [working, answer] = kind === "B" ? ["", "–"] : CALC[i][kind][+c[1]];
    return { kind, working, answer };
  });
  const count = (k) => calc.filter((c) => c.kind === k).length;
  return {
    name, id: name.toLowerCase(), choices, calc,
    right: choices.filter((c, i) => c === MC[i][2]).length,
    wrong: choices.filter((c, i) => c !== "–" && c !== MC[i][2]).length,
    full: count("R"), slips: count("S"),
  };
});

const parse = (text) => {
  const [m, g, ...b] = text.split("|");
  return { method: +m, guess: g, bounds: b.map(Number) };
};
const sectionA = (p, s) => Math.max(0, 12 * p.right - LOSS[s.guess] * p.wrong);
const total = (p, s) => sectionA(p, s) + 12 * (4 * p.full + s.method * p.slips);
const grade = (mark, bounds) => {
  const i = bounds.findIndex((b) => mark >= 12 * b);
  return i < 0 ? 4 : i;
};
const FRAC = { 0: "", 3: "¼", 4: "⅓", 6: "½", 8: "⅔", 9: "¾" };
const num = (t) => {
  const a = Math.abs(t), w = Math.floor(a / 12), f = FRAC[a % 12] ?? "";
  return w || !f ? w + f : f;
};
const signed = (t) => (t === 0 ? "0" : (t > 0 ? "+" : "−") + num(t));
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

const compare = (before, now) =>
  pupils.map((p) => {
    const m0 = total(p, before), m1 = total(p, now);
    const g0 = grade(m0, before.bounds), g1 = grade(m1, now.bounds);
    return { p, m0, m1, g0, g1, move: Math.sign(g0 - g1) };
  });

const field = (name, fallback) =>
  $("scheme").getAttribute(`data-lf-playground-field-${name}`) ?? fallback;
const current = () => ({
  method: +field("method-marks", "2"),
  guess: field("wrong-choice", "none"),
  bounds: BOUNDS.map((b) => +field(`boundary-${b}`, $(`boundary-${b}`).value)),
});
const schemeWords = (s) =>
  `${plural(s.method, "mark")} of 4 for a right method with a wrong number; ` +
  (s.guess === "none" ? "no marks lost for a wrong choice" : `${LOSS_WORDS[s.guess]} mark lost for a wrong choice`) +
  `; ${s.bounds.map((b, i) => `${GRADES[i]} from ${b}`).join(", ")}`;

const why = (r, before, now) => {
  const out = [];
  const method = 12 * r.p.slips * (now.method - before.method);
  const guess = sectionA(r.p, now) - sectionA(r.p, before);
  if (method) out.push(`method ${signed(method)}`);
  if (guess) out.push(`wrong choices ${signed(guess)}`);
  if (grade(r.m1, before.bounds) !== r.g1) out.push("boundary moved");
  return out.join(", ");
};

function drawPlot(rows, before, now) {
  const width = $("plot").clientWidth;
  const size = width > 700 ? 25 : 20;
  const at = (mark) => (mark / MAX) * width;

  const edges = [MAX, ...now.bounds, 0];
  $("bands").innerHTML =
    GRADES.map((g, i) => {
      const left = at(edges[i + 1]), w = at(edges[i]) - left;
      const n = rows.filter((r) => r.g1 === i).length;
      return `<div id="band-${g}" class="band" style="left:${left}px;width:${w}px"><b>${g}</b><span>${n}</span></div>`;
    }).join("") +
    before.bounds.map((b, i) => b === now.bounds[i] ? "" : `<div class="was" style="left:${at(b)}px"></div>`).join("");

  // Each pupil sits at their own mark, lifted clear of any neighbour.
  const placed = [];
  for (const r of [...rows].sort((a, b) => a.m1 - b.m1)) {
    const x = Math.min(width - size / 2, Math.max(size / 2, at(r.m1 / 12)));
    let level = 0;
    while (placed.some((q) => q.level === level && Math.abs(q.x - x) < size + 1)) level++;
    placed.push({ r, x, level });
  }
  const room = $("tokens").clientHeight - size;
  const step = Math.min(size + 2, room / Math.max(1, ...placed.map((q) => q.level)));
  const box = $("tokens");
  if (!box.children.length)
    box.innerHTML = pupils.map((p) => `<a id="dot-${p.id}" href="#paper" data-pupil="${p.id}" tabindex="-1">${p.name.slice(0, 2)}</a>`).join("");
  for (const { r, x, level } of placed) {
    const a = $(`dot-${r.p.id}`);
    a.className = r.move > 0 ? "up" : r.move < 0 ? "down" : "";
    a.style.width = a.style.height = `${size}px`;
    a.style.transform = `translate(${x - size / 2}px, ${-level * step}px)`;
    const words = `${r.p.name}: ${num(r.m1)} marks, ${GRADES[r.g1]}` + (r.m0 !== r.m1 || r.move ? ` (before: ${num(r.m0)}, ${GRADES[r.g0]})` : "");
    a.title = words;
    a.setAttribute("aria-label", words);
  }
  $("axis").innerHTML = [0, 10, 20, 30, 40].map((t) => `<span style="left:${at(t)}px">${t}${t === 40 ? " marks" : ""}</span>`).join("");
  $("flags").innerHTML = now.bounds.map((b, i) => `<span style="left:${at(b)}px"><b>${GRADES[i]}</b>${b}</span>`).join("");
  now.bounds.forEach((b, i) => $(`boundary-${BOUNDS[i]}`).setAttribute("aria-valuetext", `${b} of 40 marks`));
}

function moverList(rows, before, now, empty) {
  if (!rows.length) return `<p class="empty">${empty}</p>`;
  return `<table><tbody>${rows.map((r) => `<tr id="mover-${r.p.id}">
    <th scope="row"><a href="#paper" data-pupil="${r.p.id}">${r.p.name}</a></th>
    <td class="g">${GRADES[r.g0]} → ${GRADES[r.g1]}</td>
    <td class="m">${r.m0 === r.m1 ? num(r.m1) : `${num(r.m0)} → ${num(r.m1)}`}</td>
    <td class="why">${why(r, before, now)}</td></tr>`).join("")}</tbody></table>`;
}

function drawPaper(rows, before, now) {
  const r = rows.find((q) => q.p.id === field("pupil", "leah")) ?? rows[0];
  const { p } = r;
  const VERDICT = { R: "Right", S: "Right method, wrong number", W: "Wrong method", B: "Blank" };
  const got = (kind, s) => (kind === "R" ? 4 : kind === "S" ? s.method : 0);
  const blank = 16 - p.right - p.wrong;
  const lost = sectionA(p, now) - 12 * p.right;
  $("paper-body").innerHTML = `
    <p id="paper-total"><strong>${p.name}: ${num(r.m1)} of 40, grade ${GRADES[r.g1]}.</strong>
      Before: ${num(r.m0)}, grade ${GRADES[r.g0]}.</p>
    <div id="paper-choices"><h3>Multiple choice: ${num(sectionA(p, now))} of 16</h3>
      <p>${p.right} right, ${p.wrong} wrong, ${blank} blank.${lost ? ` Wrong choices lose ${num(lost)}.` : ""}</p>
      <ol class="letters">${p.choices.map((c, i) => `<li class="${c === "–" ? "" : c === MC[i][2] ? "right" : "wrong"}"><small>${i + 1}</small>${c}</li>`).join("")}</ol></div>
    <div id="paper-calcs"><h3>Calculations: ${4 * p.full + now.method * p.slips} of 24</h3>
      <table><tbody>${p.calc.map((c, i) => `<tr id="calc-${i + 1}" class="k${c.kind}">
        <td><strong>${CALC[i].name}</strong><br><span>${VERDICT[c.kind]}</span></td>
        <td class="work">${c.kind === "B" ? "No answer" : `${c.working} = <b>${c.answer}</b>`}${c.kind === "S" || c.kind === "W" ? `<br><span>Should be ${CALC[i].R[0][1]}</span>` : ""}</td>
        <td class="got">${got(c.kind, now)}<span> of 4</span></td></tr>`).join("")}</tbody></table></div>`;
}

function drawAnswers(rows) {
  $("answers-head").innerHTML = `<tr><th rowspan="2" class="who">Pupil</th><th rowspan="2">Before</th><th rowspan="2">Now</th><th colspan="16">Multiple choice</th><th colspan="6">Calculations</th></tr>
    <tr>${MC.map((_, i) => `<th>${i + 1}</th>`).join("")}${CALC.map((c) => `<th>${c.name}</th>`).join("")}</tr>`;
  $("answers-body").innerHTML =
    `<tr id="row-key" class="keyrow"><th class="who" scope="row">Right answer</th><td></td><td></td>${MC.map((q) => `<td>${q[2]}</td>`).join("")}${CALC.map((c) => `<td>${c.R[0][1]}</td>`).join("")}</tr>` +
    rows.map((r) => `<tr id="row-${r.p.id}"><th class="who" scope="row"><a href="#paper" data-pupil="${r.p.id}">${r.p.name}</a></th>
      <td class="n">${num(r.m0)} ${GRADES[r.g0]}</td><td class="n ${r.move > 0 ? "up" : r.move < 0 ? "down" : ""}">${num(r.m1)} ${GRADES[r.g1]}</td>
      ${r.p.choices.map((c, i) => `<td class="${c !== "–" && c !== MC[i][2] ? "wrong" : ""}">${c}</td>`).join("")}
      ${r.p.calc.map((c) => `<td class="${c.kind === "S" ? "slip" : c.kind === "W" ? "wrong" : ""}">${c.answer}</td>`).join("")}</tr>`).join("");
}

const names = (rows) => rows.map((r) => `${r.p.name} ${GRADES[r.g0]}→${GRADES[r.g1]}`).join(", ");

function draw() {
  const beforeText = field("before", START);
  const before = parse(beforeText), now = current();
  const rows = compare(before, now);
  const up = rows.filter((r) => r.move > 0), down = rows.filter((r) => r.move < 0);
  const n = up.length + down.length;

  $("headline").innerHTML = n
    ? `<strong>${n} of 24 change grade</strong> <span class="up">${up.length} up</span> <span class="down">${down.length} down</span>`
    : `<strong>Nobody changes grade</strong>`;

  document.querySelectorAll("#rules [data-opt]").forEach((el) => {
    const [key, value] = el.dataset.opt.split(":");
    const k = compare(before, { ...now, [key]: key === "method" ? +value : value }).filter((r) => r.move).length;
    el.textContent = plural(k, "pupil");
  });

  drawPlot(rows, before, now);

  $("counts-body").innerHTML = GRADES.map((g, i) => {
    const a = rows.filter((r) => r.g0 === i).length, b = rows.filter((r) => r.g1 === i).length;
    return `<tr id="count-${g}"><th scope="row">${g}</th><td>${a}</td><td><b>${b}</b></td><td>${b === a ? "–" : signed(12 * (b - a))}</td></tr>`;
  }).join("");
  $("ups-list").innerHTML = moverList(up, before, now, "Nobody.");
  $("downs-list").innerHTML = moverList(down, before, now, "Nobody.");

  $("before-words").innerHTML = `<strong>Before:</strong> ${schemeWords(before)}.`;
  const same = beforeText === [now.method, now.guess, ...now.bounds].join("|");
  $("pin").disabled = same;
  $("unpin").hidden = beforeText === START;
  $("summary").textContent = `${schemeWords(now)}. Compared with: ${schemeWords(before)}. ` +
    (n ? `Up: ${names(up) || "nobody"}. Down: ${names(down) || "nobody"}.` : "Nobody changes grade.");

  drawPaper(rows, before, now);
  drawAnswers(rows);
}

// Fixed content, filled once.
$("pupil").innerHTML = pupils.map((p) => `<option value="${p.id}"${p.id === "leah" ? " selected" : ""}>${p.name}</option>`).join("");
$("test-body").innerHTML =
  `<h3>Multiple choice, 1 mark each</h3><ol>${MC.map(([q, opts, k], i) => `<li id="mc-${i + 1}">${q}<br>${opts.map((o, j) => ("ABCD"[j] === k ? `<b>${"ABCD"[j]} ${o} ✓</b>` : `${"ABCD"[j]} ${o}`)).join(" &nbsp; ")}</li>`).join("")}</ol>
   <h3>Calculations, 4 marks each</h3><ol>${CALC.map((c, i) => `<li id="cq-${i + 1}">${c.q}<br>${c.R[0][0]} = <b>${c.R[0][1]}</b></li>`).join("")}</ol>`;

const set = (el, value) => {
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
};
// Keep the boundaries in order: a handle stops one mark short of its neighbour.
document.addEventListener("input", (e) => {
  const i = BOUNDS.findIndex((b) => e.target.id === `boundary-${b}`);
  if (i < 0) return;
  const hi = i ? +$(`boundary-${BOUNDS[i - 1]}`).value - 1 : MAX;
  const lo = i < 3 ? +$(`boundary-${BOUNDS[i + 1]}`).value + 1 : 1;
  e.target.value = Math.min(hi, Math.max(lo, +e.target.value));
}, true);
document.body.addEventListener("click", (e) => {
  const link = e.target.closest("#scheme [data-pupil]");
  if (link) set($("pupil"), link.dataset.pupil);
  if (e.target.closest("#pin")) {
    const s = current();
    set($("before"), [s.method, s.guess, ...s.bounds].join("|"));
  }
  if (e.target.closest("#unpin")) set($("before"), START);
});

const watch = new MutationObserver(draw);
const resize = new ResizeObserver(draw);
document.addEventListener("lf-page-interface", () => {
  watch.observe($("scheme"), { attributes: true });
  resize.observe($("plot"));
  draw();
});
