import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PER_ROW, PER_SHEET, TILE_H, TILE_W } from "../src/inventory/pixels.ts";

// PLUGIN-PRD PC-09: the update-inventory command ships one fixed page over the files the inventory
// page tool makes (MCP-PRD CAP-07). These check the contract between the two and the page's search.
const read = (path: string) => readFileSync(new URL(`../skills/update-inventory/${path}`, import.meta.url), "utf8");
const PAGE = read("page.html");

describe("update-inventory — page.html", () => {
  test("reads sheets in the layout the tool packs", () => {
    assert.equal(Number(/PER_SHEET = (\d+)/.exec(PAGE)?.[1]), PER_SHEET);
    assert.ok(PAGE.includes(`background-size: ${PER_ROW * 100}% ${PER_ROW * 100}%`));
    assert.ok(Math.abs(TILE_W / TILE_H - 63 / 88) < 0.001, "a picture fills the page's 63:88 card");
  });

  test("piles never move under the pointer", () => {
    assert.doesNotMatch(PAGE, /\.card:(hover|focus-within)[^{]*\+ \.card/);
    assert.match(PAGE, /\.stack > \.card:hover::after/);
  });

  test("carries the Fan Content disclaimer and holds no card data of its own", () => {
    assert.match(PAGE, /is unofficial Fan Content permitted under the Fan Content Policy\. Not approved\/endorsed by Wizards\./);
    assert.match(PAGE, /fetch\("\.\/data\.json"/);
    assert.ok(PAGE.length < 60_000);
  });

  test("its script parses", () => {
    assert.doesNotThrow(() => new Function(PAGE.slice(PAGE.lastIndexOf("<script>") + 8, PAGE.lastIndexOf("</script>"))));
  });

  test("search: words, only the colors picked, and one printing meeting rarity and foil together", () => {
    const source = PAGE.slice(PAGE.indexOf("function filterCards"), PAGE.indexOf("// ---- end search"));
    const filter = new Function("fold", `${source}; return filterCards;`)((s: string) => s.toLowerCase());
    const card = (n: string, c: string, v: number, p: unknown[]) => ({ n, c, v, t: "Creature", p, key: n, hay: `${n} creature` });
    const cards = [
      card("bear", "G", 2, [["a", "1", "rare", "normal", 1], ["b", "1", "common", "foil", 1]]),
      card("golgari bear", "BG", 3, [["a", "2", "rare", "foil", 1]]),
      card("golem", "", 8, [["a", "3", "common", "normal", 1]]),
    ];
    const names = (f: object) => filter(cards, { q: "", colors: [], type: "", mv: "", rarity: "", foil: false, ...f }).map((c: any) => c.n);
    assert.deepEqual(names({ q: "bear creature" }), ["bear", "golgari bear"]);
    assert.deepEqual(names({ colors: ["G"] }), ["bear"]);
    assert.deepEqual(names({ colors: ["C"] }), ["golem"]);
    assert.deepEqual(names({ colors: ["B", "G"] }), ["bear", "golgari bear"]);
    assert.deepEqual(names({ colors: ["G", "C"] }), ["bear", "golem"]);
    assert.deepEqual(names({ mv: "7" }), ["golem"]);
    assert.deepEqual(names({ rarity: "rare", foil: true }), ["golgari bear"]);
  });
});

describe("update-inventory — prices on the page", () => {
  const source = PAGE.slice(PAGE.indexOf("function worth"), PAGE.indexOf("// ---- end prices"));
  const { worth, priceBand } = new Function(`${source}; return { worth, priceBand };`)();
  const card = (...p: unknown[][]) => ({ p });

  test("a total multiplies by copies and counts the copies it leaves out", () => {
    const cards = [card(["a", "1", "rare", "normal", 2, 1.5], ["a", "1", "rare", "foil", 1, 4]), card(["b", "1", "rare", "normal", 3])];
    assert.deepEqual(worth(cards), { total: 7, unpriced: 3 });
  });
  test("cards group by their dearest printing", () => {
    const band = (...prices: unknown[]) => priceBand(card(...prices.map((x) => ["a", "1", "rare", "normal", 1, ...(x === undefined ? [] : [x])])));
    assert.deepEqual([band(0.99), band(0.1, 1), band(5), band(10), band(20), band(undefined)], [4, 3, 2, 1, 0, 5]);
  });
  test("says what the prices are", () => {
    assert.match(PAGE, /recorded in ManaBox/);
  });
});

describe("update-inventory — sorting", () => {
  const part = (from: string, to: string) => PAGE.slice(PAGE.indexOf(from), PAGE.indexOf(to));
  const sortCards = new Function(`${part("const TYPES", "const PILE")} ${part("function worth", "// ---- end prices")} ${part("const COLOR_ORDER", "// ---- end sort")}; return sortCards;`)();
  const card = (n: string, v: number, c: string, t: string, rarity: string, qty: number, price?: number) =>
    ({ n, key: n, v, c, t, qty, p: [["a", "1", rarity, "normal", qty, ...(price === undefined ? [] : [price])]] });
  const cards = [
    card("cat", 3, "W", "Creature", "common", 9, 2), card("ant", 5, "", "Artifact", "mythic", 1),
    card("bog", 0, "B", "Land", "rare", 4, 8), card("dog", 1, "GW", "Instant", "uncommon", 2, 0.5),
  ];
  const order = (by: string, reverse = false) => sortCards(cards, by, reverse).map((c: any) => c.n).join(" ");

  test("every choice has its natural direction", () => {
    assert.equal(order("name"), "ant bog cat dog");
    assert.equal(order("mv"), "bog dog cat ant");
    assert.equal(order("price"), "bog cat dog ant");
    assert.equal(order("color"), "cat dog ant bog");
    assert.equal(order("type"), "cat dog ant bog");
    assert.equal(order("rarity"), "ant bog dog cat");
    assert.equal(order("copies"), "cat bog dog ant");
  });
  test("reversing flips the order, but cards without a price stay last", () => {
    assert.equal(order("name", true), "dog cat bog ant");
    assert.equal(order("price", true), "dog cat bog ant");
  });
  test("ties fall back to name in both directions, and the list given is not reordered", () => {
    const tied = [card("b", 1, "", "Land", "rare", 1), card("a", 1, "", "Land", "rare", 1)];
    for (const reverse of [false, true]) assert.deepEqual(sortCards(tied, "mv", reverse).map((c: any) => c.n), ["a", "b"]);
    assert.equal(tied[0]!.n, "b");
  });
  test("choosing a sort mixes the groups into one list", () => {
    assert.match(PAGE, /e\.target\.id === "sort"\) \{[^}]*\$\("group"\)\.value = "none"/);
  });
  test("the page offers exactly the orders it can sort by", () => {
    const offered = [...part('<select id="sort">', '</select></label>\n      <label class="field grow">Group').matchAll(/value="(\w+)"/g)].map((m) => m[1]);
    for (const by of ["name", "mv", "price", "color", "type", "rarity", "copies"]) assert.ok(offered.includes(by), by);
  });
});

describe("update-inventory — SKILL.md", () => {
  const skill = read("SKILL.md");
  test("takes the path typed after the command", () => {
    assert.match(skill, /\$ARGUMENTS/);
    assert.match(skill, /argument-hint:/);
  });
  test("asks before a large removal and keeps the collection out of the conversation", () => {
    assert.match(skill, /Only after a yes/);
    assert.match(skill, /Never open the CSV/);
  });
});
