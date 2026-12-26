// What a year's hire would bring in at the charges set on the page, and what each regular
// group would pay. Hours are 2026's.
const COSTS = 16230;
const CHARGES = {
  "main-regular": { now: 12, hours: 768.5 },
  "main-single": { now: 18, hours: 168 },
  "small-regular": { now: 7, hours: 208 },
  "small-single": { now: 10, hours: 30 },
};
const NOTICE = {
  "main-regular": 14,
  "main-single": 21,
  "small-regular": 8,
  "small-single": 12,
};
const GROUPS = [
  {
    id: "acorns",
    who: "Little Acorns toddler group",
    room: "main",
    hours: 2.0,
    times: 38,
  },
  {
    id: "craft",
    who: "Craft and Natter",
    room: "small",
    hours: 2,
    times: 48,
  },
  {
    id: "brownies",
    who: "Brownies",
    room: "main",
    hours: 1.5,
    times: 36,
  },
  {
    id: "exercise",
    who: "Gentle exercise, Pat Dunmore",
    room: "main",
    hours: 1,
    times: 46,
  },
  {
    id: "badminton",
    who: "Badminton club",
    room: "main",
    hours: 2.0,
    times: 46,
  },
  {
    id: "council",
    who: "Parish council",
    room: "small",
    hours: 2,
    times: 12,
  },
  {
    id: "art",
    who: "Wednesday art group",
    room: "small",
    hours: 2,
    times: 44,
  },
  {
    id: "lunch",
    who: "Lunch club",
    room: "main",
    hours: 2.5,
    times: 48,
  },
  {
    id: "drama",
    who: "Drama group rehearsals",
    room: "main",
    hours: 2.5,
    times: 34,
  },
  {
    id: "yoga",
    who: "Yoga, Meera Lal",
    room: "main",
    hours: 1.5,
    times: 44,
  },
  {
    id: "wi",
    who: "Women’s Institute",
    room: "main",
    hours: 2.5,
    times: 11,
  },
  {
    id: "scouts",
    who: "Scouts",
    room: "main",
    hours: 2.0,
    times: 37,
  },
  {
    id: "tennis",
    who: "Table tennis",
    room: "main",
    hours: 2,
    times: 46,
  },
  {
    id: "dance",
    who: "Children’s dance class, Jo Fenn",
    room: "main",
    hours: 1,
    times: 36,
  },
];

const $ = (id) => document.getElementById(id);
const say = (node, text) => {
  if (node && node.textContent !== text) node.textContent = text;
};
const whole = (n) => `£${Math.round(n).toLocaleString("en-GB")}`;
const money = (n) =>
  Number.isInteger(n)
    ? whole(n)
    : `£${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const field = (name) =>
  Number($("charges").getAttribute(`data-lf-playground-field-${name}`));

const against = (take) => {
  const gap = Math.round(take) - COSTS;
  return gap < 0
    ? `${whole(-gap)} short of our running costs`
    : gap === 0
      ? "exactly our running costs"
      : `${whole(gap)} more than our running costs`;
};

function draw() {
  const rows = $("regulars-rows");
  if (!rows || !$("charges").hasAttribute("data-lf-playground-field-main-regular"))
    return;
  const rate = {};
  let take = 0;
  for (const [name, { hours }] of Object.entries(CHARGES)) {
    rate[name] = field(name);
    take += rate[name] * hours;
    say($(`${name}-shown`), money(rate[name]));
  }
  say($("take"), whole(take));
  say($("gap"), against(take));
  $("result").classList.toggle("covered", Math.round(take) >= COSTS);

  const lost = field("lost");
  const left = take * (1 - lost / 100);
  say(
    $("loss-says"),
    lost
      ? `We’d take ${whole(left)} instead of ${whole(take)}. That’s ${against(left)}.`
      : "Pick one to see what we’d take if higher charges put some people off.",
  );

  if (!rows.children.length)
    for (const g of GROUPS) {
      const row = rows.insertRow();
      row.id = `regular-${g.id}`;
      const name = document.createElement("th");
      name.scope = "row";
      name.textContent = g.who;
      row.append(name);
      for (let i = 0; i < 3; i++) row.insertCell();
    }
  let most = null;
  for (const g of GROUPS) {
    const key = `${g.room}-regular`;
    const each = g.hours * (rate[key] - CHARGES[key].now);
    const now = g.hours * g.times * CHARGES[key].now;
    const then = g.hours * g.times * rate[key];
    const cells = $(`regular-${g.id}`).cells;
    say(cells[1], each < 0 ? `−${money(-each)}` : money(each));
    say(cells[2], whole(now));
    say(cells[3], whole(then));
    if (then > now && (!most || then - now > most.by))
      most = { who: g.who, by: then - now };
  }
  say(
    $("regulars-say"),
    most
      ? `The biggest rise is for the ${most.who.replace("Lunch club", "lunch club")}: ${whole(most.by)} more a year.`
      : "At these charges, no regular group pays more than now.",
  );

  const same = Object.keys(NOTICE).every((name) => NOTICE[name] === rate[name]);
  say(
    $("notice-match"),
    same
      ? "The charges you’ve set above are the ones I wrote into this notice."
      : "The charges you’ve set above are different from the ones I wrote into this notice. I’ll change them once you’ve pressed “Use these charges in the notice”.",
  );
}

// The − and + buttons move a charge by 50p, as dragging its slider does.
document.body.addEventListener("click", (event) => {
  const step = event.target.closest?.("#charges .step");
  if (!step) return;
  const input = $(step.dataset.for);
  input.value = String(Number(input.value) + Number(step.dataset.by));
  input.dispatchEvent(new Event("input", { bubbles: true }));
});

const watch = new MutationObserver(draw);
document.addEventListener("lf-page-interface", () => {
  watch.observe($("charges"), { attributes: true });
  draw();
});
