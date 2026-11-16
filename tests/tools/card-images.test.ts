import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Result } from "../../src/result.ts";
import type { HttpClient } from "../../src/http/client.ts";
import { MAX_IMAGE_CARDS, cardImages } from "../../src/tools/card-images.ts";
import { BYTE_BUDGET } from "../../src/budget.ts";
import type { CardImagesDeps, ImageFs } from "../../src/tools/card-images.ts";

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8"));
}

/**
 * VERBATIM Scryfall `POST /cards/collection`: Demonic Consultation and Thassa's Oracle resolved,
 * `not_found: [{"name":"Zzzz Not A Real Card 9999"}]`. Both cards carry top-level `image_uris`.
 */
const collectionNotFound = fixture("collection-not-found.json") as { data: Array<Record<string, unknown>> };
const consultation = collectionNotFound.data[0]!;
const oracle = collectionNotFound.data[1]!;
const CONSULTATION_ID = "1d779f19-3068-4976-b96b-8f93d156900b";
const ORACLE_ID = "726e8b29-13e9-4138-b6a9-d2a0d8188d1c";
/** The `display` URI exactly as the capture serves it, timestamp included. */
const CONSULTATION_IMAGE_PATH = `/display/front/1/d/${CONSULTATION_ID}.webp?1783942624`;

/**
 * DERIVED, hand-written in the shape MCP-PRD §4.1.4 verified on Delver of Secrets: a transform
 * card with NO top-level `image_uris`, each face carrying its own. The URIs are deliberately not
 * the `front/`/`back/` scheme a client could assemble from the id, so a handler that builds URLs
 * instead of reading them fails here.
 */
const DELVER_ID = "11bf83bb-c95b-4b4f-9a56-ce7a1816307a";
const delver = {
  object: "card",
  id: DELVER_ID,
  scryfall_uri: `https://scryfall.com/card/inr/60/delver-of-secrets-insectile-aberration?utm_source=api`,
  name: "Delver of Secrets // Insectile Aberration",
  cmc: 1,
  type_line: "Creature — Human Wizard // Creature — Human Insect",
  image_status: "highres_scan",
  card_faces: [
    { name: "Delver of Secrets", type_line: "Creature — Human Wizard", image_uris: { display: "https://cards.scryfall.io/display/f1/delver.webp?1" } },
    { name: "Insectile Aberration", type_line: "Creature — Human Insect", image_uris: { display: "https://cards.scryfall.io/display/b2/aberration.webp?1" } },
  ],
};

const CACHE = join("cache-root");
const IMAGE_DIR = join(CACHE, "images");
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4]);

function collection(data: unknown[], notFound: string[] = []): Result<unknown> {
  return { ok: true, value: { object: "list", not_found: notFound.map((name) => ({ name })), data } };
}

/** A fake filesystem over a Map. `failWrites` makes every write reject. */
function fakeFs(initial: string[] = [], failWrites = false): ImageFs & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>(initial.map((path) => [path, WEBP]));
  return {
    files,
    exists: (path) => Promise.resolve(files.has(path)),
    writeBytes: (path, bytes) => {
      if (failWrites) return Promise.reject(new Error("disk full"));
      files.set(path, bytes);
      return Promise.resolve();
    },
  };
}

/**
 * Fake Scryfall API and image host. Anything unscripted REJECTS, so "how many calls, to where"
 * assertions cannot pass vacuously.
 */
function setup(options: {
  collections?: Result<unknown>[];
  images?: Record<string, Result<unknown>>;
  fs?: ReturnType<typeof fakeFs>;
}) {
  const posts: Array<{ path: string; body: unknown }> = [];
  const imageGets: string[] = [];
  const collections = [...(options.collections ?? [])];
  const scryfall: HttpClient = {
    get: (path) => Promise.reject(new Error(`fake: unscripted API GET ${path}`)),
    post(path, body) {
      posts.push({ path, body });
      const reply = collections.shift();
      return reply === undefined ? Promise.reject(new Error(`fake: unscripted POST ${path}`)) : Promise.resolve(reply);
    },
  };
  const images: HttpClient = {
    get(path) {
      imageGets.push(path);
      const reply = options.images?.[path];
      return reply === undefined ? Promise.reject(new Error(`fake: unscripted image GET ${path}`)) : Promise.resolve(reply);
    },
    post: (path) => Promise.reject(new Error(`fake: image host POST ${path}`)),
  };
  const fs = options.fs ?? fakeFs();
  const deps: CardImagesDeps = {
    scryfall,
    images,
    imagesBaseUrl: "https://cards.scryfall.io",
    fs,
    cacheDir: CACHE,
  };
  return { deps, posts, imageGets, fs };
}

const sentNames = (posts: Array<{ body: unknown }>): string[] =>
  posts.flatMap((p) => (p.body as { identifiers: Array<{ name: string }> }).identifiers.map((i) => i.name));

describe("cardImages — one card, end to end", () => {
  test("a resolved card is downloaded once, cached by id and face, and reported with its facts", async () => {
    const { deps, imageGets, fs } = setup({
      collections: [collection([consultation])],
      images: { [CONSULTATION_IMAGE_PATH]: { ok: true, value: WEBP } },
    });

    const result = await cardImages(deps, { names: ["Demonic Consultation"] });

    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.deepEqual(result.value, {
      image_dir: IMAGE_DIR,
      cards: [
        {
          // `requested` is absent: it would only repeat `name` (see "names in" below).
          name: "Demonic Consultation",
          scryfall_id: CONSULTATION_ID,
          mana_value: 1,
          type_line: "Instant",
          // Colors in WUBRG order as one string; `color_identity` is absent because it equals `colors`.
          colors: "B",
          image_status: "highres_scan",
          // `uri` is Scryfall's own display URI, verbatim: what a dragged card carries.
          faces: [{ name: "Demonic Consultation", file: `${CONSULTATION_ID}-0.webp`, uri: `https://cards.scryfall.io${CONSULTATION_IMAGE_PATH}` }],
        },
      ],
      unresolved_cards: [],
      unhandled: [],
      next_names: [],
    });
    assert.deepEqual(imageGets, [CONSULTATION_IMAGE_PATH]);
    assert.equal(fs.files.get(join(IMAGE_DIR, `${CONSULTATION_ID}-0.webp`)), WEBP);
  });
});

const ORACLE_IMAGE_PATH = `/display/front/7/2/${ORACLE_ID}.webp?1783931575`;

describe("cardImages — the cap and the empty list", () => {
  const names = (n: number): string[] => Array.from({ length: n }, (_, i) => `Card ${i + 1}`);

  test(`${MAX_IMAGE_CARDS + 1} distinct names is a structured bad_request naming the cap, and nothing is requested`, async () => {
    const { deps, posts, imageGets } = setup({});

    const result = await cardImages(deps, { names: names(MAX_IMAGE_CARDS + 1) });

    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.error.code, "bad_request");
    assert.match(result.error.message, new RegExp(`\\b${MAX_IMAGE_CARDS}\\b`));
    assert.match(result.error.message, new RegExp(`\\b${MAX_IMAGE_CARDS + 1}\\b`));
    assert.equal(result.error.status, undefined);
    assert.deepEqual(posts, []);
    assert.deepEqual(imageGets, []);
  });

  test("the cap fits two 100-card decks plus their cuts", () => {
    // Two Commander decks' distinct names (basics collapse, staples are shared) plus an edit pass.
    assert.ok(MAX_IMAGE_CARDS >= 200, `cap ${MAX_IMAGE_CARDS} is below two decks of distinct names`);
  });

  test("the cap counts DISTINCT names: duplicates over the cap are not refused", async () => {
    const list = [...names(MAX_IMAGE_CARDS), ...names(10)];
    const empty = collection([]);
    const { deps, posts } = setup({ collections: [empty, empty, empty] });

    const result = await cardImages(deps, { names: list });

    assert.equal(result.ok, true);
    assert.equal(sentNames(posts).length, MAX_IMAGE_CARDS);
  });

  test("an empty or all-blank list is a bad_request and nothing is requested", async () => {
    for (const input of [[], ["  ", ""], "Sol Ring" as unknown as string[]]) {
      const { deps, posts } = setup({});
      const result = await cardImages(deps, { names: input });
      assert.equal(result.ok, false);
      if (result.ok) return;
      assert.equal(result.error.code, "bad_request");
      assert.deepEqual(posts, []);
    }
  });
});

describe("cardImages — names in", () => {
  test("names are trimmed and deduplicated case-insensitively before anything is sent", async () => {
    const { deps, posts } = setup({ collections: [collection([], ["Sol Ring", "Arcane Signet"])] });

    await cardImages(deps, { names: ["  Sol Ring ", "sol ring", "Arcane Signet", "SOL RING"] });

    assert.deepEqual(sentNames(posts), ["Sol Ring", "Arcane Signet"]);
  });

  test("a `Front // Back` name is looked up by its front face, and reported as requested", async () => {
    const { deps, posts } = setup({
      collections: [collection([delver])],
      images: {
        "/display/f1/delver.webp?1": { ok: true, value: WEBP },
        "/display/b2/aberration.webp?1": { ok: true, value: WEBP },
      },
    });

    // Lower-cased so `requested` differs from the canonical name and is therefore reported.
    const result = await cardImages(deps, { names: ["delver of secrets // insectile aberration"] });

    assert.deepEqual(sentNames(posts), ["delver of secrets"]);
    assert.equal(result.ok && result.value.cards[0]!.requested, "delver of secrets // insectile aberration");
    assert.equal(result.ok && result.value.cards[0]!.name, "Delver of Secrets // Insectile Aberration");
  });

  test("names resolve at 75 per request through the batch resolver", async () => {
    const list = Array.from({ length: 80 }, (_, i) => `Card ${i + 1}`);
    const { deps, posts } = setup({
      collections: [collection([], list.slice(0, 75)), collection([], list.slice(75))],
    });

    const result = await cardImages(deps, { names: list });

    assert.equal(result.ok, true);
    assert.deepEqual(posts.map((p) => p.path), ["/cards/collection", "/cards/collection"]);
    assert.deepEqual(posts.map((p) => (p.body as { identifiers: unknown[] }).identifiers.length), [75, 5]);
  });
});

describe("cardImages — a mixed batch", () => {
  test("resolved cards come back with images, a miss in unresolved_cards, and no image is fetched for it", async () => {
    const typo = "Zzzz Not A Real Card 9999";
    const { deps, imageGets } = setup({
      collections: [{ ok: true, value: collectionNotFound }],
      images: {
        [CONSULTATION_IMAGE_PATH]: { ok: true, value: WEBP },
        [ORACLE_IMAGE_PATH]: { ok: true, value: WEBP },
      },
    });

    const result = await cardImages(deps, { names: ["Demonic Consultation", "Thassa's Oracle", typo] });

    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.deepEqual(result.value.cards.map((c) => [c.name, c.scryfall_id]), [
      ["Demonic Consultation", CONSULTATION_ID],
      ["Thassa's Oracle", ORACLE_ID],
    ]);
    assert.equal(result.value.cards[1]!.type_line, "Creature — Merfolk Wizard");
    assert.equal(result.value.cards[1]!.mana_value, 2);
    assert.deepEqual(result.value.unresolved_cards, [typo]);
    assert.deepEqual(result.value.unhandled, []);
    assert.equal(imageGets.length, 2);
  });

  test("a card matched under a different spelling is still mapped back to the name requested", async () => {
    const { deps } = setup({
      collections: [{ ok: true, value: collectionNotFound }],
      images: {
        [CONSULTATION_IMAGE_PATH]: { ok: true, value: WEBP },
        [ORACLE_IMAGE_PATH]: { ok: true, value: WEBP },
      },
    });

    // Scryfall's own capture: the typo is in not_found, so the positional fallback skips it.
    const result = await cardImages(deps, { names: ["Zzzz Not A Real Card 9999", "demonic consultaton?", "Thassa's Oracle"] });

    // `requested` appears only where it differs from the canonical `name`: it is the caller's key
    // back into its own list, and repeating it on every exact match costs ~10% of a full response.
    assert.deepEqual(result.ok && result.value.cards.map((c) => c.requested), ["demonic consultaton?", undefined]);
  });

  test("a match with no usable id comes back in `unhandled`, never dropped, and nothing is fetched for it", async () => {
    const { id: _id, ...noId } = consultation;
    const { deps, imageGets } = setup({ collections: [collection([noId])] });

    const result = await cardImages(deps, { names: ["Demonic Consultation"] });

    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.deepEqual(result.value.cards, []);
    assert.deepEqual(result.value.unhandled, ["Demonic Consultation"]);
    assert.match(result.value.note ?? "", /Demonic Consultation/);
    assert.deepEqual(imageGets, []);
  });

  test("a failed name resolution fails the whole call, unchanged", async () => {
    const failure: Result<unknown> = { ok: false, error: { code: "upstream_unavailable", message: "down", status: 503 } };
    const { deps } = setup({ collections: [failure] });

    const result = await cardImages(deps, { names: ["Sol Ring"] });

    assert.deepEqual(result, failure);
  });
});

describe("cardImages — faces", () => {
  test("a double-faced card reads each face's own image, cached as face 0 and face 1", async () => {
    const { deps, imageGets, fs } = setup({
      collections: [collection([delver])],
      images: {
        "/display/f1/delver.webp?1": { ok: true, value: WEBP },
        "/display/b2/aberration.webp?1": { ok: true, value: WEBP },
      },
    });

    const result = await cardImages(deps, { names: ["Delver of Secrets"] });

    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.deepEqual(result.value.cards[0]!.faces, [
      { name: "Delver of Secrets", file: `${DELVER_ID}-0.webp`, uri: "https://cards.scryfall.io/display/f1/delver.webp?1" },
      { name: "Insectile Aberration", file: `${DELVER_ID}-1.webp`, uri: "https://cards.scryfall.io/display/b2/aberration.webp?1" },
    ]);
    assert.deepEqual(imageGets, ["/display/f1/delver.webp?1", "/display/b2/aberration.webp?1"]);
    assert.ok(fs.files.has(join(IMAGE_DIR, `${DELVER_ID}-1.webp`)));
  });

  test("no image URL is ever assembled from a card id: a card with no display URI is fetched from nowhere", async () => {
    const { image_uris: _uris, ...noImages } = consultation;
    const { deps, imageGets } = setup({ collections: [collection([noImages])] });

    const result = await cardImages(deps, { names: ["Demonic Consultation"] });

    assert.equal(result.ok, true);
    if (!result.ok) return;
    const face = result.value.cards[0]!.faces[0]!;
    assert.equal(face.file, undefined);
    assert.match(face.error ?? "", /no display image/);
    assert.deepEqual(imageGets, []);
  });

  test("a URI on another host is reported on the face and never fetched", async () => {
    const elsewhere = { ...consultation, image_uris: { display: "https://evil.example/x.webp" } };
    const { deps, imageGets } = setup({ collections: [collection([elsewhere])] });

    const result = await cardImages(deps, { names: ["Demonic Consultation"] });

    assert.match(result.ok ? result.value.cards[0]!.faces[0]!.error ?? "" : "", /evil\.example/);
    // A URI on a host this server was not configured for is not handed on as a drag link either.
    assert.equal(result.ok ? result.value.cards[0]!.faces[0]!.uri : "", undefined);
    assert.deepEqual(imageGets, []);
  });
});

describe("cardImages — the cache", () => {
  test("a cached image is never downloaded again", async () => {
    const fs = fakeFs([join(IMAGE_DIR, `${CONSULTATION_ID}-0.webp`)]);
    const { deps, imageGets } = setup({ collections: [collection([consultation])], fs });

    const result = await cardImages(deps, { names: ["Demonic Consultation"] });

    assert.equal(result.ok, true);
    assert.deepEqual(result.ok && result.value.cards[0]!.faces, [
      { name: "Demonic Consultation", file: `${CONSULTATION_ID}-0.webp`, uri: `https://cards.scryfall.io${CONSULTATION_IMAGE_PATH}` },
    ]);
    assert.deepEqual(imageGets, []);
  });
});

describe("cardImages — failures land on the face, never on the card", () => {
  test("a failed download is reported on that face; the card and the other cards stay", async () => {
    const { deps } = setup({
      collections: [{ ok: true, value: collectionNotFound }],
      images: {
        [CONSULTATION_IMAGE_PATH]: { ok: false, error: { code: "upstream_unavailable", message: "Scryfall images is currently unavailable.", status: 503 } },
        [ORACLE_IMAGE_PATH]: { ok: true, value: WEBP },
      },
    });

    const result = await cardImages(deps, { names: ["Demonic Consultation", "Thassa's Oracle"] });

    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.value.cards.length, 2);
    assert.deepEqual(result.value.cards[0]!.faces, [
      { name: "Demonic Consultation", uri: `https://cards.scryfall.io${CONSULTATION_IMAGE_PATH}`, error: "Scryfall images is currently unavailable." },
    ]);
    assert.equal(result.value.cards[1]!.faces[0]!.file, `${ORACLE_ID}-0.webp`);
    assert.match(result.value.note ?? "", /1 face image/);
  });

  test("after a rate-limit refusal, no further image is requested", async () => {
    const { deps, imageGets } = setup({
      collections: [{ ok: true, value: collectionNotFound }],
      images: {
        [CONSULTATION_IMAGE_PATH]: { ok: false, error: { code: "rate_limited", message: "rate limit persisted", status: 429 } },
      },
    });

    const result = await cardImages(deps, { names: ["Demonic Consultation", "Thassa's Oracle"] });

    assert.deepEqual(imageGets, [CONSULTATION_IMAGE_PATH]);
    assert.match(result.ok ? result.value.cards[1]!.faces[0]!.error ?? "" : "", /Not requested/);
  });

  test("an image that cannot be saved is reported on the face", async () => {
    const { deps } = setup({
      collections: [collection([consultation])],
      images: { [CONSULTATION_IMAGE_PATH]: { ok: true, value: WEBP } },
      fs: fakeFs([], true),
    });

    const result = await cardImages(deps, { names: ["Demonic Consultation"] });

    assert.match(result.ok ? result.value.cards[0]!.faces[0]!.error ?? "" : "", /disk full/);
  });

  test("a client that throws becomes a structured unexpected; the handler never throws", async () => {
    const { deps } = setup({});
    deps.scryfall = { get: () => { throw new Error("boom"); }, post: () => { throw new Error("boom"); } };

    const result = await cardImages(deps, { names: ["Sol Ring"] });

    assert.equal(result.ok, false);
    assert.equal(!result.ok && result.error.code, "unexpected");
  });
});

describe("cardImages — colors (card gallery ticket 09)", () => {
  async function colorsOf(card: Record<string, unknown>) {
    const { deps } = setup({ collections: [collection([card])], fs: fakeFs([join(IMAGE_DIR, `${CONSULTATION_ID}-0.webp`), join(IMAGE_DIR, `${DELVER_ID}-0.webp`), join(IMAGE_DIR, `${DELVER_ID}-1.webp`)]) });
    const result = await cardImages(deps, { names: [String(card["name"]).split(" // ")[0]!] });
    assert.equal(result.ok, true);
    if (!result.ok) throw new Error("unreachable");
    const entry = result.value.cards[0]!;
    return { colors: entry.colors, color_identity: entry.color_identity };
  }

  test("a mono-colored card carries its color, and no color_identity when it would repeat colors", async () => {
    assert.deepEqual(await colorsOf(consultation), { colors: "B", color_identity: undefined });
  });

  test("colors are written in WUBRG order whatever order Scryfall served them in", async () => {
    const card = { ...consultation, colors: ["G", "R", "B"], color_identity: ["R", "G", "B", "W"] };
    assert.deepEqual(await colorsOf(card), { colors: "BRG", color_identity: "WBRG" });
  });

  test("a colorless card is the empty string, and a land's identity is reported when it differs", async () => {
    const forest = { ...consultation, name: "Forest", colors: [], color_identity: ["G"] };
    assert.deepEqual(await colorsOf(forest), { colors: "", color_identity: "G" });
  });

  test("a double-faced card with no top-level colors reads the union of its faces", async () => {
    const card = {
      ...delver,
      color_identity: ["U"],
      card_faces: [
        { ...delver.card_faces[0]!, colors: ["U"] },
        { ...delver.card_faces[1]!, colors: ["U", "B"] },
      ],
    };
    assert.deepEqual(await colorsOf(card), { colors: "UB", color_identity: "U" });
  });

  test("colors Scryfall did not serve at all are null, never read as colorless", async () => {
    const { colors: _c, ...noColors } = consultation;
    assert.deepEqual(await colorsOf(noColors), { colors: null, color_identity: "B" });
  });
});

describe("cardImages — every name lands somewhere (code review)", () => {
  test("unresolved_cards keeps the caller's spelling, not the front face that was looked up", async () => {
    const { deps, posts } = setup({ collections: [collection([], ["Fake Front"])] });

    const result = await cardImages(deps, { names: ["Fake Front // Fake Back"] });

    assert.deepEqual(sentNames(posts), ["Fake Front"]);
    assert.deepEqual(result.ok && result.value.unresolved_cards, ["Fake Front // Fake Back"]);
  });

  test("two returned cards no requested name matches are never paired by guess", async () => {
    // Scryfall matched both misspellings, so neither is in not_found, and neither returned name
    // equals either spelling: there is no way to tell which answers which.
    const { deps } = setup({
      collections: [collection([consultation, oracle])],
      images: {
        [CONSULTATION_IMAGE_PATH]: { ok: true, value: WEBP },
        [ORACLE_IMAGE_PATH]: { ok: true, value: WEBP },
      },
    });

    const result = await cardImages(deps, { names: ["thassas oracle?", "demonic consultaton?"] });

    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.deepEqual(result.value.cards.map((c) => [c.name, c.requested]), [
      ["Demonic Consultation", undefined],
      ["Thassa's Oracle", undefined],
    ]);
    // The spellings are not dropped: the note names them as matched but not paired.
    assert.match(result.value.note ?? "", /thassas oracle\?/);
    assert.match(result.value.note ?? "", /demonic consultaton\?/);
  });
});

describe("cardImages — filled to the byte budget, the rest in next_names (code review)", () => {
  const LONG = "Extraordinarily Verbose Planeswalker of the Endless";
  const uuid = (i: number): string => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
  /**
   * A double-faced card whose faces are both served on a host this server refuses: the longest
   * face entry this tool produces (a long `error`, no `file`, no `uri`).
   */
  const worstCard = (i: number) => ({
    object: "card",
    id: uuid(i),
    scryfall_uri: `https://scryfall.com/card/x/${i}`,
    name: `${LONG} ${i} // ${LONG} Transformed ${i}`,
    cmc: 7,
    type_line: "Legendary Creature — Phyrexian Horror Wizard // Legendary Planeswalker — Somebody",
    colors: ["W", "U", "B", "R", "G"],
    color_identity: ["W", "U", "B", "R", "G"],
    image_status: "highres_scan",
    card_faces: [
      { name: `${LONG} ${i}`, image_uris: { display: `https://images.some-other-very-long-host.example/front/${i}.webp` } },
      { name: `${LONG} Transformed ${i}`, image_uris: { display: `https://images.some-other-very-long-host.example/back/${i}.webp` } },
    ],
  });

  function worstCase(n: number) {
    const cards = Array.from({ length: n }, (_, i) => worstCard(i + 1));
    // Requested by a lower-cased spelling, so every entry also carries `requested`.
    const names = cards.map((c) => c.card_faces[0]!.name.toLowerCase());
    const batches: Result<unknown>[] = [];
    for (let s = 0; s < n; s += 75) batches.push(collection(cards.slice(s, s + 75)));
    return { cards, names, batches };
  }

  test("at the cap, the worst case stays within BYTE_BUDGET and every name is accounted for", async () => {
    const { names, batches } = worstCase(MAX_IMAGE_CARDS);
    const { deps } = setup({ collections: batches });

    const result = await cardImages(deps, { names });

    assert.equal(result.ok, true);
    if (!result.ok) return;
    const size = JSON.stringify(result.value).length;
    assert.ok(size <= BYTE_BUDGET, `response is ${size} characters, over ${BYTE_BUDGET}`);
    assert.ok(result.value.next_names.length > 0, "the worst case must page");
    assert.ok(result.value.cards.length > 0);
    const placed = [
      ...result.value.cards.map((c) => c.requested ?? c.name),
      ...result.value.unresolved_cards,
      ...result.value.unhandled,
      ...result.value.next_names,
    ];
    assert.deepEqual([...placed].sort(), [...names].sort());
    assert.match(result.value.note ?? "", /next_names/);
  });

  test("calling again with next_names until it is empty returns every card exactly once", async () => {
    const { cards, names } = worstCase(MAX_IMAGE_CARDS);
    const returned: Array<string | undefined> = [];
    let ask = names;
    let calls = 0;
    while (ask.length > 0) {
      assert.ok(++calls <= 5, "next_names must shrink on every call");
      const these = cards.filter((c) => ask.includes(c.card_faces[0]!.name.toLowerCase()));
      const batches: Result<unknown>[] = [];
      for (let s = 0; s < these.length; s += 75) batches.push(collection(these.slice(s, s + 75)));
      const result = await cardImages(setup({ collections: batches }).deps, { names: ask });
      assert.equal(result.ok, true);
      if (!result.ok) return;
      assert.ok(JSON.stringify(result.value).length <= BYTE_BUDGET);
      returned.push(...result.value.cards.map((c) => c.requested));
      ask = result.value.next_names;
    }
    assert.ok(calls > 1);
    assert.deepEqual([...returned].sort(), [...names].sort());
  });

  test("a response that fits is returned whole, with next_names empty", async () => {
    const { deps } = setup({
      collections: [{ ok: true, value: collectionNotFound }],
      images: { [CONSULTATION_IMAGE_PATH]: { ok: true, value: WEBP }, [ORACLE_IMAGE_PATH]: { ok: true, value: WEBP } },
    });

    const result = await cardImages(deps, { names: ["Demonic Consultation", "Thassa's Oracle"] });

    assert.deepEqual(result.ok && result.value.next_names, []);
    assert.equal(result.ok && result.value.cards.length, 2);
  });
});
