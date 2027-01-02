// Each dish: id, name, vegetarian, price, ingredients, full line.
const SECTIONS = {
  small: ["Small plates", [
    ["leeks", "Charred leeks", 1, 13, "Soft egg, hazelnuts, mustard", "Blackened over the grill, peeled, and dressed in mustard with a soft egg and toasted hazelnuts"],
    ["trout", "Smoked trout toast", 0, 15, "Horseradish cream, pickled cucumber", "Trout on fried sourdough with horseradish cream and quick-pickled cucumber"],
    ["parfait", "Chicken liver parfait", 0, 14, "Pickled prunes, brioche", "Whipped smooth with brown butter and served with pickled prunes and warm brioche"],
    ["soup", "Celery root soup", 1, 11, "Apple, brown butter, sage", "Celery root cooked slowly in milk, finished with sharp apple, brown butter and crisp sage"],
    ["beets", "Salt-baked beets", 1, 13, "Whipped feta, walnuts, dill", "Baked whole in a salt crust, then sliced over whipped feta with walnuts and dill"],
  ]],
  mains: ["Mains", [
    ["cheek", "Braised beef cheek", 0, 32, "Red wine, carrots, horseradish", "Six hours in red wine until it gives to a spoon, with glazed carrots and fresh horseradish"],
    ["hake", "Pan-roasted hake", 0, 31, "White beans, mussels, parsley", "Crisp-skinned hake on white beans cooked in mussel broth, with plenty of parsley"],
    ["chicken", "Half roast chicken", 0, 28, "Lemon, garlic, bread salad", "Brined overnight and roasted hard, over a bread salad that catches the lemon and garlic juices"],
    ["pappardelle", "Lamb shoulder pappardelle", 0, 27, "Tomato, rosemary, pecorino", "Hand-cut ribbons in a slow lamb and tomato sauce with rosemary and pecorino"],
    ["barley", "Mushroom barley", 1, 23, "Chestnuts, thyme, aged cheddar", "Pearl barley stirred like risotto with roast mushrooms, chestnuts, thyme and aged cheddar"],
  ]],
  veg: ["Vegetables", [
    ["potatoes", "Crushed potatoes", 1, 9, "Roast garlic, olive oil", "Boiled, crushed and fried at the edges with roast garlic and olive oil"],
    ["squash", "Roast squash", 1, 11, "Chili, lime, pumpkin seeds", "Wedges roasted until they catch, with chili butter, lime and pumpkin seeds"],
    ["leaves", "Bitter leaves", 1, 10, "Orange, shallot, sherry vinegar", "Radicchio and endive with orange and a sharp shallot and sherry vinegar dressing"],
  ]],
  dessert: ["Desserts", [
    ["tart", "Burnt honey tart", 1, 11, "Sour cream, sea salt", "Honey taken almost too far, set in a thin crust, with sour cream and sea salt"],
    ["quince", "Poached quince", 1, 10, "Almond cake, custard", "Quince cooked until it turns pink, on warm almond cake with cold custard"],
    ["chocolate", "Dark chocolate pot", 1, 10, "Olive oil, rye crumbs", "Dense and barely sweet, with good olive oil and crunchy rye crumbs"],
    ["cheese", "Two cheeses", 0, 14, "Oat crackers, pear chutney", "One hard and one soft, at room temperature, with oat crackers and pear chutney"],
  ]],
};
const SET_PRICE = 46;
const SET_TEXT = "Charred leeks, braised beef cheek, burnt honey tart";

const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = ["", "", "twenty", "thirty", "forty", "fifty"];
const words = (n) => n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? "-" + ONES[n % 10] : "");
const PRICE = { plain: String, dollar: (n) => `$${n}`, cents: (n) => `$${n}.00`, words };

const $ = (id) => document.getElementById(id);
function el(tag, cls, ...kids) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  node.append(...kids);
  return node;
}
const withId = (node, id) => ((node.id = id), node);
const field = (name) => $("menu").getAttribute(`data-lf-playground-field-${name}`) ?? "";

function line(heading, name, veg, price) {
  const h = el(heading, "", name);
  if (veg) h.append(el("span", "v", "v"));
  return el("div", "line", h, el("span", "dots"), el("span", "price", price));
}

function section(key, c) {
  if (key === "set")
    return withId(el("section", "set", line("h3", "Set dinner, three courses", 0, PRICE[c.price](SET_PRICE)), el("p", "desc", SET_TEXT)), "menu-set");
  const [title, dishes] = SECTIONS[key];
  const sec = withId(el("section", "sec", el("h3", "", title)), `menu-${key}`);
  for (const [id, name, veg, price, short, full] of dishes) {
    const dish = withId(el("div", "dish", line("h4", name, veg, PRICE[c.price](price))), `dish-${id}`);
    if (c.detail !== "name") dish.append(el("p", "desc", c.detail === "full" ? full : short));
    sec.append(dish);
  }
  return sec;
}

// Keep sections whole and in order; break where the two columns come out most even.
function split(keys) {
  const weight = (list) => list.reduce((sum, k) => sum + (k === "set" ? 2.3 : SECTIONS[k][1].length + 1.2), 0);
  let best = 1;
  const tallest = (i) => Math.max(weight(keys.slice(0, i)), weight(keys.slice(i)));
  for (let i = 2; i < keys.length; i++) if (tallest(i) < tallest(best)) best = i;
  return [keys.slice(0, best), keys.slice(best)];
}

function draw() {
  const c = Object.fromEntries(["columns", "price", "place", "detail", "first", "typeface", "name"].map((n) => [n, field(n)]));
  if (!PRICE[c.price]) return;
  const sheet = $("sheet");
  Object.assign(sheet.dataset, { columns: c.columns, price: c.price, place: c.place, type: c.typeface });

  const name = c.name.trim();
  const mast = withId(el("div", "mast", el("h2", "", name || "Dinner")), "menu-title");
  if (name) mast.append(el("p", "", "Dinner"));

  const body = el("div", "body");
  const inner = el("div", "inner");
  let keys = ["small", "mains", "veg", "dessert", "set"];
  keys = [c.first, ...keys.filter((k) => k !== c.first)];
  if (keys[0] === "set") inner.append(section(keys.shift(), c));
  const cols = el("div", "cols");
  for (const group of c.columns === "2" ? split(keys) : [keys])
    cols.append(el("div", "col", ...group.map((k) => section(k, c))));
  inner.append(cols);
  body.append(inner);
  sheet.replaceChildren(mast, body, withId(el("p", "foot", "v: vegetarian. Please tell us about any allergy before you order."), "menu-foot"));

  // Largest type that fits the sheet, then open the spacing to use what is left.
  const fits = () => inner.offsetHeight <= body.clientHeight && inner.scrollWidth <= inner.clientWidth;
  // One long column closes its gaps a little before its type gets smaller.
  let g = c.columns === "1" ? 0.75 : 1;
  let pt = 14;
  sheet.style.setProperty("--g", g);
  const size = () => sheet.style.setProperty("--size", `${(pt * 4) / 3}px`);
  for (size(); !fits() && pt > 7; size()) pt -= 0.25;
  while (g < 2.4) {
    sheet.style.setProperty("--g", g + 0.05);
    if (!fits()) break;
    g += 0.05;
  }
  sheet.style.setProperty("--g", g);

  const tight = pt < 10.5;
  const note = $("fit");
  note.textContent = `Dish names print at ${pt} pt${tight ? ", small for a dim room" : ""}`;
  note.classList.toggle("tight", tight);
  scale();
}

function scale() {
  const stage = $("stage");
  const style = getComputedStyle(stage);
  const w = stage.clientWidth - parseFloat(style.paddingLeft) * 2;
  const h = stage.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  const narrow = matchMedia("(width < 52rem)").matches;
  const k = field("size") === "actual" ? 1 : Math.min(1, w / 816, narrow ? 1 : h / 1056);
  $("paper").style.inlineSize = `${816 * k}px`;
  $("paper").style.blockSize = `${1056 * k}px`;
  $("sheet").style.transform = `scale(${k})`;
}

const changes = new MutationObserver(draw);
const resized = new ResizeObserver(scale);
document.addEventListener("lf-page-interface", () => {
  changes.observe($("menu"), { attributes: true });
  resized.observe($("stage"));
  draw();
});
document.body.addEventListener("click", (event) => {
  if (event.target.closest("#print")) window.print();
});
Promise.all([...document.fonts].map((f) => f.load())).then(draw);
