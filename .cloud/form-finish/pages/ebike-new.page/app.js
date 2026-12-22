const NAMES = {
  osk: "Osk City",
  fold: "Hestra Fold E",
  swift: "Pellow Swift 2",
  plus: "Pellow Swift 2 Plus",
  marlin: "Marlin & Rye Commuter",
  atlas: "Corvane Atlas",
  tarn: "Tarn Valley 500",
};
// My order of preference; the first bike not ruled out is suggested.
function order(v) {
  if (v.stairs === "yes")
    return v.hills === "yes"
      ? ["marlin", "plus", "fold", "swift"]
      : ["plus", "marlin", "fold", "swift"];
  if (v.hills === "yes")
    return ["marlin", "tarn", "atlas", "osk", "plus", "fold", "swift"];
  return ["marlin", "osk", "tarn", "atlas", "plus", "fold", "swift"];
}
const REASON = {
  marlin: "It suits the widest range of commutes, and a shop stands behind it.",
  osk: "It’s the cheapest and comes fully equipped. Try the brakes before you buy.",
  tarn: "It has the longest warranty and a good-sized battery. Confirm the discount.",
  atlas: "It has the biggest battery and strongest motor, and the shop is in town.",
  plus: "It’s one of the lightest, and the belt needs no oil. You can’t try it first.",
  fold: "It’s light, it folds and the battery comes out. Try the small wheels on your route.",
  swift: "It’s the lightest, but the battery is small and fixed in the bike.",
};
function judge(id, d, v) {
  const out = [],
    check = [],
    kg = +d.kg,
    trip = v.miles * (v.work === "yes" ? 1 : 2);
  if (+d.price > v.budget) out.push("over your budget");
  if (+d.real < trip)
    out.push(
      "" +
        (v.work === "yes"
          ? "one charge may not get you there"
          : "one charge may not get you there and back") +
        "",
    );
  else if (+d.real < trip * 1.3) check.push("little range to spare in winter");
  const fixed = id === "swift" || id === "plus";
  if (v.charging === "indoors") {
    if (fixed && v.stairs === "no") out.push("the battery doesn’t come out");
    else if (fixed) check.push("the whole bike has to come in to charge");
    else if (["osk", "atlas", "tarn"].includes(id))
      check.push("ask if the battery comes out");
  }
  if (fixed && v.work === "yes")
    check.push("the bike needs a socket beside it at work");
  if (v.height === "under-5-1" || v.height === "5-1-to-5-3") {
    if (id === "tarn") out.push("smallest size starts at 5′4″");
    else if (id !== "marlin") check.push("ask if it fits your height");
    else if (v.height === "under-5-1")
      check.push("the small starts at 5′1″, so try it");
  }
  if (v.stairs === "yes") {
    if (kg > 20) out.push("too heavy to carry upstairs");
    else if (kg > 18) check.push("still a heavy carry");
  }
  if (v.hills === "yes" && ["osk", "fold", "swift", "plus"].includes(id))
    check.push("hub motor, so try it on a steep hill");
  return { out, check };
}
const cap = (s) => s[0].toUpperCase() + s.slice(1);
function set(el, cls, tag, text) {
  const p = document.createElement("p");
  if (tag) {
    const s = document.createElement("span");
    s.className = "lf-tag " + cls;
    s.textContent = tag;
    p.append(s, " ");
  }
  p.append(text);
  el.replaceChildren(p);
}
function draw() {
  const host = document.getElementById("ride");
  if (!host) return;
  const f = (n) => host.getAttribute("data-lf-playground-field-" + n);
  if (f("miles") === null) return;
  const v = {
    miles: +f("miles"),
    budget: +f("budget"),
    height: f("height"),
    charging: f("charging"),
    work: f("work"),
    stairs: f("stairs"),
    hills: f("hills"),
  };
  const res = {};
  for (const el of document.querySelectorAll(".bike")) {
    const r = (res[el.id] = judge(el.id, el.dataset, v));
    el.style.setProperty(
      "--need",
      ((v.miles * (v.work === "yes" ? 1 : 2)) / 75) * 100 + "%",
    );
    el.toggleAttribute("data-out", r.out.length > 0);
  }
  const best = order(v).find((id) => !res[id].out.length);
  for (const id in res) {
    const r = res[id],
      box = document.getElementById(id + "-fit");
    if (r.out.length) set(box, "danger", "Ruled out", cap(r.out.join("; ")) + ".");
    else
      set(
        box,
        id === best ? "ok" : r.check.length ? "warn" : "",
        id === best ? "My suggestion" : r.check.length ? "Check" : "Possible",
        r.check.length ? cap(r.check.join("; ")) + "." : "",
      );
  }
  const a = document.getElementById("advice"),
    p = document.createElement("p");
  if (best) {
    const b = document.createElement("strong"),
      n = Object.values(res).filter((r) => !r.out.length).length;
    b.textContent = `For these answers, I’d buy the ${NAMES[best]}.`;
    p.append(
      b,
      ` ${REASON[best]} ${n === 1 ? "It’s the only one left." : `${n} of 7 still fit.`}`,
    );
  } else
    p.append(
      "None of the seven fits all of these answers. Raise the budget or relax one answer to see which comes closest.",
    );
  a.replaceChildren(p);
}
const observer = new MutationObserver(draw);
document.addEventListener("lf-page-interface", () => {
  observer.disconnect();
  const host = document.getElementById("ride");
  if (!host) return;
  observer.observe(host, { attributes: true });
  draw();
});
