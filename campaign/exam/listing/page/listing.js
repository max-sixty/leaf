// The made-up house, told in three tones. An opening covers one topic; the rest of the
// description leaves that topic's own sentence out, so nothing is said twice.
const COPY = {
  plain: {
    open: {
      facts:
        "A three-bedroom mid-terrace house on Mill Road, built in 1894, with 936 sq ft over two floors. It is freehold, in council tax band B, with an energy rating of D.",
      room: "The kitchen is the largest room in the house. It was extended in 2019, is 18 ft long, and has a rooflight, space for a table for eight and doors to the garden.",
      place:
        "Easterby station is a nine-minute walk away, with trains to the city in 24 minutes. The Saturday market and two primary schools are closer.",
      moment:
        "The garden faces south-west and gets the sun until about eight on a summer evening. The kitchen doors open straight onto it.",
    },
    gist: {
      facts:
        "There are two double bedrooms, a single, a front room with a bay window and an extended kitchen. The garden is 36 ft long and faces south-west.",
      room: "There are also a front room with a bay window, two double bedrooms and a single. The garden is 36 ft long and faces south-west.",
      place:
        "The house has two double bedrooms, a single, a front room and an 18 ft kitchen. The garden is 36 ft long and faces south-west.",
      moment:
        "Inside there are two double bedrooms, a single, a front room with a bay window and an 18 ft kitchen, extended in 2019.",
    },
    kitchen: [
      "The kitchen was extended in 2019. It is 18 ft long, with a rooflight, space for a table for eight and doors to the garden.",
      "The oven, hob and dishwasher are included. The washing machine has its own cupboard.",
    ],
    rooms: [
      "The front room has a bay window and the original fireplace. Upstairs are two double bedrooms, a single, and a bathroom refitted in 2021.",
      "The fireplace works, and the chimney was swept last autumn. The main bedroom has fitted wardrobes. The single takes a full-length bed and a desk.",
    ],
    garden: [
      "The garden is 36 ft long, faces south-west and gets the sun until about eight on a summer evening.",
      "There is paving by the house, lawn beyond it and a brick shed with power. A back gate is used for bikes and bins.",
    ],
    place: [
      "Easterby station is a nine-minute walk, with trains to the city in 24 minutes. The Saturday market and two primary schools are closer.",
      "The supermarket is ten minutes on foot. Parking is on the street, and a residents’ permit is £45 a year.",
    ],
    road: [
      "Mill Road is a main road and is noisy at rush hour. You will hear it in the front room and the main bedroom.",
      "Both were given new double glazing in 2022. The kitchen, the garden and the other two bedrooms are at the back, where it is quieter.",
    ],
  },
  friendly: {
    open: {
      facts:
        "Here’s a three-bedroom mid-terrace on Mill Road, with 936 sq ft to live in. It was built in 1894, it’s freehold, and it’s in council tax band B with an energy rating of D.",
      room: "You’ll probably spend most of your time in the kitchen. It was extended in 2019, and at 18 ft long it has room to cook, a table for eight and doors out to the garden.",
      place:
        "You can walk to the station in nine minutes and be in the city 24 minutes later. The Saturday market and two primary schools are even nearer.",
      moment:
        "On a summer evening the garden has the sun until about eight. Open the kitchen doors and supper can go outside.",
    },
    gist: {
      facts:
        "You get two doubles and a single, a front room with a bay window, and a kitchen big enough to eat in. The 36 ft garden has the evening sun.",
      room: "There’s a front room with a bay window too, and two doubles and a single upstairs. The 36 ft garden has the evening sun.",
      place:
        "At home you get two doubles, a single, a front room, and an 18 ft kitchen that opens onto a sunny garden.",
      moment:
        "There’s plenty of room inside too: two doubles, a single, a front room with a bay window and an 18 ft kitchen.",
    },
    kitchen: [
      "The kitchen was extended in 2019, and it’s the room you’ll use most: 18 ft long, with a rooflight, space for a table for eight and doors to the garden.",
      "The oven, hob and dishwasher are staying. The washing machine has its own cupboard, so it’s out of your way.",
    ],
    rooms: [
      "The front room still has its bay window and original fireplace. Upstairs you’ll find two doubles, a single, and a bathroom that was redone in 2021.",
      "The fire works, and the chimney was swept last autumn. The main bedroom already has fitted wardrobes, and the single fits a proper bed and a desk.",
    ],
    garden: [
      "The garden is 36 ft long and faces south-west, so in summer it has the sun until about eight.",
      "There’s paving for a table, lawn for the children and a brick shed with power. Bikes and bins go out by the back gate.",
    ],
    place: [
      "The station is a nine-minute walk, and the city is 24 minutes by train. The Saturday market and two primary schools are even nearer.",
      "The supermarket is ten minutes on foot. You park on the street, and a residents’ permit is £45 a year.",
    ],
    road: [
      "One thing to know: Mill Road is busy, and at rush hour you’ll hear it in the front room and the main bedroom.",
      "Both got new double glazing in 2022, which helps. The kitchen, the garden and the other two bedrooms are at the back, where it’s quieter.",
    ],
  },
  warm: {
    open: {
      facts:
        "People have been coming home to this house on Mill Road since 1894. It has three bedrooms, 936 sq ft and a fire that still gets lit. It’s freehold, in council tax band B, with an energy rating of D.",
      room: "Everyone ends up in the kitchen. There’s light from above, a table for eight, and with the doors open you can talk to whoever is in the garden while you cook.",
      place:
        "On Saturdays you can walk to the market and be home while the bread is still warm. In the week, the station is nine minutes on foot and the city 24 by train, and two primary schools are nearer still.",
      moment:
        "It’s seven on a July evening, the kitchen doors are open and the sun is still on the back wall. Supper has moved outside again, and nobody is in a hurry to clear the table.",
    },
    gist: {
      facts:
        "There’s a kitchen made for long suppers and a front room for winter. Upstairs are two doubles and a single, and the 36 ft garden keeps the sun until about eight.",
      room: "When you want some peace, there’s a front room with a fireplace and a bay window. Upstairs are two doubles and a single, and the 36 ft garden keeps the sun until about eight.",
      place:
        "What you come home to is an 18 ft kitchen, a front room with a fireplace, two doubles and a single, and a garden that keeps the sun until about eight.",
      moment:
        "For the rest of the year there’s an 18 ft kitchen and a front room with a fireplace, with two doubles and a single upstairs.",
    },
    kitchen: [
      "Everyone ends up in the kitchen. It was extended in 2019, with a rooflight over the table, room for eight to sit round it and doors to the garden.",
      "The oven, hob and dishwasher are staying for you. The washing machine lives in a cupboard of its own.",
    ],
    rooms: [
      "In winter you’ll want the front room, with its bay window and the fireplace it was built with. Upstairs are two doubles, a single for a small person or a big desk, and a bathroom redone in 2021.",
      "The chimney was swept last autumn, so the first fire is ready when you are. The main bedroom has its wardrobes already fitted, so there’s one less thing to buy.",
    ],
    garden: [
      "The garden is 36 ft long and keeps the sun until about eight in summer, so supper tends to move outside.",
      "There’s lawn enough for a paddling pool, paving for the table, and a brick shed with power for whatever you’ve been meaning to make.",
    ],
    place: [
      "The Saturday market is close enough to get the bread home warm. The station is nine minutes on foot, the city is 24 by train, and two primary schools are nearer still.",
      "The supermarket is ten minutes’ walk for everything else. Parking is on the street, and a residents’ permit is £45 a year.",
    ],
    road: [
      "We’d rather you heard this from us: Mill Road is busy, and at rush hour you’ll know it in the front room and the main bedroom.",
      "Both were given new double glazing in 2022, which softens it. The kitchen, the garden and the other two bedrooms are at the back, and it feels like a different street.",
    ],
  },
};

const OPENS = { room: "kitchen", moment: "garden", place: "place", facts: "" };
const PARTS = ["open", "gist", "kitchen", "rooms", "garden", "place", "road"];

function describe({ opening, length, tone, road }) {
  const copy = COPY[tone];
  const text = { open: copy.open[opening], road: "" };
  if (length === "short") text.gist = copy.gist[opening];
  else
    for (const topic of ["kitchen", "rooms", "garden", "place"])
      text[topic] = [
        OPENS[opening] === topic ? "" : copy[topic][0],
        length === "long" ? copy[topic][1] : "",
      ]
        .filter(Boolean)
        .join(" ");
  if (road === "say") text.road = copy.road[0];
  if (road === "help") text.road = copy.road.join(" ");
  return text;
}

const words = (text) => text.split(/\s+/).filter(Boolean).length;
const host = () => document.getElementById("voice");

function draw() {
  const setting = (name) => host().getAttribute(`data-lf-playground-field-${name}`);
  const text = describe({
    opening: setting("opening"),
    length: setting("length"),
    tone: setting("tone"),
    road: setting("road"),
  });
  const box = document.getElementById("our-words");
  for (const part of PARTS) {
    const id = `our-${part}`;
    let line = document.getElementById(id);
    if (!line) {
      line = document.createElement("p");
      line.id = id;
      box.append(line);
    }
    const next = text[part] ?? "";
    if (line.textContent !== next) line.textContent = next;
    line.hidden = !next;
  }
  const count = words(PARTS.map((part) => text[part] ?? "").join(" "));
  const rivals = ["alder-words", "canal-words"].map((id) =>
    words(document.getElementById(id).textContent),
  );
  const note =
    setting("shows") === "results"
      ? "Search results cut every description after three lines, so changes further down don’t show."
      : `Yours is ${count} words. The rivals are ${rivals[0]} and ${rivals[1]}.`;
  const caption = document.getElementById("count");
  if (caption.textContent !== note) caption.textContent = note;
}

const observer = new MutationObserver(draw);
document.addEventListener("lf-page-interface", () => {
  observer.observe(host(), { attributes: true });
  draw();
});
