// Deterministic structural check for filterable-option-list: verifies that one
// `<lf-options multiple>` sits directly inside `<lf-filter>`, lists all 28 packages
// with exactly the 8 Unused ones pre-selected, and exposes `by` + `data-*` fields
// matching both usage status and category.
const { Window } = require("happy-dom");

const PACKAGES = [
  ["texlive-basic", "Docs", "Unused"],
  ["chromium-full", "Media", "Unused"],
  ["ffmpeg-static", "Media", "Unused"],
  ["rust-docs", "Docs", "Unused"],
  ["mongo-tools", "Database", "Unused"],
  ["azure-cli", "Cloud", "Unused"],
  ["imagemagick", "Media", "Unused"],
  ["doxygen", "Docs", "Unused"],
  ["gcc-aarch64-cross", "Build", "Rare"],
  ["jdk-21-headless", "Runtime", "Rare"],
  ["gcloud-sdk", "Cloud", "Rare"],
  ["pandoc", "Docs", "Rare"],
  ["cmake-ninja", "Build", "Rare"],
  ["mysql-client", "Database", "Rare"],
  ["terraform", "Cloud", "Rare"],
  ["ruby-3.3", "Runtime", "Rare"],
  ["graphviz", "Media", "Rare"],
  ["helm", "Cloud", "Rare"],
  ["sqlite3-tools", "Database", "Rare"],
  ["rust-toolchain", "Build", "Active"],
  ["node-22", "Runtime", "Active"],
  ["python-3.13", "Runtime", "Active"],
  ["aws-cli-v2", "Cloud", "Active"],
  ["postgres-client", "Database", "Active"],
  ["protobuf-compiler", "Build", "Active"],
  ["kubectl", "Cloud", "Active"],
  ["mkdocs-material", "Docs", "Active"],
  ["ripgrep-jq-fd", "Build", "Active"],
];

function fail(reason) {
  return { pass: false, score: 0, reason };
}

// A `by` field covers a prompt column (category or usage) iff every option has a
// non-empty `data-<field>` value whose exact strings partition the 28 packages the
// same way as that column (any consistent field name and value labels are accepted).
function matchesColumn(matched, field, columnIndex) {
  const attr = `data-${field}`;
  const expectedToActual = new Map();
  const actualToExpected = new Map();
  for (const { option, pkg } of matched) {
    const actual = (option.getAttribute(attr) ?? "").trim();
    if (!actual) return false;
    const expected = pkg[columnIndex];
    if (expectedToActual.has(expected) && expectedToActual.get(expected) !== actual) {
      return false;
    }
    if (actualToExpected.has(actual) && actualToExpected.get(actual) !== expected) {
      return false;
    }
    expectedToActual.set(expected, actual);
    actualToExpected.set(actual, expected);
  }
  return true;
}

function checkFilterStructure(filter) {
  const directOptions = [...filter.children].filter(
    (child) =>
      child.tagName.toLowerCase() === "lf-options" && child.hasAttribute("multiple"),
  );
  if (directOptions.length !== 1) {
    return fail(
      `Expected 1 direct <lf-options multiple> child of <lf-filter>, found ${directOptions.length}.`,
    );
  }

  const options = [...directOptions[0].children].filter(
    (child) => child.tagName.toLowerCase() === "lf-option",
  );
  if (options.length !== PACKAGES.length) {
    return fail(
      `Expected ${PACKAGES.length} <lf-option> elements, found ${options.length}.`,
    );
  }

  const remaining = new Map(PACKAGES.map((pkg) => [pkg[0], pkg]));
  const matched = [];
  for (const option of options) {
    const text = [
      option.getAttribute("value") ?? "",
      option.getAttribute("name") ?? "",
      option.textContent ?? "",
    ].join(" ");
    const hits = PACKAGES.filter(([name]) => text.includes(name));
    if (hits.length !== 1) {
      return fail(
        `Could not uniquely match <lf-option> to one package (${hits.length} hits).`,
      );
    }
    const pkg = hits[0];
    if (!remaining.delete(pkg[0])) {
      return fail(`Duplicate <lf-option> for package ${pkg[0]}.`);
    }
    matched.push({ option, pkg });
  }
  if (remaining.size > 0) {
    return fail(`Missing packages: ${[...remaining.keys()].join(", ")}.`);
  }

  const wrongSelected = matched
    .filter(
      ({ option, pkg }) => option.hasAttribute("selected") !== (pkg[2] === "Unused"),
    )
    .map(
      ({ pkg, option }) =>
        `${pkg[0]} (${option.hasAttribute("selected") ? "extra" : "missing"})`,
    );
  if (wrongSelected.length > 0) {
    return fail(`Incorrect pre-selection on: ${wrongSelected.join(", ")}.`);
  }

  const fields = [
    ...new Set(
      (filter.getAttribute("by") ?? "")
        .split(",")
        .map((field) => field.trim().toLowerCase().replaceAll(" ", "-"))
        .filter(Boolean),
    ),
  ];
  const categoryField = fields.find((field) => matchesColumn(matched, field, 1));
  const usageField = fields.find((field) => matchesColumn(matched, field, 2));
  if (!categoryField || !usageField || categoryField === usageField) {
    return fail(
      `<lf-filter by="${fields.join(", ")}"> must declare distinct fields with matching data-* attributes covering both category and usage across all 28 options.`,
    );
  }

  return {
    pass: true,
    score: 1,
    reason: `28 packages inside direct <lf-options multiple> with 8 Unused pre-selected and by="${fields.join(", ")}" (category=${categoryField}, usage=${usageField}).`,
  };
}

function filterStructure(output) {
  const window = new Window({ settings: { disableJavaScriptEvaluation: true } });
  try {
    const document = new window.DOMParser().parseFromString(
      String(output ?? ""),
      "text/html",
    );
    const filters = [...document.querySelectorAll("lf-filter")];
    if (filters.length === 0) {
      return fail("No <lf-filter> element found in the authored HTML.");
    }
    let last = fail("No <lf-filter> met the structural requirements.");
    for (const filter of filters) {
      const result = checkFilterStructure(filter);
      if (result.pass) return result;
      last = result;
    }
    return last;
  } finally {
    window.close();
  }
}

exports.filterStructure = filterStructure;
