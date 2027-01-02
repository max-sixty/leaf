import { Focus } from "/runtime/leaf.js";

const $ = (id) => document.getElementById(id);
const host = () => $("donation");
const setting = (name) => host().getAttribute(`data-lf-playground-field-${name}`) ?? "";

// What the donor pressed for "how often", and the first choice it overrode.
let often = null;
let given = false;
let wrong = null;
// The choices as last drawn, read from their controls, which a pointed-at preset leaves alone.
let chosen = null;

function followChoices() {
  const now = Object.fromEntries(new FormData(document.querySelector("#donation form")));
  if (chosen && JSON.stringify(now) !== JSON.stringify(chosen)) {
    // A changed choice is there to be seen, so leave the thank-you screen.
    given = false;
    wrong = null;
    if (now.first !== chosen.first) often = null;
  }
  chosen = now;
}

const pounds = (n) => `£${Number.isInteger(n) ? n.toLocaleString("en-GB") : n.toFixed(2)}`;
const write = (id, words) => {
  if ($(id).textContent !== words) $(id).textContent = words;
};

const currentOften = () =>
  often && often.instead === setting("first") ? often.value : setting("first");

function buys(amount) {
  const cost = Number(setting("meal-cost"));
  if (!(amount > 0) || !(cost > 0)) return "";
  const meals = Math.floor(amount / cost + 1e-9);
  const words = meals < 1 ? "part of a meal" : `${meals.toLocaleString("en-GB")} meal${meals === 1 ? "" : "s"}`;
  return currentOften() === "monthly" ? `${words} a month` : words;
}

function otherAmount() {
  const words = $("other").value.replace(/[£,\s]/g, "");
  return /^\d+(\.\d{1,2})?$/.test(words) ? Number(words) : 0;
}

function amount() {
  const picked = document.querySelector('input[name="donor-amount"]:checked');
  return picked ? Number(setting(`${currentOften()}-${picked.value}`)) : otherAmount();
}

const giftAid = () => setting("questions") !== "2" && $("donor-giftaid").checked;
const total = () => `${pounds(amount())}${currentOften() === "monthly" ? " a month" : ""}`;

// A preset the reader points at shows its form, even over the thank-you screen.
const pointedAt = () => Object.entries(chosen).some(([name, value]) => Number(value) ? Number(value) !== Number(setting(name)) : value !== setting(name));

function draw() {
  if (!host() || !setting("first")) return;
  followChoices();
  for (const value of ["oneoff", "monthly"]) $(`often-${value}-in`).checked = value === currentOften();
  for (const n of [1, 2, 3]) {
    const value = Number(setting(`${currentOften()}-${n}`));
    write(`amount-${n}-pounds`, value > 0 ? pounds(value) : "£–");
    write(`amount-${n}-buys`, buys(value));
  }
  write("other-buys", buys(otherAmount()));
  write("donate", amount() > 0 ? `Give ${total()}` : "Give");
  for (const id of ["other", "donor-name", "donor-email", "donor-address"])
    $(id).setAttribute("aria-invalid", String(wrong?.at === id));
  const aid = giftAid() && amount() > 0 ? `With Gift Aid we get ${pounds(amount() * 1.25)}${currentOften() === "monthly" ? " a month" : ""}.` : "";
  write("give-note", wrong?.says ?? aid);
  $("give-note").toggleAttribute("data-wrong", Boolean(wrong));
  $("site").setAttribute("data-screen", given && !pointedAt() ? "thanks" : "form");
  if (given) {
    const receipt = $("donor-email").value.trim();
    write("thanks-words", `You gave ${total()}${setting("buys") === "yes" && buys(amount()) ? `, which buys ${buys(amount()).replace(" a month", "")}${currentOften() === "monthly" ? " every month" : ""}` : ""}. Your receipt is on its way to ${receipt}.`);
  }
}

function problem() {
  if (!(amount() > 0)) return { at: $("other").value.trim() ? "other" : "amount-1-in", says: "Choose an amount first." };
  if (!$("donor-name").value.trim()) return { at: "donor-name", says: "Add your full name." };
  if (!/^\S+@\S+\.\S+$/.test($("donor-email").value.trim())) return { at: "donor-email", says: "Add an email address for your receipt." };
  if (giftAid() && !$("donor-address").value.trim()) return { at: "donor-address", says: "Add your home address, or untick Gift Aid." };
  return null;
}

function donate() {
  wrong = problem();
  given = !wrong;
  draw();
  const next = $(wrong ? wrong.at : "thanks-title");
  Focus.to(next, "move");
}

function startAgain() {
  often = null;
  given = false;
  wrong = null;
  for (const field of $("give").querySelectorAll("input")) {
    if (field.type === "text") field.value = field.defaultValue;
    else field.checked = false;
  }
  draw();
}

document.body.addEventListener("click", (event) => {
  if (event.target.closest("#donate")) donate();
  else if (event.target.closest("#again")) startAgain();
  else if (event.target.closest('#donation [command="--set"]')) {
    often = null;
    draw();
  }
});
document.body.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.isComposing && event.target.matches('#give input[type="text"]')) {
    event.preventDefault();
    donate();
  }
});
document.body.addEventListener("input", (event) => {
  const field = event.target;
  if (!field.closest("#donation")) return;
  if (field.closest("#give")) {
    if (field.name === "donor-often") often = { value: field.value, instead: setting("first") };
    if (field.name === "donor-amount") $("other").value = "";
    if (field.id === "other" && field.value)
      for (const radio of document.querySelectorAll('input[name="donor-amount"]')) radio.checked = false;
    wrong = null;
  } else {
    // Show the amounts being edited, which the other "how often" hides.
    // A preset sends input from every amount too, with the focus elsewhere.
    const edited = /^(oneoff|monthly)-\d$/.exec(field.name);
    if (edited && field === document.activeElement) often = { value: edited[1], instead: setting("first") };
  }
  draw();
});

const observer = new MutationObserver(draw);
document.addEventListener("lf-page-interface", () => {
  observer.observe(host(), { attributes: true });
  draw();
});
