import { join } from "node:path";
import { BYTE_BUDGET } from "../budget.ts";
import type { HttpClient } from "../http/client.ts";
import type { Result } from "../result.ts";
import { cleanNames, resolveNames } from "../scryfall/collection.ts";
import type { ImageFs } from "../scryfall/images.ts";
import { FACE_SEPARATOR } from "../scryfall/types.ts";
import type { ScryfallCard } from "../scryfall/types.ts";

export type { ImageFs };

export interface CardImagesDeps {
  /** The Scryfall API client — name resolution only, on its card lane. */
  scryfall: HttpClient;
  /** The image-host client, on its own lane, returning raw bytes. Handed PATHS on its own host only. */
  images: HttpClient;
  /** The image host's origin; a URI on any other host is reported, never fetched. */
  imagesBaseUrl: string;
  fs: ImageFs;
  /** The resolved cache directory from `config.ts`; images live under `<cacheDir>/images/`. */
  cacheDir: string;
}

export interface CardImagesParams {
  /** Card names, as typed. A `Front // Back` name is looked up by its front face. */
  names: string[];
}

/**
 * One face's image: `file` (under `image_dir`) when it is on disk, else `error` saying why not.
 * `uri` is Scryfall's own `display` image URI for the face, exactly as the API served it — what a
 * card dragged out of the gallery carries — and is present only when it is on the image host this
 * server is configured for. It is never assembled from a card id (MCP-PRD OQ-13).
 */
export interface FaceImage {
  name: string;
  file?: string;
  uri?: string;
  error?: string;
}

export interface CardImagesEntry {
  /**
   * The name exactly as the caller sent it (trimmed), so a caller can map the answer back.
   * Present ONLY when it differs from `name`: on an exact match it would repeat `name`, and at the
   * cap that repetition is ~10% of the response. Absent too when the request this card answers
   * could not be told apart from another — see `note`.
   */
  requested?: string;
  /** Scryfall's canonical name — the combined `Front // Back` form for a multi-faced card. */
  name: string;
  scryfall_id: string;
  /** `null` only when Scryfall served none (some reversible cards carry it per face). */
  mana_value: number | null;
  type_line: string | null;
  /**
   * The card's colors as one string in WUBRG order (`"BRG"`); `""` is colorless. For a multi-faced
   * card with no top-level `colors`, the union of its faces'. `null` only when Scryfall served
   * none anywhere — never read as colorless (MCP-PRD §3.6). A string, not an array, for size.
   */
  colors: string | null;
  /**
   * Scryfall's `color_identity` in the same encoding. Present ONLY when it differs from `colors`
   * (a land, a card with a colored ability): on most cards it would repeat `colors`. Absent means
   * "equal to `colors`".
   */
  color_identity?: string;
  /** Scryfall's `image_status` verbatim; `missing` or `placeholder` means no final image yet. */
  image_status: string | null;
  faces: FaceImage[];
}

export interface CardImagesData {
  /** The directory every face's `file` sits in. Given once rather than per face, for size. */
  image_dir: string;
  cards: CardImagesEntry[];
  /** ALWAYS present, `[]` when none: names Scryfall matched nothing for, as the caller spelled them (MCP-PRD §3.6). */
  unresolved_cards: string[];
  /** ALWAYS present: names Scryfall matched but returned with no usable card id. */
  unhandled: string[];
  /**
   * ALWAYS present, `[]` when none: requested names whose cards were resolved and downloaded but
   * did not fit in this response's byte budget. Pass them back as `names` for the rest; their
   * images are already cached, so the second call downloads nothing.
   */
  next_names: string[];
  /** Present only when something about the answer is incomplete. */
  note?: string;
}

/**
 * At most this many distinct names per call (MCP-PRD CAP-05). Sized for the card gallery's
 * largest page: two 100-card Commander decks compared, which share basics and staples, plus the
 * cards an edit pass cut. 200 names is three batch-resolution requests on the 2/second lane and,
 * on a cold cache, ~20 s of downloads on the image lane. The response size no longer bounds it:
 * entries are filled to `BYTE_BUDGET` and the rest named in `next_names`, so the cap is a bound
 * on the work one call does, not on the bytes it returns.
 */
export const MAX_IMAGE_CARDS = 200;

/**
 * Reserved for `note`, whose sentences about failed faces and `next_names` are fixed text. Notes
 * that list names (unhandled, unpaired) are measured, not reserved for. Generous on purpose, as
 * `ENVELOPE_RESERVE` is for the combo tools: overshooting the budget matters, under-filling by a
 * few hundred characters does not.
 */
const NOTE_RESERVE = 600;

/** Scryfall card ids are UUIDs. Anything else is never joined into a cache path. */
const SCRYFALL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function badRequest(message: string): Result<CardImagesData> {
  return { ok: false, error: { code: "bad_request", message } };
}

/**
 * The front face of a combined `Front // Back` name, which is what `/cards/collection` accepts
 * (MCP-PRD §4.1.2: the combined form is rejected, either face alone resolves). Other names pass.
 */
function lookupName(name: string): string {
  const at = name.indexOf(FACE_SEPARATOR);
  const front = at === -1 ? name : name.slice(0, at).trim();
  return front.length > 0 ? front : name;
}

/** Trimmed, blank-free, and one entry per distinct lookup name (case-insensitive), first kept. */
function distinctRequests(raw: unknown): Array<{ requested: string; lookup: string }> {
  const seen = new Set<string>();
  const out: Array<{ requested: string; lookup: string }> = [];
  for (const requested of cleanNames(raw)) {
    const lookup = lookupName(requested);
    const key = lookup.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ requested, lookup });
  }
  return out;
}

/** Each name a card answers to, lower-cased: its full name, its front face, each face name. */
function namesOf(card: ScryfallCard): string[] {
  const names = [card.name, lookupName(card.name), ...(card.card_faces ?? []).map((face) => face.name)];
  return names.filter((n): n is string => typeof n === "string").map((n) => n.toLowerCase());
}

/**
 * The request each returned card answers, or `undefined` where that cannot be known.
 *
 * `not_found` carries no index back to the list sent, so a card is matched to its request by
 * name. A card whose name no request carries (Scryfall matched a misspelling) is paired with the
 * one request left unanswered only when exactly one card and one such request remain: with two or
 * more of each, any pairing is a guess, and a wrong `requested` is worse than none. The requests
 * left unpaired are returned so the caller can name them.
 */
function claimAll(
  cards: ScryfallCard[],
  requests: Array<{ requested: string; lookup: string }>,
  missed: Set<string>,
): { claims: Array<string | undefined>; unpaired: string[] } {
  const open = new Map(requests.map((r) => [r.lookup.toLowerCase(), r.requested]));
  const claims: Array<string | undefined> = cards.map((card) => {
    for (const key of namesOf(card)) {
      const requested = open.get(key);
      if (requested !== undefined) {
        open.delete(key);
        return requested;
      }
    }
    return undefined;
  });
  const leftCards = claims.flatMap((claim, i) => (claim === undefined ? [i] : []));
  const leftRequests = [...open].filter(([key]) => !missed.has(key)).map(([, requested]) => requested);
  if (leftCards.length === 1 && leftRequests.length === 1) {
    claims[leftCards[0]!] = leftRequests[0]!;
    return { claims, unpaired: [] };
  }
  return { claims, unpaired: leftRequests };
}

/**
 * The faces whose images are fetched. A multi-faced card whose faces carry `image_uris` has no
 * top-level images (MCP-PRD §4.1.4), so its faces are read; a split or adventure card has faces
 * but one top-level image, and is one face here.
 */
function imageFaces(card: ScryfallCard): Array<{ name: string; uri: string | undefined }> {
  const faces = card.card_faces ?? [];
  if (faces.length > 0 && faces.some((face) => face.image_uris !== undefined)) {
    return faces.map((face) => ({ name: face.name, uri: face.image_uris?.display }));
  }
  return [{ name: card.name, uri: card.image_uris?.display }];
}

const WUBRG = ["W", "U", "B", "R", "G"];

/** The color letters among `lists`, deduplicated, in WUBRG order; `null` when no list was served. */
function colorString(...lists: Array<string[] | undefined>): string | null {
  const served = lists.filter((l): l is string[] => Array.isArray(l));
  if (served.length === 0) return null;
  const present = new Set(served.flat());
  return WUBRG.filter((c) => present.has(c)).join("");
}

function colorsOf(card: ScryfallCard): string | null {
  if (Array.isArray(card.colors)) return colorString(card.colors);
  return colorString(...(card.card_faces ?? []).map((face) => face.colors));
}

function typeLineOf(card: ScryfallCard): string | null {
  if (typeof card.type_line === "string") return card.type_line;
  const faces = (card.card_faces ?? []).map((face) => face.type_line).filter((t): t is string => typeof t === "string");
  return faces.length > 0 ? faces.join(FACE_SEPARATOR) : null;
}

/** `colors` always; `color_identity` only when it says something `colors` does not. */
function colorFields(card: ScryfallCard): { colors: string | null; color_identity?: string } {
  const colors = colorsOf(card);
  const identity = colorString(Array.isArray(card.color_identity) ? card.color_identity : undefined);
  return { colors, ...(identity !== null && identity !== colors ? { color_identity: identity } : {}) };
}

interface Downloader {
  /** Set once the image host refused for rate; every later face is skipped, not requested. */
  stopped: string | undefined;
}

async function fetchFace(
  deps: CardImagesDeps,
  state: Downloader,
  file: string,
  name: string,
  uri: string | undefined,
): Promise<FaceImage> {
  if (uri === undefined) return { name, error: "Scryfall returned no display image for this face." };

  // The URI is used exactly as Scryfall served it, and only on the configured host — never
  // assembled from the card id (MCP-PRD OQ-13), and never followed to a host this server was not
  // configured to call. Only a URI that passes is handed on as the face's `uri`.
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return { name, error: "Scryfall served an image URI that does not parse; it was not fetched." };
  }
  if (url.origin !== new URL(deps.imagesBaseUrl).origin) {
    return { name, error: `Scryfall served the image on ${url.origin}, not ${deps.imagesBaseUrl}; it was not fetched.` };
  }

  const path = join(deps.cacheDir, "images", file);
  // A cached image is never downloaded again. A failing check is read as "not cached".
  if (await deps.fs.exists(path).catch(() => false)) return { name, file, uri };

  if (state.stopped !== undefined) return { name, uri, error: `Not requested: ${state.stopped}` };

  const result = await deps.images.get(`${url.pathname}${url.search}`);
  if (!result.ok) {
    if (result.error.code === "rate_limited") state.stopped = result.error.message;
    return { name, uri, error: result.error.message };
  }
  if (!(result.value instanceof Uint8Array) || result.value.length === 0) {
    return { name, uri, error: "The image host returned an empty body; nothing was saved." };
  }
  try {
    await deps.fs.writeBytes(path, result.value);
  } catch (err) {
    return { name, uri, error: `Downloaded, but could not be saved: ${err instanceof Error ? err.message : String(err)}` };
  }
  return { name, file, uri };
}

/** Characters one string adds to a JSON array, separating comma included. */
const arrayCost = (value: unknown): number => JSON.stringify(value).length + 1;

/**
 * Full-size card images for a list of names, cached on disk (MCP-PRD CAP-05).
 *
 * Names resolve through `POST /cards/collection` at 75 per request, so a typo comes back in
 * `unresolved_cards` rather than shrinking the answer silently. Then each face's `display` WebP
 * is downloaded once into `<cacheDir>/images/<scryfall_id>-<face index>.webp` and served from
 * there ever after. A face whose download fails carries an `error`; its card is never dropped.
 *
 * Every requested card is downloaded; the entries returned are filled to `BYTE_BUDGET`, and the
 * requested names of the rest go in `next_names`. Every name asked for ends in `cards`,
 * `unresolved_cards`, `unhandled` or `next_names` — or, where Scryfall matched two misspellings
 * that cannot be told apart, in `note`.
 *
 * A failed name resolution fails the whole call: a card missing because its batch failed would
 * read as a card nobody asked for.
 *
 * Never throws (MCP-PRD D-10).
 */
export async function cardImages(
  deps: CardImagesDeps,
  params: CardImagesParams,
): Promise<Result<CardImagesData>> {
  try {
    return await fetchImages(deps, params);
  } catch (err) {
    return {
      ok: false,
      error: {
        code: "unexpected",
        message: `Unexpected failure fetching card images: ${err instanceof Error ? err.message : String(err)}`,
      },
    };
  }
}

async function fetchImages(deps: CardImagesDeps, params: CardImagesParams): Promise<Result<CardImagesData>> {
  // Both refusals issue ZERO requests.
  const requests = distinctRequests(params.names);
  if (requests.length === 0) {
    return badRequest(
      '`names` must be a non-empty array of card NAMES, such as ["Sol Ring", "Delver of Secrets"]. ' +
        "Nothing was requested.",
    );
  }
  if (requests.length > MAX_IMAGE_CARDS) {
    return badRequest(
      `\`names\` carries ${requests.length} distinct names and this tool accepts at most ${MAX_IMAGE_CARDS} ` +
        "per call. Nothing was requested. Split the list across calls.",
    );
  }

  const resolution = await resolveNames(deps.scryfall, requests.map((r) => r.lookup));
  if (!resolution.ok) return resolution;

  // Scryfall echoes the identifier looked up — a front face for a `Front // Back` request — so a
  // miss is mapped back to the caller's own spelling.
  const byLookup = new Map(requests.map((r) => [r.lookup.toLowerCase(), r.requested]));
  const unresolved = resolution.value.unresolved.map((n) => byLookup.get(n.toLowerCase()) ?? n);
  const missed = new Set(resolution.value.unresolved.map((n) => n.toLowerCase()));
  const { claims, unpaired } = claimAll(resolution.value.objects, requests, missed);

  const state: Downloader = { stopped: undefined };
  const built: CardImagesEntry[] = [];
  const unhandled: string[] = [];
  for (const [i, card] of resolution.value.objects.entries()) {
    const requested = claims[i];
    if (typeof card.id !== "string" || !SCRYFALL_ID.test(card.id)) {
      unhandled.push(requested ?? card.name);
      continue;
    }
    const faces: FaceImage[] = [];
    let index = 0;
    for (const face of imageFaces(card)) {
      faces.push(await fetchFace(deps, state, `${card.id.toLowerCase()}-${index++}.webp`, face.name, face.uri));
    }
    built.push({
      ...(requested !== undefined && requested !== card.name ? { requested } : {}),
      name: card.name,
      scryfall_id: card.id,
      mana_value: typeof card.cmc === "number" ? card.cmc : null,
      type_line: typeLineOf(card),
      ...colorFields(card),
      image_status: typeof card.image_status === "string" ? card.image_status : null,
      faces,
    });
  }

  const listingNotes: string[] = [];
  if (unhandled.length > 0) {
    listingNotes.push(
      `Scryfall matched ${unhandled.join(", ")} but returned no usable card id, so no image could be ` +
        "cached. The name is real; retry later.",
    );
  }
  if (unpaired.length > 0) {
    listingNotes.push(
      `Scryfall did not report ${unpaired.join(", ")} missing, but which listed card answers each could ` +
        "not be told apart by name, so no card carries them as `requested`; they are among `cards` under " +
        "Scryfall's spelling.",
    );
  }

  // Fill to the budget, as the combo tools' `fillPage` does: the envelope is measured with every
  // list that does not depend on the fill, the fixed note text is reserved, and each entry is kept
  // only if it fits alongside the `next_names` the entries after it would need. The first entry is
  // always kept, so a second call always advances.
  const image_dir = join(deps.cacheDir, "images");
  const nextKey = (entry: CardImagesEntry): string => entry.requested ?? entry.name;
  let bytes =
    JSON.stringify({ image_dir, cards: [], unresolved_cards: unresolved, unhandled, next_names: [], note: listingNotes.join(" ") })
      .length + NOTE_RESERVE;
  let restNames = built.reduce((sum, entry) => sum + arrayCost(nextKey(entry)), 0);
  const cards: CardImagesEntry[] = [];
  const next_names: string[] = [];
  for (const entry of built) {
    if (next_names.length > 0) {
      next_names.push(nextKey(entry));
      continue;
    }
    restNames -= arrayCost(nextKey(entry));
    const cost = arrayCost(entry);
    if (cards.length > 0 && bytes + cost + restNames > BYTE_BUDGET) {
      next_names.push(nextKey(entry));
      continue;
    }
    cards.push(entry);
    bytes += cost;
  }

  const data: CardImagesData = { image_dir, cards, unresolved_cards: unresolved, unhandled, next_names };
  const notes: string[] = [];
  const failedFaces = cards.reduce((n, entry) => n + entry.faces.filter((f) => f.error !== undefined).length, 0);
  if (failedFaces > 0) {
    notes.push(
      `${failedFaces} face image(s) could not be saved; each carries an \`error\` and no \`file\`. ` +
        "Their cards are still listed. Calling again retries only the missing images.",
    );
  }
  if (next_names.length > 0) {
    notes.push(
      `${next_names.length} more card(s) were resolved and cached but did not fit in this response; ` +
        "call again with `next_names` as `names` for the rest, until `next_names` is empty.",
    );
  }
  notes.push(...listingNotes);
  if (notes.length > 0) data.note = notes.join(" ");
  return { ok: true, value: data };
}
