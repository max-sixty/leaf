const FIELDS = [
  { id: "keywords", label: "Keywords", type: "text", placeholder: "Title, author, topic…", wide: true },
  { id: "title", label: "Title", type: "text", placeholder: "e.g. Beloved" },
  { id: "author", label: "Author / Creator", type: "text", placeholder: "e.g. Morrison" },
  { id: "subject", label: "Subject / Topic", type: "text", placeholder: "e.g. urban planning" },
  {
    id: "format",
    label: "Format",
    type: "select",
    options: [
      { value: "any", label: "Any format" },
      { value: "book", label: "Book" },
      { value: "ebook", label: "E-book" },
      { value: "audiobook", label: "Audiobook" },
      { value: "journal", label: "Journal / Article" },
      { value: "film", label: "Film / DVD" },
    ],
  },
  {
    id: "availability",
    label: "Availability",
    type: "select",
    options: [
      { value: "any", label: "Any status" },
      { value: "on-shelf", label: "On shelf now" },
      { value: "online", label: "Online / instant" },
      { value: "borrowable", label: "Borrowable (excl. ref.)" },
    ],
  },
  {
    id: "branch",
    label: "Branch / Location",
    type: "select",
    options: [
      { value: "all", label: "All branches" },
      { value: "central", label: "Central Library" },
      { value: "northside", label: "Northside" },
      { value: "eastwood", label: "Eastwood" },
      { value: "westgate", label: "Westgate" },
      { value: "digital", label: "Digital Collection" },
    ],
  },
  {
    id: "language",
    label: "Language",
    type: "select",
    options: [
      { value: "any", label: "Any language" },
      { value: "english", label: "English" },
      { value: "spanish", label: "Spanish" },
      { value: "french", label: "French" },
      { value: "german", label: "German" },
      { value: "japanese", label: "Japanese" },
    ],
  },
  { id: "year_from", label: "Year from", type: "number", placeholder: "Any (e.g. 2020)" },
  { id: "year_to", label: "Year to", type: "number", placeholder: "Any (e.g. 2027)" },
  {
    id: "audience",
    label: "Audience",
    type: "select",
    options: [
      { value: "any", label: "Any audience" },
      { value: "adult", label: "Adult" },
      { value: "ya", label: "Young Adult" },
      { value: "children", label: "Children" },
      { value: "academic", label: "Academic / Research" },
    ],
  },
  { id: "isbn", label: "ISBN / ISSN", type: "text", placeholder: "e.g. 978-1400033416" },
  { id: "call_number", label: "Call number", type: "text", placeholder: "e.g. PS3563" },
  {
    id: "sort",
    label: "Sort order",
    type: "select",
    options: [
      { value: "relevance", label: "Relevance" },
      { value: "newest", label: "Newest first" },
      { value: "oldest", label: "Oldest first" },
      { value: "title", label: "Title A–Z" },
      { value: "author", label: "Author A–Z" },
    ],
  },
];

const EXAMPLES = {
  "northside-audiobook": {
    name: "Weekend audiobook at Northside",
    goal: "Find a mystery audiobook on the shelf today at Northside, newest first.",
    query: {
      keywords: "mystery",
      format: "audiobook",
      availability: "on-shelf",
      branch: "northside",
      sort: "newest",
    },
  },
  "spanish-urban": {
    name: "Recent urban-planning articles in Spanish",
    goal: "Find academic urban-planning material in Spanish published since 2020, available online.",
    query: {
      subject: "urban planning",
      language: "spanish",
      year_from: "2020",
      availability: "online",
      audience: "academic",
    },
  },
  "beloved-isbn": {
    name: "Verify a specific edition of Beloved",
    goal: "Check whether Central Library holds the 2004 paperback of Beloved (ISBN 978-1400033416, call no. PS3563).",
    query: {
      title: "Beloved",
      author: "Morrison",
      isbn: "978-1400033416",
      call_number: "PS3563",
      branch: "central",
    },
  },
  "blank-defaults": {
    name: "Blank (your defaults)",
    goal: "See the form exactly as a patron first sees it, using only your chosen starting values.",
    query: {},
  },
};

const CATALOGUE = [
  // Mystery / Northside audiobooks + near misses
  {
    id: "rec-01",
    title: "Everyone in My Family Has Killed Someone",
    author: "Benjamin Stevenson",
    subjects: ["mystery", "crime fiction", "humor"],
    format: "audiobook",
    availability: "on-shelf",
    branch: "northside",
    language: "english",
    year: 2023,
    audience: "adult",
    isbn: "978-0063279285",
    call_number: "FIC STE",
  },
  {
    id: "rec-02",
    title: "The Maid",
    author: "Nita Prose",
    subjects: ["mystery", "cozy mystery", "hotel"],
    format: "audiobook",
    availability: "on-shelf",
    branch: "northside",
    language: "english",
    year: 2022,
    audience: "adult",
    isbn: "978-0593456507",
    call_number: "FIC PRO",
  },
  {
    id: "rec-03",
    title: "The Thursday Murder Club",
    author: "Richard Osman",
    subjects: ["mystery", "detective", "retirement"],
    format: "audiobook",
    availability: "on-shelf",
    branch: "northside",
    language: "english",
    year: 2020,
    audience: "adult",
    isbn: "978-0593289167",
    call_number: "FIC OSM",
  },
  {
    id: "rec-04",
    title: "The Cuckoo's Calling",
    author: "Robert Galbraith",
    subjects: ["mystery", "detective", "london"],
    format: "audiobook",
    availability: "checked-out",
    branch: "northside",
    language: "english",
    year: 2013,
    audience: "adult",
    isbn: "978-1478926849",
    call_number: "FIC GAL",
  },
  {
    id: "rec-05",
    title: "The Bullet That Missed",
    author: "Richard Osman",
    subjects: ["mystery", "detective"],
    format: "book",
    availability: "on-shelf",
    branch: "northside",
    language: "english",
    year: 2022,
    audience: "adult",
    isbn: "978-0593299395",
    call_number: "FIC OSM",
  },
  {
    id: "rec-06",
    title: "Still Life",
    author: "Louise Penny",
    subjects: ["mystery", "inspector gamache"],
    format: "audiobook",
    availability: "on-shelf",
    branch: "central",
    language: "english",
    year: 2019,
    audience: "adult",
    isbn: "978-1250241832",
    call_number: "FIC PEN",
  },
  {
    id: "rec-07",
    title: "Vera Wong's Unsolicited Advice for Murderers",
    author: "Jesse Q. Sutanto",
    subjects: ["mystery", "cozy mystery", "san francisco"],
    format: "audiobook",
    availability: "online",
    branch: "digital",
    language: "english",
    year: 2023,
    audience: "adult",
    isbn: "978-0593546178",
    call_number: "EAUDIO SUT",
  },

  // Urban planning / Spanish / Academic + near misses
  {
    id: "rec-08",
    title: "Ciudades caminables y movilidad sostenible",
    author: "Elena Morales Ríos",
    subjects: ["urban planning", "mobility", "sustainability"],
    format: "journal",
    availability: "online",
    branch: "digital",
    language: "spanish",
    year: 2024,
    audience: "academic",
    isbn: "ISSN 2445-8812",
    call_number: "HT166 .M67",
  },
  {
    id: "rec-09",
    title: "Vivienda pública y tejido urbano en América Latina",
    author: "Carlos Mendoza & Sofía Vargas",
    subjects: ["urban planning", "public housing", "latin america"],
    format: "ebook",
    availability: "online",
    branch: "digital",
    language: "spanish",
    year: 2022,
    audience: "academic",
    isbn: "978-8490979129",
    call_number: "HD7305.5 .M46",
  },
  {
    id: "rec-10",
    title: "Espacio público y clima urbano: guía de investigación",
    author: "Lucía Herrera",
    subjects: ["urban planning", "climate", "public space"],
    format: "journal",
    availability: "online",
    branch: "digital",
    language: "spanish",
    year: 2021,
    audience: "academic",
    isbn: "ISSN 1889-7204",
    call_number: "HT169 .H47",
  },
  {
    id: "rec-11",
    title: "Planificación metropolitana en el siglo XX",
    author: "Javier Salgado",
    subjects: ["urban planning", "history"],
    format: "ebook",
    availability: "online",
    branch: "digital",
    language: "spanish",
    year: 2008,
    audience: "academic",
    isbn: "978-8425221842",
    call_number: "HT166 .S25",
  },
  {
    id: "rec-12",
    title: "Barrios vivos: crónicas de calle y arquitectura",
    author: "Martín Delgado",
    subjects: ["urban planning", "essays", "architecture"],
    format: "ebook",
    availability: "online",
    branch: "digital",
    language: "spanish",
    year: 2023,
    audience: "adult",
    isbn: "978-8419234100",
    call_number: "NA9031 .D45",
  },
  {
    id: "rec-13",
    title: "Walkable City Rules: 101 Steps to Making Better Places",
    author: "Jeff Speck",
    subjects: ["urban planning", "walkability", "transit"],
    format: "ebook",
    availability: "online",
    branch: "digital",
    language: "english",
    year: 2023,
    audience: "academic",
    isbn: "978-1610918985",
    call_number: "HT166 .S635",
  },
  {
    id: "rec-14",
    title: "Atlas de infraestructura verde urbana",
    author: "Patricia Domínguez",
    subjects: ["urban planning", "ecology"],
    format: "book",
    availability: "on-shelf",
    branch: "central",
    language: "spanish",
    year: 2024,
    audience: "academic",
    isbn: "978-8437645123",
    call_number: "HT241 .D66",
  },

  // Toni Morrison / Beloved editions + near misses
  {
    id: "rec-15",
    title: "Beloved (Vintage International ed.)",
    author: "Toni Morrison",
    subjects: ["historical fiction", "american literature", "ohio"],
    format: "book",
    availability: "on-shelf",
    branch: "central",
    language: "english",
    year: 2004,
    audience: "adult",
    isbn: "978-1400033416",
    call_number: "PS3563.O8749 B45 2004",
  },
  {
    id: "rec-16",
    title: "Beloved (First edition hardcover)",
    author: "Toni Morrison",
    subjects: ["historical fiction", "american literature"],
    format: "book",
    availability: "checked-out",
    branch: "central",
    language: "english",
    year: 1987,
    audience: "adult",
    isbn: "978-0394535975",
    call_number: "PS3563.O8749 B45 1987",
  },
  {
    id: "rec-17",
    title: "Beloved",
    author: "Toni Morrison",
    subjects: ["historical fiction", "american literature"],
    format: "audiobook",
    availability: "on-shelf",
    branch: "eastwood",
    language: "english",
    year: 2007,
    audience: "adult",
    isbn: "978-0739340929",
    call_number: "PS3563.O8749 B45a",
  },
  {
    id: "rec-18",
    title: "Song of Solomon",
    author: "Toni Morrison",
    subjects: ["american literature", "family saga"],
    format: "book",
    availability: "on-shelf",
    branch: "central",
    language: "english",
    year: 2004,
    audience: "adult",
    isbn: "978-1400033423",
    call_number: "PS3563.O8749 S66",
  },

  // General catalogue breadth
  {
    id: "rec-19",
    title: "The Wild Robot",
    author: "Peter Brown",
    subjects: ["adventure", "robots", "nature"],
    format: "book",
    availability: "on-shelf",
    branch: "westgate",
    language: "english",
    year: 2016,
    audience: "children",
    isbn: "978-0316382007",
    call_number: "J FIC BRO",
  },
  {
    id: "rec-20",
    title: "A Wizard's Guide to Defensive Baking",
    author: "T. Kingfisher",
    subjects: ["fantasy", "baking", "magic"],
    format: "ebook",
    availability: "online",
    branch: "digital",
    language: "english",
    year: 2020,
    audience: "ya",
    isbn: "978-1614505242",
    call_number: "YA FIC KIN",
  },
  {
    id: "rec-21",
    title: "Les Quatre Cents Coups (The 400 Blows)",
    author: "François Truffaut",
    subjects: ["cinema", "french new wave", "coming of age"],
    format: "film",
    availability: "on-shelf",
    branch: "central",
    language: "french",
    year: 1959,
    audience: "adult",
    isbn: "978-1604651430",
    call_number: "DVD PN1997 .Q38",
  },
  {
    id: "rec-22",
    title: "Before the Coffee Gets Cold",
    author: "Toshikazu Kawaguchi",
    subjects: ["time travel", "tokyo", "magical realism"],
    format: "book",
    availability: "on-shelf",
    branch: "eastwood",
    language: "japanese",
    year: 2019,
    audience: "adult",
    isbn: "978-1335430991",
    call_number: "PL872.5 .A93",
  },
  {
    id: "rec-23",
    title: "Die Vermessung der Welt",
    author: "Daniel Kehlmann",
    subjects: ["historical fiction", "science", "biography"],
    format: "book",
    availability: "on-shelf",
    branch: "central",
    language: "german",
    year: 2005,
    audience: "adult",
    isbn: "978-3498035280",
    call_number: "PT2671.E32 V47",
  },
  {
    id: "rec-24",
    title: "Designing Data-Intensive Applications",
    author: "Martin Kleppmann",
    subjects: ["databases", "distributed systems", "software engineering"],
    format: "ebook",
    availability: "online",
    branch: "digital",
    language: "english",
    year: 2017,
    audience: "academic",
    isbn: "978-1449373320",
    call_number: "QA76.9.D3 K57",
  },
  {
    id: "rec-25",
    title: "Braiding Sweetgrass",
    author: "Robin Wall Kimmerer",
    subjects: ["botany", "ecology", "indigenous knowledge"],
    format: "audiobook",
    availability: "online",
    branch: "digital",
    language: "english",
    year: 2016,
    audience: "adult",
    isbn: "978-1571313560",
    call_number: "QK50 .K56",
  },
  {
    id: "rec-26",
    title: "Salt, Fat, Acid, Heat",
    author: "Samin Nosrat",
    subjects: ["cooking", "food science"],
    format: "book",
    availability: "on-shelf",
    branch: "westgate",
    language: "english",
    year: 2017,
    audience: "adult",
    isbn: "978-1476753836",
    call_number: "TX651 .N67",
  },
];

const LABEL_MAP = {
  format: {
    any: "Any format",
    book: "Book",
    ebook: "E-book",
    audiobook: "Audiobook",
    journal: "Journal / Article",
    film: "Film / DVD",
  },
  availability: {
    any: "Any status",
    "on-shelf": "On shelf",
    online: "Online",
    borrowable: "Borrowable",
    "checked-out": "Checked out",
  },
  branch: {
    all: "All branches",
    central: "Central Library",
    northside: "Northside",
    eastwood: "Eastwood",
    westgate: "Westgate",
    digital: "Digital Collection",
  },
  language: {
    any: "Any language",
    english: "English",
    spanish: "Spanish",
    french: "French",
    german: "German",
    japanese: "Japanese",
  },
  audience: {
    any: "Any audience",
    adult: "Adult",
    ya: "Young Adult",
    children: "Children",
    academic: "Academic / Research",
  },
  sort: {
    relevance: "Relevance",
    newest: "Newest first",
    oldest: "Oldest first",
    title: "Title A–Z",
    author: "Author A–Z",
  },
};

function isEmptyDefault(fieldId, val) {
  if (!val) return true;
  if (fieldId === "branch") return val === "all";
  if (fieldId === "sort") return val === "relevance";
  return val === "any";
}

function readConfig() {
  const form = document.getElementById("config-form");
  const config = {};
  for (const f of FIELDS) {
    const placeEl = form?.querySelector(`input[name="place_${f.id}"]:checked`);
    const defEl = form?.querySelector(`[name="default_${f.id}"]`);
    config[f.id] = {
      place: placeEl ? placeEl.value : "stay",
      defaultValue: defEl ? defEl.value : "",
    };
  }
  return config;
}

function readExampleKey() {
  const sceneForm = document.getElementById("scene-form");
  const checked = sceneForm?.querySelector('input[name="example"]:checked');
  return checked ? checked.value : "northside-audiobook";
}

function filterRecords(values) {
  const kw = (values.keywords || "").trim().toLowerCase();
  const title = (values.title || "").trim().toLowerCase();
  const author = (values.author || "").trim().toLowerCase();
  const subject = (values.subject || "").trim().toLowerCase();
  const isbn = (values.isbn || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  const callNum = (values.call_number || "").trim().toLowerCase();
  const yFrom = values.year_from ? parseInt(values.year_from, 10) : null;
  const yTo = values.year_to ? parseInt(values.year_to, 10) : null;

  const matched = CATALOGUE.filter((rec) => {
    if (kw) {
      const hay = `${rec.title} ${rec.author} ${rec.subjects.join(" ")} ${rec.isbn} ${rec.call_number}`.toLowerCase();
      const terms = kw.split(/\s+/).filter(Boolean);
      if (!terms.every((t) => hay.includes(t))) return false;
    }
    if (title && !rec.title.toLowerCase().includes(title)) return false;
    if (author && !rec.author.toLowerCase().includes(author)) return false;
    if (subject && !rec.subjects.some((s) => s.toLowerCase().includes(subject))) return false;
    if (values.format && values.format !== "any" && rec.format !== values.format) return false;
    if (values.availability && values.availability !== "any") {
      if (values.availability === "borrowable") {
        if (rec.availability === "checked-out") return false;
      } else if (rec.availability !== values.availability) {
        return false;
      }
    }
    if (values.branch && values.branch !== "all" && rec.branch !== values.branch) return false;
    if (values.language && values.language !== "any" && rec.language !== values.language) return false;
    if (yFrom && !Number.isNaN(yFrom) && rec.year < yFrom) return false;
    if (yTo && !Number.isNaN(yTo) && rec.year > yTo) return false;
    if (values.audience && values.audience !== "any" && rec.audience !== values.audience) return false;
    if (isbn) {
      const recIsbn = rec.isbn.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (!recIsbn.includes(isbn)) return false;
    }
    if (callNum && !rec.call_number.toLowerCase().includes(callNum)) return false;
    return true;
  });

  const sort = values.sort || "relevance";
  const sorted = [...matched];
  if (sort === "newest") sorted.sort((a, b) => b.year - a.year);
  else if (sort === "oldest") sorted.sort((a, b) => a.year - b.year);
  else if (sort === "title") sorted.sort((a, b) => a.title.localeCompare(b.title));
  else if (sort === "author") sorted.sort((a, b) => a.author.localeCompare(b.author));
  return sorted;
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatFieldValue(fieldId, val) {
  if (LABEL_MAP[fieldId] && LABEL_MAP[fieldId][val]) {
    return LABEL_MAP[fieldId][val];
  }
  return val;
}

// App state for the live preview form
let currentExampleKey = null;
let liveValues = {};
let userEditedLive = false;
let foldedOpen = false;
let lastConfigKey = "";

function buildLiveValuesForExample(config, exampleKey) {
  const ex = EXAMPLES[exampleKey] || EXAMPLES["blank-defaults"];
  const vals = {};
  for (const f of FIELDS) {
    if (config[f.id].place === "drop") {
      vals[f.id] = f.id === "branch" ? "all" : f.id === "sort" ? "relevance" : f.type === "select" ? "any" : "";
    } else if (Object.prototype.hasOwnProperty.call(ex.query, f.id)) {
      vals[f.id] = ex.query[f.id];
    } else {
      vals[f.id] = config[f.id].defaultValue;
    }
  }
  return vals;
}

function updateConfigVisuals(config) {
  let stayCount = 0;
  let foldCount = 0;
  let dropCount = 0;
  const stayNames = [];
  const foldNames = [];
  const dropNames = [];
  const customDefaults = [];

  for (const f of FIELDS) {
    const c = config[f.id];
    const row = document.getElementById(`row-${f.id}`);
    if (row) {
      row.classList.toggle("is-dropped", c.place === "drop");
    }
    if (c.place === "stay") {
      stayCount++;
      stayNames.push(f.label);
    } else if (c.place === "fold") {
      foldCount++;
      foldNames.push(f.label);
    } else {
      dropCount++;
      dropNames.push(f.label);
    }
    if (c.place !== "drop" && !isEmptyDefault(f.id, c.defaultValue)) {
      customDefaults.push(`${f.label}=${formatFieldValue(f.id, c.defaultValue)}`);
    }
  }

  const stayEl = document.getElementById("tally-stay");
  const foldEl = document.getElementById("tally-fold");
  const dropEl = document.getElementById("tally-drop");
  if (stayEl) stayEl.textContent = `${stayCount} stay`;
  if (foldEl) foldEl.textContent = `${foldCount} folded`;
  if (dropEl) dropEl.textContent = `${dropCount} dropped`;

  const summaryOut = document.getElementById("config-summary");
  if (summaryOut) {
    const parts = [
      `Stay (${stayCount}): ${stayNames.join(", ") || "none"}`,
      `Folded (${foldCount}): ${foldNames.join(", ") || "none"}`,
      `Dropped (${dropCount}): ${dropNames.join(", ") || "none"}`,
    ];
    if (customDefaults.length > 0) {
      parts.push(`Non-default starts: ${customDefaults.join("; ")}`);
    }
    summaryOut.textContent = parts.join(" | ");
  }
}

function renderFieldControl(f, val, defaultVal) {
  const isActive = !isEmptyDefault(f.id, val);
  const wideClass = f.wide ? " is-wide" : "";
  const activeClass = isActive ? " is-active" : "";
  const defTag = !isEmptyDefault(f.id, defaultVal)
    ? `<span class="live-field-default-tag">starts: ${escapeHtml(formatFieldValue(f.id, defaultVal))}</span>`
    : "";

  let controlHtml = "";
  if (f.type === "select") {
    const opts = f.options
      .map(
        (o) =>
          `<option value="${escapeHtml(o.value)}"${o.value === val ? " selected" : ""}>${escapeHtml(o.label)}</option>`
      )
      .join("");
    controlHtml = `<select id="live-input-${f.id}" class="live-field-input" data-live-field="${f.id}">${opts}</select>`;
  } else {
    const inputType = f.type === "number" ? "number" : "text";
    controlHtml = `<input id="live-input-${f.id}" class="live-field-input" type="${inputType}" data-live-field="${f.id}" value="${escapeHtml(val || "")}" placeholder="${escapeHtml(f.placeholder || "")}">`;
  }

  return `<div id="live-field-${f.id}" class="live-field${wideClass}${activeClass}">
    <label class="live-field-label" for="live-input-${f.id}">
      <span>${escapeHtml(f.label)}</span>
      ${defTag}
    </label>
    ${controlHtml}
  </div>`;
}

function renderBannerAndResults(config, exampleKey) {
  const ex = EXAMPLES[exampleKey] || EXAMPLES["blank-defaults"];
  const queryKeys = Object.keys(ex.query);
  const visibleUsed = [];
  const foldedUsed = [];
  const droppedUsed = [];

  for (const k of queryKeys) {
    const f = FIELDS.find((x) => x.id === k);
    if (!f) continue;
    const place = config[k].place;
    if (place === "stay") visibleUsed.push(f.label);
    else if (place === "fold") foldedUsed.push(f.label);
    else droppedUsed.push(f.label);
  }

  // Compare results against ideal full-query results when running an example search
  const effectiveValues = {};
  for (const f of FIELDS) {
    effectiveValues[f.id] =
      config[f.id].place === "drop"
        ? f.id === "branch"
          ? "all"
          : f.id === "sort"
            ? "relevance"
            : f.type === "select"
              ? "any"
              : ""
        : liveValues[f.id];
  }

  const results = filterRecords(effectiveValues);
  const idealIds =
    queryKeys.length > 0 && !userEditedLive
      ? new Set(filterRecords(ex.query).map((r) => r.id))
      : null;

  const extraCount =
    idealIds && droppedUsed.length > 0
      ? results.filter((r) => !idealIds.has(r.id)).length
      : 0;

  // Update scenario banner
  const bannerEl = document.getElementById("scenario-banner");
  if (bannerEl) {
    let badges = "";
    if (queryKeys.length === 0) {
      const nonEmptyDefs = FIELDS.filter(
        (f) => config[f.id].place !== "drop" && !isEmptyDefault(f.id, config[f.id].defaultValue)
      );
      badges =
        nonEmptyDefs.length > 0
          ? `<span class="cov-badge cov-ok">${nonEmptyDefs.length} starting filter${nonEmptyDefs.length === 1 ? "" : "s"} active</span>`
          : `<span class="cov-badge cov-ok">All starting values open</span>`;
    } else {
      if (droppedUsed.length === 0 && foldedUsed.length === 0) {
        badges += `<span class="cov-badge cov-ok">All ${queryKeys.length} search criteria visible</span>`;
      } else {
        if (visibleUsed.length > 0) {
          badges += `<span class="cov-badge cov-ok">${visibleUsed.length} visible</span>`;
        }
        if (foldedUsed.length > 0) {
          badges += `<span class="cov-badge cov-warn">${foldedUsed.length} folded (${escapeHtml(foldedUsed.join(", "))})</span>`;
        }
        if (droppedUsed.length > 0) {
          badges += `<span class="cov-badge cov-drop">${droppedUsed.length} dropped (${escapeHtml(droppedUsed.join(", "))})</span>`;
        }
      }
      if (extraCount > 0) {
        badges += `<span class="cov-detail">+${extraCount} unmatched record${extraCount === 1 ? "" : "s"} leaked in</span>`;
      }
      if (userEditedLive) {
        badges += `<span class="cov-detail">Edited live</span>`;
      }
    }

    bannerEl.innerHTML = `
      <p class="scenario-goal"><strong>${escapeHtml(ex.name)}:</strong> ${escapeHtml(ex.goal)}</p>
      <div class="coverage-row">${badges}</div>
    `;
  }

  // Update results card
  const resultsEl = document.getElementById("live-results");
  if (resultsEl) {
    const activeChips = [];
    for (const f of FIELDS) {
      if (config[f.id].place === "drop") continue;
      const v = effectiveValues[f.id];
      if (!isEmptyDefault(f.id, v)) {
        activeChips.push(`<span class="filter-chip">${escapeHtml(f.label)}: ${escapeHtml(formatFieldValue(f.id, v))}</span>`);
      }
    }

    const sortLabel = formatFieldValue("sort", effectiveValues.sort || "relevance");
    const chipsHtml = activeChips.length
      ? `<div class="active-chips">${activeChips.join("")}</div>`
      : "";

    let listHtml = "";
    if (results.length === 0) {
      listHtml = `<div class="no-results">No catalogue records match these filters. Try clearing a field or resetting to your defaults.</div>`;
    } else {
      listHtml = `<div class="results-list">${results
        .slice(0, 12)
        .map((rec) => {
          const isExtra = idealIds && droppedUsed.length > 0 && !idealIds.has(rec.id);
          const availClass =
            rec.availability === "on-shelf"
              ? "avail-on-shelf"
              : rec.availability === "online"
                ? "avail-online"
                : "avail-checked-out";
          return `<article id="preview-${rec.id}" class="record-item${isExtra ? " is-extra" : ""}">
            <div class="record-top">
              <h3 class="record-title">${escapeHtml(rec.title)}</h3>
              <span class="record-year">${rec.year}</span>
            </div>
            <div class="record-author">${escapeHtml(rec.author)}</div>
            <div class="record-meta">
              <span class="rec-badge ${availClass}">${escapeHtml(formatFieldValue("availability", rec.availability))}</span>
              <span class="rec-badge">${escapeHtml(formatFieldValue("format", rec.format))}</span>
              <span class="rec-badge">${escapeHtml(formatFieldValue("branch", rec.branch))}</span>
              <span class="rec-badge">${escapeHtml(formatFieldValue("language", rec.language))}</span>
              <span class="rec-badge">${escapeHtml(formatFieldValue("audience", rec.audience))}</span>
              ${isExtra ? `<span class="rec-badge extra-badge">Shown because filter dropped</span>` : ""}
            </div>
            <div class="record-ids">${escapeHtml(rec.call_number)} · ${escapeHtml(rec.isbn)}</div>
          </article>`;
        })
        .join("")}</div>`;
    }

    const showingNote =
      results.length > 12 ? `Showing 12 of ${results.length} matching records` : `${results.length} of ${CATALOGUE.length} records match`;

    resultsEl.innerHTML = `
      <div class="results-header">
        <span class="results-count">${showingNote}</span>
        <span class="results-sort-note">Sorted by ${escapeHtml(sortLabel)}</span>
      </div>
      ${chipsHtml}
      ${listHtml}
    `;
  }
}

function renderPreviewFull(config, exampleKey) {
  const mount = document.getElementById("preview-mount");
  if (!mount) return;

  const stayFields = FIELDS.filter((f) => config[f.id].place === "stay");
  const foldFields = FIELDS.filter((f) => config[f.id].place === "fold");

  const activeFoldedCount = foldFields.filter((f) => !isEmptyDefault(f.id, liveValues[f.id])).length;

  const visibleHtml =
    stayFields.length > 0
      ? `<div class="live-fields-grid">${stayFields
          .map((f) => renderFieldControl(f, liveValues[f.id], config[f.id].defaultValue))
          .join("")}</div>`
      : foldFields.length > 0
        ? `<p class="cov-detail" style="margin:0 0 8px">No fields are visible upfront—every active field is folded below.</p>`
        : `<div class="empty-form-msg">All 14 fields are dropped. Keep at least one field visible or folded so patrons can search.</div>`;

  const foldedHtml =
    foldFields.length > 0
      ? `<details id="live-folded-details" class="folded-disclosure"${foldedOpen ? " open" : ""}>
          <summary class="folded-summary">
            <span class="folded-summary-left">
              <span class="folded-caret" aria-hidden="true">&#9654;</span>
              More search options (${foldFields.length})
            </span>
            ${activeFoldedCount > 0 ? `<span class="folded-active-badge">${activeFoldedCount} active</span>` : ""}
          </summary>
          <div class="folded-body">
            <div class="live-fields-grid">
              ${foldFields.map((f) => renderFieldControl(f, liveValues[f.id], config[f.id].defaultValue)).join("")}
            </div>
          </div>
        </details>`
      : "";

  mount.innerHTML = `
    <div id="scenario-banner" class="scenario-banner" aria-live="polite"></div>
    <section id="live-search-form" class="live-form-card" role="search" aria-label="Resulting library search form">
      <div class="live-form-header">
        <h2 class="live-form-title">Resulting search form</h2>
        <div class="live-form-tools">
          <button type="button" id="btn-apply-example" class="mini-btn">Re-apply example</button>
          <button type="button" id="btn-reset-defaults" class="mini-btn">Reset to defaults</button>
        </div>
      </div>
      <div class="live-form-body">
        ${visibleHtml}
        ${foldedHtml}
      </div>
    </section>
    <section id="live-results" class="results-card" aria-label="Example search results"></section>
  `;

  renderBannerAndResults(config, exampleKey);
}

function syncFromPlayground(forceExampleReload = false) {
  const config = readConfig();
  const exampleKey = readExampleKey();
  updateConfigVisuals(config);

  const configKey = JSON.stringify(config);
  const exampleChanged = exampleKey !== currentExampleKey;

  if (exampleChanged || forceExampleReload) {
    currentExampleKey = exampleKey;
    userEditedLive = false;
    liveValues = buildLiveValuesForExample(config, exampleKey);
    const ex = EXAMPLES[exampleKey] || EXAMPLES["blank-defaults"];
    foldedOpen = Object.keys(ex.query).some((k) => config[k] && config[k].place === "fold");
    lastConfigKey = configKey;
    renderPreviewFull(config, exampleKey);
    return;
  }

  if (configKey !== lastConfigKey) {
    // Re-sync liveValues with any changed defaults or newly un-dropped example criteria
    const ex = EXAMPLES[exampleKey] || EXAMPLES["blank-defaults"];
    if (!userEditedLive) {
      liveValues = buildLiveValuesForExample(config, exampleKey);
      if (Object.keys(ex.query).some((k) => config[k] && config[k].place === "fold")) {
        foldedOpen = true;
      }
    }
    lastConfigKey = configKey;
    renderPreviewFull(config, exampleKey);
  }
}

function bindEvents() {
  document.body.addEventListener("input", (e) => {
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;

    if (target.closest("#config-form") || target.closest("#scene-form")) {
      syncFromPlayground(false);
      return;
    }

    const liveField = target.getAttribute("data-live-field");
    if (liveField && (target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) {
      liveValues[liveField] = target.value;
      userEditedLive = true;
      const wrapper = document.getElementById(`live-field-${liveField}`);
      if (wrapper) {
        wrapper.classList.toggle("is-active", !isEmptyDefault(liveField, target.value));
      }
      renderBannerAndResults(readConfig(), readExampleKey());
    }
  });

  document.body.addEventListener("change", (e) => {
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;
    if (target.closest("#config-form") || target.closest("#scene-form")) {
      syncFromPlayground(false);
    }
  });

  document.body.addEventListener("reset", (e) => {
    const target = e.target;
    if (target instanceof HTMLElement && target.id === "config-form") {
      queueMicrotask(() => syncFromPlayground(true));
    }
  });

  document.body.addEventListener("click", (e) => {
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;

    if (target.id === "btn-apply-example") {
      syncFromPlayground(true);
    } else if (target.id === "btn-reset-defaults") {
      const config = readConfig();
      userEditedLive = true;
      liveValues = {};
      for (const f of FIELDS) {
        liveValues[f.id] = config[f.id].defaultValue;
      }
      renderPreviewFull(config, readExampleKey());
    }
  });

  document.body.addEventListener(
    "toggle",
    (e) => {
      const target = e.target;
      if (target instanceof HTMLDetailsElement && target.id === "live-folded-details") {
        foldedOpen = target.open;
      }
    },
    true
  );
}

const playgroundObserver = new MutationObserver(() => {
  syncFromPlayground(false);
});

let bound = false;

function init() {
  if (!bound) {
    bindEvents();
    bound = true;
  }
  const pg = document.getElementById("catalogue-playground");
  if (pg) {
    playgroundObserver.observe(pg, { attributes: true });
  }
  syncFromPlayground(true);
}

document.addEventListener("lf-page-interface", init);
if (document.readyState !== "loading") {
  init();
} else {
  document.addEventListener("DOMContentLoaded", init, { once: true });
}
