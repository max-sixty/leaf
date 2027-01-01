(() => {
  const ages = [7, 10];
  const weeks = [
    { id: "normal", label: "Normal week" },
    { id: "bad", label: "Bad week" },
  ];
  const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  const money = (cents) => currency.format(cents / 100);
  const field = (name) => document.getElementById(name);
  const host = () => field("pocket-plan");

  function read(name) {
    const control = field(name);
    if (control.type === "checkbox") return control.checked;
    if (!control.validity.valid) return null;
    return control.valueAsNumber;
  }

  function inCents(name) {
    const amount = read(name);
    return amount === null ? null : Math.round(amount * 100);
  }

  function calculate(age, week) {
    const prefix = `${week}-${age}`;
    const base = inCents(age === 7 ? "base-seven" : "base-ten");
    const choresOn = read("chores-on");
    const breakageOn = read("breakage-on");
    const matchOn = read("match-on");
    const chorePay = choresOn ? inCents("chore-pay") : 0;
    const chores = choresOn ? read(`${prefix}-chores`) : 0;
    const fee = breakageOn ? inCents("breakage-fee") : 0;
    const breaks = breakageOn ? read(`${prefix}-breaks`) : 0;
    const plannedSavings = matchOn ? inCents(`${prefix}-saved`) : 0;
    const rate = matchOn ? read("match-rate") : 0;
    if ([base, chorePay, chores, fee, breaks, plannedSavings, rate].includes(null)) return null;

    const earned = chorePay * chores;
    const deducted = Math.min(base + earned, fee * breaks);
    const pay = base + earned - deducted;
    const match = Math.round(Math.min(plannedSavings, pay) * rate / 100);
    return { base, earned, deducted, match, total: pay + match };
  }

  function breakdown(age, week, result) {
    const title = `${week.label} · Age ${age}`;
    const id = `lines-${week.id}-${age}`;
    if (!result) {
      return `<article class="explain-card" id="${id}"><h3>${title}</h3><p class="fineprint">Check the amounts entered.</p></article>`;
    }

    const items = [
      ["Weekly base", money(result.base)],
      ["Chore pay", `+${money(result.earned)}`],
      ["Deductions", result.deducted ? `−${money(result.deducted)}` : money(0)],
      ["Savings match", `+${money(result.match)}`],
    ];
    const list = items.map(([name, amount]) => `<div><dt>${name}</dt><dd>${amount}</dd></div>`).join("");
    return `<article class="explain-card" id="${id}"><h3>${title}</h3><dl>${list}</dl></article>`;
  }

  function draw() {
    if (!host()) return;

    const settings = [
      ["chores-on", "chore-pay"],
      ["match-on", "match-rate"],
      ["breakage-on", "breakage-fee"],
    ];
    for (const [toggle, amount] of settings) {
      // Keep inactive amounts available for the next time the user turns the rule on.
      field(amount).readOnly = !read(toggle);
    }

    const cards = [];
    field("payout-rows").innerHTML = ages.map((age) => {
      const cells = weeks.map((week) => {
        const result = calculate(age, week.id);
        cards.push(breakdown(age, week, result));
        const value = result ? money(result.total) : '<span aria-label="Check the amounts entered">—</span>';
        return `<td id="pay-${week.id}-${age}">${value}</td>`;
      }).join("");
      return `<tr id="preview-age-${age}"><th scope="row">Age ${age}</th>${cells}</tr>`;
    }).join("");
    field("payout-breakdown").innerHTML = `<div class="explain-grid">${cards.join("")}</div>`;
    const sent = host().hasAttribute("data-lf-playground-chosen");
    field("fridge-copy").textContent = sent
      ? "Rules sent. I’ll write them up for the fridge."
      : "Send your settings and I’ll write a kid-friendly fridge note.";
  }

  const observer = new MutationObserver(draw);
  function connect() {
    if (!host()) return;
    observer.disconnect();
    observer.observe(host(), { attributes: true });
    draw();
  }

  document.addEventListener("lf-page-interface", connect);
  document.body.addEventListener("input", (event) => {
    if (event.target.closest("#pocket-plan")) draw();
  });
  document.body.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && event.target.closest("#scenario-form") && event.target.matches("input")) {
      event.preventDefault();
    }
  });
  connect();
})();
