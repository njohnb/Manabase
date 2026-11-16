import { join } from "node:path";
import type { HttpClient } from "../http/client.ts";
import type { Result } from "../result.ts";
import { cleanNames, resolveNames } from "../scryfall/collection.ts";
import type { ImageFs } from "../scryfall/images.ts";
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

/** One face's image: `file` (under `image_dir`) when it is on disk, else `error` saying why not. */
export interface FaceImage {
  name: string;
  file?: string;
  error?: string;
}

export interface CardImagesEntry {
  /**
   * The name exactly as the caller sent it (trimmed), so a caller can map the answer back.
   * Present ONLY when it differs from `name`: on an exact match it would repeat `name`, and at the
   * cap that repetition is ~10% of the response.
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
   * (a land, a card with a colored ability): on most cards it would repeat `colors`, and the
   * response is already over the 50,000 budget at the cap. Absent means "equal to `colors`".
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
  /** ALWAYS present, `[]` when none: names Scryfall matched nothing for (MCP-PRD §3.6). */
  unresolved_cards: string[];
  /** ALWAYS present: names Scryfall matched but returned with no usable card id. */
  unhandled: string[];
  /** Present only when something about the answer is incomplete. */
  note?: string;
}

/**
 * At most this many distinct names per call (MCP-PRD CAP-05). Sized for the card gallery's
 * largest page: two 100-card Commander decks compared, which share basics and staples, plus the
 * cards an edit pass cut. 200 names is three batch-resolution requests on the 2/second lane. The
 * response is paths, not bytes: 200 single-faced cards with long names and type lines measured
 * ~60,000 characters, and the color fields add ~3,100 more on a Commander deck's mix (7,000 at
 * worst) — above the 50,000 budget the combo and rules tools fill to, and well under
 * the 116,626 that broke a harness ceiling in issue #25. Not budget-filled: every card asked for
 * is answered, because a gallery missing cards is the failure this tool exists to prevent.
 */
export const MAX_IMAGE_CARDS = 200;

/** Scryfall card ids are UUIDs. Anything else is never joined into a cache path. */
const SCRYFALL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SPLIT = " // ";

function badRequest(message: string): Result<CardImagesData> {
  return { ok: false, error: { code: "bad_request", message } };
}

/**
 * The front face of a combined `Front // Back` name, which is what `/cards/collection` accepts
 * (MCP-PRD §4.1.2: the combined form is rejected, either face alone resolves). Other names pass.
 */
function lookupName(name: string): string {
  const at = name.indexOf(SPLIT);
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
  return faces.length > 0 ? faces.join(SPLIT) : null;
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

  const path = join(deps.cacheDir, "images", file);
  // A cached image is never downloaded again. A failing check is read as "not cached".
  if (await deps.fs.exists(path).catch(() => false)) return { name, file };

  if (state.stopped !== undefined) return { name, error: `Not requested: ${state.stopped}` };

  // The URI is used exactly as Scryfall served it, and only on the configured host — never
  // assembled from the card id (MCP-PRD OQ-13), and never followed to a host this server was not
  // configured to call.
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return { name, error: "Scryfall served an image URI that does not parse; it was not fetched." };
  }
  if (url.origin !== new URL(deps.imagesBaseUrl).origin) {
    return { name, error: `Scryfall served the image on ${url.origin}, not ${deps.imagesBaseUrl}; it was not fetched.` };
  }

  const result = await deps.images.get(`${url.pathname}${url.search}`);
  if (!result.ok) {
    if (result.error.code === "rate_limited") state.stopped = result.error.message;
    return { name, error: result.error.message };
  }
  if (!(result.value instanceof Uint8Array) || result.value.length === 0) {
    return { name, error: "The image host returned an empty body; nothing was saved." };
  }
  try {
    await deps.fs.writeBytes(path, result.value);
  } catch (err) {
    return { name, error: `Downloaded, but could not be saved: ${err instanceof Error ? err.message : String(err)}` };
  }
  return { name, file };
}

/**
 * Full-size card images for a list of names, cached on disk (MCP-PRD CAP-05).
 *
 * Names resolve through `POST /cards/collection` at 75 per request, so a typo comes back in
 * `unresolved_cards` rather than shrinking the answer silently. Then each face's `display` WebP
 * is downloaded once into `<cacheDir>/images/<scryfall_id>-<face index>.webp` and served from
 * there ever after. A face whose download fails carries an `error`; its card is never dropped.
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

  // `not_found` carries no index back to the list sent, so each card is matched to the request it
  // answers by name; a card no name matches takes the first request still unanswered that
  // Scryfall did not report missing.
  const missed = new Set(resolution.value.unresolved.map((n) => n.toLowerCase()));
  const open = new Map(requests.map((r) => [r.lookup.toLowerCase(), r.requested]));
  function claim(card: ScryfallCard): string {
    for (const key of namesOf(card)) {
      const requested = open.get(key);
      if (requested !== undefined) {
        open.delete(key);
        return requested;
      }
    }
    for (const [key, requested] of open) {
      if (missed.has(key)) continue;
      open.delete(key);
      return requested;
    }
    return card.name;
  }

  const state: Downloader = { stopped: undefined };
  const cards: CardImagesEntry[] = [];
  const unhandled: string[] = [];
  let failedFaces = 0;
  for (const card of resolution.value.objects) {
    const requested = claim(card);
    if (typeof card.id !== "string" || !SCRYFALL_ID.test(card.id)) {
      unhandled.push(card.name);
      continue;
    }
    const faces: FaceImage[] = [];
    let index = 0;
    for (const face of imageFaces(card)) {
      const image = await fetchFace(deps, state, `${card.id.toLowerCase()}-${index++}.webp`, face.name, face.uri);
      if (image.error !== undefined) failedFaces++;
      faces.push(image);
    }
    cards.push({
      ...(requested !== card.name ? { requested } : {}),
      name: card.name,
      scryfall_id: card.id,
      mana_value: typeof card.cmc === "number" ? card.cmc : null,
      type_line: typeLineOf(card),
      ...colorFields(card),
      image_status: typeof card.image_status === "string" ? card.image_status : null,
      faces,
    });
  }

  const data: CardImagesData = {
    image_dir: join(deps.cacheDir, "images"),
    cards,
    unresolved_cards: resolution.value.unresolved,
    unhandled,
  };
  const notes: string[] = [];
  if (failedFaces > 0) {
    notes.push(
      `${failedFaces} face image(s) could not be saved; each carries an \`error\` and no \`file\`. ` +
        "Their cards are still listed. Calling again retries only the missing images.",
    );
  }
  if (unhandled.length > 0) {
    notes.push(
      `Scryfall matched ${unhandled.join(", ")} but returned no usable card id, so no image could be ` +
        "cached. The name is real; retry later.",
    );
  }
  if (notes.length > 0) data.note = notes.join(" ");
  return { ok: true, value: data };
}
