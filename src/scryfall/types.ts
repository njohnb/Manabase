// Minimal Scryfall wire shapes — only the fields this codebase reads. Scryfall card objects
// carry ~70 fields; modelling all of them would be churn with no consumer.

/**
 * What Scryfall puts between a multi-faced card's face names in its `name` (`Front // Back`), and
 * what this codebase puts between joined per-face fields. One constant, so the tools that split
 * and join on it cannot disagree.
 */
export const FACE_SEPARATOR = " // ";

export interface ScryfallPrices {
  usd: string | null;
  usd_foil: string | null;
  usd_etched: string | null;
  eur: string | null;
  eur_foil: string | null;
  tix: string | null;
  // NOTE: eur_etched does not exist in the live API even though Scryfall's docs list it. Do not add it.
}

export interface ScryfallCardFace {
  name: string;
  /** On the faces only in a few layouts; otherwise top-level (MCP-PRD §4.9). */
  oracle_id?: string;
  mana_cost?: string;
  type_line?: string;
  oracle_text?: string;
  colors?: string[];
  power?: string;
  toughness?: string;
  loyalty?: string;
  /** On each face of a multi-faced card, which then has NO top-level `image_uris` (MCP-PRD §4.1.4). */
  image_uris?: ScryfallImageUris;
}

/**
 * Only the two formats read: `display`, the 672×936 WebP (MCP-PRD §4.1.4, addendum 2026-11-15),
 * and `grid`, the 488×680 one, for the inventory page (CAP-07). Each URI is used exactly as
 * served — never assembled from a card `id`.
 */
export interface ScryfallImageUris {
  display?: string;
  grid?: string;
}

export interface ScryfallCard {
  /**
   * Optional in the TYPE only: every real card object carries both (verified 2026-11-15, MCP-PRD
   * §4.1.5), but `card_search` reads neither and its fixtures predate them, so readers guard.
   */
  id?: string;
  /** Shared by every printing of one card. Read by CAP-06 only, as are the next two. */
  oracle_id?: string;
  keywords?: string[];
  collector_number?: string;
  /** The card's Scryfall web page, `?utm_source=api` included as served. */
  scryfall_uri?: string;
  name: string;
  mana_cost?: string;
  cmc: number;
  type_line: string;
  oracle_text?: string;
  colors?: string[];
  color_identity: string[];
  power?: string;
  toughness?: string;
  loyalty?: string;
  rarity: string;
  set: string;
  set_name: string;
  digital: boolean;
  games: string[];
  legalities: Record<string, string>;
  prices: ScryfallPrices;
  card_faces?: ScryfallCardFace[];
  /** Absent on a multi-faced card, whose faces carry their own (MCP-PRD §4.1.4). */
  image_uris?: ScryfallImageUris;
  /** `missing` | `placeholder` | `lowres` | `highres_scan`, documented; passed through verbatim. */
  image_status?: string;
}

export interface ScryfallList {
  object: "list";
  total_cards: number;
  has_more: boolean;
  data: ScryfallCard[];
}

/**
 * One ruling from `GET /cards/{id}/rulings` (MCP-PRD §4.1.5, verified 2026-11-15). The live object
 * also carries `object: "ruling"` and `oracle_id`; neither is read, so neither is modelled.
 */
export interface ScryfallRuling {
  /** `"wotc"` observed live; `"scryfall"` is documented and was not seen in the probe. */
  source: string;
  published_at: string;
  comment: string;
}

/**
 * The rulings envelope: `{ object: "list", has_more, data }` — no `total_cards`, unlike
 * `ScryfallList`. `has_more` was `false` on the one card probed.
 */
export interface ScryfallRulingList {
  object: "list";
  has_more: boolean;
  data: ScryfallRuling[];
}

/**
 * The `POST /cards/collection` envelope (MCP-PRD §4.1.2).
 *
 * NOT `ScryfallList`, and reusing that type here would not compile: this envelope carries neither
 * `total_cards` nor `has_more`, and it carries `not_found`, which the search envelope has no
 * equivalent of.
 *
 * `not_found` is the whole reason CAP-02 touches Scryfall at all. Commander Spellbook ignores an
 * unrecognized card name silently — HTTP 200, no warning, no echo of the input (MCP-PRD §4.4) —
 * so this is the only mechanism by which a caller ever learns a submitted name matched nothing.
 */
export interface ScryfallCollection {
  object: "list";
  /**
   * The identifier OBJECTS submitted, echoed back — `[{"name":"Zzzz Not A Real Card 9999"}]`, never
   * a bare string (verified 2026-08-24, MCP-PRD §4.4). `name` is optional because this codebase
   * cannot prove Scryfall echoes it for identifier kinds it does not submit.
   */
  not_found: Array<{ name?: string }>;
  data: ScryfallCard[];
}
