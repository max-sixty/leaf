import { Focus } from "/runtime/leaf.js";

const SETS = {
  low: { once: [5, 10, 20], monthly: [3, 5, 10] },
  mid: { once: [10, 25, 50], monthly: [5, 10, 20] },
  high: { once: [25, 50, 100], monthly: [10, 25, 50] },
};
const $ = (id) => document.getElementById(id);
const money = (n) => "£" + (Number.isInteger(n) ? n : n.toFixed(2));
const plain = (s) => String(s ?? "").trim();

// The amounts someone typed, or null when they can't be used.
function parseOwn(text) {
  const parts = text.split(",").map((s) => s.trim().replace(/^£/, "")).filter(Boolean);
  if (parts.length < 2 || parts.length > 5) return null;
  if (!parts.every((s) => /^\d{1,5}(\.\d{1,2})?$/.test(s) && Number(s) >= 1)) return null;
  return [...new Set(parts.map(Number))].sort((a, b) => a - b);
}

const field = (id, label, attrs = "", wrap = (x) => x) => `
  <div class="f" id="d-${id}-row"><label for="d-${id}">${label}</label>
  ${wrap(`<input id="d-${id}" form="" autocomplete="off" aria-describedby="d-${id}-err" ${attrs}>`)}
  <p class="err" id="d-${id}-err" hidden></p></div>`;

const giftAid = (p) => `
  <div class="f aid" id="d-${p}aid-row"><label class="tick" for="d-${p}aid"><input type="checkbox" id="d-${p}aid" form="">
    <span><strong id="d-${p}aid-gain"></strong>
    <small>I am a UK taxpayer. I understand that if I pay less Income Tax or Capital Gains Tax in a tax year than the Gift Aid claimed on all my donations, it is my responsibility to pay any difference.</small></span></label>
    <div class="more" id="d-${p}aid-more" hidden>
      ${p ? field(p + "name", "Full name") : ""}
      ${field(p + "address", "Home address")}${field(p + "postcode", "Postcode")}
      ${p ? '<button type="button" class="go" id="d-aid-save">Add Gift Aid</button>' : ""}
    </div></div>`;

const HTML = `
<div class="screen" id="d-screen" tabindex="-1">
  <div class="bar" id="d-bar">Your Food Bank</div>
  <div class="cols" id="d-form" role="form" aria-label="Donation form">
    <div id="d-gift">
      <h2 id="d-title">Help put food on the table</h2>
      <p class="lead" id="d-lead">Your gift stocks our shelves for local people who need it.</p>
      <div class="pair" role="radiogroup" aria-label="How often" id="d-often">
        <label id="d-once-label"><input type="radio" name="donor-often" form="" value="once" id="d-once">One-off</label>
        <label id="d-monthly-label"><input type="radio" name="donor-often" form="" value="monthly" id="d-monthly">Monthly</label>
      </div>
      <div class="tiles" role="radiogroup" aria-label="Amount" id="d-tiles"></div>
      <p class="chosen" id="d-chosen" aria-live="polite"></p>
      <div class="other">${field("other", "Or another amount", 'inputmode="decimal"', (x) => `<div class="money"><span>£</span>${x}</div>`)}</div>
    </div>
    <div>
      <div id="d-details"><h3>About you</h3>
        ${field("name", "Full name")}
        ${field("email", "Email, for your receipt", 'inputmode="email"')}
        ${giftAid("")}
        ${field("phone", "Phone", 'inputmode="tel"')}
        <div class="f" id="d-prompt-row"><label for="d-prompt">What prompted your gift?</label>
          <select id="d-prompt" form="" aria-describedby="d-prompt-err"><option value="">Choose one</option><option>A friend or family member</option><option>The news or social media</option><option>A collection or event</option><option>Something else</option></select>
          <p class="err" id="d-prompt-err" hidden></p></div>
        <div class="f" id="d-news-row"><label class="tick" for="d-news"><input type="checkbox" id="d-news" form=""><span>Email me news from the food bank</span></label></div>
      </div>
      <div id="d-card-part"><h3>Card details</h3>
        ${field("card", "Card number", 'inputmode="numeric" maxlength="19"')}
        <div class="two">${field("expiry", "Expiry (MM/YY)", 'inputmode="numeric" maxlength="5"')}${field("cvc", "Security code", 'inputmode="numeric" maxlength="4"')}</div>
        <button type="button" class="go" id="d-go"></button>
        <p class="fine" id="d-fine"></p>
      </div>
    </div>
  </div>
  <div class="thanks" id="d-thanks" hidden>
    <h2 id="d-thanks-title" tabindex="-1">Thank you</h2>
    <p id="d-thanks-text"></p>
    <div id="d-after">${giftAid("t-")}</div>
    <p class="chosen" id="d-aid-done" hidden></p>
  </div>
</div>`;

class DonationForm extends HTMLElement {
  connectedCallback() {
    if (this.built) return;
    this.built = true;
    this.innerHTML = HTML;
    this.index = 1;
    this.last = {};
    this.addEventListener("input", (e) => this.edited(e));
    this.addEventListener("click", (e) => {
      if (e.target.closest("#d-go")) this.give();
      if (e.target.closest("#d-aid-save")) this.saveAid();
    });
    this.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || !e.target.matches("input")) return;
      e.preventDefault();
      e.target.closest("#d-thanks") ? this.saveAid() : this.give();
    });
  }
  get often() { return $("d-monthly").checked ? "monthly" : "once"; }
  get amount() {
    const other = plain($("d-other").value).replace(/^£/, "");
    if (!other) return this.amounts[this.index];
    return /^\d{1,6}(\.\d{1,2})?$/.test(other) && Number(other) >= 1 ? Number(other) : null;
  }
  buys(amount) {
    const meals = Math.floor(amount / this.s.meal + 1e-9);
    const each = this.often === "monthly" ? " a month" : "";
    return meals < 1 ? "could go towards a meal" : `could provide ${meals.toLocaleString("en-GB")} meal${meals > 1 ? "s" : ""}${each}`;
  }
  // Take the page's settings; what the donor typed stays.
  settings(s) {
    const was = this.s;
    this.s = s;
    if (was?.first !== s.first) $(s.first === "monthly" ? "d-monthly" : "d-once").checked = true;
    const show = (id, on) => ($(id).hidden = !on);
    show("d-name-row", s.questions >= 3);
    show("d-aid-row", s.questions >= 3);
    for (const id of ["phone", "prompt", "news"]) show(`d-${id}-row`, s.questions >= 6);
    show("d-after", s.questions === 1);
    this.draw();
    const key = (x) => JSON.stringify([x.sets, x.first, x.buys, x.meal]);
    if (was && (was.questions !== s.questions || key(was) !== key(s))) {
      this.screen("form");
      const details = this.at($("d-details")) - 12;
      const top = was.questions !== s.questions && details > $("d-gift").offsetHeight ? details : 0;
      $("d-screen").scrollTo({ top });
    }
  }
  draw() {
    const amounts = (this.amounts = this.s.sets[this.often]);
    this.index = Math.min(this.index, amounts.length - 1);
    const typed = plain($("d-other").value) !== "";
    const drawn = JSON.stringify([amounts, this.often, this.s.buys, this.s.meal]);
    if (drawn !== this.drawn) {
      this.drawn = drawn;
      const tiles = $("d-tiles");
      const n = amounts.length;
      tiles.style.setProperty("--n", n === 4 ? 2 : Math.min(n, 3));
      tiles.innerHTML = amounts.map((a, i) => `<label id="d-amount-${i + 1}"><input type="radio" name="donor-amount" form="" value="${i}" id="d-pick-${i + 1}"><b>${money(a)}</b>${this.s.buys === "each" ? `<small>${this.buys(a)}</small>` : ""}</label>`).join("");
    }
    amounts.forEach((_, i) => ($(`d-pick-${i + 1}`).checked = !typed && i === this.index));
    const amount = this.amount;
    const monthly = this.often === "monthly";
    $("d-chosen").hidden = this.s.buys !== "chosen";
    $("d-chosen").textContent = amount ? `${money(amount)} ${this.buys(amount)}` : "Type an amount of £1 or more";
    $("d-go").textContent = amount ? `Give ${money(amount)}${monthly ? " every month" : ""}` : "Give";
    $("d-fine").textContent = monthly ? "First payment today, then on the same day each month. You can stop at any time." : "One payment today. Nothing more will be taken.";
    for (const p of ["", "t-"]) $(`d-${p}aid-gain`).textContent = amount ? `Add ${money(Math.round(amount * 25) / 100)}${monthly ? " a month" : ""} with Gift Aid, at no cost to you` : "Add Gift Aid, at no cost to you";
    for (const p of ["", "t-"]) $(`d-${p}aid-more`).hidden = !$(`d-${p}aid`).checked;
    reach();
  }
  edited(e) {
    const t = e.target;
    if (t.name === "donor-amount") { this.index = Number(t.value); $("d-other").value = ""; this.fault("other"); }
    const atEnd = t.selectionStart === t.value.length;
    if (t.id === "d-card" && atEnd) t.value = t.value.replace(/\D/g, "").slice(0, 16).replace(/(\d{4})(?=\d)/g, "$1 ");
    if (t.id === "d-expiry" && atEnd && e.inputType !== "deleteContentBackward") t.value = t.value.replace(/\D/g, "").slice(0, 4).replace(/^(\d{2})(?=\d)/, "$1/");
    if (t.getAttribute("aria-invalid")) this.fault(t.id.slice(2));
    this.draw();
  }
  at(el) {
    const s = $("d-screen");
    return el.getBoundingClientRect().top - s.getBoundingClientRect().top + s.scrollTop;
  }
  fault(id, words) {
    const input = $(`d-${id}`), err = $(`d-${id}-err`);
    words ? input.setAttribute("aria-invalid", "true") : input.removeAttribute("aria-invalid");
    err.hidden = !words;
    err.textContent = words ?? "";
    return Boolean(words);
  }
  check(rules) {
    const bad = rules.filter(([id, ok, words]) => this.fault(id, $(`d-${id}`).closest("[hidden]") || ok ? undefined : words));
    reach();
    if (bad.length) this.go($(`d-${bad[0][0]}`), this.at($(`d-${bad[0][0]}-row`)) - 16);
    return !bad.length;
  }
  go(el, top) {
    Focus.to(el, "move");
    $("d-screen").scrollTo({ top });
  }
  give() {
    const v = (id) => plain($(`d-${id}`).value);
    const exp = v("expiry").match(/^(\d{2})\/(\d{2})$/);
    const now = new Date();
    const expOk = exp && +exp[1] >= 1 && +exp[1] <= 12 && (2000 + +exp[2]) * 12 + +exp[1] > now.getFullYear() * 12 + now.getMonth();
    if (!this.check([
      ["other", this.amount, "Type an amount of £1 or more"],
      ["name", v("name"), "Type your full name"],
      ["email", /^\S+@\S+\.\S+$/.test(v("email")), "Type an email address, like sam@example.org"],
      ["address", v("address"), "Type your home address, which Gift Aid needs"],
      ["postcode", v("postcode"), "Type your postcode, which Gift Aid needs"],
      ["phone", v("phone").replace(/\D/g, "").length >= 7, "Type a phone number"],
      ["prompt", v("prompt"), "Choose one"],
      ["card", v("card").replace(/\D/g, "").length === 16, "Type the 16 digits on your card"],
      ["expiry", expOk, "Type a month and year to come"],
      ["cvc", /^\d{3,4}$/.test(v("cvc")), "Type 3 or 4 digits"],
    ])) return;
    const monthly = this.often === "monthly";
    $("d-thanks-text").textContent = `You’re giving ${money(this.amount)}${monthly ? " every month" : ""}.${this.s.buys === "none" ? "" : ` That ${this.buys(this.amount)}.`} Your receipt is on its way to ${v("email")}.`;
    $("d-aid-done").hidden = true;
    $("d-after").hidden = this.s.questions !== 1;
    this.screen("thanks");
    this.go($("d-thanks-title"), 0);
  }
  saveAid() {
    const v = (id) => plain($(`d-${id}`).value);
    if (!this.check([["t-name", v("t-name"), "Type your full name"], ["t-address", v("t-address"), "Type your home address"], ["t-postcode", v("t-postcode"), "Type your postcode"]])) return;
    $("d-after").hidden = true;
    $("d-aid-done").hidden = false;
    $("d-aid-done").textContent = "Gift Aid added. Thank you.";
    this.go($("d-thanks-title"), 0);
  }
  screen(name) {
    $("d-form").hidden = name !== "form";
    $("d-thanks").hidden = name !== "thanks";
    reach();
  }
  fill() {
    const next = String((new Date().getFullYear() + 2) % 100).padStart(2, "0");
    const donor = { name: "Sam Example", email: "sam@example.org", address: "1 Example Street", postcode: "AB1 2CD", phone: "01632 960000", prompt: "A collection or event", card: "4242 4242 4242 4242", expiry: `12/${next}`, cvc: "123" };
    for (const [id, value] of Object.entries(donor)) { $(`d-${id}`).value = value; this.fault(id); }
    this.screen("form");
    this.draw();
    $("d-screen").scrollTo({ top: $("d-screen").scrollHeight });
  }
  again() {
    for (const el of this.querySelectorAll("input:not([type=radio],[type=checkbox]),select")) { el.value = ""; this.fault(el.id.slice(2)); }
    for (const el of this.querySelectorAll("[type=checkbox]")) el.checked = false;
    $(this.s.first === "monthly" ? "d-monthly" : "d-once").checked = true;
    this.index = 1;
    this.screen("form");
    this.draw();
    $("d-screen").scrollTo({ top: 0 });
  }
}

// How far down the card number is, measured on the form as it's drawn.
function reach() {
  const form = $("proposed"), out = $("reach"), screen = $("d-screen");
  if (!form?.s || !out) return;
  let words = "The donor’s thank-you page.";
  if (!$("d-form").hidden) {
    const where = form.at($("d-card-row")) + $("d-card-row").offsetHeight;
    const scroll = where - screen.clientHeight;
    const on = $("donation").getAttribute("data-lf-playground-field-screen") === "laptop" ? "laptop" : "phone";
    words = scroll <= 0
      ? `On this ${on}, donors see the card number without scrolling.`
      : `On this ${on}, donors scroll ${Math.max(0.1, scroll / screen.clientHeight).toFixed(1)} of a screen to reach the card number.`;
  }
  if (out.textContent !== words) out.textContent = words;
}

customElements.define("donation-form", DonationForm);

function apply() {
  const host = $("donation"), form = $("proposed");
  if (!host || !form?.built) return;
  const get = (n) => host.getAttribute(`data-lf-playground-field-${n}`);
  const pick = get("amounts") ?? "mid";
  const sets = { ...SETS[pick] };
  for (const [key, id] of [["once", "own-once"], ["monthly", "own-monthly"]]) {
    const own = parseOwn(get(`own_${key}`) ?? $(id).value);
    $(id).setCustomValidity(pick === "own" && !own ? "Type two to five amounts of £1 or more, like 10, 25, 50" : "");
    if (pick === "own") sets[key] = own ?? form.s?.sets[key] ?? SETS.mid[key];
  }
  const meal = Number(get("meal_cost"));
  form.settings({ sets, first: get("first") ?? "once", buys: get("buys") ?? "each", meal: meal > 0 ? meal : form.s?.meal ?? 1.25, questions: Number(get("questions") ?? 3) });
}

const watch = new MutationObserver(apply);
const size = new ResizeObserver(reach);
document.addEventListener("lf-page-interface", () => {
  watch.observe($("donation"), { attributes: true });
  size.observe($("proposed"));
  apply();
});
document.body.addEventListener("click", (e) => {
  if (e.target.closest("#fill")) $("proposed").fill();
  if (e.target.closest("#again")) $("proposed").again();
});
