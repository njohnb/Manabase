import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { HttpClient } from "../http/client.ts";
import type { Result } from "../result.ts";
import { cardSearch } from "./card-search.ts";
import type { CardSearchParams } from "./card-search.ts";
import { comboSearch } from "./combo-search.ts";
import type { ComboSearchParams } from "./combo-search.ts";
import { comboFindDeck } from "./combo-find-deck.ts";
import type { ComboFindDeckParams, ComboInclude } from "./combo-find-deck.ts";
import { MAX_CARDS as MAX_RULINGS_CARDS, cardRulings } from "./card-rulings.ts";
import { rulesLookup } from "./rules-lookup.ts";
import type { RulesStore } from "../rules/store.ts";
import { MAX_IMAGE_CARDS, cardImages } from "./card-images.ts";
import type { CardImagesDeps } from "./card-images.ts";
import { collectionImport } from "./collection-import.ts";
import type { CollectionImportDeps } from "./collection-import.ts";
import { inventoryPage } from "./inventory-page.ts";
import type { InventoryPageDeps } from "./inventory-page.ts";

/**
 * The tool result shape this slice emits: text-JSON only, no `structuredContent`.
 * A `type` alias rather than an `interface` so it carries an implicit index signature and
 * satisfies the SDK handler's structural return type.
 */
export type ToolCallResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
};

/**
 * The sources this server can reach, bundled rather than threaded through every call site as
 * positional arguments.
 *
 * Each handler still receives the ONE client it needs — `cardSearch(clients.scryfall, …)`,
 * `comboSearch(clients.spellbook, …)` — so no handler can reach a source it has no business
 * calling, and MCP-PRD D-03's plain-function testability is untouched. Slice 17's
 * `combo_find_deck` needs two clients in one handler and takes the bundle.
 */
export interface Clients {
  scryfall: HttpClient;
  spellbook: HttpClient;
  /**
   * `rules_lookup`'s store: the two Wizards clients plus the filesystem, clock and cache
   * directory, behind one instance that shares concurrent first-use work (MCP-PRD CAP-04).
   * `index.ts` always supplies it. Optional so a bundle built for the other tools stays valid; a
   * call without it is a structured failure.
   */
  rules?: RulesStore;
  /**
   * `card_images`' dependencies: the Scryfall API client for names, the image host's own client,
   * the filesystem and the cache directory (MCP-PRD CAP-05). Optional for the reason `rules` is.
   */
  cardImages?: CardImagesDeps;
  /** CAP-06. Optional for the reason `rules` is: a bundle without it answers with a failure. */
  collection?: CollectionImportDeps;
  /** CAP-07. Optional for the reason `rules` is. */
  inventory?: InventoryPageDeps;
}

// (MCP-PRD OQ-01) Deep Scryfall-syntax teaching ships in the plugin's skill, not here —
// whether this description needs to grow is measured later, not guessed at now.
const CARD_SEARCH_DESCRIPTION =
  "Search Magic: The Gathering cards using Scryfall query syntax, evaluated by Scryfall " +
  "itself — supports all operators including `t:`, `o:`, `f:`, `cmc`, `usd`, `otag:`, " +
  "`art:`, and regex (`o:/…/`). Returns per-card gameplay fields, format legalities, and a " +
  "USD price with finish. 88 cards per page; the response reports `total_cards` and " +
  "`has_more`. Legalities are trimmed to the format the query names (`legalities` to widen); " +
  "formats absent from `legalities_included` were not returned and are not claims about " +
  "legality.";

// Hand-written JSON Schema: the low-level SDK server takes plain JSON Schema in `tools/list`,
// so no schema library (and no new dependency) is needed.
const CARD_SEARCH_INPUT_SCHEMA = {
  type: "object",
  properties: {
    q: { type: "string", description: "Scryfall query string. Full Scryfall syntax; evaluated server-side." },
    unique: { type: "string", enum: ["cards", "prints", "art"], description: "Result rollup. Default: cards (one row per card)." },
    order: { type: "string", description: "Sort field, e.g. name, cmc, usd, edhrec, released." },
    dir: { type: "string", enum: ["auto", "asc", "desc"], description: "Sort direction." },
    page: { type: "integer", minimum: 1, description: "1-based page; 88 cards per page." },
    legalities: { type: "string", enum: ["queried", "default", "all"], description: "Legality scope. Default: queried (the format `q` names, else seven paper formats)." },
  },
  required: ["q"],
} as const;

// (MCP-PRD CAP-02, OQ-14) The Commander Spellbook query language is not taught here. It names
// the source, the page size, and `format`'s refusal behaviour, because a model that guesses a
// Scryfall format name would otherwise pay a round trip to find out.
const COMBO_SEARCH_DESCRIPTION =
  "Find Magic: The Gathering combos using Commander Spellbook query syntax, evaluated by " +
  "Commander Spellbook itself — `card:\"Thassa's Oracle\"` is the common case. Returns each " +
  "combo's cards, what it produces, mana needed, prerequisites, and a step-by-step description. " +
  "Pages are sized by bytes, not by a fixed count, so combos per page varies; the response " +
  "reports `total_combos`, `has_more` and `next_offset` — pass `next_offset` back as `offset` " +
  "for the next page, never a computed one. `format` names the single format legality is judged " +
  "for (default `commander`); these format names are not Scryfall's, and an unrecognized one is " +
  "refused rather than guessed. An invalid query returns Commander Spellbook's error text " +
  "verbatim — correct it and retry.";

// `format` is a string rather than a 16-value enum on purpose: sixteen values is a large schema
// for a parameter almost nobody sets, and the handler's refusal already names the valid set at
// the moment it matters.
const COMBO_SEARCH_INPUT_SCHEMA = {
  type: "object",
  properties: {
    q: { type: "string", description: "Commander Spellbook query string. Evaluated server-side; sent unmodified." },
    offset: { type: "integer", minimum: 0, description: "0-based start, in combos. Omit for the first page; then pass the previous response's `next_offset`." },
    format: { type: "string", description: "Format legality is judged for. Default: commander. Unknown values are refused." },
  },
  required: ["q"],
} as const;

// (MCP-PRD CAP-02) Four things here are not conveniences — a model that assumes otherwise gets a
// silently wrong answer: names carry no quantities, `unresolved_cards` is the only signal a typo
// cost combos, an offset indexes the CLASSIFIED list rather than an upstream window, and each call
// re-fetches because this server holds no per-user state (D-03).
const COMBO_FIND_DECK_DESCRIPTION =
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

const COMBO_FIND_DECK_INPUT_SCHEMA = {
  type: "object",
  properties: {
    cards: {
      type: "array",
      items: { type: "string" },
      minItems: 1,
      description: "Main-deck card names. Names only — strip quantities. One entry per distinct card.",
    },
    commanders: {
      type: "array",
      items: { type: "string" },
      description: "Commander names, if any. Names only. At most 12.",
    },
    include: {
      type: "string",
      enum: ["matched", "matched+near"],
      description: "Default: matched (combos the deck contains). matched+near adds the ones it is one card away from.",
    },
    offset: {
      type: "integer",
      minimum: 0,
      description: "0-based start in the classified list. Omit for the first page; then pass the previous response's `next_offset`.",
    },
    format: { type: "string", description: "Format legality is judged for. Default: commander. Unknown values are refused." },
  },
  required: ["cards"],
} as const;

// (MCP-PRD CAP-03) Rulings attach to ONE card each, so an interaction is answered by reading every
// card's rulings together — the description says so, because a model looking for "the ruling on
// this interaction" would otherwise call once per card or give up.
const CARD_RULINGS_DESCRIPTION =
  "Get the official rulings for Magic: The Gathering cards, from Scryfall — at most " +
  `${MAX_RULINGS_CARDS} card names per call. Each ruling is attached to one card, so for an ` +
  "interaction pass every card involved in one call and read their rulings together. Each ruling " +
  "carries its `source` (`wotc` is an official Wizards ruling, `scryfall` is a Scryfall note), " +
  "its `published_at` date and its text; each card carries its Scryfall page link. A card with no " +
  "rulings returns an empty list. Names Scryfall does not recognize are listed in " +
  "`unresolved_cards`, which is always present. Submit a double-faced card by ONE face name: the " +
  "combined `Front // Back` form is reported unresolved even though the card is real.";

const CARD_RULINGS_INPUT_SCHEMA = {
  type: "object",
  properties: {
    cards: {
      type: "array",
      items: { type: "string" },
      minItems: 1,
      maxItems: MAX_RULINGS_CARDS,
      description: "Card names, one per card. A double-faced card by one face name.",
    },
  },
  required: ["cards"],
} as const;

export const CARD_SEARCH_TOOL_NAME = "card_search";
export const CARD_RULINGS_TOOL_NAME = "card_rulings";

// (MCP-PRD CAP-04) Names the version and citation fields because the point of the tool is a
// citable answer, and says first use downloads, so a slow first call is not read as a hang.
const RULES_LOOKUP_DESCRIPTION =
  "Look up the Magic: The Gathering Comprehensive Rules. Pass exactly one of `rule` or `query`. " +
  "`rule` takes a number — a section (\"7\"), rule (\"702\", \"702.19\") or subrule " +
  "(\"702.19a\") — and returns its text and every rule under it. `query` takes a rules term or " +
  "phrase (\"trample\", \"mana value\") and returns matching glossary definitions first, then " +
  "every rule whose text contains it, each with its rule number. Every response carries " +
  "`cr_effective_date` (the rules version), `cache_age_days`, and `citation_url`, Wizards' " +
  "official dated document: cite the rule number and that version. The rules are downloaded " +
  "from Wizards on first use, cached, and checked for a newer version weekly; `stale: true` " +
  "means that check failed and the cached version was served, so say which version you cite. " +
  "Subrule letters skip l and o; an unknown number is " +
  "reported, not guessed, and a query with no match is an empty result. Results are cut at a " +
  "size budget and `truncated` says so: for a rule, `next_rule` names the first one omitted; for " +
  "a query, the totals count every match — narrow it, or look up a number from the results.";

const RULES_LOOKUP_INPUT_SCHEMA = {
  type: "object",
  properties: {
    rule: { type: "string", description: "A Comprehensive Rules number, e.g. \"702.19\" or \"702.19a\"." },
    query: { type: "string", description: "A rules term or phrase, e.g. \"trample\" or \"mana value\"." },
  },
} as const;

export const RULES_LOOKUP_TOOL_NAME = "rules_lookup";

// (MCP-PRD CAP-05) Plugin-only: the answer is local file paths, for a skill that publishes them.
// The description says a missing image lands on the face rather than dropping the card, so the
// model never reads a short `faces` list as "this card has no image".
const CARD_IMAGES_DESCRIPTION =
  "Download full-size Magic: The Gathering card images from Scryfall to a local cache and return " +
  `their file paths — at most ${MAX_IMAGE_CARDS} distinct card names per call; pass every card a ` +
  "page needs in one call. Names go in as typed; a `Front // Back` name is looked up by its front " +
  "face. Each card returns its canonical `name` (plus `requested`, your spelling, only when it " +
  "differs), `scryfall_id`, " +
  "`mana_value`, `type_line`, `colors` (WUBRG letters such as `\"BRG\"`; `\"\"` is colorless), " +
  "`color_identity` (only when it differs from `colors`), `image_status` (`missing` or `placeholder` means Scryfall has no " +
  "final image yet), and `faces`: one per face, each with a `file` inside `image_dir`, or an " +
  "`error` when that image could not be saved — the card is still listed — and `uri`, Scryfall's " +
  "own image address for that face, verbatim. Images are cached, so a repeat call downloads " +
  "nothing new. Every card asked for is downloaded, but the response is cut at a size budget: " +
  "names whose cards did not fit are in `next_names` — call again with them until it is empty. " +
  "Names Scryfall does not recognize are in `unresolved_cards`, as you spelled them; names it " +
  "matched without a usable id are in `unhandled`. All three are always present.";

const CARD_IMAGES_INPUT_SCHEMA = {
  type: "object",
  properties: {
    names: {
      type: "array",
      items: { type: "string" },
      minItems: 1,
      maxItems: MAX_IMAGE_CARDS,
      description: "Card names, one per distinct card. Duplicates are collapsed.",
    },
  },
  required: ["names"],
} as const;

export const CARD_IMAGES_TOOL_NAME = "card_images";

const COLLECTION_IMPORT_DESCRIPTION =
  "Import or refresh the user's own Magic: The Gathering card collection from a CSV exported by the " +
  "ManaBox app. Each export replaces the stored collection: cards added or removed in ManaBox are " +
  "picked up by exporting again. Pass `path` (the full path) the first time; after that, call with " +
  "no arguments to refresh: the newest export beside the last one is found, numbered copies " +
  "included. Saves immediately and returns counts and a short list of what was added, removed and " +
  "changed, never the collection itself. Do not read the CSV yourself. If `saved` is false, the " +
  "export would remove over 10% of the collection and nothing was saved: ask the user, and only if " +
  "they agree call again with the returned `confirm_large_removal` value. `unresolved` cards are " +
  "owned but unknown to Scryfall; `skipped_rows` could not be read.";

const COLLECTION_IMPORT_INPUT_SCHEMA = {
  type: "object",
  properties: {
    path: { type: "string", description: "Full path to the ManaBox CSV export. Omit to refresh from where the last one was." },
    confirm_large_removal: { type: "string", description: "Only after the user agreed to a large removal: the value the stopped call returned." },
  },
} as const;

export const COLLECTION_IMPORT_TOOL_NAME = "collection_import";

const INVENTORY_PAGE_DESCRIPTION =
  "Build or refresh the files of the user's card inventory page, a searchable gallery of their imported " +
  "collection, for the update-inventory skill to put online. Needs an imported collection. Returns file " +
  "names, never cards. While `done` is false, call again with no arguments: a first build of thousands of " +
  "cards takes several calls, a refresh usually one. When `done`, `upload` lists, in groups, only the files " +
  "under `folder` that the page does not have yet. After uploading them, call once more with that " +
  "`published_build` and `page_url`, so the next refresh sends only what changed. `page_url` in the " +
  "answer is where the page is. Pass `all_files` when that page is gone.";

const INVENTORY_PAGE_INPUT_SCHEMA = {
  type: "object",
  properties: {
    published_build: { type: "string", description: "After every file was uploaded: the `build` value of the answer that listed them." },
    page_url: { type: "string", description: "With `published_build`: the page's https address." },
    all_files: { type: "boolean", description: "List every file again and forget the recorded page. Only when the page is gone." },
  },
} as const;

export const INVENTORY_PAGE_TOOL_NAME = "inventory_page";
export const COMBO_SEARCH_TOOL_NAME = "combo_search";
export const COMBO_FIND_DECK_TOOL_NAME = "combo_find_deck";

// (MCP-PRD D-11) `domain_verb_noun`, snake_case, bare. When running inside the plugin the
// harness exposes it as `mcp__plugin_manabase_mtg__card_search` (PLUGIN-PRD P-12) — that
// scoping is the harness's job, not this code's.
export const toolDefinitions: Array<{ name: string; description: string; inputSchema: object }> = [
  {
    name: CARD_SEARCH_TOOL_NAME,
    description: CARD_SEARCH_DESCRIPTION,
    inputSchema: CARD_SEARCH_INPUT_SCHEMA,
  },
  {
    name: COMBO_SEARCH_TOOL_NAME,
    description: COMBO_SEARCH_DESCRIPTION,
    inputSchema: COMBO_SEARCH_INPUT_SCHEMA,
  },
  {
    name: COMBO_FIND_DECK_TOOL_NAME,
    description: COMBO_FIND_DECK_DESCRIPTION,
    inputSchema: COMBO_FIND_DECK_INPUT_SCHEMA,
  },
  {
    name: CARD_RULINGS_TOOL_NAME,
    description: CARD_RULINGS_DESCRIPTION,
    inputSchema: CARD_RULINGS_INPUT_SCHEMA,
  },
  {
    name: RULES_LOOKUP_TOOL_NAME,
    description: RULES_LOOKUP_DESCRIPTION,
    inputSchema: RULES_LOOKUP_INPUT_SCHEMA,
  },
  {
    name: CARD_IMAGES_TOOL_NAME,
    description: CARD_IMAGES_DESCRIPTION,
    inputSchema: CARD_IMAGES_INPUT_SCHEMA,
  },
  {
    name: COLLECTION_IMPORT_TOOL_NAME,
    description: COLLECTION_IMPORT_DESCRIPTION,
    inputSchema: COLLECTION_IMPORT_INPUT_SCHEMA,
  },
  {
    name: INVENTORY_PAGE_TOOL_NAME,
    description: INVENTORY_PAGE_DESCRIPTION,
    inputSchema: INVENTORY_PAGE_INPUT_SCHEMA,
  },
];

const UNIQUE_VALUES = ["cards", "prints", "art"] as const;
const DIR_VALUES = ["auto", "asc", "desc"] as const;
const LEGALITIES_VALUES = ["queried", "default", "all"] as const;
const INCLUDE_VALUES = ["matched", "matched+near"] as const;

function asEnum<T extends string>(allowed: readonly T[], value: unknown): T | undefined {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
}

function errorResult(body: unknown): ToolCallResult {
  return { isError: true, content: [{ type: "text", text: JSON.stringify(body) }] };
}

/**
 * Card names off an arguments object. A non-array is `undefined`; a wrong-typed ENTRY is dropped
 * rather than rejected, exactly as `unique` and `legalities` are treated above.
 */
function asNames(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((entry): entry is string => typeof entry === "string");
}

/**
 * All `tools/call` logic, separated from the transport so it is directly testable with no
 * server and no transport (MCP-PRD D-03).
 *
 * Argument validation is minimal: the two search tools need an object with a
 * string `q`. The query string itself is never parsed, validated, or rewritten — the source owns
 * its query language, Scryfall for `card_search` and Commander Spellbook for `combo_search`.
 * Optional params pass through when they carry the right primitive type; wrong-typed values and
 * unknown keys are silently dropped.
 *
 * Two tools are routed to the ONE client they may call, so a source a handler has no business
 * reaching is not in scope for it. `combo_find_deck` takes the whole bundle because it genuinely
 * needs two sources: Scryfall to learn which card names are real, Commander Spellbook for the
 * combos. It is the only handler with that warrant.
 *
 * A handler failure is returned as a structured, model-readable result (`isError: true`),
 * never thrown and never a JSON-RPC error (MCP-PRD D-10). The single protocol-level error is
 * an unknown tool name, which is harness misuse rather than a query the model should retry.
 */
export async function dispatchToolCall(
  clients: Clients,
  name: string,
  args: unknown,
): Promise<ToolCallResult> {
  if (name === CARD_SEARCH_TOOL_NAME) return dispatchCardSearch(clients.scryfall, args);
  if (name === COMBO_SEARCH_TOOL_NAME) return dispatchComboSearch(clients.spellbook, args);
  if (name === COMBO_FIND_DECK_TOOL_NAME) return dispatchComboFindDeck(clients, args);
  if (name === CARD_RULINGS_TOOL_NAME) return dispatchCardRulings(clients.scryfall, args);
  if (name === RULES_LOOKUP_TOOL_NAME) return dispatchRulesLookup(clients.rules, args);
  if (name === CARD_IMAGES_TOOL_NAME) return dispatchCardImages(clients.cardImages, args);
  if (name === COLLECTION_IMPORT_TOOL_NAME) return dispatchCollectionImport(clients.collection, args);
  if (name === INVENTORY_PAGE_TOOL_NAME) return dispatchInventoryPage(clients.inventory, args);
  throw new Error(`Unknown tool: ${name}`);
}

/** Reaches Wizards and the cache only — never Scryfall or Commander Spellbook. */
async function dispatchRulesLookup(
  deps: RulesStore | undefined,
  args: unknown,
): Promise<ToolCallResult> {
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return errorResult({
      error: {
        code: "bad_request",
        message:
          'Tool arguments must be an object with `rule` (a number such as "702.19") or `query` ' +
          '(a term such as "trample").',
      },
    });
  }
  if (deps === undefined) {
    return errorResult({
      error: { code: "unexpected", message: "rules_lookup is not configured in this server build." },
    });
  }
  // (MCP-PRD CAP-04) a wrong-typed value is dropped, not rejected; the handler then refuses
  // neither-or-both with one message, before any download.
  const raw = args as Record<string, unknown>;
  return toolResult(await rulesLookup(deps, {
    ...(typeof raw.rule === "string" ? { rule: raw.rule } : {}),
    ...(typeof raw.query === "string" ? { query: raw.query } : {}),
  }));
}

/** Reads `q` off the arguments object, or returns the one rejection either search tool makes. */
function readQuery(args: unknown, language: string): string | ToolCallResult {
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return errorResult({
      error: {
        code: "bad_request",
        message: `Tool arguments must be an object with a string \`q\` (a ${language} query).`,
      },
    });
  }
  const raw = args as Record<string, unknown>;
  if (typeof raw.q !== "string") {
    return errorResult({
      error: {
        code: "bad_request",
        message: `Missing required argument \`q\`: a ${language} query string.`,
      },
    });
  }
  return raw.q;
}

/**
 * A handler `Result` as a tool result. A failure carries the full `Failure.error`, including the
 * source's verbatim `details`, so the model can correct a malformed query and retry.
 */
function toolResult(result: Result<unknown>): ToolCallResult {
  if (!result.ok) return errorResult({ error: result.error });
  return { content: [{ type: "text", text: JSON.stringify(result.value) }] };
}

async function dispatchCardSearch(client: HttpClient, args: unknown): Promise<ToolCallResult> {
  const q = readQuery(args, "Scryfall");
  if (typeof q !== "string") return q;

  const raw = args as Record<string, unknown>;
  const unique = asEnum(UNIQUE_VALUES, raw.unique);
  const dir = asEnum(DIR_VALUES, raw.dir);
  // A wrong-typed or unknown value is dropped rather than rejected, so the handler's `"queried"`
  // default takes over — validation stays minimal and handlers never throw (MCP-PRD D-10).
  const legalities = asEnum(LEGALITIES_VALUES, raw.legalities);

  // (exactOptionalPropertyTypes) optional keys must be *absent*, not set to `undefined`.
  const params: CardSearchParams = {
    q,
    ...(unique !== undefined ? { unique } : {}),
    ...(typeof raw.order === "string" ? { order: raw.order } : {}),
    ...(dir !== undefined ? { dir } : {}),
    ...(typeof raw.page === "number" && Number.isInteger(raw.page) ? { page: raw.page } : {}),
    ...(legalities !== undefined ? { legalities } : {}),
  };

  return toolResult(await cardSearch(client, params));
}

async function dispatchComboSearch(client: HttpClient, args: unknown): Promise<ToolCallResult> {
  const q = readQuery(args, "Commander Spellbook");
  if (typeof q !== "string") return q;

  const raw = args as Record<string, unknown>;

  // A wrong-typed `offset` or `format` is silently dropped and the handler's
  // default applies, exactly as `unique` and `legalities` are treated above. A missing or
  // non-string `q` stays the one rejection. An unknown *format string* is a different matter and
  // is refused by the handler, which is where the valid set is named.
  const params: ComboSearchParams = {
    q,
    ...(typeof raw.offset === "number" && Number.isInteger(raw.offset) ? { offset: raw.offset } : {}),
    ...(typeof raw.format === "string" ? { format: raw.format } : {}),
  };

  return toolResult(await comboSearch(client, params));
}

/**
 * The one dispatch taking the whole bundle, because `comboFindDeck` legitimately needs two sources.
 *
 * There is deliberately no rejection for a missing or empty `cards` here. `readQuery`'s two-step
 * shape does not fit: the schema's `minItems: 1` is not enforced by the SDK, and an absent, empty
 * or all-blank decklist must produce ONE message describing what a decklist looks like. That
 * message lives in the handler (MCP-PRD CAP-02 criterion 13), so a malformed `cards` arrives there
 * as an empty list and hits it.
 */
async function dispatchComboFindDeck(clients: Clients, args: unknown): Promise<ToolCallResult> {
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return errorResult({
      error: {
        code: "bad_request",
        message: "Tool arguments must be an object with a `cards` array of card names.",
      },
    });
  }

  const raw = args as Record<string, unknown>;
  const commanders = asNames(raw.commanders);
  const include = asEnum(INCLUDE_VALUES, raw.include);

  // (exactOptionalPropertyTypes) optional keys must be *absent*, not set to `undefined`.
  const params: ComboFindDeckParams = {
    cards: asNames(raw.cards) ?? [],
    ...(commanders !== undefined ? { commanders } : {}),
    ...(include !== undefined ? { include: include as ComboInclude } : {}),
    ...(typeof raw.offset === "number" && Number.isInteger(raw.offset) ? { offset: raw.offset } : {}),
    ...(typeof raw.format === "string" ? { format: raw.format } : {}),
  };

  return toolResult(await comboFindDeck(clients, params));
}

/**
 * `card_rulings` reaches Scryfall only. A non-object or non-array `cards` arrives at the handler as
 * an empty list, where the one message describing a valid call lives — as for `combo_find_deck`.
 */
async function dispatchCardRulings(client: HttpClient, args: unknown): Promise<ToolCallResult> {
  const raw =
    typeof args === "object" && args !== null && !Array.isArray(args)
      ? (args as Record<string, unknown>)
      : {};
  return toolResult(await cardRulings(client, { cards: asNames(raw.cards) ?? [] }));
}

/**
 * `card_images` reaches Scryfall's API (names) and its image host, through its own dependencies.
 * A non-array `names` arrives as an empty list, where the one message describing a valid call lives.
 */
async function dispatchCollectionImport(
  deps: CollectionImportDeps | undefined,
  args: unknown,
): Promise<ToolCallResult> {
  if (deps === undefined) {
    return errorResult({
      error: { code: "unexpected", message: "collection_import is not configured in this server build." },
    });
  }
  const raw =
    typeof args === "object" && args !== null && !Array.isArray(args)
      ? (args as Record<string, unknown>)
      : {};
  return toolResult(await collectionImport(deps, {
    ...(typeof raw.path === "string" ? { path: raw.path } : {}),
    ...(typeof raw.confirm_large_removal === "string" ? { confirm_large_removal: raw.confirm_large_removal } : {}),
  }));
}

async function dispatchInventoryPage(deps: InventoryPageDeps | undefined, args: unknown): Promise<ToolCallResult> {
  if (deps === undefined) {
    return errorResult({
      error: { code: "unexpected", message: "inventory_page is not configured in this server build." },
    });
  }
  const raw =
    typeof args === "object" && args !== null && !Array.isArray(args)
      ? (args as Record<string, unknown>)
      : {};
  return toolResult(await inventoryPage(deps, {
    ...(typeof raw.published_build === "string" ? { published_build: raw.published_build } : {}),
    ...(typeof raw.page_url === "string" ? { page_url: raw.page_url } : {}),
    ...(raw.all_files === true ? { all_files: true } : {}),
  }));
}

async function dispatchCardImages(deps: CardImagesDeps | undefined, args: unknown): Promise<ToolCallResult> {
  if (deps === undefined) {
    return errorResult({
      error: { code: "unexpected", message: "card_images is not configured in this server build." },
    });
  }
  const raw =
    typeof args === "object" && args !== null && !Array.isArray(args)
      ? (args as Record<string, unknown>)
      : {};
  return toolResult(await cardImages(deps, { names: asNames(raw.names) ?? [] }));
}

/**
 * Which distribution started this server (PLUGIN-PRD P-14): the Claude Code plugin, or the MCPB
 * bundle for the Claude Desktop Chat tab. `index.ts` reads it from the environment the bundle's
 * manifest sets; nothing below `index.ts` does.
 */
export type Surface = "plugin" | "mcpb";

/**
 * Tools the MCPB surface does not register. `card_images` (MCP-PRD CAP-05) answers with local
 * file paths for the card-gallery skill to publish; the Chat tab has neither a shell nor the
 * Artifact tool to use them, so there it would only download images nobody can show.
 * `inventory_page` (CAP-07) is the same: it answers with files to publish.
 */
export const PLUGIN_ONLY_TOOL_NAMES: ReadonlySet<string> = new Set([CARD_IMAGES_TOOL_NAME, INVENTORY_PAGE_TOOL_NAME]);

/** The tools `surface` registers, in `toolDefinitions` order. */
export function toolDefinitionsFor(surface: Surface): typeof toolDefinitions {
  return surface === "mcpb" ? toolDefinitions.filter((t) => !PLUGIN_ONLY_TOOL_NAMES.has(t.name)) : toolDefinitions;
}

/**
 * Installs the two request handlers; both are thin delegations. A tool the surface does not
 * register is an unknown tool there — the same harness-misuse error `dispatchToolCall` raises.
 */
export function registerTools(server: Server, clients: Clients, surface: Surface): void {
  const tools = toolDefinitionsFor(surface);
  const registered = new Set(tools.map((t) => t.name));
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    if (!registered.has(request.params.name)) throw new Error(`Unknown tool: ${request.params.name}`);
    return dispatchToolCall(clients, request.params.name, request.params.arguments);
  });
}
