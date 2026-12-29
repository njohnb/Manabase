import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Config } from "../../src/config.ts";
import { IMAGE_LANE_MS, createNodeImageFs, createScryfallImageClient } from "../../src/scryfall/images.ts";

const USER_AGENT = "manabase-mtg/0.0.0 (+https://github.com/njohnb/manabase)";

const config: Config = {
  userAgent: USER_AGENT,
  cacheDir: "unused",
  scryfallBaseUrl: "https://scryfall.test",
  scryfallImagesBaseUrl: "https://images.scryfall.test",
  spellbookBaseUrl: "https://spellbook.test",
  wizardsSiteBaseUrl: "https://site.wizards.test",
  wizardsMediaBaseUrl: "https://media.wizards.test",
};

interface RecordedCall { url: string; at: number; headers: Record<string, string> }

/** Same virtual clock as tests/http/client.test.ts; each fetch answers the script's next response. */
function makeHarness(script: Response[]) {
  let clock = 0;
  const calls: RecordedCall[] = [];
  const deps = {
    now: () => clock,
    sleep: (ms: number) => { clock += ms; return Promise.resolve(); },
    fetchImpl: ((input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), at: clock, headers: { ...(init?.headers as Record<string, string>) } });
      const next = script.shift();
      return next === undefined ? Promise.reject(new Error("script exhausted")) : Promise.resolve(next);
    }) as typeof fetch,
  };
  return { deps, calls };
}

describe("createScryfallImageClient — the image host's own client", () => {
  test("returns the body as raw bytes, from the image host, with the app-naming User-Agent and a WebP Accept", async () => {
    const bytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 1, 2]);
    const { deps, calls } = makeHarness([new Response(bytes, { status: 200 })]);
    const client = createScryfallImageClient(config, deps);

    const r = await client.get("/display/front/1/d/x.webp?1783942624");

    assert.deepEqual(r, { ok: true, value: bytes });
    assert.equal(calls[0]!.url, "https://images.scryfall.test/display/front/1/d/x.webp?1783942624");
    assert.equal(calls[0]!.headers["User-Agent"], USER_AGENT);
    assert.match(calls[0]!.headers["Accept"]!, /^image\/webp/);
  });

  test(`is polite though the host is unlimited: successive downloads are ${IMAGE_LANE_MS} ms apart`, async () => {
    const { deps, calls } = makeHarness([
      new Response(new Uint8Array([1]), { status: 200 }),
      new Response(new Uint8Array([2]), { status: 200 }),
    ]);
    const client = createScryfallImageClient(config, deps);

    await client.get("/a.webp");
    await client.get("/b.webp");

    assert.ok(IMAGE_LANE_MS >= 100, "the image lane must stay polite");
    assert.equal(calls[1]!.at - calls[0]!.at, IMAGE_LANE_MS);
  });

  test("a failure is structured and names the image host", async () => {
    const { deps } = makeHarness([new Response("<html>nope</html>", { status: 404 })]);
    const client = createScryfallImageClient(config, deps);

    const r = await client.get("/display/back/1/d/x.webp");

    assert.ok(r.ok === false);
    assert.equal(r.error.code, "not_found");
    assert.match(r.error.message, /Scryfall images/);
  });
});

describe("createNodeImageFs — the real disk", () => {
  test("writes create the directory, leave no temp file, and are seen by exists", async () => {
    const root = mkdtempSync(join(tmpdir(), "manabase-images-"));
    try {
      const fs = createNodeImageFs("test");
      const path = join(root, "images", "abc-0.webp");

      assert.equal(await fs.exists(path), false);
      await fs.writeBytes(path, new Uint8Array([7, 8, 9]));

      assert.equal(await fs.exists(path), true);
      assert.deepEqual([...readFileSync(path)], [7, 8, 9]);
      assert.deepEqual(readdirSync(join(root, "images")), ["abc-0.webp"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
