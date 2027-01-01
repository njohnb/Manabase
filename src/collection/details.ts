import type { HttpClient } from "../http/client.ts";
import type { Failure } from "../result.ts";
import type { ScryfallCard, ScryfallCardFace } from "../scryfall/types.ts";
import type { StoredCard, StoredCards, StoredFace } from "./store.ts";

/** Scryfall's hard maximum for `POST /cards/collection` (MCP-PRD §4.1.2). */
const BATCH_SIZE = 75;
/**
 * Rest between batches. The card lane allows 2 a second, and 37 in a row at exactly that pace drew
 * a real 429 after 32 (MCP-PRD §4.1.2, 2026-12-31). About one a second keeps half the limit spare.
 */
const PAUSE_MS = 1000;
/** Legality and rules text change; older details are fetched again on the next refresh. */
const MAX_AGE_MS = 30 * 86_400_000;

const FACE_FIELDS = ["name", "mana_cost", "type_line", "oracle_text", "colors", "power", "toughness", "loyalty"] as const;

function pickFace(source: ScryfallCard | ScryfallCardFace): StoredFace {
  return Object.fromEntries(FACE_FIELDS.filter((f) => source[f] !== undefined).map((f) => [f, source[f]]));
}

function toStored(card: ScryfallCard, fetched_at: string): StoredCard {
  // A few layouts carry `oracle_id` only on their faces (MCP-PRD CAP-06).
  const oracle_id = card.oracle_id ?? card.card_faces?.[0]?.oracle_id;
  return {
    fetched_at,
    ...pickFace(card),
    ...(oracle_id !== undefined ? { oracle_id } : {}),
    mana_value: card.cmc,
    color_identity: card.color_identity,
    ...(card.keywords !== undefined ? { keywords: card.keywords } : {}),
    rarity: card.rarity,
    set: card.set,
    ...(card.collector_number !== undefined ? { collector_number: card.collector_number } : {}),
    ...(card.legalities?.["commander"] !== undefined ? { commander: card.legalities["commander"] } : {}),
    ...(card.card_faces !== undefined ? { faces: card.card_faces.map(pickFace) } : {}),
  };
}

/**
 * Add to `cards`, in place, the details of every id that has none or whose details are over 30
 * days old, asking by `id` so no name matching is involved. Sequential, on the client's own card
 * lane. Stops at the first failure and returns it; what was fetched before it stays in `cards`, so
 * a retry continues from there.
 */
export async function fetchDetails(
  client: HttpClient,
  ids: string[],
  cards: StoredCards,
  now: number,
  pause: (ms: number) => Promise<void>,
): Promise<{ requests: number; failure?: Failure }> {
  const fetchedAt = new Date(now).toISOString();
  const wanted = ids.filter((id) => {
    const known = cards[id];
    // Negated so an unreadable date counts as old.
    return known === undefined || !(now - Date.parse(known.fetched_at) <= MAX_AGE_MS);
  });

  let requests = 0;
  for (let start = 0; start < wanted.length; start += BATCH_SIZE) {
    const batch = wanted.slice(start, start + BATCH_SIZE);
    if (requests > 0) await pause(PAUSE_MS);
    requests++;
    const result = await client.post("/cards/collection", { identifiers: batch.map((id) => ({ id })) });
    if (!result.ok) return { requests, failure: result };

    const data = (result.value as { data?: unknown } | null)?.data;
    if (!Array.isArray(data)) {
      return {
        requests,
        failure: { ok: false, error: { code: "unexpected", message: "Scryfall returned a body that is not a card collection." } },
      };
    }
    const found = new Map((data as ScryfallCard[]).map((card) => [card.id, card]));
    for (const id of batch) {
      const card = found.get(id);
      if (card !== undefined) cards[id] = toStored(card, fetchedAt);
      // Once known, a card Scryfall has since dropped keeps its last details.
      else cards[id] = { ...(cards[id] ?? { not_found: true }), fetched_at: fetchedAt };
    }
  }
  return { requests };
}
