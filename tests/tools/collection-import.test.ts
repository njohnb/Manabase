import { test, describe } from "node:test";
import assert from "node:assert/strict";
import type { HttpClient } from "../../src/http/client.ts";
import type { Result } from "../../src/result.ts";
import { collectionImport } from "../../src/tools/collection-import.ts";

const DAY = 86_400_000;
const START = Date.UTC(2026, 11, 31);
const HEAD = "Name,Set code,Foil,Quantity,Scryfall ID";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const row = (n: number, quantity = 1, finish = "normal", name = `Card ${n}`) =>
  `"${name}",TST,${finish},${quantity},${id(n)}`;
const csv = (...rows: string[]) => `${HEAD}\n${rows.join("\n")}\n`;
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/** A real card's shape; printings 1 and 2 are one card unless a test says otherwise. */
function card(cardId: string): Record<string, unknown> {
  return {
    id: cardId, oracle_id: `oracle-${cardId}`, name: "Scryfall name", mana_cost: "{1}{G}", cmc: 2,
    type_line: "Creature", oracle_text: "Text", colors: ["G"], color_identity: ["G"], keywords: ["Reach"],
    power: "2", toughness: "3", rarity: "common", set: "tst", collector_number: "7",
    legalities: { commander: "legal", modern: "legal" }, prices: { usd: "1.23" },
  };
}

function harness(makeCard: (cardId: string) => Record<string, unknown> | undefined = card) {
  const files = new Map<string, { text: string; at: number }>();
  const norm = (p: string) => p.replaceAll("\\", "/");
  const batches: string[][] = [];
  const pauses: Array<[number, number]> = [];
  const state = { now: START, fail: undefined as undefined | ((call: number) => Result<unknown> | undefined) };
  const post = async (path: string, body: unknown): Promise<Result<unknown>> => {
    assert.equal(path, "/cards/collection");
    const ids = (body as { identifiers: Array<{ id: string }> }).identifiers.map((i) => i.id);
    batches.push(ids);
    const failure = state.fail?.(batches.length);
    if (failure !== undefined) return failure;
    const found = ids.map(makeCard).filter((c) => c !== undefined);
    const known = new Set(found.map((c) => c.id));
    return { ok: true, value: { object: "list", data: found, not_found: ids.filter((i) => !known.has(i)).map((i) => ({ id: i })) } };
  };
  const scryfall = { post, get: async () => assert.fail("no GET is ever needed") } as unknown as HttpClient;
  const deps = {
    scryfall,
    now: () => state.now,
    pause: async (ms: number) => void pauses.push([batches.length, ms]),
    cacheDir: "/cache",
    fs: {
      stat: async (p: string) => {
        const f = files.get(norm(p));
        return f && { size: Buffer.byteLength(f.text), modifiedMs: f.at };
      },
      list: async (d: string) =>
        [...files.keys()].filter((p) => p.startsWith(`${norm(d)}/`)).map((p) => p.slice(norm(d).length + 1)).filter((p) => !p.includes("/")),
      readText: async (p: string) => files.get(norm(p))?.text,
      writeText: async (p: string, text: string) => void files.set(norm(p), { text, at: state.now }),
    },
  };
  const put = (path: string, text: string, at = state.now) => void files.set(path, { text, at });
  const stored = (name: string) => JSON.parse(files.get(`/cache/collection/${name}`)?.text ?? "null");
  const snapshot = () => files.get("/cache/collection/collection.json")?.text;
  const owned = () => Object.fromEntries(
    stored("collection.json").entries.map((e: any) => [`${Number(e.scryfall_id.slice(-12))}/${e.finish}`, e.quantity]),
  );
  return { files, batches, pauses, state, deps, put, stored, snapshot, owned, run: (params = {}) => collectionImport(deps, params) };
}

const ok = (r: Result<any>) => { assert.ok(r.ok, JSON.stringify(r)); return r.value; };
const refused = (r: Result<any>) => { assert.ok(!r.ok, "expected a failure"); return r.error; };

describe("collectionImport — importing and refreshing", () => {
  test("a first import saves everything and returns counts, not cards", async () => {
    const h = harness();
    h.put("/dl/IRL.csv", csv(row(1, 2), row(1, 1, "foil"), row(3)));
    const value = ok(await h.run({ path: "/dl/IRL.csv" }));
    assert.equal(value.saved, true);
    assert.equal(value.first_import, true);
    assert.deepEqual(value.after, { copies: 4, printings: 2, cards: 2 });
    assert.deepEqual(value.added, { count: 3, entries: [] });
    assert.deepEqual(h.owned(), { "1/normal": 2, "1/foil": 1, "3/normal": 1 });
  });

  test("a refresh saves at once: added, removed and changed all land", async () => {
    const h = harness();
    h.put("/dl/IRL.csv", csv(row(1, 50), row(2), row(3)));
    ok(await h.run({ path: "/dl/IRL.csv" }));
    h.put("/dl/IRL.csv", csv(row(1, 51), row(3), row(4, 1, "foil")));
    const value = ok(await h.run());
    assert.equal(value.saved, true);
    assert.deepEqual(h.owned(), { "1/normal": 51, "3/normal": 1, "4/foil": 1 });
    assert.deepEqual(value.added, { count: 1, entries: [{ name: "Card 4", set: "TST", finish: "foil", from: 0, to: 1 }] });
    assert.deepEqual(value.removed, { count: 1, entries: [{ name: "Card 2", set: "TST", finish: "normal", from: 1, to: 0 }] });
    assert.deepEqual(value.changed, { count: 1, entries: [{ name: "Card 1", set: "TST", finish: "normal", from: 50, to: 51 }] });
    assert.deepEqual([value.before.copies, value.after.copies], [52, 53]);
  });

  test("several printings of one card count as one card", async () => {
    const h = harness((i) => ({ ...card(i), oracle_id: "same" }));
    h.put("/dl/IRL.csv", csv(row(1), row(2)));
    assert.deepEqual(ok(await h.run({ path: "/dl/IRL.csv" })).after, { copies: 2, printings: 2, cards: 1 });
  });

  test("the same export again says nothing changed", async () => {
    const h = harness();
    h.put("/dl/IRL.csv", csv(row(1)));
    ok(await h.run({ path: "/dl/IRL.csv" }));
    const value = ok(await h.run());
    assert.match(value.note, /already imported/);
    assert.equal(value.added.count + value.removed.count + value.changed.count, 0);
  });

  test("rows that could not be read are listed and the rest imports", async () => {
    const h = harness();
    h.put("/dl/IRL.csv", csv(row(1), "Bad,TST,normal,x,y"));
    const value = ok(await h.run({ path: "/dl/IRL.csv" }));
    assert.equal(value.skipped_rows.count, 1);
    assert.equal(value.skipped_rows.entries[0].line, 3);
    assert.deepEqual(h.owned(), { "1/normal": 1 });
  });
});

describe("collectionImport — finding the export", () => {
  test("with no path, the newest browser copy beside the remembered file is used and named", async () => {
    const h = harness();
    h.put("/dl/IRL.csv", csv(row(1)), START);
    ok(await h.run({ path: "/dl/IRL.csv" }));
    h.put("/dl/IRL (1).csv", csv(row(1), row(2)), START + 1);
    h.put("/dl/IRL (2).csv", csv(row(1), row(2), row(3)), START + 2);
    h.put("/dl/IRL old.csv", csv(row(9)), START + 9);
    h.put("/dl/Other.csv", csv(row(9)), START + 9);
    assert.match(ok(await h.run()).file, /IRL \(2\)\.csv$/);
    // Having imported a copy, the original name is still found when it is the newest.
    h.put("/dl/IRL.csv", csv(row(1), row(2), row(3), row(4)), START + 5);
    assert.match(ok(await h.run()).file, /IRL\.csv$/);
  });

  test("nothing remembered, or nothing left to find, asks for a path", async () => {
    const h = harness();
    assert.equal(refused(await h.run()).code, "bad_request");
    h.put("/dl/IRL.csv", csv(row(1)));
    ok(await h.run({ path: "/dl/IRL.csv" }));
    h.files.delete("/dl/IRL.csv");
    const error = refused(await h.run());
    assert.equal(error.code, "bad_request");
    assert.match(error.message, /path/);
  });

  test("a relative, missing, non-CSV or oversized file is refused before it is read", async () => {
    const h = harness();
    h.put("/dl/secrets.txt", "hunter2");
    h.put("/dl/big.csv", "hunter2".repeat(3_000_000));
    for (const path of ["IRL.csv", "/dl/nope.csv", "/dl/secrets.txt", "/dl/big.csv"]) {
      const error = refused(await h.run({ path }));
      assert.equal(error.code, "bad_request", path);
      assert.ok(!JSON.stringify(error).includes("hunter2"));
    }
  });

  test("a file that is not a ManaBox export is refused without quoting it", async () => {
    const h = harness();
    h.put("/dl/x.csv", "password\nhunter2\n");
    const error = refused(await h.run({ path: "/dl/x.csv" }));
    assert.equal(error.code, "bad_request");
    assert.ok(!error.message.includes("hunter2"));
    assert.equal(h.batches.length, 0);
  });
});

describe("collectionImport — the large-removal stop", () => {
  async function shrunk() {
    const h = harness();
    h.put("/dl/IRL.csv", csv(...range(10).map((n) => row(n, 10))));
    ok(await h.run({ path: "/dl/IRL.csv" }));
    h.batches.length = 0;
    return h;
  }

  test("removing more than 10% of copies saves nothing and requests nothing", async () => {
    const h = await shrunk();
    const before = h.snapshot();
    h.put("/dl/IRL.csv", csv(...range(8).map((n) => row(n, 10)), row(50)));
    const value = ok(await h.run());
    assert.equal(value.saved, false);
    assert.equal(value.removed.count, 2);
    assert.match(value.note, /20 of 100/);
    assert.equal(h.snapshot(), before);
    assert.equal(h.batches.length, 0);
    const confirmed = ok(await h.run({ confirm_large_removal: value.confirm_large_removal }));
    assert.equal(confirmed.saved, true);
    assert.equal(Object.keys(h.owned()).length, 9);
  });

  test("exactly 10% is not a large removal", async () => {
    const h = await shrunk();
    h.put("/dl/IRL.csv", csv(...range(9).map((n) => row(n, 10))));
    assert.equal(ok(await h.run()).saved, true);
  });

  test("copies lost from rows that remain count too", async () => {
    const h = await shrunk();
    h.put("/dl/IRL.csv", csv(...range(10).map((n) => row(n, 5))));
    assert.equal(ok(await h.run()).saved, false);
  });

  test("a made-up confirmation, or one given for another file, does not save", async () => {
    const h = await shrunk();
    h.put("/dl/IRL.csv", csv(row(1, 10)));
    const token = ok(await h.run({ confirm_large_removal: "true" })).confirm_large_removal;
    h.put("/dl/IRL.csv", csv(row(2, 10)));
    assert.equal(ok(await h.run({ confirm_large_removal: token })).saved, false);
    assert.equal(Object.keys(h.owned()).length, 10);
  });
});

describe("collectionImport — card details", () => {
  test("requests go by id, 75 at most, once per printing", async () => {
    const h = harness();
    h.put("/dl/IRL.csv", csv(...range(160).map((n) => row(n)), row(1, 1, "foil")));
    ok(await h.run({ path: "/dl/IRL.csv" }));
    assert.deepEqual(h.batches.map((b) => b.length), [75, 75, 10]);
  });

  // A 37-request import at the lane's 2/second ceiling drew a real 429 (MCP-PRD §4.1.2, 2026-12-31).
  test("it pauses a second between batches, and never after the last", async () => {
    const h = harness();
    h.put("/dl/IRL.csv", csv(...range(160).map((n) => row(n))));
    ok(await h.run({ path: "/dl/IRL.csv" }));
    assert.deepEqual(h.pauses, [[1, 1000], [2, 1000]]);
  });

  test("only new printings are requested, and everything again after 30 days", async () => {
    const h = harness();
    h.put("/dl/IRL.csv", csv(row(1, 20), row(2)));
    ok(await h.run({ path: "/dl/IRL.csv" }));
    h.batches.length = 0;
    h.put("/dl/IRL.csv", csv(row(1, 21)));
    ok(await h.run());
    assert.equal(h.batches.length, 0);
    h.put("/dl/IRL.csv", csv(row(1, 21), row(3)));
    ok(await h.run());
    assert.deepEqual(h.batches, [[id(3)]]);
    h.batches.length = 0;
    h.state.now += 31 * DAY;
    ok(await h.run());
    assert.deepEqual(h.batches, [[id(1), id(3)]]);
  });

  test("the stored card carries what a search needs, and no price", async () => {
    const h = harness();
    h.put("/dl/IRL.csv", csv(row(1)));
    ok(await h.run({ path: "/dl/IRL.csv" }));
    assert.deepEqual(h.stored("details.json").cards[id(1)], {
      fetched_at: new Date(START).toISOString(), name: "Scryfall name", oracle_id: `oracle-${id(1)}`,
      mana_cost: "{1}{G}", mana_value: 2, type_line: "Creature", oracle_text: "Text", colors: ["G"],
      color_identity: ["G"], keywords: ["Reach"], power: "2", toughness: "3", rarity: "common", set: "tst",
      collector_number: "7", commander: "legal", images: [],
    });
  });

  test("a two-faced card keeps both faces, and a face-level oracle_id groups it", async () => {
    const h = harness((i) => {
      const { oracle_id, mana_cost, oracle_text, colors, power, toughness, ...rest } = card(i);
      return { ...rest, card_faces: [
        { name: "Front", oracle_id: "shared", mana_cost: "{U}", type_line: "Creature", oracle_text: "F", colors: ["U"], power: "1", toughness: "1" },
        { name: "Back", oracle_id: "shared", mana_cost: "", type_line: "Creature", oracle_text: "B", colors: ["U"], power: "3", toughness: "2" },
      ] };
    });
    h.put("/dl/IRL.csv", csv(row(1), row(2)));
    assert.equal(ok(await h.run({ path: "/dl/IRL.csv" })).after.cards, 1);
    const saved = h.stored("details.json").cards[id(1)];
    assert.deepEqual(saved.faces.map((f: any) => [f.name, f.mana_cost, f.oracle_text, f.colors, f.power]), [
      ["Front", "{U}", "F", ["U"], "1"], ["Back", "", "B", ["U"], "3"],
    ]);
  });

  test("an id Scryfall does not know stays owned, is listed, and is not asked for every time", async () => {
    const h = harness((i) => (i === id(2) ? undefined : card(i)));
    h.put("/dl/IRL.csv", csv(row(1), row(2, 3)));
    assert.deepEqual(ok(await h.run({ path: "/dl/IRL.csv" })).unresolved, { count: 1, entries: ["Card 2"] });
    assert.equal(h.owned()["2/normal"], 3);
    h.batches.length = 0;
    assert.equal(ok(await h.run()).unresolved.count, 1);
    assert.equal(h.batches.length, 0);
  });

  test("a failed batch keeps the old collection, and a retry asks only for the rest", async () => {
    const h = harness();
    h.put("/dl/IRL.csv", csv(row(900)));
    ok(await h.run({ path: "/dl/IRL.csv" }));
    const before = h.snapshot();
    h.batches.length = 0;
    h.put("/dl/IRL.csv", csv(row(900), ...range(100).map((n) => row(n))));
    h.state.fail = (call) => (call === 2 ? { ok: false, error: { code: "rate_limited", message: "Slow down.", status: 429 } } : undefined);
    const error = refused(await h.run());
    assert.equal(error.code, "rate_limited");
    assert.equal(error.status, 429);
    assert.match(error.message, /Slow down\..*not changed/);
    assert.equal(h.snapshot(), before);
    h.state.fail = undefined;
    h.batches.length = 0;
    ok(await h.run());
    assert.deepEqual(h.batches.map((b) => b.length), [25]);
  });

  test("a body that is not a card list fails and saves no collection", async () => {
    const h = harness();
    h.put("/dl/IRL.csv", csv(row(1)));
    h.state.fail = () => ({ ok: true, value: { object: "error" } });
    assert.equal(refused(await h.run({ path: "/dl/IRL.csv" })).code, "unexpected");
    assert.equal(h.snapshot(), undefined);
  });
});

describe("collectionImport — limits and safety", () => {
  test("a 5,000-row refresh answers in under 10,000 characters", async () => {
    const h = harness((i) => (Number(i.slice(-12)) % 2 ? undefined : card(i)));
    const long = "A very long card name that goes on ".repeat(4);
    const rows = (from: number, q: number) => range(5000).map((n) => row(n + from, q, "normal", `${long}${n}`));
    h.put("/dl/IRL.csv", csv(...rows(0, 1)));
    ok(await h.run({ path: "/dl/IRL.csv" }));
    h.put("/dl/IRL.csv", csv(...rows(400, 2), ...range(50).map(() => "bad,row")));
    const value = ok(await h.run());
    assert.equal(value.saved, true);
    for (const key of ["added", "removed", "changed", "unresolved", "skipped_rows"]) {
      assert.ok(value[key].count >= 50, key);
      assert.equal(value[key].entries.length, 20, key);
    }
    assert.ok(JSON.stringify(value).length < 10_000, String(JSON.stringify(value).length));
  });

  test("a stored collection that cannot be parsed is replaced, and said so", async () => {
    const h = harness();
    h.put("/cache/collection/collection.json", "{broken");
    h.put("/cache/collection/details.json", "{broken");
    h.put("/dl/IRL.csv", csv(row(1)));
    const value = ok(await h.run({ path: "/dl/IRL.csv" }));
    assert.match(value.note, /could not be read/);
    assert.deepEqual(h.owned(), { "1/normal": 1 });
  });

  test("a disk that rejects becomes a structured failure", async () => {
    const h = harness();
    h.put("/dl/IRL.csv", csv(row(1)));
    h.deps.fs.writeText = async () => { throw new Error("disk full"); };
    const error = refused(await h.run({ path: "/dl/IRL.csv" }));
    assert.equal(error.code, "unexpected");
    assert.match(error.message, /disk full/);
  });
});

describe("collectionImport — pictures for the inventory page", () => {
  const withImages = (i: string) => ({ ...card(i), set_name: "Test Set", image_uris: { grid: `https://img.test/${i}.webp?1`, display: "no" } });

  test("keeps the set name and the picture addresses as served", async () => {
    const h = harness((i) => i === id(2)
      ? { ...card(i), card_faces: [{ name: "A", image_uris: { grid: "https://img.test/a?1" } }, { name: "B", image_uris: { grid: "https://img.test/b?1" } }] }
      : withImages(i));
    h.put("/dl/IRL.csv", csv(row(1), row(2)));
    ok(await h.run({ path: "/dl/IRL.csv" }));
    const { cards } = h.stored("details.json");
    assert.deepEqual([cards[id(1)].set_name, cards[id(1)].images], ["Test Set", [`https://img.test/${id(1)}.webp?1`]]);
    assert.deepEqual(cards[id(2)].images, ["https://img.test/a?1", "https://img.test/b?1"]);
  });

  test("details saved before pictures were kept are fetched again, once", async () => {
    const h = harness(withImages);
    h.put("/dl/IRL.csv", csv(row(1)));
    ok(await h.run({ path: "/dl/IRL.csv" }));
    const details = h.stored("details.json");
    delete details.cards[id(1)].images;
    h.put("/cache/collection/details.json", JSON.stringify(details));
    ok(await h.run());
    ok(await h.run());
    assert.equal(h.batches.length, 2);
  });
});
