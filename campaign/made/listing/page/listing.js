// Each sentence is written in three tones; length and opening decide which appear.
const W = {
  open: {
    usual: {
      plain: "We are pleased to offer for sale this three-bedroom terraced house on Larch Road.",
      friendly: "We are delighted to bring to the market this well-presented three-bedroom terrace, ideally located on Larch Road.",
      warm: "We are thrilled to welcome to the market this truly charming three-bedroom terrace, a wonderful home on Larch Road.",
    },
    facts: {
      plain: "Three bedrooms, 85 square metres, freehold, £285,000.",
      friendly: "Three bedrooms, 85 square metres and a station six minutes’ walk away, for £285,000.",
      warm: "For £285,000 you get three bedrooms, a garden of your own and a station six minutes’ stroll away.",
    },
    room: {
      plain: "The kitchen runs the full width of the house and opens onto a south-facing garden.",
      friendly: "The kitchen is the room you’ll use most: it runs the full width of the house, with doors straight out to a south-facing garden.",
      warm: "On a bright morning the sun comes through the garden doors and right across the kitchen table, and that’s where you’ll want to be.",
    },
    buyer: {
      plain: "This house suits a buyer who wants three bedrooms and a garden within walking distance of the station.",
      friendly: "If you’ve outgrown your flat but still want to walk to the station, start here.",
      warm: "If the flat has got too small and you keep looking at other people’s gardens, come and see this one.",
    },
  },
  kitchen: {
    plain: "The kitchen is at the back. It is the full width of the house and opens onto a south-facing garden.",
    friendly: "At the back, a full-width kitchen has space for a proper table and doors out to a south-facing garden.",
    warm: "At the back, the kitchen stretches the full width of the house, with room for everyone round the table and doors out to a sunny garden.",
  },
  // when the opening has already described the kitchen
  kitchenMore: {
    plain: "It has space for a table for six. The units were fitted in 2021.",
    friendly: "There’s space for a table for six, and the units were fitted in 2021.",
    warm: "There’s room for six to sit down together, and the units, fitted in 2021, have plenty of life in them.",
  },
  // the same two, when the road sentences come just before them
  kitchenAfterRoad: {
    plain: "The kitchen is the full width of the house and opens onto a south-facing garden.",
    friendly: "That full-width kitchen has space for a proper table and doors out to a south-facing garden.",
    warm: "That kitchen stretches the full width of the house, with room for everyone round the table and doors out to a sunny garden.",
  },
  kitchenMoreAfterRoad: {
    plain: "The kitchen has space for a table for six. The units were fitted in 2021.",
    friendly: "The kitchen has space for a table for six, and the units were fitted in 2021.",
    warm: "The kitchen has room for six to sit down together, and the units, fitted in 2021, have plenty of life in them.",
  },
  living: {
    plain: "The living room is at the front, with a bay window and the original fireplace.",
    friendly: "The living room at the front keeps its bay window and original fireplace.",
    warm: "The living room still has its bay window and original fireplace, and it’s the room you’ll be glad of in winter.",
  },
  beds: {
    plain: "Upstairs are two double bedrooms, a single and the bathroom.",
    friendly: "Upstairs there are two doubles, a single that would make a good study, and the bathroom.",
    warm: "Upstairs are two good doubles, the bathroom, and a smaller room that’s just right for a cot or a desk.",
  },
  garden: {
    plain: "The garden is 12 metres long, with a patio, a lawn and a brick shed.",
    friendly: "The garden is 12 metres long, with a patio by the house, then lawn, then a brick shed for the bikes.",
    warm: "The garden goes back 12 metres: a patio for breakfast, a lawn to lie on, and a brick shed for the bikes and everything else.",
  },
  near: {
    plain: "The station is a six-minute walk away and the primary school is on the next street.",
    friendly: "The station is six minutes on foot, and the primary school is on the next street.",
    warm: "You can walk to the station in six minutes, and the primary school is only on the next street.",
  },
  // when the opening has already given the walk to the station
  nearSchool: {
    friendly: "The primary school is on the next street.",
    warm: "The primary school is only on the next street, so mornings needn’t be a rush.",
  },
  loft: {
    plain: "The loft is boarded.",
    friendly: "The loft is boarded, so there’s somewhere to put everything.",
    warm: "And the loft is boarded, so the Christmas decorations have a home too.",
  },
  practical: {
    plain: "Boiler fitted 2022. Double glazed throughout. EPC rating C. Council tax band B. No onward chain.",
    friendly: "The boiler was fitted in 2022, the windows are double glazed, the EPC rating is C, it’s council tax band B and there’s no onward chain.",
    warm: "The dull jobs are done: a new boiler in 2022 and double glazing throughout. The EPC rating is C, it’s council tax band B, and there’s no chain to wait for.",
  },
  road: {
    plain: "Larch Road is busy. Expect traffic noise in the front rooms at rush hour. The kitchen, garden and two of the bedrooms are at the back, away from it.",
    friendly: "Larch Road is busy, and you’ll hear the traffic in the front rooms at rush hour. The kitchen, the garden and two of the bedrooms are on the quieter side.",
    warm: "We’d rather you heard it from us: Larch Road is busy, and you’ll notice the traffic in the front rooms at rush hour. The kitchen, the garden and two of the bedrooms are at the back, where it’s quieter.",
  },
};

function compose({ opening, length, tone, road }) {
  const long = length === "long";
  const more = length !== "short";
  const saidStation = opening === "facts" && tone !== "plain";
  const s = (id, words) => ({ id: `say-${id}`, words: words[tone] });
  const at = (place) => road === place && s("road", W.road);
  const after = road === "early" ? "AfterRoad" : "";
  const kitchen =
    opening !== "room" ? s("kitchen", W[`kitchen${after}`])
    : more ? s("kitchen", W[`kitchenMore${after}`])
    : s("bedrooms", W.beds);
  const paragraphs = more
    ? [
        [s("opening", W.open[opening]), at("early"), kitchen],
        [s("living", W.living), s("bedrooms", W.beds), long && s("loft", W.loft)],
        [long && s("garden", W.garden), s("nearby", saidStation ? W.nearSchool : W.near)],
        [long && s("practical", W.practical), at("late")],
      ]
    : [[s("opening", W.open[opening]), at("early"), kitchen, at("late")]];
  return paragraphs.map((p) => p.filter(Boolean)).filter((p) => p.length);
}

const count = (text) => text.trim().split(/\s+/).length;
const host = () => document.getElementById("listing");
let shown = null; // sentence id -> words, as last drawn
let key = "";

function draw() {
  const get = (n) => host().getAttribute(`data-lf-playground-field-${n}`);
  const pick = { opening: get("opening"), length: get("length"), tone: get("tone"), road: get("road") };
  if (Object.values(pick).some((v) => !v)) return;
  const box = document.getElementById("your-words");
  const now = JSON.stringify(pick);
  if (now === key && box.childElementCount) return;
  key = now;
  const next = new Map();
  const paragraphs = compose(pick).map((sentences) => {
    const p = document.createElement("p");
    sentences.forEach(({ id, words }, i) => {
      const span = document.createElement("span");
      span.id = id;
      span.textContent = words;
      if (shown && shown.get(id) !== words) span.className = "fresh";
      next.set(id, words);
      if (i) p.append(" ");
      p.append(span);
    });
    return p;
  });
  box.replaceChildren(...paragraphs);
  shown = next;
  document.getElementById("your-count").textContent = `${count([...next.values()].join(" "))} words`;
  document.getElementById("rival-count").textContent = ["home-ashby", "home-marlow"]
    .map((id) => count([...document.querySelectorAll(`#${id} .desc p`)].map((p) => p.textContent).join(" ")))
    .join(" and ");
}

const observer = new MutationObserver(draw);
document.addEventListener("lf-page-interface", () => {
  observer.observe(host(), { attributes: true });
  draw();
});
