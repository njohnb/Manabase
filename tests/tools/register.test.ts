import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Failure, Result } from "../../src/result.ts";
import type { HttpClient } from "../../src/http/client.ts";
import type { ScryfallList } from "../../src/scryfall/types.ts";
import type { SpellbookVariantList } from "../../src/spellbook/types.ts";
import type { CardSearchData } from "../../src/tools/card-search.ts";
import { cardSearch } from "../../src/tools/card-search.ts";
import type { ComboSearchData } from "../../src/tools/combo-search.ts";
import type { ComboFindDeckData } from "../../src/tools/combo-find-deck.ts";
import { dispatchToolCall, registerTools, toolDefinitions, toolDefinitionsFor } from "../../src/tools/register.ts";
import type { Clients } from "../../src/tools/register.ts";
import { createRulesStore } from "../../src/rules/store.ts";
import type { RulesStore } from "../../src/rules/store.ts";
import type { CardImagesDeps } from "../../src/tools/card-images.ts";
import type { CollectionImportDeps } from "../../src/tools/collection-import.ts";
import { syntheticCr } from "../rules/synthetic-cr.ts";

// Same pattern as card-search.test.ts: loaded at runtime, so no `resolveJsonModule` and
// identical behaviour under type stripping and under the esbuild bundle.
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8"));
}

const searchPage1 = fixture("search-page-1.json") as ScryfallList;
const variantsPage1 = fixture("spellbook/variants-page1.json") as SpellbookVariantList;
const findMyCombosDeck = fixture("spellbook/find-my-combos-deck.json");

/**
 * Synthesized, not a fixture: an all-found `POST /cards/collection` reply. The handler reads only
 * `data[].name` and `not_found[].name`, and these dispatch tests are about ROUTING — the real
 * `collection-not-found.json` belongs to the suite that tests the reporting of misses.
 */
const collectionAllFound = { object: "list", not_found: [], data: [{ name: "Sol Ring" }] };

interface RecordedCall {
  path: string;
  query: Record<string, string | undefined> | undefined;
}

/** Object-literal client that records its arguments and returns a canned Result. */
function makeFakeClient(result: Result<unknown>): { client: HttpClient; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const client: HttpClient = {
    get(path, query) {
      calls.push({ path, query });
      return Promise.resolve(result);
    },
    // Both tools reach their source by GET only. `post` exists because Slice 15 made both client
    // types aliases of the shared `HttpClient`; it rejects so an accidental POST fails loudly.
    post: (path: string) =>
      Promise.reject(new Error(`fake client: no tool in this slice may POST (${path})`)),
  };
  return { client, calls };
}

/**
 * Both clients at once, with DISTINGUISHABLE canned responses, so a handler reaching the wrong
 * source produces a wrong payload rather than a passing test.
 */
function makeClients(): {
  clients: Clients;
  scryfallCalls: RecordedCall[];
  spellbookCalls: RecordedCall[];
} {
  const scryfall = makeFakeClient({ ok: true, value: searchPage1 });
  const spellbook = makeFakeClient({ ok: true, value: variantsPage1 });
  return {
    clients: { scryfall: scryfall.client, spellbook: spellbook.client },
    scryfallCalls: scryfall.calls,
    spellbookCalls: spellbook.calls,
  };
}

interface PostedCall extends RecordedCall {
  body: unknown;
}

/**
 * Both clients with a WORKING post, for the one tool that uses the verb.
 *
 * `get` rejects on both: `combo_find_deck` reaches each source by POST only, and a lenient fake
 * would let a wrong verb pass unnoticed. The two canned bodies are different shapes, so a
 * mis-routed call produces a body the handler cannot read rather than a passing test.
 */
function makePostClients(spellbookBody: unknown = findMyCombosDeck): {
  clients: Clients;
  scryfallPosts: PostedCall[];
  spellbookPosts: PostedCall[];
} {
  const scryfallPosts: PostedCall[] = [];
  const spellbookPosts: PostedCall[] = [];

  const refuseGet = (path: string): Promise<never> =>
    Promise.reject(new Error(`fake client: combo_find_deck must not GET (${path})`));

  const clients: Clients = {
    scryfall: {
      get: refuseGet,
      post(path, body, query) {
        scryfallPosts.push({ path, body, query });
        return Promise.resolve({ ok: true, value: collectionAllFound });
      },
    },
    spellbook: {
      get: refuseGet,
      post(path, body, query) {
        spellbookPosts.push({ path, body, query });
        return Promise.resolve({ ok: true, value: spellbookBody });
      },
    },
  };

  return { clients, scryfallPosts, spellbookPosts };
}

/** One source only, for the CAP-01 cases that predate the bundle. */
function scryfallOnly(result: Result<unknown>): { clients: Clients; calls: RecordedCall[] } {
  const scryfall = makeFakeClient(result);
  const spellbook = makeFakeClient(result);
  return {
    clients: { scryfall: scryfall.client, spellbook: spellbook.client },
    calls: scryfall.calls,
  };
}

const EXPECTED_DESCRIPTION =
  "Search Magic: The Gathering cards using Scryfall query syntax, evaluated by Scryfall " +
  "itself — supports all operators including `t:`, `o:`, `f:`, `cmc`, `usd`, `otag:`, " +
  "`art:`, and regex (`o:/…/`). Returns per-card gameplay fields, format legalities, and a " +
  "USD price with finish. 88 cards per page; the response reports `total_cards` and " +
  "`has_more`. Legalities are trimmed to the format the query names (`legalities` to widen); " +
  "formats absent from `legalities_included` were not returned and are not claims about " +
  "legality.";

const EXPECTED_COMBO_DESCRIPTION =
  "Find Magic: The Gathering combos using Commander Spellbook query syntax, evaluated by " +
  "Commander Spellbook itself — `card:\"Thassa's Oracle\"` is the common case. Returns each " +
  "combo's cards, what it produces, mana needed, prerequisites, and a step-by-step description. " +
  "Pages are sized by bytes, not by a fixed count, so combos per page varies; the response " +
  "reports `total_combos`, `has_more` and `next_offset` — pass `next_offset` back as `offset` " +
  "for the next page, never a computed one. `format` names the single format legality is judged " +
  "for (default `commander`); these format names are not Scryfall's, and an unrecognized one is " +
  "refused rather than guessed. An invalid query returns Commander Spellbook's error text " +
  "verbatim — correct it and retry.";

const EXPECTED_FIND_DECK_DESCRIPTION =
  "Find which Magic: The Gathering combos a decklist already contains, and — with " +
  '`include: "matched+near"` — the ones it is one card away from, classified by Commander ' +
  "Spellbook. `cards` is main-deck card NAMES only: no quantities and no objects, so strip a " +
  'leading count ("1 Sol Ring" will not resolve). `commanders` is separate and optional. Every ' +
  "submitted name is checked against Scryfall first, and any it does not recognize is listed in " +
  "`unresolved_cards`, which is always present — Commander Spellbook ignores an unknown name " +
  "silently, so this is the only signal that a typo cost you combos. Submit a double-faced card " +
  "by ONE face name: the combined `Front // Back` form is reported unresolved even though the " +
  "card is real. Near-misses are the bulk of " +
  "the data and are absent unless asked for. Pages are filled to a byte budget rather than to a " +
  "combo count, so combos per page varies: pass the previous response's `next_offset` back as " +
  "`offset`, never a computed one. Each call re-fetches and re-classifies the whole deck — there " +
  "is no cursor — and changing `include` or the decklist changes what an offset means, so restart " +
  "at 0. `format` names the single format legality is judged for (default `commander`); these " +
  "format names are not Scryfall's, and an unrecognized one is refused rather than guessed.";

const parseBody = (result: { content: Array<{ type: "text"; text: string }> }): unknown =>
  JSON.parse(result.content[0]!.text);

describe("toolDefinitions", () => {
  test("[CAP-01 #1] card_search is the first tool, with the spec's description", () => {
    const tool = toolDefinitions[0]!;
    assert.equal(tool.name, "card_search");
    assert.equal(tool.description, EXPECTED_DESCRIPTION);
  });

  test("[CAP-03 to CAP-07] tools/list reports exactly EIGHT tools, inventory_page last", () => {
    assert.equal(toolDefinitions.length, 8);
    assert.deepEqual(
      toolDefinitions.map((t) => t.name),
      ["card_search", "combo_search", "combo_find_deck", "card_rulings", "rules_lookup", "card_images", "collection_import", "inventory_page"],
    );
  });

  test("[CAP-05] card_images' description names the cap, both miss lists, image_dir and the face split", () => {
    const description = toolDefinitions[5]!.description;
    assert.match(description, /at most 200/);
    assert.match(description, /unresolved_cards/);
    assert.match(description, /unhandled/);
    assert.match(description, /image_dir/);
    assert.match(description, /Front \/\/ Back/);
    assert.match(description, /image_status/);
    // Code review: pages by bytes, and names the per-face drag URI.
    assert.match(description, /next_names/);
    assert.match(description, /`uri`/);
    const schema = toolDefinitions[5]!.inputSchema as {
      required: string[];
      properties: Record<string, { type: string; maxItems?: number }>;
    };
    assert.deepEqual(schema.required, ["names"]);
    assert.equal(schema.properties.names!.maxItems, 200);
  });

  test("[CAP-03] card_rulings' description names the cap, unresolved_cards and the one-face-name rule", () => {
    const description = toolDefinitions[3]!.description;
    assert.match(description, /at most 10/);
    assert.match(description, /unresolved_cards/);
    // Same verified §4.1.2 trap as combo_find_deck: the batch resolver rejects `Front // Back`.
    assert.match(description, /Front \/\/ Back/);
    assert.match(description, /ONE face name/);
  });

  test("[CAP-03] card_rulings input schema requires cards", () => {
    const schema = toolDefinitions[3]!.inputSchema as {
      required: string[];
      properties: Record<string, { type: string; maxItems?: number }>;
    };
    assert.deepEqual(schema.required, ["cards"]);
    assert.equal(schema.properties.cards!.type, "array");
    assert.equal(schema.properties.cards!.maxItems, 10);
  });

  test("[requirement 14] combo_search carries the spec's description exactly", () => {
    // Asserted against a local constant on purpose: update this deliberately, never to make a
    // test pass. The description is resident context on every surface.
    assert.equal(toolDefinitions[1]!.description, EXPECTED_COMBO_DESCRIPTION);
  });

  test("[Slice 17 #19] combo_find_deck carries the spec's description exactly", () => {
    // Same rule as above: change this deliberately, never to make a test pass.
    assert.equal(toolDefinitions[2]!.description, EXPECTED_FIND_DECK_DESCRIPTION);
  });

  test("[Slice 17 requirement 11] the description tells the model to strip quantities", () => {
    // Requirement 11: a pasted "1 Sol Ring" surfaces in `unresolved_cards`, which is loud and
    // correct — but the model should not have to discover that by failing a call.
    const description = toolDefinitions[2]!.description;
    assert.match(description, /1 Sol Ring/);
    assert.match(description, /NAMES only/);
    // Requirement 9's two paging consequences: an offset means nothing under a different
    // `include`, and there is no cursor to resume from.
    assert.match(description, /no cursor/);
    assert.match(description, /restart\s+at 0/);
    // Measured live 2026-08-25: `POST /cards/collection` rejects the combined `Front // Back`
    // name, so four real cards in a 100-card deck were reported unresolved. The signal stays
    // honest only if the model knows the difference between that and a typo.
    assert.match(description, /Front \/\/ Back/);
  });

  test("[requirement 14] no description names a scoped tool name", () => {
    // The scoped form is constructed per surface and is not a property of the server
    // (PLUGIN-PRD P-12), so a hardcoded one is wrong somewhere by construction.
    for (const tool of toolDefinitions) {
      assert.equal(tool.description.includes("mcp__plugin"), false, tool.name);
      assert.equal(tool.description.includes("Manabase:"), false, tool.name);
    }
  });

  test("combo_search input schema requires q and declares offset and format", () => {
    const schema = toolDefinitions[1]!.inputSchema as {
      type: string;
      required: string[];
      properties: Record<string, { type: string; enum?: string[]; minimum?: number }>;
    };

    assert.equal(schema.type, "object");
    assert.deepEqual(schema.required, ["q"]);
    assert.deepEqual(Object.keys(schema.properties), ["q", "offset", "format"]);
    assert.equal(schema.properties.q!.type, "string");
    // 0-based and minimum 0, not a 1-based page: the page size is not constant, so a page number
    // cannot express where the next page starts.
    assert.equal(schema.properties.offset!.type, "integer");
    assert.equal(schema.properties.offset!.minimum, 0);
    // A string, NOT a 16-value enum: sixteen values is a large resident cost for a parameter
    // almost nobody sets, and the handler's refusal names the valid set when it matters.
    assert.equal(schema.properties.format!.type, "string");
    assert.equal(schema.properties.format!.enum, undefined);
  });

  test("[Slice 17 #19] combo_find_deck input schema requires cards and declares the four optionals", () => {
    const schema = toolDefinitions[2]!.inputSchema as {
      type: string;
      required: string[];
      properties: Record<
        string,
        { type: string; enum?: string[]; minimum?: number; minItems?: number; items?: { type: string } }
      >;
    };

    assert.equal(schema.type, "object");
    assert.deepEqual(schema.required, ["cards"]);
    assert.deepEqual(Object.keys(schema.properties), [
      "cards", "commanders", "include", "offset", "format",
    ]);
    // `string[]`, not objects and not `{name, quantity}` — quantity carries no combo information
    // (Slice 17 requirement 11).
    assert.equal(schema.properties.cards!.type, "array");
    assert.equal(schema.properties.cards!.items!.type, "string");
    assert.equal(schema.properties.cards!.minItems, 1);
    assert.equal(schema.properties.commanders!.type, "array");
    // Additive and defaulting to cheap: forgetting it returns a smaller TRUE answer rather than
    // failing a call invisibly (MCP-PRD OQ-13's direction).
    assert.deepEqual(schema.properties.include!.enum, ["matched", "matched+near"]);
    assert.equal(schema.properties.offset!.type, "integer");
    assert.equal(schema.properties.offset!.minimum, 0);
    assert.equal(schema.properties.format!.type, "string");
  });

  test("input schema requires q and declares the documented optionals", () => {
    const schema = toolDefinitions[0]!.inputSchema as {
      type: string;
      required: string[];
      properties: Record<string, { type: string; enum?: string[]; minimum?: number }>;
    };

    assert.equal(schema.type, "object");
    assert.deepEqual(schema.required, ["q"]);
    assert.deepEqual(Object.keys(schema.properties), [
      "q", "unique", "order", "dir", "page", "legalities",
    ]);
    assert.equal(schema.properties.q!.type, "string");
    assert.deepEqual(schema.properties.unique!.enum, ["cards", "prints", "art"]);
    assert.equal(schema.properties.order!.type, "string");
    assert.deepEqual(schema.properties.dir!.enum, ["auto", "asc", "desc"]);
    assert.equal(schema.properties.page!.type, "integer");
    assert.equal(schema.properties.page!.minimum, 1);
    assert.deepEqual(schema.properties.legalities!.enum, ["queried", "default", "all"]);
  });
});

describe("dispatchToolCall — success", () => {
  test("valid args produce a non-error result whose text is the shaped CardSearchData", async () => {
    const { clients, calls } = scryfallOnly({ ok: true, value: searchPage1 });

    const result = await dispatchToolCall(clients, "card_search", { q: "t:goblin" });

    assert.ok(!("isError" in result) || result.isError !== true);
    assert.equal(result.content.length, 1);
    assert.equal(result.content[0]!.type, "text");

    // The payload is exactly what the handler produced — dispatch reshapes nothing.
    const expected = await cardSearch(makeFakeClient({ ok: true, value: searchPage1 }).client, {
      q: "t:goblin",
    });
    assert.ok(expected.ok);
    assert.deepEqual(parseBody(result), JSON.parse(JSON.stringify(expected.value)));

    // Handler defaults reached the client untouched.
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.path, "/cards/search");
    assert.equal(calls[0]!.query!.q, "t:goblin");
    assert.equal(calls[0]!.query!.unique, "cards");
    assert.equal(calls[0]!.query!.page, "1");
  });

  test("well-typed optionals pass through", async () => {
    const { clients, calls } = scryfallOnly({ ok: true, value: searchPage1 });

    const result = await dispatchToolCall(clients, "card_search", {
      q: "t:dragon",
      unique: "prints",
      order: "cmc",
      dir: "desc",
      page: 3,
    });

    assert.ok(!("isError" in result) || result.isError !== true);
    assert.deepEqual(calls[0]!.query, {
      q: "t:dragon",
      unique: "prints",
      order: "cmc",
      dir: "desc",
      // Our pages are half an upstream page, so page 3 is the first half of upstream page 2.
      page: "2",
    });
  });

  test("legalities: a valid enum reaches the handler; anything else falls back to queried", async () => {
    for (const [sent, expected] of [
      ["all", "all"],
      ["default", "default"],
      // Wrong-typed and unknown values are dropped rather than rejected, so the handler's
      // "queried" default takes over (MCP-PRD D-10 — no throwing, no error for a bad optional).
      [42, "queried"],
      ["verbose", "queried"],
      [undefined, "queried"],
    ] as const) {
      const { clients } = scryfallOnly({ ok: true, value: searchPage1 });
      const result = await dispatchToolCall(clients, "card_search", {
        q: "t:dragon f:commander",
        ...(sent !== undefined ? { legalities: sent } : {}),
      });
      assert.ok(!("isError" in result) || result.isError !== true);
      const body = parseBody(result) as { legalities_mode: string };
      assert.equal(body.legalities_mode, expected, `legalities: ${JSON.stringify(sent)}`);
    }
  });

  test("wrong-typed optionals and unknown keys are dropped, not rejected", async () => {
    const { clients, calls } = scryfallOnly({ ok: true, value: searchPage1 });

    const result = await dispatchToolCall(clients, "card_search", {
      q: "t:goblin",
      page: "3",          // string, not integer
      unique: "bogus",    // not in the enum
      dir: 7,             // not a string
      order: 42,          // not a string
      colour: "blue",     // unknown key
    });

    assert.ok(!("isError" in result) || result.isError !== true);
    const parsed = parseBody(result) as CardSearchData;
    assert.equal(parsed.page, 1);
    assert.deepEqual(calls[0]!.query, {
      q: "t:goblin",
      unique: "cards",
      order: undefined,
      dir: undefined,
      page: "1",
    });
  });
});

describe("dispatchToolCall — handler failure is a structured result", () => {
  test("[CAP-01 #3] bad_request comes back as isError with Scryfall's details verbatim", async () => {
    const error: Failure["error"] = {
      code: "bad_request",
      message: "Scryfall rejected the request as malformed.",
      details: "All of your terms were ignored.",
      status: 400,
    };
    const { clients } = scryfallOnly({ ok: false, error });

    const result = await dispatchToolCall(clients, "card_search", { q: "illustrationtag:dragon" });

    assert.equal(result.isError, true);
    const body = parseBody(result) as { error: Failure["error"] };
    assert.equal(body.error.code, "bad_request");
    assert.equal(body.error.details, "All of your terms were ignored.");
    assert.equal(body.error.status, 400);
    assert.deepEqual(body.error, error);
  });
});

describe("dispatchToolCall — argument validation", () => {
  const badArgs: Array<[string, unknown]> = [
    ["undefined", undefined],
    ["null", null],
    ["a string", "q=t:goblin"],
    ["an array", [{ q: "t:goblin" }]],
    ["an object with no q", { unique: "cards" }],
    ["an object with a non-string q", { q: 42 }],
  ];

  for (const [label, args] of badArgs) {
    test(`[CAP-01 #4] ${label} yields bad_request without throwing`, async () => {
      const { clients, calls } = scryfallOnly({ ok: true, value: searchPage1 });

      const result = await dispatchToolCall(clients, "card_search", args);

      assert.equal(result.isError, true);
      const body = parseBody(result) as { error: { code: string; message: string } };
      assert.equal(body.error.code, "bad_request");
      assert.ok(body.error.message.length > 0);
      assert.equal(calls.length, 0); // never reaches the network layer
    });
  }
});

describe("dispatchToolCall — unknown tool name", () => {
  test("[CAP-01 #4] rejects — the one protocol-level error", async () => {
    const { clients, calls } = scryfallOnly({ ok: true, value: searchPage1 });

    await assert.rejects(
      dispatchToolCall(clients, "nope", { q: "t:goblin" }),
      /nope/,
    );
    assert.equal(calls.length, 0);
  });

  test("[Slice 17 #19] an unknown name still throws now that there are three tools", async () => {
    const { clients, scryfallCalls, spellbookCalls } = makeClients();

    // Slice 16 used `combo_find_deck` here as the not-yet-real name. It is real now, so the probe
    // moved to a name no slice will ever claim — a tool that exists must never be the evidence
    // that unknown tools throw.
    await assert.rejects(dispatchToolCall(clients, "deck_read", { q: "x" }), /deck_read/);

    assert.equal(scryfallCalls.length, 0);
    assert.equal(spellbookCalls.length, 0);
  });
});

describe("dispatchToolCall — each tool reaches ONE source", () => {
  test("[requirement 12] card_search reaches scryfall and never spellbook", async () => {
    const { clients, scryfallCalls, spellbookCalls } = makeClients();

    const result = await dispatchToolCall(clients, "card_search", { q: "t:goblin" });

    assert.ok(!("isError" in result) || result.isError !== true);
    assert.equal(scryfallCalls.length, 1);
    assert.equal(scryfallCalls[0]!.path, "/cards/search");
    assert.equal(spellbookCalls.length, 0);
    // The two fakes return different fixtures, so a mis-route is a wrong payload, not a pass.
    assert.ok("cards" in (parseBody(result) as object));
  });

  test("[requirement 12] combo_search reaches spellbook and never scryfall", async () => {
    const { clients, scryfallCalls, spellbookCalls } = makeClients();

    const result = await dispatchToolCall(clients, "combo_search", { q: 'card:"Thassa\'s Oracle"' });

    assert.ok(!("isError" in result) || result.isError !== true);
    assert.equal(spellbookCalls.length, 1);
    assert.equal(spellbookCalls[0]!.path, "/variants/");
    assert.equal(scryfallCalls.length, 0);

    const body = parseBody(result) as ComboSearchData;
    assert.equal(body.combos.length, 40); // the whole cheap fixture fits one byte-budgeted page
    assert.equal(body.total_combos, 96);
    assert.equal(body.format, "commander");
  });

  test("[Slice 17 #19] combo_find_deck is the ONE tool that reaches both sources", async () => {
    const { clients, scryfallPosts, spellbookPosts } = makePostClients();

    const result = await dispatchToolCall(clients, "combo_find_deck", {
      cards: ["Demonic Consultation", "Thassa's Oracle"],
    });

    assert.ok(!("isError" in result) || result.isError !== true);
    assert.equal(scryfallPosts.length, 1);
    assert.equal(scryfallPosts[0]!.path, "/cards/collection");
    assert.equal(spellbookPosts.length, 1);
    assert.equal(spellbookPosts[0]!.path, "/find-my-combos");

    const body = parseBody(result) as ComboFindDeckData;
    assert.equal(body.include, "matched");
    assert.equal(body.color_identity, "UBR");
    assert.deepEqual(body.unresolved_cards, []);
  });

  test("[CAP-03] card_rulings reaches scryfall and never spellbook", async () => {
    const scryfallCalls: string[] = [];
    const spellbookCalls: string[] = [];
    const clients: Clients = {
      scryfall: {
        get(path) {
          scryfallCalls.push(`GET ${path}`);
          return Promise.resolve({ ok: true, value: { object: "list", has_more: false, data: [] } });
        },
        post(path) {
          scryfallCalls.push(`POST ${path}`);
          return Promise.resolve({
            ok: true,
            value: {
              object: "list",
              not_found: [],
              data: [{ name: "Sol Ring", id: "abc", scryfall_uri: "https://scryfall.com/card/x/1/sol-ring" }],
            },
          });
        },
      },
      spellbook: {
        get(path) {
          spellbookCalls.push(path);
          return Promise.reject(new Error("card_rulings must not reach spellbook"));
        },
        post(path) {
          spellbookCalls.push(path);
          return Promise.reject(new Error("card_rulings must not reach spellbook"));
        },
      },
    };

    const result = await dispatchToolCall(clients, "card_rulings", { cards: ["Sol Ring"] });

    assert.ok(!("isError" in result) || result.isError !== true);
    assert.deepEqual(scryfallCalls, ["POST /cards/collection", "GET /cards/abc/rulings"]);
    assert.deepEqual(spellbookCalls, []);
    assert.deepEqual(parseBody(result), {
      cards: [{ name: "Sol Ring", scryfall_uri: "https://scryfall.com/card/x/1/sol-ring", rulings: [] }],
      unresolved_cards: [],
    });
  });

  test("[CAP-03] card_rulings with non-object args or a non-array cards is bad_request, no call", async () => {
    const { clients, scryfallCalls, spellbookCalls } = makeClients();

    for (const args of [undefined, "Sol Ring", { cards: "Sol Ring" }, {}]) {
      const result = await dispatchToolCall(clients, "card_rulings", args);
      assert.equal(result.isError, true);
      assert.equal((parseBody(result) as Failure).error.code, "bad_request");
    }
    assert.equal(scryfallCalls.length, 0);
    assert.equal(spellbookCalls.length, 0);
  });
});

describe("dispatchToolCall — combo_find_deck argument handling", () => {
  test("[Slice 17 #8] a missing, empty or non-array cards is bad_request with no upstream call", async () => {
    const badArgs: Array<[string, unknown]> = [
      ["undefined", undefined],
      ["null", null],
      ["a string", "Sol Ring"],
      ["an array", [["Sol Ring"]]],
      ["an object with no cards", { format: "commander" }],
      ["an empty cards array", { cards: [] }],
      ["cards of only empty strings", { cards: ["", "   "] }],
      ["a non-array cards", { cards: "Sol Ring" }],
      ["cards of only non-strings", { cards: [1, 2, 3] }],
    ];

    for (const [label, args] of badArgs) {
      const { clients, scryfallPosts, spellbookPosts } = makePostClients();

      const result = await dispatchToolCall(clients, "combo_find_deck", args);

      assert.equal(result.isError, true, label);
      const body = parseBody(result) as { error: { code: string; message: string } };
      assert.equal(body.error.code, "bad_request", label);
      // Zero calls to EITHER source — not even name resolution.
      assert.equal(scryfallPosts.length, 0, label);
      assert.equal(spellbookPosts.length, 0, label);
    }
  });

  test("[Slice 17 #19] well-typed optionals reach the handler; wrong-typed ones are dropped", async () => {
    const { clients, spellbookPosts } = makePostClients();

    const result = await dispatchToolCall(clients, "combo_find_deck", {
      cards: ["Demonic Consultation", "Thassa's Oracle"],
      commanders: ["Thrasios, Triton Hero"],
      include: "matched+near",
      offset: "2", // string, not integer — dropped, so the handler's 0 applies
      format: 42, // not a string — dropped, so the handler's "commander" applies
      q: "ignored", // an unknown key belonging to another tool
    });

    assert.ok(!("isError" in result) || result.isError !== true);
    const body = parseBody(result) as ComboFindDeckData;
    assert.equal(body.include, "matched+near");
    assert.equal(body.offset, 0);
    assert.equal(body.format, "commander");
    assert.deepEqual(spellbookPosts[0]!.body, {
      main: [{ card: "Demonic Consultation", quantity: 1 }, { card: "Thassa's Oracle", quantity: 1 }],
      commanders: [{ card: "Thrasios, Triton Hero", quantity: 1 }],
    });
  });

  test("[Slice 17 #9] an unknown format is a structured result, not a throw", async () => {
    const { clients, scryfallPosts, spellbookPosts } = makePostClients();

    const result = await dispatchToolCall(clients, "combo_find_deck", {
      cards: ["Sol Ring"],
      format: "historic",
    });

    assert.equal(result.isError, true);
    const body = parseBody(result) as { error: { code: string; message: string } };
    assert.equal(body.error.code, "bad_request");
    assert.match(body.error.message, /historic/);
    assert.equal(scryfallPosts.length, 0);
    assert.equal(spellbookPosts.length, 0);
  });
});

describe("dispatchToolCall — combo_search argument handling", () => {
  test("[requirement 13] a missing or non-string q is bad_request with no upstream call", async () => {
    const badArgs: Array<[string, unknown]> = [
      ["undefined", undefined],
      ["null", null],
      ["a string", 'q=card:"x"'],
      ["an array", [{ q: "x" }]],
      ["an object with no q", { format: "commander" }],
      ["an object with a non-string q", { q: 42 }],
    ];

    for (const [label, args] of badArgs) {
      const { clients, spellbookCalls } = makeClients();

      const result = await dispatchToolCall(clients, "combo_search", args);

      assert.equal(result.isError, true, label);
      const body = parseBody(result) as { error: { code: string; message: string } };
      assert.equal(body.error.code, "bad_request", label);
      assert.match(body.error.message, /Commander Spellbook/, label);
      assert.equal(spellbookCalls.length, 0, label);
    }
  });

  test("[requirement 13] a wrong-typed offset or format is dropped and the default applies", async () => {
    const { clients, spellbookCalls } = makeClients();

    const result = await dispatchToolCall(clients, "combo_search", {
      q: "x",
      offset: "3",      // string, not integer
      format: 42,       // not a string
      include: "near",  // unknown key — Slice 17's, and not accepted here
      page: 2,          // the RETIRED parameter: silently ignored, never re-interpreted
    });

    assert.ok(!("isError" in result) || result.isError !== true);
    const body = parseBody(result) as ComboSearchData;
    assert.equal(body.offset, 0);
    assert.equal(body.format, "commander");
    assert.equal(spellbookCalls[0]!.query!.offset, "0");
  });

  test("[requirement 13] well-typed offset and format reach the handler", async () => {
    const { clients, spellbookCalls } = makeClients();

    const result = await dispatchToolCall(clients, "combo_search", {
      q: "x",
      offset: 40,
      format: "modern",
    });

    assert.ok(!("isError" in result) || result.isError !== true);
    assert.deepEqual(spellbookCalls[0]!.query, {
      q: "x",
      limit: "60",
      offset: "40",
      count: "true",
    });
    assert.equal((parseBody(result) as ComboSearchData).format, "modern");
  });

  test("[requirement 7] an unknown format is a structured result, not a throw", async () => {
    const { clients, spellbookCalls } = makeClients();

    const result = await dispatchToolCall(clients, "combo_search", { q: "x", format: "historic" });

    assert.equal(result.isError, true);
    const body = parseBody(result) as { error: { code: string; message: string } };
    assert.equal(body.error.code, "bad_request");
    assert.match(body.error.message, /historic/);
    assert.equal(spellbookCalls.length, 0);
  });
});

describe("dispatchToolCall — rules_lookup", () => {
  const LANDING =
    '<a href="https://media.wizards.com/2026/downloads/MagicCompRules 20261106.txt">txt</a>';

  function rulesDeps(): { deps: RulesStore; requests: string[] } {
    const requests: string[] = [];
    const text = (body: string): HttpClient => ({
      get(path) { requests.push(path); return Promise.resolve({ ok: true, value: body }); },
      post: () => Promise.reject(new Error("no POST to Wizards")),
    });
    const files = new Map<string, string>();
    return {
      requests,
      deps: createRulesStore({
        site: text(LANDING),
        media: text(syntheticCr()),
        siteBaseUrl: "https://magic.wizards.com",
        mediaBaseUrl: "https://media.wizards.com",
        fs: {
          readText: (p) => Promise.resolve(files.get(p)),
          writeText: (p, t) => { files.set(p, t); return Promise.resolve(); },
          remove: (p) => { files.delete(p); return Promise.resolve(); },
        },
        now: () => 0,
        cacheDir: "cache-root",
      }),
    };
  }

  test("routes `rule` to the handler and never touches Scryfall or Commander Spellbook", async () => {
    const { clients, scryfallCalls, spellbookCalls } = makeClients();
    const { deps } = rulesDeps();

    const result = await dispatchToolCall({ ...clients, rules: deps }, "rules_lookup", { rule: "702.19" });

    assert.equal(result.isError, undefined);
    const body = JSON.parse(result.content[0]!.text);
    assert.equal(body.rules[0].number, "702.19");
    assert.equal(body.cr_effective_date, "2026-11-06");
    assert.equal(scryfallCalls.length + spellbookCalls.length, 0);
  });

  test("a missing or non-string `rule` is a structured bad_request with no download", async () => {
    const { clients } = makeClients();
    const { deps, requests } = rulesDeps();

    for (const args of [{}, { rule: 702.19 }, null]) {
      const result = await dispatchToolCall({ ...clients, rules: deps }, "rules_lookup", args);
      assert.equal(result.isError, true);
      assert.equal(JSON.parse(result.content[0]!.text).error.code, "bad_request");
    }
    assert.deepEqual(requests, []);
  });

  test("routes `query` to the handler: glossary first, then numbered rules", async () => {
    const { clients, scryfallCalls, spellbookCalls } = makeClients();
    const { deps } = rulesDeps();

    const result = await dispatchToolCall({ ...clients, rules: deps }, "rules_lookup", { query: "trample" });

    assert.equal(result.isError, undefined);
    const body = JSON.parse(result.content[0]!.text);
    assert.equal(body.glossary[0].term, "Trample");
    assert.equal(body.rules[0].number, "702.19");
    assert.equal(body.cr_effective_date, "2026-11-06");
    assert.equal(scryfallCalls.length + spellbookCalls.length, 0);
  });

  test("both `rule` and `query` is a structured bad_request with no download", async () => {
    const { clients } = makeClients();
    const { deps, requests } = rulesDeps();

    const result = await dispatchToolCall(
      { ...clients, rules: deps }, "rules_lookup", { rule: "702.19", query: "trample" },
    );

    assert.equal(result.isError, true);
    assert.equal(JSON.parse(result.content[0]!.text).error.code, "bad_request");
    assert.deepEqual(requests, []);
  });

  test("the input schema offers `rule` and `query` and requires neither by itself", () => {
    const tool = toolDefinitions.find((t) => t.name === "rules_lookup")!;
    const schema = tool.inputSchema as { properties: Record<string, unknown>; required?: string[] };

    assert.deepEqual(Object.keys(schema.properties).sort(), ["query", "rule"]);
    assert.equal(schema.required, undefined);
    assert.match(tool.description, /query/);
  });

  test("an unknown rule number reaches the model as a structured not_found", async () => {
    const { clients } = makeClients();
    const { deps } = rulesDeps();

    const result = await dispatchToolCall({ ...clients, rules: deps }, "rules_lookup", { rule: "999.9" });

    assert.equal(result.isError, true);
    assert.equal(JSON.parse(result.content[0]!.text).error.code, "not_found");
  });

  test("a bundle with no rules dependencies is a structured failure, never a throw", async () => {
    const { clients } = makeClients();

    const result = await dispatchToolCall(clients, "rules_lookup", { rule: "702.19" });

    assert.equal(result.isError, true);
    assert.equal(JSON.parse(result.content[0]!.text).error.code, "unexpected");
  });
});

describe("dispatchToolCall — card_images", () => {
  function imageDeps(): { deps: CardImagesDeps; posts: string[]; imageGets: string[] } {
    const posts: string[] = [];
    const imageGets: string[] = [];
    const deps: CardImagesDeps = {
      scryfall: {
        get: (path) => Promise.reject(new Error(`no API GET ${path}`)),
        post(path, body) {
          posts.push(path);
          const names = (body as { identifiers: Array<{ name: string }> }).identifiers.map((i) => i.name);
          return Promise.resolve({ ok: true, value: { object: "list", not_found: names.map((name) => ({ name })), data: [] } });
        },
      },
      images: {
        get(path) { imageGets.push(path); return Promise.reject(new Error("no image expected")); },
        post: () => Promise.reject(new Error("no POST to the image host")),
      },
      imagesBaseUrl: "https://cards.scryfall.io",
      fs: { exists: () => Promise.resolve(false), writeBytes: () => Promise.resolve() },
      cacheDir: "cache-root",
    };
    return { deps, posts, imageGets };
  }

  test("routes `names` to the handler through its own dependencies, never the shared clients", async () => {
    const { clients, scryfallCalls, spellbookCalls } = makeClients();
    const { deps, posts } = imageDeps();

    const result = await dispatchToolCall({ ...clients, cardImages: deps }, "card_images", { names: ["Zzzz"] });

    assert.equal(result.isError, undefined);
    assert.deepEqual(JSON.parse(result.content[0]!.text).unresolved_cards, ["Zzzz"]);
    assert.deepEqual(posts, ["/cards/collection"]);
    assert.equal(scryfallCalls.length + spellbookCalls.length, 0);
  });

  test("a non-array `names` reaches the handler as empty, and is refused there", async () => {
    const { clients } = makeClients();
    const { deps, posts } = imageDeps();

    const result = await dispatchToolCall({ ...clients, cardImages: deps }, "card_images", { names: "Sol Ring" });

    assert.equal(result.isError, true);
    assert.equal(JSON.parse(result.content[0]!.text).error.code, "bad_request");
    assert.deepEqual(posts, []);
  });

  test("a bundle with no image dependencies is a structured failure, never a throw", async () => {
    const { clients } = makeClients();

    const result = await dispatchToolCall(clients, "card_images", { names: ["Sol Ring"] });

    assert.equal(result.isError, true);
    assert.equal(JSON.parse(result.content[0]!.text).error.code, "unexpected");
  });
});

describe("dispatchToolCall — collection_import", () => {
  test("passes the path and the confirmation through, and returns the summary", async () => {
    const files = new Map([["/dl/IRL.csv", "Name,Foil,Quantity,Scryfall ID\nSol Ring,normal,1,00000000-0000-4000-8000-000000000001\n"]]);
    const collection: CollectionImportDeps = {
      scryfall: {
        get: () => Promise.reject(new Error("no GET")),
        post: () => Promise.resolve({ ok: true, value: { object: "list", data: [], not_found: [] } }),
      },
      fs: {
        stat: async (p) => (files.has(p) ? { size: 1, modifiedMs: 0 } : undefined),
        list: async () => [],
        readText: async (p) => files.get(p),
        writeText: async () => undefined,
      },
      now: () => 0,
      pause: async () => undefined,
      cacheDir: "/cache",
    };
    const result = await dispatchToolCall(
      { ...makeClients().clients, collection }, "collection_import", { path: "/dl/IRL.csv", confirm_large_removal: 7 },
    );
    assert.equal(result.isError, undefined);
    assert.equal(JSON.parse(result.content[0]!.text).after.copies, 1);
  });

  test("called with no arguments and nothing imported, it asks for a path", async () => {
    const collection: CollectionImportDeps = {
      scryfall: makeClients().clients.scryfall,
      fs: { stat: async () => undefined, list: async () => [], readText: async () => undefined, writeText: async () => undefined },
      now: () => 0,
      pause: async () => undefined,
      cacheDir: "/cache",
    };
    const result = await dispatchToolCall({ ...makeClients().clients, collection }, "collection_import", undefined);
    assert.equal(result.isError, true);
    assert.equal(JSON.parse(result.content[0]!.text).error.code, "bad_request");
  });

  test("a build without its dependencies is a structured failure, never a throw", async () => {
    const result = await dispatchToolCall(makeClients().clients, "collection_import", {});
    assert.equal(JSON.parse(result.content[0]!.text).error.code, "unexpected");
  });
});

describe("registerTools — per-surface registration (code review)", () => {
  /** A stand-in for the SDK server that records the two handlers registerTools installs. */
  function fakeServer() {
    const handlers: Array<(request: unknown) => Promise<unknown>> = [];
    const server = {
      setRequestHandler: (_schema: unknown, handler: (request: unknown) => Promise<unknown>) => handlers.push(handler),
    };
    return {
      server: server as unknown as Parameters<typeof registerTools>[0],
      list: async () =>
        ((await handlers[0]!({ method: "tools/list" })) as { tools: Array<{ name: string }> }).tools.map((t) => t.name),
      call: (name: string, args: unknown) => handlers[1]!({ method: "tools/call", params: { name, arguments: args } }),
    };
  }

  test("the plugin surface lists every tool, card_images included", async () => {
    const fake = fakeServer();
    registerTools(fake.server, makeClients().clients, "plugin");
    assert.deepEqual(await fake.list(), toolDefinitions.map((t) => t.name));
    assert.ok((await fake.list()).includes("card_images"));
  });

  test("the MCPB surface lists every tool except card_images and inventory_page", async () => {
    const fake = fakeServer();
    registerTools(fake.server, makeClients().clients, "mcpb");
    assert.deepEqual(await fake.list(), ["card_search", "combo_search", "combo_find_deck", "card_rulings", "rules_lookup", "collection_import"]);
    assert.deepEqual(toolDefinitionsFor("mcpb").map((t) => t.name), await fake.list());
  });

  test("on the MCPB surface a card_images call is an unknown tool, never dispatched", async () => {
    const fake = fakeServer();
    registerTools(fake.server, makeClients().clients, "mcpb");
    await assert.rejects(fake.call("card_images", { names: ["Sol Ring"] }), /Unknown tool: card_images/);
  });
});
