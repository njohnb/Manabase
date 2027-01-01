import { createHash } from "node:crypto";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fetchDetails } from "../collection/details.ts";
import { entryKey, parseExport } from "../collection/export.ts";
import type { BadRow, ExportEntry } from "../collection/export.ts";
import { collectionPaths } from "../collection/store.ts";
import type { CollectionFs, StoredCards, StoredCollection } from "../collection/store.ts";
import type { HttpClient } from "../http/client.ts";
import type { Failure, Result } from "../result.ts";

export interface CollectionImportDeps {
  scryfall: HttpClient;
  fs: CollectionFs;
  now: () => number;
  /** Waits this many ms. Injected so tests do not. */
  pause: (ms: number) => Promise<void>;
  cacheDir: string;
}

export interface CollectionImportParams {
  /** Absolute path to the export. Omit to refresh from where the last one was. */
  path?: string;
  /** The value a stopped refresh returned under this same name. */
  confirm_large_removal?: string;
}

/** `count` is the whole number; `entries` shows the first few. */
export interface Listed<T> {
  count: number;
  entries: T[];
}

export interface CollectionChange {
  name: string;
  set?: string;
  finish: string;
  from: number;
  to: number;
}

export interface Totals {
  copies: number;
  printings: number;
  /** Distinct cards, printings of one card counted once. Absent when a stopped refresh looked nothing up. */
  cards?: number;
}

export interface CollectionImportData {
  /** False only when a large removal is waiting for the user. */
  saved: boolean;
  first_import: boolean;
  file: string;
  file_modified: string;
  before: Totals;
  after: Totals;
  added: Listed<CollectionChange>;
  removed: Listed<CollectionChange>;
  changed: Listed<CollectionChange>;
  skipped_rows: Listed<BadRow>;
  /** Owned cards whose id Scryfall does not know: kept, but without card details. */
  unresolved: Listed<string>;
  /** Present only when `saved` is false. */
  confirm_large_removal?: string;
  note?: string;
}

const MAX_FILE_BYTES = 20 * 1024 * 1024;
/** Entries shown per list, and characters per name: together they bound the response. */
const MAX_LISTED = 20;
const MAX_SHOWN_NAME = 60;
/** A refresh losing more than this share of stored copies is probably a partial export. */
const LARGE_REMOVAL = 0.1;

function badRequest(message: string): Failure {
  return { ok: false, error: { code: "bad_request", message } };
}

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

const shorten = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function listed<T>(items: T[]): Listed<T> {
  return { count: items.length, entries: items.slice(0, MAX_LISTED) };
}

/** Parsed JSON that looks right, or `undefined`. A broken store is replaced, never fatal. */
function parseStored<T>(text: string | undefined, looksRight: (value: any) => boolean): T | undefined {
  if (text === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return looksRight(value) ? (value as T) : undefined;
  } catch {
    return undefined;
  }
}

/** `IRL (2).csv` → `irl`: a browser's numbered copies share their original's stem. */
function stem(file: string): string | undefined {
  return /^(.*?)(?: \(\d+\))?\.csv$/i.exec(file)?.[1]?.toLowerCase();
}

/** The newest export beside the remembered one, numbered copies included. */
async function newestExport(fs: CollectionFs, remembered: string): Promise<string | undefined> {
  const dir = dirname(remembered);
  const wanted = stem(basename(remembered));
  let newest: { path: string; at: number } | undefined;
  for (const name of await fs.list(dir)) {
    if (stem(name) !== wanted) continue;
    const path = join(dir, name);
    const info = await fs.stat(path);
    if (info !== undefined && (newest === undefined || info.modifiedMs > newest.at)) {
      newest = { path, at: info.modifiedMs };
    }
  }
  return newest?.path;
}

function totals(entries: ExportEntry[], cards?: StoredCards): Totals {
  return {
    copies: entries.reduce((sum, e) => sum + e.quantity, 0),
    printings: new Set(entries.map((e) => e.scryfall_id)).size,
    ...(cards !== undefined
      ? { cards: new Set(entries.map((e) => cards[e.scryfall_id]?.oracle_id ?? `name:${e.name}`)).size }
      : {}),
  };
}

function compare(before: ExportEntry[], after: ExportEntry[]) {
  const was = new Map(before.map((e) => [entryKey(e), e]));
  const is = new Map(after.map((e) => [entryKey(e), e]));
  const change = (e: ExportEntry, from: number, to: number): CollectionChange => ({
    name: shorten(e.name, MAX_SHOWN_NAME),
    ...(e.set !== undefined ? { set: shorten(e.set, 8) } : {}),
    finish: shorten(e.finish, 12),
    from,
    to,
  });
  const added: CollectionChange[] = [];
  const removed: CollectionChange[] = [];
  const changed: CollectionChange[] = [];
  for (const [key, e] of is) {
    const from = was.get(key)?.quantity ?? 0;
    if (from === 0) added.push(change(e, 0, e.quantity));
    else if (from !== e.quantity) changed.push(change(e, from, e.quantity));
  }
  for (const [key, e] of was) if (!is.has(key)) removed.push(change(e, e.quantity, 0));
  const copiesLost = [...removed, ...changed].reduce((sum, c) => sum + Math.max(0, c.from - c.to), 0);
  return { added, removed, changed, copiesLost };
}

/**
 * Make the stored collection equal to a ManaBox export (MCP-PRD CAP-06).
 *
 * ManaBox is the only place the collection is edited, so each export replaces what is stored and
 * the changes come back as a short summary; the collection itself never does. A refresh saves at
 * once, except one that would remove over 10% of the stored copies. That one saves nothing and
 * returns a token tied to this file and this stored collection, so it cannot be confirmed in
 * advance or for a different file.
 *
 * Never throws (MCP-PRD D-10).
 */
export async function collectionImport(
  deps: CollectionImportDeps,
  params: CollectionImportParams,
): Promise<Result<CollectionImportData>> {
  try {
    return await importExport(deps, params);
  } catch (err) {
    return {
      ok: false,
      error: {
        code: "unexpected",
        message: `Could not finish importing the collection: ${err instanceof Error ? err.message : String(err)}`,
      },
    };
  }
}

async function importExport(
  deps: CollectionImportDeps,
  params: CollectionImportParams,
): Promise<Result<CollectionImportData>> {
  const { fs } = deps;
  const paths = collectionPaths(deps.cacheDir);
  const storedText = await fs.readText(paths.collection);
  const stored = parseStored<StoredCollection>(
    storedText,
    (v) => typeof v?.path === "string" && Array.isArray(v.entries),
  );

  const asked = params.path?.trim();
  let path: string;
  if (asked !== undefined && asked !== "") {
    if (!isAbsolute(asked)) return badRequest("`path` must be the full path to the ManaBox CSV export, starting from the drive or root.");
    path = asked;
  } else {
    if (stored === undefined) {
      return badRequest("No collection has been imported yet. Pass `path`: the full path to a CSV exported from ManaBox.");
    }
    const newest = await newestExport(fs, stored.path);
    if (newest === undefined) {
      return badRequest(`No export was found where the last one was (${stored.path}). Pass \`path\` with the new export's full path.`);
    }
    path = newest;
  }

  if (!/\.csv$/i.test(path)) return badRequest("`path` must point to a .csv file exported from ManaBox.");
  const info = await fs.stat(path);
  if (info === undefined) return badRequest(`There is no file at ${path}.`);
  if (info.size > MAX_FILE_BYTES) return badRequest("That file is over 20 MB, which is too large to be a ManaBox export.");
  const text = await fs.readText(path);
  if (text === undefined) return badRequest(`There is no file at ${path}.`);
  const parsed = parseExport(text);
  if (!parsed.ok) return badRequest(parsed.message);

  const previous = stored?.entries ?? [];
  const diff = compare(previous, parsed.entries);
  const hash = sha(text);
  const before = totals(previous);
  const summary = {
    first_import: stored === undefined,
    file: path,
    file_modified: new Date(info.modifiedMs).toISOString(),
    // A first import is all additions; listing some of them would say nothing.
    added: stored === undefined ? { count: diff.added.length, entries: [] } : listed(diff.added),
    removed: listed(diff.removed),
    changed: listed(diff.changed),
    skipped_rows: listed(parsed.badRows),
  };

  if (diff.copiesLost > before.copies * LARGE_REMOVAL) {
    const token = sha(`${hash}:${sha(storedText ?? "")}`).slice(0, 16);
    if (params.confirm_large_removal !== token) {
      return {
        ok: true,
        value: {
          saved: false,
          ...summary,
          before,
          after: totals(parsed.entries),
          unresolved: { count: 0, entries: [] },
          confirm_large_removal: token,
          note:
            `NOT SAVED: this export would remove ${diff.copiesLost} of ${before.copies} copies. It may cover ` +
            "only part of the collection, such as one binder. Ask the user. Only if they say the removal is " +
            "right, call again with the same `path` and this `confirm_large_removal` value.",
        },
      };
    }
  }

  const now = deps.now();
  const known = parseStored<{ cards: StoredCards }>(
    await fs.readText(paths.details),
    (v) => typeof v?.cards === "object" && v.cards !== null,
  )?.cards;
  const cards: StoredCards = { ...known };
  const beforeWithCards = totals(previous, cards);
  const ids = [...new Set(parsed.entries.map((e) => e.scryfall_id))];
  const { requests, failure } = await fetchDetails(deps.scryfall, ids, cards, now, deps.pause);

  if (failure !== undefined) {
    // Keep what arrived, so a retry continues; the collection itself is untouched.
    await fs.writeText(paths.details, JSON.stringify({ cards }));
    return {
      ok: false,
      error: {
        ...failure.error,
        message: `${failure.error.message} The stored collection was not changed. Card details fetched so far are kept, so trying again continues from there.`,
      },
    };
  }

  // Details first: a collection is never stored ahead of the details it needs.
  if (requests > 0 || diff.removed.length > 0) {
    const kept = Object.fromEntries(ids.map((id) => [id, cards[id]]));
    await fs.writeText(paths.details, JSON.stringify({ cards: kept }));
  }
  const next: StoredCollection = { path, hash, imported_at: new Date(now).toISOString(), entries: parsed.entries };
  await fs.writeText(paths.collection, JSON.stringify(next));

  const unresolved = new Set(parsed.entries.filter((e) => cards[e.scryfall_id]?.not_found).map((e) => e.name));
  const notes: string[] = [];
  if (storedText !== undefined && stored === undefined) {
    notes.push("The previously stored collection could not be read, so this import replaced it.");
  }
  if (stored?.hash === hash) {
    notes.push("This export was already imported and nothing changed. If cards were edited in ManaBox, export again.");
  }
  return {
    ok: true,
    value: {
      saved: true,
      ...summary,
      before: beforeWithCards,
      after: totals(parsed.entries, cards),
      unresolved: listed([...unresolved].map((name) => shorten(name, MAX_SHOWN_NAME))),
      ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
    },
  };
}
