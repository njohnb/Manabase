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
      if (typeof card["scryfall_id"] !== "string" || !/^[0-9a-f-]{36}$/.test(card["scryfall_id"])) {
        p.push(`cards["${name}"].scryfall_id must be a Scryfall id`);
      }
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
          else if (face["src"] !== undefined && typeof face["src"] !== "string") {
            p.push(`cards["${name}"].faces[${i}].src must be a string when present`);
          }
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
    assert.equal(typeof deck["stated_total"], "number", "a stated total for the count check");
  });

  test("data-schema.md documents every required field the validator checks", () => {
    for (const field of [
      "schema", "kind", "title", "generated", "decks", "cards", "not_found",
      "stated_total", "quantity", "role", "commander",
      "scryfall_id", "mana_value", "type_line", "colors", "image_status", "faces", "src",
    ]) {
      assert.match(SCHEMA_DOC, new RegExp("`" + field + "`"), `data-schema.md does not mention \`${field}\``);
    }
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
  const ALLOWED_HOSTS = new Set(["fonts.googleapis.com", "fonts.gstatic.com"]);

  test("loads nothing from any host but Google Fonts", () => {
    // The one Scryfall address is a drag payload (what a dropped card carries into a deck
    // builder), never fetched or displayed by the page — the next test pins that down.
    const hosts = [...VIEWER.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((m) => (m[1] as string).toLowerCase());
    assert.deepEqual(hosts.filter((h) => !ALLOWED_HOSTS.has(h) && h !== "api.scryfall.com"), []);
  });

  test("uses the Scryfall address only as drag data, never as an image source or fetch", () => {
    const uses = [...VIEWER.matchAll(/https:\/\/api\.scryfall\.com[^\n]*/g)].map((m) => m[0]);
    assert.equal(uses.length, 1);
    assert.doesNotMatch(VIEWER, /\.src\s*=\s*url\b|fetch\(\s*url\b/);
    assert.match(VIEWER, /dataTransfer\.setData\("text\/uri-list", url\)/);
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
