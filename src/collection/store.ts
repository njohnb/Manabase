import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ExportEntry } from "./export.ts";

/** The filesystem operations the collection needs. Injected (MCP-PRD D-03). */
export interface CollectionFs {
  /** `undefined` when there is no regular file at `path`. */
  stat(path: string): Promise<{ size: number; modifiedMs: number } | undefined>;
  /** Names in a folder; `[]` when it cannot be listed. */
  list(dir: string): Promise<string[]>;
  /** `undefined` when the file does not exist. Rejects on any other read error. */
  readText(path: string): Promise<string | undefined>;
  /** Writes the file whole, creating its directory. May reject. */
  writeText(path: string, text: string): Promise<void>;
}

/** What is owned, and where it was last read from. */
export interface StoredCollection {
  /** The export's path: where the next refresh looks. */
  path: string;
  /** Hash of that export's text. */
  hash: string;
  imported_at: string;
  entries: ExportEntry[];
}

export interface StoredFace {
  name?: string;
  mana_cost?: string;
  type_line?: string;
  oracle_text?: string;
  colors?: string[];
  power?: string;
  toughness?: string;
  loyalty?: string;
}

/** One printing's gameplay facts. No price: those go stale in a day (MCP-PRD D-07). */
export interface StoredCard extends StoredFace {
  fetched_at: string;
  /** Present when Scryfall did not recognize the id; nothing else is then known. */
  not_found?: true;
  oracle_id?: string;
  mana_value?: number;
  color_identity?: string[];
  keywords?: string[];
  rarity?: string;
  set?: string;
  set_name?: string;
  collector_number?: string;
  /** Scryfall's Commander legality, verbatim. */
  commander?: string;
  /** Each face's `grid` picture address, exactly as Scryfall served it; `[]` when it served none. */
  images?: string[];
  faces?: StoredFace[];
}

/** Keyed by Scryfall id. */
export type StoredCards = Record<string, StoredCard>;

export function collectionPaths(cacheDir: string): { collection: string; details: string } {
  const dir = join(cacheDir, "collection");
  return { collection: join(dir, "collection.json"), details: join(dir, "details.json") };
}

/**
 * Node's filesystem behind `CollectionFs`. The only production implementation. A write goes to a
 * temp file renamed into place, so a torn write never replaces a good collection. `instanceTag`
 * keeps two servers sharing one directory apart.
 */
export function createNodeCollectionFs(instanceTag: string): CollectionFs {
  let writes = 0;
  return {
    stat: (path) =>
      stat(path).then(
        (s) => (s.isFile() ? { size: s.size, modifiedMs: s.mtimeMs } : undefined),
        () => undefined,
      ),
    list: (dir) => readdir(dir).catch(() => []),
    readText: async (path) => {
      try {
        return await readFile(path, "utf8");
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw err;
      }
    },
    writeText: async (path, text) => {
      await mkdir(dirname(path), { recursive: true });
      const temp = `${path}.${instanceTag}.${writes++}.tmp`;
      try {
        await writeFile(temp, text, "utf8");
        await rename(temp, path);
      } catch (err) {
        await rm(temp, { force: true }).catch(() => undefined);
        throw err;
      }
    },
  };
}
