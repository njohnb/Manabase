import { createHash } from "node:crypto";
import { join } from "node:path";
import { collectionPaths } from "../collection/store.ts";
import type { CollectionFs, StoredCards, StoredCollection } from "../collection/store.ts";
import type { HttpClient } from "../http/client.ts";
import type { WebpCodec } from "../inventory/codec.ts";
import { layOut, pageData, sheetCount } from "../inventory/page.ts";
import type { Slot } from "../inventory/page.ts";
import { PER_SHEET, newSheet, placeTile } from "../inventory/pixels.ts";
import type { Failure, Result } from "../result.ts";
import type { ImageFs } from "../scryfall/images.ts";

export interface InventoryPageDeps {
  /** The image-host client, on its own lane. Only ever handed paths on its own host. */
  images: HttpClient;
  imagesBaseUrl: string;
  files: CollectionFs;
  bytes: ImageFs;
  codec: WebpCodec;
  now: () => number;
  cacheDir: string;
}

export interface InventoryPageParams {
  /** After a successful upload: that answer's `build`, with `page_url`. */
  published_build?: string;
  page_url?: string;
  /** The page is gone or new: offer every file again and forget the old address. */
  all_files?: boolean;
}

export interface InventoryPageData {
  /** False while pictures remain: call again. The fields after `sheets_total` need `done`. */
  done: boolean;
  sheets_ready: number;
  sheets_total: number;
  /** Names this exact set of files. */
  build?: string;
  /** Every path in `upload` is under this folder. */
  folder?: string;
  /** Files the page does not have yet, in groups small enough for one upload each, in order. */
  upload?: string[][];
  /** Files the page no longer needs. */
  remove?: string[];
  /** Where the page is, when an upload was recorded. */
  page_url?: string;
  cards?: number;
  copies?: number;
  /** Cards shown by name only, or missing a face's picture. */
  without_picture?: number;
  note?: string;
}

interface State {
  slots: Slot[];
  /** File name to what it was made from (sheets) or its content (data). */
  files: Record<string, string>;
  build?: string;
  published?: { url: string; files: Record<string, string> };
}

/** A call starts no new sheet after this long, so a first build reports progress between calls. */
const WORK_MS = 40_000;
/** Sheets run near 0.3 MB, so a group stays far under the page host's per-upload limits. */
const MAX_UPLOAD_FILES = 90;

const sha = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);
const sheetName = (n: number) => `s/${String(n).padStart(3, "0")}.webp`;

function badRequest(message: string): Failure {
  return { ok: false, error: { code: "bad_request", message } };
}

function parse<T>(text: string | undefined, looksRight: (value: any) => boolean): T | undefined {
  if (text === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return looksRight(value) ? (value as T) : undefined;
  } catch {
    return undefined;
  }
}

/** The calendar date where the server runs, which is where the user is. */
function localDate(iso: string): string {
  const d = new Date(iso);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}

/** The address's path when it is on the image host, else `undefined`. */
function pathOn(base: string, uri: string): string | undefined {
  try {
    const url = new URL(uri);
    return url.origin === new URL(base).origin ? `${url.pathname}${url.search}` : undefined;
  } catch {
    return undefined;
  }
}

/** One sheet from its pictures. A picture that does not exist is marked and left blank. */
async function buildSheet(deps: InventoryPageDeps, slots: Slot[]): Promise<Result<Uint8Array>> {
  const answers = await Promise.all(
    slots.map((slot) => {
      const path = pathOn(deps.imagesBaseUrl, slot.uri);
      return path === undefined ? undefined : deps.images.get(path);
    }),
  );
  const refused = answers.find((a) => a !== undefined && !a.ok && a.error.status !== 404);
  if (refused !== undefined && !refused.ok) return refused;

  const sheet = newSheet();
  for (const [tile, answer] of answers.entries()) {
    const slot = slots[tile]!;
    delete slot.missing;
    try {
      if (!answer?.ok || !(answer.value instanceof Uint8Array)) throw new Error("no picture");
      placeTile(sheet, await deps.codec.decode(answer.value), tile);
    } catch {
      slot.missing = true;
    }
  }
  return { ok: true, value: await deps.codec.encode(sheet) };
}

/**
 * Build the files of the searchable inventory page from the stored collection (MCP-PRD CAP-07):
 * `data.json`, and card pictures shrunk 16 to a sheet. Returns file names only.
 *
 * Nothing is asked of Scryfall's API; pictures come from the addresses the import kept, used as
 * served. Finished sheets are kept, so an interrupted build continues, and a picture's place never
 * changes, so a refresh makes and uploads only what is new. The server cannot see the page: which
 * files it already has is known only from uploads recorded through `published_build`.
 *
 * Never throws (MCP-PRD D-10).
 */
export async function inventoryPage(
  deps: InventoryPageDeps,
  params: InventoryPageParams,
): Promise<Result<InventoryPageData>> {
  try {
    return await build(deps, params);
  } catch (err) {
    return {
      ok: false,
      error: { code: "unexpected", message: `Could not finish the inventory page: ${err instanceof Error ? err.message : String(err)}` },
    };
  }
}

async function build(deps: InventoryPageDeps, params: InventoryPageParams): Promise<Result<InventoryPageData>> {
  const dir = join(deps.cacheDir, "inventory");
  const folder = join(dir, "page");
  const statePath = join(dir, "state.json");
  const state: State = parse<State>(
    await deps.files.readText(statePath),
    (v) => Array.isArray(v?.slots) && typeof v.files === "object" && v.files !== null,
  ) ?? { slots: [], files: {} };
  const save = () => deps.files.writeText(statePath, JSON.stringify(state));

  if (params.published_build !== undefined) {
    if (params.published_build !== state.build || !/^https:\/\//.test(params.page_url ?? "")) {
      return badRequest("`published_build` must be the latest `build` this tool returned, with the page's https address in `page_url`. Nothing was recorded.");
    }
    state.published = { url: params.page_url!, files: { ...state.files } };
    await save();
  }

  const paths = collectionPaths(deps.cacheDir);
  const collection = parse<StoredCollection>(await deps.files.readText(paths.collection), (v) => Array.isArray(v?.entries));
  const cards = parse<{ cards: StoredCards }>(
    await deps.files.readText(paths.details),
    (v) => typeof v?.cards === "object" && v.cards !== null,
  )?.cards;
  if (collection === undefined || cards === undefined) {
    return badRequest("No collection has been imported yet. Import a ManaBox CSV export first.");
  }

  const layout = layOut(collection.entries, cards, state.slots);
  state.slots = layout.slots;
  const total = sheetCount(layout.slots);
  const started = deps.now();
  const files: Record<string, string> = {};
  let changed = false;
  for (let n = 0; n < total; n++) {
    const name = sheetName(n);
    const slots = layout.slots.slice(n * PER_SHEET, (n + 1) * PER_SHEET);
    const source = sha(JSON.stringify(slots.map((s) => s.uri)));
    if (state.files[name] !== source || !(await deps.bytes.exists(join(folder, name)))) {
      if (changed && deps.now() - started >= WORK_MS) {
        return { ok: true, value: { done: false, sheets_ready: n, sheets_total: total, note: "Call again with no arguments to continue." } };
      }
      const sheet = await buildSheet(deps, slots);
      if (!sheet.ok) {
        return {
          ok: false,
          error: { ...sheet.error, message: `${sheet.error.message} ${n} of ${total} picture sheets are finished and kept; calling again continues from there.` },
        };
      }
      await deps.bytes.writeBytes(join(folder, name), sheet.value);
      state.files[name] = source;
      changed = true;
      await save();
    }
    files[name] = source;
  }

  const data = pageData(layout, cards, localDate(collection.imported_at));
  await deps.files.writeText(join(folder, "data.json"), data.text);
  files["data.json"] = sha(data.text);
  state.files = files;
  state.build = sha(JSON.stringify(files));
  if (params.all_files === true) delete state.published;
  await save();

  const has = state.published?.files ?? {};
  const names = Object.keys(files).filter((name) => has[name] !== files[name]);
  const upload: string[][] = [];
  for (let i = 0; i < names.length; i += MAX_UPLOAD_FILES) upload.push(names.slice(i, i + MAX_UPLOAD_FILES));
  return {
    ok: true,
    value: {
      done: true,
      sheets_ready: total,
      sheets_total: total,
      build: state.build,
      folder,
      upload,
      remove: Object.keys(has).filter((name) => files[name] === undefined),
      ...(state.published !== undefined ? { page_url: state.published.url } : {}),
      cards: layout.groups.length,
      copies: collection.entries.reduce((sum, e) => sum + e.quantity, 0),
      without_picture: data.withoutPicture,
    },
  };
}
