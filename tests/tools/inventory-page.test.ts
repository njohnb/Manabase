import { test, describe } from "node:test";
import assert from "node:assert/strict";
import type { StoredCard } from "../../src/collection/store.ts";
import type { HttpClient } from "../../src/http/client.ts";
import type { Result } from "../../src/result.ts";
import { inventoryPage } from "../../src/tools/inventory-page.ts";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const uri = (n: number, face = "front") => `https://img.test/grid/${face}/${n}.webp?1`;
const entry = (n: number, quantity = 1, finish = "normal") => ({ scryfall_id: id(n), finish, name: `Card ${n}`, quantity });
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

function details(n: number, extra: Partial<StoredCard> = {}): StoredCard {
  return {
    fetched_at: "2026-12-31T00:00:00.000Z", name: `Card ${n}`, oracle_id: `o${n}`, mana_cost: "{G}", mana_value: 1,
    type_line: "Creature — Elf", oracle_text: "Text", power: "1", toughness: "2", color_identity: ["G"], rarity: "common",
    set: "tst", set_name: "Test Set", collector_number: String(n), commander: "legal", images: [uri(n)], ...extra,
  };
}

function harness(entries = [entry(1)], overrides: Record<number, Partial<StoredCard>> = {}) {
  const files = new Map<string, string | Uint8Array>();
  const norm = (p: string) => p.replaceAll("\\", "/");
  const fetched: string[] = [];
  const state = {
    now: 0, fail: undefined as undefined | ((path: string) => Result<unknown> | undefined),
    /** Clock cost of one sheet. */ sheetMs: 0,
  };
  const own = (list: ReturnType<typeof entry>[], over = overrides) => {
    files.set("/c/collection/collection.json", JSON.stringify({ path: "/x.csv", hash: "h", imported_at: "2026-12-31T18:00:00.000Z", entries: list }));
    files.set("/c/collection/details.json", JSON.stringify({
      cards: Object.fromEntries(list.map((e) => { const n = Number(e.scryfall_id.slice(-12)); return [e.scryfall_id, details(n, over[n])]; })),
    }));
  };
  own(entries);
  const deps = {
    images: {
      get: async (path: string) => {
        fetched.push(path);
        return state.fail?.(path) ?? { ok: true as const, value: new TextEncoder().encode(path) };
      },
    } as unknown as HttpClient,
    imagesBaseUrl: "https://img.test",
    files: {
      stat: async () => undefined, list: async () => [],
      readText: async (p: string) => files.get(norm(p)) as string | undefined,
      writeText: async (p: string, t: string) => void files.set(norm(p), t),
    },
    bytes: {
      exists: async (p: string) => files.has(norm(p)),
      writeBytes: async (p: string, b: Uint8Array) => void files.set(norm(p), b),
    },
    codec: {
      decode: async () => ({ data: new Uint8ClampedArray([9, 9, 9, 255]), width: 1, height: 1 }),
      encode: async (p: { width: number; height: number }) => { state.now += state.sheetMs; return new Uint8Array([p.width % 256, fetched.length % 256]); },
    },
    now: () => state.now,
    cacheDir: "/c",
  };
  const data = () => JSON.parse(files.get("/c/inventory/page/data.json") as string);
  return { files, fetched, state, own, data, run: (params = {}) => inventoryPage(deps, params) };
}
const ok = (r: Result<any>) => { assert.ok(r.ok, JSON.stringify(r)); return r.value; };
const refused = (r: Result<any>) => { assert.ok(!r.ok, "expected a failure"); return r.error; };

describe("inventoryPage — building", () => {
  test("with no imported collection it says to import one", async () => {
    const h = harness();
    h.files.clear();
    const error = refused(await h.run());
    assert.equal(error.code, "bad_request");
    assert.match(error.message, /import/i);
  });

  test("the first build gives every file to upload and fetches each address exactly as stored", async () => {
    const h = harness(range(1, 17).map((n) => entry(n)));
    const v = ok(await h.run());
    assert.equal(v.done, true);
    assert.deepEqual(v.upload, [["s/000.webp", "s/001.webp", "data.json"]]);
    assert.deepEqual([v.cards, v.copies, v.remove, v.page_url], [17, 17, [], undefined]);
    assert.equal(h.fetched.length, 17);
    assert.ok(h.fetched.includes("/grid/front/1.webp?1"));
    assert.ok(h.files.has("/c/inventory/page/s/001.webp"));
  });

  test("page data carries card facts, every printing, and no path or import time", async () => {
    const h = harness([entry(1, 2), entry(1, 1, "foil"), entry(2, 5)], { 1: { oracle_id: "same" }, 2: { oracle_id: "same" } });
    ok(await h.run());
    const d = h.data();
    assert.equal(d.cards.length, 1);
    assert.deepEqual(d.cards[0], {
      n: "Card 1", m: "{G}", v: 1, t: "Creature — Elf", c: "G", x: "Text", l: true, s: "1/2",
      p: [["tst", "1", "common", "normal", 2], ["tst", "1", "common", "foil", 1], ["tst", "2", "common", "normal", 5]], i: [0],
    });
    assert.deepEqual(d.sets, { tst: "Test Set" });
    assert.equal("currency" in d, false, "no currency when nothing has a price");
    assert.equal(h.fetched[0], "/grid/front/2.webp?1", "the printing owned most is pictured");
    assert.doesNotMatch(JSON.stringify(d), /x\.csv|18:00/);
  });

  test("prices sit on their printings in the page's one currency; others are left off", async () => {
    const h = harness([
      { ...entry(1, 2), price: 0.35, currency: "USD" }, { ...entry(2), price: 9, currency: "EUR" }, entry(3),
    ] as any);
    ok(await h.run());
    const d = h.data();
    assert.equal(d.currency, "USD");
    assert.deepEqual(d.cards.map((c: any) => c.p[0].slice(4)), [[2, 0.35], [1], [1]]);
  });

  test("a two-faced card has a picture and text for both faces", async () => {
    const h = harness([entry(1)], { 1: {
      images: [uri(1), uri(1, "back")], faces: [{ mana_cost: "{U}", oracle_text: "Front", power: "1", toughness: "1" }, { mana_cost: "", oracle_text: "Back", power: "3", toughness: "2" }],
    } });
    ok(await h.run());
    const [c] = h.data().cards;
    assert.deepEqual([c.i, c.x, c.s, c.m], [[0, 1], "Front\n//\nBack", "1/1 // 3/2", "{U}"]);
  });

  test("a card Scryfall does not know stays on the page with no picture and no legality claim", async () => {
    const h = harness([entry(1)]);
    h.files.set("/c/collection/details.json", JSON.stringify({ cards: { [id(1)]: { fetched_at: "x", not_found: true } } }));
    const v = ok(await h.run());
    const [c] = h.data().cards;
    assert.deepEqual([c.n, c.i, c.l, v.without_picture], ["Card 1", [], true, 1]);
  });
});

describe("inventoryPage — refreshing", () => {
  const published = async (h: ReturnType<typeof harness>) => {
    const v = ok(await h.run());
    return ok(await h.run({ published_build: v.build, page_url: "https://page" }));
  };

  test("after a recorded upload, nothing is left to send and the address is remembered", async () => {
    const h = harness(range(1, 20).map((n) => entry(n)));
    await published(h);
    const v = ok(await h.run());
    assert.deepEqual([v.upload, v.page_url], [[], "https://page"]);
    assert.equal(h.fetched.length, 20, "nothing is downloaded twice");
  });

  test("a new card joins the last sheet; the others keep their places and are not sent", async () => {
    const h = harness(range(1, 20).map((n) => entry(n)));
    await published(h);
    const before = Object.fromEntries(h.data().cards.map((c: any) => [c.n, c.i]));
    // "Card 0" would sort first, so this also shows places are not reassigned by order.
    h.own([entry(0), ...range(1, 20).map((n) => entry(n))]);
    const v = ok(await h.run());
    assert.deepEqual(v.upload, [["s/001.webp", "data.json"]]);
    const after = Object.fromEntries(h.data().cards.map((c: any) => [c.n, c.i]));
    assert.deepEqual(after["Card 0"], [20]);
    for (const n of range(1, 20)) assert.deepEqual(after[`Card ${n}`], before[`Card ${n}`]);
  });

  test("removing a card only changes the data", async () => {
    const h = harness(range(1, 20).map((n) => entry(n)));
    await published(h);
    h.own(range(2, 20).map((n) => entry(n)));
    const v = ok(await h.run());
    assert.deepEqual([v.upload, v.cards], [[["data.json"]], 19]);
  });

  test("once most places are empty it starts over and names the files to remove", async () => {
    const h = harness(range(1, 40).map((n) => entry(n)));
    await published(h);
    h.own(range(1, 10).map((n) => entry(n)));
    const v = ok(await h.run());
    assert.deepEqual(v.upload, [["s/000.webp", "data.json"]]);
    assert.deepEqual(v.remove, ["s/001.webp", "s/002.webp"]);
  });

  test("all_files sends everything again, for a page that no longer exists", async () => {
    const h = harness();
    await published(h);
    const v = ok(await h.run({ all_files: true }));
    assert.deepEqual([v.upload, v.page_url], [[["s/000.webp", "data.json"]], undefined]);
  });

  test("recording a build that is not the latest is refused", async () => {
    const h = harness();
    ok(await h.run());
    assert.equal(refused(await h.run({ published_build: "nope", page_url: "https://page" })).code, "bad_request");
  });
});

describe("inventoryPage — long and interrupted builds", () => {
  test("a long build stops with progress and continues on the next call", async () => {
    const h = harness(range(1, 48).map((n) => entry(n)));
    h.state.sheetMs = 30_000;
    const first = ok(await h.run());
    assert.deepEqual([first.done, first.sheets_ready, first.sheets_total, first.upload], [false, 2, 3, undefined]);
    assert.equal(ok(await h.run()).done, true);
    assert.equal(h.fetched.length, 48);
  });

  test("a refused download stops the build, saves no half sheet, and keeps finished ones", async () => {
    const h = harness(range(1, 32).map((n) => entry(n)));
    h.state.fail = (path) => path.includes("/32.") ? { ok: false, error: { code: "rate_limited", message: "slow down" } } : undefined;
    const error = refused(await h.run());
    assert.equal(error.code, "rate_limited");
    assert.ok(h.files.has("/c/inventory/page/s/000.webp") !== h.files.has("/c/inventory/page/s/001.webp"));
    h.state.fail = undefined;
    assert.equal(ok(await h.run()).done, true);
  });

  test("a picture that no longer exists leaves that card without one", async () => {
    const h = harness([entry(1), entry(2)]);
    h.state.fail = (path) => path.includes("/2.") ? { ok: false, error: { code: "not_found", status: 404, message: "gone" } } as any : undefined;
    const v = ok(await h.run());
    assert.equal(v.without_picture, 1);
    assert.deepEqual(h.data().cards.map((c: any) => c.i), [[0], [-1]]);
  });

  test("an address on another host is never fetched", async () => {
    const h = harness([entry(1)], { 1: { images: ["https://elsewhere.test/a.webp"] } });
    assert.equal(ok(await h.run()).without_picture, 1);
    assert.deepEqual(h.fetched, []);
  });
});
