const el = (id) => document.getElementById(id);
const gbp = (n) => "£" + Math.round(n).toLocaleString("en-GB");
const near = (n) => gbp(Math.round(n / 10) * 10);
const diesel = (miles, mpg) => ((miles * 2) / mpg) * 4.54609 * 1.42;
const OWED = 3953.9;
function draw() {
  const form = el("wi-form");
  if (!form) return;
  const extra = +form.elements.extra.value, resale = +form.elements.resale.value, miles = +form.elements.miles.value;
  const again = form.elements.again.checked ? 650 : 0;
  el("o-extra").value = gbp(extra);
  el("o-resale").value = gbp(resale);
  el("o-miles").value = miles.toLocaleString("en-GB");
  const t = [
    ["Repairing yours", 2340 + 780 + 690 + 1780 + diesel(miles, 28) + extra + again],
    ["Harlow's", 3500 + 4308 + OWED - resale + 650 + 690 + 2040 + diesel(miles, 40)],
    ["Leasing", 29 * 346.8 + Math.max(0, miles - 8000) * 2 * 0.108 + 650 + 2040 - 200 + diesel(miles, 42) + again],
  ];
  ["wi-repair", "wi-harlow", "wi-lease"].forEach((id, i) => (el(id).textContent = gbp(t[i][1])));
  const [a, b] = [...t].sort((x, y) => x[1] - y[1]);
  const gap = b[1] - a[1];
  el("wi-verdict").textContent = gap < 100
    ? `${a[0]} and ${b[0] === "Repairing yours" ? "repairing yours" : b[0]} come out about the same.`
    : `${a[0]} is cheapest, by ${near(gap)}.`;
}
document.body.addEventListener("input", (e) => { if (e.target.closest("#what-if")) draw(); });
document.addEventListener("lf-page-interface", draw);
draw();
