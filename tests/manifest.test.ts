import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { APP_VERSION } from "../src/config.ts";
import { toolDefinitions } from "../src/tools/register.ts";

// The MCPB manifest's `tools` array is a user-facing claim rendered by Claude Desktop, and it drifted
// once already (one tool declared while the server registered two). These are the checks that make
// both defects — a manifest tool list out of step with register.ts, and APP_VERSION out of step with
// package.json — fail `npm test` rather than ship silently on the next automated release (Slice 18).
//
// JSON is read at runtime with readFileSync rather than imported, so the tests behave identically
// under `--experimental-strip-types` and under the bundle.

const manifest = JSON.parse(
  readFileSync(new URL("../mcpb/manifest.json", import.meta.url), "utf8"),
) as { tools: Array<{ name: string }>; version: string };

const pkg = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { version: string };

/**
 * Registered tools DELIBERATELY absent from the bundle, each named with its reason. Nothing else
 * may differ: the drift checks below compare everything not listed here.
 *
 * `card_images` (MCP-PRD CAP-05) returns local file paths for the card-gallery skill to publish
 * from. The Chat tab — the bundle's only surface — has neither a shell nor the Artifact tool, so
 * the paths would be useless there. It is plugin-only.
 */
const PLUGIN_ONLY_TOOLS: ReadonlyMap<string, string> = new Map([
  ["card_images", "returns local file paths; the Chat tab has no shell or Artifact tool to use them"],
]);

describe("the plugin-only exemption is exact", () => {
  test("every exempted tool is registered, and none is declared in the manifest", () => {
    const registeredNames = new Set(toolDefinitions.map((t) => t.name));
    for (const name of PLUGIN_ONLY_TOOLS.keys()) {
      assert.ok(registeredNames.has(name), `exempted tool is not registered: ${name}`);
      assert.ok(!manifest.tools.some((t) => t.name === name), `plugin-only tool is in the manifest: ${name}`);
    }
  });

  test("the exemption names card_images and nothing else", () => {
    assert.deepEqual([...PLUGIN_ONLY_TOOLS.keys()], ["card_images"]);
  });
});

describe("mcpb/manifest.json tools vs register.ts", () => {
  const registered = new Set(
    toolDefinitions.map((t) => t.name).filter((name) => !PLUGIN_ONLY_TOOLS.has(name)),
  );
  const declared = new Set(manifest.tools.map((t) => t.name));

  // Set equality in BOTH directions, never a count — so a tool added on either side without the
  // other fails here, and the check survives PR #53 landing a third tool underneath it.
  test("every registered tool is declared in the manifest", () => {
    for (const name of registered) {
      assert.ok(declared.has(name), `manifest is missing registered tool: ${name}`);
    }
  });

  test("every manifest tool is a registered tool", () => {
    for (const name of declared) {
      assert.ok(registered.has(name), `manifest declares an unregistered tool: ${name}`);
    }
  });

  test("the two sets are the same size (no duplicates hiding a mismatch)", () => {
    assert.equal(declared.size, registered.size);
  });

  // A tool that gains a mode (rules_lookup's `query`) changes its description, not its name, so a
  // names-only check would let Desktop keep rendering the old capability.
  test("every declared tool carries its registered description verbatim", () => {
    const declaredTools = manifest.tools as Array<{ name: string; description?: string }>;
    for (const tool of toolDefinitions.filter((t) => !PLUGIN_ONLY_TOOLS.has(t.name))) {
      const entry = declaredTools.find((t) => t.name === tool.name);
      assert.equal(entry?.description, tool.description, `manifest description drifted: ${tool.name}`);
    }
  });
});

describe("APP_VERSION is kept in sync with package.json", () => {
  // The bundle cannot read package.json at runtime, so config.ts's APP_VERSION is hand-synced. This
  // turns that hand-sync rule (Slice 13 requirement 6) into a check instead of a memory.
  test("APP_VERSION equals package.json's version", () => {
    assert.equal(APP_VERSION, pkg.version);
  });
});
