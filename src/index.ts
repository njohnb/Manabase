import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { APP_VERSION, resolveConfig } from "./config.ts";
import { createNodeCollectionFs } from "./collection/store.ts";
import { createScryfallClient } from "./scryfall/client.ts";
import { createNodeImageFs, createScryfallImageClient } from "./scryfall/images.ts";
import encoderWasm from "@jsquash/webp/codec/enc/webp_enc_simd.wasm";
import decoderWasm from "@jsquash/webp/codec/dec/webp_dec.wasm";
import { createWebpCodec } from "./inventory/codec.ts";
import { createSpellbookClient } from "./spellbook/client.ts";
import { registerTools } from "./tools/register.ts";
import type { Surface } from "./tools/register.ts";
import { createWizardsClients } from "./wizards/client.ts";
import { createNodeRulesFs, createRulesStore } from "./rules/store.ts";

// This is the only module allowed to read process.env / process.platform —
// everything below it is a plain, testable function (MCP-PRD D-03, §3.2).
const config = resolveConfig(process.env, process.platform);

// The MCPB bundle's manifest sets MANABASE_SURFACE=mcpb; the plugin's .mcp.json sets nothing. On
// the bundle's surface (the Chat tab) the plugin-only tools are neither registered nor built —
// card_images' local paths are useless without a shell or the Artifact tool (MCP-PRD CAP-05).
const surface: Surface = process.env["MANABASE_SURFACE"] === "mcpb" ? "mcpb" : "plugin";

const server = new Server(
  { name: "manabase-mtg", version: APP_VERSION },
  { capabilities: { tools: {} } },
);

// One client per host, each with its own lanes: Scryfall's are sized against Scryfall's published
// numbers and mean nothing to Commander Spellbook, which self-throttles to the strictest lane
// because it publishes no limit (MCP-PRD §3.4, §3.7, OQ-05).
// Wizards serves the Comprehensive Rules from two hosts, so it is two clients (MCP-PRD CAP-04).
// Nothing is fetched here: the rules download on the first `rules_lookup` call, never at startup.
const wizards = createWizardsClients(config);

// One Scryfall API client, shared: `card_images` resolves names on the same card lane every other
// card call queues on, so two tools together cannot exceed 2/second (MCP-PRD §3.4).
const scryfall = createScryfallClient(config);

// One image-host client, shared by the two tools that download pictures, so they share its lane.
const scryfallImages = createScryfallImageClient(config);

const clients = {
  scryfall,
  // Images come from a second host on its own polite lane, cached under <cacheDir>/images/
  // (MCP-PRD CAP-05). Nothing is fetched at startup. Plugin surface only.
  ...(surface === "plugin"
    ? {
        cardImages: {
          scryfall,
          images: scryfallImages,
          imagesBaseUrl: config.scryfallImagesBaseUrl,
          fs: createNodeImageFs(String(process.pid)),
          cacheDir: config.cacheDir,
        },
        // The inventory page's files, built under <cacheDir>/inventory/ (MCP-PRD CAP-07).
        inventory: {
          images: scryfallImages,
          imagesBaseUrl: config.scryfallImagesBaseUrl,
          files: createNodeCollectionFs(String(process.pid)),
          bytes: createNodeImageFs(String(process.pid)),
          codec: createWebpCodec(encoderWasm, decoderWasm),
          now: Date.now,
          cacheDir: config.cacheDir,
        },
      }
    : {}),
  // The user's own collection, read from a ManaBox export and kept under <cacheDir>/collection/
  // (MCP-PRD CAP-06). Nothing is read at startup.
  collection: {
    scryfall,
    fs: createNodeCollectionFs(String(process.pid)),
    now: Date.now,
    pause: (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }),
    cacheDir: config.cacheDir,
  },
  spellbook: createSpellbookClient(config),
  rules: createRulesStore({
    site: wizards.site,
    media: wizards.media,
    siteBaseUrl: config.wizardsSiteBaseUrl,
    mediaBaseUrl: config.wizardsMediaBaseUrl,
    // The pid keeps temp files apart when two servers share one cache directory.
    fs: createNodeRulesFs(String(process.pid)),
    now: Date.now,
    cacheDir: config.cacheDir,
  }),
};

// register.ts owns both tools/list and tools/call.
registerTools(server, clients, surface);

// stdout is the MCP protocol channel — nothing else may write to it.
await server.connect(new StdioServerTransport());
