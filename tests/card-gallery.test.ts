import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// PLUGIN-PRD PC-07: the card-gallery skill ships ONE fixed page template, viewer.html, which renders
// whatever page data (data.json) the skill writes beside it. These tests pin the contract between
// the two: the documented data.json shape, a hand-written sample that satisfies it, and the
// template's promise that it loads nothing from any host but Google Fonts (an artifact's content
// security policy blocks every other host with no visible error).

function repoFile(path: string): string {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

const SCHEMA_DOC = repoFile("skills/card-gallery/data-schema.md");
const VIEWER = repoFile("skills/card-gallery/viewer.html");
const SAMPLE: unknown = JSON.parse(repoFile("tests/fixtures/card-gallery/deck-data.json"));

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * A named face's optional fields: `src` an uploaded asset URL, `uri` the image address the card
 * images tool returned for drag-and-drop — an https URI, scheme compared case-insensitively.
 */
function faceProblems(name: string, i: number, face: Json): string[] {
  const p: string[] = [];
  if (face["src"] !== undefined && typeof face["src"] !== "string") {
    p.push(`cards["${name}"].faces[${i}].src must be a string when present`);
  }
  if (face["uri"] !== undefined && !(typeof face["uri"] === "string" && /^https:\/\/[^\s]+$/i.test(face["uri"]))) {
    p.push(`cards["${name}"].faces[${i}].uri must be an https URI when present`);
  }
  return p;
}

/**
 * Every problem with a deck page's data, as readable strings; `[]` when it is valid. The field list
 * is the schema in data-schema.md, written out here independently so a drift between the two is a
 * red test rather than a silently blank page.
 */
function deckDataProblems(data: unknown): string[] {
  const p: string[] = [];
  if (!isObject(data)) return ["data is not an object"];
  if (data["schema"] !== 1) p.push("schema must be 1");
  if (data["kind"] !== "deck") p.push('kind must be "deck"');
  if (typeof data["title"] !== "string" || data["title"] === "") p.push("title must be a non-empty string");
  if (typeof data["generated"] !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(data["generated"])) {
    p.push("generated must be a YYYY-MM-DD date");
  }
  if (!Array.isArray(data["not_found"])) p.push("not_found must be an array");

  const cards = data["cards"];
  if (!isObject(cards)) {
    p.push("cards must be an object keyed by card name");
  } else {
    for (const [name, card] of Object.entries(cards)) {
      if (!isObject(card)) {
        p.push(`cards["${name}"] is not an object`);
        continue;
      }
      if (card["scryfall_id"] !== undefined) p.push(`cards["${name}"].scryfall_id is not part of the schema`);
      if (!(card["mana_value"] === null || typeof card["mana_value"] === "number")) {
        p.push(`cards["${name}"].mana_value must be a number or null`);
      }
      if (!(card["type_line"] === null || typeof card["type_line"] === "string")) {
        p.push(`cards["${name}"].type_line must be a string or null`);
      }
      const colors = card["colors"];
      if (!(colors === null || (typeof colors === "string" && /^W?U?B?R?G?$/.test(colors)))) {
        p.push(`cards["${name}"].colors must be WUBRG letters in that order, "" for colorless, or null`);
      }
      if (!(card["image_status"] === null || typeof card["image_status"] === "string")) {
        p.push(`cards["${name}"].image_status must be a string or null`);
      }
      const faces = card["faces"];
      if (!Array.isArray(faces) || faces.length === 0) {
        p.push(`cards["${name}"].faces must be a non-empty array`);
      } else {
        faces.forEach((face, i) => {
          if (!isObject(face) || typeof face["name"] !== "string") p.push(`cards["${name}"].faces[${i}].name missing`);
          else p.push(...faceProblems(name, i, face));
        });
      }
    }
  }

  const decks = data["decks"];
  if (!Array.isArray(decks) || decks.length !== 1) {
    p.push("a deck page carries exactly one entry in decks");
    return p;
  }
  const deck: unknown = decks[0];
  if (!isObject(deck)) return [...p, "decks[0] is not an object"];
  if (typeof deck["name"] !== "string") p.push("decks[0].name must be a string");
  const stated = deck["stated_total"];
  if (!(stated === null || (typeof stated === "number" && Number.isInteger(stated)))) {
    p.push("decks[0].stated_total must be an integer or null");
  }
  const notFound = new Set(Array.isArray(data["not_found"]) ? data["not_found"] : []);
  const entries = deck["cards"];
  if (!Array.isArray(entries) || entries.length === 0) {
    p.push("decks[0].cards must be a non-empty array");
  } else {
    entries.forEach((e, i) => {
      if (!isObject(e) || typeof e["name"] !== "string") {
        p.push(`decks[0].cards[${i}].name missing`);
        return;
      }
      const qty = e["quantity"];
      if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 1) {
        p.push(`decks[0].cards[${i}].quantity must be a positive integer`);
      }
      if (e["role"] !== undefined && typeof e["role"] !== "string") p.push(`decks[0].cards[${i}].role must be a string`);
      if (e["commander"] !== undefined && e["commander"] !== true) p.push(`decks[0].cards[${i}].commander must be true when present`);
      // Every deck card is either in the card table or named in not_found — never silently absent.
      const known = isObject(cards) && Object.hasOwn(cards, e["name"]);
      if (!known && !notFound.has(e["name"])) {
        p.push(`decks[0].cards[${i}] "${e["name"]}" is in neither cards nor not_found`);
      }
    });
  }
  if (deck["edits"] !== undefined) p.push(...editProblems(deck["edits"], cards, notFound));
  return p;
}

/**
 * The optional `decks[0].edits` array (ticket 05). Every card a pass names — cut cards included —
 * must be in the card table or in not_found, because the Edits tab shows its image or a stand-in.
 * Passes are written oldest first; the viewer reverses them, so dated passes must not go backwards.
 */
function editProblems(edits: unknown, cards: unknown, notFound: Set<unknown>): string[] {
  const p: string[] = [];
  if (!Array.isArray(edits)) return ["decks[0].edits must be an array when present"];
  const placed = (name: unknown): boolean =>
    typeof name === "string" && ((isObject(cards) && Object.hasOwn(cards, name)) || notFound.has(name));
  const isQty = (q: unknown): boolean => typeof q === "number" && Number.isInteger(q) && q >= 0;
  const optString = (v: unknown): boolean => v === undefined || (typeof v === "string" && v !== "");
  let lastDate = "";
  edits.forEach((pass, i) => {
    const at = `edits[${i}]`;
    if (!isObject(pass)) {
      p.push(`${at} is not an object`);
      return;
    }
    if (typeof pass["title"] !== "string" || pass["title"] === "") p.push(`${at}.title must be a non-empty string`);
    const date = pass["date"];
    if (date !== null && !(typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date))) {
      p.push(`${at}.date must be a YYYY-MM-DD date or null`);
    } else if (typeof date === "string") {
      if (date < lastDate) p.push(`${at}.date goes backwards — passes are written oldest first`);
      lastDate = date;
    }
    if (!optString(pass["note"])) p.push(`${at}.note must be a non-empty string when present`);
    const list = (key: string): unknown[] => {
      const v = pass[key];
      if (v === undefined) return [];
      if (!Array.isArray(v)) {
        p.push(`${at}.${key} must be an array when present`);
        return [];
      }
      return v;
    };
    const swaps = list("swaps");
    const added = list("added");
    const cut = list("cut");
    const quantities = list("quantities");
    const other = list("other");
    if (swaps.length + added.length + cut.length + quantities.length + other.length === 0) {
      p.push(`${at} records no change`);
    }
    swaps.forEach((s, j) => {
      if (!isObject(s)) return void p.push(`${at}.swaps[${j}] is not an object`);
      for (const side of ["out", "in"]) {
        if (!placed(s[side])) p.push(`${at}.swaps[${j}].${side} "${String(s[side])}" is in neither cards nor not_found`);
      }
      for (const k of ["reason", "out_role", "in_role"]) {
        if (!optString(s[k])) p.push(`${at}.swaps[${j}].${k} must be a non-empty string when present`);
      }
    });
    for (const [key, items] of [["added", added], ["cut", cut]] as const) {
      items.forEach((c, j) => {
        if (!isObject(c)) return void p.push(`${at}.${key}[${j}] is not an object`);
        if (!placed(c["name"])) p.push(`${at}.${key}[${j}] "${String(c["name"])}" is in neither cards nor not_found`);
        if (!isQty(c["quantity"]) || c["quantity"] === 0) p.push(`${at}.${key}[${j}].quantity must be a positive integer`);
        if (!optString(c["role"])) p.push(`${at}.${key}[${j}].role must be a non-empty string when present`);
        if (!optString(c["reason"])) p.push(`${at}.${key}[${j}].reason must be a non-empty string when present`);
      });
    }
    quantities.forEach((q, j) => {
      if (!isObject(q)) return void p.push(`${at}.quantities[${j}] is not an object`);
      if (!placed(q["name"])) p.push(`${at}.quantities[${j}] "${String(q["name"])}" is in neither cards nor not_found`);
      if (!isQty(q["from"]) || !isQty(q["to"]) || q["from"] === q["to"]) {
        p.push(`${at}.quantities[${j}] needs two different whole-number counts, from and to`);
      }
      if (!optString(q["role"])) p.push(`${at}.quantities[${j}].role must be a non-empty string when present`);
    });
    other.forEach((o, j) => {
      if (typeof o !== "string" || o === "") p.push(`${at}.other[${j}] must be the change quoted as written`);
    });
  });
  return p;
}

describe("card gallery — data.json (PLUGIN-PRD PC-07)", () => {
  test("the hand-written sample deck page is valid", () => {
    assert.deepEqual(deckDataProblems(SAMPLE), []);
  });

  test("the validator rejects a deck card that is in neither the card table nor not_found", () => {
    const broken = structuredClone(SAMPLE) as Json;
    const deck = (broken["decks"] as Json[])[0] as Json;
    (deck["cards"] as Json[]).push({ name: "A Card Nobody Listed", quantity: 1 });
    assert.match(deckDataProblems(broken).join("\n"), /A Card Nobody Listed" is in neither/);
  });

  test("the validator rejects colors out of WUBRG order, an unknown letter, and a missing colors field", () => {
    const broken = structuredClone(SAMPLE) as Json;
    const cards = broken["cards"] as Record<string, Json>;
    cards["Sol Ring"]!["colors"] = "GB";
    cards["Arcane Signet"]!["colors"] = "X";
    delete cards["Viscera Seer"]!["colors"];
    const problems = deckDataProblems(broken).join("\n");
    assert.match(problems, /Sol Ring"\]\.colors must be WUBRG/);
    assert.match(problems, /Arcane Signet"\]\.colors must be WUBRG/);
    assert.match(problems, /Viscera Seer"\]\.colors must be WUBRG/);
  });

  test("the validator rejects a missing kind and a bad date", () => {
    const broken = structuredClone(SAMPLE) as Json;
    delete broken["kind"];
    broken["generated"] = "Nov 15";
    const problems = deckDataProblems(broken).join("\n");
    assert.match(problems, /kind must be "deck"/);
    assert.match(problems, /generated must be a YYYY-MM-DD date/);
  });

  test("the sample exercises every case the viewer must render", () => {
    const data = SAMPLE as Json;
    const cards = data["cards"] as Record<string, Json>;
    const deck = (data["decks"] as Json[])[0] as Json;
    const entries = deck["cards"] as Json[];
    assert.ok(entries.some((e) => e["commander"] === true), "a commander to pin");
    assert.ok(entries.some((e) => typeof e["role"] === "string"), "roles, so role sort appears");
    assert.ok(entries.some((e) => (e["quantity"] as number) > 1), "a quantity above one");
    assert.ok(Object.values(cards).some((c) => (c["faces"] as Json[]).length > 1), "a double-faced card");
    assert.ok(
      Object.values(cards).some((c) => c["image_status"] === "missing" || c["image_status"] === "placeholder"),
      "a card with no final image yet",
    );
    const colors = Object.values(cards).map((c) => c["colors"]);
    assert.ok(colors.some((c) => typeof c === "string" && c.length > 1), "a multicolored card");
    assert.ok(colors.includes(""), "a colorless card");
    assert.ok(
      Object.entries(cards).some(([, c]) => /Land/.test(String(c["type_line"]))),
      "a land, so the color mix's land handling is exercised",
    );
    assert.ok((data["not_found"] as string[]).length > 0, "a not-found name");
    assert.ok(
      Object.values(cards).some((c) => (c["faces"] as Json[]).some((f) => typeof f["uri"] === "string")),
      "a face carrying its drag-link uri",
    );
    assert.equal(typeof deck["stated_total"], "number", "a stated total for the count check");
  });

  test("data-schema.md documents every required field the validator checks", () => {
    for (const field of [
      "schema", "kind", "title", "generated", "decks", "cards", "not_found",
      "stated_total", "quantity", "role", "commander",
      "mana_value", "type_line", "colors", "image_status", "faces", "src", "uri",
    ]) {
      assert.match(SCHEMA_DOC, new RegExp("`" + field + "`"), `data-schema.md does not mention \`${field}\``);
    }
  });
});

describe("card gallery — edit passes (ticket 05)", () => {
  const FALTHIS: unknown = JSON.parse(repoFile("tests/fixtures/card-gallery/falthis-edits-data.json"));
  const passes = (data: unknown): Json[] => ((data as Json)["decks"] as Json[])[0]!["edits"] as Json[];
  const count = (pass: Json, key: string): number => ((pass[key] as unknown[] | undefined) ?? []).length;

  test("the sample deck page's edit passes are valid", () => {
    assert.ok(Array.isArray(passes(SAMPLE)), "the sample carries edits");
    assert.deepEqual(deckDataProblems(SAMPLE), []);
  });

  test("the author's real Falthis swap log is a valid page", () => {
    assert.deepEqual(deckDataProblems(FALTHIS), []);
  });

  test("the Falthis page keeps every change in its swap log", () => {
    // Counted by hand from Decks/Falthis-Tana-Deathtouch-Trample.txt lines 6-52: an undated
    // 20-swap pass, then three passes dated 2026-09-09 — 4 synergy swaps; a manabase pass cutting
    // Cliffgate, rebalancing three basics (16/6/2 -> 10/3/3) and adding 9 lands; 2 pinger swaps.
    const [original, synergy, manabase, pinger] = passes(FALTHIS) as [Json, Json, Json, Json];
    assert.equal(passes(FALTHIS).length, 4);
    assert.equal(original["date"], null, "the first pass is undated and stays first");
    assert.equal(count(original, "swaps"), 20);
    assert.equal(synergy["date"], "2026-09-09");
    assert.equal(count(synergy, "swaps"), 4);
    assert.ok((synergy["swaps"] as Json[]).every((s) => typeof s["reason"] === "string"), "every synergy swap keeps its reason");
    assert.deepEqual(manabase["cut"], [{ name: "Cliffgate", quantity: 1 }]);
    assert.deepEqual(
      (manabase["quantities"] as Json[]).map((q) => `${String(q["name"])} ${String(q["from"])} -> ${String(q["to"])}`),
      ["Forest 16 -> 10", "Swamp 6 -> 3", "Mountain 2 -> 3"],
    );
    assert.equal(count(manabase, "added"), 9);
    assert.equal(count(manabase, "swaps"), 0);
    assert.equal(count(pinger, "swaps"), 2);
  });

  test("the sample exercises every edit case the viewer must render", () => {
    const all = passes(SAMPLE);
    assert.ok(all.some((p) => p["date"] === null), "an undated pass");
    assert.ok(all.some((p) => count(p, "swaps") > 0 && count(p, "added") + count(p, "cut") > 0), "pairs with unpaired changes below them");
    assert.ok(all.some((p) => count(p, "swaps") === 0 && count(p, "added") > 0 && count(p, "cut") > 0), "a pass with no pairing known");
    assert.ok(all.some((p) => count(p, "quantities") > 0), "a quantity row");
    assert.ok(all.some((p) => count(p, "other") > 0), "an other-changes note");
  });

  test("the validator rejects a cut card that is in neither the card table nor not_found", () => {
    const broken = structuredClone(FALTHIS) as Json;
    const swap = (passes(broken)[0]!["swaps"] as Json[])[0]!;
    swap["out"] = "A Cut Card Nobody Fetched";
    assert.match(deckDataProblems(broken).join("\n"), /swaps\[0\]\.out "A Cut Card Nobody Fetched" is in neither/);
  });

  test("the validator rejects passes written newest first and a pass recording nothing", () => {
    const broken = structuredClone(SAMPLE) as Json;
    const all = passes(broken);
    const dated = all.filter((p) => typeof p["date"] === "string");
    dated[0]!["date"] = "2099-01-01";
    all.push({ title: "Empty", date: null });
    const problems = deckDataProblems(broken).join("\n");
    assert.match(problems, /date goes backwards/);
    assert.match(problems, /records no change/);
  });

  test("data-schema.md documents the edit pass fields", () => {
    for (const field of ["edits", "date", "note", "swaps", "out", "in", "reason", "out_role", "in_role", "added", "cut", "quantities", "from", "to", "other"]) {
      assert.match(SCHEMA_DOC, new RegExp("`" + field + "`"), `data-schema.md does not mention \`${field}\``);
    }
  });

  test("SKILL.md teaches building passes and fetching cut cards", () => {
    const skill = repoFile("skills/card-gallery/SKILL.md");
    assert.match(skill, /edit pass/i);
    assert.match(skill, /cut card/i);
    assert.match(skill, /before\/after diff/i);
    assert.doesNotMatch(skill, /Edit passes, side-by-side comparisons, combo walkthroughs/, "edit passes are no longer unsupported");
  });

  test("viewer.html has an Edits tab built from the passes, newest first", () => {
    assert.match(VIEWER, /label: "Edits"/);
    assert.match(VIEWER, /function renderEdits\(/);
    assert.match(VIEWER, /\.reverse\(\)/);
    assert.match(VIEWER, /[Uu]ndated/);
  });
});

describe("card gallery — export and proposed swaps", () => {
  const SKILL = repoFile("skills/card-gallery/SKILL.md");

  /** The pure export functions in viewer.html, cut out between their markers and evaluated alone. */
  function exportMath(): { exportText: (deck: unknown) => string; exportFileName: (name: unknown) => string } {
    const start = VIEWER.indexOf("// ---- export math");
    const end = VIEWER.indexOf("// ---- end export math");
    assert.ok(start > 0 && end > start, "viewer.html marks its export math");
    return new Function(VIEWER.slice(start, end) + "\nreturn { exportText, exportFileName };")();
  }

  test("exports plain quantity-and-name lines, commander first, repeated lines added up", () => {
    const deck = {
      cards: [
        { name: "Plains", quantity: 1 },
        { name: "Mountain", quantity: 2 },
        { name: "Vren, the Relentless", quantity: 1, commander: true },
        { name: "Plains", quantity: 3 },
      ],
    };
    assert.equal(exportMath().exportText(deck), "1 Vren, the Relentless\n4 Plains\n2 Mountain");
  });

  test("the export keeps every copy in the sample deck, not-found cards included", () => {
    const sample = SAMPLE as { decks: { cards: { quantity: number }[] }[] };
    const lines = exportMath().exportText(sample.decks[0]).split("\n");
    const copies = sample.decks[0]?.cards.reduce((n, c) => n + c.quantity, 0);
    assert.equal(lines.reduce((n, l) => n + Number(l.split(" ")[0]), 0), copies);
    assert.ok(lines.includes("1 Mahadi Emporium Mastr"), "a card Scryfall does not know is still in the deck");
  });

  test("a deck name becomes a safe .txt file name", () => {
    const { exportFileName } = exportMath();
    assert.equal(exportFileName("Rats: A/B - proposed swaps"), "Rats A B - proposed swaps.txt");
    assert.equal(exportFileName("../?"), "decklist.txt");
  });

  test("only deck pages get Export, and Download appears only when the page can save files", () => {
    assert.match(VIEWER, /if \(data\.kind === "deck"\) setUpExport\(/);
    assert.match(VIEWER, /id="export-save" type="button" hidden/);
    assert.match(SKILL, /"downloads": true/);
  });

  test("a swap list from commander-deck-tuning is the only unasked run, on its own page", () => {
    const TUNING = repoFile("skills/commander-deck-tuning/SKILL.md");
    assert.match(SKILL, /Run without being asked in one case only/);
    assert.match(SKILL, /<deck name> - proposed swaps/);
    assert.match(TUNING, /`card-gallery`/);
  });
});

describe("card gallery — SKILL.md (PLUGIN-PRD PC-07)", () => {
  const SKILL = repoFile("skills/card-gallery/SKILL.md");

  test("is named card-gallery and names the tool by its bare registered name", () => {
    assert.match(SKILL, /^---\r?\nname: card-gallery\r?\n/);
    assert.match(SKILL, /`card_images`/);
  });

  test("points at the template and the schema in its own folder", () => {
    assert.match(SKILL, /`viewer\.html`/);
    assert.match(SKILL, /`data-schema\.md`/);
  });
});

describe("card gallery — viewer.html (PLUGIN-PRD PC-07)", () => {
  // A card that opened in place snapped shut when the pointer left it, so the pile jumped and the
  // pointer landed several cards further down (author's recording, 2026-12-31).
  test("piles never move under the pointer", () => {
    assert.doesNotMatch(VIEWER, /\.card:(hover|focus-within)[^{]*\+ \.card/);
    assert.match(VIEWER, /\.stack > \.card:hover::after/);
  });

  const ALLOWED_HOSTS = new Set(["fonts.googleapis.com", "fonts.gstatic.com"]);

  test("loads nothing from any host but Google Fonts", () => {
    // The drag link is a URI that arrives in data.json (the tool's per-face `uri`); the template
    // itself names no other host, and builds no address from a card id.
    const hosts = [...VIEWER.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((m) => (m[1] as string).toLowerCase());
    assert.deepEqual(hosts.filter((h) => !ALLOWED_HOSTS.has(h)), []);
    assert.doesNotMatch(VIEWER, /scryfall_id/);
  });

  test("a dragged card carries only its face's own `uri`: URI list, plain text, and an escaped <img> in HTML", () => {
    // Archidekt refused a drop that lacked the HTML part ("No cards matched", observed 2026-11-16).
    // It names the same `uri`, escaped, and is only ever serialised as text.
    const setData = [...VIEWER.matchAll(/dataTransfer\.setData\(\s*"([^"]+)"\s*,\s*([^;]+)\);/g)].map((m) => [m[1], m[2]!.trim()]);
    assert.deepEqual(setData.map(([t]) => t), ["text/uri-list", "text/plain", "text/html"]);
    assert.equal(setData[0]![1], "uri");
    assert.equal(setData[1]![1], "uri");
    assert.match(setData[2]![1]!, /^'<img src="' \+ attr\(uri\) \+ '" alt="' \+ attr\(face\.name\) \+ '">'$/);
    assert.doesNotMatch(VIEWER, /\.src\s*=\s*uri\b|fetch\(\s*uri\b|createElement\("img"\)[^;]*uri/);
  });

  test("only an https URI is accepted as a drag link, whatever its case", () => {
    const start = VIEWER.indexOf("// ---- drag link");
    const end = VIEWER.indexOf("// ---- end drag link");
    assert.ok(start > 0 && end > start, "viewer.html marks its drag-link check");
    const dragUri = new Function(VIEWER.slice(start, end) + "\nreturn dragUri;")() as (face: unknown) => string | null;
    assert.equal(dragUri({ uri: "https://cards.scryfall.io/display/front/a/b/x.webp?1" }), "https://cards.scryfall.io/display/front/a/b/x.webp?1");
    assert.equal(dragUri({ uri: "HTTPS://Cards.Scryfall.IO/display/x.webp" }), "HTTPS://Cards.Scryfall.IO/display/x.webp");
    for (const bad of ["javascript:alert(1)", "http://cards.scryfall.io/x.webp", "/_blob/abc", "not a url", 42, undefined]) {
      assert.equal(dragUri({ uri: bad }), null, `accepted ${String(bad)}`);
    }
    assert.equal(dragUri(undefined), null);
  });

  test("draws a color mix from each card's colors, in fixed order, stating how lands are handled", () => {
    assert.match(VIEWER, /cards\[e\.name\]\.colors/);
    assert.match(VIEWER, /\["W", "White"\], \["U", "Blue"\], \["B", "Black"\], \["R", "Red"\], \["G", "Green"\]/);
    assert.match(VIEWER, /"Colorless"/);
    assert.match(VIEWER, /"Multicolor"/);
    assert.match(VIEWER, /Lands are left out/);
  });

  test("reads its data from data.json beside it", () => {
    assert.match(VIEWER, /fetch\(\s*["']\.\/data\.json["']/);
  });

  test("carries the Fan Content disclaimer verbatim (MCP-PRD §3.3)", () => {
    const text = VIEWER.replace(/\s+/g, " ");
    assert.match(
      text,
      /is unofficial Fan Content permitted under the Fan Content Policy\. Not approved\/endorsed by Wizards\. Portions of the materials used are property of Wizards of the Coast\. ©Wizards of the Coast LLC\./,
    );
  });

  test("defines both themes and wraps storage in try/catch", () => {
    assert.match(VIEWER, /prefers-color-scheme: dark/);
    assert.match(VIEWER, /:root\[data-theme="dark"\]/);
    assert.match(VIEWER, /try\s*\{[^}]*localStorage/);
  });
});

/**
 * A versus page (ticket 07): kind "versus" and exactly two decks, each held to the deck rules. Each
 * deck is checked by handing deckDataProblems a one-deck page, so the card table and not_found
 * rules cannot drift between the two kinds. A versus deck carries no edit history.
 */
function versusDataProblems(data: unknown): string[] {
  if (!isObject(data)) return ["data is not an object"];
  const p: string[] = [];
  if (data["kind"] !== "versus") p.push('kind must be "versus"');
  const decks = data["decks"];
  if (!Array.isArray(decks) || decks.length !== 2) return [...p, "a versus page carries exactly two entries in decks"];
  decks.forEach((deck, i) => {
    const one = deckDataProblems({ ...data, kind: "deck", decks: [deck] });
    p.push(...one.map((m) => m.replaceAll("decks[0]", `decks[${i}]`)));
    if (isObject(deck) && deck["edits"] !== undefined) p.push(`decks[${i}].edits is not part of a versus page`);
  });
  return [...new Set(p)];
}

type VersusRow = Json & { name: string; a: number; b: number };

/** The pure versus math in viewer.html, cut out between its markers and evaluated on its own. */
function versusMath(): {
  versusRegions: (a: unknown, b: unknown) => Record<"onlyA" | "shared" | "onlyB", VersusRow[]>;
  vennLayout: (a: number, b: number, s: number) => { rA: number; rB: number; d: number };
  lensArea: (rA: number, rB: number, d: number) => number;
} {
  const start = VIEWER.indexOf("// ---- versus math");
  const end = VIEWER.indexOf("// ---- end versus math");
  assert.ok(start > 0 && end > start, "viewer.html marks its versus math");
  return new Function(VIEWER.slice(start, end) + "\nreturn { versusRegions, vennLayout, lensArea };")();
}

describe("card gallery — deck versus deck (ticket 07)", () => {
  const VERSUS: unknown = JSON.parse(repoFile("tests/fixtures/card-gallery/versus-data.json"));
  const decksOf = (d: unknown): Json[] => (d as Json)["decks"] as Json[];
  const names = (rows: VersusRow[]): string[] => rows.map((r) => r.name).sort();

  test("the hand-written versus page is valid", () => {
    assert.deepEqual(versusDataProblems(VERSUS), []);
  });

  test("the validator rejects a third deck and a lone deck", () => {
    const three = structuredClone(VERSUS) as Json;
    (three["decks"] as Json[]).push(structuredClone(decksOf(VERSUS)[0]!));
    assert.match(versusDataProblems(three).join("\n"), /exactly two entries in decks/);
    const one = structuredClone(VERSUS) as Json;
    (one["decks"] as Json[]).pop();
    assert.match(versusDataProblems(one).join("\n"), /exactly two entries in decks/);
  });

  test("the validator names the second deck when its card is in neither table", () => {
    const broken = structuredClone(VERSUS) as Json;
    (decksOf(broken)[1]!["cards"] as Json[]).push({ name: "A Card Nobody Listed", quantity: 1 });
    assert.match(versusDataProblems(broken).join("\n"), /decks\[1\]\.cards\[\d+\] "A Card Nobody Listed" is in neither/);
  });

  test("the sample exercises every versus case the viewer must render", () => {
    const [a, b] = decksOf(VERSUS) as [Json, Json];
    const qty = (d: Json, n: string): number | undefined =>
      ((d["cards"] as Json[]).find((e) => e["name"] === n)?.["quantity"] as number | undefined);
    assert.ok((a["cards"] as Json[]).some((e) => {
      const q = qty(b, String(e["name"]));
      return q !== undefined && q !== e["quantity"];
    }), "a shared card whose counts differ");
    assert.ok((a["cards"] as Json[]).some((e) => typeof e["role"] === "string"), "roles in one deck");
    assert.ok(!(b["cards"] as Json[]).some((e) => typeof e["role"] === "string"), "no roles in the other");
    assert.ok(((VERSUS as Json)["not_found"] as string[]).length > 0, "a not-found name");
  });

  test("splits the sample into only A, shared and only B, comparing quantities", () => {
    const [a, b] = decksOf(VERSUS);
    const r = versusMath().versusRegions(a, b);
    assert.deepEqual(names(r.onlyA), ["Arcane Signet", "Command Tower", "Fire Lord Azula", "Grave Pact"]);
    assert.deepEqual(names(r.onlyB), [
      "Ashnod's Altar", "Carrion Feeder", "Evolving Wilds", "Mahadi Emporium Mastr", "Reassembling Skeleton", "Village Rites",
    ]);
    assert.deepEqual(names(r.shared), ["Blood Artist", "Bloodsoaked Insight // Sanguine Morass", "Sol Ring", "Swamp", "Viscera Seer"]);
    const swamp = r.shared.find((x) => x.name === "Swamp")!;
    assert.equal(swamp.a, 2);
    assert.equal(swamp.b, 8);
    assert.equal(r.onlyA.find((x) => x.name === "Grave Pact")!.b, 0);
  });

  test("a front-face name and its Front // Back name are one card, and repeated lines add up", () => {
    const a = { cards: [{ name: "Bloodsoaked Insight // Sanguine Morass", quantity: 1 }, { name: "Swamp", quantity: 3 }, { name: "Swamp", quantity: 2 }] };
    const b = { cards: [{ name: "Bloodsoaked Insight", quantity: 2 }, { name: "Swamp", quantity: 5 }] };
    const r = versusMath().versusRegions(a, b);
    assert.deepEqual(r.onlyA, []);
    assert.deepEqual(r.onlyB, []);
    const dfc = r.shared.find((x) => x.name === "Bloodsoaked Insight // Sanguine Morass");
    assert.ok(dfc, "the shared row keeps the full Front // Back name");
    assert.equal(dfc.a, 1);
    assert.equal(dfc.b, 2);
    const swamp = r.shared.find((x) => x.name === "Swamp")!;
    assert.equal(swamp.a, 5);
    assert.equal(swamp.b, 5);
  });

  test("lens area matches a worked example: two unit circles one radius apart", () => {
    // Known closed form: 2π/3 − √3/2 ≈ 1.228370.
    assert.ok(Math.abs(versusMath().lensArea(1, 1, 1) - 1.228370) < 1e-5);
  });

  test("lays the circles out to scale: areas equal counts and the overlap equals the shared count", () => {
    const { vennLayout } = versusMath();
    // Two circles of area π are unit circles; a shared area of 2π/3 − √3/2 puts them one apart.
    const l = vennLayout(Math.PI, Math.PI, (2 * Math.PI) / 3 - Math.sqrt(3) / 2);
    assert.ok(Math.abs(l.rA - 1) < 1e-9 && Math.abs(l.rB - 1) < 1e-9);
    assert.ok(Math.abs(l.d - 1) < 1e-4, `d was ${l.d}`);
    const apart = vennLayout(10, 20, 0);
    assert.ok(apart.d >= apart.rA + apart.rB, "nothing shared: the circles do not touch");
    const inside = vennLayout(10, 20, 10);
    assert.ok(inside.d <= inside.rB - inside.rA + 1e-9, "all of A shared: A sits inside B");
  });

  test("data-schema.md documents the versus kind", () => {
    assert.match(SCHEMA_DOC, /`"versus"`/);
    assert.match(SCHEMA_DOC, /exactly two/i);
  });

  test("SKILL.md builds versus pages, refuses a third deck, and no longer calls them unsupported", () => {
    const skill = repoFile("skills/card-gallery/SKILL.md");
    assert.match(skill, /"versus"/);
    assert.match(skill, /third deck/i);
    assert.match(skill, / vs /);
    assert.doesNotMatch(skill, /deck-versus-deck pages are not supported/i);
  });

  test("viewer.html renders the versus kind with keyboard-reachable regions and a show-all control", () => {
    assert.match(VIEWER, /data\.kind === "versus"/);
    assert.match(VIEWER, /function renderVersus\(/);
    assert.match(VIEWER, /tabindex/);
    assert.match(VIEWER, /Show all/);
    assert.match(VIEWER, /--deck-a/);
    assert.match(VIEWER, /--deck-b/);
  });

  test("viewer.html's script parses", () => {
    // A merge of two page kinds once dropped a closing brace; the regex checks above all passed.
    const script = VIEWER.slice(VIEWER.indexOf("<script>") + "<script>".length, VIEWER.lastIndexOf("</script>"));
    assert.doesNotThrow(() => new Function(script));
  });
});

// ---- ticket 06: comparison and combo walkthrough pages -------------------------------------------

/** The checks every page kind shares: the top level and the card table. Written independently of
 * deckDataProblems so the two later kinds can be validated without the deck-only fields. */
function sharedPageProblems(data: Json, kind: string): string[] {
  const p: string[] = [];
  if (data["schema"] !== 1) p.push("schema must be 1");
  if (data["kind"] !== kind) p.push(`kind must be "${kind}"`);
  if (typeof data["title"] !== "string" || data["title"] === "") p.push("title must be a non-empty string");
  if (typeof data["generated"] !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(data["generated"])) {
    p.push("generated must be a YYYY-MM-DD date");
  }
  if (!Array.isArray(data["not_found"])) p.push("not_found must be an array");
  if (data["decks"] !== undefined) p.push(`a ${kind} page carries no decks — each kind is its own page`);
  const cards = data["cards"];
  if (!isObject(cards)) return [...p, "cards must be an object keyed by card name"];
  for (const [name, card] of Object.entries(cards)) {
    if (!isObject(card)) {
      p.push(`cards["${name}"] is not an object`);
      continue;
    }
    if (card["scryfall_id"] !== undefined) p.push(`cards["${name}"].scryfall_id is not part of the schema`);
    if (!(card["mana_value"] === null || typeof card["mana_value"] === "number")) p.push(`cards["${name}"].mana_value must be a number or null`);
    if (!(card["type_line"] === null || typeof card["type_line"] === "string")) p.push(`cards["${name}"].type_line must be a string or null`);
    const colors = card["colors"];
    if (!(colors === null || (typeof colors === "string" && /^W?U?B?R?G?$/.test(colors)))) {
      p.push(`cards["${name}"].colors must be WUBRG letters in that order, "" for colorless, or null`);
    }
    if (!(card["image_status"] === null || typeof card["image_status"] === "string")) p.push(`cards["${name}"].image_status must be a string or null`);
    const faces = card["faces"];
    if (!Array.isArray(faces) || faces.length === 0) p.push(`cards["${name}"].faces must be a non-empty array`);
    else faces.forEach((face, i) => {
      if (!isObject(face) || typeof face["name"] !== "string") p.push(`cards["${name}"].faces[${i}].name missing`);
      else p.push(...faceProblems(name, i, face));
    });
  }
  return p;
}

function placedIn(data: Json): (name: unknown) => boolean {
  const cards = data["cards"];
  const notFound = new Set(Array.isArray(data["not_found"]) ? data["not_found"] : []);
  return (name) => typeof name === "string" && ((isObject(cards) && Object.hasOwn(cards, name)) || notFound.has(name));
}

/** A comparison page: `compare.cards` lists the card names in the order shown. */
function compareDataProblems(data: unknown): string[] {
  if (!isObject(data)) return ["data is not an object"];
  const p = sharedPageProblems(data, "compare");
  const compare = data["compare"];
  if (!isObject(compare)) return [...p, "compare must be an object"];
  const names = compare["cards"];
  if (!Array.isArray(names) || names.length < 2) return [...p, "compare.cards must list at least two card names"];
  const placed = placedIn(data);
  const seen = new Set<unknown>();
  names.forEach((n, i) => {
    if (!placed(n)) p.push(`compare.cards[${i}] "${String(n)}" is in neither cards nor not_found`);
    if (seen.has(n)) p.push(`compare.cards[${i}] "${String(n)}" is listed twice`);
    seen.add(n);
  });
  if (compare["note"] !== undefined && (typeof compare["note"] !== "string" || compare["note"] === "")) {
    p.push("compare.note must be a non-empty string when present");
  }
  return p;
}

const ZONES = new Set(["H", "B", "G", "E", "L", "C"]);

/** A combo walkthrough page: `combo` is one ComboSummary from combo_search or combo_find_deck,
 * trimmed to the fields the page shows. */
function comboDataProblems(data: unknown): string[] {
  if (!isObject(data)) return ["data is not an object"];
  const p = sharedPageProblems(data, "combo");
  const combo = data["combo"];
  if (!isObject(combo)) return [...p, "combo must be an object"];
  if (typeof combo["id"] !== "string" || combo["id"] === "") p.push("combo.id must be the combo tool's id");
  if (combo["source"] !== "combo_search" && combo["source"] !== "combo_find_deck") {
    p.push('combo.source must be "combo_search" or "combo_find_deck"');
  }
  if (typeof combo["description"] !== "string" || combo["description"].trim() === "") {
    p.push("combo.description must be the tool's step text");
  }
  const produces = combo["produces"];
  if (!Array.isArray(produces) || produces.length === 0 || !produces.every((r) => typeof r === "string" && r !== "")) {
    p.push("combo.produces must be the tool's non-empty list of results");
  }
  const placed = placedIn(data);
  const zonesOk = (z: unknown): boolean => Array.isArray(z) && z.every((x) => ZONES.has(x as string));
  const uses = combo["uses"];
  if (!Array.isArray(uses) || uses.length === 0) p.push("combo.uses must be a non-empty array");
  else uses.forEach((u, i) => {
    if (!isObject(u)) return void p.push(`combo.uses[${i}] is not an object`);
    if (!placed(u["name"])) p.push(`combo.uses[${i}] "${String(u["name"])}" is in neither cards nor not_found`);
    const q = u["quantity"];
    if (typeof q !== "number" || !Number.isInteger(q) || q < 1) p.push(`combo.uses[${i}].quantity must be a positive integer`);
    if (u["zones"] !== undefined && !zonesOk(u["zones"])) p.push(`combo.uses[${i}].zones must be zone letters H B G E L C`);
    if (u["must_be_commander"] !== undefined && u["must_be_commander"] !== true) p.push(`combo.uses[${i}].must_be_commander must be true when present`);
  });
  const requires = combo["requires"];
  if (requires !== undefined) {
    if (!Array.isArray(requires)) p.push("combo.requires must be an array when present");
    else requires.forEach((r, i) => {
      if (!isObject(r) || typeof r["template"] !== "string" || r["template"] === "") return void p.push(`combo.requires[${i}].template must be the tool's template text`);
      const q = r["quantity"];
      if (typeof q !== "number" || !Number.isInteger(q) || q < 1) p.push(`combo.requires[${i}].quantity must be a positive integer`);
      if (r["zones"] !== undefined && !zonesOk(r["zones"])) p.push(`combo.requires[${i}].zones must be zone letters H B G E L C`);
    });
  }
  for (const k of ["prerequisites", "mana_needed"]) {
    if (combo[k] !== undefined && (typeof combo[k] !== "string" || combo[k] === "")) p.push(`combo.${k} must be a non-empty string when present`);
  }
  const ci = combo["color_identity"];
  if (ci !== undefined && !(typeof ci === "string" && /^W?U?B?R?G?$/.test(ci))) p.push("combo.color_identity must be WUBRG letters in order");
  return p;
}

describe("card gallery — comparison pages (ticket 06)", () => {
  const COMPARE: unknown = JSON.parse(repoFile("tests/fixtures/card-gallery/compare-data.json"));

  test("the hand-written comparison page is valid", () => {
    assert.deepEqual(compareDataProblems(COMPARE), []);
  });

  test("the sample exercises a double-faced card, a no-final-image card and a not-found name", () => {
    const data = COMPARE as Json;
    const cards = data["cards"] as Record<string, Json>;
    assert.ok(Object.values(cards).some((c) => (c["faces"] as Json[]).length > 1), "a double-faced card keeps its flip");
    assert.ok(Object.values(cards).some((c) => c["image_status"] === "placeholder"), "a card with no final image");
    const notFound = data["not_found"] as string[];
    assert.ok(notFound.length > 0, "a not-found name for the strip");
    assert.ok(((data["compare"] as Json)["cards"] as string[]).includes(notFound[0]!), "the not-found card keeps its place");
  });

  test("the validator rejects a compared card in neither table, a repeat, one card alone, and decks", () => {
    const broken = structuredClone(COMPARE) as Json;
    const names = (broken["compare"] as Json)["cards"] as string[];
    names.push("Nobody Fetched This", "Viscera Seer");
    broken["decks"] = [];
    const problems = compareDataProblems(broken).join("\n");
    assert.match(problems, /"Nobody Fetched This" is in neither/);
    assert.match(problems, /"Viscera Seer" is listed twice/);
    assert.match(problems, /carries no decks/);
    const lone = structuredClone(COMPARE) as Json;
    (lone["compare"] as Json)["cards"] = ["Viscera Seer"];
    assert.match(compareDataProblems(lone).join("\n"), /at least two/);
  });
});

describe("card gallery — combo walkthrough pages (ticket 06)", () => {
  const COMBO: unknown = JSON.parse(repoFile("tests/fixtures/card-gallery/combo-data.json"));
  // The fixture's combo text is copied from a real combo tool answer, never written by hand.
  const SPELLBOOK = JSON.parse(repoFile("tests/fixtures/spellbook/variants-page2.json")) as Json;

  test("the hand-written combo page is valid", () => {
    assert.deepEqual(comboDataProblems(COMBO), []);
  });

  test("the steps, results and cards are exactly what the combo tool returned, in its order", () => {
    const combo = (COMBO as Json)["combo"] as Json;
    const variant = (SPELLBOOK["results"] as Json[]).find((v) => v["id"] === combo["id"]);
    assert.ok(variant, "the combo id is a real variant in the captured answer");
    assert.equal(combo["description"], variant["description"]);
    assert.deepEqual(combo["produces"], (variant["produces"] as Json[]).map((r) => (r["feature"] as Json)["name"]));
    assert.deepEqual(
      (combo["uses"] as Json[]).map((u) => u["name"]),
      (variant["uses"] as Json[]).map((u) => (u["card"] as Json)["name"]),
    );
    assert.equal(combo["prerequisites"], variant["notablePrerequisites"]);
  });

  test("the validator rejects a combo with no steps, no results, an unplaced card and a bad source", () => {
    const broken = structuredClone(COMBO) as Json;
    const combo = broken["combo"] as Json;
    combo["description"] = "";
    combo["produces"] = [];
    combo["source"] = "memory";
    (combo["uses"] as Json[]).push({ name: "A Piece Nobody Fetched", quantity: 1 });
    const problems = comboDataProblems(broken).join("\n");
    assert.match(problems, /description must be the tool's step text/);
    assert.match(problems, /produces must be the tool's non-empty list/);
    assert.match(problems, /source must be/);
    assert.match(problems, /"A Piece Nobody Fetched" is in neither/);
  });
});

describe("card gallery — compare and combo in the viewer, schema and skill (ticket 06)", () => {
  const SKILL = repoFile("skills/card-gallery/SKILL.md");

  test("data-schema.md documents both kinds and their fields", () => {
    assert.match(SCHEMA_DOC, /`"compare"`/);
    assert.match(SCHEMA_DOC, /`"combo"`/);
    for (const field of ["compare", "combo", "uses", "requires", "template", "produces", "prerequisites", "description", "zones", "must_be_commander", "mana_needed", "color_identity", "source"]) {
      assert.match(SCHEMA_DOC, new RegExp("`" + field + "`"), `data-schema.md does not mention \`${field}\``);
    }
    assert.doesNotMatch(SCHEMA_DOC, /Comparison, combo and deck-vs-deck pages are later versions/);
  });

  test("viewer.html renders both kinds through their own functions", () => {
    assert.match(VIEWER, /data\.kind === "compare"/);
    assert.match(VIEWER, /data\.kind === "combo"/);
    assert.match(VIEWER, /function renderCompare\(/);
    assert.match(VIEWER, /function renderCombo\(/);
  });

  test("SKILL.md picks the kind from the request, says which, and takes combo text only from the tool", () => {
    assert.match(SKILL, /compare/i);
    assert.match(SKILL, /summari[sz]e/i);
    assert.match(SKILL, /walk me through/i);
    assert.match(SKILL, /say which (page )?kind/i);
    assert.match(SKILL, /only from the combo tool/i);
    assert.match(SKILL, /its own page/i);
    assert.doesNotMatch(SKILL, /Side-by-side comparisons, combo walkthroughs and deck-versus-deck pages are not supported yet/);
  });
});
