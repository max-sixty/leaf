export const GROUPS = {
  "bride-family": { label: "Bride’s Family", color: "#9a5b4f" },
  "groom-family": { label: "Groom’s Family", color: "#4f6d82" },
  "wedding-party": { label: "Wedding Party", color: "#7a638f" },
  "college": { label: "College Friends", color: "#4b7b63" },
  "work": { label: "Work & Studio", color: "#9c7438" },
  "neighbors": { label: "Childhood & Neighbors", color: "#687058" }
};

export const TABLES = [
  { id: 1, name: "Olive", area: "Window side · North-West" },
  { id: 2, name: "Cedar", area: "Window side · North" },
  { id: 3, name: "Sage", area: "Window side · North-East" },
  { id: 4, name: "Rosemary", area: "Garden side · East" },
  { id: 5, name: "Lavender", area: "Terrace side · South-West" },
  { id: 6, name: "Cypress", area: "Dance floor · South" },
  { id: 7, name: "Myrtle", area: "Dance floor · South-East" },
  { id: 8, name: "Laurel", area: "Terrace side · East" }
];

export const SEATS_PER_TABLE = 8;

export const GUESTS = [
  // Table 1 · Olive
  { id: "arthur-vance", name: "Arthur Vance", short: "Arthur V.", group: "bride-family", role: "Bride’s father", dietary: "" },
  { id: "diane-vance", name: "Diane Vance", short: "Diane V.", group: "bride-family", role: "Bride’s mother", dietary: "" },
  { id: "eleanor-vance", name: "Eleanor Vance", short: "Eleanor V.", group: "bride-family", role: "Bride’s grandmother", dietary: "Vegetarian" },
  { id: "robert-vance", name: "Robert Vance", short: "Robert V.", group: "bride-family", role: "Bride’s uncle", dietary: "" },
  { id: "martha-vance", name: "Martha Vance", short: "Martha V.", group: "bride-family", role: "Bride’s aunt", dietary: "" },
  { id: "claire-bennett", name: "Claire Bennett", short: "Claire B.", group: "bride-family", role: "Bride’s cousin", dietary: "" },
  { id: "david-bennett", name: "David Bennett", short: "David B.", group: "bride-family", role: "Cousin’s husband", dietary: "Gluten-free" },
  { id: "helen-cho", name: "Helen Cho", short: "Helen C.", group: "bride-family", role: "Godmother", dietary: "" },

  // Table 2 · Cedar
  { id: "bernard-hale", name: "Bernard Hale", short: "Bernard H.", group: "groom-family", role: "Groom’s grandfather", dietary: "" },
  { id: "evelyn-hale", name: "Evelyn Hale", short: "Evelyn H.", group: "groom-family", role: "Groom’s grandmother", dietary: "" },
  { id: "martin-hale", name: "Martin Hale", short: "Martin H.", group: "groom-family", role: "Groom’s father", dietary: "" },
  { id: "patricia-hale", name: "Patricia Hale", short: "Patricia H.", group: "groom-family", role: "Groom’s mother", dietary: "Pescatarian" },
  { id: "walter-chen", name: "Walter Chen", short: "Walter C.", group: "groom-family", role: "Groom’s uncle", dietary: "" },
  { id: "grace-chen", name: "Grace Chen", short: "Grace C.", group: "groom-family", role: "Groom’s aunt", dietary: "" },
  { id: "hannah-park", name: "Hannah Park", short: "Hannah P.", group: "groom-family", role: "Groom’s sister", dietary: "" },
  { id: "daniel-park", name: "Daniel Park", short: "Daniel P.", group: "groom-family", role: "Brother-in-law", dietary: "" },

  // Table 3 · Sage
  { id: "sophie-vance", name: "Sophie Vance", short: "Sophie V.", group: "wedding-party", role: "Maid of Honor", dietary: "" },
  { id: "maya-patel", name: "Maya Patel", short: "Maya P.", group: "wedding-party", role: "Bridesmaid", dietary: "Vegetarian" },
  { id: "samir-patel", name: "Samir Patel", short: "Samir P.", group: "wedding-party", role: "Groomsman", dietary: "" },
  { id: "liam-oconnor", name: "Liam O’Connor", short: "Liam O.", group: "wedding-party", role: "Best Man", dietary: "" },
  { id: "chloe-dubois", name: "Chloe Dubois", short: "Chloe D.", group: "wedding-party", role: "Bridesmaid", dietary: "" },
  { id: "noah-kim", name: "Noah Kim", short: "Noah K.", group: "wedding-party", role: "Groomsman", dietary: "Dairy-free" },
  { id: "zoe-alvarez", name: "Zoe Alvarez", short: "Zoe A.", group: "wedding-party", role: "Bridesmaid", dietary: "" },
  { id: "elijah-grant", name: "Elijah Grant", short: "Elijah G.", group: "wedding-party", role: "Officiant", dietary: "" },

  // Table 4 · Rosemary
  { id: "marcus-webb", name: "Marcus Webb", short: "Marcus W.", group: "college", role: "College roommate", dietary: "" },
  { id: "tessa-lin", name: "Tessa Lin", short: "Tessa L.", group: "college", role: "College friend", dietary: "Vegan" },
  { id: "lucas-meyer", name: "Lucas Meyer", short: "Lucas M.", group: "college", role: "Rowing teammate", dietary: "" },
  { id: "amara-diallo", name: "Amara Diallo", short: "Amara D.", group: "college", role: "Architecture studio", dietary: "" },
  { id: "ethan-ross", name: "Ethan Ross", short: "Ethan R.", group: "college", role: "College friend", dietary: "" },
  { id: "nina-kovacs", name: "Nina Kovacs", short: "Nina K.", group: "college", role: "College friend", dietary: "Gluten-free" },
  { id: "caleb-turner", name: "Caleb Turner", short: "Caleb T.", group: "college", role: "Debate partner", dietary: "" },
  { id: "isabel-cruz", name: "Isabel Cruz", short: "Isabel C.", group: "college", role: "College friend", dietary: "" },

  // Table 5 · Lavender
  { id: "owen-brooks", name: "Owen Brooks", short: "Owen B.", group: "college", role: "College friend", dietary: "" },
  { id: "priya-nair", name: "Priya Nair", short: "Priya N.", group: "college", role: "College friend", dietary: "Vegetarian" },
  { id: "leo-park", name: "Leo Park", short: "Leo P.", group: "groom-family", role: "Ring bearer (age 7)", dietary: "Kid’s meal" },
  { id: "gavin-price", name: "Gavin Price", short: "Gavin P.", group: "college", role: "College friend", dietary: "" },
  { id: "stella-morris", name: "Stella Morris", short: "Stella M.", group: "college", role: "College friend", dietary: "" },
  { id: "victor-silva", name: "Victor Silva", short: "Victor S.", group: "bride-family", role: "Bride’s cousin", dietary: "" },
  { id: "camila-silva", name: "Camila Silva", short: "Camila S.", group: "bride-family", role: "Cousin’s wife", dietary: "" },
  { id: "oliver-reed", name: "Oliver Reed", short: "Oliver R.", group: "groom-family", role: "Groom’s cousin", dietary: "" },

  // Table 6 · Cypress
  { id: "nadia-okafor", name: "Nadia Okafor", short: "Nadia O.", group: "work", role: "Design director", dietary: "" },
  { id: "simon-foster", name: "Simon Foster", short: "Simon F.", group: "work", role: "Senior architect", dietary: "" },
  { id: "rachel-gold", name: "Rachel Gold", short: "Rachel G.", group: "work", role: "Product lead", dietary: "Kosher-style" },
  { id: "tariq-hassan", name: "Tariq Hassan", short: "Tariq H.", group: "work", role: "Studio partner", dietary: "" },
  { id: "fiona-walsh", name: "Fiona Walsh", short: "Fiona W.", group: "work", role: "Copywriter", dietary: "" },
  { id: "kenji-sato", name: "Kenji Sato", short: "Kenji S.", group: "work", role: "Engineer", dietary: "" },
  { id: "megan-bell", name: "Megan Bell", short: "Megan B.", group: "bride-family", role: "Bride’s cousin", dietary: "" },
  { id: "jordan-bell", name: "Jordan Bell", short: "Jordan B.", group: "bride-family", role: "Cousin’s partner", dietary: "" },

  // Table 7 · Myrtle
  { id: "derek-moss", name: "Derek Moss", short: "Derek M.", group: "work", role: "Engineering lead", dietary: "" },
  { id: "alicia-vega", name: "Alicia Vega", short: "Alicia V.", group: "work", role: "UX researcher", dietary: "" },
  { id: "benjamin-ward", name: "Benjamin Ward", short: "Benjamin W.", group: "work", role: "Art director", dietary: "Nut allergy" },
  { id: "simone-clark", name: "Simone Clark", short: "Simone C.", group: "work", role: "Producer", dietary: "" },
  { id: "tobias-lind", name: "Tobias Lind", short: "Tobias L.", group: "neighbors", role: "Childhood friend", dietary: "" },
  { id: "ingrid-lind", name: "Ingrid Lind", short: "Ingrid L.", group: "neighbors", role: "Tobias’s wife", dietary: "" },
  { id: "paul-greene", name: "Paul Greene", short: "Paul G.", group: "neighbors", role: "High school friend", dietary: "" },
  { id: "lauren-greene", name: "Lauren Greene", short: "Lauren G.", group: "neighbors", role: "Paul’s wife", dietary: "" },

  // Table 8 · Laurel
  { id: "harold-sterling", name: "Harold Sterling", short: "Harold S.", group: "neighbors", role: "Family neighbor", dietary: "" },
  { id: "beatrice-sterling", name: "Beatrice Sterling", short: "Beatrice S.", group: "neighbors", role: "Family neighbor", dietary: "" },
  { id: "frank-morales", name: "Frank Morales", short: "Frank M.", group: "neighbors", role: "Next-door neighbor", dietary: "" },
  { id: "rosa-morales", name: "Rosa Morales", short: "Rosa M.", group: "neighbors", role: "Next-door neighbor", dietary: "Vegetarian" },
  { id: "graham-scott", name: "Graham Scott", short: "Graham S.", group: "neighbors", role: "Piano teacher", dietary: "" },
  { id: "miriam-scott", name: "Miriam Scott", short: "Miriam S.", group: "neighbors", role: "Graham’s wife", dietary: "" },
  { id: "audrey-kerr", name: "Audrey Kerr", short: "Audrey K.", group: "groom-family", role: "Groom’s aunt", dietary: "" },
  { id: "peter-kerr", name: "Peter Kerr", short: "Peter K.", group: "groom-family", role: "Groom’s uncle", dietary: "" }
];

export const RULES = [
  // Must NOT sit together (4 pairs — 2 start violated, 2 start clear)
  {
    id: "apart-vance-parents",
    type: "apart",
    guests: ["arthur-vance", "diane-vance"],
    reason: "Divorced parents — seat at different tables"
  },
  {
    id: "apart-marcus-tessa",
    type: "apart",
    guests: ["marcus-webb", "tessa-lin"],
    reason: "Recent breakup — keep at separate tables"
  },
  {
    id: "apart-walter-harold",
    type: "apart",
    guests: ["walter-chen", "harold-sterling"],
    reason: "Heated politics — do not seat together"
  },
  {
    id: "apart-nadia-derek",
    type: "apart",
    guests: ["nadia-okafor", "derek-moss"],
    reason: "Rival studio leads — keep at separate tables"
  },

  // Must sit together (5 pairs — 2 start violated, 3 start clear)
  {
    id: "together-eleanor-sophie",
    type: "together",
    guests: ["eleanor-vance", "sophie-vance"],
    reason: "Sophie assists Grandma Eleanor with mobility"
  },
  {
    id: "together-hannah-leo",
    type: "together",
    guests: ["hannah-park", "leo-park"],
    reason: "Parent and 7-year-old ring bearer"
  },
  {
    id: "together-bernard-evelyn",
    type: "together",
    guests: ["bernard-hale", "evelyn-hale"],
    reason: "Groom’s grandparents (married 58 years)"
  },
  {
    id: "together-maya-samir",
    type: "together",
    guests: ["maya-patel", "samir-patel"],
    reason: "Married couple in the wedding party"
  },
  {
    id: "together-owen-priya",
    type: "together",
    guests: ["owen-brooks", "priya-nair"],
    reason: "Engaged couple"
  }
];

export function createInitialSeating() {
  const tables = {};
  for (let t = 0; t < TABLES.length; t++) {
    const tableId = TABLES[t].id;
    tables[tableId] = GUESTS.slice(t * SEATS_PER_TABLE, (t + 1) * SEATS_PER_TABLE).map(
      (g) => g.id
    );
  }
  return { tables, unseated: [] };
}

export const GUEST_MAP = Object.fromEntries(GUESTS.map((g) => [g.id, g]));
export const TABLE_MAP = Object.fromEntries(TABLES.map((t) => [t.id, t]));
