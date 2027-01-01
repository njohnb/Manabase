import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createNodeCollectionFs } from "../../src/collection/store.ts";

describe("createNodeCollectionFs — the real file adapter", () => {
  test("writes whole files, reads them back, and reports what is missing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "manabase-collection-"));
    try {
      const fs = createNodeCollectionFs("t");
      const path = join(dir, "nested", "a.json");
      assert.equal(await fs.readText(path), undefined);
      assert.equal(await fs.stat(path), undefined);
      await fs.writeText(path, "one");
      await fs.writeText(path, "two");
      assert.equal(await fs.readText(path), "two");
      assert.equal((await fs.stat(path))?.size, 3);
      assert.deepEqual(readdirSync(join(dir, "nested")), ["a.json"], "no temp file is left behind");
      writeFileSync(join(dir, "b.csv"), "x");
      assert.deepEqual((await fs.list(dir)).sort(), ["b.csv", "nested"]);
      assert.deepEqual(await fs.list(join(dir, "absent")), []);
      assert.equal(await fs.stat(dir), undefined, "a folder is not a file");
      await assert.rejects(fs.readText(dir), "an unreadable path is not the same as a missing one");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
