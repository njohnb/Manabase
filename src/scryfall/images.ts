import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Config } from "../config.ts";
import { createHttpClient } from "../http/client.ts";
import type { ClientDeps, HttpClient } from "../http/client.ts";

/** The filesystem operations the image cache needs. Injected (MCP-PRD D-03). */
export interface ImageFs {
  /** Whether a whole image is already at `path`. */
  exists(path: string): Promise<boolean>;
  /** Writes the file whole, creating its directory. May reject. */
  writeBytes(path: string, bytes: Uint8Array): Promise<void>;
}

/**
 * Spacing between image downloads, in ms. `cards.scryfall.io` is rated unlimited (MCP-PRD §3.4,
 * §4.1.4), so this is courtesy, not compliance: 10 images a second, the same pace as Scryfall's
 * looser API lane. A first gallery of ~200 faces takes ~20 s; every later one reads the cache.
 */
export const IMAGE_LANE_MS = 100;

/** The image host serves HTML error pages with no machine-readable message. Never throws. */
function detailsFrom(_text: string): string | undefined {
  return undefined;
}

/**
 * The client for Scryfall's image host — a second host, so a second client with its own lane,
 * never sharing (or slowing) the API client's two (MCP-PRD CAP-05). It is only ever handed the
 * path of a URI Scryfall served; the handler checks the host first.
 */
export function createScryfallImageClient(config: Config, deps?: ClientDeps): HttpClient {
  return createHttpClient(
    {
      sourceName: "Scryfall images",
      baseUrl: config.scryfallImagesBaseUrl,
      userAgent: config.userAgent,
      lanes: { images: { spacingMs: IMAGE_LANE_MS } },
      defaultLane: "images",
      detailsFrom,
      accept: "image/webp",
      responseBody: "bytes",
    },
    deps,
  );
}

/**
 * Node's filesystem behind `ImageFs`. The only production implementation. A write goes to a temp
 * file renamed into place, so a torn write never leaves a partial image that `exists` would then
 * serve forever. `instanceTag` keeps two servers sharing one cache apart.
 */
export function createNodeImageFs(instanceTag: string): ImageFs {
  let writes = 0;
  return {
    exists: (path) =>
      stat(path).then(
        (s) => s.isFile() && s.size > 0,
        () => false,
      ),
    writeBytes: async (path, bytes) => {
      await mkdir(dirname(path), { recursive: true });
      const temp = `${path}.${instanceTag}.${writes++}.tmp`;
      try {
        await writeFile(temp, bytes);
        await rename(temp, path);
      } catch (err) {
        await rm(temp, { force: true }).catch(() => undefined);
        throw err;
      }
    },
  };
}
