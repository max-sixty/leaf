// Stand-in password rules. `add` is what is left to do, `rule` is the rule as stated.
const RULES = [
  { id: "length", list: "At least 8 characters", ok: (v) => v.length >= 8,
    add: (v) => `${8 - v.length} more character${v.length === 7 ? "" : "s"}`, rule: "at least 8 characters" },
  { id: "capital", list: "A capital letter", ok: (v) => /\p{Lu}/u.test(v), add: () => "a capital letter", rule: "a capital letter" },
  { id: "number", list: "A number", ok: (v) => /\d/.test(v), add: () => "a number", rule: "a number" },
];
const $ = (id) => document.getElementById(id);
const host = () => $("password-step");
const setting = (name) => host().getAttribute(`data-lf-playground-field-${name}`);
const join = (a) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`);

const valid = {
  email: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
  password: (v) => RULES.every((r) => r.ok(v)),
};
const messages = {
  email: (v, how) =>
    how === "just-invalid" ? "Invalid email."
      : how === "the-rule" ? "Email must look like name@example.com."
      : v ? "Finish your email, like name@example.com." : "Add your email.",
  password(v, how) {
    if (how === "just-invalid") return "Invalid password.";
    const broken = RULES.filter((r) => !r.ok(v));
    if (how === "the-rule") return `Password must have ${join(broken.map((r) => r.rule))}.`;
    return v ? `Add ${join(broken.map((r) => r.add(v)))}.` : "Add a password.";
  },
};

// What happened to each field since it was last right; the settings decide what shows.
const fresh = () => ({ left: false, pressed: false });
const past = { email: fresh(), password: fresh() };

function pointsOut(name, value, { left, pressed }) {
  if (valid[name](value)) return false;
  const when = setting("when");
  return pressed || (value !== "" && (when === "while-typing" || (when === "on-leaving-field" && left)));
}

function helpHTML(v, wrong, prefix) {
  const help = setting("help");
  const met = RULES.filter((r) => r.ok(v)).length;
  const level = v === "" ? 0 : Math.max(1, met);
  const word = ["Strength", "Weak", "Nearly there", "Strong"][level];
  const bar = `<div class="bar${level === 3 ? " full" : ""}" id="${prefix}-bar">${[1, 2, 3]
    .map((n) => `<i class="${n <= level ? "on" : ""}"></i>`).join("")}<span>${word}</span></div>`;
  const rules = `<ul id="${prefix}-rules">${RULES.map((r) => {
    const [cls, mark, say] = r.ok(v) ? ["met", "✓", "Met"] : wrong ? ["unmet", "✕", "Missing"] : ["", "○", "Needed"];
    return `<li id="${prefix}-${r.id}" class="${cls}"><span class="mark" role="img" aria-label="${say}">${mark}</span>${r.list}</li>`;
  }).join("")}</ul>`;
  return (help !== "rules-listed" ? bar : "") + (help !== "strength-bar" ? rules : "");
}

const put = (node, key, value) => { if (node[key] !== value) node[key] = value; };
const drawn = new WeakMap();
function html(node, value) {
  if (drawn.get(node) === value && node.childNodes.length) return;
  node.innerHTML = value;
  drawn.set(node, value);
}

function draw() {
  if (!host()?.hasAttribute("data-lf-playground-field-when")) return;
  for (const name of ["email", "password"]) {
    const value = $(name).value;
    const wrong = pointsOut(name, value, past[name]);
    $(name).setAttribute("aria-invalid", String(wrong));
    put($(`${name}-error`), "textContent", wrong ? messages[name](value, setting("message")) : "");
    if (name === "password") html($("password-help"), helpHTML(value, wrong, "live"));
  }
  const v = "sunny";
  html($("stills"), [
    ["typing", "Still typing", {}],
    ["leaving", "Moves to another field", { left: true }],
    ["pressing", "Presses Create account", { left: true, pressed: true }],
  ].map(([id, title, state]) => {
    const wrong = pointsOut("password", v, state);
    return `<article class="still${wrong ? " wrong" : ""}" id="still-${id}"><h3>${title}</h3>
      <div class="typed" role="img" aria-label="Password field holding five hidden characters">•••••</div>
      <div class="help">${helpHTML(v, wrong, `still-${id}`)}</div>
      <p class="error" id="still-${id}-error">${wrong ? messages.password(v, setting("message")) : ""}</p></article>`;
  }).join(""));
}

function create() {
  const bad = ["email", "password"].filter((name) => !valid[name]($(name).value));
  for (const name of bad) past[name].pressed = true;
  draw();
  put($("done"), "textContent", bad.length ? "" : "Account created. That’s the whole step.");
  if (bad.length) $(bad[0]).focus({ preventScroll: true });
}

const field = (event) => (event.target.matches?.("#email, #password") ? event.target : null);
document.body.addEventListener("input", (event) => {
  const input = field(event);
  if (!input) return;
  if (valid[input.id](input.value) || input.value === "") past[input.id] = fresh();
  put($("done"), "textContent", "");
  draw();
});
document.body.addEventListener("focusout", (event) => {
  const input = field(event);
  // Switching to another window isn't leaving the field.
  if (!input || !document.hasFocus()) return;
  past[input.id].left = input.value !== "" && !valid[input.id](input.value);
  draw();
});
document.body.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.isComposing || !field(event)) return;
  event.preventDefault();
  create();
});
document.body.addEventListener("click", (event) => {
  if (event.target.closest("#create")) create();
  if (event.target.closest("#clear")) {
    for (const name of ["email", "password"]) { $(name).value = ""; past[name] = fresh(); }
    put($("done"), "textContent", "");
    draw();
    $("email").focus({ preventScroll: true });
  }
});

const observer = new MutationObserver(draw);
document.addEventListener("lf-page-interface", () => {
  observer.observe(host(), { attributes: true });
  draw();
});
