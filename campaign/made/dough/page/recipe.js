// Percentages are of the flour added; grams always sum to loaves × weight.
const SALT = 2;
const BAKE_LOSS = 0.13;
const form = () => document.getElementById("recipe-form");
const put = (id, text) => {
  document.getElementById(id).textContent = text;
};
const g = (n) => `${n.toLocaleString("en")} g`;

const feel = (h) =>
  h < 68 ? "firm"
  : h < 76 ? "soft, a bit tacky"
  : h < 82 ? "sticky; wet hands"
  : "very slack";
const pace = (s) =>
  s < 12 ? "slow rise"
  : s < 26 ? "medium rise"
  : "fast rise";

function draw() {
  const read = (name) => Number(form().elements[name].value);
  const loaves = read("loaves");
  const weight = read("weight");
  const hydration = read("hydration");
  const starter = read("starter");

  const total = loaves * weight;
  const exact = (total * 100) / (100 + hydration + starter + SALT);
  const grams = {
    water: Math.round((exact * hydration) / 100),
    levain: Math.round((exact * starter) / 100),
    salt: Math.round((exact * SALT) / 100),
  };
  grams.flour = total - grams.water - grams.levain - grams.salt;
  const percent = { water: hydration, levain: starter, flour: 100, salt: SALT };

  const title = `${loaves} ${loaves === 1 ? "loaf" : "loaves"} of ${g(weight)}`;
  put("card-title", title);
  let sum = 0;
  for (const part of ["water", "levain", "flour", "salt"]) {
    sum += grams[part];
    put(`${part}-g`, g(grams[part]));
    put(`${part}-pct`, `${percent[part]}%`);
    put(`${part}-sum`, g(sum));
  }
  const whole = Math.round(((hydration + starter / 2) / (100 + starter / 2)) * 100);
  const baked = Math.round((weight * (1 - BAKE_LOSS)) / 10) * 10;
  put("card-note", `Hydration counting the starter: ${whole}%`);

  put("weight-shown", weight.toLocaleString("en"));
  put("loaves-hint", `${g(total)} in all`);
  put("weight-hint", `about ${g(baked)} baked`);
  put("hydration-hint", feel(hydration));
  put("starter-hint", pace(starter));
  put(
    "recipe-line",
    `${title}, ${hydration}% hydration, ${starter}% starter: ${g(grams.water)} water, ` +
      `${g(grams.levain)} starter, ${g(grams.flour)} flour, ${g(grams.salt)} salt.`,
  );

  // Each step button is a Leaf preset, so a tap is recorded and can be undone.
  for (const name of ["loaves", "weight", "hydration", "starter"]) {
    const { min, max, step, value } = form().elements[name];
    for (const [end, by] of [["less", -step], ["more", +step]]) {
      const button = document.getElementById(`${name}-${end}`);
      const next = Math.min(+max, Math.max(+min, +value + by));
      button.value = `${name}=${next}`;
      // aria-disabled, so a tap at the limit does nothing and focus stays.
      button.setAttribute("aria-disabled", String(next === +value));
    }
  }
}

document.body.addEventListener("input", (event) => {
  if (event.target.closest("#recipe-form")) draw();
});
document.addEventListener("lf-page-interface", draw);
draw();
